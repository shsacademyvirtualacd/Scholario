import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  AlertTriangle,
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
import { formatPKTDateLabel, formatTime12hPKT, isValidOptionalUrl } from '../../lib/testSessionService';
import {
  DEFAULT_WINDOW_DAYS_BEFORE,
  FBISE_PHASE_LABELS,
  computeTeacherSetupState,
  getFbiseScheduleSettings,
  getTeacherWindowOpenDatePKT,
  isSundayDatePKT,
  isTeacherWindowOpenPKT,
  listFbiseEntriesForTeacher,
  updateFbiseEntry,
  type FbiseEntryStatus,
  type FbiseScheduleEntry,
  type FbiseSetupStatus,
} from '../../lib/fbiseScheduleImportService';
import type { TestPaper } from '../../types';

interface FbiseScheduleTeacherPanelProps {
  teacherUserId: string;
  teacherRecordId?: string | null;
  availableTests: TestPaper[];
}

const STATE_META: Record<
  ReturnType<typeof computeTeacherSetupState>,
  { label: string; badge: string }
> = {
  overdue: {
    label: 'Overdue — Add Test Now',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  due_soon: {
    label: 'Due Soon — Setup Needed',
    badge: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  pending: {
    label: 'Setup Pending',
    badge: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  ready: {
    label: 'Ready',
    badge: 'bg-violet-50 text-violet-700 border-violet-200',
  },
  live: {
    label: 'Live',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  completed: {
    label: 'Completed',
    badge: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

export const FbiseScheduleTeacherPanel: React.FC<FbiseScheduleTeacherPanelProps> = ({
  teacherUserId,
  teacherRecordId,
  availableTests,
}) => {
  const [entries, setEntries] = useState<FbiseScheduleEntry[]>([]);
  const [windowDaysBefore, setWindowDaysBefore] = useState<number>(DEFAULT_WINDOW_DAYS_BEFORE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTask, setActiveTask] = useState<FbiseScheduleEntry | null>(null);
  const [linkedTestId, setLinkedTestId] = useState('');
  const [testUrl, setTestUrl] = useState('');
  const [materialUrl, setMaterialUrl] = useState('');
  const [instructions, setInstructions] = useState('');
  const [saving, setSaving] = useState(false);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rows, settings] = await Promise.all([
        listFbiseEntriesForTeacher(teacherUserId, teacherRecordId),
        getFbiseScheduleSettings(),
      ]);
      setEntries(rows);
      setWindowDaysBefore(settings.window_days_before);
    } catch (err: any) {
      setError(err?.message || 'Failed to load assigned test tasks.');
    } finally {
      setLoading(false);
    }
  }, [teacherUserId, teacherRecordId]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const stats = useMemo(() => {
    let overdue = 0;
    let dueSoon = 0;
    let ready = 0;
    entries.forEach((e) => {
      const st = computeTeacherSetupState(e);
      if (st === 'overdue') overdue += 1;
      if (st === 'due_soon') dueSoon += 1;
      if (st === 'ready' || st === 'live' || st === 'completed') ready += 1;
    });
    return { overdue, dueSoon, ready, total: entries.length };
  }, [entries]);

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
      toast.error(err?.message || 'Failed to save test setup.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Scheduled FBISE Test Setup Tasks</h2>
          <p className="text-xs text-slate-600">
            The “Add Test” window opens automatically {windowDaysBefore} days before each assigned test date (Asia/Karachi PKT).
          </p>
        </div>
        <button
          type="button"
          onClick={loadTasks}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-xs font-semibold hover:bg-violet-100"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {(stats.overdue > 0 || stats.dueSoon > 0) && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-900">
            <span className="font-bold">Reminder:</span> You have{' '}
            {stats.overdue > 0 ? `${stats.overdue} overdue` : ''}
            {stats.overdue > 0 && stats.dueSoon > 0 ? ' and ' : ''}
            {stats.dueSoon > 0 ? `${stats.dueSoon} due soon` : ''} test setup task(s) missing a
            linked test or URL.
          </div>
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl bg-white border border-violet-100 p-10 flex items-center justify-center text-sm text-slate-500 gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-violet-600" />
          Loading your scheduled test tasks…
        </div>
      ) : error ? (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-700">
          {error}
        </div>
      ) : entries.length === 0 ? (
        <div className="rounded-2xl bg-white border border-dashed border-violet-200 p-10 text-center">
          <Calendar className="w-8 h-8 text-violet-400 mx-auto mb-2" />
          <p className="text-sm font-semibold text-slate-800">
            No scheduled test tasks assigned to you yet
          </p>
          <p className="text-xs text-slate-500 mt-1">
            When Admin imports the FBISE schedule and assigns your subjects, your Add Test tasks
            will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {entries.map((entry) => {
            const state = computeTeacherSetupState(entry);
            const hasTest = Boolean(entry.linked_test_id || entry.test_url);
            const windowOpen = isTeacherWindowOpenPKT(entry.test_date, windowDaysBefore);
            const openDate = getTeacherWindowOpenDatePKT(entry.test_date, windowDaysBefore);
            const meta =
              !hasTest && state !== 'overdue' && state !== 'completed' && state !== 'live'
                ? windowOpen
                  ? {
                      label: 'Window Open — Add Test Now',
                      badge: 'bg-amber-50 text-amber-800 border-amber-200',
                    }
                  : {
                      label: `Opens ${formatPKTDateLabel(openDate)}`,
                      badge: 'bg-slate-100 text-slate-700 border-slate-200',
                    }
                : STATE_META[state];
            return (
              <div
                key={entry.id}
                className="rounded-2xl bg-white border border-violet-100 p-5 shadow-sm flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200 text-[11px] font-semibold">
                        {entry.phase_label || FBISE_PHASE_LABELS[entry.phase]}
                      </span>
                      {isSundayDatePKT(entry.test_date) && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-semibold">
                          Sunday Test
                        </span>
                      )}
                    </div>
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${meta.badge}`}
                    >
                      {meta.label}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      {entry.subject} — Grade {entry.grade}
                      {entry.stream ? ` (${entry.stream})` : ''}
                    </h3>
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3 mt-1">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-violet-600" />
                        {formatPKTDateLabel(entry.test_date)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-violet-600" />
                        {entry.start_time ? formatTime12hPKT(entry.start_time) : 'TBA'}
                      </span>
                      {entry.total_marks ? <span>{entry.total_marks} marks</span> : null}
                    </div>
                  </div>

                  {entry.syllabus && (
                    <div className="rounded-xl bg-[#F7F5FF] border border-violet-100 p-2.5 text-xs text-slate-700">
                      <span className="font-semibold text-slate-900">Syllabus: </span>
                      {entry.syllabus}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-violet-50">
                  <div className="text-[11px] text-slate-500">
                    {entry.linked_test_id || entry.test_url ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Test attached
                      </span>
                    ) : (
                      'No test attached yet'
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => openSetupModal(entry)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 text-white text-xs font-semibold hover:bg-violet-700 transition"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    {entry.linked_test_id || entry.test_url ? 'Update Test' : 'Add Test'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Prefilled Add Test Setup Modal */}
      {activeTask && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-violet-200 shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Add Test Setup</h3>
              <button
                type="button"
                onClick={() => setActiveTask(null)}
                className="p-1.5 rounded-lg hover:bg-violet-50 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-[#F7F5FF] border border-violet-100 p-3.5 text-xs space-y-1">
              <div className="font-bold text-slate-900">
                {activeTask.subject} • Grade {activeTask.grade}{' '}
                {activeTask.stream ? `(${activeTask.stream})` : ''}
              </div>
              <div className="text-slate-600">
                {activeTask.phase_label || FBISE_PHASE_LABELS[activeTask.phase]} •{' '}
                {formatPKTDateLabel(activeTask.test_date)}{' '}
                {activeTask.start_time ? `at ${formatTime12hPKT(activeTask.start_time)} PKT` : ''}
                {activeTask.total_marks ? ` • ${activeTask.total_marks} marks` : ''}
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
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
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
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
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
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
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

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveTask('ready')}
                className="px-4 py-2 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-xs font-semibold hover:bg-violet-100 disabled:opacity-60"
              >
                Save Ready
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveTask('live')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 text-white text-xs font-semibold hover:bg-violet-700 disabled:opacity-60"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                Publish Live Now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FbiseScheduleTeacherPanel;
