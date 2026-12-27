import React,{useState,useEffect} from 'react';
import {Bell,Loader2} from 'lucide-react';
import {toast} from 'sonner';
import {useAuth} from '../../features/auth/AuthContext';
import {supabase} from '../../lib/supabase';
import {subscribeUserToPush,isPushSupported} from '../../lib/pushSubscriptionService';

interface Props{role?:string;title?:string;description?:string;}
export const NotificationPermissionBanner:React.FC<Props>=({role='student',title,description})=>{
 const {profile,user}=useAuth();
 const owner=profile?.id===user?.id?profile?.id||'':'';
 return <PermissionCard key={owner+'|'+role} owner={owner} role={role} title={title} description={description}/>;
};
const PermissionCard:React.FC<Props&{owner:string}>=({owner,role='student',title,description})=>{
 const [visible,setVisible]=useState(false),[requesting,setRequesting]=useState(false);
 const key='scholario_notification_prompt_dismissed_'+owner;
 const remember=()=>{try{localStorage.setItem(key,'true');}catch{/* allow current browser state */}};
 useEffect(()=>{
  if(!owner||!isPushSupported()||Notification.permission!=='default')return;
  try{
   if(localStorage.getItem(key)==='true'||localStorage.getItem('scholario_notifications_banner_dismissed_'+role)==='true')return;
  }catch{/* browser storage unavailable */}
  setVisible(true);
 },[owner,role,key]);
 if(!visible)return null;
 const enable=async()=>{
  if(requesting||!owner)return;
  setRequesting(true);
  try{
   const permission=await Notification.requestPermission();
   if(permission!=='granted'){
    remember();setVisible(false);
    if(permission==='denied')toast.info('Notifications blocked in browser settings');
    return;
   }
   const identity=await supabase.auth.getUser();
   if(identity.error||identity.data.user?.id!==owner)throw new Error('Your account changed. Sign in again.');
   // Browser permission is not sufficient; show success only after the
   // existing secure registration function confirms a persisted subscription.
   const subscription=await subscribeUserToPush({id:owner,role},true);
   if(!subscription)throw new Error('Browser permission granted, but push registration was not confirmed.');
   toast.success('Push notifications registered on this device.');
   remember();setVisible(false);
  }catch(err){
   toast.error(err instanceof Error?err.message:'Push notification registration failed.',{description:'Open your profile notification settings to retry.'});
   // Permission is now granted or denied: use explicit settings for retry, do
   // not repeatedly interrupt the user with a browser permission prompt.
   if(Notification.permission!=='default'){remember();setVisible(false);}
  }finally{setRequesting(false);}
 };
 const defaultTitle=role==='teacher'?'Class start reminders':role==='admin'?'Live class monitoring alerts':'Live class alerts';
 return <div className="rounded-2xl border border-amber-200 bg-[#fff9e9] p-4 flex flex-col sm:flex-row items-start sm:items-center gap-3">
   <div className="flex items-start gap-3 flex-1 min-w-0"><div className="rounded-xl bg-[#f9e6ae] text-[#785915] w-10 h-10 flex items-center justify-center shrink-0"><Bell size={20}/></div>
    <div><h3 className="font-extrabold text-sm text-[#252731]">{title||defaultTitle}</h3><p className="text-xs mt-1 text-[#6c634e] leading-relaxed">{description||'Enable browser notifications to register this device for Scholario alerts.'}</p></div></div>
   <div className="flex flex-wrap items-center justify-end gap-2 w-full sm:w-auto">
    <button type="button" disabled={requesting} onClick={()=>{remember();setVisible(false);}} className="min-h-[44px] px-3 text-xs font-bold">Not now</button>
    <button type="button" disabled={requesting} onClick={()=>void enable()} className="min-h-[44px] px-4 rounded-xl bg-[#191e2a] text-white font-bold text-xs flex items-center gap-2 disabled:opacity-50">{requesting?<Loader2 size={15} className="animate-spin"/>:<Bell size={15} className="text-[#f4c430]"/>}{requesting?'Registering…':'Enable notifications'}</button>
   </div>
 </div>;
};
export default NotificationPermissionBanner;
