import { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ArrowLeft, RefreshCw, Download, School, BusFront, ClipboardCheck, Users, LogIn, LogOut, ChevronRight, HeartHandshake, BriefcaseBusiness } from 'lucide-react';

type Props = { client: SupabaseClient; mode: 'platform' | 'school' | 'teacher' | 'parent'; schoolId?: string; schoolName?: string; userId: string; membershipId?: string; onBack: () => void; onOpenAttendance?: () => void };
type SchoolRow = { id: string; name: string; status: string };
type StudentRow = { id: string; school_id: string; full_name: string; active: boolean; class_id: string | null; class_name?: string | null; level?: string | null };
type ClassRow = { id: string; school_id: string; class_name: string; level: string | null };
type EventRow = { id: string; school_id: string; student_id: string; event_type: string; created_at: string };
type TransportRow = { id: string; school_id: string; student_id: string; event_type: string; created_at: string };
type StaffReportRow = { id: string; user_id: string; role: string; status: string; full_name: string; job_title: string | null };
type ParentReportRow = { id: string; full_name: string; relationship: string | null; phone: string | null; user_id: string | null };
type Drilldown = 'students' | 'arrivals' | 'departures' | 'transport' | 'class' | 'parents' | 'staff' | null;
const dateLabel = (value: string) => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const eventLabel = (value: string) => ({ check_in: 'Arrived', check_out: 'Checked out', picked_up: 'Picked up from home', arrived_at_school: 'Arrived at school', boarded_at_school: 'Boarded bus', dropped_off_at_home: 'Dropped off at home', dropped_off: 'Dropped off', incident: 'Transport incident' } as Record<string, string>)[value] ?? value.replaceAll('_', ' ');

export function ReportsWorkspace({ client, mode, schoolId, schoolName, userId, membershipId, onBack, onOpenAttendance }: Props) {
  const [range, setRange] = useState('7');
  const [schools, setSchools] = useState<SchoolRow[]>([]);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [attendance, setAttendance] = useState<EventRow[]>([]);
  const [transport, setTransport] = useState<TransportRow[]>([]);
  const [staffRows, setStaffRows] = useState<StaffReportRow[]>([]);
  const [parentRows, setParentRows] = useState<ParentReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activityPage, setActivityPage] = useState(0);
  const [drilldown, setDrilldown] = useState<Drilldown>(null);
  const [drilldownClassId, setDrilldownClassId] = useState('');
  const [drilldownSearch, setDrilldownSearch] = useState('');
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
      let studentQuery = client.from('students').select('id,school_id,full_name,active,class_id,class_name,level');
      if (allowedSchoolIds) studentQuery = studentQuery.in('school_id', allowedSchoolIds);
      if (allowedStudentIds) studentQuery = allowedStudentIds.length ? studentQuery.in('id', allowedStudentIds) : studentQuery.eq('id', '00000000-0000-0000-0000-000000000000');
      const { data: studentRows, error: studentError } = await studentQuery;
      if (studentError) throw studentError;
      const nextStudents = (studentRows ?? []) as StudentRow[];
      setStudents(nextStudents);
      const schoolIds = (schoolRows ?? []).map((x: any) => x.id);
      let classQuery = client.from('school_classes').select('id,school_id,class_name,level');
      if (allowedSchoolIds) classQuery = classQuery.in('school_id', allowedSchoolIds);
      else if (schoolIds.length) classQuery = classQuery.in('school_id', schoolIds);
      const { data: classRows, error: classError } = await classQuery.order('class_name');
      if (classError) throw classError;
      setClasses((classRows ?? []) as ClassRow[]);
      const reportSchoolIds = (schoolRows ?? []).map((x: any) => x.id);
      if (mode === 'school' || mode === 'platform') {
        const [membershipResult, guardianResult] = await Promise.all([
          reportSchoolIds.length ? client.from('school_memberships').select('id,user_id,role,status').in('school_id', reportSchoolIds).in('role', ['staff','gate_staff','bus_staff']) : Promise.resolve({ data: [], error: null }),
          reportSchoolIds.length ? client.from('guardians').select('id,full_name,relationship,phone,user_id').in('school_id', reportSchoolIds) : Promise.resolve({ data: [], error: null }),
        ]);
        if (membershipResult.error) throw membershipResult.error;
        if (guardianResult.error) throw guardianResult.error;
        const memberships = (membershipResult.data ?? []) as Array<{id:string;user_id:string;role:string;status:string}>;
        const userIds = Array.from(new Set(memberships.map(m => m.user_id).filter(Boolean)));
        const [profileResult, staffProfileResult] = await Promise.all([
          userIds.length ? client.from('profiles').select('id,full_name').in('id', userIds) : Promise.resolve({ data: [], error: null }),
          memberships.length ? client.from('staff_profiles').select('membership_id,job_title').in('membership_id', memberships.map(m => m.id)) : Promise.resolve({ data: [], error: null }),
        ]);
        if (profileResult.error) throw profileResult.error;
        if (staffProfileResult.error) throw staffProfileResult.error;
        const profileNames = new Map((profileResult.data ?? []).map((p: any) => [p.id, p.full_name]));
        const jobTitles = new Map((staffProfileResult.data ?? []).map((p: any) => [p.membership_id, p.job_title]));
        setStaffRows(memberships.map(m => ({ ...m, full_name: profileNames.get(m.user_id) || 'Staff member', job_title: jobTitles.get(m.id) || null })));
        setParentRows((guardianResult.data ?? []) as ParentReportRow[]);
      } else { setStaffRows([]); setParentRows([]); }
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
  useEffect(() => { void load(); setActivityPage(0); setDrilldown(null); }, [client, mode, schoolId, userId, membershipId, since]);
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
    const date = new Date(item.created_at); const key = date.toLocaleDateString();
    let group = groups.find(entry => entry.key === key);
    if (!group) { const today = new Date().toLocaleDateString(); const yesterdayDate = new Date(); yesterdayDate.setDate(yesterdayDate.getDate() - 1); const yesterday = yesterdayDate.toLocaleDateString(); group = { key, label: key === today ? 'Today' : key === yesterday ? 'Yesterday' : date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), items: [] }; groups.push(group); }
    group.items.push(item); return groups;
  }, []);
  const drilldownRows = useMemo(() => {
    const q = drilldownSearch.trim().toLowerCase();
    if (drilldown === 'parents') return parentRows.filter(p => !q || (p.full_name + ' ' + (p.relationship ?? '') + ' ' + (p.phone ?? '')).toLowerCase().includes(q)).map(p => ({ id: p.id, name: p.full_name, detail: [p.relationship || 'Parent / guardian', p.phone || 'No phone on file'].join(' · '), time: '' }));
    if (drilldown === 'staff') return staffRows.filter(p => !q || (p.full_name + ' ' + p.role + ' ' + (p.job_title ?? '')).toLowerCase().includes(q)).map(p => ({ id: p.id, name: p.full_name, detail: [p.job_title || p.role.replaceAll('_',' '), p.status].join(' · '), time: '' }));
    if (drilldown === 'students' || drilldown === 'class') return students.filter(s => (mode !== 'school' || s.active !== false) && (drilldown !== 'class' || s.class_id === drilldownClassId) && (!q || (s.full_name + ' ' + (classes.find(c => c.id === s.class_id)?.class_name ?? s.class_name ?? '')).toLowerCase().includes(q))).map(s => ({ id: s.id, name: s.full_name, detail: [classes.find(c => c.id === s.class_id)?.class_name ?? s.class_name ?? s.level ?? 'Unassigned', s.active === false ? 'Inactive' : 'Active'].join(' · '), time: '' }));
    const source = drilldown === 'arrivals' ? attendance.filter(e => e.event_type === 'check_in') : drilldown === 'departures' ? attendance.filter(e => e.event_type === 'check_out') : transport;
    return source.filter(e => { const student = students.find(s => s.id === e.student_id); return !!student && (!q || (student.full_name + ' ' + (student.class_name ?? '')).toLowerCase().includes(q)); }).map(e => ({ id: e.id, name: students.find(s => s.id === e.student_id)?.full_name ?? 'Student', detail: (classes.find(c => c.id === students.find(s => s.id === e.student_id)?.class_id)?.class_name ?? students.find(s => s.id === e.student_id)?.class_name ?? 'Class not assigned') + ' · ' + eventLabel(e.event_type), time: dateLabel(e.created_at) }));
  }, [drilldown, drilldownClassId, drilldownSearch, students, classes, attendance, transport, staffRows, parentRows, mode]);
  function openDrilldown(kind: Drilldown, classId = '') { setDrilldown(kind); setDrilldownClassId(classId); setDrilldownSearch(''); }
  function exportCsv() {
    const rows = [['Date and time', 'Record type', 'Event', 'Student', 'Class', 'School']];
    const names = new Map(students.map(s => [s.id, s.full_name]));
    const schoolNames = new Map(schools.map(s => [s.id, s.name]));
    const classNames = new Map(classes.map(c => [c.id, c.class_name]));
    [...attendance.map(e => ({ ...e, kind: 'Attendance' })), ...transport.map(e => ({ ...e, kind: 'Transport' }))].sort((a,b) => b.created_at.localeCompare(a.created_at)).forEach(e => { const student=students.find(s=>s.id===e.student_id); rows.push([e.created_at,e.kind,eventLabel(e.event_type),names.get(e.student_id)??'',student?.class_id?classNames.get(student.class_id)??'':'',schoolNames.get(e.school_id)??'']); });
    const csv = rows.map(row => row.map(value => '"' + String(value).replaceAll('"', '""') + '"').join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'tagin-report-' + new Date().toISOString().slice(0,10) + '.csv'; a.click(); URL.revokeObjectURL(url);
  }
  const drillTitle = drilldown === 'parents' ? 'Parent and guardian register' : drilldown === 'staff' ? 'Staff register' : drilldown === 'students' ? 'Student register' : drilldown === 'arrivals' ? 'Arrival records' : drilldown === 'departures' ? 'Departure records' : drilldown === 'transport' ? 'Transport records' : 'Class student list';
  return <section className="teacher-workspace reports-workspace">
    <div className="teacher-workspace-heading"><div><button className="back-link" type="button" onClick={onBack}><ArrowLeft size={16}/> Back to dashboard</button><p className="eyebrow">{mode === 'platform' ? 'PLATFORM-WIDE REPORTING' : schoolName ?? 'SCHOOL REPORTING'}</p><h1>{title}</h1><p className="muted">A detailed view of students, families, teachers, staff, attendance and transport, with records behind every figure.</p></div><button className="secondary-button" type="button" onClick={() => void load()} disabled={loading}><RefreshCw size={15}/> Refresh</button></div>
    <div className="school-row-actions reports-toolbar"><label className="muted">Reporting period <select value={range} onChange={e => setRange(e.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></label><button className="secondary-button" type="button" onClick={exportCsv} disabled={loading || (!attendance.length && !transport.length)}><Download size={15}/> Export CSV</button></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {loading ? <p className="empty-state">Preparing your reports…</p> : <>
      {mode === 'school' && <div className="reports-section-heading"><div><h2>School overview</h2><p className="muted">Select any figure or class to open its records.</p></div>{onOpenAttendance && <button className="secondary-button" type="button" onClick={onOpenAttendance}>Open attendance report <ChevronRight size={15}/></button>}</div>}
      <div className="reports-clickable-metrics">
        <button type="button" onClick={() => openDrilldown('students')}><span><Users size={17}/> {mode === 'platform' ? 'Registered students' : 'Students in school'}</span><strong>{mode === 'platform' ? students.length : activeStudents}</strong><small>Open student list <ChevronRight size={13}/></small></button>
        <button type="button" onClick={() => openDrilldown('arrivals')}><span><LogIn size={17}/> Arrivals</span><strong>{arrivals}</strong><small>View arrival records <ChevronRight size={13}/></small></button>
        <button type="button" onClick={() => openDrilldown('departures')}><span><LogOut size={17}/> Departures</span><strong>{departures}</strong><small>View departure records <ChevronRight size={13}/></small></button>
        <button type="button" onClick={() => openDrilldown('transport')}><span><BusFront size={17}/> Transport activity</span><strong>{transport.length}</strong><small>View transport records <ChevronRight size={13}/></small></button>
        {(mode === 'school' || mode === 'platform') && <button type="button" onClick={() => openDrilldown('parents')}><span><HeartHandshake size={17}/> Parents & guardians</span><strong>{parentRows.length}</strong><small>Open parent register <ChevronRight size={13}/></small></button>}
        {(mode === 'school' || mode === 'platform') && <button type="button" onClick={() => openDrilldown('staff')}><span><BriefcaseBusiness size={17}/> Teachers & staff</span><strong>{staffRows.length}</strong><small>Open staff register <ChevronRight size={13}/></small></button>}
      </div>
      {mode === 'school' && <section className="reports-class-overview"><div className="reports-section-heading"><div><h2>Class reports</h2><p className="muted">Attendance activity in the selected reporting period.</p></div></div><div className="reports-class-grid">{classes.map(c => { const roster=students.filter(s=>s.class_id===c.id&&s.active!==false); const ids=new Set(roster.map(s=>s.id)); const a=attendance.filter(e=>ids.has(e.student_id)&&e.event_type==='check_in').length; const d=attendance.filter(e=>ids.has(e.student_id)&&e.event_type==='check_out').length; return <button type="button" key={c.id} onClick={()=>openDrilldown('class',c.id)}><strong>{c.class_name}</strong><small>{c.level||'Class'} · {roster.length} active students</small><span>{a} arrivals · {d} departures</span><small>Open class records <ChevronRight size={13}/></small></button>; })}{!classes.length&&<p className="empty-state">No classes are set up for this school yet.</p>}</div></section>}
      {drilldown && <section className="reports-drilldown"><div className="reports-section-heading"><div><h2>{drillTitle}</h2><p className="muted">{drilldownRows.length} matching records</p></div><button className="secondary-button" type="button" onClick={()=>setDrilldown(null)}>Close</button></div><label className="reports-drilldown-search">Search records<input value={drilldownSearch} onChange={e=>setDrilldownSearch(e.target.value)} placeholder="Search by student or class"/></label><div className="teacher-student-list">{drilldownRows.map(row=><article key={row.id}><span className="teacher-student-avatar">{drilldown==='students'||drilldown==='class'?<Users size={17}/>:drilldown==='parents'?<HeartHandshake size={17}/>:drilldown==='staff'?<BriefcaseBusiness size={17}/>:drilldown==='transport'?<BusFront size={17}/>:<ClipboardCheck size={17}/>}</span><div><strong>{row.name}</strong><small>{row.detail}</small>{row.time&&<small>{row.time}</small>}</div><span className="student-status">{drilldown==='arrivals'?'Arrival':drilldown==='departures'?'Departure':drilldown==='transport'?'Transport':'Student'}</span></article>)}{!drilldownRows.length&&<p className="empty-state">No records match this selection.</p>}</div></section>}
      {mode === 'platform' && <><h2>School performance overview</h2>{schoolSummaries.length ? <div className="teacher-student-list">{schoolSummaries.map(s => <article key={s.id}><span className="teacher-student-avatar"><School size={17}/></span><div><strong>{s.name}</strong><small>{s.status} · {s.studentCount} active students</small><small>{s.arrivals} arrivals · {s.departures} departures · {s.transport} transport updates</small></div><span className="student-status">{s.status}</span></article>)}</div> : <p className="empty-state">No schools are available in this report.</p>}</>}
      <details className="reports-recent-activity"><summary>Recent activity <span>{activityRows.length.toLocaleString()} records · {activityPage+1}/{activityPageCount}</span></summary>
        {!activityRows.length ? <p className="empty-state">No attendance or transport activity was recorded in this period.</p> : <div className="reports-activity-groups">{activityGroups.map(group => <section className="reports-activity-day" key={group.key}><h3>{group.label}<span>{group.items.length} {group.items.length===1?'activity':'activities'}</span></h3><div className="teacher-student-list">{group.items.map(e=><article key={e.kind+e.id}><span className="teacher-student-avatar">{e.kind==='Attendance'?<ClipboardCheck size={17}/>:<BusFront size={17}/>}</span><div><strong>{eventLabel(e.event_type)}</strong><small>{students.find(s=>s.id===e.student_id)?.full_name??'Student'} · {schools.find(s=>s.id===e.school_id)?.name??schoolName??'School'}</small><small>{dateLabel(e.created_at)}</small></div><span className="student-status">{e.kind}</span></article>)}</div></section>)}</div>}
        {activityRows.length>activityPageSize&&<nav className="reports-pagination" aria-label="Activity pages"><button className="secondary-button" type="button" onClick={()=>setActivityPage(page=>Math.max(0,page-1))} disabled={activityPage===0}>Previous</button><span>{activityPage+1} / {activityPageCount}</span><button className="secondary-button" type="button" onClick={()=>setActivityPage(page=>Math.min(activityPageCount-1,page+1))} disabled={activityPage>=activityPageCount-1}>Next</button></nav>}
      </details>
    </>}
  </section>;
}
