import { ArrowRight, CalendarDays, ClipboardList } from 'lucide-react';
import { Link } from 'react-router-dom';

export const REVISION_TEST_SESSION_VERSION = 'revision-tests-2026-12-22';

const tuition = [
  { name: 'Matric', grade: 'Classes 9 & 10', amount: '3,000' },
  { name: 'FSc & ICS', grade: 'Classes 11 & 12', amount: '4,000' },
];

export default function RevisionTestSession({ compact = false }: { compact?: boolean }) {
  return (
    <section
      id={compact ? undefined : 'revision-test-session'}
      aria-labelledby={compact ? 'revision-session-announcement' : 'revision-session-heading'}
      className={compact
        ? 'rounded-2xl border border-slate-200 bg-white p-4'
        : 'mx-4 scroll-mt-28 rounded-3xl border border-slate-200 bg-gradient-to-br from-amber-50 to-white p-5 sm:mx-8 sm:p-8 lg:mx-auto lg:max-w-[1120px]'}
    >
      <div className={compact ? 'space-y-4' : 'grid gap-5 lg:grid-cols-[1.2fr_1fr] lg:items-center lg:gap-8'}>
        <div>
          <p className="mb-2 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-800">
            <ClipboardList size={15} aria-hidden="true" /> December 2026
          </p>
          <h2 id={compact ? 'revision-session-announcement' : 'revision-session-heading'} className={compact ? 'text-lg font-extrabold text-slate-950' : 'text-2xl font-extrabold tracking-tight text-slate-950 sm:text-3xl'}>
            Revision &amp; Test Session
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-700">
            Regular classes and revision began on <time dateTime="2026-12-01" className="font-semibold">December 1</time>.
          </p>
          <p className="mt-2 flex items-center gap-2 text-sm font-bold text-slate-900">
            <CalendarDays size={16} className="shrink-0 text-amber-700" aria-hidden="true" />
            <span>Tests start <time dateTime="2026-12-22">December 22, 2026</time>.</span>
          </p>
          {!compact && (
            <Link to="/register" className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#F2C230] px-4 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800">
              Register &amp; Apply <ArrowRight size={15} aria-hidden="true" />
            </Link>
          )}
        </div>
        <div>
          <dl className="grid grid-cols-2 gap-2.5">
            {tuition.map(({ name, grade, amount }) => (
              <div key={name} className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                <dt className="text-sm font-extrabold text-slate-900">{name}</dt>
                <dd className="mt-0.5 text-xs text-slate-600">{grade}</dd>
                <dd className="mt-1.5 text-sm font-extrabold tabular-nums text-slate-950 sm:text-lg">PKR {amount}</dd>
                <dd className="text-xs font-medium text-slate-600">per month</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs leading-relaxed text-slate-700">Same monthly session fees across all offered Matric and FSc/ICS boards.</p>
        </div>
      </div>
    </section>
  );
}
