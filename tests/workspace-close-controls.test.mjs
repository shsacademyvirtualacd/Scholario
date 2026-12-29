import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync('src/'+p,'utf8');
test('shared workspace close controls have visible labels and preserve callbacks, dismissal and interactive guards',()=>{
 for(const file of ['components/common/PortalModal.tsx','components/common/ConfirmModal.tsx','components/common/ProfileDropdownMenu.tsx','components/common/TestViewerModal.tsx','components/student/shared/StudentBottomSheet.tsx','components/student/QuickStartModal.tsx','components/sage/SageProfilePanel.tsx','components/teacher/WrittenTestGradingModal.tsx']){
  const src=read(file);assert.doesNotMatch(src,/<X\b/,file);assert.match(src,/>Close<\/span>/,file);assert.match(src,/onClick=\{(?:onClose|handleClose|handleFinish)\}/,file);
 }
 const modal=read('components/common/PortalModal.tsx');assert.match(modal,/disableBackdropClose/);assert.match(modal,/useEscapeToClose\(open, onClose, disableEscapeClose\)/);assert.match(modal,/hideCloseButton/);
 const confirm=read('components/common/ConfirmModal.tsx');assert.match(confirm,/id="confirm-modal-close-btn"[\s\S]{0,180}disabled=\{isPending\}/);assert.match(confirm,/id="confirm-modal-cancel-btn"[\s\S]{0,180}disabled=\{isPending\}/);
 const exam=read('components/student/WrittenTestExamModal.tsx');assert.match(exam,/phase !== 'in_exam' && \([\s\S]{0,220}aria-label="Close exam preview"/);assert.doesNotMatch(exam,/<X\b/);
 const search=read('components/common/GlobalSearchModal.tsx');assert.match(search,/aria-label="Close search"[\s\S]{0,120}>Close<\/span>/);assert.match(search,/aria-label="Clear search query"[\s\S]{0,100}<X/);
 const sage=read('components/sage/SageChatView.tsx');assert.match(sage,/aria-label="Close companion picker"[\s\S]{0,160}>Close<\/span>/);assert.match(sage,/title="Remove attachment"[\s\S]{0,100}<X/);
});
test('version alert retains one defer button and real refresh without redundant X or decorative refresh icon',()=>{
 const src=read('components/common/UpdatePrompt.tsx');assert.doesNotMatch(src,/<(?:X|RotateCw)\b/);assert.equal((src.match(/onClick=\{handleDismiss\}/g)||[]).length,1);assert.match(src,/onClick=\{handleUpdate\}/);assert.match(src,/performFullUpdateAndReload/);assert.match(src,/>\s*Later\s*</);
});
