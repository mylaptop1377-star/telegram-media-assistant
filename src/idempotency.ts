import type { Database } from "./types.js";

const PROCESSING_LEASE_SECONDS = 120;
const RETENTION_SECONDS = 30 * 24 * 60 * 60;

export async function claimUpdate(db: Database, updateId: number, now = Date.now()): Promise<boolean> {
  const timestamp = Math.floor(now / 1000);
  const result = await db
    .prepare(
      `INSERT INTO processed_updates (update_id, status, updated_at)
       VALUES (?, 'processing', ?)
       ON CONFLICT(update_id) DO UPDATE SET
         status = 'processing',
         updated_at = excluded.updated_at
       WHERE status = 'pending'
          OR (status = 'processing' AND updated_at <= ?)`,
    )
    .bind(updateId, timestamp, timestamp - PROCESSING_LEASE_SECONDS)
    .run();
  return result.meta.changes > 0;
}

export async function setUpdateStatus(
  db: Database,
  updateId: number,
  status: "pending" | "done",
  now = Date.now(),
): Promise<void> {
  await db
    .prepare("UPDATE processed_updates SET status = ?, updated_at = ? WHERE update_id = ?")
    .bind(status, Math.floor(now / 1000), updateId)
    .run();
}

export async function pruneCompletedUpdates(db: Database, now = Date.now()): Promise<void> {
  await db
    .prepare("DELETE FROM processed_updates WHERE updated_at < ?")
    .bind(Math.floor(now / 1000) - RETENTION_SECONDS)
    .run();
}
