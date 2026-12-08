# 第十二輪盲審：整檔重讀其餘檔案（rust-backend c0c9197）

第 10、11 輪已經重讀過所有修補過的檔案。這一輪把其餘只在第 1–8 輪審過的檔案也從頭到尾重讀一次，範圍如下：

- 技能：feats1、feats2，共 342 個分支
- 被動技能、陷阱與技能核心：passives、feats、feat、override_feats、traps
- 技能表 feat_table：512 個常數、821 個技能本體，直接拿 Ruby 2.7.8 的求值結果比對
- 對戰：duel_ctrl，以及 rule/ 下的 chara、ai、deck、event、duel、mod、num、defs
- 資料層：live_avatar_profound、live_avatar_duel、dialogue、model、watch_duel
- 啟動與連線：main、session、client、constants、admin、flashpolicy
- 兩個 crate：protocol 與 SRP

依盲審規則跳過改寫者的比對工具：probe、quest-sim、duel-trace、trace.rs、tests.rs。完整報告在 `r12/*.md`。

到這一輪為止，Rust 後端的每個檔案都已經至少整檔重讀過一次。

## 結果：沒有高嚴重度，1 個中嚴重度，5 個低嚴重度

### 中：角色索引為負數時，`on_buff` 會讓對戰凍結
- **觸發**：改過的 client 送出 `cs_chara_change(-1)`。之前針對負索引的修正保留了原始的 -1。
- **Rust**：`rule/chara.rs:383` 的 `a(1).i() as usize` 把 -1 轉成 usize::MAX，`self.charas[target][index]` 因此 panic，事件鏈中斷，對戰凍結。這一行我已親自看過。
- **Ruby**：`chara_card.rb` 接受負數索引，對 `chara_cards[-1]` 上 buff，對戰繼續進行。
- 這是負索引修正漏掉的路徑。

### 低
1. **SRP 的 `ruby_hex` 仍會去掉 Unicode 空白**（unlight-srp/src/lib.rs:31 `trim_start`）。Ruby 的 `String#hex` 只跳過 ASCII 空白。
   - 改過的 client 若送出 `"　"+hex` 當公鑰，Ruby 解析出 A = 0，Rust 解析出 A = hex，兩邊的登入結果因此不同。
   - live_avatar_money.rs 裡的同一段程式在第二輪已經修好，這一份漏掉了。
2. **牌組等級為負數時，Rust 在 exp 寫入後拋錯**（live_avatar_duel.rs:127）。Ruby 取表尾的值，照常繼續。
   - avatar 等級表在第九輪已經改用 `ruby_index`，牌組等級表漏掉了。
3. **`send_prf_info` 遇到 NULL 的 deck status 會拋錯**（live_avatar_profound.rs:153）。Rust 只檢查 `events_off`，Ruby 則只在有登記 handler 的伺服器（Raid、RaidData）才會出錯。
   - 經由 Lobby 的渦道具這條路徑，Rust 會中止道具使用。
   - 這一點更正了第二輪 N-b「觸發不到」的判斷。
4. **對話權重總和為負數時，`World::rand` 會選出不同的對話**（dialogue.rs:104）。這需要資料錯誤，權重預設值是 1。
5. **`use_feat_event` 收到 nil 技能 id 時 Rust panic，Ruby 回傳 nil**（feats.rs:350）。實際觸發不到。

### 第十一輪的待查項目：`World::rand(n<=0)`
逐一列出所有呼叫點後：
- **n < 0**：出廠資料下不會發生，唯一例外是上面第 4 點的資料錯誤情境。
- **n == 0**：確實會發生。但兩邊都會消耗一個浮點亂數，結果也都只用來索引空集合，所以亂數序列和行為都一致。

### 狀態更新
- 第一輪的 H1、H2、M1、M2、M5 與 14-A #1、#4 都仍維持修好的狀態。
- Flash policy 改成每次連線都重讀檔案，第一輪的 F18 算部分修好。
- 這一輪沒有發現任何修正互相抵觸。
