import assert from 'node:assert/strict';
import test from 'node:test';
import {matchesDay,meetingURL,sessionDetails} from '../src/lib/classLinks';
import {getClosestDateForDayOfWeek,getLinkAvailabilityStatus} from '../src/lib/scheduleUtils';
import type {ClassSlot,ClassSessionLink} from '../src/types';

const date='2026-12-13';
const slot={id:'one',offering_id:'physics',day_of_week:6,start_time:'10:00:00',end_time:'11:00:00',room_or_link:'https://weekly.example',substitute_teacher_name:'A'} as ClassSlot;
const record={slot_id:'one',offering_id:'physics',session_date:date,link_url:'https://cover.example',substitute_teacher_name:'B'} as ClassSessionLink;
const now={dayIndex:6,dateString:date,totalMins:590,hour:9,minute:50,second:0};

test('Sunday and Monday use the next PKT occurrence',()=>{
  assert.equal(getClosestDateForDayOfWeek(0,now),'2026-12-14');
  assert.equal(getClosestDateForDayOfWeek(6,now),date);
  assert.ok(matchesDay(date,6));
  assert.ok(!matchesDay(date,0));
  assert.ok(!matchesDay('2027-02-30',1));
});
test('coverage never crosses slots, courses or dates',()=>{
  const details=sessionDetails(slot,date,record);
  assert.equal(details.link,record.link_url);
  assert.equal(details.teacher,'B');
  for(const change of [{slot_id:'two'},{offering_id:'english'},{session_date:'2026-12-20'}]){
    assert.equal(sessionDetails(slot,date,{...record,...change}).link,slot.room_or_link);
  }
  assert.equal(sessionDetails(slot,date,{...record,substitute_teacher_name:null}).teacher,null);
  assert.equal(sessionDetails(slot,date,null).teacher,'A');
});
test('join window is inclusive at ten minutes and exclusive at end',()=>{
  for(const [minute,allowed] of [[589,false],[590,true],[659,true],[660,false]] as const){
    assert.equal(getLinkAvailabilityStatus(slot,{...now,totalMins:minute},record.link_url,date).isAvailable,allowed);
  }
  assert.equal(getLinkAvailabilityStatus({...slot,is_cancelled:true},now,record.link_url,date).isAvailable,false);
});
test('reject incomplete or unsafe links and preserve meeting parameters',()=>{
  for(const raw of ['https://','javascript:alert(1)','https://name@host','https://two words']) assert.equal(meetingURL(raw),null);
  assert.equal(meetingURL(' https://zoom.us/j/1?pwd=abc '),'https://zoom.us/j/1?pwd=abc');
});
