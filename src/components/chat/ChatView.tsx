import { AnimatedDisclosure } from "../common/PortalMotion";
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Search,
  Send,
  MessageSquare,
  CheckCheck,
  ArrowLeft,
  UserPlus,
  Bot,
  Palette,
  Shield,
  GraduationCap,
  Users,
  Loader2,
  AlertCircle,
  Volume2,
  Mic,
  Paperclip,
  Image as ImageIcon,
  FileText,
  Trash2,
  Video,
  Phone,
  MoreVertical,
  Smile,
  Camera,
  Bell,
  BellOff,
  Info,
  Clock,
  Download,
  ChevronUp,
  ChevronDown
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../features/auth/AuthContext';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import ProfileAvatar from '../common/ProfileAvatar';
import { VoiceMessageBubble } from './VoiceMessageBubble';
import { VoiceRecorderBar } from './VoiceRecorderBar';
import { ChatImageBubble } from './ChatImageBubble';
import { ChatFileBubble } from './ChatFileBubble';
import { ChatBubbleTail } from './ChatBubbleTail';
import { ChatWallpaper } from './ChatWallpaper';
import { ChatThemeModal } from './ChatThemeModal';
import { getChatTheme, getSavedChatTheme, saveChatTheme } from '../../lib/chatThemes';
import { ContactInfoModal } from './ContactInfoModal';
import { MediaLinksDocsModal } from './MediaLinksDocsModal';
import { ImageViewerModal } from './ImageViewerModal';
import { WhatsAppEmojiPicker } from './WhatsAppEmojiPicker';
import { ChatAttachmentPreviewModal, PendingAttachment } from './ChatAttachmentPreviewModal';
import { compressImageForUpload, chatThumbnailCache } from '../../lib/imageCompression';
import { SageChatView } from '../sage/SageChatView';
import { formatAudioDuration } from '../../lib/voiceRecordingService';
import { useChatPresence } from '../../hooks/useChatPresence';
import type { Role, Profile, ChatMessage, ChatThreadWithDetails } from '../../types';
import {
  getChatThreadsForUser,
  getChatThreadPreview,
  getChatMessages,
  sendChatMessage,
  sendVoiceChatMessage,
  uploadChatAttachment,
  sendAttachmentChatMessage,
  markChatThreadMessagesAsRead,
  getOrCreateChatThread,
  deleteChatMessage
} from '../../lib/chatService';

interface ChatViewProps {
  role: Role;
  availableContacts?: Profile[];
  onStartNewChatTitle?: string;
  allowNewChatWithAllStudents?: boolean;
}

// Pure helper to compare message lists and prevent unnecessary state updates during background polling
function areMessagesEqual(prev: ChatMessage[], next: ChatMessage[]): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (
      a.id !== b.id ||
      a.read_at !== b.read_at ||
      a.content !== b.content ||
      a.created_at !== b.created_at ||
      a.audio_url !== b.audio_url ||
      a.attachment_key !== b.attachment_key
    ) {
      return false;
    }
  }
  return true;
}

export const ChatView: React.FC<ChatViewProps> = (props) => {
  const {profile,session}=useAuth();
  const owner=session?.user?.id;
  if(!owner||profile?.id!==owner||profile.role!==props.role)return <div role="status" className="rounded-2xl border p-5 text-sm">Preparing your secure chat account…</div>;
  return <ChatViewAccount key={owner+':'+props.role} {...props}/>;
};

const ChatViewAccount: React.FC<ChatViewProps> = ({
  role,
  availableContacts: initialAvailableContacts = [],
  onStartNewChatTitle = 'Start Direct Conversation',
}) => {
  const { profile, session } = useAuth();
  const currentUserId = profile?.id;

  const [threads, setThreads] = useState<ChatThreadWithDetails[]>([]);
  const latestThreads=useRef(threads);latestThreads.current=threads;
  const changedThreads=useRef(new Set<string>());
  const inboxRefreshAll=useRef(false);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [isSageActive, setIsSageActive] = useState(false);
  const sageActiveRef=useRef(isSageActive);sageActiveRef.current=isSageActive;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [threadDrafts, setThreadDrafts] = useState<Record<string,string>>({});
  const draftKey = activeThreadId || '';
  const inputContent = threadDrafts[draftKey] || '';
  const setInputContent = React.useCallback((value: React.SetStateAction<string>) => {
    setThreadDrafts(current => ({...current, [draftKey]: typeof value === 'function' ? value(current[draftKey] || '') : value}));
  }, [draftKey]);
  const visibleThread = useRef(activeThreadId);
  visibleThread.current = activeThreadId;
  const [isVoiceRecording, setIsVoiceRecording] = useState(false);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [threadsFailed,setThreadsFailed]=useState(false);
  const threadGeneration=useRef(0),alive=useRef(true);
  const threadRefreshTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const messageRefreshTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;threadGeneration.current++;messageGeneration.current++;clearTimeout(threadRefreshTimer.current);clearTimeout(messageRefreshTimer.current);};},[]);
  const messageGeneration=useRef(0);
  const [messagesFailed,setMessagesFailed]=useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadingFilename, setUploadingFilename] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [newChatSearch, setNewChatSearch] = useState('');
  const [contactRoleFilter, setContactRoleFilter] = useState<'all' | 'teacher' | 'student' | 'admin'>('all');
  const [startingChatWithId, setStartingChatWithId] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [contactsFailed,setContactsFailed]=useState(false);
  const [contactsReload,setContactsReload]=useState(0);
  const [mobileViewActiveThread, setMobileViewActiveThread] = useState(false);
  const [fetchedContacts, setFetchedContacts] = useState<Profile[]>([]);
  const [loadingModalContacts, setLoadingModalContacts] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showChatMenu, setShowChatMenu] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  // WhatsApp Features: Contact Info, Media/Docs, In-Chat Search, Muting, Image Viewer
  const [showContactInfoModal, setShowContactInfoModal] = useState(false);
  const [showMediaDocsModal, setShowMediaDocsModal] = useState(false);
  const [showChatThemeModal, setShowChatThemeModal] = useState(false);
  const [chatThemeId, setChatThemeId] = useState<string>(() => getSavedChatTheme(activeThreadId || undefined,currentUserId));

  // Sync chat theme whenever active thread changes
  useEffect(() => {
    setChatThemeId(getSavedChatTheme(activeThreadId || undefined,currentUserId));
  }, [activeThreadId]);

  const activeChatTheme = useMemo(() => getChatTheme(chatThemeId), [chatThemeId]);

  const handleSelectChatTheme = (newThemeId: string) => {
    setChatThemeId(newThemeId);
    saveChatTheme(newThemeId,activeThreadId||undefined,currentUserId);
    const themeName = getChatTheme(newThemeId).name;
    toast.success(`Chat theme set to "${themeName}"`);
  };
  const [showInChatSearch, setShowInChatSearch] = useState(false);
  const [inChatSearchQuery, setInChatSearchQuery] = useState('');
  const [currentSearchMatchIndex, setCurrentSearchMatchIndex] = useState(0);
  const [activeViewerImage, setActiveViewerImage] = useState<{
    imageUrl: string;
    downloadUrl: string;
    filename: string;
    fileSize?: number | null;
    senderName?: string;
    timestamp?: string;
    caption?: string;
  } | null>(null);
  const [voiceInitialPointer, setVoiceInitialPointer] = useState<{ x: number; y: number } | null>(null);

  // Attachment Preview & Confirmation Step (Snapchat / WhatsApp style)
  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachment | null>(null);
  const attachmentThreadRef=useRef<string|null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  // Clean up object URL when pendingAttachment changes or unmounts
  useEffect(() => {
    return () => {
      if (pendingAttachment?.previewUrl) {
        URL.revokeObjectURL(pendingAttachment.previewUrl);
      }
    };
  }, [pendingAttachment]);

  // Muted Threads Persistence (localStorage)
  const [mutedThreadIds, setMutedThreadIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('scholario_muted_chat_threads:'+currentUserId);
      const parsed=saved?JSON.parse(saved):[];return Array.isArray(parsed)?parsed.filter(value=>typeof value==='string'):[];
    } catch {
      return [];
    }
  });

  const isCurrentThreadMuted = activeThreadId ? mutedThreadIds.includes(activeThreadId) : false;

  const toggleMuteCurrentThread = () => {
    if (!activeThreadId) return;
    setMutedThreadIds((prev) => {
      const isMuted = prev.includes(activeThreadId);
      let updated: string[];
      if (isMuted) {
        updated = prev.filter((id) => id !== activeThreadId);
        toast.success('Conversation unmuted in this browser.');
      } else {
        updated = [...prev, activeThreadId];
        toast.info('Conversation marked muted in this browser.');
      }
      try {
        localStorage.setItem('scholario_muted_chat_threads:'+currentUserId, JSON.stringify(updated));
      } catch {}
      return updated;
    });
  };

  // In-chat search matching logic
  const inChatSearchMatches = useMemo(() => {
    if (!inChatSearchQuery.trim()) return [];
    const q = inChatSearchQuery.toLowerCase();
    return messages
      .filter((m) => m.content && m.content.toLowerCase().includes(q))
      .map((m) => m.id);
  }, [messages, inChatSearchQuery]);

  const handleNextSearchMatch = () => {
    if (inChatSearchMatches.length === 0) return;
    setCurrentSearchMatchIndex((prev) => (prev + 1) % inChatSearchMatches.length);
  };

  const handlePrevSearchMatch = () => {
    if (inChatSearchMatches.length === 0) return;
    setCurrentSearchMatchIndex((prev) => (prev - 1 + inChatSearchMatches.length) % inChatSearchMatches.length);
  };

  // Auto scroll to target match in message thread
  useEffect(() => {
    if (inChatSearchMatches.length > 0 && showInChatSearch) {
      const targetMsgId = inChatSearchMatches[currentSearchMatchIndex];
      if (targetMsgId) {
        const el = document.getElementById(`chat-msg-${targetMsgId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }
  }, [currentSearchMatchIndex, inChatSearchMatches, showInChatSearch]);

  // Export chat transcript
  const exportChatTranscript = () => {
    if (!activeThread || messages.length === 0) {
      toast.info('No messages to export.');
      return;
    }
    const otherName = activeThread.other_participant?.full_name || 'Contact';
    const transcriptLines = [
      `Scholario Chat Transcript with ${otherName}`,
      `Generated on: ${new Date().toLocaleString()}`,
      '--------------------------------------------------',
      ...messages.map((m) => {
        const sender = m.sender_id === currentUserId ? 'You' : otherName;
        const time = new Date(m.created_at).toLocaleString();
        const content =
          m.message_type === 'voice'
            ? `[Voice Message - ${formatAudioDuration(m.audio_duration_seconds || 0)}]`
            : m.attachment_name
            ? `[Attachment: ${m.attachment_name}]`
            : m.content;
        return `[${time}] ${sender}: ${content}`;
      }),
    ];
    const blob = new Blob([transcriptLines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chat-${otherName.toLowerCase().replace(/[^a-z0-9]/g, '_')}-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Chat transcript exported.');
  };

  // Emoji insertion & backspace handlers for WhatsApp categorized emoji keyboard
  const handleInsertEmoji = (emoji: string) => {
    if (textareaRef.current) {
      const textarea = textareaRef.current;
      const start = textarea.selectionStart ?? inputContent.length;
      const end = textarea.selectionEnd ?? inputContent.length;
      const nextContent = inputContent.substring(0, start) + emoji + inputContent.substring(end);
      setInputContent(nextContent);
      setTimeout(() => {
        textarea.focus();
        textarea.selectionStart = textarea.selectionEnd = start + emoji.length;
      }, 0);
    } else {
      setInputContent((prev) => prev + emoji);
    }
  };

  const handleEmojiBackspace = () => {
    if (textareaRef.current) {
      const textarea = textareaRef.current;
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      if (start !== null && end !== null && start === end && start > 0) {
        const prevChars = Array.from(inputContent.slice(0, start));
        prevChars.pop();
        const nextBefore = prevChars.join('');
        const nextContent = nextBefore + inputContent.slice(end);
        setInputContent(nextContent);
        setTimeout(() => {
          textarea.focus();
          textarea.selectionStart = textarea.selectionEnd = nextBefore.length;
        }, 0);
        return;
      }
    }
    setInputContent((prev) => {
      const chars = Array.from(prev);
      chars.pop();
      return chars.join('');
    });
  };

  // Message Deletion & Long-Press State (Zero Trace)
  const [actionMenuMessage, setActionMenuMessage] = useState<ChatMessage | null>(null);
  const [actionMenuCoords, setActionMenuCoords] = useState<{ x: number; y: number } | null>(null);
  const [deleteConfirmMessage, setDeleteConfirmMessage] = useState<ChatMessage | null>(null);
  const [isDeletingMessage, setIsDeletingMessage] = useState(false);

  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const touchStartCoordRef = useRef<{ x: number; y: number } | null>(null);
  const isLongPressActiveRef = useRef(false);
  const longPressOpenedAtRef = useRef<number>(0);

  // Broadcasts are refresh hints, not proof of deletion.
  const handleMessageDeletedRealtime=(deletedId:string)=>{
    if(!deletedId||!alive.current)return;
    refreshMessagesSoon();
    const affected=latestThreads.current.find(t=>t.latest_message?.id===deletedId)?.id;
    refreshThreadsSoon(affected);
  };

  const triggerLongPressAction = (msg: ChatMessage, x: number, y: number) => {
    if (msg.sender_id !== currentUserId) return;
    isLongPressActiveRef.current = true;
    longPressOpenedAtRef.current = Date.now();
    if (window.navigator?.vibrate) {
      try {
        window.navigator.vibrate(40);
      } catch {}
    }
    setActionMenuMessage(msg);
    setActionMenuCoords({ x, y });
  };

  const handleTouchStart = (e: React.TouchEvent, msg: ChatMessage) => {
    if (msg.sender_id !== currentUserId) return;
    const touch = e.touches[0];
    touchStartCoordRef.current = { x: touch.clientX, y: touch.clientY };
    isLongPressActiveRef.current = false;

    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      triggerLongPressAction(msg, touch.clientX, touch.clientY);
    }, 450);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartCoordRef.current || !longPressTimerRef.current) return;
    const touch = e.touches[0];
    const dx = Math.abs(touch.clientX - touchStartCoordRef.current.x);
    const dy = Math.abs(touch.clientY - touchStartCoordRef.current.y);
    if (dx > 12 || dy > 12) {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    touchStartCoordRef.current = null;

    if (isLongPressActiveRef.current) {
      // The gesture was a long-press that opened the action menu!
      // CRITICAL: Stop propagation and prevent default so browser does NOT emit
      // synthetic pointerup/mouseup/click events that hit the newly mounted backdrop and dismiss it.
      if (e.cancelable) {
        e.preventDefault();
      }
      e.stopPropagation();

      // Keep isLongPressActiveRef true for a short cooldown window to absorb any delayed synthetic clicks
      setTimeout(() => {
        isLongPressActiveRef.current = false;
      }, 400);
    }
  };

  const handleMouseDown = (e: React.MouseEvent, msg: ChatMessage) => {
    if (msg.sender_id !== currentUserId || e.button !== 0) return;
    const { clientX, clientY } = e;
    isLongPressActiveRef.current = false;
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      triggerLongPressAction(msg, clientX, clientY);
    }, 450);
  };

  const handleMouseUp = (e: React.MouseEvent) => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (isLongPressActiveRef.current) {
      e.preventDefault();
      e.stopPropagation();
      setTimeout(() => {
        isLongPressActiveRef.current = false;
      }, 400);
    }
  };

  const handleContextMenu = (e: React.MouseEvent, msg: ChatMessage) => {
    if (msg.sender_id !== currentUserId) return;
    e.preventDefault();
    e.stopPropagation();
    triggerLongPressAction(msg, e.clientX, e.clientY);
  };

  const handleDeleteMenuClick = (msg: ChatMessage) => {
    setActionMenuMessage(null);
    setActionMenuCoords(null);
    setDeleteConfirmMessage(msg);
  };

  // Action Menu outside tap / click dismiss listener (attached AFTER current tick to prevent instant dismiss)
  useEffect(() => {
    if (!actionMenuMessage) return;

    const openedAt = longPressOpenedAtRef.current || Date.now();

    const handlePointerDownOutside = (e: PointerEvent | MouseEvent | TouchEvent) => {
      // Must be at least 350ms after the menu was opened so the release of the long press never dismisses it
      if (Date.now() - openedAt < 350) return;

      const target = e.target as HTMLElement | null;
      // If clicking inside the menu popup, don't dismiss
      if (target && target.closest('[data-action-menu-popup]')) {
        return;
      }

      setActionMenuMessage(null);
      setActionMenuCoords(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActionMenuMessage(null);
        setActionMenuCoords(null);
      }
    };

    // Attach listeners on the NEXT event loop tick so the current gesture's release cannot trigger it
    const attachTimer = setTimeout(() => {
      window.addEventListener('pointerdown', handlePointerDownOutside, true);
      window.addEventListener('keydown', handleKeyDown);
    }, 100);

    return () => {
      clearTimeout(attachTimer);
      window.removeEventListener('pointerdown', handlePointerDownOutside, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [actionMenuMessage]);

  const handleConfirmDelete = async () => {
    if (!deleteConfirmMessage || isDeletingMessage) return;
    const targetMsg = deleteConfirmMessage;
    setIsDeletingMessage(true);

    try {
      if(targetMsg.thread_id!==visibleThread.current)throw Error('Conversation changed. Select the message again.');
      await deleteChatMessage(targetMsg.id,targetMsg.thread_id);
      if(alive.current&&visibleThread.current===targetMsg.thread_id)setMessages(prev=>prev.filter(m=>m.id!==targetMsg.id));
      handleMessageDeletedRealtime(targetMsg.id);
      setDeleteConfirmMessage(null);
    } catch (err: any) {
      console.error('Delete chat message failed:', err);
      toast.error(err?.message||'Failed to delete message. Please try again.');
    } finally {
      setIsDeletingMessage(false);
    }
  };

  // Realtime Presence Tracking & Status synchronization
  const handleProfileUpdated = (updatedProfile: Partial<Profile> & { id: string }) => {
    setThreads(prev =>
      prev.map(t => {
        if (t.other_participant?.id === updatedProfile.id) {
          return {
            ...t,
            other_participant: {
              ...t.other_participant,
              ...updatedProfile,
            },
          };
        }
        return t;
      })
    );
    setFetchedContacts(prev =>
      prev.map(c => (c.id === updatedProfile.id ? { ...c, ...updatedProfile } : c))
    );
  };

  const activeContactId = useMemo(() => {
    return threads.find(t => t.id === activeThreadId)?.other_participant?.id;
  }, [threads, activeThreadId]);

  const { isContactOnline, getContactStatus } = useChatPresence({
    currentUserId,
    currentUserProfile: profile,
    activeContactId,
    onProfileUpdated: handleProfileUpdated,
  });

  // Report active chat thread presence to server to avoid double-notifying
  // someone who is already actively viewing this chat thread in foreground
  useEffect(() => {
    if (!currentUserId) return;

    const reportActive = (threadId: string | null) => {
      fetch('/api/chat/presence/active-thread', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: currentUserId, threadId }),
      }).catch(() => {});
    };

    if (activeThreadId && typeof document !== 'undefined' && document.visibilityState === 'visible') {
      reportActive(activeThreadId);
      const interval = setInterval(() => {
        if (document.visibilityState === 'visible') {
          reportActive(activeThreadId);
        }
      }, 10_000);

      const handleVisibilityChange = () => {
        if (document.visibilityState === 'hidden') {
          reportActive(null);
        } else if (document.visibilityState === 'visible' && activeThreadId) {
          reportActive(activeThreadId);
        }
      };

      document.addEventListener('visibilitychange', handleVisibilityChange);

      return () => {
        clearInterval(interval);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        reportActive(null);
      };
    } else {
      reportActive(null);
    }
  }, [activeThreadId, currentUserId]);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputBarRef = useRef<HTMLDivElement | null>(null);
  const [inputBarHeight, setInputBarHeight] = useState<number>(76);
  const topBarRef = useRef<HTMLDivElement | null>(null);
  const [topBarHeight, setTopBarHeight] = useState<number>(65);

  // Dynamically observe input bar height so messages scroll view has exact bottom clearance
  useEffect(() => {
    const el = inputBarRef.current;
    if (!el) return;
    const updateHeight = () => {
      if (inputBarRef.current) {
        setInputBarHeight(inputBarRef.current.offsetHeight);
      }
    };
    updateHeight();
    const ro = new ResizeObserver(() => {
      updateHeight();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeThreadId, showEmojiPicker, isVoiceRecording]);

  // Dynamically observe top bar height so messages scroll view has exact top clearance
  useEffect(() => {
    const el = topBarRef.current;
    if (!el) return;
    const updateHeight = () => {
      if (topBarRef.current) {
        setTopBarHeight(topBarRef.current.offsetHeight);
      }
    };
    updateHeight();
    const ro = new ResizeObserver(() => {
      updateHeight();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeThreadId, showInChatSearch]);

  useEffect(() => {
    if (isNearBottomRef.current) {
      scrollToBottom('auto');
    }
  }, [inputBarHeight]);

  // Scroll state & message tracking refs
  const prevMessagesLengthRef = useRef<number>(0);
  const prevLastMessageIdRef = useRef<string | null>(null);
  const isInitialThreadLoadRef = useRef<boolean>(true);
  const isNearBottomRef = useRef<boolean>(true);

  // Check if messages container is scrolled within ~100px of bottom
  const checkIfNearBottom = (threshold = 100): boolean => {
    const container = messagesContainerRef.current;
    if (!container) return true;
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    return distanceFromBottom <= threshold;
  };

  // Keep track of scroll position so we know if user scrolled up to read older messages
  const handleMessagesScroll = () => {
    isNearBottomRef.current = checkIfNearBottom(100);
  };

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    const container = messagesContainerRef.current;
    if (container) {
      if (behavior === 'auto') {
        container.scrollTop = container.scrollHeight;
      } else {
        container.scrollTo({
          top: container.scrollHeight,
          behavior: 'smooth',
        });
      }
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior });
    }
    isNearBottomRef.current = true;
  };

  // The account-keyed view owns directory loading; never reuse another role's contacts.
  useEffect(() => {
    if(initialAvailableContacts.length){setFetchedContacts(initialAvailableContacts);return;}
    if(!currentUserId)return;
    let active=true;
    setLoadingModalContacts(true);
    (async()=>{
      try{
        const service=await import('../../lib/chatService');
        let contacts:Profile[]=[];
        if(role==='admin'){const result=await service.getAdminChatContacts();contacts=[...result.teachers,...result.students];}
        else if(role==='teacher'){const result=await service.getTeacherChatContacts(currentUserId);contacts=[...result.admins,...result.students];}
        else {const result=await service.getStudentChatContacts(currentUserId);contacts=[...(result.admins?.length?result.admins:result.admin?[result.admin]:[]),...result.teachers];}
        if(active){setFetchedContacts(contacts);setContactsFailed(false);}
      }catch{if(active){setContactsFailed(true);setFetchedContacts([]);}}
      finally{if(active)setLoadingModalContacts(false);}
    })();
    return()=>{active=false;};
  },[currentUserId,role,initialAvailableContacts.length,contactsReload]);

  // Combined contacts list
  const activeContactsList = useMemo(() => {
    if (initialAvailableContacts && initialAvailableContacts.length > 0) {
      return initialAvailableContacts;
    }
    return fetchedContacts;
  }, [initialAvailableContacts, fetchedContacts]);

  // 1. Verified conversation list (no automatic thread creation)
  const loadThreads = async (preserveActiveId?: string) => {
    if (!currentUserId||!alive.current) return;
    const generation=++threadGeneration.current;
    try {
      // First, load all threads the user is already part of
      const userThreads=await getChatThreadsForUser(currentUserId);

      // Contact discovery never creates empty conversations. The actual New Chat action creates one on demand.
      if(generation!==threadGeneration.current||!alive.current)return null;
      setThreads(userThreads);
      setThreadsFailed(false);
      if(preserveActiveId&&userThreads.some(t=>t.id===preserveActiveId)&&visibleThread.current===preserveActiveId){
        setActiveThreadId(preserveActiveId);
      }else if(!visibleThread.current&&!sageActiveRef.current&&userThreads.length>0){
        setActiveThreadId(previous=>previous||userThreads[0].id);
      }
      return userThreads;
    } catch {
      if(generation===threadGeneration.current&&alive.current)setThreadsFailed(true);
      return null;
    } finally {
      if(generation===threadGeneration.current&&alive.current)setLoadingThreads(false);
    }
  };
  const refreshThreadsSoon=(id?:string)=>{
    ++threadGeneration.current;
    if(!id||!latestThreads.current.some(t=>t.id===id))inboxRefreshAll.current=true;
    else changedThreads.current.add(id);
    clearTimeout(threadRefreshTimer.current);
    threadRefreshTimer.current=setTimeout(async()=>{
      const ids=[...changedThreads.current],all=inboxRefreshAll.current;
      changedThreads.current.clear();inboxRefreshAll.current=false;
      if(!alive.current||!currentUserId)return;
      if(all||!ids.length||ids.length>8){void loadThreads();return;}
      const generation=++threadGeneration.current;
      try{
        const updates=await Promise.all(ids.map(async id=>({id,...await getChatThreadPreview(currentUserId,id)})));
        if(!alive.current||generation!==threadGeneration.current)return;
        setThreads(prev=>prev.map(t=>{const update=updates.find(u=>u.id===t.id);return update?{...t,...update}:t;}).sort((a,b)=>Date.parse(b.latest_message?.created_at||b.created_at)-Date.parse(a.latest_message?.created_at||a.created_at)||a.id.localeCompare(b.id)));
      }catch{if(alive.current&&generation===threadGeneration.current)setThreadsFailed(true);}
      finally{if(alive.current&&generation===threadGeneration.current)setLoadingThreads(false);}
    },500);
  };
  useEffect(() => {void loadThreads();}, [currentUserId,role]);

  // 2. Load Messages when Active Thread changes
  const fetchActiveMessages = async (silent = false) => {
    const target=visibleThread.current;
    const generation=++messageGeneration.current;
    if (!target || !currentUserId) {
      setMessages([]);setLoadingMessages(false);
      return;
    }

    if (!silent) setLoadingMessages(true);
    try {
      const msgs = await getChatMessages(target,currentUserId);
      if(generation!==messageGeneration.current||!alive.current||visibleThread.current!==target) return;
      setMessagesFailed(false);
      if (silent) {
        setMessages(prev => (areMessagesEqual(prev, msgs) ? prev : msgs));
      } else {
        setMessages(msgs);
      }
      
      // If there are unread messages from other user, mark as read
      const hasUnread = msgs.some(m => m.sender_id !== currentUserId && !m.read_at);
      if (hasUnread) {
        const remaining=await markChatThreadMessagesAsRead(target,currentUserId);
        if(generation!==messageGeneration.current||!alive.current||visibleThread.current!==target)return;
        window.dispatchEvent(new CustomEvent('scholario-chat-read'));
        setThreads(prev=>prev.map(t=>t.id===target?{...t,unread_count:remaining}:t));
        refreshThreadsSoon(target);
      }
    } catch (err) {
      if(generation===messageGeneration.current&&alive.current&&visibleThread.current===target)setMessagesFailed(true);
      console.error('[Chat] Failed to load messages:', err);
    } finally {
      if(generation===messageGeneration.current&&alive.current)setLoadingMessages(false);
    }
  };

  const refreshMessagesSoon=()=>{
    ++messageGeneration.current;
    clearTimeout(messageRefreshTimer.current);
    messageRefreshTimer.current=setTimeout(()=>{void fetchActiveMessages(true);},300);
  };

  useEffect(() => {
    setIsVoiceRecording(false);
    // Mark as a new conversation view: scroll to bottom on initial load
    isInitialThreadLoadRef.current = true;
    isNearBottomRef.current = true;
    prevMessagesLengthRef.current = 0;
    prevLastMessageIdRef.current = null;
    clearTimeout(messageRefreshTimer.current);
    setMessages([]); setMessagesFailed(false);
    attachmentThreadRef.current=null;setPendingAttachment(null);setActiveViewerImage(null);setDeleteConfirmMessage(null);setActionMenuMessage(null);
    fetchActiveMessages(false);
  }, [activeThreadId, currentUserId]);

  // Background polling & Window focus sync (resilient fallback for Realtime)
  useEffect(() => {
    if (!currentUserId) return;

    const interval = setInterval(() => {
      if (activeThreadId&&document.visibilityState==='visible') {
        fetchActiveMessages(true);
      }
    }, 15000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        loadThreads();
        if (activeThreadId) {
          fetchActiveMessages(true);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [currentUserId, activeThreadId]);

  // Scoped scroll-to-bottom: ONLY fires on initial thread load or when a genuinely new message is appended
  // AND the user was already near the bottom (or sent the message themselves)
  useEffect(() => {
    if (messages.length === 0) {
      prevMessagesLengthRef.current = 0;
      prevLastMessageIdRef.current = null;
      return;
    }

    const lastMsg = messages[messages.length - 1];
    const prevCount = prevMessagesLengthRef.current;
    const prevLastId = prevLastMessageIdRef.current;

    // 1. Initial thread load — always start at the newest messages
    if (isInitialThreadLoadRef.current) {
      isInitialThreadLoadRef.current = false;
      prevMessagesLengthRef.current = messages.length;
      prevLastMessageIdRef.current = lastMsg?.id || null;
      isNearBottomRef.current = true;
      scrollToBottom('auto');
      requestAnimationFrame(() => {
        scrollToBottom('auto');
      });
      return;
    }

    // 2. Detect if a genuinely new message was appended at the end of the array
    const isMessageAppended = messages.length > prevCount && Boolean(lastMsg && lastMsg.id !== prevLastId);
    const isSentByMe = Boolean(lastMsg && lastMsg.sender_id === currentUserId);

    if (isMessageAppended) {
      // Check if user is already scrolled near the bottom (within ~100px)
      const nearBottom = isNearBottomRef.current || checkIfNearBottom(100);

      // Auto-scroll ONLY if sent by current user, or if already near bottom
      if (isSentByMe || nearBottom) {
        scrollToBottom(messages.length <= 1 ? 'auto' : 'smooth');
      }
      // If user scrolled up to read older messages and received a new message from someone else,
      // preserve their scroll position and do NOT yank them down
    }

    // Update tracking refs (for deletions, re-renders, updates, scroll position is naturally preserved)
    prevMessagesLengthRef.current = messages.length;
    prevLastMessageIdRef.current = lastMsg?.id || null;
  }, [messages, currentUserId]);

  // 3. Realtime Subscription on chat_messages & chat_threads
  useEffect(() => {
    if (!currentUserId) return;

    let channel: any = null;
    let threadChannel: any = null;

    if (isSupabaseConfigured) {
      const channelName = `chat-room-${currentUserId}-${Date.now()}`;
      channel = supabase
        .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'chat_messages',
        },
        async (payload) => {
          const newMsg = payload.new as ChatMessage;

          if(!alive.current)return;
          if(newMsg.thread_id===visibleThread.current){
            refreshMessagesSoon();
            setMessages(prev=>prev.some(m=>m.id===newMsg.id)?prev:[...prev,newMsg]);
          }
          if(alive.current)refreshThreadsSoon(newMsg.thread_id);
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'chat_messages',
        },
        (payload) => {
          if(!alive.current)return;
          const updatedMsg = payload.new as ChatMessage;
          if (updatedMsg.thread_id === visibleThread.current) {
            refreshMessagesSoon();
            setMessages(prev =>
              prev.map(m => (m.id === updatedMsg.id ? updatedMsg : m))
            );
          }
          refreshThreadsSoon(updatedMsg.thread_id);
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'chat_messages',
        },
        (payload) => {
          const deletedId = (payload.old as any)?.id;
          if (deletedId) {
            handleMessageDeletedRealtime(deletedId);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'messages',
        },
        (payload) => {
          const deletedId = (payload.old as any)?.id;
          if (deletedId) {
            handleMessageDeletedRealtime(deletedId);
          }
        }
      )
      .on(
        'broadcast',
        { event: 'message_deleted' },
        ({ payload }) => {
          if (payload?.messageId) {
            handleMessageDeletedRealtime(payload.messageId);
          }
        }
      )
      .subscribe((status, err) => {
        if (err) {
          console.warn('[Chat Realtime] Subscription status:', status, 'error:', err);
        }
      });

      // Also subscribe to the active thread's direct broadcast channel for instant recipient removal
      if (activeThreadId) {
        threadChannel = supabase
          .channel(`chat-thread-${activeThreadId}`)
          .on('broadcast', { event: 'message_deleted' }, ({ payload }) => {
            if (payload?.messageId) {
              handleMessageDeletedRealtime(payload.messageId);
            }
          })
          .subscribe();
      }
    }

    // Local in-window event listener for immediate reactive zero-trace removal
    const onWindowMessageDeleted = (e: Event) => {
      const customEvent = e as CustomEvent<{ messageId: string }>;
      if (customEvent.detail?.messageId) {
        handleMessageDeletedRealtime(customEvent.detail.messageId);
      }
    };
    window.addEventListener('scholario-message-deleted', onWindowMessageDeleted);

    return () => {
      if (channel) supabase.removeChannel(channel);
      if (threadChannel) supabase.removeChannel(threadChannel);
      window.removeEventListener('scholario-message-deleted', onWindowMessageDeleted);
    };
  }, [currentUserId, activeThreadId]);

  // Handle Send Message
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!inputContent.trim() || !activeThreadId || !currentUserId || sending) return;

    const contentToSend = inputContent.trim();
    setSendError(null);
    setInputContent('');
    setSending(true);

    try {
      const createdMsg = await sendChatMessage(
        activeThreadId,
        currentUserId,
        role,
        contentToSend
      );

      // Optimistically append message if not already added by realtime
      if(!alive.current)return;
      if (visibleThread.current === activeThreadId) {refreshMessagesSoon();}
      if (visibleThread.current === activeThreadId) setMessages(prev => {
        if (prev.some(m => m.id === createdMsg.id)) return prev;
        return [...prev, createdMsg];
      });

      // Update thread in list
      refreshThreadsSoon(activeThreadId);
      setThreads(prev => {
        const threadIndex = prev.findIndex(t => t.id === activeThreadId);
        if (threadIndex !== -1) {
          const updated = [...prev];
          const thread = { ...updated[threadIndex], latest_message: createdMsg };
          updated.splice(threadIndex, 1);
          return [thread, ...updated];
        }
        return prev;
      });

      if (textareaRef.current) {
        textareaRef.current.focus();
      }
    } catch (err: any) {
      console.error('[Chat] Failed to send message:', err);
      setInputContent(draft => draft ? contentToSend + '\n' + draft : contentToSend);
      if (visibleThread.current !== activeThreadId) return;
      const msg = err?.message || 'Database permission error. Please run the chat migration script.';
      setSendError(msg);
    } finally {
      setSending(false);
    }
  };

  // Handle reply sent directly from Fullscreen Image Viewer
  const handleReplyFromViewer = async (replyText: string) => {
    if (!replyText.trim() || !activeThreadId || !currentUserId) return;
    try {
      const createdMsg = await sendChatMessage(
        activeThreadId,
        currentUserId,
        role,
        replyText.trim()
      );
      if(!alive.current)return;
      if(visibleThread.current===activeThreadId)refreshMessagesSoon();
      refreshThreadsSoon(activeThreadId);
      if(visibleThread.current===activeThreadId)setMessages((prev) => {
        if (prev.some((m) => m.id === createdMsg.id)) return prev;
        return [...prev, createdMsg];
      });
      setThreads((prev) => {
        const threadIndex = prev.findIndex((t) => t.id === activeThreadId);
        if (threadIndex !== -1) {
          const updated = [...prev];
          const thread = { ...updated[threadIndex], latest_message: createdMsg };
          updated.splice(threadIndex, 1);
          return [thread, ...updated];
        }
        return prev;
      });
    } catch (err: any) {
      console.error('[Chat] Failed to send reply from image viewer:', err);
    }
  };

  // Handle Send Voice Message
  const handleSendVoice = async (audioUrl: string, durationSeconds: number) => {
    if (!activeThreadId || !currentUserId || !audioUrl) return;

    setSendError(null);
    try {
      const createdMsg = await sendVoiceChatMessage(
        activeThreadId,
        currentUserId,
        role,
        audioUrl,
        durationSeconds
      );

      // Append only to the original visible conversation after confirmed send.
      if(!alive.current)return;
      if(visibleThread.current===activeThreadId)refreshMessagesSoon();
      refreshThreadsSoon(activeThreadId);
      if(visibleThread.current===activeThreadId)setMessages(prev => {
        if (prev.some(m => m.id === createdMsg.id)) return prev;
        return [...prev, createdMsg];
      });

      // Update thread in list
      setThreads(prev => {
        const threadIndex = prev.findIndex(t => t.id === activeThreadId);
        if (threadIndex !== -1) {
          const updated = [...prev];
          const thread = { ...updated[threadIndex], latest_message: createdMsg };
          updated.splice(threadIndex, 1);
          return [thread, ...updated];
        }
        return prev;
      });
    } catch (err: any) {
      console.error('[Chat] Failed to send voice message:', err);
      setSendError(err?.message || 'Failed to send voice message.');
    }
  };

  // Open attachment preview screen for image or document (prevents auto-send, matches WhatsApp/Snapchat)
  const openAttachmentPreview = (file: File) => {
    if (!activeThreadId || !currentUserId) {
      toast.error('Please select a conversation first.');
      return;
    }

    // Validate size client-side: <= 15MB
    const MAX_SIZE = 15 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      toast.error(`File is too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maximum allowed size is 15 MB.`);
      return;
    }

    // Validate mime type in allowlist (image/*, application/pdf, .doc, .docx)
    const mime = (file.type || '').toLowerCase();
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const isImage = mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'heic'].includes(ext);
    const isPdf = mime === 'application/pdf' || ext === 'pdf';
    const isWord =
      mime === 'application/msword' ||
      mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      ['doc', 'docx'].includes(ext);

    if (!isImage && !isPdf && !isWord) {
      toast.error('Unsupported file type. Please choose an image, PDF, or Word document (.doc, .docx).');
      return;
    }

    // Revoke previous object URL if any
    if (pendingAttachment?.previewUrl) {
      URL.revokeObjectURL(pendingAttachment.previewUrl);
    }

    // DO NOT SEND: Open preview screen for confirmation
    const previewUrl = isImage ? URL.createObjectURL(file) : undefined;
    attachmentThreadRef.current=activeThreadId;
    setPendingAttachment({
      file,
      previewUrl,
      isImage,
      isPdf,
      isWord,
      caption: inputContent.trim() || '',
      rotation: 0,
    });
  };

  // Handle file or camera picker change
  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Reset input value so same file can be selected again if needed
    e.target.value = '';

    openAttachmentPreview(file);
  };

  // Discard preview and cancel sending
  const handleDiscardAttachment = () => {
    if (pendingAttachment?.previewUrl) {
      URL.revokeObjectURL(pendingAttachment.previewUrl);
    }
    attachmentThreadRef.current=null;
    setPendingAttachment(null);
  };

  // Explicit confirmation send action from preview screen
  const handleConfirmSendAttachment = async (fileToSend: File, captionText: string) => {
    if (!activeThreadId||!currentUserId||attachmentThreadRef.current!==activeThreadId) {
      toast.error('Conversation changed. Select the attachment again.');
      return;
    }

    setIsUploadingAttachment(true);
    setUploadProgress(0);
    setUploadingFilename(fileToSend.name);
    setSendError(null);

    const isImage = (fileToSend.type || '').toLowerCase().startsWith('image/');
    let processedFile = fileToSend;
    let thumbDataUrl: string | undefined;

    if (isImage) {
      try {
        const compressed = await compressImageForUpload(fileToSend, 0, {
          maxWidth: 1600,
          maxHeight: 1600,
          quality: 0.80,
        });
        processedFile = compressed.file;
        thumbDataUrl = compressed.thumbnailDataUrl;
      } catch (cErr) {
        console.warn('[ChatView] Pre-upload compression safeguard error:', cErr);
      }
    }

    try {
      if(!alive.current)throw Error('Account changed. Please select the file again.');
      const uploadRes = await uploadChatAttachment(processedFile, activeThreadId, (progress) => {
        setUploadProgress(progress);
      });

      // Cache thumbnail locally so sender and conversation render it instantly
      if (thumbDataUrl && uploadRes.key) {
        chatThumbnailCache.set(uploadRes.key, thumbDataUrl);
      }

      if(!alive.current)throw Error('Account changed before sending the file.');
      const finalCaption = captionText.trim() ? captionText.trim() : undefined;
      const createdMsg = await sendAttachmentChatMessage(
        activeThreadId,
        currentUserId,
        role,
        uploadRes,
        finalCaption
      );

      // Optimistically update message list
      if(!alive.current)return;
      if(visibleThread.current===activeThreadId)refreshMessagesSoon();
      refreshThreadsSoon(activeThreadId);
      if(visibleThread.current===activeThreadId)setMessages((prev) => {
        if (prev.some((m) => m.id === createdMsg.id)) return prev;
        return [...prev, createdMsg];
      });

      // Clear input content if it matched the sent caption
      if (visibleThread.current===activeThreadId&&finalCaption && inputContent.trim() === finalCaption) {
        setInputContent('');
      }

      // Scroll to bottom
      setTimeout(() => {if(alive.current&&visibleThread.current===activeThreadId)scrollToBottom('smooth');},50);

      // Update thread list with latest message
      setThreads((prev) => {
        const threadIndex = prev.findIndex((t) => t.id === activeThreadId);
        if (threadIndex !== -1) {
          const updated = [...prev];
          const thread = { ...updated[threadIndex], latest_message: createdMsg };
          updated.splice(threadIndex, 1);
          return [thread, ...updated];
        }
        return prev;
      });

      // Close preview and revoke preview URL
      if (pendingAttachment?.previewUrl) {
        URL.revokeObjectURL(pendingAttachment.previewUrl);
      }
      if(attachmentThreadRef.current===activeThreadId){attachmentThreadRef.current=null;setPendingAttachment(null);}

      toast.success(`${isImage ? 'Image' : 'File'} sent successfully`);
    } catch (err: any) {
      console.error('[Chat] Failed to upload and send attachment:', err);
      const msg = err?.message || 'Failed to upload attachment.';
      setSendError(msg);
      toast.error(msg);
    } finally {
      setIsUploadingAttachment(false);
      setUploadProgress(0);
      setUploadingFilename('');
    }
  };

  // Start new chat with a contact from modal
  const handleSelectContactToChat = async (contact: Profile) => {
    if (!currentUserId) {
      setModalError('Your user session is not ready. Please refresh or sign in again.');
      return;
    }

    setModalError(null);
    setStartingChatWithId(contact.id);

    try {
      const contactRole: Role = (contact.role === 'admin' || contact.role === 'teacher' || contact.role === 'student')
        ? contact.role
        : 'student';

      const thread = await getOrCreateChatThread(
        { id: currentUserId, role },
        { id: contact.id, role: contactRole }
      );

      if(!alive.current)return;
      clearTimeout(threadRefreshTimer.current);
      const result=await loadThreads(thread.id);
      if(!alive.current)return;
      if(!result?.some(t=>t.id===thread.id)){setModalError('Conversation created but could not be loaded. Try opening it again.');return;}
      setIsSageActive(false);
      setActiveThreadId(thread.id);
      setMobileViewActiveThread(true);
      setShowNewChatModal(false);
    } catch (err: any) {
      console.error('[Chat] Error starting chat with student:', err);
      const message = err?.message || 'Database error occurred while starting conversation.';
      setModalError(message);
    } finally {
      setStartingChatWithId(null);
      setLoadingMessages(false);
    }
  };

  // Filter threads by search query
  const filteredThreads = useMemo(() => {
    if (!searchQuery.trim()) return threads;
    const q = searchQuery.toLowerCase();
    return threads.filter(t => {
      const name = t.other_participant?.full_name?.toLowerCase() || '';
      const lastMsg = t.latest_message?.content?.toLowerCase() || '';
      const otherRole = t.other_participant?.role?.toLowerCase() || '';
      return name.includes(q) || lastMsg.includes(q) || otherRole.includes(q);
    });
  }, [threads, searchQuery]);

  // Filter new chat contacts modal
  const filteredModalContacts = useMemo(() => {
    let list = activeContactsList.filter(c => c.id !== currentUserId);

    if (contactRoleFilter !== 'all') {
      if (contactRoleFilter === 'admin') {
        list = list.filter(c => c.role === 'admin');
      } else if (contactRoleFilter === 'teacher') {
        list = list.filter(c => c.role === 'teacher');
      } else if (contactRoleFilter === 'student') {
        list = list.filter(c => c.role === 'student');
      }
    }

    if (!newChatSearch.trim()) return list;
    const q = newChatSearch.toLowerCase();
    return list.filter(c => {
      const name = c.full_name?.toLowerCase() || '';
      const stream = (c.stream || c.stream_obj?.name || '')?.toLowerCase();
      const grade = (c.class?.display_name || c.class?.grade || '')?.toLowerCase();
      const roleStr = c.role?.toLowerCase() || '';
      return name.includes(q) || stream.includes(q) || grade.includes(q) || roleStr.includes(q);
    });
  }, [activeContactsList, currentUserId, contactRoleFilter, newChatSearch]);

  const contactCounts = useMemo(() => {
    const list = activeContactsList.filter(c => c.id !== currentUserId);
    return {
      all: list.length,
      teacher: list.filter(c => c.role === 'teacher').length,
      student: list.filter(c => c.role === 'student').length,
      admin: list.filter(c => c.role === 'admin').length,
    };
  }, [activeContactsList, currentUserId]);

  const activeThread = useMemo(() => {
    return threads.find(t => t.id === activeThreadId);
  }, [threads, activeThreadId]);

  const formatMessageTime = (dateStr: string) => {
    try {
      const d = new Date(dateStr);
      return d.toLocaleTimeString('en-US', {
        timeZone: 'Asia/Karachi',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
    } catch {
      return '';
    }
  };

  const formatThreadDate = (dateStr?: string | null) => {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr);
      const now = new Date();
      const key=(value:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit'}).format(value);
      const isToday = key(d)===key(now);
      if (isToday) {
        return d.toLocaleTimeString('en-US', {
          timeZone: 'Asia/Karachi',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        });
      }
      return d.toLocaleDateString('en-US', {
        timeZone: 'Asia/Karachi',
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return '';
    }
  };

  const getRoleBadge = (
    otherRole: Role | string,
    isSupportAdmin?: boolean,
    extraInfo?: { subjects?: string[]; tag?: string; stream?: string },
    subtle?: boolean
  ) => {
    if (isSupportAdmin || otherRole === 'admin') {
      const tagText = extraInfo?.tag || 'Support';
      if (tagText?.toUpperCase().includes('JOIN NOW')) {
        return null;
      }
      // Format cleanly for badge
      const shortTag = tagText.replace('Scholario ', '').replace('Institutional ', '');
      if (subtle) {
        return (
          <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold px-1.5 py-0.5 rounded-md bg-[#111111] dark:bg-zinc-800 text-[#F4C430] shrink-0 leading-none border border-transparent dark:border-[#F4C430]/30">
            <Shield size={9} /> {shortTag.includes('Admin') ? shortTag : `Admin • ${shortTag}`}
          </span>
        );
      }
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#111111] dark:bg-zinc-800 text-[#F4C430] border border-[#F4C430]/30 shadow-2xs">
          <Shield size={10} /> {shortTag.includes('Admin') ? shortTag : `Admin • ${shortTag}`}
        </span>
      );
    }
    if (otherRole === 'teacher') {
      const subjectText = (extraInfo?.subjects && extraInfo.subjects.length > 0)
        ? extraInfo.subjects[0]
        : (extraInfo?.stream || 'Faculty');
      if (subtle) {
        return (
          <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold px-1.5 py-0.5 rounded-md bg-[#FDF3C8] dark:bg-amber-950/60 text-[#854D0E] dark:text-amber-300 shrink-0 leading-none">
            <GraduationCap size={9} /> {subjectText}
          </span>
        );
      }
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#FDF3C8] dark:bg-amber-950/60 text-[#92700A] dark:text-amber-300 border border-[#F4C430]/30 dark:border-amber-700/40">
          <GraduationCap size={10} /> Teacher • {subjectText}
        </span>
      );
    }
    if (subtle) {
      return (
        <span className="inline-flex items-center gap-0.5 text-[9px] font-medium px-1.5 py-0.5 rounded-md bg-[#F5F5F5] dark:bg-zinc-800 text-[#525252] dark:text-zinc-300 shrink-0 leading-none">
          Student
        </span>
      );
    }
    const studentLabel = extraInfo?.stream ? `Student • ${extraInfo.stream}` : 'Student';
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#F5F5F5] dark:bg-zinc-800 text-[#525252] dark:text-zinc-300 border border-[#E5E5E5] dark:border-zinc-700">
        <Users size={10} /> {studentLabel}
      </span>
    );
  };

  return (
    <div data-chat-view="true" className="sch-chat-workspace flex flex-col h-[calc(100dvh-8.5rem)] max-h-[850px] min-h-[550px] bg-white dark:bg-zinc-900 rounded-3xl border border-[#E5E5E5] dark:border-zinc-800 shadow-xs overflow-hidden">
      <div className="flex flex-1 min-h-0 overflow-hidden relative">
        
        {/* ── Left Column: Threads / Conversation List ── */}
        <div
          className={`sch-chat-list w-full md:w-80 lg:w-96 flex flex-col border-r border-[#E5E5E5] dark:border-zinc-800 bg-[#FCFCFC] dark:bg-zinc-900 shrink-0 transition-all duration-200 relative ${
            mobileViewActiveThread ? 'hidden md:flex' : 'flex'
          }`}
        >
          {/* Header & Search */}
          <div className="p-4 border-b border-[#E5E5E5] dark:border-zinc-800 space-y-3 bg-white dark:bg-zinc-900">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#F4C430]/20 text-[#111111] dark:text-[#F4C430] flex items-center justify-center font-bold">
                  <MessageSquare size={17} />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#111111] dark:text-[#F4F4F5] tracking-tight leading-tight">
                    Conversations
                  </h2>
                  <p className="text-[11px] text-[#737373] dark:text-[#A1A1AA] font-medium">
                    Academy messages
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  id="header-sage-ai-button"
                  onClick={() => {
                    setIsSageActive(true);
                    setActiveThreadId(null);
                    setMobileViewActiveThread(true);
                  }}
                  className={`p-2 sm:px-3 sm:py-2 rounded-xl transition-all shadow-2xs flex items-center gap-1.5 outline-none select-none ${
                    isSageActive
                      ? 'bg-[#F4C430] text-[#111111] font-bold ring-2 ring-[#111111] dark:ring-[#F4C430]'
                      : 'bg-[#111111] dark:bg-zinc-800 text-white hover:bg-[#262626] dark:hover:bg-zinc-700'
                  }`}
                  title="Ask Sage AI tutor"
                >
                  <Bot size={15} className={isSageActive ? 'text-[#111111]' : 'text-[#F4C430]'} />
                  <span className="hidden sm:inline text-xs font-bold">Sage AI</span>
                </button>

                <button
                  onClick={() => {
                    setShowNewChatModal(true);
                    setNewChatSearch('');
                    setContactRoleFilter('all');
                    setModalError(null);
                  }}
                  className="p-2 sm:px-3 sm:py-2 rounded-xl bg-[#111111] dark:bg-zinc-800 text-white hover:bg-[#262626] dark:hover:bg-zinc-700 active:bg-[#1f1f1f] active:opacity-75 active:scale-95 transition-all shadow-2xs flex items-center gap-1.5 outline-none select-none"
                  title={onStartNewChatTitle}
                >
                  <UserPlus size={16} />
                  <span className="hidden sm:inline text-xs font-bold">New Chat</span>
                </button>
              </div>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#A3A3A3] dark:text-zinc-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search conversations..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-[#F5F5F5] dark:bg-zinc-800 border border-transparent focus:border-[#111111] dark:focus:border-zinc-500 focus:bg-white dark:focus:bg-zinc-800 transition-all outline-hidden text-[#111111] dark:text-[#F4F4F5] placeholder:text-[#A3A3A3] dark:placeholder:text-zinc-400"
              />
            </div>
          </div>

          {/* Threads List */}
          <div className="flex-1 overflow-y-auto divide-y divide-[#F0F0F0] dark:divide-zinc-800/80 pb-28">
            {threadsFailed&&<div role="alert" className="mx-3 my-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Conversations could not be refreshed. {threads.length?'Previous messages are preserved.':'No empty-state assumption was made.'} <button type="button" className="font-bold underline" onClick={()=>void loadThreads()}>Try again</button></div>}
            {loadingThreads ? (
              <div className="p-8 flex flex-col items-center justify-center gap-3 text-center">
                <Loader2 size={24} className="animate-spin text-[#F4C430]" />
                <span className="text-xs text-[#737373] dark:text-[#A1A1AA] font-medium">Loading conversations...</span>
              </div>
            ) : filteredThreads.length === 0 && threadsFailed ? null : filteredThreads.length === 0 ? (
              <div className="p-8 flex flex-col items-center justify-center gap-2 text-center text-[#737373] dark:text-[#A1A1AA]">
                <MessageSquare size={32} className="text-[#D4D4D4] dark:text-zinc-600 stroke-[1.5]" />
                <p className="text-xs font-semibold text-[#111111] dark:text-[#F4F4F5]">{searchQuery.trim()?'No matching conversations':'No conversations yet'}</p>
                <p className="text-[11px] text-[#A3A3A3] dark:text-zinc-400 max-w-[200px]">
                  {role === 'student'
                    ? 'Start a direct chat with your teachers or administration.'
                    : role === 'teacher'
                    ? 'Start a direct chat with students or administration.'
                    : 'Start a direct chat with any student or teacher.'}
                </p>
                <button
                  onClick={() => {
                    setShowNewChatModal(true);
                    setNewChatSearch('');
                    setContactRoleFilter('all');
                    setModalError(null);
                  }}
                  className="mt-2 text-xs font-bold text-[#111111] bg-[#F4C430] hover:bg-[#e6b82a] px-3.5 py-1.5 rounded-xl transition-all shadow-2xs"
                >
                  Start a conversation
                </button>
              </div>
            ) : (
              (() => {
                const activeThreads = filteredThreads.filter((t) => !!t.latest_message);
                const emptyThreads = filteredThreads.filter((t) => !t.latest_message);

                const renderThreadButton = (thread: ChatThreadWithDetails, isEmptyThread: boolean) => {
                  const isSelected = thread.id === activeThreadId && !isSageActive;
                  const other = thread.other_participant;
                  const isAdmin = other?.role === 'admin';
                  const hasUnread = (thread.unread_count || 0) > 0;
                  const roleLabel = isAdmin
                    ? 'Admin'
                    : other?.role === 'teacher'
                    ? ((other as any)?.teacher_subjects?.[0] ? `${(other as any).teacher_subjects[0]} teacher` : 'Faculty Instructor')
                    : 'Student';

                  return (
                    <button
                      key={thread.id}
                      onClick={() => {
                        setIsSageActive(false);
                        setActiveThreadId(thread.id);
                        setMobileViewActiveThread(true);
                      }}
                      aria-pressed={isSelected}
                      className={`sch-chat-thread w-full text-left px-3.5 py-3 flex items-center gap-3 transition-colors border-b border-[#F0F2F5] dark:border-zinc-800/80 ${
                        isSelected
                          ? 'bg-[#F0F2F5] dark:bg-zinc-800 border-l-4 border-l-[#111111] dark:border-l-[#F4C430]'
                          : 'hover:bg-[#F5F6F6] dark:hover:bg-zinc-800/50 bg-transparent'
                      }`}
                    >
                      {/* Avatar with online dot */}
                      <div className="relative shrink-0">
                        <ProfileAvatar
                          avatarUrl={other?.avatar_url}
                          name={other?.full_name || 'User'}
                          role={other?.role || 'student'}
                          size="md"
                          showOnlineBadge={isContactOnline(other?.id, other)}
                        />
                      </div>

                      <div className="flex-1 min-w-0">
                        {/* Row 1: Name & Timestamp */}
                        <div className="flex items-center justify-between gap-1 mb-0.5">
                          <span
                            className="chat-contact-name text-[13.5px] sm:text-sm truncate font-bold text-[#111827] dark:text-[#F4F4F5]"
                            style={{ fontWeight: 700 }}
                          >
                            {other?.full_name || (isAdmin ? 'Scholario Support' : 'User')}
                          </span>
                          {!isEmptyThread && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              {mutedThreadIds.includes(thread.id) && (
                                <span title="Notifications muted">
                                  <BellOff size={13} className="text-[#8696A0] dark:text-zinc-400" />
                                </span>
                              )}
                              <span
                                className={`text-[11px] font-normal ${
                                  hasUnread ? 'text-[#25D366] dark:text-emerald-400 font-semibold' : 'text-[#8696A0] dark:text-zinc-400'
                                }`}
                              >
                                {formatThreadDate(thread.latest_message?.created_at)}
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Row 2: Short Role Label */}
                        <div className="text-[11px] text-neutral-500 dark:text-neutral-400 -mt-0.5 mb-1 truncate font-medium">
                          {roleLabel}
                        </div>

                        {/* Row 3: Message preview & unread badge */}
                        <div className="flex items-center justify-between gap-2">
                          <div
                            className={`text-[12px] truncate leading-tight flex items-center ${
                              hasUnread ? 'font-semibold text-[#111111] dark:text-[#F4F4F5]' : 'text-[#667781] dark:text-zinc-300'
                            }`}
                          >
                            {thread.latest_message ? (
                              <>
                                {thread.latest_message.sender_id === currentUserId && (
                                  <span className="inline-flex items-center mr-1 shrink-0">
                                    {thread.latest_message.read_at ? (
                                      <CheckCheck size={14} className="text-[#53BDEB] stroke-[2.2]" />
                                    ) : (
                                      <CheckCheck size={14} className="text-[#8696A0] dark:text-zinc-400 stroke-[1.8]" />
                                    )}
                                  </span>
                                )}
                                {thread.latest_message.message_type === 'voice' || thread.latest_message.audio_url ? (
                                  <span className="inline-flex items-center gap-1 text-[#D97706] dark:text-amber-400 font-medium truncate">
                                    <Volume2 size={12} className="shrink-0" />
                                    <span>Voice message ({formatAudioDuration(thread.latest_message.audio_duration_seconds || 0)})</span>
                                  </span>
                                ) : thread.latest_message.message_type === 'image' ? (
                                  <span className="inline-flex items-center gap-1 text-[#2563EB] dark:text-blue-400 font-medium truncate">
                                    <ImageIcon size={12} className="shrink-0" />
                                    <span>Photo {thread.latest_message.content && thread.latest_message.content !== 'Photo' ? `• ${thread.latest_message.content}` : ''}</span>
                                  </span>
                                ) : thread.latest_message.message_type === 'file' ? (
                                  <span className="inline-flex items-center gap-1 text-[#7C3AED] dark:text-purple-400 font-medium truncate">
                                    <FileText size={12} className="shrink-0" />
                                    <span>Document • {thread.latest_message.attachment_name || thread.latest_message.content || 'Attachment'}</span>
                                  </span>
                                ) : (
                                  <span className="truncate">{thread.latest_message.content}</span>
                                )}
                              </>
                            ) : (
                              <span className="italic text-[#8696A0] dark:text-zinc-400">No messages yet — tap to message</span>
                            )}
                          </div>
                          {hasUnread && (
                            <span className="min-w-[19px] h-[19px] px-1.5 flex items-center justify-center rounded-full bg-[#25D366] text-white text-[10px] font-bold shrink-0 shadow-2xs leading-none">
                              {thread.unread_count}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                };

                return (
                  <div>
                    {activeThreads.map((t) => renderThreadButton(t, false))}

                    {emptyThreads.length > 0 && (
                      <div>
                        <div className="px-3.5 py-1.5 text-[11px] font-bold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider bg-neutral-100 dark:bg-zinc-800/80 border-y border-neutral-200 dark:border-zinc-700/60">
                          Start a conversation
                        </div>
                        {emptyThreads.map((t) => renderThreadButton(t, true))}
                      </div>
                    )}
                  </div>
                );
              })()
            )}
            {/* Bottom spacer */}
            <div className="h-6 w-full shrink-0 pointer-events-none" aria-hidden="true" />
          </div>
        </div>

        {/* ── Right Column: Active Conversation Messages & Composer ── */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!isDragOver) setIsDragOver(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            setIsDragOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragOver(false);
            const droppedFile = e.dataTransfer.files?.[0];
            if (droppedFile) {
              openAttachmentPreview(droppedFile);
            }
          }}
          className={`relative flex-1 flex flex-col bg-[#EFEAE2] overflow-hidden ${
            !mobileViewActiveThread ? 'hidden md:flex' : 'flex'
          }`}
        >
          {/* Drag & Drop Visual Overlay */}
          {isDragOver && activeThread && (
            <div className="absolute inset-0 z-40 bg-[#111111]/85 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-white pointer-events-none animate-in fade-in duration-150">
              <div className="w-16 h-16 rounded-2xl bg-white/10 flex items-center justify-center mb-3">
                <Paperclip size={32} className="text-[#25D366]" />
              </div>
              <p className="text-base font-bold">Drop file to preview & send</p>
              <p className="text-xs text-white/70 mt-1">Image, PDF, or Word document (≤ 15MB)</p>
            </div>
          )}
          {isSageActive ? (
            <SageChatView
              role={role}
              embedded={true}
              onBack={() => {
                setMobileViewActiveThread(false);
                setIsSageActive(false);
              }}
            />
          ) : activeThread ? (
            <>
              {/* Apple-style Frosted Glass Floating Top Bar */}
              <div
                ref={topBarRef}
                id="chat-top-bar-container"
                className="absolute top-0 inset-x-0 z-20 flex flex-col"
              >
                {/* Active Conversation Top Bar */}
                <div
                  className="px-4 sm:px-5 py-2.5 sm:py-3 border-b border-black/[0.08] dark:border-zinc-800 flex items-center justify-between bg-white/70 dark:bg-zinc-900/85 backdrop-blur-[20px] shadow-[0_4px_20px_rgba(0,0,0,0.02)] shrink-0"
                  style={{
                    WebkitBackdropFilter: 'blur(20px)',
                    backdropFilter: 'blur(20px)',
                  }}
                >
                  <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                    {/* Mobile Back Button */}
                    <button
                      onClick={() => setMobileViewActiveThread(false)}
                      className="chat-icon-btn md:hidden p-1.5 -ml-1 rounded-lg hover:bg-black/5 dark:hover:bg-zinc-800 text-[#111111] dark:text-[#F4F4F5] shrink-0 outline-none select-none"
                      aria-label="Back to conversations"
                    >
                      <ArrowLeft size={20} />
                    </button>

                  <div
                    onClick={() => setShowContactInfoModal(true)}
                    className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 cursor-pointer hover:opacity-90 active:opacity-75 transition-opacity select-none"
                    title="Click to view contact info"
                  >
                    <ProfileAvatar
                      avatarUrl={activeThread.other_participant?.avatar_url}
                      name={activeThread.other_participant?.full_name || 'User'}
                      role={activeThread.other_participant?.role || 'student'}
                      size="md"
                      showOnlineBadge={isContactOnline(activeThread.other_participant?.id, activeThread.other_participant)}
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3
                          className="chat-header-name text-sm sm:text-base font-bold text-[#111827] dark:text-[#F4F4F5] truncate leading-tight"
                          style={{ fontWeight: 700 }}
                        >
                          {activeThread.other_participant?.full_name || 'Direct Conversation'}
                        </h3>
                        {isCurrentThreadMuted && (
                          <span title="Notifications muted">
                            <BellOff size={14} className="text-[#8696A0] dark:text-zinc-400 shrink-0" />
                          </span>
                        )}
                        {getRoleBadge(
                          activeThread.other_participant?.role || 'student',
                          activeThread.other_participant?.role === 'admin',
                          {
                            subjects: (activeThread.other_participant as any)?.teacher_subjects,
                            tag: (activeThread.other_participant as any)?.admin_tag,
                            stream: activeThread.other_participant?.stream_obj?.name || activeThread.other_participant?.stream || undefined,
                          },
                          true
                        )}
                      </div>
                      {(() => {
                        const status = getContactStatus(activeThread.other_participant);
                        if (status.isVisible) {
                          if (status.isOnline) {
                            return (
                              <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium leading-tight mt-0.5 animate-in fade-in duration-200">
                                online
                              </p>
                            );
                          } else if (status.statusText) {
                            return (
                              <p className="text-xs text-[#667781] dark:text-zinc-300 leading-tight mt-0.5 truncate">
                                {status.statusText}
                              </p>
                            );
                          }
                        }

                        return (
                          <p className="text-xs text-[#667781] dark:text-zinc-300 truncate leading-tight mt-0.5">
                            {activeThread.other_participant?.role === 'teacher'
                              ? ((activeThread.other_participant as any)?.teacher_display_title || 'Faculty Teacher • Academic Channel')
                              : activeThread.other_participant?.role === 'admin'
                              ? ((activeThread.other_participant as any)?.admin_tag || 'Institutional Support')
                              : (activeThread.other_participant?.class?.display_name || 'Student')}
                          </p>
                        );
                      })()}
                    </div>
                  </div>
                </div>

                {/* Right Header Actions: Video Call, Voice Call, 3-Dot Options */}
                <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => toast.info('Video calling with teachers & staff will be available in an upcoming update.')}
                      className="chat-icon-btn w-9 h-9 rounded-full flex items-center justify-center text-[#54656F] dark:text-zinc-300 hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-zinc-800 active:bg-black/10 dark:active:bg-zinc-700 outline-none select-none"
                      title="Video call"
                      aria-label="Video call"
                    >
                      <Video size={19} />
                    </button>

                    <button
                      type="button"
                      onClick={() => toast.info('Voice calling will be available in an upcoming update.')}
                      className="chat-icon-btn w-9 h-9 rounded-full flex items-center justify-center text-[#54656F] dark:text-zinc-300 hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-zinc-800 active:bg-black/10 dark:active:bg-zinc-700 outline-none select-none"
                      title="Voice call"
                      aria-label="Voice call"
                    >
                      <Phone size={18} />
                    </button>

                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setShowChatMenu((prev) => !prev)}
                        className="chat-icon-btn w-9 h-9 rounded-full flex items-center justify-center text-[#54656F] dark:text-zinc-300 hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-zinc-800 active:bg-black/10 dark:active:bg-zinc-700 outline-none select-none"
                        title="More options"
                        aria-label="More options"
                      >
                        <MoreVertical size={19} />
                      </button>

                      {showChatMenu && (
                        <>
                          <div
                            className="fixed inset-0 z-40"
                            onClick={() => setShowChatMenu(false)}
                          />

                          <div
                            className="absolute right-0 top-full mt-1.5 w-60 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-[24px] rounded-2xl shadow-[0_16px_40px_rgba(0,0,0,0.18)] dark:shadow-[0_16px_40px_rgba(0,0,0,0.5)] border border-black/[0.08] dark:border-zinc-800 py-2 z-50 text-xs text-[#111111] dark:text-[#F4F4F5] animate-in fade-in zoom-in-95 duration-150 divide-y divide-black/[0.06] dark:divide-zinc-800"
                            style={{
                              WebkitBackdropFilter: 'blur(24px)',
                              backdropFilter: 'blur(24px)',
                            }}
                          >
                            <div className="py-1">
                              {/* 1. View Contact */}
                              <button
                                type="button"
                                onClick={() => {
                                  setShowChatMenu(false);
                                  setShowContactInfoModal(true);
                                }}
                                className="w-full text-left px-4 py-2.5 hover:bg-black/5 dark:hover:bg-zinc-800 active:bg-black/10 active:opacity-75 flex items-center gap-3 transition-all group text-[13px] outline-none select-none"
                              >
                                <Info size={16} className="text-[#54656F] dark:text-zinc-400 group-hover:text-[#111111] dark:group-hover:text-white shrink-0" />
                                <span className="font-medium">View contact</span>
                              </button>

                              {/* 2. Search */}
                              <button
                                type="button"
                                onClick={() => {
                                  setShowChatMenu(false);
                                  setShowInChatSearch(true);
                                }}
                                className="w-full text-left px-4 py-2.5 hover:bg-black/5 dark:hover:bg-zinc-800 active:bg-black/10 active:opacity-75 flex items-center gap-3 transition-all group text-[13px] outline-none select-none"
                              >
                                <Search size={16} className="text-[#54656F] dark:text-zinc-400 group-hover:text-[#111111] dark:group-hover:text-white shrink-0" />
                                <span className="font-medium">Search</span>
                              </button>

                              {/* 3. Media, links, and docs */}
                              <button
                                type="button"
                                onClick={() => {
                                  setShowChatMenu(false);
                                  setShowMediaDocsModal(true);
                                }}
                                className="w-full text-left px-4 py-2.5 hover:bg-black/5 dark:hover:bg-zinc-800 active:bg-black/10 active:opacity-75 flex items-center gap-3 transition-all group text-[13px] outline-none select-none"
                              >
                                <ImageIcon size={16} className="text-[#54656F] dark:text-zinc-400 group-hover:text-[#111111] dark:group-hover:text-white shrink-0" />
                                <span className="font-medium">Media, links, and docs</span>
                              </button>

                              {/* 4. Mute notifications */}
                              <button
                                type="button"
                                onClick={() => {
                                  setShowChatMenu(false);
                                  toggleMuteCurrentThread();
                                }}
                                className="w-full text-left px-4 py-2.5 hover:bg-black/5 dark:hover:bg-zinc-800 active:bg-black/10 active:opacity-75 flex items-center gap-3 transition-all group text-[13px] outline-none select-none"
                              >
                                {isCurrentThreadMuted ? (
                                  <Bell size={16} className="text-[#54656F] dark:text-zinc-400 group-hover:text-[#111111] dark:group-hover:text-white shrink-0" />
                                ) : (
                                  <BellOff size={16} className="text-[#54656F] dark:text-zinc-400 group-hover:text-[#111111] dark:group-hover:text-white shrink-0" />
                                )}
                                <span className="font-medium">
                                  {isCurrentThreadMuted ? 'Unmute notifications' : 'Mute notifications'}
                                </span>
                              </button>
                            </div>

                            <div className="py-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setShowChatMenu(false);
                                  toast.info('Disappearing messages: Off (Academic compliance retained).');
                                }}
                                className="w-full text-left px-4 py-2.5 hover:bg-black/5 dark:hover:bg-zinc-800 active:bg-black/10 active:opacity-75 flex items-center gap-3 transition-all group text-[13px] outline-none select-none"
                              >
                                <Clock size={16} className="text-[#54656F] dark:text-zinc-400 group-hover:text-[#111111] dark:group-hover:text-white shrink-0" />
                                <span className="font-medium">Disappearing messages</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setShowChatMenu(false);
                                  setShowChatThemeModal(true);
                                }}
                                className="w-full text-left px-4 py-2.5 hover:bg-black/5 dark:hover:bg-zinc-800 active:bg-black/10 active:opacity-75 flex items-center justify-between gap-3 transition-all group text-[13px] outline-none select-none cursor-pointer"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <Palette size={16} className="text-[#54656F] dark:text-zinc-400 group-hover:text-[#111111] dark:group-hover:text-white shrink-0" />
                                  <span className="font-medium">Chat theme</span>
                                </div>
                                <span className="text-[11px] text-[#737373] dark:text-zinc-400 font-medium truncate max-w-[100px]">
                                  {activeChatTheme.name}
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setShowChatMenu(false);
                                  exportChatTranscript();
                                }}
                                className="w-full text-left px-4 py-2.5 hover:bg-black/5 dark:hover:bg-zinc-800 active:bg-black/10 active:opacity-75 flex items-center gap-3 transition-all group text-[13px] outline-none select-none"
                              >
                                <Download size={16} className="text-[#54656F] dark:text-zinc-400 group-hover:text-[#111111] dark:group-hover:text-white shrink-0" />
                                <span className="font-medium">Export chat</span>
                              </button>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* ── In-Chat Message Search Bar ── */}
                <AnimatedDisclosure open={showInChatSearch}>{() => (
<div
                    className="px-3 sm:px-4 py-2 bg-white/70 dark:bg-zinc-900/85 backdrop-blur-[20px] border-b border-black/[0.08] dark:border-zinc-800 flex items-center justify-between gap-2.5 animate-in slide-in-from-top-2 duration-150 shadow-[0_4px_16px_rgba(0,0,0,0.03)] shrink-0"
                    style={{
                      WebkitBackdropFilter: 'blur(20px)',
                      backdropFilter: 'blur(20px)',
                    }}
                  >
                    <div className="flex-1 flex items-center gap-2 bg-black/[0.04] dark:bg-zinc-800 rounded-xl px-3 py-1.5 border border-black/[0.08] dark:border-zinc-700 focus-within:border-[#25D366] focus-within:bg-white/80 dark:focus-within:bg-zinc-800 transition-all shadow-2xs backdrop-blur-md">
                      <Search size={16} className="text-[#8696A0] dark:text-zinc-400 shrink-0" />
                      <input
                        type="text"
                        autoFocus
                        value={inChatSearchQuery}
                        onChange={(e) => {
                          setInChatSearchQuery(e.target.value);
                          setCurrentSearchMatchIndex(0);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setShowInChatSearch(false);
                            setInChatSearchQuery('');
                          } else if (e.key === 'Enter') {
                            e.preventDefault();
                            handleNextSearchMatch();
                          }
                        }}
                        placeholder="Search messages in this chat..."
                        className="w-full text-xs sm:text-sm text-[#111111] dark:text-[#F4F4F5] placeholder:text-[#8696A0] dark:placeholder:text-zinc-500 bg-transparent outline-hidden"
                      />
                      {inChatSearchQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setInChatSearchQuery('');
                            setCurrentSearchMatchIndex(0);
                          }}
                          className="text-[#8696A0] dark:text-zinc-400 hover:text-[#111111] dark:hover:text-white active:opacity-60 p-0.5 outline-none select-none transition-opacity"
                        >
                          <span className="text-xs font-semibold">Clear</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0 text-xs text-[#54656F] dark:text-zinc-300">
                      {inChatSearchQuery.trim() ? (
                        <span className="text-[11px] font-medium mr-1 select-none whitespace-nowrap">
                          {inChatSearchMatches.length > 0
                            ? `${currentSearchMatchIndex + 1} of ${inChatSearchMatches.length}`
                            : 'No matches'}
                        </span>
                      ) : null}

                      <button
                        type="button"
                        disabled={inChatSearchMatches.length <= 1}
                        onClick={handlePrevSearchMatch}
                        className="chat-icon-btn w-7 h-7 rounded-lg hover:bg-black/5 dark:hover:bg-zinc-800 flex items-center justify-center disabled:opacity-30 disabled:hover:bg-transparent outline-none select-none"
                        title="Previous match"
                      >
                        <ChevronUp size={16} />
                      </button>

                      <button
                        type="button"
                        disabled={inChatSearchMatches.length <= 1}
                        onClick={handleNextSearchMatch}
                        className="chat-icon-btn w-7 h-7 rounded-lg hover:bg-black/5 dark:hover:bg-zinc-800 flex items-center justify-center disabled:opacity-30 disabled:hover:bg-transparent outline-none select-none"
                        title="Next match"
                      >
                        <ChevronDown size={16} />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowInChatSearch(false);
                          setInChatSearchQuery('');
                          setCurrentSearchMatchIndex(0);
                        }}
                        className="chat-icon-btn w-7 h-7 rounded-lg hover:bg-black/5 dark:hover:bg-zinc-800 flex items-center justify-center text-[#54656F] dark:text-zinc-400 hover:text-[#111111] dark:hover:text-white ml-0.5 outline-none select-none"
                        title="Close search"
                      >
                        <span className="sch-close-label">Close</span>
                      </button>
                    </div>
                  </div>
)}</AnimatedDisclosure>
              </div>

              {/* Messages Area with WhatsApp Doodle Wallpaper - spans behind top and bottom frosted bars */}
              <div
                className="absolute inset-0 overflow-hidden flex flex-col transition-colors duration-300"
                style={{ background: activeChatTheme.background }}
              >
                <ChatWallpaper theme={activeChatTheme} />
                <div
                  ref={messagesContainerRef}
                  onScroll={handleMessagesScroll}
                  className="relative z-1 flex-1 p-3 sm:p-4 md:p-6 overflow-y-auto"
                  style={{
                    paddingTop: `${topBarHeight + 12}px`,
                    paddingBottom: `${inputBarHeight + 16}px`,
                  }}
                >
                {/* Security & Permanent Notice */}
                <div className="flex justify-center my-2">
                  <div
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#FFEECD]/80 dark:bg-amber-950/60 backdrop-blur-[16px] border border-[#F4C430]/30 dark:border-amber-700/40 text-[11px] text-[#54656F] dark:text-amber-200 shadow-[0_2px_10px_rgba(0,0,0,0.04)] max-w-md text-center"
                    style={{
                      WebkitBackdropFilter: 'blur(16px)',
                      backdropFilter: 'blur(16px)',
                    }}
                  >
                    <Shield size={12} className="text-[#92700A] dark:text-[#F4C430] shrink-0" />
                    <span>Messages are end-to-end encrypted. No one outside of this chat can read them.</span>
                  </div>
                </div>

                {messagesFailed && <button onClick={()=>fetchActiveMessages(false)}>Messages unavailable. Retry</button>}
                {loadingMessages ? (
                  <div className="flex items-center justify-center h-48">
                    <Loader2 size={24} className="animate-spin text-[#F4C430]" />
                  </div>
                ) : messages.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-center text-neutral-600 dark:text-neutral-400 space-y-2">
                    <div className="w-12 h-12 rounded-2xl bg-amber-400/20 text-neutral-900 dark:text-amber-400 flex items-center justify-center">
                      <MessageSquare size={20} />
                    </div>
                    <p className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Send a message to your teacher</p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-sm">
                      Have questions about homework or need study guidance? Messages are delivered directly to {activeThread.other_participant?.full_name || 'your teacher'}.
                    </p>
                  </div>
                ) : (
                  messages.map((msg, index) => {
                    const isMe = msg.sender_id === currentUserId;
                    const isRead = !!msg.read_at;

                    const prevMsg = messages[index - 1];
                    const nextMsg = messages[index + 1];

                    // Show date divider if day changed
                    const showDateDivider =
                      !prevMsg ||
                      new Date(msg.created_at).toDateString() !==
                        new Date(prevMsg.created_at).toDateString();

                    // WhatsApp consecutive message grouping logic (within 5 minutes, same sender, same day)
                    const isPrevConsecutive =
                      !showDateDivider &&
                      !!prevMsg &&
                      prevMsg.sender_id === msg.sender_id &&
                      Math.abs(new Date(msg.created_at).getTime() - new Date(prevMsg.created_at).getTime()) < 5 * 60 * 1000;

                    const isNextSameDay =
                      !!nextMsg &&
                      new Date(nextMsg.created_at).toDateString() === new Date(msg.created_at).toDateString();

                    const isNextConsecutive =
                      isNextSameDay &&
                      !!nextMsg &&
                      nextMsg.sender_id === msg.sender_id &&
                      Math.abs(new Date(nextMsg.created_at).getTime() - new Date(msg.created_at).getTime()) < 5 * 60 * 1000;

                    // Last in group gets the bubble tail pointing to sender!
                    const isLastInGroup = !isNextConsecutive;
                    const isFirstInGroup = !isPrevConsecutive;
                    const hasTail = isLastInGroup;

                    // Dynamic spacing: reduced spacing for consecutive messages
                    const topMarginClass = showDateDivider ? 'mt-3' : isFirstInGroup ? 'mt-2.5' : 'mt-0.5';

                    return (
                      <React.Fragment key={msg.id}>
                        {showDateDivider && (
                          <div className="flex items-center justify-center my-3">
                            <span
                              className="text-[11px] font-medium text-[#54656F] dark:text-zinc-200 bg-white/75 dark:bg-zinc-800/85 backdrop-blur-[16px] px-3.5 py-1 rounded-lg shadow-[0_2px_8px_rgba(0,0,0,0.06)] border border-black/[0.06] dark:border-zinc-700"
                              style={{
                                WebkitBackdropFilter: 'blur(16px)',
                                backdropFilter: 'blur(16px)',
                              }}
                            >
                              {new Date(msg.created_at).toLocaleDateString([], {
                                weekday: 'short',
                                month: 'short',
                                day: 'numeric',
                              })}
                            </span>
                          </div>
                        )}

                        <div
                          className={`group relative flex items-end gap-1.5 sm:gap-2 ${topMarginClass} ${
                            isMe ? 'justify-end' : 'justify-start'
                          }`}
                        >
                          {/* Received sender avatar: only shown on the last bubble of a consecutive group */}
                          {!isMe && (
                            <div className="w-7 sm:w-8 shrink-0 flex justify-center mb-0.5">
                              {isLastInGroup ? (
                                <ProfileAvatar
                                  avatarUrl={activeThread.other_participant?.avatar_url}
                                  name={activeThread.other_participant?.full_name || 'User'}
                                  role={activeThread.other_participant?.role || 'student'}
                                  size="sm"
                                  className="shrink-0"
                                />
                              ) : (
                                <div className="w-7 sm:w-8" aria-hidden="true" />
                              )}
                            </div>
                          )}

                          {/* Desktop quick-delete hover trigger for sender's messages */}
                          {isMe && (
                            <div className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center self-center shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteMenuClick(msg);
                                }}
                                className="p-1.5 text-[#A3A3A3] dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors cursor-pointer"
                                title="Delete message"
                                aria-label="Delete message"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}

                          <div
                            id={`chat-msg-${msg.id}`}
                            className={`relative max-w-[85%] sm:max-w-[75%] md:max-w-[70%] min-w-0 flex flex-col transition-all ${
                              inChatSearchMatches[currentSearchMatchIndex] === msg.id
                                ? 'ring-3 ring-[#25D366] ring-offset-2 rounded-[12px] scale-[1.01]'
                                : inChatSearchMatches.includes(msg.id)
                                ? 'ring-2 ring-[#53BDEB] rounded-[12px]'
                                : ''
                            } ${
                              isMe ? 'items-end cursor-pointer' : 'items-start'
                            }`}
                            style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}
                            onTouchStart={(e) => handleTouchStart(e, msg)}
                            onTouchMove={handleTouchMove}
                            onTouchEnd={handleTouchEnd}
                            onTouchCancel={handleTouchEnd}
                            onMouseDown={(e) => handleMouseDown(e, msg)}
                            onMouseUp={handleMouseUp}
                            onMouseLeave={handleMouseUp}
                            onContextMenu={(e) => handleContextMenu(e, msg)}
                            onClickCapture={(e) => {
                              if (
                                isLongPressActiveRef.current ||
                                (longPressOpenedAtRef.current > 0 && Date.now() - longPressOpenedAtRef.current < 450)
                              ) {
                                e.preventDefault();
                                e.stopPropagation();
                              }
                            }}
                          >
                            {msg.message_type === 'voice' || msg.audio_url ? (
                              <VoiceMessageBubble
                                messageId={msg.id}
                                audioUrl={msg.audio_url || ''}
                                durationSeconds={msg.audio_duration_seconds}
                                createdAt={msg.created_at}
                                readAt={msg.read_at}
                                isMe={isMe}
                                hasTail={hasTail}
                                theme={activeChatTheme}
                              />
                            ) : msg.message_type === 'image' && msg.attachment_key ? (
                              <ChatImageBubble
                                messageId={msg.id}
                                attachmentKey={msg.attachment_key}
                                attachmentName={msg.attachment_name}
                                attachmentSize={msg.attachment_size}
                                content={msg.content}
                                createdAt={msg.created_at}
                                readAt={msg.read_at}
                                isMe={isMe}
                                hasTail={hasTail}
                                senderName={isMe ? 'You' : (activeThread?.other_participant?.full_name || 'Contact')}
                                onReply={handleReplyFromViewer}
                                theme={activeChatTheme}
                                authToken={session?.access_token}
                                onSelectImage={(img) => {
                                  setActionMenuMessage(null);
                                  setActionMenuCoords(null);
                                  setDeleteConfirmMessage(null);
                                  setShowMediaDocsModal(false);
                                  setShowContactInfoModal(false);
                                  setShowChatThemeModal(false);
                                  setActiveViewerImage(img);
                                }}
                              />
                            ) : msg.message_type === 'file' && msg.attachment_key ? (
                              <ChatFileBubble
                                messageId={msg.id}
                                attachmentKey={msg.attachment_key}
                                attachmentName={msg.attachment_name}
                                attachmentSize={msg.attachment_size}
                                mimeType={msg.mime_type}
                                content={msg.content}
                                createdAt={msg.created_at}
                                readAt={msg.read_at}
                                isMe={isMe}
                                hasTail={hasTail}
                                theme={activeChatTheme}
                              />
                            ) : (
                              /* Flat Text Bubble */
                              <div
                                className={`relative w-fit max-w-full rounded-[8px] px-2.5 sm:px-3 py-1 sm:py-1.5 overflow-visible select-none md:select-text ${
                                  hasTail ? (isMe ? 'rounded-br-[0px]' : 'rounded-bl-[0px]') : ''
                                } ${
                                  role === 'student'
                                    ? isMe
                                      ? 'bg-amber-300 dark:bg-amber-400 text-neutral-900 shadow-xs'
                                      : 'bg-neutral-100 dark:bg-zinc-800 text-neutral-900 dark:text-neutral-100 shadow-xs'
                                    : ''
                                }`}
                                style={
                                  role === 'student'
                                    ? undefined
                                    : {
                                        backgroundColor: isMe ? activeChatTheme.sentBubbleBg : activeChatTheme.receivedBubbleBg,
                                        color: isMe ? activeChatTheme.sentBubbleText : activeChatTheme.receivedBubbleText,
                                        boxShadow: '0 1px 0.5px rgba(11, 20, 26, 0.13)',
                                      }
                                }
                              >
                                <div className="flex flex-wrap items-end justify-between gap-x-2.5 gap-y-0.5">
                                  <p
                                    className={`text-[14px] sm:text-[14.5px] whitespace-pre-wrap leading-[19px] break-words [word-break:normal] ${
                                      isMe ? 'select-none md:select-text' : 'select-text'
                                    }`}
                                  >
                                    {inChatSearchQuery.trim() && msg.content ? (
                                      (() => {
                                        const q = inChatSearchQuery.trim();
                                        const regex = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
                                        const parts = msg.content.split(regex);
                                        return parts.map((part, i) =>
                                          part.toLowerCase() === q.toLowerCase() ? (
                                            <mark
                                              key={i}
                                              className="bg-[#FFEB3B] text-black font-semibold px-0.5 rounded-[2px]"
                                            >
                                              {part}
                                            </mark>
                                          ) : (
                                            part
                                          )
                                        );
                                      })()
                                    ) : (
                                      msg.content
                                    )}
                                  </p>

                                  <div
                                    className="ml-auto shrink-0 flex items-center gap-1 text-[11px] leading-none mb-0.5 select-none"
                                    style={{
                                      color: isMe ? activeChatTheme.sentMetaText : activeChatTheme.receivedMetaText,
                                    }}
                                  >
                                    <span className="whitespace-nowrap">{formatMessageTime(msg.created_at)}</span>
                                    {isMe && (
                                      <span title={isRead ? 'Read' : 'Delivered'}>
                                        {isRead ? (
                                          <CheckCheck size={15} className="text-[#53BDEB] stroke-[2.2]" />
                                        ) : (
                                          <CheckCheck
                                            size={15}
                                            className="stroke-[1.8]"
                                            style={{ color: activeChatTheme.sentMetaText }}
                                          />
                                        )}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {/* Tail */}
                                {hasTail && (
                                  <ChatBubbleTail
                                    isMe={isMe}
                                    fillColor={isMe ? activeChatTheme.sentBubbleBg : activeChatTheme.receivedBubbleBg}
                                  />
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Apple-style Frosted Glass Translucent Message Input Bar */}
              <div
                ref={inputBarRef}
                id="chat-input-bar-container"
                className="absolute bottom-0 inset-x-0 z-20 p-2.5 sm:p-3 md:p-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white/60 backdrop-blur-[20px] border-t border-black/[0.08] shadow-[0_-4px_20px_rgba(0,0,0,0.03)] space-y-2"
                style={{
                  WebkitBackdropFilter: 'blur(20px)',
                  backdropFilter: 'blur(20px)',
                }}
              >
                {sendError && (
                  <div className="p-2.5 bg-rose-50/90 backdrop-blur-md border border-rose-200 rounded-xl text-xs text-rose-700 flex items-start gap-2 animate-in fade-in duration-200">
                    <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600" />
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold text-rose-900">Failed to send: </span>
                      <span className="text-rose-700">{sendError}</span>
                    </div>
                    <button
                      onClick={() => setSendError(null)}
                      className="text-rose-500 hover:text-rose-800 text-xs font-bold"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {/* Full WhatsApp Categorized Emoji Keyboard */}
                <AnimatedDisclosure open={showEmojiPicker}>{() => (
<div className="w-full mb-1 rounded-xl overflow-hidden border border-[#E9EDEF] shadow-md animate-in fade-in slide-in-from-bottom-2 duration-150">
                    <WhatsAppEmojiPicker
                      onSelectEmoji={handleInsertEmoji}
                      onClose={() => setShowEmojiPicker(false)}
                      onBackspace={handleEmojiBackspace}
                    />
                  </div>
)}</AnimatedDisclosure>

                <div className="flex items-end gap-2 w-full">
                  {isVoiceRecording ? (
                    <VoiceRecorderBar
                      threadId={activeThread.id}
                      onSendVoice={handleSendVoice}
                      onCancelRecording={() => {
                        setIsVoiceRecording(false);
                        setVoiceInitialPointer(null);
                      }}
                      onFinishRecording={() => {
                        setIsVoiceRecording(false);
                        setVoiceInitialPointer(null);
                      }}
                      disabled={sending || isUploadingAttachment}
                      initialPointer={voiceInitialPointer}
                    />
                  ) : (
                    <>
                      <form
                        onSubmit={handleSendMessage}
                        className="flex-1 flex items-end gap-1 sm:gap-1.5 bg-white/90 dark:bg-zinc-800/90 backdrop-blur-md px-2 py-1 sm:py-1.5 rounded-[24px] border border-black/[0.08] dark:border-zinc-700 focus-within:border-black/20 dark:focus-within:border-zinc-500 focus-within:bg-white dark:focus-within:bg-zinc-800 transition-all shadow-2xs min-w-0"
                      >
                        {/* Hidden Native File Picker Inputs */}
                        <input
                          ref={fileInputRef}
                          type="file"
                          id="chat-attachment-input"
                          accept="image/*,application/pdf,.doc,.docx"
                          onChange={handleFileSelected}
                          className="hidden"
                          disabled={sending || isUploadingAttachment}
                        />
                        <input
                          ref={cameraInputRef}
                          type="file"
                          id="chat-camera-input"
                          accept="image/*"
                          capture="environment"
                          onChange={handleFileSelected}
                          className="hidden"
                          disabled={sending || isUploadingAttachment}
                        />

                        {/* Emoji Button on far left of input field */}
                        <button
                          type="button"
                          id="btn-chat-emoji"
                          onClick={() => setShowEmojiPicker((prev) => !prev)}
                          disabled={sending || isUploadingAttachment}
                          className={`chat-icon-btn w-9 h-9 rounded-full flex items-center justify-center shrink-0 hover:bg-black/5 dark:hover:bg-zinc-700 active:bg-black/10 mb-0.5 cursor-pointer outline-none select-none ${
                            showEmojiPicker ? 'text-[#00A884]' : 'text-[#54656F] dark:text-zinc-400 hover:text-[#111111] dark:hover:text-white'
                          }`}
                          title={showEmojiPicker ? 'Close emoji keyboard' : 'Insert emoji'}
                          aria-label="Insert emoji"
                        >
                          <Smile size={21} />
                        </button>

                        {/* If uploading attachment: show progress bar inside input */}
                        {isUploadingAttachment ? (
                          <div className="flex-1 flex items-center gap-2 px-2 py-1.5 min-h-[38px]">
                            <div className="w-7 h-7 rounded-xl bg-[#F4C430]/20 flex items-center justify-center text-[#B8860B] dark:text-[#F4C430] shrink-0">
                              <Loader2 size={15} className="animate-spin" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between text-[11px] font-medium mb-1">
                                <span className="truncate text-[#111111] dark:text-zinc-100 font-semibold">{uploadingFilename}</span>
                                <span className="text-[#737373] dark:text-zinc-400 font-mono text-[10px] ml-2 shrink-0">{uploadProgress}%</span>
                              </div>
                              <div className="w-full h-1.5 bg-[#E5E5E5] dark:bg-zinc-700 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#F4C430] transition-all duration-150 rounded-full"
                                  style={{ width: `${uploadProgress}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        ) : (
                          <textarea
                            ref={textareaRef}
                            rows={1}
                            value={inputContent}
                            onChange={(e) => setInputContent(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                handleSendMessage();
                              }
                            }}
                            onPaste={(e) => {
                              const items = e.clipboardData?.items;
                              if (items) {
                                for (let i = 0; i < items.length; i++) {
                                  if (items[i].type.startsWith('image/')) {
                                    const file = items[i].getAsFile();
                                    if (file) {
                                      e.preventDefault();
                                      openAttachmentPreview(file);
                                      return;
                                    }
                                  }
                                }
                              }
                            }}
                            placeholder={`Message ${activeThread.other_participant?.full_name || ''}...`}
                            className="flex-1 max-h-32 min-h-[38px] py-2 px-1 bg-transparent text-xs md:text-sm text-[#111111] dark:text-[#F4F4F5] placeholder:text-[#8696A0] dark:placeholder:text-zinc-400 resize-none outline-hidden"
                          />
                        )}

                        {/* Attachment Button (Paperclip) */}
                        <button
                          type="button"
                          id="btn-chat-attach"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={sending || isUploadingAttachment}
                          className="chat-icon-btn w-9 h-9 rounded-full text-[#54656F] dark:text-zinc-400 hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-zinc-700 active:bg-black/10 flex items-center justify-center shrink-0 disabled:opacity-40 disabled:cursor-not-allowed mb-0.5 outline-none select-none"
                          title="Attach document or file (≤ 15MB)"
                          aria-label="Attach file"
                        >
                          <Paperclip size={19} />
                        </button>

                        {/* Camera Button for Quick Photo Capture */}
                        <button
                          type="button"
                          id="btn-chat-camera"
                          onClick={() => cameraInputRef.current?.click()}
                          disabled={sending || isUploadingAttachment}
                          className="chat-icon-btn w-9 h-9 rounded-full text-[#54656F] dark:text-zinc-400 hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-zinc-700 active:bg-black/10 flex items-center justify-center shrink-0 disabled:opacity-40 disabled:cursor-not-allowed mb-0.5 outline-none select-none"
                          title="Take or upload photo"
                          aria-label="Camera"
                        >
                          <Camera size={19} />
                        </button>
                      </form>

                      {/* Distinct WhatsApp Green Circular Mic / Send Button */}
                      {inputContent.trim() ? (
                        <button
                          type="button"
                          id="btn-chat-send"
                          onClick={() => handleSendMessage()}
                          disabled={sending || isUploadingAttachment}
                          className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#25D366] hover:bg-[#20bd5a] text-white flex items-center justify-center shrink-0 disabled:opacity-40 disabled:cursor-not-allowed transition-transform active:scale-95 active:opacity-90 shadow-md outline-none select-none"
                          title="Send message"
                          aria-label="Send message"
                        >
                          {sending ? (
                            <Loader2 size={18} className="animate-spin" />
                          ) : (
                            <Send size={18} className="text-white ml-0.5" />
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          id="btn-chat-voice-mic"
                          onPointerDown={(e) => {
                            setVoiceInitialPointer({ x: e.clientX, y: e.clientY });
                            setIsVoiceRecording(true);
                          }}
                          onClick={() => {
                            if (!isVoiceRecording) {
                              setIsVoiceRecording(true);
                            }
                          }}
                          disabled={sending || isUploadingAttachment}
                          className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#25D366] hover:bg-[#20bd5a] text-white flex items-center justify-center shrink-0 transition-transform shadow-md active:scale-95 active:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer select-none outline-none"
                          title="Record voice message (Hold & slide up to lock, slide left to cancel)"
                          aria-label="Record voice message"
                        >
                          <Mic size={20} className="text-white" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[#737373] dark:text-[#A1A1AA]">
              <div className="w-14 h-14 rounded-3xl bg-[#F5F5F5] dark:bg-zinc-800 flex items-center justify-center text-[#A3A3A3] dark:text-zinc-500 mb-3">
                <MessageSquare size={28} />
              </div>
              <h3 className="text-base font-bold text-[#111111] dark:text-[#F4F4F5]">Select a conversation</h3>
              <p className="text-xs text-[#A3A3A3] dark:text-zinc-400 max-w-sm mt-1">
                Choose a thread from the list on the left to view messages and reply in real time.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* ── New Chat Modal (Multi-role contact picker) ── */}
      {showNewChatModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div
            className="bg-white/95 dark:bg-[#18181B] backdrop-blur-[24px] rounded-3xl max-w-md w-full p-6 shadow-2xl border border-black/[0.08] dark:border-zinc-800 space-y-4 animate-in fade-in zoom-in-95 duration-150"
            style={{
              WebkitBackdropFilter: 'blur(24px)',
              backdropFilter: 'blur(24px)',
            }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#F4C430]/20 text-[#111111] dark:text-[#F4C430] flex items-center justify-center font-bold">
                  <UserPlus size={17} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#111111] dark:text-[#F4F4F5]">{onStartNewChatTitle}</h3>
                  <p className="text-xs text-[#737373] dark:text-[#A1A1AA]">
                    {role === 'student'
                      ? 'Choose a teacher or admin to open a 1-on-1 direct thread'
                      : role === 'teacher'
                      ? 'Choose a student or administrator to start a 1-on-1 thread'
                      : 'Choose a teacher or student to open a 1-on-1 thread'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setShowNewChatModal(false);
                  setModalError(null);
                }}
                className="text-[#737373] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white text-sm font-bold p-1.5 rounded-lg hover:bg-[#F5F5F5] dark:hover:bg-zinc-800 transition-colors"
              >
                Close
              </button>
            </div>

            {contactsFailed&&<div role="alert" className="mx-3 my-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Contact directory unavailable. <button type="button" className="font-bold underline" onClick={()=>setContactsReload(n=>n+1)}>Try again</button></div>}
              {modalError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-700 flex items-start gap-2.5 animate-in fade-in duration-200">
                <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600" />
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-rose-900">Unable to start conversation</p>
                  <p className="text-[11px] text-rose-700 mt-0.5 break-words">{modalError}</p>
                </div>
              </div>
            )}

            {/* Category Filter Tabs */}
            <div className="flex items-center gap-1.5 p-1 bg-[#F5F5F5] dark:bg-zinc-800/80 rounded-xl text-xs">
              <button
                type="button"
                onClick={() => setContactRoleFilter('all')}
                className={`flex-1 py-1.5 px-2 rounded-lg font-bold transition-all text-center ${
                  contactRoleFilter === 'all'
                    ? 'bg-white dark:bg-zinc-700 text-[#111111] dark:text-white shadow-2xs'
                    : 'text-[#737373] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white'
                }`}
              >
                All ({contactsFailed||loadingModalContacts?'—':contactCounts.all})
              </button>

              {role === 'admin' && (
                <>
                  <button
                    type="button"
                    onClick={() => setContactRoleFilter('teacher')}
                    className={`flex-1 py-1.5 px-2 rounded-lg font-bold transition-all text-center ${
                      contactRoleFilter === 'teacher'
                        ? 'bg-white dark:bg-zinc-700 text-[#111111] dark:text-white shadow-2xs'
                        : 'text-[#737373] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white'
                    }`}
                  >
                    Teachers ({contactsFailed||loadingModalContacts?'—':contactCounts.teacher})
                  </button>
                  <button
                    type="button"
                    onClick={() => setContactRoleFilter('student')}
                    className={`flex-1 py-1.5 px-2 rounded-lg font-bold transition-all text-center ${
                      contactRoleFilter === 'student'
                        ? 'bg-white dark:bg-zinc-700 text-[#111111] dark:text-white shadow-2xs'
                        : 'text-[#737373] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white'
                    }`}
                  >
                    Students ({contactsFailed||loadingModalContacts?'—':contactCounts.student})
                  </button>
                </>
              )}

              {role === 'teacher' && (
                <>
                  <button
                    type="button"
                    onClick={() => setContactRoleFilter('student')}
                    className={`flex-1 py-1.5 px-2 rounded-lg font-bold transition-all text-center ${
                      contactRoleFilter === 'student'
                        ? 'bg-white dark:bg-zinc-700 text-[#111111] dark:text-white shadow-2xs'
                        : 'text-[#737373] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white'
                    }`}
                  >
                    Students ({contactsFailed||loadingModalContacts?'—':contactCounts.student})
                  </button>
                  <button
                    type="button"
                    onClick={() => setContactRoleFilter('admin')}
                    className={`flex-1 py-1.5 px-2 rounded-lg font-bold transition-all text-center ${
                      contactRoleFilter === 'admin'
                        ? 'bg-white dark:bg-zinc-700 text-[#111111] dark:text-white shadow-2xs'
                        : 'text-[#737373] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white'
                    }`}
                  >
                    Admin ({contactsFailed||loadingModalContacts?'—':contactCounts.admin})
                  </button>
                </>
              )}

              {role === 'student' && (
                <>
                  <button
                    type="button"
                    onClick={() => setContactRoleFilter('teacher')}
                    className={`flex-1 py-1.5 px-2 rounded-lg font-bold transition-all text-center ${
                      contactRoleFilter === 'teacher'
                        ? 'bg-white dark:bg-zinc-700 text-[#111111] dark:text-white shadow-2xs'
                        : 'text-[#737373] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white'
                    }`}
                  >
                    Teachers ({contactsFailed||loadingModalContacts?'—':contactCounts.teacher})
                  </button>
                  {contactCounts.student > 0 && (
                    <button
                      type="button"
                      onClick={() => setContactRoleFilter('student')}
                      className={`flex-1 py-1.5 px-2 rounded-lg font-bold transition-all text-center ${
                        contactRoleFilter === 'student'
                          ? 'bg-white dark:bg-zinc-700 text-[#111111] dark:text-white shadow-2xs'
                          : 'text-[#737373] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white'
                      }`}
                    >
                      Classmates ({contactsFailed||loadingModalContacts?'—':contactCounts.student})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setContactRoleFilter('admin')}
                    className={`flex-1 py-1.5 px-2 rounded-lg font-bold transition-all text-center ${
                      contactRoleFilter === 'admin'
                        ? 'bg-white dark:bg-zinc-700 text-[#111111] dark:text-white shadow-2xs'
                        : 'text-[#737373] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white'
                    }`}
                  >
                    Admin ({contactsFailed||loadingModalContacts?'—':contactCounts.admin})
                  </button>
                </>
              )}
            </div>

            {/* Search Box */}
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#A3A3A3] dark:text-zinc-400" />
              <input
                type="text"
                value={newChatSearch}
                onChange={(e) => setNewChatSearch(e.target.value)}
                placeholder="Search by name, subject, or grade..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-[#F5F5F5] dark:bg-zinc-800 border border-transparent focus:border-[#111111] dark:focus:border-zinc-500 focus:bg-white dark:focus:bg-zinc-800 transition-all outline-hidden text-[#111111] dark:text-[#F4F4F5] placeholder:text-[#A3A3A3] dark:placeholder:text-zinc-500"
              />
            </div>

            {/* Contacts List */}
            <div className="max-h-64 overflow-y-auto divide-y divide-[#F0F0F0] dark:divide-zinc-800 -mx-2 px-2">
              {loadingModalContacts ? (
                <div className="p-6 flex flex-col items-center justify-center gap-2 text-center text-xs text-[#737373] dark:text-[#A1A1AA]">
                  <Loader2 size={20} className="animate-spin text-[#F4C430]" />
                  <span>Loading contacts...</span>
                </div>
              ) : contactsFailed ? null : filteredModalContacts.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#737373] dark:text-[#A1A1AA]">
                  {role === 'student' && contactRoleFilter === 'teacher' ? (
                    <div className="space-y-1.5 max-w-xs mx-auto">
                      <p className="font-semibold text-[#111111] dark:text-white">No reachable assigned teacher</p>
                      <p className="text-[11px] leading-relaxed">
                        No linked teacher contact is available for your current courses. You can contact academy administration for assistance.
                      </p>
                    </div>
                  ) : (
                    'No matching contacts found.'
                  )}
                </div>
              ) : (
                filteredModalContacts.map((contact) => {
                  const isStarting = startingChatWithId === contact.id;
                  const isAnyStarting = Boolean(startingChatWithId);

                  const contactDisplayName =
                    (contact.full_name && contact.full_name.trim()) ||
                    (contact as any).name ||
                    (contact as any).display_name ||
                    (contact.role === 'admin'
                      ? ((contact as any).admin_tag || 'Scholario Administration')
                      : contact.role === 'teacher'
                      ? ((contact as any).teacher_display_title || 'Faculty Instructor')
                      : 'Student');

                  const contactSubtitle =
                    contact.role === 'admin'
                      ? ((contact as any).admin_tag || 'Administration Support')
                      : contact.role === 'teacher'
                      ? ((contact as any).teacher_display_title || ((contact as any).teacher_subjects?.length ? `${(contact as any).teacher_subjects.join(', ')} Instructor` : 'Course Instructor'))
                      : (contact.class?.display_name || contact.stream || 'Student');

                  return (
                    <button
                      key={contact.id}
                      disabled={isAnyStarting}
                      onClick={() => handleSelectContactToChat(contact)}
                      className="w-full text-left p-2.5 rounded-xl hover:bg-[#F5F5F5] dark:hover:bg-zinc-800/80 flex items-center justify-between gap-3 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <ProfileAvatar
                          avatarUrl={contact.avatar_url}
                          name={contactDisplayName}
                          role={contact.role}
                          size="sm"
                          showOnlineBadge={isContactOnline(contact.id, contact)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className="modal-contact-name text-xs sm:text-sm font-bold text-[#111827] dark:text-[#F4F4F5] truncate max-w-[210px] leading-snug"
                              style={{ fontWeight: 700 }}
                            >
                              {contactDisplayName}
                            </span>
                            {getRoleBadge(contact.role, contact.role === 'admin', {
                              subjects: (contact as any).teacher_subjects,
                              tag: (contact as any).admin_tag,
                              stream: contact.stream_obj?.name || contact.stream || undefined,
                            })}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            {isContactOnline(contact.id, contact) && (
                              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400 font-bold shrink-0">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                Online
                              </span>
                            )}
                            <p className="text-[10px] text-[#737373] dark:text-[#A1A1AA] truncate font-medium">
                              {contactSubtitle}
                            </p>
                          </div>
                        </div>
                      </div>
                      <span className="text-[11px] font-bold text-[#111111] bg-[#F4C430] hover:bg-[#e6b82a] px-3 py-1 rounded-lg shrink-0 flex items-center gap-1.5 shadow-2xs">
                        {isStarting ? (
                          <>
                            <Loader2 size={12} className="animate-spin text-[#111111]" />
                            <span>Opening...</span>
                          </>
                        ) : (
                          'Chat'
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="pt-2 border-t border-[#E5E5E5] dark:border-zinc-800 flex justify-end">
              <button
                disabled={Boolean(startingChatWithId)}
                onClick={() => {
                  setShowNewChatModal(false);
                  setModalError(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold text-[#737373] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white hover:bg-[#F5F5F5] dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Contextual Long-Press / Right-Click Action Menu */}
      {actionMenuMessage && (
        <div
          className="fixed inset-0 z-50 select-none bg-black/15 backdrop-blur-2xs transition-opacity animate-in fade-in duration-150"
          onClick={(e) => {
            // Guard: Ignore if clicked within 350ms of opening (gesture release)
            if (Date.now() - (longPressOpenedAtRef.current || 0) < 350) {
              e.stopPropagation();
              return;
            }
            if (e.target === e.currentTarget) {
              setActionMenuMessage(null);
              setActionMenuCoords(null);
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <div
            data-action-menu-popup="true"
            className="fixed bg-white/90 dark:bg-zinc-900/95 backdrop-blur-[24px] rounded-2xl shadow-[0_16px_40px_rgba(0,0,0,0.18)] dark:shadow-[0_16px_40px_rgba(0,0,0,0.5)] border border-black/[0.08] dark:border-zinc-800 p-1.5 z-50 min-w-[170px] animate-in fade-in zoom-in-95 duration-150 space-y-1"
            style={{
              top: Math.min(
                Math.max(16, (actionMenuCoords?.y || 200) - 60),
                typeof window !== 'undefined' ? window.innerHeight - 130 : 300
              ),
              left: Math.min(
                Math.max(16, (actionMenuCoords?.x || 200) - 85),
                typeof window !== 'undefined' ? window.innerWidth - 190 : 200
              ),
              WebkitBackdropFilter: 'blur(24px)',
              backdropFilter: 'blur(24px)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleDeleteMenuClick(actionMenuMessage);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50/80 dark:hover:bg-red-950/40 rounded-xl transition-colors text-left cursor-pointer"
            >
              <Trash2 size={15} className="shrink-0 text-red-600 dark:text-red-400" />
              <span>Delete message</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActionMenuMessage(null);
                setActionMenuCoords(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-[#737373] dark:text-zinc-400 hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-zinc-800/80 rounded-xl transition-colors text-left cursor-pointer border-t border-black/[0.06] dark:border-zinc-800 pt-1.5"
            >
              
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}

      {/* Delete Message Confirmation Dialog (Zero Trace) */}
      {deleteConfirmMessage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={() => {
            if (!isDeletingMessage) setDeleteConfirmMessage(null);
          }}
        >
          <div
            className="w-full max-w-sm bg-white/90 dark:bg-zinc-900/95 backdrop-blur-[24px] rounded-3xl p-5 shadow-2xl border border-black/[0.08] dark:border-zinc-800 space-y-4 animate-in zoom-in-95 duration-150"
            style={{
              WebkitBackdropFilter: 'blur(24px)',
              backdropFilter: 'blur(24px)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                <Trash2 size={20} />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#111111] dark:text-[#F4F4F5]">Delete message?</h3>
                <p className="text-xs text-[#737373] dark:text-[#A1A1AA]">
                  Permanently remove for everyone
                </p>
              </div>
            </div>

            <p className="text-xs text-[#525252] dark:text-zinc-300 leading-relaxed">
              This message will be completely removed for both you and the recipient. There will be zero trace or placeholder left behind.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#F0F0F0] dark:border-zinc-800">
              <button
                type="button"
                disabled={isDeletingMessage}
                onClick={() => setDeleteConfirmMessage(null)}
                className="px-4 py-2 text-xs font-semibold text-[#525252] dark:text-zinc-300 hover:text-[#111111] dark:hover:text-white hover:bg-[#F5F5F5] dark:hover:bg-zinc-800 rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingMessage}
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl transition-colors flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {isDeletingMessage ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 size={14} />
                    <span>Delete</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── WhatsApp Contact Info Modal ── */}
      {activeThread && (
        <ContactInfoModal
          isOpen={showContactInfoModal}
          onClose={() => setShowContactInfoModal(false)}
          contact={activeThread.other_participant}
          isOnline={getContactStatus(activeThread.other_participant).isOnline}
          statusText={getContactStatus(activeThread.other_participant).statusText}
          isMuted={isCurrentThreadMuted}
          onToggleMute={toggleMuteCurrentThread}
          onOpenSearch={() => {
            setShowContactInfoModal(false);
            setShowInChatSearch(true);
          }}
          onOpenMedia={() => {
            setShowContactInfoModal(false);
            setShowMediaDocsModal(true);
          }}
          mediaCount={messages.filter(m => m.attachment_key || m.audio_url || m.message_type === 'image' || m.message_type === 'file' || m.message_type === 'voice').length}
        />
      )}

      {/* ── WhatsApp Media, Links & Docs Modal ── */}
      {activeThread && (
        <MediaLinksDocsModal
          isOpen={showMediaDocsModal}
          onClose={() => setShowMediaDocsModal(false)}
          messages={messages}
          contactName={activeThread.other_participant?.full_name || 'Contact'}
          onSelectImage={(img) => {
            setActionMenuMessage(null);
            setActionMenuCoords(null);
            setDeleteConfirmMessage(null);
            setShowMediaDocsModal(false);
            setShowContactInfoModal(false);
            setShowChatThemeModal(false);
            setActiveViewerImage(img);
          }}
        />
      )}

      {/* ── Fullscreen Image Viewer Modal ── */}
      {activeViewerImage && (
        <ImageViewerModal
          isOpen={!!activeViewerImage}
          onClose={() => setActiveViewerImage(null)}
          imageUrl={activeViewerImage.imageUrl}
          downloadUrl={activeViewerImage.downloadUrl}
          filename={activeViewerImage.filename}
          fileSize={activeViewerImage.fileSize}
          senderName={activeViewerImage.senderName || activeThread?.other_participant?.full_name || 'Contact'}
          timestamp={activeViewerImage.timestamp}
          caption={activeViewerImage.caption}
          onReply={handleReplyFromViewer}
        />
      )}

      {/* ── Attachment Preview & Confirmation Step (Snapchat / WhatsApp UX) ── */}
      <ChatAttachmentPreviewModal
        isOpen={!!pendingAttachment}
        attachment={pendingAttachment}
        recipientName={activeThread?.other_participant?.full_name}
        isUploading={isUploadingAttachment}
        uploadProgress={uploadProgress}
        onClose={handleDiscardAttachment}
        onSend={handleConfirmSendAttachment}
      />

      {/* ── WhatsApp Chat Theme Picker Modal ── */}
      <ChatThemeModal
        isOpen={showChatThemeModal}
        onClose={() => setShowChatThemeModal(false)}
        currentThemeId={chatThemeId}
        onSelectTheme={handleSelectChatTheme}
      />
    </div>
  );
};
