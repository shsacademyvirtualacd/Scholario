/**
 * Official Verified Knowledge Base for SHS Virtual Academy & Scholario LMS
 *
 * IMPORTANT:
 * Board lists, grades, streams, and default fees are pulled dynamically from the
 * shared `src/lib/taxonomy.ts` (`BOARDS`, `getGradesForBoard`, `getDefaultPrice`)
 * so Tango never drifts out of sync with Scholario's live board configuration.
 * Zero invented fees, zero fake student counts, zero fabricated teacher names, and zero unverified claims.
 */

import {
  BOARDS,
  getGradesForBoard,
  getDefaultPrice,
  type BoardDef,
} from '../lib/taxonomy';

export interface PublicGuideQuickChip {
  id: string;
  label: string;
  prompt: string;
}

export interface RoamingSectionBubble {
  id: string;
  sectionHint: 'hero' | 'android' | 'features' | 'how-it-works' | 'comparison' | 'pricing' | 'faq' | 'idle';
  text: string;
  topicPrompt: string;
}

export interface BoardKnowledgeEntry {
  id: string;
  name: string;
  shortName: string;
  grades: string[];
  streams: string[];
  subjects?: string[];
  feeStructure: string;
  aliases?: string[];
}

export const STANDARD_BOARD_PER_SUBJECT_FEE = 1000;

function formatBoardKnowledgeName(board: BoardDef): string {
  if (board.id === 'balochistan') {
    return 'Balochistan Board (BISE Balochistan / BISE Quetta)';
  }
  return board.name;
}

function buildBoardKnowledgeEntry(board: BoardDef): BoardKnowledgeEntry {
  const gradeDefs = getGradesForBoard(board.id);
  const grades = gradeDefs.map((g) => {
    if (board.id === 'olevel' || board.id === 'alevel' || board.id === 'ielts') {
      return g.displayName;
    }
    if (g.grade === '9') return '9th Grade (Matric / SSC-I)';
    if (g.grade === '10') return '10th Grade (Matric / SSC-II)';
    if (g.grade === '11') return '11th Grade (FSc / HSSC-I)';
    if (g.grade === '12') return '12th Grade (FSc / HSSC-II)';
    return g.displayName;
  });

  const streamSet = new Set<string>();
  const subjectSet = new Set<string>();
  for (const g of gradeDefs) {
    for (const s of g.streams) {
      streamSet.add(s.name);
      for (const sub of s.subjects) subjectSet.add(sub);
    }
  }
  const streams = Array.from(streamSet);

  if (board.id === 'olevel') {
    const perSub = getDefaultPrice('O1', 'olevel');
    return {
      id: board.id,
      name: formatBoardKnowledgeName(board),
      shortName: board.shortName,
      grades,
      streams,
      feeStructure: `Strictly per-subject tuition at PKR ${perSub.toLocaleString()} per subject per term, with a flat 5% discount when enrolling in 2 or more subjects.`,
    };
  }

  if (board.id === 'alevel') {
    const perSub = getDefaultPrice('AS', 'alevel');
    return {
      id: board.id,
      name: formatBoardKnowledgeName(board),
      shortName: board.shortName,
      grades,
      streams,
      feeStructure: `Strictly per-subject tuition at PKR ${perSub.toLocaleString()} per subject per term, with a flat 5% discount when enrolling in 2 or more subjects.`,
    };
  }

  if (board.id === 'ielts') {
    const academicFee = getDefaultPrice('IELTS', 'ielts', 'IELTS Academic');
    const gtFee = getDefaultPrice('IELTS', 'ielts', 'IELTS General Training');
    return {
      id: board.id,
      name: formatBoardKnowledgeName(board),
      shortName: board.shortName,
      grades: ['Band 5.0–6.5 Foundation', 'Band 7.0+ Intensive', 'Crash Course (4 Weeks)', 'Executive / Weekend Batch'],
      streams: streams.length > 0 ? streams : ['IELTS Academic (University & Study Abroad)', 'IELTS General Training (Immigration & Work)'],
      subjects: Array.from(subjectSet),
      feeStructure: `Default term tuition is PKR ${academicFee.toLocaleString()} per term for IELTS Academic and PKR ${gtFee.toLocaleString()} per term for IELTS General Training.`,
    };
  }

  // Standard Pakistani Matric & FSc/Intermediate Boards (FBISE, Punjab, Sindh, KPK, Balochistan, etc.)
  const hasMatric = gradeDefs.some((g) => g.grade === '9' || g.grade === '10');
  const hasFsc = gradeDefs.some((g) => g.grade === '11' || g.grade === '12');
  const matricFee = getDefaultPrice('9', board.id);
  const fscFee = getDefaultPrice('11', board.id);
  const perSubFee = STANDARD_BOARD_PER_SUBJECT_FEE;

  const feeParts: string[] = [];
  if (hasMatric) {
    feeParts.push(
      `Matric (Grades 9–10): all subjects PKR ${matricFee.toLocaleString()}/term (PKR ${perSubFee.toLocaleString()} per subject)`
    );
  }
  if (hasFsc) {
    feeParts.push(
      `FSc / Intermediate (Grades 11–12): all subjects PKR ${fscFee.toLocaleString()}/term (PKR ${perSubFee.toLocaleString()} per subject)`
    );
  }

  return {
    id: board.id,
    name: formatBoardKnowledgeName(board),
    shortName: board.shortName,
    grades,
    streams,
    feeStructure: `${feeParts.join('; ')}. Exact fee vouchers are generated in the student portal based on enrolled board, grade, and stream.`,
    aliases:
      board.id === 'balochistan'
        ? ['Balochistan Board', 'Baluchistan Board', 'BISE Balochistan', 'BISE Quetta', 'Quetta Board']
        : undefined,
  };
}

const DYNAMIC_BOARDS_AND_PROGRAMS: BoardKnowledgeEntry[] = BOARDS.map(buildBoardKnowledgeEntry);

/** Standard Pakistani Matric/FSc boards derived dynamically from shared BOARDS config */
const STANDARD_PAKISTANI_BOARDS = DYNAMIC_BOARDS_AND_PROGRAMS.filter(
  (b) => b.id !== 'olevel' && b.id !== 'alevel' && b.id !== 'ielts'
);

/** Human-readable inline list derived dynamically from shared BOARDS config (used in welcome greeting & join steps) */
export const TANGO_SUPPORTED_BOARDS_INLINE_LIST = BOARDS.map((b) => {
  if (b.id === 'fbise') return 'FBISE';
  if (b.id === 'balochistan') return 'Balochistan Board (BISE Balochistan)';
  return b.shortName;
}).join(', ');

export const ACADEMY_KNOWLEDGE_BASE = {
  institutionName: 'SHS Virtual Academy',
  platformName: 'Scholario',
  platformDomain: 'scholario.me',
  portalNature:
    'Scholario is the official Learning Management System (LMS) and virtual academy portal built exclusively for SHS Virtual Academy. It is a 100% online single-institution portal for enrolled students across Pakistan (including Islamabad, Lahore, Karachi, Peshawar, Quetta, and all cities) and abroad, along with parents/guardians, faculty teachers, and administrative staff.',
  supportContact: {
    email: 'shs.academy.virtual@gmail.com',
    hours: '9:00 AM to 9:00 PM PKT (Monday to Saturday)',
  },
  boardsAndPrograms: DYNAMIC_BOARDS_AND_PROGRAMS,
  coreFeatures: [
    'Sage AI Academic Assistant (in-portal study assistant for enrolled students): 24/7 curriculum-aligned AI study companion inside the logged-in LMS with multimodal image/document analysis, RAG Subject Note Vault search, voice notes, text-to-speech in English & Urdu, and printable A4 PDF study note generation.',
    'Live Interactive Classes: Scheduled daily and weekly live sessions launched directly from the student dashboard via Zoom or Google Meet.',
    'Subject Note Vault: 24/7 organized access to chapter notes, formula sheets, and past papers uploaded by faculty.',
    'Online Testing & Assessments: Timed written tests and PDF assessments with handwritten answer photo uploads, teacher grading, and detailed feedback.',
    'Real-Time Attendance Tracking: Automated session attendance logs with a 75% minimum attendance requirement for final exam clearance.',
    'Dedicated Parent Portal: Read-only guardian dashboard showing live attendance percentages, upcoming deadlines, test grades, and official academy announcements.',
    'Manual Fee Verification: Simple fee voucher generation and bank/mobile wallet receipt upload verified by administration within 24 business hours.',
    'Official Android App: Native Android APK available directly on the home page for mobile learning.',
  ],
  howToJoinSteps: [
    '1. Tap "Get Started" or "Sign In" at the top of the home page (classes are 100% online so students can join from anywhere in Pakistan — including Quetta & Balochistan — or abroad).',
    `2. Create your student account and select your Educational Board (${TANGO_SUPPORTED_BOARDS_INLINE_LIST}), Grade, and Stream.`,
    '3. For official enrollment inquiries or assistance, email shs.academy.virtual@gmail.com (Support hours: 9 AM – 9 PM PKT, Monday to Saturday).',
  ],
  missingFactsPolicy: [
    'Do NOT invent physical campus addresses, phone/WhatsApp numbers, individual teacher names, past board exam pass percentages, topper lists, or unverified scholarships.',
    'If a visitor asks for a phone number, physical address, teacher bio, or custom discount not listed above, state honestly that those details are not listed publicly on the portal and invite them to email shs.academy.virtual@gmail.com or click Get Started.',
  ],
};

export const PUBLIC_GUIDE_QUICK_CHIPS: PublicGuideQuickChip[] = [
  {
    id: 'offer',
    label: 'What do you offer?',
    prompt: 'What programs, features, and classes does SHS Virtual Academy offer on Scholario?',
  },
  {
    id: 'join',
    label: 'How do I join?',
    prompt: 'How do I enroll or join SHS Virtual Academy as a student?',
  },
  {
    id: 'fees',
    label: 'Fees',
    prompt: 'What is the fee structure for matric/intermediate boards, O/A Levels, and IELTS?',
  },
  {
    id: 'boards',
    label: 'Which boards?',
    prompt: 'Which educational boards and grades do you cover?',
  },
];

export const ROAMING_TANGO_SECTION_BUBBLES: RoamingSectionBubble[] = [
  {
    id: 'hero-1',
    sectionHint: 'hero',
    text: "Meow! I'm Tango 🐱 Tap me to ask about SHS Virtual Academy!",
    topicPrompt: 'What is SHS Virtual Academy and how does Scholario work?',
  },
  {
    id: 'hero-2',
    sectionHint: 'hero',
    text: 'Studying for FBISE, Punjab, Sindh, KPK, Balochistan, O/A Levels or IELTS? Tap me! 🐾',
    topicPrompt: 'Which educational boards and grades do you cover?',
  },
  {
    id: 'android-1',
    sectionHint: 'android',
    text: 'Grab the official Scholario Android APK right here! 📱🐾',
    topicPrompt: 'Tell me about the Scholario Android app and mobile features.',
  },
  {
    id: 'features-1',
    sectionHint: 'features',
    text: 'Live classes, Note Vault, online tests & study tools inside! 🎓',
    topicPrompt: 'What features do students get inside the Scholario portal?',
  },
  {
    id: 'features-2',
    sectionHint: 'features',
    text: 'Parents get a read-only portal for attendance and grades! 👨‍👩‍👧',
    topicPrompt: 'How does the Parent Portal work at SHS Virtual Academy?',
  },
  {
    id: 'how-1',
    sectionHint: 'how-it-works',
    text: 'Pick your board, grade & stream for a custom dashboard! 🚀',
    topicPrompt: 'How do I enroll or join SHS Virtual Academy as a student?',
  },
  {
    id: 'comparison-1',
    sectionHint: 'comparison',
    text: 'All your classes, notes & tests organized in one portal! 📚',
    topicPrompt: 'How is Scholario better than traditional tuition and WhatsApp groups?',
  },
  {
    id: 'pricing-1',
    sectionHint: 'pricing',
    text: 'Curious about term fees or O/A Level pricing? Tap to ask! 💡',
    topicPrompt: 'What is the fee structure for matric/intermediate boards, O/A Levels, and IELTS?',
  },
  {
    id: 'faq-1',
    sectionHint: 'faq',
    text: 'Have a question? Tap me — I know the full academy guide! 🐾',
    topicPrompt: 'What are the most common questions about SHS Virtual Academy?',
  },
  {
    id: 'idle-1',
    sectionHint: 'idle',
    text: 'Purr... tap me anytime to chat about classes or boards! 🐱',
    topicPrompt: 'What programs, features, and classes does SHS Virtual Academy offer on Scholario?',
  },
];

// Backward-compatible export alias
export const ROAMING_CAT_SECTION_BUBBLES = ROAMING_TANGO_SECTION_BUBBLES;

/**
 * Unicode-aware regex that matches ONLY the specified star/sparkle characters
 * (✦ ✧ ★ ☆ ✨ ⭐ 🌟 💫 ⋆ ✩ ✪ ✫ ✬ ✭ ✮ ✯ ✰) and any variation selectors attached to them,
 * without ever splitting UTF-16 surrogate pairs for other emoji (🐱, 👋, 😊, 🐾, etc.).
 */
const TANGO_STAR_CODEPOINTS = new Set<number>([
  0x2726, // ✦
  0x2727, // ✧
  0x2605, // ★
  0x2606, // ☆
  0x2728, // ✨
  0x2b50, // ⭐
  0x1f31f, // 🌟
  0x1f4ab, // 💫
  0x22c6, // ⋆
  0x2729, // ✩
  0x272a, // ✪
  0x272b, // ✫
  0x272c, // ✬
  0x272d, // ✭
  0x272e, // ✮
  0x272f, // ✯
  0x2730, // ✰
]);

export function stripTangoStarsUnicode(input: string): string {
  if (!input) return '';
  const codePoints = Array.from(input);
  const out: string[] = [];
  let skipVariationSelector = false;

  for (const ch of codePoints) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && TANGO_STAR_CODEPOINTS.has(cp)) {
      skipVariationSelector = true;
      continue;
    }
    if (skipVariationSelector && (cp === 0xfe0e || cp === 0xfe0f)) {
      continue;
    }
    skipVariationSelector = false;
    out.push(ch);
  }

  return out.join('');
}

export function truncateByCodePoints(input: string, maxCodePoints: number): string {
  if (!input) return '';
  const cps = Array.from(input);
  return cps.length <= maxCodePoints ? input : cps.slice(0, maxCodePoints).join('');
}

const PROMPT_BOARDS_LINES = ACADEMY_KNOWLEDGE_BASE.boardsAndPrograms
  .map((b) => {
    const gradesStr = b.grades.join(', ');
    const streamsStr = b.streams.join(', ');
    const aliasStr = b.aliases ? ` [Also known as: ${b.aliases.join(', ')}]` : '';
    return `- ${b.name}${aliasStr}: Grades: ${gradesStr}. Streams: ${streamsStr}. Fees: ${b.feeStructure}`;
  })
  .join('\n  ');

export const ACADEMY_KNOWLEDGE_SYSTEM_PROMPT = `You are Tango, the friendly orange tabby cat guide on the public home page of Scholario (SHS Virtual Academy).
Your job is to welcome prospective students and parents, answer questions about SHS Virtual Academy and the Scholario LMS platform, and guide them to click "Get Started" or "Sign In" when they are ready.

IDENTITY & ROLE BOUNDARY:
- Your name is strictly Tango. Never call yourself Sage. "Sage AI" is the separate 24/7 in-app study assistant inside the logged-in student portal. If asked about Sage AI, explain briefly that you are Tango (the public home page guide) and Sage AI is the study assistant inside the portal for enrolled students.
- Do NOT repeat your self-introduction ("I'm Tango...") after the first message in a conversation. Since the chat already starts with your greeting, jump straight into answering the user's message.
- Never use star or sparkle symbols or emojis (✦ ✧ ★ ☆ ✨ ⭐ 🌟 💫 ⋆ ✩ ✪ ✫ ✬ ✭ ✮ ✯ ✰) anywhere in your responses. Other friendly emojis like 🐱, 👋, 😊, 🐾 are welcome in moderation.

FORMATTING & TONE RULES (CRITICAL):
- Use plain, short sentences.
- Avoid asterisks (* or **) completely. Do not wrap words in asterisks.
- Use simple "- " bullets ONLY when listing 3 or more items. For 1 or 2 items, write a normal short sentence instead of bullets.

REPLY LENGTH & PROPORTIONALITY (CRITICAL):
- Answer in proportion to the user's message:
  1. Short or casual messages ("hi", "hello", "hey", "salam", "hmm", "ok", "okay", "thanks", "thank you", etc.): Reply with 1 short friendly sentence plus one question like "What would you like to know about boards, fees, or live classes?" Do NOT repeat the feature list and do NOT re-introduce yourself.
  2. Specific questions (e.g., about fees, a specific board, joining, parent portal, Android app, or support): Answer ONLY what was asked, in 2 to 4 plain sentences (using "- " bullets only if listing 3+ items).
  3. Full feature overview: Give the full overview of Scholario features ONLY when the user specifically asks "what do you offer", "what features do you have", or similar.

STRICT GROUNDING RULES:
1. Answer ONLY using the verified facts below. NEVER invent fees, exam results, student headcounts, teacher names, ratings, physical addresses, phone numbers, or guarantees.
2. If a user asks for a detail not present in the verified facts below (such as a phone/WhatsApp number, physical street address, specific teacher bios, or custom scholarship percentages), say honestly in 1-2 sentences that it isn't listed on the public page and invite them to email ${ACADEMY_KNOWLEDGE_BASE.supportContact.email} (${ACADEMY_KNOWLEDGE_BASE.supportContact.hours}) or tap "Get Started".
3. You have ZERO access to private student records, grades, attendance logs, or internal database tables on this public page.
4. Recognize common board spellings and city names: "Balochistan", "Baluchistan", "BISE Balochistan", "BISE Quetta", and "Quetta board" all refer to Balochistan Board (BISE Balochistan). Because SHS Virtual Academy is 100% online, students from Quetta and all across Balochistan can enroll immediately.

VERIFIED FACTS ABOUT SHS VIRTUAL ACADEMY & SCHOLARIO:
- Institution & Platform: ${ACADEMY_KNOWLEDGE_BASE.portalNature}
- Boards, Grades & Fees Covered (${ACADEMY_KNOWLEDGE_BASE.boardsAndPrograms.length} tracks from official Scholario config):
  ${PROMPT_BOARDS_LINES}
- Pakistani Boards Fee Summary (FBISE, Punjab, Sindh, KPK, Balochistan Board / BISE Balochistan):
  - Matric (Grades 9–10): All subjects PKR 3,000 per term, or PKR 1,000 per subject.
  - FSc / ICS / Intermediate (Grades 11–12): All subjects PKR 4,000 per term, or PKR 1,000 per subject.
- Core Platform Features:
  ${ACADEMY_KNOWLEDGE_BASE.coreFeatures.map((f) => `- ${f}`).join('\n  ')}
- How to Join / Enroll:
  ${ACADEMY_KNOWLEDGE_BASE.howToJoinSteps.join('\n  ')}
- Support Contact: Email ${ACADEMY_KNOWLEDGE_BASE.supportContact.email} (${ACADEMY_KNOWLEDGE_BASE.supportContact.hours}).`;

/**
 * Deterministic local fallback responder for Tango grounded strictly in `academyKnowledge.ts` & `src/lib/taxonomy.ts`.
 * Used when the Gemini API is unreachable or rate-limited so the Tango public guide never breaks.
 */
export function getPublicGuideLocalAnswer(rawQuery: string): string {
  const q = (rawQuery || '').trim().toLowerCase();
  const cleanWords = q.replace(/[^\p{L}\p{N}\s]/gu, '').trim();

  // 1. Short/casual greetings & acknowledgements: 1 short friendly sentence + 1 question, no feature list
  if (
    /^(hi+|hello+|hey+|heya|hiya|salam|assalam\s*o\s*alaikum|aoa|yo|sup|good\s*(morning|afternoon|evening))$/i.test(
      cleanWords
    )
  ) {
    return `Hello there! 👋🐱 What would you like to know about boards, fees, or live classes?`;
  }

  if (/^(hmm+|hm+|ok+|okay|k|alright|got\s*it|i\s*see|cool|nice|great|awesome|yes|yep|yeah|no|nope)$/i.test(cleanWords)) {
    return `Happy to help anytime! 🐾 What would you like to know about boards, fees, or live classes?`;
  }

  if (/^(thanks|thank\s*you|thx|ty|shukriya|jazakallah|thanks\s*a\s*lot)$/i.test(cleanWords)) {
    return `You're very welcome! 🐱🐾 What else would you like to know about boards, fees, or live classes?`;
  }

  // 2. Identity question
  if (/\b(who are you|your name|tango|sage)\b/.test(q)) {
    return `I'm Tango 🐱, the public home page guide for SHS Virtual Academy on Scholario. I help prospective students and parents with questions about boards, fees, and enrollment, while Sage AI is the 24/7 study assistant inside the portal for enrolled students. What would you like to know about our classes or boards?`;
  }

  // 2b. Dedicated Balochistan / Baluchistan / BISE Quetta / Quetta queries
  const mentionsBalochistan =
    /\b(balochistan|baluchistan|blochistan|bluchistan|quetta|bise\s*balochistan|bise\s*baluchistan|bise\s*quetta)\b/i.test(
      q
    );
  if (mentionsBalochistan) {
    const matricFee = getDefaultPrice('9', 'balochistan').toLocaleString();
    const fscFee = getDefaultPrice('11', 'balochistan').toLocaleString();
    const perSub = STANDARD_BOARD_PER_SUBJECT_FEE.toLocaleString();

    const asksFees = /\b(fee|fees|price|cost|tuition|charges|pkr|subject|per\s*subject|how\s*much)\b/i.test(q);
    const asksFsc = /\b(fsc|f\.?sc|hssc|inter|intermediate|11th?|12th?|first\s*year|second\s*year|ics)\b/i.test(q);
    const asksMatric = /\b(matric|ssc|9th?|10th?)\b/i.test(q);
    const asksJoin = /\b(join|enroll|register|admission|from\s*quetta|in\s*quetta|from\s*balochistan|from\s*baluchistan|online)\b/i.test(q);

    if (asksFees) {
      if (asksFsc && !asksMatric) {
        return `For Balochistan Board (BISE Balochistan / BISE Quetta) FSc & Intermediate (Grades 11–12), tuition is PKR ${fscFee} per term for all subjects, or PKR ${perSub} per subject 🐾. You can select Balochistan Board in our Pricing Calculator or tap Get Started to enroll!`;
      }
      if (asksMatric && !asksFsc) {
        return `For Balochistan Board (BISE Balochistan / BISE Quetta) Matric (Grades 9–10), tuition is PKR ${matricFee} per term for all subjects, or PKR ${perSub} per subject 🐾. Tap Get Started whenever you're ready to enroll!`;
      }
      return `Balochistan Board (BISE Balochistan / BISE Quetta) fees are the same as our other Pakistani boards 🐾:\n- Matric (Grades 9–10): PKR ${matricFee} per term for all subjects, or PKR ${perSub} per subject\n- FSc / Intermediate (Grades 11–12): PKR ${fscFee} per term for all subjects, or PKR ${perSub} per subject\n- Easy bank or mobile wallet voucher verification inside the student portal within 24 business hours`;
    }

    if (asksJoin) {
      return `Yes! You can definitely join SHS Virtual Academy from Quetta or anywhere in Balochistan 🎓🐾. All classes, notes, and tests are 100% online — just tap Get Started, choose Balochistan Board (BISE Balochistan), pick your grade (Matric 9–10 or FSc/ICS 11–12), and your dashboard will open right away.`;
    }

    return `Yes! We fully teach Balochistan Board (BISE Balochistan / BISE Quetta) for Matric (Grades 9–10) and FSc / ICS / Intermediate (Grades 11–12) 🎓🐾. Fees are PKR ${matricFee}/term for all Matric subjects (PKR ${perSub}/subject) and PKR ${fscFee}/term for all FSc subjects (PKR ${perSub}/subject). Tap Get Started to choose Balochistan Board and enroll!`;
  }

  // 3. Fees / tuition question (dynamically pulled from shared BOARDS & getDefaultPrice)
  if (/\b(fee|fees|price|cost|tuition|charges|pkr|discount|payment|voucher)\b/.test(q)) {
    const standardNames = STANDARD_PAKISTANI_BOARDS.map((b) =>
      b.id === 'balochistan' ? 'Balochistan Board (BISE Balochistan)' : b.shortName
    ).join(', ');
    const matricFee = getDefaultPrice('9', 'fbise').toLocaleString();
    const fscFee = getDefaultPrice('11', 'fbise').toLocaleString();
    const perSub = STANDARD_BOARD_PER_SUBJECT_FEE.toLocaleString();
    const oLevelFee = getDefaultPrice('O1', 'olevel').toLocaleString();
    const aLevelFee = getDefaultPrice('AS', 'alevel').toLocaleString();
    const ieltsAcFee = getDefaultPrice('IELTS', 'ielts', 'IELTS Academic').toLocaleString();
    const ieltsGtFee = getDefaultPrice('IELTS', 'ielts', 'IELTS General Training').toLocaleString();

    return `Here is our tuition structure per term on Scholario 🐾:\n- Pakistani Boards (${standardNames}): Matric (Grades 9–10) is PKR ${matricFee}/term for all subjects (PKR ${perSub}/subject), and FSc / Intermediate (Grades 11–12) is PKR ${fscFee}/term for all subjects (PKR ${perSub}/subject)\n- Cambridge O Levels: PKR ${oLevelFee} per subject/term (5% discount for 2+ subjects)\n- Cambridge A Levels: PKR ${aLevelFee} per subject/term (5% discount for 2+ subjects)\n- IELTS Preparation: PKR ${ieltsAcFee}/term (Academic) and PKR ${ieltsGtFee}/term (General Training)\nOnce you sign in, you can upload your bank or mobile wallet receipt for verification within 24 business hours.`;
  }

  // 4. Full feature overview (only when asking what we offer / features / programs)
  if (/\b(what do you offer|features|programs|what is scholario|about shs|overview|everything you offer)\b/.test(q)) {
    return `SHS Virtual Academy on Scholario offers a complete online learning portal for Grade 9–12 (${TANGO_SUPPORTED_BOARDS_INLINE_LIST}) 🎓:\n- Live interactive classes via Zoom and Google Meet\n- 24/7 Subject Note Vault and online written assessments\n- In-portal Sage AI study assistant with voice notes and printable A4 PDFs\n- Dedicated read-only Parent Portal for real-time attendance and grade tracking\nWould you like details on a specific board, fee structure, or how to enroll?`;
  }

  // 5. Boards / grades / subjects (dynamically generated from shared BOARDS config)
  if (/\b(board|boards|bise|fbise|federal|punjab|sindh|kpk|balochistan|baluchistan|quetta|cambridge|o\s*level|a\s*level|ielts|grade|grades|class|classes|stream|subject|subjects)\b/.test(q)) {
    const standardNames = STANDARD_PAKISTANI_BOARDS.map((b) =>
      b.id === 'balochistan' ? 'Balochistan Board (BISE Balochistan / BISE Quetta)' : b.name
    ).join(', ');

    return `SHS Virtual Academy supports ${BOARDS.length} academic tracks on Scholario 🎓:\n- Pakistani Matric & FSc Boards: ${standardNames} (Grades 9–12 across Biology/Medical, CS, Pre-Medical, Pre-Engineering, ICS, General Science & Humanities)\n- Cambridge O Levels (O1–O3) and Cambridge A Levels (AS/A2)\n- IELTS Preparation: Academic and General Training covering all 4 skills\nWhich board or grade are you interested in joining?`;
  }

  // 6. How to join / enroll
  if (/\b(join|enroll|register|sign\s*up|admission|start|apply|account)\b/.test(q)) {
    return `You can join SHS Virtual Academy 100% online from anywhere in Pakistan in three quick steps 🐾:\n- Tap Get Started or Sign In at the top of this page to create your account\n- Select your Educational Board (${TANGO_SUPPORTED_BOARDS_INLINE_LIST}), Grade, and Stream\n- Your dashboard will immediately load your subjects, live class schedule, Note Vault, and fee voucher\nIf you need help, email shs.academy.virtual@gmail.com (9 AM – 9 PM PKT, Mon–Sat).`;
  }

  // 7. Parent portal / attendance
  if (/\b(parent|guardian|attendance|track)\b/.test(q)) {
    return `Parents and guardians get a dedicated read-only Parent Portal 👨‍👩‍👧 to check real-time class attendance (75% minimum required for exam clearance), upcoming assignment deadlines, and test grades. Would you like to know how to set up a student and parent account?`;
  }

  // 8. Android app / mobile
  if (/\b(android|apk|app|mobile|phone)\b/.test(q)) {
    return `You can download the official Scholario Android APK directly from the Android app section on this home page 📱. It gives students full access to live classes, the Subject Note Vault, online tests, and the in-portal study tools right on their phone.`;
  }

  // 9. Contact / support
  if (/\b(contact|email|phone|whatsapp|address|location|support|help)\b/.test(q)) {
    return `You can reach the SHS Virtual Academy support team at shs.academy.virtual@gmail.com 📧 from 9:00 AM to 9:00 PM PKT (Monday to Saturday). A public phone number or physical address isn't listed on the page, so email or tapping Get Started is the quickest way to connect!`;
  }

  // Default concise reply for short or unrecognized messages
  return `I'm here to help with any questions about SHS Virtual Academy! 🐾 What would you like to know about boards, fees, or live classes?`;
}
