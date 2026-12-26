import '../../profile-page.css';
import { Bell, LockKeyhole, Eye } from 'lucide-react';
import { ProfileWorkspaceDisclosure, ProfileWorkspaceLinks } from '../../components/common/ProfileWorkspace';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  User,
  Phone,
  LogOut,
  Mail,
  Book,
  Edit3,
  Check,
  X,
  Loader2,
  Hash,
  Copy,
  Calendar,
  CreditCard,
  MessageCircle,
  Clock,
  CheckCircle2,
  AlertTriangle,
  UploadCloud,
  FileText,
  ShieldCheck,
  Layers,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import StudentShell from '../../components/student/StudentShell';
import SectionHeader from '../../components/ui/SectionHeader';
import ProfileAvatar from '../../components/common/ProfileAvatar';
import { useAuth } from '../../features/auth/AuthContext';
import {
  updateProfile,
  getEnrollmentsForStudent,
  getFeeStatus,
  getStudentIdForProfile,
  resolveGradeFeeConfig,
} from '../../lib/db';
import { getEnrolledSubjectsForStudent, getStudentBoardLabel, formatGradeDisplay } from '../../lib/taxonomy';
import { useMobile } from '../../hooks/useMobile';
import { toast } from 'sonner';
import type { Enrollment } from '../../types';
import ChatPrivacySettingCard from '../../components/chat/ChatPrivacySettingCard';
import { StudentDataRightsCard } from '../../components/student/StudentDataRightsCard';
import { PushNotificationSettings } from '../../components/common/PushNotificationSettings';
import AccountSecurityCard from '../../components/common/AccountSecurityCard';
import { validatePakistaniPhoneNumber } from '../../lib/phoneValidation';
import { getAcademicConfig } from '../../lib/academicConfig';

export const ProfilePage: React.FC = () => {
  const { profile } = useAuth();
  return <ProfilePageContent key={profile?.id || 'no-profile'} />;
};

const ProfilePageContent: React.FC = () => {
  const { profile, user, refreshProfile, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const handleProfileSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
    } catch {
      toast.error('Unable to sign out. Please try again.');
    } finally {
      setSigningOut(false);
    }
  };
  const navigate = useNavigate();
  const isMobile = useMobile();
  const config = useMemo(() => getAcademicConfig(), []);

  // Edit states
  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [studentId, setStudentId] = useState('');
  const [copiedId, setCopiedId] = useState(false);

  // Dynamic data states
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [feeStatus, setFeeStatus] = useState<any | null>(null);
  const [feeStatusUnavailable, setFeeStatusUnavailable] = useState(false);
  const [enrollmentsUnavailable, setEnrollmentsUnavailable] = useState(false);
  const [detailsOwner, setDetailsOwner] = useState('');
  const detailsGeneration = useRef(0);
  const [feeConfig, setFeeConfig] = useState<any | null>(null);
  const [loadingData, setLoadingData] = useState(true);

  // Validation / Feedback states
  const [error, setError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [phoneTouched, setPhoneTouched] = useState<boolean>(false);

  // Handle phone changes with validation
  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setPhone(val);
    setPhoneTouched(true);
    if (val.trim()) {
      const res = validatePakistaniPhoneNumber(val, false);
      setPhoneError(res.isValid ? null : res.error);
    } else {
      setPhoneError(null);
    }
  };

  // Load all profile records
  const loadProfileDetails = useCallback(async () => {
    const generation = ++detailsGeneration.current;
    if (!profile?.id) return;
    const owner = profile.id;
    try {
      setLoadingData(true);
      setDetailsOwner(owner);
      setEnrollments([]);
      setFeeStatus(null);
      setFeeStatusUnavailable(false);
      setEnrollmentsUnavailable(false);
      setStudentId('');
      setFeeConfig(null);
      setFullName(profile.full_name || '');
      setPhone(profile.phone || '');

      const rawEmail = user?.id === owner ? (user.email || '') : '';
      const displayEmail = rawEmail || (profile as any).email || '';
      setEmail(displayEmail.includes('example.com') ? '' : displayEmail);

      const [enrollmentResult, statusResult, identityResult] = await Promise.allSettled([
        getEnrollmentsForStudent(owner), getFeeStatus(owner), getStudentIdForProfile(owner, rawEmail),
      ]);
      if (generation !== detailsGeneration.current) return;
      const enrolls = enrollmentResult.status === 'fulfilled' ? enrollmentResult.value || [] : [];
      setEnrollments(enrolls);
      setEnrollmentsUnavailable(enrollmentResult.status === 'rejected');
      setFeeStatus(statusResult.status === 'fulfilled' ? statusResult.value : null);
      setFeeStatusUnavailable(statusResult.status === 'rejected');
      setStudentId(identityResult.status === 'fulfilled' ? identityResult.value : '');

      const actualGrade = enrolls[0]?.offering?.class?.grade || profile.class?.grade;
      if (!actualGrade && !profile.class_id) return;
      const resolvedFee = await resolveGradeFeeConfig(
        actualGrade || '',
        profile.class_id, (profile.board_id as any) || 'fbise', undefined, owner
      );
      if (generation === detailsGeneration.current) setFeeConfig(resolvedFee);
    } catch (err) {
      console.error('Failed to load profile details:', err);
    } finally {
      if (generation === detailsGeneration.current) setLoadingData(false);
    }
  }, [profile, user]);

  useEffect(() => {
    void loadProfileDetails();
    return () => { detailsGeneration.current++; };
  }, [loadProfileDetails]);

  // Copy Student ID Helper
  const handleCopyStudentId = async () => {
    if (!studentId || detailsOwner !== profile?.id) return;
    try {
      await navigator.clipboard.writeText(studentId);
      setCopiedId(true);
      toast.success(`Copied Student ID #${studentId}`);
      setTimeout(() => setCopiedId(false), 2000);
    } catch {
      toast.error('Could not copy Student ID. Select and copy the displayed ID manually.');
    }
  };

  // Save Personal Details
  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.id) return;

    if (!fullName.trim() || fullName.trim().length < 3) {
      setError('Please provide your full legal name.');
      return;
    }

    let normalizedPhone = phone.trim();
    if (phone.trim()) {
      const res = validatePakistaniPhoneNumber(phone, false);
      if (!res.isValid) {
        setPhoneError(res.error);
        return;
      }
      normalizedPhone = res.normalized;
    }

    setSaving(true);
    setError(null);
    try {
      await updateProfile(profile.id, {
        full_name: fullName.trim(),
        phone: normalizedPhone,
      });
      await refreshProfile();
      setIsEditing(false);
      toast.success('Personal details updated successfully.');
    } catch (err: any) {
      setError(err?.message || 'Failed to save changes.');
      toast.error(err?.message || 'Failed to update profile.');
    } finally {
      setSaving(false);
    }
  };

  // ─── Format Labels & Fix "Grade Grade 10" Glitch ───
  const rawGrade =
    profile?.class?.display_name ||
    enrollments[0]?.offering?.class?.display_name ||
    (profile?.class?.grade ? `Grade ${profile.class.grade}` : 'Not recorded');

  // Fix "Grade Grade 10" or "Class Class" duplication
  const cleanGradeLabel = rawGrade
    .replace(/^Grade\s+Grade/gi, 'Grade ')
    .replace(/^Class\s+Class/gi, 'Class ')
    .trim();

  const boardLabel = getStudentBoardLabel(
    profile || {},
    enrollments as any,
    (enrollments || []).map((e) => e.offering).filter(Boolean) as any
  );

  const streamLabel =
    profile?.stream_obj?.name ||
    profile?.stream ||
    (enrollments[0] as any)?.stream ||
    enrollments[0]?.offering?.stream ||
    'General Stream';

  // Enrolled subjects without truncation
  const enrolledSubjectsList = useMemo(() => {
    return getEnrolledSubjectsForStudent(profile, enrollments);
  }, [profile, enrollments]);

  // The current schema has no verified next billing date or access expiry.
  // Do not invent dates from a student's enrollment or today's date.
  const primaryEnrollment = enrollments[0];

  return (
    <StudentShell>
      <div className="sch-profile space-y-6 max-w-5xl mx-auto">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <SectionHeader
            title="My Profile"
            description="Manage your account, enrolled courses and preferences."
          />
          <button
            type="button"
            onClick={() => navigate('/student/chat')}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-black dark:bg-slate-800 text-white text-xs font-bold flex items-center gap-2 self-start sm:self-auto cursor-pointer shadow-xs min-h-[40px]"
          >
            <MessageCircle size={15} className="text-[#7C3AED]" />
            <span>Message Admin</span>
          </button>
        </div>

        {loadingData || detailsOwner !== profile?.id ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl py-16 flex flex-col items-center justify-center gap-3">
            <Loader2 size={32} className="animate-spin text-[#7C3AED]" />
            <span className="text-xs text-slate-500 font-medium">Loading profile details...</span>
          </div>
        ) : (
          /* ─── Responsive Layout: Mobile single col, Desktop 2 cols (Sticky Identity left, details right) ─── */
          <div className="sch-profile-grid">
            {/* ─── Left Column: Sticky Identity Card ─── */}
            <div className="sch-profile-main">
              <div className="sch-profile-hero bg-white dark:bg-[#101726] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 text-center shadow-xs relative">
                <h2 className="profile-workspace-card-title">Account</h2>

                {/* Avatar with upload support */}
                <div className="profile-workspace-identity-row">
                <div className="sch-profile-avatar mt-2 mb-4 flex justify-center">
                  <ProfileAvatar
                    avatarUrl={profile?.avatar_url}
                    name={fullName}
                    role="student"
                    size="2xl"
                    editable
                  />
                </div>

                <h2 className="sch-profile-name text-base sm:text-lg font-black text-slate-900 dark:text-white">
                  {fullName || 'Student'}
                </h2>

                <div className="flex items-center justify-center gap-1.5 mt-2 flex-wrap">
                  <span className="sch-profile-badge inline-block bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                    Student Account
                  </span>
                  {studentId && (
                    <span className="sch-profile-badge inline-flex items-center gap-1 bg-violet-50 dark:bg-amber-950/40 border border-violet-200 dark:border-amber-800 text-violet-900 dark:text-amber-200 text-[10px] font-mono font-bold px-2 py-0.5 rounded-full">
                      <Hash size={10} className="text-amber-600" />
                      <span>#{studentId}</span>
                    </span>
                  )}
                </div>


                </div>
                {/* Details List & Student ID Copy */}
                <div className="sch-profile-contact mt-5 pt-5 border-t border-slate-100 dark:border-slate-800 text-left text-xs font-semibold text-slate-600 dark:text-slate-400 space-y-3">
                  {!studentId && <p role="status">Student ID unavailable. <button type="button" className="font-bold underline" onClick={()=>void loadProfileDetails()}>Try again</button> or contact administration.</p>}
                  {studentId && (
                    <div className="sch-profile-contact-row flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="flex items-center gap-2">
                        <Hash size={14} className="text-amber-600 shrink-0" />
                        <div>
                          <span className="text-[10px] text-slate-400 block font-normal">Student ID</span>
                          <span className="font-mono font-black text-slate-900 dark:text-white">#{studentId}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleCopyStudentId}
                        className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-white text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1 cursor-pointer"
                        title="Copy Student ID"
                      >
                        {copiedId ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                        <span>{copiedId ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-2.5">
                    <Mail size={15} className="text-slate-400 shrink-0" />
                    <span className="truncate">
                      {email || 'No email registered'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <Calendar size={15} className="text-slate-400 shrink-0" />
                    <span>Member since {profile?.created_at ? new Date(profile.created_at).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Karachi'}) : 'Not recorded'}</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Phone size={15} className="text-slate-400 shrink-0" />
                    <span className="font-mono">{phone || 'No WhatsApp phone linked'}</span>
                  </div>
                </div>

<div className="profile-workspace-actions">
                {/* Edit Button */}
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="sch-profile-edit mt-5 w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[40px]"
                >
                  <Edit3 size={13} />
                  <span>Edit Personal Info</span>
                </button>
              <button type="button" className="sch-profile-logout" disabled={signingOut} onClick={handleProfileSignOut}>
                <LogOut size={17} aria-hidden="true" />
                <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
              </button>
              </div>
              </div>
            

            {/* ─── Right Column: Details Sections ─── */}
            <div className="sch-profile-settings">
              
              {/* ════ 1. PERSONAL DETAILS SECTION ════ */}
              <div id="profile-personal-details" className="bg-white dark:bg-[#101726] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80 pb-3">
                  <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <User size={16} className="text-[#7C3AED]" />
                    <span>Personal Details</span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    className="text-xs font-bold text-[#6D28D9] dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 size={12} />
                    <span>Edit details</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide block">
                      Full Legal Name
                    </span>
                    <span className="text-sm font-black text-slate-900 dark:text-white mt-1 block">
                      {fullName || '—'}
                    </span>
                  </div>

                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide block">
                      WhatsApp Phone
                    </span>
                    <span className="text-sm font-mono font-bold text-slate-900 dark:text-white mt-1 block">
                      {phone || '—'}
                    </span>
                  </div>

                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide block">
                      Account email
                    </span>
                    <span className="text-sm font-bold text-slate-900 dark:text-white mt-1 block truncate">
                      {email || 'Not registered'}
                    </span>
                  </div>
                </div>
              </div>

              {/* ════ 1B. SIGN-IN & SECURITY SECTION ════ */}
              
              

              {/* ════ 2. COURSE REGISTRATION SECTION ════ */}
              <div className="bg-white dark:bg-[#101726] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
                <div className="border-b border-slate-100 dark:border-slate-800/80 pb-3">
                  <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <Book size={16} className="text-[#7C3AED]" />
                    <span>Course Registration</span>
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide block">
                      Exam Board
                    </span>
                    <span className="text-sm font-black text-slate-900 dark:text-white mt-1 block">
                      {boardLabel}
                    </span>
                  </div>

                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide block">
                      Grade / Class Level
                    </span>
                    <span className="text-sm font-black text-slate-900 dark:text-white mt-1 block">
                      {cleanGradeLabel}
                    </span>
                  </div>

                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide block">
                      Academic Stream
                    </span>
                    <span className="text-sm font-black text-slate-900 dark:text-white mt-1 block capitalize">
                      {streamLabel}
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-violet-50/60 dark:bg-amber-950/20 border border-violet-200 dark:border-amber-900 rounded-2xl text-[11px] text-violet-900 dark:text-amber-300">
                  To switch academic streams or add custom subjects, message the administration via Scholario Chat.
                </div>
              </div>

              {/* ════ 3. ENROLLMENT & SUBSCRIPTION CARD ════ */}
              <div className="bg-white dark:bg-[#101726] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80 pb-3 flex-wrap gap-2">
                  <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <CreditCard size={16} className="text-[#7C3AED]" />
                    <span>Enrollment &amp; Subscription</span>
                  </h3>
                  <div className="flex items-center gap-2">
                    {feeStatus?.status === 'paid' ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200">
                        Paid
                      </span>
                    ) : feeStatus?.status === 'pending' ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200">
                        Pending Verification
                      </span>
                    ) : feeStatus?.status === 'unpaid' ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200">
                        Unpaid
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700" role="status">
                        {feeStatusUnavailable ? 'Payment status unavailable' : 'Payment status not recorded'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-3.5 text-xs text-slate-600 dark:text-slate-400">
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-400">Purchased Package</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {cleanGradeLabel} {boardLabel} ({streamLabel})
                    </span>
                  </div>

                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-400">Tuition Fee</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {feeConfig && Number.isFinite(feeConfig.amount) ? `PKR ${feeConfig.amount.toLocaleString()} /${config.billingLabel}` : 'Not available'}
                    </span>
                  </div>

                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-400">Enrollment Date</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {primaryEnrollment?.enrolled_at
                        ? new Date(primaryEnrollment.enrolled_at).toLocaleDateString('en-US', {
                            year: 'numeric',
                            month: 'long',
                            day: 'numeric',
                          })
                        : 'Not recorded'}
                    </span>
                  </div>

                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-400">Next Due Date</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      Not available
                    </span>
                  </div>

                  <div className="flex items-center justify-between py-1">
                    <span className="text-slate-400">Access Expiry</span>
                    <span className="font-bold text-slate-900 dark:text-white">Not available</span>
                  </div>

                  {/* Enrolled Subjects as Full Pills (No Truncation) */}
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    <span className="text-slate-400 block font-semibold">
                      {enrollmentsUnavailable ? 'Registered subjects unavailable' : `Registered Subjects (${enrolledSubjectsList.length}):`}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {!enrollmentsUnavailable && enrolledSubjectsList.map((sub, idx) => (
                        <span
                          key={idx}
                          className="px-3 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-slate-100"
                        >
                          {sub}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

            </div>
            </div>
            <aside className="sch-profile-workspace">
              <section className="profile-workspace-card">
                <h2>Workspace &amp; preferences</h2>
                <ProfileWorkspaceDisclosure icon={Bell} title="Notifications" detail="Manage reminders and test notifications"><PushNotificationSettings /></ProfileWorkspaceDisclosure>
                <ProfileWorkspaceDisclosure icon={Eye} title="Chat privacy" detail="Visibility and online status"><ChatPrivacySettingCard /></ProfileWorkspaceDisclosure>
                <ProfileWorkspaceDisclosure icon={LockKeyhole} title="Sign-in &amp; security" detail="Password and account access"><AccountSecurityCard /></ProfileWorkspaceDisclosure>
                <ProfileWorkspaceDisclosure icon={ShieldCheck} title="Data rights &amp; privacy" detail="Export your data or request account deletion"><StudentDataRightsCard /></ProfileWorkspaceDisclosure>
              </section>
              <ProfileWorkspaceLinks role="student"/>
            </aside>
          </div>
        )}

        {/* ─── Edit Details Modal / Mobile Bottom Sheet ─── */}
        {isEditing && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
            <div className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4 max-h-[85vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  Edit Personal Details
                </h3>
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="p-1 rounded-lg hover:bg-slate-100 text-slate-500"
                >
                  <span className="sch-close-label">Close</span>
                </button>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-red-50 text-xs text-red-700 font-semibold">
                  {error}
                </div>
              )}

              <form onSubmit={handleSaveDetails} className="space-y-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase block mb-1">
                    Full Legal Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase">
                      WhatsApp Phone Number *
                    </label>
                    <span className="text-[10px] text-slate-400 font-mono">🇵🇰 +92 3XXXXXXXXX</span>
                  </div>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={handlePhoneChange}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                  />
                  {phoneError && (
                    <p className="text-[11px] text-red-600 font-semibold mt-1">{phoneError}</p>
                  )}
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase block mb-1">
                    Google Email
                  </label>
                  <input
                    type="email"
                    disabled
                    value={email || user?.email || ''}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-slate-500"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">Managed via Google Sign-In</span>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setIsEditing(false)}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2.5 rounded-xl bg-[#6D28D9] hover:bg-[#6D28D9] text-white text-xs font-black flex items-center gap-1.5"
                  >
                    {saving && <Loader2 size={13} className="animate-spin" />}
                    <span>Save Changes</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </StudentShell>
  );
};

export default ProfilePage;
