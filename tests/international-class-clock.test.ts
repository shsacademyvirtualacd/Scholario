import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classOccurrence, classPhase, formatClassOccurrence } from '../src/lib/classTime';
import { anchoredTime, sampleClock } from '../src/lib/classClock';
import { handleClassClock } from '../functions/api/class-clock';
import { getPKTNow } from '../src/lib/scheduleUtils';
test('server clock is UTC, no-store, rejects wrong HTTP method',async()=>{
 const ms=Date.parse('2027-01-01T12:00:00Z'), r=handleClassClock(new Request('https://fixture.invalid/api/class-clock'),ms);
 assert.equal((await r.json()).utcMs,ms);assert.match(r.headers.get('Cache-Control')!,/no-store/);
 assert.equal(handleClassClock(new Request('https://fixture.invalid/api/class-clock',{method:'POST'})).status,405);
});
test('server-anchored calculations ignore incorrect wall clocks and expire after disconnect',()=>{
 const ms=Date.parse('2027-01-01T12:00:00Z'), anchor=sampleClock(ms,100,300)!;
 assert.equal(anchoredTime(anchor,1300),ms+1100);
 assert.equal(anchoredTime(anchor,200000),null);
 assert.equal(anchoredTime(anchor,200),null);
 assert.equal(sampleClock(ms,0,8001),null);
 assert.equal(getPKTNow(ms).hour,17);
});
test('local time and dates correctly track DST and the same absolute class instant',()=>{
 const winter=classOccurrence('2027-01-01','17:00','17:30')!,summer=classOccurrence('2027-07-01','17:00','17:30')!;
 assert.equal(winter.startMs,Date.parse('2027-01-01T12:00:00Z'));
 for(const zone of ['Asia/Karachi','Asia/Dubai','Asia/Riyadh','Europe/London','America/New_York','America/Los_Angeles','Australia/Sydney','Pacific/Auckland','Pacific/Honolulu','Asia/Kathmandu']){
   const label=formatClassOccurrence(winter,zone);
   assert.ok(label.length>10,zone);
   assert.equal(classPhase(winter,winter.joinMs-1),'scheduled',zone);
   assert.equal(classPhase(winter,winter.joinMs),'joining',zone);
   assert.equal(classPhase(winter,winter.startMs),'live',zone);
   assert.equal(classPhase(winter,winter.endMs),'ended',zone);
 }
 assert.match(formatClassOccurrence(winter,'Asia/Dubai'),/4:00 pm/i);
 assert.match(formatClassOccurrence(winter,'Asia/Riyadh'),/3:00 pm/i);
 assert.match(formatClassOccurrence(winter,'Europe/London'),/12:00 pm/i);
 assert.match(formatClassOccurrence(summer,'Europe/London'),/1:00 pm/i);
 assert.match(formatClassOccurrence(winter,'America/New_York'),/7:00 am/i);
 assert.match(formatClassOccurrence(summer,'America/New_York'),/8:00 am/i);
 assert.match(formatClassOccurrence(winter,'Australia/Sydney'),/11:00 pm/i);
 assert.match(formatClassOccurrence(summer,'Australia/Sydney'),/10:00 pm/i);
 assert.match(formatClassOccurrence(winter,'Pacific/Auckland'),/2 Jan/);
 assert.equal(classOccurrence('2027-02-30','17:00','17:30'),null);
});
