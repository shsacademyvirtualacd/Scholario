import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Upload,
  FileSpreadsheet,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Edit2,
  Send,
  Save,
  Loader2,
  RefreshCw,
  X,
  Search,
  Clock,
  Calendar,
  Settings,
} from 'lucide-react';
import { toast } from 'sonner';
import ConfirmModal from '../admin/ConfirmModal';
import { getAllTeachers } from '../../lib/db';
import { formatPKTDateLabel, formatTime12hPKT, isValidOptionalUrl } from '../../lib/testSessionService';
import {
  DEFAULT_SESSION_NAME,
  DEFAULT_WINDOW_DAYS_BEFORE,
  FBISE_GRADES,
  FBISE_PHASE_LABELS,
  FBISE_SESSION_START_DATE,
  FBISE_STREAMS_BY_GRADE,
  computeTeacherSetupState,
  createFbiseEntry,
  deleteFbiseBatch,
  deleteFbiseEntry,
  flagDuplicateDraftRows,
  formatDraftValidationError,
  getFbiseScheduleSettings,
  isSundayDatePKT,
  listFbiseBatches,
  listFbiseEntriesAdmin,
  parseSpreadsheetFile,
  saveFbiseImportBatch,
  saveFbiseScheduleSettings,
  updateFbiseEntry,
  validateDraftRowsForSave,
  type FbiseEntryStatus,
  type FbisePhase,
  type FbiseScheduleBatch,
  type FbiseScheduleEntry,
  type FbiseScheduleSettings,
  type ParsedScheduleDraftRow,
} from '../../lib/fbiseScheduleImportService';
import type { Teacher } from '../../types';

interface FbiseScheduleAdminPanelProps {
  currentUserId: string;
}

const PHASE_BADGE: Record<FbisePhase, string> = {
  round_1: 'bg-violet-50 text-violet-700 border-violet-200',
  round_2: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  half_book: 'bg-purple-50 text-purple-700 border-purple-200',
  flp: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200',
  sunday_test: 'bg-sky-50 text-sky-700 border-sky-200',
  custom: 'bg-slate-100 text-slate-700 border-slate-200',
};

const SETUP_BADGE: Record<string, string> = {
  overdue: 'bg-rose-50 text-rose-700 border-rose-200',
  due_soon: 'bg-amber-50 text-amber-800 border-amber-200',
  pending: 'bg-slate-100 text-slate-700 border-slate-200',
  ready: 'bg-violet-50 text-violet-700 border-violet-200',
  live: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  completed: 'bg-slate-100 text-slate-600 border-slate-200',
};

const SETUP_LABEL: Record<string, string> = {
  overdue: 'Overdue Setup',
  due_soon: 'Due Soon',
  pending: 'Setup Pending',
  ready: 'Ready',
  live: 'Live',
  completed: 'Completed',
};

export const FbiseScheduleAdminPanel: React.FC<FbiseScheduleAdminPanelProps> = ({
  currentUserId,
}) => {
  const [entries, setEntries] = useState<FbiseScheduleEntry[]>([]);
  const [batches, setBatches] = useState<FbiseScheduleBatch[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Import defaults & draft rows
  const [defaultGrade, setDefaultGrade] = useState<string>('');
  const [defaultStream, setDefaultStream] = useState<string>('');
  const [defaultPhase, setDefaultPhase] = useState<FbisePhase | ''>('');
  const [defaultStartTime, setDefaultStartTime] = useState('16:00');
  const [defaultEndTime, setDefaultEndTime] = useState('17:30');
  const [criteriaFileName, setCriteriaFileName] = useState<string | null>(null);
  const [criteriaNotes, setCriteriaNotes] = useState<string>('');
  const [uploadedFileNames, setUploadedFileNames] = useState<string[]>([]);
  const [draftRows, setDraftRows] = useState<ParsedScheduleDraftRow[]>([]);
  const [parsing, setParsing] = useState(false);
  const [savingBatch, setSavingBatch] = useState(false);
  const [bulkSubject, setBulkSubject] = useState('');
  const [bulkTeacherId, setBulkTeacherId] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const criteriaInputRef = useRef<HTMLInputElement>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);

  // Saved entries filters
  const [searchTerm, setSearchTerm] = useState('');
  const [gradeFilter, setGradeFilter] = useState('all');
  const [streamFilter, setStreamFilter] = useState('all');
  const [phaseFilter, setPhaseFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [missingSetupOnly, setMissingSetupOnly] = useState(false);

  // Schedule settings (configurable Teacher "Add Test" window)
  const [settings, setSettings] = useState<FbiseScheduleSettings>({
    window_days_before: DEFAULT_WINDOW_DAYS_BEFORE,
    allow_sunday_override: true,
    session_start_date: FBISE_SESSION_START_DATE,
  });
  const [windowDaysDraft, setWindowDaysDraft] = useState<string>(String(DEFAULT_WINDOW_DAYS_BEFORE));
  const [allowSundayDraft, setAllowSundayDraft] = useState<boolean>(true);
  const [savingSettings, setSavingSettings] = useState(false);

  // Edit / Create modal
  const [editingEntry, setEditingEntry] = useState<Partial<FbiseScheduleEntry> | null>(null);
  const [savingEntry, setSavingEntry] = useState(false);

  // Confirm delete modal
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    label: string;
    type: 'entry' | 'batch';
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [e, b, t, s] = await Promise.all([
        listFbiseEntriesAdmin(),
        listFbiseBatches(),
        getAllTeachers().catch(() => []),
        getFbiseScheduleSettings(),
      ]);
      setEntries(e);
      setBatches(b);
      setTeachers(t);
      setSettings(s);
      setWindowDaysDraft(String(s.window_days_before));
      setAllowSundayDraft(s.allow_sunday_override);
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to load FBISE schedule data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const teacherById = useMemo(() => {
    const map = new Map<string, Teacher>();
    teachers.forEach((t) => map.set(t.id, t));
    return map;
  }, [teachers]);

  const resolveTeacherSelection = (teacherRecordId: string) => {
    const t = teacherById.get(teacherRecordId);
    if (!t) return { teacher_id: null, teacher_user_id: null, teacher_name: '' };
    return {
      teacher_id: t.id,
      teacher_user_id: (t as any).user_id || null,
      teacher_name: t.full_name || '',
    };
  };

  const handleSpreadsheetsSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setParsing(true);
    try {
      const parsedAll: ParsedScheduleDraftRow[] = [];
      const names: string[] = [];
      for (const file of files) {
        names.push(file.name);
        const rows = await parseSpreadsheetFile(file, {
          grade: defaultGrade || undefined,
          stream: defaultStream || undefined,
          phase: defaultPhase || undefined,
          startTime: defaultStartTime,
          endTime: defaultEndTime,
        });
        // Auto-match teacher names if provided in spreadsheet
        const enriched = rows.map((row) => {
          if (!row.teacher_name) return row;
          const match = teachers.find(
            (t) =>
              t.full_name?.trim().toLowerCase() === row.teacher_name.trim().toLowerCase()
          );
          if (!match) return row;
          return {
            ...row,
            teacher_id: match.id,
            teacher_user_id: (match as any).user_id || null,
            teacher_name: match.full_name,
          };
        });
        parsedAll.push(...enriched);
      }
      setUploadedFileNames((prev) => Array.from(new Set([...prev, ...names])));
      setDraftRows((prev) => flagDuplicateDraftRows([...prev, ...parsedAll]));
      if (parsedAll.length === 0) {
        toast.warning('No schedule rows detected. Check that your sheet has Date and Subject headers.');
      } else {
        toast.success(`Parsed ${parsedAll.length} row(s) from ${files.length} file(s). Review before publishing.`);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Could not parse spreadsheet file.');
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCriteriaSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setCriteriaFileName(file.name);
      setCriteriaNotes(text.slice(0, 12000));
      toast.success(`Attached criteria file: ${file.name}`);
    } catch {
      toast.error('Could not read criteria file.');
    } finally {
      if (criteriaInputRef.current) criteriaInputRef.current.value = '';
    }
  };

  const updateDraftRow = (tempId: string, patch: Partial<ParsedScheduleDraftRow>) => {
    setDraftRows((prev) =>
      flagDuplicateDraftRows(
        prev.map((row) => {
          if (row.tempId !== tempId) return row;
          const next = { ...row, ...patch };
          const warnings: string[] = [];
          if (!next.test_date.trim()) warnings.push('Missing or invalid date');
          if (!next.subject.trim()) warnings.push('Missing subject');
          if (!['9', '10', '11', '12'].includes(next.grade)) warnings.push('Grade should be 9–12');
          if (!String(next.session_name ?? '').trim()) warnings.push('Missing session');
          return { ...next, warnings };
        })
      )
    );
  };

  const draftSubjects = useMemo(() => {
    const s = new Set<string>();
    draftRows.forEach((r) => {
      if (r.subject.trim()) s.add(r.subject.trim());
    });
    return Array.from(s).sort();
  }, [draftRows]);

  const applyBulkTeacher = () => {
    if (!bulkTeacherId) {
      toast.error('Select a teacher first.');
      return;
    }
    const assigned = resolveTeacherSelection(bulkTeacherId);
    setDraftRows((prev) =>
      prev.map((r) => {
        if (bulkSubject && r.subject.trim().toLowerCase() !== bulkSubject.trim().toLowerCase()) {
          return r;
        }
        return { ...r, ...assigned };
      })
    );
    toast.success(
      bulkSubject
        ? `Assigned ${assigned.teacher_name} to all ${bulkSubject} rows.`
        : `Assigned ${assigned.teacher_name} to all preview rows.`
    );
  };

  const handleSaveBatch = async (publishImmediately: boolean) => {
    const selectedRows = draftRows.filter((r) => r.included);
    if (selectedRows.length === 0) {
      toast.error('Select at least one row to import.');
      return;
    }
    const validationIssues = validateDraftRowsForSave(draftRows);
    if (validationIssues.length > 0) {
      toast.error(formatDraftValidationError(validationIssues));
      return;
    }
    setSavingBatch(true);
    try {
      const result = await saveFbiseImportBatch({
        fileName: uploadedFileNames.join(', ') || 'FBISE Schedule Upload',
        criteriaFileName,
        criteriaNotes: criteriaNotes || null,
        defaultGrade: defaultGrade || null,
        defaultStream: defaultStream || null,
        rows: draftRows,
        publishImmediately,
        uploadedBy: currentUserId,
      });
      toast.success(
        publishImmediately
          ? `Published ${result.insertedCount} schedule row(s).`
          : `Saved ${result.insertedCount} schedule row(s) as draft.`
      );
      setDraftRows([]);
      setUploadedFileNames([]);
      setCriteriaFileName(null);
      setCriteriaNotes('');
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save imported schedule.');
    } finally {
      setSavingBatch(false);
    }
  };

  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return entries.filter((e) => {
      if (gradeFilter !== 'all' && e.grade !== gradeFilter) return false;
      if (streamFilter !== 'all' && (e.stream || '') !== streamFilter) return false;
      if (phaseFilter !== 'all' && e.phase !== phaseFilter) return false;
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (missingSetupOnly) {
        const st = computeTeacherSetupState(e);
        const isMissing =
          st === 'overdue' ||
          st === 'due_soon' ||
          st === 'pending' ||
          (!e.linked_test_id && !e.test_url);
        if (!isMissing) return false;
      }
      if (!q) return true;
      return (
        e.subject.toLowerCase().includes(q) ||
        (e.syllabus || '').toLowerCase().includes(q) ||
        (e.teacher_name || '').toLowerCase().includes(q) ||
        (e.phase_label || '').toLowerCase().includes(q) ||
        (e.stream || '').toLowerCase().includes(q)
      );
    });
  }, [entries, gradeFilter, streamFilter, phaseFilter, statusFilter, missingSetupOnly, searchTerm]);

  const distinctStreams = useMemo(() => {
    const s = new Set<string>(['Biology', 'Computer', 'Pre-Medical', 'Pre-Engineering', 'ICS']);
    entries.forEach((e) => {
      if (e.stream) s.add(e.stream);
    });
    return Array.from(s);
  }, [entries]);

  const summary = useMemo(() => {
    let overdue = 0;
    let missing = 0;
    let ready = 0;
    let published = 0;
    entries.forEach((e) => {
      if (e.status === 'published' || e.status === 'live') published += 1;
      const st = computeTeacherSetupState(e);
      if (st === 'overdue') overdue += 1;
      if (st === 'overdue' || st === 'due_soon' || st === 'pending' || (!e.linked_test_id && !e.test_url)) {
        missing += 1;
      }
      if (st === 'ready' || st === 'live' || st === 'completed') ready += 1;
    });
    return { total: entries.length, published, ready, overdue, missing };
  }, [entries]);

  const handleSaveSettings = async () => {
    const parsedDays = Number(windowDaysDraft);
    if (!Number.isFinite(parsedDays) || parsedDays < 0 || parsedDays > 60) {
      toast.error('Teacher setup window must be between 0 and 60 days.');
      return;
    }
    setSavingSettings(true);
    try {
      const saved = await saveFbiseScheduleSettings({
        window_days_before: Math.round(parsedDays),
        allow_sunday_override: allowSundayDraft,
      });
      setSettings(saved);
      setWindowDaysDraft(String(saved.window_days_before));
      setAllowSundayDraft(saved.allow_sunday_override);
      toast.success(`Schedule settings saved (Add Test window: ${saved.window_days_before} days before).`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save schedule settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveEntryModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    if (!editingEntry.subject?.trim() || !editingEntry.test_date || !editingEntry.grade) {
      toast.error('Grade, subject, and test date are required.');
      return;
    }
    if (editingEntry.test_url && !isValidOptionalUrl(editingEntry.test_url)) {
      toast.error('Test URL must start with http:// or https://');
      return;
    }
    if (editingEntry.material_url && !isValidOptionalUrl(editingEntry.material_url)) {
      toast.error('Material URL must start with http:// or https://');
      return;
    }

    setSavingEntry(true);
    try {
      const payload = {
        board_id: 'fbise',
        grade: editingEntry.grade,
        stream: editingEntry.stream || '',
        phase: (editingEntry.phase || 'custom') as FbisePhase,
        phase_label:
          editingEntry.phase_label?.trim() ||
          FBISE_PHASE_LABELS[(editingEntry.phase || 'custom') as FbisePhase],
        subject: editingEntry.subject.trim(),
        test_date: editingEntry.test_date,
        start_time: editingEntry.start_time || null,
        end_time: editingEntry.end_time || null,
        duration_minutes: editingEntry.duration_minutes ? Number(editingEntry.duration_minutes) : null,
        total_marks: editingEntry.total_marks ? Number(editingEntry.total_marks) : null,
        syllabus: editingEntry.syllabus?.trim() || null,
        instructions: editingEntry.instructions?.trim() || null,
        teacher_id: editingEntry.teacher_id || null,
        teacher_user_id: editingEntry.teacher_user_id || null,
        teacher_name: editingEntry.teacher_name?.trim() || null,
        test_url: editingEntry.test_url?.trim() || null,
        material_url: editingEntry.material_url?.trim() || null,
        result_summary: editingEntry.result_summary?.trim() || null,
        status: (editingEntry.status || 'draft') as FbiseEntryStatus,
      };
      if (editingEntry.id) {
        await updateFbiseEntry(editingEntry.id, payload, currentUserId);
        toast.success('Schedule entry updated.');
      } else {
        await createFbiseEntry(payload, currentUserId);
        toast.success('Schedule entry created.');
      }
      setEditingEntry(null);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save entry.');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleQuickPublishToggle = async (entry: FbiseScheduleEntry) => {
    const nextStatus: FbiseEntryStatus = entry.status === 'draft' ? 'published' : 'draft';
    try {
      await updateFbiseEntry(entry.id, { status: nextStatus }, currentUserId);
      toast.success(nextStatus === 'published' ? 'Published to students.' : 'Moved back to draft.');
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.type === 'entry') {
        await deleteFbiseEntry(deleteTarget.id);
        toast.success('Schedule entry deleted.');
      } else {
        await deleteFbiseBatch(deleteTarget.id);
        toast.success('Import batch removed.');
      }
      setDeleteTarget(null);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Delete failed.');
    }
  };

  const checkedCount = draftRows.filter((r) => r.included).length;
  const allRowsSelected = draftRows.length > 0 && checkedCount === draftRows.length;
  const someRowsSelected = checkedCount > 0 && checkedCount < draftRows.length;
  const includedCount = draftRows.filter((r) => r.included && r.test_date && r.subject).length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someRowsSelected;
    }
  }, [someRowsSelected]);

  const handleToggleSelectAll = (checked: boolean) => {
    setDraftRows((prev) => prev.map((row) => ({ ...row, included: checked })));
  };

  return (
    <div className="space-y-6">
      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white border border-violet-100 p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Scheduled Tests</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{summary.total}</div>
        </div>
        <div className="rounded-2xl bg-white border border-violet-100 p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Published / Live</div>
          <div className="text-2xl font-bold text-violet-700 mt-1">{summary.published}</div>
        </div>
        <div className="rounded-2xl bg-white border border-violet-100 p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Teacher Ready</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">{summary.ready}</div>
        </div>
        <div className="rounded-2xl bg-white border border-violet-100 p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Overdue Setup</div>
          <div className="text-2xl font-bold text-rose-700 mt-1">{summary.overdue}</div>
        </div>
      </div>

      {/* Session reference & configurable Teacher Add Test window */}
      <div className="rounded-2xl bg-[#F7F5FF] border border-violet-200 p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Settings className="w-4 h-4 text-violet-600" />
            FBISE Session Settings (PKT)
          </div>
          <p className="text-xs text-slate-600">
            Session starts <span className="font-semibold text-slate-900">{formatPKTDateLabel(settings.session_start_date || FBISE_SESSION_START_DATE)}</span> (28 Dec 2026). Teachers see the automatic “Add Test” task{' '}
            <span className="font-semibold text-violet-700">{settings.window_days_before} days</span> before each scheduled date.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
            Window (days)
            <input
              type="number"
              min={0}
              max={60}
              value={windowDaysDraft}
              onChange={(e) => setWindowDaysDraft(e.target.value)}
              className="w-16 rounded-lg border border-violet-200 bg-white px-2 py-1 text-xs text-slate-900"
            />
          </label>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={allowSundayDraft}
              onChange={(e) => setAllowSundayDraft(e.target.checked)}
              className="rounded border-violet-300 text-violet-600"
            />
            Allow Sunday override
          </label>
          <button
            type="button"
            disabled={savingSettings}
            onClick={handleSaveSettings}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 text-white text-xs font-semibold hover:bg-violet-700 disabled:opacity-60"
          >
            {savingSettings ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Save Window
          </button>
        </div>
      </div>

      {/* Upload & Parse Card */}
      <div className="rounded-2xl bg-white border border-violet-200 p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-violet-600" />
              FBISE Structured Schedule Import
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Upload up to 4 spreadsheets (Grade 9 Bio/CS, Grade 10 Bio/CS, Grade 11 Pre-Med/Pre-Eng/ICS, Grade 12) plus optional criteria file (.md/.txt). Students never see raw spreadsheets or other classes. All times are Asia/Karachi (PKT).
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              setEditingEntry({
                grade: '9',
                stream: 'Biology',
                phase: 'round_1',
                phase_label: 'Round 1',
                test_date: '',
                start_time: '16:00',
                end_time: '17:30',
                status: 'draft',
              })
            }
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-violet-50 text-violet-700 border border-violet-200 text-xs font-semibold hover:bg-violet-100 transition"
          >
            <Calendar className="w-4 h-4" />
            Add Single Row
          </button>
        </div>

        {/* Optional import defaults */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-[#F7F5FF] border border-violet-100 rounded-xl p-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Default Grade</label>
            <select
              value={defaultGrade}
              onChange={(e) => setDefaultGrade(e.target.value)}
              className="w-full rounded-lg border border-violet-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              <option value="">Auto-detect</option>
              {FBISE_GRADES.map((g) => (
                <option key={g} value={g}>
                  Grade {g}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Default Stream</label>
            <select
              value={defaultStream}
              onChange={(e) => setDefaultStream(e.target.value)}
              className="w-full rounded-lg border border-violet-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              <option value="">Auto-detect</option>
              {(defaultGrade ? FBISE_STREAMS_BY_GRADE[defaultGrade] || [] : ['Biology', 'Computer', 'Pre-Medical', 'Pre-Engineering', 'ICS']).map(
                (s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                )
              )}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Default Phase</label>
            <select
              value={defaultPhase}
              onChange={(e) => setDefaultPhase(e.target.value as FbisePhase | '')}
              className="w-full rounded-lg border border-violet-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              <option value="">Auto-detect</option>
              {(Object.keys(FBISE_PHASE_LABELS) as FbisePhase[]).map((p) => (
                <option key={p} value={p}>
                  {FBISE_PHASE_LABELS[p]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Start (PKT)</label>
            <input
              type="time"
              value={defaultStartTime}
              onChange={(e) => setDefaultStartTime(e.target.value)}
              className="w-full rounded-lg border border-violet-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">End (PKT)</label>
            <input
              type="time"
              value={defaultEndTime}
              onChange={(e) => setDefaultEndTime(e.target.value)}
              className="w-full rounded-lg border border-violet-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
        </div>

        {/* Upload actions */}
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            multiple
            className="hidden"
            onChange={handleSpreadsheetsSelected}
          />
          <button
            type="button"
            disabled={parsing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 transition disabled:opacity-60"
          >
            {parsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            Upload Spreadsheets (.xlsx / .csv)
          </button>

          <input
            ref={criteriaInputRef}
            type="file"
            accept=".md,.txt"
            className="hidden"
            onChange={handleCriteriaSelected}
          />
          <button
            type="button"
            onClick={() => criteriaInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-violet-200 text-violet-700 text-sm font-semibold hover:bg-violet-50 transition"
          >
            <FileText className="w-4 h-4" />
            {criteriaFileName ? `Criteria: ${criteriaFileName}` : 'Attach Criteria (.md / .txt)'}
          </button>

          {draftRows.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setDraftRows([]);
                setUploadedFileNames([]);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-rose-700 hover:bg-rose-50 transition"
            >
              <X className="w-3.5 h-3.5" />
              Clear Preview
            </button>
          )}
        </div>

        {/* Preview Parsed Rows */}
        {draftRows.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-violet-100">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-sm font-semibold text-slate-900">
                <span>Preview Parsed Rows</span>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-violet-700 cursor-pointer select-none">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    checked={allRowsSelected}
                    onChange={(e) => handleToggleSelectAll(e.target.checked)}
                    aria-label="Select all"
                    className="rounded border-violet-300 text-violet-600 focus:ring-violet-500"
                  />
                  <span>Select all</span>
                  <span className="text-slate-600 font-medium">
                    ({checkedCount} of {draftRows.length} selected)
                  </span>
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={bulkSubject}
                  onChange={(e) => setBulkSubject(e.target.value)}
                  className="rounded-lg border border-violet-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="">All subjects</option>
                  {draftSubjects.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <select
                  value={bulkTeacherId}
                  onChange={(e) => setBulkTeacherId(e.target.value)}
                  className="rounded-lg border border-violet-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="">Select teacher…</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={applyBulkTeacher}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-50 border border-violet-200 text-violet-700 text-xs font-semibold hover:bg-violet-100"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Assign Teacher
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-violet-100">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F7F5FF] text-slate-600 uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="p-2.5">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap normal-case text-[11px] font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={allRowsSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = someRowsSelected;
                          }}
                          onChange={(e) => handleToggleSelectAll(e.target.checked)}
                          aria-label="Select all rows"
                          className="rounded border-violet-300 text-violet-600 focus:ring-violet-500"
                        />
                        <span>Select all</span>
                      </label>
                    </th>
                    <th className="p-2.5">Date (PKT)</th>
                    <th className="p-2.5">Session</th>
                    <th className="p-2.5">Grade / Stream</th>
                    <th className="p-2.5">Phase</th>
                    <th className="p-2.5">Subject</th>
                    <th className="p-2.5">Marks</th>
                    <th className="p-2.5">Syllabus</th>
                    <th className="p-2.5">Teacher</th>
                    <th className="p-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-50">
                  {draftRows.map((row) => (
                    <tr
                      key={row.tempId}
                      className={row.included ? 'bg-white' : 'bg-slate-50 opacity-60'}
                    >
                      <td className="p-2">
                        <input
                          type="checkbox"
                          checked={row.included}
                          onChange={(e) =>
                            updateDraftRow(row.tempId, { included: e.target.checked })
                          }
                          className="rounded border-violet-300 text-violet-600"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="date"
                          value={row.test_date}
                          onChange={(e) =>
                            updateDraftRow(row.tempId, { test_date: e.target.value })
                          }
                          className="rounded border border-violet-200 px-1.5 py-1 text-xs w-32"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          list="fbise-session-options"
                          value={row.session_name}
                          onChange={(e) =>
                            updateDraftRow(row.tempId, { session_name: e.target.value })
                          }
                          placeholder={DEFAULT_SESSION_NAME}
                          className="rounded border border-violet-200 px-1.5 py-1 text-xs w-24"
                        />
                      </td>
                      <td className="p-2">
                        <div className="flex gap-1">
                          <select
                            value={row.grade}
                            onChange={(e) =>
                              updateDraftRow(row.tempId, { grade: e.target.value })
                            }
                            className="rounded border border-violet-200 px-1.5 py-1 text-xs"
                          >
                            {FBISE_GRADES.map((g) => (
                              <option key={g} value={g}>
                                {g}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={row.stream}
                            onChange={(e) =>
                              updateDraftRow(row.tempId, { stream: e.target.value })
                            }
                            placeholder="Stream"
                            className="rounded border border-violet-200 px-1.5 py-1 text-xs w-28"
                          />
                        </div>
                      </td>
                      <td className="p-2">
                        <select
                          value={row.phase}
                          onChange={(e) => {
                            const p = e.target.value as FbisePhase;
                            updateDraftRow(row.tempId, {
                              phase: p,
                              phase_label: FBISE_PHASE_LABELS[p],
                            });
                          }}
                          className="rounded border border-violet-200 px-1.5 py-1 text-xs"
                        >
                          {(Object.keys(FBISE_PHASE_LABELS) as FbisePhase[]).map((p) => (
                            <option key={p} value={p}>
                              {FBISE_PHASE_LABELS[p]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={row.subject}
                          onChange={(e) =>
                            updateDraftRow(row.tempId, { subject: e.target.value })
                          }
                          className="rounded border border-violet-200 px-1.5 py-1 text-xs w-28"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          value={row.total_marks ?? ''}
                          onChange={(e) =>
                            updateDraftRow(row.tempId, {
                              total_marks: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                          placeholder="—"
                          className="rounded border border-violet-200 px-1.5 py-1 text-xs w-16"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={row.syllabus}
                          onChange={(e) =>
                            updateDraftRow(row.tempId, { syllabus: e.target.value })
                          }
                          className="rounded border border-violet-200 px-1.5 py-1 text-xs w-44"
                        />
                      </td>
                      <td className="p-2">
                        <select
                          value={row.teacher_id || ''}
                          onChange={(e) =>
                            updateDraftRow(row.tempId, resolveTeacherSelection(e.target.value))
                          }
                          className="rounded border border-violet-200 px-1.5 py-1 text-xs w-36"
                        >
                          <option value="">Unassigned</option>
                          {teachers.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.full_name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2 whitespace-nowrap">
                        {row.warnings.length > 0 ? (
                          <span
                            title={row.warnings.join(', ')}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold"
                          >
                            <AlertTriangle className="w-3 h-3" />
                            {row.warnings[0]}
                          </span>
                        ) : row.isDuplicate ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                            Duplicate
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            OK
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <datalist id="fbise-session-options">
                <option value="General" />
                <option value="Morning" />
                <option value="Evening" />
              </datalist>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={savingBatch}
                onClick={() => handleSaveBatch(false)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-violet-200 text-violet-700 text-sm font-semibold hover:bg-violet-50 disabled:opacity-60"
              >
                <Save className="w-4 h-4" />
                Save as Draft
              </button>
              <button
                type="button"
                disabled={savingBatch}
                onClick={() => handleSaveBatch(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-60"
              >
                {savingBatch ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Publish {includedCount} Row(s)
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Saved Entries Table */}
      <div className="rounded-2xl bg-white border border-violet-100 p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h3 className="text-base font-bold text-slate-900">Published & Draft FBISE Schedule</h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMissingSetupOnly((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition ${
                missingSetupOnly
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Missing Setup / Submissions ({summary.missing})
            </button>
            <button
              type="button"
              onClick={loadData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-xs font-semibold hover:bg-violet-100"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <div className="relative col-span-2 sm:col-span-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search subject/syllabus…"
              className="w-full rounded-xl border border-violet-200 bg-[#F7F5FF] pl-8 pr-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
          <select
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="rounded-xl border border-violet-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
          >
            <option value="all">All Grades</option>
            {FBISE_GRADES.map((g) => (
              <option key={g} value={g}>
                Grade {g}
              </option>
            ))}
          </select>
          <select
            value={streamFilter}
            onChange={(e) => setStreamFilter(e.target.value)}
            className="rounded-xl border border-violet-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
          >
            <option value="all">All Streams</option>
            {distinctStreams.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={phaseFilter}
            onChange={(e) => setPhaseFilter(e.target.value)}
            className="rounded-xl border border-violet-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
          >
            <option value="all">All Phases</option>
            {(Object.keys(FBISE_PHASE_LABELS) as FbisePhase[]).map((p) => (
              <option key={p} value={p}>
                {FBISE_PHASE_LABELS[p]}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-violet-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
          >
            <option value="all">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
            <option value="live">Live</option>
            <option value="closed">Closed</option>
          </select>
        </div>

        {loading ? (
          <div className="py-10 flex items-center justify-center text-sm text-slate-500 gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-violet-600" />
            Loading FBISE schedule…
          </div>
        ) : loadError ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            {loadError}
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-violet-200 bg-[#F7F5FF] p-8 text-center">
            <FileSpreadsheet className="w-8 h-8 text-violet-400 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-800">
              No FBISE schedule rows imported yet
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Upload your 4 FBISE spreadsheets above to preview, assign teachers, and publish.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-violet-100">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F5FF] text-slate-600 uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="p-3">Date / Time (PKT)</th>
                  <th className="p-3">Class & Stream</th>
                  <th className="p-3">Phase</th>
                  <th className="p-3">Subject & Syllabus</th>
                  <th className="p-3">Teacher</th>
                  <th className="p-3">Setup</th>
                  <th className="p-3">Visibility</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-50">
                {filteredEntries.map((entry) => {
                  const setupState = computeTeacherSetupState(entry);
                  return (
                    <tr key={entry.id} className="hover:bg-violet-50/40">
                      <td className="p-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <span>{formatPKTDateLabel(entry.test_date)}</span>
                          {isSundayDatePKT(entry.test_date) && (
                            <span
                              title="Sunday test date — Admin Override Allowed"
                              className="inline-flex px-1.5 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[9px] font-semibold"
                            >
                              {settings.allow_sunday_override ? 'Sunday • Override OK' : 'Sunday'}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                          <Clock className="w-3 h-3" />
                          {entry.start_time ? formatTime12hPKT(entry.start_time) : 'TBA'}
                          {entry.end_time ? ` – ${formatTime12hPKT(entry.end_time)}` : ''}
                        </div>
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">Grade {entry.grade}</div>
                        <div className="text-[11px] text-slate-500">{entry.stream || 'All'}</div>
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full border text-[10px] font-semibold ${PHASE_BADGE[entry.phase]}`}
                        >
                          {entry.phase_label || FBISE_PHASE_LABELS[entry.phase]}
                        </span>
                      </td>
                      <td className="p-3 max-w-xs">
                        <div className="font-semibold text-slate-900">
                          {entry.subject}
                          {entry.total_marks ? ` (${entry.total_marks} marks)` : ''}
                        </div>
                        <div className="text-[11px] text-slate-600 line-clamp-2 mt-0.5">
                          {entry.syllabus || '—'}
                        </div>
                      </td>
                      <td className="p-3 whitespace-nowrap text-slate-700">
                        {entry.teacher_name || (
                          <span className="text-rose-600 font-medium">Unassigned</span>
                        )}
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full border text-[10px] font-semibold ${SETUP_BADGE[setupState]}`}
                        >
                          {SETUP_LABEL[setupState]}
                        </span>
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleQuickPublishToggle(entry)}
                          className={`inline-flex px-2 py-0.5 rounded-full border text-[10px] font-semibold capitalize ${
                            entry.status === 'draft'
                              ? 'bg-slate-100 text-slate-700 border-slate-200'
                              : entry.status === 'live'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-violet-50 text-violet-700 border-violet-200'
                          }`}
                        >
                          {entry.status}
                        </button>
                      </td>
                      <td className="p-3 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setEditingEntry(entry)}
                            className="p-1.5 rounded-lg text-violet-700 hover:bg-violet-100"
                            title="Edit entry"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteTarget({
                                id: entry.id,
                                label: `${entry.subject} (Grade ${entry.grade}, ${entry.test_date})`,
                                type: 'entry',
                              })
                            }
                            className="p-1.5 rounded-lg text-rose-700 hover:bg-rose-50"
                            title="Delete entry"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Admin-only import batch history */}
      {batches.length > 0 && (
        <div className="rounded-2xl bg-white border border-violet-100 p-5 shadow-sm space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Import History (Admin Only)</h3>
          <div className="space-y-2">
            {batches.map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-100 bg-[#F7F5FF] px-3 py-2 text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-900">{b.file_name}</div>
                  <div className="text-slate-500 text-[11px]">
                    {b.imported_rows} / {b.total_rows} rows • {b.status}
                    {b.criteria_file_name ? ` • Criteria: ${b.criteria_file_name}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setDeleteTarget({
                      id: b.id,
                      label: `batch "${b.file_name}"`,
                      type: 'batch',
                    })
                  }
                  className="text-rose-700 hover:bg-rose-100 rounded-lg px-2 py-1 font-semibold"
                >
                  Remove Batch
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Edit / Create Modal */}
      {editingEntry && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEntryModal}
            className="bg-white rounded-2xl border border-violet-200 shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                {editingEntry.id ? 'Edit Scheduled Test' : 'Add Scheduled Test'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="p-1.5 rounded-lg hover:bg-violet-50 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Grade *</label>
                <select
                  value={editingEntry.grade || '9'}
                  onChange={(e) => setEditingEntry({ ...editingEntry, grade: e.target.value })}
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
                >
                  {FBISE_GRADES.map((g) => (
                    <option key={g} value={g}>
                      Grade {g}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Stream</label>
                <input
                  type="text"
                  value={editingEntry.stream || ''}
                  onChange={(e) => setEditingEntry({ ...editingEntry, stream: e.target.value })}
                  placeholder="Biology / Computer / ICS…"
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Phase</label>
                <select
                  value={editingEntry.phase || 'round_1'}
                  onChange={(e) => {
                    const p = e.target.value as FbisePhase;
                    setEditingEntry({
                      ...editingEntry,
                      phase: p,
                      phase_label: FBISE_PHASE_LABELS[p],
                    });
                  }}
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
                >
                  {(Object.keys(FBISE_PHASE_LABELS) as FbisePhase[]).map((p) => (
                    <option key={p} value={p}>
                      {FBISE_PHASE_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Subject *</label>
                <input
                  type="text"
                  required
                  value={editingEntry.subject || ''}
                  onChange={(e) => setEditingEntry({ ...editingEntry, subject: e.target.value })}
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Date (PKT) *</label>
                <input
                  type="date"
                  required
                  value={editingEntry.test_date || ''}
                  onChange={(e) => setEditingEntry({ ...editingEntry, test_date: e.target.value })}
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Total Marks</label>
                <input
                  type="number"
                  value={editingEntry.total_marks ?? ''}
                  onChange={(e) =>
                    setEditingEntry({
                      ...editingEntry,
                      total_marks: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Start Time (PKT)</label>
                <input
                  type="time"
                  value={editingEntry.start_time || ''}
                  onChange={(e) => setEditingEntry({ ...editingEntry, start_time: e.target.value })}
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">End Time (PKT)</label>
                <input
                  type="time"
                  value={editingEntry.end_time || ''}
                  onChange={(e) => setEditingEntry({ ...editingEntry, end_time: e.target.value })}
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
                <select
                  value={editingEntry.status || 'draft'}
                  onChange={(e) =>
                    setEditingEntry({
                      ...editingEntry,
                      status: e.target.value as FbiseEntryStatus,
                    })
                  }
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
                >
                  <option value="draft">Draft</option>
                  <option value="published">Published</option>
                  <option value="live">Live</option>
                  <option value="closed">Closed</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Teacher</label>
              <select
                value={editingEntry.teacher_id || ''}
                onChange={(e) => {
                  const assigned = resolveTeacherSelection(e.target.value);
                  setEditingEntry({ ...editingEntry, ...assigned });
                }}
                className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
              >
                <option value="">Unassigned</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.full_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Syllabus / Topics</label>
              <textarea
                rows={3}
                value={editingEntry.syllabus || ''}
                onChange={(e) => setEditingEntry({ ...editingEntry, syllabus: e.target.value })}
                className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Test Link (https://)</label>
                <input
                  type="url"
                  value={editingEntry.test_url || ''}
                  onChange={(e) => setEditingEntry({ ...editingEntry, test_url: e.target.value })}
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Material Link (https://)</label>
                <input
                  type="url"
                  value={editingEntry.material_url || ''}
                  onChange={(e) =>
                    setEditingEntry({ ...editingEntry, material_url: e.target.value })
                  }
                  className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="px-4 py-2 rounded-xl border border-violet-200 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEntry}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-60"
              >
                {savingEntry && <Loader2 className="w-4 h-4 animate-spin" />}
                Save Entry
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete FBISE Schedule Item?"
        description={`Are you sure you want to delete ${deleteTarget?.label || 'this item'}? This cannot be undone.`}
        confirmLabel="Delete"
        danger
        onConfirm={handleConfirmDelete}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
};

export default FbiseScheduleAdminPanel;
