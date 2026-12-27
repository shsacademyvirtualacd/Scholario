import type {SiteAnnouncement,SiteAnnouncementAudience,SiteAnnouncementType} from '../types';
import {noticeLocalDateInput,parseNoticeDateInput} from './noticeInbox';
export const bannerRoles:SiteAnnouncementAudience[]=['student','teacher','admin'];
export const bannerTypes:SiteAnnouncementType[]=['info','success','warning','urgent'];
export type BannerDraft={
 title:string;message:string;type:SiteAnnouncementType;audience:SiteAnnouncementAudience[];
 start:string;end:string;noExpiry:boolean;active:boolean;dismissible:boolean;
};
export const blankBanner=(now=Date.now()):BannerDraft=>({title:'',message:'',type:'info',audience:[...bannerRoles],start:noticeLocalDateInput(now),end:'',noExpiry:true,active:true,dismissible:true});
export function bannerDraft(row:SiteAnnouncement):BannerDraft{
 return {title:row.title||'',message:row.message,type:row.type,audience:[...row.audience],start:noticeLocalDateInput(row.start_at),end:row.end_at?noticeLocalDateInput(row.end_at):'',noExpiry:!row.end_at,active:row.is_active,dismissible:row.is_dismissible};
}
export function bannerPayload(draft:BannerDraft){
 const title=draft.title.trim(),message=draft.message.trim();
 if(title.length>100||!message||message.length>300)throw Error('Enter a message of 1–300 characters and a title of at most 100.');
 if(!bannerTypes.includes(draft.type)||!draft.audience.length||draft.audience.some(r=>!bannerRoles.includes(r)))throw Error('Select a valid type and at least one audience.');
 const start_at=parseNoticeDateInput(draft.start);
 const end_at=draft.noExpiry?null:parseNoticeDateInput(draft.end);
 if(end_at&&Date.parse(end_at)<=Date.parse(start_at))throw Error('End time must be after the start time.');
 return {title:title||null,message,type:draft.type,audience:[...new Set(draft.audience)],start_at,end_at,is_active:draft.active,is_dismissible:draft.dismissible};
}
export function bannerStatus(row:SiteAnnouncement,now=Date.now()){
 if(!row.is_active)return 'Inactive';
 const start=Date.parse(row.start_at),end=row.end_at?Date.parse(row.end_at):Infinity;
 if(!Number.isFinite(start)||Number.isNaN(end)||end<=start)return 'Invalid schedule';
 if(end<=now)return 'Expired';
 if(start>now)return 'Scheduled';
 return 'Live';
}
export function canShowBanner(row:SiteAnnouncement,role:string,now=Date.now()){
 return bannerStatus(row,now)==='Live'&&bannerRoles.includes(role as SiteAnnouncementAudience)&&Array.isArray(row.audience)&&row.audience.includes(role as SiteAnnouncementAudience);
}
type StorageAccess=Pick<Storage,'getItem'|'setItem'>;
export function createBannerDismissals(storage:()=>StorageAccess|undefined){
 const memory=new Map<string,Set<string>>();
 function load(identity:string){
  const known=memory.get(identity)||new Set<string>();
  memory.set(identity,known);
  try{
   const raw=storage()?.getItem('scholario_dismissed_site_announcements:'+identity);
   const parsed=raw?JSON.parse(raw):{};
   if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))for(const [id,value] of Object.entries(parsed))if(typeof value==='string'&&Number.isFinite(Date.parse(value)))known.add(id);
  }catch{/* preserve account-scoped memory if storage is unavailable */}
  return known;
 }
 return {
  has:(identity:string,id:string)=>load(identity).has(id),
  dismiss(identity:string,id:string){
   const known=load(identity);known.add(id);
   try{storage()?.setItem('scholario_dismissed_site_announcements:'+identity,JSON.stringify(Object.fromEntries([...known].map(key=>[key,new Date().toISOString()]))));}catch{/* works for current session */}
  }
 };
}
export const siteBannerDismissals=createBannerDismissals(()=>typeof window==='undefined'?undefined:window.localStorage);
