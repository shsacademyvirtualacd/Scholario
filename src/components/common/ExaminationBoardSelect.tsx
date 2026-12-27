import { examinationBoardOptions, normalizeExaminationBoard } from '../../lib/examinationBoards';

export default function ExaminationBoardSelect({group,grade,value,onChange,disabled=false}:{
  group?:string|null;grade?:string|null;value:string|null;onChange:(value:string|null)=>void;disabled?:boolean;
}) {
  const boards=examinationBoardOptions(group,grade);
  if (!boards.length) return null;
  return <label className="block text-sm font-semibold space-y-1">
    <span>Individual examination board (optional)</span>
    <select className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-900 dark:bg-slate-900 dark:border-slate-700 dark:text-white" value={normalizeExaminationBoard(group,value,grade)||''}
      onChange={e=>onChange(e.target.value||null)} disabled={disabled}>
      <option value="">Not specified</option>
      {boards.map(board=><option key={board.id} value={board.id}>{board.name}</option>)}
    </select>
    <span className="block text-xs font-normal text-slate-500">This tag does not change classes, tuition, or enrollment.</span>
  </label>;
}
