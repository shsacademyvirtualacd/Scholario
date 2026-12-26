import React from 'react';
import { ChevronDown, CreditCard, MessageCircle, Clock, Smartphone, ShieldCheck, type LucideIcon } from 'lucide-react';
import { ScheduleShortcut } from './ScheduleWorkspace';

/** Keep the real settings mounted; a collapsed card is only a presentation state. */
export function ProfileWorkspaceDisclosure({icon: Icon,title,detail,children}: {
  icon: LucideIcon; title: string; detail:string; children:React.ReactNode;
}) {
  return <details className="profile-workspace-disclosure">
    <summary><span className="workspace-shortcut-icon"><Icon size={19}/></span><span><strong>{title}</strong><small>{detail}</small></span><ChevronDown className="profile-disclosure-chevron" size={17}/></summary>
    <div className="profile-workspace-disclosure-content">{children}</div>
  </details>;
}

export function ProfileWorkspaceLinks({role}: {role:'student'|'teacher'|'admin'}) {
  return <section className="profile-workspace-card">
    <h2>{role==='student'?'Help & resources':'Staff tools'}</h2>
    {role === 'student' && <>
      <ScheduleShortcut icon={CreditCard} title="Tuition & fees" detail="View payment details" to="/student/checkout" />
      <ScheduleShortcut icon={MessageCircle} title="Message admin" detail="Get account or course support" to="/student/chat" />
    </>}
    {role === 'teacher' && <ScheduleShortcut icon={Clock} title="My timecard" detail="Attendance and shifts" to="/teacher/timecard" />}
    {role === 'admin' && <>
      <ScheduleShortcut icon={CreditCard} title="Fees" detail="Manage academy payments" to="/admin/fees"/>
      <ScheduleShortcut icon={Smartphone} title="Android app" detail="Manage app availability" to="/admin/android-app"/>
    </>}
    <ScheduleShortcut icon={ShieldCheck} title="Policies" detail="Academy guidelines" to="/dashboard/policies"/>
  </section>;
}

