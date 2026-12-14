import { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ArrowLeft, Download, RefreshCw, Search, ShieldAlert, Clock3, CheckCircle2 } from 'lucide-react';

type Row = {
  student_id: string;
  student_name: string;
  class_name: string;
  latest_event_type: string | null;
  latest_event_at: string | null;
  previous_event_type: string | null;
  has_duplicate_checkins: boolean;
  has_invalid_checkouts: boolean;
};
type Props = { client: SupabaseClient; schoolId: string; schoolName: string; onBack: () => void };
const dateTime = (value: string) => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const elapsed = (value: string) => {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (mins < 60) return mins + ' min';
  const hours = Math.floor(mins / 60), remaining = mins % 60;
  if (hours < 24) return hours + 'h ' + remaining + 'm';
  return Math.floor(hours / 24) + 'd ' + (hours % 24) + 'h';
};

export function AttendanceReconciliationWorkspace({ client, schoolId, schoolName, onBack }: Props) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'open' | 'over6' | 'anomalies'>('all');

  async function load() {
    setLoading(true); setError('');
    const { data, error: loadError } = await client.rpc('get_attendance_reconciliation', { p_school_id: schoolId });
    if (loadError) {
      setError(loadError.message || 'Attendance reconciliation could not be loaded.');
      setRows([]);
    } else {
      setRows((data ?? []) as Row[]);
    }
    setLoading(false);
  }
  useEffect(() => { void load(); }, [client, schoolId]);

  const issues = useMemo(() => rows.filter(row =>
    row.latest_event_type === 'check_in' || row.has_duplicate_checkins || row.has_invalid_checkouts
  ), [rows]);
  const filtered = useMemo(() => issues.filter(row => {
    const open = row.latest_event_type === 'check_in';
    const over6 = open && !!row.latest_event_at && Date.now() - new Date(row.latest_event_at).getTime() >= 6 * 60 * 60 * 1000;
    const anomaly = row.has_duplicate_checkins || row.has_invalid_checkouts;
    const matchesFilter = filter === 'all' || (filter === 'open' && open) || (filter === 'over6' && over6) || (filter === 'anomalies' && anomaly);
    const needle = search.trim().toLowerCase();
    return matchesFilter && (!needle || row.student_name.toLowerCase().includes(needle) || row.class_name.toLowerCase().includes(needle));
  }), [issues, filter, search]);

  function exportCsv() {
    const values = [['Student','Class','Latest event','Latest event time','Hours since check-in','Duplicate check-in sequence','Checkout without prior check-in']];
    filtered.forEach(row => values.push([
      row.student_name, row.class_name, row.latest_event_type ?? 'No event',
      row.latest_event_at ?? '',
      row.latest_event_type === 'check_in' && row.latest_event_at ? elapsed(row.latest_event_at) : '',
      row.has_duplicate_checkins ? 'Yes' : 'No',
      row.has_invalid_checkouts ? 'Yes' : 'No'
    ]));
    const csv = values.map(line => line.map(value => '"' + String(value).replaceAll('"','""') + '"').join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'tagin-attendance-reconciliation-' + new Date().toISOString().slice(0,10) + '.csv'; link.click(); URL.revokeObjectURL(url);
  }

  const openCount = issues.filter(x => x.latest_event_type === 'check_in').length;
  const over6Count = issues.filter(x => x.latest_event_type === 'check_in' && x.latest_event_at && Date.now() - new Date(x.latest_event_at).getTime() >= 6 * 60 * 60 * 1000).length;
  const anomalyCount = issues.filter(x => x.has_duplicate_checkins || x.has_invalid_checkouts).length;

  return <section className="teacher-workspace reports-workspace">
    <div className="teacher-workspace-heading">
      <div><button className="back-link" type="button" onClick={onBack}><ArrowLeft size={16}/> Back to dashboard</button><p className="eyebrow">{schoolName}</p><h1>Attendance reconciliation</h1><p className="muted">Review open check-ins and unusual attendance sequences. Nothing is changed automatically.</p></div>
      <button className="secondary-button" type="button" onClick={() => void load()} disabled={loading}><RefreshCw size={15}/> Refresh</button>
    </div>
    <div className="teacher-class-summary reports-metrics">
      <article><span>Currently checked in</span><strong>{openCount}</strong></article>
      <article><span>Open over 6 hours</span><strong>{over6Count}</strong></article>
      <article><span>Sequence anomalies</span><strong>{anomalyCount}</strong></article>
      <article><span>Students reviewed</span><strong>{rows.length}</strong></article>
    </div>
    <div className="school-row-actions" style={{ justifyContent: 'space-between', margin: '14px 0', gap: 12, flexWrap: 'wrap' }}>
      <label className="muted" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Search size={15}/><input aria-label="Search student or class" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search student or class"/></label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <select aria-label="Filter reconciliation records" value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>
          <option value="all">All issues</option><option value="open">Still checked in</option><option value="over6">Open over 6 hours</option><option value="anomalies">Sequence anomalies</option>
        </select>
        <button className="secondary-button" type="button" onClick={exportCsv} disabled={loading || !filtered.length}><Download size={15}/> Export CSV</button>
      </div>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {loading ? <p className="empty-state">Checking attendance records…</p> : filtered.length ? <div className="teacher-student-list">
      {filtered.map(row => {
        const isOpen = row.latest_event_type === 'check_in';
        const age = isOpen && row.latest_event_at ? Date.now() - new Date(row.latest_event_at).getTime() : 0;
        const old = age >= 6 * 60 * 60 * 1000;
        return <article key={row.student_id}>
          <span className="teacher-student-avatar">{row.has_duplicate_checkins || row.has_invalid_checkouts ? <ShieldAlert size={17}/> : isOpen ? <Clock3 size={17}/> : <CheckCircle2 size={17}/>}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong>{row.student_name}</strong>
            <small>{row.class_name || 'Class not assigned'} · {isOpen ? 'Latest event: check-in' : 'Attendance sequence anomaly'}</small>
            {row.latest_event_at && <small>{dateTime(row.latest_event_at)}{isOpen ? ' · Still checked in for ' + elapsed(row.latest_event_at) : ''}</small>}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {isOpen && <span className={old ? 'status-badge status-warning' : 'status-badge'}>{old ? 'Review duration' : 'Open check-in'}</span>}
              {row.has_duplicate_checkins && <span className="status-badge status-warning">Repeated check-in sequence</span>}
              {row.has_invalid_checkouts && <span className="status-badge status-warning">Checkout without preceding check-in</span>}
            </div>
          </div>
        </article>;
      })}
    </div> : <div className="empty-state">{issues.length ? 'No records match this filter.' : 'No open check-ins or sequence anomalies were found.'}</div>}
    <p className="muted" style={{ marginTop: 16, fontSize: 12 }}>Review only. This screen does not create check-outs, edit timestamps, or delete attendance events. Confirm the student's physical status with the school before taking any separate corrective action.</p>
  </section>;
}
