import '../../profile-page.css';
import { Bell, LockKeyhole } from 'lucide-react';
import { ProfileWorkspaceDisclosure, ProfileWorkspaceLinks } from '../../components/common/ProfileWorkspace';
import React, { useState, useEffect, useMemo } from 'react';
import {
  LogOut,
  Mail,
  Calendar,
  BookOpen,
  Check,
  Copy,
  MoreVertical,
  Trash2,
  Layers,
} from 'lucide-react';
import TeacherShell from '../../components/teacher/TeacherShell';
import SectionHeader from '../../components/ui/SectionHeader';
import ProfileAvatar from '../../components/common/ProfileAvatar';
import { useAuth } from '../../features/auth/AuthContext';
import { getOfferingsForTeacher } from '../../lib/db';
import { toast } from 'sonner';
import { deleteProfilePicture } from '../../lib/avatarService';
import NotificationsAndPrivacyCard from '../../components/common/NotificationsAndPrivacyCard';
import AccountSecurityCard from '../../components/common/AccountSecurityCard';
import type { ClassOffering } from '../../types';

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

  // Local info states
  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [email, setEmail] = useState('');
  const [joiningDate, setJoiningDate] = useState<string>('');

  // Copy states
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copiedDate, setCopiedDate] = useState(false);

  // Avatar menu
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [removingAvatar, setRemovingAvatar] = useState(false);

  // Classes
  const [classes, setClasses] = useState<ClassOffering[]>([]);
  const [loadingClasses, setLoadingClasses] = useState(true);

  const [classesUnavailable,setClassesUnavailable] = useState(false);
  useEffect(() => {
    let active = true;
    if (!profile?.id) return;
    const ownEmail = user?.id === profile.id ? user.email || '' : '';
    setEmail(ownEmail || (profile as any)?.email || '');
    setFullName(profile.full_name || '');
    setJoiningDate('');
    setClasses([]);
    setClassesUnavailable(false);
    setLoadingClasses(true);
    getOfferingsForTeacher(profile.id).then(data => {
      if (!active) return;
      setClasses(data);
      const ownTeacher = data.map(row=>row.teacher).find(t => t && (t.user_id === profile.id || t.id === profile.id || (!!ownEmail && t.email?.toLowerCase() === ownEmail.toLowerCase())));
      if (ownTeacher) setJoiningDate(ownTeacher.joining_date || '');
    }).catch(err => {
      if (active) { setClassesUnavailable(true); console.error('Teacher profile offerings unavailable',err); }
    }).finally(() => {if(active) setLoadingClasses(false);});
    return () => { active = false; };
  }, [profile, user]);

  const handleCopy = async (text: string, type: 'email' | 'date') => {
    if (!text || text === 'Not recorded') return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      toast.error('Could not copy. Select and copy the displayed text manually.');
      return;
    }
    if (type === 'email') {
      setCopiedEmail(true);
      toast.success('Email copied to clipboard');
      setTimeout(() => setCopiedEmail(false), 2000);
    } else {
      setCopiedDate(true);
      toast.success('Joining date copied');
      setTimeout(() => setCopiedDate(false), 2000);
    }
  };

  const handleRemovePhoto = async () => {
    setAvatarMenuOpen(false);
    if (!profile?.avatar_url || removingAvatar) return;
    setRemovingAvatar(true);
    try {
      await deleteProfilePicture();
      await refreshProfile();
      toast.success('Profile picture removed.');
    } catch (err: any) {
      toast.error(err.message || 'Failed to remove picture.');
    } finally {
      setRemovingAvatar(false);
    }
  };

  // Group classes by subject
  const groupedClasses = useMemo(() => {
    const map = new Map<string, ClassOffering[]>();
    classes.forEach((cls) => {
      const subj = cls.subject_name || cls.subject || 'General Subject';
      if (!map.has(subj)) {
        map.set(subj, []);
      }
      map.get(subj)!.push(cls);
    });

    return Array.from(map.entries()).map(([subject, items]) => ({
      subject,
      items,
    }));
  }, [classes]);

  const formattedJoinDate = joiningDate
    ? new Date(joiningDate).toLocaleDateString([], {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : 'Not recorded';

  return (
    <TeacherShell>
      <div className="sch-profile max-w-[1000px] mx-auto space-y-6">
        {/* Page Header */}
        <SectionHeader
          title="My Profile"
          subtitle="Manage your account, teaching details and preferences."
        />

        {/* ── Responsive 2-Column Layout (Sticky Left on Desktop, Stacked Right) ── */}
        <div className="sch-profile-grid">
          {/* ════ Left Column: Sticky Identity Card (~320px) ════ */}
          <div className="sch-profile-main">
            <div className="sch-profile-hero bg-white dark:bg-[#101726] border border-neutral-200 dark:border-neutral-800 rounded-3xl p-6 text-center shadow-xs relative">
              <h2 className="profile-workspace-card-title">Account</h2>

              {/* Top right "⋯" menu for avatar removal */}
              {profile?.avatar_url && (
                <div className="absolute top-4 right-4 z-20">
                  <button
                    type="button"
                    onClick={() => setAvatarMenuOpen(!avatarMenuOpen)}
                    className="sch-profile-avatar-menu p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                    title="Avatar options"
                    aria-label="Avatar options"
                  >
                    <MoreVertical size={16} />
                  </button>

                  {avatarMenuOpen && (
                    <div className="absolute right-0 top-full mt-1 w-36 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl shadow-xl py-1 text-xs z-30">
                      <button
                        type="button"
                        onClick={handleRemovePhoto}
                        disabled={removingAvatar}
                        className="w-full text-left px-3 py-2 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2 font-bold cursor-pointer"
                      >
                        <Trash2 size={13} />
                        <span>Remove Photo</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* 96px rounded avatar with camera badge button for "Change Photo" */}
              <div className="profile-workspace-identity-row">
                <div className="sch-profile-avatar mt-2 mb-4 flex justify-center">
                <ProfileAvatar
                  avatarUrl={profile?.avatar_url}
                  name={fullName}
                  role="teacher"
                  size="2xl"
                  editable
                />
              </div>

              {/* Name (22px bold) */}
              <h2 className="sch-profile-name text-[22px] font-black text-neutral-900 dark:text-white leading-tight">
                {fullName || 'Faculty Instructor'}
              </h2>

              {/* Role pill: FACULTY MEMBER */}
              <div className="flex items-center justify-center gap-1.5 mt-2">
                <span className="sch-profile-badge inline-block bg-[#F2C230]/15 border border-[#F2C230]/30 text-[#B45309] dark:text-[#F2C230] text-[10px] font-extrabold px-3 py-0.5 rounded-full uppercase tracking-wider">
                  FACULTY MEMBER
                </span>
              </div>


                </div>
              {/* Contact & Joining rows with copy-on-tap */}
              <div className="sch-profile-contact mt-5 pt-5 border-t border-neutral-100 dark:border-neutral-800 text-left text-xs font-semibold space-y-2.5">
                {/* Email row with copy */}
                <div
                  onClick={() => handleCopy(email, 'email')}
                  className="sch-profile-contact-row flex items-center justify-between p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-900/60 border border-neutral-200/80 dark:border-neutral-800/80 hover:bg-neutral-100 dark:hover:bg-neutral-800/80 transition-colors cursor-pointer group"
                  title="Click to copy email"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Mail size={15} className="text-neutral-400 shrink-0" />
                    <span className="truncate text-neutral-700 dark:text-neutral-300 font-medium">
                      {email || 'No email registered'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="p-1 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200"
                    aria-label="Copy email"
                  >
                    {copiedEmail ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
                  </button>
                </div>

                {/* Joining date row with copy */}
                <div
                  onClick={() => handleCopy(formattedJoinDate, 'date')}
                  className="sch-profile-contact-row flex items-center justify-between p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-900/60 border border-neutral-200/80 dark:border-neutral-800/80 hover:bg-neutral-100 dark:hover:bg-neutral-800/80 transition-colors cursor-pointer group"
                  title="Click to copy joining date"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Calendar size={15} className="text-neutral-400 shrink-0" />
                    <span className="truncate text-neutral-700 dark:text-neutral-300 font-medium">
                      Joined: {formattedJoinDate}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="p-1 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200"
                    aria-label="Copy joined date"
                  >
                    {copiedDate ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
                  </button>
                </div>
              </div>
<div className="profile-workspace-actions">
              <a className="sch-profile-edit" href="#profile-personal-details">View Personal Details</a>
            <button type="button" className="sch-profile-logout" disabled={signingOut} onClick={handleProfileSignOut}>
                <LogOut size={17} aria-hidden="true" />
                <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
              </button>
              </div>
              </div>
          

          {/* ════ Right Column: Details & Workload Stack ════ */}
          <div className="sch-profile-settings">
              
            {/* ── 1. Personal Details Card (Read-only for teacher, no edit permission exists) ── */}
            <div id="profile-personal-details" className="bg-white dark:bg-[#101726] border border-neutral-200 dark:border-neutral-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
              <div className="border-b border-neutral-100 dark:border-neutral-800 pb-3">
                <h3 className="text-sm font-black text-neutral-900 dark:text-white">
                  Personal Details
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  Instructor profile information registered in the academic directory.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <span className="text-[10px] font-bold text-neutral-400 uppercase tracking-wide block">
                    Full Legal Name
                  </span>
                  <span className="text-sm font-black text-neutral-900 dark:text-white mt-1 block">
                    {fullName || '—'}
                  </span>
                </div>

                <div>
                  <span className="text-[10px] font-bold text-neutral-400 uppercase tracking-wide block">
                    Institutional Email
                  </span>
                  <span className="text-sm font-bold text-neutral-900 dark:text-white mt-1 block truncate">
                    {email || '—'}
                  </span>
                </div>
              </div>
            </div>

            {/* ── 1B. Sign-in & Security Section ── */}
            
              

            {/* ── 2. Assigned Classes & Subjects (Grouped by subject with count badge & chips) ── */}
            <div className="bg-white dark:bg-[#101726] border border-neutral-200 dark:border-neutral-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
              <div className="border-b border-neutral-100 dark:border-neutral-800 pb-3 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
                    <BookOpen size={16} className="text-[#F2C230]" />
                    <span>Assigned Classes & Subjects</span>
                  </h3>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Your scheduled academic subjects and active teaching cohorts.
                  </p>
                </div>
                <span className="text-xs font-bold px-2.5 py-1 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                  {loadingClasses || classesUnavailable ? '—' : `${classes.length} total ${classes.length === 1 ? 'class' : 'classes'}`}
                </span>
              </div>

              {loadingClasses ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-neutral-500">
                  <div className="w-4 h-4 rounded-full border-2 border-amber-400/20 border-t-[#F2C230] animate-spin" />
                  <span>Loading academic workload...</span>
                </div>
              ) : classesUnavailable ? (
                <p role="alert" className="py-5 text-xs text-rose-700">Teaching assignments could not be loaded. Please try again later.</p>
              ) : groupedClasses.length === 0 ? (
                <div className="py-8 text-center text-xs text-neutral-400 italic">
                  No active class offerings assigned to you yet. Contact administrator to update your timetable.
                </div>
              ) : (
                <div className="space-y-3.5">
                  {groupedClasses.map(({ subject, items }) => (
                    <div
                      key={subject}
                      className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/60 border border-neutral-200/80 dark:border-neutral-800/80 space-y-2.5"
                    >
                      {/* Subject Header + Badge */}
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Layers size={15} className="text-[#F2C230]" />
                          <h4 className="text-xs sm:text-sm font-extrabold text-neutral-900 dark:text-neutral-100">
                            {subject}
                          </h4>
                        </div>
                        <span className="px-2 py-0.5 rounded-md bg-[#F2C230]/15 border border-[#F2C230]/30 text-[#B45309] dark:text-[#F2C230] text-[10px] font-extrabold uppercase">
                          {items.length} {items.length === 1 ? 'class' : 'classes'}
                        </span>
                      </div>

                      {/* Chips for Grade & Board */}
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {items.map((cls) => {
                          const bName = String(
                            cls.board ||
                              (cls as any).class?.board?.name ||
                              (cls as any).class?.board_id ||
                              (cls as any).board_name ||
                              'Curriculum'
                          ).toUpperCase();

                          return (
                            <span
                              key={cls.id}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 shadow-2xs"
                            >
                              <span>Grade {cls.grade}</span>
                              <span className="text-neutral-400 font-normal">·</span>
                              <span className="text-[#B45309] dark:text-[#F2C230] font-bold">{bName}</span>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

          </div>
          </div>
          <aside className="sch-profile-workspace">
            <section className="profile-workspace-card">
              <h2>Workspace &amp; preferences</h2>
              <ProfileWorkspaceDisclosure icon={Bell} title="Notifications &amp; chat privacy" detail="Manage reminders, visibility and test notifications"><NotificationsAndPrivacyCard /></ProfileWorkspaceDisclosure>
              <ProfileWorkspaceDisclosure icon={LockKeyhole} title="Sign-in &amp; security" detail="Password and account access"><AccountSecurityCard /></ProfileWorkspaceDisclosure>
            </section>
            <ProfileWorkspaceLinks role="teacher"/>
          </aside>
        </div>
      </div>
    </TeacherShell>
  );
};

export default ProfilePage;
