import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
async function load(entry){const r=await build({entryPoints:[entry],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});return import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].text).toString('base64'));}
const {getTestDeadlineState}=await load('src/lib/testDeadline.ts');
const {parseWholeRupee}=await load('src/lib/checkoutPresentation.ts');
test('exact same-day deadline closes at exact instant and PKT calendar-only includes end of day',()=>{
 const due='2026-12-28T16:30:00+05:00';
 assert.equal(getTestDeadlineState(due,Date.parse('2026-12-28T16:29:59+05:00')).isDueToday,true);
 assert.deepEqual([getTestDeadlineState(due,Date.parse('2026-12-28T16:30:00.001+05:00')).isOverdue,getTestDeadlineState(due,Date.parse('2026-12-28T16:30:00.001+05:00')).diffDays],[true,0]);
 assert.equal(getTestDeadlineState('2026-12-28',Date.parse('2026-12-28T23:59:59.999+05:00')).isOverdue,false);
 assert.equal(getTestDeadlineState('2026-12-28',Date.parse('2026-12-29T00:00:00+05:00')).isOverdue,true);
 assert.equal(getTestDeadlineState('invalid',Date.now()).isOverdue,true);
 assert.match(readFileSync('src/components/student/StudentTestCard.tsx','utf8'),/getTestDeadlineState\(test.due_date\)/);
});
test('whole rupee fee validates typed text; empty or malformed cannot become zero',()=>{
 for(const v of ['',null,undefined,-1,'-1','123.50',1.2,'2e3',' 3000','1,000','9007199254740992',NaN,Infinity])assert.throws(()=>parseWholeRupee(v),/whole rupee/);
 for(const [v,amount] of [['0',0],['3000',3000],[4000,4000],['0900',900]])assert.equal(parseWholeRupee(v),amount);
 const page=readFileSync('src/pages/admin/AdminFeesPage.tsx','utf8');
 assert.match(page,/classAmount = .*parseWholeRupee/);assert.match(page,/filter\(\(\{cls,amount\}\)=>amount!==cls.amount\)/);
 assert.match(page,/changed class rates confirmed\. Refresh before retrying/);
 assert.match(readFileSync('src/lib/db.ts','utf8'),/amount = parseWholeRupee\(amount\)/);
});
