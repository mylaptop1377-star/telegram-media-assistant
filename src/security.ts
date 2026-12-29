const TELEGRAM_SECRET_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

export function isValidTelegramWebhookSecret(value: string | undefined): value is string {
  return typeof value === "string" && TELEGRAM_SECRET_PATTERN.test(value);
}

export async function isWebhookRequestAuthorized(
  provided: string | null,
  expected: string | undefined,
): Promise<boolean> {
  if (!isValidTelegramWebhookSecret(expected) || !provided) return false;
  const encoder = new TextEncoder();
  const [providedDigest, expectedDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(providedDigest);
  const right = new Uint8Array(expectedDigest);
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}
