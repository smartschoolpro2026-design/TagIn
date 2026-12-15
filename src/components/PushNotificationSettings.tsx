import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Props = { client: SupabaseClient; userId: string };

function decodeApplicationServerKey(value: string): Uint8Array {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

export function PushNotificationSettings({ client, userId }: Props) {
  const [publicKey, setPublicKey] = useState('');
  const [supported, setSupported] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Checking notification support…');

  useEffect(() => {
    let alive = true;
    async function prepare() {
      const canPush = 'serviceWorker' in navigator &&
        'PushManager' in window && 'Notification' in window &&
        window.isSecureContext;
      if (!canPush) {
        if (alive) {
          setSupported(false);
          setMessage('Push alerts are not supported by this browser. You can still view updates inside TagIn.');
        }
        return;
      }

      try {
        const { data, error } = await client.functions.invoke('send-push-notification', { method: 'GET' });
        if (error || typeof data?.publicKey !== 'string') {
          throw error ?? new Error('Push alerts are not ready yet.');
        }
        const registration = await navigator.serviceWorker.ready;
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
          setMessage(saved
            ? 'Push alerts are enabled on this device.'
            : Notification.permission === 'denied'
              ? 'Notifications are blocked in your browser settings.'
              : 'Turn on alerts to receive school arrival and departure updates.');
        }
      } catch {
        if (alive) setMessage('Push alerts are not ready yet. Your in-app family updates will continue to work.');
      }
    }
    void prepare();
    return () => { alive = false; };
  }, [client, userId]);

  async function enable() {
    if (busy || !publicKey) return;
    setBusy(true);
    setMessage('');
    try {
      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
      if (permission !== 'granted') {
        setMessage(permission === 'denied'
          ? 'Notifications are blocked. Allow them in your browser or phone site settings, then try again.'
          : 'Notification permission was not granted.');
        return;
      }

      const registration = await navigator.serviceWorker.ready;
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
      setMessage('Push alerts are now enabled on this device.');
    } catch (error) {
      setMessage(error instanceof Error
        ? 'Could not enable push alerts: ' + error.message
        : 'Could not enable push alerts. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const registration = await navigator.serviceWorker.ready;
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
    <section className="parent-panel" style={{ margin: '18px 0', padding: 18 }}>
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
      {supported && publicKey && (
        <button
          type="button"
          className="parent-pickup-submit"
          onClick={() => void (enabled ? disable() : enable())}
          disabled={busy}
        >
          {busy ? 'Please wait…' : enabled ? 'Turn off alerts on this device' : 'Turn on push notifications'}
        </button>
      )}
    </section>
  );
}
