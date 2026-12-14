import { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ArrowLeft, CalendarDays, RefreshCw, Users, LogIn, LogOut, Clock3, Search, Download } from 'lucide-react';

type Props = { client: SupabaseClient; schoolId: string; schoolName: string; onBack: () => void };
type ClassRow = { id: string; class_name: string; level: string | null };
type StudentRow = { id: string; full_name: string; class_id: string | null; class_name: string | null; level: string | null; active: boolean };
type EventRow = { id: string; student_id: string; event_type: 'check_in' | 'check_out'; created_at: string };
type StatusFilter = 'all' | 'present' | 'departed' | 'no-arrival';
const localDate = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-'); };
const clock = (value?: string) => value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';

export function AttendanceReportWorkspace({ client, schoolId, schoolName, onBack }: Props) {
  const [date, setDate] = useState(localDate);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [classFilter, setClassFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true); setError('');
    const start = new Date(date + 'T00:00:00');
    const end = new Date(start); end.setDate(end.getDate() + 1);
    const [classResult, studentResult, eventResult] = await Promise.all([
      client.from('school_classes').select('id,class_name,level').eq('school_id', schoolId).order('class_name'),
      client.from('students').select('id,full_name,class_id,class_name,level,active').eq('school_id', schoolId).eq('active', true).order('full_name'),
      client.from('scan_events').select('id,student_id,event_type,created_at').eq('school_id', schoolId).in('event_type', ['check_in','check_out']).gte('created_at', start.toISOString()).lt('created_at', end.toISOString()).order('created_at', { ascending: true }).limit(10000),
    ]);
    const failed = classResult.error || studentResult.error || eventResult.error;
    if (failed) {
      setError(failed.message || 'Attendance report could not be loaded. Please refresh.');
      setClasses([]); setStudents([]); setEvents([]);
    } else {
      setClasses((classResult.data ?? []) as ClassRow[]);
      setStudents((studentResult.data ?? []) as StudentRow[]);
      setEvents((eventResult.data ?? []) as EventRow[]);
    }
    setLoading(false);
  }
  useEffect(() => { void load(); }, [client, schoolId, date]);

  const className = (student: StudentRow) => {
    const c = classes.find(item => item.id === student.class_id);
    return c ? [c.class_name, c.level].filter(Boolean).join(' · ') : student.class_name || student.level || 'Unassigned';
  };
  const rows = useMemo(() => students.map(student => {
    const own = events.filter(event => event.student_id === student.id);
    const arrivals = own.filter(event => event.event_type === 'check_in');
    const departures = own.filter(event => event.event_type === 'check_out');
    const arrival = arrivals[arrivals.length - 1];
    const departure = departures[departures.length - 1];
    const latest = own[own.length - 1];
    const status: StatusFilter = latest?.event_type === 'check_in' ? 'present' : latest?.event_type === 'check_out' ? 'departed' : 'no-arrival';
    return { ...student, classLabel: className(student), arrivalAt: arrival?.created_at, departureAt: departure?.created_at, latestAt: latest?.created_at, status };
  }), [students, events, classes]);
  const filtered = rows.filter(row => (classFilter === 'all' || (classFilter === 'unassigned' ? !row.class_id : row.class_id === classFilter)) && (statusFilter === 'all' || row.status === statusFilter) && (!search.trim() || (row.full_name + ' ' + row.classLabel).toLowerCase().includes(search.trim().toLowerCase())));
  const present = rows.filter(row => row.status === 'present').length;
  const departed = rows.filter(row => row.status === 'departed').length;
  const noArrival = rows.filter(row => row.status === 'no-arrival').length;
  const classSummaries = classes.map(c => {
    const roster = rows.filter(row => row.class_id === c.id);
    return { ...c, count: roster.length, present: roster.filter(row => row.status === 'present').length, departed: roster.filter(row => row.status === 'departed').length, noArrival: roster.filter(row => row.status === 'no-arrival').length };
  });
  const unassigned = rows.filter(row => !row.class_id);
  function exportCsv() {
    const data = [['Student','Class','Status','Arrival','Departure'], ...filtered.map(row => [row.full_name,row.classLabel,row.status === 'present' ? 'Present' : row.status === 'departed' ? 'Departed' : 'No arrival recorded',row.arrivalAt ?? '',row.departureAt ?? ''])];
    const csv = data.map(line => line.map(value => '"' + String(value).replaceAll('"','""') + '"').join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'tagin-attendance-' + date + '.csv'; a.click(); URL.revokeObjectURL(url);
  }
  return <section className="teacher-workspace reports-workspace attendance-report-workspace">
    <div className="teacher-workspace-heading"><div><button className="back-link" type="button" onClick={onBack}><ArrowLeft size={16}/> Back to dashboard</button><p className="eyebrow">{schoolName}</p><h1>Attendance Report</h1><p className="muted">Daily attendance by class, with each student’s arrival and departure record.</p></div><button className="secondary-button" type="button" onClick={() => void load()} disabled={loading}><RefreshCw size={15}/> Refresh</button></div>
    <div className="attendance-report-toolbar"><label><CalendarDays size={16}/> Report date <input type="date" value={date} onChange={e => { setDate(e.target.value); setClassFilter('all'); setStatusFilter('all'); }}/></label><button className="secondary-button" type="button" onClick={exportCsv} disabled={loading || !filtered.length}><Download size={15}/> Export CSV</button></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {loading ? <p className="empty-state">Loading attendance report…</p> : <>
      <div className="attendance-report-stats">
        <button type="button" className={statusFilter==='all'?'selected':''} onClick={() => setStatusFilter('all')}><span>Active students</span><strong>{rows.length}</strong></button>
        <button type="button" className={statusFilter==='present'?'selected':''} onClick={() => setStatusFilter(statusFilter==='present'?'all':'present')}><span>On site</span><strong>{present}</strong></button>
        <button type="button" className={statusFilter==='departed'?'selected':''} onClick={() => setStatusFilter(statusFilter==='departed'?'all':'departed')}><span>Checked out</span><strong>{departed}</strong></button>
        <button type="button" className={statusFilter==='no-arrival'?'selected':''} onClick={() => setStatusFilter(statusFilter==='no-arrival'?'all':'no-arrival')}><span>No arrival recorded</span><strong>{noArrival}</strong></button>
      </div>
      <p className="attendance-report-note">“No arrival recorded” means no check-in was found for this date. It is not automatically treated as an absence.</p>
      <h2>Class attendance</h2>
      <div className="attendance-class-grid">
        {classSummaries.map(c => <button type="button" className={'attendance-class-card '+(classFilter===c.id?'selected':'')} key={c.id} onClick={() => { setClassFilter(classFilter===c.id?'all':c.id); setStatusFilter('all'); }}><strong>{c.class_name}</strong><small>{c.level || 'Class'} · {c.count} students</small><span>{c.present} on site · {c.departed} checked out</span><small>{c.noArrival} without arrival record</small></button>)}
        {unassigned.length>0 && <button type="button" className={'attendance-class-card '+(classFilter==='unassigned'?'selected':'')} onClick={() => setClassFilter(classFilter==='unassigned'?'all':'unassigned')}><strong>Unassigned</strong><small>{unassigned.length} students</small></button>}
      </div>
      <div className="attendance-report-list-heading"><div><h2>{classFilter==='all'?'Student attendance':classFilter==='unassigned'?'Unassigned students':classes.find(c=>c.id===classFilter)?.class_name+' attendance'}</h2><p className="muted">{filtered.length} students · {new Date(date+'T00:00:00').toLocaleDateString([], { dateStyle:'full' })}</p></div><label className="attendance-report-search"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Find student or class"/></label></div>
      <div className="teacher-student-list attendance-report-student-list">
        {filtered.map(row => <article key={row.id}><span className="teacher-student-avatar"><Users size={16}/></span><div><strong>{row.full_name}</strong><small>{row.classLabel}</small><small><LogIn size={12}/> Arrival: {clock(row.arrivalAt)} <span className="attendance-report-separator">·</span> <LogOut size={12}/> Departure: {clock(row.departureAt)}</small></div><span className={'student-status attendance-report-status '+row.status}>{row.status==='present'?'On site':row.status==='departed'?'Checked out':'No arrival'}</span></article>)}
        {!filtered.length && <p className="empty-state">No students match this report filter.</p>}
      </div>
    </>}
  </section>;
}
