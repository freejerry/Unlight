// Phase 3 views: admin role and bans (M2), duel channels and restarts (M9), support and backup (M13).
// Loaded before app.js; uses its helpers (h, api, apiPost, page, panel, dataTable, ...) when called.
"use strict";

const RULE = { 0: "1 對 1", 1: "3 對 3" };
const PENALTY_TYPE = { 0: "換成 CPU 對手", 1: "中斷對戰" };
const WATCH_MODE = { 0: "不開放觀戰", 1: "開放觀戰" };
const CPU_MATCHING = { 0: "不配對 CPU", 1: "依成本配對 CPU" };
const RESTART_STATE = { pending: "等待中", done: "已執行", cancelled: "已取消" };

// Choices for the channel columns that hold one of the original constants.
const CHANNEL_CHOICES = { rule: RULE, penalty_type: PENALTY_TYPE, watch_mode: WATCH_MODE, cpu_matching_type: CPU_MATCHING };
const CHANNEL_LABELS = {
  name: "頻道名稱", caption: "說明", order: "排序", rule: "規則", max: "人數上限", penalty_type: "斷線處理",
  watch_mode: "觀戰", cost_limit_min: "成本下限", cost_limit_max: "成本上限", cpu_matching_type: "CPU 配對",
  cpu_matching_condition: "CPU 配對條件",
};

function playersTabs(current) {
  return tabs([["list", "玩家列表", "#/players"], ["bans", "封鎖名單", "#/bans"]], current);
}

function confirmField(placeholder) {
  return h("input", { placeholder, size: 18, autocomplete: "off" });
}

// ---------------------------------------------------------------- M2: role, bans, seen IPs

// Extra panels for the player page: admin role, ban, the IPs the gateway saw.
function playerAdminPanels(d) {
  const p = d.player;
  const out = [];
  const roleBox = h("div");
  const canEdit = ME.can_direct && (p.role === 0 || p.role === 1);
  const toAdmin = p.role === 0;
  const roleConfirm = confirmField(`輸入玩家名稱「${p.name}」確認`);
  out.push(panel("管理員權限", [
    h("p", { class: "note" }, "原版在登入時讀取角色：管理員可用除錯指令、可與同 IP 對戰、可進活動頻道。改了要等玩家重新登入才生效。"),
    h("dl", { class: "kv" }, h("dt", {}, "目前"), h("dd", {}, h("span", { class: p.role === 1 ? "tag teal" : "tag" }, p.role_name))),
    canEdit ? h("form", { class: "row", onsubmit: async (e) => {
      e.preventDefault();
      try {
        await apiPost(`/players/${p.id}/role`, { role: toAdmin ? 1 : 0, confirm: roleConfirm.value.trim() });
        render();
      } catch (err) { msg(roleBox, err.message); }
    } }, roleConfirm, h("button", { type: "submit", class: toAdmin ? null : "danger" }, toAdmin ? "設為管理員" : "取消管理員"))
      : h("div", { class: "note" }, p.role > 1 ? "這個角色類型不能在後台修改。" : "你的權限不能修改角色。"),
    roleBox,
  ]));

  const banBox = h("div");
  const reason = h("input", { placeholder: "封鎖原因（必填）", size: 24 });
  out.push(panel("封鎖", [
    h("p", { class: "note" }, "封鎖在連線閘道執行，遊戲邏輯不變：被封鎖的帳號登入時連線會被關閉，已在線的連線在 30 秒內斷開。"),
    d.bans.length ? h("table", {}, h("tbody", {}, d.bans.map((b) => h("tr", {},
      h("td", {}, h("span", { class: "tag bad" }, "封鎖中")), h("td", {}, fmtTime(b.at)), h("td", { class: "wrap" }, b.reason),
      ME.can_direct ? h("td", {}, h("button", { class: "ghost", onclick: () => liftBan(b.id, banBox) }, "解除")) : null)))) : null,
    ME.can_direct && !d.bans.length ? h("form", { class: "row", onsubmit: async (e) => {
      e.preventDefault();
      try {
        await apiPost("/bans", { kind: "player", value: String(p.id), reason: reason.value.trim() });
        render();
      } catch (err) { msg(banBox, err.message); }
    } }, reason, h("button", { type: "submit", class: "danger" }, "封鎖這個玩家")) : null,
    banBox,
  ]));

  out.push(panel("閘道看到的連線 IP", [
    h("p", { class: "note" }, "遊戲伺服器在閘道後面，資料庫裡的「最後 IP」都是 127.0.0.1；這裡是閘道記下的玩家真實 IP。"),
    d.seen_ips.rows.length ? h("table", {},
      h("thead", {}, h("tr", {}, ["IP", "第一次", "最近", "次數", ""].map((c) => h("th", {}, c)))),
      h("tbody", {}, d.seen_ips.rows.map(([ip, first, last, times]) => h("tr", {},
        h("td", {}, h("a", { href: "#/players" + qs({ q: ip, by: "ip" }) }, ip)), h("td", {}, fmtTime(first)), h("td", {}, fmtTime(last)),
        h("td", { class: "num" }, fmtNum(times)),
        h("td", {}, ME.can_direct ? h("a", { href: "#/bans" + qs({ ip }) }, "封鎖此 IP") : null)))))
      : h("div", { class: "empty" }, "閘道還沒有記錄到這個玩家的連線"),
  ]));
  return out;
}

async function liftBan(id, box) {
  try {
    await apiPost(`/bans/${id}/lift`, {});
    render();
  } catch (err) { msg(box, err.message); }
}

async function viewBans(q) {
  renderNav("M2");
  const params = { all: q.all || "", page: q.page || 1 };
  const t = await api("/bans" + qs(params));
  const box = h("div");
  const kind = h("select", {}, [["player", "玩家 ID"], ["ip", "IP 位址"]].map(([v, l]) => h("option", { value: v, selected: q.ip ? v === "ip" : v === "player" }, l)));
  const value = h("input", { value: q.ip || q.player || "", placeholder: "玩家 ID 或 IP", size: 20 });
  const reason = h("input", { placeholder: "封鎖原因（必填）", size: 28 });
  const form = ME.can_direct ? h("form", { class: "row", onsubmit: async (e) => {
    e.preventDefault();
    try {
      await apiPost("/bans", { kind: kind.value, value: value.value.trim(), reason: reason.value.trim() });
      go("bans");
    } catch (err) { msg(box, err.message); }
  } }, kind, value, reason, h("button", { type: "submit", class: "danger" }, "加入封鎖")) : null;
  const all = h("input", { type: "checkbox", checked: params.all === "1", onchange: () => go("bans", { all: all.checked ? 1 : "" }) });
  const rows = t.rows.length ? h("table", {},
    h("thead", {}, h("tr", {}, ["時間", "種類", "對象", "原因", "操作者", "狀態", ""].map((c) => h("th", {}, c)))),
    h("tbody", {}, t.rows.map(([id, at, email, k, v, name, why, lifted]) => h("tr", {},
      h("td", {}, fmtTime(at)), h("td", {}, k === "ip" ? "IP" : "玩家"),
      h("td", {}, k === "player" ? h("a", { href: "#/player/" + v }, `${name || ""} #${v}`) : v),
      h("td", { class: "wrap" }, why), h("td", {}, email),
      h("td", {}, lifted ? h("span", { class: "tag" }, "已解除 " + fmtTime(lifted)) : h("span", { class: "tag bad" }, "封鎖中")),
      h("td", {}, !lifted && ME.can_direct ? h("button", { class: "ghost", onclick: () => liftBan(id, box) }, "解除") : null)))))
    : h("div", { class: "empty" }, "沒有封鎖紀錄");
  page("玩家與角色", "PLAYERS", null, playersTabs("bans"),
    ME.can_direct ? panel("新增封鎖", [form, box]) : null,
    panel("封鎖名單", [h("div", { class: "filters" }, h("label", { class: "chk" }, all, "包含已解除")), rows,
      pager(t, (p) => go("bans", { ...params, page: p }))]),
    h("p", { class: "note" }, "封鎖由 wss 連線閘道執行（每 30 秒更新一次名單），不改動遊戲資料與邏輯；CPU 帳號與本機位址不能封鎖。"));
}

// ---------------------------------------------------------------- M9: channels and restarts

function channelInput(col, v) {
  const choices = CHANNEL_CHOICES[col];
  if (choices) {
    return h("select", { name: col }, Object.entries(choices).map(([k, l]) => h("option", { value: k, selected: String(v) === k }, `${k}：${l}`)));
  }
  const text = col === "name" || col === "caption" || col === "cpu_matching_condition";
  return h("input", { name: col, value: v ?? "", size: text ? 24 : 8, inputmode: text ? null : "numeric" });
}

function restartPanel(rs, box) {
  const reason = h("input", { placeholder: "原因（必填）", size: 24 });
  const confirm = confirmField("輸入「重新啟動」確認");
  const pending = rs.rows.filter((r) => r[5] === "pending");
  return panel("重新啟動遊戲伺服器", [
    h("p", { class: "note" }, `需要重新啟動才生效的修改，預設排在下一個台灣時間 ${rs.hour}:00 執行；也可以立刻重新啟動（所有在線玩家會斷線，約 20 秒後恢復）。`),
    pending.length ? h("div", { class: "okbox" }, `已排定：${fmtTime(pending[0][4])}（${pending[0][3]}）`) : h("div", { class: "empty" }, "目前沒有排定的重新啟動"),
    ME.can_direct ? h("form", { class: "row", onsubmit: async (e) => {
      e.preventDefault();
      const when = e.submitter && e.submitter.value;
      try {
        const r = await apiPost("/restarts", { when, reason: reason.value.trim(), confirm: confirm.value.trim() });
        msg(box, when === "now" ? "已送出，伺服器正在重新啟動" : `已排定在 ${fmtTime(r.due_at)}`, "ok");
        setTimeout(render, 800);
      } catch (err) { msg(box, err.message); }
    } }, reason, confirm,
    h("button", { type: "submit", value: "scheduled" }, `排在 ${rs.hour}:00`),
    h("button", { type: "submit", value: "now", class: "danger" }, "立即重新啟動")) : null,
    box,
    rs.rows.length ? h("table", {},
      h("thead", {}, h("tr", {}, ["排定時間", "原因", "操作者", "狀態", "執行時間", ""].map((c) => h("th", {}, c)))),
      h("tbody", {}, rs.rows.slice(0, 10).map(([id, at, email, why, due, state, done]) => h("tr", {},
        h("td", {}, fmtTime(due)), h("td", { class: "wrap" }, why), h("td", {}, email),
        h("td", {}, h("span", { class: state === "pending" ? "tag warn" : state === "done" ? "tag ok" : "tag" }, RESTART_STATE[state] || state)),
        h("td", {}, fmtTime(done) || "—"),
        h("td", {}, state === "pending" && ME.can_direct ? h("button", { class: "ghost", onclick: async () => {
          try { await apiPost(`/restarts/${id}/cancel`, {}); render(); } catch (err) { msg(box, err.message); }
        } }, "取消") : null))))) : null,
  ]);
}

async function viewChannels() {
  renderNav("M9");
  const [t, rs] = await Promise.all([api("/channels"), api("/restarts")]);
  const box = h("div");
  const restartBox = h("div");
  const idx = Object.fromEntries(t.columns.map((c, i) => [c, i]));
  const cards = t.rows.map((r) => {
    const inputs = t.editable.map((c) => [c, channelInput(c, r[idx[c]])]);
    const later = h("input", { type: "checkbox" });
    const cbox = h("div");
    return panel(`#${r[idx.id]} ${r[idx.name]}`, [
      h("dl", { class: "kv" },
        h("dt", {}, "連線埠"), h("dd", {}, `對戰配對 ${r[idx.port]}、對戰 ${r[idx.duel_port]}、聊天 ${r[idx.chat_port]}、觀戰 ${r[idx.watch_port]}`),
        h("dt", {}, "目前人數"), h("dd", {}, fmtNum(r[idx.count]))),
      ME.can_direct ? h("form", { class: "grid-form", onsubmit: async (e) => {
        e.preventDefault();
        const fields = Object.fromEntries(inputs.map(([c, el]) => [c, el.value]));
        try {
          const res = await apiPost(`/channels/${r[idx.id]}`, { fields, restart: later.checked ? "none" : "scheduled" });
          msg(cbox, res.changed ? `已更新 ${res.changed} 個欄位` + (res.restart_at ? `，${fmtTime(res.restart_at)} 重新啟動後生效` : "，需要重新啟動才生效") : "沒有任何變更", "ok");
          setTimeout(render, 1200);
        } catch (err) { msg(cbox, err.message); }
      } }, inputs.map(([c, el]) => h("div", { class: "field" }, h("label", {}, CHANNEL_LABELS[c] || c), el)),
      h("div", { class: "field wide" }, h("label", { class: "chk" }, later, "先不要排重新啟動（之後手動重新啟動）")),
      h("div", { class: "field wide" }, h("button", { type: "submit" }, "儲存"))) : dataTable({ columns: t.columns, rows: [r] }),
      cbox,
    ]);
  });
  page("對戰頻道", "CHANNELS", null,
    t.pending_restart ? h("div", { class: "okbox" }, `有修改等待重新啟動，預定 ${fmtTime(t.pending_restart)} 生效。`) : null,
    cards.length ? cards : panel("頻道", h("div", { class: "empty" }, "資料庫裡沒有頻道")),
    restartPanel(rs, restartBox), box,
    h("p", { class: "note" }, "大廳的頻道列表每次都重新讀取，但對戰配對伺服器在第一次使用時載入頻道設定、對戰伺服器在啟動時讀取斷線處理，所以修改要重新啟動才會完整生效。新增頻道需要另外啟動對應的伺服器，後台只修改既有頻道；連線位址與埠號也不能在這裡改。"));
}

// ---------------------------------------------------------------- M13: support and backup

async function viewSupport(sub, q) {
  renderNav("M13");
  sub = sub || "reissue";
  const nav = tabs([["reissue", "帳號補發申請", "#/support"], ["backup", "資料庫備份", "#/support/backup"]], sub);
  if (sub === "backup") {
    const box = h("div");
    const out = h("div");
    const run = h("button", { onclick: async () => {
      run.disabled = true;
      msg(box, "計算中，資料量大時需要一點時間…", "ok");
      try {
        const f = await api("/backup/fingerprint");
        msg(box, "");
        out.replaceChildren(
          h("dl", { class: "kv" }, h("dt", {}, "資料庫"), h("dd", {}, f.backend), h("dt", {}, "整體指紋"), h("dd", { class: "mono" }, f.sha256)),
          h("table", {}, h("thead", {}, h("tr", {}, ["資料表", "筆數", "SHA-256"].map((c) => h("th", {}, c)))),
            h("tbody", {}, f.tables.map((t) => h("tr", {}, h("td", {}, t.table), h("td", { class: "num" }, fmtNum(t.rows)), h("td", { class: "mono" }, t.sha256.slice(0, 16) + "…"))))));
      } catch (err) { msg(box, err.message); }
      run.disabled = false;
    } }, "計算目前指紋");
    page("客服與備份", "SUPPORT", null, nav,
      panel("下載備份", [
        h("p", { class: "note" }, "把目前的遊戲資料庫整份匯出成原版格式的 SQLite 檔（gzip 壓縮），可以直接給原版或新版伺服器使用。後台自己的紀錄表不包含在內。"),
        ME.can_direct ? h("a", { href: API + "/backup/download", download: "" }, h("button", { type: "button" }, "下載 SQLite 備份")) : h("div", { class: "note" }, "你的權限不能下載備份。"),
      ]),
      panel("資料指紋", [
        h("p", { class: "note" }, "逐表計算筆數與內容雜湊。換資料庫或還原備份後各算一次，整體指紋相同就代表資料完全一致。"),
        run, box, out,
      ]));
    return;
  }
  const t = await api("/support/reissue" + qs({ page: q.page || 1 }));
  page("客服與備份", "SUPPORT", null, nav,
    panel("帳號補發申請", [
      t.rows.length ? dataTable(t, { section: "reissue", onRow: (r) => r.player_id && go("player/" + r.player_id) }) : h("div", { class: "empty" }, "沒有補發申請"),
      pager(t, (p) => go("support", { page: p }))]),
    h("p", { class: "note" }, "原版只有官網帳號頁面會寫入這張表（忘記密碼時的補發申請），新版前端沒有這個頁面，所以通常是空的。"));
}
