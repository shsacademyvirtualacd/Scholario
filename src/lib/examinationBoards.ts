/** Individual student examination-board metadata. Curriculum groups remain unchanged. */
export const EXAMINATION_BOARDS = [
  ...['Bahawalpur','Dera Ghazi Khan','Faisalabad','Gujranwala','Lahore','Multan','Rawalpindi','Sahiwal','Sargodha'].map(name => ({ group: 'punjab', id: 'bise-'+name.toLowerCase().replace(/ /g,'-'), name: 'BISE '+name })),
  ...['Peshawar','Abbottabad','Bannu','Dera Ismail Khan','Kohat','Malakand','Mardan','Swat'].map(name => ({ group: 'kpk', id: 'bise-'+name.toLowerCase().replace(/ /g,'-'), name: 'BISE '+name })),
  ...['Hyderabad','Sukkur','Larkana','Mirpurkhas','Shaheed Benazirabad'].map(name => ({ group: 'sindh', id: 'bise-'+name.toLowerCase().replace(/ /g,'-'), name: 'BISE '+name })),
  {group:'sindh',id:'bse-karachi',name:'BSE Karachi (SSC)', grades:['9','10']},
  {group:'sindh',id:'bie-karachi',name:'BIE Karachi (HSSC)', grades:['11','12']},
  {group:'balochistan',id:'bbise-quetta',name:'BBISE Quetta'},
] as {group:string;id:string;name:string;grades?:string[]}[];
export const PROVINCIAL_GROUPS = ['punjab','kpk','sindh','balochistan'];
export function isProvincialCurriculum(group?:string|null): boolean {
  return !!group && PROVINCIAL_GROUPS.includes(group);
}
export function examinationBoardOptions(group?:string|null, grade?:string|null) {
  const level=String(grade||'').match(/(?:^|[^0-9])(9|10|11|12)(?:[^0-9]|$)/)?.[1];
  return EXAMINATION_BOARDS.filter(board => board.group===group && (!board.grades || !level || board.grades.includes(level)));
}
export function normalizeExaminationBoard(group: string|null|undefined, value: unknown, grade?: string|null): string|null {
  return examinationBoardOptions(group,grade).find(board=>board.id===value)?.id || null;
}
export function examinationBoardLabel(group:string|null|undefined,tag:unknown,grade?:string|null) {
  const id=normalizeExaminationBoard(group,tag,grade);
  return EXAMINATION_BOARDS.find(board=>board.id===id)?.name || 'Not specified';
}
export function matchesExaminationBoard(group:string|null|undefined,tag:unknown,filter:string) {
  return filter==='all' || (isProvincialCurriculum(group) &&
    (filter==='unknown' ? normalizeExaminationBoard(group,tag)===null : normalizeExaminationBoard(group,tag)===filter));
}
