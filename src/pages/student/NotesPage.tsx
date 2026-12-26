import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import StudentShell from '../../components/student/StudentShell';
import { NotesWorkspace, NotesFilter } from '../../components/common/NotesWorkspace';
import NoteViewerModal from '../../components/student/NoteViewerModal';
import { getOfferingsForStudent, getNotesForOfferings } from '../../lib/db';
import { getEnrolledSubjectsForStudent } from '../../lib/taxonomy';
import { pageCache } from '../../lib/pageCache';
import type { Note } from '../../types';
import { useAuth } from '../../features/auth/AuthContext';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';

export const NotesPage: React.FC = () => {
  const { profile } = useAuth();
  return <StudentNotesContent key={profile?.id || 'signed-out'} />;
};
const StudentNotesContent: React.FC = () => {
  const { profile } = useAuth();
  const [searchParams] = useSearchParams();
  const studentId = profile?.id || '';

  const [notes, setNotes] = useState<Note[]>([]);
  const [offerings, setOfferings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const generation = useRef(0);
  const [searchTerm, setSearchTerm] = useState(searchParams.get('search') || '');
  const [activeSubject, setActiveSubject] = useState<string>('All');
  const [selectedNote, setSelectedNote] = useState<Note | null>(null);

  const loadNotes = useCallback(async () => {
    if (!studentId) return;
    const requested = ++generation.current;
    try {
      const offs = await getOfferingsForStudent(studentId);
      if (requested !== generation.current) return;
      const ids = (offs || []).map(o => o.id);
      setOfferings(offs || []);
      // Enrollment changes must remove access to prior class notes immediately,
      // even if the refreshed notes query itself fails.
      const allowed = new Set(ids);
      setNotes(previous => previous.filter(n => allowed.has(n.offering_id)));
      setSelectedNote(previous => previous && allowed.has(previous.offering_id) ? previous : null);
      pageCache.set('student_offerings', offs || [], studentId);
      const notesList = await getNotesForOfferings(ids, true);
      if (requested !== generation.current) return;
      setNotes(notesList);
      setSelectedNote(previous=>previous ? notesList.find(n=>n.id===previous.id)||null : null);
      setUnavailable(false);
      pageCache.set('student_notes', notesList, studentId);
    } catch (err) {
      console.error('[NotesPage] Error fetching notes:', err);
      if (requested === generation.current) setUnavailable(true);
    } finally {
      if (requested === generation.current) setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    if (!studentId) return;
    const cachedNotes = pageCache.get<Note[]>('student_notes', studentId);
    const cachedOfferings = pageCache.get<any[]>('student_offerings', studentId);
    if (cachedNotes && cachedOfferings) {
      setOfferings(cachedOfferings);
      setNotes(cachedNotes.filter(n => cachedOfferings.some(o => o.id === n.offering_id)));
      setUnavailable(true); // Cached until verified by the refresh.
      setLoading(false);
    }
    void loadNotes();
    return () => { generation.current++; };
  }, [studentId, loadNotes]);

  useRealtimeTable({ table: 'notes', debounceMs: 1500, onAny: loadNotes });
  useRealtimeTable({ table: 'enrollments', filter: studentId ? `student_id=eq.${studentId}` : undefined, debounceMs: 1500, onAny: loadNotes });

  // Calculate subject counts
  const enrolledSubjects = useMemo(() => {
    return getEnrolledSubjectsForStudent(profile, offerings);
  }, [profile, offerings]);

  const subjectCounts = useMemo(() => {
    const counts: Record<string, number> = { All: notes.length };
    enrolledSubjects.forEach((sub) => {
      counts[sub] = 0;
    });

    notes.forEach((note) => {
      const rawSubj =
        note.offering?.subject_name ||
        (typeof note.offering?.subject === 'string'
          ? note.offering.subject
          : note.offering?.subject?.name) ||
        '';
      if (rawSubj) {
        counts[rawSubj] = (counts[rawSubj] || 0) + 1;
      }
    });

    return counts;
  }, [notes, enrolledSubjects]);

  const subjectList = useMemo(() => {
    const set = new Set<string>(['All', ...enrolledSubjects]);
    // Also include any subjects that have notes
    notes.forEach((note) => {
      const rawSubj =
        note.offering?.subject_name ||
        (typeof note.offering?.subject === 'string'
          ? note.offering.subject
          : note.offering?.subject?.name);
      if (rawSubj) set.add(rawSubj);
    });
    return Array.from(set);
  }, [enrolledSubjects, notes]);

  // Filter notes based on active subject and search term, sorted newest first
  const filteredNotes = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    return notes
      .filter((note) => {
        const rawSubj =
          note.offering?.subject_name ||
          (typeof note.offering?.subject === 'string'
            ? note.offering.subject
            : note.offering?.subject?.name) ||
          '';

        const matchesSubject =
          activeSubject === 'All' ||
          rawSubj.toLowerCase().trim() === activeSubject.toLowerCase().trim();

        const matchesSearch =
          !q ||
          (note.chapter_name || '').toLowerCase().includes(q) ||
          (note.title || '').toLowerCase().includes(q) ||
          rawSubj.toLowerCase().includes(q);

        return matchesSubject && matchesSearch;
      })
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }, [notes, activeSubject, searchTerm]);

  useEffect(()=>{if(!subjectList.includes(activeSubject))setActiveSubject('All');},[subjectList,activeSubject]);
  return (
    <StudentShell>
      <NotesWorkspace role="student" retryLabel="Retry notes" search={searchTerm} onSearch={setSearchTerm}
        filters={<NotesFilter label="Subject" value={activeSubject} onChange={setActiveSubject}
          options={subjectList.map(subject=>({value:subject,label:(subject==='All'?'All subjects':subject)+(unavailable?'':' ('+(subjectCounts[subject]||0)+')')}))}/>}
        onClear={()=>{setActiveSubject('All');setSearchTerm('');}}
        notes={filteredNotes} loading={loading} unavailable={unavailable}
        onRetry={()=>void loadNotes()} onView={setSelectedNote}/>
      <NoteViewerModal note={unavailable?null:selectedNote} onClose={()=>setSelectedNote(null)}/>
    </StudentShell>
  );
};
export default NotesPage;
