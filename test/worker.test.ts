import { describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";
import { claimUpdate, setUpdateStatus } from "../src/idempotency.js";
import { isWebhookRequestAuthorized } from "../src/security.js";
import { isValidCallbackData } from "../src/bot.js";
import { consumeUserRateLimit } from "../src/rate-limit.js";
import type { Database, DatabaseStatement, WorkerEnvironment } from "../src/types.js";

describe("webhook authentication and validation", () => {
  it("authenticates the exact configured Telegram secret", async () => {
    await expect(isWebhookRequestAuthorized("a_secret-1", "a_secret-1")).resolves.toBe(true);
    await expect(isWebhookRequestAuthorized("wrong", "a_secret-1")).resolves.toBe(false);
    await expect(isWebhookRequestAuthorized(null, "a_secret-1")).resolves.toBe(false);
    await expect(isWebhookRequestAuthorized("a_secret-1", "not allowed!")).resolves.toBe(false);
  });

  it("queues valid authenticated updates and rejects unauthenticated requests", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const env = {
      BOT_TOKEN: "test-token",
      WEBHOOK_SECRET: "test_secret",
      UPDATE_QUEUE: { send },
    } as unknown as WorkerEnvironment;
    const request = (secret: string) =>
      new Request("https://worker.example/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": secret,
        },
        body: JSON.stringify({ update_id: 44, message: { message_id: 7, chat: { id: 8 } } }),
      });

    await expect(worker.fetch(request("wrong"), env)).resolves.toMatchObject({ status: 401 });
    await expect(worker.fetch(request("test_secret"), env)).resolves.toMatchObject({ status: 200 });
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ update_id: 44 }),
    );
  });

  it("rejects malformed or oversized webhook payloads", async () => {
    const env = {
      BOT_TOKEN: "test-token",
      WEBHOOK_SECRET: "test_secret",
      MAX_WEBHOOK_BODY_BYTES: "20",
      UPDATE_QUEUE: { send: vi.fn() },
    } as unknown as WorkerEnvironment;
    const request = (body: string) =>
      new Request("https://worker.example/webhook", {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": "test_secret" },
        body,
      });
    await expect(worker.fetch(request("{"), env)).resolves.toMatchObject({ status: 400 });
    await expect(worker.fetch(request("x".repeat(21)), env)).resolves.toMatchObject({ status: 413 });
  });
});

describe("update idempotency", () => {
  it("claims a fresh update once and allows a failed update to be retried", async () => {
    const statuses = new Map<number, { status: string; updated_at: number }>();
    const db: Database = {
      prepare: (query: string) => {
        let parameters: (string | number)[] = [];
        const statement: DatabaseStatement = {
          bind: (...values) => {
            parameters = values;
            return statement;
          },
          run: async () => {
            if (query.startsWith("UPDATE")) {
              statuses.set(parameters[2] as number, {
                status: parameters[0] as string,
                updated_at: parameters[1] as number,
              });
              return { meta: { changes: 1 } };
            }
            const [updateId, now, lease] = parameters as [number, number, number];
            const existing = statuses.get(updateId);
            if (
              !existing ||
              existing.status === "pending" ||
              (existing.status === "processing" && existing.updated_at <= lease)
            ) {
              statuses.set(updateId, { status: "processing", updated_at: now });
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          },
        };
        return statement;
      },
    };

    expect(await claimUpdate(db, 100, 1_000_000)).toBe(true);
    expect(await claimUpdate(db, 100, 1_000_001)).toBe(false);
    await setUpdateStatus(db, 100, "pending", 1_000_001);
    expect(await claimUpdate(db, 100, 1_000_002)).toBe(true);
  });
});

describe("callback payload validation", () => {
  it("accepts only known static menu actions", () => {
    expect(isValidCallbackData("menu:help")).toBe(true);
    expect(isValidCallbackData("menu:delete")).toBe(false);
    expect(isValidCallbackData("menu:help:123")).toBe(false);
    expect(isValidCallbackData(undefined)).toBe(false);
  });
});

describe("per-user rate limiting", () => {
  it("allows 20 updates per minute and emits only one limit notice", async () => {
    const records = new Map<number, { window: number; count: number; notified: boolean }>();
    const db: Database = {
      prepare: (query: string) => {
        let parameters: (string | number)[] = [];
        const statement: DatabaseStatement = {
          bind: (...values) => {
            parameters = values;
            return statement;
          },
          run: async () => {
            if (query.startsWith("INSERT")) {
              const [userId, window, limit] = parameters as [number, number, number];
              const current = records.get(userId);
              if (!current || current.window < window) {
                records.set(userId, { window, count: 1, notified: false });
                return { meta: { changes: 1 } };
              }
              if (current.count < limit) {
                current.count += 1;
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 0 } };
            }
            const [userId, window] = parameters as [number, number];
            const current = records.get(userId);
            if (current && current.window === window && !current.notified) {
              current.notified = true;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          },
        };
        return statement;
      },
    };

    const now = 1_000_000;
    for (let count = 0; count < 20; count += 1) {
      await expect(consumeUserRateLimit(db, 77, now)).resolves.toEqual({
        allowed: true,
        shouldNotify: false,
      });
    }
    await expect(consumeUserRateLimit(db, 77, now)).resolves.toEqual({
      allowed: false,
      shouldNotify: true,
    });
    await expect(consumeUserRateLimit(db, 77, now)).resolves.toEqual({
      allowed: false,
      shouldNotify: false,
    });
    await expect(consumeUserRateLimit(db, 77, now + 60_000)).resolves.toEqual({
      allowed: true,
      shouldNotify: false,
    });
  });
});
