import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit2,
  FileSpreadsheet,
  FileText,
  Filter,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import ConfirmModal from '../admin/ConfirmModal';
import PortalModal from '../common/PortalModal';
import TestSetupModal from './TestSetupModal';
import { getAllTeachers } from '../../lib/db';
import { useAuth } from '../../features/auth/AuthContext';
import {
  DEFAULT_SESSION_NAME,
  DEFAULT_WINDOW_DAYS_BEFORE,
  FBISE_GRADE_CHIP_STYLE,
  FBISE_GRADES,
  FBISE_PHASE_CHIP_STYLE,
  FBISE_PHASE_LABELS,
  FBISE_SESSION_CHIP_STYLE,
  FBISE_SESSION_START_DATE,
  FBISE_STREAM_CHIP_STYLE,
  FBISE_STREAMS_BY_GRADE,
  normalizeBoardForMatch,
  deleteFbiseBatch,
  deleteFbiseEntry,
  flagDuplicateDraftRows,
  formatDraftValidationError,
  formatScheduleDateChip,
  formatScheduleTimeRangePKT,
  getFbiseScheduleSettings,
  getScheduleStatusMeta,
  isSundayDatePKT,
  listFbiseBatches,
  listFbiseEntriesAdmin,
  normalizeFbiseGrade,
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
import type { Teacher, TestPaper } from '../../types';

interface FbiseScheduleAdminPanelProps {
  currentUserId: string;
  availableTests?: TestPaper[];
}

function getDraftRowIssue(row: ParsedScheduleDraftRow): string | null {
  const issue=validateDraftRowsForSave([{...row,included:true}])[0];
  return issue?'Check '+issue.missing.join(', '):null;
}

function formatBatchTimestampPKT(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(dt);
}

export const FbiseScheduleAdminPanel: React.FC<FbiseScheduleAdminPanelProps> = ({
  currentUserId,
  availableTests = [],
}) => {
  const { profile } = useAuth();
  const userRole = String(profile?.role || '').trim().toLowerCase();
  const isAdminRole = userRole === 'admin' || userRole === 'super_admin';

  const [entries, setEntries] = useState<FbiseScheduleEntry[]>([]);
  const [batches, setBatches] = useState<FbiseScheduleBatch[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [setupEntry, setSetupEntry] = useState<FbiseScheduleEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Import defaults & draft rows
  const [defaultGrade, setDefaultGrade] = useState<string>('');
  const [defaultStream, setDefaultStream] = useState<string>('');
  const [defaultPhase, setDefaultPhase] = useState<FbisePhase | ''>('');
  const [defaultStartTime, setDefaultStartTime] = useState('21:00');
  const [defaultEndTime, setDefaultEndTime] = useState('21:30');
  const [criteriaFileName, setCriteriaFileName] = useState<string | null>(null);
  const [criteriaNotes, setCriteriaNotes] = useState<string>('');
  const [uploadedFileNames, setUploadedFileNames] = useState<string[]>([]);
  const [draftRows, setDraftRows] = useState<ParsedScheduleDraftRow[]>([]);
  const [parsing, setParsing] = useState(false);
  const [savingBatch, setSavingBatch] = useState(false);
  const [previewGradeStreamFilter, setPreviewGradeStreamFilter] = useState('all');
  const [expandedDraftIds, setExpandedDraftIds] = useState<Set<string>>(new Set());
  const [bulkSubject, setBulkSubject] = useState('');
  const [bulkTeacherId, setBulkTeacherId] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const criteriaInputRef = useRef<HTMLInputElement>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const selectAllDesktopRef = useRef<HTMLInputElement>(null);

  // Saved entries filters (single collapsible Filters panel)
  const [showFilters, setShowFilters] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [gradeFilter, setGradeFilter] = useState('all');
  const [streamFilter, setStreamFilter] = useState('all');
  const [phaseFilter, setPhaseFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [needsSetupOnly, setNeedsSetupOnly] = useState(false);

  // Schedule settings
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
    rowCount?: number;
    updatedAt:string;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [e, b, t, s] = await Promise.all([
        listFbiseEntriesAdmin(),
        listFbiseBatches(),
        getAllTeachers(),
        getFbiseScheduleSettings(),
      ]);
      setEntries(e.filter(row => row.batch_id && normalizeBoardForMatch(row.board_id) === 'fbise'));
      setBatches(b);
      setTeachers(t.filter(teacher => teacher.is_active && !teacher.directory_archived_at && !!teacher.user_id));
      setSettings(s);
      setWindowDaysDraft(String(s.window_days_before));
      setAllowSundayDraft(s.allow_sunday_override);
    } catch (err: any) {
      setLoadError(err?.message || 'Could not load FBISE schedule data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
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
        const enriched = rows.map((row) => {
          if (!row.teacher_name) return row;
          const matches = teachers.filter(
            (t) => t.full_name?.trim().toLowerCase() === row.teacher_name.trim().toLowerCase()
          );
          // Never assign by name when two staff members share it.
          if (matches.length !== 1) return row;
          const match = matches[0];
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
        toast.success(`Loaded ${parsedAll.length} row(s) from ${files.length} file(s).`);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Could not read spreadsheet file.');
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
          if (!String(next.test_date || '').trim()) warnings.push('Missing date');
          if (!String(next.subject || '').trim()) warnings.push('Missing subject');
          if (!['9', '10', '11', '12'].includes(normalizeFbiseGrade(next.grade))) {
            warnings.push('Grade should be 9–12');
          }
          if (!String(next.session_name ?? '').trim()) warnings.push('Missing session');
          return { ...next, warnings };
        })
      )
    );
  };

  const toggleDraftExpanded = (tempId: string) => {
    setExpandedDraftIds((prev) => {
      const next = new Set(prev);
      if (next.has(tempId)) next.delete(tempId);
      else next.add(tempId);
      return next;
    });
  };

  const draftGradeStreamOptions = useMemo(() => {
    const map = new Map<string, string>();
    draftRows.forEach((r) => {
      const g = normalizeFbiseGrade(r.grade) || r.grade;
      const st = String(r.stream || '').trim();
      const key = `${g}|${st.toLowerCase()}`;
      const label = st ? `Grade ${g} · ${st}` : `Grade ${g} · General`;
      map.set(key, label);
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [draftRows]);

  const visibleDraftRows = useMemo(() => {
    if (previewGradeStreamFilter === 'all') return draftRows;
    return draftRows.filter((r) => {
      const g = normalizeFbiseGrade(r.grade) || r.grade;
      const st = String(r.stream || '').trim().toLowerCase();
      return `${g}|${st}` === previewGradeStreamFilter;
    });
  }, [draftRows, previewGradeStreamFilter]);

  const draftSubjects = useMemo(() => {
    const s = new Set<string>();
    draftRows.forEach((r) => {
      if (r.subject.trim()) s.add(r.subject.trim());
    });
    return Array.from(s).sort();
  }, [draftRows]);

  const invalidDraftCount = useMemo(
    () => draftRows.filter((r) => Boolean(getDraftRowIssue(r))).length,
    [draftRows]
  );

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
        ? `Assigned ${assigned.teacher_name} to ${bulkSubject} rows.`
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
    if (publishImmediately) {
      const unready = selectedRows.filter(row => !row.teacher_id || !row.teacher_user_id ||
        !teachers.some(t => t.id === row.teacher_id && t.user_id === row.teacher_user_id) ||
        !row.total_marks || Number(row.total_marks) > 10000);
      if (unready.length) {
        toast.error('Check rows ' + unready.slice(0,5).map(r=>r.sourceRowNumber).join(', ') +
          '. Assign an active examiner and enter marks from 1 to 10,000, or save as drafts.');
        return;
      }
      if (selectedRows.some(row => Date.parse(row.test_date+'T'+row.start_time?.slice(0,5)+':00+05:00') <= Date.now())) {
        toast.error('Only upcoming exams can be scheduled. Correct past start times or save as drafts.');
        return;
      }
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
      const savedTotal = result.insertedCount;
      const duplicateTotal = result.skippedDuplicates;
      const actionVerb = publishImmediately ? 'published' : 'saved as draft';
      if (duplicateTotal > 0) {
        toast.success(
          `${savedTotal} row(s) ${actionVerb}, ${duplicateTotal} duplicate(s) skipped; existing rows preserved.`
        );
      } else {
        toast.success(`${savedTotal} row(s) ${actionVerb}.`);
      }
      setDraftRows([]);
      setUploadedFileNames([]);
      setCriteriaFileName(null);
      setCriteriaNotes('');
      setExpandedDraftIds(new Set());
      setPreviewGradeStreamFilter('all');
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Could not save imported schedule.');
    } finally {
      setSavingBatch(false);
    }
  };

  const checkedCount = draftRows.filter((r) => r.included).length;
  const allRowsSelected = draftRows.length > 0 && checkedCount === draftRows.length;
  const someRowsSelected = checkedCount > 0 && checkedCount < draftRows.length;

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someRowsSelected;
    if (selectAllDesktopRef.current) selectAllDesktopRef.current.indeterminate = someRowsSelected;
  }, [someRowsSelected]);

  const handleToggleSelectAll = (checked: boolean) => {
    setDraftRows((prev) => prev.map((row) => ({ ...row, included: checked })));
  };

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (gradeFilter !== 'all') n += 1;
    if (streamFilter !== 'all') n += 1;
    if (phaseFilter !== 'all') n += 1;
    if (statusFilter !== 'all') n += 1;
    if (searchTerm.trim()) n += 1;
    return n;
  }, [gradeFilter, streamFilter, phaseFilter, statusFilter, searchTerm]);

  const { filteredEntries, filterBreakdown } = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    let droppedByGrade = 0;
    let droppedByStream = 0;
    let droppedByPhase = 0;
    let droppedByStatus = 0;
    let droppedBySetup = 0;
    let droppedBySearch = 0;
    const matched: FbiseScheduleEntry[] = [];

    for (const e of entries) {
      if (gradeFilter !== 'all' && normalizeFbiseGrade(e.grade) !== gradeFilter) {
        droppedByGrade += 1;
        continue;
      }
      if (streamFilter !== 'all' && (e.stream || '') !== streamFilter) {
        droppedByStream += 1;
        continue;
      }
      if (phaseFilter !== 'all' && e.phase !== phaseFilter) {
        droppedByPhase += 1;
        continue;
      }
      if (statusFilter !== 'all' && String(e.status).toLowerCase() !== statusFilter) {
        droppedByStatus += 1;
        continue;
      }
      if (needsSetupOnly) {
        const meta = getScheduleStatusMeta(e);
        if (meta.label !== 'Needs setup') {
          droppedBySetup += 1;
          continue;
        }
      }
      if (q) {
        const hit =
          e.subject.toLowerCase().includes(q) ||
          (e.syllabus || '').toLowerCase().includes(q) ||
          (e.teacher_name || '').toLowerCase().includes(q) ||
          (e.phase_label || '').toLowerCase().includes(q) ||
          (e.stream || '').toLowerCase().includes(q);
        if (!hit) {
          droppedBySearch += 1;
          continue;
        }
      }
      matched.push(e);
    }

    return {
      filteredEntries: matched,
      filterBreakdown: {
        total: entries.length,
        droppedByGrade,
        droppedByStream,
        droppedByPhase,
        droppedByStatus,
        droppedBySetup,
        droppedBySearch,
      },
    };
  }, [entries, gradeFilter, streamFilter, phaseFilter, statusFilter, needsSetupOnly, searchTerm]);

  const groupedEntriesByDate = useMemo(() => {
    const map = new Map<string, FbiseScheduleEntry[]>();
    filteredEntries.forEach((e) => {
      const key = String(e.test_date || '').slice(0, 10) || 'tba';
      const list = map.get(key) || [];
      list.push(e);
      map.set(key, list);
    });
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredEntries]);

  const distinctStreams = useMemo(() => {
    const s = new Set<string>(['Biology', 'Computer', 'Pre-Medical', 'Pre-Engineering', 'ICS']);
    entries.forEach((e) => {
      if (e.stream) s.add(e.stream);
    });
    return Array.from(s);
  }, [entries]);

  const summary = useMemo(() => {
    let published = 0;
    let draft = 0;
    let needSetup = 0;
    entries.forEach((e) => {
      const meta = getScheduleStatusMeta(e);
      if (meta.label === 'Draft') draft += 1;
      else if (meta.label === 'Needs setup') {
        needSetup += 1;
        published += 1;
      } else {
        published += 1;
      }
    });
    return { total: entries.length, published, draft, needSetup };
  }, [entries]);

  const entryCountByBatch = useMemo(() => {
    const map = new Map<string, number>();
    entries.forEach((e) => {
      if (e.batch_id) {
        map.set(e.batch_id, (map.get(e.batch_id) || 0) + 1);
      }
    });
    return map;
  }, [entries]);

  const duplicateBatchFileNames = useMemo(() => {
    const counts = new Map<string, number>();
    batches.forEach((b) => {
      const key = String(b.file_name || '').trim().toLowerCase();
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    });
    const dupes = new Set<string>();
    counts.forEach((count, key) => {
      if (count > 1) dupes.add(key);
    });
    return dupes;
  }, [batches]);

  const handleSaveSettings = async () => {
    const parsedDays = Number(windowDaysDraft);
    if (!windowDaysDraft.trim() || !Number.isInteger(parsedDays) || parsedDays < 0 || parsedDays > 60) {
      toast.error('Teacher setup window must be between 0 and 60 days.');
      return;
    }
    setSavingSettings(true);
    try {
      const saved = await saveFbiseScheduleSettings({
        window_days_before: parsedDays,
        allow_sunday_override: allowSundayDraft,
      });
      setSettings(saved);
      setWindowDaysDraft(String(saved.window_days_before));
      setAllowSundayDraft(saved.allow_sunday_override);
      toast.success(`Schedule window saved (${saved.window_days_before} days before).`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not save schedule settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveEntryModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry?.id || !editingEntry.batch_id || normalizeBoardForMatch(editingEntry.board_id) !== 'fbise') {
      toast.error('Use Exam schedule for single assessments.');
      return;
    }
    if (editingEntry.status==='published' && (!editingEntry.teacher_id || !editingEntry.teacher_user_id || !editingEntry.total_marks)) {
      toast.error('Assign an examiner and enter total marks before scheduling.');
      return;
    }
    if (editingEntry.status==='published' && Date.parse(editingEntry.test_date+'T'+editingEntry.start_time?.slice(0,5)+':00+05:00') <= Date.now()) {
      toast.error('Choose a future start time in Pakistan time.');
      return;
    }
    if (!editingEntry.subject?.trim() || !editingEntry.test_date || !editingEntry.grade) {
      toast.error('Grade, subject, and test date are required.');
      return;
    }
    setSavingEntry(true);
    try {
      const payload = {
        board_id: editingEntry.board_id,
        session_name: editingEntry.session_name?.trim() || DEFAULT_SESSION_NAME,
        grade: normalizeFbiseGrade(editingEntry.grade) || editingEntry.grade,
        stream: editingEntry.stream || '',
        phase: (editingEntry.phase || 'custom') as FbisePhase,
        phase_label:
          editingEntry.phase_label?.trim() ||
          FBISE_PHASE_LABELS[(editingEntry.phase || 'custom') as FbisePhase],
        subject: editingEntry.subject.trim(),
        test_date: editingEntry.test_date,
        start_time: editingEntry.start_time || null,
        end_time: editingEntry.end_time || null,
        duration_minutes: editingEntry.duration_minutes != null ? Number(editingEntry.duration_minutes) : null,
        total_marks: editingEntry.total_marks != null ? Number(editingEntry.total_marks) : null,
        syllabus: editingEntry.syllabus?.trim() || null,
        instructions: editingEntry.instructions?.trim() || null,
        teacher_id: editingEntry.teacher_id || null,
        teacher_user_id: editingEntry.teacher_user_id || null,
        teacher_name: editingEntry.teacher_name?.trim() || null,
        result_summary: editingEntry.result_summary?.trim() || null,
        status: (editingEntry.status || 'draft') as FbiseEntryStatus,
      };
      await updateFbiseEntry(editingEntry.id, payload, currentUserId, editingEntry.updated_at || '');
      toast.success('Timetable row updated.');
      setEditingEntry(null);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Could not save entry.');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.type === 'entry') {
        await deleteFbiseEntry(deleteTarget.id,deleteTarget.updatedAt);
        toast.success('Schedule entry deleted.');
      } else {
        const res = await deleteFbiseBatch(deleteTarget.id,deleteTarget.updatedAt);
        toast.success(`Removed batch and ${res.deletedRowsCount} row(s).`);
      }
      setDeleteTarget(null);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Delete failed.');
    }
  };

  return (
    <div className="space-y-5 w-full max-w-full overflow-x-hidden">
      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white border border-violet-100 p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Total Rows</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{summary.total}</div>
        </div>
        <div className="rounded-2xl bg-white border border-violet-100 p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Published</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">{summary.published}</div>
        </div>
        <div className="rounded-2xl bg-white border border-violet-100 p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Drafts</div>
          <div className="text-2xl font-bold text-slate-700 mt-1">{summary.draft}</div>
        </div>
        <div className="rounded-2xl bg-white border border-violet-100 p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Need Setup</div>
          <div className="text-2xl font-bold text-rose-700 mt-1">{summary.needSetup}</div>
        </div>
      </div>

      {/* Session Settings */}
      <div className="rounded-2xl bg-[#F7F5FF] border border-violet-200 p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="space-y-1">
          <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Settings className="w-4 h-4 text-violet-600" />
            Paper preparation settings (PKT)
          </div>
          <p className="text-xs text-slate-600">
            Session starts <span className="font-semibold text-slate-900">{formatScheduleDateChip(settings.session_start_date || FBISE_SESSION_START_DATE)}</span>. Examiner preparation opens{' '}
            <span className="font-semibold text-violet-700">{settings.window_days_before} days</span> before each test.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
            Days
            <input
              type="number"
              min={0}
              max={60}
              value={windowDaysDraft}
              onChange={(e) => setWindowDaysDraft(e.target.value)}
              className="w-16 min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-sm text-slate-900"
            />
          </label>
          <label className="min-h-[44px] inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer px-1">
            <input
              type="checkbox"
              checked={allowSundayDraft}
              onChange={(e) => setAllowSundayDraft(e.target.checked)}
              className="w-4 h-4 rounded border-violet-300 text-violet-600"
            />
            Allow Sunday
          </label>
          <button
            type="button"
            disabled={savingSettings}
            onClick={() => void handleSaveSettings()}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
          >
            {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save
          </button>
        </div>
      </div>

      {/* Upload & Parse Card */}
      <div className="rounded-2xl bg-white border border-violet-200 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-violet-600" />
              Import an FBISE timetable
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Upload an .xlsx or .csv timetable in Pakistan time. Match each row to a registered subject and stream.
              Choose General for a class without a stream. Use Exam schedule to create a single exam.
            </p>
          </div>
        </div>

        {/* Optional defaults */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 bg-[#F7F5FF] border border-violet-100 rounded-xl p-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Grade</label>
            <select
              value={defaultGrade}
              onChange={(e) => setDefaultGrade(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-xs text-slate-900"
            >
              <option value="">Auto</option>
              {FBISE_GRADES.map((g) => (
                <option key={g} value={g}>
                  Grade {g}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Stream</label>
            <select
              value={defaultStream}
              onChange={(e) => setDefaultStream(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-xs text-slate-900"
            >
              <option value="">Auto</option>
              <option value="General">General</option>
              {(defaultGrade
                ? FBISE_STREAMS_BY_GRADE[defaultGrade] || []
                : ['Biology', 'Computer', 'Pre-Medical', 'Pre-Engineering', 'ICS']
              ).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Phase</label>
            <select
              value={defaultPhase}
              onChange={(e) => setDefaultPhase(e.target.value as FbisePhase | '')}
              className="w-full min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-xs text-slate-900"
            >
              <option value="">Auto</option>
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
              className="w-full min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">End (PKT)</label>
            <input
              type="time"
              value={defaultEndTime}
              onChange={(e) => setDefaultEndTime(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-xs text-slate-900"
            />
          </div>
        </div>

        <fieldset className="min-w-0">
          <legend className="mb-2 text-xs font-bold">Evening defaults for rows without times (PKT)</legend>
          <div className="ac-button-row">{[['21:00','21:30','9:00 – 9:30 PM'],['21:30','22:00','9:30 – 10:00 PM']].map(([start,end,label])=>(
            <button key={start} className="ac-secondary" type="button" aria-pressed={defaultStartTime===start&&defaultEndTime===end}
              onClick={()=>{setDefaultStartTime(start);setDefaultEndTime(end)}}>
              {defaultStartTime===start&&defaultEndTime===end&&<CheckCircle2 aria-hidden="true" size={16}/>}{label}
            </button>
          ))}</div>
        </fieldset>
        {/* Upload buttons */}
        <div className="flex flex-wrap items-center gap-2.5">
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
            className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 rounded-xl bg-violet-600 text-white text-xs sm:text-sm font-bold hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
          >
            {parsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            Upload Spreadsheets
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
            className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 rounded-xl bg-white border border-violet-200 text-violet-700 text-xs sm:text-sm font-semibold hover:bg-violet-50 cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            {criteriaFileName ? criteriaFileName : 'Attach Criteria'}
          </button>

          {draftRows.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setDraftRows([]);
                setUploadedFileNames([]);
                setExpandedDraftIds(new Set());
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-xl text-xs font-bold text-rose-700 hover:bg-rose-50 cursor-pointer"
            >
              <X className="w-4 h-4" />
              Clear
            </button>
          )}
        </div>

        {/* IMPORT PREVIEW */}
        {draftRows.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-violet-100">
            {/* Sticky Top Bar */}
            <div className="sticky top-0 z-20 bg-white/95 backdrop-blur-sm border border-violet-200 rounded-xl p-3 space-y-2.5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="min-h-[44px] inline-flex items-center gap-2 text-xs font-bold text-slate-900 cursor-pointer select-none px-1">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    checked={allRowsSelected}
                    onChange={(e) => handleToggleSelectAll(e.target.checked)}
                    aria-label="Select all"
                    className="w-5 h-5 rounded border-violet-300 text-violet-600 focus:ring-violet-500"
                  />
                  <span>Select all</span>
                  <span className="text-slate-600 font-medium">
                    {checkedCount} of {draftRows.length} selected
                  </span>
                </label>

                <select
                  value={previewGradeStreamFilter}
                  onChange={(e) => setPreviewGradeStreamFilter(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-violet-200 bg-[#F7F5FF] px-3 text-xs font-semibold text-slate-900"
                >
                  <option value="all">All grades / streams</option>
                  {draftGradeStreamOptions.map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              {invalidDraftCount > 0 && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {invalidDraftCount} {invalidDraftCount === 1 ? 'row needs' : 'rows need'} fixing
                  </span>
                </div>
              )}

              {/* Bulk teacher assign */}
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={bulkSubject}
                  onChange={(e) => setBulkSubject(e.target.value)}
                  className="min-h-[44px] flex-1 sm:flex-none rounded-xl border border-violet-200 bg-white px-2.5 text-xs text-slate-900"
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
                  className="min-h-[44px] flex-1 sm:flex-none rounded-xl border border-violet-200 bg-white px-2.5 text-xs text-slate-900"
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
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-violet-50 border border-violet-200 text-violet-700 text-xs font-bold hover:bg-violet-100 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Assign
                </button>
              </div>
            </div>

            <datalist id="fbise-session-options">
              <option value="General" />
              <option value="Morning" />
              <option value="Evening" />
            </datalist>

            {/* Mobile Cards (< 768px) */}
            <div className="space-y-2.5 md:hidden">
              {visibleDraftRows.map((row) => {
                const issue = getDraftRowIssue(row);
                const isExpanded = expandedDraftIds.has(row.tempId);
                const phaseStyle = FBISE_PHASE_CHIP_STYLE[row.phase] || FBISE_PHASE_CHIP_STYLE.custom;
                return (
                  <article
                    key={row.tempId}
                    className={`rounded-2xl border p-3.5 space-y-2.5 transition ${
                      issue
                        ? 'border-rose-400 bg-rose-50/40'
                        : row.included
                        ? 'border-violet-100 bg-white'
                        : 'border-slate-200 bg-slate-50 opacity-70'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <label className="min-h-[44px] min-w-[44px] -ml-2 -mt-2 flex items-center justify-center cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={row.included}
                          onChange={(e) =>
                            updateDraftRow(row.tempId, { included: e.target.checked })
                          }
                          className="w-5 h-5 rounded border-violet-300 text-violet-600"
                        />
                      </label>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-base font-extrabold text-slate-900 break-words">
                          {row.subject || 'Untitled subject'}
                        </div>
                        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                          <span>{formatScheduleDateChip(row.test_date)}</span>
                          <span>{formatScheduleTimeRangePKT(row.start_time, row.end_time)}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${phaseStyle}`}>
                            {row.phase_label || FBISE_PHASE_LABELS[row.phase]}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${FBISE_GRADE_CHIP_STYLE}`}>
                            Grade {row.grade || '—'}
                          </span>
                          {row.stream && (
                            <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${FBISE_STREAM_CHIP_STYLE}`}>
                              {row.stream}
                            </span>
                          )}
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${FBISE_SESSION_CHIP_STYLE}`}>
                            {row.session_name || DEFAULT_SESSION_NAME}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleDraftExpanded(row.tempId)}
                        className="min-h-[44px] px-3 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-xs font-bold shrink-0 cursor-pointer"
                      >
                        {isExpanded ? 'Done' : 'Edit'}
                      </button>
                    </div>

                    {issue && (
                      <div className="text-xs font-semibold text-rose-700 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{issue}</span>
                      </div>
                    )}

                    {isExpanded && (
                      <div className="grid grid-cols-1 gap-2.5 pt-2 border-t border-violet-100">
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="date"
                            value={row.test_date}
                            onChange={(e) =>
                              updateDraftRow(row.tempId, { test_date: e.target.value })
                            }
                            className="min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-xs"
                          />
                          <input
                            type="text"
                            list="fbise-session-options"
                            value={row.session_name}
                            onChange={(e) =>
                              updateDraftRow(row.tempId, { session_name: e.target.value })
                            }
                            placeholder={DEFAULT_SESSION_NAME}
                            className="min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-xs"
                          />
                        </div>
                        <input
                          type="text"
                          value={row.subject}
                          onChange={(e) =>
                            updateDraftRow(row.tempId, { subject: e.target.value })
                          }
                          placeholder="Subject"
                          className="min-h-[44px] rounded-xl border border-violet-200 bg-white px-3 text-xs"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={row.grade}
                            onChange={(e) =>
                              updateDraftRow(row.tempId, { grade: e.target.value })
                            }
                            className="min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-xs"
                          >
                            <option value="">Choose grade</option>
                            {FBISE_GRADES.map((g) => (
                              <option key={g} value={g}>
                                Grade {g}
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
                            className="min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-xs"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={row.phase}
                            onChange={(e) => {
                              const p = e.target.value as FbisePhase;
                              updateDraftRow(row.tempId, {
                                phase: p,
                                phase_label: FBISE_PHASE_LABELS[p],
                              });
                            }}
                            className="min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-xs"
                          >
                            {(Object.keys(FBISE_PHASE_LABELS) as FbisePhase[]).map((p) => (
                              <option key={p} value={p}>
                                {FBISE_PHASE_LABELS[p]}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            value={row.total_marks!=null&&Number.isFinite(row.total_marks)?row.total_marks:''}
                            onChange={(e) =>
                              updateDraftRow(row.tempId, {
                                total_marks: e.target.value ? Number(e.target.value) : null,
                              })
                            }
                            placeholder="Marks"
                            className="min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-xs"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-xs">Starts (PKT)<input type="time" value={row.start_time} onChange={e=>updateDraftRow(row.tempId,{start_time:e.target.value})} className="block w-full min-h-[44px] border rounded-lg px-1"/></label>
                          <label className="text-xs">Ends (PKT)<input type="time" value={row.end_time} onChange={e=>updateDraftRow(row.tempId,{end_time:e.target.value})} className="block w-full min-h-[44px] border rounded-lg px-1"/></label>
                          <label className="text-xs">Duration (min)<input type="number" min={1} step={1} value={row.duration_minutes!=null&&Number.isFinite(row.duration_minutes)?row.duration_minutes:''} onChange={e=>updateDraftRow(row.tempId,{duration_minutes:e.target.value===''?null:Number(e.target.value)})} className="block w-full min-h-[44px] border rounded-lg px-1"/></label>
                        </div>
                        <select
                          value={row.teacher_id || ''}
                          onChange={(e) =>
                            updateDraftRow(row.tempId, resolveTeacherSelection(e.target.value))
                          }
                          className="min-h-[44px] rounded-xl border border-violet-200 bg-white px-2.5 text-xs"
                        >
                          <option value="">No teacher assigned</option>
                          {teachers.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.full_name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>

            {/* Desktop Table (>= 768px) with sticky header */}
            <div className="hidden md:block overflow-x-auto max-h-[520px] rounded-xl border border-violet-100">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-[#F7F5FF] text-slate-700 uppercase tracking-wider text-[10px] border-b border-violet-100">
                  <tr>
                    <th className="p-2.5 whitespace-nowrap">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none normal-case text-[11px] font-semibold">
                        <input
                          ref={selectAllDesktopRef}
                          type="checkbox"
                          checked={allRowsSelected}
                          onChange={(e) => handleToggleSelectAll(e.target.checked)}
                          aria-label="Select all rows"
                          className="w-4 h-4 rounded border-violet-300 text-violet-600"
                        />
                        <span>Select</span>
                      </label>
                    </th>
                    <th className="p-2.5">Date</th>
                    <th className="p-2.5">Time</th>
                    <th className="p-2.5">Grade</th>
                    <th className="p-2.5">Stream</th>
                    <th className="p-2.5">Subject</th>
                    <th className="p-2.5">Phase</th>
                    <th className="p-2.5">Session</th>
                    <th className="p-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-50">
                  {visibleDraftRows.map((row) => {
                    const issue = getDraftRowIssue(row);
                    return (
                      <tr
                        key={row.tempId}
                        className={
                          issue
                            ? 'bg-rose-50/50'
                            : row.included
                            ? 'bg-white'
                            : 'bg-slate-50 opacity-60'
                        }
                      >
                        <td className="p-2">
                          <input
                            type="checkbox"
                            checked={row.included}
                            onChange={(e) =>
                              updateDraftRow(row.tempId, { included: e.target.checked })
                            }
                            className="w-4 h-4 rounded border-violet-300 text-violet-600"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="date"
                            value={row.test_date}
                            onChange={(e) =>
                              updateDraftRow(row.tempId, { test_date: e.target.value })
                            }
                            className="rounded-lg border border-violet-200 px-2 py-1 text-xs w-32"
                          />
                        </td>
                        <td className="p-2 whitespace-nowrap text-[11px] text-slate-600">
                          <div className="grid grid-cols-2 gap-1 min-w-[226px]">
                            <input type="time" aria-label="Starts (PKT)" value={row.start_time} onChange={e=>updateDraftRow(row.tempId,{start_time:e.target.value})} className="border rounded-md px-1 py-1"/>
                            <input type="time" aria-label="Ends (PKT)" value={row.end_time} onChange={e=>updateDraftRow(row.tempId,{end_time:e.target.value})} className="border rounded-md px-1 py-1"/>
                            <input type="number" min={1} step={1} aria-label="Total marks" placeholder="Marks" value={row.total_marks!=null&&Number.isFinite(row.total_marks)?row.total_marks:''} onChange={e=>updateDraftRow(row.tempId,{total_marks:e.target.value===''?null:Number(e.target.value)})} className="border rounded-md px-1 py-1 w-24"/>
                            <input type="number" min={1} step={1} aria-label="Duration minutes" placeholder="Minutes" value={row.duration_minutes!=null&&Number.isFinite(row.duration_minutes)?row.duration_minutes:''} onChange={e=>updateDraftRow(row.tempId,{duration_minutes:e.target.value===''?null:Number(e.target.value)})} className="border rounded-md px-1 py-1 w-24"/>
                          </div>
                        </td>
                        <td className="p-2">
                          <select
                            value={row.grade}
                            onChange={(e) =>
                              updateDraftRow(row.tempId, { grade: e.target.value })
                            }
                            className="rounded-lg border border-violet-200 px-1.5 py-1 text-xs"
                          >
                            <option value="">Choose grade</option>
                            {FBISE_GRADES.map((g) => (
                              <option key={g} value={g}>
                                {g}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            value={row.stream}
                            onChange={(e) =>
                              updateDraftRow(row.tempId, { stream: e.target.value })
                            }
                            placeholder="General"
                            className="rounded-lg border border-violet-200 px-2 py-1 text-xs w-28"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            value={row.subject}
                            onChange={(e) =>
                              updateDraftRow(row.tempId, { subject: e.target.value })
                            }
                            className="rounded-lg border border-violet-200 px-2 py-1 text-xs w-32 font-semibold"
                          />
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
                            className="rounded-lg border border-violet-200 px-1.5 py-1 text-xs"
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
                            list="fbise-session-options"
                            value={row.session_name}
                            onChange={(e) =>
                              updateDraftRow(row.tempId, { session_name: e.target.value })
                            }
                            placeholder={DEFAULT_SESSION_NAME}
                            className="rounded-lg border border-violet-200 px-2 py-1 text-xs w-24"
                          />
                        </td>
                        <td className="p-2 whitespace-nowrap">
                          {issue ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
                              <AlertTriangle className="w-3 h-3" />
                              {issue}
                            </span>
                          ) : row.isDuplicate ? (
                            <span className="inline-flex px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                              Duplicate
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              Ready
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Sticky Bottom Action Bar */}
            <div className="sticky bottom-0 z-20 bg-white/95 backdrop-blur-sm border border-violet-200 rounded-xl p-3 flex gap-2.5 shadow-sm">
              <button
                type="button"
                disabled={savingBatch}
                onClick={() => void handleSaveBatch(false)}
                className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 px-4 rounded-xl bg-white border border-violet-200 text-violet-700 text-xs sm:text-sm font-bold hover:bg-violet-50 disabled:opacity-60 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                Save as draft
              </button>
              <button
                type="button"
                disabled={savingBatch}
                onClick={() => void handleSaveBatch(true)}
                className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 px-4 rounded-xl bg-violet-600 text-white text-xs sm:text-sm font-bold hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
              >
                {savingBatch ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Schedule {checkedCount} {checkedCount === 1 ? 'row' : 'rows'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Published & Draft Schedule */}
      <div className="rounded-2xl bg-white border border-violet-100 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h3 className="text-base font-bold text-slate-900">Imported FBISE exams</h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setNeedsSetupOnly((prev) => !prev)}
              className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                needsSetupOnly
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              {summary.needSetup} need setup
            </button>
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                showFilters || activeFilterCount > 0
                  ? 'bg-violet-100 text-violet-800 border-violet-300'
                  : 'bg-[#F7F5FF] text-slate-800 border-violet-200 hover:bg-violet-50'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
              {showFilters ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => void loadData()}
              aria-label="Refresh schedule"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Single collapsible Filters panel */}
        {showFilters && (
          <div className="rounded-xl bg-[#F7F5FF] border border-violet-100 p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search subject…"
                className="w-full min-h-[44px] rounded-xl border border-violet-200 bg-white pl-9 pr-3 text-xs text-slate-900"
              />
            </div>
            <select
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value)}
              className="min-h-[44px] rounded-xl border border-violet-200 bg-white px-3 text-xs text-slate-900"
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
              className="min-h-[44px] rounded-xl border border-violet-200 bg-white px-3 text-xs text-slate-900"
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
              className="min-h-[44px] rounded-xl border border-violet-200 bg-white px-3 text-xs text-slate-900"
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
              className="min-h-[44px] rounded-xl border border-violet-200 bg-white px-3 text-xs text-slate-900"
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="published">Published</option>
              <option value="live">Live</option>
              <option value="closed">Closed</option>
            </select>
          </div>
        )}

        {loading ? (
          <div className="py-10 flex items-center justify-center text-sm text-slate-500 gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-violet-600" />
            Loading schedule…
          </div>
        ) : loadError ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            {loadError}
          </div>
        ) : groupedEntriesByDate.length === 0 ? (
          <div className="rounded-xl border border-dashed border-violet-200 bg-[#F7F5FF] p-8 text-center space-y-3">
            <FileSpreadsheet className="w-8 h-8 text-violet-400 mx-auto" />
            <div>
              <p className="text-sm font-semibold text-slate-800">No schedule rows match</p>
              <p className="text-xs text-slate-500 mt-1">
                Upload a spreadsheet above or clear your active filters.
              </p>
            </div>
            {isAdminRole && (
              <div className="mx-auto max-w-md rounded-xl bg-white border border-violet-100 p-3 text-left text-xs text-slate-700 space-y-1">
                <p className="font-bold text-slate-900">
                  Filter breakdown ({filterBreakdown.total} total rows):
                </p>
                <p>• Removed by grade: <span className="font-semibold">{filterBreakdown.droppedByGrade}</span></p>
                <p>• Removed by stream: <span className="font-semibold">{filterBreakdown.droppedByStream}</span></p>
                <p>• Removed by phase: <span className="font-semibold">{filterBreakdown.droppedByPhase}</span></p>
                <p>• Removed by status: <span className="font-semibold">{filterBreakdown.droppedByStatus}</span></p>
                <p>• Removed by setup filter: <span className="font-semibold">{filterBreakdown.droppedBySetup}</span></p>
                <p>• Removed by search: <span className="font-semibold">{filterBreakdown.droppedBySearch}</span></p>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            {groupedEntriesByDate.map(([dateKey, dayEntries]) => (
              <section key={dateKey} className="space-y-2.5">
                <div className="flex items-center gap-2 px-1">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    {dateKey === 'tba' ? 'Date TBA' : formatScheduleDateChip(dateKey)}
                  </h4>
                  {isSundayDatePKT(dateKey) && (
                    <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-semibold">
                      Sunday
                    </span>
                  )}
                  <span className="text-xs text-slate-400 font-medium">({dayEntries.length})</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {dayEntries.map((entry) => {
                    const statusMeta = getScheduleStatusMeta(entry);
                    const phaseStyle = FBISE_PHASE_CHIP_STYLE[entry.phase] || FBISE_PHASE_CHIP_STYLE.custom;
                    const hasTeacher = Boolean(
                      entry.teacher_id && entry.teacher_user_id && teachers.some(t => t.id === entry.teacher_id && t.user_id === entry.teacher_user_id)
                    );

                    return (
                      <article
                        key={entry.id}
                        className="rounded-2xl border border-violet-100 bg-white p-4 shadow-xs space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h5 className="text-lg font-extrabold text-slate-900 leading-snug break-words min-w-0">
                            {entry.subject}
                          </h5>
                          <span
                            className={`px-2.5 py-0.5 rounded-md border text-[11px] font-bold shrink-0 ${statusMeta.className}`}
                          >
                            {statusMeta.label}
                          </span>
                        </div>

                        {/* Shared colored chips */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${phaseStyle}`}>
                            {entry.phase_label || FBISE_PHASE_LABELS[entry.phase]}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${FBISE_GRADE_CHIP_STYLE}`}>
                            Grade {normalizeFbiseGrade(entry.grade) || entry.grade}
                          </span>
                          {entry.stream && (
                            <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${FBISE_STREAM_CHIP_STYLE}`}>
                              {entry.stream}
                            </span>
                          )}
                          <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${FBISE_SESSION_CHIP_STYLE}`}>
                            {entry.session_name || DEFAULT_SESSION_NAME}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-violet-600" />
                            {formatScheduleTimeRangePKT(entry.start_time, entry.end_time)}
                          </span>
                          {entry.total_marks ? <span>{entry.total_marks} marks</span> : null}
                        </div>

                        {/* Teacher line */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-violet-50">
                          {hasTeacher ? (
                            <span className="text-xs font-semibold text-slate-700">
                              Teacher: {entry.teacher_name || 'Assigned'}
                            </span>
                          ) : (
                            <span className="text-xs font-bold text-rose-600">
                              No teacher assigned
                            </span>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5">
                            {!hasTeacher && (
                              <button
                                type="button"
                                onClick={() => setEditingEntry(entry)}
                                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold hover:bg-rose-100 cursor-pointer"
                              >
                                <UserPlus className="w-3.5 h-3.5" />
                                Assign teacher
                              </button>
                            )}
                            {hasTeacher && entry.status==='published' && !!entry.total_marks && <button
                              type="button"
                              onClick={() => setSetupEntry(entry)}
                              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-violet-50 text-violet-700 border border-violet-200 text-xs font-bold hover:bg-violet-100 cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              {entry.linked_test_id || entry.test_url || entry.paper_file_path
                                ? 'Review paper'
                                : 'Prepare paper'}
                            </button>}
                            <button
                              type="button"
                              onClick={() => setEditingEntry(entry)}
                              aria-label="Edit entry"
                              className="min-h-[44px] min-w-[44px] rounded-xl text-violet-700 hover:bg-violet-50 inline-flex items-center justify-center cursor-pointer"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDeleteTarget({
                                  id: entry.id,
                                  label: `${entry.subject} (Grade ${entry.grade})`,
                                  type: 'entry',
                                  updatedAt:entry.updated_at,
                                })
                              }
                              aria-label="Delete entry"
                              className="min-h-[44px] min-w-[44px] rounded-xl text-rose-700 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* Admin-only Import History */}
      {batches.length > 0 && (
        <div className="rounded-2xl bg-white border border-violet-100 p-4 sm:p-5 shadow-xs space-y-3">
          <h3 className="text-base font-bold text-slate-900">Import History</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {batches.map((b) => {
              const isDuplicate = duplicateBatchFileNames.has(
                String(b.file_name || '').trim().toLowerCase()
              );
              const linkedCount = entryCountByBatch.get(b.id) ?? b.imported_rows;
              return (
                <article
                  key={b.id}
                  className="rounded-2xl border border-violet-100 bg-[#F7F5FF] p-3.5 flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-sm font-bold text-slate-900 break-words min-w-0">
                        {b.file_name}
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-bold shrink-0 capitalize ${
                          b.status === 'published'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {b.status}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                      <span>{linkedCount} rows</span>
                      <span>{formatBatchTimestampPKT(b.created_at)}</span>
                      {isDuplicate && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                          Duplicate upload
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({
                          id: b.id,
                          label: `batch "${b.file_name}"`,
                          type: 'batch',
                          rowCount: linkedCount,
                          updatedAt:b.updated_at,
                        })
                      }
                      className="min-h-[44px] px-3.5 rounded-xl bg-white border border-rose-200 text-rose-700 text-xs font-bold hover:bg-rose-50 cursor-pointer"
                    >
                      Remove Batch
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Edit / Create Modal (Portal) */}
      <PortalModal
        open={Boolean(editingEntry)}
        onClose={() => {
          if (!savingEntry) setEditingEntry(null);
        }}
        title={editingEntry?.id ? 'Edit Scheduled Test' : 'Add Scheduled Test'}
        maxWidthClass="sm:max-w-2xl"
        disableBackdropClose={savingEntry}
        disableEscapeClose={savingEntry}
        bodyClassName="p-4 sm:p-5"
        footer={
          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={() => setEditingEntry(null)}
              disabled={savingEntry}
              className="min-h-[44px] flex-1 rounded-xl border border-violet-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="fbise-admin-entry-form"
              disabled={savingEntry}
              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-violet-600 text-white text-sm font-bold hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
            >
              {savingEntry && <Loader2 className="w-4 h-4 animate-spin" />}
              Save Entry
            </button>
          </div>
        }
      >
        {editingEntry && (
          <form
            id="fbise-admin-entry-form"
            onSubmit={handleSaveEntryModal}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Grade *</label>
                <select
                  value={editingEntry.grade || '9'}
                  onChange={(e) => setEditingEntry({ ...editingEntry, grade: e.target.value })}
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 text-sm bg-white"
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
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Session</label>
                <input
                  type="text"
                  list="fbise-session-options"
                  value={editingEntry.session_name || DEFAULT_SESSION_NAME}
                  onChange={(e) =>
                    setEditingEntry({ ...editingEntry, session_name: e.target.value })
                  }
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 text-sm"
                />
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
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Date (PKT) *</label>
                <input
                  type="date"
                  required
                  value={editingEntry.test_date || ''}
                  onChange={(e) => setEditingEntry({ ...editingEntry, test_date: e.target.value })}
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 text-sm"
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
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 text-sm bg-white"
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
                <label className="block text-xs font-semibold text-slate-700 mb-1">Start (PKT)</label>
                <input
                  type="time"
                  value={editingEntry.start_time || ''}
                  onChange={(e) => setEditingEntry({ ...editingEntry, start_time: e.target.value })}
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">End (PKT)</label>
                <input
                  type="time"
                  value={editingEntry.end_time || ''}
                  onChange={(e) => setEditingEntry({ ...editingEntry, end_time: e.target.value })}
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 text-sm"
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
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 text-sm bg-white"
                >
                  <option value="draft">Draft</option>
                  <option value="published">Published</option>
                  {editingEntry.status==='live'&&<option value="live" disabled>Live (use setup to publish)</option>}
                  <option value="closed">Closed</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Teacher</label>
                <select
                  value={editingEntry.teacher_id || ''}
                  onChange={(e) => {
                    const assigned = resolveTeacherSelection(e.target.value);
                    setEditingEntry({ ...editingEntry, ...assigned });
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 text-sm bg-white"
                >
                  <option value="">No teacher assigned</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Total Marks</label>
                <input
                  type="number"
                  value={editingEntry.total_marks!=null&&Number.isFinite(editingEntry.total_marks)?editingEntry.total_marks:''}
                  onChange={(e) =>
                    setEditingEntry({
                      ...editingEntry,
                      total_marks: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Duration (minutes)</label>
                <input type="number" min={1} step={1} value={editingEntry.duration_minutes!=null&&Number.isFinite(editingEntry.duration_minutes)?editingEntry.duration_minutes:''} onChange={e=>setEditingEntry({...editingEntry,duration_minutes:e.target.value===''?null:Number(e.target.value)})} className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 text-sm bg-white" />
              </div>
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

            <p className="text-xs text-slate-600">Manage the exam paper, external test link, and material link using Add/Update Test; use Publish Live there only at the scheduled time.</p>
          </form>
        )}
      </PortalModal>

      <TestSetupModal
        open={Boolean(setupEntry)}
        entry={setupEntry}
        actorUserId={currentUserId}
        actorCanPublish={isAdminRole}
        availableTests={availableTests}
        onClose={() => setSetupEntry(null)}
        onSaved={loadData}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={
          deleteTarget?.type === 'batch' ? 'Remove Import Batch?' : 'Delete Scheduled Test?'
        }
        description={
          deleteTarget?.type === 'batch'
            ? `This will permanently delete ${deleteTarget.rowCount ?? 0} row(s) from ${deleteTarget.label}. Other batches will not be affected.`
            : `Are you sure you want to delete ${deleteTarget?.label || 'this item'}? This cannot be undone.`
        }
        confirmLabel={deleteTarget?.type === 'batch' ? 'Remove Batch' : 'Delete'}
        danger
        onConfirm={handleConfirmDelete}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
};

export default FbiseScheduleAdminPanel;
