// Proactive edge-triggered threshold alerts: fires ONCE when a limit escalates (ok->warn, ok->crit, warn->crit)
// within a window, never spamming on repeated refreshes. Lazy-loaded only when notify !== 'off' or --notify is passed.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { readJson, writeJsonAtomic, withFileLock, HOT_WRITE } from './cache.js';
import { strip } from './render/ansi.js';

export const LEVEL_RANK = Object.freeze({ ok: 0, warn: 1, crit: 2 });
const TOLERANCE = 60000;
const STALE_MS = 14 * 86400e3;
const FALLBACK_WINDOW_MS = 6 * 3600e3;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

export function sanitizeAlertText(s) {
  return strip(String(s ?? ''))
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
    .replace(/["'`$\\<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

// Evaluates limit states against persisted alert edges in <config>/juice-cache/alerts.json.
// Returns only newly escalated transitions; silently clears/updates state on drops or resets.
export function evaluateAlerts(p, buckets, now = new Date()) {
  if (!p?.alertsFile || !Array.isArray(buckets) || !buckets.length) return [];
  const nowMs = now.getTime();
  const run = () => {
    const raw = readJson(p.alertsFile);
    const prevMap = isObj(raw?.buckets) ? raw.buckets : {};
    const nextMap = {};
    for (const [k, v] of Object.entries(prevMap)) {
      if (isObj(v) && Number.isFinite(v.at) && nowMs - v.at <= STALE_MS) nextMap[k] = v;
    }

    const transitions = [];
    let changed = Object.keys(nextMap).length !== Object.keys(prevMap).length;

    for (const b of buckets) {
      if (!b || typeof b.key !== 'string' || !b.key) continue;
      const level = Object.hasOwn(LEVEL_RANK, b.level) ? b.level : 'ok';
      const curRank = LEVEL_RANK[level];
      const resetsAtMs = Number.isFinite(b.resetsAtMs) && b.resetsAtMs > 0 ? b.resetsAtMs : null;
      const prev = nextMap[b.key];
      const sameWindow = !!prev && (
        (prev.resetsAtMs && resetsAtMs && Math.abs(prev.resetsAtMs - resetsAtMs) <= TOLERANCE)
        || (!prev.resetsAtMs && !resetsAtMs && Number.isFinite(prev.at) && nowMs - prev.at <= FALLBACK_WINDOW_MS)
      );
      const prevLevel = sameWindow && Object.hasOwn(LEVEL_RANK, prev.level) ? prev.level : 'ok';
      const prevRank = LEVEL_RANK[prevLevel];

      if (curRank > prevRank) {
        transitions.push({
          key: b.key,
          label: sanitizeAlertText(b.label || b.key),
          from: prevLevel,
          to: level,
          used: Number.isFinite(b.used) ? Math.round(b.used) : 0,
          note: sanitizeAlertText(b.note || ''),
        });
        nextMap[b.key] = { level, resetsAtMs, at: nowMs };
        changed = true;
      } else if (curRank === 0) {
        if (prev) { delete nextMap[b.key]; changed = true; }
      } else if (curRank < prevRank) {
        // De-escalated (e.g. alerts changed to relaxed or plan upgrade): track lower floor.
        nextMap[b.key] = { level, resetsAtMs, at: nowMs };
        changed = true;
      }
    }

    if (changed) {
      try { writeJsonAtomic(p.alertsFile, { version: 1, buckets: nextMap }, HOT_WRITE); } catch {}
    }
    return transitions;
  };

  try {
    return withFileLock(`${p.alertsFile}.lock`, run, { waitMs: 40, staleMs: 2000 });
  } catch {
    return [];
  }
}

export function formatAlertPayload(transitions) {
  const crit = transitions.some((t) => t.to === 'crit');
  const title = crit ? 'juice: limit critical (!!)' : 'juice: limit warning (!)';
  const body = transitions
    .map((t) => `${t.label} ${t.used}%${t.to === 'crit' ? '!!' : '!'}${t.note ? ` (${t.note})` : ''}`)
    .join(' · ');
  return {
    title: sanitizeAlertText(title),
    body: sanitizeAlertText(body),
    urgency: crit ? 'critical' : 'normal',
  };
}

// Built-in registered Windows PowerShell AppUserModelID: Windows 10/11 silently drops toasts with unregistered AUMIDs.
export const WIN_TOAST_AUMID = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

// Windows WinRT toast script reading title/body strictly from env vars and XML-escaping them (zero injection).
const WIN_TOAST_PS = [
  "$ErrorActionPreference='SilentlyContinue'",
  '$t=[System.Security.SecurityElement]::Escape($env:JUICE_NOTIFY_TITLE)',
  '$b=[System.Security.SecurityElement]::Escape($env:JUICE_NOTIFY_BODY)',
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
  '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
  '$xml.LoadXml("<toast><visual><binding template=`"ToastText02`"><text id=`"1`">$t</text><text id=`"2`">$b</text></binding></visual></toast>")',
  '$n = New-Object Windows.UI.Notifications.ToastNotification $xml',
  `$aumid = '${WIN_TOAST_AUMID}'`,
  '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid).Show($n)',
].join('; ');

export function sendNotifications(transitions, {
  mode = 'off',
  platform = process.platform,
  env = process.env,
  spawnImpl = spawn,
  writeBell = (s) => { try { process.stderr.write(s); } catch {} },
} = {}) {
  if (!Array.isArray(transitions) || !transitions.length || mode === 'off') return false;
  if (mode === 'bell') {
    writeBell('\x07');
    return true;
  }
  if (mode !== 'os') return false;

  const { title, body, urgency } = formatAlertPayload(transitions);
  let cmd, args, childEnv;
  if (platform === 'darwin') {
    cmd = 'osascript';
    args = ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title (item 2 of argv)', '-e', 'end run', '--', body, title];
  } else if (platform === 'win32') {
    const sysRoot = env?.SystemRoot || env?.SYSTEMROOT || 'C:\\Windows';
    cmd = join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    args = ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', WIN_TOAST_PS];
    childEnv = { ...env, JUICE_NOTIFY_TITLE: title, JUICE_NOTIFY_BODY: body };
  } else {
    cmd = 'notify-send';
    args = ['--app-name=juice', `--urgency=${urgency}`, '--', title, body];
  }
  try {
    const child = spawnImpl(cmd, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      ...(childEnv ? { env: childEnv } : {}),
    });
    child?.on?.('error', () => {});
    child?.unref?.();
    return true;
  } catch {
    return false;
  }
}

export function sendTestNotification(opts = {}) {
  return sendNotifications(
    [{ key: 'test', label: 'Test alert', from: 'ok', to: 'warn', used: 80, note: 'alerts working' }],
    opts,
  );
}
