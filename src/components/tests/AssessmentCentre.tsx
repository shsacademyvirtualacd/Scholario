import { AnimatedMount } from '../common/PortalMotion';
import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCheck, ClipboardCheck, FileText, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../features/auth/AuthContext';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import { getAllTests, deleteTestPaper, type TeacherAssignedScope } from '../../lib/db';
import { getWrittenTests, publishWrittenTest, deleteWrittenTest } from '../../lib/writtenTestService';
import { parseTestDeadline, directTestWindow, assessmentWindowState, assessmentTimePKT } from '../../lib/testDeadline';
import type { TestPaper, TestSubmission } from '../../types';
import type { WrittenTest } from '../../types/writtenTest';
import AddTest from '../teacher/TestUploadModal';
import TeacherSubmissionsPanel from '../teacher/TeacherSubmissionsPanel';
import { WrittenTestSubmissionsList } from '../teacher/WrittenTestSubmissionsList';
import AdminCreateUnifiedTestModal from '../admin/tests/AdminCreateUnifiedTestModal';
import ConfirmModal from '../admin/ConfirmModal';
import TestViewerModal from '../common/TestViewerModal';
import './assessment-centre.css';

export function AssessmentHeading({title,detail,children}:{title:string;detail:string;children?:React.ReactNode}) {
  return <header className="at-heading"><div><h1>{title}</h1><p>{detail}</p></div>{children}</header>;
}

type Props={role:'admin'|'teacher';scope?:TeacherAssignedScope|null;ielts?:React.ReactNode};
const dueLabel=(raw:string)=>{
  const ms=parseTestDeadline(raw);
  return Number.isFinite(ms)?new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Karachi',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true}).format(ms)+' PKT':'Deadline unavailable';
};
const pending=(test:Pick<TestPaper,'submissions_count'|'graded_count'>)=>Math.max(0,(test.submissions_count||0)-(test.graded_count||0));

export default function AssessmentCentre({role,scope,ielts}:Props) {
  const {profile}=useAuth();
  const admin=role==='admin';
  const [params,setParams]=useSearchParams();
  const tab=params.get('tab')||'';
  const showIelts=!!ielts && ['ielts','ielts-writing'].includes(tab);
  const [tests,setTests]=useState<TestPaper[]>([]);
  const [writtenTests,setWrittenTests]=useState<WrittenTest[]>([]);
  const [loading,setLoading]=useState(true), [failed,setFailed]=useState(false), [onlineFailed,setOnlineFailed]=useState(false);
  const [selected,setSelected]=useState<string|null>(null), [composing,setComposing]=useState(false);
  const [online,setOnline]=useState(false), [publishing,setPublishing]=useState(false);
  const [view,setView]=useState<TestPaper|null>(null), [answer,setAnswer]=useState<TestSubmission|null>(null);
  const [query,setQuery]=useState(params.get('search')||''), [filter,setFilter]=useState(['student-results','results'].includes(tab)?'online':'all');
  const [revision,setRevision]=useState(0);
  const request=useRef(0);
  const fetchData=async()=>{
    const version=++request.current;
    setLoading(true);
    const [papers,written]=await Promise.allSettled([getAllTests(true),getWrittenTests({role,teacherScope:scope||undefined,includeGradingCounts:true})]);
    if(version!==request.current)return;
    setFailed(papers.status==='rejected');
    setOnlineFailed(written.status==='rejected');
    if(papers.status==='fulfilled')setTests(papers.value.filter(t=>!['short_question_proctored','long_question_proctored'].includes(String(t.file_type))));
    if(written.status==='fulfilled')setWrittenTests(written.value);
    setLoading(false);
  };
  useEffect(()=>{void fetchData();return ()=>{request.current++;};},[role,scope]);
  useRealtimeTable({table:'tests',debounceMs:1000,onAny:()=>void fetchData()});
  useRealtimeTable({table:'test_submissions',debounceMs:1000,onAny:()=>{setRevision(n=>n+1);void fetchData();}});
  const [now,setNow]=useState(Date.now());
  useEffect(()=>{const id=setInterval(()=>setNow(Date.now()),30000);return ()=>clearInterval(id);},[]);
  const paper=failed?undefined:tests.find(t=>t.id===selected);
  const written=onlineFailed?undefined:writtenTests.find(t=>t.id===selected);
  const items=[
    ...(failed?[]:tests).map(test=>({test,kind:'standard' as const,count:pending(test)})),
    ...(onlineFailed?[]:writtenTests).map(test=>({test,kind:'written' as const,count:pending(test)})),
  ].sort((a,b)=>Date.parse(b.test.created_at)-Date.parse(a.test.created_at));
  const matches=items.filter(({test,kind,count})=>{
    if(filter==='pending'&&!count)return false;
    if(filter==='online'&&kind!=='written')return false;
    if(filter==='papers'&&kind!=='standard')return false;
    return [test.title,test.subject,test.grade,test.board,test.stream,kind==='standard'?test.teacher_name:''].join(' ').toLowerCase().includes(query.trim().toLowerCase());
  });
  const open=(id:string|null)=>{setSelected(id);setComposing(false);window.scrollTo(0,0);};
  const afterSave=()=>{
    setComposing(false);setOnline(false);setQuery('');setFilter('all');setSelected(null);void fetchData();window.scrollTo(0,0);
  };
  const publish=async(id:string)=>{
    if(publishing)return;
    setPublishing(true);
    try{const saved=await publishWrittenTest(id);setWrittenTests(rows=>rows.map(r=>r.id===id?saved:r));toast.success('Test published.');}
    catch{toast.error('Could not publish this test. Refresh and try again.');}
    finally{setPublishing(false);}
  };
  // Confirm delete modal states
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<{
    id: string;
    title: string;
    type: 'written' | 'standard';
    force?: boolean;
    submissionCount?: number;
    answerCount?: number;
    warningNote?: string;
  } | null>(null);
  const deleteInFlightRef = useRef<{ id: string; force: boolean } | null>(null);
  // Safe delete flow with ConfirmModal (keeps force/confirmed flag until request completes)
  const triggerDelete = (id: string, title: string, type: 'written' | 'standard') => {

    deleteInFlightRef.current = null;
    setItemToDelete({ id, title, type, force: false });
    setConfirmDeleteOpen(true);
  };

  const executeDelete = async () => {
    if (!itemToDelete) return;
    const isForced = Boolean(
      itemToDelete.force ||
        (deleteInFlightRef.current?.id === itemToDelete.id && deleteInFlightRef.current.force)
    );
    deleteInFlightRef.current = { id: itemToDelete.id, force: isForced };
    try {
      if (itemToDelete.type === 'written') {
        await deleteWrittenTest(itemToDelete.id, profile?.role || 'admin', {
          force: isForced,
        });
        setWrittenTests((prev) => prev.filter((t) => t.id !== itemToDelete.id));
        setSelected(null);
      } else {
        await deleteTestPaper(itemToDelete.id, { force: isForced });
        setTests((prev) => prev.filter((t) => t.id !== itemToDelete.id));
        setSelected(null);
      }
      deleteInFlightRef.current = null;
      setConfirmDeleteOpen(false);
      setItemToDelete(null);
      toast.success('Test deleted');
      await fetchData();
    } catch (err: any) {
      if (err?.code === 'HAS_SUBMISSIONS' && err?.canForceDelete && !isForced) {
        const subCount = Number(err.submissionCount || 0);
        const ansCount = Number(err.answerCount || 0);
        const countParts = [
          `${subCount} ${subCount === 1 ? 'submission' : 'submissions'}`,
          ansCount > 0 ? `${ansCount} ${ansCount === 1 ? 'answer record' : 'answer records'}` : null,
        ].filter(Boolean);
        deleteInFlightRef.current = { id: itemToDelete.id, force: true };
        setItemToDelete((prev) =>
          prev
            ? {
                ...prev,
                force: true,
                submissionCount: subCount,
                answerCount: ansCount,
                warningNote: `This test has ${countParts.join(' and ')}. Deleting it will permanently remove ${
                  subCount === 1 ? 'that submission' : 'all of them'
                } along with the test.`,
              }
            : null
        );
        return;
      }
      console.error('Delete error:', err);
      const rawMsg = String(err?.message || '');
      const readableMsg =
        !rawMsg || /postgres|relation |constraint |syntax error|duplicate key|pgrst/i.test(rawMsg)
          ? 'Could not delete test. Please try again.'
          : rawMsg;
      toast.error(readableMsg);
      throw new Error(readableMsg);
    }
  };
  return <div className="at-centre">
    {!composing&&!selected&&<AssessmentHeading title="Assessment Centre" detail={admin?'Create tests and grade student work.':'Your classes, tests and submissions.'}>
      {!showIelts&&<button type="button" className="at-btn at-main" onClick={()=>setComposing(true)}><Plus size={19}/>Add Test</button>}
    </AssessmentHeading>}
    {ielts&&!composing&&!selected&&<div className="at-actions"><button type="button" className="at-btn" onClick={()=>setParams(showIelts?{}:{tab:'ielts-writing'})}>{showIelts?'Back to tests':'IELTS writing'}</button></div>}
    {composing?<AddTest admin={admin} onOnline={()=>setOnline(true)} onCancel={()=>setComposing(false)} onSuccess={test=>{
      setTests(rows=>[test,...rows.filter(t=>t.id!==test.id)]);afterSave();toast.success('Test published to your class.');
    }}/>:showIelts?ielts:<>
      {(failed||onlineFailed)&&<div className="at-error" role="alert">{failed&&onlineFailed?'Tests':failed?'Papers':'Online tests'} could not be loaded. <button className="at-link" onClick={()=>void fetchData()}>Retry</button></div>}
      {selected?<section className="at-review">
        <div className="at-line"><button className="at-btn" onClick={()=>{open(null);void fetchData();}}><ArrowLeft size={16}/>All tests</button>
          <button className="at-btn" disabled={loading} onClick={()=>{setRevision(n=>n+1);void fetchData();}}><RefreshCw size={15}/>Refresh</button></div>
        {paper?<TeacherSubmissionsPanel key={paper.id} selectedTest={paper} revision={revision} onOpenTestViewer={setView} onOpenSubmissionViewer={setAnswer}/>
          :written?<><h2>{written.title}</h2><WrittenTestSubmissionsList key={written.id} filterTestId={written.id} isTeacher={!admin} teacherScope={scope} revision={revision} onQueueChanged={()=>void fetchData()}/></>
          :<p role="status">{loading?'Loading submissions…':'This test is unavailable. Return to all tests or refresh.'}</p>}
      </section>:<>
        <div className="at-tools"><label><Search size={18}/><input type="search" aria-label="Search tests" placeholder="Search by title, subject or grade" value={query} onChange={e=>setQuery(e.target.value)}/></label>
          <select aria-label="Filter tests" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All tests</option><option value="pending">Papers to grade</option><option value="papers">All papers</option><option value="online">Online tests</option></select>
          <button className="at-btn" disabled={loading} aria-label="Refresh tests" onClick={()=>void fetchData()}><RefreshCw size={17}/></button>
        </div>
        {loading&&!items.length?<div className="at-empty" role="status">Loading tests…</div>:!matches.length?<div className="at-empty">
          <ClipboardCheck size={34}/><h2>{filter==='pending'&&(failed||onlineFailed)?'Grading queue could not be verified':filter==='pending'&&!query?'No submissions to grade':query||filter!=='all'?'No matching tests':failed||onlineFailed?'No tests to display':'No tests yet'}</h2>
          {query||filter!=='all'?<button className="at-link" onClick={()=>{setQuery('');setFilter('all');}}>Show all tests</button>:<p>Choose Add Test to publish a paper. Student answers will appear here for grading.</p>}
        </div>:<div className="at-list">{matches.map(({test,kind,count})=>{
          const draft=test.status==='draft';
          const window=kind==='standard'?directTestWindow(test.due_date,test.duration_minutes):null;
          const timed=window?assessmentWindowState(new Date(window.start).toISOString(),test.due_date,now):null;
          const closed=parseTestDeadline(test.due_date)<=now;
          return <article className="at-item" key={kind+test.id}>
            <div className="at-line"><span className="at-meta">{(test.board_id||test.board||'').toUpperCase()} / Grade {test.grade} / {test.subject}</span><span className={'at-tag'+(closed||draft?' at-muted':'')}>{draft?'Draft':closed?'Closed':timed?.phase==='upcoming'?'Upcoming':'Open'}</span></div>
            <h2>{test.title}</h2><p>{test.total_marks} marks · {kind==='standard'?test.teacher_name||'Class paper':'Online test'}</p>
            <p>{timed?'Starts '+assessmentTimePKT(timed.start)+' · Closes '+assessmentTimePKT(timed.end):'Due '+dueLabel(test.due_date)}</p>
            <div className="at-count"><CheckCheck size={16}/>{test.graded_count||0} of {test.submissions_count||0} graded {count>0&&<b>{count} pending</b>}</div>
            <div className="at-actions">
              {draft&&kind==='written'?admin&&<button className="at-btn at-main" disabled={publishing||closed} onClick={()=>void publish(test.id)}>Publish test</button>:<button type="button" className="at-btn at-main" onClick={()=>open(test.id)}><ClipboardCheck size={17}/>{count?'Grade submissions':'Submissions'}</button>}
              {kind==='standard'&&<button className="at-btn" onClick={()=>setView(test)}><FileText size={16}/>Paper</button>}
              {admin&&<button className="at-btn at-delete" aria-label={'Delete '+test.title} onClick={()=>triggerDelete(test.id,test.title,kind)}><Trash2 size={16}/></button>}
            </div>
          </article>;
        })}</div>}
      </>}
    </>}
    {admin&&<AnimatedMount open={online}>{()=> <AdminCreateUnifiedTestModal isOpen={online} onClose={()=>setOnline(false)} onTestCreated={afterSave}/>}</AnimatedMount>}
    {(view||answer)&&<TestViewerModal test={view} submission={answer} onClose={()=>{setView(null);setAnswer(null);}}/>}
        <ConfirmModal
          open={confirmDeleteOpen}
          autoCloseOnConfirm={false}
          onClose={() => {
            deleteInFlightRef.current = null;
            setConfirmDeleteOpen(false);
            setItemToDelete(null);
          }}
          onConfirm={executeDelete}
          title={
            itemToDelete?.force
              ? `Permanently delete "${itemToDelete?.title}"?`
              : `Delete "${itemToDelete?.title}"?`
          }
          description={
            itemToDelete?.warningNote ||
            'Are you sure you want to delete this test? If student submissions exist, you will be asked to confirm before anything is removed.'
          }
          confirmLabel={itemToDelete?.force ? 'Delete permanently' : 'Delete Test'}
          cancelLabel="Cancel"
          danger={true}
        />
  </div>;
}
