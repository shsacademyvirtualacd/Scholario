import React, { useState, useEffect } from 'react';
import {
  X,
  Video,
  ExternalLink,
  ShieldCheck,
  UserCheck,
  Clock,
  Calendar,
  AlertCircle,
  CheckCircle2,
  Trash2,
  Loader2,
  Bell,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../../features/auth/AuthContext';
import { adminOverrideClassLink, getSessionLink } from '../../../lib/db';
import { matchesDay, meetingURL, sessionDetails } from '../../../lib/classLinks';
import { getSlotSubject, DAYS_OF_WEEK_FULL, formatTime12h, getPKTNow, getClosestDateForDayOfWeek } from '../../../lib/scheduleUtils';
import type { ClassSlot, ClassSessionLink, Teacher } from '../../../types';

interface AdminClassLinkModalProps {
  open: boolean;
  onClose: () => void;
  slot: (ClassSlot & {
    streamName?: string;
    offering?: {
      id?: string;
      class_id?: string;
      stream_id?: string | null;
      subject_name?: string;
      subject?: string;
      board?: string;
      grade?: string;
      teacher_id?: string;
      teacher?: { id?: string; full_name?: string; email?: string };
    };
  }) | null;
  teachers: Teacher[];
  onLinkUpdated?: (result: { sessionLink?: ClassSessionLink; slot?: ClassSlot; linkUrl: string | null }) => void;
}

export const AdminClassLinkModal: React.FC<AdminClassLinkModalProps> = ({
  open,
  onClose,
  slot,
  teachers,
  onLinkUpdated,
}) => {
  const { user } = useAuth();
  const pktnow = getPKTNow();

  const firstDate = getClosestDateForDayOfWeek(slot?.day_of_week ?? 0, pktnow);
  const [sessionDate, setSessionDate] = useState(firstDate);
  const [linkUrl, setLinkUrl] = useState('');
  const [substituteTeacherId, setSubstituteTeacherId] = useState('');
  const [applyScope, setApplyScope] = useState<'session_only' | 'slot_default'>('session_only');
  const [notifyStudents, setNotifyStudents] = useState(true);
  const [existingSessionLink, setExistingSessionLink] = useState<ClassSessionLink | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [loaded, setLoaded] = useState('');
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const dated = applyScope === 'session_only';
  const key = slot?.id + '/' + (dated ? sessionDate : 'default');
  const validDate = !dated || (!!slot && sessionDate >= firstDate && matchesDay(sessionDate,slot.day_of_week));
  const isLoadingSessionLink = loaded !== key;
  const blocked = !validDate || isLoadingSessionLink || isSaving || isRemoving;
  useEffect(() => {
    if (!open || !slot) return;
    let current = true;
    setLoaded('');
    setFailed(false);
    setLinkUrl('');
    setExistingSessionLink(null);
    setSubstituteTeacherId('');
    if (!validDate) return;
    const load = dated ? getSessionLink(slot.id, sessionDate, slot.offering_id) : Promise.resolve(null);
    load.then(row => {
      if (!current) return;
      const details = sessionDetails(slot, sessionDate, row);
      setExistingSessionLink(details.override);
      setLinkUrl(details.link);
      setSubstituteTeacherId(details.teacherId);
      setLoaded(key);
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [open, slot, key, validDate, retry]);

  if (!open || !slot) return null;
  const subject = getSlotSubject(slot);
  const assignedTeacher = slot.offering?.teacher?.full_name || 'Assigned Teacher';
  const effectiveLink = meetingURL(linkUrl);
  const source = existingSessionLink ?? slot;
  const activeAuditRole = source.link_updated_by_role;
  const activeAuditTimestamp = source.link_updated_at || source.created_at;
  const activeSubstituteName = source.substitute_teacher_name;

  const formatTimestamp = (ts?: string | null) => {
    if (!ts) return '';
    try {
      const d = new Date(ts);
      return d.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    } catch {
      return ts;
    }
  };

  const save = async (remove: boolean) => {
    if (blocked || !user || !slot.id) return;
    if (!remove && !effectiveLink) return toast.error('Enter a complete https:// or http:// meeting URL.');
    const substitute = remove ? undefined : teachers.find(t => t.id === substituteTeacherId && t.is_active !== false);
    if (!remove && substituteTeacherId && !substitute) return toast.error('Choose an active teacher.');
    if (remove && !window.confirm(dated ? 'Remove this override and restore the weekly default?' : 'Clear the weekly default? Date-specific links will stay in place.')) return;
    const setBusy = remove ? setIsRemoving : setIsSaving;
    setBusy(true);
    try {
      const result = await adminOverrideClassLink({
        slotId: slot.id, sessionDate: dated ? sessionDate : undefined,
        linkUrl: remove ? '' : effectiveLink!,
        applyToSessionDate: dated, applyToRecurringSlot: !dated,
        offeringId: slot.offering_id || slot.offering?.id,
        adminProfileId: user.id,
        substituteTeacherId: substitute?.id || null, substituteTeacherName: substitute?.full_name || null,
        notifyStudents: notifyStudents && !remove, subjectName: subject,
        slotTimeDisplay: `${DAYS_OF_WEEK_FULL[slot.day_of_week]} · ${formatTime12h(slot.start_time)} – ${formatTime12h(slot.end_time)} PKT`,
        classId: slot.class_id || slot.offering?.class_id,
        streamId: slot.stream_id || slot.offering?.stream_id,
      });
      toast.success(dated ? (remove ? 'Weekly default restored.' : 'Saved for ' + sessionDate + ' only.') : 'Weekly default updated.');
      if (result.notificationFailed) toast.warning('The announcement could not be posted.');
      onLinkUpdated?.({...result, linkUrl: remove ? null : effectiveLink});
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'Could not update the class link.');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div
        className="bg-white rounded-2xl shadow-2xl max-w-xl w-full border border-gray-200 overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-amber-500/10 via-amber-400/5 to-white border-b border-gray-100 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#F4C430] text-[#111111] flex items-center justify-center shadow-xs">
              <Video size={20} className="stroke-[2.5]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-black text-[#111111] tracking-tight">
                  Class Link &amp; Teacher Substitution
                </h3>
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 uppercase tracking-wider flex items-center gap-1">
                  <ShieldCheck size={11} /> Admin Access
                </span>
              </div>
              <p className="text-xs text-gray-500 mt-0.5">
                Add, override or substitute teacher link on behalf of staff.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content Body */}
        <form onSubmit={e => {e.preventDefault(); void save(false);}} className="p-6 overflow-y-auto space-y-5">
          {/* Update Scope */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-gray-900 block">
              Application Scope
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label
                className={`p-2.5 border rounded-xl flex items-start gap-2 cursor-pointer transition-all ${
                  applyScope === 'session_only'
                    ? 'border-amber-500 bg-amber-50/60 text-amber-950 font-bold'
                    : 'border-gray-200 bg-white text-gray-700 font-medium hover:bg-gray-50'
                }`}
              >
                <input
                  type="radio"
                  name="applyScope" disabled={isSaving || isRemoving}
                  value="session_only"
                  checked={applyScope === 'session_only'}
                  onChange={() => setApplyScope('session_only')}
                  className="mt-0.5 text-amber-600 focus:ring-amber-500"
                />
                <div className="text-[11px] leading-tight">
                  <span className="block font-black">This Session Only</span>
                  <span className="text-[10px] text-gray-500 mt-0.5 block">
                    Only for {sessionDate}
                  </span>
                </div>
              </label>

              <label
                className={`p-2.5 border rounded-xl flex items-start gap-2 cursor-pointer transition-all ${
                  applyScope === 'slot_default'
                    ? 'border-amber-500 bg-amber-50/60 text-amber-950 font-bold'
                    : 'border-gray-200 bg-white text-gray-700 font-medium hover:bg-gray-50'
                }`}
              >
                <input
                  type="radio"
                  name="applyScope" disabled={isSaving || isRemoving}
                  value="slot_default"
                  checked={applyScope === 'slot_default'}
                  onChange={() => setApplyScope('slot_default')}
                  className="mt-0.5 text-amber-600 focus:ring-amber-500"
                />
                <div className="text-[11px] leading-tight">
                  <span className="block font-black">Recurring Default</span>
                  <span className="text-[10px] text-gray-500 mt-0.5 block">
                    Slot default for all weeks
                  </span>
                </div>
              </label>
            </div>
          </div>

          {/* Class & Teacher Details Card */}
          <div className="p-3.5 bg-gray-50 border border-gray-200/80 rounded-xl space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-xs font-black text-[#111111] uppercase tracking-wide block">
                  {subject}
                </span>
                <span className="text-[11px] font-bold text-gray-600 block mt-0.5">
                  Assigned Teacher: <strong className="text-gray-900">{assignedTeacher}</strong>
                </span>
              </div>
              <div className="text-right">
                <span className="text-[11px] font-bold text-gray-700 bg-white border border-gray-200 px-2 py-0.5 rounded-md inline-block">
                  {formatTime12h(slot.start_time)} – {formatTime12h(slot.end_time)}
                </span>
                {slot.streamName && (
                  <span className="text-[10px] font-extrabold text-purple-700 block mt-1">
                    Stream: {slot.streamName}
                  </span>
                )}
              </div>
            </div>

            {/* Audit Trail Banner */}
            <div className="pt-2 border-t border-gray-200/60 flex items-center justify-between text-[11px]">
              <div className="flex items-center gap-1.5 text-gray-600">
                <Clock size={12} className="text-gray-400 shrink-0" />
                {activeAuditRole === 'admin' ? (
                  <span>
                    <strong className="text-amber-700 font-extrabold">Admin Override:</strong>{' '}
                    Updated {activeAuditTimestamp ? formatTimestamp(activeAuditTimestamp) : 'recently'}
                    {activeSubstituteName && ` • Substitute: ${activeSubstituteName}`}
                  </span>
                ) : activeAuditRole === 'teacher' ? (
                  <span>
                    <strong className="text-blue-700 font-bold">Teacher Set:</strong>{' '}
                    Updated {activeAuditTimestamp ? formatTimestamp(activeAuditTimestamp) : 'recently'}
                  </span>
                ) : slot.room_or_link ? (
                  <span>
                    <strong className="text-gray-700 font-bold">Default Slot Link:</strong> Set in schedule
                  </span>
                ) : (
                  <span className="text-amber-800 font-semibold flex items-center gap-1">
                    <AlertCircle size={12} className="text-amber-600" />
                    No live link currently set for this class
                  </span>
                )}
              </div>

              {effectiveLink && (
                <a
                  href={effectiveLink.startsWith('http') ? effectiveLink : `https://${effectiveLink}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-800 hover:underline"
                >
                  <span>Test Link</span>
                  <ExternalLink size={11} />
                </a>
              )}
            </div>
          </div>

          {/* Session Date Target */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-gray-900 flex items-center gap-1.5">
                <Calendar size={13} className="text-gray-500" />
                <span>Session Date (Target Instance)</span>
              </label>
              {sessionDate === pktnow.dateString && (
                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                  Today's Session
                </span>
              )}
            </div>
            <input
              type="date" min={firstDate} step={7} disabled={!dated || isSaving || isRemoving}
              value={sessionDate}
              onChange={(e) => setSessionDate(e.target.value)}
              className="w-full text-xs font-medium px-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 bg-white"
            />
          </div>

          {!validDate && <p role="alert">Choose a current or upcoming {DAYS_OF_WEEK_FULL[slot.day_of_week]} in Pakistan time.</p>}
          {failed && <button type="button" className="text-red-700 underline" onClick={()=>setRetry(v=>v+1)}>Could not load this link. Retry</button>}
          {/* Meeting Link URL Input */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-gray-900 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Video size={13} className="text-gray-500" />
                <span>Meeting Link URL (Zoom / Google Meet / Teams)</span>
              </span>
              {validDate && !failed && isLoadingSessionLink && (
                <span className="text-[11px] text-gray-400 flex items-center gap-1">
                  <Loader2 size={11} className="animate-spin" /> Loading...
                </span>
              )}
            </label>
            <div className="relative">
              <input
                type="text"
                placeholder="https://meet.google.com/xyz-abc or https://zoom.us/j/..."
                value={linkUrl} disabled={blocked}
                onChange={(e) => setLinkUrl(e.target.value)}
                className="w-full text-xs font-medium pl-3 pr-20 py-2.5 border border-gray-300 rounded-xl focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 bg-white shadow-2xs"
                autoFocus
              />
              {linkUrl && (
                <button
                  type="button"
                  onClick={() => setLinkUrl('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-1 text-[11px] font-bold"
                >
                  Clear
                </button>
              )}
            </div>
            <p className="text-[11px] text-gray-500">
              Students can join from 10 minutes before the scheduled start until class ends. A date-specific link takes priority over the weekly default.
            </p>
          </div>

          {/* Substitute Teacher Selector */}
          <div className="space-y-1.5 p-3.5 bg-amber-50/60 border border-amber-200/80 rounded-xl">
            <label className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
              <UserCheck size={13} className="text-amber-700" />
              <span>Substitute Teacher (Optional)</span>
            </label>
            <select
              value={substituteTeacherId} disabled={blocked}
              onChange={(e) => setSubstituteTeacherId(e.target.value)}
              className="w-full text-xs font-semibold px-3 py-2 border border-amber-300 rounded-xl bg-white focus:outline-none focus:border-amber-500 text-gray-800"
            >
              <option value="">No substitute — keep assigned teacher ({assignedTeacher})</option>
              {teachers.filter(t => t.is_active !== false).map((t) => (
                <option key={t.id} value={t.id}>
                  Substitute: {t.full_name} ({t.email})
                </option>
              ))}
            </select>
            {substituteTeacherId && (
              <p className="text-[11px] text-amber-900 font-medium pt-1">
                ⭐ <strong className="font-bold">Substitute noted:</strong> Students will see that this session is being conducted by{' '}
                {teachers.find((t) => t.id === substituteTeacherId)?.full_name}.
              </p>
            )}
          </div>

          {/* Student Notification Toggle */}
          <div className="p-3 bg-blue-50/60 border border-blue-200/80 rounded-xl flex items-start gap-3">
            <input
              type="checkbox"
              id="notifyStudents"
              checked={notifyStudents}
              onChange={(e) => setNotifyStudents(e.target.checked)}
              className="mt-0.5 w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500 cursor-pointer"
            />
            <label htmlFor="notifyStudents" className="text-xs text-blue-950 cursor-pointer">
              <span className="font-extrabold flex items-center gap-1">
                <Bell size={12} className="text-blue-600" />
                Notify enrolled students immediately
              </span>
              <span className="text-[11px] text-blue-800 block mt-0.5">
                Post a class announcement directing students to the schedule. The meeting URL stays out of the announcement.
              </span>
            </label>
          </div>

          {/* Actions */}
          <div className="pt-4 border-t border-gray-100 flex items-center justify-between gap-3">
            {(dated ? existingSessionLink : slot.room_or_link) ? (
              <button
                type="button"
                onClick={() => void save(true)}
                disabled={blocked}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-red-600 hover:text-red-700 hover:bg-red-50 rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isRemoving ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                <span>{dated ? 'Restore default' : 'Clear default'}</span>
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving || isRemoving}
                className="px-4 py-2 text-xs font-bold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={blocked || !effectiveLink}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-black text-[#111111] bg-[#F4C430] hover:bg-[#E5B520] rounded-xl shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isSaving ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={14} />}
                <span>Save &amp; Override Link</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

export default AdminClassLinkModal;
