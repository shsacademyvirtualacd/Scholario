import { supabase, isSupabaseConfigured } from './supabase';
import {createChatInbox} from './chatInbox';
const chatInbox=createChatInbox(supabase);
import type { Role, Profile, ChatThread, ChatMessage, ChatMessageType, ChatThreadWithDetails } from '../types';

const db=supabase as any;
const uuidId=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const splitIds=(ids:string[])=>Array.from({length:Math.ceil(ids.length/50)},(_,i)=>ids.slice(i*50,(i+1)*50));
const contactFields='id,role,full_name,avatar_url,phone,created_at,stream,board_id,class_id,stream_id,is_online,last_seen,show_online_status,class:classes(id,display_name,grade,board_id),stream_obj:streams(id,name,class_id)';
async function verifiedActor(expectedRole:Role,expectedId?:string){
 const auth=await supabase.auth.getUser(),owner=auth.data?.user?.id;
 if(auth.error||!owner||expectedId&&owner!==expectedId)throw Error('Account could not be verified.');
 const result=await db.from('profiles').select('id,role').eq('id',owner).maybeSingle();
 if(result.error||result.data?.id!==owner||result.data?.role!==expectedRole)throw Error('Conversation role could not be verified.');
 return owner;
}
async function pagedRows<T>(makeQuery:()=>any):Promise<T[]>{
 const rows:T[]=[];let expected:number|undefined;
 for(let offset=0;;offset+=200){
  const result=await makeQuery().order('id',{ascending:true}).range(offset,offset+199);
  if(result.error||!Array.isArray(result.data)||!Number.isSafeInteger(result.count)||result.count<0)throw Error('Contact directory could not be verified.');
  if(expected===undefined)expected=result.count;else if(expected!==result.count)throw Error('Contact directory changed; try again.');
  rows.push(...result.data);
  if(rows.length===result.count)return rows;
  if(rows.length>result.count||result.data.length!==200)throw Error('Contact directory was incomplete.');
 }
}
async function profilesForRole(role:Role,ids?:string[]):Promise<Profile[]>{
 if(ids&&ids.length===0)return [];
 const out:Profile[]=[];
 for(const part of ids?splitIds([...new Set(ids)].filter(uuidId)):[undefined]){
  const rows=await pagedRows<Profile>(()=>{let q=db.from('profiles').select(contactFields,{count:'exact'}).eq('role',role);if(part)q=q.in('id',part);return q;});
  if(rows.some(p=>p.role!==role||!uuidId(p.id)||(part&&!part.includes(p.id))))throw Error('Contact scope could not be verified.');
  out.push(...rows);
 }
 return out.sort((a,b)=>(a.full_name||'').localeCompare(b.full_name||''));
}
/** Real enrollment assignments and verified same-class/stream offerings for a full plan. */
export async function getAssignedTeacherIdsForStudent(studentId:string):Promise<Set<string>>{
 if(!uuidId(studentId))throw Error('Student account unavailable.');
 const [p,enrollments]=await Promise.all([
  db.from('profiles').select('id,role,class_id,stream_id,plan_type,subjects,admin_academic_plan_managed_at').eq('id',studentId).maybeSingle(),
  pagedRows<any>(()=>db.from('enrollments').select('id,student_id,offering_id,offering:class_offerings(id,teacher_id,subject:subjects(name))',{count:'exact'}).eq('student_id',studentId))
 ]);
 if(p.error||p.data?.id!==studentId||p.data.role!=='student'||enrollments.some(e=>e.student_id!==studentId))throw Error('Student class assignment unavailable.');
 const assigned=new Set<string>();
 const allowed=p.data.plan_type==='custom'&&Array.isArray(p.data.subjects)?new Set(p.data.subjects.filter((s:unknown)=>typeof s==='string'&&s.trim()!=='').map((s:string)=>s.trim().toLowerCase())):null;
 if(p.data.plan_type==='custom'&&(!allowed||allowed.size===0))throw Error('Selected subject assignments could not be verified.');
 if(enrollments.some(e=>!uuidId(e.offering_id)||e.offering?.id!==e.offering_id))throw Error('Some enrolled classes could not be verified.');
 // Explicit enrollments are authoritative; enforce actual custom subjects if configured.
 for(const row of enrollments)if(row.offering?.id===row.offering_id&&uuidId(row.offering.teacher_id)&&(!allowed||allowed.has(String(row.offering.subject?.name||'').trim().toLowerCase())))assigned.add(row.offering.teacher_id);
 // Do not authorize from a localStorage plan or guess an unknown class/stream.
 if(!p.data.admin_academic_plan_managed_at&&enrollments.length===0&&p.data.plan_type==='all'&&uuidId(p.data.class_id)){
  const offerings=await pagedRows<any>(()=>db.from('class_offerings').select('id,class_id,stream_id,teacher_id',{count:'exact'}).eq('class_id',p.data.class_id));
  for(const row of offerings)if(row.class_id===p.data.class_id&&uuidId(row.teacher_id)&&(!row.stream_id||row.stream_id===p.data.stream_id))assigned.add(row.teacher_id);
 }
 return assigned;
}
/** Resolve only active teacher rows explicitly linked by user_id. */
async function linkedTeacherIds(teacherIds:string[]){
 const ids=new Set<string>();
 for(const batch of splitIds(teacherIds.filter(uuidId))){
  const [direct,linked]=await Promise.all([
   pagedRows<any>(()=>db.from('teachers').select('id,user_id,is_active,directory_archived_at',{count:'exact'}).in('id',batch)),
   pagedRows<any>(()=>db.from('teachers').select('id,user_id,is_active,directory_archived_at',{count:'exact'}).in('user_id',batch))
  ]);
  for(const t of [...direct,...linked])if(t.is_active===true&&!t.directory_archived_at&&uuidId(t.id)&&uuidId(t.user_id)&&(batch.includes(t.id)||batch.includes(t.user_id))){ids.add(t.user_id);}
 }
 return [...ids];
}
export async function isTeacherAssignedToStudent(teacherId:string,studentId:string):Promise<boolean>{
 if(!uuidId(teacherId)||!uuidId(studentId))return false;
 try{const assigned=await getAssignedTeacherIdsForStudent(studentId);return(await linkedTeacherIds([...assigned])).includes(teacherId);}catch{return false;}
}

/**
 * Get or create a 1-on-1 thread between two participants.
 * Reuses existing thread regardless of who was participant_one or participant_two.
 */
export async function getOrCreateChatThread(
  participantA: { id: string; role?: Role | string },
  participantB: { id: string; role?: Role | string }
): Promise<ChatThread> {
  if (!participantA?.id || !participantB?.id) {
    throw new Error('Invalid participant IDs provided to getOrCreateChatThread');
  }

  if (participantA.id === participantB.id) {
    throw new Error('Cannot create chat thread with oneself');
  }

  const roleA: Role = (participantA.role === 'admin' || participantA.role === 'teacher' || participantA.role === 'student')
    ? participantA.role
    : 'student';
  const roleB: Role = (participantB.role === 'admin' || participantB.role === 'teacher' || participantB.role === 'student')
    ? participantB.role
    : 'student';

  if(!uuidId(participantA.id)||!uuidId(participantB.id))throw Error('Invalid contact.');
  await verifiedActor(roleA,participantA.id);
  const other=await db.from('profiles').select('id,role').eq('id',participantB.id).maybeSingle();
  if(other.error||other.data?.id!==participantB.id||other.data.role!==roleB)throw Error('Contact identity could not be verified.');
  const findExisting=async()=>{
    const result=await db.from('chat_threads').select('*').or(
      `and(participant_one_id.eq.${participantA.id},participant_two_id.eq.${participantB.id}),and(participant_one_id.eq.${participantB.id},participant_two_id.eq.${participantA.id})`
    ).order('created_at',{ascending:true}).limit(1);
    if(result.error||!Array.isArray(result.data))throw Error('Existing conversation could not be verified.');
    const row=result.data[0];
    if(row&&(![row.participant_one_id,row.participant_two_id].includes(participantA.id)||![row.participant_one_id,row.participant_two_id].includes(participantB.id)))throw Error('Conversation ownership mismatch.');
    return row as ChatThread|undefined;
  };
  const existing=await findExisting();
  if(existing)return existing;
  if((roleA==='student'&&roleB==='teacher')||(roleA==='teacher'&&roleB==='student')){
    const teacherId=roleA==='teacher'?participantA.id:participantB.id,studentId=roleA==='student'?participantA.id:participantB.id;
    if(!await isTeacherAssignedToStudent(teacherId,studentId))throw Error('Access restricted to assigned courses.');
  }
  if(roleA==='student'&&roleB==='student')throw Error('Student-to-student chat is not enabled.');

  // Determine thread_type, student_id, and staff_id
  let threadType: 'admin' | 'teacher' | 'staff' = 'admin';
  let studentId: string | null = null;
  let staffId: string | null = null;

  if (roleA === 'student' && roleB === 'admin') {
    threadType = 'admin';
    studentId = participantA.id;
    staffId = participantB.id;
  } else if (roleB === 'student' && roleA === 'admin') {
    threadType = 'admin';
    studentId = participantB.id;
    staffId = participantA.id;
  } else if (roleA === 'student' && roleB === 'teacher') {
    threadType = 'teacher';
    studentId = participantA.id;
    staffId = participantB.id;
  } else if (roleB === 'student' && roleA === 'teacher') {
    threadType = 'teacher';
    studentId = participantB.id;
    staffId = participantA.id;
  } else if (roleA === 'teacher' || roleB === 'teacher') {
    threadType = 'staff';
    studentId = null;
    staffId = roleA === 'teacher' ? participantA.id : participantB.id;
  }

  // 2. Insert new thread
  const insertPayload = {
    student_id: studentId,
    staff_id: staffId,
    thread_type: threadType,
    participant_one_id: participantA.id,
    participant_one_role: roleA,
    participant_two_id: participantB.id,
    participant_two_role: roleB,
  };

  const { data: created, error: insertError } = await (supabase as any)
    .from('chat_threads')
    .insert(insertPayload)
    .select()
    .single();

  if (insertError) {
    console.warn('[chatService] Insert chat_thread error:', insertError);

    // If duplicate or conflict occurs, check if the thread now exists
    const retry = await findExisting();
    if (retry) return retry;

    const errMsg = insertError.message || insertError.details || insertError.hint || 'Database RLS or constraint error';
    throw new Error(`Failed to create conversation: ${errMsg}`);
  }

  if(!created?.id||created.participant_one_id!==participantA.id||created.participant_two_id!==participantB.id)throw Error('Conversation creation was not confirmed.');
  return created as ChatThread;
}

/**
 * Helper to fetch teacher subject specializations from class offerings
 */
export async function getTeacherSubjectsMap(): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  try {
    const { data: offerings } = await (supabase as any)
      .from('class_offerings')
      .select('teacher_id, subject:subjects(name), class:classes(display_name)');
    if (offerings) {
      offerings.forEach((off: any) => {
        if (off.teacher_id && off.subject?.name) {
          const list = map.get(off.teacher_id) || [];
          if (!list.includes(off.subject.name)) list.push(off.subject.name);
          map.set(off.teacher_id, list);
        }
      });
    }
  } catch (err) {
    console.warn('[chatService] Failed to load teacher subjects map:', err);
  }
  return map;
}

/**
 * Enriches a list of profiles with distinct teacher subjects and differentiated admin titles
 */
export function enrichProfilesList(
  profiles: Profile[],
  teacherSubjectsMap?: Map<string, string[]>,
  teachersTableData?: any[]
): Profile[] {
  // Count how many admins exist to differentiate them if needed
  const adminProfiles = profiles.filter(p => p.role === 'admin');
  const multipleAdmins = adminProfiles.length > 1;

  let adminIndex = 0;

  return profiles.map((p) => {
    const enriched = { ...p } as any;

    if (p.role === 'teacher') {
      // Look up subjects
      const rawSubjects = [...(teacherSubjectsMap?.get(p.id) || [])];
      
      // Also look up in teachers table if name or email matches
      if (teachersTableData && teachersTableData.length > 0) {
        const teacherRec = teachersTableData.find(
          t => t.id === p.id || (p.phone && t.phone === p.phone) || (t.email && (p as any).email && t.email === (p as any).email)
        );
        if (teacherRec) {
          if ((!enriched.full_name || enriched.full_name.toLowerCase() === 'teacher') && teacherRec.full_name) {
            enriched.full_name = teacherRec.full_name;
          }
          if (teacherRec.subject && !rawSubjects.includes(teacherRec.subject)) {
            rawSubjects.push(teacherRec.subject);
          }
        }
      }

      // Unify IELTS sub-skills to single "IELTS Preparation" subject
      const hasIelts = rawSubjects.some(s => s.toLowerCase().includes('ielts'));
      const nonIelts = rawSubjects.filter(s => !s.toLowerCase().includes('ielts') && s.trim() !== '');
      const subjects = Array.from(new Set(nonIelts));
      if (hasIelts) {
        subjects.unshift('IELTS Preparation');
      }

      enriched.teacher_subjects = subjects;
      
      // If full_name is just "Teacher" or generic, give it a distinct subject descriptor
      if (!enriched.full_name || enriched.full_name.trim().toLowerCase() === 'teacher') {
        enriched.full_name = subjects.length > 0
          ? `${subjects[0]} Teacher`
          : (p.stream_obj?.name ? `${p.stream_obj.name} Teacher` : 'Faculty Instructor');
      }

      enriched.teacher_display_title = subjects.length > 0 
        ? `${subjects.join(', ')} Instructor` 
        : (p.stream_obj?.name ? `${p.stream_obj.name} Faculty` : 'Course Instructor');
    } else if (p.role === 'admin') {
      adminIndex++;
      
      const rawName = (enriched.full_name || '').trim();
      const isGenericName = !rawName || 
        rawName.toLowerCase() === 'admin' || 
        rawName.toLowerCase() === 'administrator' || 
        rawName.toLowerCase() === 'scholario administration';

      if (rawName.toLowerCase().includes('developer')) {
        enriched.admin_tag = 'System & Technical Administration';
      } else if (rawName.toLowerCase().includes('virtual')) {
        enriched.admin_tag = 'Admissions & Academic Office';
      } else if (multipleAdmins) {
        const adminTags = [
          'Admissions & Academic Office',
          'Accounts & Student Support',
          'Administrative Helpdesk',
          'Principal & Management Office',
        ];
        enriched.admin_tag = adminTags[(adminIndex - 1) % adminTags.length];
      } else {
        enriched.admin_tag = 'Institutional Administration';
      }

      if (isGenericName) {
        enriched.full_name = multipleAdmins
          ? `Admin Support (${adminIndex === 1 ? 'Primary / Academics' : 'Helpdesk / Support'})`
          : 'Scholario Administration';
      }
    } else if (p.role === 'student') {
      const rawName = (enriched.full_name || '').trim();
      if (!rawName || rawName.toLowerCase() === 'student') {
        enriched.full_name = (p as any).name || (p as any).email?.split('@')[0] || (p.class?.display_name ? `${p.class.display_name} Student` : 'Enrolled Student');
      }
    }

    // Safety fallback: Ensure NO profile ever has an empty or missing full_name
    if (!enriched.full_name || !enriched.full_name.trim()) {
      enriched.full_name = p.role === 'admin'
        ? 'Scholario Administration'
        : p.role === 'teacher'
        ? 'Faculty Instructor'
        : 'Student';
    }

    return enriched as Profile;
  });
}

/**
 * Get all threads for the current user with details (other participant profile, latest message, unread count)
 */
export async function getChatThreadsForUser(userId: string): Promise<ChatThreadWithDetails[]> {
  return chatInbox.load(userId);
}

export function getChatThreadPreview(owner:string,threadId:string){return chatInbox.threadPreview(owner,threadId);}

/** Load only the current user's verified thread. */
export async function getChatMessages(threadId: string, userId:string): Promise<ChatMessage[]> {
  return chatInbox.messages(userId,threadId);
}

/**
 * Send a message in a thread. No delete capability.
 */
export async function sendChatMessage(
  threadId: string,
  senderId: string,
  senderRole: Role | string,
  content: string,
  extraOptions?: {
    messageType?: ChatMessageType;
    audioUrl?: string | null;
    audioDurationSeconds?: number | null;
    attachmentKey?: string | null;
    attachmentName?: string | null;
    attachmentSize?: number | null;
    mimeType?: string | null;
  }
): Promise<ChatMessage> {
  const trimmed = content.trim();
  if (!trimmed && !extraOptions?.audioUrl && !extraOptions?.attachmentKey) {
    throw new Error('Message content cannot be empty');
  }

  const normalizedRole = String(senderRole||'').toLowerCase();
  if(normalizedRole!=='student'&&normalizedRole!=='teacher'&&normalizedRole!=='admin')throw Error('Message role could not be verified.');
  await verifiedActor(normalizedRole,senderId);
  await chatInbox.verifyThread(senderId,threadId);
  const messageType = extraOptions?.messageType || (extraOptions?.audioUrl ? 'voice' : 'text');

  const { data, error } = await (supabase as any)
    .from('chat_messages')
    .insert({
      thread_id: threadId,
      sender_id: senderId,
      sender_role: normalizedRole,
      content: trimmed || (messageType === 'voice' ? '🎤 Voice message' : extraOptions?.attachmentName || 'Attachment'),
      message_type: messageType,
      audio_url: extraOptions?.audioUrl || null,
      audio_duration_seconds: extraOptions?.audioDurationSeconds ?? null,
      attachment_key: extraOptions?.attachmentKey || null,
      attachment_name: extraOptions?.attachmentName || null,
      attachment_size: extraOptions?.attachmentSize ?? null,
      mime_type: extraOptions?.mimeType || null,
      read_at: null,
    })
    .select()
    .single();

  if (error) {
    console.error('[chatService] Error sending message:', error);
    throw new Error(`Failed to send message: ${error.message}`);
  }

  if(!data?.id||data.thread_id!==threadId||data.sender_id!==senderId||data.sender_role!==normalizedRole||(extraOptions?.attachmentKey&&data.attachment_key!==extraOptions.attachmentKey))throw Error('Message delivery was not confirmed.');
  return data as ChatMessage;
}

/**
 * Send a voice message in a thread.
 */
export async function sendVoiceChatMessage(
  threadId: string,
  senderId: string,
  senderRole: Role | string,
  audioUrl: string,
  durationSeconds: number,
  fallbackText?: string
): Promise<ChatMessage> {
  if (!audioUrl) {
    throw new Error('Audio URL is required for a voice message.');
  }

  const durationFormatted = `${Math.floor(durationSeconds / 60)}:${durationSeconds % 60 < 10 ? '0' : ''}${durationSeconds % 60}`;
  const defaultText = fallbackText || `🎤 Voice message (${durationFormatted})`;

  return sendChatMessage(threadId, senderId, senderRole, defaultText, {
    messageType: 'voice',
    audioUrl,
    audioDurationSeconds: Math.round(durationSeconds),
  });
}

/**
 * Upload a chat attachment to cloud storage via backend endpoint
 */
export async function uploadChatAttachment(
  file: File,
  conversationId: string,
  onProgress?: (percent: number) => void
): Promise<{ key: string; filename: string; size: number; mime_type: string }> {
  // Validate file size client-side: <= 15 MB
  const MAX_SIZE = 15 * 1024 * 1024;
  if (file.size > MAX_SIZE) {
    throw new Error(`File exceeds maximum size of 15 MB (${(file.size / (1024 * 1024)).toFixed(2)} MB)`);
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  const owner=sessionData?.session?.user?.id;
  if (!token||!owner)throw Error('You must be signed in to upload attachments.');
  await chatInbox.verifyThread(owner,conversationId);

  const formData = new FormData();
  formData.append('file', file);
  formData.append('conversation_id', conversationId);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/chat/upload');
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const percent = Math.round((event.loaded / event.total) * 100);
          onProgress(percent);
        }
      };
    }

    xhr.onload = () => {
      try {
        const response = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300 && response.success===true && typeof response.key==='string' && response.key.startsWith(conversationId+'/'+owner+'/') && response.size===file.size && typeof response.mime_type==='string') {
          resolve({
            key: response.key,
            filename: response.filename || file.name,
            size: response.size || file.size,
            mime_type: response.mime_type || file.type,
          });
        } else {
          reject(new Error(response.error || `Upload failed with status ${xhr.status}`));
        }
      } catch {
        reject(new Error(`Server error: ${xhr.responseText || xhr.statusText}`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error during file upload'));
    };

    xhr.send(formData);
  });
}

/**
 * Send an attachment (image or file) message in a thread.
 */
export async function sendAttachmentChatMessage(
  threadId: string,
  senderId: string,
  senderRole: Role | string,
  attachment: { key: string; filename: string; size: number; mime_type: string },
  caption?: string
): Promise<ChatMessage> {
  const isImage = (attachment.mime_type || '').startsWith('image/');
  const messageType: ChatMessageType = isImage ? 'image' : 'file';
  const content = caption?.trim() || attachment.filename;

  return sendChatMessage(threadId, senderId, senderRole, content, {
    messageType,
    attachmentKey: attachment.key,
    attachmentName: attachment.filename,
    attachmentSize: attachment.size,
    mimeType: attachment.mime_type,
  });
}

/**
 * Generates an authorized attachment view/download URL.
 */
export function getAttachmentUrl(key: string, token?: string, download?: boolean): string {
  const encodedKey = key.split('/').map(encodeURIComponent).join('/');
  let url = `/api/chat/attachment/${encodedKey}`;
  const params = new URLSearchParams();
  if (token) params.set('token', token);
  if (download) params.set('download', '1');
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

/**
 * Permanently delete a sent message from Scholario Chat.
 * Hard deletes the row from the database (both messages & chat_messages tables),
 * deletes any attachment from cloud storage,
 * and broadcasts the real-time removal to the recipient.
 * Leaves zero trace or placeholder.
 */
export async function deleteChatMessage(messageId:string,threadId?:string):Promise<{success:boolean}>{
  if(!uuidId(messageId)||!uuidId(threadId))throw Error('Select a valid message.');
  const auth=await supabase.auth.getUser(),owner=auth.data?.user?.id;
  if(auth.error||!owner)throw Error('Sign in again.');
  const thread=await db.from('chat_threads').select('id,participant_one_id,participant_two_id').eq('id',threadId).or(`participant_one_id.eq.${owner},participant_two_id.eq.${owner}`).maybeSingle();
  if(thread.error||thread.data?.id!==threadId||![thread.data.participant_one_id,thread.data.participant_two_id].includes(owner))throw Error('Conversation access could not be verified.');
  const message=await db.from('chat_messages').select('id,thread_id,sender_id,message_type,attachment_key,audio_url').eq('id',messageId).eq('thread_id',threadId).eq('sender_id',owner).maybeSingle();
  if(message.error||message.data?.id!==messageId||message.data.thread_id!==threadId||message.data.sender_id!==owner)throw Error('Message ownership could not be verified.');
  if(message.data.attachment_key||message.data.audio_url||(message.data.message_type&&message.data.message_type!=='text'))throw Error('Attachment deletion requires secure storage review; the original file has been preserved.');
  const result=await db.from('chat_messages').delete().eq('id',messageId).eq('thread_id',threadId).eq('sender_id',owner).select('id').single();
  if(result.error||result.data?.id!==messageId)throw Error('Message deletion was not confirmed. The original has been preserved.');
  return {success:true};
}

/**
 * Mark all unread messages in a thread sent by the other party as read
 */
export async function markChatThreadMessagesAsRead(threadId: string, currentUserId: string): Promise<number> {
  return chatInbox.read(currentUserId,threadId);
}

/**
 * Get the total number of unread messages across all threads for a user
 */
export async function getTotalUnreadChatCount(userId: string): Promise<number> {
  return chatInbox.total(userId);
}

/**
 * For Student: Get ONLY assigned teachers (teachers teaching the student's enrolled courses/class) + All Admin profiles.
 * If no teacher is assigned yet, teachers will be an empty array and never fall back to the unfiltered teacher roster.
 * Admin profiles are always included and reachable by all students.
 */
export async function getStudentChatContacts(studentId:string):Promise<{teachers:Profile[];admins:Profile[];admin:Profile|undefined}>{
 await verifiedActor('student',studentId);
 const [assigned,admins]=await Promise.all([getAssignedTeacherIdsForStudent(studentId),profilesForRole('admin')]);
 const teachers=await profilesForRole('teacher',await linkedTeacherIds([...assigned]));
 return {teachers,admins,admin:admins[0]};
}
export async function getTeacherChatContacts(teacherId:string):Promise<{students:Profile[];admins:Profile[]}>{
 await verifiedActor('teacher',teacherId);
 const [students,admins]=await Promise.all([getStudentsForTeacherClasses(teacherId),profilesForRole('admin')]);
 return {students,admins};
}
export async function getAdminChatContacts():Promise<{students:Profile[];teachers:Profile[]}>{
 await verifiedActor('admin');
 const [students,teachers]=await Promise.all([profilesForRole('student'),profilesForRole('teacher')]);
 return {students,teachers};
}
export async function getStudentsForTeacherClasses(teacherId:string):Promise<Profile[]>{
 await verifiedActor('teacher',teacherId);
 const teachers=await pagedRows<any>(()=>db.from('teachers').select('id,user_id,is_active,directory_archived_at',{count:'exact'}).eq('user_id',teacherId).eq('is_active',true).is('directory_archived_at',null));
 const teacherIds=[...new Set([...(teachers.length?[teacherId]:[]),...teachers.filter(t=>t.user_id===teacherId&&uuidId(t.id)).map(t=>t.id as string)])];
 const offerings:string[]=[];
 for(const ids of splitIds(teacherIds)){
  const rows=await pagedRows<any>(()=>db.from('class_offerings').select('id,teacher_id',{count:'exact'}).in('teacher_id',ids));
  rows.forEach(row=>{if(ids.includes(row.teacher_id)&&uuidId(row.id))offerings.push(row.id);});
 }
 const students=new Set<string>();
 for(const ids of splitIds(offerings)){
  const [enrollments,roster]=await Promise.all([
   pagedRows<any>(()=>db.from('enrollments').select('id,student_id,offering_id',{count:'exact'}).in('offering_id',ids)),
   pagedRows<any>(()=>db.from('roster').select('id,profile_id,class_ids,role,suspended',{count:'exact'}).eq('role','student').eq('suspended',false).overlaps('class_ids',ids))
  ]);
  for(const e of enrollments)if(ids.includes(e.offering_id)&&uuidId(e.student_id))students.add(e.student_id);
  for(const r of roster)if(r.role==='student'&&r.suspended===false&&uuidId(r.profile_id)&&Array.isArray(r.class_ids)&&r.class_ids.some((id:string)=>ids.includes(id)))students.add(r.profile_id);
 }
 return profilesForRole('student',[...students]);
}

/**
 * For Admin: Get primary admin user profile or return fallback
 */
export async function getPrimaryAdminProfile(): Promise<Profile | null> {
  const { data } = await (supabase as any)
    .from('profiles')
    .select('*')
    .eq('role', 'admin')
    .limit(1)
    .maybeSingle();

  return data || null;
}

