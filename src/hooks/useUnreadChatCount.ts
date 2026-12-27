import {useState,useEffect,useCallback,useRef} from 'react';
import {useAuth} from '../features/auth/AuthContext';
import {getTotalUnreadChatCount} from '../lib/chatService';
import {supabase,isSupabaseConfigured} from '../lib/supabase';

export function useUnreadChatCount(){
 const {profile,session}=useAuth();
 const owner=profile?.id===session?.user?.id?profile?.id:undefined;
 const [state,setState]=useState<{owner:string;count:number}|null>(null);
 const gen=useRef(0);
 const refreshUnreadCount=useCallback(async()=>{
  const request=++gen.current;if(!owner)return;
  try{const count=await getTotalUnreadChatCount(owner);if(request===gen.current)setState({owner,count});}
  catch{/* retain last confirmed count for this account; do not treat failure as zero */}
 },[owner]);
 useEffect(()=>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  void refreshUnreadCount();
  if(!owner)return;
  const refresh=()=>{clearTimeout(timer);timer=setTimeout(()=>void refreshUnreadCount(),300);};
  const channel=isSupabaseConfigured?supabase.channel('chat-unread-count-'+owner+'-'+Math.random().toString(36).substring(7)).on('postgres_changes',{event:'*',schema:'public',table:'chat_messages'},refresh).subscribe():null;
  window.addEventListener('scholario-chat-read',refresh);
  return()=>{gen.current++;clearTimeout(timer);if(channel)void supabase.removeChannel(channel);window.removeEventListener('scholario-chat-read',refresh);};
 },[owner,refreshUnreadCount]);
 return {unreadCount:state?.owner===owner?state?.count||0:0,refreshUnreadCount};
}
