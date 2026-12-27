import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { UI_VERSION_BADGE } from '../../utils/version';
import AdminShell from '../../components/admin/AdminShell';
import { NotesWorkspace, NotesFilter, noteSubject } from '../../components/common/NotesWorkspace';
import AdminDrawer from '../../components/admin/AdminDrawer';
import NoteUploadForm from '../../components/admin/notes/NoteUploadForm';
import ConfirmModal from '../../components/admin/ConfirmModal';
import NoteViewerModal from '../../components/student/NoteViewerModal';
import { useAuth } from '../../features/auth/AuthContext';
import { getAllNotes, deleteNote, getAllOfferings, getTaxonomy } from '../../lib/db';
import { getSubjectsForStream } from '../../lib/db';
import { BOARDS as TAXONOMY_BOARDS, getStreamsForGrade, getGradesForBoard } from '../../lib/taxonomy';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import { toast } from 'sonner';
import type { Note, ClassOffering } from '../../types';

const BOARDS = TAXONOMY_BOARDS.map((b) => ({
  id: b.id,
  label: b.shortName.replace(/\s+Board$/i, ''),
  fullName: b.name,
}));

export const NotesManagerPage: React.FC = () => {
  const {profile}=useAuth();
  return <NotesManagerContent key={profile?.id||'signed-out'} adminId={profile?.role==='admin'?profile.id:''}/>;
};
const NotesManagerContent:React.FC<{adminId:string}>=({adminId})=>{
  const [notes, setNotes] = useState<Note[]>([]);
  const [offerings, setOfferings] = useState<ClassOffering[]>([]);
  const [taxonomy, setTaxonomy] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const generation=useRef(0);
  // ── Load from DB on mount with proper error/loading handling ──────────────
  const fetchData = useCallback(async () => {
    if(!adminId){setLoading(false);setLoadError('Sign in as an administrator.');return;}
    const request=++generation.current;
    setLoading(true);
    try {
      const [taxRes, notesRes, offeringsRes] = await Promise.all([
        getTaxonomy().catch((err) => {
          console.warn('Taxonomy fetch fallback:', err);
          return null;
        }),
        getAllNotes(),
        getAllOfferings(),
      ]);
      if(request!==generation.current)return;
      setLoadError(null);
      setTaxonomy(taxRes);
      setNotes(notesRes || []);
      setOfferings(offeringsRes || []);
    } catch (err: any) {
      if(request!==generation.current)return;
      console.error('Failed to load notes data:', err);
      setLoadError(err?.message || 'Failed to load notes repository.');
      toast.error('Unable to fetch notes. Please try again.');
    } finally {
      if(request===generation.current)setLoading(false);
    }
  }, [adminId]);

  useEffect(()=>{void fetchData();return()=>{generation.current++;};},[fetchData]);
  useRealtimeTable({table:'notes',debounceMs:1500,onAny:fetchData});
  useRealtimeTable({table:'class_offerings',debounceMs:1500,onAny:fetchData});

  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'pdf' | 'image'>('all');

  // 4-Layer Taxonomy Filters (Board → Grade → Stream → Subject)
  const [selectedBoard, setSelectedBoard] = useState<string>('fbise');
  const [selectedGrade, setSelectedGrade] = useState<string>('all');
  const [selectedStream, setSelectedStream] = useState<string>('all');
  const [selectedSubject, setSelectedSubject] = useState<string>('all');

  // Modal / Drawer States
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);

  const [selectedNote, setSelectedNote] = useState<Note | null>(null);
  const [noteToDelete, setNoteToDelete] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);


  // Enrich raw notes with class offering and teacher details
  const enrichedNotes = useMemo(() => {
    return notes.map((note) => {
      if (note.offering) return note;
      const offering = offerings.find((o) => o.id === note.offering_id);
      return {
        ...note,
        offering,
      };
    });
  }, [notes, offerings]);

  // Compute active grades from taxonomy or fallback
  const rawGrades = useMemo(() => {
    if (taxonomy && taxonomy.classes && taxonomy.classes.length > 0) {
      return taxonomy.classes
        .filter((c: any) => c.board_id === selectedBoard || (!c.board_id && selectedBoard === 'fbise'))
        .map((c: any) => ({ id: String(c.grade), label: c.display_name || `${c.grade}th` }));
    }
    return getGradesForBoard(selectedBoard).map((g) => ({ id: g.grade, label: g.displayName }));
  }, [taxonomy, selectedBoard]);

  const activeGrades = useMemo(() => {
    const seen = new Set<string>();
    const grades: { id: string; label: string }[] = rawGrades.filter((g: any) => {
      if (seen.has(g.id)) return false;
      seen.add(g.id);
      return true;
    });
    const currentBoard = BOARDS.find((b) => b.id === selectedBoard)?.label || 'Board';
    grades.push({ id: 'all', label: `All ${currentBoard}` });
    return grades;
  }, [rawGrades, selectedBoard]);

  // Compute active streams for selected grade
  const activeStreams: { id: string; name: string }[] = useMemo(() => {
    const activeClass = taxonomy?.classes?.find(
      (c: any) => String(c.grade) === String(selectedGrade) && (c.board_id === selectedBoard || !c.board_id)
    );
    const dbStreams = activeClass && taxonomy?.streams
      ? taxonomy.streams.filter((s: any) => s.class_id === activeClass.id)
      : [];

    return dbStreams.length > 0
      ? dbStreams.map((s: any) => ({ id: s.id, name: s.name }))
      : getStreamsForGrade(selectedGrade, selectedBoard).map((s) => ({ id: s.name, name: s.name }));
  }, [taxonomy, selectedGrade, selectedBoard]);

  // Scope offerings for Subject dropdown by selected Board, Grade, and Stream
  const scopedOfferings = useMemo(() => {
    return offerings.filter((offering) => {
      const offGrade = String(
        offering.grade || (offering as any).class?.grade || taxonomy?.classes?.find((c: any) => c.id === (offering as any).class_id)?.grade || ''
      );
      if (selectedGrade && selectedGrade !== 'all' && offGrade !== String(selectedGrade)) {
        return false;
      }

      const offBoard = offering.board || (offering as any).class?.board_id || taxonomy?.classes?.find((c: any) => c.id === (offering as any).class_id)?.board_id || 'fbise';
      if (selectedBoard && selectedBoard !== 'all' && offBoard !== selectedBoard) {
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
  }, [offerings, selectedGrade, selectedBoard, selectedStream, taxonomy, activeStreams]);

  // Keep selectedSubject in sync when scopedOfferings change
  useEffect(() => {
    if (selectedSubject !== 'all' && !scopedOfferings.some((o) => o.id === selectedSubject)) {
      setSelectedSubject('all');
    }
  }, [selectedGrade, selectedStream, scopedOfferings, selectedSubject]);

  // Filter notes based on search term, format type, and 4-layer taxonomy selection
  const filteredNotes = useMemo(() => {
    return enrichedNotes.filter((note) => {
      const matchesSearch =
        (note.chapter_name||'').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (note.title||'').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (note.offering?.subject_name && note.offering.subject_name.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (typeof note.offering?.subject === 'string' && note.offering.subject.toLowerCase().includes(searchTerm.toLowerCase()));

      const matchesType = typeFilter === 'all' || (typeFilter==='image'?/^(image|png|jpg|jpeg|webp|gif)$/i.test(note.file_type||''):note.file_type===typeFilter);

      // Board match
      const offBoard = note.offering?.board || (note.offering as any)?.class?.board_id || taxonomy?.classes?.find((c: any) => c.id === (note.offering as any)?.class_id)?.board_id || 'fbise';
      if (selectedBoard && selectedBoard !== 'all' && offBoard !== selectedBoard) {
        return false;
      }

      // Taxonomy 4-Layer Match
      if (selectedSubject && selectedSubject !== 'all') {
        if (note.offering_id !== selectedSubject) return false;
      } else if (selectedGrade !== 'all' || selectedStream !== 'all') {
        if (!scopedOfferings.some((o) => o.id === note.offering_id)) return false;
      }

      return matchesSearch && matchesType;
    });
  }, [enrichedNotes, searchTerm, typeFilter, selectedBoard, selectedSubject, selectedGrade, selectedStream, scopedOfferings, taxonomy]);

  const resetFilters = () => {
    setSelectedBoard('fbise');
    setSelectedGrade('all');
    setSelectedStream('all');
    setSelectedSubject('all');
    setTypeFilter('all');
    setSearchTerm('');
  };

  const handleBoardChange = (boardId: string) => {
    setSelectedBoard(boardId);
    setSelectedGrade('all');
    setSelectedStream('all');
    setSelectedSubject('all');
  };

  const handleGradeChange = (gId: string) => {
    setSelectedGrade(gId);
    setSelectedStream('all');
    setSelectedSubject('all');
  };

  const handleUploadTrigger = () => {
    setDrawerOpen(true);
  };

  const handleUploadSave = async (formData: any) => {
    if (formData?.id) {
      generation.current++;
      setNotes((prev) => [formData as Note, ...prev.filter(n=>n.id!==formData.id)]);
    }
    setDrawerOpen(false);
    if(formData?.id)toast.success('Note uploaded successfully.');
    else toast.error('Upload could not be confirmed.');
    void fetchData();
  };

  const handleDeleteTrigger = (noteId: string) => {
    setNoteToDelete(noteId);
    setDeleteModalOpen(true);
  };

  const handleConfirmDelete = async () => {
    if (!noteToDelete) return;
    const targetId = noteToDelete;
    setDeletingId(targetId);
    try {
      const receipt = await deleteNote(targetId);
      generation.current++;
      setNotes((prev) => prev.filter((n) => n.id !== targetId));
      if(selectedNote?.id===targetId){setSelectedNote(null);setViewerOpen(false);}
      void fetchData();
      toast.success(receipt.storageCleanupPending ? 'Note removed. Stored file retained for safe cleanup.' : 'Note deleted successfully.');
      setDeleteModalOpen(false);
      setNoteToDelete(null);
    } catch (err: any) {
      console.error('Delete error:', err);
      toast.error(err.message || 'Failed to delete note.');
      throw err;
    } finally {
      setDeletingId(null);
    }
  };

  const handleViewNote = (note: Note) => {
    setSelectedNote(note);
    setViewerOpen(true);
  };

  useEffect(()=>{if(selectedNote&&!notes.some(n=>n.id===selectedNote.id)){setSelectedNote(null);setViewerOpen(false);}},[notes,selectedNote]);
  return (
    <AdminShell>
      <div className="space-y-5">
        <NotesWorkspace role="admin" badge={UI_VERSION_BADGE} search={searchTerm} onSearch={setSearchTerm}
          filters={<>
            <NotesFilter label="Board" value={selectedBoard} onChange={handleBoardChange} options={BOARDS.map(b=>({value:b.id,label:b.label}))}/>
            <NotesFilter label="Grade" value={selectedGrade} onChange={handleGradeChange} options={activeGrades.map(g=>({value:g.id,label:g.id==='all'?'All grades':g.label}))}/>
            {selectedGrade!=='all'&&activeStreams.length>0&&<NotesFilter label="Stream" value={selectedStream} onChange={v=>{setSelectedStream(v);setSelectedSubject('all');}} options={[{value:'all',label:'All streams'},...activeStreams.map(s=>({value:s.id,label:s.name}))]}/>}
            <NotesFilter label="Subject" value={selectedSubject} onChange={setSelectedSubject} options={[{value:'all',label:'All scoped subjects'},...scopedOfferings.map(o=>({value:o.id,label:noteSubject({offering:o} as Note)+(o.grade?' · '+o.grade:'')}))]}/>
            <NotesFilter label="Format" value={typeFilter} onChange={v=>setTypeFilter(v as typeof typeFilter)} options={[{value:'all',label:'All formats'},{value:'pdf',label:'PDF'},{value:'image',label:'Images'}]}/>
          </>} onClear={resetFilters} notes={filteredNotes} loading={loading} unavailable={Boolean(loadError)}
          onRetry={()=>void fetchData()} onView={handleViewNote} onUpload={handleUploadTrigger}
          onDelete={handleDeleteTrigger} deletingId={deletingId}/>
        {/* Upload Drawer */}
        <AdminDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          title="Upload Academic Reference Note"
        >
          <NoteUploadForm
            offerings={offerings}
            taxonomy={taxonomy}
            initialBoard={selectedBoard}
            onUpload={handleUploadSave}
            onCancel={() => setDrawerOpen(false)}
            initialGrade={selectedGrade !== 'all' ? selectedGrade : undefined}
            initialStream={selectedStream !== 'all' ? selectedStream : undefined}
            initialOfferingId={selectedSubject !== 'all' ? selectedSubject : undefined}
          />
        </AdminDrawer>

        {/* Delete Confirmation Modal (Safety for destructive action) */}
        <ConfirmModal
          open={deleteModalOpen}
          onClose={() => {
            setDeleteModalOpen(false);
            setNoteToDelete(null);
          }}
          onConfirm={handleConfirmDelete}
          title="Delete Academic Note?"
          description="Are you sure you want to remove this note file? Once deleted, students enrolled in this offering will immediately lose access to view and download it."
          confirmLabel="Delete Note"
          cancelLabel="Keep File"
          danger
        />

        {/* Note Viewer Popover (shared from Student portal) */}
        {viewerOpen && selectedNote && !loadError && !loading && (
          <NoteViewerModal
            note={selectedNote}
            onClose={() => {
              setViewerOpen(false);
              setSelectedNote(null);
            }}
          />
        )}
      </div>
    </AdminShell>
  );
};

export default NotesManagerPage;
