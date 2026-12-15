import { useEffect, useState } from 'react';

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

const DISMISS_KEY = 'tagin:pwa-install-dismissed-at';
const LEGACY_DISMISS_KEY = 'tagin:pwa-install-dismissed';
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

function isAppInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
}

export function PwaInstallButton() {
  const [installed, setInstalled] = useState(isAppInstalled);
  useEffect(() => {
    const onInstalled = () => setInstalled(true);
    window.addEventListener('appinstalled', onInstalled);
    return () => window.removeEventListener('appinstalled', onInstalled);
  }, []);
  if (installed) return null;
  return <button className="install-app-button" type="button" onClick={() => window.dispatchEvent(new Event('tagin:open-install'))}>Install TagIn</button>;
}

export function PwaInstallPrompt() {
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [forceVisible, setForceVisible] = useState(false);
  const [snoozed, setSnoozed] = useState(() => {
    try {
      localStorage.removeItem(LEGACY_DISMISS_KEY);
      const dismissedAt = Number(localStorage.getItem(DISMISS_KEY) || 0);
      return dismissedAt > 0 && Date.now() - dismissedAt < SNOOZE_MS;
    } catch { return false; }
  });
  const [installed, setInstalled] = useState(isAppInstalled);

  async function installOrExplain() {
    if (!installEvent) { setShowHelp(true); return; }
    try {
      await installEvent.prompt();
      const choice = await installEvent.userChoice;
      setInstallEvent(null);
      if (choice.outcome === 'accepted') {
        setInstalled(true);
        setShowHelp(false);
        setForceVisible(false);
      } else setShowHelp(true);
    } catch {
      setInstallEvent(null);
      setShowHelp(true);
    }
  }

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallEvent(null);
      setShowHelp(false);
      setForceVisible(false);
    };
    const onOpenInstall = () => {
      setForceVisible(true);
      void installOrExplain();
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    window.addEventListener('tagin:open-install', onOpenInstall);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
      window.removeEventListener('tagin:open-install', onOpenInstall);
    };
  }, [installEvent]);

  useEffect(() => {
    if (!snoozed) return;
    let remaining = SNOOZE_MS;
    try {
      const dismissedAt = Number(localStorage.getItem(DISMISS_KEY) || 0);
      remaining = Math.max(0, SNOOZE_MS - (Date.now() - dismissedAt));
    } catch { remaining = 0; }
    if (remaining <= 0) { setSnoozed(false); return; }
    const timeout = window.setTimeout(() => setSnoozed(false), remaining);
    return () => window.clearTimeout(timeout);
  }, [snoozed]);

  function dismiss() {
    setSnoozed(true);
    setForceVisible(false);
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* Optional preference only. */ }
  }

  if (installed || (snoozed && !forceVisible)) return null;
  return (
    <aside className="tagin-install-banner" aria-label="Install TagIn">
      <div className="tagin-install-copy">
        <strong>Use TagIn like an app</strong>
        <span>Add TagIn to your phone's home screen for quick access.</span>
        {showHelp && <p className="tagin-install-help">
          {/iphone|ipad|ipod/i.test(navigator.userAgent)
            ? 'On your iPhone or iPad, tap Share in Safari, then choose “Add to Home Screen”.'
            : 'Open your browser menu (⋮ on Android Chrome), then choose “Install app” or “Add to Home screen”.'}
        </p>}
      </div>
      <div className="tagin-install-actions">
        <button type="button" onClick={() => void installOrExplain()}>{installEvent ? 'Install' : showHelp ? 'Hide steps' : 'How to install'}</button>
        <button type="button" className="tagin-install-dismiss" onClick={dismiss} aria-label="Dismiss install reminder">×</button>
      </div>
    </aside>
  );
}
