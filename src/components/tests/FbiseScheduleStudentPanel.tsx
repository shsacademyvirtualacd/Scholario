import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Calendar,
  Clock,
  ExternalLink,
  FileText,
  Loader2,
  Play,
  RefreshCw,
  Timer,
} from 'lucide-react';
import { formatPKTDateLabel, formatTime12hPKT, isValidOptionalUrl } from '../../lib/testSessionService';
import {
  FBISE_PHASE_LABELS,
  getFbiseEntryCountdownPKT,
  listFbiseEntriesForStudent,
  type FbisePhase,
  type FbiseScheduleEntry,
} from '../../lib/fbiseScheduleImportService';

interface FbiseScheduleStudentPanelProps {
  studentBoardId?: string | null;
  studentGrade?: string | null;
  studentStream?: string | null;
  onOpenLinkedTest?: (testId: string) => void;
}

const PHASE_FILTERS: Array<{ id: 'all' | FbisePhase; label: string }> = [
  { id: 'all', label: 'All Phases' },
  { id: 'round_1', label: 'Round 1' },
  { id: 'round_2', label: 'Round 2' },
  { id: 'half_book', label: 'Half Book' },
  { id: 'flp', label: 'FLP' },
  { id: 'sunday_test', label: 'Sunday Test' },
];

export const FbiseScheduleStudentPanel: React.FC<FbiseScheduleStudentPanelProps> = ({
  studentBoardId,
  studentGrade,
  studentStream,
  onOpenLinkedTest,
}) => {
  const [entries, setEntries] = useState<FbiseScheduleEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [phaseFilter, setPhaseFilter] = useState<'all' | FbisePhase>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadSchedule = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await listFbiseEntriesForStudent({
        boardId: studentBoardId,
        grade: studentGrade,
        stream: studentStream,
      });
      setEntries(rows);
    } catch (err: any) {
      setError(err?.message || 'Could not load your test schedule.');
    } finally {
      setLoading(false);
    }
  }, [studentBoardId, studentGrade, studentStream]);

  useEffect(() => {
    loadSchedule();
  }, [loadSchedule]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const filtered = useMemo(() => {
    if (phaseFilter === 'all') return entries;
    return entries.filter((e) => e.phase === phaseFilter);
  }, [entries, phaseFilter]);

  const highlighted = useMemo(() => {
    const live = entries.find(
      (e) => e.status === 'live' || getFbiseEntryCountdownPKT(e, nowMs).isLive
    );
    if (live) return live;
    const upcoming = entries.find((e) => {
      const cd = getFbiseEntryCountdownPKT(e, nowMs);
      return !cd.isPast && e.status !== 'closed';
    });
    return upcoming || null;
  }, [entries, nowMs]);

  const highlightCountdown = highlighted ? getFbiseEntryCountdownPKT(highlighted, nowMs) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Your Test Schedule</h2>
          <p className="text-xs text-slate-600">
            Grade {studentGrade || '—'}
            {studentStream ? ` • ${studentStream}` : ''} • Asia/Karachi (PKT)
          </p>
        </div>
        <button
          type="button"
          onClick={loadSchedule}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-xs font-semibold hover:bg-violet-100 self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* Highlighted Today / Next Test Card */}
      {highlighted && highlightCountdown && (
        <div className="rounded-2xl bg-gradient-to-br from-violet-600 to-indigo-600 text-white p-5 shadow-md">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/20 text-[11px] font-semibold">
                <Timer className="w-3.5 h-3.5" />
                {highlightCountdown.isLive
                  ? 'Live Right Now'
                  : highlightCountdown.isToday
                  ? 'Today’s Test'
                  : 'Next Upcoming Test'}
              </div>
              <h3 className="text-xl font-bold">{highlighted.subject}</h3>
              <p className="text-xs text-violet-100">
                {highlighted.phase_label || FBISE_PHASE_LABELS[highlighted.phase]} •{' '}
                {formatPKTDateLabel(highlighted.test_date)}{' '}
                {highlighted.start_time ? `• ${formatTime12hPKT(highlighted.start_time)} PKT` : ''}
                {highlighted.total_marks ? ` • ${highlighted.total_marks} marks` : ''}
              </p>
              {highlighted.syllabus && (
                <p className="text-xs text-white/90 pt-1">
                  <span className="font-semibold">Syllabus:</span> {highlighted.syllabus}
                </p>
              )}
            </div>
            <div className="text-left sm:text-right space-y-2 shrink-0">
              <div className="text-2xl font-extrabold tracking-tight">
                {highlightCountdown.label}
              </div>
              {(highlighted.status === 'live' || highlightCountdown.isLive) && (
                <>
                  {highlighted.linked_test_id && onOpenLinkedTest ? (
                    <button
                      type="button"
                      onClick={() => onOpenLinkedTest(highlighted.linked_test_id!)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-violet-700 text-xs font-bold hover:bg-violet-50"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Start Test
                    </button>
                  ) : highlighted.test_url && isValidOptionalUrl(highlighted.test_url) ? (
                    <a
                      href={highlighted.test_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-violet-700 text-xs font-bold hover:bg-violet-50"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Start Test
                    </a>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Phase filter chips */}
      <div className="flex flex-wrap gap-2">
        {PHASE_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setPhaseFilter(f.id)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
              phaseFilter === f.id
                ? 'bg-violet-600 text-white border-violet-600'
                : 'bg-white text-slate-700 border-violet-200 hover:bg-violet-50'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="rounded-2xl bg-white border border-violet-100 p-10 flex items-center justify-center text-sm text-slate-500 gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-violet-600" />
          Loading your test schedule…
        </div>
      ) : error ? (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-700">
          {error}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl bg-white border border-dashed border-violet-200 p-10 text-center">
          <Calendar className="w-8 h-8 text-violet-400 mx-auto mb-2" />
          <p className="text-sm font-semibold text-slate-800">
            No scheduled tests published for your class yet
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Check back once your academic schedule is published.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((entry) => {
            const cd = getFbiseEntryCountdownPKT(entry, nowMs);
            const isLive = entry.status === 'live' || cd.isLive;
            const isCompleted = entry.status === 'closed' || cd.isPast;
            return (
              <div
                key={entry.id}
                className={`rounded-2xl bg-white border p-4 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                  isLive
                    ? 'border-emerald-300 ring-1 ring-emerald-200'
                    : cd.isToday
                    ? 'border-violet-300'
                    : 'border-violet-100'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200 text-[10px] font-semibold">
                      {entry.phase_label || FBISE_PHASE_LABELS[entry.phase]}
                    </span>
                    {isLive && (
                      <span className="inline-flex px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                        Live Now
                      </span>
                    )}
                    {isCompleted && (
                      <span className="inline-flex px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-semibold">
                        Completed
                      </span>
                    )}
                  </div>
                  <div className="text-base font-bold text-slate-900">
                    {entry.subject}
                    {entry.total_marks ? (
                      <span className="text-xs font-medium text-slate-500 ml-2">
                        {entry.total_marks} marks
                      </span>
                    ) : null}
                  </div>
                  <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-violet-600" />
                      {formatPKTDateLabel(entry.test_date)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-violet-600" />
                      {entry.start_time ? formatTime12hPKT(entry.start_time) : 'TBA'}
                      {entry.end_time ? ` – ${formatTime12hPKT(entry.end_time)}` : ''} PKT
                    </span>
                  </div>
                  {entry.syllabus && (
                    <p className="text-xs text-slate-700 bg-[#F7F5FF] rounded-lg px-2.5 py-1.5 border border-violet-100">
                      <span className="font-semibold">Syllabus:</span> {entry.syllabus}
                    </p>
                  )}
                  {isCompleted && entry.result_summary && (
                    <p className="text-xs text-emerald-800 bg-emerald-50 rounded-lg px-2.5 py-1.5 border border-emerald-200">
                      <span className="font-semibold">Result:</span> {entry.result_summary}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap sm:flex-col items-end gap-2 shrink-0">
                  {!isCompleted && !isLive && (
                    <span className="text-xs font-bold text-violet-700">{cd.label}</span>
                  )}
                  {isLive && entry.linked_test_id && onOpenLinkedTest && (
                    <button
                      type="button"
                      onClick={() => onOpenLinkedTest(entry.linked_test_id!)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Start Test
                    </button>
                  )}
                  {isLive && !entry.linked_test_id && entry.test_url && isValidOptionalUrl(entry.test_url) && (
                    <a
                      href={entry.test_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Start Test
                    </a>
                  )}
                  {entry.material_url && isValidOptionalUrl(entry.material_url) && (
                    <a
                      href={entry.material_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-50 text-violet-700 border border-violet-200 text-xs font-semibold hover:bg-violet-100"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Material
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default FbiseScheduleStudentPanel;
