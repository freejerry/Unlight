# covmd.py ROWS > COVERAGE.md: per-command table from covtable.py rows plus the Flash source notes below.
import sys,collections
NOCALL='劇本比對（Flash 有送出函式，但原版畫面不會呼叫）'
RARE='劇本比對（Flash 有入口，需特殊情境，本輪未觸發）'
notes={
 ('Lobby','cs_request_friend_list'):(NOCALL,'Flash 的好友清單走 Data 的同名命令（DataCtrl），Lobby 版沒有呼叫點'),
 ('Lobby','cs_lobby_chara_dialogue_start'):(NOCALL,'TalkButton 的顯示在 LobbyView 被註解'),
 ('Lobby','cs_clamps_click'):(NOCALL,'只在 Clamps 出現後可點，而出現檢查在 LobbyView 被註解'),
 ('Lobby','cs_clamps_appear_check'):(NOCALL,'LobbyView 中的呼叫被註解'),
 ('Lobby','cs_deck_max_check'):(NOCALL,'LobbyCtrl.deckMaxCheck 沒有呼叫點'),
 ('Lobby','cs_request_sale_limit_info'):(RARE,'只在特價期間結束時由 Avatar.saleFinishCheck 送出'),
 ('Data','cs_friend_invite'):(NOCALL,'DataCtrl.friendInvite 沒有呼叫點'),
 ('Data','cs_get_profound'):(NOCALL,'RaidView 用 RaidData 的同名命令'),
 ('Quest','cs_avatar_update_check'):(NOCALL,'QuestView 用 Lobby 的同名命令'),
 ('Quest','cs_request_quest_map_info'):(NOCALL,'呼叫處被註解'),
 ('Quest','cs_avatar_buy_item'):(NOCALL,'商店面板的 ctrl 是 LobbyCtrl，買東西走 Lobby'),
 ('Quest','cs_get_quest_log_page_info'):(NOCALL,'SocialLog 在 QuestView 只建立不顯示'),
 ('Quest','cs_debug_code'):(NOCALL,'除錯版鍵盤指令'),
 ('Game','cs_debug_code'):(NOCALL,'除錯版鍵盤指令'),
 ('Raid','cs_debug_code'):(NOCALL,'除錯版鍵盤指令；Raid 對戰劇本有紀錄'),
 ('Match','cs_achievement_clear_check'):(NOCALL,'MatchView 中的呼叫被註解'),
 ('Match','cs_quickmatch_cancel'):(RARE,'只在排名頻道的快速比賽等待畫面；新前端回歸案例 quick-cancel 已跑'),
 ('Match','cs_room_delete'):(RARE,'只在對戰開始前對手斷線（Game 錯誤 OPPONENT_LOGOUT）時送出'),
 ('Watch','cs_start_ok'):(NOCALL,'WatchCtrl.startOk 沒有呼叫點（觀戰開始由 cs_watch_command_get_start 帶動）'),
 ('Watch','cs_watch_cancel'):(RARE,'只在觀戰等待畫面按取消'),
 ('Raid','cs_request_notice'):(NOCALL,'RaidView 用 RaidData 的同名命令（已用 Flash 補驗）'),
 ('Raid','cs_request_update_inventory'):(NOCALL,'同上'),
 ('Raid','cs_give_up_profound'):(NOCALL,'同上'),
 ('Raid','cs_check_vanish_profound'):(NOCALL,'同上'),
 ('Raid','cs_check_profound_reward'):(NOCALL,'同上'),
 ('RaidChat','cs_update_boss_hp'):(NOCALL,'RaidView 用 RaidData 的同名命令（已用 Flash 補驗）'),
 ('RaidData','cs_request_ranking_list'):(NOCALL,'渦排名走 RaidRank 的同名命令（已用 Flash 補驗）'),
 ('RaidData','cs_send_profound_friend'):(NOCALL,'RaidDataCtrl.sendProfoundFriend 沒有呼叫點'),
 ('RaidRank','cs_get_profound_result_ranking'):(RARE,'只在渦結束時的排名通知（type 18）出現時送出；手動塞入通知未觸發'),
}
for sv in ['Auth','Game','Match','Chat','Watch','RaidChat','RaidData','RaidRank']:
  notes.setdefault((sv,'logout'),(NOCALL,'這個服務的 exit() 只關閉連線（Server.exit），logout() 只建立不送出；只有 Lobby、Data、Quest、Raid、GlobalChat 的 exit() 會送 logout'))
lab={'FE':'新前端實際流程','FLASH':'原版 Flash 實際操作（兩版同步）','SCRIPT-noUI':'劇本比對（Flash 有送出函式但沒有畫面入口）','SCRIPT-nosender':'劇本比對（Flash 沒有送出函式）'}
rows=[l.split()[:3] for l in open(sys.argv[1]) if l.strip()]
out=collections.OrderedDict(); cnt=collections.Counter()
for sv,n,cat in rows:
  if cat=='SCRIPT-flashUI':
    if (sv,n) not in notes: raise SystemExit(f'no note for {sv} {n}')
    c,why=notes[(sv,n)]
  else: c,why=lab[cat],''
  cnt[c]+=1; out.setdefault(sv,[]).append((n,c,why))
P=print
P('# Unlight 原版命令覆蓋清單（Ruby → Rust）\n')
P('2026-12-04。範圍：原版 13 個服務 `app/server/src/protocol/command/*command.rb` 中啟用的 258 個接收命令。')
P('每個命令只歸入最強的一類：新前端 > 原版 Flash > 劇本。所有類別都在原版 Ruby 與 Rust 上以同一份資料庫並排執行，比對回覆（逐值與原始位元組）與全部資料表。\n')
P('## 總覽\n\n| 類別 | 數量 |\n|---|---|')
for k in [lab['FE'],lab['FLASH'],RARE,NOCALL,lab['SCRIPT-noUI'],lab['SCRIPT-nosender']]: P(f'| {k} | {cnt[k]} |')
P('\n說明：')
P('- Game 與 Raid 對戰中的 20 個命令（移動、撤回、轉牌、換角、獎勵遊戲、`cs_debug_code`）以 `duel/` 的劇本在兩版上留下命令紀錄，回覆與資料表相同（見 `duel/README.md`）。')
P('- 原版 Flash 補驗（`flash/`）：兩個 Ruffle 視窗分別連 Ruby 與 Rust，同步點擊，每一步後比對全部資料表。2026-12-04 加做 Raid（聊天、頭目對戰、設定、通知、更新、放棄、到期消滅、擊破頭目後的擊破／獎勵／結果排名通知）、Lobby（好友刪除、封鎖、配件丟棄、到期檢查）、Quest 搜尋到期、建立角色與教學、Match 開房到對戰結束、對手未進對戰就斷線時的刪房、排名頻道快速比賽取消、特價到期時的剩餘時間查詢、觀戰（頻道 watch_mode=1，進入、觀戰聊天、離開；兩人已進房但未開打時進觀戰等待再取消）。資料表全部相同。')
P('- 「原版畫面不會呼叫」：逐一查原版 Flash 原始碼，送出函式存在但畫面沒有呼叫點（呼叫被註解，或畫面改用另一個服務的同名命令）。這些命令在劇本比對中兩版相同。')
P('- 補驗中只見到時序或未固定亂數造成的差異：渦分數的亂數加分；Flash 倒數到渦關閉時才送的消滅檢查（兩版各自的關閉時間不同，之後以探針送同一命令，兩版都改成擊破後消滅）；頻道人數由 60 秒計時器更新；兩人同時離開對戰時誰先斷線、誰扣免費對戰次數；未固定種子的 Flash 對戰回合數與寶石數。邏輯相同。\n')
for sv,items in out.items():
  P(f'## {sv}（{len(items)}）\n\n| 命令 | 驗證方式 | 備註 |\n|---|---|---|')
  for n,c,why in items: P(f'| `{n}` | {c} | {why} |')
  P()
print(cnt,file=sys.stderr)
