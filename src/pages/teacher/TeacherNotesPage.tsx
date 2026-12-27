import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import TeacherShell from '../../components/teacher/TeacherShell';
import { NotesWorkspace, NotesFilter, noteSubject } from '../../components/common/NotesWorkspace';
import NoteViewerModal from '../../components/student/NoteViewerModal';
import { getOfferingsForTeacher, getNotesForOfferings, getTaxonomy } from '../../lib/db';
import { getSubjectsForStream } from '../../lib/db';
import { getStreamsForGrade, getBoardDef } from '../../lib/taxonomy';
import type { Note, ClassOffering } from '../../types';
import { useAuth } from '../../features/auth/AuthContext';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';


interface TeacherBoardItem {
  id: string;
  name: string;
  shortName: string;
}

export const TeacherNotesPage: React.FC = () => {
  const { profile } = useAuth();
  return <TeacherNotesContent key={profile?.id || 'signed-out'} teacherId={profile?.id || ''}/>;
};
const TeacherNotesContent: React.FC<{teacherId:string}> = ({teacherId}) => {
  const [teacherOfferings,setTeacherOfferings]=useState<ClassOffering[]>([]);
  const [notes,setNotes]=useState<Note[]>([]);
  const [taxonomy,setTaxonomy]=useState<any>(null);
  const [loading,setLoading]=useState(true);
  const [fetchError,setFetchError]=useState<string|null>(null);
  const generation=useRef(0);
  const loadData=useCallback(async()=>{
    if(!teacherId){setLoading(false);setFetchError('Sign in to view assigned notes.');return;}
    const request=++generation.current;
    setLoading(true);
    try{
      const [tax,offs]=await Promise.all([getTaxonomy(),getOfferingsForTeacher(teacherId)]);
      if(request!==generation.current)return;
      setTaxonomy(tax);
      setTeacherOfferings(offs);
      const ids=offs.map(o=>o.id);
      const allowed=new Set(ids);
      setNotes(previous=>previous.filter(n=>allowed.has(n.offering_id)));
      const next=await getNotesForOfferings(ids,true);
      if(request!==generation.current)return;
      setNotes(next.filter(n=>allowed.has(n.offering_id)));
      setFetchError(null);
    }catch{
      if(request===generation.current)setFetchError('Notes could not be verified.');
    }finally{
      if(request===generation.current)setLoading(false);
    }
  },[teacherId]);
  useEffect(()=>{void loadData();return()=>{generation.current++;};},[loadData]);
  useRealtimeTable({table:'notes',debounceMs:1500,onAny:loadData});
  useRealtimeTable({table:'class_offerings',debounceMs:1500,onAny:loadData});

  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'pdf' | 'image'>('all');

  // Derive assigned boards from the teacher's actual class offerings
  const teacherBoards = useMemo(() => {
    const map = new Map<string, { id: string; name: string; shortName: string }>();
    teacherOfferings.forEach((off) => {
      const rawB = off.board || off.board_id || (off as any).class?.board_id || (off as any).class?.board?.id || '';
      const bId = String(rawB).trim().toLowerCase();
      if (!bId) return;
      const bDef = getBoardDef(bId);
      const bName = (off as any).board_name || (off as any).class?.board?.name || bDef?.name || String(rawB).toUpperCase();
      const shortName = bDef?.shortName || bId.toUpperCase();
      if (!map.has(bId)) {
        map.set(bId, { id: bId, name: bName, shortName });
      }
    });

    return Array.from(map.values());
  }, [teacherOfferings]);

  // 4-Layer Taxonomy Filters (Board → Grade → Stream → Subject)
  const [selectedBoard, setSelectedBoard] = useState<string>('');
  const [selectedGrade, setSelectedGrade] = useState<string>('all');
  const [selectedStream, setSelectedStream] = useState<string>('all');
  const [selectedSubject, setSelectedSubject] = useState<string>('all');

  // Sync selectedBoard to the teacher's first assigned board once offerings load
  useEffect(() => {
    if (teacherBoards.length > 0) {
      if (!selectedBoard || !teacherBoards.some((b: TeacherBoardItem) => b.id === selectedBoard)) {
        setSelectedBoard(teacherBoards[0].id);
      }
    }
  }, [teacherBoards, selectedBoard]);

  // Modal / Drawer States
  const [viewerOpen, setViewerOpen] = useState(false);
  const [selectedNote, setSelectedNote] = useState<Note | null>(null);

  const teacherOfferingIds = teacherOfferings.map((o) => o.id);
  const teacherScopedNotes = notes.filter((n) => teacherOfferingIds.includes(n.offering_id));

  // Enrich raw notes with class offering and teacher details
  const enrichedNotes = teacherScopedNotes.map((note) => {
    if (note.offering) return note;
    const offering = teacherOfferings.find((o) => o.id === note.offering_id);
    return {
      ...note,
      offering,
    };
  });

  // Compute active grades from the teacher's actual assigned offerings for the selected board
  const rawGrades = teacherOfferings
    .filter((off) => {
      if (!selectedBoard) return true;
      const offBoard = String(off.board || off.board_id || (off as any).class?.board_id || '').trim().toLowerCase();
      return !offBoard || offBoard === selectedBoard;
    })
    .map((offering) => {
      const offGrade = String(
        offering.grade || (offering as any).class?.grade || taxonomy?.classes?.find((c: any) => c.id === (offering as any).class_id)?.grade || ''
      );
      const classObj = taxonomy?.classes?.find((c: any) => String(c.grade) === offGrade && (!c.board_id || c.board_id.toLowerCase() === selectedBoard));
      return {
        id: offGrade,
        label: classObj?.display_name || (offGrade ? `Class ${offGrade}` : '')
      };
    }).filter(g => g.id !== '');

  const seenGrades = new Set<string>();
  const activeGrades: { id: string; label: string }[] = rawGrades.filter((g: any) => {
    if (seenGrades.has(g.id)) return false;
    seenGrades.add(g.id);
    return true;
  });
  activeGrades.sort((a, b) => parseInt(a.id, 10) - parseInt(b.id, 10));

  // Compute active streams for selected grade
  const activeClass = taxonomy?.classes?.find(
    (c: any) => String(c.grade) === String(selectedGrade) && (c.board_id === selectedBoard || !c.board_id)
  );
  const dbStreams = activeClass && taxonomy?.streams
    ? taxonomy.streams.filter((s: any) => s.class_id === activeClass.id)
    : [];

  const teacherStreamsForSelectedGrade = teacherOfferings
    .filter((o) => {
      const offGrade = String(
        o.grade || (o as any).class?.grade || taxonomy?.classes?.find((c: any) => c.id === (o as any).class_id)?.grade || ''
      );
      return selectedGrade === 'all' || offGrade === String(selectedGrade);
    })
    .map((o) => o.stream)
    .filter(Boolean);

  const activeStreams: { id: string; name: string }[] = dbStreams.length > 0
    ? dbStreams
        .map((s: any) => ({ id: s.id, name: s.name }))
        .filter((s: any) => teacherStreamsForSelectedGrade.includes(s.name))
    : getStreamsForGrade(selectedGrade)
        .map((s) => ({ id: s.name, name: s.name }))
        .filter((s: any) => teacherStreamsForSelectedGrade.includes(s.name));

  // Scope offerings for Subject dropdown by selected Board, Grade, and Stream
  const scopedOfferings = teacherOfferings.filter((offering) => {
    const offGrade = String(
      offering.grade || (offering as any).class?.grade || taxonomy?.classes?.find((c: any) => c.id === (offering as any).class_id)?.grade || ''
    );
    if (selectedGrade && selectedGrade !== 'all' && offGrade !== String(selectedGrade)) {
      return false;
    }

    const offBoard = String(offering.board || (offering as any).class?.board_id || taxonomy?.classes?.find((c: any) => c.id === (offering as any).class_id)?.board_id || '').trim().toLowerCase();
    if (selectedBoard && selectedBoard !== 'all' && offBoard && offBoard !== selectedBoard) {
      return false;
    }

    if (selectedStream && selectedStream !== 'all') {
      const activeStreamObj = activeStreams.find((s: any) => s.id === selectedStream || s.name === selectedStream);
      const streamName = activeStreamObj?.name || (typeof selectedStream === 'string' ? selectedStream : '');
      if (streamName && selectedGrade && selectedGrade !== 'all') {
        const streamSubjects = getSubjectsForStream(String(selectedGrade), streamName) || [];
        const offeringSubject = offering.subject_name || (typeof offering.subject === 'string' ? offering.subject : offering.subject?.name) || '';
        if (
          offering.stream_id === selectedStream ||
          (typeof offering.stream === 'string' && offering.stream === streamName) ||
          (typeof offering.stream === 'object' && offering.stream?.name === streamName) ||
          streamSubjects.includes(offeringSubject)
        ) {
          return true;
        }
        return false;
      }
      return (
        offering.stream_id === selectedStream ||
        (typeof offering.stream === 'string' && offering.stream === selectedStream) ||
        !offering.stream_id
      );
    }

    return true;
  });

  // Keep selectedSubject in sync when scopedOfferings change
  useEffect(() => {
    if (selectedSubject !== 'all' && !scopedOfferings.some((o) => o.id === selectedSubject)) {
      setSelectedSubject('all');
    }
  }, [selectedGrade, selectedStream, scopedOfferings, selectedSubject]);

  // Auto-select first active grade if current grade is 'all' or not in activeGrades
  useEffect(() => {
    if (activeGrades.length > 0) {
      const isValid = activeGrades.some((g) => g.id === selectedGrade);
      if (!isValid && selectedGrade!=='all') setSelectedGrade('all');
    }
  }, [activeGrades, selectedGrade]);

  // Filter notes based on search term, format type, and 4-layer taxonomy selection
  const filteredNotes = enrichedNotes.filter((note) => {
    const matchesSearch =
      (note.chapter_name||'').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (note.title||'').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (note.offering?.subject_name && note.offering.subject_name.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (typeof note.offering?.subject === 'string' && note.offering.subject.toLowerCase().includes(searchTerm.toLowerCase()));

    const matchesType = typeFilter === 'all' || (typeFilter==='image'?/^(image|png|jpg|jpeg|webp|gif)$/i.test(note.file_type||''):note.file_type===typeFilter);

    // Taxonomy 4-Layer Match
    if (selectedSubject && selectedSubject !== 'all') {
      if (note.offering_id !== selectedSubject) return false;
    } else {
      if (!scopedOfferings.some((o) => o.id === note.offering_id)) return false;
    }

    return matchesSearch && matchesType;
  });

  const resetFilters = () => {
    setSelectedBoard(teacherBoards[0]?.id || '');
    setSelectedGrade('all');
    setSelectedStream('all');
    setSelectedSubject('all');
    setTypeFilter('all');
    setSearchTerm('');
  };

  const handleBoardChange = (bId: string) => {
    setSelectedBoard(bId);
    setSelectedGrade('all');
    setSelectedStream('all');
    setSelectedSubject('all');
  };

  const handleGradeChange = (gId: string) => {
    setSelectedGrade(gId);
    setSelectedStream('all');
    setSelectedSubject('all');
  };



  const handleViewNote = (note: Note) => {
    setSelectedNote(note);
    setViewerOpen(true);
  };

  useEffect(()=>{
    if(selectedNote&&!teacherScopedNotes.some(n=>n.id===selectedNote.id)){
      setSelectedNote(null);setViewerOpen(false);
    }
  },[teacherScopedNotes,selectedNote]);
  return (
    <TeacherShell>
      <NotesWorkspace role="teacher" search={searchTerm} onSearch={setSearchTerm}
        filters={<>
          <NotesFilter label="Board" value={selectedBoard} onChange={handleBoardChange} options={teacherBoards.length?teacherBoards.map(b=>({value:b.id,label:b.shortName})):[{value:'',label:'No assigned board'}]}/>
          <NotesFilter label="Grade" value={selectedGrade} onChange={handleGradeChange} options={[{value:'all',label:'All grades'},...activeGrades.map(g=>({value:g.id,label:g.label}))]}/>
          {selectedGrade!=='all'&&activeStreams.length>0&&<NotesFilter label="Stream" value={selectedStream} onChange={v=>{setSelectedStream(v);setSelectedSubject('all');}} options={[{value:'all',label:'All streams'},...activeStreams.map(s=>({value:s.id,label:s.name}))]}/>}
          <NotesFilter label="Subject" value={selectedSubject} onChange={setSelectedSubject} options={[{value:'all',label:'All scoped subjects'},...scopedOfferings.map(o=>({value:o.id,label:noteSubject({offering:o} as Note)+(o.grade?' · '+o.grade:'')}))]}/>
          <NotesFilter label="Format" value={typeFilter} onChange={v=>setTypeFilter(v as typeof typeFilter)} options={[{value:'all',label:'All formats'},{value:'pdf',label:'PDF'},{value:'image',label:'Images'}]}/>
        </>} onClear={resetFilters} notes={filteredNotes} loading={loading} unavailable={Boolean(fetchError)}
        onRetry={()=>void loadData()} onView={handleViewNote}/>
      {viewerOpen&&selectedNote&&!fetchError&&!loading&&<NoteViewerModal note={selectedNote} onClose={()=>{setViewerOpen(false);setSelectedNote(null);}}/>}
    </TeacherShell>
  );
};
export default TeacherNotesPage;
