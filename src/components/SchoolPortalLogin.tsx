import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import type { SupabaseClient, Session } from '@supabase/supabase-js';
import { ThemeToggle } from './ThemeToggle';

type SchoolPortal = { id: string; name: string; slug: string; logo_url: string | null; status: 'active' | 'suspended' };
type Props = { client: SupabaseClient; slug: string; theme: 'light' | 'dark'; onToggleTheme: () => void };

export function SchoolPortalLogin({ client, slug, theme, onToggleTheme }: Props) {
  const [school, setSchool] = useState<SchoolPortal | null>(null);
  const [loading, setLoading] = useState(true);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetch('/api/public/school/' + encodeURIComponent(slug), { headers: { Accept: 'application/json' } })
      .then(async response => {
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.school) throw new Error(data?.error || 'We could not find this school portal.');
        if (alive) setSchool(data.school as SchoolPortal);
      })
      .catch(err => { if (alive) setError(err instanceof Error ? err.message : 'This school portal is unavailable.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [slug]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!school || school.status !== 'active') return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/auth/phone-password-login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phone.trim(), password, schoolSlug: school.slug }),
      });
      const result = await response.json().catch(() => null) as { session?: Session; error?: string } | null;
      if (!response.ok) throw new Error(result?.error || 'We could not sign you in. Please try again.');
      if (!result?.session?.access_token || !result.session.refresh_token) throw new Error('The sign-in service did not return a complete secure session.');
      const { error: sessionError } = await client.auth.setSession({
        access_token: result.session.access_token, refresh_token: result.session.refresh_token,
      });
      if (sessionError) throw new Error('Your details were accepted, but your secure session could not be started. Please try again.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not complete sign-in.');
    } finally { setBusy(false); }
  }

  const initials = school?.name.split(/\\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase() || 'S';
  return <main className="school-portal-shell">
    <ThemeToggle theme={theme} onToggle={onToggleTheme} />
    <section className="school-portal-card">
      {loading ? <div className="school-portal-loading">Loading school portal…</div> : school ? <>
        <header className="school-portal-identity">
          {school.logo_url ? <img className="school-portal-logo-image" src={school.logo_url} alt={`${school.name} logo`} /> : <div className="school-portal-logo" aria-hidden="true">{initials}</div>}
          <h1>{school.name}</h1>
        </header>
        {school.status !== 'active' ? <div className="school-portal-error" role="alert">This school portal is currently unavailable. Please contact the school administrator.</div> : <form className="school-portal-form" onSubmit={signIn}>
          <label htmlFor="school-portal-phone">Phone number</label>
          <input id="school-portal-phone" type="tel" autoComplete="tel" inputMode="tel" placeholder="08012345678" value={phone} onChange={event => setPhone(event.target.value)} required />
          <label htmlFor="school-portal-password">Password</label>
          <div className="school-portal-password">
            <input id="school-portal-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" value={password} onChange={event => setPassword(event.target.value)} required />
            <button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
          </div>
          <label className="school-portal-remember"><input type="checkbox"/> <span>Keep me logged in</span></label>
          {error && <p className="school-portal-error" role="alert">{error}</p>}
          <button className="school-portal-submit" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'SIGN IN'} <ArrowRight size={17}/></button>
          <p className="school-portal-forgot">Need help signing in? <button type="button" className="forgot-password-link" onClick={() => setError("Password recovery is managed securely by your school. Please contact your school administrator with your registered phone number. Never share your current password.")}>Forgot password?</button></p>
        </form>}
      </> : <div className="school-portal-error" role="alert">{error || 'This school portal could not be loaded.'}</div>}
      <footer className="school-portal-footer tagin-auth-footer"><strong>Powered by TagIn</strong><span>Safer Schools. Stronger Connections.</span></footer>
    </section>
  </main>;
}
