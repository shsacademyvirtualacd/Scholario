import { supabase } from './supabase';
import { 
  ScholarshipTier, 
  ScholarshipApplication, 
  ScholarshipVerificationPayload, 
  ScholarshipRejectionPayload, 
  ScholarshipRevocationPayload 
} from '../types/scholarship';
import { computePayableFee } from './feeCalculation';
import type { TestPaper } from '../types/database';
import type { WrittenTest } from '../types/writtenTest';

async function getAccessToken(): Promise<string> {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || '';
  } catch {
    return '';
  }
}

function appendTokenToDocumentUrl(url: string | null | undefined, token: string): string {
  if (!url || !token) return url || '';
  if (!url.startsWith('/api/scholarships/document/')) return url;
  if (url.includes('token=')) return url;
  return `${url}?token=${encodeURIComponent(token)}`;
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data: any = await res.json();
    if (data && typeof data.error === 'string' && data.error.trim()) {
      return data.error;
    }
  } catch {
    // ignore parse failure
  }
  return fallback;
}

export const DEFAULT_SCHOLARSHIP_TIERS: ScholarshipTier[] = [
  {
    id: 'tier-90-60',
    min_marks_percentage: 90,
    discount_percentage: 60,
    applicable_boards: 'all',
    is_active: true,
    tier_name: 'High Distinction Merit (90%+ Marks)',
    description: 'High Distinction Merit Scholarship (90%+ Marks / A* equivalent) — 60% tuition waiver',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'tier-80-40',
    min_marks_percentage: 80,
    discount_percentage: 40,
    applicable_boards: 'all',
    is_active: true,
    tier_name: 'Distinction Merit (80%+ Marks)',
    description: 'Distinction Merit Scholarship (80%+ Marks / A equivalent) — 40% tuition waiver',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'tier-70-20',
    min_marks_percentage: 70,
    discount_percentage: 20,
    applicable_boards: 'all',
    is_active: true,
    tier_name: 'Merit Scholar (70%+ Marks)',
    description: 'Merit Scholar Allowance (70%+ Marks / B equivalent) — 20% tuition waiver',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  },
  {
    id: 'tier-improvement-50',
    min_marks_percentage: 0,
    discount_percentage: 50,
    applicable_boards: 'all',
    is_active: true,
    tier_name: 'Improvement students - 50%',
    description: 'Improvement students — 50% tuition scholarship upon result card verification',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  }
];

const LOCAL_TIERS_KEY = 'scholario_scholarship_tiers_cache';
const LOCAL_APPS_KEY = 'scholario_scholarship_applications_cache';

function getLocalTiers(): ScholarshipTier[] {
  try {
    const raw = localStorage.getItem(LOCAL_TIERS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Ensure improvement tier is present if not already added
        const hasImprovement = parsed.some((t: ScholarshipTier) => 
          t.id === 'tier-improvement-50' || 
          (t.tier_name && t.tier_name.toLowerCase().includes('improvement')) ||
          (t.description && t.description.toLowerCase().includes('improvement'))
        );
        if (!hasImprovement) {
          const improvementTier = DEFAULT_SCHOLARSHIP_TIERS.find(t => t.id === 'tier-improvement-50')!;
          const updated = [...parsed, improvementTier];
          saveLocalTiers(updated);
          return updated;
        }
        return parsed;
      }
    }
  } catch {}
  return DEFAULT_SCHOLARSHIP_TIERS;
}

function saveLocalTiers(tiers: ScholarshipTier[]) {
  try {
    localStorage.setItem(LOCAL_TIERS_KEY, JSON.stringify(tiers));
  } catch {}
}

function getLocalApps(): ScholarshipApplication[] {
  try {
    const raw = localStorage.getItem(LOCAL_APPS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function saveLocalApps(apps: ScholarshipApplication[]) {
  try {
    localStorage.setItem(LOCAL_APPS_KEY, JSON.stringify(apps));
  } catch {}
}

/**
 * Retrieve all active and configured scholarship tiers
 */
export async function getScholarshipTiers(): Promise<ScholarshipTier[]> {
  try {
    const { data, error } = await (supabase as any)
      .from('scholarship_tiers')
      .select('*')
      .order('min_marks_percentage', { ascending: false });

    if (error) {
      console.warn('[scholarshipService:getScholarshipTiers] Table lookup fallback:', error.message);
      return getLocalTiers();
    }

    if (data && data.length > 0) {
      const formatted: ScholarshipTier[] = data.map((d: any) => ({
        id: d.id,
        min_marks_percentage: Number(d.min_marks_percentage),
        discount_percentage: Number(d.discount_percentage),
        applicable_boards: d.applicable_boards === 'all' || !d.applicable_boards ? 'all' : d.applicable_boards,
        is_active: Boolean(d.is_active),
        tier_name: d.tier_name || d.name || undefined,
        description: d.description,
        created_at: d.created_at,
        updated_at: d.updated_at
      }));

      // Ensure improvement tier exists
      const hasImprovement = formatted.some((t) => 
        t.id === 'tier-improvement-50' || 
        (t.tier_name && t.tier_name.toLowerCase().includes('improvement')) ||
        (t.description && t.description.toLowerCase().includes('improvement'))
      );
      if (!hasImprovement) {
        const improvementTier = DEFAULT_SCHOLARSHIP_TIERS.find(t => t.id === 'tier-improvement-50')!;
        formatted.push(improvementTier);
      }

      saveLocalTiers(formatted);
      return formatted;
    }
  } catch (err) {
    console.warn('[scholarshipService:getScholarshipTiers] Exception fallback:', err);
  }

  return getLocalTiers();
}

/**
 * Calculate applicable discount percentage for a student's marks and board
 */
export function calculateDiscountForMarks(
  marksPercentage: number,
  boardId: string,
  tiers: ScholarshipTier[] = DEFAULT_SCHOLARSHIP_TIERS,
  isImprovementStudent?: boolean
): { discountPercentage: number; tier: ScholarshipTier | null; eligible: boolean } {
  // If explicitly designated as improvement student
  if (isImprovementStudent) {
    const improvementTier = tiers.find(
      (t) => t.is_active && (
        t.id === 'tier-improvement-50' || 
        (t.tier_name && t.tier_name.toLowerCase().includes('improvement')) ||
        (t.description && t.description.toLowerCase().includes('improvement'))
      )
    );
    if (improvementTier) {
      return {
        discountPercentage: improvementTier.discount_percentage,
        tier: improvementTier,
        eligible: true
      };
    }
    return {
      discountPercentage: 50,
      tier: DEFAULT_SCHOLARSHIP_TIERS.find(t => t.id === 'tier-improvement-50') || null,
      eligible: true
    };
  }

  if (isNaN(marksPercentage) || marksPercentage <= 0) {
    return { discountPercentage: 0, tier: null, eligible: false };
  }

  const normalizedBoard = (boardId || '').toLowerCase();
  // Filter active tiers (excluding 0% minimum unless improvement match) and sort by min_marks_percentage descending
  const activeTiers = [...tiers]
    .filter((t) => t.is_active && t.min_marks_percentage > 0)
    .sort((a, b) => b.min_marks_percentage - a.min_marks_percentage);

  for (const t of activeTiers) {
    const boards = t.applicable_boards;
    const boardMatches = 
      boards === 'all' || 
      (Array.isArray(boards) && boards.some((b) => b.toLowerCase() === normalizedBoard || b === 'all'));

    if (boardMatches && marksPercentage >= t.min_marks_percentage) {
      return {
        discountPercentage: t.discount_percentage,
        tier: t,
        eligible: true
      };
    }
  }

  return { discountPercentage: 0, tier: null, eligible: false };
}

/**
 * Save or update a scholarship tier
 */
export async function saveScholarshipTier(tier: Partial<ScholarshipTier>): Promise<ScholarshipTier> {
  const isNew = !tier.id || tier.id.startsWith('tier-temp');
  const now = new Date().toISOString();
  const payload = {
    min_marks_percentage: Number(tier.min_marks_percentage) || 0,
    discount_percentage: Number(tier.discount_percentage) || 40,
    applicable_boards: tier.applicable_boards || 'all',
    is_active: tier.is_active !== undefined ? tier.is_active : true,
    description: tier.description || tier.tier_name || null,
    updated_at: now
  };

  try {
    if (isNew) {
      const { data, error } = await (supabase as any)
        .from('scholarship_tiers')
        .insert({ ...payload, created_at: now })
        .select('*')
        .single();
      if (!error && data) {
        const saved: ScholarshipTier = {
          id: data.id,
          min_marks_percentage: Number(data.min_marks_percentage),
          discount_percentage: Number(data.discount_percentage),
          applicable_boards: data.applicable_boards,
          is_active: data.is_active,
          tier_name: tier.tier_name || data.description,
          description: data.description,
          created_at: data.created_at,
          updated_at: data.updated_at
        };
        const current = getLocalTiers().filter((t) => t.id !== saved.id);
        saveLocalTiers([saved, ...current]);
        return saved;
      }
    } else {
      const { data, error } = await (supabase as any)
        .from('scholarship_tiers')
        .update(payload)
        .eq('id', tier.id!)
        .select('*')
        .single();
      if (!error && data) {
        const saved: ScholarshipTier = {
          id: data.id,
          min_marks_percentage: Number(data.min_marks_percentage),
          discount_percentage: Number(data.discount_percentage),
          applicable_boards: data.applicable_boards,
          is_active: data.is_active,
          tier_name: tier.tier_name || data.description,
          description: data.description,
          created_at: data.created_at,
          updated_at: data.updated_at
        };
        const current = getLocalTiers().map((t) => (t.id === saved.id ? saved : t));
        saveLocalTiers(current);
        return saved;
      }
    }
  } catch (err) {
    console.warn('[scholarshipService:saveScholarshipTier] DB notice:', err);
  }

  // Fallback to local
  const generatedId = tier.id || `tier_${Date.now()}`;
  const localTier: ScholarshipTier = {
    id: generatedId,
    min_marks_percentage: Number(tier.min_marks_percentage) || 0,
    discount_percentage: Number(tier.discount_percentage) || 40,
    applicable_boards: tier.applicable_boards || 'all',
    is_active: tier.is_active !== undefined ? tier.is_active : true,
    tier_name: tier.tier_name || tier.description || undefined,
    description: tier.description || tier.tier_name || null,
    created_at: tier.created_at || now,
    updated_at: now
  };
  const current = getLocalTiers().filter((t) => t.id !== generatedId);
  saveLocalTiers([localTier, ...current]);
  return localTier;
}

/**
 * Delete a scholarship tier
 */
export async function deleteScholarshipTier(id: string): Promise<void> {
  try {
    await (supabase as any)
      .from('scholarship_tiers')
      .delete()
      .eq('id', id);
  } catch (err) {
    console.warn('[scholarshipService:deleteScholarshipTier] DB error:', err);
  }
  const filtered = getLocalTiers().filter((t) => t.id !== id);
  saveLocalTiers(filtered);
}

/**
 * Upload proof document to Cloud / Server storage
 */
export async function uploadScholarshipProofFile(file: File): Promise<{ url: string; key: string }> {
  if (!file) {
    throw new Error('Please select a valid document or image file.');
  }

  let fileToUpload = file;
  if (file.type.startsWith('image/') && file.size > 4 * 1024 * 1024 && typeof document !== 'undefined') {
    try {
      fileToUpload = await new Promise<File>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const MAX_DIM = 1920;
            let w = img.width;
            let h = img.height;
            if (w > MAX_DIM || h > MAX_DIM) {
              if (w > h) {
                h = Math.round((h * MAX_DIM) / w);
                w = MAX_DIM;
              } else {
                w = Math.round((w * MAX_DIM) / h);
                h = MAX_DIM;
              }
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) return resolve(file);
            ctx.drawImage(img, 0, 0, w, h);
            canvas.toBlob(
              (blob) => {
                if (blob) {
                  resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }));
                } else {
                  resolve(file);
                }
              },
              'image/jpeg',
              0.85
            );
          };
          img.onerror = () => resolve(file);
          img.src = reader.result as string;
        };
        reader.onerror = () => resolve(file);
        reader.readAsDataURL(file);
      });
    } catch {
      fileToUpload = file;
    }
  }

  const formData = new FormData();
  formData.append('file', fileToUpload);

  const res = await fetch('/api/scholarships/upload', {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    const msg = await parseErrorMessage(res, 'Could not upload marksheet document. Please retry.');
    throw new Error(msg);
  }

  const data: any = await res.json();
  if (data.url || data.file_url) {
    return {
      url: data.url || data.file_url,
      key: data.key || data.id || `doc_${Date.now()}`,
    };
  }

  throw new Error('Upload succeeded without returning a file URL. Please retry.');
}

/**
 * Submit a public (logged-out) merit scholarship application with confirmation email
 */
export async function submitPublicScholarshipApplication(payload: {
  applicant_name: string;
  applicant_email: string;
  phone?: string;
  board: string;
  class_grade: string;
  stream?: string;
  claimed_marks_percentage: number;
  is_improvement?: boolean;
  proof_document_url?: string;
  academic_term?: string;
}): Promise<{ ok: boolean; email: string; message: string }> {
  const res = await fetch('/api/scholarships/public-apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const msg = await parseErrorMessage(res, 'Could not submit your scholarship application. Please try again.');
    throw new Error(msg);
  }

  return (await res.json()) as { ok: boolean; email: string; message: string };
}

/**
 * Verify a public applicant's email confirmation token
 */
export async function confirmPublicScholarshipApplication(token: string): Promise<{
  ok: boolean;
  alreadyConfirmed?: boolean;
  message: string;
  application?: {
    applicant_name: string;
    applicant_email: string;
    board: string;
    class_grade: string;
    stream?: string | null;
    claimed_marks_percentage?: number;
  };
}> {
  const res = await fetch('/api/scholarships/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });

  if (!res.ok) {
    const msg = await parseErrorMessage(res, 'Invalid or expired confirmation link.');
    throw new Error(msg);
  }

  return (await res.json()) as any;
}

/**
 * Fetch approved scholarship tests unlocked for current PKT server time
 */
export interface ApprovedScholarshipTestsResponse {
  eligible: boolean;
  isStaff?: boolean;
  applicationStatus: string;
  discountPercentage?: number;
  tests: TestPaper[];
  writtenTests: WrittenTest[];
  upcomingCount: number;
  nextUnlockAt: string | null;
  nextUnlockPkt: string | null;
  serverNowUtc: string;
  serverNowPkt: string;
}

export async function getApprovedScholarshipTests(): Promise<ApprovedScholarshipTestsResponse> {
  const token = await getAccessToken();
  if (!token) {
    throw new Error('Sign in required to view scholarship assessments.');
  }

  const res = await fetch('/api/scholarships/tests', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    const msg = await parseErrorMessage(res, 'Could not load scholarship assessments.');
    throw new Error(msg);
  }

  return (await res.json()) as ApprovedScholarshipTestsResponse;
}

/**
 * Submit a new scholarship application for a logged-in student (sends receipt + admin alert)
 */
export async function submitScholarshipApplication(payload: {
  student_id: string;
  applicant_name: string;
  applicant_email: string;
  board: string;
  class_grade: string;
  stream?: string;
  phone?: string;
  is_improvement?: boolean;
  claimed_marks_percentage: number;
  proof_document_url: string;
  academic_term?: string;
  admin_notes?: string;
  matched_tier_id?: string;
  base_fee?: number;
}): Promise<ScholarshipApplication> {
  const term = payload.academic_term || 'Current Term';
  const marks = Number(payload.claimed_marks_percentage) || 0;
  const recommendedDiscount = payload.is_improvement ? 50 : marks >= 90 ? 60 : marks >= 80 ? 40 : marks >= 70 ? 20 : 0;
  const baseFee = Math.max(0, Math.round(Number(payload.base_fee) || 3000));
  const token = await getAccessToken();

  // Primary path: authenticated backend endpoint guarantees receipt email + admin email + fee sync
  let apiUnavailable = false;
  if (token) {
    try {
      const srvRes = await fetch('/api/scholarships/apply', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...payload,
          academic_term: term,
          base_fee: baseFee,
        }),
      });

      if (srvRes.ok) {
        const srvData: any = await srvRes.json();
        if (srvData?.application) {
          const normalized: ScholarshipApplication = {
            ...srvData.application,
            claimed_marks_percentage: Number(srvData.application.claimed_marks_percentage ?? marks),
            verified_marks_percentage:
              srvData.application.verified_marks_percentage !== null
                ? Number(srvData.application.verified_marks_percentage)
                : null,
            applied_discount_percentage: Number(srvData.application.applied_discount_percentage) || 0,
            proof_document_url: appendTokenToDocumentUrl(srvData.application.proof_document_url, token),
          };
          const localList = getLocalApps().filter((a) => a.id !== normalized.id);
          saveLocalApps([normalized, ...localList]);
          return normalized;
        }
      } else if (srvRes.status === 404) {
        apiUnavailable = true;
      } else {
        const msg = await parseErrorMessage(srvRes, 'Could not submit scholarship application.');
        throw new Error(msg);
      }
    } catch (err: any) {
      if (err instanceof TypeError) {
        apiUnavailable = true;
      } else {
        throw err;
      }
    }
  } else {
    apiUnavailable = true;
  }

  if (!apiUnavailable) {
    throw new Error('Could not submit scholarship application.');
  }

  // Fallback only if server route is unavailable
  const feeCalc = computePayableFee({
    base_fee: baseFee,
    discount_percent: recommendedDiscount,
    discount_status: 'pending'
  });

  const { data: existing } = await (supabase as any)
    .from('scholarship_applications')
    .select('*')
    .eq('student_id', payload.student_id)
    .eq('academic_term', term)
    .in('status', ['pending', 'verified'])
    .maybeSingle();

  if (existing) {
    throw new Error(`You already have an active scholarship application (${existing.status}) for ${term}.`);
  }

  const now = new Date().toISOString();
  const cleanData = {
    student_id: payload.student_id,
    applicant_name: payload.applicant_name,
    applicant_email: payload.applicant_email,
    board: payload.board,
    class_grade: payload.class_grade,
    stream: payload.stream || null,
    phone: payload.phone || null,
    is_improvement: Boolean(payload.is_improvement),
    claimed_marks_percentage: marks,
    proof_document_url: payload.proof_document_url,
    status: 'pending',
    applied_discount_percentage: 0,
    academic_term: term,
    admin_notes: payload.admin_notes || null,
    email_confirmed: true,
    email_confirmed_at: now,
    created_at: now,
    updated_at: now,
  };

  const { data: cleanRes, error: cleanErr } = await (supabase as any)
    .from('scholarship_applications')
    .insert(cleanData)
    .select('*')
    .single();

  if (cleanErr || !cleanRes) {
    throw new Error(cleanErr?.message || 'Could not submit scholarship application.');
  }

  const newRecord: ScholarshipApplication = {
    ...cleanRes,
    claimed_marks_percentage: Number(cleanRes.claimed_marks_percentage ?? marks),
    verified_marks_percentage: cleanRes.verified_marks_percentage !== null ? Number(cleanRes.verified_marks_percentage) : null,
    applied_discount_percentage: Number(cleanRes.applied_discount_percentage) || 0,
    proof_document_url: cleanRes.proof_document_url || ''
  };

  const localList = getLocalApps().filter((a) => a.id !== newRecord.id);
  saveLocalApps([newRecord, ...localList]);

  try {
    const feeStatusPayload = {
      student_id: payload.student_id,
      status: 'unpaid',
      scholarship_status: 'pending',
      scholarship_discount_percentage: recommendedDiscount,
      scholarship_application_id: newRecord.id,
      base_fee: feeCalc.base_fee,
      discount_percent: feeCalc.discount_percent,
      discount_status: 'pending',
      payable_amount: feeCalc.payable_amount,
      updated_at: now
    };
    const { data: existingFee } = await (supabase as any)
      .from('fee_statuses')
      .select('id, student_id')
      .eq('student_id', payload.student_id)
      .maybeSingle();

    if (existingFee) {
      await (supabase as any).from('fee_statuses').update(feeStatusPayload).eq('student_id', payload.student_id);
    } else {
      await (supabase as any).from('fee_statuses').insert(feeStatusPayload);
    }
  } catch (feeErr) {
    console.warn('[submitScholarshipApplication] fee_statuses update warning:', feeErr);
  }

  return newRecord;
}

/**
 * Fetch all scholarship applications for admin queue.
 * Throws real database errors when queries fail so the admin UI can show an error
 * state with a Retry button rather than displaying a false 0.
 */
export async function getScholarshipApplications(
  statusFilter?: 'all' | 'pending' | 'verified' | 'rejected' | 'revoked'
): Promise<ScholarshipApplication[]> {
  try {
    const accessToken = await getAccessToken();

    let query = (supabase as any)
      .from('scholarship_applications')
      .select(`
        *,
        student:profiles!scholarship_applications_student_id_fkey(
          id,
          full_name,
          phone,
          board_id,
          class_id,
          stream
        ),
        reviewer:profiles!scholarship_applications_reviewed_by_fkey(
          id,
          full_name
        )
      `)
      .order('created_at', { ascending: false });

    if (statusFilter && statusFilter !== 'all') {
      query = query.eq('status', statusFilter);
    }

    const { data, error } = await query;

    if (error) {
      console.warn('[getScholarshipApplications] Complex join notice, trying standalone select:', error.message);
      let simpleQuery = (supabase as any)
        .from('scholarship_applications')
        .select('*')
        .order('created_at', { ascending: false });

      if (statusFilter && statusFilter !== 'all') {
        simpleQuery = simpleQuery.eq('status', statusFilter);
      }

      const { data: simpleData, error: simpleErr } = await simpleQuery;

      if (simpleErr) {
        console.error('[getScholarshipApplications] Database Error:', {
          message: simpleErr.message,
          code: simpleErr.code,
          details: simpleErr.details,
          hint: simpleErr.hint,
        });
        throw simpleErr;
      }

      if (simpleData) {
        const studentIds = simpleData.map((d: any) => d.student_id).filter(Boolean);
        const profileMap = new Map<string, any>();
        if (studentIds.length > 0) {
          try {
            const { data: profData } = await (supabase as any)
              .from('profiles')
              .select('id, full_name, phone, board_id, class_id, stream')
              .in('id', studentIds);
            (profData || []).forEach((p: any) => profileMap.set(p.id, p));
          } catch {}
        }

        const mapped = simpleData.map((d: any) => {
          const prof = profileMap.get(d.student_id);
          return {
            ...d,
            applicant_name: d.applicant_name || prof?.full_name || 'Student',
            class_grade: d.class_grade || d.class || '',
            stream: d.stream || prof?.stream || null,
            phone: d.phone || prof?.phone || null,
            claimed_marks_percentage: Number(d.claimed_marks_percentage ?? d.claimed_marks ?? 0),
            verified_marks_percentage: d.verified_marks_percentage !== null && d.verified_marks_percentage !== undefined ? Number(d.verified_marks_percentage) : null,
            applied_discount_percentage: Number(d.applied_discount_percentage) || 0,
            proof_document_url: appendTokenToDocumentUrl(d.proof_document_url || d.proof_url || '', accessToken),
            student_phone: d.phone || prof?.phone || null,
          };
        });

        saveLocalApps(mapped);
        return mapped;
      }
    }

    if (data) {
      const mapped = data.map((d: any) => ({
        ...d,
        applicant_name: d.applicant_name || d.student?.full_name || 'Student',
        class_grade: d.class_grade || d.class || '',
        stream: d.stream || d.student?.stream || null,
        phone: d.phone || d.student?.phone || null,
        claimed_marks_percentage: Number(d.claimed_marks_percentage ?? d.claimed_marks ?? 0),
        verified_marks_percentage: d.verified_marks_percentage !== null && d.verified_marks_percentage !== undefined ? Number(d.verified_marks_percentage) : null,
        applied_discount_percentage: Number(d.applied_discount_percentage) || 0,
        proof_document_url: appendTokenToDocumentUrl(d.proof_document_url || d.proof_url || '', accessToken),
        student_phone: d.phone || d.student?.phone || null,
        reviewer_name: d.reviewer?.full_name || null
      }));
      saveLocalApps(mapped);
      return mapped;
    }
  } catch (err: any) {
    console.error('[getScholarshipApplications] Database Fetch Exception:', {
      message: err?.message,
      code: err?.code,
      details: err?.details,
      hint: err?.hint,
    });
    throw err;
  }

  return [];
}

/**
 * Fetch scholarship application for a specific student
 */
export async function getStudentScholarshipApplication(
  studentId: string,
  term?: string
): Promise<ScholarshipApplication | null> {
  if (!studentId) return null;

  try {
    const accessToken = await getAccessToken();
    let query = (supabase as any)
      .from('scholarship_applications')
      .select('*')
      .eq('student_id', studentId)
      .order('created_at', { ascending: false });

    if (term) {
      query = query.eq('academic_term', term);
    }

    const { data, error } = await query.limit(1);
    if (!error && data && data.length > 0) {
      const item = data[0];
      return {
        ...item,
        claimed_marks_percentage: Number(item.claimed_marks_percentage),
        verified_marks_percentage: item.verified_marks_percentage !== null ? Number(item.verified_marks_percentage) : null,
        applied_discount_percentage: Number(item.applied_discount_percentage) || 0,
        proof_document_url: appendTokenToDocumentUrl(item.proof_document_url || '', accessToken),
      };
    }
  } catch (err) {
    console.warn('[getStudentScholarshipApplication] Exception:', err);
  }

  const local = getLocalApps().find(
    (a) => a.student_id === studentId && (!term || a.academic_term === term)
  );
  return local || null;
}

/**
 * Admin: Verify and approve a student's scholarship application (server-authoritative)
 */
export async function approveScholarshipApplication(
  payload: ScholarshipVerificationPayload
): Promise<void> {
  const token = await getAccessToken();
  if (!token) {
    throw new Error('Your sign-in expired. Please sign in again.');
  }

  const res = await fetch(`/api/scholarships/applications/${payload.application_id}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const msg = await parseErrorMessage(res, 'Failed to approve scholarship application.');
    throw new Error(msg);
  }
}

/**
 * Admin: Reject a student's scholarship application (server-authoritative)
 */
export async function rejectScholarshipApplication(
  payload: ScholarshipRejectionPayload
): Promise<void> {
  const token = await getAccessToken();
  if (!token) {
    throw new Error('Your sign-in expired. Please sign in again.');
  }

  const res = await fetch(`/api/scholarships/applications/${payload.application_id}/reject`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const msg = await parseErrorMessage(res, 'Failed to reject scholarship application.');
    throw new Error(msg);
  }
}

/**
 * Admin: Revoke a previously approved scholarship (server-authoritative)
 */
export async function revokeScholarship(
  payload: ScholarshipRevocationPayload
): Promise<void> {
  const token = await getAccessToken();
  if (!token) {
    throw new Error('Your sign-in expired. Please sign in again.');
  }

  const res = await fetch(`/api/scholarships/applications/${payload.application_id}/revoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const msg = await parseErrorMessage(res, 'Failed to revoke scholarship.');
    throw new Error(msg);
  }
}

/**
 * Convenience wrapper for approving scholarship from Admin UI
 */
export async function adminApproveScholarship(
  applicationId: string,
  details: {
    verified_marks_percentage: number;
    discount_percentage: number;
    review_notes?: string;
    reviewer_id?: string;
  }
): Promise<void> {
  return approveScholarshipApplication({
    application_id: applicationId,
    verified_marks_percentage: details.verified_marks_percentage,
    discount_percentage: details.discount_percentage,
    notes: details.review_notes,
    reviewer_id: details.reviewer_id,
  });
}

/**
 * Convenience wrapper for rejecting scholarship from Admin UI
 */
export async function adminRejectScholarship(
  applicationId: string,
  rejectionReason: string,
  reviewerId?: string
): Promise<void> {
  return rejectScholarshipApplication({
    application_id: applicationId,
    rejection_reason: rejectionReason,
    reviewer_id: reviewerId,
  });
}

/**
 * Convenience wrapper for revoking scholarship from Admin UI
 */
export async function adminRevokeScholarship(
  applicationId: string,
  revocationReason: string,
  reviewerId?: string
): Promise<void> {
  return revokeScholarship({
    application_id: applicationId,
    revocation_reason: revocationReason,
    reviewer_id: reviewerId,
  });
}

/**
 * Convenience wrapper for saving all tiers
 */
export async function saveScholarshipTiers(tiers: ScholarshipTier[]): Promise<ScholarshipTier[]> {
  const results: ScholarshipTier[] = [];
  for (const tier of tiers) {
    const saved = await saveScholarshipTier(tier);
    results.push(saved);
  }
  return results;
}

