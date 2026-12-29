import type { TelegramMessage } from "./types.js";

export interface InlineKeyboardButton {
  text: string;
  callback_data: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export class TelegramApiError extends Error {
  constructor(readonly errorCode?: number) {
    super("Telegram Bot API request failed");
    this.name = "TelegramApiError";
  }
}

async function telegramRequest(
  token: string,
  method: string,
  payload: Record<string, unknown>,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new TelegramApiError();
  }
  let result: { ok?: boolean; error_code?: number };
  try {
    result = (await response.json()) as { ok?: boolean; error_code?: number };
  } catch {
    throw new TelegramApiError(response.status);
  }
  if (!response.ok || result.ok !== true) throw new TelegramApiError(result.error_code);
}

export function sendMessage(
  token: string,
  chatId: number,
  text: string,
  replyMarkup?: InlineKeyboardMarkup,
): Promise<void> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  return telegramRequest(token, "sendMessage", payload);
}

export function sendVideo(token: string, chatId: number, videoUrl: string): Promise<void> {
  return telegramRequest(token, "sendVideo", {
    chat_id: chatId,
    video: videoUrl,
    caption: "✅ Rasmiy API orqali ruxsatli video",
    supports_streaming: true,
  });
}

export function sendPhoto(token: string, chatId: number, photoUrl: string): Promise<void> {
  return telegramRequest(token, "sendPhoto", {
    chat_id: chatId,
    photo: photoUrl,
    caption: "✅ Rasmiy API orqali ruxsatli media",
  });
}

export function sendChatAction(token: string, chatId: number): Promise<void> {
  return telegramRequest(token, "sendChatAction", { chat_id: chatId, action: "typing" });
}

export async function answerCallbackQuery(
  token: string,
  callbackQueryId: string,
  text?: string,
): Promise<void> {
  const payload: Record<string, unknown> = { callback_query_id: callbackQueryId };
  if (text) payload.text = text;
  await telegramRequest(token, "answerCallbackQuery", payload);
}

export function messageChatId(message: TelegramMessage | undefined): number | null {
  const chatId = message?.chat.id;
  return typeof chatId === "number" && Number.isSafeInteger(chatId) ? chatId : null;
}
