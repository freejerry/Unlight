# 新 Supabase 專案的資料表與主資料

- `schema.sql`：`unlight-admin copy-db` 建出的 PostgreSQL 結構（pg_dump --schema-only，含記錄 SQLite 宣告型別的欄位註解）。
- `seed-function/index.ts`：一次性的 Edge Function。在空的專案裡用專案自己的 `SUPABASE_DB_URL`，於同一個交易中建立結構並灌入
  `supabase-seed/unlight-data.sql.gz`（分支 claude/project-thread-7wkeeg 的固定提交），兩個檔案都檢查 sha256。public 已有資料表時不做任何事。
  用完後把函式換成回 410 的空殼。
- 灌完後：每個資料表啟用 RLS（不加政策，Data API 讀不到；伺服器用資料表擁有者連線），並加上 Match 頻道一列（見 `../render/README.md`）。
