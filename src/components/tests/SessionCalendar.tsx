import { useState } from 'react';
import calendar from './calendar2027.json';

export default function SessionCalendar({
  grade = '',
  expanded = false,
  choose,
}: {
  grade?: string;
  expanded?: boolean;
  choose?: (date: string, title: string) => void;
}) {
  const tracks = Object.keys(calendar) as (keyof typeof calendar)[];
  const [track, setTrack] = useState(
    tracks.find((t) => t.startsWith(grade)) || tracks[0],
  );
  const [query, setQuery] = useState('');
  const [phase, setPhase] = useState('');
  const { days, note } = calendar[track];
  const matches = days.filter(
    (d) =>
      (!phase || phase === d.phase) &&
      [d.date, ...d.items]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <details
      open={expanded || undefined}
      id="fbise-calendar"
      className="my-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-left text-sm text-slate-900"
    >
      <summary
        onClick={expanded ? (e) => e.preventDefault() : undefined}
        className="cursor-pointer font-bold"
      >
        {expanded
          ? 'FBISE 2027 · Revision schedule'
          : 'FBISE 2027 · View test schedule for Classes 9–11'}
      </summary>
      <div className="my-3 flex flex-wrap gap-2">
        <select
          aria-label="Class and stream"
          className="rounded-lg bg-white p-2"
          value={track}
          onChange={(e) => {
            setTrack(e.target.value as typeof track);
            setPhase('');
            setQuery('');
          }}
        >
          {tracks.map((t) => (
            <option key={t} value={t}>
              Class {t}
            </option>
          ))}
        </select>
        <select
          aria-label="Revision phase"
          className="rounded-lg bg-white p-2"
          value={phase}
          onChange={(e) => setPhase(e.target.value)}
        >
          <option value="">All phases</option>
          {[...new Set(days.map((d) => d.phase))].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <input
          className="min-w-0 flex-1 rounded-lg bg-white p-2"
          type="search"
          aria-label="Search schedule"
          placeholder="Subject, chapter or date"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <p>{note} Check your Testing Center for published times.</p>
      <p className="mb-3 text-xs">
        Check Urdu and Islamiat portions against your prescribed textbook
        edition.
      </p>
      <div
        className="max-h-[52vh] space-y-2 overflow-y-auto"
        key={track + phase + query}
      >
        {!matches.length && <p>No matching days.</p>}
        {matches.map((d) => (
          <article
            key={d.date}
            className="grid gap-3 rounded-xl bg-white p-3 sm:grid-cols-[9rem_1fr_1fr]"
          >
            <header className="font-bold">
              {new Date(d.date).toLocaleDateString('en-GB', {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                timeZone: 'UTC',
              })}
              <div className="text-xs text-amber-800">{d.phase}</div>
            </header>
            {d.items.map((item, i) => (
              <div key={i} className="whitespace-pre-line break-words">
                {item.split('\n').map((line, k) => (
                  <div
                    key={k}
                    dir="auto"
                    className={k ? 'leading-6' : 'font-semibold'}
                  >
                    {line}
                  </div>
                ))}
                {choose && (
                  <button
                    type="button"
                    className="mt-2 font-semibold underline"
                    onClick={() => choose(d.date, item.split('\n')[0])}
                  >
                    Use date and title
                  </button>
                )}
              </div>
            ))}
          </article>
        ))}
      </div>
    </details>
  );
}
