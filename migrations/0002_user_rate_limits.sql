CREATE TABLE IF NOT EXISTS user_rate_limits (
  user_id INTEGER PRIMARY KEY,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL,
  notified INTEGER NOT NULL DEFAULT 0 CHECK (notified IN (0, 1))
);
