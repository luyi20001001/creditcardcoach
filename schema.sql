-- 信用卡經營邏輯教練：D1 資料表
-- 在 Cloudflare D1 的 Console 貼上整段執行一次即可（重複執行也不會出錯）

CREATE TABLE IF NOT EXISTS visitors (
  vid        TEXT PRIMARY KEY,          -- 瀏覽器隨機 ID（不含個資）
  first_seen TEXT NOT NULL,             -- 第一次造訪（UTC）
  last_seen  TEXT NOT NULL,             -- 最近一次造訪（UTC）
  visits     INTEGER NOT NULL DEFAULT 1 -- 造訪次數
);

CREATE TABLE IF NOT EXISTS scores (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  vid        TEXT NOT NULL,
  nick       TEXT NOT NULL,
  score      INTEGER NOT NULL,
  correct    INTEGER NOT NULL,
  seconds    INTEGER NOT NULL,
  answers    TEXT NOT NULL,             -- 10 碼，例如 1101111011（1=答對）
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_scores_created ON scores (created_at);
CREATE INDEX IF NOT EXISTS idx_scores_nick ON scores (nick, score);
CREATE INDEX IF NOT EXISTS idx_scores_vid ON scores (vid, created_at);

CREATE TABLE IF NOT EXISTS heartbeat (
  id     INTEGER PRIMARY KEY CHECK (id = 1),
  ran_at TEXT NOT NULL                  -- 排程最後一次執行時間（UTC）
);
