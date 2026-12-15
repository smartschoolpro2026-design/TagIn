import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Download, Printer, ShieldCheck, X } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { verifyAndRecordStudentExport } from '../lib/studentExportSecurity';

type QRCodeConstructor = {
  new(element: HTMLElement, options: { text: string; width: number; height: number; colorDark: string; colorLight: string; correctLevel: number }): unknown;
  CorrectLevel?: { M: number };
};
declare global { interface Window { QRCode?: QRCodeConstructor } }
export type BulkQrStudent = { id: string; full_name: string; class_name: string | null; level: string | null; token: string; reference_code: string };
type Props = {
  client: SupabaseClient;
  schoolId: string;
  schoolName: string;
  classLabel: string;
  students: BulkQrStudent[];
  canExport: boolean;
  onClose: () => void;
};

const csvCell = (value: string) => '"' + value.replaceAll('"', '""').replace(/[\r\n]+/g, ' ') + '"';
const safeFilePart = (value: string) => value.normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();

export function BulkStudentQrCards({ client, schoolId, schoolName, classLabel, students, canExport, onClose }: Props) {
  const root = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [exportType, setExportType] = useState<'pdf' | 'csv' | ''>('');
  const [password, setPassword] = useState('');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!root.current) return;
    root.current.querySelectorAll('[data-qr-token]').forEach((node) => {
      const element = node as HTMLElement;
      element.innerHTML = '';
      const token = element.dataset.qrToken;
      if (!token || !window.QRCode) { setError('The QR generator is unavailable. Refresh and try again.'); return; }
      try {
        new window.QRCode(element, {
          text: 'https://tagin.smartschoolpro2026.workers.dev/scan?code=' + encodeURIComponent('TAGIN:' + token),
          width: 172, height: 172, colorDark: '#123f30', colorLight: '#ffffff',
          correctLevel: window.QRCode.CorrectLevel?.M ?? 0,
        });
      } catch { setError('One or more QR codes could not be rendered. Please refresh and try again.'); }
    });
  }, [students]);

  async function confirmExport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!exportType || exporting || !password) return;
    setExporting(true);
    setError('');
    setNotice('');
    try {
      await verifyAndRecordStudentExport({
        client, schoolId, password, format: exportType, recordCount: students.length,
        filters: { export: exportType === 'pdf' ? 'student_qr_cards' : 'student_reference_register', class: classLabel },
      });
      setPassword('');
      setExportType('');
      if (exportType === 'pdf') {
        const previousTitle = document.title;
        document.title = 'TagIn-QR-Cards-' + safeFilePart(schoolName) + '-' + safeFilePart(classLabel);
        window.print();
        document.title = previousTitle;
        setNotice('The QR cards are ready in your print dialog. Choose Save as PDF to download them.');
      } else {
        const rows = [
          ['Student name', 'Reference number', 'Class'],
          ...students.map(student => [
            student.full_name,
            student.reference_code,
            [student.class_name || classLabel, student.level].filter(Boolean).join(' · '),
          ]),
        ];
        const csv = '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'tagin-student-reference-register-' + safeFilePart(schoolName) + '-' + safeFilePart(classLabel) + '-' + new Date().toISOString().slice(0, 10) + '.csv';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        setNotice('The student reference register has been downloaded. Open the CSV file with Excel or Google Sheets.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The export could not be completed.');
    } finally {
      setExporting(false);
    }
  }

  return <div className="tagin-qr-overlay tagin-bulk-qr-overlay" role="dialog" aria-modal="true" aria-label="Class student QR cards">
    <section className="tagin-bulk-qr-panel">
      <header className="tagin-bulk-qr-heading">
        <div><p className="eyebrow">TAGIN · STUDENT IDENTITY</p><h2>{classLabel} QR passes</h2><p>{schoolName} · {students.length} active student cards</p></div>
        <button className="tagin-qr-close" type="button" onClick={onClose} aria-label="Close QR cards"><X size={19}/></button>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="student-notice" role="status">{notice}</p>}
      <div className="tagin-bulk-qr-grid" ref={root}>{students.map(student => <article className="tagin-bulk-qr-card" key={student.id}>
        <p className="tagin-bulk-brand">STUDENT ACCESS</p>
        <small className="tagin-bulk-reference">{student.reference_code}</small>
        <div className="tagin-bulk-qr-image" data-qr-token={student.token}/>
      </article>)}</div>
      {canExport && <div className="student-export-panel">
        <div className="student-export-actions">
          <button className="primary-button" type="button" onClick={() => { setExportType('pdf'); setPassword(''); setError(''); setNotice(''); }} disabled={exporting}><Printer size={16}/> Print / save QR cards as PDF</button>
          <button className="secondary-button" type="button" onClick={() => { setExportType('csv'); setPassword(''); setError(''); setNotice(''); }} disabled={exporting}><Download size={16}/> Download reference register (CSV for Excel)</button>
        </div>
        {exportType && <form className="student-export-verification" onSubmit={confirmExport}>
          <div><ShieldCheck size={20}/><div><strong>Confirm your identity</strong><p>Enter your current TagIn password before this download. The QR cards contain no student names or reference numbers.</p></div></div>
          <input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} placeholder="Current login password" required/>
          <div className="student-export-actions"><button className="primary-button" type="submit" disabled={exporting}>{exporting ? 'Verifying…' : exportType === 'pdf' ? 'Verify and continue to PDF' : 'Verify and download register'}</button><button className="secondary-button" type="button" onClick={() => { setExportType(''); setPassword(''); }}>Cancel</button></div>
        </form>}
      </div>}
      <footer className="tagin-qr-actions tagin-bulk-qr-actions"><button className="secondary-button" type="button" onClick={onClose}>Done</button></footer>
    </section>
  </div>;
}
