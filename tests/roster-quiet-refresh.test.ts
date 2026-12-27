import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { createRosterRefreshQueue, verifiedRosterFeeIdentity, publishRosterFeeSnapshot } from '../src/lib/rosterRefreshQueue';
import { getRosterFeeStatus, rosterFeeStatusLabel, showRosterFeeFailure, verifyRosterFeeIntent, rosterPaidBadgeLabel } from '../src/lib/rosterFeeDirectory';
function deferred<T>() {let resolve!:(value:T)=>void,reject!:(reason:unknown)=>void;const promise=new Promise<T>((r,j)=>{resolve=r;reject=j;});return {promise,resolve,reject};}
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
const p={id:'s',role:'student'};const r={id:'r',profile_id:'s',role:'student'};
const paid={student_id:'s',status:'paid' as const};const pending={student_id:'s',status:'pending' as const};
test('ordinary checking is neutral; only completed actual fee read failure triggers warning',()=>{
 assert.equal(showRosterFeeFailure(true,false,true,''),false);
 assert.equal(showRosterFeeFailure(true,false,false,''),true);
 assert.equal(showRosterFeeFailure(true,true,false,''),false);
 assert.equal(showRosterFeeFailure(true,false,false,'directory failed'),false);
 assert.equal(rosterFeeStatusLabel(getRosterFeeStatus(true,false,true,paid)),'Checking status');
 assert.equal(rosterFeeStatusLabel(getRosterFeeStatus(true,false,false,paid)),'Status unavailable');
 assert.equal(getRosterFeeStatus(true,true,false,paid),'paid');
});
test('fee result waits for fresh exact identity but not delayed taxonomy; stale or rejected reads never publish',async()=>{
 const identity=deferred<[typeof r[],typeof p[]]>(),fees=deferred<typeof paid[]>(),taxonomy=deferred<void>();
 let directoryReady=false,published:string[]=[];let current=true;
 const feeReady=publishRosterFeeSnapshot(identity.promise,fees.promise,()=>current,([rr,pp],results)=>{const map=verifiedRosterFeeIdentity(rr,pp);published=results.filter(f=>map.get('r')===f.student_id).map(f=>f.status);});
 const whole=Promise.all([feeReady,taxonomy.promise]).then(()=>{directoryReady=true;});
 fees.resolve([paid]);await tick();assert.deepEqual(published,[]);identity.resolve([[r],[p]]);await feeReady;
 assert.deepEqual(published,['paid']);assert.equal(directoryReady,false);taxonomy.resolve();await whole;assert.equal(directoryReady,true);
 const delayed=deferred<typeof pending[]>();const wrong=publishRosterFeeSnapshot(Promise.resolve([[r],[p]] as [typeof r[],typeof p[]]),delayed.promise,()=>current,()=>{published=['pending'];});current=false;delayed.resolve([pending]);await wrong;assert.deepEqual(published,['paid']);
 await assert.rejects(publishRosterFeeSnapshot(Promise.reject(Error('identity unavailable')),Promise.resolve([paid]),()=>true,()=>assert.fail('must not publish')),/identity unavailable/);
});
test('fresh identity cannot confirm a relinked, conflicting or duplicate account',()=>{
 assert.equal(verifiedRosterFeeIdentity([r],[p]).get('r'),'s');
 assert.equal(verifiedRosterFeeIdentity([{...r,profile_id:'other'}],[p]).get('r'),undefined);
 assert.equal(verifiedRosterFeeIdentity([{...r,directory_conflict:true}],[p]).size,0);
 assert.equal(verifiedRosterFeeIdentity([r,{...r,id:'other'}],[p]).size,0);
 assert.equal(verifiedRosterFeeIdentity([{...r,role:'teacher'}],[p]).size,0);
});
test('overlapping post-save/realtime reloads coalesce to one trailing newest generation',async()=>{
 const queue=createRosterRefreshQueue(),first=deferred<void>();let seq=0;const starts:number[]=[],commits:number[]=[];let simultaneous=0,max=0;
 const request=(pause?:Promise<void>)=>{const generation=++seq;return queue.run(async()=>{starts.push(generation);max=Math.max(max,++simultaneous);if(pause)await pause;if(seq===generation)commits.push(generation);simultaneous--;});};
 const active=request(first.promise);await request();await request();await request();assert.deepEqual(starts,[1]);first.resolve();await active;
 assert.deepEqual(starts,[1,4]);assert.deepEqual(commits,[4]);assert.equal(max,1);
 const second=deferred<void>(),running=request(second.promise);await request();queue.cancel();second.resolve();await running;assert.deepEqual(starts,[1,4,5]);
});
test('paid fee with pending registration never falls through to a generic Pending financial label',()=>{
 assert.equal(rosterPaidBadgeLabel(false),'Paid · registration pending');assert.equal(rosterPaidBadgeLabel(true),'Active · Paid');assert.equal(rosterFeeStatusLabel('paid'),'Paid');assert.equal(rosterFeeStatusLabel('pending'),'Pending payment review');
 const src=readFileSync('src/pages/admin/RosterManagerPage.tsx','utf8');assert.match(src,/if \(feeStatusVal === 'paid'\)/);assert.match(src,/rosterPaidBadgeLabel\(isActive\)/);assert.match(src,/Paid · account checking/);assert.match(src,/if \(feeStatusVal === 'pending'\)/);assert.match(src,/Awaiting payment review/);assert.match(src,/Registration pending/);assert.match(src,/rosterFeeStatusLabel\(feeStatusFor\(detailEntry\)\)/);
});
test('profile-only save does not perform or imply a payment write; explicit same-Paid selection fails if current row is Pending',async()=>{
 let writes=0,reads=0;const unchanged={verified:true,studentId:'s',original:'paid',selected:'paid' as const,write:async()=>{writes++;return {auditNoteSaved:true};},read:async()=>{reads++;return pending;}};
 assert.deepEqual(await verifyRosterFeeIntent({...unchanged,touched:false}),{kind:'none'});assert.equal(writes,0);assert.equal(reads,0);
 await assert.rejects(verifyRosterFeeIntent({...unchanged,touched:true}),/not confirmed/);assert.equal(writes,0);assert.equal(reads,1);
 assert.deepEqual(await verifyRosterFeeIntent({...unchanged,touched:true,read:async()=>paid}),{kind:'unchanged',status:'paid',auditNoteSaved:true});assert.equal(writes,0);
});
test('explicit Pending→Paid preserves verified receipt/write branch and requires exact readback, never false success',async()=>{
 let writes=0;const changed={verified:true,touched:true,studentId:'s',original:'pending',selected:'paid' as const,write:async()=>{writes++;return {auditNoteSaved:true};},read:async()=>paid};
 assert.deepEqual(await verifyRosterFeeIntent(changed),{kind:'changed',status:'paid',auditNoteSaved:true});assert.equal(writes,1);
 await assert.rejects(verifyRosterFeeIntent({...changed,read:async()=>pending}),/not confirmed/);assert.equal(writes,2);
 await assert.rejects(verifyRosterFeeIntent({...changed,read:async()=>({...paid,student_id:'wrong'})}),/not confirmed/);
 await assert.rejects(verifyRosterFeeIntent({...changed,verified:false,write:async()=>assert.fail('unverified write')}),/unavailable/);
 await assert.rejects(verifyRosterFeeIntent({...changed,write:async()=>{throw Error('Receipt changed');},read:async()=>assert.fail('failed receipt cannot confirm')}),/Receipt changed/);
 const src=readFileSync('src/pages/admin/RosterManagerPage.tsx','utf8');assert.match(src,/feeChoiceTouched\.current=false/);assert.match(src,/feeChoiceTouched\.current=true;setEditStudentFeeStatus\('paid'\)/);assert.match(src,/reviewPendingPayment\(profile\.id,editStudentFeeStatus/);assert.match(src,/Payment status was not changed/);assert.match(src,/Profile changes saved; payment change was not confirmed/);
 assert.match(src,/!directoryReady\.current\|\|writing\.current/);assert.match(src,/publishRosterFeeSnapshot\(identity,feeRead/);assert.match(src,/showRosterFeeFailure\(hasSnapshot,feeDataVerified,feeLoading,loadError\)/);
});
