import { useEffect,useMemo,useRef,useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { findCachedStudentForToken, listOfflineCheckIns, queueOfflineCheckIn, readAttendanceCache, removeOfflineCheckIn, saveAttendanceCache, updateOfflineCheckIn } from '../lib/offlineAttendance';
import type { PendingOfflineCheckIn } from '../lib/offlineAttendance';
import { ArrowLeft,BusFront,Camera,CheckCircle2,LogIn,LogOut,Search,ShieldCheck,UserRound,X } from 'lucide-react';
type Student={id:string;full_name:string;class_name:string|null;level:string|null;uses_bus?:boolean};
type Event={id:string;student_id:string;event_type:'check_in'|'check_out';created_at:string;collected_by_name:string|null;scanned_by:string};
type Props={client:SupabaseClient;schoolId:string;schoolName:string;actorName:string;canCheckIn:boolean;canCheckOut:boolean;onBack:()=>void;startInScanMode?:boolean;isActive?:boolean};
type DetectedCode={rawValue:string};
type QRDetector={detect:(source:HTMLVideoElement)=>Promise<DetectedCode[]>};
type QRDetectorConstructor=new(options:{formats:string[]})=>QRDetector;
export function AttendanceWorkspace({client,schoolId,schoolName,actorName,canCheckIn,canCheckOut,onBack,startInScanMode=false,isActive=true}:Props){
 const [students,setStudents]=useState<Student[]>([]),[recent,setRecent]=useState<Event[]>([]),[selected,setSelected]=useState<Student|null>(null),[latest,setLatest]=useState<Event|null>(null);
 const [search,setSearch]=useState(''),[loading,setLoading]=useState(true),[checking,setChecking]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [offlinePendingCount,setOfflinePendingCount]=useState(0),[offlineItems,setOfflineItems]=useState<PendingOfflineCheckIn[]>([]);
 const [scanActive,setScanActive]=useState(startInScanMode),[cameraError,setCameraError]=useState('');
 const [pendingPickup,setPendingPickup]=useState<any|null>(null),[pickupBusy,setPickupBusy]=useState(false);
 const [pendingStudentRelease,setPendingStudentRelease]=useState<any|null>(null),[selectedCollectorId,setSelectedCollectorId]=useState(''),[selectedGuardianId,setSelectedGuardianId]=useState('');
 const [pendingBusDeparture,setPendingBusDeparture]=useState<any|null>(null),[pendingDepartureChoice,setPendingDepartureChoice]=useState<Student|null>(null);
 const videoRef=useRef<HTMLVideoElement|null>(null);
 const scannerOnly=startInScanMode;
 useEffect(()=>{
  if(!scanActive||!isActive)return;
  let alive=true,frame=0,stream:MediaStream|null=null,detector:QRDetector|null=null,busyFrame=false;
  const Detector=(window as Window & {BarcodeDetector?:QRDetectorConstructor}).BarcodeDetector;
  async function start(){
   if(!Detector){setCameraError('QR scanning is not supported by this browser. Please use an updated Chrome browser on Android.');return;}
   if(!navigator.mediaDevices?.getUserMedia){setCameraError('Camera access requires a secure browser connection. Open TagIn using its HTTPS address.');return;}
   try{
    stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'}}});
    if(!alive){stream.getTracks().forEach(track=>track.stop());return;}
    if(!videoRef.current)return;
    videoRef.current.srcObject=stream;
    await videoRef.current.play();
    detector=new Detector({formats:['qr_code']});
    const scan=async()=>{
     if(!alive||!detector||!videoRef.current||busyFrame)return;
     busyFrame=true;
     try{
      const codes=await detector.detect(videoRef.current);
      if(alive&&codes.length&&codes[0].rawValue){alive=false;setScanActive(false);void resolveScannedCode(codes[0].rawValue);}
     }catch{ /* Ignore transient camera frames and keep scanning. */ }
     finally{busyFrame=false;}
     if(alive)frame=requestAnimationFrame(scan);
    };
    frame=requestAnimationFrame(scan);
   }catch(e){
    setCameraError(e instanceof Error&&e.name==='NotAllowedError'?'Camera permission was denied. Allow camera access in your browser settings and try again.':'The camera could not be opened. Check that no other app is using it.');
   }
  }
  void start();
  return()=>{alive=false;cancelAnimationFrame(frame);stream?.getTracks().forEach(track=>track.stop());if(videoRef.current)videoRef.current.srcObject=null;};
 },[scanActive,isActive]);
 async function resolveScannedCode(rawValue:string){
  setCameraError('');setError('');setNotice('');
  let token=rawValue.trim();
  if(/^https?:\/\//i.test(token)){
   try{
    const scannedUrl=new URL(token);
    if(scannedUrl.origin==='https://tagin.smartschoolpro2026.workers.dev'&&scannedUrl.pathname==='/scan'){
     token=scannedUrl.searchParams.get('code')||'';
    }
   }catch{ /* Continue with the original scanned value. */ }
  }
  if(token.toUpperCase().startsWith('TAGIN-PICKUP:')){
   if(!navigator.onLine){setCameraError('Internet connection is required to verify pickup. Do not release a student.');return;}
   const pickupToken=token.slice('TAGIN-PICKUP:'.length).trim();
   if(!pickupToken){setCameraError('This pickup QR is empty.');return;}
   try{
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(pickupToken));
    const tokenHash=Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,'0')).join('');
    const {data,error:previewError}=await client.rpc('preview_parent_pickup',{p_school_id:schoolId,p_token_hash:tokenHash});
    if(previewError||!data){setCameraError(previewError?.message||'This pickup pass could not be verified.');return;}
    const {data:signed}=await client.storage.from('tagin-pickup-photos').createSignedUrl(data.photo_path,300);
    setPendingPickup({...data,tokenHash,photoUrl:signed?.signedUrl??''});
   }catch{setCameraError('The pickup pass could not be verified. Please try again.');}
   return;
  }
  if(token.toUpperCase().startsWith('TAGIN:'))token=token.slice(6).trim();
  if(!token){setCameraError('This QR code is empty.');return;}
  try{
   const bytes=new TextEncoder().encode(token);
   const digest=await crypto.subtle.digest('SHA-256',bytes);
   const tokenHash=Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,'0')).join('');
   if(!navigator.onLine){const {data:{session}}=await client.auth.getSession();const user=session?.user;if(!user){setCameraError('Sign in again before recording an offline check-in.');return;}const cachedStudentId=await findCachedStudentForToken(user.id,schoolId,tokenHash);const cachedStudent=students.find(item=>item.id===cachedStudentId);if(!cachedStudentId||!cachedStudent){setCameraError('This QR code is not in the saved school register on this device. Connect to the internet before checking in.');return;}await queueOfflineCheckIn({school_id:schoolId,user_id:user.id,student_id:cachedStudentId,token_hash:tokenHash,captured_at:new Date().toISOString()});const queuedItems=await listOfflineCheckIns(user.id,schoolId);setOfflineItems(queuedItems);setOfflinePendingCount(queuedItems.length);setSelected(cachedStudent);setNotice(cachedStudent.full_name+' check-in saved on this device. Pending online verification; do not treat this as a confirmed check-in.');return;}
   const {data:tag,error:tagError}=await client.from('tags').select('id,student_id').eq('school_id',schoolId).eq('token_hash',tokenHash).eq('status','active').maybeSingle();
   if(tagError||!tag){setCameraError('This QR code is not active for this school. Ask the school administrator to verify the student tag.');return;}
   const {data:student,error:studentError}=await client.from('students').select('id,full_name,class_name,level,uses_bus').eq('id',tag.student_id).eq('school_id',schoolId).eq('active',true).maybeSingle();
   if(studentError||!student){setCameraError('The QR code does not match an active student in this school.');return;}
   setScanActive(false);
   const verifiedStudent=student as Student;
   const {data:latestEvent,error:latestError}=await client.from('scan_events').select('id,student_id,event_type,created_at,collected_by_name,scanned_by').eq('school_id',schoolId).eq('student_id',verifiedStudent.id).in('event_type',['check_in','check_out']).order('created_at',{ascending:false}).limit(1).maybeSingle();
   if(latestError){setCameraError('Could not verify the student’s latest attendance status. Please try again.');return;}
   if(latestEvent?.event_type!=='check_in'){
    const {data:checkInEvent,error:checkInError}=await client.rpc('record_attendance_event',{p_school_id:schoolId,p_student_id:verifiedStudent.id,p_event_type:'check_in',p_collected_by_name:null});
    if(checkInError){const m=checkInError.message??'';setCameraError(m.includes('already checked in')?'This student is already checked in.':m.includes('not permitted')?'Your account is not permitted to check students in.':'Check-in could not be recorded. Please try again.');return;}
    const dayStart = new Date(); dayStart.setHours(0,0,0,0);
    const {data:busArrival}=await client.from('transport_events')
     .select('created_at,transport_routes(name)')
     .eq('school_id',schoolId).eq('student_id',verifiedStudent.id)
     .eq('event_type','arrived_at_school').gte('created_at',dayStart.toISOString())
     .order('created_at',{ascending:false}).limit(1).maybeSingle();
    const routeName=(busArrival as any)?.transport_routes?.name;
    const arrivalLabel=busArrival ? 'Arrived by school bus'+(routeName?' · '+routeName:'') : verifiedStudent.uses_bus ? 'No bus drop-off recorded · verify independent arrival' : 'Independent arrival';
    const arrivalTime=new Date((checkInEvent as Event).created_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
    setSelected(verifiedStudent);setLatest(checkInEvent as Event);setNotice(verifiedStudent.full_name+' checked in successfully at '+arrivalTime+'. '+arrivalLabel+'.');await refreshRecent();return;
   }
   const checkedInTime=new Date(latestEvent.created_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
   setSelected(verifiedStudent);setLatest(latestEvent as Event);
   setPendingDepartureChoice(verifiedStudent);
   setNotice(verifiedStudent.full_name+' is already checked in at '+checkedInTime+'. No new arrival was recorded.');
   return;
  }catch{
   setCameraError('The QR code could not be verified. Please try again.');
  }
 }

 async function beginDepartureVerification(student:Student){
  if(!navigator.onLine){setError('Internet connection is required to verify pickup. Do not release a student.');return;}
  setPendingDepartureChoice(null);setError('');setNotice('');
  const {data:busAssignments,error:busAssignmentError}=await client.from('transport_route_students')
   .select('route_id,transport_routes(name)')
   .eq('school_id',schoolId).eq('student_id',student.id).eq('active',true).limit(1);
  if(busAssignmentError){setError('The student bus assignment could not be verified. Please try again.');return;}
  if(busAssignments?.length){
   const busAssignment=busAssignments[0] as any;
   setSelected(student);setSelectedCollectorId('');setSelectedGuardianId('');
   setPendingBusDeparture({...student,routeId:busAssignment.route_id,routeName:busAssignment.transport_routes?.name||'Assigned school bus'});
   setNotice('Choose how '+student.full_name+' is leaving school.');
   return;
  }
  const {data:pickupData,error:pickupLookupError}=await client.rpc('preview_student_pickup',{p_school_id:schoolId,p_student_id:student.id});
  if(pickupLookupError){setError(pickupLookupError.message||'Pickup authorisation could not be loaded.');return;}
  const collectors=await Promise.all((pickupData?.authorized_collectors??[]).map(async (item:any)=>{if(!item.photo_path)return item;const {data:signed}=await client.storage.from('tagin-pickup-photos').createSignedUrl(item.photo_path,300);return {...item,photoUrl:signed?.signedUrl??''};}));
  const guardians=await Promise.all((pickupData?.guardians??[]).map(async (item:any)=>{if(!item.photo_path)return item;const {data:signed}=await client.storage.from('tagin-pickup-photos').createSignedUrl(item.photo_path,300);return {...item,photoUrl:signed?.signedUrl??''};}));
  setSelected(student);setSelectedCollectorId(collectors[0]?.collector_id??'');setSelectedGuardianId(guardians[0]?.guardian_id??'');
  setPendingStudentRelease({...student,...pickupData,authorized_collectors:collectors,guardians});
  setNotice('Verify the collector before checkout.');
 }
 async function confirmBusDeparture(){
  if(!navigator.onLine){setError('Internet connection is required to verify pickup. Do not release a student.');return;}
  const pending=pendingBusDeparture;if(!pending||pickupBusy)return;
  setPickupBusy(true);setError('');setNotice('');
  const {data,error:e}=await client.rpc('record_attendance_event',{
   p_school_id:schoolId,p_student_id:pending.id,p_event_type:'check_out',
   p_collected_by_name:'School bus - '+pending.routeName
  });
  if(e){setError(e.message||'School bus departure could not be recorded.');}
  else{
   setPendingBusDeparture(null);setLatest(data as Event);
   setNotice(pending.full_name+' has checked out for '+pending.routeName+'. The driver or assistant must scan again to confirm boarding.');
   await refreshRecent();
  }
  setPickupBusy(false);
 }
 async function continueParentPickup(){
  if(!navigator.onLine){setError('Internet connection is required to verify pickup. Do not release a student.');return;}
  const pending=pendingBusDeparture;if(!pending||pickupBusy)return;
  setPickupBusy(true);setError('');setNotice('');
  const {data:pickupData,error:pickupLookupError}=await client.rpc('preview_student_pickup',{p_school_id:schoolId,p_student_id:pending.id});
  if(pickupLookupError){setError(pickupLookupError.message||'Pickup authorisation could not be loaded.');setPickupBusy(false);return;}
  const collectors=await Promise.all((pickupData?.authorized_collectors??[]).map(async (item:any)=>{if(!item.photo_path)return item;const {data:signed}=await client.storage.from('tagin-pickup-photos').createSignedUrl(item.photo_path,300);return {...item,photoUrl:signed?.signedUrl??''};}));
  const guardians=await Promise.all((pickupData?.guardians??[]).map(async (item:any)=>{if(!item.photo_path)return item;const {data:signed}=await client.storage.from('tagin-pickup-photos').createSignedUrl(item.photo_path,300);return {...item,photoUrl:signed?.signedUrl??''};}));
  setPendingBusDeparture(null);setSelectedCollectorId(collectors[0]?.collector_id??'');setSelectedGuardianId(guardians[0]?.guardian_id??'');
  setPendingStudentRelease({...pending,...pickupData,authorized_collectors:collectors,guardians});
  setNotice('Verify the collector before releasing the student.');
  setPickupBusy(false);
 }
 async function confirmStudentRelease(asParent:boolean){
  if(!navigator.onLine){setError('Internet connection is required to verify pickup. Do not release a student.');return;}
  const pending=pendingStudentRelease;
  if(!pending||pickupBusy)return;
  const guardian=(pending.guardians??[]).find((g:any)=>g.guardian_id===selectedGuardianId);
  const authorised=(pending.authorized_collectors??[]).find((p:any)=>p.collector_id===selectedCollectorId);
  const collectorName=asParent?String(guardian?.guardian_name||'').trim():String(authorised?.collector_name||'').trim();
  if(!collectorName){setError(asParent?'Select a linked parent or guardian.':'Select an active authorised pickup person.');return;}
  setPickupBusy(true);setError('');setNotice('');
  const {error:e}=await client.rpc('record_student_checkout',{
   p_school_id:schoolId,p_student_id:pending.id,
   p_collected_by_type:asParent?'parent':'authorised_pickup',
   p_collected_by_name:collectorName,
   p_authorized_collector_id:asParent?null:authorised.collector_id,
   p_guardian_id:asParent?guardian.guardian_id:null
  });
  if(e){setError(e.message||'The child’s release could not be recorded.');}
  else{
   setPendingStudentRelease(null);
   await choose(pending as Student);
   setNotice(pending.full_name+' has been checked out successfully. '+(asParent?(guardian?.relationship||'Parent / guardian'):(authorised?.relationship||'Authorised pickup') )+' verified.');
   await refreshRecent();
  }
  setPickupBusy(false);
 }
 async function confirmPickupRelease(){
  if(!navigator.onLine){setError('Internet connection is required to verify pickup. Do not release a student.');return;}
  if(!pendingPickup||pickupBusy)return;
  setPickupBusy(true);setError('');setNotice('');
  const {data,error:e}=await client.rpc('complete_parent_pickup',{p_school_id:schoolId,p_token_hash:pendingPickup.tokenHash});
  if(e){setError(e.message||'The pickup pass could not be completed.');}
  else{
   const releasedName=data?.student_name||pendingPickup.student_name;
   const collectorName=data?.collector_name||pendingPickup.collector_name;
   setPendingPickup(null);
   await choose({id:pendingPickup.student_id,full_name:releasedName,class_name:pendingPickup.class_name??null,level:pendingPickup.level??null});
   setNotice(releasedName+' has been released to '+collectorName+'. The one-time pickup pass is now used.');
   await refreshRecent();
  }
  setPickupBusy(false);
 }
 async function refreshRecent(){const {data}=await client.from('scan_events').select('id,student_id,event_type,created_at,collected_by_name,scanned_by').eq('school_id',schoolId).in('event_type',['check_in','check_out']).order('created_at',{ascending:false}).limit(12);setRecent((data??[]) as Event[]);}
 useEffect(()=>{let alive=true;async function load(){setLoading(true);const authUser=navigator.onLine?(await client.auth.getUser()).data.user:(await client.auth.getSession()).data.session?.user;const user=authUser;if(!user){if(alive){setError('Sign in again to access attendance.');setLoading(false);}return;}if(!navigator.onLine){try{const [cached,queued]=await Promise.all([readAttendanceCache(user.id,schoolId),listOfflineCheckIns(user.id,schoolId)]);if(alive){setOfflineItems(queued);setOfflinePendingCount(queued.length);setStudents(cached as Student[]);setNotice('Offline register loaded from this device. New check-ins will remain pending until verified online.');}}catch{if(alive)setError('No saved student register is available offline on this device.');}if(alive)setLoading(false);return;}const [s,e,t]=await Promise.all([client.from('students').select('id,full_name,class_name,level,uses_bus').eq('school_id',schoolId).eq('active',true).order('full_name'),client.from('scan_events').select('id,student_id,event_type,created_at,collected_by_name,scanned_by').eq('school_id',schoolId).in('event_type',['check_in','check_out']).order('created_at',{ascending:false}).limit(12),client.from('tags').select('token_hash,student_id').eq('school_id',schoolId).eq('status','active')]);if(!alive)return;if(s.error)setError('Could not load this school’s student register.');else{setStudents((s.data??[]) as Student[]);if(!t.error)try{await saveAttendanceCache(user.id,schoolId,(s.data??[]) as Student[],(t.data??[]) as Array<{token_hash:string;student_id:string}>);}catch{setNotice('Offline cache could not be refreshed on this device.');}}if(e.error)setError('Attendance history is not available to this account.');else setRecent((e.data??[]) as Event[]);setLoading(false);}void load();return()=>{alive=false;}},[client,schoolId]);
 const filtered=useMemo(()=>{const q=search.trim().toLowerCase();return students.filter(s=>!q||[s.full_name,s.class_name??'',s.level??''].some(v=>v.toLowerCase().includes(q))).slice(0,40)},[students,search]);
 async function choose(s:Student){setSelected(s);setLatest(null);setError('');setNotice('');setChecking(true);const {data,error:e}=await client.from('scan_events').select('id,student_id,event_type,created_at,collected_by_name,scanned_by').eq('school_id',schoolId).eq('student_id',s.id).in('event_type',['check_in','check_out']).order('created_at',{ascending:false}).limit(1).maybeSingle();if(e)setError('Could not verify latest attendance status. No action can be recorded.');else setLatest(data as Event|null);setChecking(false);}
 async function record(action:'check_in'|'check_out'){if(!selected||busy||checking)return;if(action==='check_out'){if(!navigator.onLine){setError('Internet connection is required to verify pickup. Do not release a student.');return;}await beginDepartureVerification(selected);return;}if(!navigator.onLine){const {data:{session}}=await client.auth.getSession();const user=session?.user;if(!user){setError('Sign in again before recording an offline check-in.');return;}try{await queueOfflineCheckIn({school_id:schoolId,user_id:user.id,student_id:selected.id,token_hash:null,captured_at:new Date().toISOString()});const queuedItems=await listOfflineCheckIns(user.id,schoolId);setOfflineItems(queuedItems);setOfflinePendingCount(queuedItems.length);setNotice(selected.full_name+' check-in saved on this device. Pending online verification; do not treat this as a confirmed check-in.');}catch{setError('The offline check-in could not be saved on this device. Please do not assume the student is checked in.');}return;}setBusy(true);setError('');setNotice('');const {data,error:e}=await client.rpc('record_attendance_event',{p_school_id:schoolId,p_student_id:selected.id,p_event_type:'check_in',p_collected_by_name:null});if(e){const m=e.message??'';setError(m.includes('already checked in')?'Duplicate prevented: this student is already checked in.':m.includes('not permitted')?'Your account is not permitted to perform this action.':'Attendance could not be recorded. Please try again.');}else{setLatest(data as Event);setNotice(selected.full_name+' has been checked in successfully.');await refreshRecent();}setBusy(false);}
 async function syncOfflineQueue(){if(!navigator.onLine)return;const {data:{user}}=await client.auth.getUser();if(!user)return;let items;try{items=await listOfflineCheckIns(user.id,schoolId);}catch{return;}setOfflineItems(items);setOfflinePendingCount(items.length);let syncedAny=false;for(const item of items){if(!navigator.onLine)break;if(item.status==='needs_review')continue;const {error:syncError}=await client.rpc('record_offline_check_in',{p_event_id:item.id,p_school_id:item.school_id,p_student_id:item.student_id,p_token_hash:item.token_hash,p_captured_at:item.captured_at});if(!syncError){syncedAny=true;await removeOfflineCheckIn(item.id);setOfflineItems(current=>current.filter(entry=>entry.id!==item.id));setOfflinePendingCount(count=>Math.max(0,count-1));continue;}const reviewCodes=['22023','23505','23514','42501','P0002'];const needsReview=reviewCodes.includes(syncError.code??'');await updateOfflineCheckIn({...item,status:needsReview?'needs_review':'pending',attempts:item.attempts+1,last_error:syncError.message||'Could not verify this offline check-in.'});}try{const refreshed=await listOfflineCheckIns(user.id,schoolId);setOfflineItems(refreshed);setOfflinePendingCount(refreshed.length);}catch{}if(syncedAny){await refreshRecent();if(selected)await choose(selected);}}
 useEffect(()=>{let active=true;const run=()=>{if(active)void syncOfflineQueue();};window.addEventListener('online',run);void run();return()=>{active=false;window.removeEventListener('online',run);};},[client,schoolId]);
 const inside=latest?.event_type==='check_in';
 if(scannerOnly)return <section className="attendance-scanner-only">
  <header className="attendance-scanner-top"><div><p className="eyebrow">TAGIN · STUDENT ATTENDANCE</p><h1>QR Scanner</h1><p>Scan a student’s bag tag to record arrival or verify collection.</p></div><button className="attendance-scanner-exit" type="button" onClick={onBack}><X size={19}/> Close scanner</button></header>
  <div className="attendance-scanner-stage">
   {scanActive?<div className="attendance-camera-frame"><video ref={videoRef} autoPlay muted playsInline/><div className="attendance-camera-guide"><span/></div><p>Position the student’s QR code inside the frame.</p></div>:<div className="attendance-scanner-paused"><Camera size={38}/><strong>{notice||cameraError?'Scan result':'Camera paused'}</strong><p>{notice||cameraError||'Ready for the next student.'}</p><button className="attendance-scan-button" type="button" onClick={()=>{setNotice('');setCameraError('');setScanActive(true);}}><Camera size={18}/> Scan next student</button></div>}
   {cameraError&&<div className="attendance-scanner-toast error" role="alert"><strong>Unable to complete scan</strong><span>{cameraError}</span></div>}
   {notice&&!cameraError&&<div className="attendance-scanner-toast success" role="status"><CheckCircle2 size={22}/><div><strong>{notice}</strong><span>{selected?.class_name||selected?.level||'Attendance updated'}</span></div></div>}
   {pendingDepartureChoice&&<div className="attendance-scanner-modal"><div className="attendance-pickup-verify"><div className="attendance-pickup-photo"><UserRound size={28}/></div><div className="attendance-pickup-details"><p className="eyebrow">ALREADY CHECKED IN</p><h3>{pendingDepartureChoice.full_name}</h3><p>This student is already checked in. No new arrival has been recorded.</p><p>Latest arrival: <strong>{latest?new Date(latest.created_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):'Recorded'}</strong></p><button className="attendance-checkout" type="button" onClick={()=>void beginDepartureVerification(pendingDepartureChoice)}>Begin departure verification</button><button className="attendance-scan-close" type="button" onClick={()=>{setPendingDepartureChoice(null);setNotice('');setScanActive(true);}}>Cancel / scan another student</button></div></div></div>}
   {pendingBusDeparture&&<div className="attendance-scanner-modal"><div className="attendance-pickup-verify"><div className="attendance-pickup-photo"><BusFront size={28}/></div><div className="attendance-pickup-details"><p className="eyebrow">SCHOOL DEPARTURE</p><h3>{pendingBusDeparture.full_name}</h3><p>Assigned route: <strong>{pendingBusDeparture.routeName}</strong></p><p>Confirm the departure method. For a bus departure, gate checkout happens now and the driver or assistant scans again when the student boards.</p><button className="attendance-checkout" type="button" disabled={pickupBusy} onClick={()=>void confirmBusDeparture()}>{pickupBusy?'Recording departure…':'Check out for school bus'}</button><button className="attendance-checkin" type="button" disabled={pickupBusy} onClick={()=>void continueParentPickup()}>Parent / authorised pickup instead</button><button className="attendance-scan-close" type="button" disabled={pickupBusy} onClick={()=>{setPendingBusDeparture(null);setNotice('');setScanActive(true);}}>Cancel</button></div></div></div>}
    {pendingStudentRelease&&<div className="attendance-scanner-modal attendance-release-modal"><div className="attendance-pickup-verify"><div className="attendance-pickup-details">
     <div className="attendance-release-heading"><div><p className="eyebrow">DEPARTURE VERIFICATION</p><h3>{pendingStudentRelease.full_name}</h3><small>{pendingStudentRelease.class_name||pendingStudentRelease.level||'Student'}</small></div><span className={'attendance-release-status '+(pendingStudentRelease.is_checked_in?'active':'inactive')}>{pendingStudentRelease.is_checked_in?'Checked in':'Not checked in'}</span></div>
     {!pendingStudentRelease.is_checked_in&&<p className="attendance-pickup-warning">Student is not checked in. Pickup cannot be confirmed.</p>}
     {(pendingStudentRelease.authorized_collectors??[]).length>0&&<section className="attendance-pickup-auth-section"><h4 className="attendance-pickup-auth-title">PICKUP AUTHORISATION</h4>{pendingStudentRelease.authorized_collectors.map((p:any)=><label className="attendance-collector-option attendance-authorised-person" key={p.collector_id}><input type="radio" name="tagin-authorised-collector-scanner" checked={selectedCollectorId===p.collector_id} onChange={()=>setSelectedCollectorId(p.collector_id)}/>{p.photoUrl?<img className="attendance-collector-photo" src={p.photoUrl} alt={'Registered photo of '+p.collector_name}/>:<span className="attendance-collector-no-photo"><UserRound size={24}/></span>}<span className="attendance-collector-copy"><strong>{p.relationship||'Authorised pickup'} — {p.collector_name}</strong><small>{p.authorization_type==='ongoing'?'Ongoing authorisation':p.expires_at?'Temporary · expires '+new Date(p.expires_at).toLocaleDateString():'Temporary authorisation'}</small></span></label>)}<button className="attendance-checkout" type="button" disabled={pickupBusy||!pendingStudentRelease.is_checked_in||!selectedCollectorId} onClick={()=>void confirmStudentRelease(false)}>Confirm pickup</button></section>}
     {(pendingStudentRelease.guardians??[]).length>0&&<section className="attendance-pickup-auth-section attendance-parent-pickup-section"><h4 className="attendance-pickup-auth-title">PARENT / GUARDIAN PICKUP</h4>{pendingStudentRelease.guardians.map((g:any)=><label className="attendance-collector-option attendance-parent-option" key={g.guardian_id}><input type="radio" name="tagin-parent-guardian-scanner" checked={selectedGuardianId===g.guardian_id} onChange={()=>setSelectedGuardianId(g.guardian_id)}/><span className="attendance-collector-copy"><strong>{g.relationship||'Parent / guardian'}</strong></span></label>)}<button className="attendance-checkin" type="button" disabled={pickupBusy||!pendingStudentRelease.is_checked_in||!selectedGuardianId} onClick={()=>void confirmStudentRelease(true)}>Confirm parent pickup</button></section>}
     {(pendingStudentRelease.guardians??[]).length===0&&(pendingStudentRelease.authorized_collectors??[]).length===0&&<p className="attendance-pickup-warning">NO ACTIVE PICKUP AUTHORISATION FOUND. Contact the school office before releasing the student.</p>}
     <button className="attendance-scan-close" type="button" disabled={pickupBusy} onClick={()=>{setPendingStudentRelease(null);setCameraError('');setNotice('');setScanActive(true);}}>Cancel / scan again</button>
    </div></div></div>}
   {pendingPickup&&<div className="attendance-scanner-modal"><div className="attendance-pickup-verify"><div className="attendance-pickup-photo">{pendingPickup.photoUrl?<img src={pendingPickup.photoUrl} alt={pendingPickup.collector_name}/>:<UserRound size={28}/>}</div><div className="attendance-pickup-details"><p className="eyebrow">ONE-TIME PICKUP PASS VERIFIED</p><h3>{pendingPickup.collector_name}</h3><p>Collecting: <strong>{pendingPickup.student_name}</strong></p>{pendingPickup.relationship&&<p>Relationship: {pendingPickup.relationship}</p>}<p className="attendance-pickup-warning">Compare the photo and identity before releasing the student.</p><button className="attendance-checkout" type="button" disabled={pickupBusy} onClick={()=>void confirmPickupRelease()}>{pickupBusy?'Recording checkout…':'Confirm child release'}</button><button className="attendance-scan-close" type="button" disabled={pickupBusy} onClick={()=>{setPendingPickup(null);setScanActive(true);}}>Cancel / scan again</button></div></div></div>}
  </div>
 </section>;
 return <section className="attendance-workspace">
  <div className="attendance-heading"><button className="back-link" type="button" onClick={onBack}><ArrowLeft size={16}/> Back to dashboard</button><p className="eyebrow">CORE ATTENDANCE · {schoolName}</p><h1>Student check-in &amp; check-out</h1><p className="muted">Find a student, confirm their identity and record their arrival or departure.</p></div>
  {(canCheckIn||canCheckOut)&&<section className="attendance-scan-card">
   <div className="attendance-scan-copy"><span className="attendance-scan-icon"><Camera size={21}/></span><div><h2>Scan student QR code</h2><p>Use your phone camera to identify a student securely. The code is checked against this school’s active tags.</p></div></div>
   {!scanActive?<button className="attendance-scan-button" type="button" onClick={()=>{setCameraError('');setScanActive(true);}}><Camera size={18}/> Open QR scanner</button>:<button className="attendance-scan-close" type="button" onClick={()=>setScanActive(false)}><X size={17}/> Close scanner</button>}
   {scanActive&&<div className="attendance-camera-frame"><video ref={videoRef} autoPlay muted playsInline/><div className="attendance-camera-guide"><span/></div><p>Hold the student’s QR code inside the frame.</p></div>}
   {cameraError&&<p className="form-error" role="alert">{cameraError}</p>}
  {pendingDepartureChoice&&<div className="attendance-pickup-verify"><div className="attendance-pickup-details"><p className="eyebrow">ALREADY CHECKED IN</p><h3>{pendingDepartureChoice.full_name}</h3><p>No new arrival was recorded. Latest arrival: <strong>{latest?new Date(latest.created_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):'Recorded'}</strong></p><button className="attendance-checkout" type="button" onClick={()=>void beginDepartureVerification(pendingDepartureChoice)}>Begin departure verification</button><button className="attendance-scan-close" type="button" onClick={()=>setPendingDepartureChoice(null)}>Cancel</button></div></div>}
  {pendingBusDeparture&&<div className="attendance-pickup-verify"><div className="attendance-pickup-photo"><BusFront size={28}/></div><div className="attendance-pickup-details"><p className="eyebrow">SCHOOL DEPARTURE</p><h3>{pendingBusDeparture.full_name}</h3><p>Assigned route: <strong>{pendingBusDeparture.routeName}</strong></p><p>Choose the correct departure method. Bus departure must be followed by a driver or assistant boarding scan.</p><button className="attendance-checkout" type="button" disabled={pickupBusy} onClick={()=>void confirmBusDeparture()}>{pickupBusy?'Recording departure…':'Check out for school bus'}</button><button className="attendance-checkin" type="button" disabled={pickupBusy} onClick={()=>void continueParentPickup()}>Parent / authorised pickup instead</button><button className="attendance-scan-close" type="button" disabled={pickupBusy} onClick={()=>setPendingBusDeparture(null)}>Cancel</button></div></div>}
  {pendingStudentRelease&&<div className="attendance-pickup-verify attendance-departure-verify">
   <div className="attendance-pickup-details">
    <div className="attendance-release-heading">
     <div><p className="eyebrow">DEPARTURE VERIFICATION</p><h3>{pendingStudentRelease.full_name}</h3></div>
     <span className={'attendance-release-status '+(pendingStudentRelease.is_checked_in?'active':'inactive')}>{pendingStudentRelease.is_checked_in?'Checked in':'Not checked in'}</span>
    </div>
    {!pendingStudentRelease.is_checked_in&&<p className="attendance-pickup-warning">Student is not checked in. Pickup cannot be confirmed.</p>}
    {(pendingStudentRelease.authorized_collectors??[]).length>0&&<section className="attendance-pickup-auth-section">
     <h4 className="attendance-pickup-auth-title">PICKUP AUTHORISATION</h4>
     <p className="attendance-pickup-auth-subtitle">Select the authorised person and verify their photo.</p>
     {pendingStudentRelease.authorized_collectors.map((p:any)=><label className="attendance-collector-option attendance-authorised-person" key={p.collector_id}>
      <input type="radio" name="tagin-authorised-collector" checked={selectedCollectorId===p.collector_id} onChange={()=>setSelectedCollectorId(p.collector_id)}/>
      {p.photoUrl?<img className="attendance-collector-photo" src={p.photoUrl} alt={'Registered photo of '+p.collector_name}/>:<span className="attendance-collector-no-photo"><UserRound size={28}/></span>}
      <span className="attendance-collector-copy"><strong>{p.relationship||'Authorised pickup'} — {p.collector_name}</strong><small>{p.authorization_type==='ongoing'?'Ongoing authorisation':'Temporary authorisation'}</small></span>
     </label>)}
     <button className="attendance-checkout" type="button" disabled={pickupBusy||!pendingStudentRelease.is_checked_in||!selectedCollectorId} onClick={()=>void confirmStudentRelease(false)}>{pickupBusy?'Recording…':'Confirm pickup'}</button>
    </section>}
    {(pendingStudentRelease.guardians??[]).length>0&&<section className="attendance-pickup-auth-section attendance-parent-pickup-section">
     <h4 className="attendance-pickup-auth-title">PARENT / GUARDIAN PICKUP</h4>
     {pendingStudentRelease.guardians.map((g:any)=><label className="attendance-collector-option attendance-parent-option" key={g.guardian_id}><input type="radio" name="tagin-parent-guardian" checked={selectedGuardianId===g.guardian_id} onChange={()=>setSelectedGuardianId(g.guardian_id)}/><span className="attendance-collector-copy"><strong>{g.relationship||'Parent / guardian'}</strong></span></label>)}
     <button className="attendance-checkin" type="button" disabled={pickupBusy||!pendingStudentRelease.is_checked_in||!selectedGuardianId} onClick={()=>void confirmStudentRelease(true)}>{pickupBusy?'Recording…':'Confirm parent pickup'}</button>
    </section>}
    {(pendingStudentRelease.guardians??[]).length===0&&(pendingStudentRelease.authorized_collectors??[]).length===0&&<p className="attendance-pickup-warning">NO ACTIVE PICKUP AUTHORISATION FOUND. Contact the school office before releasing the student.</p>}
    <button className="attendance-scan-close" type="button" disabled={pickupBusy} onClick={()=>setPendingStudentRelease(null)}>Cancel</button>
   </div>
  </div>}
   {pendingPickup&&<div className="attendance-pickup-verify">
    <div className="attendance-pickup-photo">{pendingPickup.photoUrl?<img src={pendingPickup.photoUrl} alt={pendingPickup.collector_name}/>:<UserRound size={28}/>}</div>
    <div className="attendance-pickup-details"><p className="eyebrow">ONE-TIME PICKUP PASS VERIFIED</p><h3>{pendingPickup.collector_name}</h3><p>Collecting: <strong>{pendingPickup.student_name}</strong></p>{pendingPickup.relationship&&<p>Relationship: {pendingPickup.relationship}</p>}{pendingPickup.phone&&<p>Phone: {pendingPickup.phone}</p>}<p className="attendance-pickup-warning">Check the photo and identity before releasing the student. Confirming will check the child out and permanently use this QR.</p><button className="attendance-checkout" type="button" disabled={pickupBusy} onClick={()=>void confirmPickupRelease()}>{pickupBusy?'Completing release…':'Confirm child release'}</button><button className="attendance-scan-close" type="button" disabled={pickupBusy} onClick={()=>setPendingPickup(null)}>Cancel</button></div>
   </div>}
  </section>}

  <div className="attendance-layout"><div className="attendance-search-panel"><div className="attendance-panel-title"><div><h2>Find a student</h2><p>Search by name, class or level.</p></div><span className="attendance-count">{students.length} active</span></div><label className="attendance-search"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search student register…"/></label><div className="attendance-student-results">{loading?<p className="attendance-empty">Loading students…</p>:filtered.length===0?<p className="attendance-empty">No matching active students.</p>:filtered.map(s=><button type="button" key={s.id} className={'attendance-student '+(selected?.id===s.id?'selected':'')} onClick={()=>void choose(s)}><span className="attendance-avatar"><UserRound size={18}/></span><span className="attendance-student-copy"><strong>{s.full_name}</strong><small>{s.class_name||'Class not set'}{s.level?' · '+s.level:''}</small></span><span>›</span></button>)}</div></div>
  <div className="attendance-action-panel">{!selected?<div className="attendance-placeholder"><ShieldCheck size={30}/><h2>Select a student</h2><p>The latest attendance state will appear here before an action is recorded.</p></div>:<><div className="attendance-selected-head"><span className="attendance-avatar large"><UserRound size={24}/></span><div><p className="eyebrow">STUDENT IDENTITY</p><h2>{selected.full_name}</h2><p>{selected.class_name||'Class not set'}{selected.level?' · '+selected.level:''}</p></div></div><div className={'attendance-state '+(checking?'pending':inside?'inside':'outside')}>{checking?'Checking latest attendance…':inside?'Currently checked in':latest?'Last action: checked out':'No attendance record yet'}{latest&&!checking?' · '+new Date(latest.created_at).toLocaleString([], {dateStyle:'medium',timeStyle:'short'}):''}</div><div className="attendance-action-buttons">{canCheckIn&&<button className="attendance-checkin" type="button" disabled={busy||checking||inside} onClick={()=>void record('check_in')}><LogIn size={18}/>{busy?'Recording…':'Check student in'}</button>}{canCheckOut&&<button className="attendance-checkout" type="button" disabled={busy||checking||!inside} onClick={()=>void beginDepartureVerification(selected)}><LogOut size={18}/>Verify pickup</button>}</div><p className="attendance-actor">Staff account: <strong>{actorName}</strong></p></>}{error&&<p className="form-error" role="alert">{error}</p>}{notice&&<p className="student-notice" role="status">{notice}</p>}</div></div>
  <div className="attendance-recent-panel"><div className="student-list-heading"><div><h2>Recent attendance activity</h2><p>Latest school arrival and departure records.</p></div><span>{recent.length} events</span></div>{recent.length===0?<p className="attendance-empty">No attendance activity recorded yet.</p>:<div className="attendance-recent-list">{recent.map(e=>{const s=students.find(x=>x.id===e.student_id);return <div className="attendance-recent-row" key={e.id}><span className={'attendance-event-icon '+e.event_type}><CheckCircle2 size={16}/></span><span className="attendance-recent-copy"><strong>{s?.full_name??'Student record'}</strong><small>{e.event_type==='check_in'?'School check-in':'School check-out · Collected by '+(e.collected_by_name??'Not recorded')}</small></span><time>{new Date(e.created_at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</time></div>})}</div>}</div>
  {offlinePendingCount>0&&<div className="attendance-state pending" role="status"><strong>{offlinePendingCount} offline check-in{offlinePendingCount===1?'':'s'} saved on this device.</strong>{offlineItems.map(item=><p key={item.id}>{students.find(student=>student.id===item.student_id)?.full_name||'Student'} — {item.status==='needs_review'?'Needs staff review: '+(item.last_error||'conflicting attendance record'):'Pending online verification'}</p>)}</div>}
  <p className="attendance-footnote">Every action is attributed to the signed-in staff account. Offline mode supports arrival check-in only. Checkout and pickup verification require an internet connection.</p>
 </section>;
}