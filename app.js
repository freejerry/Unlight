// Unlight admin console. Plain browser JavaScript, no build step. Every value from the game's
// database is put on the page as text (never as HTML): player names are user input.
"use strict";

const CFG = window.ADMIN_CONFIG || { assetBase: "/" };
const ART = (path) => CFG.assetBase + path;
const API = "/admin/api";
let ME = null;
let CATALOG = null;

// ---------------------------------------------------------------- helpers

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

async function api(path) {
  const r = await fetch(API + path, { headers: { Accept: "application/json" }, credentials: "same-origin" });
  let body = null;
  try { body = await r.json(); } catch (_) { /* not JSON */ }
  if (!r.ok) throw new Error((body && body.error) || `伺服器回應 ${r.status}`);
  return body;
}

async function apiPost(path, body) {
  const r = await fetch(API + path, {
    method: "POST", credentials: "same-origin",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  let out = null;
  try { out = await r.json(); } catch (_) { /* not JSON */ }
  if (!r.ok) throw new Error((out && out.error) || `伺服器回應 ${r.status}`);
  return out;
}

function qs(params) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== "" && v != null) u.set(k, v);
  const s = u.toString();
  return s ? "?" + s : "";
}

function route() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, query] = raw.split("?");
  return { parts: path.split("/").filter(Boolean), q: Object.fromEntries(new URLSearchParams(query || "")) };
}

function go(path, params) { location.hash = "#/" + path + qs(params || {}); }

const nf = new Intl.NumberFormat("zh-Hant");
const fmtNum = (n) => (typeof n === "number" ? nf.format(n) : n);

// Times are stored as UTC text ("YYYY-MM-DD HH:MM:SS[.ffffff]"); show them in the operator's zone.
function fmtTime(s) {
  if (!s || typeof s !== "string") return s ?? "";
  const m = s.match(/^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)/);
  if (!m) return s;
  const off = (ME ? ME.tz_offset_hours : 8) * 3600e3;
  const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) + off);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

function fmtBytes(n) {
  if (n < 0) return "—";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

// ---------------------------------------------------------------- the game's vocabulary

const ROLE = { 0: "一般玩家", 1: "管理員", 2: "GM", 3: "BLPL", 4: "CPU", 5: "保留", 6: "保留", 7: "保留" };
const ITEM_STATE = { 0: "未使用", 1: "使用中", 2: "已使用" };
const QUEST_STATUS = { 0: "新規", 1: "未解決", 2: "進行中", 3: "已解決", 4: "未發現", 5: "失敗", 6: "已贈送" };
const ACHI_STATE = { 0: "進行中", 1: "達成", 2: "失敗" };
const FRIEND = { 0: "等待對方確認", 1: "等待我方確認", 2: "好友", 3: "封鎖中", 4: "被封鎖", 5: "SNS 好友", 6: "好友（在線）" };
const SLOT_KIND = { 0: "武器", 1: "裝備", 2: "事件" };
const REISSUE_STATUS = { 0: "已申請", 1: "已寄信", 2: "已寄玩家 ID", 3: "輸入密碼中", 4: "密碼已補發", 5: "可重建帳號", 6: "已重建帳號", 99: "已逾時" };
const PRF_STATE = { 0: "新規", 1: "未解決", 2: "進行中", 3: "已解決", 4: "未發現", 5: "失敗", 6: "已贈送", 7: "放棄" };

const LABELS = {
  id: "ID", name: "名稱", email: "電子郵件", role: "角色", state: "狀態", penalty: "penalty", last_ip: "最後 IP",
  login_at: "最後登入", logout_at: "最後登出", total_time: "累計時間", created_at: "建立時間", updated_at: "更新時間",
  avatar_name: "角色名稱", avatar_level: "等級", level: "等級", exp: "經驗", gems: "寶石", energy: "行動力",
  energy_max: "行動力上限", point: "BP", win: "勝", lose: "敗", draw: "和", deck_id: "牌組", deck_name: "牌組名稱",
  position: "位置", card_id: "卡片 ID", rarity: "稀有度", kind: "種類", item_id: "道具 ID", use_at: "使用時間",
  part_id: "部件 ID", used: "使用中", end_at: "到期", quest_id: "任務 ID", status: "狀態", progress: "進度",
  find_at: "發現時間", achievement_id: "成就 ID", caption: "內容", player_id: "玩家 ID", friend_type: "關係",
  profound_id: "渦 ID", score: "分數", damage_count: "傷害", reward_state: "報酬狀態", btl_count: "戰鬥次數",
  max_cost: "最大 COST", cards: "卡片數", card_name: "卡名", deck_position: "牌組位置", card_position: "卡片位置",
  lot_type: "抽卡種類", description: "說明", geted_lot_no: "抽中編號", real_money_item_id: "商品 ID", payment_id: "付款 ID",
  num: "數量", amount: "金額", result: "結果", avatar_id: "角色 ID", type_no: "類型", type_id: "類型 ID", body: "內容",
  a_avatar_id: "A 角色", b_avatar_id: "B 角色", winner_avatar_id: "勝者", match_name: "房間", turn_num: "回合",
  script: "腳本", exit_code: "結束碼", finished_at: "結束時間", reason: "原因", date: "日期", labels: "內容", scope: "範圍",
  target_count: "對象數", applied: "已寫入", revoked_at: "撤回時間",
  at: "時間", module: "模組", action: "操作", target: "對象", detail: "細節", tutorial: "教學", server_type: "伺服器",
  data_ver: "資料版本",
};

const FORMAT = {
  role: (v) => ROLE[v] ?? v,
  state: (v, sec) => sec === "items" ? ITEM_STATE[v] ?? v : sec === "achievements" ? ACHI_STATE[v] ?? v
    : sec === "profounds" ? PRF_STATE[v] ?? v : sec === "players" ? ((v & 1) ? h("span", { class: "tag ok" }, "在線") : h("span", { class: "tag" }, "離線")) : v,
  status: (v, sec) => sec === "reissue" ? REISSUE_STATUS[v] ?? v : sec === "quests" ? QUEST_STATUS[v] ?? v
    : sec === "scripts" ? ({ running: "執行中", ok: "完成", failed: "失敗", timeout: "逾時" }[v] ?? v) : v,
  scope: (v) => ({ all: "全部玩家", list: "指定角色" }[v] ?? v),
  limit_at: (v) => fmtTime(v),
  friend_type: (v) => FRIEND[v] ?? v,
  kind: (v, sec) => sec === "slots" ? SLOT_KIND[v] ?? v : v,
  used: (v) => (v ? "是" : "否"),
  penalty: (v) => (v ? h("span", { class: (v & 128) ? "tag bad" : "tag warn" }, String(v)) : ""),
  total_time: (v) => (v ? `${Math.round(v / 3600)} 小時` : "0"),
};

const TIME_COLS = /(_at|^at)$/;

function cell(col, v, sec) {
  if (v == null) return "";
  if (FORMAT[col]) return FORMAT[col](v, sec);
  if (TIME_COLS.test(col)) return fmtTime(v);
  if (typeof v === "number") return /(^|_)id$/.test(col) ? String(v) : fmtNum(v);
  return String(v);
}

// ---------------------------------------------------------------- the game's art

// Crops of the lobby's entrance art (source-login/lobby-art/entrances.png, 760 x 680).
const ENTRANCE = {
  library: [650, 0, 110, 112], darkroom: [212, 0, 208, 112], deck: [426, 0, 110, 112], item: [538, 0, 110, 112],
  shop: [0, 0, 212, 112], duel: [196, 132, 154, 154], quest: [387, 132, 154, 154], raid: [291, 260, 154, 154],
};

function cropStyle(name, w, hgt) {
  const [x, y, cw, ch] = ENTRANCE[name];
  const s = Math.max(w / cw, hgt / ch);
  return {
    "background-image": `url("${ART("source-login/lobby-art/entrances.png")}")`,
    "background-size": `${760 * s}px ${680 * s}px`,
    "background-position": `${-(x * s) + (w - cw * s) / 2}px ${-(y * s) + (hgt - ch * s) / 2}px`,
  };
}

function cardThumb(cardId) {
  const ill = CATALOG && CATALOG.cards[String(cardId)];
  if (!ill) return null;
  const frame = CATALOG.cardFrames["2"];
  // the card's base (frame) under its illustration, as the game layers them
  return h("span", { class: "card-thumb" }, frame ? h("img", { src: ART(frame), alt: "", loading: "lazy" }) : null,
    h("img", { src: ART(ill), alt: "", loading: "lazy" }));
}

function iconFor(kind, id) {
  const e = CATALOG && CATALOG[kind] && CATALOG[kind][String(id)];
  if (!e || !e.i) return null;
  const { u, a } = e.i;
  if (!a) return h("img", { class: "icon", src: ART(u), alt: "", loading: "lazy" });
  const [x, y, w, hh, sw, sh] = a;
  const s = 32 / Math.max(w, hh);
  return h("span", { class: "icon", style: {
    "background-image": `url("${ART(u)}")`, "background-size": `${sw * s}px ${sh * s}px`,
    "background-position": `${-x * s + (32 - w * s) / 2}px ${-y * s + (32 - hh * s) / 2}px`,
  } });
}

function applyChrome() {
  const root = document.documentElement.style;
  root.setProperty("--bg-room", `url("${ART("source-login/lobby-art/background.png")}")`);
  root.setProperty("--header", `url("${ART("source-login/lobby-art/header.png")}")`);
  root.setProperty("--panel", `url("${ART("source-login/assets/panel_gene.png")}")`);
  root.setProperty("--status", `url("${ART("source-login/lobby-art/status.png")}")`);
}

// ---------------------------------------------------------------- layout pieces

// Sidebar: one tile per module; modules of later phases are shown, greyed out.
const NAV = [
  { group: "總覽" },
  { id: "M1", path: "", title: "儀表板", en: "DASHBOARD", art: "library" },
  { group: "玩家" },
  { id: "M2", path: "players", title: "玩家與角色", en: "PLAYERS", art: "darkroom" },
  { id: "M4", path: "assets", title: "資產修正", en: "ASSETS", art: "deck" },
  { id: "M5", path: "compensation", title: "補償發獎", en: "COMPENSATION", art: "shop" },
  { id: "M6", path: "notices", title: "遊戲內通知", en: "NOTICES", art: "item" },
  { group: "營運" },
  { id: "M7", path: "serials", title: "序號管理", en: "SERIALS", art: "item" },
  { id: "M8", path: "news", title: "公告編輯", en: "NEWS", art: "library" },
  { id: "M9", path: "channels", title: "對戰頻道", en: "CHANNELS", art: "duel" },
  { id: "M10", path: "scripts", title: "排行與腳本", en: "RANKING", art: "raid" },
  { id: "M11", path: "master", title: "主資料", en: "MASTER DATA", art: "quest" },
  { group: "紀錄" },
  { id: "M12", path: "logs/lot", title: "紀錄查詢", en: "LOGS", art: "deck" },
  { id: "M13", path: "support", title: "客服與備份", en: "SUPPORT", art: "shop" },
  { id: "M0", path: "audit", title: "稽核紀錄", en: "AUDIT", art: "darkroom" },
];

function renderNav(active) {
  const nav = document.getElementById("nav");
  nav.replaceChildren();
  const mods = Object.fromEntries((ME ? ME.modules : []).map((m) => [m.id, m]));
  for (const n of NAV) {
    if (n.group) { nav.append(h("h4", {}, n.group)); continue; }
    const m = mods[n.id];
    const ready = m && m.ready && m.on && n.path != null;
    nav.append(h("a", {
      class: "tile" + (ready ? "" : " off") + (active === n.id ? " on" : ""),
      href: ready ? "#/" + n.path : null, style: cropStyle(n.art, 194, 48), title: m ? `${n.id} ${m.name}` : n.title,
    }, h("em", {}, n.en), h("span", {}, n.title)));
  }
}

function page(title, en, crumbs, ...body) {
  const main = document.getElementById("main");
  main.replaceChildren(...[
    crumbs ? h("div", { class: "crumb" }, crumbs) : null,
    h("h1", { class: "title" }, title, en ? h("small", {}, en) : null),
    ...body,
    h("footer", { class: "credit" }, "遊戲美術：",
      h("a", { href: (CATALOG && CATALOG.repository) || "https://github.com/ni-light/Unlight-Images", target: "_blank", rel: "noopener" }, "Unlight Images"),
      "（CC BY-ND 4.0）"),
  ].flat().filter((x) => x != null && x !== false));
}

function panel(title, body, actions) {
  return h("section", { class: "panel" },
    h("div", { class: "ptitle" }, title, actions ? h("span", { class: "act" }, actions) : null),
    h("div", { class: "body" }, body));
}

function errorBox(e) { return h("div", { class: "error" }, e.message || String(e)); }

// A table from {columns, rows}; `art` adds a picture column, `onRow` makes rows clickable.
function dataTable(t, opts = {}) {
  if (!t.rows.length) return h("div", { class: "empty" }, "沒有資料");
  const cols = t.columns.filter((c) => !(opts.hide || []).includes(c));
  const idx = Object.fromEntries(t.columns.map((c, i) => [c, i]));
  return h("table", {},
    h("thead", {}, h("tr", {}, opts.art ? h("th", {}, "") : null, cols.map((c) => h("th", {}, LABELS[c] || c)))),
    h("tbody", {}, t.rows.map((r) => {
      const obj = Object.fromEntries(t.columns.map((c, i) => [c, r[i]]));
      return h("tr", { class: opts.onRow ? "click" : null, onclick: opts.onRow ? () => opts.onRow(obj) : null },
        opts.art ? h("td", {}, opts.art(obj)) : null,
        cols.map((c) => {
          const v = r[idx[c]];
          const long = typeof v === "string" && v.length > 40;
          return h("td", { class: typeof v === "number" && !FORMAT[c] && !/id$/.test(c) ? "num" : long ? "wrap" : null }, cell(c, v, opts.section));
        }));
    })));
}

function pager(t, onPage) {
  const pages = Math.max(1, Math.ceil(t.total / t.per));
  return h("div", { class: "pager" },
    h("button", { class: "ghost", disabled: t.page <= 1, onclick: () => onPage(t.page - 1) }, "上一頁"),
    `第 ${t.page} / ${pages} 頁，共 ${fmtNum(t.total)} 筆`,
    h("button", { class: "ghost", disabled: t.page >= pages, onclick: () => onPage(t.page + 1) }, "下一頁"));
}

// ---------------------------------------------------------------- views

async function viewDashboard() {
  renderNav("M1");
  const d = await api("/dashboard");
  const quota = d.database.quota_mb * 1024 * 1024;
  const pct = d.database.bytes > 0 ? Math.min(100, (d.database.bytes / quota) * 100) : 0;
  const kpi = (k, v, s, art, meter) => h("div", { class: "card" },
    art ? h("span", { class: "orb", style: cropStyle(art, 74, 74) }) : null,
    h("div", { class: "k" }, k), h("div", { class: "v" }, v), s ? h("div", { class: "s" }, s) : null, meter || null);
  const up = d.services.filter((s) => s.up).length;
  page("儀表板", "DASHBOARD", null,
    h("div", { class: "grid kpi" },
      kpi("線上玩家", fmtNum(d.players.online), "依登入旗標", "duel"),
      kpi("今日登入", fmtNum(d.players.login_today), `近 7 日 ${fmtNum(d.players.active_7d)} 人`, "quest"),
      kpi("今日新註冊", fmtNum(d.players.new_today), `總玩家 ${fmtNum(d.players.total)} 人`, "raid"),
      kpi("今日對戰", fmtNum(d.matches_today), `角色總數 ${fmtNum(d.avatars)}`),
      kpi("資料庫用量", fmtBytes(d.database.bytes), `免費額度 ${d.database.quota_mb} MB（${d.database.backend}）`, null,
        h("div", { class: "meter" + (pct > 90 ? " bad" : pct > 70 ? " warn" : "") }, h("i", { style: { width: pct.toFixed(1) + "%" } }))),
      kpi("遊戲服務", `${up} / ${d.services.length}`, up === d.services.length ? "全部正常" : "有服務未回應"),
    ),
    h("div", { class: "grid two" },
      panel("遊戲服務", h("table", {}, h("tbody", {}, d.services.map((s) =>
        h("tr", {}, h("td", {}, h("span", { class: "dot" + (s.up ? " ok" : "") }), s.name), h("td", { class: "num" }, s.port),
          h("td", {}, s.up ? h("span", { class: "tag ok" }, "正常") : h("span", { class: "tag bad" }, "未回應"))))))),
      panel("快取（memcached）", d.memcache && d.memcache.up
        ? h("dl", { class: "kv" },
          h("dt", {}, "項目數"), h("dd", {}, fmtNum(d.memcache.curr_items)),
          h("dt", {}, "用量"), h("dd", {}, `${fmtBytes(d.memcache.bytes)} / ${fmtBytes(d.memcache.limit_maxbytes)}`),
          h("dt", {}, "命中率"), h("dd", {}, (() => { const t = d.memcache.get_hits + d.memcache.get_misses; return t ? `${((d.memcache.get_hits / t) * 100).toFixed(1)}%` : "—"; })()),
          h("dt", {}, "已運作"), h("dd", {}, `${Math.round(d.memcache.uptime / 60)} 分鐘`))
        : h("div", { class: "empty" }, d.memcache ? "memcached 未回應" : "這個環境沒有設定 memcached")),
    ),
    h("ul", { class: "note" }, d.notes.map((n) => h("li", {}, n))),
  );
}

async function viewPlayers(q) {
  renderNav("M2");
  const params = { q: q.q || "", by: q.by || "", page: q.page || 1, online: q.online || "", cpu: q.cpu || "" };
  const t = await api("/players" + qs(params));
  const input = h("input", { name: "q", value: params.q, placeholder: "名稱、角色名稱、ID 或 IP", size: 28 });
  const by = h("select", { name: "by" },
    [["", "自動"], ["name", "名稱"], ["id", "ID"], ["ip", "IP 開頭（含閘道紀錄）"], ["email", "電子郵件"]].map(([v, l]) => h("option", { value: v, selected: v === params.by }, l)));
  const online = h("input", { type: "checkbox", checked: params.online === "1" });
  const cpu = h("input", { type: "checkbox", checked: params.cpu === "1" });
  const form = h("form", { class: "filters", onsubmit: (e) => {
    e.preventDefault();
    go("players", { q: input.value.trim(), by: by.value, online: online.checked ? 1 : "", cpu: cpu.checked ? 1 : "" });
  } }, input, by, h("label", { class: "chk" }, online, "只看在線"), h("label", { class: "chk" }, cpu, "包含 CPU"), h("button", { type: "submit" }, "搜尋"));
  page("玩家與角色", "PLAYERS", null, playersTabs("list"),
    panel("玩家列表", [form, dataTable(t, { section: "players", onRow: (r) => go("player/" + r.id) }),
      pager(t, (p) => go("players", { ...params, page: p }))]));
}

async function viewPlayer(id) {
  renderNav("M2");
  const d = await api("/players/" + id);
  const p = d.player;
  const extra = playerAdminPanels(d);
  page(p.name || `玩家 ${p.id}`, "PLAYER", h("span", {}, h("a", { href: "#/players" }, "玩家與角色"), " / 玩家"),
    h("div", { class: "grid two" },
      panel("帳號", h("dl", { class: "kv" },
        h("dt", {}, "玩家 ID"), h("dd", {}, p.id),
        h("dt", {}, "角色"), h("dd", {}, h("span", { class: p.role === 1 ? "tag teal" : "tag" }, p.role_name)),
        h("dt", {}, "封鎖"), h("dd", {}, d.bans.length ? h("span", { class: "tag bad" }, "封鎖中") : "—"),
        h("dt", {}, "狀態"), h("dd", {}, p.online ? h("span", { class: "tag ok" }, "在線") : h("span", { class: "tag" }, "離線")),
        h("dt", {}, "電子郵件"), h("dd", {}, p.email || "—"),
        h("dt", {}, "最後 IP"), h("dd", {}, p.last_ip || "—"),
        h("dt", {}, "最後登入"), h("dd", {}, fmtTime(p.login_at) || "—"),
        h("dt", {}, "最後登出"), h("dd", {}, fmtTime(p.logout_at) || "—"),
        h("dt", {}, "建立時間"), h("dd", {}, fmtTime(p.created_at)),
        h("dt", {}, "好友連結"), h("dd", {}, fmtNum(d.friend_links)),
      )),
      panel("penalty 旗標", p.penalty_flags.length
        ? h("table", {}, h("tbody", {}, p.penalty_flags.map((f) => h("tr", {},
          h("td", {}, h("span", { class: f.name === "PN_LOCK" ? "tag bad" : "tag warn" }, f.name)), h("td", { class: "wrap" }, f.note)))))
        : h("div", { class: "empty" }, "沒有任何旗標")),
    ),
    panel("角色", dataTable(d.avatars, { onRow: (r) => go(`avatar/${r.id}/decks`) })),
    h("div", { class: "grid two" }, extra.slice(0, 2)),
    extra[2]);
}

async function viewAvatar(id, sec, q) {
  renderNav(q.from === "assets" ? "M4" : "M2");
  const o = await api("/avatars/" + id);
  const a = o.avatar;
  const current = sec || "decks";
  const t = await api(`/avatars/${id}/${current}` + qs({ page: q.page || 1 }));
  const art = current === "cards" ? (r) => cardThumb(r.card_id)
    : current === "items" ? (r) => iconFor("items", r.item_id)
      : current === "parts" ? (r) => iconFor("parts", r.part_id) : null;
  const strip = h("div", { class: "status-strip" },
    h("span", { style: { left: "70px", width: "108px" } }, a.name),
    h("span", { style: { left: "252px", width: "110px" } }, fmtNum(a.gems)),
    h("span", { style: { left: "432px", width: "160px" } }, `${fmtNum(a.exp)}（Lv ${a.level}）`));
  const pend = (title, list) => list.length
    ? h("div", {}, h("div", { class: "note" }, title), h("ul", { class: "note" }, list.map((x) => h("li", {}, x)))) : null;
  page(a.name, "AVATAR", h("span", {}, h("a", { href: "#/players" }, "玩家與角色"), " / ",
    o.player ? h("a", { href: "#/player/" + o.player.id }, o.player.name) : "玩家", " / 角色"),
    strip,
    h("div", { class: "grid two" },
      panel("角色資料", h("dl", { class: "kv" },
        h("dt", {}, "角色 ID"), h("dd", {}, a.id),
        h("dt", {}, "等級／經驗"), h("dd", {}, `Lv ${a.level}／${fmtNum(a.exp)}`),
        h("dt", {}, "寶石"), h("dd", {}, fmtNum(a.gems)),
        h("dt", {}, "行動力"), h("dd", {}, `${a.energy} / ${a.energy_max}`),
        h("dt", {}, "BP"), h("dd", {}, fmtNum(a.point)),
        h("dt", {}, "戰績"), h("dd", {}, `${a.win} 勝 ${a.lose} 敗 ${a.draw} 和`),
        h("dt", {}, "任務完成"), h("dd", {}, fmtNum(a.quest_clear_num)),
        h("dt", {}, "建立時間"), h("dd", {}, fmtTime(a.created_at)))),
      panel("待送達", [
        ME.can_entry ? h("p", {}, h("a", { href: "#/compensation" + qs({ targets: a.id }) }, "對這個角色發補償")) : null,
        pend("下次登入會發放的補償：", o.pending_apologies),
        pend("尚未讀取的通知：", o.pending_notices),
        !o.pending_apologies.length && !o.pending_notices.length ? h("div", { class: "empty" }, "沒有待送達的補償或通知") : null,
      ]),
    ),
    gemsPanel(o, q.from === "assets"),
    h("div", { class: "tabs" }, o.sections.map((s) =>
      h("a", { class: s.id === current ? "on" : null, href: `#/avatar/${id}/${s.id}` }, s.title, h("b", {}, s.count)))),
    panel(t.title, [...assetSection(t, current, o, art), pager(t, (p) => go(`avatar/${id}/${current}`, { page: p }))]));
}

let LOG_KINDS = null;

async function viewLogs(kind, q) {
  renderNav("M12");
  LOG_KINDS = LOG_KINDS || (await api("/logs"));
  kind = kind || "lot";
  const params = { player_id: q.player_id || "", from: q.from || "", to: q.to || "", page: q.page || 1 };
  const t = await api(`/logs/${kind}` + qs(params));
  const pid = h("input", { value: params.player_id, placeholder: "玩家 ID", size: 10, inputmode: "numeric" });
  const from = h("input", { type: "date", value: params.from });
  const to = h("input", { type: "date", value: params.to });
  const form = h("form", { class: "filters", onsubmit: (e) => {
    e.preventDefault();
    go("logs/" + kind, { player_id: pid.value.trim(), from: from.value, to: to.value });
  } }, pid, from, "至", to, h("button", { type: "submit" }, "查詢"));
  const csv = h("a", { href: API + `/logs/${kind}` + qs({ ...params, page: "", format: "csv" }), download: "" },
    h("button", { class: "ghost", type: "button" }, "匯出 CSV"));
  page("紀錄查詢", "LOGS", null,
    h("div", { class: "tabs" }, LOG_KINDS.map((k) => h("a", { class: k.id === kind ? "on" : null, href: `#/logs/${k.id}` + qs({ player_id: params.player_id }) }, k.title))),
    panel(t.title, [form, dataTable(t, { section: "logs" }), pager(t, (p) => go("logs/" + kind, { ...params, page: p }))], csv),
    h("p", { class: "note" }, "日期依台灣時間；匯出上限 1 萬筆，每次匯出都會記入稽核紀錄。"));
}

async function viewAudit(q) {
  renderNav("M0");
  const t = await api("/audit" + qs({ page: q.page || 1 }));
  page("稽核紀錄", "AUDIT", null,
    panel("後台操作紀錄", [dataTable(t), pager(t, (p) => go("audit", { page: p }))]),
    h("p", { class: "note" }, "每一筆寫入與匯出都會留下紀錄，後台無法修改或刪除。"));
}

// ---------------------------------------------------------------- phase 2 (ops.js) and phase 3 (ops3.js)

// ---------------------------------------------------------------- start

async function render() {
  const { parts, q } = route();
  const main = document.getElementById("main");
  try {
    if (!parts.length) await viewDashboard();
    else if (parts[0] === "players") await viewPlayers(q);
    else if (parts[0] === "assets") await viewAssets(q);
    else if (parts[0] === "player" && parts[1]) await viewPlayer(parts[1]);
    else if (parts[0] === "avatar" && parts[1]) await viewAvatar(parts[1], parts[2], q);
    else if (parts[0] === "logs") await viewLogs(parts[1], q);
    else if (parts[0] === "audit") await viewAudit(q);
    else if (parts[0] === "compensation") await viewCompensation(parts[1], q);
    else if (parts[0] === "notices") await viewNotices(q);
    else if (parts[0] === "serials") await viewSerials(parts[1], q);
    else if (parts[0] === "news") await viewNews(q);
    else if (parts[0] === "scripts") await viewScripts(parts[1], q);
    else if (parts[0] === "bans") await viewBans(q);
    else if (parts[0] === "channels") await viewChannels();
    else if (parts[0] === "support") await viewSupport(parts[1], q);
    else if (parts[0] === "master") await viewMaster(parts[1], q);
    else go("");
  } catch (e) {
    main.replaceChildren(errorBox(e));
  }
  window.scrollTo(0, 0);
}

async function start() {
  applyChrome();
  try {
    ME = await api("/me");
  } catch (e) {
    document.getElementById("main").replaceChildren(errorBox(e));
    return;
  }
  document.getElementById("who").replaceChildren(h("b", {}, ME.email), `（${ME.role}）`);
  try {
    const r = await fetch("game/catalog.json");
    if (r.ok) CATALOG = await r.json();
  } catch (_) { /* pictures are optional */ }
  window.addEventListener("hashchange", render);
  render();
}

start();
