import React from 'react';
import { CalendarDays, ChevronRight, Clock, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatWorkspaceDate, type WorkspaceDay } from '../../lib/workspaceSchedule';
import './schedule-workspace.css';

export function ScheduleDayPanel({days, activeDay, select, loading}: {days: WorkspaceDay[]; activeDay: number; select: (day:number)=>void; loading:boolean}) {
  const first = days[0], last = days[days.length-1], today = days.find(d=>d.today);
  return <div className="workspace-calendar">
    <div className="workspace-calendar-heading">
      <div><h2>{formatWorkspaceDate(first.date,{weekday:undefined,day:undefined,month:'long',year:'numeric'})}</h2>
        <p>{formatWorkspaceDate(first.date,{weekday:undefined,year:undefined})} – {formatWorkspaceDate(last.date,{weekday:undefined,year:undefined})}</p></div>
      {today && <button className="workspace-today" type="button" onClick={()=>select(today.index)}>Today</button>}
    </div>
    <div className="workspace-calendar-days" role="group" aria-label="Choose a schedule date">
      {days.map(d=><button type="button" key={d.index} onClick={()=>select(d.index)} aria-pressed={d.index===activeDay} aria-current={d.today?'date':undefined} aria-label={formatWorkspaceDate(d.date,{weekday:'long',month:'long'}) + (loading?'': ', '+d.count+(d.count===1?' class':' classes'))}>
        <span>{d.name.slice(0,3)}</span><strong>{Number(d.date.slice(-2))}</strong><i data-has-classes={!loading&&d.count>0} aria-hidden="true"/>
      </button>)}
    </div>
  </div>;
}

export function ScheduleSummary({day, loading, cancelled=0}: {day:WorkspaceDay; loading:boolean; cancelled?:number}) {
  return <section className="workspace-astra-panel"><h2><CalendarDays size={17}/>{day.today?'Today':'Selected day'}</h2>
    <dl className="workspace-summary-list"><div><dt>Date</dt><dd>{formatWorkspaceDate(day.date)}</dd></div>
      <div><dt>Classes scheduled</dt><dd>{loading?'—':day.count}</dd></div>
      {cancelled>0 && <div><dt>Cancelled</dt><dd>{cancelled}</dd></div>}
      <div><dt>Time zone</dt><dd>Pakistan · PKT</dd></div>
    </dl></section>;
}
export function ScheduleShortcut({icon:Icon, title, detail, to, onClick}: {icon:LucideIcon; title:string; detail:string; to?:string; onClick?:()=>void}) {
  const body=<><span className="workspace-shortcut-icon"><Icon size={19}/></span><span><strong>{title}</strong><small>{detail}</small></span><ChevronRight className="workspace-shortcut-arrow" size={17}/></>;
  if(to) return <Link className="workspace-shortcut" to={to}>{body}</Link>;
  return <button className="workspace-shortcut" type="button" onClick={onClick}>{body}</button>;
}
export function ScheduleHint({title, children}: {title:string;children:React.ReactNode}) {
  return <section className="workspace-astra-panel workspace-hint"><span className="workspace-shortcut-icon"><Clock size={19}/></span><div><h2>{title}</h2><p>{children}</p></div></section>;
}
