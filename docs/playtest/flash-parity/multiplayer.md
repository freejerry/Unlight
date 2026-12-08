# Unlight 原版多人對戰與襲擊盤點

來源與素材盤點以整合工作樹 `cc2ef53` 為起點。自由頻道實跑記錄補上原版在隔離 Ruby 服務中的實際行為。

## 自由頻道的新舊版實跑

隔離啟動器與 Ruffle 閘道均可加上 `--match-channel`。兩邊使用相同的埠偏移。原版 SQLite 測試底庫的頻道表為空，由原版 Ruby 模型建立一筆自由頻道，再啟動 Match、Chat、Watch。Ruffle 依原版 Data 回覆中的四個位址選連線，閘道將指定埠轉至同一台機器的回環位址。 [Ruby 啟動器](../../../tools/legacy-server/run.py) · [頻道資料](../../../tools/legacy-server/match-channel-fixture.rb) · [閘道](../../../tools/legacy-web/serve.py) · [隔離重跑說明](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/channel-entry.md)

繁中 Flash 實跑登入 → 對戰 → 頻道 → 退出 → 重進 → 大廳。「對戰」從 Data `SC14` 讀取端點，兩次選頻道都完成 Match、Game、Chat、Watch 認證。Match 各回覆頻道 ID 1 和 24 個空房位。兩次退出各關閉四條連線，Auth、Data、Lobby 持續使用首次登入的連線。SQLite 核對 AP 5/5、100 Gems、三次免費對戰及 Deck 1。實拍比較已涵蓋頻道列表、入頻道、退出、重入和返回大廳。 [原版畫面、封包與前後資料](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-channel-entry/README.md)

新版從正式大廳接入同一路徑。原版與新版的 Data `CS12`／`SC14` 和 Match `SC3`／`CS4`／`SC5` 實跑封包一致。第一次回頻道清單送 Chat `CS9(0)` 再釋放四條頻道連線，重進使用四條新連線。第二次的原版 Ruby `SC5` 暫緩時，畫面留在可取消的載入狀態，收到原始回覆才顯示空房清單。返回大廳保留 Auth、Lobby、Data、GlobalChat，並用 SQLite 核對卡牌、戰績、Gems、AP 和免費對戰次數。 [新版截圖、封包與重跑腳本](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-channel-entry/README.md)

新版閘道使用 `--native --match-channel`，同一個原版 Ruby 啟動器使用 `--match-channel`，兩邊設定相同的埠偏移。只有 `SC14` 中四個來源位址都吻合此回環部署時，頻道卡才可連入。預設隔離資料庫空清單仍可從原大廳進出。 [新版對戰舞台](../../../source-login/match.js) · [資料與連線](../../../web-client/match-data.js) · [原版素材清單](../../../source-login/match-art/index.json)

### 自由頻道建房、等待與取消

固定繁中 Flash 的建房窗位於 `(230,200)`，320×225。原版地點選單有十項，展開顯示五列。規則 1vs1／3vs3 顯示紅心與 x2／x5。房名欄按 Enter 移到下一個控制項。取消表單沒有送出建房命令，重開仍顯示相同草稿。候房窗位於 `(270,280)`，250×105，保留背景、選中的房列、固定 Stage00 預覽及循環逐字訊息。 [原版操作與截圖](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-room-create/README.md) · [原版視覺與音效來源](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/room-create-ui-source.md) 地點選單超過五列時，右側是 Flex 預設的 16 px Halo 捲軸並以整列捲動；指標停在選單欄位上、按下或以鍵盤取得焦點時，外框與分隔線為暗紅主題色（`ComboBoxArrowSkin` 的 over／down，箭頭是 Button，UL.css 給它 `themeColor #660000`）；2026-12-05 兩版同帳號截圖確認，展開後指標移開時 Flash 回到一般外框，新版原本仍保持暗紅，已改。新版原本交給瀏覽器捲軸且沒有焦點框，現以 `flex-combo.js` 補上同一捲軸（Raid 的選單共用），與 Flash 逐像素對照一致。 [地點選單對照](/mnt/project-files/shop-quantity/match-stage-flash-vs-new.png)

原版用場地索引 1、2 各建一間 1vs1 房。Match `CS7` 依序收到帶房號的 `SC7` 與同房號的 `SC6`，並以 `CS15` 查房主與訪客的好友狀態。每次 Cancel 只送一次 `CS9`，收到同房號的刪除 `SC9` 和空內容 `SC8`。同一組四條頻道連線支援再次建房，返回大廳才關閉。原版 Ruby 的 AP 5/5、Gems 100、免費對戰 3 次、牌組與戰績前後相同，全程沒有新增 MatchLog。 [原版封包與存檔](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-room-create/proof.json) · [封包來源](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/room-create-source.md)

新版在正式對戰場景驗證相同兩輪建房與取消，核對請求欄位、房列、好友狀態、同一連線和資料庫前後值。第二次收到刪除通知後暫緩真實 `SC8`，等待面板保持可見且取消鍵停用，放行後回空房清單。新版以登入時取得的自身化身繪製房主預覽，沿用原房列聲、取消聲和頻道曲。瀏覽器的字形、按鈕細節與動畫截圖相位仍有可見差異。 [新版實跑與畫面並排](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-room-create/README.md)

- 游標網格（2026-12-05，建房窗 315 點）：房名欄是 I 形游標，兩版一致；地點／規則 ComboBox 與 ok／cancel 是 Flex 元件，沒有設 `buttonMode`，Flash 一直是箭頭，新版原本是手形，已改（觀戰退出鈕、Raid 的 Flex 按鈕與選單同步）。Ruffle 把面板九宮格畫成整張放大，所以標題白底延伸到 y270、四角花紋變大，這是已知的九宮格差異，內容座標兩版相同。

### 雙帳號選房、入房與 Game 開場

兩名一般帳號依次進入同一個隔離自由頻道，以各自的 TCP 來源登入。房主建立 `Room Alpha` 1vs1，場地索引 1。訪客指向、選取房列皆沒有入房指令，點原圖「進入」才送 `Match CS8`。入房後雙方收到同一份 24 欄滿房 `SC6`，已選房列顯示兩位玩家與 VS，右側保留先前預覽。訪客候房窗隱藏 Cancel，房主仍可見。原版與新版皆暫緩房主的真實 `Game CS4` 以核對兩種候房窗，資料庫當時有同一筆未啟動戰局，兩人 AP 5/5、Gems 100、牌組及戰績讀值相同。 [原版雙帳號實跑](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-room-join/README.md) · [訪客候房並排](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/room-join-comparisons/05-guest-joined-wait-comparison.png) · [房主候房並排](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/room-join-comparisons/06-host-full-wait-comparison.png)

房主收到 `Match SC11` 後在已認證 Game 連線送出與房號一致的 `CS4`。訪客於已認證 Game 連線等待，兩端的 `Game SC7`／`SC10` 與原版同角色、同場地的實跑逐位元組一致。放行後，Ruby 將同一筆戰局改為已啟動，兩個新舊版個案都沒有同 IP 警告。新版接到實際 Forest 場地、兩位化身、初始手牌桌、對手名稱及場地音樂。這段記錄的是最早的開場驗證；當時缺的開場台詞（OpeningPop，Match 只亮我方氣泡）、角色配音（`voice.js`）、進場轉場與場景霧帶捲動（`quest-battle-entry.js`，跟著舞台時鐘）和對戰聊天之後都已補上並實跑，見本頁後面各節與任務頁的 OpeningPop。 [新版雙帳號重跑與畫面](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-room-join/README.md) · [Game 開場來源](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-opening-source-audit.md)

十個普通房間場地已備齊原版圖層。此次補齊場地 4、5、6、8 的背景與地板，以及場地 9 的天空、循環雲層、固定背景及前景。雙帳號執行驗收本次用場地 1，新增場地經來源座標、素材雜湊及選擇性重跑驗證。 [原版場地素材清單](../../../source-login/quest-art/sources.json) · [擷取程式](../../../tools/legacy-web/extract_quest_detail_art.py)

### 真人 1vs1 首回合 Draw 與 Move

繁中 Flash 的雙帳號實跑沿用場地 1 和房主／訪客兩條 Game 連線。雙方各自送出 Ready `CS7` 後進首回合，`SC14` 各給五張行動牌，`SC15` 各給一張事件牌，對方只收到數量。兩人實際選擇前進，從各自手牌放入、撤回並重放 #5 與 #20。對手端收到的 `SC31`／`SC32` 保留索引，牌號為 0。房主先按 OK 後，雙端收到 `SC37`，訪客畫面維持牌背和可操作的 OK。訪客確認後才收到 `SC17`、公開距離 `SC40(2)` 與揭牌 `SC18`。這場雙方選用的牌都沒有移動點，距離維持 2。 [原版截圖與重跑](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-first-move/README.md) · [原版雙端封包](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-first-move/proof.json)

新版雙帳號從原連線進首回合，暫緩訪客真實 Ready 時兩端仍等候，放行後才發出首手牌。兩版每人各取五張行動牌及一張事件牌，行動牌庫由 50 降到 40。新版實測旋轉、放牌、撤回、重放及雙方確認，對手端的牌背帶著同一物件來回，只有 `SC18` 後才渲染牌面。另跑一方前進、一方待機，真正 `SC40(1)` 已更新畫面至近距離而 `SC18` 仍暫緩，兩張立繪可見且牌仍蓋牌。兩個新版實跑都核對原版 Game 身分、原始回執與戰局記錄。移動顯示限時 60 秒，Ruby 仍以 120 秒為階段期限。 [新版驗收與對照截圖](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-first-move/README.md) · [近距離、揭牌暫緩](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-first-move/distance-change/16-native-host-public-move-reveal-held.png)

原版 `SC16` 開啟移動階段時，`PhaseTimer` 從抽牌的隱藏狀態以 300 毫秒 Sine Out 淡入，雙向計時條保持滿長度。淡入完成後才開始倒數。新版沿用原時間條底圖，以同一組原版房主 `CS7 → SC16` 封包重播驗證淡入與縮短順序。[原版計時條](../../../app/client/src/view/scene/game/PhaseTimer.as#L221) · [原服首回合封包](../../../tools/legacy-web/fixtures/match-duel-traces.mjs) · [階段截圖與驗收](/workspace/shared/unlight-web-port/parity-continuation/game-move-timer-entrance/README.md)

`DuelTable` 會等移動底板及計時條的 300 毫秒入場動畫完成，再開放手牌拖放、點選、旋轉和完成鍵。方向鍵沿原本的底板控制。新版重播原版房主前兩回合，兩次都在淡入第 100 毫秒擋住手牌、旋轉和完成操作，並核對八筆正常操作封包和第二回合 `SC16` 暫緩時的抽牌畫面。 [原版輸入掛接](../../../app/client/src/view/scene/game/DuelTable.as#L509) · [第二回合淡入中](/workspace/shared/unlight-web-port/parity-continuation/game-move-input-entrance/move-input-turn2-100ms.jpg) · [動畫完成後](/workspace/shared/unlight-web-port/parity-continuation/game-move-input-entrance/move-input-turn2-ready.jpg)

用原版 Ruby 錄下的同一組 Game 封包，在新版重播訪客原地、出牌、退牌、重放和確認。暫緩 `SC18` 時，`SC40(1)` 已啟動立繪位移，敵方 #39 保持蓋牌。兩封包相連重播時，已看到揭牌和立繪位移出現在同一個瀏覽器畫格。兩種重播的六筆用戶端封包都與錄檔一致，取樣內兩張立繪保持可見。 [暫緩與放行揭牌的 Chromium 實拍](images/match-first-move-reveal.jpg)

移動箭頭沿用原版素材。Flash 的 `MoveArrow` 讓每支箭頭線性淡入 200 ms，到全亮時光暈轉為 `0xffff99`，之後用 100 ms 收掉光暈。同側相鄰箭頭相隔 100 ms 開始。原版的 `SleepThread(800)` 會以速度 1.7 縮放並取整為 470 ms。雙方移動點數異號時，從兩側最靠中央的箭頭開始，每 100 ms 啟動下一對，每對用 200 ms 線性移到舞台 x=380 並淡出。最後一對結束後再等 470 ms，剩餘箭頭各自線性淡出 200 ms，再收牌。重播原版 Ruby 1vs1 的 Game `SC18 (−2, +3)`，Chromium 驗證先消除 x=182/558，再消除 x=162/578，x=598 留到最後。另以 `(0, −2)` 驗證同側兩支。瀏覽器以 `drop-shadow` 近似 Flash `GlowFilter` 的模糊。 [瀏覽器重播](../../../tools/legacy-web/check_match_move_arrows.py) · [原版 MoveArrow](../../../app/client/src/view/scene/game/MoveArrow.as#L109) · [異號抵銷修正前後](/workspace/shared/unlight-web-port/parity-continuation/move-arrow-opposed/comparison.jpg)

同場異號移動的原版 Game 封包 `SC40(3)` 將距離從中切到遠。Flash 的 `RangeImage.setLong` 啟動繁中 `range_ch.swf` 的 `long` 子影片，第一格留白，逐個舞台停格前進至第 17 格。新版使用原素材的第 2 至 16 格，沿用第 17 格靜態圖，與立繪位移同時開始。Chromium 重播同組封包，房主的七筆操作逐位元吻合，標牌經 16 個舞台停格後於 392 毫秒停在原樣。這筆驗收涵蓋中距離至遠距離的標牌入場。[原版 ActionScript](../../../app/client/src/view/image/game/RangeImage.as#L87) · [原服封包](../../../tools/legacy-web/fixtures/match-opposed-move.json) · [新版修正前後取樣](/workspace/shared/unlight-web-port/parity-continuation/game-range-long-entrance/comparison.jpg)

中距離切近距離的原版 Game `SC40(1)` 另外核對短距標牌。繁中 `range_ch.swf` 的 `short` 從空白第 1 格開始，下一個停格仍保留空白，再由子影片自身播放至第 21 格。Ruffle 以原始 `RangeImage` 和舞台執行器量得 516.1 毫秒到達末格。新版沿用原始畫格重播同一距離變更，三筆 CS 逐位元吻合，21 個舞台停格後於 518.0 毫秒停在既有末格。這筆驗收涵蓋 Game 中距離切近距離的標牌。[原版 ActionScript](../../../app/client/src/view/image/game/RangeImage.as#L75) · [Chrome 重播](../../../tools/legacy-web/check_match_move_arrows.py) · [畫面與原版停格記錄](/workspace/shared/unlight-web-port/parity-continuation/game-range-short-entrance/README.md)

距離維持 2 時，原版房主仍在公開 `SC40(2)` 及 `SC18` 揭牌與收桌後各執行一次 `Duel.setDistance`。新版依這兩處重新播放繁中 `range_ch.swf` 的 `middle` 第 1 至 17 格。原版兩帳號錄製的首回合封包重播，房主六筆操作逐位元相符，兩次標牌分別約 396.4 和 396.0 毫秒，雙方立繪仍在原位。開場位置層在原版片頭後才顯示，維持直接顯示末格。[原版公開距離](../../../app/client/src/net/server/GameServer.as#L837) · [原版揭牌後距離](../../../app/client/src/net/server/GameServer.as#L560) · [新版重播畫面](/workspace/shared/unlight-web-port/parity-continuation/game-range-middle-entrance/comparison.jpg)

對手桌牌公開時，原版 `OpenTableCardsThread` 把正在公開的牌移到同列最上層，再以 `ActionCardFrame.gotoAndStop` 換成正面，每張相隔 100 ms，最後一張的間隔結束後再等 300 ms。Chrome 重播既有 `SC18` 異號移動，依序公開 #37、#36、#25，正面一出現就保持原寬度。移動揭牌與距離位移仍可重疊。 [原版揭牌執行緒](../../../app/client/src/view/scene/game/FoeHand.as#L421) · [原版牌框](../../../app/client/src/view/image/game/ActionCardFrame.as#L56) · [重播測試](../../../tools/legacy-web/check_match_move_arrows.py) · [對照畫格](/workspace/shared/unlight-web-port/parity-continuation/game-table-card-open/comparison.jpg)

畫面上方的階段色帶依 `PhaseImage.gotoAndPlay` 播放單一時間軸並保留終格。新版以原 `phase.swf` 已擷取的整幅影格換畫，避免把終格預先疊在仍播放的影格下。用原服首回合封包重播抽牌、進入移動、確認及等待結算，核對移動色帶只播放一次並維持原終格。 [原版色帶](../../../app/client/src/view/image/game/PhaseImage.as#L125) · [重播測試](../../../tools/legacy-web/check_match_poison_pause.py) · [階段畫格對照](/workspace/shared/unlight-web-port/parity-continuation/game-phase-entrance/comparison.jpg)

### 真人 1vs1 首組普通攻防

移動結束後，原版 Game 由 `SC21` 指定攻擊者。攻擊者放牌／撤回使用 `CS13`／`CS14`，防禦者使用 `CS15`／`CS16`。雙方收到 `SC35`／`SC36`，對手端牌號遮為 0。攻擊者按 OK 送 `CS18`，收到 `SC38`、`SC22` 揭露攻擊牌，接著 `SC23` 才進防禦。防禦者按 OK 送 `CS19`，收到 `SC39`、`SC24` 揭露防禦牌，隨後 `SC25` 收桌、`SC26` 擲骰。兩個 OK 指令均有兩個空字串欄位。有傷害時由 `SC43` 確認傷害，原版也可推送 `SC49` 表示絕對血量。雙方存活時，以反向的 `SC21` 開始同回合下一組攻防。 [原版 Ruby 階段回覆](../../../app/server/src/controller/duel_controller.rb#L545) · [Flash 接收時序](../../../app/client/src/net/server/GameServer.as#L589) · [封包與 UI 盤點](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-combat-source.md)

原版的攻擊、防禦與等待共用 `OnBattleThread`。計時條先恢復滿長度，等 300 毫秒的動畫執行緒完成後才開始 60 秒倒數。首組攻防沿用移動後可見的計時條，重設時維持全亮。[原版計時條](../../../app/client/src/view/scene/game/PhaseTimer.as#L221) · [攻防畫面佇列](../../../app/client/src/view/scene/game/DuelTable.as#L544) · [首攻與首防重播](/workspace/shared/unlight-web-port/parity-continuation/game-combat-timer-reset/README.md)

結算 `SC25` 後，原版先隱藏計時條。下一個 `SC21` 開啟同回合第二組攻防時，計時條以 300 毫秒 Sine Out 從透明回到滿長全亮，然後開始倒數。以原版房主實際放 #18 移動牌、#36 防禦牌的封包重播，驗證再次入場時先淡入再倒數。後續同一組的攻守切換延續可見的計時條。[原版結算後隱藏](../../../app/client/src/view/scene/game/DuelTable.as#L609) · [第二組出場截圖與驗收](/workspace/shared/unlight-web-port/parity-continuation/game-combat-timer-reentry/README.md)

`DuelTable` 的攻擊與防禦階段等桌面、計時條和狀態圖示的進場完成後，才綁定完成鍵並開放手牌操作。新版真人對戰沿用同一時點，進場期間保留 OK 圖樣。Chromium 重播原版房主攻擊與訪客防禦封包，在 300 毫秒動畫的第 100 毫秒嘗試操作手牌、旋轉及 OK。修正前曾嘗試送出放牌 `CS13`。修正後兩邊都是零筆送出嘗試，進場完成後依錄檔原樣放牌、撤牌、重放並送出 `CS18`／`CS19`。 同回合第二組攻防也在動畫第 100 毫秒擋住操作，進場完成後才送出原錄檔的攻擊完成指令。 [原版 DuelTable](../../../app/client/src/view/scene/game/DuelTable.as#L544) · [重播畫面與封包](/workspace/shared/unlight-web-port/parity-continuation/game-combat-input-entrance/README.md)

真人對戰的 `SC24` 凍結計時條。收到 `SC25` 後先完成雙方收桌，再以 200 毫秒 Sine Out 淡出計時條，並在 `SC26` 擲骰前移除。原版房主 #37、訪客 #46 的封包重播顯示，兩次收桌期間計時條保留相同長度，淡出期間停止計時。[原版結算畫面佇列](../../../app/client/src/view/scene/game/DuelTable.as#L609) · [原版淡出](../../../app/client/src/view/scene/game/PhaseTimer.as#L266) · [重播與畫格](/workspace/shared/unlight-web-port/parity-continuation/game-combat-timer-hide/README.md)

同一組 `SC25` 收桌時保留正在播放的 `DropTable` 圖層和時間軸。最後一張牌離桌後，桌面與計時條並行以 200 毫秒 Sine Out 淡出，再由 `SC26` 擲骰。原服房主 #37／訪客 #46 的重播核對到兩次收桌期間都是同一套遠距離桌面素材，完成淡出後才清除。 [原版桌面退場](../../../app/client/src/view/scene/game/DropTable.as#L1252) · [淡出畫格](/workspace/shared/unlight-web-port/parity-continuation/game-drop-table-exit/stage-during-fade.jpg) · [重跑紀錄](/workspace/shared/unlight-web-port/parity-continuation/game-drop-table-exit/README.md)

繁中 Flash 實跑誘惑森林中距離，房主用 #37 攻擊，訪客用 #46 防禦。兩人各放牌、收回、重放。對手的攻擊牌在 `SC22` 後出現在防禦者桌面。兩端收到相同的骰點，攻擊 1 點命中、防禦 4 點格擋，血量維持 7/7 與 8/8，並收到反向 `SC21`。原版畫面取樣涵蓋擲骰前後，骰點與攻守交換另由雙端封包確認。 [原版實跑與截圖](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-first-combat/README.md) · [防禦階段的攻擊牌面](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-first-combat/20-original-guest-defense-hand.png)

新版在同一原版 Ruby 服務實跑近距離普通攻防。兩端實際 `SC22`、`SC24` 暫緩時分別維持攻擊牌背與防禦牌背，放行後按照各自階段揭露。回覆 `SC25` 收桌時保留已公開的對手牌，接續用 `SC26` 的同一組骰點呈現兩端畫面。正常亂數案例為 1 點命中、2 點格擋，雙方血量維持，已驗到反向 `SC21` 和首組攻防歸檔。左上角對手角色卡使用開場確認的角色，血量跟隨戰場上已顯示的讀值。 [兩版畫面並排](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-first-combat-comparisons/03-revealed-attack.png) · [新版實跑與重跑](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-first-combat/README.md)

隔離的繁中 Flash 固定亂數測例以原版規則實際造成 1 點傷害。骰子仍在場上時，訪客維持 8 HP。接到兩端相對應的 `SC43` 並完成演出後，訪客顯示 7 HP，房主獨有 `Bonus 1`，隨後輪到訪客攻擊。原版快照記錄骰點和傷害，初擊獎勵由畫面與原版發送邏輯核對。 [原版固定亂數測例](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-first-combat/seeded-wound/README.md) · [初擊獎勵來源](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-first-damage-bonus-source.md)

新版的固定亂數測例由訪客以近距離 #26 攻擊，房主翻轉 #2 防禦。兩端收到實際 2 點命中對 1 點格擋，房主的血量在骰子退場後才由 7 降為 6。只有訪客收到 `SC67(1,1)`。顯示初擊圖樣時仍為 `Bonus 0`，圖樣離場後才改成 `Bonus 1`。原始 SWF 圖樣已保留，外光使用 CSS 近似。實拍亦驗了左上角對手角色卡可展開和翻面。快照依實際角色、距離與取樣時點而異。戰鬥訊息欄的出牌及傷害文字待接入。 [新版固定亂數測例](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-first-combat/seeded-wound/README.md) · [擲骰與扣血後並排](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-first-combat-comparisons/06-hp-and-bonus-after.png)

原版 `DiceResult` 僅在雙方成功骰數不同時停留，再以 300 ms 淡出平面結果圖樣。停留的 `SleepThread(500)` 除以 1.7 並取整為 294 ms。未被格擋的命中子影片在背景播放，啟動後即可開始停留。固定重播原版房主空桌防禦的 `SC26` 有七點命中及零點格擋。Chromium 量測最後命中子影片啟動到淡出約 294 ms，`SC43` 傷害仍在淡出後更新。 [原版結果流程](../../../app/client/src/view/scene/game/DiceResult.as#L115) · [重播測試](../../../tools/legacy-web/check_match_dice_hit_hold.py) · [Chromium 修正前後](/workspace/shared/unlight-web-port/parity-continuation/game-dice-result-hold/comparison.jpg)

首組普通攻防的 `SC25` 重播各收一張牌。我方 #37 離桌後才收對手 #46。原版 `BaseHand` 依桌位傳入收牌音效 `ulse06` 的延遲，`BaseSound` 先把秒數轉為整數毫秒，`SleepThread` 再除以 1.7 並取整。兩側第一張都在每側開始後排定 15 ms 播聲，飛牌從 23.53 ms 起跑。新版修正前排定 28 ms 才播聲。Chromium 重播核對兩側各播一次，且先收我方、再收對手。 [原版收牌序列](../../../app/client/src/view/scene/game/BaseHand.as#L549) · [原版音效執行緒](../../../app/client/src/sound/BaseSound.as#L443) · [重播測試](../../../tools/legacy-web/check_match_sweep_sound.py) · [停格與音效時序](/workspace/shared/unlight-web-port/parity-continuation/game-sweep-sound/sweep-sound.jpg)

首組真人攻防的 `SC26` 重播核對雙方立體骰落定後的切換。原版先執行 `SleepThread(500)`，將 500 毫秒除以速度 1.7 並取整為 294 毫秒，再平行啟動立體骰的 500 毫秒淡出與平面結果圖樣。Chromium 用同一條原版房主封包確認排程和圖層重疊。 [原版對戰流程](../../../app/client/src/view/scene/game/DuelTable.as#L724) · [重播測試](../../../tools/legacy-web/check_match_dice_pause.py) · [修正前後畫格](/workspace/shared/unlight-web-port/parity-continuation/game-dice-pause/comparison.jpg)

`SC43` 的傷害數字與 Damage 圖樣沿用 `StandCharaImage` 的兩條同步補間：延遲 300 ms 後，透明度以 200 ms 正弦淡入，縮放以 250 ms 反彈曲線從 4 倍回到 1 倍。兩者停留 2200 ms，再以 220 ms 正弦淡出。Chromium 重播原版房主的七點傷害，直接取樣兩條動畫的插值。 [原版傷害演出](../../../app/client/src/view/image/game/StandCharaImage.as#L617) · [Chromium 同時刻停格](/workspace/shared/unlight-web-port/parity-continuation/game-damage-caption-tweens/comparison.jpg)

首次普通攻防的原版訪客收到 `SC43` 受傷 1 點後，後續 `SC21` 指定改由訪客攻擊。原版先更新血條與 HP 數字，接著同一個畫面佇列以 `SleepThread(1000)` 暫停，依速度 1.7 取整為 588 ms。Chromium 重播原版封包驗到訪客顯示 7/8 後才解鎖攻擊。 [原版 HP 佇列](../../../app/client/src/view/scene/game/HP.as#L644) · [重播測試](../../../tools/legacy-web/check_match_hp_wound.py) · [攻守畫格](/workspace/shared/unlight-web-port/parity-continuation/game-hp-wound-queue/comparison.jpg)

### 真人 1vs1 第二組攻防與次回合

繁中 Flash 以兩個一般帳號在誘惑森林實跑。首回合都選原地並提交一張移動牌。兩人輪流空攻擊，在防禦時各提交一張普通牌。第二組依序收到 `SC24`、`SC25`、`SC26`，由空攻擊骰的路徑完成收桌，血量維持。第二筆 `SC26` 後，兩端在同一條 Game 連線依序收到 `SC30(true,2)` 重置移動、`SC13(2)` 開新回合、`SC14` 補行動牌、`SC15` 補事件牌和 `SC16` 開移動。 [原版雙帳號實跑與封包](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-turn-two/README.md) · [原始流程](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-turn-two-source.md)

原版次回合兩邊各保留四張牌，按原順序追加一張行動牌與一張事件牌。共用行動牌庫依序為 50、40、38，個別事件牌庫為 5、4、3。兩方看見對手六張牌背，距離仍為 2，並各以 `CS8(−1)` 選擇前進，收到自己的 `SC30(true,−1)`。 [原版四張牌的 Draw 畫面](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-turn-two/37-original-guest-turn2-draw.png) · [原版六張牌的 Move 畫面](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-turn-two/38-original-guest-turn2-move-six-cards.png)

新版連同一版原服採用相同出牌策略，驗到第二組攻守角色、牌背、空骰收桌和兩組紀錄。第二筆 `SC26` 後，兩端各收到兩筆空內容的 `SC70` 清鎖通知，再收到己方 `SC30(true,2)`。第一次新版實跑把 `SC70` 當成未支援的封包，因而停在首回合，已依原始回合結束邏輯接入。舊版封存器過濾了 `SC70` 與 `SC78`，新版的雙端封包保存兩者，原版重跑解碼器亦已補上。 [原版清鎖來源](../../../app/server/src/model/chara_card.rb#L4178) · [新版雙端封包](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-turn-two/proof.json)

新版分別暫緩真正的 `SC14`、`SC15` 與 `SC16`。放行後確認保留的四張牌順序和朝向一致，行動牌追加後牌庫依序顯示 40、39、38，事件牌接續追加，第六張到位後仍等待 `SC16`。兩人各在第二回合送出一次前進並收到原服回覆，初始 Ready 只送一次。精密射擊測例另外驗證了 Draw 的 OK 圖樣，實際點擊未送出 `CS11`。戰鬥訊息待接入。 [新版完整驗收與重跑](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-turn-two/README.md) · [訪客第二回合並排](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-turn-two-comparisons/03-guest-turn-2-move.png) · [Draw 實拍](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-precision-shot/09-native-host-draw-inactive-ok.png)

### 真人 1vs1 艾伯李斯特 Lv1「精密射擊」

繁中 Flash 固定誘惑森林首次行動牌洗牌，先攻與骰子由原版 Ruby 執行。雙方選原地，訪客用 #30 的移動 2 取得中距離先攻。訪客出 #6 的槍 1 時攻擊為 5，出 #9 的槍 2 時先收到普通值 6，再收到私人 `SC77(1)` 和攻擊 11。收回 #9 後收到 `SC78(1)` 和攻擊 0，重放又亮起。房主收到牌背，攻擊結束 `SC22` 之後才看見 #9 和攻擊 11，接著以 #57 的防禦 5 將防禦值提高到 10。草稿截圖取樣期間仍可見中間數值 6，封存的 `SC52` 另記錄了完整變化。 [原版封包與畫面](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-precision-shot/README.md) · [原版攻擊 11、防禦 10](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-precision-shot/26-original-host-shield5-atk11.png)

防禦結束後，訪客收到私人技能獎勵 `SC67(4,1)`，接著雙端收到側別相反的 `SC80(1)`，再收到 `SC25` 和 `SC26`。這次原版擲出 11 顆攻擊骰對 10 顆防禦骰，沒有扣血。繁中 Flash 實拍涵蓋使用者特寫與雙端骰子。素材來源的鏡射基準為 x760，切入使用 `ulse13.mp3`。 [原版使用者切入](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-precision-shot/30-original-guest-precision-cutin-1.png) · [原版技能與素材規格](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-precision-shot-source.md)

新版以相同起手牌驗證槍點亮光、技能提示，以及 #9 翻至移動面、翻回、撤下與重放，攻擊值依序為 5、0、11、0、11、0、11。對手在攻擊揭牌前只看到牌背，揭牌後才看見攻擊 11。技能獎勵只由使用者看見，雙端各播放一次 `ulse13.mp3`，用原圖播放使用者視角與鏡射視角。切入期間保持攻防標示、凍結的計時條與角色小圖，收牌後才清除，接續原服的 11 顆攻擊骰與 10 顆防禦骰。切入本身使用原版 24 fps。全舞台暫時降幀已改由共用舞台時鐘處理，見[舞台格率](#舞台格率)。 [新版雙端實跑與封包](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-precision-shot/README.md) · [技能切入並排](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-precision-shot-comparisons/05-own-cutin.png)

「精密射擊」生效時，Flash 的 `FeatScene` 把舞台從 40.8 降到 24 FPS。`DropTableClip` 只停住 `space.swf` 的外層標籤，防禦桌光帶的子影片仍按舞台播放。圖集每兩個原始影格取一張，正常防禦為 20.4 張／秒，降格時為 12 張／秒。重播原版房主封包，Chromium 在舞台已降格且防禦桌仍可見時確認同一個光帶動畫由 1 倍改為 24／40.8 倍。 [原版桌面](../../../app/client/src/view/image/game/DropTableClip.as#L138) · [原版技能格率](../../../app/client/src/view/scene/game/FeatScene.as#L89) · [瀏覽器重播](../../../tools/legacy-web/check_match_precision_table_clock.py)

### 真人 1vs1 致死、領獎與返場

新版另直接連已發布的 Rust 服務驗收自由頻道 1vs1。兩個獨立瀏覽器工作階段從登入、建房加入打到第 7 回合訪客勝利，兩端 13 組擲骰及 8 筆受傷回覆的數值相同，角色欄位依觀看方切換。兩人各領一次獎勵、各扣一次免費對戰次數，再回到同一頻道。SQLite 中的勝敗及剩餘 HP 與結算一致。這次使用原本鏡像，開場與戰鬥有四個語音請求回 404，實際路徑已記錄。 [攻防兩端](/workspace/shared/unlight-web-port/parity-continuation/rust-native-1v1/first-exchange.jpg) · [結算與返回](/workspace/shared/unlight-web-port/parity-continuation/rust-native-1v1/results-and-return.jpg) · [驗收數據](/workspace/shared/unlight-web-port/parity-continuation/rust-native-1v1/proof.json)

繁中 Flash 使用兩個普通帳號在誘惑森林實跑。測例固定起手洗牌、首組普通骰和勝方首次猜高低用的亂數來源。訪客用 #30 移到近距離後打出 #26 的劍 4，房主空防。兩端收到同樣的 8 顆攻擊骰及 5 顆防禦骰，七點命中使房主從 7 HP 降到 0。勝方獨收首傷與一擊擊倒獎勵，各端再收到自己的 `SC11` 並送出一次 Match `CS13`。 [原版勝敗畫面與封包](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-terminal/README.md)

原版敗方直接領第一個候選，勝方按 Next 後選 High，雙骰合計同為 6 時成功，之後領到一份道具 #11，原服保存實體庫存。勝方在領獎後另確認原版升級畫面。兩端沿同一 Game 連線完成領取，各自用 Lobby `CS17` 與 Match `CS4` 刷新資料，再回同一頻道。兩端各扣一次免費場次，勝方由等級 1 升至 3，AP 與上限變為 6。 [原版高低骰](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-terminal/25-original-guest-terminal-guess-won.png) · [原版同頻道返場](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-terminal/28-original-guest-terminal-channel-return.png)

新版以相同起手與骰池完成雙端結算。動畫依序擲骰、扣到 0 HP、播放勝方首傷與三蝶一擊擊倒提示，再淡出名牌及其他 HUD，顯示勝敗。測試暫緩房主的真 `SC11`，房間先從 Match 消失，放行後房主仍只送一次完賽。兩端各自接收獎勵，敗方直接領取，勝方猜高成功後領取，兩份道具均核對實體入庫。暫緩敗方 `SC96` 時，返回仍鎖定。勝方確認領獎後，升級演出顯示「等級提升為2」與「增加1點AP」，比對存檔的最後等級為 3。 [新版雙端實測](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-terminal/README.md) · [勝敗對照](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-terminal-comparisons/02-winner-result.jpg) · [升級對照](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-terminal-comparisons/06-winner-level.jpg)

兩端沿用原有連線回到同一頻道並恢復頻道 BGM，實測戰績、等級、Gem、EXP、AP 及免費場次與存檔一致。房主可在原 Match 連線再建房及取消，訪客即時收到通知。這輪返場畫面記錄的 `Now Loading` 差異已在後續高低骰道具測例接入並驗收。測例的 Gem 金額與獎勵候選由 Ruby 決定，並排取自各自運行的結果。 [第一輪返場畫面](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-terminal-comparisons/07-winner-return.jpg) · [新版封包、畫面時序及存檔](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-terminal/proof.json)

### 真人 1vs1 高低骰猜錯與道具

繁中 Flash 以原版 Ruby 流程實跑兩端的猜錯分支。房主對 10 點猜高擲出 7，使用幸運四葉草後，上一擲的 `[1,6]` 成為新基準，保留失敗圖樣與骰面並重新開放 High／Low。房主再次猜高擲出 5，按 Exit 收到空 `SC8` 與空 `SC96`，保留原局的基礎 Gem 和 EXP。 [原版四葉草重猜](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-reward-items/25d-original-host-clover-rearmed.png) · [原版道具與退出封包](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-reward-items/README.md)

原版訪客對 10 點猜高擲出 8。白色石楠 1 不足以補上 2 點，用後保留同一實體道具及道具窗。白色石楠 3 則由 `SC97` 扣除道具，`SC93` 設為失敗的原骰，`SC94` 改判成功。補正全程沿用骰面 `[2,6]`。最後實際領取獎勵，雙方回到同一頻道。 [原版不足仍保留](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-reward-items/25c-original-guest-heather1-rejected.png) · [原版補正成功](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/original-duel-reward-items/25f-original-guest-amended-get-ready.png)

新版同局重跑驗證四葉草的實體扣除與基準切換，暫緩真 `SC93` 時維持操作鎖定。再次猜錯可退出，並收到空獎品與原本的基礎 Gem 和 EXP。白色石楠 1 送出原始使用命令，再以同一條 Game 連線的有序 Pong 確認原服已處理。原窗、選取與未使用的實體庫存均保留。白色石楠 3 暫緩 `SC94` 時仍不能領取，放行後才顯示成功並開放領獎。音效順序與本局判定一致，補正沒有再擲骰。Game 使用成功沿用原版的無提示窗行為。 [新版實跑與封包](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-reward-items/README.md) · [重猜對照](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-reward-item-comparisons/02-clover-rearmed.jpg) · [補正對照](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-reward-item-comparisons/04-heather-success.jpg)

其他獎勵遊戲道具：原版 `WindowItemListPanel` 列出所有持有的 `AvatarItem.ITEM_DUEL`（種類 2）道具，共 195 種。`AvatarItem#use` 的效果表除四葉草（重擲）、白色石楠 1／3／5 與跳越星（差 1／3／5／12）外，其餘餅乾、投票券、巧克力、馬卡龍與翠綠色彈珠一律補正差 3。新版任務與對戰共用 `BONUS_ITEM_EFFECTS` 這張表；道具窗的圖示、名稱與說明取自道具目錄（`item-inventory-art`，與原版取自同一個道具 SWF），字型 `bonus-item-panel-mincho.woff` 改涵蓋全部種類 2 的名稱與說明。道具已在別處用掉時，原服回 `SC4(72)`（`ERROR_ITEM_NOT_EXIST`），兩版都經 `BaseCtrl#errorAlert` 以「警告」窗顯示 `Const.ERROR_STR[72]`「道具不存在」；任務與對戰新版都照做，該實體道具不再可選，其他道具與失敗的報價保留。各等級只差 Ruby `reward_dice_amend` 的上限，用戶端送出的命令與收件流程相同；`check_match_duel_reward.mjs` 另從原版 `ITEM_EFFECTS` 與道具主檔逐一核對 195 種種類 2 道具的效果（2026-12-04），與新版的表完全一致。

返場時先恢復 Match 畫面與 BGM。暫緩真 `SC5` 時，驗到 `(85,170)` 的 200×100 載入窗及建房鎖定。放行後載入窗消失，原 Match 連線可再建房。載入窗的標題與「Now Loading」已對齊原版：樣式 `GameLobbyLoadingLabel` 要求粗體 bradley，但 SWF 沒有內嵌該粗體字面，原版以裝置字繪出，新版改用同一裝置字，標題基線 y 187、文字基線 y 232 與原版一致（Ruffle 無法合成裝置字粗體，原版畫面筆畫較細）。候選獎品的道具、事件卡與裝備卡卡面後來在 5e0175e 補上。 [載入窗文字對照](/mnt/project-files/match-loading/flash-vs-new.png) [載入窗對照](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-reward-item-comparisons/06-return-loading.jpg) · [完整雙端驗收記錄](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-reward-items/proof.json)

### 真人 3vs3 開場、對手候補遮蔽與主動換角

原版 Ruby `015d92e` 以兩個隔離帳號實跑 3vs3。房主牌組 `[21,1,31]`，訪客 `[21,3,41]`，由固定舞台從建房窗選「3vs3」建房，訪客選房加入。兩端的 `SC7` 只公開對手首位，候補欄位為 0，例如雙方都收到對手 `21,0,0`。`SC10` 回報 57 張行動牌、雙方各 18 張事件牌、中距離與 3vs3 旗標。 [建房窗選 3vs3](multiplayer-3v3/01-host-create-3v3.jpg) · [擷取腳本](../../../tools/legacy-web/capture_match_3v3.py) · [三人牌組測試資料](../../../tools/legacy-server/match-3v3-fixture.rb)

新版在 3vs3 開放 Move 的「更換角色」方向。房主送 `CS8(3)`，Ruby 以 `SC30(3)` 確認，雙方完成移動後 `SC21` 先公開移動結果，再以 `SC19` 開啟換角。房主的 `SC19` 為 `(false,true)`，訪客為 `(true,false)`。新版只讓房主開啟原版換角面板，訪客顯示等待。房主選第二張卡送 `CS20(1)`，Ruby 立即回 `SC42(true,1,1)`，換角階段結束時再補送對手未變更的 `SC42(false,0,21)` 與 `SC20`。訪客只在換角階段收到 `SC42(false,1,1)`，`SC20` 之後才把對手第二欄從 0 改成艾伯李斯特 #1。兩端接著以 `SC24` 進入同一回合的攻防，換上的艾伯李斯特顯示 8/8，主戰技能列切成「精密射擊」。 [房主換角面板](multiplayer-3v3/03-host-change-chooser.jpg) · [訪客等待](multiplayer-3v3/04-guest-change-waiting.jpg) · [房主換角後](multiplayer-3v3/05-host-after-change.jpg) · [訪客看到的對手候補](multiplayer-3v3/06-guest-after-change.jpg)

封包重播測例收錄兩端從 Ready 到攻擊開始的原版 Ruby 本文，逐一核對送出位元組、`SC20` 前不洩漏對手候補，以及換角後的出戰欄位。已知對手欄位遭改寫時會轉為無法確認。1vs1 重新實跑到第一組攻擊階段，畫面與既有流程一致。 [重播測例](../../../tools/legacy-web/check_game_duel.mjs) · [1vs1 回歸畫面](multiplayer-3v3/07-1v1-regression-guest.jpg)

死亡換角用房主 `[423,1,31]`、訪客 `[421,3,41]` 實跑。雙方前進到近距離，訪客打出全部行動牌，第一組攻防對房主碧姬媞 #423 造成 5 點傷害。Ruby 不再進行第二組攻防，直接送 `SC27`，房主為 `(false,true)`、訪客為 `(true,false)`，附雙方攻防桌面卡。房主的倒下卡變暗，原版選角面板只開放兩名存活候補，送 `CS20(1)` 後收到 `SC42(true,1,1)`。換角結束時 Ruby 也會重送對手未變更的出戰角色 `SC42(false,0,421)`，新版把這種重送當成原角色保留，不視為換角。`SC28` 之後兩次 `SC70` 清除卡片鎖定、`SC30(2)` 重設方向，第二回合補牌。房主手牌上限因倒下多一張，抽到第二回合的 7 張。訪客看到對手第二欄由 0 變成艾伯李斯特，倒下的碧姬媞在候補欄顯示骷髏。 [房主死亡換角面板](multiplayer-3v3/08-host-defeated-chooser.jpg) · [訪客等待](multiplayer-3v3/09-guest-defeated-waiting.jpg) · [房主第二回合](multiplayer-3v3/10-host-after-defeated-change.jpg) · [訪客第二回合](multiplayer-3v3/11-guest-after-defeated-change.jpg)

死亡換角的雙端封包也收進重播測例，核對倒下欄位、可選候補、`1:1` 攻防以換角收場、第二回合手牌與對手候補揭露。

另以 `--duel-events 1:pointdamage=0/99` 固定首回合的擊倒時點，從新版正式入口建房、加入、選候補並繼續對戰。房主收到 `SC27` 後只送一次 `CS20(1)`，雙方依原版封包進入第二回合。瀏覽器驗收等兩端出現可操作的移動階段才完成。 [接替與續戰實拍](/workspace/shared/unlight-web-port/parity-continuation/pvp-defeated-browser-recheck/defeated-replacement.jpg) · [封包紀錄](/workspace/shared/unlight-web-port/parity-continuation/pvp-defeated-browser-recheck/browser-proof.json)

### 真人 3vs3 後續回合與第 18 回合結算

新版 Game 不再停在第二回合移動結果。每回合 `SC13` 後重設成等待 `SC21`，後續回合照原版順序補牌、移動和兩組攻防。房主 `[421,321,61]` 對訪客 `[422,141,351]` 實跑到第 18 回合：第二回合首組攻防擊倒訪客的碧姬媞，訪客在原版選角面板換上瑪格莉特後，第三回合照常補牌。Ruby `MultiDuel#finish_game` 在第 18 回合第二組攻防後比較雙方總 HP，直接送 `SC11`，不經擊倒。這局雙方總 HP 相同，兩端都收到 `SC11(2)`，顯示和局。另一局房主 `[21,31,111]` 對訪客 `[401,451,1]` 打滿 18 回合，房主 `SC11(0)` 顯示勝利，訪客 `SC11(1)` 顯示敗北與 Gem／Exp 結算列。新版把這種收場記為 `time-up`，限定在第 18 回合第二組擲骰之後。擊倒收場另要求防守方其餘角色都已倒下。重播測試以這局原始封包驅動兩端 1,963 個 Game 封包，逐一比對送出的命令位元組，確認第二回合的死亡換角、35 組攻防紀錄及和局。 [訪客第二回合死亡換角](multiplayer-3v3/12-guest-turn2-defeated-chooser.jpg) · [第 18 回合敗北](multiplayer-3v3/13-guest-turn18-lose.jpg) · [第 18 回合勝利](multiplayer-3v3/14-host-turn18-win.jpg) · [和局](multiplayer-3v3/15-guest-turn18-draw.jpg)

以原版 Ruby 的 `--duel-events 1:turn=17` 固定新版瀏覽器測例的起始回合。兩隊維持來源卡牌的 HP，雙方首位都是 8 HP，空桌打完末回合後由全隊 22 對 21 判定房主勝。兩端依流程確認賽果及領獎，回到房間列表。 [結算與返場實拍](/workspace/shared/unlight-web-port/parity-continuation/pvp-turn18-browser/result-and-return.jpg) · [封包紀錄](/workspace/shared/unlight-web-port/parity-continuation/pvp-turn18-browser/browser-proof.json)

換上的角色若沒有戰鬥立繪，換角演出會停住，畫面只顯示「無法顯示已確認的出戰角色」。原先只擷取了約 30 名角色。現在依原版 `chara_cards.stand_image` 補齊 65 張玩家角色立繪，共 77 種。每種取最小的卡號當代表，原始 SWF 以 SHA-256 釘住，其他等級透過 `standImage` 共用。補齊後，同一組角色在第二回合死亡換角時正常換上立繪。

### 真人對戰改用任務戰鬥核心

原版 `gamecommand.rb` 與 `questcommand.rb` 的戰鬥事件名稱、順序和欄位相同，只差固定編號：Game `SC5`–`SC97` 對應 Quest 加 30，Game `CS6`–`CS25` 對應 Quest 加 15。欄位不同的只有開場 `determine_session`，以及 `change_chara_card_event`（Game 傳被動技能 ID，Quest 傳角色卡 ID）。新版因此不再為真人對戰另寫一套縮小版狀態機，改由 `observeGameDuel` 把 Game 連線換成 Quest 編號，交給已有獨立驗收的任務戰鬥核心。技能、事件牌、被動、變身、武器、手牌效果等任務已處理的事件，對戰也照同一套規則處理。開場仍由 `match-duel-data.js` 驗證；決鬥結束後，核心停止接收，把同一連線交給 `match-duel-reward.js` 處理獎勵。開場後尚未揭露的對手候補欄位，會在換角結束時由 `SC20`／`SC28` 揭露。Game 的 Ready 要等對手也按下，等待上限改為 68 秒。

舊的 `match-duel-play.js` 已移除。原有的原版封包改放在共用 fixture，重播測試改驅動新核心：1vs1 首回合移動、兩組攻防、次回合前進，3vs3 主動換角與死亡換角，以及 18 回合和局，兩端都逐一比對送出的位元組。新核心實跑：3vs3 `[421,321,61]` 對 `[422,141,351]` 打滿 18 回合，途中發生死亡換角；1vs1 古魯瓦爾多對艾伯李斯特，第 4 回合擊倒結算，另一局打滿 18 回合，兩端關閉結果後都直接領取 Gem／Exp。 [新核心 1vs1 領獎](multiplayer-3v3/16-guest-1v1-quest-core-claimed.jpg) · [重播測例](../../../tools/legacy-web/check_game_duel.mjs)

用碧姬媞實跑時發現，任務核心原本也不支援技能額外抽牌。碧姬媞移動階段的技能 #736（`SC80`）會讓使用者以 HP 換三張行動牌（`SC57` special_dealed，自傷為非敵對 `SC43`）。核心以前遇到發給自己的額外發牌，一律視為無法確認。現在會把牌加入手牌，記成額外發牌，沿用機會卡的發牌演出；對手那一端只增加覆蓋牌數。技能自傷也可能在移動結果後、攻防開始前直接擊倒角色，Ruby 隨即送 `SC27`。畫面原本只在攻防中處理死亡換角，停在「等待角色更換」。現在移動結果後也會掃牌、開啟換角面板，然後進入下一回合。實跑：雙方前進並打出移動牌，打滿 18 回合，其間兩端各觸發多次技能抽牌，也發生了死亡換角，最後兩端都完成領獎。重播測試另收錄雙方首回合同時使用 #736 的原始封包。

### 3vs3 全滅收場

實跑時發現，對手候補角色若不是該角色立繪的代表卡（例如艾妲 #196、史普拉多 #162），換角時另一端會停在「無法顯示已確認的出戰角色」。原因是開場只替當時已知的卡解析立繪，被遮蔽的候補要到 `SC42`／`SC20` 才揭露，揭露後只補載了卡片資料，沒補立繪。現在揭露後會同時把該卡對應到共用的立繪。戰鬥畫面另在 `data-character-change-failure` 記下換角演出失敗的原因，方便實跑排查。實跑腳本原本只打行動牌，手上的事件牌越積越多，傷害打不出來；現在事件牌也會打出，並新增 `--passive-guest` 讓訪客不防禦。實跑：`[164,196,422]` 對 `[421,162,31]`，第 3、5、11、13 回合共四次死亡換角，第 14 回合攻防中一方三名角色全滅，Ruby 立即結算，兩端分別顯示 win 與 lose，並都完成領獎。 [訪客勝利](multiplayer-3v3/17-guest-turn14-wipeout-win.jpg) · [房主落敗](multiplayer-3v3/18-host-turn14-wipeout-lose.jpg)

另跑一局 `[1,41,351]` 對 `[21,141,191]`，雙方都積極出牌：兩端各收到四次 `SC80` 技能使用（#49 劫影攻擊、#240 月光），也收到 `SC62` 武器更新和 `SC63` 手牌上限更新，核心都沒有轉為無法確認。期間發生三次死亡換角，最後一次的換角與第 18 回合的結算同時抵達，兩端都先完成換角演出，再進入結果並領獎。

### 全角色 3vs3 掃場找到的兩個中斷

以 R5 卡每 10 張取一張、三張一隊互打（`capture_match_3v3.py --rule 1 --scenario finish --aggressive`），找到兩個會讓對戰停住的問題，均已修正。

- 移動階段結束時的狀態傷害（中毒等）打倒角色、死亡換角結束後，若下一回合的補牌封包已先到，沒有任何事件重新啟動抽牌演出，雙端停在抽牌階段，直到 Ruby 的移動計時 120 秒逾時。以 `--duel-events '1:buff=1/1/9'`（開場上毒）搭配 `--host-roster 421,1,41 --guest-roster 1,41,351 --scenario finish --draw` 重現；修正後第 4 回合從抽牌到移動只隔 0.8 秒。
- 技能的追加擲骰。`Entrant.dice_roll_event` 讓技能在一般擲骰結果之後（或之前）再送一筆 `SC26`，第一欄是技能持有者那一側。共有 11 個技能用到（因果之幻、二連擊、十三之眼、Ex大聖堂「擲 2 次骰子並選擇較好的結果」等）。Flash 的 `DuelTable.battlePlayerResultHandler`／`battleFoeResultHandler` 對每一筆都完整擲一次骰，並播該側立繪的攻擊動作。新版核心原本把結果之後的第二筆 `SC26` 視為異常，雙端顯示「無法確認攻防操作」而中斷；現在每一筆追加擲骰都記在該組攻防的 `extraDice`，依封包順序排進演出佇列各擲一次。 [原版追加擲骰](../../../app/server/src/controller/duel_controller.rb#L1090) · [Flash 擲骰演出](../../../app/client/src/view/scene/game/DuelTable.as#L723) · [重播測例](../../../tools/legacy-web/check_game_duel.mjs)

掃場範圍（2026-12-03）：R5 卡（ID 10 的倍數）與 Lv5 一般卡（ID 10n−5）全部跑完 3vs3 終局，共 32 場，另有 7 場重跑，修正上面兩個問題後沒有再停住。550 與 560 同為奧蘭，同隊會讓測試帳號建立失敗，與用戶端無關。其中一場（665,675,685 對 695,705,715）第 12 回合一方的移動完成鍵沒出現，同陣容再跑 7 次都正常，未能重現；`capture_match_3v3.py` 現在在終局測試停住時保存兩端畫面與 Game 封包（`host-wire.json`／`guest-wire.json`），之後再遇到可用 `replay.mjs` 判斷是核心還是畫面。一般玩家卡（`chara_cards.kind` 0）共有 299 種技能編號（`feats.feat_no`），R5 加 Lv5 已全部涵蓋，其他等級只差技能數值，不另掃。復活角色（kind 8，ID 2001 起）另有 52 種技能編號，各角色的 Lv1 卡就帶齊，24 張排成 4 場 3vs3（2001,2011,2021 對 2031,2041,2061 等）全部正常結束。怪物卡（ID 1000 以上）不能放進對戰牌組（牌組顯示費用 0，房間建立不了），它們另有 85 種技能只會由任務或襲擊的 CPU 使用。其中 34 種的持有者是某個任務第一格的敵人，以 `capture_quest_buffs.py --map M --quest Q --roster 5,15,25` 各打一場任務戰鬥（18 場，例如畢雷亞 108:10432、莉莉 300:20855、聖櫃 30:819、羊角獸 201:20018），全部正常結束，沒有無法確認的狀態。`quest-grant-fixture.rb` 為此改成先補足地圖搜尋所需的 AP（AP 99 的活動地圖原本會回 `ERROR_AP_LACK`）。另外 49 種只站在後段地格或襲擊頭目房間，改用 `run.py --quest-enemy` 讓原版 Ruby 把第一格的敵人換成指定的 `cpu_card_datas`（見 [qa.md](qa.md)），21 副牌組（10060、10042、40027…40125）各打一場，全部正常結束。最後 2 種屬於炎之聖女（20011），是 10061 的 20020 在第 18 回合或倒下時變身後才用：強隊也打不倒 20020，改以 `--duel-events '2:turn=15'` 把回合推到第 18 回合，原版 Ruby 在回合開始時變身（`transform_of_fire`），新版換上 70 HP 的炎之聖女立繪與四個技能名，打完第 18 回合正常結算。（`2:damage=1/99` 在移動階段開始就讓牠倒下，任務直接過關，不會變身。）

事件牌掃場（2026-12-03）：105 張事件牌每邊 3 張放在第一位角色的事件槽（`capture_match_3v3.py --host-events 1,2,3 --guest-events 4,5,6`，固定陣容 10,20,30 對 40,50,60），18 場 3vs3 終局全部正常結束。掃場找到三個問題，已修正：一、對戰的牌面只匯出了 5 支 `card_ev_*.swf`，其中 4 支只有第 1 格，所以多數事件牌在對戰中顯示「#編號」；現在 `ActionCards.csv` 用到的 31 支全部逐格匯出，取格方式照 `EventCardValue.atValue`（超過最後一格就停在最後一格，單格影片任何數值都顯示第 1 格）。二、Flash 的 `ActionCardClip` 對有說明文字的牌（所有事件牌）套上白色內光 `GlowFilter(0xFFFFFF, 0.5, 3, 3, 2, 2, inner)`，新版沒有；現已補上，與 Ruffle 原版訪客畫面取樣比對，牌框內側第一欄亮度 72 對 69、第二欄 119 對 119。三、聚焦卡（事件 94，行動牌 2628）兩面是類型 7（`FCS`），牌面畫不出來；在攻防階段打出時，原版 Ruby 的 `Entrant#battle_card_add` 因 `BATTLE_RULE_EVENT_CARD_NO` 直接返回、不回應（移動階段的 `MOVE_RULE_EVENT_CARD_NO` 11 至 15、17 亦同），Flash 的 `PlayerHand` 照樣送出、牌留在手上，新版卻等不到回覆而變成「無法確認攻防操作」。新版現在照送同一封包、手牌不動，91 至 96 那場重跑時聚焦卡出了 4 次，對戰照常進行。

### 全部技能的特寫動畫

Flash 的 `FeatImage` 以 `feats.effect_image`（例如 `cutinchara05_skl00.swf`）載入一支影片、從第 1 格播放，對手那一側放在 x=760 並左右翻轉。主檔 1728 個技能中有 1244 個填了影片名，資產裡有 1238 支 `cutin*.swf`（其中 1059 個檔名對得上，其餘 185 個檔名在資產裡不存在，Flash 載入失敗就不播）。新版原本只烘焙了 14 個技能（12 支影片）的逐格圖，其餘技能發動時沒有特寫。

現在沒有烘焙圖的技能改由瀏覽器直接播放原版影片：`swf-clip.js` 解析 SWF（形狀、形狀漸變、JPEG／無損點陣圖、巢狀影片片段、濾鏡、混合模式、遮罩與影格腳本的 `stop()`），`swf-clip-player.js` 以 Canvas 2D 逐格繪製。閘道在 `/source-login/feat-clip/<檔名>` 提供影片（沿用 Flash 路徑的 `_ch` 替換規則），技能對應的檔名來自既有的 `/api/quest-feat-catalog`。影片以原始尺寸畫在 760×680 的戰鬥層，超出舞台的部分裁掉；播放以時間對齊 24 fps，慢的影格會跳過中間格但不拖長總長度。已烘焙的 14 個技能維持原樣。

驗證：`check_feat_clips.py --assets <資產>/public` 把 11 支有烘焙圖的影片逐格與烘焙圖比對（格數、格率一致，單格差異像素最多 1.13%，來自邊緣取樣）；加 `--all` 會把 1238 支全部播到最後一格，沒有解析錯誤或解不出的點陣圖。濾鏡依 Flash 的做法先把物件畫在自己的圖層再套色彩轉換；橫向與縱向強度不同的模糊（動態模糊）以方框濾波處理。 [解析器](../../../source-login/swf-clip.js) · [播放器](../../../source-login/swf-clip-player.js) · [逐格比對](../../../tools/legacy-web/check_feat_clips.py) · [解析測例](../../../tools/legacy-web/check_swf_clip.mjs) · [Flash 載入方式](../../../app/client/src/view/image/game/FeatImage.as)

被動技能與音效已核對（2026-12-04）：主檔 151 個被動技能只有 #7 填了 `effect_image`（`cutinmon099_00_psv00.swf`，已烘焙），其餘在 Flash 也不播影片；`FeatImage` 與 `PassiveSkillImage` 都以 `SE.getFeatInsertSEThread` 播 `FeatInsertSE`，原始碼的檔案就是 `ulse13.mp3`，新版相同。

### 繁中 Flash 雙端 3vs3 對照

雲端容器內就能跑原版：`/opt/unlight/ruffle-web` 配 `/tmp/unlight-legacy-build/dist/Unlight.swf`，用 `serve.py --match-channel --port 4391 --server-offset 7900 --client … --ruffle /opt/unlight/ruffle-web` 接上同一組 Ruby，Chromium 需加 `--use-gl=angle --use-angle=swiftshader`，頁面要套 `check_browser.route_original_debug_bridge`。帳號先由新版註冊，再用 `match-3v3-fixture.rb` 配好三張角色卡，之後在 Ruffle 舞台上以座標點擊：登入框 (632,88)／(632,121)／(614,154)，公告 OK (380,540)，DUEL (272,250)，頻道 (95,78)，建房 (83,434)，規則下拉 (384,341) 選 3vs3 (370,391)，房名 (424,259)，確定 (330,391)；訪客點房間 (185,68) 再按進入 (440,294)。

兩端以 `[1,41,351]` 對 `[21,141,191]` 完成開場（雙方立繪、我方三卡與對手首卡加兩張 unknown、角色名與稱號）、抽牌、移動與攻防。新版同陣容同步實跑，戰場、立繪位置、距離標示、手牌列、底部候補欄（名稱、LV、ATK、DEF、HP）及攻防數值列都與 Flash 一致。差異：Flash 在訊息區顯示戰鬥訊息（開場為「Multi Duel」），新版這一區是空的；建房對話框的中文標籤在 Ruffle 中沒有字形，屬 Ruffle 字型限制。 [Flash 與新版對照](multiplayer-3v3/19-flash-vs-native-3v3-opening.jpg) · [Flash 雙端連續畫面](multiplayer-3v3/20-flash-two-client-3v3-sequence.jpg)

新版房主對 Ruffle 原版訪客的整場 3vs3（`capture_match_flash_guest.py`）已跑滿 18 回合。訪客只靠 Flash 自己的計時和 Ruby 的階段逾時推進，腳本每 60 秒點一下空白處，以免觸發 Flash 自己的 5／8 分鐘閒置中斷。中途經歷死亡換角，最後以總 HP 判負。Flash 的敗方結果畫面（lose 卡、Gem 8＋0、Exp 5＋0、OK 鈕）與新版敗方畫面的位置、元件與數值欄一致。新版截圖的頁面在 680px 高的測試視窗中會下捲 34px，比對時已對齊。 [Flash 與新版敗方結果](multiplayer-3v3/24-flash-guest-lose-vs-native.jpg)

### 戰鬥訊息區

新版補上 Flash `ChatArea` 的對戰記錄。Ruby 以 `sc_message_str_data`（Game `SC6`、Quest `SC36`）送出「編號:參數」，新版照 `DuelMessage.as` 的繁中表轉成文字，`sc_message`（`SC5`／`SC35`）則原樣顯示。開場在 `SC10` 之前送出的「開始遊戲與 對手」由開場觀察者先收下，接進戰鬥後的記錄。訊息走同一個 Game 觀察者，但不改變戰鬥狀態，也不會讓戰鬥轉為無法確認。文字依 `GameChatArea`：白色 10px、每行約 15.5px，畫在 (168,560) 285×68 的區域，保留最近 999 行並捲到最新一行。實跑：3vs3 開局後顯示「開始遊戲與 對手名」「開始Multi Duel」「相手 取得主動權」「現在的距離 2」，與 Flash 同局的行位一致（Ruffle 缺中文字形，只看得到英數部分）。 [新版訊息區](multiplayer-3v3/21-native-game-log.jpg) · [訊息表](../../../web-client/duel-message.js)

2026-12-02 使用者回報後，以同一場 1vs1（新版房主、Flash 訪客）逐像素對照 `ChatArea` 的分頁與捲軸並修正：

- **分頁按鈕左緣。** `tab_a/b/c` 的圖從 x 452 起，前兩欄是白色。Flash 的 `TextArea`（168,560 285×68）加在 `ChatBase` 之上，底色蓋住第一欄，所以只看得到 x 453 的一欄白邊。新版原本把紀錄底色放在分頁圖下方，露出兩欄白邊；現在底色排在分頁圖之後。三個分頁各自選取時，x 449–456 的像素與 Flash 相同。
- **分頁文字。** `ChatArea.initializeTab` 給 Label 加 `GlowFilter(0xffffff,1,2,2,16)`；新版補上 1px 白色描邊，行高由 24px 改為 18px（原本文字低 3px）。
- **捲軸。** 新版的捲軸節點少了 `flex-scrollbar` class，箭頭與滑塊都沒有定位。Flash 的 Flex `VScrollBar` 寬 16px、在文字區內側（x 437–452），外框 1px 灰、軌道 `#1a1a1a`，`GameChatScrollBar` 的 10px 箭頭與 8px 滑塊置中。新版照此繪製，出現捲軸時文字右側留 18px。
- **紀錄行距。** 用原版 Ruby 同一場 1vs1 發送五則短繁中訊息，Ruffle 載入 cwming 後，五行的首個黃色像素在 y 562、574、586、598、610。原版 `GameChatArea` 設 10 px 字級與 2 px leading。新版從 15.5 px 改成 12 px，修正後五行出現在原版位置，五行全顯示時收起捲軸。超過可見行數時，實跑確認滾輪每格移動三行（36 px），點一次箭頭移動一行（12 px）。新版也讓捲軸本身接收指標事件，保留 Chat、Game、All 各自的內容。 [行距對照](multiplayer-chat/log-line-spacing.png)（上原版、中修正前、下修正後）。

- **落敗的 LOSE。** 同日另跑兩場 1vs1（Flash 訪客落敗、新版訪客落敗）。`maincall.swf` 的 `lose` 影片本來就有血跡：血跡圖在遮罩下，第 18 到 25 格由上往下揭開，字母在遮罩之上。兩版停格時血跡的外接框相同（面板內 x 280–497、y 116–303），新版沒有需要修改的地方。 [落敗對照](/mnt/project-files/duel-chat-ui/lose-flash-vs-new.png)

[分頁與捲軸對照](/mnt/project-files/duel-chat-ui/tabs-scrollbar.png) · [ChatArea.as](../../../app/client/src/view/scene/game/ChatArea.as#L251) · [ChatBase.as](../../../app/client/src/view/image/game/ChatBase.as#L99)

真人對戰另有 `ChatBase` 的三顆分頁按鈕（`tab_a/b/c`，由 `chat_base.swf` 抽出 up 狀態，`extract_quest_detail_art.py --chat-tabs`）。開場三顆都顯示，點選的那顆隱藏、標籤轉紅（`SelectedChatTab`），其餘標籤為黑。All 與 Game 顯示對戰記錄，Chat 是另一個聊天區，不含對戰記錄。任務用 `ChatArea(false)`，不顯示分頁按鈕。實跑在 3vs3 移動後依序點 Chat、Game、All 驗證。Flex 4 的 SwfxPrinter 把 `DefineShape4` 輸出成 `DefineShape6`，抽圖工具已視為同一種。 [Game 分頁](multiplayer-3v3/22-native-chat-tab-game.jpg)

狀態訊息的時機：Ruby 的 `pl_entrant_buff_on_event_handler` 先送狀態圖示（Game `SC73`），緊接著送「__NAME__ 得到「X」狀態」（`SC6` 的 `11:編號,名字`）。Flash 的 `Server.commandPush` 讓每個指令等前一個指令的畫面播完，所以訊息一定在圖示出現之後。攻防中的狀態本來就依攻防佇列排序；攻防以外（例如移動階段開始時的狀態）新版原本收到就寫入，比發牌動畫與圖示都早。現在這類訊息記下它所跟隨的狀態事件序號，等圖示真正出現才寫入，後面的訊息依序排在它後面。以 `--duel-events '2:buff=1/1/9'` 實跑：第 2 回合發牌動畫結束、兩側毒圖示出現後，雙端才依序寫出兩行「得到「毒」狀態」，接著進入移動階段。 [重播測例](../../../tools/legacy-web/check_game_duel.mjs) · [原版送出順序](../../../app/server/src/controller/duel_controller.rb#L1308)

原版 Ruby 在普通真人對戰先送防禦完畢（Game `SC24`），再送決定攻擊力的訊息（`SC6 7:點數`），接著送整組攻防牌（`SC25`）。Flash 將訊息排在防禦牌的翻牌之後、整組牌退場之前。新版依此處理沒有前置技能、補牌或生命值等演出的攻防。重播原版 3vs3 敗方封包並暫停 `SC25` 時，修正後在防禦結束就能看到「決定攻擊力 15 點」。恢復封包後，才出現「你受到了5點傷害」。 [訊息修正前後](/workspace/shared/unlight-web-port/parity-continuation/match-defence-log/comparison.jpg) · [瀏覽器重播](../../../tools/legacy-web/check_match_defence_log.py) · [Ruby 送出順序](../../../app/server/src/controller/duel_controller.rb#L611) · [Flash 接收順序](../../../app/client/src/net/server/GameServer.as#L618)

### 聊天

對戰室聊天依 Flash `view/scene/match/ChatArea.as`：頻道選單 `ChannelComboBox` 在 (8,455) 48×14，清單寬 95px，有 Ch:A、Ch:B、Ch:C、Duel 四項，選了就送 Chat `CS9`（`cs_channel_in`）。輸入框為 `ChatTextInput(CHANNEL_LOG)`，最多 64 字，按 Enter 或 `MatchBG` 的送出鈕送 `CS7`（`cs_message_channel`，訊息與目前頻道）。Ruby 回 `SC5` 給同頻道所有人，記錄區照 `GameLobbyChatArea` 使用白色 12px 文字。固定繁中 Flash 的裝置字型為 cwTeX 明體，行高為 14px。切頻道後兩個頻道互不相通，頻道歡迎詞也照 Ruby 原文顯示。對戰結束返場時，Flash 對戰內的 `ChatArea.final` 先送 `channelIn(0)` 再清空全部記錄，`MatchView` 的聊天區又送一次，所以返場後記錄區只剩兩行頻道歡迎詞；新版照做並已實跑。未連線時輸入、送出與選單都停用，蓋上原本的 0.7 黑罩。`MatchView` 每次開啟會向 Data 要前 10 筆封鎖名單，新版同樣讀取，`MessageLog` 會略過被封鎖者在頻道和對戰中的發言。

來向封鎖使用 Data `SC12` 狀態 4，封鎖計數可以是 0。Flash 會以 Data `CS5`／`SC9` 讀角色名稱，普通聊天依名稱過濾。新版進入配對頻道後，也透過原有的 Data 連線取得狀態 3、4 的角色名稱，一般好友卡維持既有的讀取規則。實跑在同一個原版 Ruby 頻道確認兩筆 `Chat SC5` 都送達，Flash 和修正後的新版都隱藏封鎖者的頻道訊息，並顯示另一位玩家的訊息。Node 另外驗證對戰與觀戰文字共用過濾、全體廣播仍照常顯示，以及離開頻道後舊連線無法再讀名稱。 [原版與新版畫面及封包](/workspace/shared/unlight-web-port/parity-continuation/match-chat-block-resolve/README.md)

配對畫面讀取封鎖清單首頁，並沿用同一次登入已讀過的其他封鎖頁。原版 Ruby 的第 11 筆封鎖關係只在 `Data SC12` 的 offset 10 回傳。繁中 Flash 和新版都用原版 Ruby 實測未翻第二頁、翻頁後重進、解除封鎖後重進三個狀態。三次頻道訊息都由原版 Ruby 送達。兩版皆在翻頁前顯示訊息，翻頁後隱藏，收到本地 `Lobby SC38` 後恢復顯示。這組畫面也記錄了原版跨次進場保留舊行的行為。 [三段畫面與封包](/workspace/shared/unlight-web-port/parity-continuation/match-chat-block-pages/README.md)

配對頻道紀錄隨登入保留最近 999 筆訊息。回到頻道列表、回大廳再進配對、切換聊天子頻道時，舊行維持可見。普通對戰及觀戰在進出時清空，返場後接收該次的新歡迎行。真 Ruby 實測三次重進各新增一次歡迎，之前允許顯示的訊息在兩次尚未連入新頻道的選單也仍可見，封鎖期間的那筆訊息維持隱藏。 [原版行為、正式入口與畫格](/workspace/shared/unlight-web-port/parity-continuation/match-chat-log-persistence/README.md)

滾輪（2026-12-05）：頻道訊息 `LogTextArea` 是 Flex `TextArea`，`TextArea.mouseWheelHandler` 只停止事件傳遞，由裡面的 TextField 捲動 `MouseEvent.delta` 行；Flash Player 外掛的 delta 是瀏覽器 wheelDelta 除以 40，滾一格捲 3 行。新版原本用瀏覽器預設捲動（一格約 100 px），現在對戰室聊天、Raid 聊天、戰鬥紀錄與大廳消息都照每格 3 行（`attachFlexTextWheel`）。

實跑送入三次相同英數訊息及「繁體好友灣」後，固定繁中 Flash 的三列起始像素在舞台 y=485、499、513，繁中列在 y=526。新版套用原版 `cwming.ttf` 的完整 26,775 字元對照表，並將首列與 14px 行高調到實跑位置。完整 WOFF 沿用原字形及 GPL 授權。頻道連線後，記錄區接收滑鼠滾輪。實測向上滾一格使 `scrollTop` 從 114 變成 72，對應原版的三行。12px 專用 WOFF 依固定原版逐字把水平進位捨入整像素。Chromium 實測同一則英數訊息由 132.21875px 調為 130px，繁中訊息由 83.03125px 調為 82.03125px，兩則的測得像素邊界與固定原版一致。實測 63 字中英數混排仍可換行和完整選取。初次登入頻道及 Ch:B／C 的原版系統歡迎，依固定版裝置字型使缺少的「参」「数」不占字距，原始文字和滑鼠複製都保留這兩字。首次歡迎的數字從 x251 對齊原版 x227。回到 Ch:A 的歡迎與同文發言可用完全相同的封包傳達，皆沿普通頻道行的繪製規則。 [六筆原服封包與歡迎詞畫格](/workspace/shared/unlight-web-port/parity-continuation/match-chat-font-live/native-welcome-missing-glyph/README.md) [字距量測與混排驗收](/workspace/shared/unlight-web-port/parity-continuation/match-chat-font-live/horizontal-advance.md) [無損畫格與量測](/workspace/shared/unlight-web-port/parity-continuation/match-chat-font-live/README.md)

配對紀錄溢出後，原版在舞台 (348,468) 顯示 16px 寬、140px 高的 `LobbyChatScrollBar`。新版接回七張原圖，滑塊沿用原九宮格。固定測例第 10 行開始顯示捲軸。上下箭頭、點軌道和拖曳實測的滑塊 y 座標依序為 541、535、541、490、526，與繁中 Flash 一致。操作按原版的 14px 列距和 9 列頁高，按住箭頭先等 500ms，再每 35ms 重複。 [新舊對照截圖與操作量測](/workspace/shared/unlight-web-port/parity-continuation/match-chat-scrollbar/README.md)

長按軌道另用 54 則原版 Ruby 訊息實跑。按下立刻翻一頁，Flex 樣式指定先等 500ms，再以 35ms 間隔續翻，保持按下時的方向。兩版的滑塊在固定游標處停止，向上停在 y521，向下停在 y554。離開軌道會暫停，持續按住移回才可續翻，在軌外放開可終止。555ms 定時放開及移回軌道的取樣畫格仍出現不同頁數。另在相同 Ruffle 中用 Adobe Flex 3.6 小型 TextArea 記錄 ActionScript `ScrollEvent`。長按時兩次續翻的首個間隔量得 89ms，後一次 30ms。首次續翻前離開再移回，下一次翻頁約等 511ms；已成功續翻後重入則在 21ms 發生。這些事件量測可解釋部分固定時間取樣差異。新版保留 Flex 樣式的 500／35ms。 [長按、停點與放開的量測](/workspace/shared/unlight-web-port/parity-continuation/match-chat-track-hold/README.md) · [隔離 Flex 事件時間](/workspace/shared/unlight-web-port/parity-continuation/match-chat-track-clock/ruffle-flex-event-clock.json) · [測例原始碼](/workspace/shared/unlight-web-port/parity-continuation/match-chat-track-clock/clock-probe-sources.tar.gz)

完整配對場景以觀察用 Loader 載入相同 SHA-256 的固定繁中 SWF，接原版 Ruby 收到 54 個 `SC5`，直接記錄 ActionScript `ScrollEvent` 與指標事件。約 560ms 放開的這次測例中，第三次翻頁在 ActionScript 551ms 已發生，反映該頁的第一張合成畫格到約 726ms 才取到。另一測例的指標實際在 218／614ms 離開並重入，下一次翻頁在 1148ms，期間保持原頁。已完成首次續翻後再移回，兩次翻頁曾在同一個 977ms 的 ActionScript 時點送出。固定時間試跑的最終頁數隨實際指標事件和播放器計時變化。 [場內事件與檔案雜湊](multiplayer-chat/track-repeat-event-clock.json) · [原版兩個測例的停點](multiplayer-chat/04-stock-track-repeat.jpg)

對戰中依 `view/scene/game/ChatArea.as`：開場送 `CS10`（`cs_channel_out`）離開所有頻道，輸入框在 (169,631) 258×20，白字透明底（`GameChatInput`），按 Enter 送 `CS6`（`cs_message_duel`），對象是 Game `SC7` 給的對手玩家 ID。Ruby 把 `SC4` 回給雙方，兩邊的 Chat 與 All 分頁都以黃字顯示，Game 分頁不顯示。對手的發言會讓 `talk.swf` 說話圖示（`ChatTalk`，位於 (172,61)）淡入 0.3 秒、停 0.5 秒、淡出 0.5 秒，自己的發言不會。圖示動畫依原檔：第 40 格跳回第 8 格，循環顯示一到四個點。圖示屬於 GameView 深度 6 的 `BaseCardFrameScene`，會被深度 14 的階段列蓋住，Flash 實跑時畫面上看不到，新版放在同一深度。對戰結束後送 `CS9(0)` 回到 A 頻道。Flash 回配對畫面時建立新的 `MatchView`，選單回到 Ch:A 並再送一次 `CS9(0)`，頻道記錄在開戰時清空，新版照做。

實跑：兩個新版帳號在原版 Ruby 上互傳頻道訊息、切到 Ch:B 後互相收不到、再開 1vs1 互傳對戰訊息，並檢查分頁、黃字與說話圖示的透明度。另與 Ruffle 中的原版 Flash 在同頻道和 1vs1 對戰中互傳英文訊息，雙方都收到 `名字:內容`，對戰的 Chat 分頁兩邊都是黃字、行距 16px。下拉清單的位置、行高與選中底色已和 Flash 截圖對齊。Ruffle 缺中文字形，所以只能比對英數字。 [頻道選單比對](multiplayer-chat/01-channel-list-flash-vs-native.jpg) · [頻道記錄比對](multiplayer-chat/02-channel-log-flash-vs-native.jpg) · [對戰聊天比對](multiplayer-chat/03-duel-chat-flash-vs-native.jpg) · [重跑腳本](../../../tools/legacy-web/check_match_chat.py)

封鎖對手的 `Chat SC4` 時，原版 `ChatCtrl` 先交給 `MessageLog` 過濾文字，再獨立觸發說話圖示。新版沿用同樣分流，圖示回呼只觸發原 `talk.swf` 動畫。Chromium 以兩個帳號連線原版 Ruby，驗證封鎖者發言仍觸發 300／500／500 毫秒的淡入、停留、淡出，Chat 和 All 都沒有該段文字。發話者可看到自己的訊息，自己不觸發對手圖示。 [原版 ChatCtrl](../../../app/client/src/controller/ChatCtrl.as#L249) · [實跑封包與舞台畫格](/workspace/shared/unlight-web-port/parity-continuation/game-chat-blocked-bubble/README.md)

### 狀態效果圖示

原版以 `BuffClip`（`buff.swf` 的 `BuffImage`）顯示中毒、麻痺、攻防增減等 28 種狀態。Ruby 用四個命令通知：`sc_buff_on_event(player, index, buff_id, value, turn)`、`sc_buff_off_event(player, index, buff_id, value)`、`sc_buff_update_event(player, buff_id, value, index, turn)` 與 `sc_entrant_cured_event(player)`，Game 為 `SC73`／`SC74`／`SC75`／`SC50`，Quest 各加 30，Watch 的前三個同號、解除為 `SC51`，中途觀戰另以 `SC93` 重送「ID,數值,回合,角色」。新版由同一個戰鬥核心讀取，任務、對戰與觀戰共用。 [Flash 處理](../../../app/client/src/view/scene/game/DuelCharaCards.as#L503) · [Ruby 命令表](../../../app/server/src/protocol/command/gamecommand.rb) · [核心讀取](../../../web-client/quest-data.js)

清單規則依 `CharaCardClip` 與 `CharaBuffsTable`：同一 ID 再次附加時沿用原位置並改寫回合與數值；移除與倒數要 ID 和數值都相同；倒數後回合上限 9，歸零即移除；解除會清掉控制（25）以外的全部狀態。數值為 0 的狀態不換格，停在第一格。

畫面有兩處。桌面每方最多顯示 4 個，依剩餘回合、再依 ID 排序，我方從 x=310 往左、對手從 x=410 往右，間距 44，y=314。桌面圖示在補牌、攻擊、防禦與等待階段開始時以 1 秒淡入，決定攻防點數、兩種換角與收場時淡出。淡出期間新增的狀態要到下一次淡入才看得見。角色卡正面則依附加順序列出全部狀態，位置 (25, 50)、間距 25，翻到背面時隱藏。滑鼠停在圖示上 0.5 秒顯示 `BuffClip.as` 的繁中說明，沿用提示開關。圖示、十格數值與 100 格回合數字由 `extract_quest_buff_art.py` 從 `buff.swf` 逐格匯出，說明文字沿用原版 Flex 的裝置字型。新版共用繁中介面的 cwTeX 明體，涵蓋所有 28 段說明。 [圖示模組](../../../source-login/quest-battle-buff.js) · [匯出工具](../../../tools/legacy-web/extract_quest_buff_art.py)

狀態變化與傷害、技能、骰子共用演出順序。核心替每筆變化記下抵達時的回合與階段；攻防中抵達的排進該組攻防的演出佇列，其餘在畫面演到同一階段時套用，所以不會早於同時抵達的傷害出現。

中毒與麻痺不在回合末倒數。Ruby 的 `FinishPoisonStateEvent`、`FinishParalysisStateEvent` 掛在 `determine_move_phase` 之後：移動出牌結束（`SC17`）、距離更新（`SC40`）後，中毒的角色先受 1 點非敵對傷害（`SC43`，猛毒為 2 點），接著才是倒數（`SC75`），兩者都早於移動結果（`SC18`）。Flash 收到 `SC43` 後由 `StandChara` 開始命中特效與傷害數字，並由 `HP.as` 排入血條、數字及 `SleepThread(1000)`（按 1.7 倍速取整為 588 ms）。`GameView.eventWait` 在執行前一輪排入的血條之前會先處理下一筆 `SC75`，在 `DuelTable` 和 `DuelCharaCards` 同步更新該側的圖示。畫面完成這側的扣血停留後，才處理下一側的傷害或移動結果。新版原本只在攻防內演出 HP 變化，攻防以外的傷害只改了核心的數值，血條會一直少扣，直到換角才校正。現在核心把「不屬於任何一組攻防、也不是移動階段回血」的當前角色 HP 變化（傷害、回血、直接設定）記成 `hitPointEvents`，場景沿用狀態變化的階段判定逐筆演出：命中特效、傷害數字、血條與 588 ms 停頓；同階段的一般狀態與後續移動、攻防保持原有演出順序。攻防外的回血（回合末的全隊回復等）走同一條路，播放回血特效。 [Ruby 中毒事件](../../../app/server/src/model/chara_card.rb#L3132) · [Flash 血條佇列](../../../app/client/src/view/scene/game/HP.as#L644) · [核心紀錄](../../../web-client/session.js) · [場景佇列](../../../source-login/quest-battle-entry.js)

另以原版 Ruby 在首回合讓雙方都中毒，照常按移動 OK 取得兩次非敵對傷害、倒數與移動結果封包。Chromium 重播驗證每次扣血後各等 588 ms，最後一次扣血後才揭示移動結果。雙方同回合中毒時，先顯示的一側圖示自行倒數，另一側在自己的扣血演出開始時才更新，兩個圖示都先於各自的 HP 數字更新。 [重播測試](../../../tools/legacy-web/check_match_poison_pause.py) · [修正前後畫格](/workspace/shared/unlight-web-port/parity-continuation/game-poison-pause/comparison.jpg) · [雙側圖示對照](/workspace/shared/unlight-web-port/parity-continuation/game-poison-order/comparison.jpg)

同時中毒及麻痺的首回合另外固定原服重播。每側各送一次 `SC43` 及兩次 `SC75`。Flash 先更新中毒圖示，接著執行這側的扣血數字和停留，才取出後一筆麻痺倒數。新版在同一側完成毒傷演出時解除麻痺，然後播放對側毒傷與倒數。Chromium 取樣時我方麻痺已消失、對手麻痺還在；兩側的移動結果仍等完整演出後才開始。 [重播測試](../../../tools/legacy-web/check_match_poison_pause.py) · [雙側麻痺退場對照](/workspace/shared/unlight-web-port/parity-continuation/game-paralysis-order/comparison.jpg)

實跑（隔離的原版 Ruby）：

- 弗雷特里西 #131 以移動牌發動「一閃」，ATK+2 持續 3 回合。房主的桌面左側與角色卡、訪客的桌面右側、觀戰端同時出現圖示，回合末倒數為 2、1，再次發動時回到 3。
- 利恩 #42 的「劫影攻擊」命中後讓對手麻痺 2 回合，三端依序顯示 2、1、歸零移除，之後再次附加。
- 第 6 回合才進場的觀眾收到 `SC93`，進場當下就在桌面與角色卡顯示 ATK+2 剩 2 回合。
- 多妮妲 #155 的「殘虐傾向」（特殊 2 點以上，命中時隨機給予中毒、麻痺或封印 2 回合）連跑數場，三種都出現過。中毒那兩回合，房主、訪客與觀眾三端都在移動出牌結束時先看到命中特效、「1 damage」與血條少 1，此時圖示仍是 2；當時新版約 1 秒後圖示才變 1，再揭示移動牌。麻痺與封印的圖示、角色卡圖示與訊息正常。
- C.C. #351 在移動階段以特殊牌發動「滅菌空間」，回合末 Ruby 依序送出技能使用（`SC80`）、解除（`SC50`）與全隊回復 1 點（`SC48`）。C.C. 身上的麻痺與封印在回合末從三端的桌面與角色卡同時消失，房主端的原版封包已收進測例。這一場另外發現：`SC48`（全隊回復）與 `SC44`（全隊傷害）指名的若是當前角色，Flash 的 `Entrant.partyHeal`／`partyDamage` 會改發一般的 HEAL／DAMAGE 事件，血條與特效照常演出；新版原本只演不帶角色索引的回血與傷害，這類命令只改數值、血條不動。現在攻防內外都比照處理；重跑時 C.C. 中毒、HP 4/6，回合末圖示清除、回血特效播放、血條回到 5/6，訊息為「你的HP回復了1點」。
- 同一組角色讓 Ruffle 中的原版 Flash 當訪客對照：第 1 回合第一組攻防取得的 ATK+2 在第二組攻防開始時才出現，位置、圖樣與數字和新版同位置逐像素對齊；擲骰與結果期間隱藏，下一回合補牌時淡入並已倒數為 2。
- 我方一側也讓 Ruffle 中的原版 Flash 當訪客對照：多妮妲命中後庫恩 #434 麻痺，Flash 訪客的角色卡圖示與桌面左側圖示在同一階段和新版訪客逐像素比對，角色卡 60 × 36 的範圍內只有 1 個像素差到 27，桌面圖示的位置、圖樣與數字相同（差異只在背景路燈的取樣與計時條）。攻防結束後桌面圖示以 1 秒淡入，是 `CharaBuffsTable` 的 bring-on，截到半透明屬正常。
- 中毒扣血停留期間的畫面依原始碼核對：`DuelTable.moveCardDropPhaseFinishHandler` 只停計時、收回手牌拖曳並把方向卡切到停用影格，移動色帶要到下一個階段的執行緒才換掉，所以 Flash 停留期間仍保留移動色帶與方向卡，新版的 `settling` 狀態相同。Flash 訪客連跑 8 回合沒有抽到中毒，這一點沒有畫面對照。
- 任務 PvE（Quest 連線，命令編號為 Game + 30）以原版 Ruby 實跑三場。弗雷特里西 #131 打魔女山谷的蝙蝠與矮人：「一閃」命中後角色卡出現 ATK+2 剩 3 回合與訊息「得到『攻擊力增加』狀態」，Bonus 計數由 0 到 2。利恩 #42 打地圖 4 的大蛙共 10 回合：「劫影攻擊」讓敵人麻痺，敵方桌面圖示依序 2、1、移除，重複兩次；最後一擊「毒牙」與「劫影攻擊」同時命中，中毒 3 與麻痺 2 並列。說明提示的位置與對戰相同。

說明提示（滑鼠停在圖示上 0.5 秒）：原版是 Flex `ToolTip`，樣式來自 `UL.css` 的 `ToolTip`（`help.png` 九宮格 12／37、白字 12 px、黑底），沒有指定字型，所以 Flash 用的是玩家系統的裝置字型。先前新版把整個提示框放在游標 + (11, 22)、用 80% 透明的 `help.png` 直接疊在場景上，這次依 Flex 原始碼修正：

- `ToolTipManagerImpl.positionTip` 把 ToolTip 放在游標 + (11, 22)，但 `ToolTipBorder` 的可見外框畫在 ToolTip 內縮左 3、上 1、右 3、下 3 的位置，所以外框左上角在游標 + (14, 23)。Ruffle 裡實測的外框左上角正是游標 (332, 326) 的 (346, 349)。貼齊舞台邊界時，外框停在距右緣與下緣 3 px 處。舞台寬 780，比戰鬥盤面寬 20 px，靠右的提示會伸到那一條上，新版改把提示掛在舞台層。
- 外框底下先畫 95% 的黑底（圓角 2），再疊 `help.png`，所以原版幾乎不透出場景；下方另有一道 `RectangularDropShadow`（距離 3、40%）。新版補上黑底、圓角與陰影。
- 文字欄位的四邊各有 2 px 邊距，再加上 4 px 與 2 px 的 padding：文字左右各離外框 6 px，上方 4 px。每行另帶 Flex 預設的 2 px 行距。繁中 cwTeX 明體的單行文字高 12 px，含行距與邊距的外框高 22 px，最寬 294 px（文字 282 px）。
- 牌組編輯的 COST 提示是同一個 Flex `ToolTip`，一併修正：外框從游標 + (14, 23) 起、兩行高 42 px、靠右時停在 x 777。`deck-monster-first` 案例以原版 Ruby 重跑通過。

在原版 Ruffle 載入繁中裝置字型後，用同一組狀態事件在原版 Ruby 上實跑。中毒提示寬約 166 px、麻痺約 139 px，外框都高 22 px。新版原先套了另一份明體且高 25 px，現在沿用 cwTeX 明體並調整行高。桌面三個位置與角色卡一處都量到游標 + (14, 23)；原版狀態圖示各自只顯示自己的提示，新版也會先攔住下層出牌區和角色卡的說明。[繁中狀態提示 Flash 與新版對照](multiplayer-buffs/12-device-font-tooltip.jpg)

放大仍能看見邊角與文字抗鋸齒的差異。原版 SWF 明確宣告 `help.png` 的九宮格為 12／37 px，但 Ruffle 的麻痺外框可用整張 48 × 48 貼圖以最近鄰縮成 139 × 22 px 重現。比對無文字的上 4 排和下 5 排，99.6% 以上的像素每個色階差都在 2 以內。新版依 SWF 宣告保留九宮格，Adobe 播放器的實際外框仍待確認。[原版樣式](../../../app/client/data/css/UL.css.cn#L52)

[Flash 與新版桌面圖示](multiplayer-buffs/01-table-flash-vs-native.jpg) · [房主角色卡與觀戰端](multiplayer-buffs/02-host-card-and-spectator.jpg) · [麻痺與中途進場](multiplayer-buffs/03-paralysis-and-join.jpg) · [中毒扣血先於倒數（房主、訪客、稍後的房主、觀眾）](multiplayer-buffs/04-poison-tick.jpg) · [解除與回合末回血（訪客）](multiplayer-buffs/05-cure-and-party-heal.jpg) · [我方桌面與角色卡圖示（Flash 訪客與新版訪客）](multiplayer-buffs/06-player-side-flash-vs-native.jpg) · [說明提示的外框位置（Flash 與新版）](multiplayer-buffs/07-help-face-position.jpg) · [任務中的狀態圖示](multiplayer-buffs/08-quest-statuses.jpg) · [任務中敵人施加的中毒](multiplayer-buffs/09-quest-enemy-poison.jpg) · [重跑步驟](qa.md#重跑狀態效果圖示)

任務裡由敵人施加的狀態也已實跑：第 7 張地圖的「漂浮空中的魂魄3」第一格是大蛙 L2（#1008，「噴毒」），玩家全程不出牌。第 2 回合中毒後，玩家一側的桌面（左側）與角色卡同時出現圖示，之後每回合移動階段開始先扣 1 HP 再倒數 3、2、1，中途再次中毒時回到 3，歸零後兩處圖示一起消失，記錄區寫入「你受到了1點傷害」。

行動限制（`sc_entrant_constraint_event`，Game `SC46`、Quest `SC76`、Raid `SC47`）：Ruby 在回合開始前（`start_turn_phase`）對處於限制狀態的角色送出旗標（1 前進、2 後退、4 原地、8 換角），移動階段結束後送 0 解除，只送給本人。`DropTable.plConstraintHandler` 把對應的 `MoveButton` 切到第 2 格（停用圖）並關閉點擊。新版核心記錄旗標，移動鍵與換角鍵顯示同一張停用圖、不可按，核心也拒絕送出被封的方向；任務、對戰、襲擊共用。這個事件只有依命令定義組成的測例，沒有實跑（需要 `FEAT_CONSTRAINT` 技能在對手防住攻擊時觸發）。 [Flash 按鍵](../../../app/client/src/view/scene/game/DropTable.as#L668) · [Ruby 狀態](../../../app/server/src/model/chara_card.rb#L3845)

技能對手牌與回合數的事件（編號依序為 Game／Quest）：

- 卡值改寫 `sc_entrant_update_card_value_event(player, id, u_value, b_value, reset)`（`SC61`／`SC91`）：Ruby 只改手牌中 1 到 60 號的行動卡（整法、如意、龍鯉的雷等）。Flash 的 `Duel._overrideActionCards` 兩方共用一張表，手牌立刻換數字，對手的牌在翻開時（`FoeHand.openCardsHandler`）、新發的牌在發牌前套用。Ruby 的 `reset` 可先更新本方桌牌，已翻開的對手牌則在收桌時恢復印刷值。`BaseHand` 先將 600 和 300 ms 除以 `Unlight.SPEED` 1.7，再交給會再次除以速度並取整的 `SleepThread`，所以等待是 207 ms → 恢復牌面 → 103 ms → 進入飛牌。以隔離原版 Ruby `1:value=6:9` 探針實跑 1vs1，保存訪客用 #4 攻擊、房主用 #1 防守的 `SC61` 與 `SC25`。Chromium 重播確認對手 #4 在飛牌前已從 6/9 恢復為印刷值 2/2。 [Flash 收桌](../../../app/client/src/view/scene/game/BaseHand.as#L549) · [重播](../../../tools/legacy-web/check_match_rewritten_sweep.py)
- 卡片鎖定 `sc_card_lock_event(id)`、解除 `sc_clear_card_locks_event`（Game `SC69`、`SC70`，Quest `SC99`、`SC100`）：只送給被鎖的一方。`BaseHand.cardLock` 以 `FlipCardsThread` 把手牌換成大張的鎖定牌背（`acframe` 的 `lLock`）並播開牌音效，解除時翻回並播放牌音效。Ruby 的 `Entrant#card_is_enabled?` 對鎖定牌的出牌與翻面不回應，所以新版不送這兩種請求，牌面也不顯示箭頭提示。
- 手牌上限 `sc_entrant_cards_max_update_event(player, cards_max)`（`SC63`／`SC93`）：Flash 只記自己的上限，`EmptyCardBase` 在下一次補牌階段才調整空格數，多的格子逐一出現並各播一次 `cardempty.swf` 的 `add`（外框由白色在 14 格內褪回原色，底下的光暈留 10 格），之後每隔 500 ms 再播一次；少的格子直接移除。開場的 5 格也各播一次 `add`。光暈圖由 `extract_quest_detail_art.py --hand-slot` 匯出。
- 回合數改寫 `sc_set_turn_event(turn)`（`SC68`／`SC98`）：`MultiDuel#set_turn` 對兩位參戰者各送一次，上限 18。Flash 的 `Duel.setTurn` 只更新 HUD 的回合數。新版的對戰核心仍以實際打過的回合計數，另記 `turnOffset`，HUD 顯示兩者之和，下一回合的 `SC13` 以改寫後的數字加一驗證。

- 陷阱 `sc_entrant_trap_update_event(player, kind, distance, turn, visible)`、`sc_entrant_trap_action_event(player, kind, distance)`（Game `SC65`、`SC64`，Quest `SC95`、`SC94`）：`kind` 是設下陷阱的技能編號，`TrapActionEvent` 把 276、278、277、279、395 對到 `effect_trap.swf` 與 `effect_trap_act.swf` 的 a、b、c、d、e。標記掛在該方站立圖的 `DIS_X_SET[distance-1]`、`y=416`：剩 2 回合顯示第 1 格（兩隻蝶），剩 1 回合第 2 格，0 回合隱藏；設在自己身上的陷阱只有 `visible` 為真時才顯示。觸發時在同一位置以透明度 0.9 播 11 格光柱與 `ulse20`，1 秒後 0.5 秒淡出。兩者都走 `addNoWaitViewSequence`，新版在收到時直接播放。素材由 `extract_quest_hit_art.py --traps <ffdec.jar>` 匯出到 `quest-hit-art/index.json` 的 `traps`，畫面在 `source-login/quest-battle-trap.js`。

- 變身與貓化 `sc_entrant_on_transform_event(player, type)`、`sc_entrant_off_transform_event(player)`、`sc_cat_state_update_event(player, index, value)`（Game `SC83`、`SC84`、`SC76`，Quest `SC113`、`SC114`、`SC106`）：`StandChara` 的變身處理把場上的站立圖在 0.5 秒內淡出，再讓新的站立圖在 0.5 秒內淡入，不佔用畫面佇列。`type` 0 換成 `<standImage>ch`，1 換成 `standchara01cat` 並把 `Duel` 依隊伍位置記的貓化狀態設為真；解除時換回原圖並清掉該位置的貓化。`sc_cat_state_update_event` 只在該位置尚未貓化且 `value` 為真時，把目前站著的角色變成貓。換人時新角色依序採用：該位置貓化則用貓、角色編號 20 或 27 且帶封印狀態（`BUFF_SEAL` 9）則用 `ch`、否則用原圖。`extract_battle_card_art.py --transform-stands` 匯出七張 `ch` 與貓的站立圖（`transformStands`）。`DropTable.currentFace` 在一般變身時把臉部特寫換成 `<standImage>ch_f`（貓化不換），換人時只有帶封印的 20、27 號角色用 `ch` 的臉；新版在下一次臉部特寫進場時改用對應的圖。這次同時補齊了先前缺少的 69 張角色臉部特寫（`extract_quest_detail_art.py --move-face`）。變身當下場上的舊臉先退場（`plCharaTransformHandler` 排入 `outFace` 與 HideThread），新版由 `quest-battle-entry.js` 的 `endCutIns(side)` 處理（2ac27d8）。
- 布偶 `sc_entrant_stuffed_toys_set_event(player, num)`（`SC91`／`SC121`）：`StandCharaImage.setStuffedToys` 讓站立圖裡的 `doll` 影格停在 `num + 1`（只有 `standchara73` 有，1 到 3 隻）。換人時只有角色編號 73 會把目前的數量帶到新的站立圖。

- 霧（霧隱）：`sc_set_field_status_event(kind, pow, turn)`（`SC66`／`SC96`）在 `kind` 為 1 且 `turn` 大於 0 時，`GameView` 於站立圖之上、外框之下加上 `bg_btl03b_mist.swf`（一張 380 px 寬的霧氣圖；原素材的根時間軸有 239 格，NearBG 繼承的 BaseImage 載入後停在第 1 格），`turn` 回到 0 時移除。`sc_entrant_on_lost_in_the_fog_event(player, distance, truth_distance)`（`SC87`／`SC117`）讓該方多出近、遠兩個分身（載入卡片原本的站立圖），連同原本的站立圖在 0.5 秒內變成 30% 的黑色剪影，距離牌改為 `hiding`、兩方原圖站到中距離；只有被隱藏的一方收到真實距離，該距離的剪影隨後變亮（70%、亮度 0.8）。`sc_entrant_hide_move_action(dist)`（`SC41`／`SC71`）在隱藏中移動時改亮新的距離。`sc_entrant_in_the_fog_event(player, range)`（`SC89`／`SC119`）只有 `player` 為真時有作用：把對手在射程內的剪影在 0.1 秒內染紅（透明度 0.5，紅 0.8、綠藍 0.1），其餘恢復黑色。`sc_entrant_off_lost_in_the_fog_event(player, distance)`（`SC88`／`SC118`）讓分身淡出、原圖復原並把距離設回 `distance`。攻擊階段的桌面依 `DropTable.setAttackPhase`：對手在霧中，或自己在霧中而不知真實距離時用 `atk_all`，否則自己在霧中時以真實距離決定近戰或遠程。`extract_quest_detail_art.py --fog` 匯出霧氣圖。霧的回合數用完時 Ruby 的 `check_field_status_finish_turn` 先以 `sc_entrant_move_action` 重送真實距離、再送 `turn` 為 0 的場地狀態，距離牌因此回到實際距離而剪影仍留到解除事件。`StandChara` 只保留一條 `_animeThread`，後到的霧事件會打斷前一個還在進行的補間，新版同樣在目前的色調上停住。實跑（`fog=2`）第 1 回合的分身、距離牌、霧氣與第 2 回合的真實距離剪影和 Flash 一致。

單側入霧時，原版 `StandChara` 呼叫 `Duel.setDistance(4)`，`RangeImage.setHiding` 將繁中 `range_ch.swf` 的 `hiding` 從空白第 1 格播到第 17 格。新版沿用原素材的逐格時間軸。隔離原版 Ruby 以既有 `1:fog=1` 測例發出真正的 Game `SC66` 和 `SC87`。重播房主封包時，霧氣與敵方近、遠剪影出現，畫面只顯示隱匿距離，房主沒有收到對手的真實距離。[原版 ActionScript](../../../app/client/src/view/image/game/RangeImage.as#L94) · [雙端原服封包](../../../tools/legacy-web/fixtures/match-fog-range.json) · [標牌入場截圖](/workspace/shared/unlight-web-port/parity-continuation/game-range-hiding-entrance/comparison.jpg)

`NearBG(BG.UBOS)` 的原版 Ruffle 探針透過正式 `getShowThread` 掛載霧氣，72 個舞台停格始終是根第 1 格，三片霧圖的 X 座標為 0、379.95、−379.95。探針在取樣結束後手動啟動影片做對照，才看到時間軸前進與霧片位移。重播原服 Game `SC66/87` 的房主封包時，先前新版約 1.41 秒偏移 91.9 像素，修正後保留第 1 格位置，照常顯示隱匿標牌與對方剪影。[原版停格來源](../../../app/client/src/view/image/BaseImage.as#L53) · [階段截圖與驗收](/workspace/shared/unlight-web-port/parity-continuation/game-fog-mist-static/README.md)

退霧的 `SC88` 也立即移動近、遠兩張剪影及影子。原版 `StandChara` 呼叫各分身的 `updateDistance`，以 300 毫秒 Quad In 移往回傳的距離，同時以 500 毫秒淡出，淡畢才移除。原版 Ruby 定點測例從首回合入霧一路正常過牌至下一回合，房主收到 `SC88(對手, 2)`。新版重播原封包時兩張剪影分別從 X=472、680 收攏至 X=576，並於 500 毫秒淡出後移除。[原版退霧](../../../app/client/src/view/scene/game/StandChara.as#L692) · [原版站位補間](../../../app/client/src/view/image/game/StandCharaImage.as#L413) · [雙端原服封包](../../../tools/legacy-web/fixtures/match-fog-exit.json) · [階段截圖](/workspace/shared/unlight-web-port/parity-continuation/game-fog-silhouette-exit/comparison.jpg)

照明 `SC89` 的原版 100 毫秒 Sine Out 同時改變剪影的 RGB 乘數與透明度。真原服單側入霧測例中，房主收到 `SC89(true, "1,2")`，訪客收到值為 false 的同射程通知。重播房主封包，近距與中距剪影都有可見的中間色和透明度，最後為 RGB 乘數 (0.8, 0.1, 0.1)、透明度 0.5，遠距剪影為黑色、透明度 0.3。[原版照明處理](../../../app/client/src/view/scene/game/StandChara.as#L742) · [雙端原服封包](../../../tools/legacy-web/fixtures/match-fog-light.json) · [階段截圖與驗收](/workspace/shared/unlight-web-port/parity-continuation/game-fog-light-tween/README.md)

驗證：`check_game_duel.mjs` 在原版 1vs1 封包中插入上述事件；實跑以 `run.py --duel-events` 讓原版 Ruby 在指定回合透過原本的模型方法發出事件（見 `qa.md`「重跑技能事件」）。


`sc_buff_off_event` 以技能事件探針實跑（`--duel-events '1:buff=1/1/3,buff=2/1/3;2:unbuff=1'`）：第 1 回合兩方都帶中毒與麻痺，第 2 回合解除中毒後，Flash 與新版的桌面與角色卡都只剩麻痺並補到第一格。 [解除狀態對照](multiplayer-buffs/11-buff-off-flash-vs-native.jpg)

### 閒置警告與中斷

原版 `Main.as` 把每一次點擊記為操作時間，等待配對時 `MatchWaitingView` 持續以 `dummyClick` 刷新。對戰中 `GameServer#checkMouseOperation` 在換角階段結束、對手攻擊開始（自己不攻擊）及自己不防禦的防禦開始時檢查：超過 5 分鐘無點擊顯示「警告／暫時無法確認您的操作。若持續這樣的狀態，對戰將會被中斷。」，超過 8 分鐘關閉 Game 與 Match 連線並顯示「因長時間無操作的關係與伺服器的連線中斷。」，按 OK 重新載入。大廳各連線的 `Host` 心跳每 3 分鐘檢查一次，繁中版閒置超過 3 小時同樣關閉並重新載入。新版用共用的操作時鐘重現這三條規則，等待房間時也持續刷新。雙方都不點擊的 3vs3 實跑：開局後約 6 分鐘第 2 回合的檢查點出現警告，約 8 分 20 秒出現中斷提示並離開對局。雲端 Flash 同樣在閒置 5 分鐘後跳出警告框（Ruffle 缺中文字形）。 [原版檢查點](../../../app/client/src/net/server/GameServer.as#L160) · [原版心跳](../../../app/client/src/net/Host.as#L301) · [Flash 與新版並排](multiplayer-3v3/23-idle-warning-flash-vs-native.jpg)

戰鬥訊息的出現時機：Flash 的 `scMessage`／`scMessageStrData` 以 `Server.commandPush` 排進命令佇列，`GameView.eventWait`（任務為 `QuestView`）每輪只取一個命令，等它的畫面序列跑完才取下一個，所以訊息要等前面命令的演出結束才寫入。新版原本一收到封包就寫入。現在攻防結算中收到的訊息排在已收到的技能、擲骰與傷害演出之後，後面的訊息維持先後；移動結果之後的「現在的距離」等揭牌、箭頭、收牌與距離移動結束才寫入，「取得主動權」在移動結果之前送出，照舊立即寫入。原版 Ruby 的 Q82 實跑：「你受到了1點傷害」→「決定攻擊力 13 點」→擲骰→「對手受到了1點傷害」，「現在的距離 1」在移動結果演完後約 2 秒出現（`check_source_battle.py --case feat-replacement` 檢查這個順序）。「變換戰鬥角色」等換角的立繪交換演完才寫入（3vs3 換角實跑：演出開始後約 1.2 秒，與演出結束同時）。「N回合結束。」不是伺服器送的：`GameServer`、`QuestServer`、`RaidServer` 的 `scDuelStartTurnPhase` 在第二回合起自己寫入 `Const.SV_MESS_TURN_END`（繁中帶句號），排在 `setTurn` 之後；觀戰則由 `WatchRealDuel` 送 `DUEL_MSGDLG_TURN_END`（不帶句號），Raid 的紀錄欄不顯示這一行。新版原本漏了這一行，現在在回合數更新時寫入（3vs3 落敗實跑：第二次攻防的演出結束後、回合數更新前一刻出現）。狀態變化等其他階段的訊息仍是收到即寫，待逐項核對。 [原版命令佇列](../../../app/client/src/net/server/Server.as#L168) · [原版回合結束訊息](../../../app/client/src/net/server/GameServer.as#L506) · [原版逐一取命令](../../../app/client/src/view/GameView.as#L403)

技能與訊息時機的涵蓋（2026-12-04 盤點）：全部玩家卡（含復活角色）與怪物卡的技能、105 張事件牌都以兩個新版帳號在原版 Ruby 上的 3vs3 掃場實跑過；Flash 的命令佇列另逐段對照了移動、攻防、回合開始（補牌、陷阱、變身）、換角、陣亡換角、和局、時間到、觀戰、任務與襲擊（見下面幾段）。原先列為待驗收的「其餘技能真人實跑」與「攻防與移動以外階段的訊息時機」都在這些範圍內，已無剩餘項目。

Flash 動畫佇列對照（2026-12-04）：雲端 Ruffle 每秒只畫 2 至 3 格，畫面截圖無法逐格比對，所以改看佇列本身。`tools/legacy-build/build-queue-probe.sh` 另編一份原版客戶端，只在 `Server.commandPush`／`commandShift` 與 `GameView.eventWait` 加上 `log.writeLog`（push、shift、每段 view sequence 的執行緒類別、整段 joined），其餘程式不動。Ruffle 0.8.0 的 `ExternalInterface.call` 不會把除錯紀錄印到頁面主控台，`check_browser.route_flash_log` 改寫 Ruffle 的呼叫函式把每行連同時間交給 Playwright；`capture_match_flash_guest.py --flash-console` 存成 `flash-console.txt`，`--host-trace` 另把新版房主收到的封包與對戰區每次 DOM 變化（含時間）每 30 秒存進 `host-trace.json`。以 Flash 訪客（`--flash-plays`，原版 Ruby 開 `DUEL_EVENTS=1:damage=1/99`）對新版房主跑 3vs3 九回合，涵蓋第 1 回合移動階段的傷害、擊倒後換角、技能發動與攻防結算後的傷害：Flash 每個指令都等前一個指令的 view sequence 結束才開始（補牌 3 至 5 秒、對手移動牌翻開約 2.4 秒、有點數的結算 5 至 7.5 秒、無點數的結算沒有動畫），新版在同一串封包上的畫面先後相同：補牌與事件牌補完才切到移動階段，移動階段開始後才扣第 1 回合的 HP，翻牌收桌後才進攻擊階段並顯示點數，換角與新角色 HP 在下一回合補牌之前，技能結算的 HP 變化在下一個攻擊階段之前。這次沒有找到先後不同的地方；秒數仍以原始碼常數為準（Ruffle 的幀數會拉長每段）。

佇列對照擴大到任務 CPU 戰（2026-12-04，`build-queue-probe.sh` 也記 `QuestView`／`RaidView` 的 eventWait；`capture_quest_flash.py --flash-console`、`capture_quest_buffs.py --host-trace`）。找到一處差異並修正：移動結算時發動的技能，Ruby 依序送出技能加成（`SC97`）、技能使用（`SC110`）、技能抽牌（`SC87`）、距離（`SC70`）與結算（`SC48`）。Flash 的 `BonusMessScene` 把加成提示的出現與收回（約 1.5 秒）排進 view sequence，之後 `FeatClip` 的 ShowThread 才把技能特寫放上舞台（不等播完），接著才發牌、滑動距離、翻牌。新版原本讓加成提示與技能抽牌同時開始，特寫要到翻牌才出現；現在 `moveSettlementLead` 先等加成提示播完、再開始特寫，技能抽牌、距離滑動與翻牌都排在它後面。重跑任務 1（角色 10,20,30）：加成提示 34391→35859 ms，特寫 35996，發牌 35997→36928，翻牌 36928。 [新版](../../../source-login/quest-battle-entry.js) · [Flash 加成提示](../../../app/client/src/view/scene/game/BonusMessScene.as#L109) · [Flash 特寫](../../../app/client/src/view/scene/game/FeatClip.as#L160)

觀戰也用同一方法比對（`capture_match_watch.py --flash-console` 記 Flash 觀戰端佇列，`--host-trace` 記新版觀戰端的對戰區 DOM 變化，存成 `watch-dom-trace.json`）：1vs1 觀戰時移動結算的加成提示 161516→163100 ms、特寫 163103、骰子 165008、之後才是攻擊方結算，與 Flash 觀戰端的佇列先後相同，沒有差異。

觀戰時右下角的房主名稱是 `DuelAvatars._nameLabel`：(510,660) 250×30 的預設 Label，只設白色與靠右。新版原本用 11px、行高 30px 置中，字比 Flash 低約 5px；現在照 Flex 預設 Label 用 10px、行高 14px 貼頂、左右各留 2px，1vs1 觀戰實拍的字形亮點範圍與 Flash 相同（x 705–756、y 663–670）。 [Flash 標籤](../../../app/client/src/view/scene/game/DuelAvatars.as#L119)

房間預覽的角色資料（`DataArea` 的等級、名稱、BP、勝負、勝率）與牌組名稱（`AvatarArea._deckName`）都掛 `GlowFilter(色,1,2,2,16,1)`，強度 16 等於 2px 實心描邊。新版原本是 1.5px，描邊比 Flash 細；改成 2px 後，觀戰實拍中標題黑邊的像素數 631→745（Flash 786）、數值白邊 41→124（Flash 204）。剩下的差距來自 Ruffle 裝置字型較粗。 [Flash 預覽標籤](../../../app/client/src/view/scene/match/DataArea.as#L596)

和局、時間到與最後一回合陣亡換角也逐一比對（任務 1 蝙蝠 `1:turn=18,steal=0/99,damage=0/14` 和局；`2:turn=17` 角色 10,20,30 時間到；`2:turn=15` 加 `--enemy 10061` 讓第 18 回合陣亡換角後直接結束）。Flash 收到 `SC41` 後的 view sequence 是停 BGM、`SleepThread(1500)`、全部收場、清手牌，最後才是結果畫面；新版在和局與時間到都是同樣的先後（結算後約 1.5 秒收場、再出結果）。差異出在第三種：`SC57` 陣亡換角之後，Ruby 接著送換角、`SC58` 與 `SC41`，Flash 的 `endGame` 排在換角的 view sequence（新角色登場約 1 秒）之後，新版原本在 `SC41` 一到就開始 1.5 秒的等待，等待與換角動畫重疊，收場提早約 1 秒。現在 `presentDuelResult` 先等尚未完成的換角演出，再開始 1.5 秒等待。重跑：換角完成 131108 ms，收場 132609，結果 133146。 [新版](../../../source-login/quest-battle-entry.js) · [Flash 收場](../../../app/client/src/view/QuestView.as#L962)

陷阱與變身（`2:transform=0,trap=276/2/3/1;3:spring=276/2,restore`）：Ruby 在回合開始一口氣送出 `SC43` 到 `SC46`、`SC113` 變身、`SC95` 陷阱設置，Flash 依佇列先補牌（約 3 秒）、補事件牌、移動階段開始（頭像進場），然後雙方變身各自先讓 DropTable 的頭像 `outFace` 離場（`addViewSequence`，站姿替換則是 `addNoWaitViewSequence` 不等），最後才放上陷阱標記；第 3 回合的觸發與還原也排在移動階段開始之後。新版原本一收到就畫陷阱標記並替換站姿，比 Flash 早約 7 秒（上一回合的攻防還沒播完）。現在陷阱與站姿事件也記下所在回合與階段，跟狀態圖示一樣等畫面到達才套用；移動階段的那批等頭像進場後才開始，變身先等該方頭像離場再處理下一個。重跑：移動階段 68607 ms，我方頭像離場 69118、站姿 69136，對手頭像離場 69363，陷阱標記 69368。霧走同一條路（`2:fog=2;3:light=2/1+2;4:unfog=2`）：Flash 的 `SC96` 與 `SC117`／`SC118` 在移動階段開始之後才執行，新版改動後同樣在補牌結束、移動階段出現時才進霧與出霧（66757、125053 ms），不再在上一回合攻防時就變暗。

Raid 首領戰也比對過（`capture_raid_flash.py --flash-console --profounds 1,1,1,1:0 --click 442,165 --click 30,51 --click 406,374`；新版 `capture_raid.py --host-trace --profounds 1,1,1,1:0 --step vortex --step start --step start-ok --play 400`；`1:0` 把渦固定在地圖 1 的第 0 個位置，Flash 才點得到）：`RaidView.eventWait` 與任務相同，一次一個指令。攻防結算（Flash `BattleResultPhase` 4.8 秒）之後才扣 HP、再進下一個攻擊階段，新版扣 HP 在結算後 5.1 秒、下一階段再 1 秒；回合時間到（結果 6）時同樣是停 1.5 秒、收場，再出結果（新版 `SC12` 後 2.6 秒出現結果畫面）。沒有找到先後不同的地方。

角色語音（2026-12-04）：繁中建置開啟 `VOICE_ON`，`Voice.as` 對已釋出語音的角色（`Const.RELEASING_CHARA_VOICE`）、稀有度 6 以上的出戰卡在先攻（`Duel.determineMovePhase`）、技能（`featUseEvent`）、換下與換上（`StandChara.changeStartHandler`／`plCharaCardChangeHandler`）、重傷、勝敗（`playerDamageHandler`／`foeDamageHandler`，勝敗行依次數輪換）、和局（`bringAllOff`）、回復（`playPlayerHealEffect`）要求 `/public/sound/voice/chara/jp/…` 的語音，開場台詞（GameServer 有台詞 ID 時）與故事閱讀另有 `dialogue`、`story` 兩套。新版原本完全沒有這部分，現在 `source-login/voice.js` 照原版移植：受控制（BUFF 25）時不播、變貓時改播 99999 的 `nya`、`VOICE_RELATIVE` 夥伴改用 `related` 檔名，`BaseSound` 共用一份播放清單，第一個語音建立聲道後 `playing` 一直為真，所以之後的台詞只排進清單、等播完才輪到（原版行為照搬），音量跟選項的 VOICE。素材鏡像沒有任何語音檔，兩版都只發出請求、沒有聲音。實跑對照：DEBUG Flash 的 `url :` 紀錄與新版 `--host-trace` 記下的檔名，在同一套任務（`2:turn=15`、`--enemy 10061`、角色 10,20,30）依序都是 `00001/battle/lose1`、`00002/battle/change_in`、`00002/battle/heavy_damage_def`、`00002/battle/lose2`、`00003/battle/change_in`、`00003/battle/draw`（新版另有一句自己發動技能的 `feat12`，Flash 那場沒出牌）。 [Voice.as](../../../app/client/lib/Voice.as) · [新版](../../../source-login/voice.js) · [測試](../../../tools/legacy-web/check_voice.mjs) [Flash 頭像](../../../app/client/src/view/scene/game/DropTable.as#L767) · [Flash 站姿](../../../app/client/src/view/scene/game/StandChara.as#L429)

另查對戰實測缺的三個語音檔：`public/sound/voice/dialogue/jp/292.mp3`、同目錄的 `311.mp3`，以及 `public/sound/voice/chara/jp/00005/battle/draw.mp3`。24 個固定公開提交中有 23 個取得完整檔案清單，包含原版程式樹、素材鏡像與替代來源。三個路徑、同名 MP3 和對應的 Git LFS 指標在所查清單皆無。另外檢查兩份 UnlightCloud Shell Windows ZIP、一份 Docker ZIP，以及 Shell macOS preview +5 的 TAR 和 preview +6 的 DMG，仍無這三檔。兩份 macOS 封裝各含 64 個音檔，只有 BGM 和一般音效。`ULGG_Unlight` 的指定提交讀取回 404。這次核對封裝檔案清單，SWF 及 Unity 資產包內部仍未掃描。 [固定素材鏡像](https://github.com/ni-light/Unlight-Images/tree/0ec2d2ffb0e294e46cd0edfb84c9778e3dd4ed0e) · [Shell 發布](https://github.com/UnlightCloud/shell/releases)

繁中 1vs1（Rust）實跑缺四個語音資源，包含角色 3 的回復、角色 5 的先攻和開場台詞 292／311。53 個公開素材庫的預設分支指向三個已取得完整清單的提交，沒有新增來源。另掃描固定原版素材和繁中建置共 7,442 個 SWF，沒有內嵌音訊標籤。這四檔仍無可驗證的來源。 [四個路徑與掃描範圍](/workspace/shared/unlight-web-port/parity-continuation/voice-library-recheck/README.md)

`SC63` 的畫面已在上面的技能事件比對過。`SC62`（`MultiDuel#start_turn` 在第一回合前對兩方各送一次武器加成）另以 Flash 訪客 #131 配勇者長劍、新版房主 #310 配妖魔長劍實跑（`capture_match_flash_guest.py --host-weapons 4 --guest-weapons 9`，`match-3v3-fixture.rb` 的第五個參數依站位裝上武器）：兩版角色卡的 ATK 旁都是紅字 +4／+2、DEF 旁白字 −2／−1，位置與字形一致。 [武器加成對照](multiplayer-buffs/10-weapon-bonus-flash-vs-native.jpg)和局後的領獎已實跑（`capture_match_3v3.py --scenario finish --draw --return`，兩邊同為 #310、都不出戰鬥牌）：第 18 回合後兩端顯示 draw，`MultiDuel#get_reward_result` 把和局當作敗方獎勵，兩端都進領獎、直接領取後回到房間清單，免費場次 3→2、升級後 AP 6/6，與 Ruby 存檔一致。對手候補欄與思考圖示已用 3vs3 的 Flash 訪客對照（`capture_match_flash_guest.py --rule 1 --host-roster 310,1,41 --guest-roster 421,141,191 --host-weapons 9`，第 1 回合碧姬媞倒下）：`DuelCharaCards` 替對手每張卡都建 `DuelCharaCardClip`，還沒公開的候補是只有底板、等級與攻防都寫「?」、沒有名字與 HP 數字的標籤，新版原本不畫這兩格，現已補上；選角中的一方頭上的 CHARA CHANGE 圖示位置兩版一致；這張圖裡新版圖示是不透明的，Flash 則一直停在淡色第 1 格，後來已照 Q970 擊倒比對修正（[敵方單獨倒下後接替](quest-pve.md#敵方單獨倒下後接替)）。 [候補標籤與思考圖示對照](multiplayer-3v3/25-foe-reserve-tabs-and-think-flash-vs-native.jpg)怪物立繪目前仍只有任務用到的那幾種。

## 目前整合版

| 項目 | 整合版基準可證明的行為 |
| --- | --- |
| 大廳入口 | 對戰 `btn_f` 進入正式對戰場景。襲擊 `btn_k` 進入襲擊場景，目前完成入口畫面、渦與持有清單、詳情面板，見[新版襲擊實作](#新版襲擊實作)。任務另有入口。 |
| 好友／頻道／房間 | 已接入 Data、Match、Game、Chat、Watch。實跑空房、單房主建房與取消、雙帳號選房與加入、房滿通知、Game 開場，以及頻道與對戰聊天。牌組左右鍵（`MatchBG` 的 `back`／`next`，`(334,636)`、`(352,636)`）在頻道清單與房間清單都可用：`AvatarArea.leftDeckClick`／`rightDeckClick` 讓 `DeckEditor.selectIndex` 在第一個與最後一個牌組之間循環，`changeClick` 經 Lobby 連線送 `cs_update_current_deck_index`，回覆後更新牌組名稱、cost、卡面與位置指示；建房面板與等待中不可按。新版與 Flash 實測切到空牌組 `No.3 Deck 3 cost 0` 的畫面一致。快速比賽（`MatchBG.quick`，`(217,418)` 135×32）只在排名頻道（頻道規則 2、4、5、6）可按，建房鍵在這些頻道不出現：`pushQuickStartButtonHandler` 先比對頻道的 cost 限制（不合就跳「牌組COST與此區規定不合，所以無法入場。」），再依牌組張數送 `cs_add_quickmatch_list`（Match CS5），`RadderWaitingView` 顯示共用的 `WaitingPanel`「正在等待對手加入」與 Cancel；Cancel 送 `cs_quickmatch_cancel`（CS6），收到 `sc_quickmatch_cancel`（SC14）才關面板，按鍵在一次按下後 3 秒才再受理。等待結束而未開戰時（取消、`sc_error_no`、`sc_room_exit_success`）照 `MatchView.connection` 送一次 `cs_room_exit`。Ruby 每 5 秒配對一次：被選為房主的一方收 `sc_create_room_id`、房間列更新與 `sc_match_join_ok` 後送 Game `cs_match_start`；另一方收 `sc_quickmatch_join_ok`（SC12）坐進客位；頻道 `cpu_matching_type` 不為 0 時，等滿 60 到 120 秒改進 CPU 房，玩家坐客位並在 `sc_match_join_ok` 後自己送 `cs_match_start`。新版實跑取消、單張牌組被拒（「這個牌組不符合遊戲規則」）、雙帳號約 15 秒配對進 3vs3，以及逾時對上 CPU；Flash 實跑等待面板、取消、被拒與 CPU 對戰，畫面一致（Ruffle 的裝置字型標籤不顯示中日文）。 [等待面板](multiplayer-quick/01-wait-flash-vs-native.jpg) · [牌組被拒](multiplayer-quick/02-refused-flash-vs-native.jpg) · [CPU 對戰](multiplayer-quick/03-cpu-duel-flash-vs-native.jpg) · [Flash 快速鍵](../../../app/client/src/view/MatchView.as#L688) · [Ruby 配對](../../../app/server/src/controller/match_controller.rb#L107) |
| 戰鬥 | 任務戰鬥已有獨立驗收。普通 1vs1 兩版已實跑首回合移動、兩組普通攻防、分階段揭牌、正常骰值、扣血、初擊獎勵、次回合補牌和前進、艾伯李斯特 Lv1 的精密射擊，以及普通致死、賽果、直接領獎、猜高成功、猜錯退出、四葉草重猜、白色石楠 1 不足與石楠 3 補正、升級及同頻道載入返場。3vs3 已實跑開場、對手候補遮蔽、首回合主動換角、死亡換角、18 回合連續對戰，以及第 18 回合依總 HP 判定的勝、敗與和局。真人對戰已改用任務戰鬥核心。3vs3 全滅收場已實跑。其他技能的真人實跑與戰鬥訊息時機已由全角色掃場與命令佇列對照涵蓋，襲擊見「新版襲擊實作」。1vs1 旁觀已實跑，見[新版觀戰實作](#新版觀戰實作)。 [次回合實拍與封包](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-turn-two/README.md) · [精密射擊](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-precision-shot/README.md) · [猜錯與道具](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-reward-items/README.md) · [3vs3 原版盤點](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/duel-3v3-roster-switch-source.md) |
| AP／免費對戰次數 | 普通 1vs1 完賽後驗到兩端免費場次 3→2。敗方 AP 維持 5/5，勝方因升級取得 6/6，返場顯示與 Ruby 存檔一致。免費場次設為 0 再打一場（`capture_match_3v3.py --free-duels 0 --return`）：敗方 AP 5→3，勝方升級後 6/6，返場的 AP 條與 Ruby 存檔一致。 [雙端實測](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-terminal/README.md) |
| 原碼和原素材 | Match、Watch、Chat、Raid 系列的 Flash 和 Ruby 原碼都在庫內。素材鏡像有繁中房間、頻道、觀戰、襲擊地圖和結果元件。 |

[Lobby DOM](../../../source-login/lobby.js#L44) · [Ruby 開發啟動器](../../../tools/legacy-server/run.py#L26) · [WebSocket 閘道](../../../tools/legacy-web/serve.py#L18) · [任務戰鬥截圖](../desktop/08-quest-battle.jpg)

## 多人對戰

### 入口、頻道、房間

1. 原版大廳「對戰」按下後播放大廳點擊音，更新角色，切入 Game 場景。GameView 先切成 Duel 模式並要求 Data 頻道表。Ruby 的 Data 回傳 19 個依索引對應的欄位，含頻道 ID、顯示名、人數、房間容量、規則、說明、牌組成本範圍、斷線懲罰、旁觀權限，以及 Match、Game、Chat、Watch 各端點。頻道在 Flash 陣列的選取索引與資料庫 ID 各有用途。以資料與部署映射選連線，保留頻道規則。 [LobbyView](../../../app/client/src/view/LobbyView.as#L484) · [GameView](../../../app/client/src/view/GameView.as#L155) · [Data 頻道清單](../../../app/server/src/controller/data_controller.rb#L130) · [頻道模型](../../../app/server/src/model/channel.rb#L141) · [Flash 頻道模型](../../../app/client/src/model/Channel.as#L28)
2. Match 畫面先清掉上次房間狀態，再疊入背景、聊天、房間詳細、角色與牌組、房間清單和頻道選單。標題與背景有依 `Unlight.SPEED` 調整的 ease-out sine 過場。頻道選定並連線才顯示房間。普通頻道用「建立房間」，階梯頻道用快速配對。等待、取消、轉入 Duel、頻道返回各有模態和控制鎖，房間刪除或已離開時會恢復可操作狀態。 [MatchView 初始化](../../../app/client/src/view/MatchView.as#L251) · [過場和圖層](../../../app/client/src/view/MatchView.as#L387) · [三種等待視圖](../../../app/client/src/view/MatchView.as#L499) · [退頻道](../../../app/client/src/view/MatchView.as#L981)
3. 伺服器分開處理普通／好友房、快速配對和 CPU 房條件。快速配對檢查登入、重複登記、現用牌組、AP、規則、成本及等候分組。普通建立／加入檢查房間是否存在、客滿、是否已開場、牌組與剩餘 AP，普通房和好友房可用不同 AP 常數。同 IP 有原版拒絕分支，測試應使用符合部署規則的隔離客戶端並記錄結果。使用已失效房號、取消途中或收到別人先開場的推送時，回到房間清單，待 Ruby 確認後才重新加入。 [快速配對](../../../app/server/src/controller/match_controller.rb#L81) · [建立房與限制](../../../app/server/src/controller/match_controller.rb#L436) · [入房到退出](../../../app/server/src/controller/match_controller.rb#L759) · [Flash 入房／旁觀分流](../../../app/client/src/view/MatchView.as#L623)
4. 聊天有全體、頻道、房間、Duel 和觀眾等路徑，保留伺服器各命令實際收件人及切換行為。尤其 `cs_message_room` 由原版 Ruby 遍歷相應 `online_list`，不能從命令名稱推斷是私訊。GlobalChat 在此另有襲擊求援事件用途。 [ChatCtrl](../../../app/client/src/controller/ChatCtrl.as#L187) · [Ruby Chat 各範圍](../../../app/server/src/controller/chat_controller.rb#L18) · [房間及頻道 Socket 清理](../../../app/client/src/view/MatchView.as#L650)

### 開場、戰鬥、結算、返場

1. Match 完成後，原版 Game 透過 `cs_match_start` 查 MatchLog 和同局對手，兩邊共用一個伺服器 `MultiDuel`。開場推送包括 1v1／3v3、場地、對手、各自牌組顯示與隱藏資訊、牌庫數、距離及切人條件。對手已離線有專門錯誤。Quest 已驗證的規則或畫面可以是開發參照，Game、Watch、Raid 各有命令表與接收時機。 [Flash 命令表](../../../app/client/src/net/command) · [Ruby 命令表](../../../app/server/src/protocol/command) · [Ruby Game 開場](../../../app/server/src/controller/game_controller.rb#L16) · [MultiDuel](../../../app/server/src/rule/multi_duel.rb) · [DuelCtrl 推送佇列](../../../app/client/src/controller/DuelCtrl.as#L263)
2. GameView 原版圖層含雙層背景、兩側 Avatar、開場角色與文字、手牌／桌面、HP、技能及狀態、位置和階段計時。開場動畫後解鎖操作，戰鬥隨服務推送進入補牌、移動／距離、攻防、擲骰、傷害、換人或倒下、下一回合。卡牌操作要保留索引、朝向、移除、時限和連續封包時正確播放順序。 [Game 畫面](../../../app/client/src/view/GameView.as#L224) · [遊戲開場時序](../../../app/client/src/view/GameView.as#L337) · [Ruby Duel 輸入](../../../app/server/src/controller/duel_controller.rb#L15) · [Ruby Duel 推送](../../../app/server/src/controller/duel_controller.rb#L446)
3. 賽果只從伺服器結算。Game 有 EXP、GEM、牌組經驗、免費次數或耗 AP、階梯 BP、成就及高低猜牌候選等分支。猜高／低、取消及重擲的命令需跟回合與伺服器候選對照。結算動畫結束後停戰鬥曲、收 HUD／兩隊角色／牌桌，約 1.5 秒收場延遲後更新角色並回到配對畫面。從配對畫面返回普通大廳會清理 Match、Game、Chat、Watch 連線。 [Ruby Game 結算](../../../app/server/src/controller/game_controller.rb#L148) · [猜牌運算](../../../app/server/src/controller/duel_controller.rb#L1599) · [GameView 結算與返場](../../../app/client/src/view/GameView.as#L538)
4. 正常 Duel 原碼未找到獨立的玩家「投降」按鈕或封包。可核對的是未開場、離線與中途退出。原版 Game 的 `do_logout` 依頻道政策選立即中止、短期限制入房。或在已開場、非 AI 且達回合門檻時由 AI 接續並按來源扣斷線者 AP。有可能在 AI 政策下因回合不足直接中止，階梯另記零回合斷線。觀眾退出及襲擊放棄個人持有項目是其他流程。 [Game 斷線政策](../../../app/server/src/controller/game_controller.rb#L320) · [Flash 戰鬥中止](../../../app/client/src/controller/DuelCtrl.as#L249) · [原版 GameView 觀眾退出](../../../app/client/src/view/GameView.as#L464)
5. 對手武器被動以雙方實際牌組驗收。原版 Game 取用兩個角色的 `duel_deck`，裝備投影遮蔽對手候補欄位，換入該欄位時才接收新資料。兩位真人換角已實跑（2026-12-04）：3vs3 主機 1,41,351 配武器 192,0,267、客人 21,141,191 配 0,208,0，`--duel-events '2:damage=0/99,damage=1/99'` 讓雙方第 2 回合同時換角。原版開場只送主機首位的武器資料（被動 25），客人的候補欄位被遮蔽；換角的 `SC72` 才帶來客人 #141 的被動 39，之後每回合開關被動 35。兩版的戰場標籤都在同一側出現與消失：首回合只有主機一側，換角後只有客人一側。 [每組上新版主機、下 Flash 客人：第 1、3、4 回合](images/match-weapon-passive-labels-flash-vs-new.jpg) [原版真人牌組](../../../app/server/src/controller/game_controller.rb#L48) · [候補裝備遮蔽](../../../app/server/src/rule/entrant.rb#L334) · [Quest 已驗的武器標籤](quest-pve.md#武器來源的戰場標籤)
   - 已實跑（3vs3，隔離原版 Ruby，`capture_match_3v3.py --rule 1 --scenario change`）：房主出戰角色裝「溟海的卡片」#192（被動 #25）時，房主左側與對手右側都顯示「溟海符」，換成沒有武器的候補後兩邊標籤消失。另一場房主的候補裝「咒印的卡片」#208（被動 #39）：開場 `sc_entrant_update_weapon_event` 給對手的候補欄位是空的，新版沒有提前顯示；房主換入後 `sc_entrant_chara_change_action` 附帶 #39，雙方畫面才出現「咒印符」，對手自己的「溟海符」維持不變。
   - 測試限制：`match-3v3-fixture.rb` 直接配未合成的武器 #10000 時，原版 GameServer 在 `cs_match_start` 於 `entrant.rb:91` 以 nil 武器加成拋出例外，房間不會開戰，新前端因此停在房間列表。這是測試資料的限制，不是前端問題；實跑改用 1 至 60 號武器或合成武器。
6. 3vs3 技能實跑兩場（#53、#73、#93 對 #113、#143、#173；#203、#233、#263 對 #283、#303、#333）：兩場都打滿 18 回合，到賽果與領獎為止沒有出現無法確認的狀態。

### 舞台格率

Flash 的影片、時間軸與 `Thread` 每個舞台格前進一步，所以跟著舞台格率走；BetweenAS3 補間與 `Timer` 依時間，不受影響。舞台平常是 24 fps；`QuestView.show`、`GameView.loading`（對戰與觀戰開場）、`RaidView.loading`（Raid 開戰）改成 24 × `Unlight.SPEED` = 40.8 fps，只有各畫面的 `finalize` 改回 24。所以任務地圖一直是 40.8，對戰後回到的房間列表與 Raid 戰後回到的地圖也維持 40.8，直到回大廳。戰鬥中 `FeatScene` 每收到一次技能使用就發 `FEAT_FPS_DOWN` 降到 24 fps，2.5 秒後的 `FEAT_FPS_UP` 恢復 40.8（每次使用各自計時，先到的恢復就結束重疊的降幀）。 [GameView](../../../app/client/src/view/GameView.as#L224) · [FeatScene](../../../app/client/src/view/scene/game/FeatScene.as#L89) · [RaidView](../../../app/client/src/view/RaidView.as#L1151)

新版以 `stage-clock.js` 記錄各畫面設定的格率與每次技能使用的到達時間，換算經過的舞台格數。戰鬥裡依舞台格前進的動畫都改用它：舞台背景的動畫、霧與捲動、計時條警告、對話泡泡、換角思考圖、弓箭標記、牌的揭示格、技能切入的角色立繪、陷阱發動、空手牌框與牌移動的命令間隔；Web Animation 以播放速率跟著格率變。Raid 地圖的渦、時限條閃爍、聊天開合與受傷震動、求援橫幅的 150 格也改依舞台格。原本 Raid 地圖用 SWF 標頭的 24 fps、陷阱與空手牌框也固定 24 fps，開戰後的速率都偏慢。單元檢查：`node tools/legacy-web/check_stage_clock.mjs`。瀏覽器量得求援橫幅從出現到收起，24 fps 時 8.29 秒（滑入滑出 2 秒加 6.25 秒），40.8 fps 時 5.74 秒（2 秒加 3.68 秒）。 [舞台時鐘](../../../source-login/stage-clock.js) · [單元檢查](../../../tools/legacy-web/check_stage_clock.mjs)

### 旁觀

只有可旁觀頻道且房間符合條件時顯示旁觀。滿房列表會依 watch 狀態決定旁觀或拒絕。WatchWaitingView 先確認並連線，Watch Server 從 MatchLog 和暫存 WatchDuel 套用 1v1／3v3 開場，初始過場後再取進度與延遲事件。觀眾端要保留晚加入同步、對戰中止和賽果，禁用玩家的牌、猜牌和角色控制，沒有玩家 AP／獎勵。退出確認後送原版 `cs_watch_finish`，清理獨立的旁觀與聊天訂閱。要包含房間刪除、未開始、無權旁觀、空狀態和晚入場。 [WatchWaitingView](../../../app/client/src/view/WatchWaitingView.as#L104) · [WatchCtrl](../../../app/client/src/controller/WatchCtrl.as#L168) · [Watch Ruby 開場](../../../app/server/src/controller/watch_controller.rb#L23) · [進度／退出](../../../app/server/src/controller/watch_controller.rb#L185) · [旁觀事件](../../../app/server/src/controller/watch_controller.rb#L1295)

#### 新版觀戰實作

觀戰收到 `SC23` 或 `SC25` 時，依原版先翻房主桌牌，再翻客方桌牌。封包標記鎖定的牌保持遮蔽。`SC26` 更新已知牌張並開始依原順序收桌；牌面相同時沿用原來的卡片。以原版回覆重播房主先攻、客方先攻及攻擊階段中途加入，修正前房主的牌會留到收桌才翻開，修正後在出牌階段結束就可見。三案都驗證牌往舞台 `(40,105)` 收完後桌面淡出並進入擲骰。此輪原始錄檔涵蓋一般牌，實際鎖牌、防禦階段中途加入與原版收桌逐幀畫面仍待驗收。 [重播畫面](multiplayer-watch/15-open-before-sweep.jpg) · [原始封包重播記錄](multiplayer-watch/watch-open-before-sweep.json) · [原版翻牌指令](../../../app/client/src/net/server/WatchServer.as#L545)

滿房的房間在可旁觀頻道顯示原版觀戰鈕，確認後連上 WatchServer。`SC8` 帶入對手、兩隊角色與傷勢，`SC11` 帶入牌庫數與距離，之後依原版每次 10 筆的速度重播房主一側的事件。WatchServer 的命令編號與 Game 錯開：`SC5` 是觀戰取消，`SC6–51` 對應 Game 減一，`SC52–91` 相同，另加 `SC92` 結束、`SC93` 狀態、`SC94` 牌庫數、`SC95` 距離、`SC96` 離房。傷害兩筆為 char 而非 int。 [觀戰命令讀取](../../../web-client/match-watch-data.js) · [Ruby 命令表](../../../app/server/src/protocol/command/watchcommand.rb)

畫面依原版觀戰分支：

- 房主手牌以 AudienceHand 的牌背發牌，桌面牌張依手牌位置出入。揭牌時我方桌面也像對手一樣翻開，先我方後對手。
- 不能出牌，OK 鈕與底座全程隱藏，移動鈕維持原貌但不可按，計時條維持滿長。觀戰重播以 `SC25` 凍結，`SC26` 先依序收完雙方六張牌，再淡出計時條 200 毫秒，`SC27` 才播放擲骰。44 筆原服回覆逐筆一致，觀戰端無遊戲操作。 [原版觀戰計時條](../../../app/client/src/view/scene/game/PhaseTimer.as#L122) · [完整舞台與驗收](/workspace/shared/unlight-web-port/parity-continuation/watch-combat-timer-hide/README.md)
- **攻防桌面。** 從頭觀戰的六張牌，以及攻擊階段中途加入後的五張牌，都收完才讓原桌面和計時條一起淡出 200 毫秒，接著擲骰。觀戰的桌面已空白或透明度未滿時直接清除，沿用原版的淡出條件。 [從頭觀戰](/workspace/shared/unlight-web-port/parity-continuation/watch-drop-table-exit/from-start-green/watch-timer-hide.jpg) · [中途觀戰](/workspace/shared/unlight-web-port/parity-continuation/watch-drop-table-exit/combat-join-green/watch-timer-hide.jpg) · [重播與驗收](/workspace/shared/unlight-web-port/parity-continuation/watch-drop-table-exit/README.md)
- 左下角改為「觀戰中」標誌、房主名稱和「退出」鈕。退出開 WatchExitPanel，按 Yes 送 `cs_watch_finish`，按 No 恢復。
- 左側為客人、右側為房主，與原版開場相同。
- `SC92` 以勝者名稱播 WatchResultScene：有勝者蓋 Win 印章，否則 Draw，下方 `result_watch.swf` 的橫條滑入、停 3 秒再滑出，之後回到房間列表。`SC96` 與中止則不播結果直接返回。

中途加入時，WatchServer 先重送狀態、一次遮蔽的補牌、桌面牌張、`SC94` 牌庫數、`SC95` 距離、目前回合與目前階段。在移動階段進場時，新版吸收這些重送，把整手牌當作該回合的一次補牌發出，發牌結束後再把牌庫設為 `SC94` 的張數。

實跑結果：新版三帳號在隔離 Ruby 上從頭觀看一場 1vs1，10 回合後顯示勝者並回到房間列表。另一場在第 3 回合才進場，牌庫由 48 重設為 27，之後跟到第 14 回合結束。第三場打滿 18 回合，`SC92` 在最後一組攻防已收尾後才到，此封包另收為重播測例。原版 Flash 觀戰在 Ruffle 中對照了牌背手牌、標誌、退出鈕、隱藏的 OK 鈕與移動鈕外觀。Ruffle 缺中文字形，房主名稱在 Flash 截圖中看不到。 [重播測例](../../../tools/legacy-web/check_watch_duel.mjs) · [實跑腳本](../../../tools/legacy-web/capture_match_watch.py) · [移動階段 Flash 與新版](multiplayer-watch/01-watch-move-flash-vs-native.jpg) · [中途加入](multiplayer-watch/02-watch-join-turn3.jpg) · [賽後返回房間列表](multiplayer-watch/03-watch-returned.jpg)

尚未對齊：

- 攻防收桌的先後依原碼核對，沒有 Flash 逐格畫面：Ruffle 在三個新版頁面同時執行的負載下約 4 秒才取到一張，收桌全程不到半秒。`Duel.determineBattlePointPhase` 先送 `SWEEP_ALL_PLAYER` 再送 `SWEEP_ALL_FOE`，`DuelTable` 把兩段 `getWipeAllTableCardsThread` 依序排進 `GameCtrl.addViewSequence`，所以房主（觀眾畫面的玩家側）桌面牌全部離場後對手牌才開始；每張牌依桌位延遲 `位次×0.04` 秒、以 0.2 秒 `EASE_OUT_EXPO` 飛向牌庫。新版 `sweepQuestTableCards` 同樣先收玩家側、等它結束再收對手側，延遲與緩動取自同一組常數。 [Flash 收桌事件](../../../app/client/src/model/Duel.as#L438) · [Flash 飛牌](../../../app/client/src/view/scene/game/BaseHand.as#L549) · [新版收桌](../../../source-login/quest-battle-move.js#L153)
- 3vs3 觀戰已取得 Flash 對照：重啟乾淨的 Ruby 後，Ruffle 裡的原版觀眾進入 3vs3 房間並跟到第 15 回合。對照後修正三處：對手未公開的候補只留問號分頁（無名稱；對戰者看到的 HP 空白，觀眾看到「0」）；對手的攻擊牌與防禦牌在各自的出牌結束命令就翻開（`scDuelAttackCardDropPhaseFinish`、`scDuelDeffenceCardDropPhaseFinish` 內的 `foeEntrant.openBattleCards`），不等到共同翻牌。
- 任務戰鬥的 `QuestServer` 同樣在出牌結束時翻開 CPU 的牌（`scDuelAttackCardDropPhaseFinish`、`scDuelDeffenceCardDropPhaseFinish` 內的 `foeEntrant.openBattleCards`）。新版任務畫面已對齊：敵方攻擊時，牌在攻擊出牌結束就翻開，玩家選防禦牌時看得到；敵方防禦時，牌在防禦出牌結束翻開。隔離原版 Ruby 實跑一場任務，第一回合敵方三張牌在共同翻牌前 2.7 秒翻開，之後打到結算。技能演出的先後維持任務原有的順序。
- 雙方都留著手牌時的重述也已與 Flash 觀眾同場對照（2026-12-04，`capture_match_watch.py --enable-watch --rule 0 --join-turn 3 --meek-host --meek-guest --flash-port 4394`）：第 3 回合進場時 Ruby 重送 6 張遮蔽手牌與對手 6 張，雙方移動階段各出 3 張後，兩版的房主手牌與對手手牌都剩 3 張，之後跟到第 18 回合結算。 [同場對照](multiplayer-watch/14-join-held-hands.jpg)

關閉觀戰的頻道：`capture_match_watch.py --disable-watch` 只在隔離資料庫把頻道 1 的 `watch_mode` 設為 0，第三個帳號選取滿房。原版 `MatchView.roomClickHandler` 只有在 `watchMode == WATCH_MODE_ON` 時才顯示觀戰鈕，滿房也不顯示加入鈕。原版 Flash 與新版同時實跑：兩邊都只顯示房間詳情，加入鈕與觀戰鈕都不出現（2026-12-04）。 [Flash 與新版](multiplayer-watch/10-watch-disabled-flash-vs-native.jpg)

#### 3vs3 觀戰的換角

WatchServer 對 3vs3 的兩副牌組都送 `CharaCardDeck#mask_cards_id`（第一張之後全是 0），所以觀眾連房主的候補也不知道，要等 `SC42` 換角才逐張公開。這帶來四處修正：

- 起始 HP 查詢原本把遮蔽的 0 號卡一併送出，閘道回 400，觀眾端整場的角色 HP 都沒有載入，候補頁籤因此把陣亡的角色顯示成滿血。現在只查已知的卡。
- 候補被 `SC42` 公開時，核心另查該卡的 HP（扣掉開場傷勢與公開後已收到的增減），一般 3vs3 對戰中對手候補公開時也走同一條路。
- 觀眾畫面在房主候補公開時載入該卡的資料與立繪，換角後的角色卡、血條、技能列才畫得出來；面板中尚未公開的候補照 `DuelCharaCards` 以未知卡顯示。
- 在死亡換角階段進場時，`make_init_commands` 只重送補牌、牌庫、距離、回合與 `SC28`，之後對手的 `SC42` 在等待下一回合期間到達。原本這筆換角只改了核心資料，畫面仍是倒下的角色，下一回合因出戰角色對不上而停在移動結果。現在比照 Flash 在 `SC42` 當下淡出舊立繪、換上新角色與血條。

- 等待下一回合期間收到 `SC28`（進場時重送的，或進場後才發生的死亡換角）時，照 `DuelCharaCards.changeStartHandler` 打開換角面板：房主還沒選就顯示面板與候補（被遮蔽的候補是未知卡），還沒選的一方顯示思考圖示；`SC29` 到達時收起。觀眾不能選角。

實跑：觀眾在第 17 回合對手選擇換角時進場，對手換成瑪格莉特 6/6，第 18 回合照常補牌、移動、攻防到結算。另一場房主全程不出牌，第 12 回合艾伯李斯特倒下，觀眾畫面換成利恩 7/7，候補頁籤的艾伯李斯特變成陣亡底板。 [換角階段進場](multiplayer-watch/10-join-during-dead-change.jpg) · [觀眾看到的房主換角](multiplayer-watch/11-spectator-host-change.jpg) · [房主換角當下進場](multiplayer-watch/13-join-host-change-selector.jpg) · [重播測例](../../../tools/legacy-web/check_watch_duel.mjs)

房主換角當下進場另以 `capture_match_watch.py --enable-watch --rule 1 --join-change --meek-host` 實跑：第 12 回合房主的艾伯李斯特倒下、面板還開著時觀眾進場，補完手牌後面板打開並顯示兩張未知候補，房主選定後換成利恩，觀眾跟到第 18 回合結算。

#### 攻防出牌階段中途進場

`WatchRealDuel#make_init_commands` 在攻擊或防禦出牌階段重送的順序是：狀態 `SC93`（有才送）、一次遮蔽的補牌（手牌加桌面牌的總數）、每張已在桌面的牌各一筆 `entrant_battle_card_add_action(side, 0, 0)`、`SC94` 牌庫數、`SC95`、回合，接著重跑該階段的處理：先送對手再送房主的攻防點數，然後才是階段開始。桌面只在決定點數、決定移動與回合結束時清空，所以防禦階段進場時，攻擊方的牌仍會重送。`SC95` 的先攻欄永遠是 false，因為 `WatchRealDuel` 從不設定 `@initi`。 [Ruby 重送](../../../app/server/src/model/watch_real_duel.rb) · [Flash 階段列](../../../app/client/src/view/scene/game/PhaseArea.as)

新版依同樣順序重建：先在 DRAW PHASE 橫條下把重送的牌發進手牌，再把已出的牌依序從手牌第一張移上桌，設定牌庫張數，然後以重送的點數開始該組攻防。對手已在桌面的牌也先算進對手手牌一起發，發完再由手牌第一張起移上桌（實跑：對手 3 張發完後變成手牌 1、桌面 2）。出牌階段以外的時點進場（出牌結束後、決定點數、擲骰結果、換角）沒有可重建的桌面，同樣先在 DRAW PHASE 橫條下發出重送的手牌與對手張數，再等下一回合。 [對手桌面牌的發牌](multiplayer-watch/12-join-foe-table-deal.jpg)進場的那一組一律當作該回合的第一組，下一組結束後回合收尾。上方階段列照 Flash `PhaseArea` 的規則走：`_duel.initi` 來自 `SC95`，進場當回合一定是 false，所以房主攻擊時亮的是第四格 Attack（`def_b`），對手出牌時改亮第三格 Defense（`def_a`），和房主自己畫面上的順序不同；下一回合恢復正常。

與 Ruffle 中的原版 Flash 觀眾同場同時進場對照（房主攻擊階段與房主防禦階段各一場）：階段列、ATTACK／DEFENSE PHASE 橫條與兩側點數、桌面兩張牌背與手牌一張的位置、之後的揭牌、對手的牌、擲骰與下一組攻防都一致。對照時另外修正四處：

- 觀眾看到的房主牌背原本用了對手手牌的小牌背（約 46×64），Flash 的 `AudienceHand` 用的是 `ActionCardClip` 自己的原尺寸牌背（56×86），手牌與桌面都已改正，移動階段觀戰也一併修正。
- Bonus 計數與提示（INITIAL DAMAGE、技能、一擊擊倒）在對戰改用任務戰鬥核心後就沒有再顯示。現在核心記錄每筆 `sc_duel_bonus_event`，攻防中抵達的排進該組攻防的演出佇列（技能獎勵在擲骰前、初擊獎勵在傷害後）。Ruby 的 `use_feat` 先送技能獎勵再送該技能的 `SC110`，任務戰鬥把翻牌前收到的獎勵與待播技能一起留到 `SC55`，再依收件順序播放（獎勵 1、技能 1、獎勵 2、技能 2、傷害），其餘在畫面演到同一階段時播放。任務、對戰與觀戰共用；觀眾只會收到房主的獎勵。
- 獎勵提示的圖原本只有初擊、技能 ×1 與一擊擊倒。`DuelBonusMessImage` 四種類型都把 `num_w` 停在獎勵數值那一格，所以補匯出技能 ×2 到 ×10 與生還獎勵（`bonus_sur`）×1 到 ×10；沒有圖的數值仍會累加計數。
- 行動牌正面與原尺寸牌背最外圈的白線，在 `acframe.swf` 裡是 30% 透明（`#FFFFFF4D`）的細線，匯出工具把描邊的透明度丟掉，畫成了不透明白框。`DisplayList` 現在保留描邊透明度，三張牌框已重匯，其餘像素不變。其他卡框已清查：以 `swfdump` 掃過 `data/image` 全部與 `public/image/card_event` 共 728 個 SWF，帶非不透明描邊的只有 7 個（`acframe`、`effect_hit_slash`、`life_recover`、`chat_base`、`result/lvup_avatar`、`result/itemrank`、`compo/compo_lvup`）。`acframe` 已重匯；打擊、回復與升級特效由 FFDec 或整段影片匯出，透明度原樣保留；`itemrank` 與 `compo_lvup` 的匯出本來就帶 `preserve_stroke_alpha`；`chat_base` 那條描邊完全透明（`#732A7E00`），匯出的底板逐像素檢查沒有這條線。大廳牌組、商店、暗房的卡框沒有半透明描邊。

實跑：房主以「精密射擊」攻擊不防禦的對手時，觀眾畫面先滑入 FEAT 提示、計數由 0 變 1，另一場對戰者自己的畫面在初擊後顯示 Bonus 1。提示的播放時機已照 `BonusMessScene` 排在技能切入之前；這張截圖是調整前的，提示和切入重疊。

[房主攻擊階段進場](multiplayer-watch/07-join-host-attack-flash-vs-native.jpg) · [房主防禦階段進場](multiplayer-watch/08-join-host-defense-flash-vs-native.jpg) · [觀眾看到的技能獎勵](multiplayer-watch/09-spectator-feat-bonus.jpg) · [重跑步驟](qa.md#重跑觀戰)

#### HP 變化訊息與觀眾聊天

原版 `HP.as` 在出戰角色的 HP 改變時自行寫入 Game 記錄，不經伺服器：受傷「你受到了 N 點傷害／對手受到了 N 點傷害」、回復「你的HP回復了 N 點／對手的HP恢復了 N 點」、`SC79` 直接設定「你的HP變回到 N 了／對手的HP變回到 N 了」，數值不大於 0 時不寫。觀戰改用玩家名稱：「名稱受到 N 點傷害」、「名稱HP N 回復」、「名稱的HP變回到 N 了」。候補角色的傷害與回復（`PARTY_DAMAGE`、`PARTY_HEAL`）和復活不寫。這些行排在畫面佇列裡，和血條同時出現，所以會晚於同時抵達的伺服器訊息。新版由戰鬥核心產生同樣的文字，記錄區把它留到該側血條開始變動時才寫入，最久保留 20 秒。任務、一般對戰與觀戰共用。 [原版 HP.as](../../../app/client/src/view/scene/game/HP.as#L644) · [文字表](../../../web-client/duel-message.js)

觀戰時 ChatArea 改用 `WATCH_LOG`：進場送 `cs_channel_out(0)` 與 `cs_audience_channel_in(房號)`，輸入列送 `cs_message_audience`，伺服器以 `sc_send_audience_message` 只回給同一房間的觀眾，Chat 與 All 分頁以黃字顯示，不觸發對手說話圖示。離場送 `cs_audience_channel_out` 並回到 Ch:A。實跑腳本在進場後送一行，確認觀眾自己收到「名稱:內容」、兩位對戰者都收不到。 [Ruby 觀眾頻道](../../../app/server/src/controller/chat_controller.rb#L58)

3vs3 觀戰已實跑：對手候補以問號遮蔽，觀眾跟完 18 回合，顯示勝者結果條並返回房間列表。攻防中進場也已實跑兩場，進場當下顯示 3 張牌背、對手 3 張與牌庫 27，下一回合照常補牌並跟到結束。 [3vs3 勝者結果](multiplayer-watch/04-watch-3v3-winner.jpg) · [觀眾聊天](multiplayer-watch/05-watch-audience-chat.jpg) · [攻防中進場](multiplayer-watch/06-watch-join-during-combat.jpg)

## 襲擊 Raid／Profound

### 入口、地圖、求援和控制

1. 普通入口在大廳「襲擊」。大廳初始及部分返場也會接 `Profound.urlProfoundHash`，在編譯旗標 `RAID_EVENT_ON` 下直接導向指定襲擊。全體聊天的 `RaidHelpEvent` 可從大廳、任務、配對和襲擊畫面導入。襲擊道具旗標會限制入口頁籤，這與整個 Raid 場景及伺服器連線是不同狀態。選退回或登出會回到來源場景的對應分支。 [大廳 URL 與旗標](../../../app/client/src/view/LobbyView.as#L258) · [大廳按鈕](../../../app/client/src/view/LobbyView.as#L575) · [襲擊進出](../../../app/client/src/view/LobbyView.as#L1021)
2. RaidView 啟用四條已登入服務，分別是 Raid／戰鬥、RaidData／持有與設定、RaidChat／聊天與共享 Boss HP、RaidRank／排名。先掛上外框並播配對曲，等四條連線及 Profound 資料完整後才初始化地圖、Vortex 圖示、持有清單、選取詳細、角色／牌組、聊天、設定、開始／放棄／招待碼彈窗。地圖座標來自 `ProfoundPositionsManager`，選中項目後才啟用詳細和其聊天。保留換選、取消、收合、計時與共用更新順序。 [RaidView 認證](../../../app/client/src/view/RaidView.as#L373) · [畫面元件和計時](../../../app/client/src/view/RaidView.as#L436) · [選取與更新](../../../app/client/src/view/RaidView.as#L718)
3. 本原碼覆蓋赴援碼／網址輸入、顯示／複製、公開／好友／擁有者限制、發布和移除消息、權限與報酬設定、參加通知、刷新與清除已消失的項目。點「放棄」需 Yes／No 再由持有者送 `cs_give_up_profound`。已過期、已完成、消失或不可參與時關閉過時操作，按伺服器消息更新清單、詳細或報酬。定期更新 HP、評論、排名和獎勵。留言按游標去重，排名顯示榜單、本人與最終報酬。 [RaidView 對話框與開始檢查](../../../app/client/src/view/RaidView.as#L820) · [過期／更新及錯誤](../../../app/client/src/view/RaidView.as#L968) · [RaidData Ruby](../../../app/server/src/controller/raid_data_controller.rb#L14) · [赴援與設定](../../../app/server/src/controller/raid_data_controller.rb#L128) · [RaidChat Ruby](../../../app/server/src/controller/raid_chat_controller.rb#L10) · [RaidRank Ruby](../../../app/server/src/controller/raid_rank_controller.rb#L9)

### 戰鬥、共享狀態和報酬

1. 開場確認畫面使用原版回合／AP 選擇。Ruby `cs_boss_duel_start(inv_id, turn, use_ap)` 核對持有者、襲擊是否消失或已完成、Boss／牌組和可用 AP，然後採用傳入的回合值，從 Profound／Inventory／Log 建立已有 Boss HP／傷害、距離、角色和牌組的 `MultiDuel`，Boss 使用 `:profound_ai`。同一 Raid 的參與者各自開戰，共享持久化的 Boss 狀態、累積貢獻、討伐與獎勵結果。 [原版 AP 與回合選擇](../../../app/client/src/view/RaidView.as#L875) · [Raid Ruby 開場](../../../app/server/src/controller/raid_controller.rb#L31) · [Avatar 場次驗證](../../../app/server/src/model/avatar.rb#L2124) · [Avatar 開場扣除](../../../app/server/src/model/avatar.rb#L2199)
2. 原版 RaidView 從地圖載入共用打法的牌桌和角色，依原版 Profound 資料場地播戰鬥曲，以 Raid 專用回合、隊伍及 Boss HP、畫面更新和結算動畫收場。勝敗、時間耗盡或中途離線要回到對應的放回清單／重選／消息分支，由 Ruby 保存傷害、EXP、GEM、成就、討伐與排名。報酬的持有者、參與和貢獻門檻、討伐結果及領取一次性由 Ruby 判斷，刷新與重登應讀回已領狀態。 [RaidView 戰鬥](../../../app/client/src/view/RaidView.as#L1124) · [Raid Ruby 結算](../../../app/server/src/controller/raid_controller.rb#L542) · [Avatar 襲擊報酬](../../../app/server/src/model/avatar.rb#L2745) · [持有項目報酬條件](../../../app/server/src/model/profound_inventory.rb#L367)
3. 基本資料和資料表有 Profound、ProfoundInventory、ProfoundLog、ProfoundData、ProfoundTreasureData，繁中資料可從同版 master CSV 載入。Ruby 的探知道具能按玩家地域、原版資料與持有上限產生襲擊。GlobalChat 另有自動活動建立排程，由 `PRF_AUTO_CREATE_EVENT_FLAG`、星期、活動擁有者和資料控制。sandbox 的 Ruby 常數預設關閉該排程，與 Flash 編譯包含 Raid 入口各自獨立。本次未跑道具、排程或公開活動。自動建立函式有兩次連續的同名呼叫，第一次未傳地域值，依現有簽名會讓後續值進到相鄰參數。開啟排程前需驗證實際生成數與參數。 [探知道具](../../../app/server/src/model/avatar_item.rb#L909) · [GlobalChat 排程](../../../app/server/src/global_chat.rb#L73) · [活動產生條件](../../../app/server/src/controller/global_chat_controller.rb#L210) · [sandbox 活動常數](../../../app/server/src/constants/locale_constants.rb_sb#L98) · [Profound 模型](../../../app/server/src/model/profound.rb) · [繁中襲擊資料](../../../app/server/data/csv/tcn/ProfoundDatas.csv) · [繁中報酬資料](../../../app/server/data/csv/tcn/ProfoundTreasureDatas.csv)

### 新版襲擊實作

原版 Ruby `015d92e` 上以繁中 Ruffle 和新版比對開戰、放棄、代碼及求援四個面板，共 28 個測點。開戰 OK／X 是手形，回合選單與各 Flex 按鈕是箭頭。代碼面板說明、代碼與權限區及求援訊息原本有 9 處文字游標差異。新版補回文字游標及選取後，28 個測點一致，並以實際雙擊選取 Raid 代碼。 [原版代碼面板](/workspace/shared/unlight-web-port/flash-parity/cursor-handoff/raid-flash-copy.png) · [新版代碼面板](/workspace/shared/unlight-web-port/flash-parity/cursor-handoff/raid-patched-copy.png) · [逐點紀錄](/workspace/shared/unlight-web-port/flash-parity/cursor-handoff/raid-panel-cursors.json)


- **服務。** `run.py serve --raid` 啟動 Raid、RaidRank、RaidChat、RaidData，兩個閘道加 `--raid` 轉送。`session.enterRaid()` 開四條連線並各自登入、維持 CS3／SC3，從 RaidData 讀 `sc_resend_profound_inventory` 到 `sc_resend_profound_inventory_finish`，連上後送 `cs_request_notice`。 [raid-data.js](../../../web-client/raid-data.js) · [RaidDataCtrl](../../../app/client/src/controller/RaidDataCtrl.as#L150)
- **入口畫面。** 大廳「襲擊」經 `openLobbyScene` 進入 `#lobby-raid`，播放配對曲，0.8／SPEED 秒淡入淡出。圖層順序依 `RaidView.show2`：外框、世界地圖、角色、牌組、清單外框。外框的菱格地板、底列、`Profound /10` 計數板、「輸入Raid代碼」、牌組箭頭、Chat／Close 標籤，地圖與 12 個區域（`RaidMap.MAP_NAMES` 順序的註冊點與寬高），清單外框與三顆排序鍵、翻頁鍵，都由 `extract_raid_art.py` 從固定雜湊的繁中 SWF 匯出。計數取 `ProfoundInventory.battleProfoundCount` 的條件（未結束、未消失、未放棄），Bradley 40px 右對齊加黑色外光。 [RaidView.show2](../../../app/client/src/view/RaidView.as#L436) · [RaidBG](../../../app/client/src/view/image/raid/RaidBG.as#L56) · [raid.js](../../../source-login/raid.js) · [新版入口](raid/02-new-raid-entry.jpg) · [Flash 入口](raid/01-flash-raid-entry.jpg)
- **牌組。** 沿用任務牌組匣與卡面（`RaidDeck extends QuestDeck`，原點 `(125,475)`、名稱 `(65,635)`）。箭頭經 RaidData 送 `cs_update_current_deck_index`，以伺服器回傳的 `sc_update_current_deck_index` 為準更新目前牌組；實跑由 Deck 1 切到 Deck 2。回覆遺失時關閉四條連線並顯示斷線。 [RaidDeck](../../../app/client/src/view/scene/raid/RaidDeck.as#L60) · [Ruby](../../../app/server/src/controller/raid_data_controller.rb#L88)
- **聊天窗開合。** Chat 標籤播放 `raid_base` 的 `open`（第 2–10 格）與 `close`（第 11–20 格）時間軸，24 FPS：底板與遮罩由 x −368 滑到 0，遮罩下的地板套 `BlurFilter(12,12)`，第 7 格起牌組箭頭右移 376、Close 標籤移到 x 368。牌組同時以 0.2 秒移到 `(425,545)` 並縮為一半，名稱移到 x 435。兩版展開畫面並排見 [聊天窗](raid/03-chat-window-flash-new.jpg)。 [RaidView 聊天開合](../../../app/client/src/view/RaidView.as#L663)
- **渦與持有清單。** `sc_resend_profound_inventory` 的每列配上閘道 `/api/raid-profound-catalog` 讀出的 ProfoundData（名稱、等級、稀有度、首領名與 HP 上限、全員獎勵，來源同 `ProfoundData#get_data_csv_str`）。地圖上的渦依 `ProfoundPositionsManager` 放格：每區 10 格、每列 5 格、步距 40×30、奇數欄低 15 px，被占的格往下一格讓。圖示依類型取 `vortex_normal`（自己發現）、`vortex_another`、`vortex_event`，含 16 格旋轉、稀有度星、結束前兩小時的時限標記、選取與已結束狀態。清單每頁 5 列，欄位為「Lv 名稱、剩餘時間、自己的積分、HP 與紅色量條、稀有度、AP、發現者」，時間每秒更新，三個排序鍵與翻頁依 `Profound.getSortList`。滑過渦或清單列顯示 `RaidMiniInfo`（渦左 60、下 15）。點選後該渦換成選取色，點地圖取消。兩版以同一組渦並排見 [清單與渦](raid/04-list-vortex-flash-new.jpg)（上 Flash、下新版；Ruffle 不畫出中文名稱與發現者）。 [RaidList](../../../app/client/src/view/scene/raid/RaidList.as) · [ProfoundPositionsManager](../../../app/client/src/view/scene/raid/ProfoundPositionsManager.as) · [raid.js](../../../source-login/raid.js)
- **測試資料。** `tools/legacy-server/raid-profound-fixture.rb` 經原版 `Profound::get_new_profound_for_map` 與 `Avatar#get_profound` 給隔離帳號渦，可指定 ProfoundData 與每個渦的區域和格位，讓兩版畫面一致。
- **詳情面板。** 選取渦後 `RaidInfo` 蓋在清單上（y 32，`raid_info_ch.swf`）：渦名、首領名（粗體）、HP 與綠色量條、「剩餘[時:分:秒]」與藍色時限量條（剩不到四分之一時 `timelimit` 以 24 FPS 閃白，第 21 幀回原色，再循環）、說明文、全員獎勵（`RaidInfo.setItems`；欄位卡在原版因字串與整數比較不成立而留白，新版照樣留白）、開戰／放棄／代碼三鍵（渦已結束時隱藏）。排行經 RaidRank 連線：`cs_request_ranking_list` 每頁 5 名共 20 頁，回覆 `sc_update_ranking_list`（zlib）；自己的名次與積分用 `cs_request_rank_info`／`sc_update_rank`。`ProfoundRanking` 的讀取規則照搬：每頁只問一次、15 分鐘後重問、名次改變時整份重讀，另有 RaidInfo 的 3 分鐘重畫與 RaidView 的 60 秒重讀。選取中每 30 秒送 `cs_update_boss_hp`；`sc_update_boss_hp` 只更新 nowDamage，畫面 HP 跟 `sc_send_boss_damage` 的傷害／回復列走。兩版並排見 [詳情面板](raid/05-detail-flash-new.jpg)（上 Flash、下新版；Ruffle 不畫中文）。 [RaidInfo](../../../app/client/src/view/scene/raid/RaidInfo.as) · [ProfoundRanking](../../../app/client/src/model/ProfoundRanking.as)
- **面板。** `RaidView._frontContainer` 的五個面板開啟時場景不可操作。「輸入Raid代碼」開 `RaidCodePanel`（250×150，於 `(255,230)`，Flex Panel 皮 `panel_gene.png`）：輸入框、「輸入」送 `cs_get_profound`（貼上網址時取最後一個 `pn` 之後 11 字，空白不送）、「取消」。放棄鍵開 `GiveUpSendPanel`，Yes 送 `cs_give_up_profound`。開戰鍵開 `StartBattlePanel`（`raid_turn_ch.swf`，於 `(230,250)`）：回合下拉 1–18、每回合 AP 為渦的等級、合計 AP 不足時轉紅，OK 與右上關閉。代碼鍵先送 `cs_request_profound_hash`，收到 `sc_send_profound_hash` 後開 `RaidCodeCopyPanel`（於 `(255,190)`）；發現者的面板高 380，另有求援「送出」、複製權限與擊破報酬 ON／OFF 兩個下拉及「變更」（`cs_change_profound_config`）。伺服器錯誤 `sc_error_no` 以 `Const.ERROR_STR` 的繁中字串顯示（實跑：不存在的代碼顯示「資料不存在」）。四個面板的兩版並排見 [面板](raid/06-panels-flash-new.jpg)（左 Flash、右新版；Ruffle 不畫中文，也不畫下拉箭頭）。 [RaidView 面板](../../../app/client/src/view/RaidView.as#L820) · [RaidCodeCopyPanel](../../../app/client/src/view/scene/raid/RaidCodeCopyPanel.as) · [error-strings.js](../../../source-login/error-strings.js)
- 原版 Ruby 與 Rust 的「赤死獸」#1076 十人名額實跑一致。第十位一般玩家用赴援碼加入後，下一位收到滿員 110。已互認的好友在滿席後登入 RaidData，仍按原版流程自動加入。對已持有者重送赴援碼回 111，持有列不重複新增。兩端各 19 個應用層回覆與 SQLite 快照一致。 [赴援封包、存檔與重跑方式](/workspace/shared/unlight-web-port/parity-continuation/raid-member-limit-friend-admission/README.md)
- **放棄渦、排行榜與名額。** Ruby 與 Rust 實跑滿員的「赤死獸」渦。一般成員用 RaidData `CS9` 放棄後，既有持有列轉為狀態 7，傷害紀錄和個人積分保留，已讀過榜單的連線立即取得移除該成員的新名次。先前收到滿員 110 的玩家以同一連線重送相同赴援碼即可加入。放棄者重登入後再用同一代碼仍收到 112，重送放棄不再寫入。兩端各 27 個回覆及 SQLite 快照逐位元組一致。 [封包、存檔與重跑方式](/workspace/shared/unlight-web-port/parity-continuation/raid-give-up-rank-seat-reuse/README.md)
- **發現者放棄。** 同一個滿員「赤死獸」渦使用發現者自己的持有實體送 `CS9`。兩版都將參戰狀態更新為 7，存檔保留發現者身分與 1650 分。已讀過榜單的好友再次查詢時，排行榜移除發現者；好友仍可複製原赴援碼，候補也能在同一連線以該碼補位。發現者重登後的清單不再列出該渦，再用同碼加入仍收到 112。渦維持開放，截止時間及傷害不變。Ruby `015d92e4` 與 Rust `38c8a2a` 各 27 個回覆及 SQLite 快照一致。 [相同的原始回覆與存檔](raid/owner-give-up-parity.json)
- **渦的事件。** 重送的 `sc_resend_profound_inventory` 依 `RaiddataServer.scResendProfoundInventory` 與 `Profound.getResendStatus` 分成新增、更新、結束、消滅、不變；放棄只在渦的狀態沒變時算消滅。新增：渦以 1 秒淡入、詳情顯示它、清單重排後選該列。結束：渦換成已結束的樣子，三鍵隱藏。消滅：若正選著就清掉詳情，關開戰面板，移除渦、重排清單，並送 `cs_request_notice` 與 `cs_check_profound_reward`。實跑：輸入另一帳號的代碼後計數 3→4、地圖多一個藍色的渦並顯示其詳情；放棄後計數回到 3、該渦與清單列消失。 [RaidView 事件](../../../app/client/src/view/RaidView.as#L968) · [RaiddataServer](../../../app/client/src/net/server/RaiddataServer.as)
- **首領對戰。** 開戰面板 OK 送 `cs_boss_duel_start(inv_id, turn, use_ap)`。RaidServer 用自己的編號送 Game 的對戰命令（`raidcommand.rb`）：Game SC 4→4、6→8、11/12→12/13、13..66 各加 1、67/68→96/97、69..96 各減 1、97→98，CS 7..24→6..23、25→4，新版在 `raid-data.js` 轉號後交給同一個對戰核心。`sc_determine_session` 後依 `RaidCtrl` 等 1.1 秒，以 `RaidView.loading` 的燒入轉場進場，開場只有玩家的虛擬人物。結束收 `sc_one_to_one_duel_finish`（勝 0、敗 1、時間到 6，`ResultImage.RESULT_IDX` 的時間到有獨立的 `maincall.swf` 影格），回到襲擊後重讀通知、首領 HP、排名與虛擬人物（`exitGame`）。`BTL_START_FAILED` 類錯誤恢復滑鼠。34 個首領立繪與移動特寫已匯出。只有一名角色時 3vs3 的換人鍵仍可按，伺服器不開換人階段。對照見 [首領對戰](raid/07-boss-duel-flash-new.jpg)。
- **首領戰跨過渦期限。** 原版 Ruby 與已發布 Rust 用繁中一般渦、2 AP、2 回合實跑。到達期限整秒時戰鬥仍有效，超過後兩版於下個戰鬥階段以結果 6 結算，發放 11 Gem、50 EXP、50 牌組 EXP，並將渦標為消失。重連能讀到失敗通知，檢查報酬未再入庫。期限延後一小時的對照組均照常進入第一次移動揭示。到期組的 27 筆封包及五個存檔截面一致。 [Ruby／Rust 實跑與重跑方式](/workspace/shared/unlight-web-port/parity-continuation/raid-duel-wall-clock-expiry/README.md)
- **攻防計時條。** Raid 的 `SC25` 停住共用計時條，`SC26` 收完桌面牌再以 200 毫秒 Sine Out 淡出，`SC27` 開始擲骰。以原版 Ruby 的付費回合封包在新版 Chromium 重播，我方空牌，敵方三張牌離桌期間計時條維持原長，退場後才淡出。右上角的渦倒數全程顯示。 [淡出實拍](/workspace/shared/unlight-web-port/parity-continuation/raid-combat-timer-hide/fixed.jpg) · [封包重播與原碼](/workspace/shared/unlight-web-port/parity-continuation/raid-combat-timer-hide/README.md)
- **攻防桌面。** 同一原版 Raid 封包重播放行 `SC26` 後，我方空牌，對手 #47、#6、#1916 依序退場。三張牌收完前保留同一組防禦桌面的九個圖層及既有動畫；退完才和攻防計時條並行淡出 200 毫秒，再播放 `SC27`。右上角的渦倒數維持顯示。 [整合版畫格](/workspace/shared/unlight-web-port/parity-continuation/raid-drop-table-exit/integrated/integrated.jpg) · [原版封包與驗收](/workspace/shared/unlight-web-port/parity-continuation/raid-drop-table-exit/README.md)
- **買入回合用完後再次參戰。** 普通渦仍未到期時，兩版完成付費的一回合後都以結果 6 結算，發放 3 Gem、15 EXP、15 牌組 EXP。重連會載入同一渦，沒有失敗通知或擊破獎勵。再次開戰只再扣 1 AP。對照的 81 個封包及存檔一致，第二局驗至開戰與扣 AP。 [Ruby 和 Rust 實跑](/workspace/shared/unlight-web-port/parity-continuation/raid-paid-turn-timeout/README.md)
- **102 人渦戰第 100 名並列。** 結算後共同榜只列前 100 筆，榜外的並列玩家仍在個人欄顯示第 100 名。兩名並列玩家各獲白色石楠 3 × 5，第 102 名獲 3 個。三名玩家領獎後以正式 Raid CS5 重入均收到 SC4(102)，AP 與獎勵未再次變動。原版 Ruby 與 Rust 的 24 個回覆（含壓縮榜單）及 SQLite 快照逐位元組一致。 [原始封包、資料庫比對及重跑方式](/workspace/shared/unlight-web-port/parity-continuation/raid-rank-100-tie/README.md)
- **首領對戰 HUD。** `RaidView#battle` 在共用對戰上加三樣：`BaseCardFrame#setEndTurn` 讓 `base.swf` 的 `turn_raid` 停在所選回合數（「/ N」蓋住 turn 字樣）；`AvatarBase` 的 `raid_point` 牌（POINTS）加 `RaidScoreNum`（`(510,645)`、28 px、`#444444`，`sc_raid_score_update` 更新時光暈閃黑 0.2 秒）；`RaidDuelTime`（`(620,30)` 150×30、24 px 置中）每秒顯示所選渦的剩餘時間，歸零改顯示「戰鬥結束」。皆以 0.5 秒淡入。素材由 `extract_quest_detail_art.py --raid-hud` 匯出，對照見 [首領對戰 HUD](raid/08-boss-duel-hud-flash-new.jpg)。Ruby 從不送 `sc_finished_duel`。
- **首領狀態時限。** 首領的狀態以分鐘計時（`Profound#set_boss_buff`，回合數 × 1 分鐘），跨對戰保留。開戰時與之後每次附加都送 `sc_buff_on_event` 加 `sc_add_buff_limit(buff, value, turn, 剩餘秒)`。桌面的狀態列（`CharaBuffsTable` 的 `raidBoss`）不畫回合數，仍依回合數排序；聖痕 18、詛咒 21、正鵠 26 不計時，照常畫回合。首領卡面（`CharaCardClip#addBossBuffStatus`）改畫 `RaidBossBuffPanel`：圖示 `x=15`、剩餘時間標籤 `(10, y-3)` 160×20 置中黑字白邊、`TimeGauge` `(50, y+15)` 100×3 綠條，每列 25 px，每秒更新，到期顯示「在這回合消滅」。Flash 只在全解除（`sc_entrant_cured_event`）時移除面板，單一解除與到期都不移除，新版照做。`CharaCardSelectTabImage` 的 HP 滿 100 顯示 ∞（對手頁籤已補）。對照見 [首領狀態時限](raid/09-boss-buff-limits-flash-new.jpg)。
- **首領憤怒。** 有憤怒被動（`PASSIVE_RAGE_AGAINST`，被動編號 6）的首領在第一回合檢查 `ProfoundLog` 的角色傷害排名，玩家出場角色在前幾名內就送 `sc_raid_rage_info(角色 ID, …)`。`StandCharaImage` 以 0.3 秒把立繪換成 `stand_hate`（同一張立繪加 `128r+128 128g+0 128b+0` 色彩轉換，11 個首領有），`RageRankingEffect` 讓每名角色的 `QuestCharaImage` 棋子從 `x=775` 滑到 `732`（`y=175+34×名次`，0.2 秒進、停 2 秒、0.2 秒出，每名延後 0.2 秒）。對手的憤怒被動關閉時換回原立繪。棋子共 106 個（怪物、角色 1–77、復活 4001–4028），由 `extract_quest_detail_art.py --rage-pawns` 匯出。對照見 [首領憤怒](raid/10-boss-rage-flash-new.jpg)。
- **傷害數字與震動。** `cs_update_boss_hp` 的回覆 `sc_send_boss_damage` 只含別人的傷害與回復（`ProfoundLog::get_now_damage`，自己已知傷害之後的列）。每個渦一個 `ProfoundDamageManager`：同時最多 10 列、每列至少隔 0.5 秒開始；開始時才做三件事：`state_update` 讓未知的渦轉為戰鬥中、紀錄加一行、顯示 HP 加（回復則減）該列數值。數字是 `MyRankLabel` 14 px 靠左黑字白光暈，盒寬 20 px，兩位數放得下、三位數以上被 Flex 截成「1...」；位置在渦原點左 1–10 px（亂數）、由上 5 px 升到 15 px（0.7 秒 ease-out-sine）。傷害列另讓渦圖震動 15 影格（奇數格位移 ±1–3 px、偶數格歸位），回復列不震。沒有畫面的渦收到的列直接丟棄，HP 不變，新版照做。
- **紀錄與聊天。** `RaidChatArea` 是三個 363×158 的區塊（All／Chat／Log，`(1,498)`，收合時在 `x=-400`，0.2 秒滑入），各有文字區與 64 字輸入列，左上 `LogTypeComboBox`（`(8,481)` 48×14，下拉寬 95）切換。`ProfoundLogs` 依渦分別保存三種紀錄各 999 行：傷害列用繁中 `ProfoundMessage`（「甲對乙造成 N 傷害」「乙回復 N」）寫入 Log 與 All，留言以黃字寫入 Chat 與 All，並去掉名字的 `_rename`。選到渦時送 `cs_request_comment(prf_id, last_id)`（取消選取也照 Flash 送 `prf_id=0`），之後每 10 秒再問；Enter 送 `cs_set_comment(prf_id, 留言, last_id)` 並清空輸入。RaidChat（12090）的編號為 CS 4 留言、5 讀取，SC 4 `sc_update_comment`（zlib，「名字:留言」以逗號相接）。一次回 5 則以內立即顯示，超過則進暫存（留最後 10 則），每 5 秒顯示。沒選渦時輸入列不能用；渦消失時清空輸入。Ruffle 缺中文字形，所以 Flash 截圖的紀錄只剩英數字。對照見 [傷害數字與聊天](raid/11-damage-chat-flash-new.jpg)。 下拉清單沿用 `RaidChatChannelDropBox`（minchoB 9、#000、置中、字距 1），外框是 Halo 的 #B7BABC 1px；新版原本無框、靠左、字低 1px，現已照改，2026-12-05 實拍三列字形範圍與 Flash 同高。
- **對戰內聊天。** `RaidDuelChatArea` 與一般對戰的聊天區同位置（紀錄 `(168,560)` 285×68、輸入 `(169,631)` 258×20、All／Chat／Game 頁籤），但資料來自 `ProfoundLogs`：開戰時清空 Game 與 All，All 先複製該渦既有的留言，Chat 就是該渦的留言紀錄，並再送一次 `cs_request_comment`。只有 `DuelMessage`（`sc_message_str_data`）的行會寫進這裡，所以 HP 增減與回合結束的行不出現；留言照常以黃字加入 All 與 Chat，輸入列 Enter 送 `cs_set_comment`。對照見 [對戰內聊天](raid/12-duel-chat-flash-new.jpg)。
- **通知與獎勵。** `RaidView` 進場先送 `cs_check_profound_reward`（伺服器此時發獎並寫入通知），再送 `cs_request_notice`；之後每 30 秒、渦消失時與對戰返回時再問（對戰中、通知顯示中不問）。Flash 只有 `RaidView` 會要通知，新版連線時不再自己多送一次。`sc_add_notice` 的內容以 `|` 分成「類型:內容」，`ProfoundNotice` 只收 15 發現、16 擊破、17 獎勵、18 排行、19 失敗：17 的 `全員-排行-擊破-發現` 四組（各組以 `+` 相接的 `類型_ID_數量_卡種`）依發現、參加、擊破、排行的順序每個獎勵建一則通知；16、17、18 同一個渦已有就不重複建，但仍計入之後 `cs_profound_notice_clear(n)`（Lobby 連線，命令 52）的則數；18 建立時向 RaidRank 送 `cs_get_profound_result_ranking`（CS 6），回覆 SC 6（zlib，`渦+類型+自己的名次&名字&傷害+名次&名字&傷害,...`）覆寫名次列。清單每次新增與每次取用都以（渦、類型）重排，比較函式對同渦同類型回 0，而 `Vector.sort` 不穩定，所以同一個渦的獎勵卡順序由排序演算法決定：新版照比對基準 Ruffle 的 `qsort`（取中間為基準、左側停在較大者、右側停在較小者）重現，實測一個參加、一個擊破、一個排行獎勵時依排行、擊破、參加的順序出現，與 Flash 相同。
  `ProfoundNoticePanel` 蓋在整個場景上（場景不收滑鼠與鍵盤）。16–18 用 `raid_win.swf` 的三個影格，位置 `(100,140)`，第一次從 y 0、之後從 y −120 以 0.3 秒滑到定位，關閉時 0.15 秒退回 −120；15 與 19 用大廳資訊面板（`info_login.swf` 的新聞模式，位置 `(0,0)`），標題 `Get Profound`／`Profound Failed`，內文為繁中 `_MESSAGE_SET`。擊破：訊息 `(120,80)` 13 px、首領名 `(163,175)`、發現者 `(163,215)`。獎勵：四組名稱（發現 y 65 起三行、參加 y 135 以 `+` 相接、擊破 y 175 起兩行、排行 y 230 起三行，x 130，10 px；數量大於 1 加「×N」，Gem 為「NGem」）與一張 `TreasureCardClip`：卡在 `(360,50)`，先顯示卡背 0.2 秒，再播翻卡音效（`ulse23`）並以 0.3 秒 expo-out 繞卡片左起 80 px 的軸翻 180°（過 94° 換成卡面），翻完才出現 OK；數量大於 1 時在 `(470,250)` 顯示「xN」（Gem 的數量寫在卡面上，不另顯示）。卡面依類型為角色卡、武器／事件卡、道具卡（綠框、圖在 `(83,100)`）、部件卡（圖在 `(20,35)`）與 Gem 卡。排行：自己的名次列在 `(35,63)`，十列自 y 110 起每列 16 px（名次、名字 x 75、傷害靠右到 x 225、獎勵 x 235），獎勵文字取 `ProfoundTreasureData` 該寶物等級中名次範圍包含該名次的項目，傷害為 0 的列不顯示獎勵；名次用內嵌的 Bradley 字型，沒有「位」的字形，所以只看得到數字。十列以上才有翻頁箭頭，規則照 `pageSet`（12 列時第二頁仍有下一頁箭頭，再按一次才只剩上一頁）。原版把「發現獎勵」那行寫進已隱藏的訊息標籤，所以排行影格不顯示它，新版照做。
  最後一則按 OK 後面板退場，新版送 `cs_profound_notice_clear`，再以通知提到的渦 ID 送 `cs_request_update_inventory`（RaidData CS 8，ID 以逗號相接），等 `sc_resend_profound_inventory_finish` 才恢復操作並重排地圖上的渦；每 10 分鐘也用同一個命令找新渦。留言輪詢在通知顯示期間暫停。渦的結束時間有變時，等到該時間再過 4.5 秒送 `cs_check_vanish_profound`（`Profound.updateCloseAtWaitThread`）。名稱、卡面資料與名次獎勵由閘道的 `/api/raid-reward-catalog` 從伺服器 CSV 提供。Ruffle 的裝置字型沒有中文字形，Flash 截圖裡這個面板的訊息、名字與獎勵名稱都只剩英數字；資訊面板內文的行距因此沒有可對照的畫面，新版用 Verdana 16 px 的 22 px 行高。對照見 [通知與獎勵](raid/13-notice-flash-new.jpg)。
- **求援。** 代碼面板的 Help 鍵開 `RaidHelpSendPanel`，按 Yes 後經 GlobalChat（12020）送 `cs_add_help_list(key, help)`（CS 4，`key` 為玩家 ID 字串、`help` 為渦的代碼）。伺服器每 10 秒取一則排隊中的求援，以 `sc_send_help(key, avatar_name, help)`（SC 4）發給線上其他玩家（不含送出者與封鎖對象）。收到後由全域的 `RaidHelpView` 排隊，`RaidHelpPanel` 一次顯示一則：300×40 的 `TextArea`（樣式 `ApRemainArea`：黑底、白字 10 px、字距 1、置中，另指定 `Palatino`；外框為 Halo 預設的 1 px `#B7BABC`），位在舞台 `(200,0)`，蓋在所有畫面上，文字為「收到〈名字〉傳來的求救信號」（去掉 `_rename`）。y 從 −100 以 1 秒 ease-out-sine 滑到 0，停 150 個舞台格再以 1 秒滑回（大廳 24 fps 約 6.25 秒，任務地圖與 Raid 戰後的地圖 40.8 fps 約 3.7 秒，見[舞台格率](#舞台格率)）。各畫面以 `RaidHelpView.isUpdate` 開關：關閉時面板隱藏、停留中的立即收起，閒置時取出的求援直接丟棄。新版在大廳、設定、道具、牌組、圖書館、商店、暗房、教學、對戰大廳、任務地圖與襲擊場景開啟；對戰中、任務進行中（含本次進場後開始過任務）、襲擊場景有面板、通知或等待開戰時關閉。牌組的成長樹與合成畫面、商店購買面板、暗房抽獎動畫，以及對戰大廳連線中或開著建房、觀戰確認面板時也關閉（`DeckEditView`、`BuySendPanel`、`LotView`、`MatchView.setMouseEnabled`），新版依各場景的狀態標記判斷。
  點橫幅（`GlobalChatCtrl.acceptHelp`）：襲擊場景內直接以 RaidData `cs_get_profound(hash)` 取渦，已持有的立即選取，錯誤照代碼面板的警告顯示；其他畫面先回大廳，大廳的 `checkRaid` 再轉進襲擊場景，進場後詳情面板、紀錄與渦的選取圖示直接指向該渦（`RaidView.show3`，不選清單列）。Flash 從大廳轉進時是經 Data 伺服器的 `cs_get_profound`（`DataCtrl.getProfoundForHash`）在進場前取渦，新版改在進場後由 RaidData 的同名命令取得，兩者在伺服器都是 `Avatar#get_profound_from_hash`，差別只在渦是隨進場清單出現還是稍後補上。實測兩個帳號：新版送出、Flash 與新版各自在大廳收到並點橫幅，都轉進襲擊並取得該渦（`Profound 1/10`）；新版另測襲擊場景內與牌組畫面接受。Ruffle 的裝置字型沒有中文字形，Flash 截圖的橫幅只看得到英數名字。對照見 [求援橫幅](raid/14-help-flash-new.jpg)。
- **兩帳號共享首領 HP。** `capture_raid_shared.py` 在隔離原版 Ruby 上用兩個新版帳號跑同一個渦：發現者由 `raid-profound-fixture.rb` 取得渦，另一帳號以代碼加入並停在襲擊畫面選著它。發現者打完一場首領對戰（ProfoundLog 記 40 傷害）後，加入者約 0.5 秒內經自己的 `cs_update_boss_hp` 輪詢看到渦上的「40」、Log 行「…對漆黑的大巨人造成40傷害」與 HP 100/100→60/100；發現者回到襲擊後讀到同一值，加入者再開戰時首領 HP 是 60。腳本以資料庫的 ProfoundLog 合計驗證兩邊讀數（2026-12-04）。數字、紀錄行與 HP 的畫法先前已用 `--late-damage` 和 Flash 並排過（[傷害與紀錄](raid/11-damage-chat-flash-new.jpg)），這次補的是真的由另一個帳號打出來的傷害。對照見 [共享 HP](raid/16-shared-boss-hp-new.jpg)。
- **報酬只發一次。** `capture_raid.py --profounds 1,1 --solved 1 --reenter`：已擊破的渦在進場時由 `cs_check_profound_reward` 發獎並寫入通知（擊破、四組報酬共 7 則、排行），逐則按 OK 後送 `cs_profound_notice_clear`。之後退出再進、重新登入都沒有新通知，資料庫的道具、卡片、Gem 與 `reward_state` 都不變（2026-12-04）。注意：Lobby 連線在登入時讀的化身若還沒有通知列，之後由 RaidData 建立的列在 Lobby 看不到，清除命令就不生效，通知每 30 秒重來一次（原版 Ruby 行為，Flash 一樣，因為兩版送的命令相同）；`--reenter` 先給新帳號一筆空的通知列，像玩過的帳號一樣。
- **對戰中渦被別人擊破（2026-12-08）。** `capture_raid.py --duel-shots 150 --duel-interval 1 --defeat-at 15:他人:50` 與 `capture_raid_flash.py --after-frames 55 --after-interval 2 --defeat-at 6:他人:50`：對戰進行到移動階段時，`raid-damage-fixture.rb` 以 `RAID_DEFEAT=1` 記下別人的 50 傷害並照 `RaidController#set_damage_log` 的擊破順序執行 `Profound#finish`。移動階段結束時 `boss_duel_finish_check` 判定擊破，兩版都先在首領身上顯示 50 傷害、HP 3000→2950，再收起對戰並出 WIN 與結算（Gem 與 Exp 的基礎值相同），沒有差異。
- **渦到期。** `capture_raid.py --profounds 1,1,1,1:0 --close-in 40 --step vortex` 與 `capture_raid_flash.py --profounds 1,1,1,1:0 --close-in 110 --click 442,165 --after-frames 30 --after-interval 3`（fixture 的 `RAID_CLOSE_IN` 把結束時間設在幾秒後）。兩版都在到期 4.5 秒後送 `cs_check_vanish_profound`，伺服器判定消滅後移除渦與清單列、關掉詳情、計數 1→0；沒參戰的渦不寫失敗通知（`profound_vanish_check` 只在未消滅而轉為失敗時寫 19）。對照見 [渦到期](raid/17-vortex-expiry-flash-new.jpg)。
- **代碼權限與開戰失敗。** `capture_raid_shared.py --permissions --no-duel`：發現者在代碼面板依序設「只限發現者」「只限發現者與好友」「無限制」並按變更，非好友的加入者每次按代碼鍵；前兩種伺服器回 `ERROR_PRF_CANT_HASH_COPY`，跳出「警告／目前代碼無法複製。」，第三種開出非發現者的代碼面板，代碼與渦相同。`--finished-start`：加入者選著渦時在資料庫把渦改成已擊破，再按開戰 OK，Raid 回 `ERROR_PRF_FINISHED`，顯示「警告／戰鬥已經結束」，按 OK 後場景恢復操作、開戰面板可再開（2026-12-04）。
- **通知清除與重連。** 原版 Ruby 和已發布的 Rust 在真實 Lobby／RaidData 連線上逐位元組一致。看完通知後以 Lobby `CS52` 按筆數從隊尾清除。若另一個渦在這段間隔新發獎，第一次會先清掉新通知，先前讀過的通知重連後再顯示。可選獎勵通知保留，擊破報酬未重發。新帳號若在通知列建立前已查過，現有 Lobby 連線會記住查無資料，直到角色更新或重新登入後才可清除。尚未查過的連線可直接清。 [兩版清除與入庫比對](/workspace/shared/unlight-web-port/parity-continuation/raid-notice-clear-reconnect/README.md) · [首次通知與連線快取](/workspace/shared/unlight-web-port/parity-continuation/raid-first-notice-cached-miss/README.md) · [通知後的清單重刷](/workspace/shared/unlight-web-port/parity-continuation/raid-notice-cs8-refresh/README.md)
- **移動階段結束時陣亡與升級（2026-12-08）。** 以 `run.py --duel-events '1:damage=0/7,buff=1/1/9'` 讓玩家角色剩 1 HP 並中毒，第 1 回合移動結束時陣亡。新版 `capture_raid.py --profounds 4,1 --step vortex --step start --step start-ok --play 120` 與 Flash `capture_raid_flash.py --profounds 4,1,3150,1:0 --click 442,165 --click 30,51 --click 406,374 --after-frames 40 --after-interval 3` 都進入落敗結算並回到襲擊。新帳號這場拿到 15 Exp 升到 Lv2，原版 `ResultScene` 依 `levelUpNum` 播放 AVATAR LEVELUP 與「虛擬人物的等級提升為2。增加1點AP」，新版原本沒有：襲擊與沒有猜高低的對戰不走獎勵領取，升級只從任務的回覆讀取。現改為結算時依經驗表與本場總 Exp 判斷，兩版畫面相同。
- **移動階段開始時擊倒頭目（2026-12-08）。** 以 `run.py --raid --duel-events '1:damage=1/9999'` 讓頭目在第 1 回合移動階段開始時受到 3000 傷害。Ruby 一次送出補牌、`SC17` 移動階段開始、`SC44` 傷害與 `SC12` 對戰結束。原版 `RaidServer` 把 `endGame` 用 `commandPush` 排在前面的命令之後，所以 Flash 先播完抽牌、顯示 MOVE PHASE 與移動面板、頭目的 3000 傷害數字，才收場並顯示 WIN。新版原本在收到結束時就中止抽牌直接收場。現改為對戰在交鋒外結束時，先把該回合的抽牌、移動階段開場與階段傷害播完再收場（`quest-battle-entry.js` 的 `advance`），任務與對戰走同一段。新版 `capture_raid.py --profounds 4,1,3150,1:0 --step vortex --step start --step start-ok --duel-shots 40 --duel-interval 0.35`，Flash `capture_raid_flash.py --profounds 4,1,3150,1:0 --frames 2 --click 442,165 --click 30,51 --click 406,374 --after-frames 30 --after-interval 2`，兩版順序相同。我方角色在同一時點陣亡（`--duel-events '1:damage=0/99'`）也照樣比對：兩版都先播抽牌、移動階段與 8 點傷害，再顯示 LOSE、升級提示與 Gem 3、Exp 15。Match 1vs1 也同樣比對（`capture_match_flash_guest.py --rule 0 --host-roster 21 --guest-roster 3 --host-shots --host-trace`，新版房主對 Flash 對手）：新版房主依序顯示抽牌、移動階段、7 點傷害、LOSE 與結算。3vs3 時第一位角色在同一時點陣亡則不會結束對戰：Ruby 立刻替陣亡方送出自己的 `SC37`（Flash 只把完成鈕關掉），之後收不到它送的移動方向，等對手移動結束才送 `SC18`，而且沒有 `SC17`，接著開始陣亡換人。新版原本在等方向回覆逾時後顯示「無法確認移動操作」而卡住。現在收到自己的 `SC37` 後，方向照 Flash 送出但不等回覆，`SC18` 在移動階段也照收，之後進入換人與第 2 回合。原版封包重播見 `fixtures/match-3v3-move-start-knockout.json` 與 `check_game_duel.mjs`。觀戰者遇到同一情況原本也會在 `SC18` 判定無法確認，修正後跟到換人與之後的回合（`fixtures/watch-move-start-knockout.json`，`check_watch_duel.mjs`）。
- **雙方同時在移動開始倒下、Match 時間到（2026-12-08）。** 3vs3 加 `--duel-events '1:damage=0/99,damage=1/99'`，新版房主對 Flash 訪客：兩邊同時打開換角面板（各自兩名候補、計時條），換人後第 2 回合照常補牌與移動，畫面一致；同一設定的新版觀眾也跟到第 8 回合以後。Match 3vs3 加 `1:turn=17`、`capture_match_flash_guest.py --flash-plays --result-tour`：第 18 回合第二組攻防後兩版同時結束，Flash 訪客顯示 LOSE 與結算列，新版房主顯示 WIN、結算列與猜高低，兩邊的寶石與經驗列一致。這三項沒有找到差異。 回合中毒擊倒：1vs1 加 `'1:damage=0/6,buff=1/1/3'`（房主 #21 剩 1 HP，雙方中毒），Ruby 在移動出牌結束（`SC17`）後送雙方中毒傷害、`SC18`，接著 `SC11`。Flash 訪客在 MOVE PHASE 顯示 1 點傷害後才出 WIN；新版房主同樣先播階段傷害（自己 0、對手 9），再出 LOSE，順序一致。 襲擊同樣設定（`--raid --duel-events '1:damage=0/7,buff=1/1/3'`，卡 #1 剩 1 HP）：Ruby 在 `SC18` 後送頭目技能 `SC79`、兩筆 `SC58`、移動、雙方中毒傷害、分數 `SC106`、`SC19` 與 `SC12`。Flash 與新版都先播頭目技能與玩家受傷，再翻開移動牌、頭目扣 1，之後才出 LOSE；分數加成含 `ProfoundInventory#update_score` 的亂數，兩次實跑的 7605 與 7602 不能直接比。 任務同樣設定（`'1:damage=0/14,buff=1/1/3'`，`--roster 10 --map 108 --quest 10432`）找到一處差異：新版房主的移動牌觸發「智略」時，Ruby 依序送 `SC47`、移動加成、技能、加抽 `SC87`、敵方技能、`SC70`、雙方中毒傷害、`SC48`。Flash 的命令佇列照這個順序播，新版卻在中毒傷害到達時就先扣血，技能特寫與加抽排在後面。現在 `SC47` 之後的 HP 變化記在 1.5 段（`hitPointStage`），等移動加成、技能特寫與 `SC70` 距離開始後才播，播完才翻開 `SC48` 的移動牌；重跑後新版依序顯示加成、特寫、加抽到 6 張、雙方中毒傷害、翻牌、LOSE。測例：`check_quest_move_distance.mjs` 新增的「an HP change after SC47 …」。 `SC47` 之後的狀態圖示變化（移動技能結束時加上的狀態、中毒與麻痺的倒數 `SC75`）也同樣排在 1.5 段。回歸實跑：3vs3 每回合中毒（`2:buff=1/1/9` 與 `1:buff=1/1/9` 加 `--draw`，含移動結束中毒擊倒後換人）打到第 18 回合結算；任務 `--quest-enemy '2:damage=1/39,buff=1/1/9' --enemy 10061` 的中毒擊倒變身照常進入下一段並結算。
- **進場時連不上。**（2026-12-08）四個襲擊服務沒有啟動時，原版 `Host.socketIOErrorHandler` 只寫紀錄，`RaidView` 要等四條連線完成才加入舞台，所以畫面一直是黑的、沒有訊息也不能操作（大廳的提示框留在原處），實測等 48 秒仍是如此。新版原本會顯示地圖與「無法連線到襲擊伺服器。」，現改成一樣：連線完成前舞台全黑，連不上就停在黑畫面。服務正常時進場與選渦重跑通過。
- **連線中斷。** `capture_raid_disconnect.py [--flash-port 4394] --port-to-drop PORT`：頁面先記下所有 WebSocket，襲擊畫面就緒後關掉指定的一條（12050 Raid、12070 RaidRank、12090 RaidChat、12100 RaidData）。Flash 兩種都不顯示任何訊息，畫面照常可選渦、看詳情：RaidData／Chat／Rank 的 `getServerDisconnectedHandler` 只呼叫 `_server.connect()`，伺服器紀錄看到重新連上但沒有再登入，之後送到這條的請求都沒有回應；RaidCtrl 沒有掛上斷線處理，所以 Raid 斷線也不跳 BaseCtrl 的「突擊：無法跟服務器通信。」。新版原本會關掉四條連線並顯示「與襲擊伺服器的連線已中斷。」，2026-12-04 改成一樣不顯示：該條標為已斷，之後送往這條的請求（含 KeepAlive、牌組切換與開戰）直接略過，其他連線照常；開場中或首領對戰中斷線仍照舊結束。新版不另開未登入的重連，只有伺服器端看得出差別。對照見 [連線中斷](raid/19-connection-drop-flash-new.jpg)（上 RaidData、下 Raid，左 Flash）。
- **牌組提示與分頁鈕（2026-12-05 游標網格）。** `RaidDeck` 的 `CharaCardDeckClip` 帶 Flex 提示：牌組盒（含右側分頁）顯示「所擁有的牌組。顯示牌組中的卡片。」，角色卡顯示「所擁有的角色卡。」；新版原本完全沒有襲擊提示，已補上。`DeckCase` 的 chara／equip／event 分頁是沒有掛事件的 SimpleButton，手形與 over 圖照做、按了沒有動作。Chat 鈕上方的手形區來自 `raid_map_ch.swf` 未命名的第 6 號 SimpleButton。用原始 hit shape 還原舞台上的 (8,448) 28×28 區域，滑鼠移入或按住時疊上原圖層（0,124，760×356）。點擊走原本的地圖取消選取流程。兩版實跑核對區域內外與相鄰 Chat 鈕共十個測點，游標一致。按住與移入使用同一張疊圖，點擊都會收起目前選取的渦詳情。
- **道具鍵。** `ItemListButton`（`quest/btn_item.swf`，`(712,576)`）開啟與大廳相同的 `ItemListView` 道具清單；`RaidView.setMouseEnabled` 關閉操作時此鍵也停用。
- **捲軸與字體。** 三個紀錄區的直向捲軸用 `UL.css` 的 `RaidChatScrollBar`：16 px 寬的 Halo 捲軸，上下箭頭、軌道與拖把是 `data/image/raid/scl_chat_*.png`（拖把保留 scale-9 格線 2、5、3、9），底色透明；`extract_raid_art.py` 把這七張圖原樣複製成 `chat-scroll-*.png`。固定繁中 Flash 在三個 `RaidLogTextArea` 使用 cwTeX Ming 12 px，每列相隔 14 px，容納九列並保留底部留白。原版第 10 行才出現捲軸，10、11 行的滑塊依序為 88、80 px，箭頭每次移一列。新版共用配對聊天已封裝的 cwTeX 字型，採同樣的行高與九列頁高。以同一原版 Ruby 伺服器實測 All 與 Chat 的五則留言，新版修正後的筆畫上界各在原版 1 px 以內。以原版回覆內容重跑新版三個紀錄區，實測第 10 行出現捲軸、滑塊長度和單列捲動相符，All、Chat、Log 也各自顯示正確的黃字留言及白字戰況。 [原版、修正前與修正後](/workspace/shared/unlight-web-port/parity-continuation/raid-map-chat-font/stock-baseline-candidate.jpg) · [實跑與重播驗收](/workspace/shared/unlight-web-port/parity-continuation/raid-map-chat-font/README.md)
- **封鎖名單。** `ProfoundLogs.setMessagePrfId` 與 `setGameMessagePrfId` 依 `FriendLink.getBlockNameList` 過濾留言（取第一個 `:` 之前的名字）。新版進場時共用本次登入已讀取的封鎖名單，包含封鎖對方（狀態 3）與被對方封鎖（狀態 4），排除自己的名字。既有封鎖對象的名字讀取完成後才顯示留言，期間照常記錄 RaidChat 回傳的游標。兩版在同一原版 Ruby 伺服器實測，只有狀態 4 留言的渦在 All 顯示空白，含兩位發話者的渦在 Chat 與 All 都只顯示未封鎖者的留言。戰鬥紀錄由原版封包回歸測試驗證同一過濾行為。 [原版封包與測試紀錄](/workspace/shared/unlight-web-port/parity-continuation/raid-inbound-chat-block/README.md)
- **返回襲擊後的紀錄。** 原版按同次登入保留各渦的 All、Chat、Log 與讀取游標，再進場時先取消選取。新版也以登入工作階段保存，尚待名稱篩選的回覆要處理完才提交游標。另保留五秒批次相位，已到時間的等候留言在回場時處理。同一原版 Ruby 伺服器實玩，三版先收到同樣兩則留言。回大廳後將隔離留言移到六分鐘前，再次選渦時三組都沒有收到新留言。原版與修正後保留兩則並從最後游標續讀，修正前從 0 重讀後顯示空白。回歸測試另驗證新登入隔離。 [三版截圖](raid/21-chat-session-reentry.jpg) · [封包及重跑方式](/workspace/shared/unlight-web-port/parity-continuation/raid-session-reentry/README.md)
- **Flash 沒有的項目。** 大廳的渦通知：`LobbyView` 雖有 `ProfoundNoticePanel`，但 `_prfNotice.checkInfo()` 的兩處呼叫都已註解掉，原版在大廳不會顯示渦通知，新版不做。網址帶入代碼：這個版本的 AS 沒有任何地方從網址設定 `Profound.urlProfoundHash`，只有求援會設。原版除錯版在地圖上另有 `RaidBOSS` 鍵，不屬於正式畫面。

## 版面、原素材和影音

原版主容器 780×680，場景素材區 760×680。新版讀取原始元件時應記錄來源子圖層、註冊點、時間軸、內嵌或獨立語系變體及呼叫端座標。房間的欄位、按鈕圖層、滑鼠狀態和動態清單需從 AS 及原 SWF 對照。繁中素材一般是 `_ch` 檔，Embed 名稱則可能是去掉語系後的編譯目標。不能以單張扁平截圖驗收房間、聊天、旁觀或 Raid 狀態。

| 範圍 | 已查來源與素材 |
| --- | --- |
| 配對與觀看 | 在本機素材鏡像確認 `data/image/match/b_lobby_base_ch.swf`、`lobby_channel_ch.swf`、`roomin_ch.swf`、`roomout_ch.swf`、`watch_btl_ch.swf`、共用 `lobby_list_base.swf`、`b_lobby_list_detail.swf`、`btn_channel.swf`，以及房間詳細舞台檔。背景與標題 fade、頻道選擇、等待中、房間加入與返回包含不同動畫狀態。 |
| 對戰共用 | 本機鏡像確認 `data/image/game/chat_base.swf`、`phase.swf`、`time_base.swf`、`data/image/dice_atk.swf`。角色卡、場地、HP、攻防骰、技能 cut-in、猜牌選項、結果等應各用原版元件及階段規則。 |
| 襲擊 | 本機鏡像確認 `data/image/raid/raid_base_ch.swf`、`raid_map_ch.swf`、`raid_info_ch.swf`、`raid_turn_ch.swf`、`raid_win_ch.swf`、選單 `raid_list.swf`、詳細 `raid_list_panel.swf` 和三類 `vortex_*.swf`。具名圖層用於通知、計時、排名、Boss HP 和勝敗。 |
| BGM／音效 | 本機鏡像確認 `public/sound/bgm/ulbgm03.mp3` 與 `bgm010.mp3`。原版配對和襲擊地圖用 MatchBGM，DuelBGM 按場地選曲，Raid 同樣由伺服器場地選曲，只有對應場地才播 Boss 曲，結束切回模式各自曲目。點擊、卡牌、骰子、戰鬥角色語音應依原 AS 事件及開關播放。 |

[Match 圖層包裝](../../../app/client/src/view/image/match) · [Raid 圖層包裝](../../../app/client/src/view/image/raid) · [Game 元件](../../../app/client/src/view/image/game) · [MatchBGM](../../../app/client/src/sound/bgm/MatchBGM.as#L13) · [DuelBGM](../../../app/client/src/sound/bgm/DuelBGM.as#L12) · [Raid 開場音訊呼叫](../../../app/client/src/view/RaidView.as#L1167)

## 服務支援的缺口與未驗證項目

- 開發 Ruby 啟動器的預設服務是 Auth、Lobby、Data、Game、Quest、GlobalChat。`--match-channel` 為隔離的新舊版驗收增加 Match、Chat、Watch。`--raid` 再增加 Raid、RaidData、RaidChat、RaidRank，四條連線的登入、心跳、持有清單與切換牌組已實跑；代碼加入、放棄、開戰、留言、通知、排名、求援與共享 HP 也都已實跑（見新版襲擊實作）。 [Ruby 服務清單](../../../tools/legacy-server/run.py#L26) · [WebSocket 服務清單](../../../tools/legacy-web/serve.py#L18)
- 頻道的 Match、Game、Chat、Watch 主機與埠由 Ruby Channel 資料透過 Data 發送，MatchServer 用監聽位址比對已設的 Channel 資料。隔離頻道的 Watch 欄位及認證連線已實測。個別頻道的旁觀開關兩種都已實跑（開啟：觀戰鍵、晚入同步與觀眾聊天；關閉：兩版都不顯示觀戰鍵，見「旁觀」）。全域 `WATCH_MODE_ON` 在原版 Ruby 固定為 true，`game_controller.rb` 只在它為真且頻道開啟時建立 `WatchDuel`；改成 false 需要動伺服器常數，原版沒有這個狀態，不列入驗收。 [MatchServer](../../../app/server/src/protocol/matchserver.rb#L16) · [Channel schema 與清單](../../../app/server/src/model/channel.rb) · [Watch 常數](../../../app/server/src/constants/constants.rb#L93)
- 原版 XML 明列 Raid、RaidData、RaidChat、RaidRank 端點，依序 `12050/12100/12090/12070`。閘道加 `--raid` 後轉送這些埠。sandbox AS 有 `RAID_EVENT_ON` 及其他編譯旗標，實際內容受所選 build 及活動資料限制。 [XML](../../../app/client/public/config.xml.orig#L42) · [sandbox AS 設定](../../../app/client/src/Unlight-config_sandbox.xml#L118) · [WebSocket 服務清單](../../../tools/legacy-web/serve.py#L18)
- Raid 兩帳號共享首領 HP 已用新版雙帳號實跑（見新版襲擊實作）。Raid 開場封包的回合值被直接傳進 MultiDuel，上述查驗路徑未見硬性回合白名單。既有任務戰鬥錄影、重放及 Rust 規則試驗不足以確認多人斷線、隱藏資訊、實際扣除或結算。未找到獨立玩家投降命令，需以原碼可證實的退出、對手離開與 AI 接續分支驗收。

## 可驗收的完成條件

1. **服務與來源對照。** 讓隔離 Ruby 啟動所有需求服務，同環境原版 Flash 可讀到有效頻道與 Raid 端點。記錄原版兩位玩家、一位旁觀者及兩名 Raid 參與者實際流程，連同截圖、角色狀態前後值、編譯選項、端點來源和事件配置。確認目前關閉／無活動狀態在新版可辨認。
2. **配對、房間、聊天。** 雙客戶端完成建房邀請、列表馬上更新、加入、取消／退回、快速配對普通和錯誤分支。驗證成本、牌數、AP、階梯資格、已開始、過期和同 IP 政策，對照各聊天室實際發往哪些帳號。返回一次後可正常重新進同頻道，無舊房、舊事件和重複 Socket。
3. **多人戰鬥與結算。** 1v1、3v3 各完成至少一局。兩邊 Phase、回合、距離、HP、牌數、卡牌可見性、攻防骰、傷害、切人和時間限制與 Ruby 一致，原版影音按時並可取消，排序不因延遲交錯失真。檢查好友／階梯相關消耗與 BP、結算資訊、猜高低操作、前後資料、結算只發生一次、正常返回、對手離開以及原版 AI 接續條件。
4. **旁觀。**（啟用與關閉觀戰的頻道都已實跑。）啟用和禁用的頻道均測，驗證開場、晚入延遲同步、觀眾聊天、勝敗及中止。觀眾只可離開及操作旁觀控制，不能發玩家指令、獲得玩家報酬或影響對戰雙方。按退出後可再進房並驗證不會疊加訂閱。
5. **襲擊。**（擁有者與參與者、代碼權限、AP 不足與開戰失敗、共享 HP、到期、連線中斷、報酬只發一次都已實跑，見新版襲擊實作。）由隔離資料以同一 Profound 測擁有者與參與者，涵蓋搜尋／赴援、各權限、AP／回合、實戰與共享 HP、時間到／未開場／連線中斷／過期、排名和報酬。完成一次後重進及重登都應讀到同一結果，重複領取不再改變資產。放棄取消不改資料，確認後才由伺服器改持有狀態。
6. **繁中與素材。** 每階段擷取原版與新版的初始、互動、錯誤及結算畫面，核對 780×680 裁切、繁中語系、個別房間和版面座標、彈窗標題與九宮格、卡牌和 Boss 素材、動畫節點和音樂切換。以實際雙客戶端完成結果和伺服器 readback 驗收，素材目錄完整只能證明來源可用。
## 等待與全域求援子畫面

| 畫面 | 原版構成與操作 | 驗收 |
| --- | --- | --- |
| 指定房間等待 | `MatchWaitingView` 開啟共用 `WaitingPanel` 與 `Waiting...` 標題，允許取消時以目前房間 ID 執行 `exitRoom`。對局開始、強制退出及非已認證狀態各自清理前景。 [等待與關閉](../../../app/client/src/view/MatchWaitingView.as#L98) | 核對面板文字、前景阻擋、兩人入房、取消後房間狀態及延遲開局事件。 |
| 排名配對等待 | `RadderWaitingView` 沿用等待面板，取消改呼叫 `quickmatchCancelOrder`。結束通知清理排名等待狀態。 [等待與取消](../../../app/client/src/view/RadderWaitingView.as#L98) | 核對加入／取消隊列、重試、配對成功與離線，保留房間與隊列的不同操作。 |
| 全域襲擊求援 | `MainView` 啟動 `RaidHelpView`，監聽求援事件並逐筆用 `RaidHelpPanel` 顯示。場景切換及禁止更新時依原版暫停。點擊分流至對應襲擊。 [全域入口](../../../app/client/src/view/MainView.as#L85) · [佇列及顯示](../../../app/client/src/view/RaidHelpView.as#L93) | 同時收到兩筆時驗證顯示順序與退場，在對局期間暫停，點擊後轉到指定襲擊。 |

#### 求救訊號收不到的回報（2026-12-02）

使用者回報「渦的求救訊號沒有被其他上線的玩家收到」。以兩個新版帳號在隔離原版 Ruby 上用 `capture_raid_help.py` 重跑，下列情況收信方都在送出後約 2 至 8 秒看到橫幅，GlobalChat 紀錄也顯示每次送給兩個連線：收信方停在大廳；先進出任務、商店、對戰再回大廳（`--tour quest,shop,duel`）；在大廳閒置 270 秒（`--idle 270`）；重新載入頁面再登入（`--relogin`）。Rust 的 `global_chat.rs` 逐段對照 `global_chat_controller.rb`，條件相同。

原版設計本來就不會送達的情況（Flash 與新版相同）：

- 求救只在下一個 10 秒整點送一次，對象是當下連著 GlobalChat 的玩家；之後才登入的人收不到。
- 收信方的 `RaidHelpView.isUpdate` 關閉時直接丟棄、不排隊：任務地圖與任務戰鬥、對戰與襲擊戰鬥中、商店購買確認、牌組合成與成長面板、暗房抽卡演出、對戰建房與觀戰面板、圖書館閱讀故事（`StoryClip`），以及大廳教學「遊戲說明」的後三章（`TutorialView.gotoRegist*`，回主題目錄才恢復）。後兩者是 2026-12-03 盤點補上的：新版原本在讀故事時仍會跳出求援橫幅。`capture_raid_help.py --scene story` 讓收信方持有艾伯李斯特 R1 並打開「泥濘」，修正前第 12 格出現橫幅，修正後 40 格都沒有。
- 同一位玩家同時只能排一則，送出後約 20 秒內再按不會加入。
- 發送者封鎖的玩家、`server_type` 不同的玩家不送；渦已結束或消失時不送。


### 對手斷線由 AI 接手（2026-12-02）

原版 GameServer 在對手連線結束時送 `sc_error_no(ERROR_GAME_QUIT = 4)`，之後由 AI 接手該席，對戰照常進行。Flash 的 `GameServer#scErrorNo` 只呼叫 `BaseCtrl#errorAlert`，以「警告」標題顯示 `Const.ERROR_STR[4]`「對手已放棄遊戲。對手將由電腦取代」。新版原本把對戰中的任何錯誤回覆都當成無法確認，對手一離線就卡住；現在這個代碼只開警告面板，對戰繼續。其他錯誤代碼仍照舊處理。

實跑：`capture_match_3v3.py --port 4392 --scenario leave --rule 0 --host-roster 48 --guest-roster 30`，訪客在第 1 回合移動階段關閉瀏覽器。房主 2.5 秒內出現警告，按 OK 後與原版 AI 打到第 8 回合分出勝負並完成結算。警告面板沿用新版既有的 Alert 樣式，沒有和 Flash 的 `Alerter.showWithSize(…, 4)` 並排比對尺寸。

`ERROR_GAME_ABORT`（5）：頻道的 `penalty_type` 為 1（`DUEL_PENALTY_TYPE_ABORT`）時，原版不交給 AI，而是結束雙方的對戰並對留下的一方送錯誤 5。Flash 顯示「遊戲中斷」，`DuelCtrl#errorAbortGame` 清掉排隊中的指令、收起 HUD 後直接回 Match 大廳，沒有結果畫面，也不送 `csMatchFinish`。新版照此處理：警告面板、HUD 淡出、重新整理房間清單。隔離服務加 `--match-channel-penalty 1` 後以同一個 `--scenario leave` 實跑，房主在 2.5 秒內看到「遊戲中斷」並回到房間清單。另以原版 Ruby `015d92e` 和 `--scenario leave --rule 0 --host-roster 48 --guest-roster 30` 實跑。訪客在移動階段離線後，新版房主顯示警告，關閉警告後回到房間列表，並在原連線成功再建房。 同一個中斷型頻道以 `capture_match_flash_guest.py --host-leaves 6 --rule 0 --host-roster 48 --guest-roster 30` 讓新版房主離線，原版訪客顯示相同 Alert，並在 Alert 開啟時返回房間列表。將兩版截圖裁成 780×680 舞台後，警告外框同為 (303,290) 174×100。此處的 Ruffle 未顯示原版告警漢字，文字按 `Const.ERROR_STR[5]` 核對。 [警告外框對照](images/match-abort-alert-flash-new.png)

開場動畫中離線：`--scenario leave --leave-early 1500` 讓訪客在加入後 1.5 秒離開。中斷型頻道同樣送錯誤 5；新版原本停在「無法確認就緒結果。」，現在開場結束後顯示「遊戲中斷」並回到房間清單（實跑約 9 秒）。AI 型頻道在雙方就緒前離線時原版送 `ERROR_GAME_NOT_START`（9，「因為對手尚未準備完成，所以遊戲中止」），Flash 的 `notStartErrorAbort` 同樣離開對戰；新版走同一條路徑並換用這句文字；AI 型頻道以同一指令實跑，房主看到這句警告後回到房間清單。

中止後回到房間清單的房主可在原連線立即再建房（`--scenario leave --leave-early 1500` 最後一步，實跑通過）。

Flash 對照（2026-12-03）：`capture_match_flash_guest.py --host-leaves 20` 讓新版房主在移動階段離線，Flash 訪客顯示同一句「對手已放棄遊戲。對手將由電腦取代」，面板約 198×96、文字單行、置中於舞台，背後的對戰由 AI 繼續。新版原本用登入頁的窄面板（文字折成兩行），已改用大廳的 Flex Alert 版型，寬度、單行文字與位置和 Flash 截圖一致。

換角時離線（2026-12-08）：`run.py --duel-events '1:damage=1/99'` 讓訪客的第一位角色在第 1 回合移動開始時倒下，`capture_match_3v3.py --scenario leave --leave-at-change` 在訪客的陣亡換角面板打開後關掉訪客。新版房主立刻顯示「對手已放棄遊戲。對手將由電腦取代」，約 15 秒後原版 AI 替訪客選好角色，第 2 回合照常開始，之後打到第 14 回合結算並領獎。

結果畫面時離線：`--duel-events '1:damage=1/99'` 加 `--scenario leave --leave-at-result`，訪客在房主的勝利結果出現後關閉瀏覽器。原版不再送錯誤，房主照常按 OK、領取獎勵並結算（實跑通過）。

3vs3：`--scenario leave --rule 1` 在一般隔離服務實跑，訪客離線後房主看到警告，與接手的 AI 打到第 8 回合（含換角）沒有進入無法確認。探針 `damage=WHO/99` 不適用於 3vs3：它在 `move_card_drop` 內擊倒角色，原版因此不送 `SC47` 就送移動結果，這個順序在實際對戰不會出現。

Raid：首領對戰與 Match 共用對戰畫面，所以「攻防以外時點的終局」修正同樣生效。Flash 的 `RaidServer#scErrorNo` 只顯示警告、不離開對戰，因此 Match 的中斷與 AI 接手處理不套用在 Raid（`observeGameDuel` 的 `abortable: false`）。2026-12-03 以 `capture_raid.py --profounds 1,1 --step vortex --step start --step start-ok --play 150` 重跑一場首領對戰，回合數到期的終局、結果與返回襲擊畫面照常；探針的 `damage` 對首領沒有造成移動階段終局，這個時點在 Raid 沒有實測。

- **未進頻道時的聊天送出鈕（2026-12-05）。** `ChatCtrl` 要到選好頻道後才連上聊天伺服器，在那之前 `ChatArea` 會蓋上遮罩並關閉滑鼠。送出鈕屬於 `MatchBG`，所以仍有懸停與按下外框，`pushChatButtonHandler` 也不會送出任何東西。新版原本把這顆按鈕停用，現在改成保持可用，按了沒有作用。兩版的懸停與按下像素一致。 [原版連線時機](../../../app/client/src/controller/ChatCtrl.as#L184) · [送出鈕](../../../app/client/src/view/MatchView.as#L975)
