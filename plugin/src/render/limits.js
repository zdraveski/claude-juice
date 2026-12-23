// Pace rules: is a limit fine, going fast, or about to run out (spec 6.2).
export function assess(limit, now) {
  const used = Number.isFinite(limit.used) ? Math.min(100, Math.max(0, Math.round(limit.used))) : 0;
  const resetsMs = limit.resetsAt?.getTime?.();
  const resetsAt = Number.isFinite(resetsMs) ? limit.resetsAt : null;
  const out = { ...limit, used, resetsAt };
  const nowMs = now?.getTime?.();
  const secsLeft = resetsAt && Number.isFinite(nowMs) ? (resetsMs - nowMs) / 1000 : null;
  if (secsLeft !== null && secsLeft <= 0) {
    return { ...out, used: 0, resetsAt: null, level: 'ok' };
  }
  const win = Number.isFinite(limit.windowSec) && limit.windowSec > 0 ? limit.windowSec : null;
  let projected = used, elapsed = 0;
  if (win && secsLeft !== null) {
    elapsed = win - secsLeft;
    out.elapsed = Math.min(1, Math.max(0, elapsed / win)); // where an even pace would have the fill by now
    // Early pace is noisy, so it is ignored in the first tenth of a window, unless half is already gone:
    // then it is real (84% used 24 minutes in is not "plenty left").
    // The grace is at most 3 hours: a tenth of a week (17 hours) would show a fast drain as "plenty left".
    if (elapsed > 0 && (elapsed >= Math.min(win * 0.1, 3 * 3600) || used >= 50)) out.projected = projected = (used / elapsed) * win;
  }
  // Pace alone only reaches red once half is gone, and only when it runs out before the reset, not at it.
  out.level = used >= 90 || (used >= 50 && projected > 100) ? 'crit' : projected >= 85 ? 'warn' : 'ok';
  // Amber and red say when it runs out, but only when that is clearly before the reset. Amber is under half used,
  // so its guess rests on little: it waits for a full tenth of the window, not the 3-hour cap above.
  if (used > 0 && win && resetsAt && Number.isFinite(nowMs)) {
    const outAt = nowMs + ((100 - used) / used) * elapsed * 1000;
    if ((out.level === 'crit' || elapsed >= win * 0.1) && projected > 100 && used < 100 && resetsMs - outAt >= 60000) out.outAt = new Date(outAt);
  }
  return out;
}

export const memLevel = (used) => (!Number.isFinite(used) ? 'ok' : used >= 85 ? 'crit' : used >= 70 ? 'warn' : 'ok');
