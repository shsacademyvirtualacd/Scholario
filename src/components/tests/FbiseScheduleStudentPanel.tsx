import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Calendar,
  Clock,
  ExternalLink,
  FileText,
  Loader2,
  Play,
  RefreshCw,
} from 'lucide-react';
import { getPKTTodayString, isValidOptionalUrl } from '../../lib/testSessionService';
import {
  FBISE_GRADE_CHIP_STYLE,
  FBISE_PHASE_CHIP_STYLE,
  FBISE_PHASE_LABELS,
  FBISE_SESSION_CHIP_STYLE,
  FBISE_STREAM_CHIP_STYLE,
  formatRelativeCountdownPKT,
  formatScheduleDateChip,
  formatScheduleTimeRangePKT,
  getFbiseEntryCountdownPKT,
  getNormalizedEntryPhase,
  listFbiseEntriesForStudentWithStats,
  normalizeFbiseGrade,
  sortScheduleEntriesAscending,
  type FbisePhase,
  type FbiseScheduleEntry,
  type StudentScheduleFilterStats,
} from '../../lib/fbiseScheduleImportService';

interface FbiseScheduleStudentPanelProps {
  studentBoardId?: string | null;
  studentGrade?: string | null;
  studentStream?: string | null;
  onOpenLinkedTest?: (testId: string) => void;
}

const PHASE_FILTERS: Array<{ id: 'all' | FbisePhase; label: string }> = [
  { id: 'all', label: 'All' },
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
  const [gradePublishedCount, setGradePublishedCount] = useState<number>(0);
  const [filterStats, setFilterStats] = useState<StudentScheduleFilterStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [phaseFilter, setPhaseFilter] = useState<'all' | FbisePhase>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const normalizedGrade = normalizeFbiseGrade(studentGrade);
  const gradeLabel = normalizedGrade ? `Grade ${normalizedGrade}` : 'your grade';

  const loadSchedule = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await listFbiseEntriesForStudentWithStats({
        boardId: studentBoardId,
        grade: studentGrade,
        stream: studentStream,
      });
      setEntries(result.entries);
      setGradePublishedCount(result.gradePublishedCount);
      setFilterStats(result.filterStats);
    } catch (err: any) {
      setError(err?.message || 'Could not load your test schedule.');
    } finally {
      setLoading(false);
    }
  }, [studentBoardId, studentGrade, studentStream]);

  useEffect(() => {
    void loadSchedule();
  }, [loadSchedule]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);

  const filtered = useMemo(() => {
    const sorted = sortScheduleEntriesAscending(entries);
    if (phaseFilter === 'all') return sorted;
    return sorted.filter((e) => getNormalizedEntryPhase(e) === phaseFilter);
  }, [entries, phaseFilter]);

  const droppedByPhase = useMemo(
    () => (phaseFilter === 'all' ? 0 : Math.max(0, entries.length - filtered.length)),
    [entries.length, filtered.length, phaseFilter]
  );

  const groupedByDate = useMemo(() => {
    const map = new Map<string, FbiseScheduleEntry[]>();
    for (const entry of filtered) {
      const key = String(entry.test_date || '').slice(0, 10) || 'tba';
      const list = map.get(key) || [];
      list.push(entry);
      map.set(key, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filtered]);

  const todayPKT = getPKTTodayString();

  return (
    <div className="space-y-4 w-full max-w-full overflow-x-hidden">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-slate-900 leading-tight">Your Test Schedule</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {normalizedGrade ? `Grade ${normalizedGrade}` : 'Grade —'}
            {studentStream ? ` · ${studentStream}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSchedule()}
          aria-label="Refresh schedule"
          className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-xs font-semibold hover:bg-violet-100 inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>

      {/* Horizontally scrollable phase chips */}
      <div
        className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        {PHASE_FILTERS.map((f) => {
          const active = phaseFilter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setPhaseFilter(f.id)}
              className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 transition cursor-pointer ${
                active
                  ? 'bg-violet-600 text-white border-violet-600'
                  : 'bg-white text-slate-700 border-violet-200 hover:bg-violet-50'
              }`}
            >
              {f.label}
            </button>
          );
        })}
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
      ) : groupedByDate.length === 0 ? (
        <div className="rounded-2xl bg-white border border-dashed border-violet-200 p-6 sm:p-8 text-center space-y-3">
          <Calendar className="w-8 h-8 text-violet-400 mx-auto" />
          <div className="space-y-1">
            <p className="text-base font-bold text-slate-900">
              No tests published for {gradeLabel} yet
            </p>
            <p className="text-xs text-slate-600">
              {gradePublishedCount} published {gradePublishedCount === 1 ? 'row' : 'rows'} found for{' '}
              {gradeLabel}
              {phaseFilter !== 'all' ? ' — try switching phase filter to All.' : '.'}
            </p>
          </div>
          <div className="mx-auto max-w-md rounded-xl bg-[#F7F5FF] border border-violet-100 p-3 text-left text-xs text-slate-700 space-y-1">
            <p className="font-bold text-slate-900">
              Filter breakdown ({filterStats?.totalPublished ?? 0} total published):
            </p>
            <p>
              • Removed by grade: <span className="font-semibold">{filterStats?.droppedByGrade ?? 0}</span>
            </p>
            <p>
              • Removed by stream: <span className="font-semibold">{filterStats?.droppedByStream ?? 0}</span>
              {filterStats?.streamIgnoredForGrade
                ? ' (ignored for Grades 9–10)'
                : filterStats?.mappedStudentStream
                ? ` (mapped to ${filterStats.mappedStudentStream})`
                : ''}
            </p>
            <p>
              • Removed by phase: <span className="font-semibold">{droppedByPhase}</span>
            </p>
            <p>
              • Removed by date: <span className="font-semibold">{filterStats?.droppedByDate ?? 0}</span>
            </p>
            {(filterStats?.droppedByBoard ?? 0) > 0 && (
              <p>
                • Removed by board: <span className="font-semibold">{filterStats?.droppedByBoard}</span>
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {groupedByDate.map(([dateKey, dayEntries]) => {
            const isTodayGroup = dateKey === todayPKT;
            const isPastGroup = /^\d{4}-\d{2}-\d{2}$/.test(dateKey) && dateKey < todayPKT;
            const isUpcomingGroup = /^\d{4}-\d{2}-\d{2}$/.test(dateKey) && dateKey > todayPKT;
            return (
              <section key={dateKey} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 px-1">
                  <h3
                    className={`text-xs font-bold uppercase tracking-wider ${
                      isTodayGroup
                        ? 'text-violet-700'
                        : isUpcomingGroup
                        ? 'text-indigo-700'
                        : 'text-slate-500'
                    }`}
                  >
                    {dateKey === 'tba' ? 'Date TBA' : formatScheduleDateChip(dateKey)}
                  </h3>
                  {isTodayGroup && (
                    <span className="px-2 py-0.5 rounded-md bg-violet-600 text-white text-[10px] font-bold">
                      Today
                    </span>
                  )}
                  {isUpcomingGroup && (
                    <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                      Upcoming
                    </span>
                  )}
                </div>

                <div className="space-y-3">
                  {dayEntries.map((entry) => {
                    const cd = getFbiseEntryCountdownPKT(entry, nowMs);
                    const relativeCountdown = formatRelativeCountdownPKT(entry, nowMs);
                    const isLive = entry.status === 'live' || cd.isLive;
                    const isToday = entry.test_date === todayPKT;
                    const isPast = entry.status === 'closed' || (cd.isPast && !isLive) || isPastGroup;
                    const isUpcoming = !isPast && !isToday && !isLive;
                    const normalizedPhase = getNormalizedEntryPhase(entry);
                    const phaseStyle = FBISE_PHASE_CHIP_STYLE[normalizedPhase] || FBISE_PHASE_CHIP_STYLE.custom;

                    return (
                      <article
                        key={entry.id}
                        className={`rounded-2xl bg-white border p-4 space-y-3 transition ${
                          isLive
                            ? 'border-emerald-400 ring-2 ring-emerald-100 shadow-sm'
                            : isToday
                            ? 'border-violet-400 ring-2 ring-violet-100 shadow-sm'
                            : isUpcoming
                            ? 'border-indigo-200 shadow-xs'
                            : 'border-slate-200 bg-slate-50/60 opacity-80'
                        }`}
                      >
                        {/* Top line: Subject (largest bold) + Countdown */}
                        <div className="flex items-start justify-between gap-3">
                          <h4 className="text-lg font-extrabold text-slate-900 leading-snug break-words min-w-0">
                            {entry.subject}
                          </h4>
                          <span
                            className={`text-xs font-bold shrink-0 px-2.5 py-1 rounded-lg border ${
                              isLive
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : isToday
                                ? 'bg-violet-50 text-violet-700 border-violet-200'
                                : isPast
                                ? 'bg-slate-100 text-slate-600 border-slate-200'
                                : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            }`}
                          >
                            {relativeCountdown}
                          </span>
                        </div>

                        {/* Shared colored chips */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${phaseStyle}`}>
                            {entry.phase_label || FBISE_PHASE_LABELS[normalizedPhase]}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${FBISE_GRADE_CHIP_STYLE}`}>
                            Grade {normalizeFbiseGrade(entry.grade) || entry.grade}
                          </span>
                          {entry.stream && (
                            <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${FBISE_STREAM_CHIP_STYLE}`}>
                              {entry.stream}
                            </span>
                          )}
                          {entry.session_name && (
                            <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${FBISE_SESSION_CHIP_STYLE}`}>
                              {entry.session_name}
                            </span>
                          )}
                        </div>

                        {/* Date, Time & Marks */}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                            <Calendar className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                            {formatScheduleDateChip(entry.test_date)}
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                            {formatScheduleTimeRangePKT(entry.start_time, entry.end_time)}
                          </span>
                          {entry.total_marks ? (
                            <span className="font-semibold text-slate-700">{entry.total_marks} marks</span>
                          ) : null}
                        </div>

                        {entry.syllabus && (
                          <p className="text-xs text-slate-700 bg-[#F7F5FF] rounded-xl px-3 py-2 border border-violet-100 leading-relaxed">
                            <span className="font-semibold text-slate-900">Syllabus: </span>
                            {entry.syllabus}
                          </p>
                        )}

                        {isPast && entry.result_summary && (
                          <p className="text-xs text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2 border border-emerald-200">
                            <span className="font-semibold">Result: </span>
                            {entry.result_summary}
                          </p>
                        )}

                        {/* Actions (44px tap targets) */}
                        {(isLive || (entry.material_url && isValidOptionalUrl(entry.material_url))) && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {isLive && entry.linked_test_id && onOpenLinkedTest && (
                              <button
                                type="button"
                                onClick={() => onOpenLinkedTest(entry.linked_test_id!)}
                                className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 cursor-pointer"
                              >
                                <Play className="w-4 h-4" />
                                Start Test
                              </button>
                            )}
                            {isLive && !entry.linked_test_id && entry.test_url && isValidOptionalUrl(entry.test_url) && (
                              <a
                                href={entry.test_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                              >
                                <ExternalLink className="w-4 h-4" />
                                Start Test
                              </a>
                            )}
                            {entry.material_url && isValidOptionalUrl(entry.material_url) && (
                              <a
                                href={entry.material_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-violet-50 text-violet-700 border border-violet-200 text-xs font-bold hover:bg-violet-100"
                              >
                                <FileText className="w-4 h-4" />
                                Material
                              </a>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default FbiseScheduleStudentPanel;
