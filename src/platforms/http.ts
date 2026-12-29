export type Fetcher = typeof fetch;

export async function officialGet(url: URL, fetcher: Fetcher = fetch): Promise<Response> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response: Response;
    try {
      response = await fetcher(url, { method: "GET", signal: AbortSignal.timeout(8000) });
    } catch (error) {
      if (attempt === 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 200));
      continue;
    }
    if (response.status < 500 && response.status !== 429) return response;
    if (attempt === 1) return response;
    const retryAfter = Number(response.headers.get("retry-after"));
    const delay = Number.isFinite(retryAfter) ? Math.min(Math.max(retryAfter, 0), 2) * 1000 : 200;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw new Error("Official provider request failed");
}
