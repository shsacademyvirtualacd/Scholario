import { DEFAULT_SUBJECT_SETTINGS, subjectRate, individualSubjectQuote, isCambridgeBoard, validateSubjectSettings } from './tuitionPolicy';

// ─────────────────────────────────────────────
// Scholario — Subject Enrollment & Pricing Service
// Admin-configurable per-subject pricing & subject access control
// ─────────────────────────────────────────────

export interface SubjectPricingSettings {
  per_subject_fee: number; // default: 1000 PKR
  auto_upgrade_threshold: number; // default: 3 (4+ triggers All Subjects silently)
}

export interface StudentSubjectPlan {
  subjects: string[];
  plan_type: 'custom' | 'all';
  updated_at?: string;
}

const DEFAULT_SETTINGS: SubjectPricingSettings = DEFAULT_SUBJECT_SETTINGS;

const LOCAL_STORAGE_SETTINGS_KEY = 'scholario_subject_pricing_settings';
const LOCAL_STORAGE_PLANS_KEY = 'scholario_student_subject_plans';

/**
 * Read admin-configurable subject fee and auto-upgrade threshold settings.
 * Checks server API first, falls back to localStorage, then defaults.
 */
export async function getSubjectPricingSettings(requireServer=false): Promise<SubjectPricingSettings> {
  try {
    const res = await fetch('/api/fee-settings');
    if (res.ok) {
      const data = (await res.json()) as Record<string, unknown>;
      const validated = validateSubjectSettings(data);
      if (validated) {
        try { localStorage.setItem(LOCAL_STORAGE_SETTINGS_KEY, JSON.stringify(validated)); } catch {}
        return validated;
      }
    }
  } catch (err) {
    console.warn('[subjectEnrollmentService:getSubjectPricingSettings] Network notice:', err);
  }

  if(requireServer)throw new Error('Shared subject pricing is unavailable. Local estimates are not verified settings.');
  // Fallback to localStorage
  try {
    const cached = localStorage.getItem(LOCAL_STORAGE_SETTINGS_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      return validateSubjectSettings(parsed) || DEFAULT_SETTINGS;
    }
  } catch {
    // ignore
  }

  return DEFAULT_SETTINGS;
}

/**
 * Synchronous read of cached pricing settings for instant renders.
 */
export function getCachedSubjectPricingSettings(): SubjectPricingSettings {
  try {
    const cached = localStorage.getItem(LOCAL_STORAGE_SETTINGS_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      return validateSubjectSettings(parsed) || DEFAULT_SETTINGS;
    }
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

/**
 * Admin: Update subject pricing settings (per-subject fee and threshold).
 * Persists to server file store and localStorage.
 */
export async function updateSubjectPricingSettings(
  settings: SubjectPricingSettings,
  _requireServer = false,
  tokenProvider: () => Promise<string | undefined> = async () => {
    const { supabase } = await import('./supabase');
    return (await supabase.auth.getSession()).data.session?.access_token;
  }
): Promise<SubjectPricingSettings> {
  const cleanSettings = validateSubjectSettings(settings);
  if (!cleanSettings) throw new Error('Invalid shared subject pricing.');
  try {
    const token = await tokenProvider();
    if (!token) throw new Error('Sign in to save pricing.');
    const res = await fetch('/api/fee-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(cleanSettings),
    });
    if (res.ok) {
      const data = (await res.json()) as { success?:boolean; settings?: SubjectPricingSettings };
      if(data.success === true && data.settings?.per_subject_fee===cleanSettings.per_subject_fee && data.settings?.auto_upgrade_threshold===cleanSettings.auto_upgrade_threshold) {
        try { localStorage.setItem(LOCAL_STORAGE_SETTINGS_KEY, JSON.stringify(cleanSettings)); } catch {}
        return cleanSettings;
      }
    }
  } catch (err) {
    console.warn('[subjectEnrollmentService:updateSubjectPricingSettings] Server sync notice:', err);
  }
  throw new Error('Shared subject pricing save not confirmed. No local-only change was applied.');
}

/**
 * Synchronous read of student subject plan from local storage/cache.
 */
export function getStudentSubjectPlanSync(studentId: string): StudentSubjectPlan | null {
  if (!studentId) return null;
  return getPlanFromLocalCache(studentId);
}

/**
 * Get single student subject enrollment plan.
 */
export async function getStudentSubjectPlan(studentId: string): Promise<StudentSubjectPlan | null> {
  if (!studentId) return null;

  try {
    const res = await fetch(`/api/student-subject-plans/${encodeURIComponent(studentId)}`);
    if (res.ok) {
      const data = (await res.json()) as { plan?: StudentSubjectPlan };
      if (data.plan) {
        // Cache locally
        savePlanToLocalCache(studentId, data.plan);
        return data.plan;
      }
    }
  } catch (err) {
    console.warn('[subjectEnrollmentService:getStudentSubjectPlan] API notice:', err);
  }

  // Local storage fallback
  return getPlanFromLocalCache(studentId);
}

/**
 * Get all student subject plans.
 */
export async function getAllStudentSubjectPlans(): Promise<Record<string, StudentSubjectPlan>> {
  try {
    const res = await fetch('/api/student-subject-plans');
    if (res.ok) {
      const data = (await res.json()) as Record<string, StudentSubjectPlan>;
      if (data && typeof data === 'object') {
        try {
          localStorage.setItem(LOCAL_STORAGE_PLANS_KEY, JSON.stringify(data));
        } catch {
          // ignore
        }
        return data;
      }
    }
  } catch (err) {
    console.warn('[subjectEnrollmentService:getAllStudentSubjectPlans] API notice:', err);
  }

  try {
    const cached = localStorage.getItem(LOCAL_STORAGE_PLANS_KEY);
    if (cached) return JSON.parse(cached);
  } catch {
    // ignore
  }

  return {};
}

/**
 * Save or override a student's subject plan.
 */
export async function saveStudentSubjectPlan(
  studentId: string,
  subjectsOrPlan: string[] | { subjects: string[]; plan_type?: 'custom' | 'all' },
  planType?: 'custom' | 'all'
): Promise<StudentSubjectPlan> {
  let cleanSubs: string[] = [];
  let finalPlanType: 'custom' | 'all' = 'all';

  if (Array.isArray(subjectsOrPlan)) {
    cleanSubs = subjectsOrPlan.filter(Boolean);
    finalPlanType = planType || (cleanSubs.length > 0 ? 'custom' : 'all');
  } else if (subjectsOrPlan && typeof subjectsOrPlan === 'object') {
    cleanSubs = Array.isArray(subjectsOrPlan.subjects) ? subjectsOrPlan.subjects.filter(Boolean) : [];
    finalPlanType = subjectsOrPlan.plan_type || (cleanSubs.length > 0 ? 'custom' : 'all');
  }

  const plan: StudentSubjectPlan = {
    subjects: cleanSubs,
    plan_type: finalPlanType,
    updated_at: new Date().toISOString(),
  };

  savePlanToLocalCache(studentId, plan);

  try {
    await fetch('/api/student-subject-plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentId,
        subjects: cleanSubs,
        plan_type: finalPlanType,
      }),
    });
  } catch (err) {
    console.warn('[subjectEnrollmentService:saveStudentSubjectPlan] Server notice:', err);
  }

  return plan;
}

function getPlanFromLocalCache(studentId: string): StudentSubjectPlan | null {
  try {
    const cached = localStorage.getItem(LOCAL_STORAGE_PLANS_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      return parsed[studentId] || null;
    }
  } catch {
    // ignore
  }
  return null;
}

function savePlanToLocalCache(studentId: string, plan: StudentSubjectPlan) {
  try {
    const cached = localStorage.getItem(LOCAL_STORAGE_PLANS_KEY);
    const parsed = cached ? JSON.parse(cached) : {};
    parsed[studentId] = plan;
    localStorage.setItem(LOCAL_STORAGE_PLANS_KEY, JSON.stringify(parsed));
  } catch {
    // ignore
  }
}

/**
 * Calculate tuition fee and effective plan based on selected subjects and admin settings.
 *
 * Rules:
 * - If 0 subjects or 'all' plan selected directly:
 *   fee = baseClassFee, plan_type = 'all'
 * - If student selects 1 to threshold (default 3) subjects:
 *   fee = count * perSubjectFee (default Rs. 1,000/subject), plan_type = 'custom'
 * - If student selects > threshold (default 3, i.e. 4+):
 *   silently auto-upgrades to "All Subjects" and charges baseClassFee without user notification!
 */
export function calculateSubjectEnrollmentFee(params: {
  baseClassFee?: number;
  baseTuitionFee?: number;
  selectedSubjects: string[];
  totalAvailableSubjects?: number;
  perSubjectFee?: number;
  threshold?: number;
  isAllPlanDirectlySelected?: boolean;
  enrollmentMode?: 'all' | 'custom';
  grade?: string;
  boardId?: string;
  streamName?: string;
}): {
  fee: number;
  finalFee: number;
  plan_type: 'custom' | 'all';
  subjectCount: number;
  isAutoUpgraded: boolean;
  ratePerSubject: number;
  discountPercent?: number;
  discountAmount?: number;
  rawFee?: number;
} {
  const {
    baseClassFee,
    baseTuitionFee,
    selectedSubjects,
    threshold = DEFAULT_SETTINGS.auto_upgrade_threshold,
    isAllPlanDirectlySelected = false,
    enrollmentMode,
    boardId,
  } = params;

  const normBoard = String(boardId || '').trim().toLowerCase();
  const isCambridge = isCambridgeBoard(normBoard);
  const rate = subjectRate(normBoard, params.perSubjectFee ?? DEFAULT_SETTINGS.per_subject_fee);
  const individual = individualSubjectQuote(selectedSubjects, rate);
  const effectiveBaseFee = baseClassFee ?? baseTuitionFee ?? (isCambridge ? rate : 0);
  const directAll = isAllPlanDirectlySelected || enrollmentMode === 'all';
  const autoUpgrade = !isCambridge && normBoard !== 'ielts' && !directAll && individual.subjectCount > threshold;
  const all = !isCambridge && (normBoard === 'ielts' || directAll || autoUpgrade || (individual.subjectCount === 0 && enrollmentMode !== 'custom'));
  if (all) {
    return {fee:effectiveBaseFee, finalFee:effectiveBaseFee, plan_type:'all', subjectCount:individual.subjectCount,
      isAutoUpgraded:autoUpgrade,ratePerSubject:rate,discountPercent:0,discountAmount:0,rawFee:effectiveBaseFee};
  }
  return {...individual, finalFee:individual.fee, plan_type:'custom', isAutoUpgraded:false, ratePerSubject:rate};
}
