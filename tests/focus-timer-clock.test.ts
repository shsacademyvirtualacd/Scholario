import test from 'node:test';
import assert from 'node:assert/strict';
import {advanceFocusTimer,initialFocusTimer,toggleFocusTimer,selectFocusMode,resetFocusTimer,FOCUS_MS,BREAK_MS} from '../src/lib/focusTimer';
const t=1_000_000_000;
test('late callbacks use actual elapsed time, not count of timer ticks',()=>{
  const started=toggleFocusTimer(initialFocusTimer(),t);
  assert.equal(advanceFocusTimer(started,t+90_000).remainingMs,FOCUS_MS-90_000);
  assert.equal(advanceFocusTimer(started,t+FOCUS_MS).mode,'break');
  assert.equal(advanceFocusTimer(started,t+FOCUS_MS+120_000).remainingMs,BREAK_MS-120_000);
});
test('background delays across several cycles count only completed focus phases, with no duplicate transition',()=>{
  const started=toggleFocusTimer(initialFocusTimer(),t);
  const now=t+FOCUS_MS+BREAK_MS+FOCUS_MS+2_000;
  const late=advanceFocusTimer(started,now);
  assert.equal(late.mode,'break');assert.equal(late.sessions,2);assert.equal(late.remainingMs,BREAK_MS-2_000);
  assert.deepEqual(advanceFocusTimer(late,now),late);
  assert.deepEqual(advanceFocusTimer(started,now),late); // updater is pure even if React evaluates it twice
  assert.deepEqual(advanceFocusTimer(started,t+2*(FOCUS_MS+BREAK_MS)),{mode:'focus',remainingMs:FOCUS_MS,deadline:t+2*(FOCUS_MS+BREAK_MS)+FOCUS_MS,sessions:2});
});
test('pause, resume, reset and selecting a mode preserve real elapsed time and completed count',()=>{
  const started=toggleFocusTimer(initialFocusTimer(),t);
  const paused=toggleFocusTimer(started,t+123_456);assert.equal(paused.deadline,null);assert.equal(paused.remainingMs,FOCUS_MS-123_456);
  assert.equal(advanceFocusTimer(paused,t+700_000),paused);
  const resumed=toggleFocusTimer(paused,t+700_000);assert.equal(resumed.deadline,t+700_000+paused.remainingMs);
  const reset=resetFocusTimer(resumed,t+800_000);assert.equal(reset.deadline,null);assert.equal(reset.remainingMs,FOCUS_MS);
  const completed=advanceFocusTimer(started,t+FOCUS_MS);const chosen=selectFocusMode(completed,'focus',t+FOCUS_MS);
  assert.equal(chosen.sessions,1);assert.equal(chosen.deadline,null);
});
test('backwards clock corrections do not extend a phase',()=>{
  const started=toggleFocusTimer(initialFocusTimer(),t);
  const ticked=advanceFocusTimer(started,t+60_000);
  const reverted=advanceFocusTimer(ticked,t+30_000);
  assert.equal(reverted.remainingMs,ticked.remainingMs);assert.equal(reverted.deadline,t+30_000+ticked.remainingMs);
});
