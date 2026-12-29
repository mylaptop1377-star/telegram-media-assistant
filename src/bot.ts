import { extractPlatformUrl } from "./platforms/urls.js";
import { lookupAuthorizedInstagramVideo } from "./platforms/instagram.js";
import { lookupYouTubeVideo } from "./platforms/youtube.js";
import type { TelegramUpdate, WorkerEnvironment } from "./types.js";
import {
  answerCallbackQuery,
  messageChatId,
  sendMessage,
  sendChatAction,
  sendVideo,
  type InlineKeyboardMarkup,
} from "./telegram.js";

const MAIN_MENU: InlineKeyboardMarkup = {
  inline_keyboard: [
    [
      { text: "▶️ YouTube", callback_data: "menu:youtube" },
      { text: "📸 Instagram", callback_data: "menu:instagram" },
    ],
    [
      { text: "💎 Yordam", callback_data: "menu:help" },
      { text: "🔒 Maxfiylik", callback_data: "menu:privacy" },
    ],
    [{ text: "ℹ️ Loyiha haqida", callback_data: "menu:about" }],
    [{ text: "🏠 Asosiy menyu", callback_data: "menu:home" }],
  ],
};

const HELP_TEXT =
  "📌 <b>Qanday foydalaniladi?</b>\n" +
  "YouTube yoki Instagram havolasini shu chatga yuboring.\n\n" +
  "YouTube: faqat rasmiy API metama’lumoti ko‘rsatiladi — video yuklab olinmaydi.\n" +
  "Instagram: faqat sozlangan professional akkauntning rasmiy API’da ko‘rinadigan videosi tekshiriladi. Havola topilmasa yoki media ruxsati bo‘lmasa, asl havola ko‘rsatiladi.\n\n" +
  "Hamma havola ishlashi yoki barcha media yuborilishi kafolatlanmaydi.";

const PRIVACY_TEXT =
  "🔒 <b>Maxfiylik</b>\n" +
  "Bot yuborilgan matndan qo‘llab-quvvatlanadigan havolani ajratadi va kerakli rasmiy API’ga so‘rov yuboradi. Xabarlar, havolalar va media saqlanmaydi. D1’da update ID’lar 30 kungacha, tezlik cheklovi uchun Telegram foydalanuvchi ID’si esa bir necha daqiqagacha turadi. Loglarda xabar matni, foydalanuvchi ID’si, token yoki media havolasi yozilmaydi. Maxfiy havolalarni botga yubormang.";

const ABOUT_TEXT =
  "💎 <b>Telegram Media Assistant</b>\n" +
  "Cloudflare Workers’da ishlaydigan, o‘zbek tilidagi rasmiy API yordamchisi.\n" +
  "Ruxsatsiz yuklab olish, sahifa skrapingi yoki kirish cheklovlarini aylanib o‘tish mavjud emas.";

export const CALLBACK_DATA = new Set([
  "menu:home",
  "menu:youtube",
  "menu:instagram",
  "menu:help",
  "menu:privacy",
  "menu:about",
]);

export function isValidCallbackData(value: string | undefined): value is string {
  return typeof value === "string" && CALLBACK_DATA.has(value);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

async function replyForLink(
  chatId: number,
  text: string,
  env: WorkerEnvironment,
  token: string,
): Promise<void> {
  const link = extractPlatformUrl(text);
  if (!link) {
    await sendMessage(
      token,
      chatId,
      "⚠️ Havolani taniy olmadim. Faqat HTTPS YouTube yoki Instagram post/reel havolasini yuboring.",
      MAIN_MENU,
    );
    return;
  }

  await sendChatAction(token, chatId);
  if (link.platform === "youtube") {
    const result = await lookupYouTubeVideo(link.videoId, env.YOUTUBE_API_KEY);
    if (!result.ok) {
      const message =
        result.reason === "not_configured"
          ? "ℹ️ YouTube metama’lumot xizmati sozlanmagan. API kaliti kiritilmaguncha havola bo‘yicha ma’lumot tekshirilmaydi."
          : result.reason === "not_found"
            ? "🔎 Bu YouTube videosi rasmiy API’da topilmadi yoki ommaga ko‘rinmaydi."
            : "⏳ YouTube rasmiy API’si hozir javob bermadi. Birozdan keyin qayta urinib ko‘ring.";
      await sendMessage(token, chatId, `${message}\n\n<a href="${escapeHtml(link.url)}">Asl havolani ochish</a>`, MAIN_MENU);
      return;
    }
    await sendMessage(
      token,
      chatId,
      `🎬 <b>${escapeHtml(result.title)}</b>\n👤 ${escapeHtml(result.channel)}\n\nRasmiy YouTube API’dan olindi. Video yuklab olish va sifat tanlash qo‘llanmaydi.\n<a href="${escapeHtml(link.url)}">YouTube’da ko‘rish</a>`,
      MAIN_MENU,
    );
    return;
  }

  const result = await lookupAuthorizedInstagramVideo(
    link,
    {
      accessToken: env.IG_ACCESS_TOKEN,
      userId: env.IG_USER_ID,
      apiVersion: env.IG_GRAPH_API_VERSION,
    },
  );
  if (!result.ok) {
    const message =
      result.reason === "not_configured"
        ? "ℹ️ Instagram rasmiy integratsiyasi sozlanmagan. Meta ilovasi, professional akkaunt, ruxsatlar va access token kerak."
        : result.reason === "not_found"
          ? "🔎 Havola sozlangan akkauntning rasmiy API’da ko‘rinadigan media ro‘yxatidan topilmadi. Bu istalgan ommaviy Instagram havolasini yuklab oluvchi bot emas."
          : result.reason === "unsupported"
            ? "ℹ️ API havolani topdi, lekin u video emas. Bu bot faqat ruxsatli videoni Telegram’ga yuboradi."
            : "⏳ Instagram API yoki media havolasi hozir ishlamadi. Asl havolani Instagram’da ochib ko‘ring.";
    await sendMessage(token, chatId, `${message}\n\n<a href="${escapeHtml(link.url)}">Asl havolani ochish</a>`, MAIN_MENU);
    return;
  }

  try {
    await sendVideo(token, chatId, result.mediaUrl);
  } catch {
    await sendMessage(
      token,
      chatId,
      `📎 Instagram videosini Telegram orqali yetkazib bo‘lmadi. Ruxsatli URL muddati tugagan yoki Telegram uni ololmadi.\n<a href="${escapeHtml(link.url)}">Asl havolani Instagram’da ochish</a>`,
      MAIN_MENU,
    );
  }
}

async function handleCallback(update: TelegramUpdate, token: string): Promise<void> {
  const callback = update.callback_query;
  if (!callback) return;
  const chatId = messageChatId(callback.message);
  if (!isValidCallbackData(callback.data)) {
    await answerCallbackQuery(token, callback.id, "Bu tugma yaroqsiz yoki eskirgan.");
    return;
  }
  await answerCallbackQuery(token, callback.id);
  if (chatId === null) return;

  const responses: Record<string, string> = {
    "menu:home": "🏠 Asosiy menyu",
    "menu:youtube": "▶️ YouTube havolasini yuboring. Faqat rasmiy API metama’lumoti ko‘rsatiladi; video yuklab olinmaydi.",
    "menu:instagram": "📸 Instagram post yoki reel havolasini yuboring. Faqat sozlangan akkauntning rasmiy API’da ruxsatli media ro‘yxati tekshiriladi.",
    "menu:help": HELP_TEXT,
    "menu:privacy": PRIVACY_TEXT,
    "menu:about": ABOUT_TEXT,
  };
  await sendMessage(token, chatId, responses[callback.data] ?? "Menyu", MAIN_MENU);
}

export async function processTelegramUpdate(
  update: TelegramUpdate,
  env: WorkerEnvironment,
): Promise<void> {
  const token = env.BOT_TOKEN;
  if (!token) throw new Error("Telegram bot token is not configured");
  if (update.callback_query) {
    await handleCallback(update, token);
    return;
  }
  const message = update.message;
  const chatId = messageChatId(message);
  if (!message || chatId === null) return;
  if (typeof message.text !== "string") {
    await sendMessage(token, chatId, "ℹ️ Iltimos, YouTube yoki Instagram havolasini matn ko‘rinishida yuboring.", MAIN_MENU);
    return;
  }
  const command = message.text.trim().split(/\s+/, 1)[0]?.split("@", 1)[0]?.toLowerCase();
  if (command === "/start") {
    await sendMessage(
      token,
      chatId,
      "✨ <b>Xush kelibsiz!</b>\nRasmiy API orqali ruxsatli media ma’lumotlarini tekshiring.\n\nNimani tekshiramiz?",
      MAIN_MENU,
    );
    return;
  }
  if (command === "/help") {
    await sendMessage(token, chatId, HELP_TEXT, MAIN_MENU);
    return;
  }
  if (command === "/about") {
    await sendMessage(token, chatId, `${ABOUT_TEXT}\n\n${PRIVACY_TEXT}`, MAIN_MENU);
    return;
  }
  if (command === "/privacy") {
    await sendMessage(token, chatId, PRIVACY_TEXT, MAIN_MENU);
    return;
  }
  if (command === "/cancel") {
    await sendMessage(token, chatId, "✅ Faol yuklash yoki kutayotgan amal yo‘q.", MAIN_MENU);
    return;
  }
  await replyForLink(chatId, message.text, env, token);
}
