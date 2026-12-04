// view.utils.Announce over lib.News: the maintenance ticker. TitleView.show builds a LobbyView every time the title
// shows, and its constructor runs Announce.init, so each title show starts one more announcer; the earlier ones keep
// their timers running.
//
// Every 10 minutes News reloads /public/news.xml; each load dispatches ANNOUNCE_CHANGE, which sets the text and runs
// `update`. Nothing runs before the first reload. `update` compares the announce time with the clock and, from an
// hour before until 30 minutes after it, shows the ticker now and again after 10 min, 5 min, 1 min or 30 s (the
// show timer runs `update` again). The ticker is a 760 x 50 white band at half alpha over everything, the text
// scrolling from x 760 to minus its width at 80 px a second between 0.5 s fades.

const UPDATE_MS = 10 * 60 * 1000;
const WIDTH = 760;
const DAYS = ['(日)', '(一)', '(二)', '(三)', '(四)', '(五)', '(六)']; // TimeFormat._TRANS_DAYS, LOCALE_TCN
const JST_SHIFT_MS = -540 * 60 * 1000; // News: "UTCでオフセットつけて保存(9時間は固定)"

/** TimeFormat.transDateStr. */
export function announceDateText(date) {
  const minutes = date.getMinutes();
  return `${date.getMonth() + 1}/${date.getDate()}${DAYS[date.getDay()]} ${date.getHours()}:${minutes < 10 ? `0${minutes}` : minutes}`;
}

/** News.setData: E4X trims the elements; a_date is read as local time and shifted by the fixed -9 h. */
export function readAnnounce(xmlText) {
  const xml = new DOMParser().parseFromString(xmlText, 'application/xml');
  const text = name => (xml.documentElement?.getElementsByTagName(name)[0]?.textContent ?? '').trim();
  const date = new Date(text('a_date'));
  date.setTime(date.getTime() + JST_SHIFT_MS);
  return { text: text('annouce'), date, maintenance: text('mainte_date').split(':').map(value => Number.parseInt(value, 10) || 0) };
}

/** News.announceDate: on the maintenance weekday up to its hour, the maintenance time replaces an announce time
 *  that has passed or lies beyond it. */
export function announceTime(data, now = new Date()) {
  const [day, hour, minute] = data.maintenance;
  if (data.maintenance.length && now.getDay() === day && now.getHours() <= hour) {
    const maintenance = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute);
    maintenance.setTime(maintenance.getTime() + JST_SHIFT_MS);
    if (data.date.valueOf() < now.valueOf() || data.date.valueOf() > maintenance.valueOf()) return maintenance;
  }
  return data.date;
}

/** Announce.update: the show interval for the time left, or null to stop (NaN times stop too). */
export function announceInterval(remain) {
  if (remain > 60 * 60 * 1000) return null;
  if (remain > 30 * 60 * 1000) return 10 * 60 * 1000;
  if (remain > 15 * 60 * 1000) return 5 * 60 * 1000;
  if (remain > 5 * 60 * 1000) return 60 * 1000;
  if (remain > -30 * 60 * 1000) return 30 * 1000;
  return null;
}

export function startAnnounce(stage) {
  const band = document.createElement('div');
  band.className = 'source-announce';
  band.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  band.append(label);
  let data = null;
  let showTimer;
  let playing = null;

  function setText() {
    if (!data) return;
    // News.announceText: __TIME__ becomes the announce time in local wall-clock terms.
    const time = announceTime(data);
    const shown = new Date(time.getTime() - time.getTimezoneOffset() * 60 * 1000);
    label.textContent = data.text.replace('__TIME__', announceDateText(shown));
  }

  function update() {
    if (!data) return;
    const now = new Date();
    const remain = announceTime(data, now).valueOf() - (now.getTime() + now.getTimezoneOffset() * 60 * 1000);
    window.clearInterval(showTimer);
    const interval = announceInterval(remain);
    if (interval === null) return;
    showTimer = window.setInterval(update, interval);
    show();
  }

  function show() {
    if (!label.textContent || playing) return;
    stage.append(band);
    const width = label.offsetWidth + 30;
    const fade = { duration: 500, easing: 'cubic-bezier(.47, 0, .745, .715)', fill: 'forwards' };
    const run = async () => {
      await band.animate({ opacity: [0, 1] }, fade).finished;
      await label.animate({ translate: [`${WIDTH}px 0`, `${-width}px 0`] }, { duration: width / 80 * 1000, fill: 'forwards' }).finished;
      await band.animate({ opacity: [1, 0] }, fade).finished;
    };
    playing = run().catch(() => {}).finally(() => { band.remove(); playing = null; });
  }

  async function reload() {
    try {
      const response = await fetch('/public/news.xml', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (!response.ok) return;
      data = readAnnounce(await response.text());
    } catch {
      return;
    }
    setText();
    update();
  }

  window.setInterval(reload, UPDATE_MS);
}
