import ExaminationBoardSelect from '../../common/ExaminationBoardSelect';
import { normalizeExaminationBoard } from '../../../lib/examinationBoards';
import { useEffect, useRef, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { useAuth } from '../../../features/auth/AuthContext';
import type { ClassOffering } from '../../../types';
import { toast } from 'sonner';

const field = 'w-full rounded-lg border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-600';

export default function ManualStudentAccount({ offerings }: { offerings: ClassOffering[] }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const [enabled, setEnabled] = useState(false);
  const [fullName, setFullName] = useState('');
  const [examinationBoard,setExaminationBoard]=useState<string|null>(null);
  const [offeringIds, setOfferingIds] = useState<string[]>([]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [verifiedAddress, setVerifiedAddress] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    setEnabled(false);
    if (!token) return;
    const controller = new AbortController();
    void fetch('/api/admin/manual-student', {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal,
    }).then(async r => setEnabled(r.ok && (await r.json()).enabled === true)).catch(() => {});
    return () => controller.abort();
  }, [token]);

  const clear = () => {
    setFullName(''); setOfferingIds([]); setExaminationBoard(null); setEmail(''); setPassword(''); setVerifiedAddress(false); setError('');
  };

  if (!enabled) return null;
  const active = offerings.find(o => o.id === offeringIds[0]);
  const courseStream = offerings.find(o => offeringIds.includes(o.id) && o.stream_id)?.stream_id;
  const validChoices = offerings.filter(o => /^[0-9a-f-]{36}$/i.test(o.id));
  return <>
    <button type="button" onClick={() => dialog.current?.showModal()}
      className="inline-flex items-center gap-2 rounded-xl bg-[#F4C430] px-3 py-2 text-xs font-bold text-neutral-900">
      <UserPlus size={16} /> Create student login
    </button>
    <dialog ref={dialog} onClose={clear} onCancel={event => { if (busy) event.preventDefault(); }}
      className="m-auto max-h-[90vh] w-[min(92vw,28rem)] overflow-y-auto rounded-2xl bg-white p-5 text-neutral-900 shadow-xl backdrop:bg-black/50 dark:bg-neutral-900 dark:text-white">
      <form className="space-y-4" onSubmit={async event => {
        event.preventDefault();
        if (busy || !token || !verifiedAddress || offeringIds.length === 0) return;
        setError(''); setBusy(true);
        try {
          const r = await fetch('/api/admin/manual-student', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ email, fullName, offeringIds, password, verifiedAddress, examinationBoard:normalizeExaminationBoard(active?.board_id || active?.class?.board_id,examinationBoard,String(active?.grade||active?.class?.grade||'')) }),
          });
          const data = await r.json().catch(() => null);
          if (!r.ok || data?.ok !== true) {
            setError(data?.error || 'Could not create the login. Try again.');
            return;
          }
          dialog.current?.close();
          toast.success('Student login created. No email was sent.');
        } catch {
          setError('Could not reach Scholario. Check your connection and retry.');
        } finally { setPassword(''); setBusy(false); }
      }}>
        <div>
          <h2 className="text-lg font-bold">Create student login</h2>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Create a roster entry and login, then assign courses. Existing logins and fee status stay unchanged.
          </p>
        </div>
        <label className="block text-sm font-semibold">Student’s full name
          <input className={field} value={fullName} onChange={e => setFullName(e.target.value)} required minLength={2} maxLength={100} />
        </label>
        <label className="block text-sm font-semibold">Student’s email
          <input className={field} type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="off" maxLength={254} />
        </label>
        <label className="block text-sm font-semibold">Temporary password
          <input className={field} type="password" value={password} onChange={e => setPassword(e.target.value)}
            required minLength={12} maxLength={72} autoComplete="new-password" />
          <span className="text-xs font-normal text-neutral-500 dark:text-neutral-400">At least 12 characters. Share it privately with the student; Scholario won’t email it.</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input className="mt-1" type="checkbox" checked={verifiedAddress} onChange={e => setVerifiedAddress(e.target.checked)} required />
          I confirmed that this student controls this email address.
        </label>
        <fieldset className="space-y-1">
          <legend className="text-sm font-semibold">Assign courses</legend>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">Choose at least one course from the same class and stream.</p>
          <div className="max-h-40 overflow-y-auto rounded-lg border border-neutral-300 p-2 dark:border-neutral-600">
            {validChoices.length === 0 && <p className="text-sm">No courses available.</p>}
            {validChoices.map(o => {
              const checked = offeringIds.includes(o.id);
              const disabled = !checked && Boolean((active && active.class_id !== o.class_id) ||
                (courseStream && o.stream_id && courseStream !== o.stream_id) || offeringIds.length >= 24);
              return <label key={o.id} className="flex items-center gap-2 px-1 py-1 text-xs">
                <input type="checkbox" checked={checked} disabled={disabled}
                  onChange={() => { if (checked && offeringIds.length===1) setExaminationBoard(null); setOfferingIds(ids => checked ? ids.filter(id => id !== o.id) : [...ids, o.id]); }} />
                {o.board_name || o.class?.board?.name} {o.grade && `Grade ${o.grade} · `}{o.subject_name || o.subject?.name || 'Course'}{o.stream?.name ? ` · ${o.stream.name}` : ''}
              </label>;
            })}
          </div>
        </fieldset>
        <ExaminationBoardSelect group={active?.board_id||active?.class?.board_id} grade={String(active?.grade||active?.class?.grade||'')} value={examinationBoard} onChange={setExaminationBoard}/>
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} className="px-3 py-2 text-sm" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" disabled={busy || !verifiedAddress || offeringIds.length === 0}
            className="rounded-lg bg-[#F4C430] px-4 py-2 text-sm font-bold text-neutral-900 disabled:opacity-50">{busy ? 'Creating…' : 'Create login'}</button>
        </div>
      </form>
    </dialog>
  </>;
}
