import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CSSProperties } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Bell, CheckCheck, Circle, X } from 'lucide-react';
import { PushNotificationSettings } from './PushNotificationSettings';

type Notice = {
  id: string;
  student_id: string | null;
  message: string;
  created_at: string;
  read_at: string | null;
};

type Props = { client: SupabaseClient; userId: string };

function formatDate(value: string) {
  return new Date(value).toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function NotificationCenter({ client, userId }: Props) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelElementRef = useRef<HTMLElement | null>(null);
  const bellRef = useRef<HTMLButtonElement | null>(null);
  const [panelStyle, setPanelStyle] = useState<CSSProperties>({});
  const unreadCount = items.filter(item => !item.read_at).length;

  function togglePanel() {
    if (open) {
      setOpen(false);
      return;
    }
    const anchor = bellRef.current?.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight;
    const isMobile = viewportWidth <= 700;
    if (isMobile) {
      // On phones, open the notification centre as a full-height panel rather
      // than a short popover anchored below the bell.
      setPanelStyle({
        position: 'fixed',
        top: 8,
        left: 8,
        width: Math.max(0, viewportWidth - 16),
        height: Math.max(0, viewportHeight - 16),
        maxHeight: Math.max(0, viewportHeight - 16),
      });
    } else {
      const width = Math.min(390, Math.max(0, viewportWidth - 24));
      const left = anchor
        ? Math.max(12, Math.min(anchor.right - width, viewportWidth - width - 12))
        : 12;
      const top = anchor ? Math.max(12, Math.min(anchor.bottom + 10, viewportHeight - 180)) : 12;
      setPanelStyle({ position: 'fixed', top, left, width, maxHeight: Math.max(180, viewportHeight - top - 12) });
    }
    setOpen(true);
    void loadNotifications();
  }

  async function loadNotifications() {
    const { data, error: loadError } = await client
      .from('notifications')
      .select('id,student_id,message,created_at,read_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(50);

    if (loadError) {
      setError('Notifications could not be loaded. Please refresh and try again.');
    } else {
      setError('');
      setItems((data ?? []) as Notice[]);
    }
    setLoading(false);
  }

  useEffect(() => {
    let alive = true;
    async function load() {
      const { data, error: loadError } = await client
        .from('notifications')
        .select('id,student_id,message,created_at,read_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(50);
      if (!alive) return;
      if (loadError) setError('Notifications could not be loaded. Please refresh and try again.');
      else {
        setError('');
        setItems((data ?? []) as Notice[]);
      }
      setLoading(false);
    }
    void load();
    const channel = client.channel('notification-centre-' + userId)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'notifications',
        filter: 'user_id=eq.' + userId,
      }, () => { void loadNotifications(); })
      .subscribe();
    return () => {
      alive = false;
      void client.removeChannel(channel);
    };
  }, [client, userId]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !panelElementRef.current?.contains(target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  async function markRead(item: Notice) {
    if (item.read_at) return;
    const readAt = new Date().toISOString();
    const { error: updateError } = await client
      .from('notifications')
      .update({ read_at: readAt })
      .eq('id', item.id)
      .eq('user_id', userId);
    if (updateError) setError('This notification could not be marked as read.');
    else setItems(current => current.map(row => row.id === item.id ? { ...row, read_at: readAt } : row));
  }

  async function markAllRead() {
    if (!unreadCount) return;
    const readAt = new Date().toISOString();
    const { error: updateError } = await client
      .from('notifications')
      .update({ read_at: readAt })
      .eq('user_id', userId)
      .is('read_at', null);
    if (updateError) setError('Unread notifications could not be updated.');
    else setItems(current => current.map(row => row.read_at ? row : { ...row, read_at: readAt }));
  }

  return (
    <div className="notification-centre" ref={panelRef}>
      <button
        type="button"
        ref={bellRef}
        className="notification-bell-button"
        aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={togglePanel}
      >
        <Bell size={19} />
        {unreadCount > 0 && <span className="notification-unread-count">{unreadCount > 99 ? '99+' : unreadCount}</span>}
      </button>
      {open && createPortal(
        <section ref={panelElementRef} className="notification-centre-panel" style={panelStyle} role="dialog" aria-label="Notifications">
          <header className="notification-centre-heading">
            <div>
              <strong>Notifications</strong>
              <span>{unreadCount ? `${unreadCount} unread` : 'You’re all caught up'}</span>
            </div>
            <div className="notification-centre-actions">
              {unreadCount > 0 && (
                <button type="button" className="notification-mark-all" onClick={() => void markAllRead()}>
                  <CheckCheck size={14} /> Mark all read
                </button>
              )}
              <button type="button" className="notification-close" aria-label="Close notifications" onClick={() => setOpen(false)}>
                <X size={17} />
              </button>
            </div>
          </header>
          <div className="notification-push-settings">
            <PushNotificationSettings client={client} userId={userId} />
          </div>
          <div className="notification-centre-list" aria-live="polite">
            {loading ? <p className="notification-empty">Loading notifications…</p>
              : error ? <p className="notification-error" role="alert">{error}</p>
              : items.length === 0 ? <p className="notification-empty">Your notifications will appear here.</p>
              : items.map(item => (
                <button
                  type="button"
                  key={item.id}
                  className={'notification-row' + (item.read_at ? ' is-read' : ' is-unread')}
                  onClick={() => void markRead(item)}
                >
                  <span className="notification-row-indicator">{item.read_at ? <Circle size={8} /> : <span />}</span>
                  <span className="notification-row-copy">
                    <strong>{item.message}</strong>
                    <small>{formatDate(item.created_at)}</small>
                  </span>
                </button>
              ))}
          </div>
        </section>,
        document.body
      )}
    </div>
  );
}
