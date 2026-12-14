import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, BusFront, CalendarDays, CheckCircle2, Clock3, LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';

type FeatureKey = 'assessments' | 'timetable' | 'transport';
type FeatureRow = { feature_key: string; is_active: boolean; expires_at: string | null };
type RequestRow = { id: string; feature_key: string; status: string; requested_at: string; request_note: string | null; admin_note: string | null };
type Props = {
  client: SupabaseClient;
  schoolId: string;
  schoolName: string;
  userId: string;
  mode: 'school' | 'platform';
  membershipRole?: string;
  onOpenFeature?: (key: FeatureKey) => void;
  onBack?: () => void;
};

const FEATURES: { key: FeatureKey; title: string; description: string; icon: typeof BookOpen }[] = [
  { key: 'assessments', title: 'Assessments & results', description: 'Create examinations, enter scores and publish student results.', icon: BookOpen },
  { key: 'timetable', title: 'Timetable management', description: 'Plan class schedules and view teacher and parent timetables.', icon: CalendarDays },
  { key: 'transport', title: 'Transport management', description: 'Manage vehicles, routes, drivers and student transport handovers.', icon: BusFront },
];

function isActive(row?: FeatureRow) {
  return Boolean(row?.is_active && (!row.expires_at || new Date(row.expires_at).getTime() > Date.now()));
}

export function FeatureSubscriptionPanel(props: Props) {
  const { client, schoolId, schoolName, userId, mode, membershipRole, onOpenFeature, onBack } = props;
  const [entitlements, setEntitlements] = useState<FeatureRow[]>([]);
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const requestQuery = mode === 'platform' || membershipRole === 'school_admin'
      ? client.from('school_feature_requests').select('id,feature_key,status,requested_at,request_note,admin_note').eq('school_id', schoolId).order('requested_at', { ascending: false }).limit(30)
      : Promise.resolve({ data: [], error: null });
    const [entitlementResult, requestResult] = await Promise.all([
      client.from('school_feature_entitlements').select('feature_key,is_active,expires_at').eq('school_id', schoolId),
      requestQuery,
    ]);
    if (entitlementResult.error || requestResult.error) {
      setError('Feature access could not be loaded. Please refresh or contact TagIn support.');
    } else {
      setEntitlements((entitlementResult.data ?? []) as FeatureRow[]);
      setRequests((requestResult.data ?? []) as RequestRow[]);
    }
    setLoading(false);
  }, [client, schoolId]);

  useEffect(() => { void load(); }, [load]);

  const requestFeature = async (key: FeatureKey) => {
    if (membershipRole !== 'school_admin') return;
    setBusyKey(key); setError(''); setNotice('');
    const pending = requests.some(row => row.feature_key === key && row.status === 'pending');
    if (pending) { setNotice('Your request is already awaiting review.'); setBusyKey(''); return; }
    const { error: insertError } = await client.from('school_feature_requests').insert({
      school_id: schoolId, feature_key: key, requested_by: userId,
      request_note: 'Please review this feature for activation.',
    });
    if (insertError) setError(insertError.code === '23505' ? 'A request for this feature is already pending.' : 'Your request could not be submitted. Please try again.');
    else { setNotice('Your activation request has been sent to the TagIn Platform Admin.'); await load(); }
    setBusyKey('');
  };

  const setFeature = async (key: FeatureKey, active: boolean) => {
    setBusyKey(key); setError(''); setNotice('');
    const { error: saveError } = await client.from('school_feature_entitlements').upsert({
      school_id: schoolId, feature_key: key, is_active: active,
      activated_at: active ? new Date().toISOString() : null,
      expires_at: null,
      updated_by: userId, updated_at: new Date().toISOString(),
    }, { onConflict: 'school_id,feature_key' });
    if (saveError) setError('The feature setting could not be saved. Please try again.');
    else {
      setNotice(active ? 'Feature activated for this school.' : 'Feature access deactivated. Existing records have been preserved.');
      await load();
    }
    setBusyKey('');
  };

  const reviewRequest = async (request: RequestRow, decision: 'approved' | 'declined') => {
    setBusyKey(request.id); setError(''); setNotice('');
    if (decision === 'approved') {
      const { error: entitlementError } = await client.from('school_feature_entitlements').upsert({
        school_id: schoolId, feature_key: request.feature_key, is_active: true,
        activated_at: new Date().toISOString(), expires_at: null, updated_by: userId, updated_at: new Date().toISOString(),
      }, { onConflict: 'school_id,feature_key' });
      if (entitlementError) { setError('The feature could not be activated. The request remains pending.'); setBusyKey(''); return; }
    }
    const { error: reviewError } = await client.from('school_feature_requests').update({
      status: decision, reviewed_by: userId, reviewed_at: new Date().toISOString(),
    }).eq('id', request.id).eq('status', 'pending');
    if (reviewError) setError('The request status could not be updated. Please refresh and check the feature setting.');
    else { setNotice(decision === 'approved' ? 'Request approved and feature activated.' : 'Request declined.'); await load(); }
    setBusyKey('');
  };

  if (loading) return <section className="feature-panel"><p className="muted">Loading school feature access…</p></section>;

  if (mode === 'platform') return (
    <section className="management-panel feature-manager-page">
      <div className="management-heading">
        <div><p className="eyebrow">PLATFORM ADMINISTRATION</p><h1>Feature access</h1><p className="muted">Manage optional modules for {schoolName}. Changes apply to all authorised accounts in this school.</p></div>
        <div className="management-heading-actions">
          <button className="secondary-button" type="button" onClick={() => void load()} disabled={Boolean(busyKey)}><RefreshCw size={16}/> Refresh</button>
          <button className="secondary-button" type="button" onClick={onBack}><ArrowLeft size={16}/> Back to schools</button>
        </div>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="feature-notice" role="status">{notice}</p>}
      <div className="feature-manager-list">
        {FEATURES.map(feature => {
          const active = isActive(entitlements.find(row => row.feature_key === feature.key));
          const Icon = feature.icon;
          return <article className="feature-manager-row" key={feature.key}>
            <div className="feature-icon"><Icon size={22}/></div>
            <div className="feature-copy"><strong>{feature.title}</strong><p>{feature.description}</p><span className={active ? 'feature-status active' : 'feature-status inactive'}>{active ? 'Active for this school' : 'Not active'}</span></div>
            <button className={active ? 'secondary-button' : 'primary-button'} type="button" disabled={Boolean(busyKey)} onClick={() => void setFeature(feature.key, !active)}>{busyKey === feature.key ? 'Saving…' : active ? 'Deactivate' : 'Activate'}</button>
          </article>;
        })}
      </div>
      <div className="feature-request-section">
        <h2>Subscription requests</h2>
        {requests.length === 0 ? <p className="empty-state">No feature requests from this school yet.</p> : requests.map(request => (
          <article className="feature-request-row" key={request.id}>
            <div><strong>{FEATURES.find(item => item.key === request.feature_key)?.title ?? request.feature_key}</strong><p>Requested {new Date(request.requested_at).toLocaleString()}</p><span className={'feature-status ' + (request.status === 'pending' ? 'pending' : request.status === 'approved' ? 'active' : 'inactive')}>{request.status}</span></div>
            {request.status === 'pending' && <div className="feature-request-actions"><button className="primary-button" type="button" disabled={Boolean(busyKey)} onClick={() => void reviewRequest(request, 'approved')}>Approve & activate</button><button className="secondary-button" type="button" disabled={Boolean(busyKey)} onClick={() => void reviewRequest(request, 'declined')}>Decline</button></div>}
          </article>
        ))}
      </div>
    </section>
  );

  const visibleFeatures = FEATURES.filter(feature => {
    if (membershipRole === 'school_admin') return true;
    if (membershipRole === 'staff') return feature.key !== 'transport';
    if (membershipRole === 'parent') return feature.key !== 'transport';
    if (membershipRole === 'bus_staff') return feature.key === 'transport';
    return false;
  });

  return (
    <section className="feature-panel">
      <div className="feature-panel-heading"><div><p className="eyebrow">TAGIN MODULES</p><h2>Available features</h2><p className="muted">Optional services can be requested for your school. Activated features become available to the right staff and family accounts.</p></div><ShieldCheck size={24}/></div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="feature-notice" role="status">{notice}</p>}
      <div className="feature-card-grid">
        {visibleFeatures.map(feature => {
          const active = isActive(entitlements.find(row => row.feature_key === feature.key));
          const request = requests.find(row => row.feature_key === feature.key && row.status === 'pending');
          const Icon = feature.icon;
          return <article className={'feature-card ' + (active ? 'is-active' : 'is-locked')} key={feature.key}>
            <div className="feature-card-top"><span className="feature-icon"><Icon size={21}/></span><span className={'feature-status ' + (active ? 'active' : request ? 'pending' : 'inactive')}>{active ? 'Active' : request ? 'Request pending' : 'Subscription required'}</span></div>
            <h3>{feature.title}</h3><p>{feature.description}</p>
            {active ? <button className="primary-button" type="button" onClick={() => onOpenFeature?.(feature.key)}>Open feature</button>
              : membershipRole === 'school_admin' ? <button className="secondary-button" type="button" disabled={Boolean(busyKey) || Boolean(request)} onClick={() => void requestFeature(feature.key)}>{busyKey === feature.key ? 'Sending…' : request ? 'Request pending' : 'Request activation'}</button>
              : <p className="feature-help"><LockKeyhole size={14}/> Ask your school administrator to request activation.</p>}
          </article>;
        })}
      </div>
    </section>
  );
}

export function FeatureLockedNotice({ featureKey, onBack }: { featureKey: string; onBack: () => void }) {
  const feature = FEATURES.find(item => item.key === featureKey);
  const title = feature?.title ?? 'This feature';
  return <section className="feature-locked-page">
    <div className="feature-locked-icon"><LockKeyhole size={28}/></div>
    <p className="eyebrow">SUBSCRIPTION REQUIRED</p>
    <h1>{title}</h1>
    <p>This module is available on TagIn but has not been activated for your school yet. Ask your School Administrator to request access. The TagIn Platform Admin can then activate it for the school.</p>
    <button className="secondary-button" type="button" onClick={onBack}><ArrowLeft size={16}/> Back to dashboard</button>
  </section>;
}
