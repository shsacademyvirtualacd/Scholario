import type { Note } from '../../types';
export const noteSubject = (note: Note) => note.offering?.subject_name || (typeof note.offering?.subject === 'string' ? note.offering.subject : note.offering?.subject?.name) || 'Study material';
export const noteTitle = (note: Note) => note.chapter_name || note.title || 'Study material';
export const noteFormat = (note: Note) => String(note.file_type || 'File').toUpperCase();
export function noteMonth(date: string) {
  const d = new Date(date);
  if (!Number.isFinite(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Karachi',year:'numeric',month:'2-digit'}).formatToParts(d);
  return parts.find(p=>p.type==='year')?.value+'-'+parts.find(p=>p.type==='month')?.value;
}
export function sortNotes(notes: Note[], sort: 'newest' | 'oldest' | 'title', month = 'all') {
  return notes.filter(n=>month==='all'||noteMonth(n.created_at)===month).slice().sort((a,b)=>{
    if(sort==='title')return noteTitle(a).localeCompare(noteTitle(b))||a.id.localeCompare(b.id);
    const at=Date.parse(a.created_at),bt=Date.parse(b.created_at);
    if(!Number.isFinite(at))return Number.isFinite(bt)?1:a.id.localeCompare(b.id);
    if(!Number.isFinite(bt))return -1;
    return (sort==='oldest'?at-bt:bt-at)||a.id.localeCompare(b.id);
  });
}
