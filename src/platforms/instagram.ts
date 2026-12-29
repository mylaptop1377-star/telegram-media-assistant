import { instagramPermalinkMatches, type PlatformLink } from "./urls.js";
import { officialGet, type Fetcher } from "./http.js";

export type InstagramLookup =
  | { ok: true; mediaUrl: string }
  | { ok: false; reason: "not_configured" | "not_found" | "unsupported" | "unavailable" };

interface InstagramApiResponse {
  data?: Array<{
    media_type?: string;
    media_url?: string;
    permalink?: string;
  }>;
}

function isInstagramMediaUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    return (
      url.protocol === "https:" &&
      (hostname === "cdninstagram.com" ||
        hostname.endsWith(".cdninstagram.com") ||
        hostname === "fbcdn.net" ||
        hostname.endsWith(".fbcdn.net"))
    );
  } catch {
    return false;
  }
}

export async function lookupAuthorizedInstagramVideo(
  link: PlatformLink,
  config: {
    accessToken?: string;
    userId?: string;
    apiVersion?: string;
  },
  fetcher: Fetcher = fetch,
): Promise<InstagramLookup> {
  if (
    link.platform !== "instagram" ||
    !/^[A-Za-z0-9_-]{5,32}$/.test(link.shortcode) ||
    !["p", "reel", "reels"].includes(link.kind)
  ) {
    return { ok: false, reason: "not_found" };
  }
  if (!config.accessToken || !config.userId || !config.apiVersion) {
    return { ok: false, reason: "not_configured" };
  }
  if (!/^v\d+\.\d+$/.test(config.apiVersion) || !/^\d+$/.test(config.userId)) {
    return { ok: false, reason: "not_configured" };
  }

  const endpoint = new URL(`https://graph.instagram.com/${config.apiVersion}/${config.userId}/media`);
  endpoint.searchParams.set("fields", "media_type,media_url,permalink");
  endpoint.searchParams.set("limit", "100");
  endpoint.searchParams.set("access_token", config.accessToken);

  try {
    const response = await officialGet(endpoint, fetcher);
    if (!response.ok) return { ok: false, reason: "unavailable" };
    const payload = (await response.json()) as InstagramApiResponse;
    const media = payload.data?.find(
      (item) => item.permalink && instagramPermalinkMatches(item.permalink, link),
    );
    if (!media) return { ok: false, reason: "not_found" };
    if (media.media_type !== "VIDEO") return { ok: false, reason: "unsupported" };
    if (!media.media_url || !isInstagramMediaUrl(media.media_url)) {
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, mediaUrl: media.media_url };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
