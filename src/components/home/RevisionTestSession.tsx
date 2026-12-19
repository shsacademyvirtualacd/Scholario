import { ArrowRight, BookOpen, ClipboardList } from 'lucide-react';
import { Link } from 'react-router-dom';

export const REVISION_TEST_SESSION_VERSION = 'two-sessions-2026-07-06-12-01-tests-12-28';

export default function RevisionTestSession({ compact = false }: { compact?: boolean }) {
  const headingId = compact ? 'academic-sessions-compact' : 'academic-sessions-heading';
  return (
    <section
      id={compact ? undefined : 'revision-test-session'}
      aria-labelledby={headingId}
      className={compact ? 'space-y-3' : 'mx-4 scroll-mt-28 sm:mx-8 lg:mx-auto lg:max-w-[1120px]'}
    >
      <h2 id={headingId} className={compact ? 'text-sm font-extrabold text-slate-900' : 'mb-4 text-2xl font-extrabold tracking-tight text-slate-950 sm:text-3xl'}>
        Academic Sessions
      </h2>
      <div className={compact ? 'grid gap-2.5 sm:grid-cols-2' : 'grid gap-4 md:grid-cols-2'}>
        <article className="rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
          <div className="mb-2 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-700">
            <BookOpen size={16} aria-hidden="true" /> <time dateTime="2026-07-06">July 6, 2026</time>
          </div>
          <h3 className="text-lg font-extrabold text-slate-950 sm:text-xl">Regular Classes</h3>
          <p className="mt-1 text-sm text-slate-700">Regular classes began on July 6.</p>
        </article>
        <article className="rounded-2xl border border-violet-200 bg-[#F7F5FF] p-4 sm:p-5">
          <div className="mb-2 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-violet-700">
            <ClipboardList size={16} aria-hidden="true" /> <time dateTime="2026-12-01">December 1, 2026</time>
          </div>
          <h3 className="text-lg font-extrabold text-[#1E1B2E] sm:text-xl">Revision &amp; Test Session</h3>
          <p className="mt-1 text-sm text-slate-700">
            Revision began December 1. Tests start <time className="font-bold" dateTime="2026-12-28">December 28</time>.
          </p>
          <p className="mt-3 text-sm font-bold text-[#1E1B2E]">PKR 3,000/month for Matric · PKR 4,000/month for FSc/ICS</p>
          <p className="mt-1 text-xs text-slate-600">Same monthly fees across all offered Matric and FSc/ICS boards.</p>
        </article>
      </div>
      {!compact && (
        <Link to="/register" className="mt-4 inline-flex items-center gap-2 rounded-full bg-violet-600 px-5 py-2.5 text-sm font-extrabold text-white hover:bg-violet-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-700">
          Register &amp; Apply <ArrowRight size={15} aria-hidden="true" />
        </Link>
      )}
    </section>
  );
}
