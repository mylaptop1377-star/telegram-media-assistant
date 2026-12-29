import { processTelegramUpdate } from "./bot.js";
import { claimUpdate, pruneCompletedUpdates, setUpdateStatus } from "./idempotency.js";
import { isWebhookRequestAuthorized, isValidTelegramWebhookSecret } from "./security.js";
import { consumeUserRateLimit, pruneRateLimitRows } from "./rate-limit.js";
import { sendMessage } from "./telegram.js";
import type {
  QueueBatch,
  ScheduledControllerLike,
  TelegramUpdate,
  WorkerEnvironment,
} from "./types.js";

const DEFAULT_MAX_BODY_BYTES = 64 * 1024;
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

function jsonResponse(status: number, body: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function isTelegramUpdate(value: unknown): value is TelegramUpdate {
  if (typeof value !== "object" || value === null) return false;
  const update = value as Partial<TelegramUpdate>;
  if (!Number.isSafeInteger(update.update_id) || (update.update_id ?? -1) < 0) return false;
  const messageIsValid = (message: unknown): boolean => {
    if (typeof message !== "object" || message === null) return false;
    const candidate = message as {
      message_id?: unknown;
      chat?: { id?: unknown };
      from?: { id?: unknown };
      text?: unknown;
    };
    return (
      Number.isSafeInteger(candidate.message_id) &&
      typeof candidate.chat === "object" &&
      candidate.chat !== null &&
      Number.isSafeInteger(candidate.chat.id) &&
      (candidate.from === undefined ||
        (typeof candidate.from === "object" &&
          candidate.from !== null &&
          Number.isSafeInteger(candidate.from.id))) &&
      (candidate.text === undefined || typeof candidate.text === "string")
    );
  };
  const messageIsPresent = update.message !== undefined;
  const callbackIsPresent = update.callback_query !== undefined;
  if (!messageIsPresent && !callbackIsPresent) return false;
  if (messageIsPresent && !messageIsValid(update.message)) return false;
  if (callbackIsPresent) {
    if (typeof update.callback_query !== "object" || update.callback_query === null) return false;
    const callback = update.callback_query;
    if (
      typeof callback.id !== "string" ||
      callback.id.length === 0 ||
      callback.id.length > 256 ||
      !Number.isSafeInteger(callback.from?.id)
    ) return false;
    if (callback.data !== undefined && typeof callback.data !== "string") return false;
    if (callback.message !== undefined && !messageIsValid(callback.message)) return false;
  }
  return true;
}

function maxWebhookBodyBytes(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 1024 * 1024
    ? parsed
    : DEFAULT_MAX_BODY_BYTES;
}

async function readLimitedBody(
  request: Request,
  maximum: number,
): Promise<{ body: Uint8Array } | { tooLarge: true } | { invalid: true }> {
  const reader = request.body?.getReader();
  if (!reader) return { invalid: true };
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximum) {
        try {
          await reader.cancel();
        } catch {
          // The size limit still applies if the client has already closed the stream.
        }
        return { tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    return { invalid: true };
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { body };
}

async function handleWebhook(request: Request, env: WorkerEnvironment): Promise<Response> {
  if (!isValidTelegramWebhookSecret(env.WEBHOOK_SECRET) || !env.BOT_TOKEN) {
    return jsonResponse(503, { ok: "false", error: "Bot configuration is incomplete." });
  }
  const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (!(await isWebhookRequestAuthorized(secret, env.WEBHOOK_SECRET))) {
    return jsonResponse(401, { ok: "false", error: "Unauthorized." });
  }

  const maximum = maxWebhookBodyBytes(env.MAX_WEBHOOK_BODY_BYTES);
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maximum) {
    return jsonResponse(413, { ok: "false", error: "Request body is too large." });
  }

  const boundedBody = await readLimitedBody(request, maximum);
  if ("tooLarge" in boundedBody) {
    return jsonResponse(413, { ok: "false", error: "Request body is too large." });
  }
  if ("invalid" in boundedBody) {
    return jsonResponse(400, { ok: "false", error: "Invalid request body." });
  }

  let update: unknown;
  try {
    update = JSON.parse(new TextDecoder().decode(boundedBody.body));
  } catch {
    return jsonResponse(400, { ok: "false", error: "Invalid JSON." });
  }
  if (!isTelegramUpdate(update)) {
    return jsonResponse(400, { ok: "false", error: "Invalid Telegram update." });
  }

  try {
    await env.UPDATE_QUEUE.send(update);
  } catch {
    return jsonResponse(503, { ok: "false", error: "Update queue is unavailable." });
  }
  return new Response("OK", { status: 200 });
}

async function handleQueue(
  batch: QueueBatch<TelegramUpdate>,
  env: WorkerEnvironment,
): Promise<void> {
  for (const message of batch.messages) {
    const update = message.body;
    if (!isTelegramUpdate(update)) {
      console.error(JSON.stringify({ event: "invalid_queued_update" }));
      message.ack();
      continue;
    }
    try {
      const claimed = await claimUpdate(env.DB, update.update_id);
      if (!claimed) {
        message.ack();
        continue;
      }
      if (!env.BOT_TOKEN) throw new Error("Telegram bot token is not configured");
      const userId =
        update.message?.from?.id ??
        update.callback_query?.from.id ??
        update.message?.chat.id;
      const rateLimit = typeof userId === "number" && Number.isSafeInteger(userId)
        ? await consumeUserRateLimit(env.DB, userId)
        : { allowed: true, shouldNotify: false };
      if (!rateLimit.allowed) {
        const chatId = update.message?.chat.id ?? update.callback_query?.message?.chat.id;
        if (rateLimit.shouldNotify && typeof chatId === "number") {
          await sendMessage(
            env.BOT_TOKEN,
            chatId,
            "⏳ So‘rovlar limiti: bir daqiqada 20 ta. Iltimos, birozdan keyin qayta urinib ko‘ring.",
          );
        }
      } else {
        await processTelegramUpdate(update, env);
      }
      await setUpdateStatus(env.DB, update.update_id, "done");
      message.ack();
    } catch (error) {
      try {
        await setUpdateStatus(env.DB, update.update_id, "pending");
      } catch {
        console.error(JSON.stringify({ event: "update_retry_state_failed", updateId: update.update_id }));
      }
      console.error(
        JSON.stringify({
          event: "update_processing_failed",
          updateId: update.update_id,
          errorType: error instanceof Error ? error.name : "unknown",
        }),
      );
      message.retry({ delaySeconds: 5 });
    }
  }
}

const worker = {
  async fetch(request: Request, env: WorkerEnvironment): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/health") {
      return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
    }
    if (path !== "/webhook") return new Response("Not found", { status: 404 });
    if (request.method !== "POST") {
      return new Response("Method not allowed", {
        status: 405,
        headers: { allow: "POST" },
      });
    }
    return handleWebhook(request, env);
  },

  async queue(batch: QueueBatch<TelegramUpdate>, env: WorkerEnvironment): Promise<void> {
    await handleQueue(batch, env);
  },

  async scheduled(
    _controller: ScheduledControllerLike,
    env: WorkerEnvironment,
  ): Promise<void> {
    try {
      await pruneCompletedUpdates(env.DB);
      await pruneRateLimitRows(env.DB);
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "update_cleanup_failed",
          errorType: error instanceof Error ? error.name : "unknown",
        }),
      );
      throw error;
    }
  },
};

export default worker;
