import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { isProvincialCurriculum, normalizeExaminationBoard } from '../../lib/examinationBoards';
import type { Profile } from '../../types';
import ExaminationBoardSelect from './ExaminationBoardSelect';
import { toast } from 'sonner';

export default function ExaminationBoardTagEditor({profile,onSaved}:{profile:Profile;onSaved:(value:string|null)=>void|Promise<void>}) {
  const [value,setValue]=useState(profile.examination_board||null);
  const [busy,setBusy]=useState(false);
  if (!isProvincialCurriculum(profile.board_id)|| profile.role!=='student') return null;
  const grade=profile.class?.grade;
  const tag=normalizeExaminationBoard(profile.board_id,value,grade);
  return <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
    <ExaminationBoardSelect group={profile.board_id} grade={grade} value={tag} onChange={setValue} disabled={busy}/>
    <button type="button" className="rounded-xl bg-neutral-900 px-4 py-2 text-white text-sm font-bold disabled:opacity-50" disabled={busy||tag===(profile.examination_board||null)}
      onClick={async()=>{
        setBusy(true);
        try {
          let query=(supabase as any).from('profiles').update({examination_board:tag}).eq('id',profile.id).eq('role','student').eq('board_id',profile.board_id!);
          query=profile.class_id?query.eq('class_id',profile.class_id):query.is('class_id',null);
          const {data,error}=await query.select('id, examination_board').maybeSingle();
          if(error||!data||data.examination_board!==tag)throw error||new Error('Student profile changed');
          await onSaved(tag);
          toast.success('Examination board saved');
        } catch {
          toast.error('Could not save the examination board. Reload and try again.');
        } finally { setBusy(false); }
      }}> {busy?'Saving…':'Save examination board'}</button>
  </div>;
}
