// TitleView.as schedules the fades on the application stage. The nested Ageha
// clip also uses the loaded stage's 24 FPS, rather than its standalone 12 FPS.
const SPEED = 1.7;
const STAGE_FPS = 24;
const LOGO_DURATION = 3500 / SPEED;
const GLOW_DELAY = 800 / SPEED;
const GLOW_DURATION = 2000 / SPEED;
const GLOW_PEAK_OPACITY = 0.7;
const GLOW_BREATH_PERIOD = 5600;
const GLOW_BREATH_DEPTH = 0.4;
const FIRST_MOTION_TICK = Math.floor(LOGO_DURATION * STAGE_FPS / 1000) + 1;
const MAX_PENDING_TICKS = 10 * STAGE_FPS;

export function createTitleMotion(frameCount) {
  let x = 513;
  let y = -200;
  let lastTick = FIRST_MOTION_TICK - 1;

  return function sample(elapsedMs, pointer, reducedMotion, { width = 760, left = 0 } = {}) {
    const tick = Math.floor(elapsedMs * STAGE_FPS / 1000);
    if (reducedMotion) {
      lastTick = Math.max(lastTick, tick);
      return { logoOpacity: 0.9, glowOpacity: GLOW_PEAK_OPACITY, butterfly: null };
    }

    // RequestAnimationFrame pauses in hidden tabs. Bound the pointer updates
    // after a long suspension because the intervening pointer positions are unavailable.
    const pending = Math.min(tick - lastTick, MAX_PENDING_TICKS);
    const flightPeriod = Math.max(45, width / 24) * STAGE_FPS;
    for (let step = 0; step < pending; step += 1) {
      const phase = (tick - pending + step - FIRST_MOTION_TICK) / flightPeriod * 2 * Math.PI;
      x = followPointer(x, pointer?.x ?? left + width * (0.5 + 0.47 * Math.sin(phase)));
      y = followPointer(y, pointer?.y ?? 340 - 270 * Math.cos(phase));
    }
    lastTick = Math.max(lastTick, tick);

    const glowElapsed = elapsedMs - GLOW_DELAY;
    const breathPhase = Math.max(0, glowElapsed - GLOW_DURATION) / GLOW_BREATH_PERIOD;
    const breath = 1 - GLOW_BREATH_DEPTH * Math.sin(Math.PI * breathPhase) ** 2;
    return {
      logoOpacity: 0.9 * easeOutSine(elapsedMs / LOGO_DURATION),
      glowOpacity: GLOW_PEAK_OPACITY * easeOutSine(glowElapsed / GLOW_DURATION) * breath,
      butterfly: frameCount > 0 ? { x, y, frame: tick % frameCount } : null,
    };
  };
}

function easeOutSine(progress) {
  return Math.sin(Math.max(0, Math.min(1, progress)) * Math.PI / 2);
}

function followPointer(position, target) {
  const threshold = target - 24 + Math.round(48 * Math.random());
  return position > threshold ? position - 5 : position + 3;
}
