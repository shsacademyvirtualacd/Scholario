import {importedExamBounds,isImportedExamOpen,type ImportedExamWindow} from './importedExamWindow';
export type AssessmentStage = 'draft'|'prepare'|'ready'|'awaiting'|'live'|'completed'|'missed'|'invalid';
export function assessmentStage(row:ImportedExamWindow, now:number):AssessmentStage {
  if(row.status==='draft') return 'draft';
  if(row.status==='closed'||row.setup_status==='completed')return 'completed';
  const bounds=importedExamBounds(row);
  if(!bounds)return 'invalid';
  if(isImportedExamOpen(row,now))return 'live';
  if(now>bounds.end)return row.status==='live'||row.setup_status==='live'?'completed':'missed';
  if(now>=bounds.start)return 'awaiting';
  return row.setup_status==='ready'?'ready':'prepare';
}
