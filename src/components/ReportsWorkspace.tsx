import { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ArrowLeft, RefreshCw, Download, School, BusFront, ClipboardCheck } from 'lucide-react';

type Props = {
  client: SupabaseClient;
  mode: 'platform' | 'school' | 'teacher' | 'parent';
  schoolId?: string;
  schoolName?: string;
  userId: string;
  membershipId?: string;
  onBack: () => void;
};
type SchoolRow = { id: string; name: string; status: string };
type StudentRow = { id: string; school_id: string; full_name: string; active: boolean; class_id: string | null };
type EventRow = { id: string; school_id: string; student_id: string; event_type: string; created_at: string };
type TransportRow = { id: string; school_id: string; student_id: string; event_type: string; created_at: string };
const dateLabel = (value: string) => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const eventLabel = (value: string) => ({ check_in: 'Arrived', check_out: 'Checked out', picked_up: 'Picked up from home', arrived_at_school: 'Arrived at school', boarded_at_school: 'Boarded bus', dropped_off_at_home: 'Dropped off at home', dropped_off: 'Dropped off', incident: 'Transport incident' } as Record<string, string>)[value] ?? value.replaceAll('_', ' ');

export function ReportsWorkspace({ client, mode, schoolId, schoolName, userId, membershipId, onBack }: Props) {
  const [range, setRange] = useState('7');
  const [schools, setSchools] = useState<SchoolRow[]>([]);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [attendance, setAttendance] = useState<EventRow[]>([]);
  const [transport, setTransport] = useState<TransportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activityPage, setActivityPage] = useState(0);
  const activityPageSize = 10;
  const since = useMemo(() => { const d = new Date(); d.setDate(d.getDate() - Number(range)); return d.toISOString(); }, [range]);

  async function load() {
    setLoading(true); setError('');
    try {
      let allowedStudentIds: string[] | null = null;
      let allowedSchoolIds: string[] | null = schoolId ? [schoolId] : null;
      if (mode === 'parent') {
        const { data: guardianRows, error: guardianError } = await client.from('guardians').select('id,school_id').eq('user_id', userId);
        if (guardianError) throw guardianError;
        const guardianIds = (guardianRows ?? []).map((x: any) => x.id);
        allowedSchoolIds = Array.from(new Set((guardianRows ?? []).map((x: any) => x.school_id)));
        if (!guardianIds.length) allowedStudentIds = [];
        else {
          const { data, error: linkError } = await client.from('student_guardians').select('student_id').in('guardian_id', guardianIds);
          if (linkError) throw linkError;
          allowedStudentIds = Array.from(new Set((data ?? []).map((x: any) => x.student_id)));
        }
      } else if (mode === 'teacher') {
        const { data: classRows, error: classError } = await client.from('school_classes').select('id').eq('school_id', schoolId).eq('teacher_membership_id', membershipId);
        if (classError) throw classError;
        const classIds = (classRows ?? []).map((x: any) => x.id);
        if (!classIds.length) allowedStudentIds = [];
        else {
          const { data, error: studentError } = await client.from('students').select('id').eq('school_id', schoolId).in('class_id', classIds);
          if (studentError) throw studentError;
          allowedStudentIds = (data ?? []).map((x: any) => x.id);
        }
      }
      let schoolQuery = client.from('schools').select('id,name,status');
      if (allowedSchoolIds) schoolQuery = schoolQuery.in('id', allowedSchoolIds);
      const { data: schoolRows, error: schoolError } = await schoolQuery.order('name');
      if (schoolError) throw schoolError;
      setSchools((schoolRows ?? []) as SchoolRow[]);
      let studentQuery = client.from('students').select('id,school_id,full_name,active,class_id');
      if (allowedSchoolIds) studentQuery = studentQuery.in('school_id', allowedSchoolIds);
      if (allowedStudentIds) studentQuery = allowedStudentIds.length ? studentQuery.in('id', allowedStudentIds) : studentQuery.eq('id', '00000000-0000-0000-0000-000000000000');
      const { data: studentRows, error: studentError } = await studentQuery;
      if (studentError) throw studentError;
      const nextStudents = (studentRows ?? []) as StudentRow[];
      setStudents(nextStudents);
      const ids = nextStudents.map(x => x.id);
      if (!ids.length) { setAttendance([]); setTransport([]); return; }
      const [attendanceResult, transportResult] = await Promise.all([
        client.from('scan_events').select('id,school_id,student_id,event_type,created_at').in('student_id', ids).gte('created_at', since).order('created_at', { ascending: false }).limit(5000),
        client.from('transport_events').select('id,school_id,student_id,event_type,created_at').in('student_id', ids).gte('created_at', since).order('created_at', { ascending: false }).limit(5000),
      ]);
      if (attendanceResult.error) throw attendanceResult.error;
      if (transportResult.error) throw transportResult.error;
      setAttendance((attendanceResult.data ?? []) as EventRow[]);
      setTransport((transportResult.data ?? []) as TransportRow[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Reports could not be loaded. Please refresh.');
    } finally { setLoading(false); }
  }
  useEffect(() => { void load(); setActivityPage(0); }, [client, mode, schoolId, userId, membershipId, since]);
  const activeStudents = students.filter(s => s.active !== false).length;
  const arrivals = attendance.filter(e => e.event_type === 'check_in').length;
  const departures = attendance.filter(e => e.event_type === 'check_out').length;
  const schoolSummaries = schools.map(s => {
    const roster = students.filter(x => x.school_id === s.id);
    const scans = attendance.filter(x => x.school_id === s.id);
    return { ...s, studentCount: roster.filter(x => x.active !== false).length, arrivals: scans.filter(x => x.event_type === 'check_in').length, departures: scans.filter(x => x.event_type === 'check_out').length, transport: transport.filter(x => x.school_id === s.id).length };
  });
  const title = mode === 'platform' ? 'Platform reports & overview' : mode === 'school' ? 'School reports & overview' : mode === 'teacher' ? 'Class attendance reports' : 'Child activity & journey history';
  const activityRows = useMemo(() => [...attendance.map(e => ({ ...e, kind: 'Attendance' })), ...transport.map(e => ({ ...e, kind: 'Transport' }))].sort((a, b) => b.created_at.localeCompare(a.created_at)), [attendance, transport]);
  const activityPageCount = Math.max(1, Math.ceil(activityRows.length / activityPageSize));
  const visibleActivity = activityRows.slice(activityPage * activityPageSize, (activityPage + 1) * activityPageSize);
  const activityGroups = visibleActivity.reduce<Array<{ key: string; label: string; items: typeof visibleActivity }>>((groups, item) => {
    const date = new Date(item.created_at);
    const key = date.toLocaleDateString();
    let group = groups.find(entry => entry.key === key);
    if (!group) {
      const today = new Date().toLocaleDateString();
      const yesterdayDate = new Date(); yesterdayDate.setDate(yesterdayDate.getDate() - 1);
      const yesterday = yesterdayDate.toLocaleDateString();
      group = { key, label: key === today ? 'Today' : key === yesterday ? 'Yesterday' : date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), items: [] };
      groups.push(group);
    }
    group.items.push(item);
    return groups;
  }, []);
  function exportCsv() {
    const rows = [['Date and time', 'Record type', 'Event', 'Student', 'School']];
    const names = new Map(students.map(s => [s.id, s.full_name]));
    const schoolNames = new Map(schools.map(s => [s.id, s.name]));
    [...attendance.map(e => ({ ...e, kind: 'Attendance' })), ...transport.map(e => ({ ...e, kind: 'Transport' }))].sort((a,b) => b.created_at.localeCompare(a.created_at)).forEach(e => rows.push([e.created_at, e.kind, eventLabel(e.event_type), names.get(e.student_id) ?? '', schoolNames.get(e.school_id) ?? '']));
    const csv = rows.map(row => row.map(value => '"' + String(value).replaceAll('"', '""') + '"').join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'tagin-report-' + new Date().toISOString().slice(0,10) + '.csv'; a.click(); URL.revokeObjectURL(url);
  }
  return <section className="teacher-workspace reports-workspace">
    <div className="teacher-workspace-heading"><div><button className="back-link" type="button" onClick={onBack}><ArrowLeft size={16}/> Back to dashboard</button><p className="eyebrow">{mode === 'platform' ? 'PLATFORM-WIDE REPORTING' : schoolName ?? 'TAGIN REPORTING'}</p><h1>{title}</h1><p className="muted">A live summary of student attendance, school activity and transport movements.</p></div><button className="secondary-button" type="button" onClick={() => void load()} disabled={loading}><RefreshCw size={15}/> Refresh</button></div>
    <div className="school-row-actions" style={{ justifyContent: 'space-between', margin: '14px 0' }}><label className="muted">Reporting period <select value={range} onChange={e => setRange(e.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></label><button className="secondary-button" type="button" onClick={exportCsv} disabled={loading || (!attendance.length && !transport.length)}><Download size={15}/> Export CSV</button></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {loading ? <p className="empty-state">Preparing your reports…</p> : <>
      <div className="teacher-class-summary reports-metrics"><article><span>{mode === 'platform' ? 'Registered schools' : 'Students in scope'}</span><strong>{mode === 'platform' ? schools.length : activeStudents}</strong></article><article><span>Arrival scans</span><strong>{arrivals}</strong></article><article><span>Departure scans</span><strong>{departures}</strong></article><article><span>Transport updates</span><strong>{transport.length}</strong></article></div>
      {mode === 'platform' && <><h2>School performance overview</h2>{schoolSummaries.length ? <div className="teacher-student-list">{schoolSummaries.map(s => <article key={s.id}><span className="teacher-student-avatar"><School size={17}/></span><div><strong>{s.name}</strong><small>{s.status} · {s.studentCount} active students</small><small>{s.arrivals} arrivals · {s.departures} departures · {s.transport} transport updates</small></div><span className="student-status">{s.status}</span></article>)}</div> : <p className="empty-state">No schools are available in this report.</p>}</>}
      <div className="reports-activity-heading"><div><h2>Recent activity</h2><p className="muted">{activityRows.length.toLocaleString()} activities · Page {activityPage + 1} of {activityPageCount}</p></div></div>
      {!activityRows.length ? <p className="empty-state">No attendance or transport activity was recorded in this period.</p> : <div className="reports-activity-groups">{activityGroups.map(group => <section className="reports-activity-day" key={group.key}><h3>{group.label}<span>{group.items.length} {group.items.length === 1 ? 'activity' : 'activities'}</span></h3><div className="teacher-student-list">{group.items.map(e=><article key={e.kind+e.id}><span className="teacher-student-avatar">{e.kind==='Attendance'?<ClipboardCheck size={17}/>:<BusFront size={17}/>}</span><div><strong>{eventLabel(e.event_type)}</strong><small>{students.find(s=>s.id===e.student_id)?.full_name ?? 'Student'} · {schools.find(s=>s.id===e.school_id)?.name ?? schoolName ?? 'School'}</small><small>{dateLabel(e.created_at)}</small></div><span className="student-status">{e.kind}</span></article>)}</div></section>)}</div>}
      {activityRows.length > activityPageSize && <nav className="reports-pagination" aria-label="Activity pages"><button className="secondary-button" type="button" onClick={() => setActivityPage(page => Math.max(0, page - 1))} disabled={activityPage === 0}>Previous</button><span>{activityPage + 1} / {activityPageCount}</span><button className="secondary-button" type="button" onClick={() => setActivityPage(page => Math.min(activityPageCount - 1, page + 1))} disabled={activityPage >= activityPageCount - 1}>Next</button></nav>}
    </>}
  </section>;
}
