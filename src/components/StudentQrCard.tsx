import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Printer, ShieldCheck, X } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { verifyAndRecordStudentExport } from '../lib/studentExportSecurity';

type QRCodeConstructor = {
  new(element: HTMLElement, options: { text: string; width: number; height: number; colorDark: string; colorLight: string; correctLevel: number }): unknown;
  CorrectLevel?: { M: number };
};
declare global {
  interface Window { QRCode?: QRCodeConstructor }
}
type Props = { token: string; referenceCode: string; client: SupabaseClient; schoolId: string; canExport: boolean; onClose: () => void };

export function StudentQrCard({ token, referenceCode, client, schoolId, canExport, onClose }: Props) {
  const target = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [showVerify, setShowVerify] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!target.current) return;
    target.current.innerHTML = '';
    if (!window.QRCode) { setError('The QR code generator could not be loaded. Refresh and try again.'); return; }
    try {
      new window.QRCode(target.current, {
        text: 'https://tagin.smartschoolpro2026.workers.dev/scan?code=' + encodeURIComponent('TAGIN:' + token),
        width: 248, height: 248, colorDark: '#123f30', colorLight: '#ffffff',
        correctLevel: window.QRCode.CorrectLevel?.M ?? 0,
      });
    } catch { setError('The QR code could not be created. Please try again.'); }
    return () => { if (target.current) target.current.innerHTML = ''; };
  }, [token]);

  async function confirmPrint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password || exporting) return;
    setExporting(true);
    setError('');
    try {
      await verifyAndRecordStudentExport({
        client, schoolId, password, format: 'pdf', recordCount: 1,
        filters: { export: 'single_student_qr_card' },
      });
      setPassword('');
      setShowVerify(false);
      const previousTitle = document.title;
      document.title = 'TagIn-Student-QR-Card';
      window.print();
      document.title = previousTitle;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The QR card could not be exported.');
    } finally { setExporting(false); }
  }

  return <div className="tagin-qr-overlay" role="dialog" aria-modal="true" aria-label="Anonymous student TagIn QR pass">
    <section className="tagin-qr-card">
      <button className="tagin-qr-close" type="button" onClick={onClose} aria-label="Close QR code"><X size={19}/></button>
      <p className="eyebrow">STUDENT ACCESS</p>
      <p className="tagin-qr-reference">{referenceCode}</p>
      <div className="tagin-qr-image" ref={target}/>
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="tagin-qr-note">This QR card displays only the student reference number, not the student name. Keep it with the student. If it is lost, issue a replacement to revoke the previous code.</p>
      {canExport && <div className="tagin-qr-actions">
        {!showVerify ? <button className="primary-button" type="button" onClick={() => { setShowVerify(true); setError(''); }}><Printer size={16}/> Print / save QR card as PDF</button> : <form className="student-export-verification student-export-verification-single" onSubmit={confirmPrint}>
          <div><ShieldCheck size={20}/><div><strong>Confirm your identity</strong><p>Enter your current TagIn password to continue.</p></div></div>
          <input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} placeholder="Current login password" required/>
          <div className="student-export-actions"><button className="primary-button" type="submit" disabled={exporting}>{exporting ? 'Verifying…' : 'Verify and continue'}</button><button className="secondary-button" type="button" onClick={() => { setShowVerify(false); setPassword(''); }}>Cancel</button></div>
        </form>}
      </div>}
      <div className="tagin-qr-actions"><button className="secondary-button" type="button" onClick={onClose}>Done</button></div>
    </section>
  </div>;
}
