// lib.News over XMLData, one per page. The class is first touched by the NoticePanel of the first LobbyView, which
// TitleView.show builds, so news.xml is read once when the title first shows; after that only the Announce timers read
// it again (every 10 minutes each). Each read sends ANNOUNCE_CHANGE to every announcer, and NEWS_CHANGE only when the
// <news> text differs from the last read. Every NoticePanel (one per LobbyView, one per RaidView) listens for
// NEWS_CHANGE until it hears it once, and then adds one TYPE_UPDATE_NEWS notice to the static LobbyNotice list, which
// is never cleared on logout. So the update news shows once per page, and again only when news.xml changes.

const announcers = new Set();
const watchers = new Set();
const pending = [];
let started = false;
let listeners = 0;
let newsText = '';
let announce = null;
let reads = 0;

/** `new XML(data)`: a document that does not parse throws before setData, so nothing changes. */
function parseXml(xmlText) {
  const xml = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (xml.getElementsByTagName('parsererror').length) return null;
  return xml;
}

export async function reloadNews() {
  let text;
  try {
    // XMLData.update appends "?" and a random number, so no cached copy is read.
    const response = await fetch(`/public/news.xml?${Math.floor(Math.random() * 100)}`, {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    // URLLoader raises IO_ERROR for a failed status, which XMLData only logs.
    if (!response.ok) return;
    text = await response.text();
  } catch {
    return;
  }
  const xml = parseXml(text);
  if (!xml) return;
  const old = newsText;
  // E4X `xml.news` as a String: the element's text, trimmed (XML.ignoreWhitespace).
  newsText = (xml.documentElement?.getElementsByTagName('news')[0]?.textContent ?? '').trim();
  announce = text;
  reads += 1;
  if (old !== newsText) {
    // NoticePanel.setUpdateMessageHandler: each listening panel queues the news once and stops listening.
    for (; listeners > 0; listeners -= 1) pending.push(text);
    for (const watch of watchers) watch();
  }
  for (const announcer of announcers) announcer();
}

/** A NoticePanel was built (LobbyView on each title show, RaidView on each Raid entry). The first one reads news.xml. */
export function listenNewsChange() {
  listeners += 1;
  if (!started) {
    started = true;
    void reloadNews();
  }
}

/** An Announce instance: called with the news.xml text and the read's number after every read. */
export function addAnnouncer(onRead) {
  announcers.add(() => onRead(announce, reads));
}

export function hasPendingNews() {
  return pending.length > 0;
}

export function currentNews() {
  return announce;
}

/** LobbyNotice.getNotice for a TYPE_UPDATE_NEWS entry: the news.xml text it was queued with. */
export function takePendingNews() {
  return pending.shift();
}

export function watchPendingNews(onChange, signal) {
  watchers.add(onChange);
  signal.addEventListener('abort', () => watchers.delete(onChange), { once: true });
}
