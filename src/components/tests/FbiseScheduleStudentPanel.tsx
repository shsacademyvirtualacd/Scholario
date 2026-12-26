import { importedExamBounds, importedExamLinkSeconds, isImportedExamOpen } from '../../lib/importedExamWindow';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Calendar,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Loader2,
  Play,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import PortalModal from '../common/PortalModal';
import { getPKTTodayString, isValidOptionalUrl } from '../../lib/testSessionService';
import {
  FBISE_GRADE_CHIP_STYLE,
  FBISE_PHASE_CHIP_STYLE,
  FBISE_PHASE_LABELS,
  FBISE_SESSION_CHIP_STYLE,
  FBISE_STREAM_CHIP_STYLE,
  extractPdfFilenameFromPath,
  formatRelativeCountdownPKT,
  formatScheduleDateChip,
  formatScheduleTimeRangePKT,
  formatStreamLabel,
  getFbiseEntryCountdownPKT,
  getNormalizedEntryPhase,
  getTestPaperSignedUrl,
  listFbiseEntriesForStudent,
  normalizeFbiseGrade,
  resolveStudentNormalizedStream,
  sortScheduleEntriesAscending,
  type FbisePhase,
  type FbiseScheduleEntry,
} from '../../lib/fbiseScheduleImportService';

interface FbiseScheduleStudentPanelProps {
  studentBoardId?: string | null;
  studentGrade?: string | null;
  studentStream?: string | null;
  studentSubjects?: string[] | null;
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
  studentSubjects,
  onOpenLinkedTest,
}) => {
  const [entries, setEntries] = useState<FbiseScheduleEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [phaseFilter, setPhaseFilter] = useState<'all' | FbisePhase>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pdfActionId, setPdfActionId] = useState<string | null>(null);
  const [previewPdf, setPreviewPdf] = useState<{ title: string; url: string; fileName: string; entryId: string; expiresAt: number } | null>(null);

  const normalizedGrade = normalizeFbiseGrade(studentGrade);
  const gradeLabel = normalizedGrade ? `Grade ${normalizedGrade}` : 'your grade';
  const effectiveStream = useMemo(
    () => resolveStudentNormalizedStream(studentStream, studentSubjects),
    [studentStream, studentSubjects]
  );

  const loadSchedule = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await listFbiseEntriesForStudent({
        boardId: studentBoardId,
        grade: studentGrade,
        stream: effectiveStream,
        subjects: studentSubjects,
      });
      setEntries(rows);
    } catch (err: any) {
      setError(err?.message || 'Could not load your test schedule.');
    } finally {
      setLoading(false);
    }
  }, [studentBoardId, studentGrade, effectiveStream, studentSubjects]);

  useEffect(() => {
    void loadSchedule();
  }, [loadSchedule]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (previewPdf && (nowMs >= previewPdf.expiresAt || !isImportedExamOpen(entries.find(e => e.id === previewPdf.entryId), nowMs))) setPreviewPdf(null);
  }, [previewPdf, entries, nowMs]);

  const handleOpenPdf = async (entry: FbiseScheduleEntry, mode: 'view' | 'download') => {
    if (!entry.paper_file_path) return;
    const expiresIn = importedExamLinkSeconds(entry);
    if (!expiresIn) { toast.error('The scheduled test is not open.'); return; }

    const actionKey = `${entry.id}:${mode}`;
    setPdfActionId(actionKey);
    try {
      const fileName = extractPdfFilenameFromPath(entry.paper_file_path);
      const signedUrl = await getTestPaperSignedUrl(entry.paper_file_path, {
        expiresIn,
        download: mode === 'download' ? fileName : false,
      });
      if (!isImportedExamOpen(entry)) { toast.error('The scheduled test has closed.'); return; }
      if (mode === 'view') {
        setPreviewPdf({
          title: `${entry.subject} — Test Paper`,
          url: signedUrl,
          fileName,
          entryId: entry.id,
          expiresAt: Math.min(Date.now()+expiresIn*1000, importedExamBounds(entry)!.end),
        });
      } else {
        const a = document.createElement('a');
        a.href = signedUrl;
        a.download = fileName;
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (err: any) {
      toast.error(err?.message || 'Could not open PDF right now.');
    } finally {
      setPdfActionId(null);
    }
  };

  const filtered = useMemo(() => {
    const sorted = sortScheduleEntriesAscending(entries);
    if (phaseFilter === 'all') return sorted;
    return sorted.filter((e) => getNormalizedEntryPhase(e) === phaseFilter);
  }, [entries, phaseFilter]);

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
            {effectiveStream && effectiveStream !== 'general' ? ` · ${formatStreamLabel(effectiveStream)}` : ''}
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
        <div className="rounded-2xl bg-white border border-dashed border-violet-200 p-8 text-center space-y-2">
          <Calendar className="w-8 h-8 text-violet-400 mx-auto" />
          <p className="text-base font-bold text-slate-900">
            No tests scheduled for {gradeLabel} yet.
          </p>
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
                    const isPublishedLive = isImportedExamOpen(entry, nowMs);
                    const relativeCountdown = cd.isPast || entry.status === 'closed' || entry.setup_status === 'completed' ? 'Completed' : cd.isLive && !isPublishedLive ? 'Awaiting publication' : isPublishedLive ? 'Live Now' : formatRelativeCountdownPKT({...entry,status:'published'}, nowMs);
                    const isToday = entry.test_date === todayPKT;
                    const isPast =
                      entry.status === 'closed' || (cd.isPast && !isPublishedLive) || isPastGroup;
                    const normalizedPhase = getNormalizedEntryPhase(entry);
                    const phaseStyle =
                      FBISE_PHASE_CHIP_STYLE[normalizedPhase] || FBISE_PHASE_CHIP_STYLE.custom;

                    const hasMaterial = Boolean(
                      isPublishedLive && entry.material_url && isValidOptionalUrl(entry.material_url)
                    );
                    const hasLivePdf = Boolean(isPublishedLive && entry.paper_file_path);
                    const hasLiveLinkedTest = Boolean(
                      isPublishedLive && entry.linked_test_id && onOpenLinkedTest
                    );
                    const hasLiveLink = Boolean(
                      isPublishedLive &&
                        !entry.linked_test_id &&
                        !entry.paper_file_path &&
                        entry.test_url &&
                        isValidOptionalUrl(entry.test_url)
                    );

                    return (
                      <article
                        key={entry.id}
                        className={`rounded-2xl bg-white border p-4 space-y-3 transition ${
                          isPublishedLive
                            ? 'border-emerald-400 ring-2 ring-emerald-100 shadow-sm'
                            : isToday
                            ? 'border-violet-400 ring-2 ring-violet-100 shadow-sm'
                            : !isPast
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
                              isPublishedLive
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : isToday
                                ? 'bg-violet-50 text-violet-700 border-violet-200'
                                : isPast
                                ? 'bg-slate-100 text-slate-600 border-slate-200'
                                : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            }`}
                          >
                            {isPublishedLive ? 'Live' : relativeCountdown}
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

                        {isPublishedLive && entry.instructions && (
                          <p className="text-xs text-slate-700 bg-emerald-50/70 rounded-xl px-3 py-2 border border-emerald-200 leading-relaxed">
                            <span className="font-semibold text-slate-900">Instructions: </span>
                            {entry.instructions}
                          </p>
                        )}

                        {isPast && entry.result_summary && (
                          <p className="text-xs text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2 border border-emerald-200">
                            <span className="font-semibold">Result: </span>
                            {entry.result_summary}
                          </p>
                        )}

                        {/* Actions (44px tap targets) — test paper & PDF only visible after Publish Live */}
                        {(hasLiveLinkedTest || hasLiveLink || hasLivePdf || hasMaterial) && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {hasLiveLinkedTest && (
                              <button
                                type="button"
                                onClick={() => { if (isImportedExamOpen(entry)) onOpenLinkedTest!(entry.linked_test_id!); else toast.error('The scheduled test is not open.'); }}
                                className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 cursor-pointer"
                              >
                                <Play className="w-4 h-4" />
                                Start Test
                              </button>
                            )}
                            {hasLivePdf && (
                              <>
                                <button
                                  type="button"
                                  disabled={pdfActionId === `${entry.id}:view`}
                                  onClick={() => void handleOpenPdf(entry, 'view')}
                                  className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                                >
                                  {pdfActionId === `${entry.id}:view` ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <Eye className="w-4 h-4" />
                                  )}
                                  View
                                </button>
                                <button
                                  type="button"
                                  disabled={pdfActionId === `${entry.id}:download`}
                                  onClick={() => void handleOpenPdf(entry, 'download')}
                                  className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-white text-emerald-700 border border-emerald-200 text-xs font-bold hover:bg-emerald-50 disabled:opacity-60 cursor-pointer"
                                >
                                  {pdfActionId === `${entry.id}:download` ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <Download className="w-4 h-4" />
                                  )}
                                  Download
                                </button>
                              </>
                            )}
                            {hasLiveLink && (
                              <a
                                href={entry.test_url!}
                                onClick={e=>{if(!isImportedExamOpen(entry)){e.preventDefault();toast.error('The scheduled test is not open.');}}}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                              >
                                <ExternalLink className="w-4 h-4" />
                                Start Test
                              </a>
                            )}
                            {hasMaterial && (
                              <a
                                href={entry.material_url!}
                                onClick={e=>{if(!isImportedExamOpen(entry)){e.preventDefault();toast.error('The scheduled test is not open.');}}}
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

      {/* Signed PDF Preview Modal */}
      <PortalModal
        open={Boolean(previewPdf)}
        onClose={() => setPreviewPdf(null)}
        title={previewPdf?.title || 'Test Paper'}
        subtitle="Link expires in 1 hour"
        maxWidthClass="sm:max-w-4xl"
        bodyClassName="p-0 flex-1 min-h-[60vh] bg-slate-100"
        footer={
          previewPdf ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <a
                href={previewPdf.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl border border-violet-200 bg-white text-violet-700 text-xs font-bold hover:bg-violet-50"
              >
                <ExternalLink className="w-4 h-4" />
                Open in tab
              </a>
              <a
                href={previewPdf.url}
                download={previewPdf.fileName}
                rel="noopener noreferrer"
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-700"
              >
                <Download className="w-4 h-4" />
                Download
              </a>
            </div>
          ) : undefined
        }
      >
        {previewPdf && (
          <iframe
            src={previewPdf.url}
            title={previewPdf.title}
            className="w-full h-[70vh] border-0 bg-white"
          />
        )}
      </PortalModal>
    </div>
  );
};

export default FbiseScheduleStudentPanel;
