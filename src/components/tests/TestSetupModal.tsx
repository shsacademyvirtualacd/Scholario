import React, { useEffect, useMemo, useRef, useState } from 'react';
import { importedExamBounds } from '../../lib/importedExamWindow';
import {
  FileText,
  Link2,
  Loader2,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import PortalModal from '../common/PortalModal';
import ConfirmModal from '../common/ConfirmModal';
import {
  FBISE_PHASE_LABELS,
  canTeacherPrepareEntry, canPublishReadyFbiseEntry, publishReadyFbiseEntry,
  ConfirmedScheduleRejection,
  normalizeBoardForMatch, normalizeFbiseStreamForMatch, normalizeSubjectForMatch, validateScheduleTiming,
  deleteTestPaperPdf,
  extractPdfFilenameFromPath,
  formatFileSize,
  formatScheduleDateChip,
  formatScheduleTimeRangePKT,
  getTestPaperSignedUrl,
  normalizeFbiseGrade,
  updateFbiseEntry,
  uploadTestPaperPdf,
  validateTestPaperPdf,
  type FbiseEntryStatus,
  type FbiseScheduleEntry,
  type FbiseScheduleSettings,
  type FbiseSetupStatus,
} from '../../lib/fbiseScheduleImportService';
import type { TestPaper } from '../../types';

type SourceTab = 'existing' | 'pdf' | 'link';

export interface TestSetupModalProps {
  open: boolean;
  entry: FbiseScheduleEntry | null;
  actorUserId: string;
  actorCanPublish?: boolean;
  teacherCanPublishReady?: boolean;
  teacherSettings?: FbiseScheduleSettings | null;
  availableTests: TestPaper[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

function isValidHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const TestSetupModal: React.FC<TestSetupModalProps> = ({
  open,
  entry,
  actorUserId,
  actorCanPublish = false,
  teacherCanPublishReady = false,
  teacherSettings = null,
  availableTests,
  onClose,
  onSaved,
}) => {
  const [activeTab, setActiveTab] = useState<SourceTab>('existing');
  const [linkedTestId, setLinkedTestId] = useState('');
  const [testUrl, setTestUrl] = useState('');
  const [existingPdfPath, setExistingPdfPath] = useState<string | null>(null);
  const [selectedPdfFile, setSelectedPdfFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);

  const [materialUrl, setMaterialUrl] = useState('');
  const [instructions, setInstructions] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingMode, setSavingMode] = useState<'ready' | 'live' | null>(null);
  const [nowMs,setNowMs]=useState(Date.now());
  const busy=useRef(false);
  useEffect(()=>{if(!open)return;setNowMs(Date.now());const id=window.setInterval(()=>setNowMs(Date.now()),1000);return()=>window.clearInterval(id);},[open]);

  const [confirmReplaceAction, setConfirmReplaceAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    action: () => void;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const isAlreadyLive = useMemo(
    () =>
      Boolean(
        entry &&
          (entry.status === 'live' || entry.setup_status === 'live')
      ),
    [entry]
  );

  const bounds=entry?importedExamBounds(entry):null;
  const publicationReview=Boolean(teacherCanPublishReady&&entry&&canPublishReadyFbiseEntry(entry,nowMs));
  const sourceLocked=Boolean(!entry||isAlreadyLive||entry.status==='closed'||entry.setup_status==='completed'||!bounds||nowMs>bounds.end||publicationReview);
  const canSaveReady=Boolean(entry&&!sourceLocked&&((actorCanPublish&&bounds&&nowMs<bounds.start)||canTeacherPrepareEntry(entry,teacherSettings,nowMs)));
  const canPublish=Boolean(publicationReview||(actorCanPublish&&!sourceLocked&&bounds&&bounds.start<=nowMs&&nowMs<=bounds.end));
  const matchingTests=useMemo(()=>{
    if(!entry)return [];
    const close=importedExamBounds(entry)?.end;
    return availableTests.filter(t=>{
      const dueValue=String(t.due_date??'');
      const due=Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(dueValue)?dueValue+'T23:59:59.999+05:00':dueValue);
      if(close==null||!Number.isFinite(due)||due<close)return false;
      const board=normalizeBoardForMatch(t.board||t.board_id);
      const entryStream=normalizeFbiseStreamForMatch(entry.stream),testStream=normalizeFbiseStreamForMatch(t.stream);
      return board===normalizeBoardForMatch(entry.board_id)&&normalizeFbiseGrade(t.grade)===normalizeFbiseGrade(entry.grade)&&
        normalizeSubjectForMatch(t.subject)===normalizeSubjectForMatch(entry.subject)&&
        (!testStream||testStream===entryStream)&&!String(t.id).startsWith('schedule-');
    });
  },[entry,availableTests]);

  useEffect(() => {
    if (!open || !entry) return;
    setFormError(null);
    setUploadProgress(0);
    setSelectedPdfFile(null);
    setConfirmReplaceAction(null);
    setMaterialUrl(entry.material_url || '');
    setInstructions(entry.instructions || '');

    if (entry.paper_file_path) {
      setActiveTab('pdf');
      setExistingPdfPath(entry.paper_file_path);
      setLinkedTestId('');
      setTestUrl('');
    } else if (entry.test_url) {
      setActiveTab('link');
      setTestUrl(entry.test_url);
      setLinkedTestId('');
      setExistingPdfPath(null);
    } else {
      setActiveTab('existing');
      setLinkedTestId(entry.linked_test_id || '');
      setTestUrl('');
      setExistingPdfPath(null);
    }
  }, [open, entry, publicationReview]);

  const clearAllSources = () => {
    setLinkedTestId('');
    setTestUrl('');
    setSelectedPdfFile(null);
    setExistingPdfPath(null);
    setUploadProgress(0);
    setFormError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const performTabSwitch = (nextTab: SourceTab) => {
    if (nextTab === activeTab) return;
    clearAllSources();
    setActiveTab(nextTab);
  };

  const handleTabSwitch = (nextTab: SourceTab) => {
    if (sourceLocked || nextTab === activeTab) return;
    if (isAlreadyLive && activeTab === 'pdf' && (existingPdfPath || entry?.paper_file_path)) {
      setConfirmReplaceAction({
        title: 'Replace live PDF?',
        description:
          'This test is already live for students. Switching source will remove the current PDF once you save.',
        confirmLabel: 'Replace PDF',
        action: () => performTabSwitch(nextTab),
      });
      return;
    }
    performTabSwitch(nextTab);
  };

  const applyPdfFile = (file: File) => {
    const check = validateTestPaperPdf(file);
    if (!check.ok) {
      setFormError(check.error);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setFormError(null);
    setSelectedPdfFile(file);
    setUploadProgress(0);
  };

  const handleFilePicked = (file: File | undefined | null) => {
    if (!file || sourceLocked) return;
    const check = validateTestPaperPdf(file);
    if (!check.ok) {
      setFormError(check.error);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    if (isAlreadyLive && existingPdfPath) {
      setConfirmReplaceAction({
        title: 'Replace live PDF?',
        description:
          'Students can currently view this PDF. Are you sure you want to replace it?',
        confirmLabel: 'Replace PDF',
        action: () => applyPdfFile(file),
      });
      return;
    }
    applyPdfFile(file);
  };

  const handleRemovePdf = () => {
    if(sourceLocked)return;
    const doRemove = () => {
      setSelectedPdfFile(null);
      setExistingPdfPath(null);
      setUploadProgress(0);
      setFormError(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    };

    if (isAlreadyLive && existingPdfPath && !selectedPdfFile) {
      setConfirmReplaceAction({
        title: 'Remove live PDF?',
        description:
          'Students can currently view this PDF. Removing it will clear the PDF once you save.',
        confirmLabel: 'Remove PDF',
        action: doRemove,
      });
      return;
    }
    doRemove();
  };

  const handlePreviewExistingPdf = async () => {
    if (!existingPdfPath) return;
    try {
      const signed = await getTestPaperSignedUrl(existingPdfPath, { expiresIn: 3600 });
      const link = document.createElement('a');
      link.href = signed;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err: any) {
      toast.error(err?.message || 'Could not open PDF right now.');
    }
  };

  const handleSave = async (mode: 'ready' | 'live') => {
    if (!entry || busy.current) return;
    setFormError(null);
    // Assigned teachers publish the already reviewed source only: no upload,
    // linked test replacement, instructions update or arbitrary patch involved.
    if(mode==='live'&&teacherCanPublishReady&&!actorCanPublish){
      if(!canPublishReadyFbiseEntry(entry)){setFormError('Publication is outside the exact scheduled window. Refresh the schedule.');return;}
      busy.current=true;setSaving(true);setSavingMode('live');
      try{
        await publishReadyFbiseEntry(entry);
        toast.success('Published. Students can open the test during its scheduled time.');
        onClose();await onSaved();
      }catch(err:any){setFormError(err?.message||'Publication was not confirmed.');}
      finally{busy.current=false;setSaving(false);setSavingMode(null);}
      return;
    }
    const now=Date.now(), exactBounds=importedExamBounds(entry);
    const locked=isAlreadyLive||entry.status==='closed'||entry.setup_status==='completed'||!exactBounds||now>exactBounds.end;
    const permitted=mode==='live'?actorCanPublish&&exactBounds&&now>=exactBounds.start&&now<=exactBounds.end:(actorCanPublish&&exactBounds&&now<exactBounds.start)||canTeacherPrepareEntry(entry,teacherSettings,now);
    if(locked||!permitted){setFormError('Setup or publication is outside the allowed window, or this paper is already live or closed. Refresh.');return;}
    if(!entry.updated_at){setFormError('Missing schedule revision. Refresh the schedule.');return;}
    const issues=validateScheduleTiming(entry,activeTab==='pdf');
    if(issues.length){setFormError('Update schedule first: '+issues.join(', '));return;}

    const hasExistingPaper = activeTab === 'existing' && Boolean(linkedTestId);
    const hasPdf = activeTab === 'pdf' && Boolean(selectedPdfFile || existingPdfPath);
    const hasLink = activeTab === 'link' && Boolean(testUrl.trim());

    if (!hasExistingPaper && !hasPdf && !hasLink) {
      setFormError('Add a paper, PDF or link');
      return;
    }

    if(activeTab==='existing'&&!matchingTests.some(t=>t.id===linkedTestId)){setFormError('Choose a paper matching this board, class, subject and stream whose submission deadline covers the entire scheduled window.');return;}

    if (activeTab === 'pdf' && selectedPdfFile) {
      const check = validateTestPaperPdf(selectedPdfFile);
      if (!check.ok) {
        setFormError(check.error);
        return;
      }
    }

    if (activeTab === 'link' && !isValidHttpsUrl(testUrl)) {
      setFormError('Enter a valid https:// link');
      return;
    }

    if (materialUrl.trim() && !isValidHttpsUrl(materialUrl)) {
      setFormError('Enter a valid https:// link');
      return;
    }

    busy.current=true;
    setSaving(true);
    setSavingMode(mode);
    let newlyUploadedPath:string|null=null;
    let committed=false;
    try {
      let nextPdfPath: string | null = null;
      let nextPdfUrl: string | null = null;

      if (activeTab === 'pdf') {
        if (selectedPdfFile) {
          const uploaded = await uploadTestPaperPdf(entry.id, selectedPdfFile, (pct) => {
            setUploadProgress(pct);
          });
          newlyUploadedPath = uploaded.path;
          nextPdfPath = uploaded.path;
          nextPdfUrl = uploaded.url;
        } else if (existingPdfPath) {
          nextPdfPath = existingPdfPath;
          nextPdfUrl = entry.paper_file_url || null;
        }
      }

      const setup_status: FbiseSetupStatus = mode === 'live' ? 'live' : 'ready';
      const status: FbiseEntryStatus = mode === 'live' ? 'live' : 'published';

      await updateFbiseEntry(
        entry.id,
        {
          source_mode: activeTab,
          linked_test_id: activeTab === 'existing' ? linkedTestId : null,
          test_url: activeTab === 'link' ? testUrl.trim() : null,
          paper_file_path: nextPdfPath,
          paper_file_url: nextPdfUrl,
          material_url: materialUrl.trim() || null,
          instructions: instructions.trim() || null,
          setup_status,
          status,
        },
        actorUserId,
        entry.updated_at
      );
      committed=true;

      // Never delete the original PDF automatically: a concurrent reader or
      // another historical record may still need it. The new reference is confirmed.
      toast.success(
        mode === 'live' ? 'Published. Students can open the test during its scheduled time.' : 'Test setup saved as Ready.'
      );
      onClose();
      await onSaved();
    } catch (err: any) {
      // Confirmed transaction rejection can clean the unique new key only;
      // storage RLS verifies ownership/unreferenced status. Ambiguous transport
      // or response mismatches must retain the new object to avoid data loss.
      if(!committed&&newlyUploadedPath&&err instanceof ConfirmedScheduleRejection){
        try{await deleteTestPaperPdf(newlyUploadedPath);}catch{toast.error('Unreferenced new PDF retained for safe cleanup.');}
      }else if(!committed&&newlyUploadedPath){
        toast.error('Save receipt uncertain. New PDF retained; refresh before retrying.');
      }
      setFormError(err?.message || 'Could not save test setup.');
    } finally {
      busy.current=false;
      setSaving(false);
      setSavingMode(null);
    }
  };

  if (!entry) return null;

  const tabs: Array<{ id: SourceTab; label: string; icon: React.ReactNode }> = [
    { id: 'existing', label: 'Existing paper', icon: <FileText className="w-4 h-4" /> },
    { id: 'pdf', label: 'Upload PDF', icon: <Upload className="w-4 h-4" /> },
    { id: 'link', label: 'Paste link', icon: <Link2 className="w-4 h-4" /> },
  ];

  const displayPdfName = selectedPdfFile
    ? selectedPdfFile.name
    : existingPdfPath
    ? extractPdfFilenameFromPath(existingPdfPath)
    : '';

  return (
    <>
      <PortalModal
        open={open}
        onClose={() => {
          if (!saving) onClose();
        }}
        title={
          entry.linked_test_id || entry.test_url || entry.paper_file_path
            ? 'Update Test Setup'
            : 'Add Test Setup'
        }
        subtitle={`${entry.subject} · Grade ${normalizeFbiseGrade(entry.grade) || entry.grade}${
          entry.stream ? ` (${entry.stream})` : ''
        }`}
        maxWidthClass="sm:max-w-lg"
        disableBackdropClose={saving}
        disableEscapeClose={saving}
        bodyClassName="p-4 sm:p-5 space-y-4"
        footer={
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={saving || !canSaveReady}
                onClick={() => void handleSave('ready')}
                className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 px-4 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-xs sm:text-sm font-bold hover:bg-violet-100 disabled:opacity-60 cursor-pointer"
              >
                {saving && savingMode === 'ready' && <Loader2 className="w-4 h-4 animate-spin" />}
                Save Ready
              </button>
              {(actorCanPublish||teacherCanPublishReady) && <button
                type="button"
                disabled={saving || !canPublish}
                onClick={() => void handleSave('live')}
                className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-violet-600 text-white text-xs sm:text-sm font-bold hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
              >
                {saving && savingMode === 'live' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                Publish Live
              </button>}
            </div>
            <p className="text-[11px] text-slate-500 text-center">
              Save Ready = paper hidden; timetable remains visible. Publish Live = paper accessible during the scheduled time
              {!actorCanPublish && ' (assigned examiner only).'}
              {publicationReview ? ' Prepared source is locked. Publishing will not change its content.' : sourceLocked ? ' This paper is locked to protect existing submissions.' : !canSaveReady && ' Teacher setup window is closed.'}
            </p>
          </div>
        }
      >
        {/* Entry summary */}
        <div className="rounded-xl bg-[#F7F5FF] border border-violet-100 p-3.5 text-xs space-y-1">
          <div className="text-slate-700 font-medium">
            {entry.phase_label || FBISE_PHASE_LABELS[entry.phase]} ·{' '}
            {formatScheduleDateChip(entry.test_date)} ·{' '}
            {formatScheduleTimeRangePKT(entry.start_time, entry.end_time)}
          </div>
          {entry.syllabus && (
            <div className="text-slate-700 pt-0.5">
              <span className="font-semibold text-slate-900">Syllabus:</span> {entry.syllabus}
            </div>
          )}
        </div>

        {/* Source tabs */}
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#F7F5FF] border border-violet-100">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  disabled={saving || sourceLocked}
                  onClick={() => handleTabSwitch(tab.id)}
                  className={`min-h-[44px] px-2 rounded-lg text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    active
                      ? 'bg-violet-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-white/80'
                  }`}
                >
                  {tab.icon}
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {activeTab === 'existing' && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-800">
                Existing paper
              </label>
              <select
                value={linkedTestId}
                disabled={saving || sourceLocked}
                onChange={(e) => {
                  setLinkedTestId(e.target.value);
                  setFormError(null);
                }}
                className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 py-2 text-sm bg-white text-slate-900"
              >
                <option value="">Select a paper…</option>
                {matchingTests.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} — {t.subject} (Grade {t.grade})
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500">
                Choose a paper you already uploaded
              </p>
            </div>
          )}

          {activeTab === 'pdf' && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-800">
                Upload PDF
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={(e) => handleFilePicked(e.target.files?.[0])}
              />

              {!selectedPdfFile && !existingPdfPath ? (
                <button
                  type="button"
                  disabled={saving || sourceLocked}
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    handleFilePicked(e.dataTransfer.files?.[0]);
                  }}
                  className={`w-full rounded-2xl border-2 border-dashed px-4 py-7 flex flex-col items-center justify-center gap-2 text-center transition cursor-pointer ${
                    isDragging
                      ? 'border-violet-500 bg-violet-50'
                      : 'border-violet-200 bg-[#F7F5FF] hover:bg-violet-50/70'
                  }`}
                >
                  <Upload className="w-6 h-6 text-violet-600" />
                  <span className="text-sm font-bold text-slate-900">
                    Tap to choose a PDF or drop it here
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Upload a PDF, max 10 MB
                  </span>
                </button>
              ) : (
                <div className="rounded-2xl border border-violet-200 bg-[#F7F5FF] p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex items-start gap-2.5">
                      <FileText className="w-5 h-5 text-violet-600 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-bold text-slate-900 break-all">
                          {displayPdfName}
                        </p>
                        <p className="text-[11px] text-slate-600">
                          {selectedPdfFile
                            ? formatFileSize(selectedPdfFile.size)
                            : 'Uploaded PDF'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={saving || sourceLocked}
                      onClick={handleRemovePdf}
                      className="min-h-[44px] px-3 rounded-xl border border-rose-200 bg-white text-rose-700 text-xs font-bold hover:bg-rose-50 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  </div>

                  {uploadProgress > 0 && uploadProgress < 100 && (
                    <div className="space-y-1">
                      <div className="h-2 w-full rounded-full bg-violet-100 overflow-hidden">
                        <div
                          className="h-full bg-violet-600 transition-all duration-150"
                          style={{ width: `${uploadProgress}%` }}
                        />
                      </div>
                      <p className="text-[11px] font-semibold text-violet-700 text-right">
                        Uploading {uploadProgress}%
                      </p>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={saving || sourceLocked}
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[44px] px-3 rounded-xl border border-violet-200 bg-white text-violet-700 text-xs font-semibold hover:bg-violet-50 cursor-pointer"
                    >
                      Replace PDF
                    </button>
                    {!selectedPdfFile && existingPdfPath && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handlePreviewExistingPdf()}
                        className="min-h-[44px] px-3 rounded-xl border border-violet-200 bg-white text-slate-700 text-xs font-semibold hover:bg-violet-50 cursor-pointer"
                      >
                        View current PDF
                      </button>
                    )}
                  </div>
                </div>
              )}

              <p className="text-[11px] text-slate-500">Upload a PDF, max 10 MB</p>
            </div>
          )}

          {activeTab === 'link' && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-800">
                Paste link
              </label>
              <input
                type="url"
                disabled={saving || sourceLocked}
                value={testUrl}
                onChange={(e) => {
                  setTestUrl(e.target.value);
                  setFormError(null);
                }}
                placeholder="https://..."
                className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 py-2 text-sm text-slate-900 bg-white"
              />
              <p className="text-[11px] text-slate-500">
                Students will see this link at test time
              </p>
            </div>
          )}

          {formError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-bold text-rose-700"
            >
              {formError}
            </div>
          )}
        </div>

        {/* Optional fields */}
        <div className="space-y-3 pt-2 border-t border-violet-100">
          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-700">
              Preparation / Material Link (optional)
            </label>
            <input
              type="url"
              disabled={saving || sourceLocked}
              value={materialUrl}
              onChange={(e) => {
                setMaterialUrl(e.target.value);
                setFormError(null);
              }}
              placeholder="https://..."
              className="w-full min-h-[44px] rounded-xl border border-violet-200 px-3 py-2 text-sm text-slate-900 bg-white"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-700">
              Instructions for Students (optional)
            </label>
            <textarea
              rows={3}
              disabled={saving || sourceLocked}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Time limit, submission instructions, permitted tools…"
              className="w-full rounded-xl border border-violet-200 px-3 py-2 text-sm text-slate-900 bg-white"
            />
          </div>
        </div>
      </PortalModal>

      <ConfirmModal
        open={Boolean(confirmReplaceAction)}
        title={confirmReplaceAction?.title || 'Replace live PDF?'}
        description={
          confirmReplaceAction?.description ||
          'This test is live for students. Continue?'
        }
        confirmLabel={confirmReplaceAction?.confirmLabel || 'Confirm'}
        danger
        onConfirm={() => {
          confirmReplaceAction?.action();
        }}
        onClose={() => setConfirmReplaceAction(null)}
      />
    </>
  );
};

export default TestSetupModal;
