// Pace rules: is a limit fine, going fast, or about to run out (spec 6.2).
// Whole percents, with 100 reserved for genuinely used up (99.6% rounds to 99, matching data.js).
const clampPct = (v) => (Number.isFinite(v) ? (v >= 100 ? 100 : Math.min(99, Math.round(Math.max(0, v)))) : 0);

export function assess(limit, now) {
  const used = clampPct(limit.used);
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
    // then it is real (84% used 24 minutes in is not "plenty left"). Wait at least 60 s so server reset-time
    // rounding jitter at the very start of a window cannot invent an absurd burn rate.
    // The grace is at most 3 hours: a tenth of a week (17 hours) would show a fast drain as "plenty left".
    if (elapsed >= 60 && (elapsed >= Math.min(win * 0.1, 3 * 3600) || used >= 50)) out.projected = projected = (used / elapsed) * win;
  }
  // Amber and red say when a limit runs out, and pace alone only reaches red once half is gone AND it runs out
  // at least a minute before the reset (matching the 60 s reset-time tolerance so even-pace jitter never flickers red).
  const outAtMs = used > 0 && used < 100 && win && resetsAt && Number.isFinite(nowMs) && elapsed >= 60
    ? nowMs + ((100 - used) / used) * elapsed * 1000 : null;
  const runsOutEarly = projected > 100 && outAtMs !== null && resetsMs - outAtMs >= 60000;
  out.level = used >= 90 || (used >= 50 && runsOutEarly) ? 'crit' : projected >= 85 ? 'warn' : 'ok';
  // Amber is under half used, so its run-out guess waits for a full tenth of the window, not the 3-hour cap above.
  if (runsOutEarly && (out.level === 'crit' || elapsed >= win * 0.1)) out.outAt = new Date(outAtMs);
  return out;
}

export const memLevel = (used) => (!Number.isFinite(used) ? 'ok' : used >= 85 ? 'crit' : used >= 70 ? 'warn' : 'ok');
