import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { importedExamBounds, isImportedExamOpen } from '../../lib/importedExamWindow';
import {
  CheckCircle2,
  Calendar,
  Clock,
  Loader2,
  PlusCircle,
  RefreshCw,
} from 'lucide-react';
import { getPKTTodayString } from '../../lib/testSessionService';
import TestSetupModal from './TestSetupModal';
import {
  FBISE_GRADE_CHIP_STYLE,
  canTeacherPrepareEntry, canPublishReadyFbiseEntry, getFbiseScheduleSettings, getTeacherWindowOpenDatePKT,
  FBISE_PHASE_CHIP_STYLE,
  FBISE_PHASE_LABELS,
  FBISE_SESSION_CHIP_STYLE,
  FBISE_STREAM_CHIP_STYLE,
  formatRelativeCountdownPKT,
  formatScheduleDateChip,
  formatScheduleTimeRangePKT,
  getNormalizedEntryPhase,
  isGeneralSubjectText,
  listFbiseEntriesForTeacher,
  normalizeFbiseGrade,
  normalizeSubjectForMatch,
  sortScheduleEntriesAscending,
  type FbiseScheduleEntry,
  type FbiseScheduleSettings,
} from '../../lib/fbiseScheduleImportService';
import type { TeacherAssignedScope } from '../../lib/db';
import type { ClassOffering, TestPaper } from '../../types';

interface FbiseScheduleTeacherPanelProps {
  teacherUserId: string;
  teacherRecordId?: string | null;
  availableTests: TestPaper[];
  teacherOfferings?: ClassOffering[];
  teacherScope?: TeacherAssignedScope | null;
}

export const FbiseScheduleTeacherPanel: React.FC<FbiseScheduleTeacherPanelProps> = ({
  teacherUserId,
  teacherRecordId,
  availableTests,
  teacherOfferings = [],
  teacherScope = null,
}) => {
  const [entries, setEntries] = useState<FbiseScheduleEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [gradeFilter, setGradeFilter] = useState<string>('all');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [activeTask, setActiveTask] = useState<FbiseScheduleEntry | null>(null);
  const [settings,setSettings]=useState<FbiseScheduleSettings|null>(null);
  const [nowMs,setNowMs]=useState(Date.now());
  const request=useRef(0);
  useEffect(()=>{const id=window.setInterval(()=>setNowMs(Date.now()),1000);return()=>window.clearInterval(id);},[]);

  const scopeGradesAndSubjects = useMemo(() => {
    const gradeSet = new Set<string>();
    const streamSet = new Set<string>();
    const subjectSet = new Set<string>();

    (teacherOfferings || []).forEach((o: any) => {
      const g = normalizeFbiseGrade(o.grade || o.class?.grade || o.class_name || '');
      if (g) gradeSet.add(g);
      const st = String(
        o.stream_name || o.stream?.name || (typeof o.stream === 'string' ? o.stream : '')
      ).trim();
      if (st) streamSet.add(st);
      const s = String(
        o.subject_name || o.subject?.name || (typeof o.subject === 'string' ? o.subject : '')
      ).trim();
      if (s) subjectSet.add(s);
    });

    if (teacherScope) {
      ((teacherScope as any).grades || []).forEach((g: string) => {
        const ng = normalizeFbiseGrade(g);
        if (ng) gradeSet.add(ng);
      });
      ((teacherScope as any).streams || []).forEach((st: string) => {
        if (String(st || '').trim()) streamSet.add(String(st).trim());
      });
      ((teacherScope as any).subjects || []).forEach((s: string) => {
        if (String(s || '').trim()) subjectSet.add(String(s).trim());
      });
    }

    (availableTests || []).forEach((t) => {
      const g = normalizeFbiseGrade(t.grade);
      if (g) gradeSet.add(g);
      if (t.subject?.trim()) subjectSet.add(t.subject.trim());
    });

    return {
      grades: Array.from(gradeSet).sort(),
      streams: Array.from(streamSet).sort(),
      subjects: Array.from(subjectSet).sort(),
    };
  }, [teacherOfferings, teacherScope, availableTests]);

  const loadTasks = useCallback(async () => {
    const version=++request.current;
    setLoading(true);setError(null);setSettings(null);
    try{
      const [rows,config]=await Promise.allSettled([
        listFbiseEntriesForTeacher(teacherUserId,teacherRecordId,scopeGradesAndSubjects),
        getFbiseScheduleSettings()
      ]);
      if(version!==request.current)return;
      if(rows.status==='rejected')throw rows.reason;
      setEntries(rows.value);
      if(config.status==='fulfilled')setSettings(config.value);
      else setError('Teacher setup settings unavailable. Refresh before adding papers.');
    }catch(err:any){if(version===request.current)setError(err?.message||'Could not load your test schedule.');}
    finally{if(version===request.current)setLoading(false);}
  },[teacherUserId,teacherRecordId,scopeGradesAndSubjects]);

  useEffect(()=>{
    setEntries([]);setActiveTask(null);void loadTasks();
    return()=>{request.current++;};
  },[loadTasks]);

  const isAssigned=(entry:FbiseScheduleEntry)=>Boolean(
    entry.teacher_user_id===teacherUserId||entry.teacher_id===teacherUserId||
    (teacherRecordId&&entry.teacher_id===teacherRecordId)
  );

  const filterChoices = useMemo(() => {
    const grades = new Set<string>();
    const subjects = new Set<string>();
    entries.forEach((e) => {
      const g = normalizeFbiseGrade(e.grade);
      if (g) grades.add(g);
      if (e.subject?.trim()) subjects.add(e.subject.trim());
    });
    return {
      grades: Array.from(grades).sort(),
      subjects: Array.from(subjects).sort(),
    };
  }, [entries]);

  const filtered = useMemo(() => {
    const sorted = sortScheduleEntriesAscending(entries);
    const normFilterSubject = normalizeSubjectForMatch(subjectFilter);
    return sorted.filter((e) => {
      if (gradeFilter !== 'all' && normalizeFbiseGrade(e.grade) !== gradeFilter) return false;
      if (subjectFilter !== 'all' && !isGeneralSubjectText(e.subject)) {
        const eSub = normalizeSubjectForMatch(e.subject);
        if (!eSub.includes(normFilterSubject) && !normFilterSubject.includes(eSub)) return false;
      }
      return true;
    });
  }, [entries, gradeFilter, subjectFilter]);

  const emptyGradeLabel =
    gradeFilter !== 'all'
      ? `Grade ${gradeFilter}`
      : scopeGradesAndSubjects.grades.length === 1
      ? `Grade ${scopeGradesAndSubjects.grades[0]}`
      : 'your grades';

  const todayKey=getPKTTodayString();
  const sections = useMemo(() => {
    const todayPKT = todayKey;
    const todayMs = new Date(`${todayPKT}T00:00:00+05:00`).getTime();
    const past: FbiseScheduleEntry[] = [];
    const today: FbiseScheduleEntry[] = [];
    const thisWeek: FbiseScheduleEntry[] = [];
    const later: FbiseScheduleEntry[] = [];

    filtered.forEach((entry) => {
      const dateClean = String(entry.test_date || '').slice(0, 10);
      const targetMs = new Date(`${dateClean}T00:00:00+05:00`).getTime();
      const diffDays = Number.isNaN(targetMs)
        ? 999
        : Math.round((targetMs - todayMs) / 86400000);

      if (diffDays < 0) {
        past.push(entry);
      } else if (diffDays === 0) {
        today.push(entry);
      } else if (diffDays > 0 && diffDays <= 7) {
        thisWeek.push(entry);
      } else {
        later.push(entry);
      }
    });

    return [
      { key: 'past', title: 'Past', items: past },
      { key: 'today', title: 'Today', items: today },
      { key: 'this_week', title: 'This week (Upcoming)', items: thisWeek },
      { key: 'later', title: 'Later (Upcoming)', items: later },
    ];
  }, [filtered,todayKey]);

  const openSetupModal = (entry: FbiseScheduleEntry) => {
    if(!isAssigned(entry)||(!canTeacherPrepareEntry(entry,settings)&&!canPublishReadyFbiseEntry(entry)))return;
    setActiveTask(entry);
  };

  return (
    <div className="space-y-4 w-full max-w-full overflow-x-hidden">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-slate-900 leading-tight">My Test Schedule</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Published tests for your grades and subjects.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadTasks()}
          aria-label="Refresh schedule"
          className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-xs font-semibold hover:bg-violet-100 inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>

      {/* Filter chips for grade and subject */}
      {entries.length > 0 && (
        <div className="space-y-2">
          {filterChoices.grades.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setGradeFilter('all')}
                className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  gradeFilter === 'all'
                    ? 'bg-violet-600 text-white border-violet-600'
                    : 'bg-white text-slate-700 border-violet-200 hover:bg-violet-50'
                }`}
              >
                All Grades
              </button>
              {filterChoices.grades.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGradeFilter(g)}
                  className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    gradeFilter === g
                      ? 'bg-violet-600 text-white border-violet-600'
                      : 'bg-white text-slate-700 border-violet-200 hover:bg-violet-50'
                  }`}
                >
                  Grade {g}
                </button>
              ))}
            </div>
          )}

          {filterChoices.subjects.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setSubjectFilter('all')}
                className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  subjectFilter === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                All Subjects
              </button>
              {filterChoices.subjects.map((sub) => (
                <button
                  key={sub}
                  type="button"
                  onClick={() => setSubjectFilter(sub)}
                  className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    subjectFilter === sub
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {sub}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl bg-white border border-violet-100 p-10 flex items-center justify-center text-sm text-slate-500 gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-violet-600" />
          Loading your test schedule…
        </div>
      ) : error ? (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-700">
          {error}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl bg-white border border-dashed border-violet-200 p-8 text-center space-y-2">
          <Calendar className="w-8 h-8 text-violet-400 mx-auto" />
          <p className="text-base font-bold text-slate-900">
            No tests scheduled for {emptyGradeLabel} yet.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {sections.map((section) => {
            if (section.items.length === 0) return null;
            const isTodaySection = section.key === 'today';
            const isUpcomingSection = section.key === 'this_week' || section.key === 'later';
            const isPastSection = section.key === 'past';
            return (
              <section key={section.key} className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <h3
                    className={`text-sm font-bold ${
                      isTodaySection
                        ? 'text-violet-700'
                        : isUpcomingSection
                        ? 'text-indigo-700'
                        : 'text-slate-600'
                    }`}
                  >
                    {section.title}
                  </h3>
                  <span className="text-xs font-semibold text-slate-500">{section.items.length}</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {section.items.map((entry) => {
                    const hasTest = Boolean(
                      entry.linked_test_id || entry.test_url || entry.paper_file_path
                    );
                    const isLiveSetup = isImportedExamOpen(entry, nowMs);
                    const expired=entry.status==='closed'||entry.setup_status==='completed'||Boolean(importedExamBounds(entry)&&nowMs>importedExamBounds(entry)!.end);
                    const canPrepare=isAssigned(entry)&&canTeacherPrepareEntry(entry,settings,nowMs);
                    const canPublish=isAssigned(entry)&&canPublishReadyFbiseEntry(entry,nowMs);
                    const countdown = formatRelativeCountdownPKT(entry, nowMs);
                    const normalizedPhase = getNormalizedEntryPhase(entry);
                    const phaseStyle = FBISE_PHASE_CHIP_STYLE[normalizedPhase] || FBISE_PHASE_CHIP_STYLE.custom;

                    return (
                      <article
                        key={entry.id}
                        className={`rounded-2xl bg-white border p-4 shadow-xs flex flex-col justify-between gap-3 ${
                          isTodaySection
                            ? 'border-violet-400 ring-2 ring-violet-100'
                            : isUpcomingSection
                            ? 'border-indigo-200'
                            : isPastSection
                            ? 'border-slate-200 bg-slate-50/60 opacity-80'
                            : 'border-violet-100'
                        }`}
                      >
                        <div className="space-y-2.5">
                          {/* Subject largest bold + Countdown */}
                          <div className="flex items-start justify-between gap-3">
                            <h4 className="text-lg font-extrabold text-slate-900 leading-snug break-words min-w-0">
                              {entry.subject}
                            </h4>
                            <span
                              className={`text-xs font-bold shrink-0 px-2.5 py-1 rounded-lg border ${
                                isTodaySection
                                  ? 'bg-violet-50 text-violet-700 border-violet-200'
                                  : isPastSection
                                  ? 'bg-slate-100 text-slate-600 border-slate-200'
                                  : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              }`}
                            >
                              {countdown}
                            </span>
                          </div>

                          {/* Chips */}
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

                          {/* Date & Time */}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                            <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                              <Calendar className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                              {formatScheduleDateChip(entry.test_date)}
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                              {formatScheduleTimeRangePKT(entry.start_time, entry.end_time)}
                            </span>
                          </div>

                          {entry.syllabus && (
                            <p className="text-xs text-slate-700 bg-[#F7F5FF] rounded-xl px-3 py-2 border border-violet-100 line-clamp-2">
                              <span className="font-semibold text-slate-900">Syllabus: </span>
                              {entry.syllabus}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-violet-50">
                          <span className="text-xs font-medium text-slate-600">
                            {hasTest ? (
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  isLiveSetup ? 'text-emerald-700' : 'text-violet-700'
                                }`}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {expired?'Closed':isLiveSetup ? 'Live for students' : 'Ready (hidden)'}
                              </span>
                            ) : (
                              <span className="text-rose-700 font-semibold">Needs test setup</span>
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => openSetupModal(entry)}
                            disabled={!canPrepare&&!canPublish}
                            title={!isAssigned(entry)?'Only the assigned teacher can prepare or publish this test':canPublish?'Publish the prepared paper during its scheduled exam window':settings?'Setup opens '+getTeacherWindowOpenDatePKT(entry.test_date,settings.window_days_before)+' PKT; closes at test start':'Settings unavailable'}
                            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-700 transition cursor-pointer"
                          >
                            <PlusCircle className="w-4 h-4" />
                            {!isAssigned(entry)?'Not assigned':canPublish?'Publish Live':!canPrepare?'Setup unavailable':hasTest ? 'Update Test' : 'Add Test'}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <TestSetupModal
        open={Boolean(activeTask)}
        entry={activeTask}
        actorUserId={teacherUserId}
        actorCanPublish={false}
        teacherCanPublishReady={Boolean(activeTask&&isAssigned(activeTask))}
        teacherSettings={settings}
        availableTests={availableTests}
        onClose={() => setActiveTask(null)}
        onSaved={loadTasks}
      />
    </div>
  );
};

export default FbiseScheduleTeacherPanel;
