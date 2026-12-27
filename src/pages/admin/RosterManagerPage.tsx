import ExaminationBoardTagEditor from '../../components/common/ExaminationBoardTagEditor';
import { examinationBoardLabel,isProvincialCurriculum } from '../../lib/examinationBoards';
import { registeredStudentCount,readCompleteDirectory,linkedRosterProfile } from '../../lib/adminDirectory';
import { readRosterFeeDirectory, rosterFeeReadFailure, getRosterFeeStatus, rosterFeeStatusLabel, showRosterFeeFailure, verifyRosterFeeIntent, rosterPaidBadgeLabel } from '../../lib/rosterFeeDirectory';
import { createRosterRefreshQueue, verifiedRosterFeeIdentity, publishRosterFeeSnapshot } from '../../lib/rosterRefreshQueue';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link,useSearchParams } from 'react-router-dom';
import {useAuth} from '../../features/auth/AuthContext';
import { 
  Search, Shield, Trash2, Edit, 
  Clock, UserCheck, Lock, Unlock, Phone, GraduationCap, 
  BookOpen, Copy, Check, UserPlus, Save, ShieldAlert, DollarSign,
  CheckCircle2, XCircle, MoreVertical, Eye, AlertTriangle
} from 'lucide-react';
import AdminShell from '../../components/admin/AdminShell';
import SectionHeader from '../../components/ui/SectionHeader';
import { useModalScrollLock } from '../../hooks/useModalScrollLock';
import { 
  getAllRoster, addRosterEntry, updateRosterEntry, saveStudentRosterAcademics,
  deleteRosterEntry, getCompleteAdminOfferings, requireDirectoryAdmin, toggleRosterAccess, toggleFeeSuspension, updateFeeStatus, reviewPendingPayment, captureFeeReview, type FeeReviewSnapshot, requireRosterStudentProfile, clearPaidStudentFeeLock, getFeeStatus,
  setTeacherDirectoryArchive, notifyTeacherOverlappingClasses
} from '../../lib/db';
import { supabase } from '../../lib/supabase';
import { listUnlinkedTeacherProfileArchives, setUnlinkedTeacherProfileArchive } from '../../lib/unlinkedTeacherProfileArchive';
import { toast } from 'sonner';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import type { RosterEntry, ClassOffering } from '../../types';
import { useMobile } from '../../hooks/useMobile';
import { validatePakistaniPhoneNumber } from '../../lib/phoneValidation';
import { formatStudentId } from '../../lib/studentId';
import { 
  calculateSubjectEnrollmentFee,
} from '../../lib/subjectEnrollmentService';
import { getDefaultPrice, formatShortClassAndBoard, BOARDS, getBoardDef, formatGradeDisplay, BoardId } from '../../lib/taxonomy';

import { resolveRosterClass, resolveRosterStream, classForBoardChange, streamForClassChange, rosterPlanSubjects, retainRosterSubjects, rosterPlanError, UNRESOLVED_STREAM, type StreamSubjectMapping } from '../../lib/rosterAcademicSelection';

interface StatusBadgeProps {
  role?: 'student' | 'teacher' | 'admin';
  showPayment?: boolean;
  isSuspended: boolean;
  isActive?: boolean;
  accountChecking?: boolean;
  feeStatusVal?: string;
  isPendingPayment?: boolean;
  size?: 'sm' | 'md';
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  role = 'student',
  showPayment = true,
  isSuspended,
  isActive = false,
  accountChecking = false,
  feeStatusVal = 'unknown',
  isPendingPayment = false,
  size = 'md',
}) => {
  const isTeacher = role !== 'student' || !showPayment;
  const iconSize = size === 'sm' ? 11 : 12;
  const paddingClass = size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]';

  // Staff are only shown as active when their account identity is actually linked.
  if (isTeacher) {
    if (isSuspended) {
      return (
        <span className={`inline-flex items-center gap-1 font-bold text-amber-700 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-full tracking-wide whitespace-nowrap shrink-0 ${paddingClass}`}>
          <Lock size={iconSize} /> Suspended
        </span>
      );
    }
    if(!isActive)return <span className={paddingClass+' rounded-full bg-amber-50 text-amber-800 inline-flex items-center gap-1'}><Clock size={iconSize}/> Setup pending</span>;
    return (
      <span className={`inline-flex items-center gap-1 font-bold text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-full tracking-wide whitespace-nowrap shrink-0 ${paddingClass}`}>
        <UserCheck size={iconSize} /> Active
      </span>
    );
  }

  // Student & Admin status badge behavior
  if (isSuspended) {
    return (
      <span className={`inline-flex items-center gap-1 font-bold text-amber-700 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-full tracking-wide whitespace-nowrap shrink-0 ${paddingClass}`}>
        <Lock size={iconSize} /> Suspended
      </span>
    );
  }

  if(['checking','unknown','unrecorded'].includes(feeStatusVal)) return <span className={paddingClass+' text-zinc-500'}>{rosterFeeStatusLabel(feeStatusVal)}</span>;

  if (feeStatusVal === 'paid') {
    return (
      <span className={`inline-flex items-center gap-1 font-bold text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-full tracking-wide whitespace-nowrap shrink-0 ${paddingClass}`}>
        <CheckCircle2 size={iconSize} /> {accountChecking?'Paid · account checking':rosterPaidBadgeLabel(isActive)}
      </span>
    );
  }

  if (feeStatusVal === 'pending') {
    return (
      <span className={`inline-flex items-center gap-1 font-bold text-purple-700 bg-purple-50 dark:bg-purple-950/40 dark:text-purple-300 border border-purple-200 dark:border-purple-800 rounded-full tracking-wide whitespace-nowrap shrink-0 ${paddingClass}`}>
        <Clock size={iconSize} /> Awaiting payment review
      </span>
    );
  }

  if (isPendingPayment || feeStatusVal === 'unpaid') {
    return (
      <span className={`inline-flex items-center gap-1 font-bold text-amber-700 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-full tracking-wide whitespace-nowrap shrink-0 ${paddingClass}`}>
        <DollarSign size={iconSize} /> Unpaid
      </span>
    );
  }

  return (
    <span className={`inline-flex items-center gap-1 font-bold text-sky-700 bg-sky-50 dark:bg-sky-950/40 dark:text-sky-300 border border-sky-200 dark:border-sky-800 rounded-full tracking-wide whitespace-nowrap shrink-0 ${paddingClass}`}>
      <Clock size={iconSize} /> Pending
    </span>
  );
};

export const RosterManagerPage: React.FC = () => {
  const {profile,session}=useAuth();const owner=session?.user?.id;
  if(!owner||profile?.id!==owner||profile.role!=='admin')return <AdminShell><div role="status" className="p-5">Preparing your verified roster workspace…</div></AdminShell>;
  return <RosterAccount key={owner} owner={owner}/>;
};
const RosterAccount:React.FC<{owner:string}>=({owner})=>{
  const [searchParams]=useSearchParams();
  const isMobile = useMobile();
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  const [profileArchiveMap,setProfileArchiveMap]=useState<Record<string,string>>({});
  const [archiveAvailable,setArchiveAvailable]=useState(false);
  const [offerings, setOfferings] = useState<ClassOffering[]>([]);
  const [profilesMap, setProfilesMap] = useState<Record<string, any>>({});
  const [verifiedStudentCount,setVerifiedStudentCount]=useState<number|null>(null);
  const [classesMap, setClassesMap] = useState<Record<string, any>>({});
  const [streamsMap, setStreamsMap] = useState<Record<string, any>>({});
  const [feeMap, setFeeMap] = useState<Record<string, any>>({});
  const [feeDataVerified,setFeeDataVerified]=useState(false);
  const [feeLoading,setFeeLoading]=useState(true);
  const feeIdentity=useRef(new Map<string,string>());
  const refreshQueue=useRef(createRosterRefreshQueue());
  const directorySequence=useRef(0),directoryReady=useRef(false),writing=useRef(false),alive=useRef(true);
  const confirmedRows=useRef<RosterEntry[]>([]),confirmedProfiles=useRef<Record<string,any>>({});
  const [hasSnapshot,setHasSnapshot]=useState(false);
  const [loadError,setLoadError]=useState('');
  const [classesList, setClassesList] = useState<any[]>([]);
  const [streamsList, setStreamsList] = useState<any[]>([]);
  const [streamSubjects, setStreamSubjects] = useState<StreamSubjectMapping[]>([]);
  const [loading, setLoading] = useState(true);
  const feeStatusFor=(entry:RosterEntry)=>{
    const exact=Boolean(entry.profile_id&&feeIdentity.current.get(entry.id)===entry.profile_id);
    return getRosterFeeStatus(Boolean(entry.profile_id&&entry.role==='student'&&profilesMap[entry.profile_id]?.role==='student'),feeDataVerified&&exact,feeLoading||(loading&&!exact),entry.profile_id?feeMap[entry.profile_id]:undefined);
  };
  const [mutationBusy,setMutationBusy]=useState(false);
  const directoryUsable=hasSnapshot&&!loading&&!loadError&&!mutationBusy;

  // Tab section: merged segmented tabs
  const [activeSection, setActiveSection] = useState<'admins' | 'students' | 'teachers'>(()=>searchParams.get('section')==='teachers'?'teachers':searchParams.get('section')==='admins'?'admins':'students');

  // Filters/Search
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Row Dropdown menu state
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Detail Drawer state (opens when clicking a row or selecting 'View Details')
  const [detailEntry, setDetailEntry] = useState<RosterEntry | null>(null);

  // Form Drawer states (Add/Edit Teacher)
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<'add_teacher' | 'edit'>('add_teacher');
  const [selectedEntry, setSelectedEntry] = useState<RosterEntry | null>(null);

  // Form Fields
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSaving, setFormSaving] = useState(false);
  const [processingIds, setProcessingIds] = useState<Record<string, boolean>>({});

  // Edit Student Profile Modal States
  const [editStudentModalOpen, setEditStudentModalOpen] = useState(false);
  const [editStudentEntry, setEditStudentEntry] = useState<RosterEntry | null>(null);
  const [editStudentName, setEditStudentName] = useState('');
  const [editStudentEmail, setEditStudentEmail] = useState('');
  const originalAcademic = useRef('');
  const originalFee = useRef('');
  const feeChoiceTouched=useRef(false);
  const originalFeeReview=useRef<FeeReviewSnapshot|null>(null);
  const [editStudentBoard, setEditStudentBoard] = useState<BoardId>('fbise');
  const [editStudentClass, setEditStudentClass] = useState('');
  const [editStudentStreamId, setEditStudentStreamId] = useState('');
  const [editStudentFeeStatus, setEditStudentFeeStatus] = useState<'unpaid' | 'pending' | 'paid'>('unpaid');
  const [editStudentEnrollmentMode, setEditStudentEnrollmentMode] = useState<'all' | 'custom'>('all');
  const [editStudentSubjects, setEditStudentSubjects] = useState<string[]>([]);
  const [editStudentError, setEditStudentError] = useState<string | null>(null);
  const [editStudentSaving, setEditStudentSaving] = useState(false);

  // Delete Modal States with typed-name confirmation
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [entryToDelete, setEntryToDelete] = useState<RosterEntry | null>(null);
  const [deleteConfirmNameInput, setDeleteConfirmNameInput] = useState('');
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);

  // Scroll locking hooks
  useModalScrollLock(editStudentModalOpen);
  useModalScrollLock(drawerOpen);
  useModalScrollLock(Boolean(detailEntry));
  useModalScrollLock(deleteModalOpen);

  // Close row menu on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setActiveMenuId(null);
      }
    };
    if (activeMenuId) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [activeMenuId]);

  const loadData = async () => {
    if(writing.current||!alive.current)return;
    const seq=++directorySequence.current;directoryReady.current=false;
    setLoading(true);setLoadError('');setFeeLoading(true);setFeeDataVerified(false);
    await refreshQueue.current.run(async()=>{
    if(!alive.current||seq!==directorySequence.current)return;
    try{
      await requireDirectoryAdmin(owner);
      if(!alive.current||seq!==directorySequence.current)return;
      const identity=Promise.all([
        getAllRoster(),
        readCompleteDirectory<any>((from,to)=>supabase.from('profiles').select('*',{count:'exact'}).order('id').range(from,to)),
      ]);
      const feeRead=readRosterFeeDirectory(supabase).then(rows=>({rows,ok:true as const})).catch(error=>{console.warn('[RosterManager] Fee status read not verified:',rosterFeeReadFailure(error));return {rows:[],ok:false as const};});
      // Do not wait on unrelated taxonomy/archive queries to present an exact
      // linked student's newly verified payment status. Mutation readiness still
      // requires the entire directory read and fresh identity to finish.
      const feeReady=publishRosterFeeSnapshot(identity,feeRead,()=>alive.current&&seq===directorySequence.current,([freshRoster,freshProfiles],fees)=>{
        feeIdentity.current=verifiedRosterFeeIdentity(freshRoster,freshProfiles);
        if(fees.ok)setFeeMap(Object.fromEntries(fees.rows.map(f=>[f.student_id,f])));
        setFeeDataVerified(fees.ok);setFeeLoading(false);
      });
      const [[rosterData,profiles],offeringsData,cList,sList,subjectMappings,archiveResult]=await Promise.all([
        identity,
        getCompleteAdminOfferings(),
        readCompleteDirectory<any>((from,to)=>supabase.from('classes').select('*',{count:'exact'}).order('id').range(from,to)),
        readCompleteDirectory<any>((from,to)=>supabase.from('streams').select('*',{count:'exact'}).order('id').range(from,to)),
        readCompleteDirectory<StreamSubjectMapping>((from,to)=>(supabase as any).from('stream_subjects').select('stream_id,subject_id',{count:'exact'}).order('stream_id').order('subject_id').range(from,to),row=>`${row.stream_id}:${row.subject_id}`),
        listUnlinkedTeacherProfileArchives().then(rows=>({rows,ok:true as const})).catch(()=>({rows:[],ok:false as const})),
        feeReady,
      ]);
      if(!alive.current||seq!==directorySequence.current)return;
      // Every displayed linked account must still match the authoritative profile identity.
      const pMap=Object.fromEntries(profiles.map(p=>[p.id,p]));
      // Orphaned/conflicting entries remain visible for review; never authorize an action by guessing identity.
      confirmedRows.current=rosterData;confirmedProfiles.current=pMap;
      setRoster(rosterData);setOfferings(offeringsData);setProfilesMap(pMap);
      setClassesList(cList);setStreamsList(sList);setStreamSubjects(subjectMappings);setClassesMap(Object.fromEntries(cList.map(c=>[c.id,c])));setStreamsMap(Object.fromEntries(sList.map(c=>[c.id,c])));
      setVerifiedStudentCount(registeredStudentCount(profiles));
      if(archiveResult.ok)setProfileArchiveMap(Object.fromEntries(archiveResult.rows.map(row=>[row.profile_id,row.archived_at])));
      setArchiveAvailable(archiveResult.ok);
      setDetailEntry(prev=>prev?rosterData.find(r=>r.id===prev.id)||null:null);
      setHasSnapshot(true);directoryReady.current=true;
    }catch(error){
      if(!alive.current||seq!==directorySequence.current)return;
      console.error('Roster directory read failed:',error);
      // A still-running fee read must never publish after a directory error.
      directorySequence.current++;directoryReady.current=false;
      setLoadError('Roster data could not be verified. Account changes are paused.');
      setFeeDataVerified(false);setFeeLoading(false);setLoading(false);
    }finally{if(alive.current&&seq===directorySequence.current){setLoading(false);setFeeLoading(false);}}
    });
  };
  const canUseDirectory=(entry?:RosterEntry)=>{
    if(!alive.current||!directoryReady.current||writing.current){toast.error('Roster data is not verified. Please wait or try again.');return false;}
    if(entry){const now=confirmedRows.current.find(r=>r.id===entry.id);
      if(entry.directory_only&&!entry.unlinked_teacher_profile&&!entry.unlinked_teacher_directory){toast.error('This entry has no roster record to change. Prepare its account link first.');return false;}
      if(entry.directory_conflict||now?.directory_conflict){toast.error('Multiple directory records claim this account. Review the link before changing it.');return false;}
      if(entry.profile_id&&!linkedRosterProfile(entry,confirmedProfiles.current)){toast.error('The linked account or role cannot be verified. Prepare the correct account before changing access.');return false;}
      if(!now||now.profile_id!==entry.profile_id||now.role!==entry.role||Boolean(now.suspended)!==Boolean(entry.suspended)||Boolean(now.fee_suspended)!==Boolean(entry.fee_suspended)||Boolean(now.unlinked_teacher_profile)!==Boolean(entry.unlinked_teacher_profile)||Boolean(now.unlinked_teacher_directory)!==Boolean(entry.unlinked_teacher_directory)){
        toast.error('Account identity or access changed. Reopen the action.');return false;
      }
    }
    return true;
  };
  const beginMutation=(entry?:RosterEntry)=>{
    if(!canUseDirectory(entry))return false;
    writing.current=true;directoryReady.current=false;directorySequence.current++;setMutationBusy(true);return true;
  };
  const finishMutation=()=>{
    writing.current=false;if(alive.current){setMutationBusy(false);void loadData();}
  };
  useEffect(()=>{alive.current=true;void loadData();return()=>{alive.current=false;directoryReady.current=false;directorySequence.current++;refreshQueue.current.cancel();};},[owner]);
  useRealtimeTable({table:'roster',onAny:loadData});useRealtimeTable({table:'profiles',onAny:loadData});useRealtimeTable({table:'teachers',onAny:loadData});
  useRealtimeTable({table:'fee_statuses',onAny:loadData,debounceMs:200});
  useRealtimeTable({table:'class_offerings',onAny:loadData});

  const openAddTeacher = () => {
    if(!canUseDirectory())return;
    setSelectedEntry(null);
    setEmail('');
    setFullName('');
    setPhone('');
    setSelectedClasses([]);
    setFormError(null);
    setDrawerMode('add_teacher');
    setDrawerOpen(true);
  };

  const openEdit = (entry: RosterEntry) => {
    if(!canUseDirectory(entry)||entry.directory_only){toast.error('Prepare the roster link before editing the account.');return;}
    setSelectedEntry(entry);
    setEmail(entry.email);
    setFullName(entry.full_name);
    setPhone('');
    setFormError(null);
    setDrawerMode('edit');
    if (entry.role === 'student') {
      setSelectedClass(entry.class_ids[0] || '');
    } else {
      const assignedFromOfferings = offerings
        .filter(o => {
          const tId = o.teacher_id || o.teacher?.id;
          return tId && (tId === entry.id || tId === entry.profile_id);
        })
        .map(o => o.id);
      const combined = Array.from(new Set([...(entry.class_ids || []), ...assignedFromOfferings]));
      setSelectedClasses(combined);
    }
    setDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const emailTrim = email.trim().toLowerCase();
    const nameTrim = fullName.trim();
    const phoneTrim = phone.trim();

    if (!emailTrim || !nameTrim) {
      setFormError('Please fill out all required fields.');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrim)) {
      setFormError('Please enter a valid email address.');
      return;
    }

    let normalizedPhone: string | undefined = undefined;
    if (phoneTrim) {
      const phoneValidation = validatePakistaniPhoneNumber(phoneTrim, false);
      if (!phoneValidation.isValid) {
        setFormError(phoneValidation.error);
        return;
      }
      normalizedPhone = phoneValidation.normalized;
    }

    if(!beginMutation(drawerMode==='edit'?selectedEntry||undefined:undefined))return;
    setFormSaving(true);

    try {
      if (drawerMode === 'edit' && selectedEntry) {
        const studentClass = selectedClass;
        if(selectedEntry.role==='student'&&!studentClass)throw new Error('Select the intended class first.');
        const classesToSave = selectedEntry.role === 'student' ? [studentClass] : selectedClasses;
        const teacherTargetId = selectedEntry.role === 'teacher' ? (selectedEntry.profile_id || selectedEntry.id) : undefined;
        
        await updateRosterEntry(selectedEntry.id, classesToSave, teacherTargetId);
        
        if (selectedEntry.role === 'teacher' && classesToSave.length >= 2 && teacherTargetId) {
          try {
            const { data: assignedSlots } = await (supabase as any)
              .from('class_slots')
              .select('id, offering_id, start_time, offering:class_offerings(*)')
              .in('offering_id', classesToSave);

            if (assignedSlots && assignedSlots.length >= 2) {
              const byTime = new Map<string, any[]>();
              assignedSlots.forEach((s: any) => {
                if (s.start_time) {
                  const arr = byTime.get(s.start_time) || [];
                  arr.push(s);
                  byTime.set(s.start_time, arr);
                }
              });

              byTime.forEach((group, time) => {
                if (group.length >= 2) {
                  const [h, m] = time.split(':').map(Number);
                  const period = h >= 12 ? 'PM' : 'AM';
                  const h12 = h % 12 || 12;
                  const timeFormatted = `${h12}:${String(m).padStart(2, '0')} ${period}`;
                  const names = group.map((s: any) => {
                    const subj = s.offering?.subject_name || 'Class';
                    const gr = s.offering?.grade || '';
                    return gr ? `${subj} (Gr. ${gr})` : subj;
                  });
                  notifyTeacherOverlappingClasses(
                    teacherTargetId,
                    names,
                    timeFormatted,
                    `assign_${Date.now()}`
                  );
                }
              });
            }
          } catch (slotErr) {
            console.warn('[RosterManagerPage] overlap check warning:', slotErr);
          }
        }

        toast.success('Roster entry updated successfully.');
        setDrawerOpen(false);
      } else {
        const role = 'teacher';
        const existingRosterMatch = roster.find(r => r.email.trim().toLowerCase() === emailTrim);
        const classesToSave = selectedClasses.length ? selectedClasses : (existingRosterMatch?.role==='teacher' ? existingRosterMatch.class_ids : []);
        if (existingRosterMatch?.role === 'admin') {
          setFormError('This email belongs to a protected administrator account.');
          setFormSaving(false);
          return;
        }

        const isPromotion = existingRosterMatch?.role === 'student';
        const newEntry = await addRosterEntry(emailTrim, nameTrim, role, classesToSave, normalizedPhone);
        
        if(newEntry.staff_preparation_pending) toast.info('Teacher roster saved. After the teacher confirms their email, prepare this same address again if staff verification is requested.');
        else toast.success(isPromotion?'Existing account updated to teacher successfully.':existingRosterMatch?.role==='teacher'?'Teacher login preparation confirmed.':'Teacher added to roster successfully.');
        setDrawerOpen(false);
      }
    } catch (err: any) {
      setFormError(err.message || 'An error occurred while saving.');
      toast.error(err.message || 'Failed to save roster entry.');
    } finally {
      setFormSaving(false);finishMutation();
    }
  };

  const handleToggleAccess = async (entry: RosterEntry) => {
    if(entry.directory_only||entry.unlinked_teacher_profile||entry.unlinked_teacher_directory){toast.error('Prepare or archive the directory entry before changing access.');return;}
    if(!beginMutation(entry))return;
    setProcessingIds(prev => ({ ...prev, [entry.id]: true }));
    try {
      const nextSuspendedState = !entry.suspended;
      await toggleRosterAccess(entry.id, nextSuspendedState,entry);
      setRoster(prev => prev.map(r => r.id === entry.id ? { ...r, suspended: nextSuspendedState } : r));
      if (detailEntry?.id === entry.id) {
        setDetailEntry(prev => prev ? { ...prev, suspended: nextSuspendedState } : null);
      }
      toast.success(nextSuspendedState ? 'Roster access suspended.' : 'Roster access restored.');
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Failed to update roster access.');
    } finally {
      setProcessingIds(prev => ({ ...prev, [entry.id]: false }));finishMutation();
    }
  };

  const handleToggleFeeAccess = async (entry: RosterEntry) => {
    if(!feeDataVerified){toast.error('Current fee records are not verified.');return;}
    if(!beginMutation(entry))return;
    setProcessingIds(prev => ({ ...prev, [entry.id]: true }));
    try {
      const nextFeeSuspendedState = !entry.fee_suspended;
      await toggleFeeSuspension(entry.id, nextFeeSuspendedState,entry);
      setRoster(prev => prev.map(r => r.id === entry.id ? { 
        ...r, 
        fee_suspended: nextFeeSuspendedState,
        awaiting_termination: nextFeeSuspendedState ? r.awaiting_termination : false
      } : r));
      if (detailEntry?.id === entry.id) {
        setDetailEntry(prev => prev ? { ...prev, fee_suspended: nextFeeSuspendedState } : null);
      }
      toast.success(nextFeeSuspendedState ? 'Billing lock applied.' : 'Billing lock removed.');
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Failed to update billing access.');
    } finally {
      setProcessingIds(prev => ({ ...prev, [entry.id]: false }));finishMutation();
    }
  };

  const handleSetStudentFeeStatus = async (
    entry: RosterEntry,
    newStatus: 'unpaid' | 'pending' | 'paid',
    customNote?: string
  ) => {
    const expected=feeStatusFor(entry);
    if(expected==='unknown'||expected==='checking'){toast.error('Fee status unavailable. Verify accounts before changing payment.');return;}
    if(!beginMutation(entry))return;
    setProcessingIds(prev=>({...prev,[entry.id]:true}));
    try{
      const studentId=await requireRosterStudentProfile(entry);
      const note=customNote||`Admin override: Set to ${newStatus.toUpperCase()} from Roster Manager.`;
      const result=expected==='pending'&&newStatus!=='pending'?await reviewPendingPayment(studentId,newStatus,note,captureFeeReview(feeMap[studentId])):await updateFeeStatus(studentId,newStatus,note,undefined,expected==='unrecorded'?null:expected);
      const confirmedFee=await getFeeStatus(studentId);
      if(confirmedFee?.student_id!==studentId||confirmedFee.status!==newStatus)throw new Error('The requested payment status is not confirmed. Refresh and review the current payment record.');
      let warning=result.auditNoteSaved?'':'Payment saved, but the optional audit note could not be recorded.';
      if(newStatus==='paid'){
        try{
          await clearPaidStudentFeeLock(studentId);
          setRoster(prev=>prev.map(r=>r.id===entry.id?{...r,fee_suspended:false,awaiting_termination:false}:r));
          setDetailEntry(prev=>prev?.id===entry.id?{...prev,fee_suspended:false,awaiting_termination:false}:prev);
        }catch(err){const latest=await getFeeStatus(studentId);if(latest?.student_id!==studentId||latest.status!=='paid')throw new Error('Payment status changed while verifying. Refresh and review the current payment record.');warning+=' Payment saved, but fee lock release was not confirmed. Refresh roster.';}
      }
      if(warning)toast.error(warning.trim());
      else toast.success(`Access for ${entry.full_name} set to ${newStatus.toUpperCase()}.`);
    }catch(err:any){toast.error(err.message||'Failed to update access status.');}
    finally{setProcessingIds(prev=>({...prev,[entry.id]:false}));finishMutation();}
  };
  const handleApprovePayment = async (entry:RosterEntry) => {
    if(feeStatusFor(entry)!=='pending'){toast.error('Payment is no longer awaiting review. Refresh.');return;}
    await handleSetStudentFeeStatus(entry,'paid','Payment approved by administrator from Roster Manager.');
  };

  const triggerDelete = (entry: RosterEntry) => {
    if(!canUseDirectory(entry))return;
    if(entry.unlinked_teacher_profile && !archiveAvailable) {toast.error('Archive status unavailable. Refresh before changing it.');return;}
    if(!entry.unlinked_teacher_profile&&!entry.unlinked_teacher_directory&&(entry.profile_id||entry.class_ids?.length||entry.fee_suspended||entry.awaiting_termination)){toast.error('Linked or previously used accounts cannot be permanently removed here. Suspend access instead; history is retained.');return;}
    if (entry.role === 'admin') {
      toast.error('Protected administrator accounts cannot be deleted.');
      return;
    }
    setEntryToDelete(entry);
    setDeleteConfirmNameInput('');
    setDeleteModalOpen(true);
    setActiveMenuId(null);
  };

  const confirmDelete = async () => {
    if (!entryToDelete) return;
    const requiredName = (entryToDelete.full_name || '').trim().toLowerCase();
    const enteredName = deleteConfirmNameInput.trim().toLowerCase();
    if (enteredName !== requiredName) {
      toast.error('The entered name does not match. Deletion cancelled.');
      return;
    }

    if(!beginMutation(entryToDelete))return;
    setDeleteSubmitting(true);
    try {
      if(entryToDelete.unlinked_teacher_directory){
        await setTeacherDirectoryArchive(entryToDelete.id,true);
        setRoster(prev=>prev.filter(r=>r.id!==entryToDelete.id));
        setDeleteModalOpen(false);setEntryToDelete(null);setDeleteConfirmNameInput('');setDetailEntry(null);
        toast.success('Unlinked teacher directory entry archived. Account records retained.');
        return;
      }
      if(entryToDelete.unlinked_teacher_profile) {
        if(!entryToDelete.profile_id || !archiveAvailable) throw new Error('Profile archive status unavailable.');
        const profileId=entryToDelete.profile_id;
        const archivedAt=await setUnlinkedTeacherProfileArchive(profileId,!profileArchiveMap[profileId]);
        setProfileArchiveMap(prev=>{const next={...prev};if(archivedAt)next[profileId]=archivedAt;else delete next[profileId];return next;});
        setDeleteModalOpen(false);setEntryToDelete(null);setDeleteConfirmNameInput('');setDetailEntry(null);
        toast.success(archivedAt?'Unlinked teacher entry archived; account and history retained.':'Unlinked teacher entry restored.');
        return;
      }
      await deleteRosterEntry(entryToDelete,deleteConfirmNameInput);
      setRoster(prev => prev.filter(r => r.id !== entryToDelete.id));

      if (detailEntry?.id === entryToDelete.id) {
        setDetailEntry(null);
      }

      toast.success(`Unused roster entry for ${entryToDelete.full_name} was removed.`);
      setDeleteModalOpen(false);
      setEntryToDelete(null);
      setDeleteConfirmNameInput('');
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Failed to delete roster entry.');
    } finally {
      setDeleteSubmitting(false);finishMutation();
    }
  };

  const toggleClassSelect = (cid: string) => {
    setSelectedClasses(prev => 
      prev.includes(cid) ? prev.filter(id => id !== cid) : [...prev, cid]
    );
  };

  const copyToClipboard = (idText: string) => {
    navigator.clipboard.writeText(idText);
    setCopiedId(idText);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Helper getters for enrichment
  const getPhone = (entry:RosterEntry) => entry.phone||linkedRosterProfile(entry,profilesMap)?.phone||'—';

  const getClassGrade = (entry: RosterEntry) => {
    const p = linkedRosterProfile(entry,profilesMap);
    if (p?.class_id && classesMap[p.class_id]) {
      const cls = classesMap[p.class_id];
      const bDef = getBoardDef(cls.board_id);
      const bName = bDef?.shortName || bDef?.name || cls.board?.name || cls.board_id?.toUpperCase() || 'Curriculum';
      return `${cls.display_name} (${bName})`;
    }

    const teacherOff = offerings.find(o => {
      const tId = o.teacher_id || o.teacher?.id;
      return (tId && (tId === entry.id || tId === entry.profile_id)) || (entry.class_ids && entry.class_ids.includes(o.id));
    });
    if (teacherOff) {
      const rawBoard = String(teacherOff.board_id || teacherOff.board || '').toLowerCase();
      const matched = BOARDS.find((b) => b.id === rawBoard || rawBoard.includes(b.id));
      const bName = matched?.shortName || (rawBoard.includes('federal') ? 'FBISE' : 'General');
      return `Grade ${teacherOff.grade} (${teacherOff.subject_name} · ${bName})`;
    }

    if (entry.class_ids?.length > 0) {
      if (classesMap[entry.class_ids[0]]) {
        const cls = classesMap[entry.class_ids[0]];
        const bDef = getBoardDef(cls.board_id);
        const bName = bDef?.shortName || bDef?.name || cls.board?.name || cls.board_id?.toUpperCase() || 'Curriculum';
        return `${cls.display_name} (${bName})`;
      }
      const firstOff = offerings.find(o => o.id === entry.class_ids[0]);
      if (firstOff) return `Grade ${firstOff.grade} (${firstOff.subject_name})`;
    }
    return 'Not Assigned';
  };

  const getShortClassGrade = (entry: RosterEntry) => {
    const full = getClassGrade(entry);
    if (!full || full === 'Not Assigned') return full;
    const stream = getStream(entry);
    const p = linkedRosterProfile(entry,profilesMap);
    const bDef = getBoardDef(classesMap[p?.class_id]?.board_id || p?.board_id || p?.board);
    return formatShortClassAndBoard({
      gradeName: full,
      boardName: bDef?.shortName || full,
      streamName: stream,
    });
  };

  const getStream = (entry: RosterEntry) => {
    const p = linkedRosterProfile(entry,profilesMap);
    if (p?.role==='student') {
      const cls=resolveRosterClass(classesList,p.class_id,entry.class_ids);
      const sid=resolveRosterStream(cls?.id||'',streamsList,p.stream_id,p.stream);
      if(sid && sid!==UNRESOLVED_STREAM && streamsMap[sid])return streamsMap[sid].name;
      return sid===UNRESOLVED_STREAM ? 'Stream needs review' : 'General Stream';
    }
    if (p?.stream_id && streamsMap[p.stream_id]) {
      return streamsMap[p.stream_id].name;
    }
    if (p?.stream) {
      return p.stream.split('-').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    }
    return 'General Stream';
  };

  // Get assigned offering list for a teacher
  const getTeacherAssignedOfferings = (entry: RosterEntry) => {
    const assignedOfferingIds = new Set<string>(entry.class_ids || []);
    offerings.forEach(o => {
      const tId = o.teacher_id || o.teacher?.id;
      if (tId && (tId === entry.id || tId === entry.profile_id)) {
        assignedOfferingIds.add(o.id);
      }
    });

    return Array.from(assignedOfferingIds)
      .map(id => offerings.find(o => o.id === id))
      .filter((o): o is ClassOffering => Boolean(o));
  };

  // Render teacher class chips with clean truncation (first 2 + '+N more')
  const renderTeacherClasses = (entry: RosterEntry, inDrawer = false) => {
    const teacherOfferings = getTeacherAssignedOfferings(entry);

    if (teacherOfferings.length === 0) {
      return <span className="text-zinc-400 italic text-[11px]">No classes assigned</span>;
    }

    const maxShown = inDrawer ? 100 : 2;
    const shown = teacherOfferings.slice(0, maxShown);
    const remainingCount = teacherOfferings.length - maxShown;

    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {shown.map(off => {
          const rawBoard = String(off.board_id || off.board || off.class?.board_id || '').toLowerCase();
          const isIelts = rawBoard === 'ielts' || (off.subject_name || '').toLowerCase().includes('ielts');
          const matched = BOARDS.find((b) => b.id === rawBoard || rawBoard.includes(b.id));
          const boardName = isIelts ? 'IELTS' : (matched?.shortName || 'FBISE');

          return (
            <span 
              key={off.id}
              className={`inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap shadow-2xs ${
                isIelts 
                  ? 'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800' 
                  : 'bg-zinc-100 text-zinc-800 border-zinc-200 dark:bg-neutral-800 dark:text-neutral-200 dark:border-neutral-700'
              }`}
            >
              {off.subject_name || 'Class'} {off.grade ? `(Gr. ${off.grade} · ${boardName})` : `(${boardName})`}
            </span>
          );
        })}
        {!inDrawer && remainingCount > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setDetailEntry(entry);
            }}
            className="inline-flex items-center text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800 transition-colors"
            title="Click to view all assigned classes in detail drawer"
          >
            +{remainingCount} more
          </button>
        )}
      </div>
    );
  };

  // Student Edit and Access Actions
  const openEditStudent = (entry: RosterEntry) => {
    if(!canUseDirectory(entry)||entry.directory_only)return;
    const p = linkedRosterProfile(entry,profilesMap);

    if(!p||p.role!=='student'){toast.error('Student account link is unavailable.');return;}
    setEditStudentEntry(entry);
    setEditStudentName(p?.full_name || entry.full_name || '');
    setEditStudentEmail(entry.email || p?.email || '');

    const currentClass = resolveRosterClass(classesList,p.class_id,entry.class_ids);
    const rawBoard = String(currentClass?.board_id || p.board_id || p.board || '').toLowerCase();
    const boardVal = (BOARDS.some(b=>b.id===rawBoard) ? rawBoard : '') as BoardId;
    const classId = currentClass?.id || '';
    const streamId = resolveRosterStream(classId, streamsList, p.stream_id, p.stream);
    setEditStudentBoard(boardVal);
    setEditStudentClass(classId);
    setEditStudentStreamId(streamId);

    const profileIdForFee = p?.id || entry.profile_id || entry.id;
    const currentFeeStatus = feeStatusFor(entry);
    feeChoiceTouched.current=false;
    setEditStudentFeeStatus((['checking','unknown','unrecorded'].includes(currentFeeStatus)?'unpaid':currentFeeStatus) as 'unpaid' | 'pending' | 'paid');

    const mode = p.plan_type==='custom'?'custom':'all';
    const chosen = mode==='custom' && Array.isArray(p.subjects) ? p.subjects : [];
    setEditStudentEnrollmentMode(mode);
    setEditStudentSubjects(chosen);
    originalAcademic.current=JSON.stringify([boardVal,classId,streamId,mode,[...chosen].sort()]);
    originalFee.current=['checking','unknown','unrecorded'].includes(currentFeeStatus)?'':currentFeeStatus;
    originalFeeReview.current=captureFeeReview(entry.profile_id?feeMap[entry.profile_id]:null);
    setEditStudentError(null);
    setEditStudentModalOpen(true);
  };

  const changeModalSelection = (classId: string, streamId: string) => {
    setEditStudentClass(classId);
    setEditStudentStreamId(streamId);
    const available = rosterPlanSubjects(classId, streamId, streamsList, streamSubjects, offerings);
    setEditStudentSubjects(prev=>retainRosterSubjects(prev, available));
  };

  const handleBoardChangeInModal = (newBoard: BoardId) => {
    setEditStudentBoard(newBoard);
    const target = classForBoardChange(classesList, newBoard, editStudentClass);
    changeModalSelection(target,streamForClassChange(target,streamsList,editStudentStreamId));
  };

  const handleClassChangeInModal = (newClassId: string) => {
    changeModalSelection(newClassId, streamForClassChange(newClassId,streamsList,editStudentStreamId));
  };

  const handleSaveStudentProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editStudentEntry) return;
    setEditStudentError(null);

    const nameTrim = editStudentName.trim();
    if (!nameTrim) { setEditStudentError('Please enter the student’s full name.'); return; }
    const desired=JSON.stringify([editStudentBoard,editStudentClass,editStudentStreamId,editStudentEnrollmentMode,[...editStudentSubjects].sort()]);
    const academicChanged=desired!==originalAcademic.current;
    if (academicChanged) {
      const invalid = rosterPlanError(editStudentEnrollmentMode,editStudentSubjects,availableModalSubjects);
      if (invalid || !classesList.some(c=>c.id===editStudentClass && c.board_id===editStudentBoard)) {
        setEditStudentError(invalid || 'Select a valid board and class.');return;
      }
    }
    if(!beginMutation(editStudentEntry))return;
    setEditStudentSaving(true);
    let profileSaved=false;
    try {
      const { data: entry, error: entryError } = await (supabase as any).from('roster')
        .select('id,profile_id,role,full_name').eq('id',editStudentEntry.id).single();
      if(entryError || entry?.role !== 'student' || !entry.profile_id || entry.profile_id!==editStudentEntry.profile_id) throw new Error('Student roster/profile link could not be verified.');
      const { data: profile, error: profileError } = await (supabase as any).from('profiles')
        .select('id,role,full_name').eq('id',entry.profile_id).single();
      if(profileError || profile?.role !== 'student') throw new Error('Student profile could not be verified.');
      if (academicChanged) {
        await saveStudentRosterAcademics({rosterId:entry.id,profileId:profile.id,name:nameTrim,
          boardId:editStudentBoard,classId:editStudentClass,streamId:editStudentStreamId,
          planType:editStudentEnrollmentMode,subjects:editStudentSubjects});
        originalAcademic.current=desired;
      } else {
        if(profile.full_name !== nameTrim) {
          const {data,error} = await (supabase as any).from('profiles').update({full_name:nameTrim}).eq('id',profile.id).select('id,full_name').single();
          if(error || data?.full_name!==nameTrim) throw new Error('Student name update could not be confirmed.');
        }
        if(entry.full_name !== nameTrim) {
          const {data,error}=await (supabase as any).from('roster').update({full_name:nameTrim}).eq('id',entry.id).select('id,full_name').single();
          if(error || data?.full_name!==nameTrim) throw new Error('Roster name synchronization not confirmed. Refresh before retrying.');
        }
      }
      profileSaved=true;
      const payment=await verifyRosterFeeIntent({touched:feeChoiceTouched.current,verified:feeDataVerified,
        studentId:profile.id,original:originalFee.current,selected:editStudentFeeStatus,
        write:async()=>{
          if(!feeDataVerified)throw new Error('Fee status unavailable. Refresh before changing payment.');
          await requireRosterStudentProfile(editStudentEntry);
          return originalFee.current==='pending'&&editStudentFeeStatus!=='pending'?await reviewPendingPayment(profile.id,editStudentFeeStatus,'Admin updated payment status via roster.',originalFeeReview.current):await updateFeeStatus(profile.id,editStudentFeeStatus,'Admin updated payment status via roster.',undefined,originalFee.current);
        },read:async()=>{await requireRosterStudentProfile(editStudentEntry);return getFeeStatus(profile.id);}});
      if(payment.kind==='none')toast.success('Student profile changes saved. Payment status was not changed.');
      else {
        if(payment.kind==='changed'&&payment.status==='paid'){
          try{await clearPaidStudentFeeLock(profile.id);}catch{const latest=await getFeeStatus(profile.id);if(latest?.student_id!==profile.id||latest.status!=='paid')throw new Error('Payment status changed while verifying. Refresh and review the current payment record.');toast.error('Payment status was verified as paid; fee lock release could not be verified. Review roster.');}
        }
        originalFee.current=payment.status;
        feeChoiceTouched.current=false;
        if(!payment.auditNoteSaved)toast.error('Payment saved; optional audit note was not confirmed.');
        toast.success(payment.kind==='changed'?`Student profile and payment status (${payment.status.toUpperCase()}) saved and verified.`:`Student profile saved. Payment status remains ${payment.status.toUpperCase()} (verified; no change).`);
      }
      setEditStudentModalOpen(false);
    } catch (err: any) {
      console.error('handleSaveStudentProfile error:', err);
      const message=profileSaved?`Profile changes saved; payment change was not confirmed. ${err.message||'Refresh before retrying.'}`:err.message||'Failed to update student profile.';
      setEditStudentError(message);
      toast.error(message);
    } finally {
      setEditStudentSaving(false);finishMutation();
    }
  };

  // Section counts
  const adminCount = useMemo(() => new Set(roster.filter(r => r.role === 'admin').map(r=>r.profile_id||r.id)).size, [roster]);
  const studentCount = verifiedStudentCount;
  const teacherCount = useMemo(() => new Set(roster.filter(r=>r.role==='teacher'&&!r.unlinked_teacher_profile).map(r=>r.profile_id||r.id)).size,[roster]);

  // Filtered Roster
  const filteredRoster = useMemo(() => {
    return roster.filter(entry => {
      // Role match
      if (activeSection === 'admins' && entry.role !== 'admin') return false;
      if (activeSection === 'students' && entry.role !== 'student') return false;
      if (activeSection === 'teachers' && entry.role !== 'teacher') return false;
      const archived=Boolean(entry.unlinked_teacher_profile && entry.profile_id && profileArchiveMap[entry.profile_id]);
      if(activeSection==='teachers') {
        if(statusFilter==='archived' ? !archived : archived) return false;
        if(statusFilter==='unlinked' && !entry.unlinked_teacher_profile && !entry.unlinked_teacher_directory) return false;
        if(statusFilter==='all' && entry.unlinked_teacher_profile) return false;
        if(statusFilter==='active' && entry.unlinked_teacher_profile) return false;
      }

      const matchedProfile = linkedRosterProfile(entry,profilesMap);
      const hasProfile = Boolean(matchedProfile);
      const isOnboardingComplete = Boolean(matchedProfile?.onboarding_complete);
      const isSuspended = entry.suspended === true;

      // Status Filter logic
      if (statusFilter !== 'all') {
        if (activeSection === 'teachers') {
          if (statusFilter === 'active' && (isSuspended||!hasProfile||entry.directory_conflict)) return false;
          if (statusFilter === 'suspended' && !isSuspended) return false;
          if (statusFilter === 'not_signed_in' && hasProfile&&!entry.directory_conflict) return false;
          if (statusFilter === 'no_classes') {
            const assigned = getTeacherAssignedOfferings(entry);
            if (assigned.length > 0) return false;
          }
        } else if (activeSection === 'students') {
          const profileIdForFee = matchedProfile?.id || entry.profile_id || entry.id;
          const feeStatusVal = feeStatusFor(entry);
          
          if (statusFilter === 'active' && (isSuspended || feeStatusVal !== 'paid')) return false;
          if (statusFilter === 'suspended' && !isSuspended) return false;
          if (statusFilter === 'pending_review' && feeStatusVal !== 'pending') return false;
          if (statusFilter === 'pending_payment' && feeStatusVal !== 'unpaid') return false;
          if (statusFilter === 'not_signed_in' && (hasProfile && isOnboardingComplete)) return false;
        } else if (activeSection === 'admins') {
          if (statusFilter === 'active' && isSuspended) return false;
          if (statusFilter === 'suspended' && !isSuspended) return false;
        }
      }

      // Search matching
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const nameMatch = (entry.full_name || '').toLowerCase().includes(q);
        const emailMatch = (entry.email || '').toLowerCase().includes(q);
        const phoneMatch = getPhone(entry).toLowerCase().includes(q);
        const idMatch = (entry.id || '').toLowerCase().includes(q) || formatStudentId(entry.id).toLowerCase().includes(q);
        const examinationBoardMatch=entry.role==='student'&&isProvincialCurriculum(matchedProfile?.board_id)&&examinationBoardLabel(matchedProfile?.board_id,matchedProfile?.examination_board).toLowerCase().includes(q);
        return nameMatch || emailMatch || phoneMatch || idMatch || examinationBoardMatch;
      }

      return true;
    });
  }, [roster, activeSection, statusFilter, searchTerm, profilesMap, feeMap, offerings, profileArchiveMap,feeDataVerified,feeLoading,loading]);

  // Board offerings for teacher provisioning
  const regularBoards = useMemo(() => {
    return BOARDS.filter(b => b.id !== 'ielts');
  }, []);

  const boardOfferingsMap = useMemo(() => {
    const map: Record<string, ClassOffering[]> = {};
    regularBoards.forEach(b => {
      map[b.id] = offerings.filter(o => {
        const rawBoard = String(o.board_id || o.board || o.class?.board_id || '').toLowerCase();
        return rawBoard === b.id || rawBoard.includes(b.id);
      });
    });
    return map;
  }, [regularBoards, offerings]);

  const ieltsOfferings = useMemo(() => {
    return offerings.filter(o => {
      const rawBoard = String(o.board_id || o.board || o.class?.board_id || '').toLowerCase();
      return rawBoard === 'ielts' || (o.subject_name || '').toLowerCase().includes('ielts');
    });
  }, [offerings]);

  const otherOfferings = useMemo(() => {
    return offerings.filter(o => {
      const rawBoard = String(o.board_id || o.board || o.class?.board_id || '').toLowerCase();
      const isKnown = BOARDS.some(b => rawBoard === b.id || rawBoard.includes(b.id)) || (o.subject_name || '').toLowerCase().includes('ielts');
      return !isKnown;
    });
  }, [offerings]);

  // Available subjects for selected class in student edit modal
  const availableModalSubjects = useMemo(() => rosterPlanSubjects(editStudentClass,editStudentStreamId,streamsList,streamSubjects,offerings), [editStudentClass,editStudentStreamId,streamsList,streamSubjects,offerings]);
  const invalidModalSubjects = editStudentEnrollmentMode==='custom' ? editStudentSubjects.filter(s=>!retainRosterSubjects([s],availableModalSubjects).length) : [];

  // Admin calculated fee
  const adminCalculatedSubjectFee = useMemo(() => {
    if (editStudentEnrollmentMode !== 'custom' || editStudentBoard === 'ielts' || rosterPlanError('custom',editStudentSubjects,availableModalSubjects)) return null;
    const currentClassObj = classesList.find(c => c.id === editStudentClass);
    const grade = currentClassObj?.grade || '9';
    const currentStreamObj = streamsList.find(s => s.id === editStudentStreamId);
    const streamName = currentStreamObj?.name || 'General';
    const defaultStreamPrice = getDefaultPrice(grade, editStudentBoard, streamName);
    return calculateSubjectEnrollmentFee({
      grade,
      boardId: editStudentBoard,
      streamName,
      selectedSubjects: retainRosterSubjects(editStudentSubjects,availableModalSubjects),
      enrollmentMode: editStudentEnrollmentMode,
      baseTuitionFee: defaultStreamPrice,
    });
  }, [classesList, streamsList, editStudentClass, editStudentStreamId, editStudentBoard, editStudentSubjects, editStudentEnrollmentMode, availableModalSubjects]);

  return (
    <AdminShell>
      <SectionHeader
        title="Roster Manager"
        description="Directory of platform administrators, enrolled students, and faculty members. Tap any row to inspect details or manage access."
      />

      {loadError&&<div role="alert" className="p-4 mb-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 text-sm flex flex-wrap items-center justify-between gap-2"><div><strong className="block">{loadError}</strong>{hasSnapshot?'Showing last confirmed accounts.':'No verified directory has loaded.'}</div><button type="button" className="rounded-xl bg-white border border-amber-300 px-3 py-2 min-h-11 font-semibold" onClick={()=>void loadData()}>Try again</button></div>}
      {showRosterFeeFailure(hasSnapshot,feeDataVerified,feeLoading,loadError)&&<p role="status" className="p-3 mb-3 rounded-xl bg-amber-50 text-amber-800 text-xs">Fee records are unavailable; payment changes are paused. <button type="button" className="font-semibold underline" onClick={()=>void loadData()}>Try again</button></p>}
      {hasSnapshot&&!archiveAvailable&&<p role="status" className="p-3 mb-3 rounded-xl bg-amber-50 text-amber-800 text-xs">Teacher archive status unavailable; archiving unlinked profiles is paused.</p>}
      {/* ── UNIFIED SEGMENTED TAB BAR WITH COUNTS ── */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mb-5">
        <div className="inline-flex items-center p-1 bg-zinc-100 dark:bg-neutral-800 rounded-2xl border border-zinc-200 dark:border-neutral-700 max-w-full overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => { setActiveSection('students'); setStatusFilter('all'); }}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 cursor-pointer ${
              activeSection === 'students'
                ? 'bg-white dark:bg-neutral-900 text-indigo-700 dark:text-indigo-400 shadow-sm border border-zinc-200/80 dark:border-neutral-700'
                : 'text-zinc-600 dark:text-neutral-400 hover:text-zinc-900 dark:hover:text-neutral-100'
            }`}
          >
            <GraduationCap size={15} />
            <span>Registered Students</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
              activeSection === 'students' 
                ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300' 
                : 'bg-zinc-200 dark:bg-neutral-700 text-zinc-700 dark:text-neutral-300'
            }`}>
              {studentCount ?? '—'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => { setActiveSection('teachers'); setStatusFilter('all'); }}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 cursor-pointer ${
              activeSection === 'teachers'
                ? 'bg-white dark:bg-neutral-900 text-purple-700 dark:text-purple-400 shadow-sm border border-zinc-200/80 dark:border-neutral-700'
                : 'text-zinc-600 dark:text-neutral-400 hover:text-zinc-900 dark:hover:text-neutral-100'
            }`}
          >
            <BookOpen size={15} />
            <span>Teacher roster</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
              activeSection === 'teachers' 
                ? 'bg-purple-100 dark:bg-purple-950/60 text-purple-800 dark:text-purple-300' 
                : 'bg-zinc-200 dark:bg-neutral-700 text-zinc-700 dark:text-neutral-300'
            }`}>
              {hasSnapshot?teacherCount:'—'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => { setActiveSection('admins'); setStatusFilter('all'); }}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 cursor-pointer ${
              activeSection === 'admins'
                ? 'bg-white dark:bg-neutral-900 text-red-700 dark:text-red-400 shadow-sm border border-zinc-200/80 dark:border-neutral-700'
                : 'text-zinc-600 dark:text-neutral-400 hover:text-zinc-900 dark:hover:text-neutral-100'
            }`}
          >
            <Shield size={15} />
            <span>Admins</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
              activeSection === 'admins' 
                ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300' 
                : 'bg-zinc-200 dark:bg-neutral-700 text-zinc-700 dark:text-neutral-300'
            }`}>
              {hasSnapshot?adminCount:'—'}
            </span>
          </button>
        </div>

        {/* Action Button & Platform Count */}
        <div className="flex items-center justify-between sm:justify-end gap-3">
          <span className="text-xs font-semibold text-zinc-500 dark:text-neutral-400">
            Total Roster: <strong className="text-zinc-900 dark:text-neutral-100">{hasSnapshot?roster.length:'—'}</strong> directory entries
          </span>

          {activeSection === 'teachers' && (
            <button
              disabled={!directoryUsable} onClick={openAddTeacher}
              className="min-h-[44px] px-4 py-2 bg-[#F4C430] hover:bg-[#E5B520] text-zinc-950 font-bold text-xs rounded-xl inline-flex items-center gap-1.5 shadow-sm transition-all shrink-0 cursor-pointer"
            >
              <UserPlus size={15} /> Provision Teacher
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_280px] items-start"><section className="min-w-0">
      {/* ── SEARCH & FILTER CONTROLS ── */}
      <div className="bg-white dark:bg-neutral-900 border border-zinc-200 dark:border-neutral-800 p-3.5 sm:p-4 rounded-2xl shadow-xs mb-5 flex flex-col md:flex-row items-center justify-between gap-3">
        <div className="relative w-full md:w-80">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            placeholder={`Search ${activeSection} by name, email, phone, or ID...`}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-xs bg-zinc-50 dark:bg-neutral-800 border border-zinc-200 dark:border-neutral-700 rounded-xl font-medium focus:bg-white dark:focus:bg-neutral-900 text-zinc-900 dark:text-neutral-100 min-h-[44px]"
          />
        </div>

        <div className="flex items-center gap-2.5 w-full md:w-auto justify-between md:justify-end">
          <label htmlFor="roster-status-filter" className="text-xs font-bold text-zinc-500 dark:text-neutral-400 uppercase tracking-wider shrink-0">Filter:</label>
          <select
            id="roster-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[44px] py-2 px-3 text-xs bg-zinc-50 dark:bg-neutral-800 border border-zinc-200 dark:border-neutral-700 rounded-xl font-semibold text-zinc-900 dark:text-neutral-100 cursor-pointer flex-1 md:flex-none"
          >
            {activeSection === 'teachers' ? (
              <>
                <option value="all">All Teachers</option>
                <option value="active">Active Only</option>
                <option value="suspended">Suspended Accounts</option>
                <option value="not_signed_in">Not Yet Signed In</option>
                <option value="no_classes">No Classes Assigned</option>
                <option value="unlinked">Unlinked teacher profiles</option>
                <option value="archived">Archived teacher profiles</option>
              </>
            ) : activeSection === 'students' ? (
              <>
                <option value="all">All Students</option>
                <option value="active">Active · Paid</option>
                <option value="pending_review">Awaiting Review</option>
                <option value="pending_payment">Unpaid</option>
                <option value="suspended">Suspended Accounts</option>
                <option value="not_signed_in">Not Yet Signed In</option>
              </>
            ) : (
              <>
                <option value="all">All Admins</option>
                <option value="active">Active Only</option>
                <option value="suspended">Suspended Accounts</option>
              </>
            )}
          </select>
        </div>
      </div>

      {/* ── TABLE / CARD DIRECTORY ── */}
      <div className="bg-white dark:bg-neutral-900 border border-zinc-200 dark:border-neutral-800 rounded-2xl overflow-hidden shadow-xs">
        {loading&&!hasSnapshot ? (
          <div className="flex items-center justify-center p-16 text-zinc-500 text-xs font-bold gap-2">
            <Clock size={16} className="animate-spin text-zinc-900 dark:text-neutral-100" /> Syncing {activeSection} directory...
          </div>
        ) : !hasSnapshot ? <div className="p-8 text-sm text-zinc-500">Roster unavailable. Verify your connection and try again.</div> : filteredRoster.length === 0 ? (
          <div className="text-center p-16 text-zinc-500 dark:text-neutral-400 text-xs font-medium">
            No {activeSection} found matching current filter or search criteria.
          </div>
        ) : isMobile ? (
          /* Mobile Card Directory */
          <div className="divide-y divide-zinc-100 dark:divide-neutral-800">
            {filteredRoster.map((entry) => {
              const matchedProfile = linkedRosterProfile(entry,profilesMap);
              const hasProfile = Boolean(matchedProfile);
              const isOnboardingComplete = Boolean(matchedProfile?.onboarding_complete);
              const isSuspended = entry.suspended === true;
              const isTeacher = entry.role === 'teacher';
              const isStudent = entry.role === 'student';

              const profileIdForFee = isStudent ? (matchedProfile?.id || entry.profile_id || entry.id) : undefined;
              const feeStatusVal = isStudent ? feeStatusFor(entry) : undefined;
              const isPendingAccount = isStudent ? (!hasProfile || !isOnboardingComplete) : false;
              const isPendingPayment = isStudent ? (!isPendingAccount && feeStatusVal !== 'paid') : false;
              const isActive = isStudent ? (!isPendingAccount && !isPendingPayment && !isSuspended) : hasProfile&&!isSuspended&&!entry.directory_conflict;
              const idShort = formatStudentId(entry.id || entry.profile_id || '');

              return (
                <div 
                  key={entry.id} 
                  onClick={() => setDetailEntry(entry)}
                  className="p-4 hover:bg-zinc-50 dark:hover:bg-neutral-800/60 transition-colors cursor-pointer flex flex-col gap-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-extrabold text-zinc-900 dark:text-neutral-100 text-sm flex items-center gap-1.5 flex-wrap">
                        <span className="truncate">{entry.full_name}</span>{entry.directory_conflict&&<span className="text-[10px] text-amber-800 bg-amber-100 px-1.5 rounded">Link conflict</span>}
                        {entry.role === 'admin' && (
                          <span className="bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300 text-[9px] font-black uppercase px-1.5 py-0.5 rounded border border-red-200 dark:border-red-800 shrink-0">
                            Admin
                          </span>
                        )}
                        {isStudent && (
                          <span className="text-[10px] font-mono text-zinc-500 font-bold">#{idShort}</span>
                        )}
                      </div>
                      <div className="text-zinc-500 dark:text-neutral-400 text-xs font-medium truncate mt-0.5">{entry.email}</div>
                    </div>

                    <StatusBadge
                      role={isTeacher ? 'teacher' : isStudent ? 'student' : 'admin'}
                      showPayment={!isTeacher}
                      isSuspended={isSuspended}
                      isActive={isActive}
                      accountChecking={loading}
                      feeStatusVal={feeStatusVal}
                      isPendingPayment={isPendingPayment}
                      size="sm"
                    />
                  </div>
                  {isStudent&&((isPendingAccount&&feeStatusVal!=='paid')||isSuspended)&&<p className="text-xs text-zinc-600 dark:text-neutral-300">
                    {isPendingAccount?(loading?'Checking account status':hasProfile?'Registration pending':'Account not linked'):''}{isSuspended?`${isPendingAccount?' · ':''}Fee: ${rosterFeeStatusLabel(feeStatusVal||'unknown')}`:''}
                  </p>}

                  {/* Metadata Row */}
                  {isStudent && (
                    <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-neutral-300 bg-zinc-50 dark:bg-neutral-800/70 px-3 py-2 rounded-xl">
                      <div className="font-semibold truncate max-w-[200px]" title={getClassGrade(entry)}>
                        {getShortClassGrade(entry)} · {getStream(entry)}
                      </div>
                      {getPhone(entry) !== '—' && (
                        <div className="flex items-center gap-1 font-mono text-[11px] text-zinc-500">
                          <Phone size={11} /> {getPhone(entry)}
                        </div>
                      )}
                    </div>
                  )}

                  {isTeacher && (
                    <div className="pt-1">
                      {renderTeacherClasses(entry, false)}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1 border-t border-zinc-100 dark:border-neutral-800 text-xs">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDetailEntry(entry);
                      }}
                      className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline min-h-[44px] inline-flex items-center gap-1"
                    >
                      <Eye size={13} /> View Details
                    </button>

                    <div className="relative">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveMenuId(activeMenuId === entry.id ? null : entry.id);
                        }}
                        className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:hover:bg-neutral-800"
                        aria-label="Actions"
                      >
                        <MoreVertical size={16} />
                      </button>

                      {activeMenuId === entry.id && (
                        <div 
                          ref={menuRef}
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-0 bottom-full mb-1 w-48 bg-white dark:bg-neutral-800 border border-zinc-200 dark:border-neutral-700 rounded-xl shadow-xl z-30 py-1"
                        >
                          <button
                            onClick={() => {
                              setActiveMenuId(null);
                              setDetailEntry(entry);
                            }}
                            className="w-full text-left px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-neutral-200 hover:bg-zinc-50 dark:hover:bg-neutral-700 flex items-center gap-2"
                          >
                            <Eye size={13} /> View Full Profile
                          </button>

                          {isStudent && (
                            <button
                              onClick={() => {
                                setActiveMenuId(null);
                                openEditStudent(entry);
                              }}
                              className="w-full text-left px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-neutral-200 hover:bg-zinc-50 dark:hover:bg-neutral-700 flex items-center gap-2"
                            >
                              <Edit size={13} /> Edit Profile & Plan
                            </button>
                          )}

                          {isTeacher && (
                            <button
                              onClick={() => {
                                setActiveMenuId(null);
                                openEdit(entry);
                              }}
                              className="w-full text-left px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-neutral-200 hover:bg-zinc-50 dark:hover:bg-neutral-700 flex items-center gap-2"
                            >
                              <Edit size={13} /> Edit Class Assignments
                            </button>
                          )}

                          {entry.role !== 'admin' && (
                            <button
                              onClick={() => {
                                setActiveMenuId(null);
                                handleToggleAccess(entry);
                              }}
                              className="w-full text-left px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-neutral-200 hover:bg-zinc-50 dark:hover:bg-neutral-700 flex items-center gap-2"
                            >
                              {isSuspended ? <Unlock size={13} /> : <Lock size={13} />}
                              {isSuspended ? 'Restore Access' : 'Suspend Account'}
                            </button>
                          )}

                          {isStudent && (
                            <>
                              {feeStatusVal === 'pending' && profileIdForFee && (
                                <button
                                  onClick={() => {
                                    setActiveMenuId(null);
                                    handleApprovePayment(entry);
                                  }}
                                  className="w-full text-left px-3 py-2 text-xs font-semibold text-purple-700 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-950/40 flex items-center gap-2"
                                >
                                  <Check size={13} /> Approve Payment
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  setActiveMenuId(null);
                                  handleSetStudentFeeStatus(entry, feeStatusVal === 'paid' ? 'unpaid' : 'paid');
                                }}
                                className="w-full text-left px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-neutral-200 hover:bg-zinc-50 dark:hover:bg-neutral-700 flex items-center gap-2"
                              >
                                {feeStatusVal === 'paid' ? <XCircle size={13} /> : <CheckCircle2 size={13} />}
                                {feeStatusVal === 'paid' ? 'Revoke Paid Access' : 'Grant Paid Access'}
                              </button>
                            </>
                          )}

                          {entry.role !== 'admin' && (
                            <div className="border-t border-zinc-100 dark:border-neutral-700 my-1 pt-1">
                              <button
                                onClick={() => triggerDelete(entry)}
                                className="w-full text-left px-3 py-2 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2"
                              >
                                <Trash2 size={13} /> {entry.unlinked_teacher_profile ? (entry.profile_id && profileArchiveMap[entry.profile_id] ? 'Restore directory entry' : 'Archive unlinked entry') : entry.unlinked_teacher_directory?'Archive unlinked entry':'Remove unused roster entry…'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Desktop & Tablet Table (Fits without horizontal scroll at 1366px) */
          <div className="w-full">
            <table className="w-full text-left border-collapse table-fixed">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-neutral-800 bg-zinc-50/80 dark:bg-neutral-800/50">
                  {activeSection === 'students' && (
                    <th className="p-3.5 text-xs font-black text-zinc-500 dark:text-neutral-400 uppercase tracking-wider w-28 whitespace-nowrap">
                      Student ID
                    </th>
                  )}
                  <th className="p-3.5 text-xs font-black text-zinc-500 dark:text-neutral-400 uppercase tracking-wider min-w-[200px]">
                    User Details
                  </th>
                  {activeSection === 'students' && (
                    <th className="p-3.5 text-xs font-black text-zinc-500 dark:text-neutral-400 uppercase tracking-wider w-64">
                      Class & Stream
                    </th>
                  )}
                  {activeSection === 'teachers' && (
                    <th className="p-3.5 text-xs font-black text-zinc-500 dark:text-neutral-400 uppercase tracking-wider">
                      Assigned Offerings
                    </th>
                  )}
                  {activeSection === 'admins' && (
                    <th className="p-3.5 text-xs font-black text-zinc-500 dark:text-neutral-400 uppercase tracking-wider">
                      Role & Privileges
                    </th>
                  )}
                  <th className="p-3.5 text-xs font-black text-zinc-500 dark:text-neutral-400 uppercase tracking-wider w-44">
                    Status
                  </th>
                  <th className="p-3.5 text-xs font-black text-zinc-500 dark:text-neutral-400 uppercase tracking-wider text-right w-28">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-neutral-800">
                {filteredRoster.map((entry) => {
                  const matchedProfile = linkedRosterProfile(entry,profilesMap);
                  const hasProfile = Boolean(matchedProfile);
                  const isOnboardingComplete = Boolean(matchedProfile?.onboarding_complete);
                  const isSuspended = entry.suspended === true;
                  const isTeacher = entry.role === 'teacher';
                  const isStudent = entry.role === 'student';

                  const profileIdForFee = isStudent ? (matchedProfile?.id || entry.profile_id || entry.id) : undefined;
                  const feeStatusVal = isStudent ? feeStatusFor(entry) : undefined;
                  const isPendingAccount = isStudent ? (!hasProfile || !isOnboardingComplete) : false;
                  const isPendingPayment = isStudent ? (!isPendingAccount && feeStatusVal !== 'paid') : false;
                  const isActive = isStudent ? (!isPendingAccount && !isPendingPayment && !isSuspended) : hasProfile&&!isSuspended&&!entry.directory_conflict;
                  const idShort = formatStudentId(entry.id || entry.profile_id || '');

                  return (
                    <tr 
                      key={entry.id} 
                      onClick={() => setDetailEntry(entry)}
                      className="hover:bg-zinc-50/70 dark:hover:bg-neutral-800/40 transition-colors cursor-pointer group"
                    >
                      {activeSection === 'students' && (
                        <td className="p-3.5 text-xs font-mono font-bold text-zinc-600 dark:text-neutral-400 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span>#{idShort}</span>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                copyToClipboard(entry.id);
                              }}
                              className="opacity-0 group-hover:opacity-100 transition-opacity p-1 hover:bg-zinc-200 dark:hover:bg-neutral-700 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-neutral-200 cursor-pointer"
                              title="Copy Student UUID"
                            >
                              {copiedId === entry.id ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                            </button>
                          </div>
                        </td>
                      )}

                      <td className="p-3.5 text-xs">
                        <div className="font-bold text-zinc-900 dark:text-neutral-100 text-sm flex items-center gap-1.5 truncate">
                          <span className="truncate">{entry.full_name}</span>{entry.directory_conflict&&<span className="text-[10px] text-amber-800 bg-amber-100 px-1.5 rounded">Link conflict</span>}
                          {entry.role === 'admin' && (
                            <span className="bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300 text-[9px] font-black uppercase px-1.5 py-0.5 rounded border border-red-200 dark:border-red-800 shrink-0">
                              Admin
                            </span>
                          )}
                        </div>
                        <div className="text-zinc-500 dark:text-neutral-400 text-xs font-medium truncate mt-0.5">{entry.email}</div>
                        {activeSection === 'students' && getPhone(entry) !== '—' && (
                          <div className="flex items-center gap-1 text-[11px] font-mono text-zinc-500 dark:text-neutral-400 mt-0.5">
                            <Phone size={10} className="text-zinc-400" />
                            <span>{getPhone(entry)}</span>
                          </div>
                        )}
                      </td>

                      {activeSection === 'students' && (
                        <td className="p-3.5 text-xs">
                          <div className="flex flex-col gap-0.5 max-w-full">
                            <span 
                              className="font-bold text-zinc-900 dark:text-neutral-100 truncate text-xs"
                              title={getClassGrade(entry)}
                            >
                              {getShortClassGrade(entry)}
                            </span>
                            <span 
                              className="text-[11px] text-zinc-500 dark:text-neutral-400 truncate"
                              title={getStream(entry)}
                            >
                              {getStream(entry)}
                            </span>
                          </div>
                        </td>
                      )}

                      {activeSection === 'teachers' && (
                        <td className="p-3.5 text-xs">
                          {renderTeacherClasses(entry, false)}
                        </td>
                      )}

                      {activeSection === 'admins' && (
                        <td className="p-3.5 text-xs">
                          <span className="inline-flex items-center gap-1.5 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 border border-red-200 dark:border-red-800 px-2.5 py-1 rounded-xl text-xs font-bold">
                            <Shield size={12} /> System Administrator
                          </span>
                        </td>
                      )}

                      <td className="p-3.5 text-xs whitespace-nowrap">
                        <div className="flex flex-col gap-1 items-start">
                          {entry.awaiting_termination && (
                            <span className="inline-flex items-center gap-1 font-bold text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded-full text-[9px] uppercase tracking-wide">
                              <ShieldAlert size={10} /> Term Requested
                            </span>
                          )}
                          {isStudent && entry.fee_suspended && (
                            <span className="inline-flex items-center gap-1 font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full text-[9px] uppercase tracking-wide">
                              <DollarSign size={10} /> Billing Locked
                            </span>
                          )}
                          <StatusBadge
                            role={isTeacher ? 'teacher' : isStudent ? 'student' : 'admin'}
                            showPayment={!isTeacher}
                            isSuspended={isSuspended}
                            isActive={isActive}
                            accountChecking={loading}
                            feeStatusVal={feeStatusVal}
                            isPendingPayment={isPendingPayment}
                            size="md"
                          />
                          {isStudent&&((isPendingAccount&&feeStatusVal!=='paid')||isSuspended)&&<span className="text-xs text-zinc-600 dark:text-neutral-300">
                            {isPendingAccount?(loading?'Checking account status':hasProfile?'Registration pending':'Account not linked'):''}{isSuspended?`${isPendingAccount?' · ':''}Fee: ${rosterFeeStatusLabel(feeStatusVal||'unknown')}`:''}
                          </span>}
                        </div>
                      </td>

                      <td className="p-3.5 text-xs text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => setDetailEntry(entry)}
                            className="min-h-[44px] min-w-[44px] p-2 hover:bg-zinc-100 dark:hover:bg-neutral-800 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-neutral-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                            title="View user details"
                          >
                            <Eye size={15} />
                          </button>

                          {entry.role === 'admin' ? (
                            <span className="text-[10px] font-bold text-zinc-400 italic px-2 py-1 bg-zinc-100 dark:bg-neutral-800 rounded-lg">
                              Protected
                            </span>
                          ) : (
                            <div className="relative">
                              <button
                                type="button"
                                onClick={() => setActiveMenuId(activeMenuId === entry.id ? null : entry.id)}
                                className="min-h-[44px] min-w-[44px] p-2 hover:bg-zinc-100 dark:hover:bg-neutral-800 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-neutral-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                                aria-label="More actions"
                              >
                                <MoreVertical size={15} />
                              </button>

                              {activeMenuId === entry.id && (
                                <div 
                                  ref={menuRef}
                                  className="absolute right-0 top-full mt-1 w-52 bg-white dark:bg-neutral-900 border border-zinc-200 dark:border-neutral-800 rounded-xl shadow-xl z-30 py-1"
                                >
                                  {isStudent && (
                                    <button
                                      onClick={() => {
                                        setActiveMenuId(null);
                                        openEditStudent(entry);
                                      }}
                                      className="w-full text-left px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-neutral-200 hover:bg-zinc-50 dark:hover:bg-neutral-800 flex items-center gap-2 cursor-pointer"
                                    >
                                      <Edit size={13} /> Edit Profile & Plan
                                    </button>
                                  )}

                                  {isTeacher && (
                                    <button
                                      onClick={() => {
                                        setActiveMenuId(null);
                                        openEdit(entry);
                                      }}
                                      className="w-full text-left px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-neutral-200 hover:bg-zinc-50 dark:hover:bg-neutral-800 flex items-center gap-2 cursor-pointer"
                                    >
                                      <Edit size={13} /> Edit Class Offerings
                                    </button>
                                  )}

                                  <button
                                    onClick={() => {
                                      setActiveMenuId(null);
                                      handleToggleAccess(entry);
                                    }}
                                    disabled={processingIds[entry.id]}
                                    className="w-full text-left px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-neutral-200 hover:bg-zinc-50 dark:hover:bg-neutral-800 flex items-center gap-2 cursor-pointer"
                                  >
                                    {isSuspended ? <Unlock size={13} /> : <Lock size={13} />}
                                    {isSuspended ? 'Restore Access' : 'Suspend Account'}
                                  </button>

                                  {isStudent && (
                                    <>
                                      {feeStatusVal === 'pending' && profileIdForFee && (
                                        <button
                                          onClick={() => {
                                            setActiveMenuId(null);
                                            handleApprovePayment(entry);
                                          }}
                                          disabled={processingIds[entry.id]}
                                          className="w-full text-left px-3 py-2 text-xs font-semibold text-purple-700 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-950/40 flex items-center gap-2 cursor-pointer"
                                        >
                                          <Check size={13} /> Approve Payment
                                        </button>
                                      )}
                                      <button
                                        onClick={() => {
                                          setActiveMenuId(null);
                                          handleSetStudentFeeStatus(entry, feeStatusVal === 'paid' ? 'unpaid' : 'paid');
                                        }}
                                        disabled={processingIds[entry.id]}
                                        className="w-full text-left px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-neutral-200 hover:bg-zinc-50 dark:hover:bg-neutral-800 flex items-center gap-2 cursor-pointer"
                                      >
                                        {feeStatusVal === 'paid' ? <XCircle size={13} /> : <CheckCircle2 size={13} />}
                                        {feeStatusVal === 'paid' ? 'Revoke Paid Access' : 'Grant Paid Access'}
                                      </button>

                                      <button
                                        onClick={() => {
                                          setActiveMenuId(null);
                                          handleToggleFeeAccess(entry);
                                        }}
                                        disabled={processingIds[entry.id]}
                                        className="w-full text-left px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-neutral-200 hover:bg-zinc-50 dark:hover:bg-neutral-800 flex items-center gap-2 cursor-pointer"
                                      >
                                        <DollarSign size={13} />
                                        {entry.fee_suspended ? 'Unlock Billing' : 'Lock Billing'}
                                      </button>
                                    </>
                                  )}

                                  <div className="border-t border-zinc-100 dark:border-neutral-800 my-1 pt-1">
                                    <button
                                      onClick={() => triggerDelete(entry)}
                                      className="w-full text-left px-3 py-2 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2 cursor-pointer"
                                    >
                                      <Trash2 size={13} /> {entry.unlinked_teacher_profile ? (entry.profile_id && profileArchiveMap[entry.profile_id] ? 'Restore directory entry' : 'Archive unlinked entry') : entry.unlinked_teacher_directory?'Archive unlinked entry':'Remove unused roster entry…'}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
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

      </section><aside className="space-y-3 xl:sticky xl:top-24"><div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm"><h2 className="font-semibold">Admission tools</h2><p className="mt-1 text-xs text-zinc-500">Manage account links, class assignments and access.</p><button type="button" disabled={!directoryUsable} onClick={()=>{setActiveSection('teachers');openAddTeacher();}} className="mt-4 flex w-full items-center justify-between text-left rounded-xl border border-zinc-200 p-3 text-sm font-semibold disabled:opacity-50">Provision teacher <span aria-hidden="true">›</span></button><Link to="/admin/teachers" className="mt-2 flex items-center justify-between rounded-xl border border-zinc-200 p-3 text-sm font-semibold">Faculty workload <span aria-hidden="true">›</span></Link></div>{hasSnapshot&&roster.some(r=>r.unlinked_teacher_profile||r.unlinked_teacher_directory)&&<div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-950"><strong>{roster.filter(r=>(r.unlinked_teacher_profile||r.unlinked_teacher_directory)&&!(r.profile_id&&profileArchiveMap[r.profile_id])).length} unlinked directory entries</strong><p className="mt-1 text-xs">Review account links before making access changes.</p><button className="mt-3 text-xs font-semibold underline" onClick={()=>{setActiveSection('teachers');setStatusFilter('unlinked');}}>Review unlinked entries</button></div>}</aside></div>
      {/* ── DETAIL DRAWER (Side sheet on desktop/tablet, bottom sheet on mobile) ── */}
      {detailEntry && createPortal(
        <div className="fixed inset-0 z-50 overflow-hidden flex justify-end">
          <div 
            className="absolute inset-0 bg-black/50 backdrop-blur-xs transition-opacity" 
            onClick={() => setDetailEntry(null)}
          />

          <div className="relative w-full max-w-full sm:max-w-md md:max-w-lg bg-white dark:bg-neutral-900 h-full shadow-2xl flex flex-col z-10 animate-in slide-in-from-right duration-200 overflow-hidden">
            {/* Drawer Header */}
            <div className="p-4 sm:p-5 border-b border-zinc-200 dark:border-neutral-800 flex items-center justify-between bg-zinc-50 dark:bg-neutral-800/60 shrink-0">
              <div className="min-w-0 pr-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-black text-zinc-900 dark:text-neutral-100 truncate">
                    {detailEntry.full_name}
                  </h3>
                  <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded border ${
                    detailEntry.role === 'admin' 
                      ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800' 
                      : detailEntry.role === 'teacher'
                      ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800'
                      : 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800'
                  }`}>
                    {detailEntry.role}
                  </span>
                </div>
                <p className="text-xs text-zinc-500 dark:text-neutral-400 mt-0.5 truncate">{detailEntry.email}</p>
              </div>

              <button 
                onClick={() => setDetailEntry(null)}
                className="min-h-[44px] min-w-[44px] p-2 text-zinc-400 hover:text-zinc-700 dark:hover:text-neutral-200 rounded-lg hover:bg-zinc-100 dark:hover:bg-neutral-800 shrink-0 flex items-center justify-center cursor-pointer"
              >
                <span className="sch-close-label">Close</span>
              </button>
            </div>

            {/* Drawer Content */}
            <div className="p-4 sm:p-6 flex-1 overflow-y-auto space-y-5">
              {/* Profile Card */}
              <div className="p-4 bg-zinc-50 dark:bg-neutral-800/50 rounded-2xl border border-zinc-200/80 dark:border-neutral-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-zinc-500 dark:text-neutral-400 uppercase tracking-wider">Account Status</span>
                  {detailEntry.role==='student' ? <span className="text-xs font-semibold text-zinc-800 dark:text-neutral-200">
                    {loading ? 'Checking account status' : detailEntry.suspended ? 'Suspended' : detailEntry.directory_conflict ? 'Account link needs review' : !linkedRosterProfile(detailEntry,profilesMap) ? 'Account not linked' : !linkedRosterProfile(detailEntry,profilesMap)?.onboarding_complete ? 'Registration pending' : 'Registration complete'}
                  </span> : <StatusBadge
                    role={detailEntry.role}
                    showPayment={false}
                    isSuspended={detailEntry.suspended === true}
                    isActive={!detailEntry.suspended&&!detailEntry.directory_conflict&&!!linkedRosterProfile(detailEntry,profilesMap)}
                    size="md"
                  />}
                </div>

                {detailEntry.role === 'student' && (
                  <div className="grid grid-cols-2 gap-3 pt-2 border-t border-zinc-200/60 dark:border-neutral-700">
                    <div>
                      <span className="text-[10px] text-zinc-400 uppercase font-bold block">Student ID</span>
                      <span className="text-xs font-mono font-bold text-zinc-800 dark:text-neutral-200">
                        #{formatStudentId(detailEntry.id || detailEntry.profile_id || '')}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-zinc-400 uppercase font-bold block">Phone</span>
                      <span className="text-xs font-mono font-bold text-zinc-800 dark:text-neutral-200">
                        {getPhone(detailEntry)}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Specific Section Info */}
              {detailEntry.role === 'student' && (
                <div className="space-y-3">
                  <h4 className="text-xs font-black text-zinc-900 dark:text-neutral-100 uppercase tracking-wider">
                    Academic Enrollment
                  </h4>
                  <div className="p-4 border border-zinc-200 dark:border-neutral-800 rounded-2xl bg-white dark:bg-neutral-800 space-y-2">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-500">Curriculum & Grade:</span>
                      <span className="font-bold text-zinc-900 dark:text-neutral-100">{getClassGrade(detailEntry)}</span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-500">Stream:</span>
                      <span className="font-bold text-zinc-900 dark:text-neutral-100">{getStream(detailEntry)}</span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-500">Fee Status:</span>
                      <span className="font-bold text-right text-purple-700 dark:text-purple-400">
                        {rosterFeeStatusLabel(feeStatusFor(detailEntry))}
                      </span>
                    </div>
                  </div>

                  <button
                    onClick={() => {
                      openEditStudent(detailEntry);
                      setDetailEntry(null);
                    }}
                    className="w-full min-h-[44px] py-2.5 px-4 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-950/60 font-bold text-xs rounded-xl flex items-center justify-center gap-2 border border-indigo-200 dark:border-indigo-800 transition-colors cursor-pointer"
                  >
                    <Edit size={14} /> Edit Student Profile & Curriculum
                  </button>
                </div>
              )}

              {detailEntry.role === 'teacher' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-black text-zinc-900 dark:text-neutral-100 uppercase tracking-wider">
                      Assigned Class Offerings
                    </h4>
                    <span className="text-xs font-bold text-purple-700 dark:text-purple-400">
                      {getTeacherAssignedOfferings(detailEntry).length} total
                    </span>
                  </div>

                  <div className="p-4 border border-zinc-200 dark:border-neutral-800 rounded-2xl bg-white dark:bg-neutral-800">
                    {renderTeacherClasses(detailEntry, true)}
                  </div>

                  <button
                    onClick={() => {
                      openEdit(detailEntry);
                      setDetailEntry(null);
                    }}
                    className="w-full min-h-[44px] py-2.5 px-4 bg-purple-50 hover:bg-purple-100 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300 dark:hover:bg-purple-950/60 font-bold text-xs rounded-xl flex items-center justify-center gap-2 border border-purple-200 dark:border-purple-800 transition-colors cursor-pointer"
                  >
                    <Edit size={14} /> Edit Assigned Schedule Offerings
                  </button>
                </div>
              )}

              {detailEntry.role === 'admin' && (
                <div className="p-4 bg-red-50/60 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 rounded-2xl">
                  <div className="flex items-center gap-2 text-red-700 dark:text-red-400 font-bold text-xs mb-1">
                    <Shield size={14} /> Protected Administrator
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-neutral-400">
                    This account possesses system-wide root administrative privileges across Scholario LMS. Protected administrator accounts cannot be deleted or suspended.
                  </p>
                </div>
              )}

              {/* Direct Actions */}
              {detailEntry.role !== 'admin' && (
                <div className="space-y-2 pt-2 border-t border-zinc-200 dark:border-neutral-800">
                  <h4 className="text-xs font-black text-zinc-500 uppercase tracking-wider mb-2">Account Controls</h4>
                  
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => handleToggleAccess(detailEntry)}
                      disabled={processingIds[detailEntry.id]}
                      className="min-h-[44px] p-2.5 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 border-zinc-200 dark:border-neutral-700 bg-zinc-50 dark:bg-neutral-800 hover:bg-zinc-100 text-zinc-800 dark:text-neutral-200"
                    >
                      {detailEntry.suspended ? <Unlock size={14} /> : <Lock size={14} />}
                      {detailEntry.suspended ? 'Restore Access' : 'Suspend Account'}
                    </button>

                    {detailEntry.role === 'student' && (
                      <button
                        onClick={() => handleToggleFeeAccess(detailEntry)}
                        disabled={processingIds[detailEntry.id]}
                        className="min-h-[44px] p-2.5 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 border-zinc-200 dark:border-neutral-700 bg-zinc-50 dark:bg-neutral-800 hover:bg-zinc-100 text-zinc-800 dark:text-neutral-200"
                      >
                        <DollarSign size={14} />
                        {detailEntry.fee_suspended ? 'Unlock Billing' : 'Lock Billing'}
                      </button>
                    )}
                  </div>

                  <button
                    onClick={() => triggerDelete(detailEntry)}
                    className="w-full min-h-[44px] p-2.5 mt-2 rounded-xl text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 hover:bg-red-100 dark:bg-red-950/40 dark:hover:bg-red-950/60 border border-red-200 dark:border-red-800 flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Trash2 size={14} /> {detailEntry.unlinked_teacher_profile ? (detailEntry.profile_id && profileArchiveMap[detailEntry.profile_id] ? 'Restore directory entry' : 'Archive unlinked entry') : detailEntry.unlinked_teacher_directory?'Archive unlinked entry':'Remove unused roster entry…'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── TEACHER DRAWER FORM (Add/Edit Teacher) ── */}
      {drawerOpen && createPortal(
        <div className="fixed inset-0 z-50 overflow-hidden flex justify-end">
          <div 
            className="absolute inset-0 bg-black/40 backdrop-blur-xs transition-opacity" 
            onClick={() => setDrawerOpen(false)}
          />

          <div className="relative w-full max-w-full sm:max-w-lg md:max-w-xl bg-white dark:bg-neutral-900 h-full shadow-2xl flex flex-col z-10 animate-in slide-in-from-right duration-200 overflow-hidden">
            <div className="p-4 sm:p-6 border-b border-zinc-200 dark:border-neutral-800 flex items-center justify-between bg-zinc-50 dark:bg-neutral-800/60 shrink-0">
              <div className="min-w-0 pr-2">
                <h3 className="text-base font-black text-zinc-900 dark:text-neutral-100 truncate">
                  {drawerMode === 'add_teacher' && 'Provision New Teacher'}
                  {drawerMode === 'edit' && `Edit Classes — ${selectedEntry?.full_name}`}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-neutral-400 mt-0.5 break-words">
                  {drawerMode !== 'edit' ? 'Create a pre-provisioned teacher account by email and name.' : 'Update assigned schedule offerings across all boards.'}
                </p>
              </div>
              <button 
                onClick={() => setDrawerOpen(false)}
                className="min-h-[44px] min-w-[44px] p-2 text-zinc-400 hover:text-zinc-700 dark:hover:text-neutral-200 rounded-lg hover:bg-zinc-100 dark:hover:bg-neutral-800 shrink-0 flex items-center justify-center cursor-pointer"
              >
                <span className="sch-close-label">Close</span>
              </button>
            </div>

            <form onSubmit={handleSave} className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 flex-1 overflow-y-auto min-h-0 space-y-6 overscroll-contain">
                {formError && (
                  <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-start gap-2">
                    <span className="shrink-0 mt-0.5">⚠️</span>
                    <span>{formError}</span>
                  </div>
                )}

                {drawerMode !== 'edit' && (
                  <div className="space-y-4 pb-2 border-b border-zinc-200 dark:border-neutral-800">
                    <div>
                      <label className="text-xs font-bold text-zinc-700 dark:text-neutral-300 mb-1.5 block uppercase tracking-wider">
                        Email Address <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="email"
                        required
                        placeholder="e.g. teacher@scholario.me"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full min-h-[44px] text-xs px-3 py-2 bg-zinc-50 dark:bg-neutral-800 border border-zinc-200 dark:border-neutral-700 rounded-xl font-medium text-zinc-900 dark:text-neutral-100"
                      />
                    </div>

                    <div>
                      <label className="text-xs font-bold text-zinc-700 dark:text-neutral-300 mb-1.5 block uppercase tracking-wider">
                        Full Name <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Mr. Tariq Mahmood"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full min-h-[44px] text-xs px-3 py-2 bg-zinc-50 dark:bg-neutral-800 border border-zinc-200 dark:border-neutral-700 rounded-xl font-medium text-zinc-900 dark:text-neutral-100"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-bold text-zinc-700 dark:text-neutral-300 block uppercase tracking-wider">
                          Phone Number (Optional)
                        </label>
                        <span className="text-[10px] text-zinc-500 font-medium">🇵🇰 +92 3XXXXXXXXX</span>
                      </div>
                      <input
                        type="text"
                        placeholder="+92 3058969050"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="w-full min-h-[44px] text-xs px-3 py-2 bg-zinc-50 dark:bg-neutral-800 border border-zinc-200 dark:border-neutral-700 rounded-xl font-medium text-zinc-900 dark:text-neutral-100"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-6">
                  <div className="flex items-center justify-between p-3.5 rounded-xl bg-purple-50/80 border border-purple-200 text-purple-900 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800 text-xs font-semibold">
                    <span className="flex items-center gap-1.5 font-bold">
                      <BookOpen size={15} className="text-purple-600 dark:text-purple-400 shrink-0" />
                      Assigned Offerings Selected:
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-purple-700 text-white font-black text-xs shadow-xs">
                      {selectedClasses.length} total
                    </span>
                  </div>

                  {/* Regular Boards */}
                  {regularBoards.map((b) => {
                    const bOffers = boardOfferingsMap[b.id] || [];
                    const bIds = bOffers.map(o => o.id);
                    const selectedCount = selectedClasses.filter(id => bIds.includes(id)).length;
                    const allSelected = bIds.length > 0 && bIds.every(id => selectedClasses.includes(id));

                    return (
                      <div key={b.id} className="space-y-2.5 pt-2">
                        <div className="flex items-center justify-between pb-1">
                          <div className="flex items-center gap-2">
                            <h4 className="text-xs font-black text-zinc-900 dark:text-neutral-100 uppercase tracking-wider">
                              {b.name}
                            </h4>
                            <span className="text-[10px] font-bold text-zinc-600 bg-zinc-100 dark:bg-neutral-800 px-2 py-0.5 rounded-md">
                              {bOffers.length}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {selectedCount > 0 && (
                              <span className="text-[10px] font-bold text-purple-700 bg-purple-100 dark:bg-purple-950/40 px-2 py-0.5 rounded-md">
                                {selectedCount} selected
                              </span>
                            )}
                            {bOffers.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (allSelected) {
                                    setSelectedClasses(prev => prev.filter(id => !bIds.includes(id)));
                                  } else {
                                    setSelectedClasses(prev => Array.from(new Set([...prev, ...bIds])));
                                  }
                                }}
                                className="text-[11px] font-bold text-zinc-600 dark:text-neutral-400 hover:text-zinc-900 dark:hover:text-neutral-100 underline transition-colors cursor-pointer"
                              >
                                {allSelected ? 'Deselect All' : 'Select All'}
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="border border-zinc-200 dark:border-neutral-800 rounded-2xl max-h-56 overflow-y-auto divide-y divide-zinc-100 dark:divide-neutral-800 bg-zinc-50/50 dark:bg-neutral-900/50">
                          {bOffers.length === 0 ? (
                            <div className="p-4 text-xs text-zinc-500 text-center">No {b.shortName} offerings found.</div>
                          ) : (
                            bOffers.map(off => {
                              const isChecked = selectedClasses.includes(off.id);
                              return (
                                <label 
                                  key={off.id}
                                  className={`flex items-center justify-between p-3.5 cursor-pointer hover:bg-white dark:hover:bg-neutral-800 transition-colors ${isChecked ? 'bg-purple-50/70 dark:bg-purple-950/30 font-semibold' : ''}`}
                                >
                                  <div className="pr-3">
                                    <div className="text-xs font-bold text-zinc-900 dark:text-neutral-100 flex items-center gap-1.5 flex-wrap">
                                      <span>{off.subject_name} — {formatGradeDisplay(off.grade || '', b.id)}</span>
                                      {off.stream && (
                                        <span className="text-[9px] font-semibold text-zinc-500 bg-zinc-200/70 dark:bg-neutral-700 px-1.5 py-0.5 rounded">
                                          {off.stream}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] mt-0.5 text-zinc-500">
                                      Teacher: <span className="font-semibold">{off.teacher?.full_name || 'Unassigned'}</span>
                                    </div>
                                  </div>
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleClassSelect(off.id)}
                                    className="rounded border-zinc-300 text-purple-600 focus:ring-purple-500 w-4 h-4 cursor-pointer shrink-0"
                                  />
                                </label>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {/* IELTS */}
                  <div className="space-y-2.5 pt-2">
                    <div className="flex items-center justify-between pb-1">
                      <div className="flex items-center gap-2">
                        <h4 className="text-xs font-black text-zinc-900 dark:text-neutral-100 uppercase tracking-wider">
                          IELTS Track
                        </h4>
                        <span className="text-[10px] font-bold text-amber-800 bg-amber-100 dark:bg-amber-950/40 px-2 py-0.5 rounded-md">
                          Unified
                        </span>
                      </div>
                    </div>

                    <div className="border border-zinc-200 dark:border-neutral-800 rounded-2xl bg-zinc-50/50 dark:bg-neutral-900/50 p-1">
                      {ieltsOfferings.map(off => {
                        const isChecked = selectedClasses.includes(off.id);
                        return (
                          <label 
                            key={off.id}
                            className={`flex items-center justify-between p-3.5 rounded-xl cursor-pointer hover:bg-white dark:hover:bg-neutral-800 transition-all ${isChecked ? 'bg-amber-50/80 dark:bg-amber-950/30 font-semibold border border-amber-200' : ''}`}
                          >
                            <div className="pr-3">
                              <span className="text-xs font-bold text-zinc-900 dark:text-neutral-100">IELTS Preparation</span>
                              <p className="text-[11px] text-zinc-500 mt-0.5">Unified Listening, Reading, Writing, Speaking.</p>
                            </div>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleClassSelect(off.id)}
                              className="rounded border-zinc-300 text-amber-600 focus:ring-amber-500 w-4 h-4 cursor-pointer shrink-0"
                            />
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {otherOfferings.length > 0 && (
                    <div className="space-y-2.5 pt-2">
                      <h4 className="text-xs font-black text-zinc-900 dark:text-neutral-100 uppercase tracking-wider">
                        Other Offerings
                      </h4>
                      <div className="border border-zinc-200 dark:border-neutral-800 rounded-2xl max-h-48 overflow-y-auto divide-y divide-zinc-100 dark:divide-neutral-800 bg-zinc-50/50">
                        {otherOfferings.map(off => (
                          <label key={off.id} className="flex items-center justify-between p-3.5 cursor-pointer">
                            <span className="text-xs font-bold text-zinc-900">{off.subject_name} — Gr. {off.grade}</span>
                            <input
                              type="checkbox"
                              checked={selectedClasses.includes(off.id)}
                              onChange={() => toggleClassSelect(off.id)}
                              className="rounded border-zinc-300 text-purple-600 w-4 h-4"
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Form Footer */}
              <div className="p-4 sm:px-6 sm:py-4 border-t border-zinc-200 dark:border-neutral-800 flex gap-3 bg-zinc-50/80 dark:bg-neutral-800/80 shrink-0">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="min-h-[44px] flex-1 py-2.5 border border-zinc-200 dark:border-neutral-700 text-zinc-700 dark:text-neutral-300 font-bold text-xs rounded-xl hover:bg-white dark:hover:bg-neutral-700 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formSaving}
                  className="min-h-[44px] flex-1 py-2.5 bg-[#F4C430] hover:bg-[#E5B520] text-zinc-950 font-bold text-xs rounded-xl flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 transition-all cursor-pointer"
                >
                  {formSaving ? <Clock size={14} className="animate-spin" /> : <Save size={14} />}
                  {drawerMode === 'add_teacher' ? 'Provision Teacher' : 'Save Assignments'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ── EDIT STUDENT PROFILE MODAL ── */}
      {editStudentModalOpen && editStudentEntry && createPortal(
        <div className="fixed inset-0 z-50 overflow-hidden flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="relative bg-white dark:bg-neutral-900 w-full max-w-full sm:max-w-lg md:max-w-xl rounded-2xl shadow-2xl border border-zinc-200 dark:border-neutral-800 flex flex-col max-h-[90vh] overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-zinc-200 dark:border-neutral-800 flex items-center justify-between bg-zinc-50 dark:bg-neutral-800/50 shrink-0">
              <div className="min-w-0 pr-2">
                <h3 className="text-base font-black text-zinc-900 dark:text-neutral-100 truncate">
                  Edit Student Profile & Plan
                </h3>
                <p className="text-xs text-zinc-500 dark:text-neutral-400 mt-0.5 truncate">
                  {editStudentEntry.full_name} ({editStudentEntry.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditStudentModalOpen(false)}
                className="min-h-[44px] min-w-[44px] p-2 text-zinc-400 hover:text-zinc-700 dark:hover:text-neutral-200 rounded-lg shrink-0 flex items-center justify-center cursor-pointer"
              >
                <span className="sch-close-label">Close</span>
              </button>
            </div>

            <form onSubmit={handleSaveStudentProfile} className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 flex-1 overflow-y-auto space-y-4">
                {editStudentError && (
                  <div className="p-3 rounded-xl bg-red-50 text-red-700 text-xs font-semibold border border-red-200">
                    ⚠️ {editStudentError}
                  </div>
                )}

                <div>
                  <label className="text-xs font-bold text-zinc-700 dark:text-neutral-300 mb-1 block uppercase">Full Name</label>
                  <input
                    type="text"
                    required
                    value={editStudentName}
                    onChange={(e) => setEditStudentName(e.target.value)}
                    className="w-full min-h-[44px] text-xs px-3 py-2 bg-zinc-50 dark:bg-neutral-800 border border-zinc-200 dark:border-neutral-700 rounded-xl font-medium text-zinc-900 dark:text-neutral-100"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-zinc-700 dark:text-neutral-300 mb-1 block uppercase">Board / System</label>
                    <select
                      value={editStudentBoard}
                      onChange={(e) => handleBoardChangeInModal(e.target.value as BoardId)}
                      className="w-full min-h-[44px] text-xs px-3 py-2 bg-zinc-50 dark:bg-neutral-800 border border-zinc-200 dark:border-neutral-700 rounded-xl font-semibold text-zinc-900 dark:text-neutral-100"
                    >
                      {!editStudentBoard && <option value="">Select board</option>}
                      {BOARDS.map(b => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-zinc-700 dark:text-neutral-300 mb-1 block uppercase">Grade / Level</label>
                    <select
                      value={editStudentClass}
                      onChange={(e) => handleClassChangeInModal(e.target.value)}
                      className="w-full min-h-[44px] text-xs px-3 py-2 bg-zinc-50 dark:bg-neutral-800 border border-zinc-200 dark:border-neutral-700 rounded-xl font-semibold text-zinc-900 dark:text-neutral-100"
                    >
                      {!editStudentClass && <option value="">Select grade / level</option>}
                      {classesList
                        .filter(c => (c.board_id || '').toLowerCase() === editStudentBoard)
                        .map(c => (
                          <option key={c.id} value={c.id}>{c.display_name || c.name || `Grade ${c.grade}`}</option>
                        ))}
                    </select>
                  </div>
                </div>

                {editStudentEntry.profile_id && profilesMap[editStudentEntry.profile_id] && editStudentBoard===profilesMap[editStudentEntry.profile_id].board_id && editStudentClass===profilesMap[editStudentEntry.profile_id].class_id && (
                  <ExaminationBoardTagEditor
                    key={editStudentEntry.profile_id+String(profilesMap[editStudentEntry.profile_id].examination_board)}
                    profile={{...profilesMap[editStudentEntry.profile_id],class:classesList.find(c=>c.id===editStudentClass)}}
                    onSaved={tag=>setProfilesMap(old=>({...old,[editStudentEntry.profile_id!]:{...old[editStudentEntry.profile_id!],examination_board:tag}}))}
                  />
                )}
                {(editStudentBoard !== 'ielts' || streamsList.some(s=>s.class_id===editStudentClass)) && (
                  <div>
                    <label className="text-xs font-bold text-zinc-700 dark:text-neutral-300 mb-1 block uppercase">Stream</label>
                    <select
                      value={editStudentStreamId}
                      onChange={(e) => changeModalSelection(editStudentClass,e.target.value)}
                      className="w-full min-h-[44px] text-xs px-3 py-2 bg-zinc-50 dark:bg-neutral-800 border border-zinc-200 dark:border-neutral-700 rounded-xl font-semibold text-zinc-900 dark:text-neutral-100"
                    >
                      <option value={UNRESOLVED_STREAM} disabled>Select stream</option>
                      <option value="" disabled={!rosterPlanSubjects(editStudentClass,'',streamsList,streamSubjects,offerings).length && editStudentStreamId!==''}>General / no stream assigned</option>
                      {streamsList
                        .filter(s => s.class_id === editStudentClass)
                        .map(s => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                    </select>
                  </div>
                )}

                {/* Enrollment Plan: All vs Custom */}
                <div className="pt-2 border-t border-zinc-100 dark:border-neutral-800">
                  <label className="text-xs font-bold text-zinc-700 dark:text-neutral-300 mb-2 block uppercase">Subject Plan</label>
                  <div className="grid grid-cols-2 gap-2 mb-3">
                    <button
                      type="button"
                      onClick={() => {
                        setEditStudentEnrollmentMode('all');
                        setEditStudentSubjects([]);
                      }}
                      className={`min-h-[44px] p-2.5 rounded-xl text-xs font-bold border text-center transition-all cursor-pointer ${
                        editStudentEnrollmentMode === 'all'
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-300'
                          : 'border-zinc-200 dark:border-neutral-700 bg-zinc-50 dark:bg-neutral-800 text-zinc-700 dark:text-neutral-300'
                      }`}
                    >
                      All Stream Subjects
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditStudentEnrollmentMode('custom')}
                      className={`min-h-[44px] p-2.5 rounded-xl text-xs font-bold border text-center transition-all cursor-pointer ${
                        editStudentEnrollmentMode === 'custom'
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-300'
                          : 'border-zinc-200 dark:border-neutral-700 bg-zinc-50 dark:bg-neutral-800 text-zinc-700 dark:text-neutral-300'
                      }`}
                    >
                      Custom Subject Plan
                    </button>
                  </div>

                  {editStudentEnrollmentMode === 'custom' && (
                    <div className="p-3 bg-zinc-50 dark:bg-neutral-800/60 rounded-xl border border-zinc-200 dark:border-neutral-700 space-y-2">
                      <span className="text-[11px] font-bold text-zinc-600 dark:text-neutral-300 block">Select Enrolled Subjects:</span>
                      {!availableModalSubjects.length && <p className="text-xs text-amber-800">Choose a class and stream with verified subjects.</p>}
                      {invalidModalSubjects.length>0 && <div className="text-xs text-amber-800">Unavailable saved subjects: {invalidModalSubjects.join(', ')}. <button type="button" className="underline" onClick={()=>setEditStudentSubjects(prev=>retainRosterSubjects(prev,availableModalSubjects))}>Remove unavailable selections</button></div>}
                      <div className="grid grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                        {availableModalSubjects.map(subj => {
                          const isChecked = retainRosterSubjects(editStudentSubjects,[subj]).length>0;
                          return (
                            <label key={subj} className="flex items-center gap-2 p-1.5 text-xs text-zinc-800 dark:text-neutral-200 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => {
                                  if (isChecked) {
                                    setEditStudentSubjects(prev => prev.filter(s => !retainRosterSubjects([s],[subj]).length));
                                  } else {
                                    setEditStudentSubjects(prev => [...prev, subj]);
                                  }
                                }}
                                className="rounded border-zinc-300 text-indigo-600"
                              />
                              <span className="truncate">{subj}</span>
                            </label>
                          );
                        })}
                      </div>

                      {adminCalculatedSubjectFee && (
                        <div className="pt-2 border-t border-zinc-200 dark:border-neutral-700 flex justify-between text-xs font-bold text-purple-700 dark:text-purple-400">
                          <span>Calculated Tuition ({adminCalculatedSubjectFee.subjectCount} subjects):</span>
                          <span>PKR {adminCalculatedSubjectFee.finalFee.toLocaleString()}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Institutional Fee & Access Status */}
                <div className="pt-2 border-t border-zinc-100 dark:border-neutral-800">
                  <label className="text-xs font-bold text-zinc-700 dark:text-neutral-300 mb-2 block uppercase">Payment Status</label>
                  <p className="mb-2 text-xs text-zinc-600 dark:text-neutral-300">Select a payment status only if you intend to verify or change it. Saving academic details alone does not change payment.</p>
                  {(!originalFee.current||!feeDataVerified)&&<p className="mb-2 text-xs text-zinc-600 dark:text-neutral-300">{feeDataVerified?'No verified fee record for this student.':'Fee status unavailable. Academic changes can still be saved.'}</p>}
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={!originalFee.current||!feeDataVerified||!directoryUsable}
                      onClick={() => {feeChoiceTouched.current=true;setEditStudentFeeStatus('unpaid');}}
                      className={`min-h-[44px] p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                        originalFee.current && feeDataVerified && editStudentFeeStatus === 'unpaid'
                          ? 'border-amber-500 bg-amber-50 text-amber-900 font-bold'
                          : 'border-zinc-200 dark:border-neutral-700 bg-zinc-50 dark:bg-neutral-800 text-zinc-700 dark:text-neutral-300'
                      }`}
                    >
                      <span className="text-xs block font-bold">Unpaid</span>
                      <span className="text-[9px] text-zinc-500 block">Gated</span>
                    </button>

                    <button
                      type="button"
                      disabled={!originalFee.current||!feeDataVerified||!directoryUsable}
                      onClick={() => {feeChoiceTouched.current=true;setEditStudentFeeStatus('pending');}}
                      className={`min-h-[44px] p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                        originalFee.current && feeDataVerified && editStudentFeeStatus === 'pending'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 font-bold'
                          : 'border-zinc-200 dark:border-neutral-700 bg-zinc-50 dark:bg-neutral-800 text-zinc-700 dark:text-neutral-300'
                      }`}
                    >
                      <span className="text-xs block font-bold">Reviewing</span>
                      <span className="text-[9px] text-zinc-500 block">Pending</span>
                    </button>

                    <button
                      type="button"
                      disabled={!originalFee.current||!feeDataVerified||!directoryUsable}
                      onClick={() => {feeChoiceTouched.current=true;setEditStudentFeeStatus('paid');}}
                      className={`min-h-[44px] p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                        originalFee.current && feeDataVerified && editStudentFeeStatus === 'paid'
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-900 font-bold'
                          : 'border-zinc-200 dark:border-neutral-700 bg-zinc-50 dark:bg-neutral-800 text-zinc-700 dark:text-neutral-300'
                      }`}
                    >
                      <span className="text-xs block font-bold">Paid</span>
                      <span className="text-[9px] text-zinc-500 block">Full Access</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-4 border-t border-zinc-200 dark:border-neutral-800 flex gap-3 bg-zinc-50 dark:bg-neutral-800/80 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditStudentModalOpen(false)}
                  className="min-h-[44px] flex-1 py-2.5 border border-zinc-200 dark:border-neutral-700 text-zinc-700 dark:text-neutral-300 font-bold text-xs rounded-xl hover:bg-white dark:hover:bg-neutral-700 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editStudentSaving}
                  className="min-h-[44px] flex-1 py-2.5 bg-[#F4C430] hover:bg-[#E5B520] text-zinc-950 font-bold text-xs rounded-xl flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 transition-all cursor-pointer"
                >
                  {editStudentSaving ? <Clock size={14} className="animate-spin" /> : <Save size={14} />}
                  Save Student
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ── PERMANENT DELETE CONFIRMATION WITH TYPED FULL NAME ── */}
      {deleteModalOpen && entryToDelete && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="relative bg-white dark:bg-neutral-900 w-full max-w-full sm:max-w-md rounded-2xl shadow-2xl p-5 border border-red-200 dark:border-red-900/60 flex flex-col space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-red-950/60 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle size={20} />
              </div>
              <div>
                <h3 className="text-base font-black text-zinc-900 dark:text-neutral-100">
                  {entryToDelete.unlinked_teacher_profile ? (entryToDelete.profile_id && profileArchiveMap[entryToDelete.profile_id] ? 'Restore directory entry' : 'Archive unlinked teacher entry') : entryToDelete.unlinked_teacher_directory?'Archive unlinked teacher entry':'Remove unused roster entry'}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-neutral-400">
                  {entryToDelete.unlinked_teacher_profile||entryToDelete.unlinked_teacher_directory?'Reversible directory change only':'Unused placeholder only'}
                </p>
              </div>
            </div>

            <p className="text-xs text-zinc-600 dark:text-neutral-300 leading-relaxed">
              {entryToDelete.unlinked_teacher_profile||entryToDelete.unlinked_teacher_directory ? 'Only the directory entry changes. No account, attendance, payment, profile or history is deleted.' : <>Remove the unused roster placeholder for <strong>{entryToDelete.full_name}</strong> ({entryToDelete.email}). Linked accounts or existing history block removal. No authentication, grades or payment history will be deleted.</>}
            </p>

            <div className="p-3 bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl space-y-2">
              <label className="text-[11px] font-bold text-red-900 dark:text-red-300 block">
                Type <span className="font-mono underline select-all">{entryToDelete.full_name}</span> to confirm:
              </label>
              <input
                type="text"
                placeholder={entryToDelete.full_name}
                value={deleteConfirmNameInput}
                onChange={(e) => setDeleteConfirmNameInput(e.target.value)}
                className="w-full min-h-[44px] text-xs px-3 py-2 bg-white dark:bg-neutral-800 border border-red-300 dark:border-red-800 rounded-lg text-zinc-900 dark:text-neutral-100 font-bold focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteModalOpen(false);
                  setEntryToDelete(null);
                  setDeleteConfirmNameInput('');
                }}
                className="min-h-[44px] flex-1 py-2.5 border border-zinc-200 dark:border-neutral-700 text-zinc-700 dark:text-neutral-300 font-bold text-xs rounded-xl hover:bg-zinc-50 dark:hover:bg-neutral-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  deleteSubmitting || 
                  deleteConfirmNameInput.trim().toLowerCase() !== (entryToDelete.full_name || '').trim().toLowerCase()
                }
                onClick={confirmDelete}
                className="min-h-[44px] flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                {deleteSubmitting ? <Clock size={14} className="animate-spin" /> : <Trash2 size={14} />}
                {entryToDelete.unlinked_teacher_profile||entryToDelete.unlinked_teacher_directory ? 'Confirm directory change' : 'Confirm removal'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </AdminShell>
  );
};

export default RosterManagerPage;
