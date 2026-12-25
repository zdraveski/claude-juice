// Pace rules: is a limit fine, going fast, or about to run out (spec 6.2), with optional alert sensitivity and rolling burst detection.
// Whole percents, with 100 reserved for genuinely used up (99.6% rounds to 99, matching data.js).
const clampPct = (v) => (Number.isFinite(v) ? (v >= 100 ? 100 : Math.min(99, Math.round(Math.max(0, v)))) : 0);
const TOLERANCE = 60000;
const BURST_MIN_SPAN_MS = 10 * 60000;
const BURST_MIN_DELTA = 5;

export const ALERT_PRESETS = Object.freeze({
  default: Object.freeze({ memWarn: 70, memCrit: 85, warnProj: 85, critUsed: 90, critPaceFloor: 50 }),
  early: Object.freeze({ memWarn: 55, memCrit: 75, warnProj: 75, critUsed: 80, critPaceFloor: 40 }),
  late: Object.freeze({ memWarn: 80, memCrit: 92, warnProj: 92, critUsed: 95, critPaceFloor: 65 }),
});
const presetOf = (alerts) => (Object.hasOwn(ALERT_PRESETS, alerts) ? ALERT_PRESETS[alerts] : ALERT_PRESETS.default);

export function assess(limit, now, alerts = 'default') {
  const th = presetOf(alerts);
  const used = clampPct(limit.used);
  const resetsMs = limit.resetsAt?.getTime?.();
  const resetsAt = Number.isFinite(resetsMs) ? limit.resetsAt : null;
  const out = { ...limit, used, resetsAt };
  const nowMs = now?.getTime?.();
  const secsLeft = resetsAt && Number.isFinite(nowMs) ? (resetsMs - nowMs) / 1000 : null;
  if (secsLeft !== null && secsLeft <= 0) {
    return { ...out, used: 0, resetsAt: null, usedUsd: undefined, level: 'ok' };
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
    if (elapsed >= 60 && (elapsed >= Math.min(win * 0.1, 3 * 3600) || used >= th.critPaceFloor)) {
      out.projected = projected = (used / elapsed) * win;
      if (used > 0) out.paceMultiplier = (used / 100) / (elapsed / win);
    }
  }
  // Rolling recent-burn burst check: catches sudden spikes after days idle (same window, >=10 min active span, >=5% delta, no drop, recent activity).
  let burstOutAtMs = null, burstRunsOutEarly = false;
  if (used >= 20 && used < 100 && resetsAt && Number.isFinite(nowMs) && secsLeft > 60 && Array.isArray(limit.history) && limit.history.length >= 2) {
    const maxSpanMs = win && win <= 18000 ? 2 * 3600e3 : 24 * 3600e3;
    const same = limit.history.filter((e) => Array.isArray(e) && Number.isFinite(e[0]) && Number.isFinite(e[1]) && Number.isFinite(e[2])
      && Math.abs(e[2] - resetsMs) <= TOLERANCE && e[0] <= nowMs && nowMs - e[0] <= maxSpanMs);
    if (same.length >= 2) {
      let segStart = 0;
      for (let i = 1; i < same.length; i++) if (same[i][1] < same[i - 1][1]) segStart = i;
      const tail = same.slice(segStart);
      const newest = tail.at(-1);
      if (used >= newest[1] && nowMs - newest[0] <= 30 * 60000) {
        const endMs = used > newest[1] ? nowMs : newest[0];
        let ratePerSec = 0;
        for (const pt of tail) {
          const spanMs = endMs - pt[0];
          const deltaUsed = used - pt[1];
          if (spanMs >= BURST_MIN_SPAN_MS && deltaUsed >= BURST_MIN_DELTA) {
            const rate = deltaUsed / (spanMs / 1000);
            if (rate > ratePerSec) ratePerSec = rate;
          }
        }
        if (ratePerSec > 0) {
          const burstProj = used + ratePerSec * secsLeft;
          if (burstProj >= 100) {
            const est = nowMs + ((100 - used) / ratePerSec) * 1000;
            if (resetsMs - est >= 60000) {
              burstOutAtMs = est;
              burstRunsOutEarly = true;
              out.burst = true;
              out.burstRatePerHr = ratePerSec * 3600;
              out.projected = Math.max(out.projected ?? projected, burstProj);
            }
          }
        }
      }
    }
  }
  // Amber and red say when a limit runs out, and pace alone only reaches red once past the floor AND it runs out
  // at least a minute before the reset (matching the 60 s reset-time tolerance so even-pace jitter never flickers red).
  const outAtMs = used > 0 && used < 100 && win && resetsAt && Number.isFinite(nowMs) && elapsed >= 60
    ? nowMs + ((100 - used) / used) * elapsed * 1000 : null;
  const runsOutEarly = projected > 100 && outAtMs !== null && resetsMs - outAtMs >= 60000;
  const effectiveOutMs = runsOutEarly && burstRunsOutEarly ? Math.min(outAtMs, burstOutAtMs)
    : runsOutEarly ? outAtMs : burstRunsOutEarly ? burstOutAtMs : null;
  const anyRunsOutEarly = runsOutEarly || burstRunsOutEarly;
  out.level = used >= th.critUsed || (used >= th.critPaceFloor && anyRunsOutEarly) ? 'crit'
    : projected >= th.warnProj || burstRunsOutEarly ? 'warn' : 'ok';
  // Amber is under the crit floor, so linear run-out waits for a full tenth of the window; burst already waited >=10m.
  if (effectiveOutMs !== null && (out.level === 'crit' || burstRunsOutEarly || (win && elapsed >= win * 0.1))) {
    out.outAt = new Date(effectiveOutMs);
  }
  return out;
}

export const memLevel = (used, alerts = 'default') => {
  const th = presetOf(alerts);
  return !Number.isFinite(used) ? 'ok' : used >= th.memCrit ? 'crit' : used >= th.memWarn ? 'warn' : 'ok';
};
