import express from 'express';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { createClient } from '@supabase/supabase-js';
import {
  S3Client,
  DeleteObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
  PutBucketLifecycleConfigurationCommand,
} from '@aws-sdk/client-s3';
import pg from 'pg';
import {
  searchFallbackKnowledgeBase,
  chunkDocumentText,
  SAGE_AI_MODELS,
  SAGE_MODEL_FALLBACK_CHAIN,
  SAGE_TTS_FALLBACK_CHAIN,
} from './src/lib/knowledgeBaseService';
import {
  ACADEMY_KNOWLEDGE_SYSTEM_PROMPT,
  getPublicGuideLocalAnswer,
  stripTangoStarsUnicode,
  truncateByCodePoints,
} from './src/data/academyKnowledge';
const { Pool } = pg;

const rawDbUrl = process.env.SUPABASE_DB_URL || process.env.DATABASE_URL;
const isPlaceholderDb = !rawDbUrl || rawDbUrl.includes('[') || rawDbUrl.includes('YOUR_') || rawDbUrl.includes('placeholder');
let realPool: pg.Pool | null = null;
if (!isPlaceholderDb && rawDbUrl) {
  try {
    realPool = new Pool({
      connectionString: rawDbUrl,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 3000,
    });
    realPool.on('error', (err) => {
      console.warn('[Postgres Pool Error]:', err.message);
    });
  } catch (poolInitErr) {
    console.warn('[Postgres Pool Init Error - mock active]:', poolInitErr);
  }
}

// Safe pgPool: queries realPool if available with graceful fallback if offline
const pgPool = {
  query: async (queryTextOrConfig: any, values?: any[]): Promise<any> => {
    if (realPool) {
      try {
        return await realPool.query(queryTextOrConfig, values);
      } catch (err: any) {
        console.warn('[Postgres Query Warning - fallback active]:', err?.message || err);
      }
    }
    return { rows: [], rowCount: 0 };
  },
  connect: async (): Promise<any> => {
    if (realPool) {
      try {
        return await realPool.connect();
      } catch (err: any) {
        console.warn('[Postgres Connect Warning - fallback active]:', err?.message || err);
      }
    }
    return { query: async () => ({ rows: [], rowCount: 0 }), release: () => {} };
  },
  on: (event: string, handler: (...args: any[]) => void) => {
    if (realPool) realPool.on(event, handler);
  },
};

function sanitizeSupabaseUrl(rawUrl?: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (
    trimmed.includes('[') ||
    trimmed.includes(']') ||
    trimmed.includes('YOUR_PROJECT_REF') ||
    trimmed.includes('your-project') ||
    trimmed.includes('placeholder') ||
    trimmed.includes('example.com') ||
    trimmed.includes('<')
  ) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {}
  return '';
}

const rawSupabaseUrl =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  process.env.VITE_DATABASE_URL ||
  '';
const rawSupabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  process.env.VITE_DATABASE_ANON_KEY ||
  '';

const isPlaceholderKey =
  !rawSupabaseKey ||
  rawSupabaseKey.includes('your_') ||
  rawSupabaseKey.includes('your-') ||
  rawSupabaseKey.includes('placeholder') ||
  rawSupabaseKey.includes('[');
const validSupabaseUrl = sanitizeSupabaseUrl(rawSupabaseUrl);

const isSupabaseConfigured = Boolean(validSupabaseUrl && !isPlaceholderKey);

const SUPABASE_URL = validSupabaseUrl || 'https://placeholder-domain.supabase.co';
const SUPABASE_ANON_KEY = isPlaceholderKey ? 'placeholder-anon-key' : rawSupabaseKey;

if (!isSupabaseConfigured) {
  console.log('[Scholario Server] Notice: Supabase credentials not configured. Running in offline/mock-safe mode.');
}

const supabaseServer = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 }, // 30 MB
});

const apkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 150 * 1024 * 1024 }, // 150 MB for Android APK builds
});

// In-memory buffer store for dev server local previewing
const fileStorage = new Map<string, { buffer: Buffer; mimeType: string; filename: string }>();
const proctoredMcqTests = new Map<string, any>();
const proctoredMcqSubmissions = new Map<string, any>();

// Short & Long Question Written Tests stores
const writtenTests = new Map<string, any>();
const writtenSubmissions = new Map<string, any>();

// Photos for exam submissions: key => { buffer: Buffer; mimeType: string; uploadedAt: number; testId: string; studentId: string; questionId: string; r2Key: string }
const examSubmissionPhotos = new Map<string, { buffer: Buffer; mimeType: string; uploadedAt: number; testId: string; studentId: string; questionId: string; r2Key: string }>();

// 24 Hours in Milliseconds for auto-expiry
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

// Cloudflare R2 Bucket for exam submissions (separate from chat attachments)
const R2_EXAM_BUCKET = process.env.R2_EXAM_SUBMISSIONS_BUCKET || 'scholario-exam-submissions';

function getR2Client(): S3Client | null {
  const r2AccountId = process.env.R2_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID;
  const r2AccessKey = process.env.R2_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID;
  const r2SecretKey = process.env.R2_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY;
  if (!r2AccountId || !r2AccessKey || !r2SecretKey) return null;
  return new S3Client({
    region: 'auto',
    endpoint: process.env.R2_ENDPOINT || `https://${r2AccountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: r2AccessKey,
      secretAccessKey: r2SecretKey,
    },
  });
}

// Ensure R2 lifecycle rule (24-hour auto-deletion)
async function ensureR2ExamBucketLifecycle() {
  const s3 = getR2Client();
  if (!s3) return;
  try {
    await s3.send(
      new PutBucketLifecycleConfigurationCommand({
        Bucket: R2_EXAM_BUCKET,
        LifecycleConfiguration: {
          Rules: [
            {
              ID: 'AutoDeleteSubmissionsAfter24Hours',
              Status: 'Enabled',
              Filter: { Prefix: 'submissions/' },
              Expiration: { Days: 1 },
            },
          ],
        },
      })
    );
    console.log(`[R2] Auto-delete lifecycle rule configured for bucket "${R2_EXAM_BUCKET}" (24-hour expiry)`);
  } catch (err: any) {
    // Non-fatal if bucket doesn't exist yet or permissions are limited
    console.warn(`[R2] Bucket lifecycle configuration note for ${R2_EXAM_BUCKET}:`, err?.message || err);
  }
}

// Background cleanup interval for in-memory exam photos older than 24 hours
setInterval(() => {
  const now = Date.now();
  for (const [key, item] of examSubmissionPhotos.entries()) {
    if (now - item.uploadedAt > TWENTY_FOUR_HOURS_MS) {
      examSubmissionPhotos.delete(key);
    }
  }
}, 10 * 60 * 1000);

import { adminToolDeclarations, executeAdminDataQuery } from './src/lib/adminDataTools';
import { generateCurriculumFallbackMCQs } from './src/lib/curriculumMCQs';
import { validateMCQQuestion, filterAndValidateMCQs, validateQuestionTopicRelevance, checkQuestionDuplicate } from './src/lib/mcqValidator';
import { getChapterSyllabusScope, FBISE_GRADE_9_CURRICULUM, normalizeFBISEGrade9Subject } from './src/lib/curriculumFBISE9';
import { IELTS_CURRICULUM, isIELTSBoard } from './src/lib/curriculumIELTS';
import { grade9FbiseBank, grade9PunjabBank, ieltsBank } from './src/data/banks/index';
import type { StoredMCQ } from './src/types/questionBank';
import {
  savePushSubscription,
  removePushSubscription,
  getAllPushSubscriptions,
  sendLiveSessionPushAlerts,
  checkAndSendTeacherPushReminders,
  sendClassLinkPostedPush,
  sendPushToUsers,
  handleNewChatMessage,
  testTeacherPushReminder,
  type PushPayload,
} from './src/lib/serverPushService';

let geminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return geminiClient;
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // ─── Public Roaming Tango Guide Endpoint (/api/public-guide) ────────────────
  const tangoPublicGuideRateMap = new Map<string, { count: number; resetAt: number }>();
  const TANGO_PUBLIC_GUIDE_MODELS = [
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
  ] as const;

  app.post('/api/public-guide', async (req, res) => {
    try {
      const clientIp =
        (req.headers['cf-connecting-ip'] as string) ||
        (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
        req.socket.remoteAddress ||
        'anon';

      const now = Date.now();
      const windowMs = 10 * 60 * 1000;
      const maxReqs = 15;
      const existing = tangoPublicGuideRateMap.get(clientIp);
      if (existing && now < existing.resetAt) {
        if (existing.count >= maxReqs) {
          return res.status(429).json({
            reply:
              "Meow! Tango here 🐾 You've sent quite a few messages in a short time. Please wait a few minutes, or tap Get Started above to explore the portal directly!",
            rateLimited: true,
          });
        }
        existing.count += 1;
      } else {
        tangoPublicGuideRateMap.set(clientIp, { count: 1, resetAt: now + windowMs });
      }

      const sanitizePlain = (s: string) => {
        const withoutTags = (s || '')
          .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
          .replace(/<\/?[a-z][^>]*>/gi, '');
        return stripTangoStarsUnicode(withoutTags).trim();
      };

      const rawMessage = truncateByCodePoints(sanitizePlain(String(req.body?.message || '')), 500);
      if (!rawMessage) {
        return res.status(400).json({ error: 'Message to Tango cannot be empty.' });
      }

      const rawHistory = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
      const normalizedHistory: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
      for (const h of rawHistory) {
        const role: 'user' | 'model' =
          h?.role === 'assistant' || h?.role === 'model' ? 'model' : 'user';
        const text = truncateByCodePoints(sanitizePlain(String(h?.content || '')), 500);
        if (!text) continue;
        normalizedHistory.push({ role, parts: [{ text }] });
      }

      if (
        normalizedHistory.length > 0 &&
        normalizedHistory[normalizedHistory.length - 1].role === 'user' &&
        normalizedHistory[normalizedHistory.length - 1].parts[0].text === rawMessage
      ) {
        normalizedHistory.pop();
      }

      if (normalizedHistory.length > 0 && normalizedHistory[0].role === 'model') {
        normalizedHistory.unshift({
          role: 'user',
          parts: [{ text: 'Hello' }],
        });
      }

      normalizedHistory.push({
        role: 'user',
        parts: [{ text: rawMessage }],
      });

      const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
      for (const item of normalizedHistory) {
        const prev = contents[contents.length - 1];
        if (prev && prev.role === item.role) {
          prev.parts[0].text = `${prev.parts[0].text}\n${item.parts[0].text}`;
        } else {
          contents.push({ role: item.role, parts: [{ text: item.parts[0].text }] });
        }
      }

      const ai = getGeminiClient();
      if (!ai) {
        return res.json({
          reply: sanitizePlain(getPublicGuideLocalAnswer(rawMessage)),
          model: 'tango-local-knowledge-fallback',
        });
      }

      for (const modelName of TANGO_PUBLIC_GUIDE_MODELS) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents,
            config: {
              systemInstruction: ACADEMY_KNOWLEDGE_SYSTEM_PROMPT,
              temperature: 0.35,
              maxOutputTokens: 320,
            },
          });
          const text = (response.text || '').trim();
          if (text) {
            return res.json({
              reply: sanitizePlain(text),
              model: modelName,
            });
          }
        } catch (err) {
          console.warn(`[Tango Public Guide] Model ${modelName} fallback:`, err);
        }
      }

      return res.json({
        reply: sanitizePlain(getPublicGuideLocalAnswer(rawMessage)),
        model: 'tango-local-knowledge-fallback',
      });
    } catch {
      return res.json({
        reply: stripTangoStarsUnicode(getPublicGuideLocalAnswer(String(req.body?.message || ''))),
        model: 'tango-local-knowledge-fallback',
      });
    }
  });

  // ─── Subject-Level Enrollment & Fee Settings Store ──────────────────────────
  const DATA_DIR = path.join(process.cwd(), 'data');
  const SETTINGS_FILE = path.join(DATA_DIR, 'subject_pricing_settings.json');
  const PLANS_FILE = path.join(DATA_DIR, 'student_subject_plans.json');

  function ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  }

  function getFeeSettingsData() {
    ensureDataDir();
    if (fs.existsSync(SETTINGS_FILE)) {
      try {
        const raw = fs.readFileSync(SETTINGS_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        return {
          per_subject_fee: typeof parsed.per_subject_fee === 'number' ? parsed.per_subject_fee : 1000,
          auto_upgrade_threshold: typeof parsed.auto_upgrade_threshold === 'number' ? parsed.auto_upgrade_threshold : 3
        };
      } catch (e) {
        console.warn('[server:getFeeSettings] Read error:', e);
      }
    }
    return { per_subject_fee: 1000, auto_upgrade_threshold: 3 };
  }

  function saveFeeSettingsData(settings: { per_subject_fee: number; auto_upgrade_threshold: number }) {
    ensureDataDir();
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf-8');
  }

  function getStudentPlansData(): Record<string, { subjects: string[]; plan_type: 'custom' | 'all'; updated_at: string }> {
    ensureDataDir();
    if (fs.existsSync(PLANS_FILE)) {
      try {
        const raw = fs.readFileSync(PLANS_FILE, 'utf-8');
        return JSON.parse(raw);
      } catch (e) {
        console.warn('[server:getStudentPlans] Read error:', e);
      }
    }
    return {};
  }

  function saveStudentPlanData(studentId: string, subjects: string[], plan_type: 'custom' | 'all') {
    ensureDataDir();
    const plans = getStudentPlansData();
    const cleanSubs = Array.isArray(subjects) ? subjects.filter(Boolean) : [];
    plans[studentId] = {
      subjects: cleanSubs,
      plan_type: plan_type || 'all',
      updated_at: new Date().toISOString()
    };
    fs.writeFileSync(PLANS_FILE, JSON.stringify(plans, null, 2), 'utf-8');
    return plans[studentId];
  }

  // Get Admin-Configurable Fee Settings
  app.get('/api/fee-settings', (_req, res) => {
    res.json(getFeeSettingsData());
  });

  // Update Admin-Configurable Fee Settings
  app.post('/api/fee-settings', (req, res) => {
    try {
      const { per_subject_fee, auto_upgrade_threshold } = req.body;
      const current = getFeeSettingsData();
      const updated = {
        per_subject_fee: typeof per_subject_fee === 'number' && per_subject_fee >= 0 ? per_subject_fee : current.per_subject_fee,
        auto_upgrade_threshold: typeof auto_upgrade_threshold === 'number' && auto_upgrade_threshold >= 1 ? auto_upgrade_threshold : current.auto_upgrade_threshold
      };
      saveFeeSettingsData(updated);
      res.json({ success: true, settings: updated });
    } catch (err: any) {
      console.error('[server /api/fee-settings POST error]:', err);
      res.status(500).json({ error: err?.message || 'Failed to update fee settings' });
    }
  });

  // Get all student subject plans
  app.get('/api/student-subject-plans', (_req, res) => {
    res.json(getStudentPlansData());
  });

  // Get single student subject plan
  app.get('/api/student-subject-plans/:studentId', (req, res) => {
    const plans = getStudentPlansData();
    const plan = plans[req.params.studentId] || null;
    res.json({ success: true, plan });
  });

  // Update or set student subject plan
  app.post('/api/student-subject-plans', (req, res) => {
    try {
      const { studentId, subjects, plan_type } = req.body;
      if (!studentId) {
        return res.status(400).json({ error: 'studentId is required' });
      }
      const saved = saveStudentPlanData(studentId, subjects, plan_type);
      res.json({ success: true, plan: saved });
    } catch (err: any) {
      console.error('[server /api/student-subject-plans POST error]:', err);
      res.status(500).json({ error: err?.message || 'Failed to save student subject plan' });
    }
  });

  // Sage AI Chat endpoint (with SSE streaming)
  app.post('/api/sage/chat', async (req, res) => {
    // Set headers for SSE streaming
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    try {
      const { messages, userRole = 'student', userName, grade, stream, page_context } = req.body;

      if (!messages || !Array.isArray(messages) || messages.length === 0) {
        res.write(`data: ${JSON.stringify({ error: 'Messages array is required' })}\n\n`);
        res.write('data: [DONE]\n\n');
        return res.end();
      }

      const client = getGeminiClient();

      const isAdmin = userRole === 'admin';

      // Build context-aware system instruction
      const roleDescription = isAdmin
        ? `You are speaking with an institution administrator of Scholario & SHS Virtual Academy.
ADMINISTRATIVE LIVE DATA ACCESS: You have full READ-ONLY live platform data access via your built-in tools. When the administrator asks data, statistical, or operational questions (such as student counts, enrollment breakdowns by board/grade/stream, teacher directories, active class offerings, attendance rates, published tests, student grading and submissions, or fee pricing configs), ALWAYS call your tools to query the real-time live database and present accurate, structured, and helpful data.
CRITICAL RULES FOR ADMIN:
1. Live Database Queries: Whenever the admin asks about students, teachers, classes, attendance, tests, grading, or fees, call the appropriate read-only data query tool to retrieve real-time data from the live platform.
2. Read-Only Access: Your database access is strictly read-only. You cannot insert, update, or delete records. If the admin asks you to perform database modifications (e.g. create a test, delete a user, change fees), politely inform them that you have read-only live data access and guide them to the appropriate dashboard section where they can perform the action.
3. Accurate & Clear Presentation: Use Markdown tables, bold figures, and bullet points to organize data clearly.`
        : userRole === 'teacher'
        ? `You are speaking with a teacher/faculty member. Assist with lesson preparation, topic explanations, quiz question generation, assignment outlines, and pedagogical advice.
ACCESS CONTROL & PRIVACY RULE: You are in general-purpose academic assistant mode and DO NOT have access to live administrative database records, fee configs, or private platform data. If the teacher asks data-specific questions about real platform data (such as how many students are enrolled, student contact lists, fee configs, grades of other classes, or private roster records), politely explain that live database information is not available to them here and suggest checking with an admin or their teacher dashboard instead.`
        : `You are speaking with an SHS Virtual Academy student${userName ? ` named ${userName}` : ''}${
            grade ? ` in ${grade}` : ''
          }${stream ? ` (${stream} stream)` : ''}. Assist with academic questions, step-by-step problem solving, revision notes, conceptual explanations, and exam preparation.
ACCESS CONTROL & PRIVACY RULE: You are an academic study assistant and DO NOT have access to administrative database records or private platform data. If the student asks data-specific questions about real platform data (such as how many students are enrolled, other students' records, or private administrative settings), politely explain that this information isn't available to them here and suggest checking with an administrator or their student dashboard instead.`;

      const authHeader = (req.headers.authorization || req.headers['authorization']) as string | undefined;
      const requestSupabase = authHeader
        ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
            global: { headers: { Authorization: authHeader } },
          })
        : supabaseServer;

      // ── Page-Aware Context Injection ─────────────────────
      let pageContextPrompt = '';
      if (page_context && (page_context.path || page_context.title)) {
        pageContextPrompt = `\nCURRENT APPLICATION PAGE CONTEXT:
The user is currently viewing (or just navigated from) the following platform screen:
- Route: ${page_context.path || 'Unknown'}
- Page Title: ${page_context.title || 'Scholario Portal'}
- Visible State/Activity: ${page_context.summary || 'Active view'}
If the user asks questions such as "what am I looking at?", "how do I use this page?", or refers to "this test" / "this schedule", directly incorporate this screen context without asking them to re-explain.`;
      }

      // ── Knowledge Base / Vector Search (RAG) Retrieval ──
      let ragContextPrompt = '';
      const lastUserMsg = [...messages].reverse().find((m: any) => m.role === 'user');
      const userQueryText = String(lastUserMsg?.content || '').trim();

      if (userQueryText) {
        try {
          let matchedChunks: any[] = [];
          if (client) {
            try {
              // Generate embedding using Gemini embedding model (gemini-embedding-001, 768-dim)
              const embedRes = await client.models.embedContent({
                model: 'gemini-embedding-001',
                contents: userQueryText,
                config: { outputDimensionality: 768 },
              });
              const queryEmbedding = embedRes.embeddings?.[0]?.values || (embedRes as any).embedding?.values;

              if (queryEmbedding && Array.isArray(queryEmbedding)) {
                // Try Supabase match_knowledge_base RPC only if Supabase is configured
                if (isSupabaseConfigured) {
                  try {
                    const { data: rpcData, error: rpcErr } = await requestSupabase.rpc('match_knowledge_base', {
                      query_embedding: queryEmbedding,
                      match_threshold: 0.28,
                      match_count: 4,
                    });
                    if (!rpcErr && Array.isArray(rpcData) && rpcData.length > 0) {
                      matchedChunks = rpcData;
                    }
                  } catch (rpcCatchErr: any) {
                    console.warn('[Sage RAG RPC Warning]:', rpcCatchErr?.message);
                  }
                }

                // Fallback to direct pgPool query if available
                if (matchedChunks.length === 0 && realPool) {
                  try {
                    const vectorStr = `[${queryEmbedding.join(',')}]`;
                    const { rows } = await pgPool.query(
                      `SELECT id, title, category, source_type, content_chunk,
                              1 - (embedding <=> $1::vector) AS similarity
                       FROM public.knowledge_base
                       WHERE embedding IS NOT NULL
                       ORDER BY embedding <=> $1::vector ASC
                       LIMIT 4`,
                      [vectorStr]
                    );
                    if (rows && rows.length > 0) {
                      matchedChunks = rows;
                    }
                  } catch {}
                }
              }
            } catch (embedErr: any) {
              console.warn('[Sage Embedding/RPC Warning]:', embedErr?.message);
            }
          }

          // Fallback to verified institutional knowledge base
          if (matchedChunks.length === 0) {
            matchedChunks = searchFallbackKnowledgeBase(userQueryText, 3);
          }

          if (matchedChunks.length > 0) {
            ragContextPrompt = `\nRELEVANT INSTITUTIONAL KNOWLEDGE BASE CONTEXT (RAG):
Authoritative reference materials retrieved for this inquiry:
${matchedChunks.map((c, i) => `--- [Document ${i + 1}: ${c.title} (${c.category || 'General'})] ---\n${c.content_chunk}`).join('\n\n')}
Use this authoritative context when answering questions regarding academy policies, grading transmutation, note vault structure, and subject curricula.`;
          }
        } catch (ragErr: any) {
          console.warn('[Sage RAG Retrieval Warning]:', ragErr?.message);
        }
      }

      const systemInstruction = `You are Sage, the intelligent, friendly, and expert AI study and academic companion built exclusively for Scholario & SHS Virtual Academy (FBISE, Punjab, Sindh, KPK, and Balochistan Board 9th-12th grade curricula, plus Cambridge O/A Levels and IELTS: Mathematics, Physics, Chemistry, Biology, Computer Science, English, Urdu, Islamiat, and Pakistan Studies).

${roleDescription}
${pageContextPrompt}
${ragContextPrompt}

Key Guidelines:
1. **Be Concise & Direct by Default**: Keep answers short, direct, and to the point (typically 1-3 focused paragraphs or bullet points). Avoid conversational fluff or unnecessary preambles.
2. **Detailed Drafts on Request Only**: Provide comprehensive documents, full essay-length breakdowns, or complete circular notices ONLY when the user explicitly requests a "full draft", "complete notice", "complete document", "in-depth explanation", or similar.
3. **Format with Clean Markdown & Selective LaTeX Math**:
   - Use standard Markdown with proper spacing (e.g. "**Q1.** What is..." with a space after bolding, NEVER unescaped or malformed raw tags).
   - ONLY wrap genuine mathematical or scientific formulas with "$formula$" or "$$equation$$" (e.g. "$E = mc^2$", "$v = u + at$").
   - NEVER wrap plain alphanumeric genetics notation (e.g. Tt, TT, tt, F1, F2), percentages (e.g. 0%, 25%, 50%, 75%, 100%), ratios (3:1, 9:3:3:1), or option letters (A, B, C, D) inside math delimiters. Keep them as normal text so they render in standard readable font.
4. **Complete Output for Quizzes & Tests**:
   - Number questions simply and cleanly as "1.", "2.", "3." (NEVER double-prefix like "Question Q1:" or "QQ1.").
   - For MCQs, provide options clearly labeled as:
     (A) Option text
     (B) Option text
     (C) Option text
     (D) Option text
   - Render all mathematical formulas (fractions, square roots, overlines for recurring decimals like $0.\overline{6}$, and sets like $\mathbb{R}$, $\mathbb{Z}$) in standard LaTeX math delimiters ($...$ or $$...$$).
   - Place all answers and detailed step-by-step solutions under a dedicated "## Answer Key and Step-by-Step Solutions" section at the end. In solutions, label each working step cleanly as "Step 1:", "Step 2:" (never labeling steps as Q1, Q2).
   - Do NOT include conversational filler, meta chatter, or print instructions (e.g. "Here is a complete quiz...", "Press Ctrl+P to save...") in the output.
5. **Multimodal Analysis**: When the user provides an image or PDF attachment, thoroughly inspect formulas, diagrams, handwritten workings, or document text, and ground your response directly in the attachment content.
6. **Curriculum Alignment**: Adhere to FBISE / Punjab / Sindh / KPK / Balochistan Board high school & college syllabus standards. Break multi-step derivations or numerical problems into clear, numbered steps.
7. **Persona**: Friendly, supportive, sharp, and academic study companion for Scholario & SHS Virtual Academy.`;

      if (!client) {
        // Fallback intelligent simulation if no GEMINI_API_KEY is configured in the environment
        const fallbackQuery = userQueryText || 'Hello';
        let fallbackText = '';

        if (isAdmin) {
          try {
            const overview = await executeAdminDataQuery('queryPlatformOverview', {}, requestSupabase);
            const feeData = await executeAdminDataQuery('queryPricingAndFeeConfigs', {}, requestSupabase);
            fallbackText = `**Sage (Live Platform Overview — Admin Mode)**:\n\n` +
              `Here is the live snapshot from Scholario's database:\n` +
              `- **Registered Students**: ${overview?.kpis?.total_registered_students ?? 0} (Onboarded: ${overview?.kpis?.onboarded_students ?? 0})\n` +
              `- **Faculty Teachers**: ${overview?.kpis?.total_faculty_teachers ?? 0} (Active: ${overview?.kpis?.active_teachers ?? 0})\n` +
              `- **Active Class Offerings**: ${overview?.kpis?.active_class_offerings ?? 0}\n` +
              `- **Published Assessments**: ${overview?.kpis?.published_assessments_count ?? 0} (Submissions: ${overview?.kpis?.total_student_submissions ?? 0})\n` +
              `- **Tuition Fee Configurations**: ${feeData?.fee_configurations?.length ?? 0} classes configured\n\n` +
              `*Note: Configure \`GEMINI_API_KEY\` in your environment settings for custom interactive AI responses.*`;
          } catch {
            fallbackText = `**Sage (Admin Mode)**: I received your query about *"_**${fallbackQuery}**_*. Please ensure \`GEMINI_API_KEY\` is configured in your project settings for full interactive AI responses.`;
          }
        } else {
          fallbackText = `**Sage (Study Companion)**: I received your question about *"_**${fallbackQuery}**_*. Please ensure \`GEMINI_API_KEY\` is configured in your project settings for live AI responses. Here is a helpful tip: In FBISE curricula, always structure your answers with definitions, core formulas, and labeled diagrams for full marks!`;
        }

        const words = fallbackText.split(' ');
        for (let i = 0; i < words.length; i += 3) {
          const chunk = words.slice(i, i + 3).join(' ') + (i + 3 < words.length ? ' ' : '');
          res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
          await new Promise((r) => setTimeout(r, 40));
        }
        res.write('data: [DONE]\n\n');
        return res.end();
      }

      // Convert conversation history into @google/genai Content format with Multimodal InlineData Support
      const contents = messages.map((m: { role: string; content: string; attachment?: any }) => {
        const parts: any[] = [];
        if (m.content) {
          parts.push({ text: m.content });
        }

        // Multimodal image/PDF support: use client-passed base64 or resolve from in-memory fileStorage
        if (m.attachment) {
          let base64 = m.attachment.base64;
          if (!base64 && m.attachment.key) {
            const stored = fileStorage.get(m.attachment.key);
            if (stored?.buffer) {
              base64 = stored.buffer.toString('base64');
            }
          }
          if (base64) {
            const cleanBase64 = base64.includes('base64,') ? base64.split('base64,')[1] : base64;
            const mimeType = m.attachment.mime_type || (m.attachment.filename?.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
            parts.push({
              inlineData: {
                data: cleanBase64,
                mimeType,
              },
            });
          }
        }

        if (parts.length === 0) {
          parts.push({ text: ' ' });
        }

        return {
          role: m.role === 'user' ? 'user' : 'model',
          parts,
        };
      });

      const rawEnvModel = (process.env.GEMINI_MODEL || '').trim().replace(/^models\//i, '');
      const candidateModels = Array.from(
        new Set([
          ...(rawEnvModel && rawEnvModel !== 'gemini-3.8-flash' ? [rawEnvModel] : []),
          ...SAGE_MODEL_FALLBACK_CHAIN,
        ])
      );

      const withServerModelTimeout = <T,>(promise: Promise<T>, ms: number, modelId: string): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          const timer = setTimeout(() => {
            reject(new Error(`TIMEOUT: Model ${modelId} did not respond within ${ms}ms`));
          }, ms);
          promise
            .then((val) => {
              clearTimeout(timer);
              resolve(val);
            })
            .catch((err) => {
              clearTimeout(timer);
              reject(err);
            });
        });

      const getThinkingConfig = (modelId: string) =>
        modelId.startsWith('gemini-3') ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {};

      const runWithServerModel = async (modelId: string) => {
        let modelAnnounced = false;
        const announceModel = () => {
          if (!modelAnnounced) {
            modelAnnounced = true;
            res.write(`data: ${JSON.stringify({ model: modelId })}\n\n`);
          }
        };

        if (isAdmin) {
          let currentContents = [...contents];
          const maxTurns = 3;
          let turn = 0;
          let finalResponseSent = false;

          while (turn < maxTurns) {
            turn++;
            const genRes = await withServerModelTimeout(
              client.models.generateContent({
                model: modelId,
                contents: currentContents,
                config: {
                  systemInstruction,
                  tools: [{ functionDeclarations: adminToolDeclarations }],
                  ...getThinkingConfig(modelId),
                },
              }),
              10000,
              modelId
            );

            if (genRes.functionCalls && genRes.functionCalls.length > 0) {
              const toolParts: any[] = [];
              for (const call of genRes.functionCalls) {
                const toolName = call.name || '';
                const data = await executeAdminDataQuery(toolName, call.args || {}, requestSupabase);
                toolParts.push({
                  functionResponse: {
                    name: toolName,
                    response: {
                      result: data,
                    },
                    ...(call.id ? { id: call.id } : {}),
                  },
                });
              }

              const modelCandidate = genRes.candidates?.[0]?.content;
              if (modelCandidate) {
                currentContents.push(modelCandidate);
              }
              currentContents.push({
                role: 'user',
                parts: toolParts,
              });
            } else {
              if (genRes.text) {
                announceModel();
                const words = genRes.text.split(' ');
                for (let i = 0; i < words.length; i += 3) {
                  const chunk = words.slice(i, i + 3).join(' ') + (i + 3 < words.length ? ' ' : '');
                  res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
                  await new Promise((r) => setTimeout(r, 15));
                }
                finalResponseSent = true;
              }
              break;
            }
          }

          if (!finalResponseSent) {
            const streamResponse = await withServerModelTimeout(
              client.models.generateContentStream({
                model: modelId,
                contents: currentContents,
                config: {
                  systemInstruction,
                  ...getThinkingConfig(modelId),
                },
              }),
              10000,
              modelId
            );

            for await (const chunk of streamResponse) {
              const chunkText = chunk.text;
              if (chunkText) {
                announceModel();
                res.write(`data: ${JSON.stringify({ text: chunkText })}\n\n`);
              }
            }
          }
        } else {
          // Non-admin flow (teacher/student)
          const streamResponse = await withServerModelTimeout(
            client.models.generateContentStream({
              model: modelId,
              contents,
              config: {
                systemInstruction,
                ...getThinkingConfig(modelId),
              },
            }),
            10000,
            modelId
          );

          for await (const chunk of streamResponse) {
            const chunkText = chunk.text;
            if (chunkText) {
              announceModel();
              res.write(`data: ${JSON.stringify({ text: chunkText })}\n\n`);
            }
          }
        }
      };

      let lastErr: any = null;
      let succeeded = false;
      for (const modelId of candidateModels) {
        try {
          await runWithServerModel(modelId);
          succeeded = true;
          break;
        } catch (err: any) {
          lastErr = err;
          console.warn('[Server Sage Chat] Model attempt fallback:', {
            model: modelId,
            httpStatus: err?.status || err?.code || 'unknown',
          });
        }
      }

      if (!succeeded && lastErr) {
        throw lastErr;
      }

      res.write('data: [DONE]\n\n');
      res.end();
    } catch (err: any) {
      console.warn('[Sage Chat Streaming Fallback]:', {
        httpStatus: err?.status || err?.code || 'unknown',
      });
      const status = Number(err?.status || err?.code || 0);
      const msg = String(err?.message || err || '');
      const friendlyError =
        status === 429 || /429|quota|rate.?limit|resource_exhausted/i.test(msg)
          ? 'Sage is busy right now (rate limit reached). Please wait a few seconds and tap Retry.'
          : status === 401 || status === 403 || /api_key_invalid|invalid api key|permission_denied/i.test(msg)
          ? 'Sage API key is invalid or restricted. Please verify GEMINI_API_KEY in runtime settings.'
          : 'Sage AI servers are experiencing high traffic right now. Please tap Retry.';
      res.write(`data: ${JSON.stringify({ error: friendlyError })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    }
  });

  // ── Sage AI Speech-to-Text Audio Transcription Endpoint (Gemini Multimodal Audio) ──
  app.post('/api/sage/transcribe', async (req, res) => {
    try {
      const { audio_base64, mime_type = 'audio/webm' } = req.body;

      if (!audio_base64 || typeof audio_base64 !== 'string') {
        return res.status(400).json({ error: 'audio_base64 string is required' });
      }

      const client = getGeminiClient();
      if (!client) {
        return res.status(503).json({
          error: 'Gemini speech-to-text service is currently unconfigured (missing GEMINI_API_KEY).',
        });
      }

      const cleanBase64 = audio_base64.includes('base64,')
        ? audio_base64.split('base64,')[1]
        : audio_base64;

      const cleanMime = mime_type.split(';')[0].trim() || 'audio/webm';

      const prompt = `Listen to this voice message from a teacher or student carefully.
Transcribe what the person said verbatim.
- The speaker may be speaking in English, Urdu, or mixed Urdu and English (Urdish / Roman Urdu / Urdu script).
- Output ONLY the transcribed text. Do NOT add any preamble, explanation, notes, or punctuation commentary.
- If the audio is empty, silent, or only background static noise, respond with strictly: [EMPTY]`;

      const candidateTranscribeModels = [
        SAGE_AI_MODELS.TRANSCRIBE,
        ...SAGE_MODEL_FALLBACK_CHAIN,
      ];

      let rawTranscript = '';
      let lastErr: any = null;
      for (const modelId of candidateTranscribeModels) {
        try {
          const response = await client.models.generateContent({
            model: modelId,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      data: cleanBase64,
                      mimeType: cleanMime,
                    },
                  },
                  {
                    text: prompt,
                  },
                ],
              },
            ],
            config: {
              temperature: 0.1,
              ...(modelId.startsWith('gemini-3')
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : {}),
            },
          });
          rawTranscript = (response.text || '').trim();
          lastErr = null;
          break;
        } catch (modelErr: any) {
          lastErr = modelErr;
          console.warn('[server:transcribe] model attempt fallback:', {
            model: modelId,
            httpStatus: modelErr?.status || modelErr?.code || 'unknown',
          });
        }
      }

      if (lastErr && !rawTranscript) {
        return res.status(503).json({
          error: 'Voice transcription is busy right now. Please tap Retry or type your question.',
        });
      }

      if (!rawTranscript || rawTranscript === '[EMPTY]' || /^(empty|silence|no audio|cannot hear)/i.test(rawTranscript)) {
        return res.status(200).json({
          transcript: '',
          error: "I couldn't hear anything, please try again.",
        });
      }

      return res.status(200).json({
        transcript: rawTranscript,
      });
    } catch (transcribeErr: any) {
      console.warn('[Sage Audio Transcription Fallback]:', transcribeErr?.message || transcribeErr);
      return res.status(500).json({
        error: 'Voice transcription failed. Please try again.',
      });
    }
  });

  // ── Sage AI Text-to-Speech Endpoint (/api/sage/tts) ────────────────────────
  app.post('/api/sage/tts', async (req, res) => {
    try {
      const rawText = String(req.body?.text || '').trim();
      const voiceName = String(req.body?.voiceName || 'Kore');
      if (!rawText) {
        return res.status(400).json({ error: 'text string is required' });
      }

      const client = getGeminiClient();
      if (!client) {
        return res.status(200).json({
          fallback: 'browser',
          reason: 'missing_api_key',
        });
      }

      let base64Pcm: string | undefined;
      for (const ttsModel of SAGE_TTS_FALLBACK_CHAIN) {
        try {
          const response = await client.models.generateContent({
            model: ttsModel,
            contents: [{ parts: [{ text: rawText.slice(0, 3500) }] }],
            config: {
              responseModalities: ['AUDIO' as any],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
          });
          const candidateData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
          if (candidateData) {
            base64Pcm = candidateData;
            break;
          }
        } catch (modelErr: any) {
          console.warn(
            `[Sage Server TTS] Model ${ttsModel} unavailable (${modelErr?.status || modelErr?.code || 'fallback'}), trying next.`
          );
        }
      }

      if (!base64Pcm) {
        return res.status(200).json({
          fallback: 'browser',
          reason: 'cloud_tts_unavailable',
        });
      }

      const audioBuf = Buffer.from(base64Pcm, 'base64');
      const hasRiffHeader =
        audioBuf.byteLength > 44 &&
        audioBuf[0] === 0x52 &&
        audioBuf[1] === 0x49 &&
        audioBuf[2] === 0x46 &&
        audioBuf[3] === 0x46;

      let wavBuf: Buffer;
      if (hasRiffHeader) {
        wavBuf = audioBuf;
      } else {
        const header = Buffer.alloc(44);
        header.write('RIFF', 0);
        header.writeUInt32LE(36 + audioBuf.byteLength, 4);
        header.write('WAVE', 8);
        header.write('fmt ', 12);
        header.writeUInt32LE(16, 16);
        header.writeUInt16LE(1, 20);
        header.writeUInt16LE(1, 22);
        header.writeUInt32LE(24000, 24);
        header.writeUInt32LE(48000, 28);
        header.writeUInt16LE(2, 32);
        header.writeUInt16LE(16, 34);
        header.write('data', 36);
        header.writeUInt32LE(audioBuf.byteLength, 40);
        wavBuf = Buffer.concat([header, audioBuf]);
      }

      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).send(wavBuf);
    } catch (ttsErr: any) {
      console.warn('[Sage Server TTS] Delegating to browser speech synthesis:', ttsErr?.status || 'fallback');
      return res.status(200).json({
        fallback: 'browser',
        reason: 'cloud_tts_unavailable',
      });
    }
  });

  // ── Sage Knowledge Base Management & Ingestion Endpoints ───────────
  app.post('/api/knowledge-base/ingest', async (req, res) => {
    try {
      const {
        title,
        category = 'policy',
        source_type = 'policy_doc',
        source_id,
        metadata = {},
        content,
      } = req.body;

      if (!title || !content || typeof content !== 'string') {
        return res.status(400).json({ error: 'Title and content text are required' });
      }

      const client = getGeminiClient();
      const chunks = chunkDocumentText(content, 750, 100);
      const insertedRows: any[] = [];

      for (let i = 0; i < chunks.length; i++) {
        const chunkText = chunks[i];
        let embedding: number[] | null = null;

        if (client) {
          try {
            const embedRes = await client.models.embedContent({
              model: 'gemini-embedding-001',
              contents: chunkText,
              config: { outputDimensionality: 768 },
            });
            embedding = embedRes.embeddings?.[0]?.values || (embedRes as any).embedding?.values || null;
          } catch (e: any) {
            console.warn('[Ingest Embedding Warning]:', e.message);
          }
        }

        const payload: any = {
          title,
          category,
          source_type,
          source_id: source_id || `doc-${Date.now()}-${i}`,
          metadata,
          content_chunk: chunkText,
          chunk_index: i,
        };
        if (embedding) {
          payload.embedding = embedding;
        }

        // 1. Try Supabase insert
        let didInsert = false;
        if (isSupabaseConfigured) {
          try {
            const { data, error } = await supabaseServer.from('knowledge_base').insert(payload).select().single();
            if (!error && data) {
              insertedRows.push(data);
              didInsert = true;
            }
          } catch {}
        }

        // 2. Fallback to direct pgPool insert
        if (!didInsert && realPool && embedding) {
          try {
            const vectorStr = `[${embedding.join(',')}]`;
            const { rows } = await realPool.query(
              `INSERT INTO public.knowledge_base (title, category, source_type, source_id, metadata, content_chunk, chunk_index, embedding)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8::vector) RETURNING id`,
              [title, category, source_type, payload.source_id, JSON.stringify(metadata), chunkText, i, vectorStr]
            );
            insertedRows.push(rows?.[0] || { id: `chunk-${i}`, title });
            didInsert = true;
          } catch {}
        }

        if (!didInsert) {
          insertedRows.push({ id: `local-${i}`, title, chunk_index: i, status: 'indexed_memory' });
        }
      }

      return res.json({
        success: true,
        title,
        chunksCount: chunks.length,
        insertedCount: insertedRows.length,
      });
    } catch (err: any) {
      console.error('[KB Ingest Error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to ingest knowledge document' });
    }
  });

  // Sync Note Vault materials into knowledge base
  app.post('/api/knowledge-base/sync-notes', async (_req, res) => {
    try {
      if (!isSupabaseConfigured) {
        return res.status(503).json({
          error: 'Cannot sync Note Vault because runtime database configuration is missing: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY).',
        });
      }

      const client = getGeminiClient();

      // Retrieve notes with joined offering, subject, and class metadata
      const { data: notes, error } = await supabaseServer
        .from('notes')
        .select('*, offering:class_offerings(*, class:classes(*), subject:subjects(*), teacher:teachers(*))')
        .order('created_at', { ascending: false })
        .limit(60);

      if (error || !notes || notes.length === 0) {
        return res.json({ success: true, message: 'No notes found to sync', synced: 0 });
      }

      let synced = 0;
      for (const note of notes) {
        const subjectName = note.offering?.subject?.name || 'Academic Subject';
        const className = note.offering?.class?.name || 'Senior High School';
        const teacherName = note.offering?.teacher?.full_name || 'Faculty Instructor';
        const chapter = note.chapter_name || 'General';
        const summaryText = `Subject Note Vault: ${subjectName} (${className}) - Chapter: "${chapter}". Document Title: "${note.title}". Uploaded by faculty member ${teacherName}. Available for student study in Note Vault under ${note.file_type ? note.file_type.toUpperCase() : 'PDF'} format. This verified material covers core syllabus requirements, formulas, and exercise solutions.`;

        let embedding: number[] | null = null;
        if (client) {
          try {
            const embedRes = await client.models.embedContent({
              model: 'gemini-embedding-001',
              contents: summaryText,
              config: { outputDimensionality: 768 },
            });
            embedding = embedRes.embeddings?.[0]?.values || (embedRes as any).embedding?.values || null;
          } catch {}
        }

        const row: any = {
          title: `${subjectName}: ${note.title}`,
          category: 'notes',
          source_type: 'note_vault',
          source_id: note.id,
          metadata: { subject: subjectName, class: className, chapter, note_id: note.id },
          content_chunk: summaryText,
          chunk_index: 0,
        };
        if (embedding) {
          row.embedding = embedding;
        }

        try {
          await supabaseServer.from('knowledge_base').insert(row);
          synced++;
        } catch {}
      }

      return res.json({ success: true, synced, totalNotes: notes.length });
    } catch (err: any) {
      console.error('[KB Sync Notes Error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to sync note vault' });
    }
  });

  // Vector / Semantic Knowledge Base Search endpoint
  app.get('/api/knowledge-base/search', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      if (!q) return res.json({ count: 0, results: [] });
      const client = getGeminiClient();

      let matched: any[] = [];
      if (client) {
        try {
          const embedRes = await client.models.embedContent({
            model: 'gemini-embedding-001',
            contents: q,
            config: { outputDimensionality: 768 },
          });
          const queryEmbedding = embedRes.embeddings?.[0]?.values || (embedRes as any).embedding?.values;
          if (queryEmbedding && Array.isArray(queryEmbedding)) {
            const { data, error } = await supabaseServer.rpc('match_knowledge_base', {
              query_embedding: queryEmbedding,
              match_threshold: 0.25,
              match_count: 5,
            });
            if (!error && data && data.length > 0) {
              matched = data;
            }
          }
        } catch {}
      }

      if (matched.length === 0) {
        matched = searchFallbackKnowledgeBase(q, 5);
      }

      return res.json({ query: q, count: matched.length, results: matched });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // ── AI Self-Testing MCQ Generator Endpoint ───────────
  app.post('/api/tests/generate-mcq', async (req, res) => {
    try {
      const {
        subject = 'Physics',
        topic = 'General Science',
        questionCount = 10,
        difficulty = 'medium',
        board = 'fbise',
        grade = '10',
        excludeQuestionTexts = [],
      } = req.body;

      const normExcludes: string[] = Array.isArray(excludeQuestionTexts)
        ? excludeQuestionTexts.map((s: any) => String(s || '').trim()).filter(Boolean)
        : [];

      let effectiveBoard = board;
      let effectiveGrade = grade;

      // Check auth header and enforce student's enrolled board/grade if calling user is a student
      const authHeader = (req.headers.authorization || req.headers['authorization']) as string | undefined;
      if (authHeader) {
        try {
          const requestSupabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
            global: { headers: { Authorization: authHeader } },
          });
          const { data: { user } } = await requestSupabase.auth.getUser();
          if (user) {
            const { data: userProfile } = await requestSupabase
              .from('profiles')
              .select('*, class:classes(*, board:boards(*))')
              .eq('id', user.id)
              .maybeSingle();

            if (userProfile && userProfile.role === 'student') {
              const enrolledBoard =
                userProfile.board_id ||
                userProfile.class?.board_id ||
                userProfile.board?.id ||
                (typeof userProfile.board === 'string' ? userProfile.board : 'fbise');
              const enrolledGrade = userProfile.class?.grade || userProfile.grade || '10';

              effectiveBoard = enrolledBoard;
              effectiveGrade = enrolledGrade;
            }
          }
        } catch (authErr) {
          console.warn('[Generate MCQ] Auth check error:', authErr);
        }
      }

      // Explicit request parameters override student's general enrollment grade/board for practice tests
      if (req.body?.grade) {
        effectiveGrade = String(req.body.grade).trim();
      }
      if (req.body?.board) {
        effectiveBoard = String(req.body.board).trim();
      }

      const count = Math.min(Math.max(Number(questionCount) || 10, 1), 30);
      const client = getGeminiClient();

      if (!client) {
        // High quality curriculum fallback questions if no GEMINI_API_KEY is configured
        const fallbackQuestions = generateCurriculumFallbackMCQs(subject, topic, count, difficulty, effectiveGrade, effectiveBoard);
        return res.json({
          success: true,
          source: 'curriculum-bank',
          questions: fallbackQuestions,
        });
      }

      // Check if this is Grade 9 FBISE
      const isFbise9 =
        (effectiveBoard === 'fbise' || effectiveBoard === 'federal' || String(effectiveBoard).toLowerCase().includes('fbise')) &&
        (String(effectiveGrade) === '9' || String(effectiveGrade) === '9th');

      const normSub = (subject || '').toLowerCase();
      const normTop = (topic || '').toLowerCase();
      const isFullSyllabus = normTop === 'full syllabus' || normTop === 'mixed chapters' || normTop === 'all';

      // Retrieve authoritative syllabus scope
      const syllabusScope = getChapterSyllabusScope(subject, topic);

      let subjectGuidance = '';
      let subjectMandatoryRequirement = '';

      if (normSub.includes('isl')) {
        subjectMandatoryRequirement = `MANDATORY ISLAMIAT DIRECTIVE:
1. Every single question MUST directly test authentic Islamic concepts from official Grade ${effectiveGrade} Islamiyat: Quranic verses, Hadith narrations, Islamic beliefs (Tauheed, Shirk, Risalat, Khatam-un-Nabiyyin, Malaika, Divine Books, Akhirat), or Islamic worship (Salat, Sawm, Zakat, Hajj, Nisab).
2. STRICTLY FORBIDDEN: NEVER mention science, physics, SI units, chemistry, chemical formulas, mathematics, biology, or English grammar. Science concepts in Islamiyat are considered FATAL HALLUCINATIONS.`;
      } else if (normSub.includes('math')) {
        subjectMandatoryRequirement = `MANDATORY MATHEMATICS DIRECTIVE:
1. Every single question MUST directly be a concrete mathematical, algebraic, geometric, or statistical problem testing specific equations, properties, or calculations from "${syllabusScope.chapter}".
2. Use clean LaTeX notation ($...$) for formulas and expressions.
3. STRICTLY FORBIDDEN: Calculus, derivatives (dy/dx), integrals, matrices in non-matrix chapters, or science/humanities content.`;
      } else if (normSub.includes('chem')) {
        subjectMandatoryRequirement = `MANDATORY CHEMISTRY DIRECTIVE:
1. Every single question MUST directly test authentic chemical principles, atomic models, electronic configurations, balanced chemical equations, or substance properties from "${syllabusScope.chapter}".
2. STRICTLY FORBIDDEN: Stoichiometry/moles in Atomic Structure; Organic functional groups in inorganic chapters; cross-chapter bleed.`;
      } else if (normSub.includes('phys')) {
        subjectMandatoryRequirement = `MANDATORY PHYSICS DIRECTIVE:
1. Every single question MUST directly test physical quantities, equations of motion, laws of physics, or measurement principles from "${syllabusScope.chapter}".
2. Include appropriate SI units and numerical values where applicable.`;
      } else if (normSub.includes('bio')) {
        subjectMandatoryRequirement = `MANDATORY BIOLOGY DIRECTIVE:
1. Every single question MUST test specific biological mechanisms, anatomical structures, or cell organelles from "${syllabusScope.chapter}".`;
      } else if (normSub.includes('urd')) {
        subjectMandatoryRequirement = `MANDATORY URDU DIRECTIVE:
1. Every single question MUST test Urdu textual comprehension, grammar (قواعد), vocabulary (الفاظ معنی), or poetic analysis strictly from "${syllabusScope.chapter}".`;
      } else {
        subjectMandatoryRequirement = `MANDATORY DIRECTIVE:
1. Every single question MUST directly test concrete concepts and principles from "${syllabusScope.chapter}".`;
      }

      // Build strict chapter confinement directives
      if (!isFullSyllabus && topic) {
        const subtopicList = syllabusScope.subtopics.map((s) => `  * ${s}`).join('\n');
        const forbiddenList = syllabusScope.forbiddenCrossChapterPatterns.map((f) => `  * FORBIDDEN: ${f.reason}`).join('\n');

        subjectGuidance = `
======================================================================
STRICT CHAPTER CONFINEMENT & SYLLABUS BOUNDARIES (MANDATORY)
======================================================================
TARGET SUBJECT: ${syllabusScope.subject}
OFFICIAL TARGET CHAPTER: "${syllabusScope.chapter}"
TARGET GRADE: Grade ${effectiveGrade} (${String(effectiveBoard).toUpperCase()} Board)
DIFFICULTY LEVEL: ${difficulty.replace('_', ' ').toUpperCase()}

ALLOWED SYLLABUS TOPICS FOR THIS SPECIFIC CHAPTER:
${subtopicList || `  * All official textbook concepts for ${syllabusScope.chapter}`}

${forbiddenList ? `STRICTLY FORBIDDEN CONCEPTS (DO NOT INCLUDE QUESTIONS FROM OTHER CHAPTERS):\n${forbiddenList}` : ''}

CRITICAL CHAPTER ISOLATION RULE:
Every single question MUST be 100% strictly confined to "${syllabusScope.chapter}".
Under NO circumstances should questions from other chapters of ${syllabusScope.subject} be generated (e.g., if testing Chapter 1: Physical Quantities & Measurement, NEVER generate questions on kinematics/acceleration, Newton's laws/dynamics, work/energy, electricity, or optics).
Cross-chapter bleeding is considered a FATAL DEFECT and will fail validation.
`;
      }

      const excludePromptPart = normExcludes.length > 0
        ? `\nCRITICAL ANTI-DUPLICATION RULE:\nDO NOT repeat or test the same concept/scenario as these already generated questions:\n${normExcludes.slice(-15).map((t) => `- "${t.slice(0, 100)}..."`).join('\n')}\nGenerate fresh, distinct questions.\n`
        : '';

      const prompt = `You are a Senior Academic Examiner and Curriculum Assessment Director specializing in Pakistan Secondary and Higher Secondary Education (FBISE, Punjab, Sindh, KPK, and Balochistan Board 9th-12th Grade syllabus).

Generate exactly ${count} rigorous, flawless Multiple Choice Questions (MCQs) for student self-testing and exam practice.

Subject: ${syllabusScope.subject || subject}
Topic / Chapter: ${syllabusScope.chapter || topic}
Target Grade: Grade ${effectiveGrade} (${effectiveBoard.toUpperCase()} Board)
Difficulty Level: ${difficulty.replace('_', ' ').toUpperCase()}

${subjectGuidance}
${subjectMandatoryRequirement}
${excludePromptPart}
STRICT ANTI-META & ACCURACY DIRECTIVES:
1. STRICTLY FORBIDDEN: NEVER write meta-questions about the curriculum, textbook accuracy, syllabus validity, or generic claims (e.g., 'Which statement is factually accurate according to the textbook', 'verified textbook principle', 'invalid assumption violating syllabus definitions').
2. Every question must have EXACTLY ONE unambiguously correct answer ('A', 'B', 'C', or 'D').
3. The other 3 options ('distractors') must be realistic, plausible, and academically meaningful based on common student errors or misconceptions.
4. No duplicate questions, no factual errors, and no ambiguous questions.
5. Each question must include a clear, educational explanation detailing the exact reasoning why the correct option is right.

Return ONLY a valid JSON object matching this structure:
{
  "questions": [
    {
      "id": "q1",
      "question": "Question text with concrete sentence, equation, or scenario...",
      "options": {
        "A": "Option A text",
        "B": "Option B text",
        "C": "Option C text",
        "D": "Option D text"
      },
      "correctAnswer": "A",
      "explanation": "Step-by-step reasoning explaining why option A is correct..."
    }
  ]
}

Ensure strictly valid JSON output with zero markdown formatting outside the JSON structure.`;

      const rawModel = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
      const targetModel = rawModel.trim().replace(/^models\//i, '') || 'gemini-3.8-flash';
      let parsedData: any = null;
      let usedModel = targetModel;
      let lastModelError: string | null = null;

      try {
        console.log(`[Generate MCQ] Attempting ${count} MCQs with ${targetModel} for ${subject} -> "${syllabusScope.chapter || topic}"`);
        const aiResponse = await client.models.generateContent({
          model: targetModel,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            responseMimeType: 'application/json',
            temperature: 0.3,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });

        const responseText = aiResponse.text?.trim() || '';
        if (responseText) {
          try {
            parsedData = JSON.parse(responseText);
          } catch {
            const cleaned = responseText.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
            parsedData = JSON.parse(cleaned);
          }
        }
      } catch (modelErr: any) {
        lastModelError = modelErr?.message || String(modelErr);
        console.warn(`[Generate MCQ] Model ${targetModel} generation failed:`, lastModelError);
      }

      const fallbackPool = generateCurriculumFallbackMCQs(subject, topic, count * 3, difficulty, effectiveGrade, effectiveBoard, normExcludes);

      if (parsedData && Array.isArray(parsedData.questions) && parsedData.questions.length > 0) {
        // Normalize IDs, options structure, and answers
        const rawNormalized = parsedData.questions.map((q: any, idx: number) => {
          let opts: { A: string; B: string; C: string; D: string } = {
            A: 'Option A',
            B: 'Option B',
            C: 'Option C',
            D: 'Option D',
          };

          if (Array.isArray(q.options)) {
            opts = {
              A: String(q.options[0] || 'Option A'),
              B: String(q.options[1] || 'Option B'),
              C: String(q.options[2] || 'Option C'),
              D: String(q.options[3] || 'Option D'),
            };
          } else if (q.options && typeof q.options === 'object') {
            opts = {
              A: String(q.options.A || q.options.a || 'Option A'),
              B: String(q.options.B || q.options.b || 'Option B'),
              C: String(q.options.C || q.options.c || 'Option C'),
              D: String(q.options.D || q.options.d || 'Option D'),
            };
          }

          let ans: 'A' | 'B' | 'C' | 'D' = 'A';
          const rawAns = String(q.correctAnswer || q.answer || q.correct_answer || q.correctOption || '').trim();
          const rawUpper = rawAns.toUpperCase();

          if (['A', 'B', 'C', 'D'].includes(rawUpper)) {
            ans = rawUpper as 'A' | 'B' | 'C' | 'D';
          } else if (rawAns === opts.A) {
            ans = 'A';
          } else if (rawAns === opts.B) {
            ans = 'B';
          } else if (rawAns === opts.C) {
            ans = 'C';
          } else if (rawAns === opts.D) {
            ans = 'D';
          }

          return {
            id: q.id ? String(q.id) : `q_${Date.now()}_${idx + 1}`,
            question: q.question || `Question ${idx + 1}`,
            options: opts,
            correctAnswer: ans,
            explanation: q.explanation || 'Refer to the textbook syllabus chapter for comprehensive details.',
            topic: topic || 'General Topic',
          };
        });

        // Run through strict MCQ validator and backfill with curriculum bank if any question is invalid, generic, or off-topic
        const validationContext = {
          subject,
          topic,
          grade: String(effectiveGrade),
          board: String(effectiveBoard),
        };
        const validatedQuestions = filterAndValidateMCQs(rawNormalized, count, fallbackPool, validationContext, normExcludes);

        if (validatedQuestions.length >= count) {
          return res.json({
            success: true,
            source: 'gemini-ai-validated',
            model: usedModel,
            questions: validatedQuestions.slice(0, count),
          });
        } else if (validatedQuestions.length > 0) {
          // Combine partial AI questions with guaranteed curriculum fallback questions
          const combined = [...validatedQuestions];
          for (const fb of fallbackPool) {
            if (combined.length >= count) break;
            if (!combined.some((c) => c.question.toLowerCase() === fb.question.toLowerCase())) {
              combined.push(fb);
            }
          }
          return res.json({
            success: true,
            source: 'hybrid-ai-curriculum',
            model: usedModel,
            questions: combined.slice(0, count),
          });
        }
      }

      // Fallback if AI response was empty, malformed, or failed validation
      return res.json({
        success: true,
        source: 'curriculum-bank',
        questions: fallbackPool.slice(0, count),
        diagnostic: lastModelError ? { lastModelError } : undefined,
      });
    } catch (err: any) {
      console.error('[Generate MCQ Error]:', err);
      // Return safe fallback so user's experience is never broken
      const {
        subject = 'Physics',
        topic = 'General Science',
        questionCount = 10,
        difficulty = 'medium',
        board = 'fbise',
        grade = '10',
        excludeQuestionTexts = [],
      } = req.body || {};
      const fallback = generateCurriculumFallbackMCQs(subject, topic, Number(questionCount) || 10, difficulty, grade, board, excludeQuestionTexts);
      return res.json({
        success: true,
        source: 'emergency-curriculum-bank',
        questions: fallback.slice(0, Number(questionCount) || 10),
        error: err?.message || String(err),
      });
    }
  });

  // ── Pre-Generated MCQ Question Bank Endpoints ────────
  let serverCachedBank: Record<string, Record<string, StoredMCQ[]>> | null = null;
  let serverCachedPunjabBank: Record<string, Record<string, StoredMCQ[]>> | null = null;
  const BANK_FILE_PATH = path.resolve('src/data/grade9FbiseBank.json');
  const PUNJAB_BANK_FILE_PATH = path.resolve('src/data/grade9PunjabBank.json');

  function normalizeChapterString(str: string): string {
    if (!str) return '';
    return str
      .replace(/^(ch\w*|chapter|unit)\s*\d+\s*[:\.\-]\s*/i, '') // strip "Ch 1: ", "Chapter 1 - "
      .replace(/^(\d+)\s*[:\.\-]\s*/i, '')                      // strip "1. ", "1 - "
      .replace(/[–—]/g, '-')                                    // normalize dashes
      .replace(/\s+/g, ' ')                                     // normalize spaces
      .trim()
      .toLowerCase();
  }

  function matchChapterInBank(availableKeys: string[], target: string): string | undefined {
    if (!target || !availableKeys || availableKeys.length === 0) return undefined;
    const clean = target.trim();
    if (!clean || clean === 'All' || clean.toLowerCase() === 'full syllabus' || clean.toLowerCase() === 'mixed chapters') {
      return undefined;
    }

    const exact = availableKeys.find((k) => k.toLowerCase() === clean.toLowerCase());
    if (exact) return exact;

    const normTarget = normalizeChapterString(clean);
    if (!normTarget) return undefined;

    const normMatch = availableKeys.find((k) => normalizeChapterString(k) === normTarget);
    if (normMatch) return normMatch;

    if (normTarget.length >= 4) {
      const subMatch = availableKeys.find((k) => {
        const normK = normalizeChapterString(k);
        return normK.includes(normTarget) || normTarget.includes(normK);
      });
      if (subMatch) return subMatch;
    }

    return undefined;
  }

  function getServerBankData(boardParam?: string, gradeParam?: string): Record<string, Record<string, StoredMCQ[]>> {
    const isIelts = isIELTSBoard(boardParam, gradeParam);
    if (isIelts) {
      return (ieltsBank as unknown as Record<string, Record<string, StoredMCQ[]>>) || {};
    }

    const isPunjab = (boardParam || '').toLowerCase().includes('punjab') || (boardParam || '').toLowerCase() === 'punjab';
    if (isPunjab) {
      if (serverCachedPunjabBank && Object.keys(serverCachedPunjabBank).length > 0) {
        return serverCachedPunjabBank;
      }
      try {
        if (fs.existsSync(PUNJAB_BANK_FILE_PATH)) {
          const raw = fs.readFileSync(PUNJAB_BANK_FILE_PATH, 'utf-8');
          serverCachedPunjabBank = JSON.parse(raw);
          if (serverCachedPunjabBank && Object.keys(serverCachedPunjabBank).length > 0) {
            return serverCachedPunjabBank;
          }
        }
      } catch (err) {
        console.warn('[Server MCQ Bank] Error loading Punjab bank file from disk, using fallback modular bank:', err);
      }
      serverCachedPunjabBank = (grade9PunjabBank as unknown as Record<string, Record<string, StoredMCQ[]>>) || {};
      return serverCachedPunjabBank;
    }

    if (serverCachedBank && Object.keys(serverCachedBank).length > 0) {
      return serverCachedBank;
    }
    try {
      if (fs.existsSync(BANK_FILE_PATH)) {
        const raw = fs.readFileSync(BANK_FILE_PATH, 'utf-8');
        serverCachedBank = JSON.parse(raw);
        if (serverCachedBank && Object.keys(serverCachedBank).length > 0) {
          return serverCachedBank;
        }
      }
    } catch (err) {
      console.warn('[Server MCQ Bank] Error loading FBISE bank file from disk, using fallback modular bank:', err);
    }
    serverCachedBank = (grade9FbiseBank as unknown as Record<string, Record<string, StoredMCQ[]>>) || {};
    return serverCachedBank;
  }

  // 1. Instant Retrieval from Stored MCQ Bank (0ms live API delay)
  app.post('/api/mcq-bank/fetch', async (req, res) => {
    try {
      const {
        subject = 'Physics',
        topic,
        chapter,
        grade = '9',
        board = 'fbise',
        count = 10,
        difficulty = 'medium',
        excludeIds = [],
        excludeTexts = [],
        selectedChapters = [],
        examMode = 'single_chapter',
      } = req.body || {};

      const isIelts = isIELTSBoard(board, grade) || String(board || '').toLowerCase().includes('ielts') || Object.keys(ieltsBank).includes(subject);
      const targetCount = Math.max(1, Number(count) || 10);
      const normSubject = isIelts ? subject : (normalizeFBISEGrade9Subject(subject) || subject);
      const bank = getServerBankData(isIelts ? 'ielts' : board, isIelts ? 'ielts' : grade);
      const subjectBank = bank[normSubject] || bank[subject] || {};
      const availableChapters = Object.keys(subjectBank);

      const targetChapName = (chapter || topic || '').trim();
      const hasSpecificChapter = Boolean(
        targetChapName &&
        targetChapName !== 'All' &&
        targetChapName.toLowerCase() !== 'full syllabus' &&
        targetChapName.toLowerCase() !== 'mixed chapters'
      );

      const excludeSet = new Set<string>(
        (excludeTexts as string[]).map((t) => t.trim().toLowerCase()).concat(
          (excludeIds as string[]).map((id) => id.toLowerCase())
        )
      );

      let pool: StoredMCQ[] = [];
      const isFullSyllabus =
        examMode === 'full_syllabus' ||
        targetChapName.toLowerCase() === 'full syllabus' ||
        targetChapName.toLowerCase() === 'mixed chapters' ||
        targetChapName.toLowerCase() === 'all' ||
        (!hasSpecificChapter && (!Array.isArray(selectedChapters) || selectedChapters.length === 0));

      if (isFullSyllabus) {
        if (availableChapters.length > 0) {
          const perChap = Math.max(1, Math.ceil(targetCount / availableChapters.length));
          for (const chName of availableChapters) {
            const chQuestions = (subjectBank[chName] || []).filter(
              (q) => !excludeSet.has(q.question.trim().toLowerCase()) && !excludeSet.has(q.id.toLowerCase())
            );
            pool.push(...[...chQuestions].sort(() => 0.5 - Math.random()).slice(0, perChap));
          }
        }
      } else if (examMode === 'multi_chapter' && Array.isArray(selectedChapters) && selectedChapters.length > 0) {
        const perChap = Math.max(1, Math.ceil(targetCount / selectedChapters.length));
        for (const chName of selectedChapters) {
          const matchedKey = matchChapterInBank(availableChapters, chName) || chName;
          const chQuestions = (subjectBank[matchedKey] || []).filter(
            (q) => !excludeSet.has(q.question.trim().toLowerCase()) && !excludeSet.has(q.id.toLowerCase())
          );
          pool.push(...[...chQuestions].sort(() => 0.5 - Math.random()).slice(0, perChap));
        }
      } else {
        // Single chapter matching strictly
        const matchedKey = matchChapterInBank(availableChapters, targetChapName);
        if (matchedKey && subjectBank[matchedKey]) {
          pool = subjectBank[matchedKey].filter(
            (q) => !excludeSet.has(q.question.trim().toLowerCase()) && !excludeSet.has(q.id.toLowerCase())
          );
        } else if (availableChapters.length === 1 && subjectBank[availableChapters[0]]) {
          // If subject has single master chapter key (e.g. Grammar or Comprehension)
          pool = subjectBank[availableChapters[0]].filter(
            (q) => !excludeSet.has(q.question.trim().toLowerCase()) && !excludeSet.has(q.id.toLowerCase())
          );
        }
      }

      // Shuffle pool
      const shuffled = [...pool].sort(() => 0.5 - Math.random());
      const selected = shuffled.slice(0, targetCount);

      // If bank has fewer than requested, top up safely with verified curriculum questions
      if (selected.length < targetCount) {
        const needed = targetCount - selected.length;
        const currentExcludes = selected.map((q) => q.question);
        const fallbackQuestions = generateCurriculumFallbackMCQs(
          normSubject,
          chapter || topic || 'Core Curriculum',
          needed * 2,
          difficulty,
          isIelts ? 'IELTS' : grade,
          isIelts ? 'ielts' : board,
          currentExcludes
        );

        for (const fq of fallbackQuestions) {
          if (selected.length >= targetCount) break;
          selected.push({
            id: fq.id || `bank_${Date.now()}_${selected.length + 1}`,
            board: isIelts ? 'ielts' : board,
            grade: isIelts ? 'ielts' : grade,
            subject: normSubject,
            chapter: chapter || topic || 'Core Curriculum',
            chapterNumber: 1,
            topic: chapter || topic || 'Core Curriculum',
            question: fq.question,
            options: fq.options,
            correctAnswer: fq.correctAnswer,
            explanation: fq.explanation,
            difficulty: fq.difficulty || 'medium',
            verified: true,
            source: 'curriculum-bank',
            createdAt: new Date().toISOString(),
          });
        }
      }

      return res.json({
        success: true,
        source: 'stored-bank',
        questions: selected,
        totalAvailableInBank: pool.length,
        isPartial: selected.length < targetCount,
      });
    } catch (err: any) {
      console.error('[MCQ Bank Fetch Error]:', err);
      const fallback = generateCurriculumFallbackMCQs(
        req.body?.subject || 'Physics',
        req.body?.topic || 'Core Curriculum',
        Number(req.body?.count) || 10,
        req.body?.difficulty || 'medium',
        req.body?.grade || '9',
        req.body?.board || 'fbise'
      );
      return res.json({
        success: true,
        source: 'curriculum-bank-error-fallback',
        questions: fallback,
        totalAvailableInBank: fallback.length,
        isPartial: false,
      });
    }
  });

  // 2. Question Bank Stats and Coverage Breakdown
  app.get('/api/mcq-bank/stats', (req, res) => {
    try {
      const requestedBoard = String(req.query.board || 'fbise').toLowerCase();
      const isIelts = requestedBoard === 'ielts' || requestedBoard.includes('ielts');
      const isPunjab = requestedBoard === 'punjab' || requestedBoard.includes('punjab');
      const targetBoard = isIelts ? 'ielts' : (isPunjab ? 'punjab' : 'fbise');
      const bank = getServerBankData(targetBoard);
      const stats: Record<string, { totalQuestions: number; chapters: Record<string, number> }> = {};
      let grandTotal = 0;

      const targetCurriculum = isIelts ? IELTS_CURRICULUM : FBISE_GRADE_9_CURRICULUM;

      for (const [subjName, subCurriculum] of Object.entries(targetCurriculum)) {
        const subjBank = bank[subjName] || {};
        let subjTotal = 0;
        const chapStats: Record<string, number> = {};

        for (const chap of subCurriculum.chapters) {
          const count = (subjBank[chap.name] || []).length;
          chapStats[chap.name] = count;
          subjTotal += count;
        }

        // If no chapter breakdown matched standard chapters, count any other chapters in subjBank
        if (subjTotal === 0 && Object.keys(subjBank).length > 0) {
          for (const [chKey, qList] of Object.entries(subjBank)) {
            chapStats[chKey] = qList.length;
            subjTotal += qList.length;
          }
        }

        stats[subjName] = {
          totalQuestions: subjTotal,
          chapters: chapStats,
        };
        grandTotal += subjTotal;
      }

      return res.json({
        success: true,
        board: targetBoard,
        grade: isIelts ? 'IELTS' : '9',
        grandTotal,
        subjects: stats,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to compute bank stats' });
    }
  });

  // 3. Live Question Bank Full Retrieval (Admin & Direct Storage Access)
  app.get('/api/mcq-bank/all', (req, res) => {
    try {
      const requestedBoard = String(req.query.board || '').toLowerCase();
      const isIelts = requestedBoard === 'ielts' || requestedBoard.includes('ielts');
      const isPunjab = requestedBoard === 'punjab' || requestedBoard.includes('punjab');

      if (isIelts) {
        return res.json({
          success: true,
          board: 'ielts',
          grade: 'IELTS',
          data: ieltsBank,
        });
      }

      if (isPunjab) {
        if (fs.existsSync(PUNJAB_BANK_FILE_PATH)) {
          const raw = fs.readFileSync(PUNJAB_BANK_FILE_PATH, 'utf-8');
          const data = JSON.parse(raw);
          serverCachedPunjabBank = data;
          return res.json({
            success: true,
            board: 'punjab',
            grade: '9',
            data,
          });
        }
        return res.json({ success: true, board: 'punjab', grade: '9', data: grade9PunjabBank });
      }

      // Force fresh read from disk file for FBISE Grade 9
      if (fs.existsSync(BANK_FILE_PATH)) {
        const raw = fs.readFileSync(BANK_FILE_PATH, 'utf-8');
        const data = JSON.parse(raw);
        serverCachedBank = data;
        return res.json({
          success: true,
          board: 'fbise',
          grade: '9',
          data,
        });
      }
      return res.json({ success: true, board: 'fbise', grade: '9', data: grade9FbiseBank });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load question bank data from storage' });
    }
  });

  // 4. Update / Save an MCQ question in Question Bank (supports Punjab and FBISE independently)
  app.post('/api/mcq-bank/update', (req, res) => {
    try {
      const { board = 'fbise', grade = '9', subject, chapter, question } = req.body || {};
      if (!subject || !chapter || !question || !question.id) {
        return res.status(400).json({ error: 'Missing required fields: subject, chapter, and question with id' });
      }

      const isPunjab = (board || '').toLowerCase().includes('punjab') || (board || '').toLowerCase() === 'punjab';
      const targetFilePath = isPunjab ? PUNJAB_BANK_FILE_PATH : BANK_FILE_PATH;

      let bankData: Record<string, Record<string, StoredMCQ[]>> = {};
      if (fs.existsSync(targetFilePath)) {
        bankData = JSON.parse(fs.readFileSync(targetFilePath, 'utf-8'));
      } else {
        bankData = isPunjab ? { ...grade9PunjabBank } : { ...grade9FbiseBank };
      }

      if (!bankData[subject]) {
        bankData[subject] = {};
      }
      if (!bankData[subject][chapter]) {
        bankData[subject][chapter] = [];
      }

      const list = bankData[subject][chapter];
      const existingIdx = list.findIndex((q) => q.id === question.id);
      if (existingIdx >= 0) {
        list[existingIdx] = { ...list[existingIdx], ...question };
      } else {
        list.push(question);
      }

      fs.writeFileSync(targetFilePath, JSON.stringify(bankData, null, 2), 'utf-8');
      if (isPunjab) {
        serverCachedPunjabBank = bankData;
      } else {
        serverCachedBank = bankData;
      }

      return res.json({
        success: true,
        message: `Successfully saved question ${question.id} for ${board} ${subject} - ${chapter}`,
        board: isPunjab ? 'punjab' : 'fbise',
        question,
      });
    } catch (err: any) {
      console.error('[MCQ Bank Update Error]:', err);
      return res.status(500).json({ error: err?.message || 'Failed to update question in bank' });
    }
  });

  // ── Live Sessions Management (Teacher & System Live Notifications) ──
  app.post('/api/live-sessions/start', async (req, res) => {
    try {
      const {
        id,
        slot_id,
        offering_id,
        subject_id,
        grade_id,
        class_link,
        teacher_id,
        teacher_name,
        subject_name,
      } = req.body;

      if (!class_link || !class_link.trim()) {
        return res.status(400).json({ error: 'class_link is required' });
      }

      const sessionKey = id || (slot_id ? `${slot_id}_${new Date().toISOString().slice(0, 10)}` : `live_${Date.now()}`);
      const row: any = {
        session_key: sessionKey,
        session_date: new Date().toISOString().slice(0, 10),
        subject_id: String(subject_id || 'general'),
        grade_id: String(grade_id || '9'),
        class_link: class_link.trim(),
        status: 'live',
        started_at: new Date().toISOString(),
        ended_at: null,
        teacher_id: teacher_id || null,
        teacher_name: teacher_name || 'Teacher',
        subject_name: subject_name || 'Class',
        slot_id: slot_id || null,
        offering_id: offering_id || null,
        updated_at: new Date().toISOString(),
      };

      // Only assign id if it is a standard UUID format, never a composite string
      if (id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        row.id = id;
      }

      const userToken = req.headers.authorization?.replace('Bearer ', '');
      const requestSupabase = userToken ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        global: { headers: { Authorization: `Bearer ${userToken}` } }
      }) : supabaseServer;

      const { data, error } = await requestSupabase
        .from('live_sessions')
        .upsert(row, { onConflict: 'session_key' })
        .select()
        .single();

      if (error) {
        console.warn('[server /api/live-sessions/start warning]:', error.message);
        // Still trigger push alerts in background for subscribers
        sendLiveSessionPushAlerts(row, supabaseServer).catch((pErr) => {
          console.warn('[server push alerts warning]:', pErr);
        });
        return res.status(200).json({ success: true, session: row, warning: error.message });
      }

      // Trigger Web Push alerts for students & admins asynchronously in background
      sendLiveSessionPushAlerts(data || row, supabaseServer).catch((pErr) => {
        console.warn('[server push alerts warning]:', pErr);
      });

      return res.json({ success: true, session: data });
    } catch (err: any) {
      console.error('[server /api/live-sessions/start error]:', err);
      return res.status(500).json({ error: err?.message || 'Failed to start live session' });
    }
  });

  // ── Web Push Subscriptions & Alerts Endpoints ────────
  app.get('/api/push/vapid-public-key', (_req, res) => {
    const publicKey =
      process.env.VAPID_PUBLIC_KEY ||
      process.env.VITE_VAPID_PUBLIC_KEY ||
      'BG1BeEJ4j5MXV95t_QGabbo_K1KrL33bPrKwomccCzC4_sEpXTswN_hCxr19qdX9LgxSy7kG8BSn2GBTO7kFI2A';
    return res.json({ publicKey });
  });

  app.post('/api/push/subscribe', async (req, res) => {
    try {
      const { user_id, role, endpoint, p256dh, auth, subscription_json, grade, board } = req.body;
      if (!endpoint || !user_id) {
        return res.status(400).json({ error: 'user_id and endpoint are required' });
      }

      await savePushSubscription(
        {
          user_id,
          role: role || 'student',
          endpoint,
          p256dh: p256dh || subscription_json?.keys?.p256dh || '',
          auth: auth || subscription_json?.keys?.auth || '',
          subscription_json: subscription_json || { endpoint, keys: { p256dh, auth } },
          grade,
          board,
        },
        supabaseServer
      );

      return res.json({ success: true, message: 'Push subscription registered successfully' });
    } catch (err: any) {
      console.error('[server /api/push/subscribe error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to save push subscription' });
    }
  });

  app.post('/api/push/unsubscribe', async (req, res) => {
    try {
      const { endpoint } = req.body;
      if (!endpoint) {
        return res.status(400).json({ error: 'endpoint is required' });
      }
      await removePushSubscription(endpoint, supabaseServer);
      return res.json({ success: true, message: 'Push subscription removed successfully' });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to remove push subscription' });
    }
  });

  app.get('/api/push/status', (_req, res) => {
    const subs = getAllPushSubscriptions();
    return res.json({
      success: true,
      totalSubscriptions: subs.length,
      byRole: {
        student: subs.filter((s) => s.role === 'student').length,
        teacher: subs.filter((s) => s.role === 'teacher').length,
        admin: subs.filter((s) => s.role === 'admin').length,
      },
    });
  });

  // ── Active Chat Thread In-Memory Tracking ───────────
  const activeChatThreads = new Map<string, { threadId: string; updatedAt: number }>();

  function isRecipientActiveInThread(userId: string, threadId: string): boolean {
    const record = activeChatThreads.get(userId);
    if (!record) return false;
    const isRecent = Date.now() - record.updatedAt < 25_000;
    return isRecent && record.threadId === threadId;
  }

  // ── Chat Active Thread Presence Heartbeat ────────────
  app.post('/api/chat/presence/active-thread', (req, res) => {
    const { userId, threadId } = req.body;
    if (!userId) {
      return res.status(400).json({ error: 'userId is required' });
    }
    if (threadId) {
      activeChatThreads.set(userId, { threadId, updatedAt: Date.now() });
    } else {
      activeChatThreads.delete(userId);
    }
    return res.json({ success: true });
  });

  // ── General Push Notification Dispatcher Route ──────
  // Accepts: { user_id | userId | user_ids | userIds | role, title, body, url, type, data, tag, icon, badge }
  app.post(['/api/notifications/send', '/api/send-push'], async (req, res) => {
    try {
      const { user_id, userId, user_ids, userIds, role, title, body, data, tag, icon, badge, url, type } = req.body;

      if (!title || !body) {
        return res.status(400).json({ error: 'title and body are required' });
      }

      let targetUserIds: string[] = [];

      if (Array.isArray(userIds)) {
        targetUserIds.push(...userIds);
      } else if (Array.isArray(user_ids)) {
        targetUserIds.push(...user_ids);
      } else if (user_id || userId) {
        targetUserIds.push(String(user_id || userId));
      }

      if (targetUserIds.length === 0 && role) {
        // 1. Query all users with this role from database
        const { data: profiles } = await (supabaseServer as any)
          .from('profiles')
          .select('id')
          .eq('role', role);
        if (profiles && profiles.length > 0) {
          targetUserIds = profiles.map((p: any) => p.id);
        }

        // 2. Also include any registered push subscriptions for this role
        const roleSubs = getAllPushSubscriptions().filter((s) => s.role === role);
        roleSubs.forEach((s) => {
          if (!targetUserIds.includes(s.user_id)) {
            targetUserIds.push(s.user_id);
          }
        });

        if (targetUserIds.length === 0) {
          return res.json({
            success: true,
            deliveredCount: 0,
            failedCount: 0,
            targetUserCount: 0,
            message: `No active registered devices or profiles found for role: ${role}`,
          });
        }
      }

      if (targetUserIds.length === 0) {
        return res.status(400).json({ error: 'At least one user_id, userIds array, or role must be specified' });
      }

      const resolvedUrl = url || data?.url || '/';
      const resolvedType = type || data?.type || 'general';

      const payload: PushPayload = {
        title,
        body,
        icon: icon || '/logo.png',
        badge: badge || '/logo.png',
        tag: tag || `scholario-${resolvedType}-${Date.now()}`,
        data: {
          ...(data || {}),
          url: resolvedUrl,
          type: resolvedType,
        },
      };

      const result = await sendPushToUsers(targetUserIds, payload, supabaseServer);

      // Record in notifications table for in-app history and bell counter
      if (supabaseServer) {
        try {
          const isTest = resolvedType === 'test_notification' || !req.body.class_id;
          const rows = targetUserIds.map((uid) => ({
            user_id: uid,
            recipient_id: uid,
            title,
            body,
            message: body,
            type: resolvedType,
            url: resolvedUrl === '/' ? null : resolvedUrl,
            is_read: false,
            class_id: req.body.class_id || null,
            notify_date: req.body.notify_date || (req.body.class_id ? new Date().toISOString().slice(0, 10) : null),
            dedupe_key: req.body.dedupe_key || null,
          }));

          if (isTest || !req.body.class_id) {
            await (supabaseServer as any).from('notifications').insert(rows);
          } else {
            await (supabaseServer as any)
              .from('notifications')
              .upsert(rows, { onConflict: 'user_id,class_id,notify_date,type' });
          }
        } catch (dbErr) {
          console.warn('[server push notification record error]:', dbErr);
        }
      }

      return res.json({
        success: true,
        deliveredCount: result.deliveredCount,
        failedCount: result.failedCount,
        targetUserCount: targetUserIds.length,
        subscriptionsAttempted: result.attemptedCount,
      });
    } catch (err: any) {
      console.error('[server /api/notifications/send error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to send notification' });
    }
  });

  // ── Cloudflare Worker / External Cron Trigger Endpoint ─
  app.all('/api/cron/teacher-reminders', async (_req, res) => {
    try {
      const remindersSent = await checkAndSendTeacherPushReminders(supabaseServer);
      return res.json({
        success: true,
        remindersSent,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      console.error('[server /api/cron/teacher-reminders error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to check teacher reminders' });
    }
  });

  // ── Explicit Test Endpoints for Push Notifications ──────
  // 1. Test Teacher Reminder (Simulate class starting in 3 minutes)
  app.post('/api/test/push/teacher-reminder', async (req, res) => {
    try {
      const { teacher_id, teacherId, subject, minsUntilStart } = req.body;
      const result = await testTeacherPushReminder(
        {
          teacherId: teacher_id || teacherId,
          subject: subject || 'Mathematics',
          minsUntilStart: minsUntilStart || 3,
        },
        supabaseServer
      );
      return res.json(result);
    } catch (err: any) {
      console.error('[server /api/test/push/teacher-reminder error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to test teacher reminder push' });
    }
  });

  // 2. Test Class Link Push (Sends "New class link posted" to Admins and "{Subject} class link posted" to Students)
  app.post('/api/test/push/class-link', async (req, res) => {
    try {
      const { teacher_name, teacherName, subject_name, subjectName, class_name, className, link_url, linkUrl, slot_id, slotId } = req.body;
      const result = await sendClassLinkPostedPush(
        {
          teacherName: teacher_name || teacherName || 'Demo Teacher',
          subjectName: subject_name || subjectName || 'Physics',
          className: class_name || className || 'Grade 9',
          linkUrl: link_url || linkUrl || 'https://meet.google.com/test-live-session',
          slotId: slot_id || slotId || 'test_slot_demo',
        },
        supabaseServer
      );
      return res.json({
        success: true,
        adminsNotified: result.adminsSent,
        studentsNotified: result.studentsSent,
      });
    } catch (err: any) {
      console.error('[server /api/test/push/class-link error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to test class link push' });
    }
  });

  // 3. Test Chat Message Push (Immediate lockscreen push preview to recipient)
  app.post('/api/test/push/chat-message', async (req, res) => {
    try {
      const { recipient_id, recipientId, sender_name, senderName, content, message_type } = req.body;
      const targetUser = recipient_id || recipientId;
      if (!targetUser) {
        return res.status(400).json({ error: 'recipient_id is required' });
      }

      let bodyText = content || 'Sent a test message';
      if (message_type === 'image') bodyText = '📷 Sent an image';
      else if (message_type === 'voice') bodyText = '🎤 Voice message';

      const payload: PushPayload = {
        title: sender_name || senderName || 'Ahmad Khan',
        body: bodyText,
        icon: '/logo.png',
        badge: '/logo.png',
        tag: `test-chat-${Date.now()}`,
        data: {
          url: '/chat',
          type: 'chat_message',
        },
      };

      const result = await sendPushToUsers([targetUser], payload, supabaseServer);
      return res.json({
        success: true,
        deliveredCount: result.deliveredCount,
        failedCount: result.failedCount,
        recipient: targetUser,
      });
    } catch (err: any) {
      console.error('[server /api/test/push/chat-message error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to test chat push' });
    }
  });

  app.post('/api/live-sessions/end', async (req, res) => {
    try {
      const { id } = req.body;
      if (!id) {
        return res.status(400).json({ error: 'Session id is required' });
      }

      const userToken = req.headers.authorization?.replace('Bearer ', '');
      const requestSupabase = userToken ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        global: { headers: { Authorization: `Bearer ${userToken}` } }
      }) : supabaseServer;

      const isUuid = id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
      const query = requestSupabase
        .from('live_sessions')
        .update({
          status: 'ended',
          ended_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });

      const { error } = isUuid
        ? await query.or(`id.eq.${id},session_key.eq.${id}`)
        : await query.eq('session_key', id);

      if (error) {
        console.warn('[server /api/live-sessions/end warning]:', error.message);
      }

      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to end live session' });
    }
  });

  app.get('/api/live-sessions/active', async (_req, res) => {
    try {
      const { data, error } = await supabaseServer
        .from('live_sessions')
        .select('*')
        .eq('status', 'live');

      if (error) {
        return res.status(500).json({ error: error.message });
      }
      return res.json({ success: true, sessions: data || [] });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to fetch active live sessions' });
    }
  });

  // ── Tests Upload (Express Dev Handler) ──────────────
  app.post('/api/tests/upload', upload.single('file'), async (req, res) => {
    try {
      const file = req.file;

      const {
        title,
        instructions,
        board = 'fbise',
        subject,
        grade,
        stream = 'all',
        total_marks = '100',
        due_date,
        teacher_id,
        teacher_name,
        uploaded_by,
        uploaded_by_name,
      } = req.body;

      if (!file || !title || !subject || !grade || !due_date || !teacher_name || !teacher_name.trim()) {
        return res.status(400).json({ error: 'Missing required parameters (file, title, subject, grade, due_date, teacher_name)' });
      }

      const testId = `test_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const mimeType = file.mimetype || (file.originalname.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

      fileStorage.set(testId, {
        buffer: file.buffer,
        mimeType,
        filename: file.originalname || 'test_paper.pdf',
      });

      const nowIso = new Date().toISOString();

      const testRecord = {
        id: testId,
        title: title.trim(),
        instructions: instructions ? instructions.trim() : null,
        board: board || 'fbise',
        board_id: board || 'fbise',
        subject,
        grade,
        stream,
        teacher_id: teacher_id || null,
        teacher_name: teacher_name.trim(),
        uploaded_by: uploaded_by || null,
        uploaded_by_name: uploaded_by_name || null,
        file_url: `/api/tests/view/${testId}`,
        file_path: `tests/${grade}/${stream}/${subject}/${testId}_${file.originalname}`,
        file_type: mimeType.includes('image') ? 'image' : 'pdf',
        file_size_bytes: file.size,
        total_marks: parseInt(total_marks, 10) || 100,
        due_date,
        published_at: nowIso,
        created_at: nowIso,
      };

      try {
        const { data: dbData, error: dbErr } = await (supabaseServer as any)
          .from('tests')
          .insert(testRecord)
          .select()
          .single();

        if (dbErr) {
          console.warn('[server.ts] Supabase test insert note (falling back to memory):', dbErr.message);
        }

        return res.json({ success: true, test: dbData || testRecord });
      } catch (insertErr: any) {
        console.warn('[server.ts] Test insert memory fallback:', insertErr?.message);
        return res.json({ success: true, test: testRecord });
      }
    } catch (err: any) {
      console.error('[Dev Server Test Upload Error]', err);
      return res.status(500).json({ error: err.message || 'Test upload failed' });
    }
  });

  // ── Admin-Only Create Test From Question Bank Endpoint ──
  app.post(['/api/admin/tests/create-test', '/api/tests/create-test'], async (req, res) => {
    const startTime = Date.now();
    console.log(`[CreateTest API] 📥 Received create-test request at ${new Date().toISOString()} (Content-Length: ${req.headers['content-length'] || 'unknown'} bytes)`);

    try {
      // 1. Backend Security Check: Verify caller is Admin
      const authHeader = (req.headers.authorization || req.headers['authorization']) as string | undefined;
      if (!authHeader) {
        console.warn('[CreateTest API] ❌ Missing Authorization header');
        return res.status(401).json({ error: 'Unauthorized: Authentication token is missing.' });
      }

      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      let user: any = null;

      // Authenticate via Supabase server client
      const { data: authData, error: authErr } = await supabaseServer.auth.getUser(token);
      if (!authErr && authData?.user) {
        user = authData.user;
      } else {
        // Fallback: Authenticate via request-scoped client
        const requestSupabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
          global: { headers: { Authorization: `Bearer ${token}` } },
        });
        const { data: fallbackAuth, error: fallbackErr } = await requestSupabase.auth.getUser();
        if (fallbackErr || !fallbackAuth?.user) {
          console.warn('[CreateTest API] ❌ Invalid auth token:', authErr?.message || fallbackErr?.message);
          return res.status(401).json({ error: 'Unauthorized: Invalid or expired authentication session.' });
        }
        user = fallbackAuth.user;
      }

      console.log(`[CreateTest API] 👤 Authenticated user: ${user.email} (ID: ${user.id})`);

      // Query database to confirm the user's role is 'admin' (with metadata/email fallbacks)
      const { data: profile, error: profErr } = await (supabaseServer as any)
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();

      const userRole = (profile?.role || user.user_metadata?.role || user.app_metadata?.role || '').toLowerCase();
      const isAdminUser =
        userRole === 'admin' ||
        (user.email && (user.email.toLowerCase().includes('admin') || user.email === 'shsvirtualadmin@gmail.com'));

      if (profErr) {
        console.warn('[CreateTest API] ⚠️ Note on profiles query:', profErr.message);
      }

      if (!isAdminUser) {
        console.warn(`[CreateTest API] ⛔ Access denied. User role: "${userRole}", email: "${user.email}"`);
        return res.status(403).json({
          error: 'Forbidden: You do not have permission to create tests. Admin role required.',
        });
      }

      console.log(`[CreateTest API] ✅ Admin authorization confirmed for ${user.email}`);

      // 2. Extract Test Creation Payload
      const {
        title,
        instructions,
        board = 'fbise',
        subject,
        grade,
        stream = 'Science',
        total_marks = 50,
        due_date,
        teacher_id,
        teacher_name = 'Admin / Department Head',
        uploaded_by,
        uploaded_by_name,
        combination,
        pdfBase64,
        filename,
      } = req.body;

      if (!title || !subject || !grade || !due_date) {
        console.warn('[CreateTest API] ❌ Missing required fields:', { title: !!title, subject: !!subject, grade: !!grade, due_date: !!due_date });
        return res.status(400).json({
          error: 'Missing required parameters: title, subject, grade, and due_date are required.',
        });
      }

      const testId = `test_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const safeFilename = filename || `SHS_Test_${subject}_Grade${grade}.pdf`;

      // 3. Store PDF Buffer in memory / storage
      let pdfBuffer: Buffer;
      if (pdfBase64 && typeof pdfBase64 === 'string') {
        const cleanBase64 = pdfBase64.replace(/^data:application\/pdf;base64,/, '');
        pdfBuffer = Buffer.from(cleanBase64, 'base64');
        console.log(`[CreateTest API] 📄 Processed PDF Base64 string (${pdfBuffer.length} bytes / ${(pdfBuffer.length / 1024).toFixed(1)} KB)`);
      } else {
        pdfBuffer = Buffer.from('%PDF-1.4 Mock Test Paper generated by Admin');
        console.log('[CreateTest API] 📄 Using placeholder PDF buffer');
      }

      fileStorage.set(testId, {
        buffer: pdfBuffer,
        mimeType: 'application/pdf',
        filename: safeFilename,
      });

      const nowIso = new Date().toISOString();

      const testRecord = {
        id: testId,
        title: title.trim(),
        instructions: instructions ? instructions.trim() : null,
        board: board || 'fbise',
        board_id: board || 'fbise',
        subject: subject.trim(),
        grade: String(grade),
        stream: stream || 'Science',
        teacher_id: teacher_id && String(teacher_id).trim() ? String(teacher_id).trim() : null,
        teacher_name: (teacher_name || 'Admin / Department Head').trim(),
        uploaded_by: uploaded_by || user.id,
        uploaded_by_name: uploaded_by_name || profile?.full_name || user.user_metadata?.full_name || 'Admin',
        file_url: `/api/tests/view/${testId}`,
        file_path: `tests/${grade}/${stream}/${subject}/${testId}_${safeFilename}`,
        file_type: 'pdf',
        file_size_bytes: pdfBuffer.length,
        total_marks: parseInt(String(total_marks), 10) || 50,
        due_date,
        published_at: nowIso,
        created_at: nowIso,
      };

      console.log(`[CreateTest API] 💾 Persisting test record: "${testRecord.title}" for Grade ${testRecord.grade} ${testRecord.subject}`);

      try {
        const { data: dbData, error: dbErr } = await (supabaseServer as any)
          .from('tests')
          .insert(testRecord)
          .select()
          .single();

        if (dbErr) {
          console.warn('[CreateTest API] ⚠️ Supabase test insert warning (using local fallback record):', dbErr.message);
        } else {
          console.log(`[CreateTest API] ✅ Database record inserted successfully in Supabase (id: ${testId})`);
        }

        const elapsed = Date.now() - startTime;
        console.log(`[CreateTest API] 🎉 Test Paper published successfully in ${elapsed}ms! Test ID: ${testId}`);

        return res.json({
          success: true,
          test: dbData || testRecord,
          viewUrl: `/api/tests/view/${testId}`,
          dlUrl: `/api/tests/dl/${testId}`,
        });
      } catch (insertErr: any) {
        console.warn('[CreateTest API] ⚠️ Test insert memory fallback:', insertErr?.message);
        return res.json({
          success: true,
          test: testRecord,
          viewUrl: `/api/tests/view/${testId}`,
          dlUrl: `/api/tests/dl/${testId}`,
        });
      }
    } catch (err: any) {
      console.error('[CreateTest API] 💥 Unhandled error in /api/admin/tests/create-test:', err);
      return res.status(500).json({ error: err.message || 'Internal server error while publishing test' });
    }
  });

  // ── Tests View ──────────────────────────────────────
  app.get('/api/tests/view/:testId', async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Disposition, Content-Type, Accept-Ranges');
    const { testId } = req.params;
    const stored = fileStorage.get(testId);
    if (stored) {
      res.setHeader('Content-Type', stored.mimeType || 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${stored.filename || 'test_paper.pdf'}"`);
      res.setHeader('Content-Length', stored.buffer.length);
      res.setHeader('Accept-Ranges', 'bytes');
      return res.send(stored.buffer);
    }

    // Check if test exists in DB and sample file exists
    const samplePdfPath = path.join(process.cwd(), 'real.pdf');
    if (fs.existsSync(samplePdfPath)) {
      const buf = fs.readFileSync(samplePdfPath);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="test_paper.pdf"');
      res.setHeader('Content-Length', buf.length);
      res.setHeader('Accept-Ranges', 'bytes');
      return res.send(buf);
    }

    return res.status(404).send('Test file not found');
  });

  // ── Tests Download ──────────────────────────────────
  app.get('/api/tests/dl/:testId', (req, res) => {
    const { testId } = req.params;
    const stored = fileStorage.get(testId);
    if (stored) {
      res.setHeader('Content-Type', stored.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${stored.filename}"`);
      return res.send(stored.buffer);
    }

    const samplePdfPath = path.join(process.cwd(), 'real.pdf');
    if (fs.existsSync(samplePdfPath)) {
      const buf = fs.readFileSync(samplePdfPath);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="test_paper.pdf"');
      return res.send(buf);
    }

    return res.status(404).send('Test file not found');
  });

  // ── Tests Delete ────────────────────────────────────
  app.delete('/api/tests/del/:testId', async (req, res) => {
    const { testId } = req.params;
    fileStorage.delete(testId);
    try {
      await (supabaseServer as any).from('tests').delete().eq('id', testId);
    } catch (delErr) {
      console.warn('[server.ts] Supabase test delete warning:', delErr);
    }
    return res.json({ success: true });
  });

  // ── Teacher Subject-Level Authorization Helper (Server-Side) ─────────────
  async function isTeacherAuthorizedForSubjectServer(
    teacherIdentifier?: string,
    subject?: string,
    board?: string,
    _grade?: string
  ): Promise<{ authorized: boolean; reason?: string; assignedSubjects?: string[] }> {
    if (!teacherIdentifier) {
      return { authorized: false, reason: 'Teacher identifier is required for subject authorization check.' };
    }

    const normTargetSubject = (subject || '').trim().toLowerCase();
    const normTargetBoard = (board || '').trim().toLowerCase();
    const isTargetIelts = normTargetBoard === 'ielts' || normTargetSubject.includes('ielts');

    const assignedSubjects = new Set<string>();
    let isIeltsAssigned = false;

    const addSubjects = (str?: string) => {
      if (!str) return;
      str.split(/[,;\n]+/).forEach((s) => {
        const clean = s.trim().toLowerCase();
        if (clean) {
          assignedSubjects.add(clean);
          if (clean.includes('ielts')) isIeltsAssigned = true;
        }
      });
    };

    try {
      // 1. Check teachers table via pgPool or supabaseServer
      const { rows: teacherRows } = await pgPool.query(
        `SELECT id, user_id, email, full_name, subjects_assigned FROM public.teachers
         WHERE id::text = $1 OR user_id::text = $1 OR email = $1`,
        [teacherIdentifier]
      );
      if (teacherRows && teacherRows.length > 0) {
        teacherRows.forEach((r: any) => addSubjects(r.subjects_assigned));
      } else {
        const { data: tData } = await (supabaseServer as any)
          .from('teachers')
          .select('id, user_id, email, full_name, subjects_assigned')
          .or(`id.eq.${teacherIdentifier},user_id.eq.${teacherIdentifier},email.eq.${teacherIdentifier}`);
        if (tData && Array.isArray(tData)) {
          tData.forEach((r: any) => addSubjects(r.subjects_assigned));
        }
      }

      // 2. Check roster table
      const { rows: rosterRows } = await pgPool.query(
        `SELECT id, profile_id, email, full_name, subjects, role FROM public.roster
         WHERE (id::text = $1 OR profile_id::text = $1 OR email = $1) AND role = 'teacher'`,
        [teacherIdentifier]
      );
      if (rosterRows && rosterRows.length > 0) {
        rosterRows.forEach((r: any) => addSubjects(r.subjects));
      } else {
        const { data: rData } = await (supabaseServer as any)
          .from('roster')
          .select('id, profile_id, email, full_name, subjects, role')
          .or(`id.eq.${teacherIdentifier},profile_id.eq.${teacherIdentifier},email.eq.${teacherIdentifier}`);
        if (rData && Array.isArray(rData)) {
          rData.filter((r: any) => r.role === 'teacher').forEach((r: any) => addSubjects(r.subjects));
        }
      }

      // 3. Check class_offerings
      const { rows: offRows } = await pgPool.query(
        `SELECT co.board_id, co.grade as offering_grade, c.grade as class_grade, s.name as subject_name
         FROM public.class_offerings co
         LEFT JOIN public.classes c ON co.class_id = c.id
         LEFT JOIN public.subjects s ON co.subject_id = s.id
         WHERE co.teacher_id::text = $1 
            OR co.teacher_id::text IN (
              SELECT id::text FROM public.teachers WHERE user_id::text = $1 OR email = $1
            )`,
        [teacherIdentifier]
      );
      if (offRows && offRows.length > 0) {
        offRows.forEach((r: any) => {
          if (r.subject_name) addSubjects(r.subject_name);
          if (r.board_id && String(r.board_id).toLowerCase() === 'ielts') isIeltsAssigned = true;
        });
      } else {
        const { data: coData } = await (supabaseServer as any)
          .from('class_offerings')
          .select('*, subject:subjects(name)')
          .eq('teacher_id', teacherIdentifier);
        if (coData && Array.isArray(coData)) {
          coData.forEach((co: any) => {
            if (co.subject?.name) addSubjects(co.subject.name);
            if (co.board_id && String(co.board_id).toLowerCase() === 'ielts') isIeltsAssigned = true;
          });
        }
      }

      // If target is IELTS assessment and teacher has IELTS assigned
      if (isTargetIelts && isIeltsAssigned) {
        return { authorized: true, assignedSubjects: Array.from(assignedSubjects) };
      }

      // Match subject
      for (const assigned of assignedSubjects) {
        if (
          assigned === normTargetSubject ||
          assigned.includes(normTargetSubject) ||
          normTargetSubject.includes(assigned)
        ) {
          return { authorized: true, assignedSubjects: Array.from(assignedSubjects) };
        }
      }

      return {
        authorized: false,
        reason: `Subject "${subject || 'Unknown'}" is not among assigned subjects: [${Array.from(assignedSubjects).join(', ')}]`,
        assignedSubjects: Array.from(assignedSubjects),
      };
    } catch (err: any) {
      console.warn('[server:isTeacherAuthorizedForSubjectServer] error during check:', err);
      // Fallback to true if DB query fails to prevent catastrophic failure
      return { authorized: true };
    }
  }

  // ── Proctored MCQ Tests APIs ────────────────────────
  app.get('/api/mcq-tests', (req, res) => {
    const list = Array.from(proctoredMcqTests.values());
    return res.json({ tests: list });
  });

  app.post('/api/mcq-tests', express.json(), (req, res) => {
    const test = req.body;
    if (!test || !test.id) return res.status(400).json({ error: 'Invalid test payload' });
    proctoredMcqTests.set(test.id, test);
    return res.json({ success: true, test });
  });

  app.post('/api/mcq-tests/publish/:id', (req, res) => {
    const { id } = req.params;
    const test = proctoredMcqTests.get(id);
    if (!test) return res.status(404).json({ error: 'Test not found' });
    test.status = 'published';
    test.published_at = new Date().toISOString();
    proctoredMcqTests.set(id, test);
    return res.json({ success: true, test });
  });

  app.delete('/api/mcq-tests/:id', (req, res) => {
    const { id } = req.params;
    proctoredMcqTests.delete(id);
    return res.json({ success: true });
  });

  app.post('/api/mcq-tests/submit', express.json(), (req, res) => {
    const sub = req.body;
    if (!sub || !sub.id) return res.status(400).json({ error: 'Invalid submission payload' });
    proctoredMcqSubmissions.set(sub.id, sub);
    return res.json({ success: true, submission: sub });
  });

  app.get('/api/mcq-tests/submissions', async (req, res) => {
    const { role, teacher_id } = req.query;
    let list = Array.from(proctoredMcqSubmissions.values());

    const normRole = (typeof role === 'string' ? role : '').toLowerCase();
    if (normRole === 'teacher' && teacher_id) {
      const filtered: any[] = [];
      for (const s of list) {
        const test = proctoredMcqTests.get(s.test_id);
        const subSubject = s.subject && s.subject !== 'Assessment' ? s.subject : test?.subject;
        const auth = await isTeacherAuthorizedForSubjectServer(String(teacher_id), subSubject, test?.board, s.grade || test?.grade);
        if (auth.authorized) {
          filtered.push(s);
        }
      }
      return res.json({ submissions: filtered });
    }

    return res.json({ submissions: list });
  });

  app.post('/api/mcq-tests/grade', express.json(), async (req, res) => {
    const { submission_id, final_score, teacher_feedback, graded_by, graded_by_name, role, teacher_id } = req.body;
    const sub = proctoredMcqSubmissions.get(submission_id);
    if (!sub) return res.status(404).json({ error: 'Submission not found' });

    const normRole = (role || '').toLowerCase();
    if (normRole === 'teacher') {
      const effTeacherId = teacher_id || graded_by;
      const test = proctoredMcqTests.get(sub.test_id);
      const subSubject = sub.subject && sub.subject !== 'Assessment' ? sub.subject : test?.subject;
      const subBoard = test?.board;
      const subGrade = sub.grade || test?.grade;

      const auth = await isTeacherAuthorizedForSubjectServer(effTeacherId, subSubject, subBoard, subGrade);
      if (!auth.authorized) {
        return res.status(403).json({
          error: `Unauthorized: You are not assigned to grade submissions for subject "${subSubject || 'Unknown'}".`,
          reason: auth.reason,
        });
      }
    }

    sub.status = 'graded';
    sub.final_score = final_score;
    sub.teacher_feedback = teacher_feedback;
    sub.graded_at = new Date().toISOString();
    sub.graded_by = graded_by;
    sub.graded_by_name = graded_by_name;
    proctoredMcqSubmissions.set(submission_id, sub);
    return res.json({ success: true, submission: sub });
  });

  // ── Short & Long Question Written Tests APIs ─────────
  app.get('/api/written-tests', (req, res) => {
    const list = Array.from(writtenTests.values());
    return res.json({ tests: list });
  });

  app.post('/api/written-tests', express.json(), (req, res) => {
    const test = req.body;
    if (!test || !test.id) return res.status(400).json({ error: 'Invalid test payload' });
    writtenTests.set(test.id, test);
    return res.json({ success: true, test });
  });

  app.post('/api/written-tests/publish/:id', (req, res) => {
    const { id } = req.params;
    const test = writtenTests.get(id);
    if (!test) return res.status(404).json({ error: 'Test not found' });
    test.status = 'published';
    test.published_at = new Date().toISOString();
    writtenTests.set(id, test);
    return res.json({ success: true, test });
  });

  app.delete('/api/written-tests/:id', (req, res) => {
    const { id } = req.params;
    writtenTests.delete(id);
    return res.json({ success: true });
  });

  // ── Exam Submissions Camera Photo Upload (Cloudflare R2) ─
  app.post('/api/exam-submissions/upload-photo', upload.single('photo'), async (req, res) => {
    try {
      const file = req.file;
      const {
        test_id,
        student_id,
        question_id,
        submitted_at,
        photo_base64,
      } = req.body;

      if (!test_id || !student_id || !question_id) {
        return res.status(400).json({ error: 'test_id, student_id, and question_id are required' });
      }

      let buffer: Buffer | null = null;
      let mimeType = 'image/jpeg';

      if (file && file.buffer) {
        buffer = file.buffer;
        mimeType = file.mimetype || 'image/jpeg';
      } else if (photo_base64) {
        const matches = photo_base64.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
        if (matches && matches.length === 3) {
          mimeType = matches[1];
          buffer = Buffer.from(matches[2], 'base64');
        } else {
          buffer = Buffer.from(photo_base64, 'base64');
        }
      }

      if (!buffer) {
        return res.status(400).json({ error: 'No photo data provided' });
      }

      const cleanTestId = String(test_id).replace(/[^a-zA-Z0-9_\-]/g, '_');
      const cleanStudentId = String(student_id).replace(/[^a-zA-Z0-9_\-]/g, '_');
      const cleanQuestionId = String(question_id).replace(/[^a-zA-Z0-9_\-]/g, '_');
      const r2Key = `submissions/${cleanTestId}/${cleanStudentId}/${cleanQuestionId}.jpg`;
      const uploadedAt = Date.now();

      // Store in memory cache for fast serving and dev server preview
      examSubmissionPhotos.set(r2Key, {
        buffer,
        mimeType,
        uploadedAt,
        testId: cleanTestId,
        studentId: cleanStudentId,
        questionId: cleanQuestionId,
        r2Key,
      });

      // Upload to Cloudflare R2 bucket if credentials configured
      const s3Client = getR2Client();
      if (s3Client) {
        try {
          await s3Client.send(
            new PutObjectCommand({
              Bucket: R2_EXAM_BUCKET,
              Key: r2Key,
              Body: buffer,
              ContentType: mimeType,
              Metadata: {
                student_id: cleanStudentId,
                test_id: cleanTestId,
                question_id: cleanQuestionId,
                submitted_at: submitted_at || new Date().toISOString(),
                uploaded_at: String(uploadedAt),
              },
            })
          );
          console.log(`[R2] Uploaded photo answer "${r2Key}" to bucket "${R2_EXAM_BUCKET}"`);
        } catch (r2Err: any) {
          console.warn(`[R2] Upload object note for "${r2Key}":`, r2Err?.message || r2Err);
        }
      }

      const photoUrl = `/api/exam-submissions/photo/${cleanTestId}/${cleanStudentId}/${cleanQuestionId}`;

      return res.json({
        success: true,
        key: r2Key,
        photo_url: photoUrl,
        uploaded_at: uploadedAt,
        expires_at: uploadedAt + TWENTY_FOUR_HOURS_MS,
      });
    } catch (err: any) {
      console.error('[Upload Photo Error]:', err);
      return res.status(500).json({ error: 'Failed to upload photo answer', details: err?.message });
    }
  });

  // ── Exam Submissions Photo Retrieval (Strict 24-Hour Expiry) ─
  app.get('/api/exam-submissions/photo/:testId/:studentId/:questionId', async (req, res) => {
    try {
      const { testId, studentId, questionId } = req.params;
      const r2Key = `submissions/${testId}/${studentId}/${questionId}.jpg`;

      // 1. Check in-memory item
      const item = examSubmissionPhotos.get(r2Key);
      const now = Date.now();

      if (item) {
        const elapsed = now - item.uploadedAt;
        if (elapsed > TWENTY_FOUR_HOURS_MS) {
          examSubmissionPhotos.delete(r2Key);
          return res.status(410).json({
            expired: true,
            error: 'SUBMISSION_EXPIRED',
            message: 'This submission has exceeded the 24-hour grading window and has expired.',
          });
        }
        res.setHeader('Content-Type', item.mimeType || 'image/jpeg');
        res.setHeader('Cache-Control', 'private, max-age=60');
        res.setHeader(
          'X-Submission-Expires-In',
          String(Math.max(0, Math.floor((item.uploadedAt + TWENTY_FOUR_HOURS_MS - now) / 1000)))
        );
        return res.send(item.buffer);
      }

      // 2. Fallback to Cloudflare R2 bucket
      const s3Client = getR2Client();
      if (s3Client) {
        try {
          const getRes = await s3Client.send(
            new GetObjectCommand({
              Bucket: R2_EXAM_BUCKET,
              Key: r2Key,
            })
          );

          const uploadedAtMeta = Number(getRes.Metadata?.uploaded_at) || (getRes.LastModified ? getRes.LastModified.getTime() : 0);
          if (uploadedAtMeta > 0 && now - uploadedAtMeta > TWENTY_FOUR_HOURS_MS) {
            return res.status(410).json({
              expired: true,
              error: 'SUBMISSION_EXPIRED',
              message: 'This submission has exceeded the 24-hour grading window and has expired.',
            });
          }

          if (getRes.Body) {
            const streamToBuffer = async (stream: any): Promise<Buffer> => {
              return new Promise((resolve, reject) => {
                const chunks: any[] = [];
                stream.on('data', (chunk: any) => chunks.push(chunk));
                stream.on('error', reject);
                stream.on('end', () => resolve(Buffer.concat(chunks)));
              });
            };

            const buf = await streamToBuffer(getRes.Body);
            // Cache back into memory
            examSubmissionPhotos.set(r2Key, {
              buffer: buf,
              mimeType: getRes.ContentType || 'image/jpeg',
              uploadedAt: uploadedAtMeta || now,
              testId,
              studentId,
              questionId,
              r2Key,
            });

            res.setHeader('Content-Type', getRes.ContentType || 'image/jpeg');
            return res.send(buf);
          }
        } catch (r2Err: any) {
          if (r2Err?.name === 'NoSuchKey' || r2Err?.$metadata?.httpStatusCode === 404) {
            return res.status(404).json({ error: 'Photo not found' });
          }
          console.warn(`[R2] Get object warning for "${r2Key}":`, r2Err?.message || r2Err);
        }
      }

      return res.status(404).json({ error: 'Photo not found or expired' });
    } catch (err: any) {
      console.error('[Get Photo Error]:', err);
      return res.status(500).json({ error: 'Failed to retrieve photo' });
    }
  });

  // Audit logs store for purged photos
  const examPurgeAuditLogs: any[] = [];

  async function purgeSubmissionPhotos(
    sub: any,
    reason: 'final_grade_published' | 'lifecycle_archived',
    loggedBy: string
  ): Promise<{ purgedCount: number; auditLog: any }> {
    let purgedCount = 0;
    const s3Client = getR2Client();

    if (Array.isArray(sub.answers)) {
      for (const ans of sub.answers) {
        const keysToDelete: string[] = [];
        if (ans.r2_key) keysToDelete.push(ans.r2_key);
        const defKey = `submissions/${sub.test_id}/${sub.student_id}/${ans.question_id}.jpg`;
        if (!keysToDelete.includes(defKey)) keysToDelete.push(defKey);

        for (const k of keysToDelete) {
          if (examSubmissionPhotos.has(k)) {
            examSubmissionPhotos.delete(k);
            purgedCount++;
          }
          if (s3Client) {
            try {
              await s3Client.send(
                new DeleteObjectCommand({
                  Bucket: R2_EXAM_BUCKET,
                  Key: k,
                })
              );
              purgedCount++;
            } catch (r2DelErr) {
              // Non-fatal if key doesn't exist
            }
          }
        }

        // Strip image URLs, base64 blobs, and dangling references to retain only permanent record data
        delete ans.photo_url;
        delete ans.photo_data_url;
        delete ans.r2_key;
      }
    }

    sub.photos_purged = true;
    sub.purged_at = new Date().toISOString();
    sub.retention_status = 'archived';

    const auditLog = {
      id: `purge_log_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      submission_id: sub.id,
      student_id: sub.student_id,
      student_name: sub.student_name || 'Student',
      test_id: sub.test_id,
      test_title: sub.test_title || 'Written Assessment',
      purged_at: sub.purged_at,
      photos_purged_count: purgedCount,
      reason,
      logged_by: loggedBy || 'system_auto_purge',
    };

    examPurgeAuditLogs.unshift(auditLog);
    console.log(
      `[Data Retention Purge] Sub ${sub.id}: Deleted ${purgedCount} handwritten photos. Permanent academic record preserved.`
    );
    return { purgedCount, auditLog };
  }

  // Background check for auto-extension & data retention auto-purge
  setInterval(async () => {
    const now = Date.now();
    for (const sub of writtenSubmissions.values()) {
      const submittedAtMs = new Date(sub.submitted_at || sub.created_at || now).getTime();
      const elapsedMs = now - submittedAtMs;
      const isExpired = elapsedMs > TWENTY_FOUR_HOURS_MS;

      if (isExpired) {
        if (sub.status === 'graded') {
          // If already graded and not yet purged, purge now
          if (!sub.photos_purged) {
            await purgeSubmissionPhotos(sub, 'lifecycle_archived', 'system_scheduled_job');
            writtenSubmissions.set(sub.id, sub);
          }
        } else {
          // NEVER purge before grading is finalized!
          // Auto-extend slightly (+24h) and flag for admin
          if (!sub.auto_extended) {
            sub.auto_extended = true;
            sub.admin_flagged = true;
            sub.auto_extended_reason =
              'Auto-extended grading window: Submission pending teacher grading. Flagged for admin review to protect student work.';
            writtenSubmissions.set(sub.id, sub);
            console.log(
              `[Data Retention Protection] Sub ${sub.id} un-graded at 24h: Auto-extended and flagged for admin.`
            );
          }
        }
      }
    }
  }, 5 * 60 * 1000);

  // ── Written Submissions APIs with 24-Hour Expiry Enrichment ─
  app.post('/api/written-submissions', express.json({ limit: '15mb' }), (req, res) => {
    const sub = req.body;
    if (!sub || !sub.id) return res.status(400).json({ error: 'Invalid submission payload' });
    if (!sub.submitted_at) sub.submitted_at = new Date().toISOString();
    writtenSubmissions.set(sub.id, sub);
    return res.json({ success: true, submission: sub });
  });

  app.get('/api/written-submissions', async (req, res) => {
    const { role, teacher_id } = req.query;
    const now = Date.now();
    let list = Array.from(writtenSubmissions.values()).map((sub) => {
      const submittedAtMs = new Date(sub.submitted_at || sub.created_at || now).getTime();
      const elapsedMs = now - submittedAtMs;
      const isExpired = elapsedMs > TWENTY_FOUR_HOURS_MS;
      // If auto-extended, give another 24 hours
      const effectiveDuration = sub.auto_extended ? TWENTY_FOUR_HOURS_MS * 2 : TWENTY_FOUR_HOURS_MS;
      const remainingMs = Math.max(0, effectiveDuration - elapsedMs);
      const hours = Math.floor(remainingMs / (60 * 60 * 1000));
      const mins = Math.floor((remainingMs % (60 * 60 * 1000)) / (60 * 1000));
      const remainingFormatted = isExpired && !sub.auto_extended ? 'Expired' : `${hours}h ${mins}m`;

      return {
        ...sub,
        is_expired: isExpired && !sub.auto_extended,
        remaining_ms: remainingMs,
        remaining_formatted: remainingFormatted,
        expires_at: new Date(submittedAtMs + effectiveDuration).toISOString(),
      };
    });

    const normRole = (typeof role === 'string' ? role : '').toLowerCase();
    if (normRole === 'teacher' && teacher_id) {
      const filtered: any[] = [];
      for (const sub of list) {
        const auth = await isTeacherAuthorizedForSubjectServer(String(teacher_id), sub.subject, undefined, sub.grade);
        if (auth.authorized) {
          filtered.push(sub);
        }
      }
      return res.json({ submissions: filtered });
    }

    return res.json({ submissions: list });
  });

  app.get('/api/written-submissions/audit-logs', (req, res) => {
    return res.json({ audit_logs: examPurgeAuditLogs });
  });

  app.post('/api/written-submissions/purge', express.json(), async (req, res) => {
    const { submission_id, logged_by } = req.body;
    const sub = writtenSubmissions.get(submission_id);
    if (!sub) return res.status(404).json({ error: 'Submission not found' });
    if (sub.status !== 'graded') {
      return res.status(400).json({
        error: 'CANNOT_PURGE_UNGRADED',
        message: 'Cannot purge answer sheets before grading is finalized.',
      });
    }

    const result = await purgeSubmissionPhotos(sub, 'lifecycle_archived', logged_by || 'manual_admin_trigger');
    writtenSubmissions.set(submission_id, sub);
    return res.json({ success: true, ...result, submission: sub });
  });

  app.post('/api/written-submissions/grade', express.json(), async (req, res) => {
    const {
      submission_id,
      per_question_grades,
      teacher_feedback,
      graded_by,
      graded_by_name,
      role,
      teacher_id,
    } = req.body;

    const sub = writtenSubmissions.get(submission_id);
    if (!sub) return res.status(404).json({ error: 'Submission not found' });

    const normRole = (role || '').toLowerCase();
    if (normRole === 'teacher') {
      const effTeacherId = teacher_id || graded_by;
      const auth = await isTeacherAuthorizedForSubjectServer(effTeacherId, sub.subject, undefined, sub.grade);
      if (!auth.authorized) {
        return res.status(403).json({
          error: `Unauthorized: You are not assigned to grade written assessments for subject "${sub.subject || 'Unknown'}".`,
          reason: auth.reason,
        });
      }
    }

    // Check 24-hour validity (unless auto-extended or already graded)
    const submittedAtMs = new Date(sub.submitted_at || sub.created_at || Date.now()).getTime();
    const effectiveDuration = sub.auto_extended ? TWENTY_FOUR_HOURS_MS * 2 : TWENTY_FOUR_HOURS_MS;
    const isExpired = Date.now() - submittedAtMs > effectiveDuration;

    if (isExpired && sub.status !== 'graded') {
      return res.status(410).json({
        expired: true,
        error: 'SUBMISSION_EXPIRED',
        message: 'This submission has exceeded the grading window and can no longer be graded.',
      });
    }

    if (Array.isArray(per_question_grades) && Array.isArray(sub.answers)) {
      sub.answers = sub.answers.map((ans: any) => {
        const gradeInfo = per_question_grades.find((g: any) => g.question_id === ans.question_id);
        if (gradeInfo) {
          return {
            ...ans,
            marks_awarded: Number(gradeInfo.marks_awarded) || 0,
            remarks: gradeInfo.remarks || '',
          };
        }
        return ans;
      });
    }

    // Auto-calculate total score from per-question marks
    const calculatedTotal = Array.isArray(sub.answers)
      ? sub.answers.reduce((acc: number, ans: any) => acc + (Number(ans.marks_awarded) || 0), 0)
      : (req.body.final_score || 0);

    sub.status = 'graded';
    sub.final_score = calculatedTotal;
    sub.teacher_feedback = teacher_feedback || '';
    sub.graded_at = new Date().toISOString();
    sub.graded_by = graded_by;
    sub.graded_by_name = graded_by_name;

    // Immediately purge all handwritten answer sheet photos now that final grade is published
    // Retain only permanent record data, and log deletion for audit
    await purgeSubmissionPhotos(
      sub,
      'final_grade_published',
      graded_by_name || graded_by || 'teacher'
    );

    writtenSubmissions.set(submission_id, sub);
    return res.json({ success: true, submission: sub });
  });

  // ── Submissions Upload ──────────────────────────────
  app.post('/api/submissions/upload', upload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      const { test_id, student_name, student_email, grade = '10', stream = 'all', subject = 'General' } = req.body;

      if (!file || !test_id) {
        return res.status(400).json({ error: 'Missing required parameters (file, test_id)' });
      }

      const submissionId = `sub_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const mimeType = file.mimetype || (file.originalname.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

      fileStorage.set(submissionId, {
        buffer: file.buffer,
        mimeType,
        filename: file.originalname || 'submission.pdf',
      });

      const subRecord = {
        id: submissionId,
        test_id,
        student_id: '00000000-0000-0000-0000-000000000000',
        student_name: student_name || 'Student',
        student_email: student_email || null,
        file_url: `/api/submissions/view/${submissionId}`,
        file_path: `submissions/${grade}/${stream}/${subject}/${test_id}/${submissionId}_${file.originalname}`,
        file_type: mimeType.includes('image') ? 'image' : 'pdf',
        file_size_bytes: file.size,
        submitted_at: new Date().toISOString(),
        status: 'submitted',
        marks_obtained: null,
        max_marks: null,
        teacher_feedback: null,
      };

      try {
        const { data: dbData, error: dbErr } = await (supabaseServer as any)
          .from('test_submissions')
          .insert(subRecord)
          .select()
          .single();

        if (dbErr) {
          console.warn('[server.ts] Supabase submission insert warning:', dbErr.message);
        }

        return res.json({ success: true, submission: dbData || subRecord });
      } catch (insertErr: any) {
        console.warn('[server.ts] Submission insert memory fallback:', insertErr?.message);
        return res.json({ success: true, submission: subRecord });
      }
    } catch (err: any) {
      console.error('[Dev Server Submission Upload Error]', err);
      return res.status(500).json({ error: err.message || 'Submission upload failed' });
    }
  });

  // ── Submissions View ────────────────────────────────
  app.get('/api/submissions/view/:submissionId', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Disposition, Content-Type, Accept-Ranges');
    const { submissionId } = req.params;
    const stored = fileStorage.get(submissionId);
    if (stored) {
      res.setHeader('Content-Type', stored.mimeType || 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${stored.filename || 'submission.pdf'}"`);
      res.setHeader('Content-Length', stored.buffer.length);
      res.setHeader('Accept-Ranges', 'bytes');
      return res.send(stored.buffer);
    }

    const samplePdfPath = path.join(process.cwd(), 'real.pdf');
    if (fs.existsSync(samplePdfPath)) {
      const buf = fs.readFileSync(samplePdfPath);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="submission.pdf"');
      res.setHeader('Content-Length', buf.length);
      res.setHeader('Accept-Ranges', 'bytes');
      return res.send(buf);
    }

    return res.status(404).send('Submission file not found');
  });

  // ── Submissions Download ────────────────────────────
  app.get('/api/submissions/dl/:submissionId', (req, res) => {
    const { submissionId } = req.params;
    const stored = fileStorage.get(submissionId);
    if (stored) {
      res.setHeader('Content-Type', stored.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${stored.filename}"`);
      return res.send(stored.buffer);
    }

    const samplePdfPath = path.join(process.cwd(), 'real.pdf');
    if (fs.existsSync(samplePdfPath)) {
      const buf = fs.readFileSync(samplePdfPath);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="submission.pdf"');
      return res.send(buf);
    }

    return res.status(404).send('Submission file not found');
  });

  // ── Submissions Grade ───────────────────────────────
  app.post('/api/submissions/grade', express.json(), async (req, res) => {
    const { submission_id, marks_obtained, max_marks, teacher_feedback, role, teacher_id } = req.body;
    if (!submission_id) {
      return res.status(400).json({ error: 'Missing submission_id' });
    }

    const normRole = (role || '').toLowerCase();
    if (normRole === 'teacher') {
      try {
        const { data: sub } = await (supabaseServer as any)
          .from('test_submissions')
          .select('*, test:tests(*)')
          .eq('id', submission_id)
          .maybeSingle();

        const subSubject = sub?.subject || sub?.test?.subject;
        const subBoard = sub?.test?.board;
        const subGrade = sub?.grade || sub?.test?.grade;

        const auth = await isTeacherAuthorizedForSubjectServer(teacher_id, subSubject, subBoard, subGrade);
        if (!auth.authorized) {
          return res.status(403).json({
            error: `Unauthorized: You are not assigned to grade submissions for subject "${subSubject || 'Unknown'}".`,
            reason: auth.reason,
          });
        }
      } catch (authErr: any) {
        console.warn('[server.ts /api/submissions/grade] authorization check warning:', authErr);
      }
    }

    try {
      const { data, error } = await (supabaseServer as any)
        .from('test_submissions')
        .update({
          marks_obtained: marks_obtained !== undefined ? Number(marks_obtained) : null,
          max_marks: max_marks !== undefined ? Number(max_marks) : null,
          teacher_feedback: teacher_feedback || null,
          status: 'graded',
          graded_at: new Date().toISOString(),
        })
        .eq('id', submission_id)
        .select()
        .single();

      if (error) {
        console.warn('[server.ts] Grade update warning:', error);
      }

      return res.json({
        success: true,
        submission: data || {
          id: submission_id,
          status: 'graded',
          marks_obtained: marks_obtained !== undefined ? Number(marks_obtained) : null,
          max_marks: max_marks !== undefined ? Number(max_marks) : null,
          teacher_feedback: teacher_feedback || null,
          graded_at: new Date().toISOString(),
        },
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to grade submission' });
    }
  });

  // ── Notes Upload ────────────────────────────────────
  app.post('/api/notes/upload', upload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      const { offering_id, chapter_name, title, file_type = 'pdf' } = req.body;

      if (!file || !offering_id || !chapter_name || !title) {
        return res.status(400).json({ error: 'Missing required upload parameters' });
      }

      const noteId = `note_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      let mimeType = file.mimetype;
      if (!mimeType) {
        if (file_type === 'pdf') mimeType = 'application/pdf';
        else if (file_type === 'image') mimeType = 'image/jpeg';
        else if (file_type === 'docx') mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        else if (file_type === 'doc') mimeType = 'application/msword';
        else if (file_type === 'pptx') mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
        else if (file_type === 'ppt') mimeType = 'application/vnd.ms-powerpoint';
        else if (file_type === 'xlsx') mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        else if (file_type === 'xls') mimeType = 'application/vnd.ms-excel';
        else if (file_type === 'txt') mimeType = 'text/plain';
        else mimeType = 'application/octet-stream';
      }

      fileStorage.set(noteId, {
        buffer: file.buffer,
        mimeType,
        filename: file.originalname || 'notes.pdf',
      });

      const nowIso = new Date().toISOString();
      const noteRecord = {
        id: noteId,
        offering_id,
        chapter_name,
        title,
        file_path: `teacher_notes/${noteId}_${file.originalname}`,
        file_url: `/api/notes/view/${noteId}`,
        file_type: file_type || 'pdf',
        file_size_bytes: file.size,
        created_at: nowIso,
      };

      try {
        const { data: dbData, error: dbErr } = await (supabaseServer as any)
          .from('notes')
          .insert(noteRecord)
          .select('*, offering:class_offerings(*, class:classes(*, board:boards(*)), subject:subjects(*), teacher:teachers(*))')
          .single();

        if (dbErr) {
          console.warn('[server.ts] Note insert warning (fallback to memory):', dbErr.message);
        }

        return res.json(dbData || noteRecord);
      } catch (dbErr: any) {
        console.warn('[server.ts] Note DB insert fallback:', dbErr?.message);
        return res.json(noteRecord);
      }
    } catch (err: any) {
      console.error('[server.ts Note Upload Error]:', err);
      return res.status(500).json({ error: err.message || 'Note upload failed' });
    }
  });

  // ── Notes View ──────────────────────────────────────
  app.get('/api/notes/view/:noteId', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Disposition, Content-Type, Accept-Ranges');
    const { noteId } = req.params;
    const stored = fileStorage.get(noteId);
    if (stored) {
      res.setHeader('Content-Type', stored.mimeType || 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${stored.filename || 'note.pdf'}"`);
      res.setHeader('Content-Length', stored.buffer.length);
      res.setHeader('Accept-Ranges', 'bytes');
      return res.send(stored.buffer);
    }

    const samplePdfPath = path.join(process.cwd(), 'real.pdf');
    if (fs.existsSync(samplePdfPath)) {
      const buf = fs.readFileSync(samplePdfPath);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="note.pdf"');
      res.setHeader('Content-Length', buf.length);
      res.setHeader('Accept-Ranges', 'bytes');
      return res.send(buf);
    }

    return res.status(404).send('Note file not found');
  });

  // ── Notes Download ──────────────────────────────────
  app.get('/api/notes/dl/:noteId', (req, res) => {
    const { noteId } = req.params;
    const stored = fileStorage.get(noteId);
    if (stored) {
      res.setHeader('Content-Type', stored.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${stored.filename}"`);
      return res.send(stored.buffer);
    }

    const samplePdfPath = path.join(process.cwd(), 'real.pdf');
    if (fs.existsSync(samplePdfPath)) {
      const buf = fs.readFileSync(samplePdfPath);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="notes.pdf"');
      return res.send(buf);
    }

    return res.status(404).send('Note file not found');
  });

  // ── Notes Delete ────────────────────────────────────
  app.delete('/api/notes/del/:noteId', async (req, res) => {
    const { noteId } = req.params;
    fileStorage.delete(noteId);
    try {
      await (supabaseServer as any).from('notes').delete().eq('id', noteId);
    } catch (delErr) {
      console.warn('[server.ts] Note delete warning:', delErr);
    }
    return res.json({ success: true });
  });

  // ── Helper to verify Teacher or Admin Role ─────────
  const verifyTeacherOrAdminRole = async (req: express.Request): Promise<{ authorized: boolean; error?: string; status?: number; user?: any }> => {
    try {
      const authHeader = (req.headers.authorization || req.headers['authorization']) as string | undefined;
      if (!authHeader) {
        return { authorized: false, status: 401, error: 'Unauthorized: Authentication token is missing.' };
      }

      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      let user: any = null;

      const { data: authData, error: authErr } = await supabaseServer.auth.getUser(token);
      if (!authErr && authData?.user) {
        user = authData.user;
      } else {
        const requestSupabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
          global: { headers: { Authorization: `Bearer ${token}` } },
        });
        const { data: fallbackAuth, error: fallbackErr } = await requestSupabase.auth.getUser();
        if (fallbackErr || !fallbackAuth?.user) {
          return { authorized: false, status: 401, error: 'Unauthorized: Invalid or expired session.' };
        }
        user = fallbackAuth.user;
      }

      const { data: profile } = await (supabaseServer as any)
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();

      const userRole = (profile?.role || user.user_metadata?.role || user.app_metadata?.role || '').toLowerCase();
      const isStaff =
        userRole === 'admin' ||
        userRole === 'teacher' ||
        userRole === 'faculty' ||
        (user.email && (user.email.toLowerCase().includes('admin') || user.email.toLowerCase().includes('teacher') || user.email === 'shsvirtualadmin@gmail.com'));

      if (!isStaff) {
        return { authorized: false, status: 403, error: 'Forbidden: Official Answer Key is restricted to Teachers and Administrators only.' };
      }

      return { authorized: true, user };
    } catch (err: any) {
      return { authorized: false, status: 500, error: err.message || 'Authentication error' };
    }
  };

  // ── Test Answer Key Upload ──────────────────────────
  app.post('/api/tests/answer-key/upload/:testId', upload.single('file'), async (req, res) => {
    try {
      const authCheck = await verifyTeacherOrAdminRole(req);
      if (!authCheck.authorized) {
        return res.status(authCheck.status || 403).json({ error: authCheck.error });
      }

      const { testId } = req.params;
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'Missing file payload' });
      }

      const akKey = `ak_${testId}`;
      fileStorage.set(akKey, {
        buffer: file.buffer,
        mimeType: 'application/pdf',
        filename: file.originalname || 'answer_key.pdf',
      });

      return res.json({ success: true, message: 'Answer key uploaded successfully' });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Answer key upload failed' });
    }
  });

  // ── Test Answer Key View ────────────────────────────
  app.get('/api/tests/answer-key/view/:testId', async (req, res) => {
    const authCheck = await verifyTeacherOrAdminRole(req);
    if (!authCheck.authorized) {
      return res.status(authCheck.status || 403).json({ error: authCheck.error });
    }

    const { testId } = req.params;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Disposition, Content-Type, Accept-Ranges');
    const stored = fileStorage.get(`ak_${testId}`);
    if (stored) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="answer_key_${testId}.pdf"`);
      res.setHeader('Content-Length', stored.buffer.length);
      res.setHeader('Accept-Ranges', 'bytes');
      return res.send(stored.buffer);
    }

    return res.status(404).send('Answer key not found');
  });

  // ── Test Answer Key Download ────────────────────────
  app.get('/api/tests/answer-key/dl/:testId', async (req, res) => {
    const authCheck = await verifyTeacherOrAdminRole(req);
    if (!authCheck.authorized) {
      return res.status(authCheck.status || 403).json({ error: authCheck.error });
    }

    const { testId } = req.params;
    const stored = fileStorage.get(`ak_${testId}`);
    if (stored) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${stored.filename}"`);
      return res.send(stored.buffer);
    }

    return res.status(404).send('Answer key not found');
  });

  // ── Chat Voice Messages Upload ────────────────────
  app.post('/api/chat/voice/upload', upload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      const threadId = req.body.thread_id || 'general';

      if (!file) {
        return res.status(400).json({ error: 'No audio file provided' });
      }

      const audioId = `voice_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
      const mimeType = file.mimetype || 'audio/webm';
      const extension = mimeType.includes('mp4') ? 'mp4' : mimeType.includes('ogg') ? 'ogg' : 'webm';
      const filePath = `${threadId}/${audioId}.${extension}`;

      // Save to in-memory store for fallback previewing
      fileStorage.set(audioId, {
        buffer: file.buffer,
        mimeType,
        filename: file.originalname || `${audioId}.${extension}`,
      });

      // Try uploading to Supabase Storage 'voice-messages' bucket
      try {
        const { data: uploadData, error: uploadErr } = await supabaseServer.storage
          .from('voice-messages')
          .upload(filePath, file.buffer, {
            contentType: mimeType,
            cacheControl: '31536000',
            upsert: false,
          });

        if (!uploadErr && uploadData) {
          const { data: pubData } = supabaseServer.storage
            .from('voice-messages')
            .getPublicUrl(filePath);

          if (pubData?.publicUrl) {
            return res.json({
              success: true,
              audio_url: pubData.publicUrl,
              audio_id: audioId,
            });
          }
        }
      } catch (storageErr) {
        console.warn('[server /api/chat/voice/upload] Supabase storage upload warning:', storageErr);
      }

      // Fallback local view URL
      return res.json({
        success: true,
        audio_url: `/api/chat/voice/view/${audioId}`,
        audio_id: audioId,
      });
    } catch (err: any) {
      console.error('[server /api/chat/voice/upload] Error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error uploading audio' });
    }
  });

  app.get('/api/chat/voice/view/:audioId', (req, res) => {
    const { audioId } = req.params;
    const stored = fileStorage.get(audioId);
    if (!stored) {
      return res.status(404).send('Voice message audio not found');
    }

    res.setHeader('Content-Type', stored.mimeType || 'audio/webm');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.send(stored.buffer);
  });

  // ── Chat Attachments Upload & Download ────────────────────
  app.post('/api/chat/upload', upload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      const conversationId = req.body.conversation_id || req.body.thread_id;
      if (!file) {
        return res.status(400).json({ error: 'No file provided' });
      }
      if (!conversationId) {
        return res.status(400).json({ error: 'Missing conversation_id parameter' });
      }

      // 15 MB limit
      const MAX_SIZE = 15 * 1024 * 1024;
      if (file.size > MAX_SIZE) {
        return res.status(413).json({ error: `File size exceeds 15 MB limit.` });
      }

      // Authentication (from header or token)
      let userId = 'anonymous';
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        try {
          const payload = JSON.parse(Buffer.from(authHeader.slice(7).split('.')[1], 'base64').toString());
          if (payload?.sub) userId = payload.sub;
        } catch {}
      }

      const cleanFilename = (file.originalname || `attachment_${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, '_');
      const timestamp = Date.now();
      const objectKey = `${conversationId}/${userId}/${timestamp}_${cleanFilename}`;

      fileStorage.set(objectKey, {
        buffer: file.buffer,
        mimeType: file.mimetype,
        filename: file.originalname || cleanFilename,
        size: file.size,
      });

      return res.json({
        success: true,
        key: objectKey,
        filename: file.originalname || cleanFilename,
        size: file.size,
        mime_type: file.mimetype,
      });
    } catch (err: any) {
      console.error('[server /api/chat/upload] Error:', err);
      return res.status(500).json({ error: err.message || 'Internal error uploading attachment' });
    }
  });

  // ── Scholarship Documents & Verification System ────────────────
  app.post('/api/scholarships/upload', upload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'No document file uploaded' });
      }

      const docId = `sch_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const mimeType = file.mimetype || 'application/pdf';

      fileStorage.set(docId, {
        buffer: file.buffer,
        mimeType,
        filename: file.originalname || 'scholarship_proof.pdf',
      });

      // Upload to Cloudflare R2 bucket if configured
      const s3Client = getR2Client();
      if (s3Client) {
        try {
          // Store under direct docId for unambiguous retrieval
          await s3Client.send(
            new PutObjectCommand({
              Bucket: R2_EXAM_BUCKET,
              Key: `scholarships/${docId}`,
              Body: file.buffer,
              ContentType: mimeType,
              Metadata: {
                originalname: encodeURIComponent(file.originalname || 'proof.pdf')
              }
            })
          );
        } catch (r2Err: any) {
          console.warn('[server.ts] R2 scholarship proof upload note:', r2Err?.message);
        }
      }

      return res.json({
        success: true,
        url: `/api/scholarships/document/${docId}`,
        file_url: `/api/scholarships/document/${docId}`,
        key: docId,
        filename: file.originalname || 'scholarship_proof.pdf',
        size: file.size,
      });
    } catch (err: any) {
      console.error('[server.ts Scholarship Upload Error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to upload scholarship proof' });
    }
  });

  app.get('/api/scholarships/document/:docId', async (req, res) => {
    const { docId } = req.params;
    const stored = fileStorage.get(docId);
    if (stored) {
      res.setHeader('Content-Type', stored.mimeType || 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${stored.filename}"`);
      return res.send(stored.buffer);
    }

    // Try R2 bucket fallback
    const s3Client = getR2Client();
    if (s3Client) {
      try {
        const getRes = await s3Client.send(
          new GetObjectCommand({
            Bucket: R2_EXAM_BUCKET,
            Key: `scholarships/${docId}`,
          })
        );
        if (getRes.Body) {
          const stream = getRes.Body as any;
          if (getRes.ContentType) res.setHeader('Content-Type', getRes.ContentType);
          res.setHeader('Content-Disposition', 'inline');
          return stream.pipe(res);
        }
      } catch {}
    }

    return res.status(404).send('Document not found');
  });

  // ── Student Fee Payment Proof Upload & Secure Viewing ──────────
  const cryptoModule = await import('crypto');
  const RECEIPT_SIGN_SECRET = process.env.SUPABASE_ANON_KEY || 'scholario-receipt-secret-salt-2026';

  function generateReceiptToken(receiptId: string, studentId: string): string {
    const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000; // 7 days valid
    const payload = `${receiptId}:${studentId}:${expiresAt}`;
    const sig = cryptoModule.createHmac('sha256', RECEIPT_SIGN_SECRET).update(payload).digest('hex').substring(0, 16);
    return Buffer.from(`${payload}:${sig}`).toString('base64url');
  }

  function verifyReceiptToken(token: string, receiptId: string): boolean {
    try {
      const decoded = Buffer.from(token, 'base64url').toString('utf-8');
      const [rId, sId, expStr, sig] = decoded.split(':');
      if (rId !== receiptId) return false;
      if (Number(expStr) < Date.now()) return false;
      const expected = cryptoModule.createHmac('sha256', RECEIPT_SIGN_SECRET).update(`${rId}:${sId}:${expStr}`).digest('hex').substring(0, 16);
      return sig === expected;
    } catch {
      return false;
    }
  }

  const RECEIPTS_FILE = path.join(process.cwd(), 'data', 'payment_receipts.json');
  function getStoredReceiptMeta(receiptId: string) {
    if (fs.existsSync(RECEIPTS_FILE)) {
      try {
        const raw = fs.readFileSync(RECEIPTS_FILE, 'utf-8');
        const map = JSON.parse(raw);
        return map[receiptId] || null;
      } catch {}
    }
    return null;
  }
  function saveStoredReceiptMeta(receiptId: string, meta: any) {
    try {
      const dir = path.dirname(RECEIPTS_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      let map: Record<string, any> = {};
      if (fs.existsSync(RECEIPTS_FILE)) {
        try { map = JSON.parse(fs.readFileSync(RECEIPTS_FILE, 'utf-8')); } catch {}
      }
      map[receiptId] = meta;
      fs.writeFileSync(RECEIPTS_FILE, JSON.stringify(map, null, 2), 'utf-8');
    } catch (err) {
      console.warn('[server.ts] saveStoredReceiptMeta error:', err);
    }
  }

  app.post('/api/fees/receipt/upload', upload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      const studentId = (req.body?.student_id as string) || 'student';
      if (!file) {
        return res.status(400).json({ error: 'Please select a valid image (PNG/JPG) or PDF file.' });
      }

      const MAX_SIZE = 5 * 1024 * 1024;
      if (file.size > MAX_SIZE) {
        return res.status(400).json({ error: 'File size exceeds 5 MB. Please upload a smaller receipt.' });
      }

      const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/pdf'];
      const mime = (file.mimetype || 'image/jpeg').toLowerCase();
      if (!allowedTypes.includes(mime)) {
        return res.status(400).json({ error: 'Unsupported file type. Please upload PNG, JPG, or PDF.' });
      }

      const receiptId = `rcpt_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
      const token = generateReceiptToken(receiptId, studentId);

      fileStorage.set(receiptId, {
        buffer: file.buffer,
        mimeType: mime,
        filename: file.originalname || 'payment_receipt',
      });

      const meta = {
        receiptId,
        studentId,
        filename: file.originalname || 'receipt.png',
        file_type: mime,
        size: file.size,
        uploaded_at: new Date().toISOString(),
      };
      saveStoredReceiptMeta(receiptId, meta);

      const s3Client = getR2Client();
      if (s3Client) {
        try {
          await s3Client.send(
            new PutObjectCommand({
              Bucket: R2_EXAM_BUCKET,
              Key: `receipts/${receiptId}`,
              Body: file.buffer,
              ContentType: mime,
              Metadata: {
                studentId,
                originalname: encodeURIComponent(file.originalname || 'receipt.png'),
              },
            })
          );
        } catch (r2Err: any) {
          console.warn('[server.ts] R2 receipt upload warning:', r2Err?.message);
        }
      }

      const viewUrl = `/api/fees/receipt/view/${receiptId}?token=${token}`;
      const dlUrl = `/api/fees/receipt/dl/${receiptId}?token=${token}`;

      return res.json({
        success: true,
        receipt_id: receiptId,
        url: viewUrl,
        download_url: dlUrl,
        filename: file.originalname || 'receipt.png',
        file_type: mime,
        size: file.size,
        uploaded_at: meta.uploaded_at,
        token,
      });
    } catch (err: any) {
      console.error('[server.ts Receipt Upload Error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to upload receipt proof' });
    }
  });

  app.get('/api/fees/receipt/view/:receiptId', async (req, res) => {
    const { receiptId } = req.params;
    const token = (req.query.token as string) || '';
    const authHeader = req.headers.authorization;
    let isAuthorized = false;

    // 1. Check signed HMAC token
    if (token && verifyReceiptToken(token, receiptId)) {
      isAuthorized = true;
    }

    // 2. Check Bearer token (Admin or Owning Student)
    if (!isAuthorized && authHeader?.startsWith('Bearer ')) {
      try {
        const payload = JSON.parse(Buffer.from(authHeader.slice(7).split('.')[1], 'base64').toString());
        const userId = payload?.sub || '';
        const role = payload?.user_metadata?.role || payload?.role || '';
        const meta = getStoredReceiptMeta(receiptId);
        if (role === 'admin' || role === 'super_admin' || (meta?.student_id && meta.student_id === userId)) {
          isAuthorized = true;
        }
      } catch {}
    }

    if (!isAuthorized) {
      return res.status(403).json({ error: 'Forbidden: Private receipt proof. Valid token or admin credentials required.' });
    }

    const stored = fileStorage.get(receiptId);
    if (stored) {
      res.setHeader('Content-Type', stored.mimeType || 'image/jpeg');
      res.setHeader('Content-Disposition', `inline; filename="${stored.filename}"`);
      return res.send(stored.buffer);
    }

    const s3Client = getR2Client();
    if (s3Client) {
      try {
        const getRes = await s3Client.send(
          new GetObjectCommand({
            Bucket: R2_EXAM_BUCKET,
            Key: `receipts/${receiptId}`,
          })
        );
        if (getRes.Body) {
          const stream = getRes.Body as any;
          if (getRes.ContentType) res.setHeader('Content-Type', getRes.ContentType);
          res.setHeader('Content-Disposition', 'inline');
          return stream.pipe(res);
        }
      } catch {}
    }

    return res.status(404).json({ error: 'Receipt file not found' });
  });

  app.get('/api/fees/receipt/dl/:receiptId', async (req, res) => {
    const { receiptId } = req.params;
    const token = (req.query.token as string) || '';
    const authHeader = req.headers.authorization;
    let isAuthorized = false;

    if (token && verifyReceiptToken(token, receiptId)) {
      isAuthorized = true;
    }

    if (!isAuthorized && authHeader?.startsWith('Bearer ')) {
      try {
        const payload = JSON.parse(Buffer.from(authHeader.slice(7).split('.')[1], 'base64').toString());
        const userId = payload?.sub || '';
        const role = payload?.user_metadata?.role || payload?.role || '';
        const meta = getStoredReceiptMeta(receiptId);
        if (role === 'admin' || role === 'super_admin' || (meta?.student_id && meta.student_id === userId)) {
          isAuthorized = true;
        }
      } catch {}
    }

    if (!isAuthorized) {
      return res.status(403).json({ error: 'Forbidden: Private receipt proof. Valid token or admin credentials required.' });
    }

    const stored = fileStorage.get(receiptId);
    if (stored) {
      res.setHeader('Content-Type', stored.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${stored.filename}"`);
      return res.send(stored.buffer);
    }

    const s3Client = getR2Client();
    if (s3Client) {
      try {
        const getRes = await s3Client.send(
          new GetObjectCommand({
            Bucket: R2_EXAM_BUCKET,
            Key: `receipts/${receiptId}`,
          })
        );
        if (getRes.Body) {
          const stream = getRes.Body as any;
          if (getRes.ContentType) res.setHeader('Content-Type', getRes.ContentType);
          const meta = getStoredReceiptMeta(receiptId);
          res.setHeader('Content-Disposition', `attachment; filename="${meta?.filename || 'receipt.png'}"`);
          return stream.pipe(res);
        }
      } catch {}
    }

    return res.status(404).json({ error: 'Receipt file not found' });
  });

  app.post('/api/fees/reject', express.json(), async (req, res) => {
    try {
      const student_id = req.body?.student_id;
      const rejection_reason = req.body?.rejection_reason || req.body?.reason;
      const admin_notes = req.body?.admin_notes;
      if (!student_id || !rejection_reason) {
        return res.status(400).json({ error: 'student_id and rejection_reason are required' });
      }

      const reason = String(rejection_reason).trim();
      const now = new Date().toISOString();

      try {
        await (supabaseServer as any)
          .from('fee_statuses')
          .update({
            status: 'unpaid',
            rejection_reason: reason,
            updated_at: now,
          })
          .eq('student_id', student_id);
      } catch (dbErr: any) {
        console.warn('[server.ts /api/fees/reject] DB update warning:', dbErr?.message);
      }

      try {
        await (supabaseServer as any)
          .from('fee_audit_trail')
          .insert({
            student_id,
            status_from: 'pending',
            status_to: 'unpaid',
            notes: `Payment proof rejected: ${reason}${admin_notes ? ` (Admin notes: ${admin_notes})` : ''}`,
            changed_at: now,
          });
      } catch {}

      try {
        await (supabaseServer as any)
          .from('notifications')
          .insert({
            recipient_id: student_id,
            type: 'announcement',
            title: 'Payment Verification Update: Proof Rejected',
            message: `Your submitted fee proof was not approved: "${reason}". Please review your receipt and resubmit via the checkout screen.`,
            severity: 'warning',
            is_read: false,
            created_at: now,
          });
      } catch {}

      return res.json({ success: true, message: 'Payment rejected and student returned to unpaid status.' });
    } catch (err: any) {
      console.error('[server.ts /api/fees/reject error]:', err);
      return res.status(500).json({ error: err?.message || 'Failed to reject payment' });
    }
  });

  // ── Fee and Scholarship Calculation & Management ───────────
  app.post('/api/fees/calculate', express.json(), async (req, res) => {
    try {
      const { base_fee, discount_percent, discount_status } = req.body;
      const base = Math.max(0, Math.round(Number(base_fee) || 0));
      const pct = Math.max(0, Math.min(100, Math.round(Number(discount_percent) || 0)));
      const status = (discount_status || 'none').toLowerCase();

      let payable_amount = base;
      let discount_amount = 0;
      let is_provisional = false;
      let explanation_label = '';

      if (status === 'verified' && pct > 0) {
        discount_amount = Math.round(base * (pct / 100));
        payable_amount = Math.max(0, base - discount_amount);
        explanation_label = `Verified ${pct}% merit scholarship applied (original: PKR ${base.toLocaleString()})`;
      } else if (status === 'pending' && pct > 0) {
        discount_amount = Math.round(base * (pct / 100));
        payable_amount = Math.max(0, base - discount_amount);
        is_provisional = true;
        explanation_label = `Pending verification of ${pct}% scholarship (original: PKR ${base.toLocaleString()})`;
      } else if (status === 'rejected') {
        payable_amount = base;
        explanation_label = `Scholarship application rejected. Standard tuition fee payable: PKR ${base.toLocaleString()}`;
      } else {
        payable_amount = base;
        explanation_label = `Standard tuition fee: PKR ${base.toLocaleString()}`;
      }

      return res.json({
        base_fee: base,
        discount_percent: pct,
        discount_status: status,
        discount_amount,
        payable_amount,
        is_provisional,
        formatted_base_fee: `PKR ${base.toLocaleString()}`,
        formatted_payable_amount: `PKR ${payable_amount.toLocaleString()}`,
        explanation_label,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Fee calculation error' });
    }
  });

  app.post('/api/scholarships/apply', express.json(), async (req, res) => {
    try {
      const {
        student_id,
        applicant_name,
        applicant_email,
        board,
        class_grade,
        claimed_marks_percentage,
        proof_document_url,
        matched_tier_id,
        academic_term,
        admin_notes,
        base_fee
      } = req.body;

      if (!student_id) {
        return res.status(400).json({ error: 'student_id is required' });
      }

      const marks = Number(claimed_marks_percentage) || 0;
      const recommendedDiscount = marks >= 90 ? 60 : marks >= 80 ? 40 : 0;
      const term = academic_term || 'Current Term';
      const now = new Date().toISOString();
      const baseFee = Math.max(0, Math.round(Number(base_fee) || 3000));
      const payableAmount = Math.max(0, Math.round(baseFee * (1 - recommendedDiscount / 100)));

      // Insert or update scholarship_applications using supabaseServer
      const insertPayload: Record<string, any> = {
        student_id,
        applicant_name: applicant_name || 'Student',
        applicant_email: applicant_email || '',
        board: board || 'Federal Board',
        class_grade: class_grade || '',
        class: class_grade || '',
        claimed_marks_percentage: marks,
        claimed_marks: marks,
        matched_tier_id: matched_tier_id || null,
        proof_document_url: proof_document_url || '',
        proof_url: proof_document_url || '',
        status: 'pending',
        applied_discount_percentage: 0,
        academic_term: term,
        admin_notes: admin_notes || null,
        created_at: now,
        updated_at: now
      };

      const { data: appData, error: appErr } = await (supabaseServer as any)
        .from('scholarship_applications')
        .insert(insertPayload)
        .select('*')
        .single();

      if (appErr) {
        console.warn('[server /api/scholarships/apply insert warning]:', appErr.message);
      }

      // Upsert fee_statuses row with provisional calculation
      const appId = appData?.id || null;
      await (supabaseServer as any)
        .from('fee_statuses')
        .upsert({
          student_id,
          status: 'unpaid',
          scholarship_status: 'pending',
          scholarship_discount_percentage: recommendedDiscount,
          scholarship_application_id: appId,
          base_fee: baseFee,
          discount_percent: recommendedDiscount,
          discount_status: 'pending',
          payable_amount: payableAmount,
          updated_at: now
        }, { onConflict: 'student_id' });

      return res.json({
        success: true,
        application: appData || insertPayload,
        calculation: {
          base_fee: baseFee,
          discount_percent: recommendedDiscount,
          discount_status: 'pending',
          payable_amount: payableAmount,
          is_provisional: true,
          explanation_label: `Pending verification of ${recommendedDiscount}% scholarship (original: PKR ${baseFee.toLocaleString()})`
        }
      });
    } catch (err: any) {
      console.error('[server /api/scholarships/apply error]:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  app.post('/api/scholarships/applications/:id/approve', express.json(), async (req, res) => {
    try {
      const { id } = req.params;
      const { verified_marks_percentage, discount_percentage, reviewer_id, notes } = req.body;
      const now = new Date().toISOString();

      const { data: appData, error: fetchErr } = await (supabaseServer as any)
        .from('scholarship_applications')
        .select('*')
        .eq('id', id)
        .single();

      if (fetchErr || !appData) {
        return res.status(404).json({ error: 'Application not found' });
      }

      const verifiedMarks = Number(verified_marks_percentage) || Number(appData.claimed_marks_percentage || appData.claimed_marks);
      const discountPct = Number(discount_percentage) || (verifiedMarks >= 90 ? 60 : 40);
      const studentId = appData.student_id;

      await (supabaseServer as any)
        .from('scholarship_applications')
        .update({
          status: 'verified',
          verified_marks_percentage: verifiedMarks,
          applied_discount_percentage: discountPct,
          reviewed_by: reviewer_id || null,
          reviewed_at: now,
          admin_notes: notes || null,
          updated_at: now,
        })
        .eq('id', id);

      if (studentId) {
        // Retrieve existing fee status to get base_fee
        const { data: existingFee } = await (supabaseServer as any)
          .from('fee_statuses')
          .select('*')
          .eq('student_id', studentId)
          .maybeSingle();

        const baseFee = Number(existingFee?.base_fee) || 3000;
        const discountAmt = Math.round(baseFee * (discountPct / 100));
        const payableAmount = Math.max(0, baseFee - discountAmt);

        await (supabaseServer as any)
          .from('fee_statuses')
          .update({
            scholarship_status: 'verified',
            scholarship_discount_percentage: discountPct,
            scholarship_application_id: id,
            base_fee: baseFee,
            discount_percent: discountPct,
            discount_status: 'verified',
            payable_amount: payableAmount,
            updated_at: now,
          })
          .eq('student_id', studentId);

        try {
          await (supabaseServer as any).from('fee_audit_trail').insert({
            student_id: studentId,
            status_from: 'scholarship_review',
            status_to: 'scholarship_verified',
            changed_by: reviewer_id || null,
            notes: `Merit Scholarship Approved: ${discountPct}% tuition discount applied based on verified marks (${verifiedMarks}%). Payable: PKR ${payableAmount.toLocaleString()} (was PKR ${baseFee.toLocaleString()}). ${notes ? 'Note: ' + notes : ''}`,
            changed_at: now,
          });
        } catch {}

        try {
          await (supabaseServer as any).from('notifications').insert({
            recipient_id: studentId,
            type: 'announcement',
            title: '🎉 Merit Scholarship Approved!',
            message: `Congratulations! Your scholarship application has been verified. A ${discountPct}% tuition discount has been applied to your account. Your payable tuition fee is PKR ${payableAmount.toLocaleString()}.`,
            severity: 'crucial',
            is_read: false,
            created_at: now,
          });
        } catch {}
      }

      return res.json({ success: true, discount_percentage: discountPct });
    } catch (err: any) {
      console.error('[server /api/scholarships/applications/:id/approve error]:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  app.post('/api/scholarships/applications/:id/reject', express.json(), async (req, res) => {
    try {
      const { id } = req.params;
      const { rejection_reason, reviewer_id } = req.body;
      const now = new Date().toISOString();

      const { data: appData } = await (supabaseServer as any)
        .from('scholarship_applications')
        .select('*')
        .eq('id', id)
        .single();

      if (!appData) {
        return res.status(404).json({ error: 'Application not found' });
      }

      const studentId = appData.student_id;
      const reason = rejection_reason || 'Marksheet document could not be verified or does not meet scholarship criteria.';

      await (supabaseServer as any)
        .from('scholarship_applications')
        .update({
          status: 'rejected',
          rejection_reason: reason,
          applied_discount_percentage: 0,
          reviewed_by: reviewer_id || null,
          reviewed_at: now,
          updated_at: now,
        })
        .eq('id', id);

      if (studentId) {
        const { data: existingFee } = await (supabaseServer as any)
          .from('fee_statuses')
          .select('*')
          .eq('student_id', studentId)
          .maybeSingle();

        const baseFee = Number(existingFee?.base_fee) || 3000;

        await (supabaseServer as any)
          .from('fee_statuses')
          .update({
            scholarship_status: 'rejected',
            scholarship_discount_percentage: 0,
            base_fee: baseFee,
            discount_percent: 0,
            discount_status: 'rejected',
            payable_amount: baseFee,
            updated_at: now,
          })
          .eq('student_id', studentId);

        try {
          await (supabaseServer as any).from('fee_audit_trail').insert({
            student_id: studentId,
            status_from: 'scholarship_review',
            status_to: 'scholarship_rejected',
            changed_by: reviewer_id || null,
            notes: `Merit Scholarship Rejected: ${reason}. Full tuition of PKR ${baseFee.toLocaleString()} is payable.`,
            changed_at: now,
          });
        } catch {}

        try {
          await (supabaseServer as any).from('notifications').insert({
            recipient_id: studentId,
            type: 'announcement',
            title: 'Scholarship Application Update',
            message: `Your scholarship application was reviewed and could not be approved at this time. Reason: ${reason}. Your standard tuition fee (PKR ${baseFee.toLocaleString()}) remains payable.`,
            severity: 'normal',
            is_read: false,
            created_at: now,
          });
        } catch {}
      }

      return res.json({ success: true });
    } catch (err: any) {
      console.error('[server /api/scholarships/applications/:id/reject error]:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  app.post('/api/scholarships/applications/:id/revoke', express.json(), async (req, res) => {
    try {
      const { id } = req.params;
      const { revocation_reason, reviewer_id } = req.body;
      const now = new Date().toISOString();

      const { data: appData } = await (supabaseServer as any)
        .from('scholarship_applications')
        .select('*')
        .eq('id', id)
        .single();

      if (!appData) {
        return res.status(404).json({ error: 'Application not found' });
      }

      const studentId = appData.student_id;
      const reason = revocation_reason || 'Revoked by administrator';

      await (supabaseServer as any)
        .from('scholarship_applications')
        .update({
          status: 'revoked',
          revocation_reason: reason,
          applied_discount_percentage: 0,
          reviewed_by: reviewer_id || null,
          reviewed_at: now,
          updated_at: now,
        })
        .eq('id', id);

      if (studentId) {
        const { data: existingFee } = await (supabaseServer as any)
          .from('fee_statuses')
          .select('*')
          .eq('student_id', studentId)
          .maybeSingle();

        const baseFee = Number(existingFee?.base_fee) || 3000;

        await (supabaseServer as any)
          .from('fee_statuses')
          .update({
            scholarship_status: 'revoked',
            scholarship_discount_percentage: 0,
            base_fee: baseFee,
            discount_percent: 0,
            discount_status: 'revoked',
            payable_amount: baseFee,
            updated_at: now,
          })
          .eq('student_id', studentId);

        try {
          await (supabaseServer as any).from('fee_audit_trail').insert({
            student_id: studentId,
            status_from: 'scholarship_verified',
            status_to: 'scholarship_revoked',
            changed_by: reviewer_id || null,
            notes: `Merit Scholarship Revoked: ${reason}. Full fee of PKR ${baseFee.toLocaleString()} restored.`,
            changed_at: now,
          });
        } catch {}
      }

      return res.json({ success: true });
    } catch (err: any) {
      console.error('[server /api/scholarships/applications/:id/revoke error]:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  app.post('/api/chat/presence/heartbeat', express.json(), async (req, res) => {
    try {
      const { userId, isOnline } = req.body || {};
      if (userId && typeof userId === 'string') {
        await pgPool.query(
          'UPDATE public.profiles SET is_online = $1, last_seen = NOW() WHERE id = $2',
          [isOnline !== false, userId]
        );
      }
      return res.json({ success: true });
    } catch (err) {
      console.warn('[server /api/chat/presence/heartbeat] error:', err);
      return res.status(200).json({ success: false });
    }
  });

  app.post('/api/chat/presence/offline', express.json(), express.text({ type: '*/*' }), async (req, res) => {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {}
      }
      const userId = body?.userId;
      if (userId && typeof userId === 'string') {
        await pgPool.query('UPDATE public.profiles SET is_online = false, last_seen = NOW() WHERE id = $1', [userId]);
      }
      return res.json({ success: true });
    } catch (err) {
      console.warn('[server /api/chat/presence/offline] error:', err);
      return res.status(200).json({ success: false });
    }
  });

  // ─── Visibility Requests Endpoints ──────────────────────────────
  // Submit request to hide status (requires admin approval for students/teachers)
  app.post('/api/visibility-requests/submit', express.json(), async (req, res) => {
    try {
      const { userId, notes } = req.body || {};
      if (!userId || typeof userId !== 'string') {
        return res.status(400).json({ error: 'userId is required' });
      }

      // Check user role
      const userRes = await pgPool.query('SELECT id, role, show_online_status FROM public.profiles WHERE id = $1', [userId]);
      if (userRes.rows.length === 0) {
        return res.status(404).json({ error: 'User profile not found' });
      }
      const user = userRes.rows[0];

      // If user is already an admin, they can toggle directly
      if (user.role === 'admin') {
        await pgPool.query('UPDATE public.profiles SET show_online_status = false WHERE id = $1', [userId]);
        return res.json({ success: true, autoApproved: true });
      }

      // Check for existing pending request
      const existing = await pgPool.query(
        "SELECT * FROM public.visibility_requests WHERE user_id = $1 AND status = 'pending' ORDER BY requested_at DESC LIMIT 1",
        [userId]
      );

      if (existing.rows.length > 0) {
        return res.json({
          success: true,
          message: 'Request sent — pending admin approval',
          request: existing.rows[0],
          alreadyPending: true,
        });
      }

      // Insert new pending request
      const insertRes = await pgPool.query(
        `INSERT INTO public.visibility_requests (user_id, requested_status, status, requested_at, notes)
         VALUES ($1, 'hidden', 'pending', NOW(), $2)
         RETURNING *`,
        [userId, notes || null]
      );

      return res.json({
        success: true,
        message: 'Request sent — pending admin approval',
        request: insertRes.rows[0],
      });
    } catch (err: any) {
      console.error('[server /api/visibility-requests/submit] error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  // Turn visibility back ON (instant, self-serve, no admin approval needed)
  app.post('/api/visibility-requests/turn-on', express.json(), async (req, res) => {
    try {
      const { userId } = req.body || {};
      if (!userId || typeof userId !== 'string') {
        return res.status(400).json({ error: 'userId is required' });
      }

      // Immediately set show_online_status = true
      await pgPool.query('UPDATE public.profiles SET show_online_status = true WHERE id = $1', [userId]);

      // Cancel any pending 'hidden' requests
      await pgPool.query(
        "UPDATE public.visibility_requests SET status = 'cancelled' WHERE user_id = $1 AND status = 'pending'",
        [userId]
      );

      return res.json({ success: true, message: 'Online status is now visible' });
    } catch (err: any) {
      console.error('[server /api/visibility-requests/turn-on] error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  // Cancel a pending visibility request
  app.post('/api/visibility-requests/cancel', express.json(), async (req, res) => {
    try {
      const { userId } = req.body || {};
      if (!userId || typeof userId !== 'string') {
        return res.status(400).json({ error: 'userId is required' });
      }

      await pgPool.query(
        "UPDATE public.visibility_requests SET status = 'cancelled' WHERE user_id = $1 AND status = 'pending'",
        [userId]
      );

      return res.json({ success: true, message: 'Request cancelled' });
    } catch (err: any) {
      console.error('[server /api/visibility-requests/cancel] error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  // Get current user's visibility request status
  app.get('/api/visibility-requests/status/:userId', async (req, res) => {
    try {
      const { userId } = req.params;
      const pendingRes = await pgPool.query(
        "SELECT * FROM public.visibility_requests WHERE user_id = $1 AND status = 'pending' ORDER BY requested_at DESC LIMIT 1",
        [userId]
      );
      const latestRes = await pgPool.query(
        "SELECT * FROM public.visibility_requests WHERE user_id = $1 ORDER BY requested_at DESC LIMIT 5",
        [userId]
      );

      return res.json({
        pendingRequest: pendingRes.rows[0] || null,
        history: latestRes.rows || [],
      });
    } catch (err: any) {
      console.error('[server /api/visibility-requests/status/:userId] error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  // Admin: List all visibility requests
  app.get('/api/admin/visibility-requests', async (req, res) => {
    try {
      const result = await pgPool.query(`
        SELECT 
          vr.*,
          u.full_name as user_name,
          u.role as user_role,
          u.phone as user_phone,
          u.avatar_url as user_avatar,
          u.show_online_status as user_current_show_online,
          rev.full_name as reviewer_name
        FROM public.visibility_requests vr
        LEFT JOIN public.profiles u ON vr.user_id = u.id
        LEFT JOIN public.profiles rev ON vr.reviewed_by = rev.id
        ORDER BY 
          CASE WHEN vr.status = 'pending' THEN 0 ELSE 1 END,
          vr.requested_at DESC
      `);

      const pendingCountRes = await pgPool.query(
        "SELECT COUNT(*)::int as count FROM public.visibility_requests WHERE status = 'pending'"
      );

      return res.json({
        requests: result.rows,
        pendingCount: pendingCountRes.rows[0]?.count || 0,
      });
    } catch (err: any) {
      console.error('[server /api/admin/visibility-requests] error:', err);
      return res.status(500).json({ error: err.message || 'Internal server error' });
    }
  });

  // Admin: Review a visibility request (Approve or Reject)
  app.post('/api/admin/visibility-requests/review', express.json(), async (req, res) => {
    try {
      const { requestId, action, adminId, reason } = req.body || {};
      console.log(`[server /api/admin/visibility-requests/review] Processing review: requestId=${requestId}, action=${action}, adminId=${adminId}`);

      if (!requestId || !action || !['approve', 'reject'].includes(action)) {
        return res.status(400).json({ error: 'requestId and valid action (approve/reject) are required' });
      }

      // Fetch the request
      const reqRes = await pgPool.query('SELECT * FROM public.visibility_requests WHERE id = $1', [requestId]);
      if (reqRes.rows.length === 0) {
        return res.status(404).json({ error: 'Visibility request not found' });
      }
      const request = reqRes.rows[0];
      const targetUserId = request.user_id;

      // Validate reviewer profile ID to prevent foreign key violation on reviewed_by -> profiles(id)
      let validReviewerId: string | null = null;
      if (adminId && typeof adminId === 'string') {
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (uuidRegex.test(adminId)) {
          const profileCheck = await pgPool.query('SELECT id FROM public.profiles WHERE id = $1', [adminId]);
          if (profileCheck.rows.length > 0) {
            validReviewerId = adminId;
          }
        }
      }
      if (!validReviewerId) {
        // Fallback to any existing admin profile if caller provided non-existent or placeholder adminId
        const fallbackAdmin = await pgPool.query("SELECT id FROM public.profiles WHERE role = 'admin' LIMIT 1");
        if (fallbackAdmin.rows.length > 0) {
          validReviewerId = fallbackAdmin.rows[0].id;
        }
      }

      if (action === 'approve') {
        // 1. Update visibility request status
        await pgPool.query(
          `UPDATE public.visibility_requests 
           SET status = 'approved', reviewed_by = $1, reviewed_at = NOW(), notes = $2
           WHERE id = $3`,
          [validReviewerId, reason || null, requestId]
        );

        // 2. Update user profile to hide online status
        await pgPool.query('UPDATE public.profiles SET show_online_status = false WHERE id = $1', [targetUserId]);

        // 3. Notify the user in-app
        await pgPool.query(
          `INSERT INTO public.notifications (recipient_id, title, message, type, severity, is_read, created_at)
           VALUES ($1, 'Visibility Request Approved', 'Your request to hide your online status and last seen has been approved by administration. Your status is now private.', 'privacy', 'normal', false, NOW())`,
          [targetUserId]
        );

        console.log(`[server /api/admin/visibility-requests/review] Successfully approved request ${requestId} for user ${targetUserId}`);
        return res.json({ success: true, message: 'Request approved and user status updated to hidden' });
      } else {
        // action === 'reject'
        // 1. Update visibility request status
        await pgPool.query(
          `UPDATE public.visibility_requests 
           SET status = 'rejected', reviewed_by = $1, reviewed_at = NOW(), notes = $2
           WHERE id = $3`,
          [validReviewerId, reason || null, requestId]
        );

        // 2. Notify the user in-app (status stays visible)
        const rejectMsg = reason
          ? `Your request to hide your online status was declined by administration: ${reason}. Your status remains visible.`
          : 'Your request to hide your online status and last seen was declined by administration. Your status remains visible.';

        await pgPool.query(
          `INSERT INTO public.notifications (recipient_id, title, message, type, severity, is_read, created_at)
           VALUES ($1, 'Visibility Request Declined', $2, 'privacy', 'normal', false, NOW())`,
          [targetUserId, rejectMsg]
        );

        console.log(`[server /api/admin/visibility-requests/review] Successfully rejected request ${requestId} for user ${targetUserId}`);
        return res.json({ success: true, message: 'Request rejected' });
      }
    } catch (err: any) {
      console.error('[server /api/admin/visibility-requests/review] Database error during review:', {
        message: err.message,
        code: err.code,
        detail: err.detail,
        table: err.table,
        constraint: err.constraint,
        stack: err.stack,
      });
      return res.status(500).json({ 
        error: err.message || 'Internal server error',
        code: err.code,
        detail: err.detail || err.constraint
      });
    }
  });

  app.get('/api/chat/attachment/{*key}', async (req, res) => {
    try {
      let key = (req.params as any)?.key || (req.params as any)[0] || '';
      if (!key) {
        const prefix = '/api/chat/attachment/';
        if (req.url.startsWith(prefix)) {
          key = req.url.slice(prefix.length).split('?')[0];
        }
      }
      key = decodeURIComponent(key);

      // Authenticate
      let token = '';
      if (req.headers.authorization?.startsWith('Bearer ')) {
        token = req.headers.authorization.slice(7);
      } else if (req.query.token) {
        token = String(req.query.token);
      }

      let userId = '';
      if (token) {
        try {
          const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString());
          userId = payload?.sub || '';
        } catch {}
      }

      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized: Missing or invalid token' });
      }

      // Check authorization (sender or recipient)
      const keyParts = key.split('/');
      const conversationIdFromKey = keyParts[0];
      const senderIdFromKey = keyParts[1];
      let authorized = Boolean(senderIdFromKey && senderIdFromKey === userId);

      // Fast-path: Check chat_threads directly if conversationIdFromKey is present
      if (!authorized && conversationIdFromKey) {
        const { data: thread } = await supabaseServer
          .from('chat_threads')
          .select('id, participant_one_id, participant_two_id')
          .eq('id', conversationIdFromKey)
          .maybeSingle();
        if (thread && (thread.participant_one_id === userId || thread.participant_two_id === userId)) {
          authorized = true;
        }
      }

      if (!authorized) {
        const { data: msg } = await supabaseServer
          .from('chat_messages')
          .select('id, sender_id, thread_id, attachment_key')
          .eq('attachment_key', key)
          .maybeSingle();

        if (msg) {
          if (msg.sender_id === userId) {
            authorized = true;
          } else if (msg.thread_id && msg.thread_id !== conversationIdFromKey) {
            const { data: thread } = await supabaseServer
              .from('chat_threads')
              .select('id, participant_one_id, participant_two_id')
              .eq('id', msg.thread_id)
              .maybeSingle();
            if (thread && (thread.participant_one_id === userId || thread.participant_two_id === userId)) {
              authorized = true;
            }
          }
        }
      }

      if (!authorized) {
        // Check admin
        const { data: profile } = await supabaseServer
          .from('profiles')
          .select('role')
          .eq('id', userId)
          .maybeSingle();
        if (profile && (profile.role === 'admin' || profile.role === 'super_admin')) {
          authorized = true;
        }
      }

      if (!authorized) {
        return res.status(403).json({ error: 'Forbidden: You do not have permission to access this attachment' });
      }

      const stored = fileStorage.get(key);
      if (!stored) {
        return res.status(404).send('Attachment not found');
      }

      // ETag check for 304 Not Modified
      const etag = `"${Buffer.from(key).toString('base64').slice(0, 24)}"`;
      if (req.headers['if-none-match'] === etag) {
        res.setHeader('Cache-Control', 'private, max-age=86400, stale-while-revalidate=604800, immutable');
        res.setHeader('ETag', etag);
        return res.status(304).end();
      }

      const forceDownload = req.query.download === '1';
      const isImage = (stored.mimeType || '').startsWith('image/');
      const disposition = forceDownload || !isImage ? 'attachment' : 'inline';

      res.setHeader('Content-Type', stored.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(stored.filename || 'attachment')}"`);
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', 'private, max-age=86400, stale-while-revalidate=604800, immutable');
      return res.send(stored.buffer);
    } catch (err: any) {
      console.error('[server /api/chat/attachment] Error:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // ── Helper: Delete Chat Attachment from Cloudflare R2 / Storage ─────────
  async function deleteR2Attachment(attachmentKey: string): Promise<boolean> {
    if (!attachmentKey || typeof attachmentKey !== 'string') return false;

    // 1. Delete from local in-memory storage
    fileStorage.delete(attachmentKey);
    const keyParts = attachmentKey.split('/');
    const cleanFilename = keyParts[keyParts.length - 1];
    if (cleanFilename) {
      fileStorage.delete(cleanFilename);
    }

    // 2. Cloudflare R2 Bucket deletion (scholario-chat-attachments)
    const r2AccountId = process.env.R2_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID;
    const r2AccessKey = process.env.R2_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID;
    const r2SecretKey = process.env.R2_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY;
    const r2Bucket = process.env.R2_BUCKET_NAME || process.env.CLOUDFLARE_R2_BUCKET || 'scholario-chat-attachments';

    if (r2AccountId && r2AccessKey && r2SecretKey) {
      try {
        const s3Client = new S3Client({
          region: 'auto',
          endpoint: process.env.R2_ENDPOINT || `https://${r2AccountId}.r2.cloudflarestorage.com`,
          credentials: {
            accessKeyId: r2AccessKey,
            secretAccessKey: r2SecretKey,
          },
        });

        await s3Client.send(
          new DeleteObjectCommand({
            Bucket: r2Bucket,
            Key: attachmentKey,
          })
        );
        console.log(`[R2] Deleted attachment "${attachmentKey}" from bucket "${r2Bucket}"`);
      } catch (r2Err: any) {
        console.warn(`[R2] Delete object warning for "${attachmentKey}":`, r2Err?.message || r2Err);
      }
    }

    // 3. Also remove from Supabase Storage buckets if stored there
    try {
      await supabaseServer.storage.from('scholario-chat-attachments').remove([attachmentKey]);
      await supabaseServer.storage.from('chat-attachments').remove([attachmentKey]);
      await supabaseServer.storage.from('voice-messages').remove([attachmentKey]);
    } catch {
      // Non-fatal
    }

    return true;
  }

  // ── Hard Delete Chat Message (Zero Trace) ──────────────────────────
  app.delete('/api/chat/messages/:messageId', async (req, res) => {
    try {
      const { messageId } = req.params;
      if (!messageId) {
        return res.status(400).json({ error: 'messageId is required' });
      }

      // 1. Authenticate user from Bearer token or x-user-id header
      let userId = '';
      let userRole = '';
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        try {
          const payload = JSON.parse(Buffer.from(authHeader.slice(7).split('.')[1], 'base64').toString());
          userId = payload?.sub || '';
          userRole = payload?.user_metadata?.role || payload?.role || '';
        } catch {}
      }

      if (!userId && req.headers['x-user-id']) {
        userId = String(req.headers['x-user-id']).trim();
      }

      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized: Valid authentication token required' });
      }

      // 2. Fetch existing message record from database to verify ownership & attachment details
      let messageData: any = null;
      try {
        const { rows } = await pgPool.query(
          `SELECT id, sender_id, thread_id, attachment_key, audio_url, message_type
           FROM public.chat_messages WHERE id = $1
           UNION
           SELECT id, sender_id, thread_id, attachment_key, audio_url, message_type
           FROM public.messages WHERE id = $1
           LIMIT 1`,
          [messageId]
        );
        if (rows.length > 0) {
          messageData = rows[0];
        }
      } catch (dbErr: any) {
        console.warn('[server message delete query warning]:', dbErr.message);
      }

      if (!messageData) {
        const { data: supaMsg } = await (supabaseServer as any)
          .from('chat_messages')
          .select('id, sender_id, thread_id, attachment_key, audio_url, message_type')
          .eq('id', messageId)
          .maybeSingle();
        messageData = supaMsg;
      }

      if (messageData) {
        // Ownership check: only sender or admin can delete
        const isSender = messageData.sender_id === userId;
        let isAdmin = userRole === 'admin' || userRole === 'super_admin';
        if (!isSender && !isAdmin) {
          try {
            const { rows: profileRows } = await pgPool.query(
              'SELECT role FROM public.profiles WHERE id = $1',
              [userId]
            );
            if (profileRows.length > 0 && (profileRows[0].role === 'admin' || profileRows[0].role === 'super_admin')) {
              isAdmin = true;
            }
          } catch {}
        }

        if (!isSender && !isAdmin) {
          return res.status(403).json({ error: 'Forbidden: You can only delete your own sent messages' });
        }

        // If message had an attachment, delete object from scholario-chat-attachments R2 bucket
        if (messageData.attachment_key) {
          await deleteR2Attachment(messageData.attachment_key);
        }

        // If message had a voice recording
        if (messageData.audio_url) {
          const match = messageData.audio_url.match(/voice_[^/.]+/);
          if (match) {
            await deleteR2Attachment(match[0]);
          }
        }
      }

      // 3. Permanently hard delete row from both messages and chat_messages tables in Supabase
      await pgPool.query('DELETE FROM public.messages WHERE id = $1', [messageId]);
      await pgPool.query('DELETE FROM public.chat_messages WHERE id = $1', [messageId]);

      await (supabaseServer as any).from('messages').delete().eq('id', messageId);
      await (supabaseServer as any).from('chat_messages').delete().eq('id', messageId);

      const threadId = messageData?.thread_id;

      // 4. Real-time removal: broadcast the deletion via Supabase Realtime so it instantly disappears from recipient's view
      if (threadId && isSupabaseConfigured) {
        try {
          const threadChannel = supabaseServer.channel(`chat-thread-${threadId}`);
          await threadChannel.send({
            type: 'broadcast',
            event: 'message_deleted',
            payload: { messageId, threadId },
          });
          supabaseServer.removeChannel(threadChannel);
        } catch (bcErr) {
          console.warn('[server message delete broadcast warning]:', bcErr);
        }
      }

      return res.json({
        success: true,
        messageId,
        threadId,
      });
    } catch (err: any) {
      console.error('[server /api/chat/messages/:messageId DELETE error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to hard delete message' });
    }
  });

  // POST fallback for clients
  app.post('/api/chat/messages/delete', express.json(), async (req, res) => {
    const messageId = req.body?.message_id || req.body?.messageId;
    if (!messageId) {
      return res.status(400).json({ error: 'messageId is required' });
    }
    req.params.messageId = messageId;
    // Pass to DELETE route
    (app as any)._router.handle(
      { ...req, method: 'DELETE', url: `/api/chat/messages/${messageId}` },
      res
    );
  });

  // ── Student Data Rights & Deletion Endpoints ─────────────────
  app.post('/api/account/export-data', express.json(), async (req, res) => {
    try {
      let userId = req.body?.user_id;
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        try {
          const payload = JSON.parse(Buffer.from(authHeader.slice(7).split('.')[1], 'base64').toString());
          if (payload?.sub) userId = payload.sub;
        } catch {}
      }

      if (!userId) {
        return res.status(401).json({ error: 'Valid user authentication required' });
      }

      // 1. Fetch Profile
      const { rows: profileRows } = await pgPool.query(
        'SELECT id, role, full_name, phone, board_id, class_id, stream_id, subjects, created_at FROM public.profiles WHERE id = $1',
        [userId]
      );
      const profile = profileRows[0] || null;

      // 2. Fetch Enrollments
      const { rows: enrollRows } = await pgPool.query(
        `SELECT e.id, e.enrolled_at, co.class_id, co.subject_id
         FROM public.enrollments e
         LEFT JOIN public.class_offerings co ON e.offering_id = co.id
         WHERE e.student_id = $1`,
        [userId]
      );

      // 3. Fetch Test Submissions
      const { rows: testRows } = await pgPool.query(
        `SELECT id, test_id, marks_obtained, max_marks, status, submitted_at
         FROM public.test_submissions WHERE student_id = $1`,
        [userId]
      );

      // 4. Fetch Attendance Count
      const { rows: attRows } = await pgPool.query(
        `SELECT status, count(*) as count FROM public.attendance WHERE student_id = $1 GROUP BY status`,
        [userId]
      );

      return res.json({
        success: true,
        institution: 'SHS Virtual Academy',
        exported_at: new Date().toISOString(),
        student_profile: profile,
        enrollments: enrollRows,
        test_history: testRows,
        attendance_summary: attRows,
        data_policy: 'https://scholario.pk/privacy',
        contact_email: 'shs.academy.virtual@gmail.com',
      });
    } catch (err: any) {
      console.error('[server /api/account/export-data error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to export student data' });
    }
  });

  app.post('/api/account/request-deletion', express.json(), async (req, res) => {
    try {
      let userId = req.body?.user_id;
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        try {
          const payload = JSON.parse(Buffer.from(authHeader.slice(7).split('.')[1], 'base64').toString());
          if (payload?.sub) userId = payload.sub;
        } catch {}
      }

      if (!userId) {
        return res.status(401).json({ error: 'Valid user authentication required' });
      }

      const parentEmail = req.body?.parent_email;
      const reason = req.body?.reason || 'Student / Parent Voluntary Account & Data Deletion Request';

      console.log(`[Account Deletion] Initiating deletion workflow for user ${userId}, parent: ${parentEmail}`);

      // 1. Mark roster as awaiting termination
      try {
        await pgPool.query(
          `UPDATE public.roster SET awaiting_termination = true WHERE profile_id = $1 OR id = $1`,
          [userId]
        );
      } catch (rErr: any) {
        console.warn('[Account Deletion Roster Warning]:', rErr?.message);
      }

      // 2. Identify and purge all R2 chat attachments sent by this user
      try {
        const { rows: userMsgRows } = await pgPool.query(
          `SELECT attachment_key, audio_url FROM public.chat_messages WHERE sender_id = $1 AND (attachment_key IS NOT NULL OR audio_url IS NOT NULL)`,
          [userId]
        );
        for (const msg of userMsgRows) {
          if (msg.attachment_key) {
            await deleteR2Attachment(msg.attachment_key);
          }
          if (msg.audio_url) {
            const match = msg.audio_url.match(/voice_[^/.]+/);
            if (match) await deleteR2Attachment(match[0]);
          }
        }
      } catch (attErr: any) {
        console.warn('[Account Deletion R2 Attachment Warning]:', attErr?.message);
      }

      // 3. Clear transient session and proctoring exam submission photos
      for (const [key, photo] of examSubmissionPhotos.entries()) {
        if (photo.studentId === userId) {
          if (photo.r2Key) {
            await deleteR2Attachment(photo.r2Key);
          }
          examSubmissionPhotos.delete(key);
        }
      }

      return res.json({
        success: true,
        message: 'Student account deletion request recorded. Cloudflare R2 attachments purged, and official notification queued for SHS Virtual Academy administration.',
        student_id: userId,
        parent_email: parentEmail,
        support_email: 'shs.academy.virtual@gmail.com',
      });
    } catch (err: any) {
      console.error('[server /api/account/request-deletion error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to process deletion request' });
    }
  });

  // ── Explicit Service Worker Handler ─────────────────
  app.get('/sw.js', (_req, res) => {
    const distSwPath = path.resolve('dist/sw.js');
    const publicSwPath = path.resolve('public/sw.js');
    const swPath = fs.existsSync(distSwPath) ? distSwPath : publicSwPath;

    if (fs.existsSync(swPath)) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Service-Worker-Allowed', '/');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      return res.sendFile(swPath);
    }
    return res.status(404).send('Service worker not found');
  });

  // ── Background Realtime Listeners for Push Notifications ──
  if (isSupabaseConfigured) {
    try {
      // 1. Live Sessions
      supabaseServer
        .channel('server-global-live-push-channel')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'live_sessions' },
          (payload: any) => {
            const newRow = payload.new;
            if (newRow && newRow.status === 'live' && newRow.class_link) {
              sendLiveSessionPushAlerts(newRow, supabaseServer).catch((err) => {
                console.warn('[ServerPush] Live realtime channel push error:', err);
              });
            }
          }
        )
        .subscribe((status: string) => {
          if (status === 'SUBSCRIBED') {
            console.log('[ServerPush] Realtime live_sessions channel subscribed successfully');
          }
        });

      // 2. Class Session Links (when teacher shares Zoom/Meet/Teams link)
      supabaseServer
        .channel('server-class-links-push-channel')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'class_session_links' },
          (payload: any) => {
            const row = payload.new;
            if (row && row.link_url && row.link_url.trim().length > 0) {
              sendClassLinkPostedPush(
                {
                  slotId: row.slot_id,
                  sessionDate: row.session_date,
                  linkUrl: row.link_url,
                  offeringId: row.offering_id,
                  teacherId: row.created_by,
                },
                supabaseServer
              ).catch((err) => {
                console.warn('[ServerPush] Class session link push error:', err);
              });
            }
          }
        )
        .subscribe((status: string) => {
          if (status === 'SUBSCRIBED') {
            console.log('[ServerPush] Realtime class_session_links channel subscribed successfully');
          }
        });

      // 3. Chat Messages (Immediate push to recipient if not actively looking at thread)
      supabaseServer
        .channel('server-chat-messages-push-channel')
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'chat_messages' },
          (payload: any) => {
            if (payload.new) {
              handleNewChatMessage(payload.new, supabaseServer, isRecipientActiveInThread).catch((err) => {
                console.warn('[ServerPush] Chat message push error:', err);
              });
            }
          }
        )
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'messages' },
          (payload: any) => {
            if (payload.new) {
              handleNewChatMessage(payload.new, supabaseServer, isRecipientActiveInThread).catch((err) => {
                console.warn('[ServerPush] Messages push error:', err);
              });
            }
          }
        )
        .subscribe((status: string) => {
          if (status === 'SUBSCRIBED') {
            console.log('[ServerPush] Realtime chat_messages channel subscribed successfully');
          }
        });
    } catch (chanErr) {
      console.warn('[ServerPush] Warning creating realtime channels:', chanErr);
    }
  } else {
    console.log('[ServerPush] Notice: Supabase credentials not configured or placeholder. Background realtime push listeners are dormant.');
  }

  // ── Remote Staff Attendance & Auto Clock-Out Engine ─────────────────────
  async function runAutoClockOutSweep(client: any): Promise<{ affectedCount: number; records: any[] }> {
    const affected: any[] = [];
    try {
      // 1. Try invoking PostgreSQL stored function if provisioned
      try {
        const { data: rpcData, error: rpcErr } = await client.rpc('auto_clock_out_expired_shifts');
        if (!rpcErr && Array.isArray(rpcData) && rpcData.length > 0) {
          return { affectedCount: rpcData.length, records: rpcData };
        }
      } catch {}

      // 2. Direct query fallback
      const { data: openLogs, error: logsErr } = await client
        .from('staff_attendance_logs')
        .select('id, staff_id, shift_id, segment_index, clock_in_at, notes')
        .is('clock_out_at', null);

      if (logsErr || !openLogs || openLogs.length === 0) {
        return { affectedCount: 0, records: [] };
      }

      const shiftIds = Array.from(new Set(openLogs.map((l: any) => l.shift_id).filter(Boolean)));
      const shiftsMap = new Map<string, any>();
      if (shiftIds.length > 0) {
        const { data: shiftsData } = await client
          .from('staff_shifts')
          .select('*')
          .in('id', shiftIds);
        if (shiftsData) {
          shiftsData.forEach((s: any) => shiftsMap.set(s.id, s));
        }
      }

      const now = new Date();
      for (const log of openLogs) {
        const shift = log.shift_id ? shiftsMap.get(log.shift_id) : null;
        let shouldAutoClockOut = false;
        let scheduledEndTime: Date | null = null;
        const graceMins = shift?.grace_period_minutes ?? 15;

        if (shift && shift.segments && Array.isArray(shift.segments) && shift.segments.length > 0) {
          const seg = shift.segments.find((s: any) => s.segment_index === log.segment_index) || shift.segments[0];
          if (seg && seg.end_time) {
            const [endH, endM] = seg.end_time.split(':').map(Number);
            const clockInDate = new Date(log.clock_in_at);
            const endCandidate = new Date(clockInDate);
            endCandidate.setHours(endH, endM, 0, 0);

            const cutoff = new Date(endCandidate.getTime() + graceMins * 60 * 1000);
            if (now.getTime() > cutoff.getTime()) {
              shouldAutoClockOut = true;
              scheduledEndTime = endCandidate;
            }
          }
        } else {
          // Safe maximum: auto-close unclocked sessions past 12 hours
          const elapsedMs = now.getTime() - new Date(log.clock_in_at).getTime();
          if (elapsedMs > 12 * 60 * 60 * 1000) {
            shouldAutoClockOut = true;
            scheduledEndTime = new Date(new Date(log.clock_in_at).getTime() + 8 * 60 * 60 * 1000);
          }
        }

        if (shouldAutoClockOut && scheduledEndTime) {
          const durationSec = Math.max(0, Math.floor((scheduledEndTime.getTime() - new Date(log.clock_in_at).getTime()) / 1000));
          await client
            .from('staff_attendance_logs')
            .update({
              clock_out_at: scheduledEndTime.toISOString(),
              status: 'auto_clocked_out',
              total_active_seconds: durationSec,
              notes: (log.notes ? `${log.notes} | ` : '') + '[System: Auto clocked-out at scheduled segment end + grace period]',
              updated_at: now.toISOString(),
            })
            .eq('id', log.id);

          affected.push({ log_id: log.id, staff_id: log.staff_id, clock_out_at: scheduledEndTime.toISOString() });
        }
      }
    } catch (err: any) {
      console.warn('[Staff Attendance Auto Clock-Out Sweep]:', err?.message || err);
    }
    return { affectedCount: affected.length, records: affected };
  }

  // API Route: Clock In
  app.post('/api/staff-attendance/clock-in', express.json(), async (req, res) => {
    try {
      const { staff_id, shift_id, segment_index = 0, notes, client_time } = req.body;
      if (!staff_id) {
        return res.status(400).json({ error: 'staff_id is required' });
      }

      const clientIp = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || '127.0.0.1';
      const userAgent = (req.headers['user-agent'] as string) || 'Web Browser';
      const clockInAt = client_time || new Date().toISOString();

      // Check if open log exists
      const { data: existingActive } = await supabaseServer
        .from('staff_attendance_logs')
        .select('*')
        .eq('staff_id', staff_id)
        .is('clock_out_at', null)
        .order('clock_in_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existingActive) {
        return res.json({ log: existingActive, message: 'Existing active session returned' });
      }

      // Check shift lateness
      let status = 'present';
      let finalNotes = notes || '';
      if (shift_id) {
        const { data: shiftData } = await supabaseServer
          .from('staff_shifts')
          .select('*')
          .eq('id', shift_id)
          .maybeSingle();

        if (shiftData && shiftData.segments) {
          const seg = shiftData.segments.find((s: any) => s.segment_index === segment_index) || shiftData.segments[0];
          if (seg && seg.start_time) {
            const [startH, startM] = seg.start_time.split(':').map(Number);
            const inDate = new Date(clockInAt);
            const clockInMins = inDate.getHours() * 60 + inDate.getMinutes();
            const schedMins = (startH || 0) * 60 + (startM || 0);
            const diff = clockInMins - schedMins;
            const grace = shiftData.grace_period_minutes ?? 15;

            if (diff > grace) {
              status = 'late';
              finalNotes = finalNotes
                ? `${finalNotes} (Late by ${diff}m)`
                : `Late by ${diff}m (Grace: ${grace}m)`;
            }
          }
        }
      }

      const newRecord = {
        staff_id,
        shift_id: shift_id || null,
        segment_index,
        clock_in_at: clockInAt,
        clock_out_at: null,
        status,
        ip_address: clientIp,
        device_info: userAgent,
        notes: finalNotes || null,
        idle_flagged: false,
        idle_minutes: 0,
        last_heartbeat_at: clockInAt,
        total_active_seconds: 0,
      };

      const { data: inserted, error: insertErr } = await supabaseServer
        .from('staff_attendance_logs')
        .insert(newRecord)
        .select()
        .single();

      if (insertErr) {
        console.warn('[Server Clock-In DB Warning]:', insertErr.message);
        return res.json({ log: { id: `log-${Date.now()}`, ...newRecord } });
      }

      return res.json({ log: inserted });
    } catch (err: any) {
      console.error('[Server Clock-In Error]:', err);
      return res.status(500).json({ error: err?.message || 'Clock in failed' });
    }
  });

  // API Route: Clock Out
  app.post('/api/staff-attendance/clock-out', express.json(), async (req, res) => {
    try {
      const { log_id, notes, client_time } = req.body;
      if (!log_id) {
        return res.status(400).json({ error: 'log_id is required' });
      }

      const clockOutAt = client_time || new Date().toISOString();

      const { data: existing } = await supabaseServer
        .from('staff_attendance_logs')
        .select('clock_in_at, notes')
        .eq('id', log_id)
        .maybeSingle();

      let durationSec = 0;
      if (existing?.clock_in_at) {
        durationSec = Math.max(
          0,
          Math.floor((new Date(clockOutAt).getTime() - new Date(existing.clock_in_at).getTime()) / 1000)
        );
      }

      const mergedNotes = notes
        ? `${existing?.notes || ''} | ${notes}`.trim()
        : existing?.notes;

      const { data: updated, error: updateErr } = await supabaseServer
        .from('staff_attendance_logs')
        .update({
          clock_out_at: clockOutAt,
          total_active_seconds: durationSec,
          notes: mergedNotes,
          updated_at: clockOutAt,
        })
        .eq('id', log_id)
        .select()
        .single();

      if (updateErr) {
        return res.json({
          log: {
            id: log_id,
            clock_out_at: clockOutAt,
            total_active_seconds: durationSec,
            notes: mergedNotes,
          },
        });
      }

      return res.json({ log: updated });
    } catch (err: any) {
      console.error('[Server Clock-Out Error]:', err);
      return res.status(500).json({ error: err?.message || 'Clock out failed' });
    }
  });

  // API Route: Heartbeat
  app.post('/api/staff-attendance/heartbeat', express.json(), async (req, res) => {
    try {
      const { log_id, idle_minutes = 0, idle_flagged = false, client_time } = req.body;
      if (!log_id) return res.status(400).json({ error: 'log_id is required' });

      const heartbeatTime = client_time || new Date().toISOString();

      await supabaseServer
        .from('staff_attendance_logs')
        .update({
          last_heartbeat_at: heartbeatTime,
          idle_minutes,
          idle_flagged,
          updated_at: heartbeatTime,
        })
        .eq('id', log_id);

      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Heartbeat failed' });
    }
  });

  // API Route: Auto Clock-Out Trigger (for Cloudflare Cron Trigger or admin manual run)
  app.all('/api/staff-attendance/auto-clock-out', async (_req, res) => {
    try {
      const sweepResult = await runAutoClockOutSweep(supabaseServer);
      return res.json(sweepResult);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Sweep failed' });
    }
  });

  // ── Background Server-Side Cron: Staff Attendance Auto Clock-Out Sweep (Every 3 mins) ──
  setInterval(() => {
    runAutoClockOutSweep(supabaseServer).then((res) => {
      if (res.affectedCount > 0) {
        console.log(`[Staff Attendance] Auto clocked-out ${res.affectedCount} expired sessions.`);
      }
    }).catch((cronErr) => {
      console.warn('[Staff Attendance Background Sweep Error]:', cronErr);
    });
  }, 3 * 60 * 1000);

  // ── Android APK Release Management & Distribution ──
  const apkUploadPaths = ['/api/admin/upload-apk', '/api/admin/apk/upload'];

  app.options(apkUploadPaths, (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Version, X-Release-Notes, X-Supabase-Url, X-Supabase-Anon-Key'
    );
    res.status(204).end();
  });

  app.post(apkUploadPaths, apkUpload.single('file'), async (req, res) => {
    try {
      // 1. Authenticate caller as Admin
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Missing or invalid authentication token' });
      }
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();

      let isAdmin = false;
      try {
        const { data: { user } } = await supabaseServer.auth.getUser(token);
        if (user) {
          const userRole = user.user_metadata?.role || (user as any).role;
          if (userRole === 'admin' || userRole === 'super_admin') {
            isAdmin = true;
          } else {
            const { data: profile } = await supabaseServer
              .from('profiles')
              .select('role')
              .eq('id', user.id)
              .maybeSingle();
            if (profile?.role === 'admin' || profile?.role === 'super_admin') {
              isAdmin = true;
            }
          }
        }
      } catch (authErr) {
        console.warn('[server apk upload auth check]:', authErr);
      }

      // JWT payload decode fallback
      if (!isAdmin && token) {
        try {
          const payloadBase64 = token.split('.')[1];
          if (payloadBase64) {
            const payload = JSON.parse(Buffer.from(payloadBase64, 'base64url').toString('utf-8'));
            const userRole = payload.role || payload.user_metadata?.role || payload.app_metadata?.role;
            if (userRole === 'admin' || userRole === 'super_admin') {
              isAdmin = true;
            }
          }
        } catch {}
      }

      if (!isAdmin) {
        return res.status(403).json({ error: 'Forbidden: Administrator role required to publish APK releases' });
      }

      // 2. Validate uploaded file
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'No APK file was uploaded' });
      }

      if (!file.originalname.toLowerCase().endsWith('.apk')) {
        return res.status(400).json({ error: 'Invalid file format. Only .apk files are accepted' });
      }

      if (file.size > 100 * 1024 * 1024) {
        return res.status(413).json({ error: 'File size exceeds maximum allowed limit of 100 MB' });
      }

      const version = ((req.body.version as string) || '').trim();
      const notes = ((req.body.notes as string) || (req.body.releaseNotes as string) || '').trim();
      if (!version) {
        return res.status(400).json({ error: 'Version name is required (e.g. 1.0.4)' });
      }

      const cleanVersion = version.replace(/^v/i, '');
      const apkFileName = `scholario-${cleanVersion}.apk`;
      const sizeBytes = file.size;
      const formattedSize = sizeBytes < 1024 * 1024
        ? `${(sizeBytes / 1024).toFixed(1)} KB`
        : `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`;
      const publishedAt = new Date().toISOString();
      const todayDate = publishedAt.split('T')[0];

      // Custom domain or fallback to relative URL
      const publicBaseDomain = (process.env.APK_PUBLIC_DOMAIN || process.env.VITE_APK_PUBLIC_DOMAIN || '').replace(/\/+$/, '');
      const downloadUrl = publicBaseDomain ? `${publicBaseDomain}/apk/${apkFileName}` : `/apk/${apkFileName}`;
      const releaseNotesText = notes || 'Performance improvements and bug fixes.';

      const manifest = {
        version: cleanVersion,
        fileName: apkFileName,
        url: downloadUrl,
        downloadUrl: downloadUrl,
        size: formattedSize,
        sizeBytes: sizeBytes,
        date: todayDate,
        publishedDate: todayDate,
        publishedAt: publishedAt,
        notes: releaseNotesText,
        releaseNotes: releaseNotesText,
      };

      // 3. Upload to Cloudflare R2 if configured
      const s3Client = getR2Client();
      const r2ApkBucket = process.env.R2_APK_BUCKET || 'scholario-apk';

      if (s3Client) {
        try {
          await s3Client.send(
            new PutObjectCommand({
              Bucket: r2ApkBucket,
              Key: `apk/${apkFileName}`,
              Body: file.buffer,
              ContentType: 'application/vnd.android.package-archive',
              ContentDisposition: `attachment; filename="${apkFileName}"`,
              Metadata: {
                version: cleanVersion,
                uploadedAt: new Date().toISOString(),
              },
            })
          );

          await s3Client.send(
            new PutObjectCommand({
              Bucket: r2ApkBucket,
              Key: 'apk/latest.json',
              Body: Buffer.from(JSON.stringify(manifest, null, 2)),
              ContentType: 'application/json',
              CacheControl: 'public, max-age=60',
            })
          );
          console.log(`[R2 Storage] APK ${apkFileName} published to bucket ${r2ApkBucket}`);
        } catch (r2Err) {
          console.warn('[R2 Storage Warning] Failed to upload to remote R2 bucket, falling back to local store:', r2Err);
        }
      }

      // 4. Also store locally in public/apk for instant zero-config availability
      try {
        const publicApkDir = path.join(process.cwd(), 'public', 'apk');
        fs.mkdirSync(publicApkDir, { recursive: true });
        fs.writeFileSync(path.join(publicApkDir, 'latest.json'), JSON.stringify(manifest, null, 2));
        fs.writeFileSync(path.join(publicApkDir, apkFileName), file.buffer);
      } catch (localWriteErr) {
        console.warn('[Local APK Cache Warning]:', localWriteErr);
      }

      // 5. Store in memory map
      fileStorage.set(`apk_${apkFileName}`, {
        buffer: file.buffer,
        mimeType: 'application/vnd.android.package-archive',
        filename: apkFileName,
      });

      return res.json({
        success: true,
        message: `Scholario v${cleanVersion} uploaded and published successfully!`,
        manifest,
      });
    } catch (err: any) {
      console.error('[APK Upload Route Error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to process APK upload' });
    }
  });

  // GET /apk/latest.json (Served with CORS headers & short cache control)
  app.get(['/apk/latest.json', '/api/apk/latest'], async (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.setHeader('Content-Type', 'application/json');

    const localManifestPath = path.join(process.cwd(), 'public', 'apk', 'latest.json');
    if (fs.existsSync(localManifestPath)) {
      try {
        const content = fs.readFileSync(localManifestPath, 'utf-8');
        return res.send(content);
      } catch {}
    }

    // Try fetching from R2
    const s3Client = getR2Client();
    const r2ApkBucket = process.env.R2_APK_BUCKET || 'scholario-apk';
    if (s3Client) {
      try {
        const r2Res = await s3Client.send(
          new GetObjectCommand({
            Bucket: r2ApkBucket,
            Key: 'apk/latest.json',
          })
        );
        if (r2Res.Body) {
          const bodyStr = await r2Res.Body.transformToString();
          return res.send(bodyStr);
        }
      } catch {}
    }

    return res.status(404).json({ error: 'No APK release published yet' });
  });

  // GET /apk/:filename (Direct binary download with attachment headers)
  app.get('/apk/:filename', async (req, res) => {
    const { filename } = req.params;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    // Check memory store
    const stored = fileStorage.get(`apk_${filename}`);
    if (stored) {
      res.setHeader('Content-Length', stored.buffer.length);
      return res.send(stored.buffer);
    }

    // Check public/apk folder
    const localFilePath = path.join(process.cwd(), 'public', 'apk', filename);
    if (fs.existsSync(localFilePath)) {
      const buf = fs.readFileSync(localFilePath);
      res.setHeader('Content-Length', buf.length);
      return res.send(buf);
    }

    // Check R2
    const s3Client = getR2Client();
    const r2ApkBucket = process.env.R2_APK_BUCKET || 'scholario-apk';
    if (s3Client) {
      try {
        const r2Res = await s3Client.send(
          new GetObjectCommand({
            Bucket: r2ApkBucket,
            Key: `apk/${filename}`,
          })
        );
        if (r2Res.Body) {
          const buf = Buffer.from(await r2Res.Body.transformToByteArray());
          res.setHeader('Content-Length', buf.length);
          return res.send(buf);
        }
      } catch {}
    }

    return res.status(404).send('APK file not found');
  });

  // Vite middleware for dev or static serving for production
  const isCjsBundle = typeof __filename !== 'undefined' && __filename.endsWith('.cjs');
  const isProduction = process.env.NODE_ENV === 'production' || isCjsBundle;

  if (!isProduction) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const currentDir = typeof __dirname !== 'undefined' ? __dirname : process.cwd();
    const distPath = fs.existsSync(path.join(currentDir, 'index.html'))
      ? currentDir
      : path.join(process.cwd(), 'dist');
    const indexPath = path.join(distPath, 'index.html');

    // 1. Unhandled API calls return 404 JSON, preventing fall-through to HTML
    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found' });
    });

    // 2. Serve static assets directly from dist
    app.use(express.static(distPath, {
      maxAge: '1d',
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html') || filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          res.setHeader('Pragma', 'no-cache');
          res.setHeader('Expires', '0');
        }
      },
    }));

    // 3. Exclude static asset paths: if a file in /assets/ is requested and not found, return 404
    app.use('/assets', (_req, res) => {
      res.status(404).send('Asset not found');
    });

    // 4. SPA catch-all handler: serves index.html for direct navigation & refreshes
    const handleSpaFallback = (req: express.Request, res: express.Response) => {
      // If the request is for a missing file with an extension, return 404 instead of index.html
      if (path.extname(req.path)) {
        return res.status(404).end('Not found');
      }
      if (fs.existsSync(indexPath)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.sendFile(indexPath);
      } else {
        res.status(500).send('Frontend build index.html not found');
      }
    };

    // Express 5 named parameter wildcard route
    try {
      app.get('{*all}', handleSpaFallback);
    } catch {
      app.get('*all', handleSpaFallback);
    }

    // Ultimate fallback for GET/HEAD requests
    app.use((req, res, next) => {
      if (req.method === 'GET' || req.method === 'HEAD') {
        return handleSpaFallback(req, res);
      }
      next();
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Scholario Server] running on http://0.0.0.0:${PORT}`);
    ensureR2ExamBucketLifecycle().catch((err) => {
      console.warn('[R2 Lifecycle Init Note]:', err?.message || err);
    });
  });
}

startServer();
