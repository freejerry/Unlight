# 第 50 輪盲審摘要（6b8ee76：歷輪未覆蓋清單彙整與深挖）

## 結論
歷輪 62 份報告、84 個「未覆蓋」段落約 210 條，去重後 90 項：31 項已覆蓋／已修／已是已知項，10 項本輪深挖（8 項無差異、2 項新差異），49 項仍開放（33 項程式碼、10 項依部署環境、6 項論證不可達）。新增 0 高、0 中、2 低，皆以未改動的 Ruby ChatServer 與 Rust chat 並跑確認。

## 新增（低）
- **R50-1 重新登入時舊連線同一輪的指令**：玩家在別處重新登入，舊連線的指令與新登入落在同一個 reactor 輪次。EM 1.2.7 `ConnectionDescriptor::Read` 不檢查已排定的關閉，所以 Ruby 推出舊連線後仍執行該指令；Chat 中舊客戶端的 `cs_message` 送到新會話 10/10、20/20（負載下間隔 0–20 ms）。Rust 多半丟棄：間隔 1 ms 0/10、最重負載 5/20、零間隔 7/10。Rust 一輪 <2 ms、Ruby 8–48 ms，差異在時間窗大小。Lobby pushout 保留 @avatar，Ruby 中舊客戶端在該輪的購買等指令仍會寫入資料庫（依程式碼推論，未跑 Lobby）。
- **R50-2 反向順序**：舊連線訊息先執行、新登入在同一輪到達時，Ruby 丟掉舊連線剛排入的回覆（0/10、0/20），Rust 因 `ctx.flush()` 立即寫出（net.rs:1184-1187）而送達（20/20）。

## 深挖無差異
Lobby create_avatar 寫入欄位、rule/*.rs 整數 `/` `%` 正負號、Watch 重播字元索引、`Channel.all_order` 同值排序（真 SQLite 200 次 0 不符）、序號內部、`FriendLink::is_blocked`（含 Ruby 自我封鎖怪癖）、`set_boss_buff` 快取 TTL、`no_event` 呼叫端。

## 最值得接著做的開放項
1. R50-1 在 Lobby 等其他服務實跑。
2. A48-2（EOF unbind 與計時器）在 Game/Match 端到端。
3. 約 40 個成就引擎呼叫點之後沒有 sync（只有 gems 會變）。
4. 技能與被動本體逐條掃描，含約 190 處 Ruby 式錯誤拋出。
5. Quest/Raid 開始失敗或重新協商失敗後的世界狀態。

## 工具
scratchpad/r50h：不經 AuthServer 的加密登入（預設 players.state=1 與 session_key），之後可跑 Lobby/Game/Match。repo 的 crypt.rb_orig 回傳 Array 無法送加密框架，副本改回傳 String（與 r43 A 同假設）。
