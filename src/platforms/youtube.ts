import { officialGet, type Fetcher } from "./http.js";

export type YouTubeLookup =
  | { ok: true; title: string; channel: string }
  | { ok: false; reason: "not_configured" | "not_found" | "unavailable" };

interface YouTubeApiResponse {
  items?: Array<{
    snippet?: { title?: string; channelTitle?: string };
  }>;
}

export async function lookupYouTubeVideo(
  videoId: string,
  apiKey: string | undefined,
  fetcher: Fetcher = fetch,
): Promise<YouTubeLookup> {
  if (!apiKey?.trim()) return { ok: false, reason: "not_configured" };
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return { ok: false, reason: "not_found" };

  const endpoint = new URL("https://youtube.googleapis.com/youtube/v3/videos");
  endpoint.searchParams.set("part", "snippet");
  endpoint.searchParams.set("id", videoId);
  endpoint.searchParams.set("key", apiKey);

  try {
    const response = await officialGet(endpoint, fetcher);
    if (!response.ok) return { ok: false, reason: "unavailable" };
    const payload = (await response.json()) as YouTubeApiResponse;
    const snippet = payload.items?.[0]?.snippet;
    if (!snippet?.title || !snippet.channelTitle) return { ok: false, reason: "not_found" };
    return { ok: true, title: snippet.title, channel: snippet.channelTitle };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
