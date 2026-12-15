import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ArrowLeft, BookOpen, Plus, QrCode, Search, UserRound, Users, X, Pencil } from 'lucide-react';
import { StudentQrCard } from './StudentQrCard';
import { BulkStudentQrCards, type BulkQrStudent } from './BulkStudentQrCards';

type Student = {
  id: string;
  full_name: string;
  class_id: string | null;
  class_name: string | null;
  level: string | null;
  active: boolean;
  created_at: string;
};
type SchoolClass = { id: string; class_name: string; level: string; teacher_membership_id: string | null };
type RegistrationProfile = { admission_number:string; admission_date:string; academic_session:string; date_of_birth:string; gender:string; home_address:string; guardian_name:string; guardian_phone:string; guardian_email:string; guardian_relationship:string; emergency_contact_name:string; emergency_contact_phone:string; emergency_contact_relationship:string; blood_group:string; genotype:string; allergies:string; medical_history:string; special_learning_needs:string };
const emptyRegistrationProfile: RegistrationProfile = { admission_number:'', admission_date:'', academic_session:'', date_of_birth:'', gender:'', home_address:'', guardian_name:'', guardian_phone:'', guardian_email:'', guardian_relationship:'', emergency_contact_name:'', emergency_contact_phone:'', emergency_contact_relationship:'', blood_group:'', genotype:'', allergies:'', medical_history:'', special_learning_needs:'' };
type Teacher = { id: string; user_id: string; profiles: { full_name: string } | { full_name: string }[] | null };
type Props = { client: SupabaseClient; schoolId: string; schoolName: string; userId: string; onBack: () => void; onOpenAdvanced?: () => void; canManageClasses?: boolean; canExport?: boolean };

export function StudentDirectory({ client, schoolId, schoolName, userId, onBack, onOpenAdvanced, canManageClasses = true, canExport = false }: Props) {
  const [students, setStudents] = useState<Student[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);
  const [fullName, setFullName] = useState('');
  const [classId, setClassId] = useState('');
  const [teacherMembershipId, setTeacherMembershipId] = useState('');
  const [registrationProfile, setRegistrationProfile] = useState<RegistrationProfile>(emptyRegistrationProfile);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [existingPhotoPath, setExistingPhotoPath] = useState('');
  const [collectorName, setCollectorName] = useState('');
  const [collectorPhone, setCollectorPhone] = useState('');
  const [collectorRelationship, setCollectorRelationship] = useState('');
  const [subjectName, setSubjectName] = useState('');
  const [subjectTeacherId, setSubjectTeacherId] = useState('');
  const [showNewClass, setShowNewClass] = useState(false);
  const [newClassName, setNewClassName] = useState('');
  const [newClassLevel, setNewClassLevel] = useState('');
  const [qrStudent, setQrStudent] = useState<Student | null>(null);
  const [qrToken, setQrToken] = useState('');
  const [qrReferenceCode, setQrReferenceCode] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [bulkQrStudents, setBulkQrStudents] = useState<BulkQrStudent[]>([]);

  async function loadRegister() {
    setLoading(true);
    setError('');
    const [studentResult, classResult, teacherResult] = await Promise.all([
      client.from('students').select('id,full_name,class_id,class_name,level,active,created_at').eq('school_id', schoolId).order('full_name', { ascending: true }),
      client.from('school_classes').select('id,class_name,level,teacher_membership_id').eq('school_id', schoolId).order('class_name'),
      client.from('school_memberships').select('id,user_id,profiles(full_name)').eq('school_id', schoolId).eq('role', 'staff').eq('status', 'active').order('created_at')
    ]);
    if (studentResult.error || classResult.error || teacherResult.error) {
      setError('We could not load the student register, classes or teachers. Please try again.');
    } else {
      setStudents((studentResult.data ?? []) as Student[]);
      setClasses((classResult.data ?? []) as SchoolClass[]);
      setTeachers((teacherResult.data ?? []) as unknown as Teacher[]);
    }
    setLoading(false);
  }
  useEffect(() => { void loadRegister(); }, [client, schoolId]);

  const selectedClass = classes.find(item => item.id === selectedClassId) ?? null;
  const classStudents = useMemo(() => {
    if (!selectedClassId) return [];
    return students.filter(student => student.class_id === selectedClassId || (!student.class_id && student.class_name === selectedClass?.class_name && (student.level ?? '') === (selectedClass?.level ?? '')));
  }, [students, selectedClassId, selectedClass]);
  const filteredStudents = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return classStudents;
    return classStudents.filter(student => {
      const assignedClass = classes.find(item => item.id === student.class_id);
      const assignedTeacher = teacherName(assignedClass?.teacher_membership_id ?? null).toLowerCase();
      return [student.full_name, student.class_name ?? '', student.level ?? '', assignedTeacher].some(value => value.toLowerCase().includes(term));
    });
  }, [classStudents, classes, search, teachers]);

  const activeCount = classStudents.filter(student => student.active).length;
  const inactiveCount = classStudents.length - activeCount;
  function teacherName(membershipId: string | null) {
    const teacher = teachers.find(item => item.id === membershipId);
    const profile = Array.isArray(teacher?.profiles) ? teacher?.profiles[0] : teacher?.profiles;
    return profile?.full_name ?? 'Not assigned';
  }
  function resetForm() {
    setShowForm(false); setEditing(null); setFullName(''); setClassId(''); setTeacherMembershipId('');
    setRegistrationProfile(emptyRegistrationProfile); setPhotoFile(null); setExistingPhotoPath('');
    setCollectorName(''); setCollectorPhone(''); setCollectorRelationship(''); setSubjectName(''); setSubjectTeacherId('');
    setShowNewClass(false); setNewClassName(''); setNewClassLevel('');
  }
  function openNewStudent() {
    resetForm(); setShowForm(true); setError(''); setNotice('');
  }
  async function openEditStudent(student: Student) {
    const assignedClass = classes.find(item => item.id === student.class_id);
    setSelectedClassId(student.class_id ?? '');
    setEditing(student); setFullName(student.full_name); setClassId(student.class_id ?? '');
    setTeacherMembershipId(assignedClass?.teacher_membership_id ?? '');
    setRegistrationProfile(emptyRegistrationProfile); setPhotoFile(null); setExistingPhotoPath('');
    const { data } = await client.from('student_profiles').select('admission_number,admission_date,academic_session,date_of_birth,gender,home_address,guardian_name,guardian_phone,guardian_email,guardian_relationship,emergency_contact_name,emergency_contact_phone,emergency_contact_relationship,blood_group,genotype,allergies,medical_history,special_learning_needs,photo_path').eq('school_id',schoolId).eq('student_id',student.id).maybeSingle();
    if (data) { const { photo_path, ...fields } = data as Record<string,string|null>; setRegistrationProfile({ ...emptyRegistrationProfile, ...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v??''])) } as RegistrationProfile); setExistingPhotoPath(photo_path??''); }
    setShowNewClass(false); setShowForm(true); setError(''); setNotice('');
  }
  function changeClass(nextId: string) {
    setClassId(nextId);
    const selected = classes.find(item => item.id === nextId);
    setTeacherMembershipId(selected?.teacher_membership_id ?? '');
  }

  async function saveStudent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const name = fullName.trim();
    if (name.length < 2) { setError('Enter the student’s full name.'); return; }
    if (!teacherMembershipId) { setError('Select the teacher responsible for this student.'); return; }
    if (showNewClass && !newClassName.trim()) { setError('Enter the new class name.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      let selectedClassId = classId;
      let selectedClass = classes.find(item => item.id === classId);
      if (showNewClass) {
        const { data: createdClass, error: classError } = await client.from('school_classes')
          .insert({ school_id: schoolId, class_name: newClassName.trim(), level: newClassLevel.trim(), teacher_membership_id: teacherMembershipId, created_by: userId })
          .select('id,class_name,level,teacher_membership_id').single();
        if (classError || !createdClass) throw new Error(classError?.code === '23505' ? 'That class already exists. Select it from the class list.' : 'The new class could not be created. Please try again.');
        selectedClass = createdClass as SchoolClass;
        selectedClassId = selectedClass.id;
        setClasses(current => [...current, selectedClass!].sort((a,b) => a.class_name.localeCompare(b.class_name)));
      } else {
        if (!selectedClass) throw new Error('Select a class for this student.');
        if (selectedClass.teacher_membership_id !== teacherMembershipId) {
          const { data: updatedClass, error: teacherError } = await client.from('school_classes')
            .update({ teacher_membership_id: teacherMembershipId, updated_at: new Date().toISOString() })
            .eq('id', selectedClass.id).eq('school_id', schoolId)
            .select('id,class_name,level,teacher_membership_id').single();
          if (teacherError || !updatedClass) throw new Error('The class teacher could not be assigned. Please try again.');
          selectedClass = updatedClass as SchoolClass;
          setClasses(current => current.map(item => item.id === selectedClass!.id ? selectedClass! : item));
        }
      }
      const studentValues = {
        full_name: name,
        class_id: selectedClassId,
        class_name: selectedClass?.class_name ?? null,
        level: selectedClass?.level ?? null
      };
      let savedStudentId = editing?.id ?? '';
      if (editing) {
        const { data, error: updateError } = await client.from('students').update(studentValues)
          .eq('id', editing.id).eq('school_id', schoolId)
          .select('id,full_name,class_id,class_name,level,active,created_at').single();
        if (updateError || !data) throw new Error('The student could not be updated. Please check the details and try again.');
        savedStudentId = data.id;
        setStudents(current => current.map(item => item.id === editing.id ? data as Student : item));
      } else {
        const { data, error: insertError } = await client.from('students').insert({ school_id: schoolId, ...studentValues })
          .select('id,full_name,class_id,class_name,level,active,created_at').single();
        if (insertError || !data) throw new Error(insertError?.code === '42501' ? 'Your account is not permitted to add students to this school.' : 'The student could not be saved. Please check the details and try again.');
        savedStudentId = data.id;
        setStudents(current => [...current, data as Student].sort((a,b) => a.full_name.localeCompare(b.full_name)));
      }
      let photoPath = existingPhotoPath || null;
      if (photoFile) {
        if (!['image/jpeg','image/png'].includes(photoFile.type) || photoFile.size > 5 * 1024 * 1024) throw new Error('Choose a JPG or PNG student photo no larger than 5 MB.');
        const ext = photoFile.type === 'image/png' ? 'png' : 'jpg';
        const nextPath = schoolId + '/' + savedStudentId + '/profile-' + crypto.randomUUID() + '.' + ext;
        const { error: photoError } = await client.storage.from('tagin-student-documents').upload(nextPath,photoFile,{contentType:photoFile.type,upsert:false});
        if (photoError) throw new Error('The student was saved, but the photo upload failed. Open Edit student and try the photo again.');
        photoPath = nextPath;
      }
      const p = registrationProfile;
      const { error: profileError } = await client.from('student_profiles').upsert({
        school_id:schoolId,student_id:savedStudentId,admission_number:p.admission_number.trim()||null,
        admission_date:p.admission_date||null,academic_session:p.academic_session.trim()||null,
        date_of_birth:p.date_of_birth||null,gender:p.gender||null,home_address:p.home_address.trim()||null,
        guardian_name:p.guardian_name.trim()||null,guardian_phone:p.guardian_phone.trim()||null,
        guardian_email:p.guardian_email.trim()||null,guardian_relationship:p.guardian_relationship.trim()||null,
        emergency_contact_name:p.emergency_contact_name.trim()||null,emergency_contact_phone:p.emergency_contact_phone.trim()||null,
        emergency_contact_relationship:p.emergency_contact_relationship.trim()||null,blood_group:p.blood_group||null,
        genotype:p.genotype||null,allergies:p.allergies.trim()||null,medical_history:p.medical_history.trim()||null,
        special_learning_needs:p.special_learning_needs.trim()||null,photo_path:photoPath,updated_by:userId,updated_at:new Date().toISOString()
      },{onConflict:'student_id'});
      if (profileError) throw new Error('Student record saved, but the additional profile details could not be saved. Please edit the student and retry.');
      if (!editing && collectorName.trim()) {
        const { error: collectorError } = await client.from('authorized_collectors').insert({
          school_id:schoolId,student_id:savedStudentId,full_name:collectorName.trim(),
          phone:collectorPhone.trim()||null,relationship:collectorRelationship.trim()||null,
          standing:true,authorization_type:'ongoing',status:'active',created_by:userId
        });
        if (collectorError) throw new Error('Student and profile saved, but the authorised pickup person could not be added. Add them from Advanced Options.');
      }
      if (subjectName.trim() && subjectTeacherId) {
        const { error: subjectError } = await client.from('student_subject_teachers').upsert({
          school_id:schoolId,student_id:savedStudentId,subject_name:subjectName.trim(),
          teacher_membership_id:subjectTeacherId,assigned_by:userId
        },{onConflict:'student_id,subject_name'});
        if (subjectError) throw new Error('Student saved, but the subject teacher assignment could not be saved. Add it again from the student record.');
      }
      setNotice(editing ? 'Student details, profile and class assignment saved.' : 'Student registered with profile and class assignment.');
      resetForm();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The student could not be saved.');
    } finally { setBusy(false); }
  }

  async function toggleStudent(student: Student) {
    setBusy(true); setError(''); setNotice('');
    const { data, error: updateError } = await client.from('students').update({ active: !student.active })
      .eq('id', student.id).eq('school_id', schoolId)
      .select('id,full_name,class_id,class_name,level,active,created_at').single();
    if (updateError) setError('We could not update this student’s status. Please try again.');
    else if (data) {
      setStudents(current => current.map(item => item.id === student.id ? data as Student : item));
      setNotice(data.active ? 'Student reactivated.' : 'Student marked inactive. Their records have been preserved.');
    }
    setBusy(false);
  }

  async function issueClassQrPasses() {
    if (!selectedClassId || busy || !selectedClass) return;
    const roster = classStudents.filter(item => item.active);
    if (!roster.length) { setError('There are no active students in this class to generate QR passes for.'); return; }
    setBusy(true); setError(''); setNotice(''); setBulkQrStudents([]);
    try {
      const issued = await Promise.all(roster.map(async student => {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        const candidateToken = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(candidateToken));
        const candidateHash = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
        const { data, error } = await client.rpc('get_or_create_student_qr', {
          p_student_id: student.id, p_token: candidateToken, p_token_hash: candidateHash
        });
        if (error || typeof data?.token !== 'string') throw new Error('A secure QR pass could not be prepared for ' + student.full_name + '.');
        if (typeof data?.reference_code !== 'string') throw new Error('An anonymous student reference could not be prepared.');
        return { student, token: data.token as string, referenceCode: data.reference_code as string };
      }));
      setBulkQrStudents(issued.map(item => ({ id: item.student.id, full_name: item.student.full_name, class_name: item.student.class_name ?? selectedClass.class_name, level: item.student.level ?? selectedClass.level, token: item.token, reference_code: item.referenceCode })));
      setNotice('The class QR cards are ready. Existing student references were kept unchanged.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Class QR passes could not be generated.');
    } finally { setBusy(false); }
  }

  async function issueStudentQr(student: Student) {
    if (!student.active || busy) return;
    if (!window.confirm('Replace this student’s QR reference? The old QR will stop working, and the new QR will be shared with the parent dashboard.')) return;
    setBusy(true); setError(''); setNotice(''); setQrStudent(null); setQrToken(''); setQrReferenceCode('');
    try {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
      const tokenHash = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
      const { data, error: replaceError } = await client.rpc('replace_student_qr', {
        p_student_id: student.id, p_token: token, p_token_hash: tokenHash
      });
      if (replaceError || typeof data?.token !== 'string') throw new Error(replaceError?.message || 'The student QR tag could not be replaced. Check administrator access and try again.');
      if (typeof data.reference_code !== 'string') throw new Error('The anonymous student reference could not be prepared.');
      setQrStudent(student); setQrToken(data.token); setQrReferenceCode(data.reference_code);
      setNotice('The student QR reference has been replaced. All older codes are now revoked.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The student QR code could not be issued.');
    } finally { setBusy(false); }
  }

  return <section className="student-directory">
    <div className="student-page-heading">
      <div><button className="back-link" type="button" onClick={onBack}><ArrowLeft size={16}/> Back to dashboard</button><p className="eyebrow">SCHOOL OPERATIONS</p><h1>Student Management</h1><p className="muted">{schoolName} · One place to register students and assign their class and teacher.</p></div>
      <div className="student-management-heading-actions">{onOpenAdvanced && <button className="secondary-button" type="button" onClick={onOpenAdvanced}>Advanced options <ArrowLeft size={15} style={{ transform: "rotate(180deg)" }}/></button>}<button className="primary-button add-student-button" type="button" onClick={openNewStudent}><Plus size={17}/> Add student</button></div>
    </div>

    <section className="student-bulk-qr-panel student-class-overview">
      <div><p className="eyebrow">CLASS REGISTER</p><h2>{selectedClass ? selectedClass.class_name + (selectedClass.level ? " · " + selectedClass.level : "") : "Choose a class"}</h2><p className="muted">{selectedClass ? "Showing only students assigned to this class." : "Select a class to view its students, teacher and QR card options."}</p></div>
      <div className="student-bulk-qr-controls">
        <label className="student-class-select-label" htmlFor="student-register-class">Select class</label>
        <select id="student-register-class" aria-label="Select class to view student register" value={selectedClassId} onChange={event => {setSelectedClassId(event.target.value);setSearch("");setError("");setNotice("");setBulkQrStudents([]);}}><option value="">Choose a class</option>{classes.map(item => <option key={item.id} value={item.id}>{item.class_name}{item.level ? " · " + item.level : ""}</option>)}</select>
        <button className="primary-button" type="button" disabled={busy || !selectedClassId || activeCount === 0} onClick={() => void issueClassQrPasses()}><QrCode size={16}/>{busy ? "Generating…" : "Generate class QR cards"}</button>
      </div>
    </section>

    {selectedClass ? <div className="student-summary student-class-summary">
      <div><span className="student-summary-icon"><Users size={19}/></span><strong>{classStudents.length}</strong><span>Students in {selectedClass.class_name}</span></div>
      <div><span className="student-summary-icon"><UserRound size={19}/></span><strong>{activeCount}</strong><span>Active students</span></div>
      <div><span className="student-summary-icon"><BookOpen size={19}/></span><strong>{inactiveCount}</strong><span>Inactive students</span></div>
    </div> : <div className="student-empty student-class-prompt">Select a class above. The student totals, teacher and student list will update to that class only.</div>}

    {showForm && <form className="student-form" onSubmit={saveStudent}>
      <div className="student-form-heading"><div><p className="eyebrow">{editing ? 'UPDATE STUDENT' : 'NEW STUDENT'}</p><h2>{editing ? 'Edit student details' : 'Add a student'}</h2><p>Complete the student details and assignments here. You do not need to visit another page.</p></div><button className="student-row-action" type="button" onClick={resetForm} aria-label="Close student form"><X size={17}/></button></div>
      <div className="student-form-grid"><div className="student-form-field-wide"><label htmlFor="student-full-name">Student full name</label><input id="student-full-name" value={fullName} onChange={event => setFullName(event.target.value)} placeholder="Enter full name" minLength={2} maxLength={160} required/></div>
      <div><label>Admission number</label><input maxLength={60} value={registrationProfile.admission_number} onChange={e=>setRegistrationProfile(p=>({...p,admission_number:e.target.value}))} placeholder="School admission number"/></div>
      <div><label>Admission date</label><input type="date" value={registrationProfile.admission_date} onChange={e=>setRegistrationProfile(p=>({...p,admission_date:e.target.value}))}/></div>
      <div><label>Academic session</label><input maxLength={40} value={registrationProfile.academic_session} onChange={e=>setRegistrationProfile(p=>({...p,academic_session:e.target.value}))} placeholder="e.g. 2026/2027"/></div>
      <div><label>Date of birth</label><input type="date" value={registrationProfile.date_of_birth} onChange={e=>setRegistrationProfile(p=>({...p,date_of_birth:e.target.value}))}/></div>
      <div><label>Gender</label><select value={registrationProfile.gender} onChange={e=>setRegistrationProfile(p=>({...p,gender:e.target.value}))}><option value="">Select gender</option><option value="female">Female</option><option value="male">Male</option><option value="prefer_not_to_say">Prefer not to say</option></select></div>
      <div><label>Student photo (JPG/PNG, max 5 MB)</label><input type="file" accept="image/jpeg,image/png" onChange={e=>setPhotoFile(e.target.files?.[0]??null)}/>{existingPhotoPath&&<small>Photo already on file. Choose another to replace it.</small>}</div>
      {!showNewClass ? <div><label htmlFor="student-class">Assign class</label><select id="student-class" value={classId} onChange={event => changeClass(event.target.value)} required><option value="">Choose a class</option>{classes.map(item => <option key={item.id} value={item.id}>{item.class_name}{item.level ? ' · ' + item.level : ''}</option>)}</select>{canManageClasses && <button className="student-inline-link" type="button" onClick={() => {setShowNewClass(true);setClassId('');setTeacherMembershipId('');}}>+ Add a new class</button>}</div> : <div><label htmlFor="new-student-class">New class name</label><input id="new-student-class" value={newClassName} onChange={event => setNewClassName(event.target.value)} placeholder="e.g. Primary 4" maxLength={80} required/><label htmlFor="new-student-level">Level / section (optional)</label><input id="new-student-level" value={newClassLevel} onChange={event => setNewClassLevel(event.target.value)} placeholder="e.g. Blue" maxLength={80}/><button className="student-inline-link" type="button" onClick={() => {setShowNewClass(false);setNewClassName('');setNewClassLevel('');}}>Choose an existing class instead</button></div>}
      <div><label htmlFor="student-teacher">Assign class teacher</label><select id="student-teacher" value={teacherMembershipId} onChange={event => setTeacherMembershipId(event.target.value)} required><option value="">Choose a teacher</option>{teachers.map(teacher => {const profile = Array.isArray(teacher.profiles) ? teacher.profiles[0] : teacher.profiles;return <option key={teacher.id} value={teacher.id}>{profile?.full_name ?? 'Teacher'}</option>;})}</select>{teachers.length === 0 && <p className="student-field-hint">Add a teacher in Staff management before assigning this student.</p>}</div>
      <div><label>Subject (optional)</label><input maxLength={100} value={subjectName} onChange={e=>setSubjectName(e.target.value)} placeholder="e.g. Mathematics"/></div>
      <div><label>Subject teacher (optional)</label><select value={subjectTeacherId} onChange={e=>setSubjectTeacherId(e.target.value)}><option value="">Choose subject teacher</option>{teachers.map(teacher=>{const profile=Array.isArray(teacher.profiles)?teacher.profiles[0]:teacher.profiles;return <option key={teacher.id} value={teacher.id}>{profile?.full_name??'Teacher'}</option>;})}</select></div>
      <div className="student-form-field-wide"><p className="eyebrow">PARENT / GUARDIAN DETAILS</p></div>
      <div><label>Parent / guardian full name</label><input maxLength={160} value={registrationProfile.guardian_name} onChange={e=>setRegistrationProfile(p=>({...p,guardian_name:e.target.value}))}/></div>
      <div><label>Relationship</label><input maxLength={80} value={registrationProfile.guardian_relationship} onChange={e=>setRegistrationProfile(p=>({...p,guardian_relationship:e.target.value}))} placeholder="e.g. Mother"/></div>
      <div><label>Phone number</label><input type="tel" maxLength={40} value={registrationProfile.guardian_phone} onChange={e=>setRegistrationProfile(p=>({...p,guardian_phone:e.target.value}))}/></div>
      <div><label>Email (optional)</label><input type="email" maxLength={160} value={registrationProfile.guardian_email} onChange={e=>setRegistrationProfile(p=>({...p,guardian_email:e.target.value}))}/></div>
      <div className="student-form-field-wide"><label>Home address</label><textarea rows={2} maxLength={1000} value={registrationProfile.home_address} onChange={e=>setRegistrationProfile(p=>({...p,home_address:e.target.value}))}/></div>
      <div><label>Emergency contact name</label><input maxLength={160} value={registrationProfile.emergency_contact_name} onChange={e=>setRegistrationProfile(p=>({...p,emergency_contact_name:e.target.value}))}/></div>
      <div><label>Emergency contact relationship</label><input maxLength={80} value={registrationProfile.emergency_contact_relationship} onChange={e=>setRegistrationProfile(p=>({...p,emergency_contact_relationship:e.target.value}))}/></div>
      <div><label>Emergency contact phone</label><input type="tel" maxLength={40} value={registrationProfile.emergency_contact_phone} onChange={e=>setRegistrationProfile(p=>({...p,emergency_contact_phone:e.target.value}))}/></div>
      <div className="student-form-field-wide"><p className="eyebrow">HEALTH AND LEARNING SUPPORT</p></div>
      <div><label>Blood group</label><select value={registrationProfile.blood_group} onChange={e=>setRegistrationProfile(p=>({...p,blood_group:e.target.value}))}><option value="">Not provided</option>{['A+','A-','B+','B-','AB+','AB-','O+','O-'].map(v=><option key={v}>{v}</option>)}</select></div>
      <div><label>Genotype</label><select value={registrationProfile.genotype} onChange={e=>setRegistrationProfile(p=>({...p,genotype:e.target.value}))}><option value="">Not provided</option>{['AA','AS','SS','AC','SC','CC','other'].map(v=><option key={v}>{v}</option>)}</select></div>
      <div className="student-form-field-wide"><label>Allergies</label><textarea rows={2} maxLength={2000} value={registrationProfile.allergies} onChange={e=>setRegistrationProfile(p=>({...p,allergies:e.target.value}))} placeholder="List known allergies or write None"/></div>
      <div className="student-form-field-wide"><label>Medical history / health conditions</label><textarea rows={2} maxLength={3000} value={registrationProfile.medical_history} onChange={e=>setRegistrationProfile(p=>({...p,medical_history:e.target.value}))}/></div>
      <div className="student-form-field-wide"><label>Special learning needs</label><textarea rows={2} maxLength={2000} value={registrationProfile.special_learning_needs} onChange={e=>setRegistrationProfile(p=>({...p,special_learning_needs:e.target.value}))}/></div>
      {!editing && <><div className="student-form-field-wide"><p className="eyebrow">AUTHORISED PICKUP PERSON (OPTIONAL)</p></div>
      <div><label>Full name</label><input maxLength={160} value={collectorName} onChange={e=>setCollectorName(e.target.value)} placeholder="Person allowed to collect student"/></div>
      <div><label>Relationship</label><input maxLength={80} value={collectorRelationship} onChange={e=>setCollectorRelationship(e.target.value)} placeholder="e.g. Uncle"/></div>
      <div><label>Phone number</label><input type="tel" maxLength={40} value={collectorPhone} onChange={e=>setCollectorPhone(e.target.value)}/></div></>}</div>
      {classId && !showNewClass && <p className="student-field-hint">The selected teacher becomes the class teacher for this class. Subject teacher assignments are stored separately for this student.</p>}
      <div className="student-form-actions"><button className="secondary-button" type="button" onClick={resetForm}>Cancel</button><button className="primary-button" type="submit" disabled={busy || teachers.length === 0}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Save student'}</button></div>
    </form>}

    {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="student-notice" role="status">{notice}</p>}
    {selectedClass && <div className="student-list-panel"><div className="student-list-heading"><div><h2>{selectedClass.class_name} student register</h2><p>Class teacher: {teacherName(selectedClass.teacher_membership_id)}</p></div><span>{filteredStudents.length} shown</span></div>
      <label className="student-search"><Search size={17}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search student, class or teacher"/></label>
      {loading ? <div className="student-empty">Loading student register…</div> : filteredStudents.length === 0 ? <div className="student-empty">{classStudents.length === 0 ? 'No students have been assigned to this class yet. Add a student and select this class.' : 'No students match your search.'}</div> : <div className="student-table-wrap"><table className="student-table"><thead><tr><th>Student</th><th>Class</th><th>Class teacher</th><th>Status</th><th>QR code</th><th>Action</th></tr></thead><tbody>
        {filteredStudents.map(student => {const assignedClass = classes.find(item => item.id === student.class_id);return <tr key={student.id}><td><strong>{student.full_name}</strong><span className="student-id">Student record</span></td><td>{student.class_name || assignedClass?.class_name || '—'}{student.level || assignedClass?.level ? <span className="student-id">{student.level || assignedClass?.level}</span> : null}</td><td>{teacherName(assignedClass?.teacher_membership_id ?? null)}</td><td><span className={student.active ? 'student-status active' : 'student-status inactive'}>{student.active ? 'Active' : 'Inactive'}</span></td><td><button className="student-row-action student-qr-action" type="button" disabled={busy || !student.active} onClick={() => void issueStudentQr(student)}><QrCode size={14}/> {student.active ? 'Replace QR' : 'Unavailable'}</button></td><td><div className="student-row-actions"><button className="student-row-action" type="button" disabled={busy} onClick={() => openEditStudent(student)}><Pencil size={14}/> Edit</button><button className="student-row-action" type="button" disabled={busy} onClick={() => void toggleStudent(student)}>{student.active ? 'Deactivate' : 'Reactivate'}</button></div></td></tr>;})}
      </tbody></table></div>}
    </div>}
    <p className="student-footnote">Student records are retained when marked inactive. Attendance history is not deleted. Class and teacher assignments can be updated from this page.</p>
    {bulkQrStudents.length > 0 && <BulkStudentQrCards client={client} schoolId={schoolId} schoolName={schoolName} classLabel={selectedClass?.class_name ?? 'Class'} students={bulkQrStudents} canExport={canExport} onClose={() => setBulkQrStudents([])}/> }
    {qrStudent && qrToken && <StudentQrCard token={qrToken} referenceCode={qrReferenceCode} client={client} schoolId={schoolId} canExport={canExport} onClose={() => {setQrStudent(null);setQrToken('');setQrReferenceCode('');}}/>}
  </section>;
}
