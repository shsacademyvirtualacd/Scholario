import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {blankBanner,bannerDraft,bannerPayload,bannerStatus,canShowBanner,createBannerDismissals} from '../src/lib/siteBanners';
import type {SiteAnnouncement} from '../src/types';
const now=Date.parse('2026-12-27T05:00:00Z');
const row:SiteAnnouncement={id:'banner-1',title:'Real banner',message:'A real message',type:'info',audience:['student'],start_at:'2026-12-27T04:00:00Z',end_at:'2026-12-27T07:00:00Z',is_active:true,is_dismissible:true,created_at:'2026-12-27T03:00:00Z',updated_at:'2026-12-27T03:00:00Z'};
test('banner compose uses Pakistan time, requires real schedule and supports non-expiring notices',()=>{
 const draft=bannerDraft(row);assert.equal(draft.start,'2026-12-27T09:00');assert.equal(draft.end,'2026-12-27T12:00');
 let payload=bannerPayload(draft);assert.equal(payload.start_at,'2026-12-27T04:00:00.000Z');assert.equal(payload.end_at,'2026-12-27T07:00:00.000Z');
 assert.throws(()=>bannerPayload({...draft,end:''}));assert.throws(()=>bannerPayload({...draft,end:draft.start}));assert.throws(()=>bannerPayload({...draft,start:'2026-02-30T10:15'}));assert.throws(()=>bannerPayload({...draft,audience:[]}));assert.throws(()=>bannerPayload({...draft,message:'   '}));
 assert.equal(bannerPayload({...draft,noExpiry:true,end:''}).end_at,null);assert.equal(blankBanner(now).start,'2026-12-27T10:00');
});
test('actual status and audience prevent future, expired, inactive and wrong-role banners',()=>{
 assert.equal(bannerStatus(row,now),'Live');assert.equal(canShowBanner(row,'student',now),true);assert.equal(canShowBanner(row,'teacher',now),false);assert.equal(canShowBanner({...row,audience:[]},'student',now),false);
 assert.equal(bannerStatus(row,Date.parse(row.end_at!)),'Expired');assert.equal(bannerStatus(row,now-7200000),'Scheduled');assert.equal(bannerStatus({...row,is_active:false},now),'Inactive');assert.equal(bannerStatus({...row,start_at:'bad'},now),'Invalid schedule');
});
test('dismissals are account-role scoped, survive ordinary edits and blocked browser storage',()=>{
 const store=new Map<string,string>();const key='scholario_dismissed_site_announcements';
 store.set(key,JSON.stringify({[row.id]:'2026-12-26T00:00:00Z'}));const storage={getItem:(k:string)=>store.get(k)||null,setItem:(k:string,v:string)=>{store.set(k,v);}};
 const state=createBannerDismissals(()=>storage);assert.equal(state.has('a:student',row.id),false);state.dismiss('a:student',row.id);
 assert.equal(state.has('a:student',row.id),true);assert.equal(state.has('a:teacher',row.id),false);assert.equal(state.has('b:student',row.id),false);
 assert.equal(createBannerDismissals(()=>storage).has('a:student',row.id),true);assert.equal(state.has('a:student','new-banner'),false);
 const blocked=createBannerDismissals(()=>{throw Error('storage unavailable');});blocked.dismiss('a:student',row.id);assert.equal(blocked.has('a:student',row.id),true);assert.equal(blocked.has('b:student',row.id),false);
});
test('site banner paths and production UI reject fake defaults and confirm exact write responses',()=>{
 const db=readFileSync('src/lib/db.ts','utf8');const banner=db.slice(db.indexOf('async function verifyBannerAccount'),db.indexOf('// Aliases matching prompt specifications'));
 assert.doesNotMatch(banner,/DEFAULT_SITE_ANNOUNCEMENT/);assert.match(banner,/contains\('audience',\[account.role\]\)/);assert.match(banner,/expectedOwner&&owner!==expectedOwner/);
 assert.match(banner,/if\(error\|\|!Array.isArray\(data\)\)throw/);assert.match(banner,/if\(error\|\|!data\?\.id\)throw/);assert.match(banner,/delete\(\)\.eq\('id',id\)\.select\('id'\)\.single\(\)/);assert.match(banner,/data\?\.id!==id/);
 const page=readFileSync('src/pages/admin/SiteAnnouncementsPage.tsx','utf8');assert.doesNotMatch(page,/RefreshCw|new Date\(draft\.start\)\.toISOString/);assert.match(page,/bannerPayload\(draft\)/);assert.match(page,/updateSiteAnnouncement\(editing,payload,owner\)/);
 const view=readFileSync('src/components/common/AnnouncementBanner.tsx','utf8');assert.match(view,/user\.id === profile\?\.id/);assert.match(view,/siteBannerDismissals\.has\(identity,item.id\)/);
});
