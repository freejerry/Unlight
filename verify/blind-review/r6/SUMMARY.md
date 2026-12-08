# 第六輪複查：rust-backend 1990ea3

範圍：fec02d6 之後的修正，共 34 個檔案、約 1,100 行。3 位審查員複查第四、五輪仍未關閉的差異，並逐行審查約 175 個變動區塊。各區完整報告在 `r6/*.md`。

## 改寫者有異議的兩條，判定結果

1. **成就快取寫不進去（R5-1）：改寫者對，撤回 R5-1。** 這條是實際裝上 sequel 4.49、4.0，sqlite3 1.3.13 與 dalli 2.0.5，接上真的 memcached 跑出來確認的（重現腳本在 `marshal_r6/`）。
   - Sequel 在每次真正執行 UPDATE 後，會清掉 `refresh` 記下的 `@this`。所以只有「refresh 之後存檔卻什麼都沒改」時，物件裡才留著 DB handle，Marshal 會失敗，Dalli 記錄後回傳 false。
   - 加分路徑一定會改到 progress，所以快取寫得進去。
   - Rust 目前三條路徑都和 Ruby 一致：加分時寫入、progress_update 時不寫、快取沒命中時拋錯。
2. **所有伺服器都用 epoll：改寫者對。** 13 個入口檔都在 `EM.run` 前無條件呼叫 `EM.epoll`，第五輪說只有 5 個是錯的。依 EventMachine 1.2.7 的 epoll 原始碼，一個回合依序是：
   - 跑計時器。
   - 只有在回合開始時已有輸出排隊，才登記寫入事件。
   - 每條連線先讀（最多 10 個 16 KB 區塊，即使已關閉仍會派發），再寫（最多 16 頁）。
   - 同一回合內執行 unbind，丟棄沒寫出的輸出和沒讀完的輸入。

   Rust 的 net.rs 現在讀取路徑都照這個順序。仍有差異的地方見下方 N1–N4。

## 舊差異的現況

第四、五輪的差異大多已修好，包括：

- GlobalChat 協商過短、unbind 清空佇列、崩潰後仍寫出、非 UTF-8 名稱註冊。
- 快取值超過 1 MB 改成拋錯，bp_ranking_reward 的八進位與 `5e3` 寫法。
- 轉發的聊天與房間名稱改為原樣送出，Boolean 欄位，Quest 與 Raid 的牌組計數。
- 成就檢查改讀記憶體中的 avatar，好友上限的第二個角色，slot 位置為 NULL 時改為拋錯。
- 劇本支援八進位、跳脫字元與非陣列的 Panel，武器效果表缺號但該位置沒有角色卡的情況。

## 新發現：0 高、1 中低、約 9 低

**中低：N5 修正過頭。** 現在 `cpu_deck_id` 一查到過期的 CPU_DECK 就立刻拋 Record not found；Ruby 的 `get_cpu_deck` 在這裡不會拋錯，要到後面讀 `deck.cards` 時才會。結果是：

- 新增的 `ai_init`（牌組 0–3）只要 1–3 號有一副過期，這個程序裡所有 AI 對戰都會失敗。
- 敵人為 0 的 Quest 土地改成拋錯，不再過關。
- Raid 在檢查 AP 與牌組之前就拋錯，client 收不到錯誤封包。
- 這個程序自己在 init 建立的牌組也會拋錯；Ruby 會按名稱重新載入，照常繼續。

**低：**

- **N1 計時器關閉連線（Game/Match 的 CheckSec）**：Rust 用 `flush_all` 把整個積壓的輸出寫出，也沒有讀取待處理的輸入。EM 會先派發最多 10 個區塊的輸入，其中的 negotiation 可能讓 unbind 再登出一次，再寫最多 16 頁。
- **N2 收到 TERM 時**：Rust 會寫出佇列裡的封包，Ruby 的 teardown 不寫。
- **N3 競態**：連線關閉到 unbind 之間，CheckSec 仍可能送進去，連帶寫出本該丟棄的積壓輸出。
- **N4 近似處理**：Rust 假設 socket 永遠可寫、不處理部分寫入，CheckSec 一次送給所有連線（Ruby 依 check list 的順序）。
- **N6 等級為負**：Ruby 取 `LEVEL_EXP_TABLE[-1]`，Rust 拋錯。觸發不到。
- **劇本 N1**：Panel 文字裡的空巢狀陣列被 Rust 丟掉，Ruby 保留成空元素（`",a"` 對 `"a"`）。
- **劇本 N2**：空白的 `FlagSet:` 或 `GiveItem:` 行會讓 Rust 整份劇本在對話開始時失敗；Ruby 要執行到那一行才會出錯。另外，`0o` 與 `:1a` 這兩種寫法 Ruby 會拒絕，Rust 卻接受。
- **劇本仍不支援的 Ruby 寫法**：常數、方法呼叫、浮點數、hash、`\u` 跳脫等。目前沒有出貨的劇本。
- **其他**：TG_OWN_CARD 缺少 id 時仍以 0 查詢，Ruby 是 `level IS NULL`；日誌文字的差異；已知的測試掛鉤。
