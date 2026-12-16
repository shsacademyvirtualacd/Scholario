import { useEffect, useState } from 'react';
import { useAuth } from '../../../features/auth/AuthContext';
import { studentSections, type StudentSection } from '../../../lib/studentSections';

export default function StudentSectionEditor({ id }: { id: string }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const [sections, setSections] = useState<StudentSection[]>([]);
  const [status, setStatus] = useState<{ paid: boolean; winner: boolean }>();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const base = '/api/admin/student-sections?student=' + encodeURIComponent(id);

  useEffect(() => {
    const abort = new AbortController();
    setStatus(undefined);
    setNotice('');
    if (token) {
      void fetch(base, {
        headers: { Authorization: 'Bearer ' + token },
        signal: abort.signal,
      })
        .then(async (reply) => {
          const data = await reply.json();
          if (!reply.ok) throw new Error(data.error || 'Could not load access.');
          if (!abort.signal.aborted) {
            setSections(Array.isArray(data.sections) ? data.sections : []);
            setStatus(data);
          }
        })
        .catch((error) => {
          if (!abort.signal.aborted) setNotice(error.message);
        });
    }
    return () => abort.abort();
  }, [base, token]);

  async function save() {
    if (!status || !token) return;
    setSaving(true);
    setNotice('');
    try {
      const reply = await fetch(base, {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sections }),
      });
      const data = await reply.json();
      if (!reply.ok) throw new Error(data.error || 'Could not save access.');
      setSections(Array.isArray(data.sections) ? data.sections : []);
      setNotice('Dashboard access saved. Tuition and booklet purchases were not changed.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not save access.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-3">
      <h4 className="text-xs font-black text-neutral-900 dark:text-neutral-100 uppercase tracking-wider">
        Dashboard Access
      </h4>
      <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
        {status?.paid
          ? 'Tuition is paid. All student sections stay open. These settings apply only when tuition is unpaid.'
          : 'Grant individual sections without changing tuition. Store booklets still require purchase.'}
      </p>
      {status && (
        <>
          <fieldset disabled={saving} className="space-y-1">
            <legend className="sr-only">Extra sections</legend>
            {(Object.keys(studentSections) as StudentSection[]).map((section) => (
              <label key={section} className="flex min-h-11 items-center gap-3 text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                <input
                  type="checkbox"
                  className="size-4 accent-[#F4C430]"
                  checked={sections.includes(section)}
                  disabled={section === 'tests' && !status.winner && !sections.includes('tests')}
                  onChange={(event) =>
                    setSections((previous) =>
                      event.target.checked
                        ? [...previous, section]
                        : previous.filter((value) => value !== section)
                    )
                  }
                />
                <span>{studentSections[section].label}</span>
              </label>
            ))}
          </fieldset>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
            Free Testing Center access is for the top 10 scholarship students, starting Dec 20 (Pakistan time). Class notes are separate from Store booklets.
          </p>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="rounded-xl bg-neutral-900 dark:bg-[#F4C430] px-4 py-2 text-xs font-bold text-white dark:text-neutral-950 disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save dashboard access'}
          </button>
        </>
      )}
      {notice && (
        <p role="status" className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
          {notice}
        </p>
      )}
    </section>
  );
}
