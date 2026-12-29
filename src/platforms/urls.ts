export type PlatformLink =
  | { platform: "youtube"; videoId: string; url: string }
  | { platform: "instagram"; shortcode: string; kind: "p" | "reel" | "reels"; url: string };

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const INSTAGRAM_CODE = /^[A-Za-z0-9_-]{5,32}$/;

function isHttpsPlatformUrl(value: string, hosts: string[]): URL | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      !hosts.includes(url.hostname.toLowerCase()) ||
      url.username !== "" ||
      url.password !== "" ||
      (url.port !== "" && url.port !== "443")
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

export function parsePlatformUrl(value: string): PlatformLink | null {
  const youtubeUrl = isHttpsPlatformUrl(value, [
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "youtu.be",
  ]);
  if (youtubeUrl) {
    let videoId: string | null = null;
    if (youtubeUrl.hostname === "youtu.be") {
      const parts = youtubeUrl.pathname.split("/").filter(Boolean);
      if (parts.length === 1) videoId = parts[0] ?? null;
    } else if (youtubeUrl.pathname === "/watch") {
      videoId = youtubeUrl.searchParams.get("v");
    } else {
      const parts = youtubeUrl.pathname.split("/").filter(Boolean);
      if (parts.length === 2 && ["shorts", "embed", "live"].includes(parts[0] ?? "")) {
        videoId = parts[1] ?? null;
      }
    }
    if (videoId && YOUTUBE_ID.test(videoId)) {
      return { platform: "youtube", videoId, url: youtubeUrl.toString() };
    }
    return null;
  }

  const instagramUrl = isHttpsPlatformUrl(value, ["instagram.com", "www.instagram.com"]);
  if (!instagramUrl) return null;
  const parts = instagramUrl.pathname.split("/").filter(Boolean);
  const kind = parts[0];
  const shortcode = parts[1];
  if (
    parts.length !== 2 ||
    !kind ||
    !["p", "reel", "reels"].includes(kind) ||
    !shortcode ||
    !INSTAGRAM_CODE.test(shortcode)
  ) {
    return null;
  }
  if (kind !== "p" && kind !== "reel" && kind !== "reels") return null;
  return {
    platform: "instagram",
    shortcode,
    kind,
    url: instagramUrl.toString(),
  };
}

export function extractPlatformUrl(text: string): PlatformLink | null {
  const candidates = text.match(/https:\/\/[^\s<>]+/gi);
  if (!candidates || candidates.length !== 1) return null;
  const cleaned = (candidates[0] ?? "").replace(/[)\]},.!?;]+$/g, "");
  return parsePlatformUrl(cleaned);
}

export function instagramPermalinkMatches(permalink: string, link: PlatformLink): boolean {
  if (link.platform !== "instagram") return false;
  const candidate = isHttpsPlatformUrl(permalink, ["instagram.com", "www.instagram.com"]);
  if (!candidate) return false;
  const parts = candidate.pathname.split("/").filter(Boolean);
  const expectedKind = link.kind === "reels" ? "reel" : link.kind;
  const actualKind = parts[0] === "reels" ? "reel" : parts[0];
  return (
    parts.length === 2 &&
    actualKind === expectedKind &&
    parts[1] === link.shortcode
  );
}
