import { describe, expect, it, vi } from "vitest";
import { extractPlatformUrl, instagramPermalinkMatches, parsePlatformUrl } from "../src/platforms/urls.js";
import { lookupAuthorizedInstagramVideo } from "../src/platforms/instagram.js";
import { lookupYouTubeVideo } from "../src/platforms/youtube.js";

describe("platform URL parsing", () => {
  it.each([
    ["https://www.youtube.com/watch?v=abcdefghijk", "youtube"],
    ["https://youtu.be/abcdefghijk", "youtube"],
    ["https://youtube.com/shorts/abcdefghijk", "youtube"],
    ["https://www.instagram.com/reel/Abc_12345/", "instagram"],
    ["https://instagram.com/p/Abc_12345/?utm_source=test", "instagram"],
  ])("recognizes supported link %s", (url, platform) => {
    expect(parsePlatformUrl(url)?.platform).toBe(platform);
  });

  it.each([
    "https://youtube.com.attacker.example/watch?v=abcdefghijk",
    "https://youtube.com@attacker.example/watch?v=abcdefghijk",
    "http://www.youtube.com/watch?v=abcdefghijk",
    "https://youtube.com:8443/watch?v=abcdefghijk",
    "https://instagram.com/accounts/login/",
    "https://instagram.com/p/abc/",
    "https://127.0.0.1/",
  ])("rejects non-platform or unsupported URL %s", (url) => {
    expect(parsePlatformUrl(url)).toBeNull();
  });

  it("extracts a single platform link and rejects ambiguous messages", () => {
    expect(extractPlatformUrl("Mana video: https://youtu.be/abcdefghijk.")).toMatchObject({
      platform: "youtube",
      videoId: "abcdefghijk",
    });
    expect(
      extractPlatformUrl("https://youtu.be/abcdefghijk https://instagram.com/reel/Abc_12345/"),
    ).toBeNull();
    expect(extractPlatformUrl("https://example.com/")).toBeNull();
  });

  it("matches an Instagram permalink by approved path and code only", () => {
    const link = parsePlatformUrl("https://instagram.com/reel/Abc_12345/");
    expect(link).not.toBeNull();
    if (!link) return;
    expect(instagramPermalinkMatches("https://www.instagram.com/reel/Abc_12345/?x=1", link)).toBe(true);
    expect(instagramPermalinkMatches("https://instagram.com/reels/Abc_12345/", link)).toBe(true);
    expect(instagramPermalinkMatches("https://instagram.com/p/Abc_12345/", link)).toBe(false);
    expect(instagramPermalinkMatches("https://instagram.com.evil.example/reel/Abc_12345/", link)).toBe(false);
  });
});

describe("official provider adapters", () => {
  it("reports missing YouTube credentials without making any request", async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(lookupYouTubeVideo("abcdefghijk", undefined, fetcher)).resolves.toEqual({
      ok: false,
      reason: "not_configured",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uses only the official YouTube Data API host and reports provider failures", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 403 }));
    await expect(lookupYouTubeVideo("abcdefghijk", "test-key", fetcher)).resolves.toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(String(fetcher.mock.calls[0]?.[0])).toBe(
      "https://youtube.googleapis.com/youtube/v3/videos?part=snippet&id=abcdefghijk&key=test-key",
    );
  });

  it("does not fetch an Instagram permalink when official access is unconfigured", async () => {
    const link = parsePlatformUrl("https://instagram.com/reel/Abc_12345/");
    const fetcher = vi.fn<typeof fetch>();
    if (!link) throw new Error("expected valid test link");
    await expect(lookupAuthorizedInstagramVideo(link, {}, fetcher)).resolves.toEqual({
      ok: false,
      reason: "not_configured",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects a provider-returned media URL outside Instagram CDN hosts", async () => {
    const link = parsePlatformUrl("https://instagram.com/reel/Abc_12345/");
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        data: [
          {
            media_type: "VIDEO",
            permalink: "https://www.instagram.com/reel/Abc_12345/",
            media_url: "https://example.com/video.mp4",
          },
        ],
      }),
    );
    if (!link) throw new Error("expected valid test link");
    await expect(
      lookupAuthorizedInstagramVideo(
        link,
        { accessToken: "test-token", userId: "12345", apiVersion: "v24.0" },
        fetcher,
      ),
    ).resolves.toEqual({ ok: false, reason: "unavailable" });
    expect(new URL(String(fetcher.mock.calls[0]?.[0])).hostname).toBe("graph.instagram.com");
  });

  it("returns an official authorized Instagram video URL when exposed by the API", async () => {
    const link = parsePlatformUrl("https://instagram.com/reel/Abc_12345/");
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        data: [
          {
            media_type: "VIDEO",
            permalink: "https://www.instagram.com/reel/Abc_12345/",
            media_url: "https://scontent.cdninstagram.com/video.mp4",
          },
        ],
      }),
    );
    if (!link) throw new Error("expected valid test link");
    await expect(
      lookupAuthorizedInstagramVideo(
        link,
        { accessToken: "test-token", userId: "12345", apiVersion: "v27.0" },
        fetcher,
      ),
    ).resolves.toEqual({
      ok: true,
      mediaUrl: "https://scontent.cdninstagram.com/video.mp4",
    });
  });
});
