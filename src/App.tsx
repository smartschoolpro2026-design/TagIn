import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowRight, Bell, BookOpen, CheckCircle2, ClipboardList, GraduationCap, HeartHandshake, ShieldCheck,
  Eye, EyeOff, LogOut, QrCode, Users, Search, Plus, ChevronLeft, ChevronRight,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { StudentDirectory } from './components/StudentDirectory';
import { AdvancedStudentWorkspace } from './components/AdvancedStudentWorkspace';
import { AttendanceWorkspace } from './components/AttendanceWorkspace';
import { StaffWorkspace } from './components/StaffWorkspace';
import { FamilyWorkspace } from './components/FamilyWorkspace';
import { TransportWorkspace } from './components/TransportWorkspace';
import { TimetableWorkspace } from './components/TimetableWorkspace';
import { ScoresWorkspace } from './components/ScoresWorkspace';
import { PublicLandingPage } from './components/PublicLandingPage';
import { PwaInstallButton } from './components/PwaInstallPrompt';
import { ParentDashboard } from './components/ParentDashboard';
import { ActivityAuditWorkspace } from './components/ActivityAuditWorkspace';
import { TeacherWorkspace } from './components/TeacherWorkspace';
import { SchoolPortalLogin } from './components/SchoolPortalLogin';
import { ReportsWorkspace } from './components/ReportsWorkspace';
import { AttendanceReportWorkspace } from './components/AttendanceReportWorkspace';
import { FeatureSubscriptionPanel, FeatureLockedNotice } from './components/FeatureSubscriptionPanel';
import { NotificationCenter } from './components/NotificationCenter';

type Workspace = 'teacher' | 'students' | 'attendance' | 'staff' | 'families' | 'family' | 'transport-admin' | 'transport-driver' | 'timetable-admin' | 'timetable-teacher' | 'timetable-parent' | 'scores-admin' | 'scores-teacher' | 'scores-parent' | 'students-advanced' | 'attendance-scan' | 'activity-audit' | 'platform-qr' | 'reports' | 'attendance-report' | 'platform-features' | '';
type Profile = {
  full_name: string;
  platform_role: 'user' | 'super_admin';
  is_active: boolean;
  must_change_password: boolean;
};
type School = { id: string; name: string; slug: string; address: string | null; logo_url: string | null; status: 'active' | 'suspended'; created_at: string };
type Membership = {
  id: string;
  school_id: string;
  role: 'school_admin' | 'staff' | 'gate_staff' | 'bus_staff' | 'parent';
  status: 'active' | 'inactive';
  schools: { name: string; slug: string; logo_url: string | null } | null;
};
export default function App() {
  const client = supabase;
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [guardianSchoolIds, setGuardianSchoolIds] = useState<string[]>([]);
  const [staffJobTitle, setStaffJobTitle] = useState('Staff member');
  const [staffPermissions, setStaffPermissions] = useState<string[]>([]);
  const [schoolId, setSchoolId] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [accountReload, setAccountReload] = useState(0);
  const [isAdminRoute, setIsAdminRoute] = useState(() => window.location.pathname === '/admin');
  const [showSignIn, setShowSignIn] = useState(() => window.location.pathname === '/admin' || window.location.pathname === '/signin');
  const [isQrEntry, setIsQrEntry] = useState(() => window.location.pathname === '/scan');
  const [schoolPortalSlug] = useState(() => { const parts = window.location.pathname.split('/').filter(Boolean); return parts[0] === 's' && /^[a-z0-9-]+$/.test(parts[1] ?? '') ? parts[1] : ''; });
  const [roleMode, setRoleMode] = useState<'choose'|'staff'|'parent'|''>('');
  const [error, setError] = useState('');
  const [copiedSchoolId, setCopiedSchoolId] = useState('');
  const [showSchoolManagement, setShowSchoolManagement] = useState(() => sessionStorage.getItem('tagin:last-view') === 'school-management');
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace>(() => { const saved=sessionStorage.getItem('tagin:last-view') ?? ''; const allowed: Workspace[]=['teacher','students','attendance','staff','families','family','transport-admin','transport-driver','timetable-admin','timetable-teacher','timetable-parent','scores-admin','scores-teacher','scores-parent','students-advanced','attendance-scan','activity-audit','platform-qr','reports','attendance-report']; return allowed.includes(saved as Workspace)?saved as Workspace:''; });
  const [schools, setSchools] = useState<School[]>([]);
  const [showCreateSchoolForm, setShowCreateSchoolForm] = useState(false);
  const [schoolSearch, setSchoolSearch] = useState('');
  const [schoolStatusFilter, setSchoolStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [schoolPage, setSchoolPage] = useState(1);
  const [guardianSchoolBrand, setGuardianSchoolBrand] = useState<{ name: string; slug: string; logo_url: string | null } | null>(null);
  const [platformQrSchool, setPlatformQrSchool] = useState<{ id: string; name: string } | null>(null);
  const [schoolNameInput, setSchoolNameInput] = useState('');
  const [schoolSlugInput, setSchoolSlugInput] = useState('');
  const [schoolAddressInput, setSchoolAddressInput] = useState('');
  const [adminSchoolId, setAdminSchoolId] = useState('');
  const [adminFullName, setAdminFullName] = useState('');
  const [adminPhone, setAdminPhone] = useState('');
  const [createdAdmin, setCreatedAdmin] = useState<{ fullName: string; phone: string; temporaryPassword: string } | null>(null);
  const [demoCredentials, setDemoCredentials] = useState<{ school: { id: string; name: string; slug: string }; credentials: { role: string; fullName: string; phone: string; password: string }[]; summary: Record<string, unknown>; note: string } | null>(null);
  const [platformFeatureSchool, setPlatformFeatureSchool] = useState<{ id: string; name: string } | null>(null);
  const [schoolFeatureAccess, setSchoolFeatureAccess] = useState<Record<string, boolean>>({});
  const [featureAccessLoaded, setFeatureAccessLoaded] = useState(false);

  useEffect(() => {
    if (!client) { setLoading(false); return; }
    let alive = true;
    // INITIAL_SESSION is emitted by Supabase Auth after it has loaded local
    // storage. Use this single initialization path instead of racing
    // getSession() against the auth-state subscription.
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, nextSession) => {
      if (!alive) return;
      setSession(nextSession);
      setLoading(false);
      if (_event === 'SIGNED_IN' && nextSession) {
        window.setTimeout(() => { void client.rpc('record_auth_activity', { p_event: 'login' }); }, 0);
      }
      if (!nextSession) { setProfile(null); setMemberships([]); setGuardianSchoolIds([]); setSchoolId(''); setRoleMode(''); }
    });
    return () => { alive = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (window.location.pathname === '/scan') window.history.replaceState({}, '', '/scan');
  }, []);

  useEffect(() => {
    const updateConnection = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', updateConnection);
    window.addEventListener('offline', updateConnection);
    return () => { window.removeEventListener('online', updateConnection); window.removeEventListener('offline', updateConnection); };
  }, []);

  useEffect(() => {
    if (!client || !session) {
      setProfile(null); setMemberships([]); setGuardianSchoolIds([]); setLoading(false); return;
    }
    if (!isOnline) {
      setLoading(false);
      setError('You are offline. Your secure account permissions could not be checked. Reconnect to the internet and retry.');
      return;
    }
    const supabaseClient = client;
    let alive = true;
    const loadAccount = async () => {
      setLoading(true); setError('');
      const [profileResult, membershipsResult, guardianResult] = await Promise.all([
        supabaseClient.from('profiles').select('full_name, platform_role, is_active, must_change_password').eq('id', session.user.id).maybeSingle(),
        supabaseClient.from('school_memberships').select('id, school_id, role, status, schools(name, slug, logo_url)').eq('user_id', session.user.id).eq('status', 'active'),
        supabaseClient.from('guardians').select('school_id').eq('user_id', session.user.id),
      ]);
      if (!alive) return;
      if (profileResult.error || membershipsResult.error || guardianResult.error) {
        const networkFailure = !navigator.onLine || [profileResult.error, membershipsResult.error, guardianResult.error].some(e => e && /fetch|network|timeout|offline|failed to connect/i.test(e.message));
        setError(networkFailure
          ? 'TagIn cannot reach the server right now. Your account has not been marked inactive. Reconnect and retry to load your permissions.'
          : 'We could not load your account permissions. Please retry or contact your school administrator.');
      } else if (!profileResult.data || !profileResult.data.is_active) {
        setError('This account is not active or has not been fully set up. Please contact your school administrator.');
      } else {
        setProfile(profileResult.data as Profile);
        const activeMemberships = (membershipsResult.data ?? []) as unknown as Membership[];
        setMemberships(activeMemberships);
        const linkedGuardianSchools=(guardianResult.data ?? []).map((item) => item.school_id);
        setGuardianSchoolIds(linkedGuardianSchools);
        const hasStaffRole=activeMemberships.some((item)=>['staff','gate_staff','bus_staff'].includes(item.role));
        const hasParentRole=activeMemberships.some((item)=>item.role==='parent')||linkedGuardianSchools.length>0;
        const preferredRoleKey = `tagin:preferred-role:${session.user.id}:${schoolPortalSlug || 'default'}`;
        let savedPreferredRole = '';
        try { savedPreferredRole = window.localStorage.getItem(preferredRoleKey) ?? ''; } catch { /* Storage may be unavailable in private browsing. */ }
        const restoredRole = savedPreferredRole === 'staff' && hasStaffRole
          ? 'staff'
          : savedPreferredRole === 'parent' && hasParentRole
            ? 'parent'
            : hasStaffRole && hasParentRole ? 'choose' : hasStaffRole ? 'staff' : hasParentRole ? 'parent' : '';
        setRoleMode(restoredRole);
        setSchoolId((current) => (schoolPortalSlug ? activeMemberships.find((item) => item.schools?.slug === schoolPortalSlug)?.school_id : '') || current || activeMemberships.find((item)=>item.role==='staff')?.school_id || activeMemberships.find((item)=>item.role==='parent')?.school_id || activeMemberships[0]?.school_id || linkedGuardianSchools[0] || '');
      }
      setLoading(false);
    };
    void loadAccount();
    return () => { alive = false; };
  }, [session, isOnline, accountReload]);

  useEffect(() => { if (!session) { sessionStorage.removeItem('tagin:last-view'); return; } const view=showSchoolManagement?'school-management':activeWorkspace||'dashboard'; sessionStorage.setItem('tagin:last-view',view); }, [session,showSchoolManagement,activeWorkspace]);

  const navigationReady = useRef(false);
  const restoringNavigation = useRef(false);
  const currentView = !session ? (schoolPortalSlug ? 'signin' : showSignIn ? 'signin' : 'home') : showSchoolManagement ? 'school-management' : activeWorkspace || 'dashboard';

  useEffect(() => {
    // Workspace screens can be retained by KeepAlive, and the browser may
    // scroll either the document or a nested scrolling element. Reset both
    // after React has committed the newly selected workspace.
    let firstFrame = 0;
    let secondFrame = 0;
    const resetWorkspaceScroll = () => {
      const header = document.querySelector<HTMLElement>('.workspace-topbar');
      header?.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' as ScrollBehavior });

      const scrollingElement = document.scrollingElement;
      if (scrollingElement) scrollingElement.scrollTop = 0;
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
      window.scrollTo(0, 0);

      // Also clear any nested page-level scroller introduced by a workspace.
      document.querySelectorAll<HTMLElement>('.workspace-shell *').forEach((element) => {
        const style = window.getComputedStyle(element);
        if (/(auto|scroll)/.test(style.overflowY) && element.scrollHeight > element.clientHeight) {
          element.scrollTop = 0;
        }
      });
    };

    firstFrame = window.requestAnimationFrame(() => {
      resetWorkspaceScroll();
      secondFrame = window.requestAnimationFrame(resetWorkspaceScroll);
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, [activeWorkspace, showSchoolManagement]);

  useEffect(() => {
    // Keep a same-page history entry so Android's hardware Back button is
    // handled by TagIn instead of immediately leaving the app on first entry.
    const navigationUrl = currentView === 'signin'
      ? (schoolPortalSlug ? `/s/${schoolPortalSlug}/` : isAdminRoute ? '/admin' : '/signin')
      : currentView === 'home' || window.location.pathname === '/signin' || window.location.pathname === '/admin'
        ? '/'
        : window.location.href;
    if (!navigationReady.current) {
      const rootState = { taginNavigation: true, view: currentView, guard: true, adminRoute: isAdminRoute };
      window.history.replaceState(rootState, '', navigationUrl);
      window.history.pushState(rootState, '', navigationUrl);
      navigationReady.current = true;
      return;
    }
    if (restoringNavigation.current) {
      restoringNavigation.current = false;
      return;
    }
    window.history.pushState({ taginNavigation: true, view: currentView, adminRoute: isAdminRoute }, '', navigationUrl);
  }, [currentView, isAdminRoute]);

  useEffect(() => {
    const handleBack = (event: PopStateEvent) => {
      const state = event.state as { taginNavigation?: boolean; view?: string; guard?: boolean } | null;
      if (!state?.taginNavigation || state.guard) {
        // A root sentinel can also be the previous in-app screen. Restore it
        // first; only re-arm it when already at that screen.
        const rootView = state?.taginNavigation ? (state.view ?? 'home') : 'home';
        if (rootView !== currentView) {
          restoringNavigation.current = true;
          setShowSchoolManagement(rootView === 'school-management');
          setActiveWorkspace(rootView === 'dashboard' || rootView === 'home' || rootView === 'signin' || rootView === 'school-management' ? '' : rootView as typeof activeWorkspace);
          if (rootView === 'signin') { setShowSignIn(true); setIsAdminRoute(window.location.pathname === '/admin'); }
          else if (rootView === 'home') { setShowSignIn(false); setIsAdminRoute(false); }
        } else {
          const rootState = { taginNavigation: true, view: currentView, guard: true };
          window.history.pushState(rootState, '', window.location.href);
        }
        return;
      }
      restoringNavigation.current = true;
      const view = state.view ?? 'home';
      setShowSchoolManagement(view === 'school-management');
      setActiveWorkspace(view === 'dashboard' || view === 'home' || view === 'signin' || view === 'school-management' ? '' : view as typeof activeWorkspace);
      if (view === 'signin') { setShowSignIn(true); setIsAdminRoute(window.location.pathname === '/admin'); }
      else if (view === 'home') { setShowSignIn(false); setIsAdminRoute(false); }
    };
    window.addEventListener('popstate', handleBack);
    return () => window.removeEventListener('popstate', handleBack);
  }, [currentView]);

  const selectedMembership = useMemo(() => {
    const inSchool=memberships.filter((membership)=>membership.school_id===schoolId);
    if(roleMode==='staff') return inSchool.find((membership)=>['staff','gate_staff','bus_staff'].includes(membership.role)) ?? memberships.find((membership)=>['staff','gate_staff','bus_staff'].includes(membership.role)) ?? inSchool[0] ?? memberships[0];
    if(roleMode==='parent') return inSchool.find((membership)=>membership.role==='parent') ?? memberships.find((membership)=>membership.role==='parent') ?? inSchool[0] ?? memberships[0];
    return inSchool[0] ?? memberships[0];
  },[memberships,schoolId,roleMode]);

  useEffect(() => {
    const targetSchoolId = selectedMembership?.school_id ?? guardianSchoolIds[0] ?? '';
    if (!client || !targetSchoolId) { setSchoolFeatureAccess({}); setFeatureAccessLoaded(true); return; }
    let alive = true;
    setFeatureAccessLoaded(false);
    const loadFeatureAccess = async () => {
      const { data, error: featureError } = await client.from('school_feature_entitlements').select('feature_key,is_active,expires_at').eq('school_id', targetSchoolId);
      if (!alive) return;
      if (featureError) setSchoolFeatureAccess({});
      else {
        const next: Record<string, boolean> = {};
        for (const item of data ?? []) next[item.feature_key] = Boolean(item.is_active && (!item.expires_at || new Date(item.expires_at).getTime() > Date.now()));
        setSchoolFeatureAccess(next);
      }
      setFeatureAccessLoaded(true);
    };
    void loadFeatureAccess();
    return () => { alive = false; };
  }, [client, selectedMembership?.school_id, guardianSchoolIds.join(','), accountReload]);

  const filteredSchools = useMemo(() => {
    const query = schoolSearch.trim().toLowerCase();
    return schools
      .filter((school) => schoolStatusFilter === 'all' || school.status === schoolStatusFilter)
      .filter((school) => !query || [school.name, school.slug, school.address ?? ''].some((value) => value.toLowerCase().includes(query)))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }, [schools, schoolSearch, schoolStatusFilter]);

  useEffect(() => {
    if (!client || selectedMembership || !guardianSchoolIds.length) { setGuardianSchoolBrand(null); return; }
    let alive = true;
    const loadGuardianSchoolBrand = async () => {
      const { data } = await client.from('schools').select('name,slug,logo_url').eq('id', schoolId || guardianSchoolIds[0]).maybeSingle();
      if (alive) setGuardianSchoolBrand(data ?? null);
    };
    void loadGuardianSchoolBrand();
    return () => { alive = false; };
  }, [client, selectedMembership?.school_id, schoolId, guardianSchoolIds.join(',')]);

  useEffect(() => {
    if (!client || profile?.platform_role !== 'super_admin' || !showSchoolManagement) return;
    let alive = true;
    const loadSchools = async () => {
      const { data, error: loadError } = await client.from('schools').select('id,name,slug,address,logo_url,status,created_at').order('created_at', { ascending: false });
      if (!alive) return;
      if (loadError) setError('Could not load schools. Please try again.');
      else setSchools((data ?? []) as School[]);
    };
    void loadSchools();
    return () => { alive = false; };
  }, [client, profile?.platform_role, showSchoolManagement]);

  useEffect(() => {
    if (!client || !selectedMembership || selectedMembership.role !== 'staff') {
      setStaffJobTitle('Staff member');
      setStaffPermissions([]);
      return;
    }
    let alive = true;
    const loadStaffAccess = async () => {
      const [profileResult, permissionsResult] = await Promise.all([
        client.from('staff_profiles').select('job_title').eq('membership_id', selectedMembership.id).maybeSingle(),
        client.from('staff_permissions').select('permission_key').eq('membership_id', selectedMembership.id),
      ]);
      if (!alive) return;
      if (profileResult.error || permissionsResult.error) {
        setError('We could not load your assigned staff access. Please contact your school administrator.');
        setStaffJobTitle('Staff member');
        setStaffPermissions([]);
        return;
      }
      setStaffJobTitle(profileResult.data?.job_title ?? 'Staff member');
      setStaffPermissions((permissionsResult.data ?? []).map((item) => item.permission_key));
    };
    void loadStaffAccess();
    return () => { alive = false; };
  }, [client, selectedMembership?.id, selectedMembership?.role]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client) return;
    setBusy(true);
    setError('');
    const timeout = <T,>(promise: Promise<T>, ms: number, message: string) =>
      Promise.race([
        promise,
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error(message)), ms)),
      ]);
    try {
      const loginResponse = await timeout(
        fetch('/api/auth/phone-password-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: phone.trim(), password }),
        }),
        15000,
        'The login service is taking too long to respond. Please check your connection and try again.',
      );
      const loginData = await loginResponse.json().catch(() => null) as { session?: Session; error?: string } | null;
      if (!loginResponse.ok) {
        const serverMessage = typeof loginData?.error === 'string' ? loginData.error : '';
        setError(serverMessage || (loginResponse.status === 401
          ? 'The phone number or password was not accepted. Please check the number format and password.'
          : loginResponse.status === 403
            ? 'This account cannot sign in right now. Contact your school administrator.'
            : 'TagIn could not reach the authentication service. Please try again shortly.'));
        return;
      }
      if (!loginData?.session?.access_token || !loginData?.session?.refresh_token) {
        setError('The authentication service responded, but did not return a complete secure session. This is a service issue, not a problem with your password.');
        return;
      }
      const { error: sessionError } = await timeout(
        client.auth.setSession({
          access_token: loginData.session.access_token,
          refresh_token: loginData.session.refresh_token,
        }),
        10000,
        'Your details were accepted, but TagIn could not finish opening your secure session. Please try again.',
      );
      if (sessionError) {
        setError('Your details were accepted, but we could not start your secure session. Please try again.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not complete sign-in. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client) return;
    if (newPassword.length < 12) { setError('Choose a password with at least 12 characters.'); return; }
    setBusy(true); setError('');
    const { error: passwordError } = await client.auth.updateUser({ password: newPassword });
    if (passwordError) setError(passwordError.message);
    else {
      const { error: functionError } = await client.functions.invoke('change-password', { body: {} });
      if (functionError) setError('Your password changed, but account setup could not be finalized. Please sign in again or contact your administrator.');
      else { setProfile((current) => current ? { ...current, must_change_password: false } : current); setNewPassword(''); }
    }
    setBusy(false);
  }

  async function createSchool(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || profile?.platform_role !== 'super_admin') return;
    const name = schoolNameInput.trim();
    const slug = schoolSlugInput.trim().toLowerCase();
    if (name.length < 2 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      setError('Enter a school name and a valid URL slug using lowercase letters, numbers, and hyphens.');
      return;
    }
    setBusy(true); setError('');
    const { data, error: insertError } = await client.from('schools').insert({ name, slug, address: schoolAddressInput.trim() || null }).select('id,name,slug,address,logo_url,status,created_at').single();
    if (insertError) setError(insertError.code === '23505' ? 'That school URL slug is already in use. Choose another.' : 'Could not create the school. Please check the details and try again.');
    else if (data) {
      setSchools((current) => [data as School, ...current]);
      setSchoolNameInput(''); setSchoolSlugInput(''); setSchoolAddressInput('');
    }
    setBusy(false);
  }

  async function createSchoolAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || profile?.platform_role !== 'super_admin' || !adminSchoolId) return;
    setBusy(true); setError(''); setCreatedAdmin(null);
    const { data, error: invokeError } = await client.functions.invoke('create-school-admin', {
      body: { schoolId: adminSchoolId, fullName: adminFullName.trim(), phone: adminPhone.trim() },
    });
    if (invokeError || !data?.success || !data?.temporaryPassword) {
      setError(data?.error || invokeError?.message || 'Could not create this school administrator. Please try again.');
    } else {
      setCreatedAdmin({
        fullName: data.administrator.fullName,
        phone: data.administrator.phone,
        temporaryPassword: data.temporaryPassword,
      });
      setAdminFullName(''); setAdminPhone('');
    }
    setBusy(false);
  }

  async function createDemoSchool() {
    if (!client || profile?.platform_role !== 'super_admin') return;
    setBusy(true); setError(''); setDemoCredentials(null);
    const { data, error: invokeError } = await client.functions.invoke('create-demo-school', { body: {} });
    if (invokeError || !data?.success || !Array.isArray(data?.credentials)) {
      setError(data?.error || invokeError?.message || 'The demo school could not be created. Please try again.');
    } else {
      setDemoCredentials(data);
      setSchools(current => current.some(item => item.id === data.school.id) ? current : [{
        id: data.school.id, name: data.school.name, slug: data.school.slug, address: 'Demo address · Ikeja, Lagos, Nigeria', logo_url: null, status: 'active', created_at: new Date().toISOString()
      }, ...current]);
    }
    setBusy(false);
  }

  async function uploadSchoolLogo(school: School, file: File | undefined) {
    if (!client || profile?.platform_role !== 'super_admin' || !file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
    if (!allowed.includes(file.type) || file.size > 2 * 1024 * 1024) { setError('Choose a PNG, JPG, WebP or SVG logo no larger than 2 MB.'); return; }
    setBusy(true); setError('');
    const safeName = file.name.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').slice(-80) || 'school-logo';
    const path = school.id + '/' + Date.now() + '-' + safeName;
    const { error: uploadError } = await client.storage.from('school-branding').upload(path, file, { contentType: file.type, upsert: false });
    if (uploadError) { setError('The school logo could not be uploaded. Please try another image.'); setBusy(false); return; }
    const { data: publicUrl } = client.storage.from('school-branding').getPublicUrl(path);
    const { data, error: updateError } = await client.from('schools').update({ logo_url: publicUrl.publicUrl }).eq('id', school.id).select('id,name,slug,address,logo_url,status,created_at').single();
    if (updateError || !data) setError('The logo was uploaded, but the school record could not be updated. Please try again.');
    else setSchools(current => current.map(item => item.id === school.id ? data as School : item));
    setBusy(false);
  }

  async function copySchoolPortalLink(school: School) {
    const portalUrl = `https://tagin.smartschoolpro2026.workers.dev/s/${school.slug}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(portalUrl);
      } else {
        const temporaryInput = document.createElement('textarea');
        temporaryInput.value = portalUrl;
        temporaryInput.setAttribute('readonly', '');
        temporaryInput.style.position = 'fixed';
        temporaryInput.style.opacity = '0';
        document.body.appendChild(temporaryInput);
        temporaryInput.select();
        const copied = document.execCommand('copy');
        document.body.removeChild(temporaryInput);
        if (!copied) throw new Error('Clipboard copy was not available');
      }
      setCopiedSchoolId(school.id);
      window.setTimeout(() => setCopiedSchoolId(current => current === school.id ? '' : current), 2200);
    } catch {
      setError('Could not copy the school portal link. Please copy the URL shown beside the school name.');
    }
  }
  async function toggleSchoolStatus(school: School) {
    if (!client || profile?.platform_role !== 'super_admin') return;
    setBusy(true); setError('');
    const nextStatus = school.status === 'active' ? 'suspended' : 'active';
    const { data, error: updateError } = await client.from('schools').update({ status: nextStatus }).eq('id', school.id).select('id,name,slug,address,logo_url,status,created_at').single();
    if (updateError) setError('Could not update this school status. Please try again.');
    else if (data) setSchools((current) => current.map((item) => item.id === school.id ? data as School : item));
    setBusy(false);
  }

  async function signOut() {
    if (!client) return;
    setBusy(true);
    await client.rpc('record_auth_activity', { p_event: 'logout' });
    await client.auth.signOut();
    setBusy(false);
  }

  if (!isSupabaseConfigured || !client) {
    return <main className="auth-shell"><Brand /><section className="auth-card setup-card"><div className="auth-icon"><ShieldCheck size={25} /></div><p className="eyebrow">INITIAL SETUP</p><h1>Connect TagIn to your school workspace.</h1><p className="muted">The application is ready. Add the Supabase project URL and public publishable key to your local environment to enable secure sign-in.</p><div className="code-note">Copy <strong>.env.example</strong> to <strong>.env.local</strong>, then fill in the two Vite environment variables.</div></section></main>;
  }
  if (isQrEntry) return <main className="auth-shell"><Brand /><section className="auth-card"><div className="auth-icon"><QrCode size={25} /></div><p className="eyebrow">TAGIN · SECURE STUDENT PASS</p><h1>Please log in to your TagIn dashboard.</h1><p className="muted">This student QR pass does not display personal or attendance information. Sign in with an authorised school or family account to continue in TagIn.</p><button className="primary-button" type="button" onClick={() => { setIsQrEntry(false); setShowSignIn(true); }}>Go to TagIn sign in <ArrowRight size={17}/></button><p className="security-note"><ShieldCheck size={14}/> Scanning a code does not grant access or record attendance.</p></section></main>;
  if (loading) return <main className="auth-shell"><Brand /><div className="loading-card">Loading your secure school workspace…</div></main>;

  if (!session && schoolPortalSlug) return <SchoolPortalLogin client={client!} slug={schoolPortalSlug} />;
  if (!session && !showSignIn) return <PublicLandingPage />;
  if (!session) {
    return <main className="auth-shell"><button className="login-home-link" type="button" onClick={() => { setShowSignIn(false); setIsAdminRoute(false); }}>← Back to TagIn home</button><section className="auth-card"><div className="auth-brand-mark"><img src="/tagin-logo.svg" alt="TagIn" /></div>{isAdminRoute && <><p className="eyebrow">PLATFORM ADMINISTRATOR</p><h1>Sign in to TagIn administration.</h1></>}<form className="auth-form" onSubmit={signIn}><label htmlFor="phone">Phone number</label><input id="phone" type="tel" autoComplete="tel" placeholder="08012345678" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} required /><label htmlFor="password">Password</label><div className="password-field"><input id="password" type={showPassword ? "text" : "password"} autoComplete="current-password" placeholder="Enter your password" value={password} onChange={(event) => setPassword(event.target.value)} required /><button className="password-toggle" type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}<span>{showPassword ? "Hide" : "Show"}</span></button></div>{error && <p className="form-error" role="alert">{error}</p>}<button className="primary-button" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={17} /></button></form><p className="login-reset-note">Need help signing in? <button type="button" className="forgot-password-link" onClick={() => setError("Password recovery is managed securely by your school. Please contact your school administrator with your registered phone number. Never share your current password.")}>Forgot password?</button></p></section><p className="security-note"><ShieldCheck size={14} /> Your school data is protected by role-based access controls.</p><TagInAuthFooter /></main>;
  }
  if (isAdminRoute && profile && profile.platform_role !== 'super_admin') return <main className="auth-shell"><Brand /><section className="auth-card"><div className="auth-icon"><ShieldCheck size={25}/></div><p className="eyebrow">ADMIN ACCESS RESTRICTED</p><h1>This account is not a platform administrator.</h1><p className="muted">The /admin address is reserved for the TagIn platform administrator. Please use your school's own portal to access your school workspace.</p><button className="primary-button" type="button" onClick={signOut}>Sign out <ArrowRight size={17}/></button></section></main>;

  if (profile?.must_change_password) {
    return <main className="auth-shell"><Brand /><section className="auth-card"><div className="auth-icon"><ShieldCheck size={25} /></div><p className="eyebrow">SECURITY CHECK</p><h1>Create your new password.</h1><p className="muted">For your protection, change the temporary password before continuing.</p><form className="auth-form" onSubmit={changePassword}><label htmlFor="new-password">New password</label><input id="new-password" type="password" autoComplete="new-password" minLength={12} placeholder="At least 12 characters" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required />{error && <p className="form-error" role="alert">{error}</p>}<button className="primary-button" type="submit" disabled={busy}>{busy ? 'Updating…' : 'Update password'} <ArrowRight size={17} /></button></form></section></main>;
  }
  if (!profile) return <main className="auth-shell"><Brand /><section className="auth-card"><div className="auth-icon"><ShieldCheck size={25}/></div><p className="eyebrow">{!isOnline ? 'CONNECTION LOST' : 'ACCOUNT ACCESS'}</p><h1>{!isOnline ? 'You’re offline.' : error.toLowerCase().includes('cannot reach the server') ? 'Connection problem.' : 'Account setup incomplete.'}</h1><p className="muted">{error || 'Please contact your school administrator.'}</p>{(!isOnline || error.toLowerCase().includes('cannot reach the server')) && <button className="primary-button" type="button" onClick={() => { setIsOnline(navigator.onLine); setAccountReload(value => value + 1); }} disabled={!isOnline}>Retry account connection <ArrowRight size={17}/></button>}<button className="secondary-button" onClick={signOut}>Sign out</button></section></main>;

  const isPlatformAdmin = profile.platform_role === 'super_admin';
  const isSchoolAdmin = selectedMembership?.role === 'school_admin';
  const isUnifiedStaff = selectedMembership?.role === 'staff';
  const hasStaffWorkspace = memberships.some((item)=>['staff','gate_staff','bus_staff'].includes(item.role));
  const hasParentWorkspace = memberships.some((item)=>item.role==='parent') || guardianSchoolIds.length>0;
  const hasMultipleWorkspaces = hasStaffWorkspace && hasParentWorkspace;
  const isParent = roleMode === 'parent' || (roleMode === '' && (selectedMembership?.role === 'parent' || guardianSchoolIds.length > 0));
  const hasStaffPermission = (permission: string) => staffPermissions.includes(permission);
  const canCheckIn = Boolean(selectedMembership && (isSchoolAdmin || selectedMembership.role === 'gate_staff' || (isUnifiedStaff && (hasStaffPermission('gate.scan') || hasStaffPermission('gate.check_in')))));
  const canCheckOut = Boolean(selectedMembership && (isSchoolAdmin || selectedMembership.role === 'gate_staff' || (isUnifiedStaff && (hasStaffPermission('gate.scan') || hasStaffPermission('gate.check_out')))));
  const role = isPlatformAdmin
    ? 'Platform administrator'
    : isParent ? 'Parent'
      : isSchoolAdmin ? 'School administrator'
      : isUnifiedStaff ? (staffJobTitle.toLowerCase().includes('teach') ? 'Teacher' : 'School staff')
      : selectedMembership?.role === 'gate_staff' ? 'Gate staff'
      : selectedMembership?.role === 'bus_staff' ? 'Bus staff' : 'School member';
  const schoolName = selectedMembership?.schools?.name ?? guardianSchoolBrand?.name ?? (isPlatformAdmin ? 'All schools' : 'No active school');
  const isDemoSchool = selectedMembership?.schools?.slug === 'demo-school' || schoolName.trim().toLowerCase() === 'demo school';
  const schoolLogoUrl = selectedMembership?.schools?.logo_url ?? guardianSchoolBrand?.logo_url ?? null;
  const activeSchoolCount = schools.filter((school) => school.status === 'active').length;
  const suspendedSchoolCount = schools.length - activeSchoolCount;
  const schoolPageSize = 12;
  const schoolPageCount = Math.max(1, Math.ceil(filteredSchools.length / schoolPageSize));
  const visibleSchools = filteredSchools.slice((schoolPage - 1) * schoolPageSize, schoolPage * schoolPageSize);
  const workspaceTitles: Record<string, string> = {
    'attendance-report': 'Attendance Report', reports: 'Reports', 'activity-audit': 'Activity & Audit',
    'scores-admin': 'Scores & Assessments', 'scores-teacher': 'My Assessments', 'scores-parent': 'Children’s Results',
    'timetable-admin': 'Timetable Management', 'timetable-teacher': 'My Teaching Timetable', 'timetable-parent': 'Children’s Timetable',
    'transport-admin': 'Transport Management', 'transport-driver': 'Transport', families: 'Parents & Guardians',
    family: 'My Family', staff: 'Staff Management', teacher: 'My Classes', attendance: 'Attendance',
    'attendance-scan': 'Attendance Scanner', 'students-advanced': 'Student Management',
    students: 'Student Management', 'platform-qr': 'Manage QR Access', 'platform-features': 'School Feature Access'
  };
  const stickySectionTitle = showSchoolManagement ? 'School Management' : workspaceTitles[activeWorkspace] ?? '';
  const requiredFeatureForWorkspace = activeWorkspace.startsWith('scores-') ? 'assessments' : activeWorkspace.startsWith('timetable-') ? 'timetable' : activeWorkspace.startsWith('transport-') ? 'transport' : null;
  const openSchoolFeature = (key: 'assessments' | 'timetable' | 'transport') => {
    if (key === 'assessments') setActiveWorkspace(isSchoolAdmin ? 'scores-admin' : isParent ? 'scores-parent' : 'scores-teacher');
    else if (key === 'timetable') setActiveWorkspace(isSchoolAdmin ? 'timetable-admin' : isParent ? 'timetable-parent' : 'timetable-teacher');
    else setActiveWorkspace(isSchoolAdmin ? 'transport-admin' : 'transport-driver');
  };
  if (hasMultipleWorkspaces && roleMode === 'choose') return <main className="auth-shell school-role-shell"><section className="auth-card school-role-card"><header className="school-role-identity">{schoolLogoUrl ? <img src={schoolLogoUrl} alt={schoolName + ' logo'} /> : <span className="school-role-logo-fallback">{schoolName.split(/\\s+/).filter(Boolean).slice(0,2).map(word=>word[0]).join('').toUpperCase()}</span>}<div><p className="eyebrow">{schoolName}</p><h1>Welcome to {schoolName}</h1></div></header><p className="muted school-role-instruction">Choose how you’d like to continue.</p><button className="primary-button school-role-action" type="button" onClick={()=>{const staffMembership=memberships.find((item)=>['staff','gate_staff','bus_staff'].includes(item.role));if(staffMembership)setSchoolId(staffMembership.school_id);try{window.localStorage.setItem(`tagin:preferred-role:${session.user.id}:${schoolPortalSlug || 'default'}`,'staff');}catch{/* Storage may be unavailable in private browsing. */}setRoleMode('staff');}}>Continue as Staff <ArrowRight size={17}/></button><button className="secondary-button school-role-action" type="button" onClick={()=>{const parentMembership=memberships.find((item)=>item.role==='parent');setSchoolId(parentMembership?.school_id??guardianSchoolIds[0]??schoolId);try{window.localStorage.setItem(`tagin:preferred-role:${session.user.id}:${schoolPortalSlug || 'default'}`,'parent');}catch{/* Storage may be unavailable in private browsing. */}setRoleMode('parent');}}>Continue as Parent <ArrowRight size={17}/></button><button className="login-home-link school-role-signout" type="button" onClick={signOut}>Sign out</button></section><TagInAuthFooter /></main>;
  return <main className={"workspace-shell" + (isDemoSchool ? " demo-school-theme" : "")}>
    <header className={"workspace-topbar" + (isParent ? " parent-workspace-topbar" : "")}>
      <div className="workspace-topbar-main">
        {!isPlatformAdmin && schoolName !== "No active school" && <div className="workspace-school-context" aria-label={`School workspace: ${schoolName}`}><span className="workspace-school-mark">{schoolLogoUrl ? <img src={schoolLogoUrl} alt="" /> : <GraduationCap size={20} />}</span><span className="workspace-school-name">{schoolName}</span></div>}
        <div className="account-actions">{hasMultipleWorkspaces&&<button className="secondary-button" type="button" onClick={()=>setRoleMode('choose')}>Switch workspace</button>}<NotificationCenter client={client!} userId={session.user.id} /><PwaInstallButton /><button className="sign-out-button" type="button" onClick={signOut} disabled={busy} aria-label="Sign out"><LogOut size={19} /><strong>SIGN OUT</strong></button></div>
      </div>
      {!isParent && (stickySectionTitle || activeWorkspace) && <div className="workspace-topbar-section" role="heading" aria-level={1}>{stickySectionTitle || 'Workspace'}</div>}
    </header>
    <KeepAlive cacheKey={`${currentView}:${roleMode}:${selectedMembership?.id ?? 'none'}:${session.user.id}`}>
    {activeWorkspace === 'platform-features' && isPlatformAdmin && platformFeatureSchool ? (
      <FeatureSubscriptionPanel client={client!} schoolId={platformFeatureSchool.id} schoolName={platformFeatureSchool.name} userId={session.user.id} mode="platform" onBack={() => { setActiveWorkspace(''); setShowSchoolManagement(true); setAccountReload(value => value + 1); }} />
    ) : requiredFeatureForWorkspace && !featureAccessLoaded ? (
      <section className="feature-locked-page"><p>Checking your school’s feature access…</p></section>
    ) : requiredFeatureForWorkspace && !schoolFeatureAccess[requiredFeatureForWorkspace] ? (
      <FeatureLockedNotice featureKey={requiredFeatureForWorkspace} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'attendance-report' && isSchoolAdmin && selectedMembership ? (
      <AttendanceReportWorkspace client={client!} schoolId={selectedMembership.school_id} schoolName={schoolName} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'reports' && session ? (
      <ReportsWorkspace client={client!} mode={isPlatformAdmin ? 'platform' : isParent ? 'parent' : selectedMembership?.role === 'staff' ? 'teacher' : 'school'} schoolId={selectedMembership?.school_id} schoolName={schoolName} userId={session.user.id} membershipId={selectedMembership?.id} onOpenAttendance={isSchoolAdmin ? () => setActiveWorkspace('attendance-report') : undefined} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === '' && isParent && session ? (
      <ParentDashboard client={client!} userId={session.user.id} parentName={profile.full_name} onOpen={(view) => setActiveWorkspace(view)} />
    ) : activeWorkspace === 'activity-audit' && session && (isPlatformAdmin || isSchoolAdmin) ? (
      <ActivityAuditWorkspace client={client!} session={session} platformAdmin={isPlatformAdmin} schoolId={isPlatformAdmin ? undefined : selectedMembership?.school_id} schoolName={schoolName} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'scores-admin' && isSchoolAdmin && selectedMembership ? (
      <ScoresWorkspace client={client!} schoolId={selectedMembership.school_id} schoolName={schoolName} mode="admin" userId={session?.user.id} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'scores-teacher' && selectedMembership?.role === 'staff' ? (
      <ScoresWorkspace client={client!} schoolId={selectedMembership.school_id} schoolName={schoolName} mode="teacher" membershipId={selectedMembership.id} userId={session?.user.id} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'scores-parent' && isParent && session && (selectedMembership?.school_id || guardianSchoolIds[0]) ? (
      <ScoresWorkspace client={client!} schoolId={selectedMembership?.school_id ?? guardianSchoolIds[0]} schoolName={selectedMembership?.schools?.name ?? 'Your school'} mode="parent" userId={session.user.id} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'timetable-admin' && isSchoolAdmin && selectedMembership ? (
      <TimetableWorkspace client={client!} schoolId={selectedMembership.school_id} schoolName={schoolName} mode="admin" userId={session?.user.id} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'timetable-teacher' && selectedMembership?.role === 'staff' ? (
      <TimetableWorkspace client={client!} schoolId={selectedMembership.school_id} schoolName={schoolName} mode="teacher" membershipId={selectedMembership.id} userId={session?.user.id} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'timetable-parent' && isParent && session && (selectedMembership?.school_id || guardianSchoolIds[0]) ? (
      <TimetableWorkspace client={client!} schoolId={selectedMembership?.school_id ?? guardianSchoolIds[0]} schoolName={selectedMembership?.schools?.name ?? 'Your school'} mode="parent" userId={session.user.id} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'transport-admin' && isSchoolAdmin && selectedMembership ? (
      <TransportWorkspace client={client!} schoolId={selectedMembership.school_id} schoolName={schoolName} mode="admin" onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'transport-driver' && selectedMembership?.role === 'bus_staff' ? (
      <TransportWorkspace client={client!} schoolId={selectedMembership.school_id} schoolName={schoolName} mode="driver" membershipId={selectedMembership.id} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'families' && isSchoolAdmin && selectedMembership ? (
      <FamilyWorkspace client={client!} mode="admin" schoolId={selectedMembership.school_id} schoolName={schoolName} schoolSlug={selectedMembership.schools?.slug ?? ''} userId={session?.user.id ?? ''} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'family' && isParent && session ? (
      <FamilyWorkspace client={client!} mode="parent" userId={session.user.id} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'staff' && isSchoolAdmin && selectedMembership ? (
      <StaffWorkspace client={client!} schoolId={selectedMembership.school_id} schoolName={schoolName} schoolSlug={selectedMembership.schools?.slug ?? ''} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'teacher' && selectedMembership?.role === 'staff' ? (
      <TeacherWorkspace client={client!} schoolId={selectedMembership.school_id} schoolName={schoolName} membershipId={selectedMembership.id} onBack={() => setActiveWorkspace('')} onOpenScanner={() => setActiveWorkspace('attendance-scan')} />
    ) : (activeWorkspace === 'attendance' || activeWorkspace === 'attendance-scan') && selectedMembership && session ? (
      <AttendanceWorkspace client={client!} schoolId={selectedMembership.school_id} schoolName={selectedMembership.schools?.name ?? 'Your school'} actorName={profile.full_name} canCheckIn={canCheckIn} canCheckOut={canCheckOut} startInScanMode={activeWorkspace === 'attendance-scan'} isActive={activeWorkspace === 'attendance' || activeWorkspace === 'attendance-scan'} onBack={() => setActiveWorkspace('')} />
    ) : activeWorkspace === 'students-advanced' && isSchoolAdmin && selectedMembership && session ? (
      <AdvancedStudentWorkspace client={client!} schoolId={selectedMembership.school_id} schoolName={selectedMembership.schools?.name ?? 'Your school'} userId={session.user.id} onBack={() => setActiveWorkspace('students')} />
    ) : activeWorkspace === 'students' && isSchoolAdmin && selectedMembership ? (
      <StudentDirectory client={client!} schoolId={selectedMembership.school_id} schoolName={selectedMembership.schools?.name ?? 'Your school'} userId={session?.user.id ?? ''} canExport={isSchoolAdmin || isPlatformAdmin} onBack={() => setActiveWorkspace('')} onOpenAdvanced={() => setActiveWorkspace('students-advanced')} />
    ) : activeWorkspace === 'platform-qr' && isPlatformAdmin && platformQrSchool ? (
      <StudentDirectory client={client!} schoolId={platformQrSchool.id} schoolName={platformQrSchool.name} userId={session?.user.id ?? ''} canManageClasses={false} canExport={isPlatformAdmin} onBack={() => { setActiveWorkspace(''); setShowSchoolManagement(true); }} />
     ) : showSchoolManagement && isPlatformAdmin ? (
      <section className="management-panel management-page school-directory-page">
        <div className="management-heading school-directory-heading">
          <div>
            <p className="eyebrow">PLATFORM ADMINISTRATION</p>
            <h1>Schools</h1>
            <p className="muted">A central directory for every school using TagIn.</p>
          </div>
          <div className="management-heading-actions">
            <button className="primary-button" type="button" onClick={() => { setShowCreateSchoolForm((open) => !open); setError(''); }}>
              <Plus size={17}/>{showCreateSchoolForm ? 'Close form' : 'Add school'}
            </button>
            <button className="secondary-button" type="button" disabled={busy} onClick={() => void createDemoSchool()}>
              {busy ? 'Preparing demo…' : 'Create demo school'}
            </button>
            <button className="secondary-button" type="button" onClick={() => { setError(''); setShowSchoolManagement(false); }}>Back to dashboard</button>
          </div>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="school-overview-grid" aria-label="School overview">
          <article className="school-overview-card"><span>Total schools</span><strong>{schools.length}</strong></article>
          <article className="school-overview-card"><span>Active schools</span><strong>{activeSchoolCount}</strong></article>
          <article className="school-overview-card"><span>Suspended schools</span><strong>{suspendedSchoolCount}</strong></article>
        </div>
        {demoCredentials && <section className="school-create-form school-demo-result">
          <h3>Demo school is ready · {demoCredentials.school.name}</h3>
          <p className="muted">Save these login details now. Each account opens its own TagIn workspace. These are fictional demo identities; the phone numbers are login identifiers only and cannot receive calls or SMS.</p>
          <div className="code-note"><strong>School portal</strong><br/>https://tagin.smartschoolpro2026.workers.dev/s/{demoCredentials.school.slug}<br/><strong>Demo logins</strong>{demoCredentials.credentials.map((item, index) => <div key={item.role + item.phone} style={{ padding: '10px 0', borderBottom: index === demoCredentials.credentials.length - 1 ? 0 : '1px solid #e5e7eb' }}><strong>{item.role} · {item.fullName}</strong><br/>Phone: {item.phone}<br/>Password: <strong>{item.password}</strong></div>)}<button className="secondary-button" type="button" onClick={() => { const text = ['TagIn Demo Academy', ...demoCredentials.credentials.map(item => item.role + ' | ' + item.fullName + ' | ' + item.phone + ' | ' + item.password)].join('\n'); void navigator.clipboard?.writeText(text); }}>Copy all demo logins</button></div>
        </section>}
        {showCreateSchoolForm && <form className="school-create-form school-create-drawer" onSubmit={createSchool}>
          <div className="school-form-heading"><div><h3>Add a school</h3><p className="muted">Create a new school workspace and its unique portal address.</p></div><button className="secondary-button" type="button" onClick={() => setShowCreateSchoolForm(false)}>Close</button></div>
          <label htmlFor="school-name">School name</label><input id="school-name" value={schoolNameInput} onChange={(event) => setSchoolNameInput(event.target.value)} placeholder="e.g. Greenfield Academy" required minLength={2} maxLength={160} />
          <label htmlFor="school-slug">School URL slug</label><input id="school-slug" value={schoolSlugInput} onChange={(event) => setSchoolSlugInput(event.target.value)} placeholder="greenfield-academy" pattern="[a-z0-9]+(-[a-z0-9]+)*" required />
          <label htmlFor="school-address">Address (optional)</label><input id="school-address" value={schoolAddressInput} onChange={(event) => setSchoolAddressInput(event.target.value)} placeholder="School address" />
          <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Create school'} <ArrowRight size={17} /></button>
        </form>}
        <section className="school-directory-section">
          <div className="school-list-heading"><div><h3>School directory</h3><p className="muted">Find a school and manage its access without crowding the page.</p></div><span>{filteredSchools.length} of {schools.length} schools</span></div>
          <div className="school-directory-tools">
            <label className="school-search-box"><Search size={18}/><input aria-label="Search schools" placeholder="Search by school name, URL or address" value={schoolSearch} onChange={(event) => { setSchoolSearch(event.target.value); setSchoolPage(1); }}/></label>
            <select aria-label="Filter schools by status" value={schoolStatusFilter} onChange={(event) => { setSchoolStatusFilter(event.target.value as 'all' | 'active' | 'suspended'); setSchoolPage(1); }}>
              <option value="all">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option>
            </select>
          </div>
          {schools.length === 0 ? <p className="empty-state">No schools have been created yet. Select Add school to create the first workspace.</p>
          : filteredSchools.length === 0 ? <p className="empty-state">No schools match this search. Try another name or status.</p>
          : <div className="school-directory-list">{visibleSchools.map((school) => <article className="school-directory-row" key={school.id}>
              <div className="school-directory-main">
                <div className="school-row-brand">{school.logo_url ? <img src={school.logo_url} alt="" /> : <span className="school-row-logo-fallback">{school.name.slice(0, 1).toUpperCase()}</span>}
                  <div><strong>{school.name}</strong><a href={`https://tagin.smartschoolpro2026.workers.dev/s/${school.slug}`} target="_blank" rel="noreferrer">/s/{school.slug}</a>{school.address && <span>{school.address}</span>}</div>
                </div>
                <div className="school-directory-meta"><span className={`status-pill ${school.status}`}>{school.status}</span><span>Added {new Date(school.created_at).toLocaleDateString()}</span></div>
              </div>
              <details className="school-actions-menu">
                <summary aria-label={`Actions for ${school.name}`}>Actions <span aria-hidden="true">⌄</span></summary>
                <div className="school-actions-popover">
                  <label className="school-menu-item">{school.logo_url ? 'Change logo' : 'Upload logo'}<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" disabled={busy} onChange={(event) => { void uploadSchoolLogo(school, event.target.files?.[0]); event.currentTarget.value = ''; }}/></label>
                  <button type="button" className="school-menu-item" onClick={() => void copySchoolPortalLink(school)}>{copiedSchoolId === school.id ? 'Copied!' : 'Copy portal link'}</button>
                  <button type="button" className="school-menu-item" onClick={() => { setPlatformFeatureSchool({ id: school.id, name: school.name }); setError(''); setShowSchoolManagement(false); setActiveWorkspace('platform-features'); }}>Manage feature access</button>
                  <button type="button" className="school-menu-item" disabled={busy || school.status !== 'active'} onClick={() => { setPlatformQrSchool({ id: school.id, name: school.name }); setError(''); setShowSchoolManagement(false); setActiveWorkspace('platform-qr'); }}>Student QR passes</button>
                  <button type="button" className="school-menu-item" disabled={busy} onClick={() => void toggleSchoolStatus(school)}>{school.status === 'active' ? 'Suspend school' : 'Reactivate school'}</button>
                  {school.status === 'active' && <button type="button" className="school-menu-item" onClick={() => { setAdminSchoolId(adminSchoolId === school.id ? '' : school.id); setCreatedAdmin(null); setError(''); }}> {adminSchoolId === school.id ? 'Close admin form' : 'Assign administrator'}</button>}
                </div>
              </details>
              {adminSchoolId === school.id && <form className="school-create-form school-admin-form" onSubmit={createSchoolAdmin}>
                <h3>Assign school administrator</h3><p className="muted">Create a secure login for {school.name}. The administrator will change the temporary password at first sign-in.</p>
                <label htmlFor={`admin-name-${school.id}`}>Administrator full name</label><input id={`admin-name-${school.id}`} value={adminFullName} onChange={(event) => setAdminFullName(event.target.value)} placeholder="Full name" required minLength={2} maxLength={160}/>
                <label htmlFor={`admin-phone-${school.id}`}>Phone number</label><input id={`admin-phone-${school.id}`} type="tel" inputMode="tel" value={adminPhone} onChange={(event) => setAdminPhone(event.target.value)} placeholder="08012345678 or +2348012345678" required/>
                <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Creating account…' : 'Create school administrator'} <ArrowRight size={17}/></button>
                {createdAdmin && <div className="code-note"><strong>Administrator account created</strong><br/>School portal: https://tagin.smartschoolpro2026.workers.dev/s/{school.slug}<br/>Name: {createdAdmin.fullName}<br/>Phone: {createdAdmin.phone}<br/>Temporary password: <strong>{createdAdmin.temporaryPassword}</strong><br/><span>Share this password privately. It will not be shown again after you leave this screen.</span>
                  <button className="secondary-button" type="button" onClick={() => void navigator.clipboard?.writeText(`You have been invited to ${school.name} on TagIn. Open ${window.location.origin}/s/${school.slug} and sign in with phone ${createdAdmin.phone} and temporary password ${createdAdmin.temporaryPassword}. You will be asked to create a new password at first sign-in.`)}>Copy invitation</button>
                  <button className="primary-button" type="button" onClick={() => openWhatsAppInvitation(createdAdmin.phone, `You have been invited to ${school.name} on TagIn. Open ${window.location.origin}/s/${school.slug} and sign in with phone ${createdAdmin.phone} and temporary password ${createdAdmin.temporaryPassword}. You will be asked to create a new password at first sign-in.`)}>Send via WhatsApp</button>
                </div>}
              </form>}
            </article>)}</div>}
          {filteredSchools.length > schoolPageSize && <div className="school-directory-pagination"><span>Showing {(schoolPage - 1) * schoolPageSize + 1}–{Math.min(schoolPage * schoolPageSize, filteredSchools.length)} of {filteredSchools.length}</span><div><button className="secondary-button" type="button" disabled={schoolPage <= 1} onClick={() => setSchoolPage((page) => Math.max(1, page - 1))}><ChevronLeft size={16}/> Previous</button><span>Page {schoolPage} of {schoolPageCount}</span><button className="secondary-button" type="button" disabled={schoolPage >= schoolPageCount} onClick={() => setSchoolPage((page) => Math.min(schoolPageCount, page + 1))}>Next <ChevronRight size={16}/></button></div></div>}
        </section>
      </section>
) : (
      <>
        {isPlatformAdmin ? <section className="welcome-panel platform-admin-welcome"><div className="school-identity-copy"><h1>Welcome, {profile.full_name.split(" ")[0]}.</h1><p className="school-admin-role">{role}</p></div></section> : <section className="welcome-panel school-admin-welcome"><div className="school-identity-copy">{!isSchoolAdmin && <p className="eyebrow">{isParent ? "PARENT" : "SCHOOL WORKSPACE"}</p>}<h1>Welcome, {profile.full_name.split(" ")[0]}.</h1><p className="school-admin-role">{role}</p></div></section>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <section className="workspace-section"><p className="eyebrow">YOUR WORKSPACE</p><h2>{isPlatformAdmin ? 'Platform overview' : isSchoolAdmin ? 'School Admin Workspace' : isParent ? 'Parent / Guardian Workspace' : selectedMembership?.role === 'gate_staff' ? 'Gate Staff Workspace' : selectedMembership?.role === 'bus_staff' ? 'Bus Staff Workspace' : isUnifiedStaff ? `${staffJobTitle || 'School Staff'} Workspace` : `${role.replace(/^./, character => character.toUpperCase())} Workspace`}</h2><div className="workspace-grid">
          {(canCheckIn || canCheckOut) && <WorkspaceCard icon={<QrCode />} title="Scan student QR" description="Open the camera to record student arrival, verify departure and confirm authorised pickup." actionLabel="Open scanner" onAction={() => setActiveWorkspace('attendance-scan')} />}
          {isPlatformAdmin && <WorkspaceCard icon={<ShieldCheck />} title="School management" description="Create and manage school workspaces and administrators." actionLabel="Manage schools" onAction={() => { setError(''); setShowSchoolManagement(true); }} />}
          {isSchoolAdmin && <WorkspaceCard icon={<Users />} title="Student Management" description="Register students, assign classes and teachers, manage student records and access advanced options." actionLabel="Manage students" onAction={() => setActiveWorkspace('students')} />}
          {isUnifiedStaff && <WorkspaceCard icon={<BookOpen />} title="My classes" description="Open your assigned class registers and add new students to your classes." actionLabel="Open my classes" onAction={() => setActiveWorkspace('teacher')} />}
          {isSchoolAdmin && <WorkspaceCard icon={<Users />} title="Staff management" description="Create teacher and gate staff accounts, manage access and review staff permissions." actionLabel="Manage staff" onAction={() => setActiveWorkspace('staff')} />}
          {isSchoolAdmin && <WorkspaceCard icon={<HeartHandshake />} title="Parents and guardians" description="Create parent logins and securely link each family to its student records." actionLabel="Manage families" onAction={() => setActiveWorkspace('families')} />}

          {(isPlatformAdmin || isSchoolAdmin) && <WorkspaceCard icon={<ShieldCheck />} title="Activity & Audit Centre" description={isPlatformAdmin ? "Investigate actions and record changes across every registered school." : "Review who changed records and who performed school activities."} actionLabel="View activity logs" onAction={() => setActiveWorkspace('activity-audit')} />}
          {(isPlatformAdmin || isSchoolAdmin || isUnifiedStaff || selectedMembership?.role === 'gate_staff' || selectedMembership?.role === 'bus_staff') && <WorkspaceCard icon={<ClipboardList />} title="Reports and overview" description="Review attendance, student movement and operational activity." actionLabel="Open reports" onAction={() => setActiveWorkspace('reports')} />}
          {isSchoolAdmin && <WorkspaceCard icon={<ClipboardList />} title="Attendance Report" description="Review daily attendance by class, see student arrival and departure times, and export class reports." actionLabel="Open attendance report" onAction={() => setActiveWorkspace('attendance-report')} />}
          {isParent && <WorkspaceCard icon={<Bell />} title="Family updates" description="View your linked children's school arrival, departure, and attendance notifications." actionLabel="Open family portal" onAction={() => setActiveWorkspace('family')} />}
          {!isPlatformAdmin && !selectedMembership && !isParent && <WorkspaceCard icon={<ShieldCheck />} title="No school assigned" description="Your account is active, but no active school membership was found. Contact your administrator." />}
          {(selectedMembership?.role !== 'gate_staff' && (selectedMembership || isParent && guardianSchoolIds[0])) && <FeatureSubscriptionPanel client={client!} schoolId={selectedMembership?.school_id ?? guardianSchoolIds[0]} schoolName={selectedMembership?.schools?.name ?? schoolName} userId={session.user.id} mode="school" membershipRole={selectedMembership?.role ?? (isParent ? 'parent' : 'staff')} onOpenFeature={openSchoolFeature} />}
        </div></section>
      </>
    )}
    </KeepAlive>
    <footer className="workspace-footer"><span className="workspace-footer-brand"><strong>Powered by TagIn</strong><small>Safer Schools. Stronger Connections.</small></span><span><CheckCircle2 size={14} /> Secure session</span></footer>
  </main>;
}


function KeepAlive({ cacheKey, children }: { cacheKey: string; children: ReactNode }) {
  const [cache, setCache] = useState<Record<string, ReactNode>>({});
  const scrollPositions = useRef(new Map<string, number>());
  const activeKey = useRef(cacheKey);

  useEffect(() => {
    const rememberScroll = () => scrollPositions.current.set(activeKey.current, window.scrollY);
    window.addEventListener('scroll', rememberScroll, { passive: true });
    return () => window.removeEventListener('scroll', rememberScroll);
  }, []);

  useEffect(() => {
    if (activeKey.current === cacheKey) return;
    scrollPositions.current.set(activeKey.current, window.scrollY);
    activeKey.current = cacheKey;
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: scrollPositions.current.get(cacheKey) ?? 0, behavior: 'auto' });
    });
  }, [cacheKey]);

  useEffect(() => {
    setCache(current => current[cacheKey] ? current : { ...current, [cacheKey]: children });
  }, [cacheKey]);

  const entries = { ...cache, [cacheKey]: children };
  return <>{Object.entries(entries).map(([key, page]) => (
    <div key={key} style={{ display: key === cacheKey ? 'contents' : 'none' }}>{page}</div>
  ))}</>;
}

function openWhatsAppInvitation(phoneNumber: string, message: string) {
  const digits = phoneNumber.replace(/\D/g, '');
  const internationalNumber = digits.startsWith('0') ? `234${digits.slice(1)}` : digits;
  if (internationalNumber.length < 10) {
    window.alert('Please check the recipient phone number before opening WhatsApp.');
    return;
  }
  const url = `https://wa.me/${internationalNumber}?text=${encodeURIComponent(message)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

function Brand() {
  return <a className="brand" href="#top" aria-label="TagIn home">
    <img className="brand-logo" src="/tagin-logo.svg" alt="TagIn" />
  </a>;
}
function TagInAuthFooter() {
  return <footer className="tagin-auth-footer"><strong>Powered by TagIn</strong><span>Safer Schools. Stronger Connections.</span></footer>;
}
function WorkspaceCard({ icon, title, description, actionLabel, onAction }: { icon: ReactNode; title: string; description: string; actionLabel?: string; onAction?: () => void }) {
  const content = <><div className="workspace-card-icon">{icon}</div><h3>{title}</h3><p>{description}</p><span className="module-action">{actionLabel ?? 'Open module'} <ArrowRight size={14} /></span></>;
  return onAction
    ? <button className="workspace-card workspace-card-button" type="button" onClick={onAction} aria-label={`${title}. ${actionLabel ?? 'Open module'}`}>{content}</button>
    : <article className="workspace-card"><div className="workspace-card-icon">{icon}</div><h3>{title}</h3><p>{description}</p><span className="coming-soon">MODULE IN DEVELOPMENT</span></article>;
}
