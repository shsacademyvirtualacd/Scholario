import React, { useState } from 'react';
import {
  Calendar,
  Clock,
  Award,
  User,
  Eye,
  LockKeyhole,
  Download,
  CheckCircle2,
  AlertCircle,
  ChevronRight,
  Loader2,
  FileCheck2,
  AlertTriangle,
} from 'lucide-react';
import type { TestPaper, TestSubmission } from '../../types';
import { downloadTestBlob } from '../../lib/db';
import { getTestDeadlineState, assessmentWindowState, assessmentCountdown, assessmentTimePKT } from '../../lib/testDeadline';
import { MathText } from '../common/MathText';
import {
  formatProperName,
  formatTitleCase,
  formatStandardDate,
} from '../../utils/studentFormatting';
import { StudentStatusBadge } from './shared/StudentStatusBadge';

interface StudentTestCardProps {
  test: TestPaper;
  submission?: TestSubmission;
  isSelected?: boolean;
  onSelect: (test: TestPaper) => void;
  onView: (test: TestPaper) => void;
}

export const StudentTestCard: React.FC<StudentTestCardProps> = ({
  test,
  submission,
  isSelected,
  onSelect,
  onView,
}) => {
  const [downloading, setDownloading] = useState(false);

  // Calendar labels are Pakistan-local; submission access uses the exact instant.
  const {deadlineMs,diffDays,isOverdue,isDueToday,isDueSoon}=getTestDeadlineState(test.due_date);
  const timedWindow=assessmentWindowState(test.starts_at,test.due_date);
  const paperUnavailable = test.paper_access === 'closed' || (test.scheduled === true && isOverdue) || (!!timedWindow&&timedWindow.phase!=='open');

  const isSubmitted = Boolean(submission);
  const isGraded = submission?.status === 'graded';

  // Check late submission
  const isSubmittedLate =
    isSubmitted &&
    submission?.submitted_at &&
    new Date(submission.submitted_at).getTime() > deadlineMs;

  const handleDownload = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if(paperUnavailable)return;
    setDownloading(true);
    try {
      await downloadTestBlob(test);
    } catch {
      if (test.file_url) {
        const link = document.createElement('a');
        link.href = test.file_url;
        link.download = `${test.title || 'test'}.pdf`;
        link.target = '_blank';
        link.click();
      }
    } finally {
      setDownloading(false);
    }
  };

  const handleView = (e: React.MouseEvent) => {
    e.stopPropagation();
    if(!paperUnavailable)onView(test);
  };

  const titleClean = formatTitleCase(test.title);
  const teacherName = formatProperName(test.teacher_name || 'Faculty Teacher');

  // Due label
  let dueLabel = '';
  if (isSubmitted) {
    dueLabel = `Submitted ${formatStandardDate(submission?.submitted_at)}`;
  } else if (timedWindow) {
    dueLabel=timedWindow.phase==='upcoming'?'Starts in '+assessmentCountdown(timedWindow.remaining):timedWindow.phase==='open'?'Closes in '+assessmentCountdown(timedWindow.remaining):'Test closed';
  } else if (!Number.isFinite(diffDays)) {
    dueLabel = 'Deadline unavailable';
  } else if (isOverdue && diffDays === 0) {
    dueLabel = 'Overdue';
  } else if (isOverdue) {
    const absDays = Math.abs(diffDays);
    dueLabel = `Overdue by ${absDays} ${absDays === 1 ? 'day' : 'days'}`;
  } else if (isDueToday) {
    dueLabel = 'Due today';
  } else {
    dueLabel = `Due in ${diffDays} ${diffDays === 1 ? 'day' : 'days'}`;
  }

  const sameSubject = titleClean.trim().toLowerCase() === test.subject?.trim().toLowerCase();

  return (
    <article
      className={`sch-test-card relative isolate flex min-w-0 flex-col gap-3 rounded-2xl border bg-white p-4 text-left shadow-[0_3px_14px_rgba(15,40,66,0.045)] transition-colors hover:border-teal-500 ${
        isSelected ? 'border-teal-600 ring-2 ring-teal-600/10' : 'border-slate-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
          <span className="rounded-lg bg-teal-50 px-2 py-1 font-bold text-teal-800">Grade {test.grade}</span>
          {!sameSubject && <span className="break-words">{test.subject}</span>}
        </span>
        {isGraded ? (
          <StudentStatusBadge
            status="graded"
            label={`Graded (${submission?.marks_obtained ?? '—'}/${test.total_marks})`}
            size="sm"
          />
        ) : isSubmittedLate ? (
          <StudentStatusBadge status="submitted_late" label="Submitted late" size="sm" />
        ) : isSubmitted ? (
          <StudentStatusBadge status="submitted" label="Submitted" size="sm" />
        ) : timedWindow?.phase==='upcoming' ? (
          <StudentStatusBadge status="upcoming" label="Upcoming" size="sm" />
        ) : timedWindow?.phase==='open' ? (
          <StudentStatusBadge status="todo" label="Live test" size="sm" />
        ) : isOverdue ? (
          <StudentStatusBadge status="overdue" label="Overdue" size="sm" />
        ) : isDueSoon || isDueToday ? (
          <StudentStatusBadge status="due_soon" label={isDueToday ? 'Due today' : 'Due soon'} size="sm" />
        ) : (
          <StudentStatusBadge status="todo" label="To do" size="sm" />
        )}
      </div>
      <h4 className="text-base font-extrabold leading-snug tracking-tight text-slate-900 [overflow-wrap:anywhere]">
        {titleClean || test.subject}
      </h4>
      <button
        type="button"
        aria-label={`Open details for ${titleClean || test.subject}, Grade ${test.grade}`}
        aria-pressed={isSelected}
        onClick={() => onSelect(test)}
        className="absolute inset-0 cursor-pointer rounded-2xl bg-transparent"
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-slate-600">
        <span className="flex min-w-0 items-center gap-1.5"><User size={14} aria-hidden="true" className="shrink-0" />{teacherName}</span>
        <span className="flex items-center gap-1.5 font-bold text-slate-800"><Award size={15} aria-hidden="true" className="text-teal-700" />{test.total_marks} marks</span>
      </div>
      {timedWindow && (
        <dl className="grid grid-cols-2 divide-x divide-slate-200 rounded-xl bg-slate-50 py-3 text-xs text-slate-800">
          {([['Starts', timedWindow.start], ['Closes', timedWindow.end]] as const).map(([label, time]) => (
            <div key={label} className="min-w-0 px-3">
              <dt className="mb-1 flex items-center gap-1.5 font-medium text-slate-600"><Calendar size={13} aria-hidden="true" />{label}</dt>
              <dd className="font-bold leading-relaxed tabular-nums text-balance">{assessmentTimePKT(time)}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className={`flex items-center gap-1.5 font-bold tabular-nums ${!isSubmitted && isOverdue ? 'text-rose-700' : 'text-teal-800'}`}>
          <Clock size={14} aria-hidden="true" />{dueLabel}
        </span>
        {paperUnavailable ? (
          <span className="flex min-h-9 items-center gap-1.5 font-semibold text-slate-600">
            <LockKeyhole size={14} aria-hidden="true" />
            {timedWindow?.phase === 'upcoming' ? 'Locked until start' : 'Paper closed'}
          </span>
        ) : (
          <button type="button" onClick={handleView} className="relative z-10 flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-slate-900 px-3 font-bold text-white hover:bg-teal-800">
            <Eye size={15} aria-hidden="true" /> View paper
          </button>
        )}
      </div>
    </article>
  );
};

export default StudentTestCard;
