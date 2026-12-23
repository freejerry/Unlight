const second = 1000;

function formatClock(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const pad = value => String(value).padStart(2, '0');
  return `${hours ? pad(hours) + ':' : ''}${pad(minutes)}:${pad(seconds % 60)}`;
}

function formatRemaining(seconds) {
  if (!seconds) return ['full', '現在的AP是最大值。'];
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const hourLabel = seconds >= 3600 ? `${hours}小時` : '';
  const minuteLabel = seconds >= 60 ? `${minutes}分鐘` : '';
  return [hourLabel ? 'hours' : minuteLabel ? 'minutes' : 'seconds',
    `到下一次回復還剩${hourLabel}${minuteLabel}${seconds % 60}秒。`];
}

export function mountLobbyApTooltip(view, {
  session, signal, gauge = view.querySelector('#lobby-ap-gauge'), tooltip = view.querySelector('#lobby-ap-tooltip'),
  canShow = () => true, touchToggle = false,
}) {
  // AvatarView can be mounted in a template before its elements are adopted by the live document.
  const owner = view.ownerDocument.defaultView ? view.ownerDocument : document;
  let snapshot = session.initialData.avatar;
  let hovering = false;
  let touched = false;
  let timer;
  let refreshedAt;

  function updateVisibility() {
    tooltip.dataset.visible = String(!!tooltip.textContent && canShow() && (hovering || touched || gauge.matches(':focus-visible')));
  }

  function tick() {
    clearTimeout(timer);
    if (signal.aborted) return;
    const { energy, energyMax, energyReceivedAt, energyRemainingSeconds } = snapshot;
    const validEnergy = Number.isSafeInteger(energy) && energy >= 0 && Number.isSafeInteger(energyMax) && energyMax > 0;
    const full = validEnergy && energy >= energyMax;
    const clock = validEnergy && !full && Number.isFinite(energyReceivedAt) &&
      Number.isSafeInteger(energyRemainingSeconds) && energyRemainingSeconds >= 0;
    const elapsed = clock ? Math.max(0, performance.now() - energyReceivedAt) : 0;
    const remaining = clock ? Math.max(0, energyRemainingSeconds - Math.floor(elapsed / second)) : 0;
    let [kind, caption] = full ? formatRemaining(0) : clock
      ? remaining > 0 ? formatRemaining(remaining) : ['seconds', '等待AP回復確認。']
      : ['', ''];
    if (touchToggle && validEnergy) {
      if (full) caption = 'AP 已達上限。';
      else if (clock && remaining > 0) caption = `下次 AP 回復倒數 ${formatClock(remaining)}。`;
      else if (clock) caption = '等待 AP 回復確認。';
      else { kind = 'seconds'; caption = 'AP 回復時間暫未取得。'; }
    }
    if (tooltip.textContent !== caption) {
      tooltip.textContent = caption;
      tooltip.dataset.kind = kind;
    }
    gauge.setAttribute('aria-label', validEnergy ? `AP ${energy}/${energyMax}` : 'AP');
    updateVisibility();

    // SC17 truncates the server's fractional seconds. Wait through that last second before checking.
    if (clock && refreshedAt !== energyReceivedAt && elapsed >= (energyRemainingSeconds + 1) * second && session.refreshLobbyAvatar?.()) {
      refreshedAt = energyReceivedAt;
    }
    if (clock && refreshedAt !== energyReceivedAt) timer = setTimeout(tick, second - elapsed % second);
  }

  // Flash rolls over only when the mouse itself moves. A browser also reports an enter when the gauge comes back
  // under a resting pointer (a drawer closing over it), at the position it already knew.
  let rest;
  const enter = event => {
    if (touchToggle && event.pointerType === 'touch') return;
    const moved = !rest || rest.x !== event.clientX || rest.y !== event.clientY;
    if (event.type === 'pointermove') rest = { x: event.clientX, y: event.clientY };
    if (hovering || !moved || !gauge.contains(event.target)) return;
    hovering = true;
    updateVisibility();
  };
  gauge.addEventListener('pointerenter', enter, { signal });
  owner.addEventListener('pointermove', enter, { signal, capture: true });
  gauge.addEventListener('pointerleave', () => { hovering = false; updateVisibility(); }, { signal });
  gauge.addEventListener('focus', updateVisibility, { signal });
  gauge.addEventListener('blur', updateVisibility, { signal });
  if (touchToggle) {
    owner.addEventListener('pointerdown', event => {
      if (event.pointerType === 'touch') touched = gauge.contains(event.target) && !touched;
      else if (!gauge.contains(event.target)) touched = false;
      updateVisibility();
    }, { signal, capture: true });
  }
  owner.addEventListener('visibilitychange', tick, { signal });
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  session.subscribeAvatar?.(avatar => {
    snapshot = avatar;
    tick();
  }, { signal });
  tick();

  return () => {
    hovering = false;
    touched = false;
    tooltip.dataset.visible = 'false';
  };
}
