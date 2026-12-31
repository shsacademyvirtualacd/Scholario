/**
 * ConcurrentLiveLinkEditor.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Teacher Live Class Meeting Link Editor.
 *
 * Requirements (BUG 3):
 * 1. If a teacher has 2+ classes at the same time, the dashboard must show ONE
 *    SEPARATE CARD PER CLASS, each with its own link input and Save button.
 * 2. Every save must include session_id (slot.id + sessionDate) and offeringId so
 *    one link never overwrites another.
 * 3. Add loading and error states on every save, with clear success/failure feedback.
 * 4. Students in each class only see their own class's link.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useEffect } from 'react';
import {
  Link as LinkIcon,
  Check,
  ExternalLink,
  Trash2,
  AlertCircle,
  Loader2,
  Clock,
  Layers,
} from 'lucide-react';
import {
  getSessionLinksForSlots,
  upsertSessionLink,
  deleteSessionLink,
} from '../../lib/db';
import { normalizeMeetingUrl, reconcileMeetingLinkDrafts, type MeetingLinkDrafts } from '../../lib/meetingLinkValidation';
import { getSlotSubject, formatTime12h } from '../../lib/scheduleUtils';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import { toast } from 'sonner';
import type { ClassSlot } from '../../types';

interface ConcurrentLiveLinkEditorProps {
  slots: ClassSlot[]; // One or more class slots in this time block
  sessionDate: string; // YYYY-MM-DD in PKT
  teacherId?: string;
  onLinkUpdated?: (linksMap: Record<string, string | null>) => void;
  compact?: boolean;
}

// A draft and every in-flight UI update belong to one exact dated slot set.
export const ConcurrentLiveLinkEditor: React.FC<ConcurrentLiveLinkEditorProps> = props => (
  <OccurrenceLinkEditor key={JSON.stringify([props.teacherId, props.sessionDate, props.slots.map(slot => [slot.id, slot.offering_id]).sort()])} {...props} />
);

const OccurrenceLinkEditor: React.FC<ConcurrentLiveLinkEditorProps> = ({
  slots,
  sessionDate,
  teacherId,
  onLinkUpdated,
  compact = false,
}) => {
  const [linksMap, setLinksMap] = useState<Record<string, string | null>>({});
  const linksMapRef = React.useRef<Record<string, string | null>>({});
  const [drafts, setDrafts] = useState<MeetingLinkDrafts>({ inputs: {}, conflicts: {} });
  const { inputs, conflicts } = drafts;
  const [savingSlotId, setSavingSlotId] = useState<string | null>(null);
  const [errorSlotMap, setErrorSlotMap] = useState<Record<string, string | null>>({});
  const [successSlotMap, setSuccessSlotMap] = useState<Record<string, string | null>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [readError, setReadError] = useState(false);
  const readSequence = React.useRef(0);
  const active = React.useRef(true);
  const saving = React.useRef(false);

  const slotIds = slots.map((s) => s.id);
  const isConcurrent = slots.length > 1;

  // Load existing session links for all slots on this date
  const fetchLinks = async () => {
    if (slotIds.length === 0 || !sessionDate) {
      setIsLoading(false);
      return;
    }
    if (saving.current) return;
    const seq = ++readSequence.current;
    try {
      const records = await getSessionLinksForSlots(slotIds, sessionDate);
      if (!active.current || seq !== readSequence.current) return;
      setReadError(false);
      const newMap: Record<string, string | null> = {};

      slotIds.forEach((id) => {
        const row = records[id];
        const slot = slots.find(item => item.id === id);
        const conflict = row?.offering_id && row.offering_id !== slot?.offering_id;
        const url = !conflict ? normalizeMeetingUrl(row?.link_url) : null;
        if (conflict || (row?.link_url && !url)) setErrorSlotMap(previous => ({...previous,[id]:'The saved link no longer matches this class. Verify and save the correct link.'}));
        newMap[id] = url;
      });

      const prevLinks = linksMapRef.current;
      linksMapRef.current = newMap;
      setLinksMap(newMap);
      setDrafts(previous => reconcileMeetingLinkDrafts(previous, prevLinks, newMap));

      onLinkUpdated?.(newMap);
    } catch (err) {
      if (active.current && seq === readSequence.current) {
        console.warn('[ConcurrentLiveLinkEditor] error fetching session links:', err);
        setReadError(true);
      }
    } finally {
      if (active.current && seq === readSequence.current) setIsLoading(false);
    }
  };

  useEffect(() => {
    active.current = true;
    setIsLoading(true);
    void fetchLinks();
    return () => { active.current = false; ++readSequence.current; };
  }, [slotIds.join(','), sessionDate]);

  // Realtime updates if link is created or updated
  useRealtimeTable({
    table: 'class_session_links',
    debounceMs: 500,
    onAny: fetchLinks,
  });

  // Handle saving an individual class's link
  const handleSaveSlotLink = async (slot: ClassSlot) => {
    if (saving.current || readError || conflicts[slot.id]) return;
    saving.current = true;
    ++readSequence.current;
    const rawInput = inputs[slot.id] || '';
    const trimmed = rawInput.trim();

    setErrorSlotMap((prev) => ({ ...prev, [slot.id]: null }));
    setSuccessSlotMap((prev) => ({ ...prev, [slot.id]: null }));
    setSavingSlotId(slot.id);

    const subj = getSlotSubject(slot);

    try {
      if (trimmed) {
        // Validate basic URL protocol if typed without https://
        const finalUrl = normalizeMeetingUrl(trimmed);
        if (!finalUrl) throw new Error('Enter a valid meeting link.');

        // Save includes session_id (slot.id + sessionDate) and offering_id
        const saved = await upsertSessionLink(
          slot.id,
          sessionDate,
          finalUrl,
          slot.offering_id,
          teacherId,
          {
            updatedBy: teacherId,
            updatedByRole: 'teacher',
          }
        );

        if (!active.current) return;
        linksMapRef.current = {...linksMapRef.current,[slot.id]:saved.link_url};
        setLinksMap((prev) => ({ ...prev, [slot.id]: saved.link_url }));
        setDrafts(prev => ({ inputs: { ...prev.inputs, [slot.id]: finalUrl }, conflicts: { ...prev.conflicts, [slot.id]: false } }));
        setSuccessSlotMap((prev) => ({ ...prev, [slot.id]: 'Link active' }));
        toast.success(`Live link saved for ${subj}`);
        onLinkUpdated?.({ ...linksMap, [slot.id]: finalUrl });
      } else {
        // If empty input submitted, remove link
        await deleteSessionLink(slot.id, sessionDate);
        if (!active.current) return;
        linksMapRef.current = {...linksMapRef.current,[slot.id]:null};
        setLinksMap((prev) => ({ ...prev, [slot.id]: null }));
        setDrafts(prev => ({ inputs: { ...prev.inputs, [slot.id]: '' }, conflicts: { ...prev.conflicts, [slot.id]: false } }));
        setSuccessSlotMap((prev) => ({ ...prev, [slot.id]: 'Link removed' }));
        toast.info(`Live link removed for ${subj}`);
        onLinkUpdated?.({ ...linksMap, [slot.id]: null });
      }
    } catch (err: any) {
      console.error('[ConcurrentLiveLinkEditor] failed to save slot link:', err);
      const errMsg = err?.message || 'Failed to save meeting link. Please try again.';
      setErrorSlotMap((prev) => ({ ...prev, [slot.id]: errMsg }));
      toast.error(`Error saving ${subj}: ${errMsg}`);
    } finally {
      saving.current = false;
      if (active.current) {setSavingSlotId(null); void fetchLinks();}
    }
  };

  // Handle removing a link for a slot
  const handleRemoveSlotLink = async (slot: ClassSlot) => {
    if (saving.current || readError || conflicts[slot.id]) return;
    saving.current = true;
    ++readSequence.current;
    setSavingSlotId(slot.id);
    setErrorSlotMap((prev) => ({ ...prev, [slot.id]: null }));
    const subj = getSlotSubject(slot);
    try {
      await deleteSessionLink(slot.id, sessionDate);
      if (!active.current) return;
      linksMapRef.current = {...linksMapRef.current,[slot.id]:null};
      setLinksMap((prev) => ({ ...prev, [slot.id]: null }));
      setDrafts(prev => ({ inputs: { ...prev.inputs, [slot.id]: '' }, conflicts: { ...prev.conflicts, [slot.id]: false } }));
      toast.info(`Link removed for ${subj}`);
      onLinkUpdated?.({ ...linksMap, [slot.id]: null });
    } catch (err: any) {
      toast.error(`Failed to remove link for ${subj}`);
    } finally {
      saving.current = false;
      if (active.current) {setSavingSlotId(null); void fetchLinks();}
    }
  };

  if (isLoading) {
    return (
      <div className="w-full h-12 bg-gray-100 dark:bg-neutral-800 rounded-xl animate-pulse mt-2" />
    );
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Render: If 2+ classes run at the same time, show ONE SEPARATE CARD PER CLASS!
  // ───────────────────────────────────────────────────────────────────────────
  return (
    <div className="w-full mt-2.5 space-y-3">
      {readError && (
        <div role="alert" className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
          Meeting links could not be checked. <button type="button" className="underline font-bold" onClick={() => void fetchLinks()}>Retry</button>
        </div>
      )}
      {/* Informational Banner for Simultaneous Classes */}
      {isConcurrent && (
        <div className="flex items-center justify-between gap-2 p-3 bg-violet-50 border border-violet-200 rounded-xl text-violet-950">
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-lg bg-violet-200 text-violet-800 shrink-0">
              <Layers size={14} />
            </span>
            <div>
              <p className="text-xs font-extrabold">
                {slots.length} Simultaneous Classes at {formatTime12h(slots[0]?.start_time)}
              </p>
              <p className="text-[11px] text-violet-700">
                Each class has its own independent meeting link. Enter and save each link below.
              </p>
            </div>
          </div>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-violet-200 text-violet-900 shrink-0">
            {Object.values(linksMap).filter(Boolean).length} of {slots.length} Ready
          </span>
        </div>
      )}

      {/* Grid of Separate Cards - One per class */}
      <div className={`grid gap-3 w-full ${isConcurrent && !compact ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
        {slots.map((slot) => {
          const subj = getSlotSubject(slot);
          const gr = slot.offering?.grade || (slot.offering as any)?.class?.grade || '';
          const rawBoard = String(
            slot.offering?.board ||
            (slot.offering as any)?.class?.board?.name ||
            (slot.offering as any)?.board_name ||
            ''
          ).trim();
          const lowerBoard = rawBoard.toLowerCase();
          const boardName = lowerBoard.includes('punjab')
            ? 'Punjab'
            : lowerBoard.includes('federal') || lowerBoard.includes('fbise')
            ? 'Federal'
            : lowerBoard.includes('sindh')
            ? 'Sindh'
            : lowerBoard.includes('kpk')
            ? 'KPK'
            : lowerBoard.includes('balochistan') || lowerBoard.includes('quetta')
            ? 'Balochistan'
            : lowerBoard.includes('olevel') || lowerBoard.includes('o level')
            ? 'O Levels'
            : lowerBoard.includes('alevel') || lowerBoard.includes('a level')
            ? 'A Levels'
            : lowerBoard.includes('ielts')
            ? 'IELTS'
            : rawBoard || '';

          const currentLink = linksMap[slot.id] || null;
          const isSlotSaving = savingSlotId === slot.id;
          const slotError = errorSlotMap[slot.id];
          const slotSuccess = successSlotMap[slot.id];
          const inputValue = inputs[slot.id] ?? '';

          return (
            <div
              key={slot.id}
              id={`live-link-editor-${slot.id}`}
              className={`p-3.5 rounded-xl border transition-all flex flex-col justify-between shadow-xs ${
                currentLink
                  ? 'status-pill-success !bg-opacity-20 border-emerald-400 dark:border-emerald-700/80'
                  : 'teacher-card'
              }`}
            >
              {/* Card Header: Subject, Grade, Board, Timing */}
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-black text-[var(--teacher-text)] truncate">
                        {subj}
                      </span>
                      {gr && (
                        <span className="text-[10px] font-bold px-1.5 py-0.2 status-pill-neutral rounded">
                          Gr. {gr}
                        </span>
                      )}
                      {boardName && (
                        <span className="text-[10px] font-extrabold px-1.5 py-0.2 status-pill-warning rounded">
                          {boardName}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--teacher-muted)] mt-0.5">
                      <Clock size={11} />
                      <span>{formatTime12h(slot.start_time)} – {formatTime12h(slot.end_time)}</span>
                    </div>
                  </div>

                  {/* Status Indicator: Warning when no link, Success when link added */}
                  <div className="shrink-0">
                    {currentLink ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-extrabold status-pill-success px-2 py-0.5 rounded-md">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-ping inline-block" />
                        Link added
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold status-pill-warning px-2 py-0.5 rounded-md">
                        No Link Added
                      </span>
                    )}
                  </div>
                </div>

                {/* Active Link Preview if posted */}
                {currentLink && (
                  <div className="mt-2.5 p-2 bg-white/80 dark:bg-zinc-800/80 rounded-lg border border-[var(--teacher-card-border)] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 truncate min-w-0 flex-1">
                      <LinkIcon size={12} className="text-emerald-600 shrink-0" />
                      <a
                        href={currentLink.startsWith('http') ? currentLink : `https://${currentLink}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline truncate"
                        title={currentLink}
                      >
                        {currentLink}
                      </a>
                      <ExternalLink size={10} className="text-[var(--teacher-muted)] shrink-0" />
                    </div>
                    <button
                      onClick={() => handleRemoveSlotLink(slot)}
                      disabled={savingSlotId !== null || readError || Boolean(conflicts[slot.id])}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg transition-colors cursor-pointer shrink-0"
                      title={`Remove link for ${subj}`}
                      aria-label={`Remove link for ${subj}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                )}
              </div>

              {/* Input Form & Independent Save Button (48px input, gold button) */}
              <div className="mt-2.5 pt-2.5 border-t border-[var(--teacher-card-border)]">
                <label className="block text-[10px] font-bold text-[var(--teacher-text)] mb-1">
                  {currentLink ? 'Update Meeting Link' : 'Meeting Link (Zoom / Meet / Teams)'}
                </label>
                <div className="flex flex-col min-[400px]:flex-row min-[400px]:items-center gap-2">
                  <input
                    type="text"
                    placeholder={`Paste link for ${subj}...`}
                    value={inputValue}
                    disabled={isSlotSaving}
                    onChange={(e) => {
                      const value = e.target.value;
                      setDrafts(prev => ({
                        inputs: { ...prev.inputs, [slot.id]: value },
                        conflicts: { ...prev.conflicts, [slot.id]: Boolean(prev.conflicts[slot.id] && value !== (linksMapRef.current[slot.id] || '')) },
                      }));
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && handleSaveSlotLink(slot)}
                    className="flex-1 h-12 text-xs sm:text-sm px-3 bg-white border border-violet-200 rounded-xl focus:outline-none focus:border-violet-600 focus:ring-2 focus:ring-violet-500/20 text-[#1E1B2E] placeholder:text-slate-400 font-medium"
                  />
                  <button
                    onClick={() => handleSaveSlotLink(slot)}
                    disabled={savingSlotId !== null || readError || Boolean(conflicts[slot.id])}
                    className="w-full min-[400px]:w-auto h-12 px-4 bg-violet-600 hover:bg-violet-700 active:scale-[0.98] text-white text-xs font-black rounded-xl transition-all shadow-xs cursor-pointer interactive disabled:opacity-50 shrink-0 flex items-center justify-center gap-1.5"
                    title={`Save link for ${subj}`}
                  >
                    {isSlotSaving ? (
                      <>
                        <Loader2 size={13} className="animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <>
                        <Check size={13} strokeWidth={3} />
                        <span>Save Link</span>
                      </>
                    )}
                  </button>
                </div>

                {conflicts[slot.id] && (
                  <div role="alert" className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
                    <p>The saved link changed while you were editing. Your draft is preserved. Choose which to use before saving.</p>
                    <div className="mt-2 flex flex-wrap gap-3">
                      <button type="button" className="font-bold underline" onClick={() => setDrafts(prev => ({
                        inputs: { ...prev.inputs, [slot.id]: linksMapRef.current[slot.id] || '' },
                        conflicts: { ...prev.conflicts, [slot.id]: false },
                      }))}>Use saved link</button>
                      <button type="button" className="font-bold underline" onClick={() => setDrafts(prev => ({
                        ...prev, conflicts: { ...prev.conflicts, [slot.id]: false },
                      }))}>Keep my draft</button>
                    </div>
                  </div>
                )}

                {/* Inline Error / Success Messages */}
                {slotError && (
                  <p className="flex items-center gap-1 text-[11px] font-bold text-rose-600 dark:text-rose-400 mt-1.5">
                    <AlertCircle size={11} className="shrink-0" />
                    <span>{slotError}</span>
                  </p>
                )}
                {slotSuccess && !slotError && (
                  <p className="flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 mt-1.5">
                    <Check size={11} className="shrink-0" />
                    <span>{slotSuccess}</span>
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default ConcurrentLiveLinkEditor;
