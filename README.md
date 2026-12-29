# Telegram Media Assistant

An Uzbek-first Telegram bot running on Cloudflare Workers. It uses official provider APIs only: YouTube links get metadata (never a video download), and Instagram content is considered only when it belongs to the configured professional account and the official API grants access.

## What it does

- Presents a polished Uzbek inline menu with help, privacy, about, and home navigation.
- Recognizes supported YouTube watch, short, embed, and live links and looks up title/channel metadata through the official YouTube Data API.
- Recognizes Instagram post/reel permalinks and searches the first page (up to 100 items) of the configured Instagram professional account's official media listing for a matching permalink. Older items may not be found. It sends a returned video only when the official API exposes a supported HTTPS media URL; otherwise it links back to Instagram.
- Authenticates Telegram webhooks, queues updates for quick webhook acknowledgements, deduplicates updates in D1, and retries queue failures a bounded number of times.
- Makes no request to a user-provided URL. Provider calls go only to fixed Google and Meta Graph API hosts. It does not scrape pages, use cookies, collect social-media passwords, bypass access controls, or use unofficial downloaders.

There is no YouTube video downloading or quality selector. Instagram media access is not a public-link downloader: the supplied link must match a media item visible through the configured account's API permissions. Instagram quality variants are not offered because this integration does not expose a user-selectable set of permitted renditions.

## Architecture

`src/index.ts` is the Cloudflare Worker webhook and queue consumer. `src/bot.ts` implements the Telegram menu and message flows. `src/platforms/` validates links and calls the official APIs. D1 stores update-idempotency state and enforces a per-user request limit; a Cloudflare Queue decouples webhook acknowledgement from processing. A five-minute scheduled event removes short-lived rate-limit rows and idempotency records older than 30 days. No media is downloaded, transformed, or stored, so R2 and a transcoding service are not used.

## Prerequisites and permissions

1. Create a Telegram bot with [BotFather](https://core.telegram.org/bots#botfather). Keep its token private.
2. Create a Cloudflare account with Workers, Queues, and D1 enabled.
3. Optional YouTube metadata: create a Google Cloud project, enable **YouTube Data API v3**, and create an API key restricted to that API. Without the key, YouTube URLs receive a clear configuration message, not guessed metadata.
4. Optional Instagram media: use Meta's official [Instagram API with Instagram Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/), which requires an Instagram professional account and the `instagram_business_basic` permission. Complete the applicable Business app setup/review and provide an Instagram User access token and professional-account ID. This implementation calls `graph.instagram.com/{version}/{ig-user-id}/media`, matches a returned permalink, and uses `media_url` only when the official API exposes it. It cannot look up arbitrary public Instagram posts.
5. Confirm the Instagram token can read the account's media and that the API returns `media_url` for the items you intend to share. Meta may omit `media_url`, including for copyrighted/licensed audio or other platform restrictions; the bot then falls back to the original permalink. Instagram API access and returned URL availability depend on account type, token, permissions, app review, and Meta's current product rules. See Meta's [IG Media reference](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/) for current requirements and field limitations.

## Cloudflare setup

Install Node.js 22.19+ and npm, then:

```sh
npm install
npm run typecheck
npm test
npm run lint
npm run build
npx wrangler login
npx wrangler d1 create telegram-media-assistant-db
npx wrangler queues create telegram-media-assistant-updates
npx wrangler queues create telegram-media-assistant-dead-letter
```

Put the D1 database ID returned by Cloudflare in `wrangler.toml` under `[[d1_databases]]` (`database_id`). Then create the schema and secrets:

```sh
npx wrangler d1 migrations apply telegram-media-assistant-db --remote
npx wrangler secret put BOT_TOKEN
npx wrangler secret put WEBHOOK_SECRET
npx wrangler secret put YOUTUBE_API_KEY
npx wrangler secret put IG_ACCESS_TOKEN
npx wrangler secret put IG_USER_ID
npx wrangler secret put IG_GRAPH_API_VERSION
npx wrangler deploy
```

The YouTube and Instagram secrets are optional; omit them if that feature is not configured. For Instagram, set all three Instagram secrets, using a Graph API version supported by your app (Meta's current documentation shows `v27.0`; confirm availability in your app). The webhook secret must be 1–256 characters from Telegram's allowed `A-Z`, `a-z`, `0-9`, `_`, and `-` set. `wrangler.toml` already declares the D1 binding, queue producer/consumer, dead-letter queue, and five-minute cleanup cron; update the D1 ID before deploying. Cloudflare creates the queue bindings from the named resources above.

Register the deployed URL with Telegram after deployment. Generate a random secret token using a trusted local secret generator; do not put it in source control. From Windows Command Prompt (or adapt the command for your shell):

```sh
curl.exe -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" -d "url=https://<worker-name>.<account>.workers.dev/webhook" -d "secret_token=<WEBHOOK_SECRET>"
```

Replace placeholders locally; avoid entering real tokens into shared shell history or committing them. The Worker accepts updates only at `/webhook` and verifies `X-Telegram-Bot-Api-Secret-Token`.

### Local development

Copy `.dev.vars.example` to `.dev.vars` and fill in the values you have. `.dev.vars` is gitignored. Configure a local D1 database and run migrations:

```sh
npx wrangler d1 migrations apply telegram-media-assistant-db --local
npm run dev
```

Wrangler supports local Queue development; use `wrangler dev` with the declared bindings. Local queue behavior may differ from production. Do not use production credentials or real user conversations for routine tests.

## Configuration and limits

| Setting | Required | Purpose |
|---|---:|---|
| `BOT_TOKEN` | Yes | Telegram Bot API credential |
| `WEBHOOK_SECRET` | Yes | Telegram webhook request authentication |
| `DB` | Yes | D1 update deduplication and retry state |
| `UPDATE_QUEUE` | Yes | Queue for promptly acknowledging valid webhooks |
| `YOUTUBE_API_KEY` | No | Official YouTube metadata lookup only |
| `IG_ACCESS_TOKEN` | No | Official Instagram API access token |
| `IG_USER_ID` | No | Authorized Instagram professional-account ID |
| `IG_GRAPH_API_VERSION` | No | Meta Graph API version enabled for the app, e.g. `v27.0` |

If any Instagram setting is missing, Instagram processing is disabled with an explicit message. Each Telegram user is limited to 20 updates in a fixed one-minute window; an atomic D1 bucket allows at most one limit notice in that window. A typing indicator is shown while the supported provider lookup is in progress. Provider GET requests have an 8-second per-attempt timeout and at most one retry for transient failures. Telegram sends are not blindly retried because a timeout could otherwise create duplicate messages. Queue retries are capped at three and exhausted messages go to the configured dead-letter queue. Webhook payloads are capped at 64 KiB. Telegram, Cloudflare Worker, provider quotas, message-size limits, media URL expiry, and account permissions still apply; successful delivery is not guaranteed for every URL.

The bot sends an Instagram video by passing the official API's URL to Telegram. If its host is not an Instagram CDN host, the API does not expose a video URL, or Telegram cannot retrieve the media, the bot falls back to the original permalink and explains the limitation. Meta's API may omit `media_url` for licensed/copyrighted audio and other cases, including videos on the configured account; this does not authorize an alternate downloader or bypass of Instagram's access rules.

## Tests and checks

```sh
npm test
npm run lint
npm run typecheck
npm run build
```

Tests use mocked provider/Telegram responses and do not require live credentials. Live Instagram behavior cannot be validated until a correctly configured Meta Business app, professional account, token, `instagram_business_basic` permission, and Cloudflare secrets are supplied. Likewise, YouTube metadata needs a valid YouTube Data API key.

## Privacy and authorized use

The bot processes the message text needed to recognize a supported platform URL and sends provider results to the requesting Telegram chat. It does not persist message text, URLs, media, or provider responses. D1 stores Telegram update IDs, processing status, timestamps for up to 30 days, and Telegram user/chat IDs for short-lived rate-limit buckets cleaned by the five-minute scheduled task. Logs contain event categories and update IDs, not user/chat IDs, message contents, tokens, or provider/media URLs. Do not send sensitive links to the bot. Use it only for media and accounts you are authorized to access and share, and follow Telegram, Cloudflare, Google, and Meta terms and applicable law.

This project is provided without a guarantee of uninterrupted service, error-free results, universal link support, or permission to redistribute any media.
