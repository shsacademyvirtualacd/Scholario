import React, { useState } from 'react';
import './studentDataRights.css';
import { ShieldCheck, Download, Trash2, Mail, ExternalLink, Loader2, AlertTriangle, CheckCircle2, Lock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import PortalModal from '../common/PortalModal';
import { useAuth } from '../../features/auth/AuthContext';

export const StudentDataRightsCard: React.FC = () => {
  const { session, profile } = useAuth();
  const [exporting, setExporting] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [parentEmailInput, setParentEmailInput] = useState('');
  const [deleteConfirmationText, setDeleteConfirmationText] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteCompleted, setDeleteCompleted] = useState(false);

  const studentName = profile?.full_name || 'Student';
  const studentEmail = session?.user?.email || profile?.phone || 'student@scholario.pk';
  const studentId = profile?.id || session?.user?.id || 'N/A';

  // ── Handle Data Export ──────────────────────────────────────────────
  const handleExportData = async () => {
    setExporting(true);
    try {
      const token = session?.access_token;
      const res = await fetch('/api/account/export-data', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ user_id: studentId }),
      });

      if (!res.ok) {
        throw new Error('Failed to export data from server.');
      }

      const data = await res.json();
      
      // Create downloadable JSON file
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `scholario_academic_data_${(profile as any)?.roll_number || (profile as any)?.student_numeric_id || 'student'}_${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      toast.success('Your academic data file has been generated and downloaded.');
    } catch (err: any) {
      console.warn('Data export fallback warning:', err);
      // Fallback: construct local client export
      const localData = {
        institution: 'SHS Virtual Academy',
        exported_at: new Date().toISOString(),
        student_profile: {
          name: studentName,
          email: studentEmail,
          phone: profile?.phone,
          board: profile?.board_id,
          class: profile?.class,
          enrolled_subjects: profile?.subjects || [],
        },
        compliance_notice: 'Partial profile summary only; not a full certified academic record.',
        support_email: 'shs.academy.virtual@gmail.com',
      };
      const blob = new Blob([JSON.stringify(localData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `scholario_data_export_${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      toast.info('Downloaded your profile summary. Full academic records are available by requesting the official record.');
    } finally {
      setExporting(false);
    }
  };

  // ── Handle Account Deletion Request ─────────────────────────────────
  const handleSubmitDeletionRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsDeleting(true);
    try {
      const token = session?.access_token;
      const res = await fetch('/api/account/request-deletion', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          user_id: studentId,
          parent_email: parentEmailInput.trim() || undefined,
          reason: deleteReason.trim() || 'Voluntary student account deletion request',
        }),
      });

      if (!res.ok) {
        throw new Error('Server returned error while registering deletion request.');
      }

      setDeleteCompleted(true);
      toast.success('Account deletion request submitted. Parent & administration notified.');
    } catch (err: any) {
      console.error('Account deletion error:', err);
      toast.error(err.message || 'Could not submit deletion request automatically. Please email administration.');
    } finally {
      setIsDeleting(false);
    }
  };

  const mailtoDataRequest = `mailto:shs.academy.virtual@gmail.com?subject=${encodeURIComponent(
    `Official Academic Data Request - ${studentName} (#${studentId.slice(0, 8)})`
  )}&body=${encodeURIComponent(
    `Dear SHS Virtual Academy Administration,\n\nI am requesting a full certified copy of my academic records and personal data stored on Scholario LMS.\n\nStudent Name: ${studentName}\nStudent Email: ${studentEmail}\nStudent ID: ${studentId}\n\nPlease send the verified data record to this email address.\n\nSincerely,\n${studentName}`
  )}`;

  const mailtoDeletionRequest = `mailto:shs.academy.virtual@gmail.com?subject=${encodeURIComponent(
    `Permanent Account & Data Deletion Request - ${studentName} (#${studentId.slice(0, 8)})`
  )}&body=${encodeURIComponent(
    `Dear SHS Virtual Academy Data Protection Officer,\n\nI hereby formally request the permanent deletion of my Scholario LMS account and associated student data in accordance with the Scholario Privacy Policy.\n\nStudent Name: ${studentName}\nRegistered Email: ${studentEmail}\nStudent ID: ${studentId}\nParent/Guardian Contact: ${parentEmailInput || 'Not specified'}\nReason for Deletion: ${deleteReason || 'Course completed / No longer enrolled'}\n\nI understand that my uploaded exam attachments and chat media in secure cloud storage will be purged, and access to study materials will be revoked.\n\nSincerely,\n${studentName}`
  )}`;

  return (
    <div className="sch-data-rights">
      <header className="sch-data-rights__header">
        <span className="sch-data-rights__icon"><Lock size={22} aria-hidden="true" /></span>
        <div className="sch-data-rights__heading">
          <span>Your account</span>
          <h3>Data &amp; privacy</h3>
          <p>Control your records and review your privacy options.</p>
        </div>
      </header>
      <details className="sch-data-rights__protection">
        <summary><ShieldCheck size={20} aria-hidden="true"/><span>Student data protection</span><span className="sch-data-rights__learn">Learn more</span></summary>
        <p>Scholario follows educational data minimization principles. Review the privacy policy for how student information and examination records are handled.</p>
        <Link to="/privacy" target="_blank" rel="noopener noreferrer">Privacy policy <ExternalLink size={12}/></Link>
      </details>

      {/* Action Grid */}
      <div className="sch-data-rights__grid">
        {/* Request My Data */}
        <div className="sch-data-rights__action">
          <div>
            <div className="sch-data-rights__action-title">
              <span className="sch-data-rights__action-icon"><Download size={18}/></span>
              <h4 className="text-xs font-bold text-[#111111]">Your academic records</h4>
            </div>
            <p className="text-[11px] text-[#737373] leading-relaxed">
              Download your available data in JSON, or request an official academic record by email.
            </p>
          </div>

          <div className="sch-data-rights__buttons">
            <button
              type="button"
              disabled={exporting}
              onClick={handleExportData}
              className="sch-data-rights__primary"
            >
              {exporting ? (
                <>
                  <Loader2 size={13} className="animate-spin" />
                  <span>Exporting…</span>
                </>
              ) : (
                <>
                  <Download size={13} />
                  <span>Download data</span>
                </>
              )}
            </button>

            <a
              href={mailtoDataRequest}
              className="sch-data-rights__secondary"
              title="Email Admin for Certified Record"
            >
              <Mail size={13} />
              <span>Email</span>
            </a>
          </div>
        </div>

        {/* Delete Account */}
        <div className="sch-data-rights__action sch-data-rights__danger">
          <div>
            <div className="sch-data-rights__action-title">
              <span className="sch-data-rights__action-icon"><Trash2 size={18}/></span>
              <h4 className="text-xs font-bold text-red-950">Account deletion</h4>
            </div>
            <p className="text-[11px] text-red-900/80 leading-relaxed">
              Request a review of permanent account and data deletion. Your access is not removed by opening this form.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowDeleteModal(true);
              setDeleteCompleted(false);
            }}
            className="sch-data-rights__delete"
          >
            <Trash2 size={13} />
            <span>Review deletion request</span>
          </button>
        </div>
      </div>

      <nav className="sch-data-rights__legal" aria-label="Account policies">
        <Link to="/privacy" target="_blank" rel="noopener noreferrer">Privacy policy</Link>
        <Link to="/terms" target="_blank" rel="noopener noreferrer">Terms</Link>
        <Link to="/refund" target="_blank" rel="noopener noreferrer">Refund policy</Link>
      </nav>

      {/* ── Deletion Modal ────────────────────────────────────────────── */}
      <PortalModal
        open={showDeleteModal}
        onClose={() => {
          if (!isDeleting) setShowDeleteModal(false);
        }}
        disableBackdropClose={isDeleting}
        disableEscapeClose={isDeleting}
        raw
        ariaLabel="Student Account Deletion Request"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="bg-white rounded-t-2xl sm:rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-6 shadow-2xl border border-[#E5E5E5] space-y-4"
        >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle size={20} />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-[#111111]">
                  Student Account Deletion Request
                </h3>
                <p className="text-xs text-[#737373]">
                  Personal Data & Account Erasure Procedure
                </p>
              </div>
            </div>

            {deleteCompleted ? (
              <div className="py-4 space-y-4 text-center">
                <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                  <CheckCircle2 size={24} />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-[#111111]">Deletion Request Logged</h4>
                  <p className="text-xs text-[#525252] mt-1 max-w-sm mx-auto leading-relaxed">
                    Your request has been queued. Chat attachments and test drafts have been designated for removal. An email notification has been dispatched to <strong>shs.academy.virtual@gmail.com</strong> for administrative validation.
                  </p>
                </div>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setShowDeleteModal(false)}
                    className="px-5 py-2.5 rounded-xl bg-[#111111] text-white text-xs font-bold"
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmitDeletionRequest} className="space-y-3.5">
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 leading-relaxed space-y-1">
                  <span className="font-bold block">Account Deletion Notice:</span>
                  <p className="text-[11px]">
                    Submitting this request initiates the permanent purge protocol for your student account, test evaluations, and study history.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111111] mb-1">
                    Parent / Guardian Email (Optional for students under 18)
                  </label>
                  <input
                    type="email"
                    value={parentEmailInput}
                    onChange={(e) => setParentEmailInput(e.target.value)}
                    placeholder="parent@example.com"
                    className="input text-xs w-full py-2 bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111111] mb-1">
                    Reason for Deletion (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={deleteReason}
                    onChange={(e) => setDeleteReason(e.target.value)}
                    placeholder="e.g. Switched boards, graduated, or withdrawing from FBISE term"
                    className="input text-xs w-full py-2 bg-white resize-none"
                  />
                </div>

                <div className="p-3 bg-[#FAFAFA] border border-[#E5E5E5] rounded-xl text-[11px] text-[#737373] space-y-1">
                  <span className="font-bold text-[#111111] block">What gets deleted?</span>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>Chat attachments & voice note audio recordings</li>
                    <li>Uploaded test answer sheets</li>
                    <li>Active live class timetable enrollments & attendance history</li>
                  </ul>
                </div>

                <div className="p-3 bg-red-50/60 border border-red-200 rounded-xl space-y-1.5">
                  <label className="block text-xs font-bold text-red-700">
                    To confirm, type <span className="font-mono bg-white px-1 py-0.5 rounded border border-red-300">DELETE</span> below:
                  </label>
                  <input
                    type="text"
                    value={deleteConfirmationText}
                    onChange={(e) => setDeleteConfirmationText(e.target.value)}
                    placeholder="Type DELETE"
                    className="input text-xs w-full py-2 bg-white font-mono uppercase border-red-300 focus:border-red-500"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => {
                      setShowDeleteModal(false);
                      setDeleteConfirmationText('');
                    }}
                    className="px-4 py-2.5 rounded-xl border border-[#E5E5E5] text-xs font-bold text-[#737373] hover:text-[#111111] hover:bg-[#FAFAFA]"
                  >
                    Cancel
                  </button>

                  <a
                    href={mailtoDeletionRequest}
                    className="px-3.5 py-2.5 rounded-xl border border-red-300 text-red-700 bg-red-50 text-xs font-bold flex items-center gap-1.5"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Mail size={13} />
                    <span>Email Admin Directly</span>
                  </a>

                  <button
                    type="submit"
                    disabled={isDeleting || deleteConfirmationText !== 'DELETE'}
                    className="px-4 py-2.5 rounded-xl bg-red-600 text-white hover:bg-red-700 text-xs font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {isDeleting ? (
                      <>
                        <Loader2 size={13} className="animate-spin" />
                        <span>Submitting…</span>
                      </>
                    ) : (
                      <>
                        <Trash2 size={13} />
                        <span>Confirm Request</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
        </div>
      </PortalModal>
    </div>
  );
};
