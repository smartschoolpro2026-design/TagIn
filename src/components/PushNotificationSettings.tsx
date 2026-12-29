import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Props = { client: SupabaseClient; userId: string };

function decodeApplicationServerKey(value: string): Uint8Array {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function browserPermissionHelp() {
  const isAndroid = /android/i.test(navigator.userAgent);
  const isAppleMobile = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (isAndroid) {
    return 'Open TagIn directly in Chrome, tap the site controls beside the address, choose Permissions or Site settings, set Notifications to Allow, then return here and check again. If TagIn opened inside another app, use its menu to open the page in Chrome.';
  }
  if (isAppleMobile) {
    return 'Open TagIn in Safari and check the website notification settings. On iPhone or iPad, web push is available only for a website added to the Home Screen; open the installed TagIn app and try again.';
  }
  return 'Open TagIn in a supported browser, then use the site settings beside the address to allow notifications. If this page is inside another app, open it in your regular browser.';
}

async function readyServiceWorker() {
  await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  return navigator.serviceWorker.ready;
}

export function PushNotificationSettings({ client, userId }: Props) {
  const [publicKey, setPublicKey] = useState('');
  const [supported, setSupported] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [message, setMessage] = useState('Checking notification support…');
  const [checkVersion, setCheckVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    const canPush = 'serviceWorker' in navigator &&
      'PushManager' in window && 'Notification' in window &&
      window.isSecureContext;

    const refreshPermission = () => {
      if (typeof Notification !== 'undefined' && alive) {
        setPermissionDenied(Notification.permission === 'denied');
      }
    };

    if (!canPush) {
      setSupported(false);
      setMessage(!window.isSecureContext
        ? 'Notifications require the secure HTTPS TagIn address.'
        : 'This browser does not support web push. Open TagIn in Chrome or another supported browser.');
      return () => { alive = false; };
    }

    refreshPermission();
    window.addEventListener('focus', refreshPermission);
    document.addEventListener('visibilitychange', refreshPermission);

    async function prepare() {
      try {
        const { data, error } = await client.functions.invoke('send-push-notification', { method: 'GET' });
        if (error || typeof data?.publicKey !== 'string') {
          throw error ?? new Error('The push service did not return its public key.');
        }
        const registration = await readyServiceWorker();
        const subscription = await registration.pushManager.getSubscription();
        let saved = false;
        if (subscription) {
          const { data: rows, error: rowsError } = await client
            .from('push_subscriptions')
            .select('endpoint')
            .eq('user_id', userId)
            .eq('endpoint', subscription.endpoint)
            .limit(1);
          if (rowsError) throw rowsError;
          saved = (rows ?? []).length > 0;
        }
        if (alive) {
          setPublicKey(data.publicKey);
          setEnabled(saved);
          setPermissionDenied(Notification.permission === 'denied');
          setMessage(saved
            ? 'Push alerts are enabled on this device.'
            : Notification.permission === 'denied'
              ? 'Your browser has blocked notifications for TagIn. Follow the steps below, then check again.'
              : 'Turn on alerts to receive school arrival and departure updates.');
        }
      } catch (error) {
        if (alive) {
          setMessage(error instanceof Error
            ? 'TagIn could not prepare browser notifications: ' + error.message
            : 'TagIn could not prepare browser notifications. Please refresh and try again.');
        }
      }
    }
    void prepare();
    return () => {
      alive = false;
      window.removeEventListener('focus', refreshPermission);
      document.removeEventListener('visibilitychange', refreshPermission);
    };
  }, [client, userId, checkVersion]);

  async function enable() {
    if (busy || !publicKey) return;
    setBusy(true);
    setMessage('');
    try {
      if (Notification.permission === 'denied') {
        setPermissionDenied(true);
        setMessage('Your browser has blocked notifications for TagIn. Follow the browser steps below, then check again.');
        return;
      }

      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
      setPermissionDenied(permission === 'denied');
      if (permission !== 'granted') {
        setMessage(permission === 'denied'
          ? 'Your browser has blocked notifications for TagIn. Follow the browser steps below, then check again.'
          : 'Notification permission was not granted. Tap Turn on push notifications and choose Allow.');
        return;
      }

      const registration = await readyServiceWorker();
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeApplicationServerKey(publicKey) as unknown as BufferSource,
        });
      }

      const { error } = await client.from('push_subscriptions').upsert({
        user_id: userId,
        endpoint: subscription.endpoint,
        subscription: subscription.toJSON(),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'endpoint' });
      if (error) throw error;
      setEnabled(true);
      setPermissionDenied(false);
      setMessage('Push alerts are now enabled on this device.');
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      const detail = error instanceof Error ? error.message : '';
      if (name === 'NotAllowedError') {
        setPermissionDenied(true);
        setMessage('The browser refused the notification request. Allow notifications for TagIn in your browser site settings, then check again.');
      } else if (name === 'AbortError') {
        setMessage('The browser push service did not respond. Check your internet connection and try again in Chrome.');
      } else if (name === 'InvalidStateError') {
        setMessage('The notification service is not ready yet. Refresh TagIn, wait a moment, and try again.');
      } else {
        setMessage('Could not enable push alerts' + (detail ? ': ' + detail : '. Please try again.'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const registration = await readyServiceWorker();
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        const { error } = await client.from('push_subscriptions')
          .delete()
          .eq('user_id', userId)
          .eq('endpoint', subscription.endpoint);
        if (error) throw error;
        await subscription.unsubscribe();
      }
      setEnabled(false);
      setMessage('Push alerts have been turned off on this device.');
    } catch (error) {
      setMessage(error instanceof Error
        ? 'Could not turn off push alerts: ' + error.message
        : 'Could not turn off push alerts. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="parent-panel push-notification-panel" style={{ margin: '18px 0', padding: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
        <span aria-hidden="true" style={{ fontSize: 22 }}>🔔</span>
        <div>
          <strong>School notifications on this device</strong>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Get an alert when your child arrives at or leaves school, even when TagIn is closed.
          </p>
        </div>
      </div>
      <p role="status" aria-live="polite" className="muted" style={{ margin: '10px 0' }}>{message}</p>
      {permissionDenied && (
        <div className="push-browser-help">
          <strong>Allow notifications in your browser</strong>
          <p>{browserPermissionHelp()}</p>
          <button type="button" className="secondary-button" onClick={() => setCheckVersion(value => value + 1)}>
            I’ve allowed notifications — check again
          </button>
        </div>
      )}
      {supported && publicKey && (
        <button
          type="button"
          className="parent-pickup-submit"
          onClick={() => void (enabled ? disable() : enable())}
          disabled={busy || (permissionDenied && !enabled)}
        >
          {busy ? 'Please wait…' : enabled ? 'Turn off alerts on this device' : 'Turn on push notifications'}
        </button>
      )}
    </section>
  );
}
