import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  PlusCircle,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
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
  getNormalizedEntryPhase,
  isGeneralSubjectText,
  listFbiseEntriesForTeacherWithStats,
  normalizeFbiseGrade,
  normalizeSubjectForMatch,
  sortScheduleEntriesAscending,
  updateFbiseEntry,
  type FbiseEntryStatus,
  type FbiseScheduleEntry,
  type FbiseSetupStatus,
  type TeacherScheduleFilterStats,
} from '../../lib/fbiseScheduleImportService';
import type { TeacherAssignedScope } from '../../lib/db';
import type { ClassOffering, TestPaper } from '../../types';

interface FbiseScheduleTeacherPanelProps {
  teacherUserId: string;
  teacherRecordId?: string | null;
  availableTests: TestPaper[];
  teacherOfferings?: ClassOffering[];
  teacherScope?: TeacherAssignedScope | null;
}

export const FbiseScheduleTeacherPanel: React.FC<FbiseScheduleTeacherPanelProps> = ({
  teacherUserId,
  teacherRecordId,
  availableTests,
  teacherOfferings = [],
  teacherScope = null,
}) => {
  const [entries, setEntries] = useState<FbiseScheduleEntry[]>([]);
  const [filterStats, setFilterStats] = useState<TeacherScheduleFilterStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [gradeFilter, setGradeFilter] = useState<string>('all');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [activeTask, setActiveTask] = useState<FbiseScheduleEntry | null>(null);
  const [linkedTestId, setLinkedTestId] = useState('');
  const [testUrl, setTestUrl] = useState('');
  const [materialUrl, setMaterialUrl] = useState('');
  const [instructions, setInstructions] = useState('');
  const [saving, setSaving] = useState(false);

  const scopeGradesAndSubjects = useMemo(() => {
    const gradeSet = new Set<string>();
    const subjectSet = new Set<string>();

    (teacherOfferings || []).forEach((o: any) => {
      const g = normalizeFbiseGrade(o.grade || o.class?.grade || o.class_name || '');
      if (g) gradeSet.add(g);
      const s = String(
        o.subject_name || o.subject?.name || (typeof o.subject === 'string' ? o.subject : '')
      ).trim();
      if (s) subjectSet.add(s);
    });

    if (teacherScope) {
      ((teacherScope as any).grades || []).forEach((g: string) => {
        const ng = normalizeFbiseGrade(g);
        if (ng) gradeSet.add(ng);
      });
      ((teacherScope as any).subjects || []).forEach((s: string) => {
        if (String(s || '').trim()) subjectSet.add(String(s).trim());
      });
    }

    (availableTests || []).forEach((t) => {
      const g = normalizeFbiseGrade(t.grade);
      if (g) gradeSet.add(g);
      if (t.subject?.trim()) subjectSet.add(t.subject.trim());
    });

    return {
      grades: Array.from(gradeSet).sort(),
      subjects: Array.from(subjectSet).sort(),
    };
  }, [teacherOfferings, teacherScope, availableTests]);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await listFbiseEntriesForTeacherWithStats(
        teacherUserId,
        teacherRecordId,
        scopeGradesAndSubjects
      );
      setEntries(result.entries);
      setFilterStats(result.filterStats);
    } catch (err: any) {
      setError(err?.message || 'Could not load your test schedule.');
    } finally {
      setLoading(false);
    }
  }, [teacherUserId, teacherRecordId, scopeGradesAndSubjects]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const filterChoices = useMemo(() => {
    const grades = new Set<string>();
    const subjects = new Set<string>();
    entries.forEach((e) => {
      const g = normalizeFbiseGrade(e.grade);
      if (g) grades.add(g);
      if (e.subject?.trim()) subjects.add(e.subject.trim());
    });
    return {
      grades: Array.from(grades).sort(),
      subjects: Array.from(subjects).sort(),
    };
  }, [entries]);

  const { filtered, uiDroppedByGrade, uiDroppedBySubject } = useMemo(() => {
    const sorted = sortScheduleEntriesAscending(entries);
    const normFilterSubject = normalizeSubjectForMatch(subjectFilter);
    let droppedGrade = 0;
    let droppedSubject = 0;
    const out: FbiseScheduleEntry[] = [];

    for (const e of sorted) {
      if (gradeFilter !== 'all' && normalizeFbiseGrade(e.grade) !== gradeFilter) {
        droppedGrade += 1;
        continue;
      }
      if (subjectFilter !== 'all' && !isGeneralSubjectText(e.subject)) {
        const eSub = normalizeSubjectForMatch(e.subject);
        if (!eSub.includes(normFilterSubject) && !normFilterSubject.includes(eSub)) {
          droppedSubject += 1;
          continue;
        }
      }
      out.push(e);
    }

    return { filtered: out, uiDroppedByGrade: droppedGrade, uiDroppedBySubject: droppedSubject };
  }, [entries, gradeFilter, subjectFilter]);

  const sections = useMemo(() => {
    const todayPKT = getPKTTodayString();
    const todayMs = new Date(`${todayPKT}T00:00:00+05:00`).getTime();
    const past: FbiseScheduleEntry[] = [];
    const today: FbiseScheduleEntry[] = [];
    const thisWeek: FbiseScheduleEntry[] = [];
    const later: FbiseScheduleEntry[] = [];

    filtered.forEach((entry) => {
      const dateClean = String(entry.test_date || '').slice(0, 10);
      const targetMs = new Date(`${dateClean}T00:00:00+05:00`).getTime();
      const diffDays = Number.isNaN(targetMs)
        ? 999
        : Math.round((targetMs - todayMs) / 86400000);

      if (diffDays < 0) {
        past.push(entry);
      } else if (diffDays === 0) {
        today.push(entry);
      } else if (diffDays > 0 && diffDays <= 7) {
        thisWeek.push(entry);
      } else {
        later.push(entry);
      }
    });

    return [
      { key: 'past', title: 'Past', items: past },
      { key: 'today', title: 'Today', items: today },
      { key: 'this_week', title: 'This week (Upcoming)', items: thisWeek },
      { key: 'later', title: 'Later (Upcoming)', items: later },
    ];
  }, [filtered]);

  const openSetupModal = (entry: FbiseScheduleEntry) => {
    setActiveTask(entry);
    setLinkedTestId(entry.linked_test_id || '');
    setTestUrl(entry.test_url || '');
    setMaterialUrl(entry.material_url || '');
    setInstructions(entry.instructions || '');
  };

  const handleSaveTask = async (mode: 'ready' | 'live') => {
    if (!activeTask) return;
    if (!linkedTestId && !testUrl.trim()) {
      toast.error('Please link an existing test paper or provide a test URL.');
      return;
    }
    if (testUrl.trim() && !isValidOptionalUrl(testUrl.trim())) {
      toast.error('Test URL must start with http:// or https://');
      return;
    }
    if (materialUrl.trim() && !isValidOptionalUrl(materialUrl.trim())) {
      toast.error('Material URL must start with http:// or https://');
      return;
    }

    setSaving(true);
    try {
      const setup_status: FbiseSetupStatus = mode === 'live' ? 'live' : 'ready';
      const status: FbiseEntryStatus = mode === 'live' ? 'live' : 'published';
      await updateFbiseEntry(
        activeTask.id,
        {
          linked_test_id: linkedTestId || null,
          test_url: testUrl.trim() || null,
          material_url: materialUrl.trim() || null,
          instructions: instructions.trim() || null,
          setup_status,
          status,
        },
        teacherUserId
      );
      toast.success(
        mode === 'live' ? 'Test is now live for students.' : 'Test setup saved as Ready.'
      );
      setActiveTask(null);
      await loadTasks();
    } catch (err: any) {
      toast.error(err?.message || 'Could not save test setup.');
    } finally {
      setSaving(false);
    }
  };

  const nowMs = Date.now();

  return (
    <div className="space-y-4 w-full max-w-full overflow-x-hidden">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-slate-900 leading-tight">My Test Schedule</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Published tests for your grades and subjects.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadTasks()}
          aria-label="Refresh schedule"
          className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-xs font-semibold hover:bg-violet-100 inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>

      {/* Filter chips for grade and subject */}
      {entries.length > 0 && (
        <div className="space-y-2">
          {filterChoices.grades.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setGradeFilter('all')}
                className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  gradeFilter === 'all'
                    ? 'bg-violet-600 text-white border-violet-600'
                    : 'bg-white text-slate-700 border-violet-200 hover:bg-violet-50'
                }`}
              >
                All Grades
              </button>
              {filterChoices.grades.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGradeFilter(g)}
                  className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    gradeFilter === g
                      ? 'bg-violet-600 text-white border-violet-600'
                      : 'bg-white text-slate-700 border-violet-200 hover:bg-violet-50'
                  }`}
                >
                  Grade {g}
                </button>
              ))}
            </div>
          )}

          {filterChoices.subjects.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setSubjectFilter('all')}
                className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  subjectFilter === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                All Subjects
              </button>
              {filterChoices.subjects.map((sub) => (
                <button
                  key={sub}
                  type="button"
                  onClick={() => setSubjectFilter(sub)}
                  className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    subjectFilter === sub
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {sub}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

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
        <div className="rounded-2xl bg-white border border-dashed border-violet-200 p-6 sm:p-8 text-center space-y-3">
          <Calendar className="w-8 h-8 text-violet-400 mx-auto" />
          <div className="space-y-1">
            <p className="text-base font-bold text-slate-900">No published tests match your classes yet</p>
            <p className="text-xs text-slate-600">
              Published schedule rows for your assigned grades and subjects (plus General rows) will appear here automatically.
            </p>
          </div>
          <div className="mx-auto max-w-md rounded-xl bg-[#F7F5FF] border border-violet-100 p-3 text-left text-xs text-slate-700 space-y-1">
            <p className="font-bold text-slate-900">
              Filter breakdown ({filterStats?.totalPublished ?? 0} total published):
            </p>
            <p>
              • Removed by grade:{' '}
              <span className="font-semibold">{(filterStats?.droppedByGrade ?? 0) + uiDroppedByGrade}</span>
              {filterStats?.assignedGrades?.length
                ? ` (assigned: ${filterStats.assignedGrades.join(', ')})`
                : ''}
            </p>
            <p>
              • Removed by subject/stream:{' '}
              <span className="font-semibold">{(filterStats?.droppedBySubject ?? 0) + uiDroppedBySubject}</span>
              {filterStats?.assignedSubjects?.length
                ? ` (matching: ${filterStats.assignedSubjects.join(', ')} + General)`
                : ''}
            </p>
            <p>
              • Removed by phase: <span className="font-semibold">0</span>
            </p>
            <p>
              • Removed by date: <span className="font-semibold">{filterStats?.droppedByDate ?? 0}</span>
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {sections.map((section) => {
            if (section.items.length === 0) return null;
            const isTodaySection = section.key === 'today';
            const isUpcomingSection = section.key === 'this_week' || section.key === 'later';
            const isPastSection = section.key === 'past';
            return (
              <section key={section.key} className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <h3
                    className={`text-sm font-bold ${
                      isTodaySection
                        ? 'text-violet-700'
                        : isUpcomingSection
                        ? 'text-indigo-700'
                        : 'text-slate-600'
                    }`}
                  >
                    {section.title}
                  </h3>
                  <span className="text-xs font-semibold text-slate-500">{section.items.length}</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {section.items.map((entry) => {
                    const hasTest = Boolean(entry.linked_test_id || entry.test_url);
                    const countdown = formatRelativeCountdownPKT(entry, nowMs);
                    const normalizedPhase = getNormalizedEntryPhase(entry);
                    const phaseStyle = FBISE_PHASE_CHIP_STYLE[normalizedPhase] || FBISE_PHASE_CHIP_STYLE.custom;

                    return (
                      <article
                        key={entry.id}
                        className={`rounded-2xl bg-white border p-4 shadow-xs flex flex-col justify-between gap-3 ${
                          isTodaySection
                            ? 'border-violet-400 ring-2 ring-violet-100'
                            : isUpcomingSection
                            ? 'border-indigo-200'
                            : isPastSection
                            ? 'border-slate-200 bg-slate-50/60 opacity-80'
                            : 'border-violet-100'
                        }`}
                      >
                        <div className="space-y-2.5">
                          {/* Subject largest bold + Countdown */}
                          <div className="flex items-start justify-between gap-3">
                            <h4 className="text-lg font-extrabold text-slate-900 leading-snug break-words min-w-0">
                              {entry.subject}
                            </h4>
                            <span
                              className={`text-xs font-bold shrink-0 px-2.5 py-1 rounded-lg border ${
                                isTodaySection
                                  ? 'bg-violet-50 text-violet-700 border-violet-200'
                                  : isPastSection
                                  ? 'bg-slate-100 text-slate-600 border-slate-200'
                                  : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              }`}
                            >
                              {countdown}
                            </span>
                          </div>

                          {/* Chips */}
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

                          {/* Date & Time */}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                            <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                              <Calendar className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                              {formatScheduleDateChip(entry.test_date)}
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                              {formatScheduleTimeRangePKT(entry.start_time, entry.end_time)}
                            </span>
                          </div>

                          {entry.syllabus && (
                            <p className="text-xs text-slate-700 bg-[#F7F5FF] rounded-xl px-3 py-2 border border-violet-100 line-clamp-2">
                              <span className="font-semibold text-slate-900">Syllabus: </span>
                              {entry.syllabus}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-violet-50">
                          <span className="text-xs font-medium text-slate-600">
                            {hasTest ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Test attached
                              </span>
                            ) : (
                              <span className="text-rose-700 font-semibold">Needs test setup</span>
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => openSetupModal(entry)}
                            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-700 transition cursor-pointer"
                          >
                            <PlusCircle className="w-4 h-4" />
                            {hasTest ? 'Update Test' : 'Add Test'}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Prefilled Add Test Setup Modal */}
      {activeTask && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-violet-200 shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-lg font-bold text-slate-900">Add Test Setup</h3>
              <button
                type="button"
                onClick={() => setActiveTask(null)}
                className="min-h-[44px] min-w-[44px] rounded-xl hover:bg-violet-50 text-slate-500 inline-flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl bg-[#F7F5FF] border border-violet-100 p-3.5 text-xs space-y-1">
              <div className="text-sm font-bold text-slate-900">
                {activeTask.subject} · Grade {normalizeFbiseGrade(activeTask.grade) || activeTask.grade}
                {activeTask.stream ? ` (${activeTask.stream})` : ''}
              </div>
              <div className="text-slate-600">
                {activeTask.phase_label || FBISE_PHASE_LABELS[activeTask.phase]} ·{' '}
                {formatScheduleDateChip(activeTask.test_date)} ·{' '}
                {formatScheduleTimeRangePKT(activeTask.start_time, activeTask.end_time)}
              </div>
              {activeTask.syllabus && (
                <div className="text-slate-700 pt-1">
                  <span className="font-semibold">Syllabus:</span> {activeTask.syllabus}
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Link Existing Test Paper
                </label>
                <select
                  value={linkedTestId}
                  onChange={(e) => setLinkedTestId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 py-2 text-sm bg-white"
                >
                  <option value="">None (use external link below)</option>
                  {availableTests.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title} — {t.subject} (Grade {t.grade})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Test / Question Link (https://)
                </label>
                <input
                  type="url"
                  value={testUrl}
                  onChange={(e) => setTestUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Preparation / Material Link (optional)
                </label>
                <input
                  type="url"
                  value={materialUrl}
                  onChange={(e) => setMaterialUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Instructions for Students
                </label>
                <textarea
                  rows={3}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="Time limit, submission instructions, permitted tools…"
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveTask('ready')}
                className="min-h-[44px] flex-1 px-4 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-xs font-bold hover:bg-violet-100 disabled:opacity-60 cursor-pointer"
              >
                Save Ready
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveTask('live')}
                className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Publish Live
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FbiseScheduleTeacherPanel;
