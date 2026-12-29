import type { Database } from "./types.js";

const REQUESTS_PER_MINUTE = 20;

export async function consumeUserRateLimit(
  db: Database,
  userId: number,
  now = Date.now(),
): Promise<{ allowed: boolean; shouldNotify: boolean }> {
  const windowStart = Math.floor(now / 60_000);
  const result = await db
    .prepare(
      `INSERT INTO user_rate_limits (user_id, window_start, request_count, notified)
       VALUES (?, ?, 1, 0)
       ON CONFLICT(user_id) DO UPDATE SET
         window_start = CASE
           WHEN user_rate_limits.window_start < excluded.window_start THEN excluded.window_start
           ELSE user_rate_limits.window_start
         END,
         request_count = CASE
           WHEN user_rate_limits.window_start < excluded.window_start THEN 1
           ELSE user_rate_limits.request_count + 1
         END,
         notified = CASE
           WHEN user_rate_limits.window_start < excluded.window_start THEN 0
           ELSE user_rate_limits.notified
         END
       WHERE user_rate_limits.window_start < excluded.window_start
          OR user_rate_limits.request_count < ?`,
    )
    .bind(userId, windowStart, REQUESTS_PER_MINUTE)
    .run();

  if (result.meta.changes > 0) return { allowed: true, shouldNotify: false };

  const notice = await db
    .prepare(
      "UPDATE user_rate_limits SET notified = 1 WHERE user_id = ? AND window_start = ? AND notified = 0",
    )
    .bind(userId, windowStart)
    .run();
  return { allowed: false, shouldNotify: notice.meta.changes > 0 };
}

export async function pruneRateLimitRows(db: Database, now = Date.now()): Promise<void> {
  await db
    .prepare("DELETE FROM user_rate_limits WHERE window_start <= ?")
    .bind(Math.floor(now / 60_000) - 5)
    .run();
}
