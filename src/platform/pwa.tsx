/// <reference types="vite-plugin-pwa/client" />
import { useEffect, useState } from 'react';

/*
 * Web (PWA) version: installable from Safari/Chrome, works offline via a service worker.
 * Only used when the app runs in a normal browser from an https (or localhost) address —
 * never inside the Windows app (file://) or the Android app (its own WebView + bridge).
 */
export const isBrowserApp = () =>
  typeof window !== 'undefined' && !window.progressLogsDesktop && !window.AndroidBridge
  && 'serviceWorker' in navigator
  && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')
  && location.hostname !== 'progresslogs.local';

export const isStandalone = () =>
  typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);

export const isIos = () => typeof navigator !== 'undefined'
  && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

let updateSW: ((reload?: boolean) => Promise<void>) | null = null;
const listeners = new Set<(v: boolean) => void>();
let needRefresh = false;

/** Register the service worker once (call at start-up). */
export async function startPwa() {
  if (!isBrowserApp() || updateSW) return;
  const { registerSW } = await import('virtual:pwa-register');
  updateSW = registerSW({
    onNeedRefresh() { needRefresh = true; listeners.forEach((l) => l(true)); },
    onRegisteredSW(_url, reg) {
      // Check for a new version every hour while the app is open, and whenever it comes back to the front.
      if (!reg) return;
      setInterval(() => void reg.update(), 3600 * 1000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void reg.update(); });
    },
  });
}

/** "Update available — Reload" banner. Reloading is only done when the user taps it, so nothing being typed is lost. */
export function UpdateBanner() {
  const [show, setShow] = useState(needRefresh);
  useEffect(() => { listeners.add(setShow); return () => { listeners.delete(setShow); }; }, []);
  if (!show) return null;
  return (
    <div className="pwa-banner" role="status">
      <span>A new version of Progress Logs is ready.</span>
      <button type="button" className="btn btn-save btn-sm" onClick={() => void updateSW?.(true)}>Reload</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShow(false)}>Later</button>
    </div>
  );
}

const HINT_KEY = 'pl:iosInstallHintDismissed';

/** On iPhone/iPad Safari (not yet installed): how to add the app to the Home Screen. */
export function InstallHint() {
  const [show, setShow] = useState(() => {
    try { return isBrowserApp() && isIos() && !isStandalone() && !localStorage.getItem(HINT_KEY); } catch { return false; }
  });
  if (!show) return null;
  return (
    <div className="pwa-banner pwa-install" role="note">
      <span>
        <b>Install Progress Logs:</b> tap the Share button <span aria-hidden="true">⎙</span> in Safari, then <b>Add to Home Screen</b>.
        Open it from the Home Screen icon so your data stays with the app and it works offline.
      </span>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => { try { localStorage.setItem(HINT_KEY, '1'); } catch { /* ignore */ } setShow(false); }}>Got it</button>
    </div>
  );
}
