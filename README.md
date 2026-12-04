# 信用卡經營邏輯教練（card-coach）

互動式教學網頁加上排行榜和使用統計後台，部署在 **Cloudflare Workers + D1**。

```
card-coach/
├─ public/index.html   ← 前端網頁（就是你在 Claude 上看到的那一頁）
├─ src/index.js        ← 後台 API（排行榜、統計、排程）
├─ schema.sql          ← 資料庫資料表
├─ wrangler.jsonc      ← Cloudflare 設定（資料庫綁定、每 3 天排程）
├─ package.json
└─ .gitignore
```

---

## 部署步驟（全程用網頁操作，不需要裝任何軟體）

### Step 1｜上傳到 GitHub
1. 到 GitHub 按 **New repository**，名稱填 `card-coach`（Private 也可以），按 **Create repository**。
2. 在新 repo 頁面點 **uploading an existing file**。
3. 把解壓縮後 `card-coach` 資料夾**裡面**的所有檔案和資料夾一起拖進去（`public`、`src` 資料夾也要拖，結構要和上面一樣）。
   - 提醒：`.gitignore` 是隱藏檔，Mac 按 `Cmd + Shift + .` 就能看到。沒有上傳也不影響運作。
4. 按 **Commit changes**。

### Step 2｜建立 D1 資料庫
1. 登入 Cloudflare Dashboard，左側選單找到 **Storage & Databases → D1**。
2. 按 **Create database**，名稱填 `card-coach-db`，按 **Create**。
3. 建好後，在資料庫頁面複製 **Database ID**（一長串英數字）。
4. 進入這個資料庫的 **Console** 分頁，把 `schema.sql` 的內容整段貼上，按 **Execute**。
   - 看到三張表 `visitors`、`scores`、`heartbeat` 就成功了。

### Step 3｜把 Database ID 填進設定檔
1. 回到 GitHub repo，打開 `wrangler.jsonc`，按右上角的鉛筆圖示（Edit）。
2. 把 `"database_id": "請貼上你的-D1-Database-ID"` 換成剛剛複製的 ID。
3. 按 **Commit changes**。

### Step 4｜Cloudflare 連接 GitHub 並部署
1. Cloudflare Dashboard → **Workers & Pages** → **Create** → 選 **Import a repository**（連接 GitHub）。
2. 第一次使用要授權 Cloudflare 讀取 GitHub，選擇 `card-coach` 這個 repo。
3. 設定：
   - Project name：`card-coach`（要和 `wrangler.jsonc` 的 `name` 一樣）
   - Build command：留空
   - Deploy command：`npx wrangler deploy`（通常是預設值）
4. 按 **Deploy**，等 1～2 分鐘。
5. 完成後會得到網址：`https://card-coach.<你的子網域>.workers.dev`

> 之後只要在 GitHub 修改檔案並 Commit，Cloudflare 就會**自動重新部署**。

### Step 5｜驗收
| 檢查項目 | 怎麼看 |
|---|---|
| 網頁正常 | 打開 workers.dev 網址 |
| 後台連線 | 排行榜上方的說明變成「即時排行榜：每個暱稱只列最佳成績。」 |
| API 正常 | 打開 `網址/api/health`，看到 `{"ok":true,...}` |
| 排程已設定 | Workers & Pages → card-coach → **Settings → Trigger events**，可以看到 `17 3 */3 * *` |
| 排程有執行 | 3 天後再開 `/api/health`，`lastScheduledRun` 會出現時間 |

---

## 每 3 天自動執行的排程（Cron Trigger）
設定在 `wrangler.jsonc`：
```jsonc
"triggers": { "crons": ["17 3 */3 * *"] }
```
- 意思是：每 3 天的 03:17 UTC（台灣時間 11:17）執行一次。
- 會執行 `src/index.js` 裡的 `scheduled()`，寫一筆 heartbeat 到資料庫，讓資料庫定期有活動，也方便你確認系統還活著。
- 想改頻率，就改這行，例如每天一次：`"17 3 * * *"`。
- Cloudflare Workers 和 D1 的免費方案不會因為沒人使用而暫停。會因閒置被暫停的通常是 Supabase 免費專案，或 GitHub Actions 的排程（repo 60 天沒有活動就會被停用）。這個專案沒有用到它們，排程跑在 Cloudflare 自己的 Cron 上。

---

## 資料與隱私
- 不需要登入，只用瀏覽器產生的隨機 ID 計算人數，不收集個資。
- 暱稱最多 12 個字，系統會過濾特殊符號；分數由後台重新計算，前端無法竄改。
- 同一個瀏覽器 30 秒內只能上傳一次成績。
- 想清除測試資料：在 D1 Console 執行 `DELETE FROM scores; DELETE FROM visitors;`

## 要刪掉某個不當暱稱
在 D1 Console 執行：
```sql
DELETE FROM scores WHERE nick = '要刪除的暱稱';
```

## （選用）Cloudflare Web Analytics
想看流量來源、熱門頁面等數據：
Cloudflare Dashboard → **Web Analytics** → **Add a site** → 填入網址 → 複製它給的 `<script>` 程式碼，貼到 `public/index.html` 的 `</body>` 前面，Commit 即可。免費，而且不使用 cookie。

## 本機測試（選用，需要安裝 Node.js）
```bash
npm install
npx wrangler d1 execute card-coach-db --local --file=./schema.sql
npm run dev        # 打開 http://localhost:8787
curl "http://localhost:8787/cdn-cgi/handler/scheduled"   # 手動觸發排程測試
```
