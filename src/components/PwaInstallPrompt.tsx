import { useEffect, useState } from 'react';

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

export function PwaInstallPrompt() {
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem('tagin:pwa-install-dismissed') === '1'; }
    catch { return false; }
  });
  const [installed, setInstalled] = useState(() =>
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
  );

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallEvent(null);
      setShowHelp(false);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (installed || dismissed) return null;

  async function installOrExplain() {
    if (!installEvent) {
      setShowHelp(value => !value);
      return;
    }
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice.outcome === 'accepted') {
      setInstalled(true);
      setInstallEvent(null);
    } else {
      setInstallEvent(null);
      setShowHelp(true);
    }
  }

  function dismiss() {
    setDismissed(true);
    try { localStorage.setItem('tagin:pwa-install-dismissed', '1'); } catch { /* Optional preference only. */ }
  }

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
        <button type="button" onClick={() => void installOrExplain()}>
          {installEvent ? 'Install' : showHelp ? 'Hide steps' : 'How to install'}
        </button>
        <button type="button" className="tagin-install-dismiss" onClick={dismiss} aria-label="Dismiss install reminder">×</button>
      </div>
    </aside>
  );
}
