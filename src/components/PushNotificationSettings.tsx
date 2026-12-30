import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Props = { client: SupabaseClient; userId: string };

function decodeApplicationServerKey(value: string): Uint8Array {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function isAppleMobileDevice() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isInstalledWebApp() {
  return window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function browserPermissionHelp() {
  const isAndroid = /android/i.test(navigator.userAgent);
  const isAppleMobile = isAppleMobileDevice();
  if (isAndroid) {
    return 'Android has two separate controls: phone app notifications and website notification permission. Open TagIn in Chrome, tap the icon beside the address, open Permissions or Site settings, set Notifications to Allow. If it is already blocked, open Chrome Settings → Site settings → All sites → tagin.smartschoolpro2026.workers.dev → Notifications → Allow. Then close and reopen the installed TagIn app and tap “I’ve allowed notifications — check again”. If TagIn opened inside another app, open it in Chrome first.';
  }
  if (isAppleMobile) {
    return 'On iPhone or iPad, web push requires iOS/iPadOS 16.4 or later. Open this school portal in Safari, tap Share, choose Add to Home Screen, then launch TagIn from its new Home Screen icon. Sign in again and turn on notifications from inside the installed TagIn app. A normal browser tab cannot subscribe to web push.';
  }
  return 'Open TagIn in a supported browser, then use the site settings beside the address to allow notifications. If this page is inside another app, open it in your regular browser.';
}

async function readyServiceWorker() {
  await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  return navigator.serviceWorker.ready;
}

async function readPushPermissionState(registration: ServiceWorkerRegistration): Promise<PermissionState> {
  // On installed Android PWAs, Notification.permission can lag behind the
  // Push API's permission state. Prefer the service worker's PushManager
  // permission check, falling back to the Notifications API when unavailable.
  const pushManager = registration.pushManager as PushManager & {
    permissionState?: (options?: PushSubscriptionOptionsInit) => Promise<PermissionState>;
  };
  if (typeof pushManager.permissionState === 'function') {
    try {
      const state = await pushManager.permissionState({ userVisibleOnly: true });
      if (state === 'granted') return 'granted';
      if (state === 'denied' && Notification.permission !== 'granted') return 'denied';
    } catch {
      // Older browsers do not implement PushManager.permissionState().
    }
  }
  return Notification.permission === 'granted'
    ? 'granted'
    : Notification.permission === 'denied' ? 'denied' : 'prompt';
}

export function PushNotificationSettings({ client, userId }: Props) {
  const isAppleMobile = isAppleMobileDevice();
  const isStandalone = isInstalledWebApp();
  const [publicKey, setPublicKey] = useState('');
  const [supported, setSupported] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(true);
  const statusCheckRef = useRef(0);
  const busyRef = useRef(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [message, setMessage] = useState('Checking notification support…');
  const [checkVersion, setCheckVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    const canPush = 'serviceWorker' in navigator &&
      'PushManager' in window && 'Notification' in window &&
      window.isSecureContext && (!isAppleMobile || isStandalone);

    const refreshPermission = () => {
      if (typeof Notification === 'undefined') return;
      void readyServiceWorker().then(async (registration) => {
        const permissionState = await readPushPermissionState(registration);
        if (alive) setPermissionDenied(permissionState === 'denied');
      }).catch(() => {
        if (alive) setPermissionDenied(Notification.permission === 'denied');
      });
    };

    // A push endpoint can expire after it was saved. The server removes a
    // rejected endpoint (for example FCM 404/410); re-check the exact local
    // endpoint whenever the user returns to TagIn so the UI does not keep
    // showing a stale "enabled" state.
    const recheckSubscription = async () => {
      if (!alive || !canPush || busyRef.current) return;
      const checkId = ++statusCheckRef.current;
      setCheckingStatus(true);
      try {
        const registration = await readyServiceWorker();
        const subscription = await registration.pushManager.getSubscription();
        if (!subscription) {
          if (alive && checkId === statusCheckRef.current) {
            setEnabled(false);
            setNeedsRefresh(false);
            setMessage(Notification.permission === 'granted'
              ? 'Browser permission is allowed, but this device is not connected to TagIn push alerts yet. Tap the button to reconnect.'
              : 'Turn on alerts to receive school arrival and departure updates.');
          }
          return;
        }

        const { data: rows, error } = await client
          .from('push_subscriptions')
          .select('endpoint')
          .eq('user_id', userId)
          .eq('endpoint', subscription.endpoint)
          .limit(1);
        if (error) throw error;
        const saved = (rows ?? []).length > 0;
        const permissionState = await readPushPermissionState(registration);
        if (alive && checkId === statusCheckRef.current) {
          const permissionGranted = permissionState === 'granted';
          const connected = saved && permissionGranted;
          setEnabled(connected);
          setNeedsRefresh(!saved);
          setPermissionDenied(permissionState === 'denied');
          setMessage(connected
            ? 'Push alerts are enabled on this device.'
            : saved && !permissionGranted
              ? 'TagIn has a saved push connection, but Android is not currently granting notification permission to this website. Your saved connection is being kept. Check the website permission once; TagIn will recognise it automatically when Android reports it as allowed.'
              : 'This device push connection has expired or is no longer registered. Refresh it to reconnect. Your browser permission does not need to be turned on again.');
        }
      } catch {
        if (alive && checkId === statusCheckRef.current) {
          setMessage('TagIn could not verify this device’s push connection. Your existing settings have not been changed.');
        }
      } finally {
        if (alive && checkId === statusCheckRef.current) setCheckingStatus(false);
      }
    };

    const handleFocus = () => {
      refreshPermission();
      void recheckSubscription();
    };
    const handleVisibilityChange = () => {
      refreshPermission();
      if (document.visibilityState === 'visible') void recheckSubscription();
    };

    if (!canPush) {
      setSupported(false);
      setMessage(!window.isSecureContext
        ? 'Notifications require the secure HTTPS TagIn address.'
        : isAppleMobile && !isStandalone
          ? 'On iPhone and iPad, install TagIn on your Home Screen and open it from there. Web push requires iOS/iPadOS 16.4 or later.'
          : isAppleMobile
            ? 'This iPhone or iPad does not expose the required web push features. Check that it is running iOS/iPadOS 16.4 or later, then reopen the installed TagIn app.'
            : 'This browser does not support web push. Open TagIn in a supported browser.');
      return () => { alive = false; };
    }

    refreshPermission();
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    async function prepare() {
      const checkId = ++statusCheckRef.current;
      setCheckingStatus(true);
      try {
        const { data, error } = await client.functions.invoke('send-push-notification', { method: 'GET' });
        if (error || typeof data?.publicKey !== 'string') {
          throw error ?? new Error('The push service did not return its public key.');
        }
        if (alive) setPublicKey(data.publicKey);
        const registration = await readyServiceWorker();
        const subscription = await registration.pushManager.getSubscription();
        let saved = false;
        const hasLocalSubscription = Boolean(subscription);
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
        if (alive && checkId === statusCheckRef.current) {
          const permissionState = await readPushPermissionState(registration);
          const permissionGranted = permissionState === 'granted';
          const connected = saved && permissionGranted;
          setEnabled(connected);
          setNeedsRefresh(hasLocalSubscription && !saved);
          setPermissionDenied(permissionState === 'denied');
          setMessage(connected
            ? 'Push alerts are enabled on this device.'
            : saved && !permissionGranted
              ? 'TagIn has a saved push connection, but Android is not currently granting notification permission to this website. Your saved connection is being kept. Check the website permission once; TagIn will recognise it automatically when Android reports it as allowed.'
              : hasLocalSubscription
                ? 'This device has an old push connection. Refresh it to receive notifications again.'
                : Notification.permission === 'denied'
                  ? 'Your browser has blocked notifications for TagIn. Follow the steps below, then check again.'
                  : 'Notifications are not yet allowed for this website on this device. Allow them once; TagIn will remember the permission when Android reports it as granted.');
        }
      } catch (error) {
        if (alive && checkId === statusCheckRef.current) {
          setMessage(error instanceof Error
            ? 'TagIn could not prepare browser notifications: ' + error.message
            : 'TagIn could not prepare browser notifications. Please refresh and try again.');
        }
      } finally {
        if (alive && checkId === statusCheckRef.current) setCheckingStatus(false);
      }
    }
    void prepare();
    return () => {
      alive = false;
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [client, userId, checkVersion, isAppleMobile, isStandalone]);

  async function enable(forceRefresh = false) {
    if (busy || !publicKey) return;
    setBusy(true);
    busyRef.current = true;
    statusCheckRef.current += 1;
    setCheckingStatus(false);
    setMessage('');
    try {
      const registration = await readyServiceWorker();
      const currentPermission = await readPushPermissionState(registration);
      if (currentPermission === 'denied') {
        setPermissionDenied(true);
        setMessage('Your browser has blocked notifications for TagIn. Follow the browser steps below, then check again.');
        return;
      }

      // If PushManager already reports a granted permission, do not ask the
      // user again merely because Notification.permission is temporarily stale.
      const permission = currentPermission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
      setPermissionDenied(permission === 'denied');
      if (permission !== 'granted') {
        setMessage(permission === 'denied'
          ? 'Your browser has blocked notifications for TagIn. Follow the browser steps below, then check again.'
          : 'Notification permission was not granted. Allow it once in your browser; TagIn will recognise the saved permission when the browser reports it.');
        return;
      }

      let subscription = await registration.pushManager.getSubscription();
      if (subscription && (forceRefresh || needsRefresh)) {
        // Refresh only this browser's exact endpoint. Other devices (including
        // the user's iPhone) keep their own subscriptions untouched.
        const { error: deleteError } = await client.from('push_subscriptions')
          .delete()
          .eq('user_id', userId)
          .eq('endpoint', subscription.endpoint);
        if (deleteError) throw deleteError;
        const unsubscribed = await subscription.unsubscribe();
        if (!unsubscribed) {
          throw new Error('The old browser subscription could not be cleared. Please try again.');
        }
        subscription = null;
      }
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
      setNeedsRefresh(false);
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
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function testNotificationDisplay() {
    if (busy) return;
    setBusy(true);
    setMessage('Sending a local notification display test…');
    try {
      const registration = await readyServiceWorker();
      await registration.showNotification('TagIn display test', {
        body: 'If you can see this, Android can display TagIn notifications on this device.',
        icon: '/tagin-logo.svg',
        badge: '/tagin-logo.svg',
        tag: 'tagin-local-display-test',
        silent: false,
      });
      setMessage('The local display test was handed to Android. Check your notification shade.');
    } catch (error) {
      const permissionState = typeof Notification !== 'undefined' ? Notification.permission : 'unavailable';
      const appMode = isInstalledWebApp() ? 'installed app' : 'browser tab';
      const detail = error instanceof Error ? error.message : 'Unknown notification display error.';
      setMessage('Local test failed. Permission reported by this TagIn ' + appMode + ': ' + permissionState + '. Website origin: ' + window.location.origin + '. Browser detail: ' + detail);
    } finally {
      setBusy(false);
    }
  }

  async function testRemoteAndroidPush() {
    if (busy) return;
    setBusy(true);
    setMessage('Sending a test only to this account’s Android push connection…');
    try {
      const { data, error } = await client.functions.invoke('send-android-push-test', { body: {} });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setMessage(data?.message ?? 'Android push test request completed. Check this device’s notification shade.');
    } catch (error) {
      setMessage(error instanceof Error
        ? 'Android push test failed: ' + error.message
        : 'Android push test failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (busy) return;
    setBusy(true);
    busyRef.current = true;
    statusCheckRef.current += 1;
    setCheckingStatus(false);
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
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="parent-panel push-notification-panel" style={{ margin: '18px 0', padding: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
        <span aria-hidden="true" style={{ fontSize: 22 }}>🔔</span>
        <div>
          <strong>TagIn notifications on this device</strong>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Receive relevant attendance, family and school updates, even when TagIn is closed.
          </p>
        </div>
      </div>
      <p role="status" aria-live="polite" className="muted" style={{ margin: '10px 0' }}>{message}</p>
      {isAppleMobile ? (
        <div className="push-browser-help">
          <strong>{isStandalone ? 'iPhone and iPad notification setup' : 'Install TagIn on your iPhone or iPad'}</strong>
          <p>{browserPermissionHelp()}</p>
          {isStandalone && permissionDenied && (
            <button type="button" className="secondary-button" onClick={() => setCheckVersion(value => value + 1)}>
              I’ve allowed notifications — check again
            </button>
          )}
        </div>
      ) : permissionDenied ? (
        <div className="push-browser-help">
          <strong>Allow notifications in your browser</strong>
          <p>{browserPermissionHelp()}</p>
          <button type="button" className="secondary-button" onClick={() => setCheckVersion(value => value + 1)}>
            I’ve allowed notifications — check again
          </button>
        </div>
      ) : null}
      {checkingStatus ? (
        <p className="muted" role="status">Checking this device’s notification permission and saved connection…</p>
      ) : null}
      {supported && publicKey && !checkingStatus && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {enabled && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => void testNotificationDisplay()}
              disabled={busy}
            >
              {busy ? 'Please wait…' : 'Test notification display (does not change settings)'}
            </button>
          )}
          {enabled && /android/i.test(navigator.userAgent) && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => void testRemoteAndroidPush()}
              disabled={busy}
            >
              {busy ? 'Please wait…' : 'Send Android push test'}
            </button>
          )}
          {enabled && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => void enable(true)}
              disabled={busy || permissionDenied}
            >
              {busy ? 'Please wait…' : 'Refresh push notifications'}
            </button>
          )}
          <button
            type="button"
            className="parent-pickup-submit"
            onClick={() => void (enabled ? disable() : enable())}
            disabled={busy || (permissionDenied && !enabled)}
          >
            {busy ? 'Please wait…' : enabled ? 'Turn off alerts on this device' : needsRefresh ? 'Refresh push notifications' : 'Turn on push notifications'}
          </button>
        </div>
      )}
    </section>
  );
}
