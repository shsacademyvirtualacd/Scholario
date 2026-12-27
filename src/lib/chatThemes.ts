import { ChatTheme } from '../types/chatTheme';

export type { ChatTheme };

export const CHAT_THEMES: ChatTheme[] = [
  {
    id: 'classic-academic',
    name: 'Classic Academic',
    description: 'WhatsApp iconic academic doodle over warm parchment canvas.',
    type: 'doodle',
    category: 'light',
    background: '#EFEAE2',
    textColor: '#111B21',
    hasDoodlePattern: true,
    doodleColor: '#111111',
    doodleOpacity: 0.065,
    sentBubbleBg: '#D9FDD3',
    sentBubbleText: '#111B21',
    sentMetaText: '#334155',
    receivedBubbleBg: '#FFFFFF',
    receivedBubbleText: '#111B21',
    receivedMetaText: '#475569',
    accentColor: '#25D366',
    isDarkTheme: false,
  },
  {
    id: 'soft-slate',
    name: 'Soft Slate',
    description: 'Crisp, distraction-free neutral off-white without pattern.',
    type: 'solid',
    category: 'light',
    background: '#F0F2F5',
    textColor: '#111B21',
    sentBubbleBg: '#D9FDD3',
    sentBubbleText: '#111B21',
    sentMetaText: '#334155',
    receivedBubbleBg: '#FFFFFF',
    receivedBubbleText: '#111B21',
    receivedMetaText: '#475569',
    accentColor: '#54656F',
    isDarkTheme: false,
  },
  {
    id: 'warm-sand',
    name: 'Warm Sand',
    description: 'Cozy terracotta-tinted backdrop with soft sage bubbles.',
    type: 'solid',
    category: 'light',
    background: '#EBE5DE',
    textColor: '#111B21',
    sentBubbleBg: '#DCF8C6',
    sentBubbleText: '#111B21',
    sentMetaText: '#334155',
    receivedBubbleBg: '#FFFFFF',
    receivedBubbleText: '#111B21',
    receivedMetaText: '#475569',
    accentColor: '#C8B9A6',
    isDarkTheme: false,
  },
  {
    id: 'botanical-sage',
    name: 'Botanical Sage',
    description: 'Earthy mint tone with fresh forest contrast bubbles.',
    type: 'solid',
    category: 'light',
    background: '#E4EBE4',
    textColor: '#0F2412',
    sentBubbleBg: '#CDEFD0',
    sentBubbleText: '#0F2412',
    sentMetaText: '#1F3824',
    receivedBubbleBg: '#FFFFFF',
    receivedBubbleText: '#111B21',
    receivedMetaText: '#475569',
    accentColor: '#34D399',
    isDarkTheme: false,
  },
  {
    id: 'scholario-gold',
    name: 'Scholario Gold',
    description: 'Warm champagne gradient with radiant golden accents.',
    type: 'gradient',
    category: 'light',
    background: 'linear-gradient(145deg, #FFFDF0 0%, #FDF3C8 100%)',
    textColor: '#2A2000',
    sentBubbleBg: '#FDF0A6',
    sentBubbleText: '#2A2000',
    sentMetaText: '#715505',
    receivedBubbleBg: '#FFFFFF',
    receivedBubbleText: '#18181B',
    receivedMetaText: '#475569',
    accentColor: '#F4C430',
    isDarkTheme: false,
  },
  {
    id: 'nordic-dawn',
    name: 'Nordic Dawn',
    description: 'Cool glacial daylight gradient with crystal blue bubbles.',
    type: 'gradient',
    category: 'light',
    background: 'linear-gradient(135deg, #E0EAFC 0%, #CFDEF3 100%)',
    textColor: '#082F49',
    sentBubbleBg: '#E0F2FE',
    sentBubbleText: '#082F49',
    sentMetaText: '#0369A1',
    receivedBubbleBg: '#FFFFFF',
    receivedBubbleText: '#0F172A',
    receivedMetaText: '#475569',
    accentColor: '#38BDF8',
    isDarkTheme: false,
  },
  {
    id: 'sunset-glow',
    name: 'Sunset Glow',
    description: 'Soft peach sunrise with gentle amber glow.',
    type: 'gradient',
    category: 'light',
    background: 'linear-gradient(135deg, #FFECD2 0%, #FCB69F 100%)',
    textColor: '#431407',
    sentBubbleBg: '#FFF1EC',
    sentBubbleText: '#431407',
    sentMetaText: '#9A3412',
    receivedBubbleBg: '#FFFFFF',
    receivedBubbleText: '#27272A',
    receivedMetaText: '#475569',
    accentColor: '#FB923C',
    isDarkTheme: false,
  },
  {
    id: 'rose-quartz',
    name: 'Rose Quartz',
    description: 'Subtle pastel blush with delicate magenta highlights.',
    type: 'solid',
    category: 'light',
    background: '#FCE7F3',
    textColor: '#701A75',
    sentBubbleBg: '#FBCFE8',
    sentBubbleText: '#701A75',
    sentMetaText: '#831843',
    receivedBubbleBg: '#FFFFFF',
    receivedBubbleText: '#27272A',
    receivedMetaText: '#475569',
    accentColor: '#F472B6',
    isDarkTheme: false,
  },
];

export const DEFAULT_CHAT_THEME_ID = 'classic-academic';

export function getChatTheme(themeId?: string): ChatTheme {
  const found = CHAT_THEMES.find((t) => t.id === themeId);
  return found || CHAT_THEMES[0];
}

export function getSavedChatTheme(threadId?: string,ownerId?:string): string {
  try {
    if (threadId) {
      const perThread = localStorage.getItem(ownerId?`scholario_chat_theme_${ownerId}_${threadId}`:`scholario_chat_theme_${threadId}`);
      if (perThread && CHAT_THEMES.some((t) => t.id === perThread)) {
        return perThread;
      }
    }
    const globalDefault = localStorage.getItem(ownerId?`scholario_chat_theme_default_${ownerId}`:'scholario_chat_theme_default');
    if (globalDefault && CHAT_THEMES.some((t) => t.id === globalDefault)) {
      return globalDefault;
    }
  } catch {
    // ignore localStorage exceptions
  }
  return DEFAULT_CHAT_THEME_ID;
}

export function saveChatTheme(themeId: string, threadId?: string,ownerId?:string): void {
  if (!CHAT_THEMES.some((theme) => theme.id === themeId)) return;
  try {
    if (threadId) {
      localStorage.setItem(ownerId?`scholario_chat_theme_${ownerId}_${threadId}`:`scholario_chat_theme_${threadId}`, themeId);
    }
    localStorage.setItem(ownerId?`scholario_chat_theme_default_${ownerId}`:'scholario_chat_theme_default', themeId);
  } catch {
    // ignore
  }
}
