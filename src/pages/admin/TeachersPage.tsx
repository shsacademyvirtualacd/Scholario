import {teacherIdentity,teacherWorkload} from '../../lib/adminDirectory';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {useAuth} from '../../features/auth/AuthContext';
import { UI_VERSION_BADGE } from '../../utils/version';
import { Link } from 'react-router-dom';
import {
  Search,
  Users,
  GraduationCap,
  Eye,
  HelpCircle,
  Lock,
  UserCheck,
  Clock,
  SlidersHorizontal,
  Phone,
  Mail,
} from 'lucide-react';
import AdminShell from '../../components/admin/AdminShell';
import TeacherTable from '../../components/admin/teachers/TeacherTable';
import AdminDrawer from '../../components/admin/AdminDrawer';
import TeacherDetailPanel from '../../components/admin/teachers/TeacherDetailPanel';
import ConfirmModal from '../../components/admin/ConfirmModal';
import {
  getAdminFacultyDirectory,
  setTeacherAccountAccess,
  setTeacherDirectoryArchive,
} from '../../lib/db';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import { useMobile } from '../../hooks/useMobile';
import { toast } from 'sonner';
import type { Teacher, ClassOffering, ClassSlot, Enrollment, RosterEntry } from '../../types';

export const TeachersPage: React.FC = () => {
  const {profile,session}=useAuth();const owner=session?.user?.id;
  if(!owner||profile?.id!==owner||profile.role!=='admin')return <AdminShell><div role="status" className="p-5">Preparing your verified faculty workspace…</div></AdminShell>;
  return <TeachersAccount key={owner} owner={owner}/>;
};
const TeachersAccount:React.FC<{owner:string}>=({owner})=>{
  const isMobile = useMobile();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [offerings, setOfferings] = useState<ClassOffering[]>([]);
  const [slots, setSlots] = useState<ClassSlot[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  const [profiles, setProfiles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasSnapshot,setHasSnapshot]=useState(false);
  const [loadError,setLoadError]=useState('');
  const sequence=useRef(0),ready=useRef(false),writing=useRef(false),alive=useRef(true);
  const confirmed=useRef<{teachers:Teacher[];roster:RosterEntry[];profiles:any[]}>({teachers:[],roster:[],profiles:[]});
  const [actionBusy,setActionBusy]=useState(false);
  const usable=hasSnapshot&&!loading&&!loadError&&!actionBusy;


  // Filters & search
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'not_signed_in' | 'suspended' | 'archived'>('all');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');

  // Drawer States
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedTeacher, setSelectedTeacher] = useState<Teacher | null>(null);

  // Destructive modal states
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [actionTeacher, setActionTeacher] = useState<Teacher | null>(null);
  const actionExpectedStatus=useRef<string|null>(null);
  const [actionType, setActionType] = useState<'suspend' | 'restore' | 'archive' | 'unarchive'>('suspend');

  // Read one complete directory. Older realtime results cannot overwrite a later load.
  const loadAllData = async () => {
    if(writing.current||!alive.current)return;
    const seq=++sequence.current;ready.current=false;setLoading(true);setLoadError('');
    try{
      const data=await getAdminFacultyDirectory(owner);
      if(!alive.current||seq!==sequence.current)return;
      confirmed.current={teachers:data.teachers,roster:data.roster,profiles:data.profiles};
      setTeachers(data.teachers);setOfferings(data.offerings);setSlots(data.slots);setEnrollments(data.enrollments);
      setRoster(data.roster);setProfiles(data.profiles);setHasSnapshot(true);ready.current=true;
      setSelectedTeacher(prev=>prev?data.teachers.find(t=>t.id===prev.id)||null:null);
    }catch(err){
      if(!alive.current||seq!==sequence.current)return;
      console.error('[TeachersPage] Directory read failed:',err);
      setLoadError('Faculty data could not be verified. Last confirmed records are preserved.');
    }finally{if(alive.current&&seq===sequence.current)setLoading(false);}
  };
  useEffect(()=>{alive.current=true;void loadAllData();return()=>{alive.current=false;ready.current=false;sequence.current++;};},[owner]);

  // Realtime updates
  useRealtimeTable({
    table: 'teachers',
    onAny: loadAllData,
  });

  useRealtimeTable({table:'roster',onAny:loadAllData});
  useRealtimeTable({table:'profiles',onAny:loadAllData});
  useRealtimeTable({table:'enrollments',onAny:loadAllData});
  useRealtimeTable({table:'class_offerings',onAny:loadAllData});
  useRealtimeTable({table:'class_slots',onAny:loadAllData});

  // Helper to resolve teacher status
  const getTeacherStatus=(teacher:Teacher)=>teacherIdentity(teacher,roster,profiles).status;

  const getWorkload=(teacherId:string)=>{
    const teacher=teachers.find(t=>t.id===teacherId);
    return teacher?teacherWorkload(teacher,offerings,slots,enrollments,profiles,roster):{classesCount:0,studentCount:0,uniqueSubjects:[],offerings:[],slots:[]};
  };

  // Teacher stats
  const totalCount = teachers.filter(t=>!t.directory_archived_at).length;
  const archivedCount = teachers.filter(t=>Boolean(t.directory_archived_at)).length;
  const activeCount = useMemo(() => teachers.filter((t) => !t.directory_archived_at && getTeacherStatus(t) === 'active').length, [teachers, roster, profiles]);
  const notSignedInCount = useMemo(() => teachers.filter((t) => !t.directory_archived_at && getTeacherStatus(t) === 'not_signed_in').length, [teachers, roster, profiles]);
  const suspendedCount = useMemo(() => teachers.filter((t) => !t.directory_archived_at && getTeacherStatus(t) === 'suspended').length, [teachers, roster, profiles]);

  // Subject list for filter
  const allAvailableSubjects = useMemo(() => {
    const set = new Set<string>();
    offerings.forEach((o) => {
      const subj = o.subject_name || o.subject;
      if (subj) set.add(subj);
    });
    return Array.from(set).sort();
  }, [offerings]);

  // Filtered teachers
  const filteredTeachers = useMemo(() => {
    return teachers.filter((t) => {
      const q = searchTerm.toLowerCase().trim();
      const nameMatch = t.full_name.toLowerCase().includes(q);
      const emailMatch = (t.email || '').toLowerCase().includes(q);
      const phoneMatch = (t.phone || '').includes(q);
      if (q && !nameMatch && !emailMatch && !phoneMatch) return false;

      if (statusFilter==='archived' ? !t.directory_archived_at : Boolean(t.directory_archived_at)) return false;
      const status = getTeacherStatus(t);
      if (statusFilter !== 'all' && statusFilter !== 'archived' && status !== statusFilter) return false;

      if (subjectFilter !== 'all') {
        const workload = getWorkload(t.id);
        const teaches = workload.uniqueSubjects.some((s) => s.toLowerCase() === subjectFilter.toLowerCase());
        if (!teaches) return false;
      }

      return true;
    });
  }, [teachers, searchTerm, statusFilter, subjectFilter, roster, profiles, offerings, slots, enrollments]);

  // Action handlers
  const handleViewDetails = (teacher: Teacher) => {
    setSelectedTeacher(teacher);
    setDrawerOpen(true);
  };

  const handleToggleAccess = (teacher: Teacher) => {
    if(!ready.current||writing.current){toast.error('Faculty data is not verified. Please wait or retry.');return;}
    if(teacher.directory_archived_at) return;
    const status = getTeacherStatus(teacher);
    actionExpectedStatus.current=status;setActionTeacher(teacher);
    setActionType(status === 'suspended' ? 'restore' : 'suspend');
    setConfirmModalOpen(true);
  };

  const handleDeleteTeacher = (teacher: Teacher) => {
    if(!ready.current||writing.current){toast.error('Faculty data is not verified. Please wait or retry.');return;}
    actionExpectedStatus.current=getTeacherStatus(teacher);setActionTeacher(teacher);
    setActionType(teacher.directory_archived_at ? 'unarchive' : 'archive');
    setConfirmModalOpen(true);
  };

  const executeAction = async () => {
    if (!actionTeacher||writing.current||!ready.current) {toast.error('Verify the faculty directory before changing access.');return;}
    const current=confirmed.current.teachers.find(t=>t.id===actionTeacher.id);
    if(!current||current.user_id!==actionTeacher.user_id||current.directory_archived_at!==actionTeacher.directory_archived_at||teacherIdentity(current,confirmed.current.roster,confirmed.current.profiles).status!==actionExpectedStatus.current){
      toast.error('Teacher identity or status changed. Reopen the action.');setConfirmModalOpen(false);void loadAllData();return;
    }
    writing.current=true;ready.current=false;sequence.current++;setActionBusy(true);
    try {
      if (actionType === 'archive' || actionType === 'unarchive') {
        const archive=actionType==='archive';
        const timestamp=await setTeacherDirectoryArchive(actionTeacher.id,archive);
        setTeachers(prev=>prev.map(t=>t.id===actionTeacher.id?{...t,directory_archived_at:timestamp}:t));
        setDrawerOpen(false);
        setSelectedTeacher(null);
        toast.success(archive?'Teacher directory entry archived. Account and history retained.':'Teacher directory entry restored.');
      } else {
        const suspend = actionType === 'suspend';
        await setTeacherAccountAccess(actionTeacher.id,actionTeacher.user_id??null,suspend);
        setTeachers((prev) =>
          prev.map((t) => (t.id === actionTeacher.id ? { ...t, is_active: !suspend } : t))
        );
        toast.success(
          suspend
            ? `${actionTeacher.full_name}'s teaching account was suspended.`
            : `${actionTeacher.full_name}'s account was restored to active.`
        );
      }
      setConfirmModalOpen(false);
      setActionTeacher(null);
    } catch (err: any) {
      console.error('[TeachersPage] Action error:', err);
      toast.error(err.message || 'Operation failed. Please try again.');
    }finally{writing.current=false;setActionBusy(false);if(alive.current)void loadAllData();}
  };

  return (
    <AdminShell>
      <div className="space-y-6 pb-12">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
                Teachers
              </h1>
              <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border border-amber-300 dark:border-amber-700/50">
                {UI_VERSION_BADGE}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-neutral-500 dark:text-neutral-400">
              Academy faculty, teaching workloads, weekly class schedule slots, and student allocations.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Link
              to="/admin/roster?section=teachers"
              className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] rounded-lg text-xs sm:text-sm font-semibold bg-amber-400 hover:bg-amber-500 text-neutral-900 transition-colors shadow-xs"
            >
              <Users className="w-4 h-4" />
              <span>Open faculty roster</span>
            </Link>
          </div>
        </div>

        {loadError&&<div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 flex flex-wrap items-center justify-between gap-3"><div><strong className="block">Faculty directory unavailable</strong>{hasSnapshot?'Showing last confirmed data. Changes are paused.':'No verified directory has loaded yet.'}</div><button type="button" onClick={()=>void loadAllData()} className="rounded-xl border border-amber-300 bg-white px-4 py-2 min-h-11 font-semibold">Try again</button></div>}
        {/* ── 4 STAT CARDS (ALIGNED WITH ROSTER) ── */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {/* Card 1: Total */}
          <div className="p-4 sm:p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xs">
            <div className="flex items-center justify-between text-neutral-500 dark:text-neutral-400 mb-2">
              <span className="text-xs font-medium uppercase tracking-wider">Total Faculty</span>
              <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <GraduationCap className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-neutral-900 dark:text-neutral-100">
              {loading ? (
                <div className="h-8 w-14 bg-neutral-200 dark:bg-neutral-800 animate-pulse rounded" />
              ) : (hasSnapshot ? totalCount : '—')}
            </div>
            <p className="text-[11px] sm:text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              Faculty directory entries
            </p>
          </div>

          {/* Card 2: Active */}
          <div className="p-4 sm:p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xs">
            <div className="flex items-center justify-between text-neutral-500 dark:text-neutral-400 mb-2">
              <span className="text-xs font-medium uppercase tracking-wider">Active</span>
              <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <UserCheck className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-emerald-600 dark:text-emerald-400">
              {loading ? (
                <div className="h-8 w-14 bg-neutral-200 dark:bg-neutral-800 animate-pulse rounded" />
              ) : (hasSnapshot ? activeCount : '—')}
            </div>
            <p className="text-[11px] sm:text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              Linked teaching accounts
            </p>
          </div>

          {/* Card 3: Setup Pending */}
          <div className="p-4 sm:p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xs">
            <div className="flex items-center justify-between text-neutral-500 dark:text-neutral-400 mb-2">
              <span className="text-xs font-medium uppercase tracking-wider">Setup Pending</span>
              <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                <Clock className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-amber-600 dark:text-amber-400">
              {loading ? (
                <div className="h-8 w-14 bg-neutral-200 dark:bg-neutral-800 animate-pulse rounded" />
              ) : (hasSnapshot ? notSignedInCount : '—')}
            </div>
            <p className="text-[11px] sm:text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              Awaiting verified account link
            </p>
          </div>

          {/* Card 4: Suspended */}
          <div className="p-4 sm:p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xs">
            <div className="flex items-center justify-between text-neutral-500 dark:text-neutral-400 mb-2">
              <span className="text-xs font-medium uppercase tracking-wider">Suspended</span>
              <div className="w-8 h-8 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center">
                <Lock className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-red-600 dark:text-red-400">
              {loading ? (
                <div className="h-8 w-14 bg-neutral-200 dark:bg-neutral-800 animate-pulse rounded" />
              ) : (hasSnapshot ? suspendedCount : '—')}
            </div>
            <p className="text-[11px] sm:text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              Access deactivated or on leave
            </p>
          </div>
        </div>

        {/* ── SEARCH & FILTER CONTROLS ── */}
        <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xs space-y-3">
          <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            {/* Search */}
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                placeholder="Search teachers by name, email, or phone..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-16 py-2 min-h-[44px] text-xs sm:text-sm bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700/80 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 text-neutral-900 dark:text-neutral-100 placeholder-neutral-400"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
                >
                  <span className="text-xs font-semibold">Clear</span>
                </button>
              )}
            </div>

            {/* Filter Dropdowns */}
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              {/* Status Filter */}
              <div className="flex-1 sm:flex-none">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as any)}
                  className="w-full sm:w-auto px-3 py-2 min-h-[44px] text-xs sm:text-sm font-medium bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700/80 rounded-lg text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer"
                  aria-label="Filter teachers by status"
                >
                  <option value="all">All Statuses ({totalCount})</option>
                  <option value="active">Active Only ({activeCount})</option>
                  <option value="not_signed_in">Setup Pending ({notSignedInCount})</option>
                  <option value="suspended">Suspended ({suspendedCount})</option>
                  <option value="archived">Archived entries ({archivedCount})</option>
                </select>
              </div>

              {/* Subject Filter */}
              <div className="flex-1 sm:flex-none">
                <select
                  value={subjectFilter}
                  onChange={(e) => setSubjectFilter(e.target.value)}
                  className="w-full sm:w-auto px-3 py-2 min-h-[44px] text-xs sm:text-sm font-medium bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700/80 rounded-lg text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer"
                  aria-label="Filter teachers by subject"
                >
                  <option value="all">All Subjects</option>
                  {allAvailableSubjects.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              {/* Reset Filters */}
              {(searchTerm || statusFilter !== 'all' || subjectFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setStatusFilter('all');
                    setSubjectFilter('all');
                  }}
                  className="px-3 py-2 min-h-[44px] text-xs font-semibold text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg transition-colors inline-flex items-center gap-1.5"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>

          {/* Active Filter Summary */}
          <div className="flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400 pt-1">
            <span>
              Showing <strong className="text-neutral-900 dark:text-neutral-100">{hasSnapshot?filteredTeachers.length:'—'}</strong> of{' '}
              {hasSnapshot?(statusFilter==='archived'?archivedCount:totalCount):'—'} teachers
            </span>
            <div className="flex items-center gap-1.5 text-[11px] text-neutral-400">
              <HelpCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Weekly class slots = scheduled live periods per week</span>
            </div>
          </div>
        </div>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_280px] items-start">
        <section className="min-w-0">
        {/* ── TEACHER DIRECTORY: SKELETON / EMPTY / TABLE / MOBILE ── */}
        {loading&&!hasSnapshot ? (
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-4">
            <div className="h-6 w-48 bg-neutral-200 dark:bg-neutral-800 animate-pulse rounded" />
            <div className="space-y-3">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-14 bg-neutral-100 dark:bg-neutral-800/60 animate-pulse rounded-lg" />
              ))}
            </div>
          </div>
        ) : !hasSnapshot ? null : filteredTeachers.length === 0 ? (
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-12 text-center space-y-3">
            <Users className="w-8 h-8 mx-auto text-neutral-400" />
            <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              No matching teachers found
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-sm mx-auto">
              We couldn't find any tutors matching your search or filters. Try adjusting your query or resetting filters.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setStatusFilter('all');
                setSubjectFilter('all');
              }}
              className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] rounded-lg text-xs font-semibold bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 transition-colors"
            >
              Clear filters
            </button>
          </div>
        ) : isMobile ? (
          /* Mobile Stacked Card View (<640px) */
          <div className="space-y-3">
            {filteredTeachers.map((teacher) => {
              const workload = getWorkload(teacher.id);
              const status = getTeacherStatus(teacher);
              const shownSubjects = workload.uniqueSubjects.slice(0, 2);
              const extraSubjectsCount = workload.uniqueSubjects.length - 2;

              return (
                <div
                  key={teacher.id}
                  onClick={() => handleViewDetails(teacher)}
                  className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xs space-y-3 cursor-pointer hover:border-amber-400/50 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 font-bold flex items-center justify-center text-xs shrink-0">
                        {teacher.full_name
                          .split(' ')
                          .map((n) => n[0])
                          .join('')
                          .toUpperCase()
                          .slice(0, 2)}
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                          {teacher.full_name}
                        </h4>
                        <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                          Joined {teacher.joining_date ? new Date(teacher.joining_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'N/A'}
                        </p>
                      </div>
                    </div>

                    {/* Status Pill */}
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide shrink-0 ${
                        status === 'active'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                          : status === 'not_signed_in'
                          ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                          : 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 border border-red-200 dark:border-red-800'
                      }`}
                    >
                      {teacher.directory_archived_at ? 'Archived' : status === 'active' ? (
                        <>
                          <UserCheck className="w-3 h-3" /> Active
                        </>
                      ) : status === 'not_signed_in' ? (
                        <>
                          <Clock className="w-3 h-3" /> Setup Pending
                        </>
                      ) : (
                        <>
                          <Lock className="w-3 h-3" /> Suspended
                        </>
                      )}
                    </span>
                  </div>

                  {/* Contact info */}
                  <div className="text-xs text-neutral-600 dark:text-neutral-300 space-y-1">
                    {teacher.email && (
                      <div className="flex items-center gap-2 truncate">
                        <Mail className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                        <span className="truncate">{teacher.email}</span>
                      </div>
                    )}
                    {teacher.phone && (
                      <div className="flex items-center gap-2">
                        <Phone className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                        <span>{teacher.phone}</span>
                      </div>
                    )}
                  </div>

                  {/* Subject Chips */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {shownSubjects.length === 0 ? (
                      <span className="text-[11px] text-neutral-400 italic">No assigned subjects</span>
                    ) : (
                      shownSubjects.map((subj) => (
                        <span
                          key={subj}
                          className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-neutral-100 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 border border-neutral-200 dark:border-neutral-700"
                        >
                          {subj}
                        </span>
                      ))
                    )}
                    {extraSubjectsCount > 0 && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                        +{extraSubjectsCount} more
                      </span>
                    )}
                  </div>

                  {/* Workload Metrics & Actions Bar */}
                  <div className="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-neutral-800/80 text-xs">
                    <div className="flex items-center gap-4 text-neutral-500 dark:text-neutral-400">
                      <div>
                        Slots/Wk:{' '}
                        <strong className="text-neutral-900 dark:text-neutral-100">{workload.classesCount}</strong>
                      </div>
                      <div>
                        Students:{' '}
                        <strong className="text-neutral-900 dark:text-neutral-100">{workload.studentCount}</strong>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleViewDetails(teacher);
                        }}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 min-h-[44px] inline-flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" /> Details
                      </button>
                      {(teacher.directory_archived_at || (!teacher.user_id && !teacher.email?.trim())) && <button type="button"
                        disabled={!usable} onClick={(e)=>{e.stopPropagation();handleDeleteTeacher(teacher);}}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 min-h-[44px]">
                        {teacher.directory_archived_at?'Restore entry':'Archive entry'}
                      </button>}

                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Desktop / Tablet Table View */
          <TeacherTable
            teachers={filteredTeachers}
            onView={handleViewDetails}
            offerings={offerings}
            slots={slots}
            enrollments={enrollments}
            roster={roster}
            profiles={profiles}
            onToggleAccess={usable?handleToggleAccess:undefined}
            onDelete={usable?handleDeleteTeacher:undefined}
          />
        )}

        </section>
        <aside className="space-y-3 xl:sticky xl:top-24">
          <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm"><h2 className="font-semibold">Admission tools</h2><p className="mt-1 text-xs text-neutral-500">Manage verified roster links and teaching access.</p><Link to="/admin/roster?section=teachers" className="mt-4 flex items-center justify-between rounded-xl border border-neutral-200 p-3 text-sm font-semibold">Faculty roster <span aria-hidden="true">›</span></Link><Link to="/admin/roster?section=students" className="mt-2 flex items-center justify-between rounded-xl border border-neutral-200 p-3 text-sm font-semibold">Student roster <span aria-hidden="true">›</span></Link></div>
          {hasSnapshot&&notSignedInCount>0&&<div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-950"><strong>{notSignedInCount} faculty {notSignedInCount===1?'account needs':'accounts need'} review</strong><p className="mt-1 text-xs">Check verified email and account link before assigning access.</p></div>}
        </aside>
        </div>
        {/* ── PROFILE & WORKLOAD DRAWER ── */}
        <AdminDrawer
          open={drawerOpen}
          onClose={() => {
            setDrawerOpen(false);
            setSelectedTeacher(null);
          }}
          title="Teacher Profile & Workload"
        >
          {selectedTeacher && (
            <TeacherDetailPanel
              teacher={selectedTeacher}
              status={getTeacherStatus(selectedTeacher)}
              workload={getWorkload(selectedTeacher.id)}
              onToggleAccess={!usable||selectedTeacher.directory_archived_at ? undefined : () => handleToggleAccess(selectedTeacher)}
            />
          )}
        </AdminDrawer>

        {/* ── CONFIRMATION MODAL FOR DESTRUCTIVE ACTIONS ── */}
        <ConfirmModal
          open={confirmModalOpen}
          onClose={() => {
            setConfirmModalOpen(false);
            setActionTeacher(null);
          }}
          onConfirm={executeAction}
          title={
            actionType === 'archive'
              ? `Archive ${actionTeacher?.full_name}?`
              : actionType === 'unarchive' ? 'Restore directory entry?'
              : actionType === 'suspend'
              ? `Suspend ${actionTeacher?.full_name}?`
              : `Restore Access for ${actionTeacher?.full_name}?`
          }
          description={
            actionType === 'archive'
              ? 'Hide this unlinked directory entry. No account, class assignments, schedule or history will be deleted. You can restore it from Archived entries.'
              : actionType === 'unarchive' ? 'Show this directory entry again. No account or class changes are made.'
              : actionType === 'suspend'
              ? `Suspending this teacher will disable their portal login and notify their enrolled students of faculty leave.`
              : `Restoring this teacher will re-enable their portal access and reactivate their class timetable.`
          }
          confirmLabel={
            actionType === 'archive'
              ? 'Archive entry'
              : actionType === 'unarchive' ? 'Restore entry'
              : actionType === 'suspend'
              ? 'Suspend Teacher'
              : 'Restore Access'
          }
          cancelLabel="Cancel"
          danger={false}
        />
      </div>
    </AdminShell>
  );
};

export default TeachersPage;
