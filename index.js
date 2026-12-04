// 信用卡經營邏輯教練：後台 API（Cloudflare Worker + D1）
// /api/visit        POST  記錄造訪（同一個瀏覽器只算一位使用者）
// /api/score        POST  上傳測驗成績，回傳分數與排名（分數由後台重新計算）
// /api/leaderboard  GET   排行榜 ?range=week|month|all（每個暱稱只列最佳成績）
// /api/stats        GET   使用統計（人數、測驗次數、答對分布、每題答對率）
// /api/health       GET   檢查後台與排程是否正常（看 heartbeat 最後執行時間）
// scheduled()             排程：每 3 天自動執行一次，寫入 heartbeat

const QUESTIONS = 10;
// 台灣時間（UTC+8）的本月第一天，轉回 UTC 跟資料庫比較
const MONTH_START = "datetime('now','+8 hours','start of month','-8 hours')";
const RANGES = {
  week: "created_at >= datetime('now','-7 days')",
  month: `created_at >= ${MONTH_START}`,
  all: "1=1",
};

const json = (data, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache },
  });

const readBody = async (req) => {
  const text = await req.text();
  if (text.length > 2000) throw new HttpError(413, "body too large");
  try { return JSON.parse(text); } catch { throw new HttpError(400, "invalid json"); }
};

class HttpError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

const validVid = (v) => typeof v === "string" && /^[A-Za-z0-9-]{8,64}$/.test(v);

const cleanNick = (n) => {
  if (typeof n !== "string") return "";
  // 移除控制字元與前後空白，最多 12 個字
  return [...n.replace(/[\u0000-\u001f\u007f<>]/g, "").trim()].slice(0, 12).join("");
};

async function visit(req, env) {
  const { vid } = await readBody(req);
  if (!validVid(vid)) throw new HttpError(400, "invalid vid");
  await env.DB.prepare(
    `INSERT INTO visitors (vid, first_seen, last_seen, visits)
     VALUES (?1, datetime('now'), datetime('now'), 1)
     ON CONFLICT(vid) DO UPDATE SET last_seen = datetime('now'), visits = visits + 1`
  ).bind(vid).run();
  return json({ ok: true });
}

async function score(req, env) {
  const b = await readBody(req);
  const nick = cleanNick(b.nick);
  const correct = Number(b.correct);
  const seconds = Number(b.seconds);
  const answers = Array.isArray(b.answers) ? b.answers : [];

  if (!validVid(b.vid)) throw new HttpError(400, "invalid vid");
  if (!nick) throw new HttpError(400, "nick required");
  if (!Number.isInteger(correct) || correct < 0 || correct > QUESTIONS) throw new HttpError(400, "invalid correct");
  if (!Number.isInteger(seconds) || seconds < 10 || seconds > 7200) throw new HttpError(400, "invalid seconds");
  if (answers.length !== QUESTIONS || answers.filter((a) => a === true).length !== correct)
    throw new HttpError(400, "answers mismatch");

  // 同一個瀏覽器 30 秒內只能上傳一次，避免灌分
  const recent = await env.DB.prepare(
    "SELECT 1 FROM scores WHERE vid = ?1 AND created_at > datetime('now','-30 seconds') LIMIT 1"
  ).bind(b.vid).first();
  if (recent) throw new HttpError(429, "too many submissions");

  // 分數一律由後台計算：答對一題 100 分，加上時間加分（最多 200 分）
  const total = correct * 100 + (correct ? Math.max(0, 200 - seconds) : 0);
  const ans = answers.map((a) => (a === true ? "1" : "0")).join("");

  await env.DB.prepare(
    "INSERT INTO scores (vid, nick, score, correct, seconds, answers) VALUES (?1, ?2, ?3, ?4, ?5, ?6)"
  ).bind(b.vid, nick, total, correct, seconds, ans).run();

  const r = await env.DB.prepare(
    `SELECT COUNT(*) + 1 AS rank FROM (
       SELECT nick, MAX(score) AS best FROM scores GROUP BY nick
     ) WHERE best > ?1`
  ).bind(total).first();

  return json({ score: total, rank: r.rank });
}

async function leaderboard(url, env) {
  const range = RANGES[url.searchParams.get("range")] ? url.searchParams.get("range") : "all";
  const { results } = await env.DB.prepare(
    `SELECT nick, MAX(score) AS score, MAX(created_at) AS at
     FROM scores WHERE ${RANGES[range]}
     GROUP BY nick ORDER BY score DESC, at ASC LIMIT 10`
  ).all();
  return json({ range, rows: results }, 200, "public, max-age=15");
}

async function stats(env) {
  const perQ = Array.from({ length: QUESTIONS }, (_, i) =>
    `AVG(CASE WHEN substr(answers, ${i + 1}, 1) = '1' THEN 1.0 ELSE 0 END) AS q${i}`).join(", ");
  const [v, s] = await env.DB.batch([
    env.DB.prepare(
      `SELECT COUNT(*) AS visitors,
              SUM(CASE WHEN first_seen >= ${MONTH_START} THEN 1 ELSE 0 END) AS monthNew
       FROM visitors`
    ),
    env.DB.prepare(
      `SELECT COUNT(*) AS quizzes, AVG(correct) AS avgCorrect,
              SUM(CASE WHEN correct <= 3 THEN 1 ELSE 0 END) AS d0,
              SUM(CASE WHEN correct BETWEEN 4 AND 5 THEN 1 ELSE 0 END) AS d1,
              SUM(CASE WHEN correct BETWEEN 6 AND 7 THEN 1 ELSE 0 END) AS d2,
              SUM(CASE WHEN correct BETWEEN 8 AND 9 THEN 1 ELSE 0 END) AS d3,
              SUM(CASE WHEN correct = 10 THEN 1 ELSE 0 END) AS d4,
              ${perQ}
       FROM scores`
    ),
  ]);
  const a = v.results[0], b = s.results[0];
  return json({
    visitors: a.visitors || 0,
    monthNew: a.monthNew || 0,
    quizzes: b.quizzes || 0,
    avgCorrect: b.avgCorrect || 0,
    dist: [b.d0, b.d1, b.d2, b.d3, b.d4].map((x) => x || 0),
    perQ: b.quizzes ? Array.from({ length: QUESTIONS }, (_, i) => b["q" + i] || 0) : [],
  }, 200, "public, max-age=30");
}

async function heartbeat(env) {
  await env.DB.prepare(
    `INSERT INTO heartbeat (id, ran_at) VALUES (1, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET ran_at = excluded.ran_at`
  ).run();
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      const route = `${req.method} ${url.pathname}`;
      switch (route) {
        case "POST /api/visit": return await visit(req, env);
        case "POST /api/score": return await score(req, env);
        case "GET /api/leaderboard": return await leaderboard(url, env);
        case "GET /api/stats": return await stats(env);
        case "GET /api/health": {
          const hb = await env.DB.prepare("SELECT ran_at FROM heartbeat WHERE id = 1").first();
          return json({ ok: true, lastScheduledRun: hb ? hb.ran_at + " UTC" : "尚未執行" });
        }
        default: return json({ error: "not found" }, 404);
      }
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "server error" }, 500);
    }
  },

  // 排程：由 wrangler.jsonc 的 triggers.crons 設定（每 3 天一次）
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(heartbeat(env));
  },
};
