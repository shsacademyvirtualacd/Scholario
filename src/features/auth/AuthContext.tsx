import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../../lib/supabase';
import type { Profile } from '../../types';
import { useRealtimeTable } from '../../hooks/useRealtimeTable';
import { toast } from 'sonner';
import { studentNeedsOnboarding } from './studentOnboarding';
import { staffClaimConfirmed } from './staffAccess';
import { pageCache } from '../../lib/pageCache';

type NormalizedRole = 'admin' | 'teacher' | 'student';

function normalizeRole(value: unknown): NormalizedRole | null {
  const r = String(value ?? '').trim().toLowerCase();
  if (r === 'admin' || r === 'teacher' || r === 'student') return r;
  return null;
}

function clearClientAuthCaches(): void {
  if (typeof window === 'undefined') return;
  try {
    pageCache.clear();
  } catch { /* ignore */ }
  try {
    ['sage_chat_student', 'sage_chat_teacher', 'sage_chat_admin'].forEach((k) => {
      sessionStorage.removeItem(k);
    });
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && (k.startsWith('sb-') || k.includes('supabase.auth'))) {
        sessionStorage.removeItem(k);
      }
    }
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('sb-') || k.includes('supabase.auth'))) {
        localStorage.removeItem(k);
      }
    }
  } catch { /* ignore */ }
}

// ─── Context shape ────────────────────────────────────────────────────────────
interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  /** True when user signed in with Google but their email isn't in the roster */
  rosterRejected: boolean;
  /** True if the user's roster entry has been suspended */
  suspended: boolean;
  /** True if the user's roster entry is suspended specifically for unpaid monthly fees */
  isBillingSuspended?: boolean;
  /** True for a student whose one-time onboarding is not done */
  needsOnboarding: boolean;
  /** Student enrollment is allowed only after a successful roster verification. */
  registrationAllowed: boolean;
  /** Active fee status for students ('unpaid', 'pending', 'paid') */
  feeStatus: 'unpaid' | 'pending' | 'paid' | null;
  /** Human readable auth error */
  authError: string | null;
  /** Initiates Google OAuth flow (redirect-based). */
  signInWithGoogle: () => Promise<void>;
  /** Email + password sign in */
  signInWithEmail: (email: string, password: string) => Promise<{ data: any; error: any }>;
  /** Email + password sign up with metadata and profile row creation */
  signUpWithEmail: (email: string, password: string, fullName: string) => Promise<{ data: any; error: any; isExistingUser?: boolean }>;
  /** Request password reset email with recovery link */
  resetPasswordForEmail: (email: string) => Promise<{ data: any; error: any }>;
  /** Resend confirmation email */
  resendVerificationEmail: (email: string) => Promise<{ data: any; error: any }>;
  /** Update user password after recovery */
  updatePassword: (password: string) => Promise<{ data: any; error: any }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  /** Bypasses billing suspension lock to allow user into checkout */
  proceedToPaymentCheckout?: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// ─── Provider ─────────────────────────────────────────────────────────────────
export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [feeStatus, setFeeStatus] = useState<'unpaid' | 'pending' | 'paid' | null>(null);

  // Transient flag: set when a real Google sign-in is rejected due to missing roster entry.
  const [rosterRejected, setRosterRejected] = useState(false);
  const [suspended, setSuspended] = useState(false);
  const [isBillingSuspended, setIsBillingSuspended] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [registrationAllowed, setRegistrationAllowed] = useState(false);

  // Guard against provisionProfile running twice for the same user ID
  const processingRef = useRef<Set<string>>(new Set());
  const profileRef = useRef<Profile | null>(null);
  const cachedProfileRef = useRef<Profile | null>(null);

  const proceedToPaymentCheckout = () => {
    const cached = cachedProfileRef.current;
    if (cached && normalizeRole(cached.role) === 'student') {
      setProfile(cached);
      setFeeStatus('unpaid'); // Trap students at checkout only
      setIsBillingSuspended(false);
    }
  };

  useEffect(() => {
    profileRef.current = profile;

    // Synchronize Web Push subscription if permission was already granted by user
    if (profile?.id && typeof window !== 'undefined' && 'Notification' in window) {
      import('../../lib/pushSubscriptionService')
        .then(({ registerPushServiceWorker, subscribeUserToPush }) => {
          registerPushServiceWorker().catch(() => {});
          if (Notification.permission === 'granted') {
            subscribeUserToPush(profile).catch((err) => {
              console.warn('[AuthContext] Push sync warning:', err);
            });
          }
        })
        .catch(() => {});
    }
  }, [profile]);

  // ── Compute onboarding state ──────────────────────────────────────────────
  const needsOnboarding = studentNeedsOnboarding(profile);

  const clearStaffBilling = () => {
    cachedProfileRef.current = null;
    setIsBillingSuspended(false);
    setFeeStatus('paid');
  };

  // ── Fetch profile by auth UID ─────────────────────────────────────────────
  const fetchProfile = async (userId: string): Promise<Profile | null> => {
    const { data, error } = await supabase
      .from('profiles')
      .select('*, class:classes(*, board:boards(*)), stream_obj:streams(*)')
      .eq('id', userId)
      .maybeSingle();

    if (error) {
      console.error('[Auth] fetchProfile error:', error.message, error.code);
      setAuthError('Unable to load your profile data. Please try again later.');
      throw error;
    }
    const prof = (data as any) ?? null;
    if (prof && !prof.admin_academic_plan_managed_at && !prof.plan_type && !prof.subjects && typeof window !== 'undefined') {
      try {
        const cachedPlans = localStorage.getItem('scholario_student_subject_plans');
        if (cachedPlans) {
          const parsed = JSON.parse(cachedPlans);
          if (parsed[userId]) {
            prof.subjects = prof.subjects || parsed[userId].subjects;
            prof.plan_type = prof.plan_type || parsed[userId].plan_type;
          }
        }
      } catch {
        // ignore
      }
    }
    return prof;
  };

  // ── Real Auth: roster-gated profile provisioning ─────────────────────
  const provisionProfile = async (newSession: Session) => {
    const userId = newSession.user.id;
    const email  = (newSession.user.email ?? '').trim().toLowerCase();

    // Prevent double-run for the same auth event
    if (processingRef.current.has(userId)) {
      console.log('[Auth] provisionProfile already running for', userId, '— skipping duplicate');
      return;
    }
    processingRef.current.add(userId);

    setLoading(true);
    setRegistrationAllowed(false);
    setAuthError(null);
    console.log('[Auth] provisionProfile started for', email, '(uid:', userId, ')');

    try {
      // ── Step 1: Check if profile already exists ──────────────────────────
      // Do this FIRST — the DB trigger may have already created it, or this
      // is a returning user. If profile exists, we're done.
      console.log('[Auth] Step 1: Checking for existing profile...');
      const existing = await fetchProfile(userId);

      if (existing) {
        let resolvedProfile: Profile = {
          ...existing,
          role: normalizeRole(existing.role) ?? existing.role,
        };

        // Admin users bypass the roster existence check and fee gate
        if (normalizeRole(resolvedProfile.role) === 'admin') {
          console.log('[Auth] ✅ Admin user bypassing roster check:', email);
          setSuspended(false);
          setIsBillingSuspended(false);
          setRosterRejected(false);
          setProfile(resolvedProfile);
          setFeeStatus('paid');
          return;
        }

        // Check roster verification + authoritative role + ensure profile_id is linked
        const { data: rosterEntry, error: existingRosterError } = await (supabase as any)
          .from('roster')
          .select('id, role, suspended, fee_suspended, profile_id')
          .eq('email', email)
          .maybeSingle();
        if(existingRosterError) throw existingRosterError;

        if (!rosterEntry) {
          console.warn('[Auth] ❌ User profile exists, but email is NOT in roster:', email);
          setRegistrationAllowed(normalizeRole(resolvedProfile.role)==='student');
          if (normalizeRole(resolvedProfile.role)==='teacher') setAuthError('Staff account link could not be verified. Ask the administrator to check your teacher account.');
          setRosterRejected(true);
          setProfile(null);
          setFeeStatus(null);
          setLoading(false);
          return;
        }

        const rosterRole = normalizeRole(rosterEntry.role);
        let effectiveRole = normalizeRole(resolvedProfile.role) || rosterRole || 'student';

        // Verify the prepared teacher identity instead of relinking through
        // the legacy placeholder-migration trigger.
        if (rosterRole === 'teacher') {
          if(rosterEntry.suspended){setSuspended(true);setRosterRejected(true);setProfile(null);setFeeStatus(null);return;}
          const staff=await confirmStaffRole(userId,'teacher');
          if(!staff)return;
          setSuspended(false);setRosterRejected(false);setProfile(staff);clearStaffBilling();return;
        }
        if(effectiveRole==='teacher'){
          setAuthError('Staff roster role could not be verified. Ask the administrator to check your account.');
          setRosterRejected(true);setProfile(null);setFeeStatus(null);return;
        }
        if (rosterRole === 'admin' && effectiveRole === 'student') {
          if (!rosterEntry.suspended) {
            const staff = await confirmStaffRole(userId, rosterRole);
            if (!staff) return;
            effectiveRole = rosterRole;
            resolvedProfile = staff;
          }
        }

        // Fee suspension applies strictly to students — never teachers or admins
        if (effectiveRole === 'student' && rosterEntry.fee_suspended) {
          console.warn('[Auth] ❌ Billing access suspended for student:', email);
          setIsBillingSuspended(true);
          cachedProfileRef.current = resolvedProfile;
          setRosterRejected(true);
          setProfile(null);
          setFeeStatus(null);
          setLoading(false);
          return;
        }

        if (rosterEntry.suspended) {
          console.warn('[Auth] ❌ Access has been suspended for:', email);
          setSuspended(true);
          setRosterRejected(true);
          setProfile(null);
          setFeeStatus(null);
          setLoading(false);
          return;
        }

        // ── Defense-in-depth: Re-link roster.profile_id if it is stale ───
        if (rosterEntry.profile_id !== userId) {
          console.warn('[Auth] ⚠️ roster.profile_id mismatch — relinking to real uid:', userId);
          const { error: relinkError } = await (supabase as any)
            .from('roster')
            .update({ profile_id: userId })
            .eq('id', rosterEntry.id);
          if (relinkError) {
            console.warn('[Auth] ⚠️ Roster relink failed (non-fatal):', relinkError.message);
          } else {
            console.log('[Auth] ✅ Roster relinked to real auth.uid');
          }
        }

        console.log('[Auth] ✅ Existing profile found — role:', effectiveRole);
        setSuspended(false);
        setIsBillingSuspended(false);
        setRosterRejected(false);
        if (effectiveRole !== 'student') clearStaffBilling();
        setProfile(resolvedProfile);
        setRegistrationAllowed(effectiveRole === 'student');
        if (effectiveRole === 'student') {
          const { data: feeData, error: feeReadError } = await (supabase as any)
            .from('fee_statuses')
            .select('status')
            .eq('student_id', userId)
            .maybeSingle();
          setFeeStatus(feeReadError ? null : (feeData?.status ?? 'unpaid'));
        } else {
          setFeeStatus('paid');
        }
        return;
      }

      // ── Step 2: No profile yet — check roster ────────────────────────────
      console.log('[Auth] Step 2: No profile found. Roster lookup for', email);
      const { data: rosterEntry, error: rosterError } = await (supabase as any)
        .from('roster')
        .select('role, full_name, class_ids, profile_id, suspended, fee_suspended')
        .eq('email', email)
        .maybeSingle();

      if (rosterError) {
        console.error('[Auth] ❌ Roster lookup FAILED:', rosterError.message, rosterError);
        setAuthError('Failed to verify institutional roster. Please contact support.');
        // Treat as rejected — safer to show unregistered than crash
        setRosterRejected(true);
        await supabase.auth.signOut();
        setSession(null);
        setUser(null);
        setProfile(null);
        return;
      }

      // ── Step 3: Email not in roster → deny ──────────────────────────────
      if (!rosterEntry) {
        console.warn('[Auth] ❌ Email NOT found in roster:', email);
        setAuthError('Your email is not listed on the institutional roster. Contact administration.');
        setRegistrationAllowed(true);
        setRosterRejected(true);
        // Do NOT call signOut here so the user can fill the registration form
        setProfile(null);
        setFeeStatus(null);
        setLoading(false);
        return;
      }

      const firstLoginRole = normalizeRole(rosterEntry.role) || 'student';
      if (firstLoginRole === 'student' && rosterEntry.fee_suspended) {
        console.warn('[Auth] ❌ Billing access suspended (first login) for:', email);
        setAuthError('Your access is temporarily restricted due to pending fees.');
        setIsBillingSuspended(true);
        setRosterRejected(true);
        setProfile(null);
        setFeeStatus(null);
        setLoading(false);
        return;
      }

      if (rosterEntry.suspended) {
        console.warn('[Auth] ❌ Access has been suspended (first login) for:', email);
        setAuthError('Your account has been suspended. Please contact administration.');
        setSuspended(true);
        setRegistrationAllowed(false);
        setRosterRejected(true);
        setProfile(null);
        setFeeStatus(null);
        setLoading(false);
        return;
      }

      console.log('[Auth] ✅ Roster entry found:', JSON.stringify(rosterEntry));
      setSuspended(false);
      setIsBillingSuspended(false);
      setRosterRejected(false);

      // ── Step 4: First login — create/claim profile ───────────────────────
      const role: 'admin' | 'teacher' | 'student' = firstLoginRole;
      const fullName: string =
        rosterEntry.full_name ||
        newSession.user.user_metadata?.full_name ||
        email;

      if (role === 'teacher') {
        const staff=await confirmStaffRole(userId,'teacher');
        if(!staff)return;
        setSuspended(false);setRosterRejected(false);setProfile(staff);clearStaffBilling();return;
      }
      if (role !== 'student') {
        console.log('[Auth] Step 4: Claiming/promoting pre-provisioned roster profile for role:', role);
        const { data: claimedProfile, error: claimError } = await (supabase as any)
          .rpc('claim_my_roster_profile');

        if (claimError) {
          console.error('[Auth] ❌ claim_my_roster_profile RPC FAILED:', claimError.message, claimError);
          setAuthError('Failed to link institutional account. Please contact support.');
          toast.error('Failed to claim pre-provisioned roster profile.');
          setRosterRejected(true);
          await supabase.auth.signOut();
          setSession(null);
          setUser(null);
          setProfile(null);
          return;
        }

        console.log('[Auth] ✅ Profile claimed/promoted successfully via RPC:', JSON.stringify(claimedProfile));
        toast.success(`Account claimed successfully as ${role}!`);
      } else {
        console.log('[Auth] Step 4: Creating new student profile — name:', fullName);

        // For students: onboarding_complete = false (they must pick grade/board/stream)
        const profilePayload: Record<string, unknown> = {
          id: userId,
          role,
          full_name: fullName,
          avatar_url: newSession.user.user_metadata?.avatar_url ?? null,
          phone: null,
          onboarding_complete: false,
        };

        const { error: insertError } = await (supabase as any)
          .from('profiles')
          .insert(profilePayload);

        if (insertError) {
          // If it's a duplicate key error, the DB trigger already created the profile.
          // Try to fetch it instead of giving up.
          if (insertError.code === '23505' || insertError.message?.includes('duplicate')) {
            console.warn('[Auth] ⚠️ Profile INSERT duplicate — DB trigger already created it. Fetching...');
            const retried = await fetchProfile(userId);
            if (retried) {
              setProfile(retried);
              // Still link roster below
            } else {
              console.error('[Auth] ❌ Could not fetch profile after duplicate error');
              setAuthError('Error loading created profile. Please sign in again.');
              setRosterRejected(true);
              await supabase.auth.signOut();
              setSession(null);
              setUser(null);
              setProfile(null);
              return;
            }
          } else {
            console.error('[Auth] ❌ Profile INSERT FAILED:', insertError.message, insertError);
            setAuthError('Failed to create your profile. Please contact support.');
            setRosterRejected(true);
            await supabase.auth.signOut();
            setSession(null);
            setUser(null);
            setProfile(null);
            return;
          }
        } else {
          console.log('[Auth] ✅ Student profile created successfully');
        }

        // ── Step 5: Link auth uid → roster entry ────────────────────────────
        console.log('[Auth] Step 5: Linking profile_id to roster entry');
        const { error: rosterLinkError } = await (supabase as any)
          .from('roster')
          .update({ profile_id: userId })
          .eq('email', email);

        if (rosterLinkError) {
          console.warn('[Auth] ⚠️ Roster link update failed (non-fatal):', rosterLinkError.message);
        } else {
          console.log('[Auth] ✅ Roster entry linked');
        }
      }

      // ── Step 6: Fetch the final profile ─────────────────────────────────
      console.log('[Auth] Step 6: Fetching final profile...');
      let finalProfile = await fetchProfile(userId);
      if (finalProfile) {
        const finalRole = normalizeRole(finalProfile.role) || role;
        if (role === 'admin' && finalRole === 'student') {
          const staff = await confirmStaffRole(userId, role);
          if (!staff) return;
          finalProfile = staff;
        } else {
          finalProfile = { ...finalProfile, role: finalRole };
        }
        setProfile(finalProfile);
        setRegistrationAllowed(normalizeRole(finalProfile.role) === 'student');
        if (normalizeRole(finalProfile.role) === 'student') {
          const { data: feeData, error: feeReadError } = await (supabase as any)
            .from('fee_statuses')
            .select('status')
            .eq('student_id', userId)
            .maybeSingle();
          setFeeStatus(feeReadError ? null : (feeData?.status ?? 'unpaid'));
        } else {
          setFeeStatus('paid');
        }
      } else {
        setProfile(null);
      }
      console.log('[Auth] ✅ provisionProfile complete — profile:', JSON.stringify(finalProfile));

    } catch (err) {
      console.error('[Auth] Profile verification failed:',err);
      setRegistrationAllowed(false);setProfile(null);setFeeStatus(null);setRosterRejected(true);
      setAuthError('Could not verify your institutional account. Please retry or contact administration.');
    } finally {
      processingRef.current.delete(userId);
      setLoading(false);
    }
  };

  // ── Subscribe to auth state ───────────────────────────────────────────────
  useEffect(() => {
    let mounted = true;

    // Safety fallback: ensure loading never hangs indefinitely if network is slow/unreachable
    const safetyTimer = setTimeout(() => {
      if (mounted) {
        setLoading(false);
      }
    }, 2000);

    // Check for an existing session on mount (e.g. after OAuth redirect)
    supabase.auth.getSession().then(({ data: { session: existing } }) => {
      if (!mounted) return;
      setSession(existing);
      setUser(existing?.user ?? null);
      if (existing?.user) {
        provisionProfile(existing);
      } else {
        setLoading(false);
      }
    }).catch((err) => {
      console.warn('[Auth] getSession error:', err);
      if (mounted) setLoading(false);
    }).finally(() => {
      clearTimeout(safetyTimer);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      console.log('[Auth] onAuthStateChange:', event);
      setSession(session);
      setUser(session?.user ?? null);

      if (event === 'SIGNED_IN' && session) {
        const currentProfile = profileRef.current;
        if (currentProfile && currentProfile.id === session.user.id) {
          console.log('[Auth] Redundant SIGNED_IN for already provisioned user:', session.user.email, '— skipping re-provision');
        } else {
          provisionProfile(session);
        }
      } else if (event === 'SIGNED_OUT') {
        setProfile(null);
        setFeeStatus(null);
        setSuspended(false);
        setIsBillingSuspended(false);
        profileRef.current = null;
        cachedProfileRef.current = null;
        processingRef.current.clear();
        clearClientAuthCaches();
        // NOTE: do NOT reset rosterRejected here.
        // provisionProfile sets rosterRejected=true THEN calls auth.signOut(),
        // which fires this SIGNED_OUT event. Clearing it here would wipe the
        // rejection and show the landing page instead of /unregistered.
        // rosterRejected is only reset in: signOut() and signInWithGoogle().
        setLoading(false);
      } else if (event === 'TOKEN_REFRESHED' && session) {
        // Token refresh — don't re-provision, just update session
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function confirmStaffRole(id: string, expected: 'teacher' | 'admin'): Promise<Profile | null> {
    try {
      let staff: Profile | null;
      if(expected==='teacher'){
        const {data,error}=await (supabase as any).rpc('claim_prepared_teacher_account');
        if(error || !staffClaimConfirmed(data,id)) throw new Error('Teacher account needs administrator confirmation.');
        staff=await fetchProfile(id);
      }else{
        staff=await fetchProfile(id);
        if(normalizeRole(staff?.role)!==expected){
          const {error}=await (supabase as any).rpc('claim_my_roster_profile');
          if(error)throw error;
          staff=await fetchProfile(id);
        }
      }
      if(staff?.id===id&&normalizeRole(staff.role)===expected){
        setRegistrationAllowed(false);clearStaffBilling();setAuthError(null);
        return {...staff,role:expected};
      }
    }catch(err){console.warn('[Auth] Staff verification not confirmed:',err);}
    cachedProfileRef.current=null;
    setRegistrationAllowed(false);setProfile(null);setFeeStatus(null);
    setIsBillingSuspended(false);setRosterRejected(true);
    const message='Staff access is not verified yet. Ask the administrator to confirm your teacher account. Do not register as a student.';
    setAuthError(message);toast.error(message);return null;
  }

  // ── refreshProfile ────────────────────────────────────────────────────────
  const refreshProfile = async () => {
    const {data,error}=await supabase.auth.getSession();
    if(error||!data.session?.user){
      setRegistrationAllowed(false);setProfile(null);setFeeStatus(null);
      setAuthError('Unable to verify your session. Please sign in again.');return;
    }
    await provisionProfile(data.session);
  };

  // ── signInWithGoogle ──────────────────────────────────────────────────────
  const signInWithGoogle = async (): Promise<void> => {
    setRegistrationAllowed(false);
    setRosterRejected(false);
    setSuspended(false);
    setIsBillingSuspended(false);
    setFeeStatus(null);
    setProfile(null);
    profileRef.current = null;
    cachedProfileRef.current = null;
    clearClientAuthCaches();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
        queryParams: {
          prompt: 'select_account',
        },
      },
    });

    if (error) {
      console.error('[Auth] Google OAuth error:', error.message);
      setAuthError('Google sign-in failed. Please try again.');
      throw error;
    }
  };

  // ── signInWithEmail ───────────────────────────────────────────────────────
  const signInWithEmail = async (email: string, password: string) => {
    setRegistrationAllowed(false);
    setRosterRejected(false);
    setSuspended(false);
    setIsBillingSuspended(false);
    setFeeStatus(null);
    setProfile(null);
    setAuthError(null);
    profileRef.current = null;
    cachedProfileRef.current = null;
    clearClientAuthCaches();
    const normalizedEmail = email.trim().toLowerCase();
    return await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    });
  };

  // ── signUpWithEmail ───────────────────────────────────────────────────────
  const signUpWithEmail = async (email: string, password: string, fullName: string) => {
    setRegistrationAllowed(false);
    setRosterRejected(false);
    setSuspended(false);
    setAuthError(null);
    const normalizedEmail = email.trim().toLowerCase();

    const { data, error } = await supabase.auth.signUp({
      email: normalizedEmail,
      password,
      options: {
        data: {
          full_name: fullName.trim(),
        },
        emailRedirectTo: `${window.location.origin}/auth/confirm`,
      },
    });

    if (error) {
      return { data, error, isExistingUser: false };
    }

    // Detect existing user: Supabase returns a fake success with empty identities array when confirm email is enabled
    const isExistingUser = Boolean(data?.user && data.user.identities?.length === 0);

    if (data?.session && data.user?.id && !isExistingUser) {
      try {
        const { data: existingProf } = await supabase
          .from('profiles')
          .select('id')
          .eq('id', data.user.id)
          .maybeSingle();

        if (!existingProf) {
          const { data: rosterRow, error: signUpRosterError } = await (supabase as any)
            .from('roster')
            .select('role')
            .eq('email', normalizedEmail)
            .maybeSingle();
          if(signUpRosterError) throw signUpRosterError;
          const initialRole = normalizeRole(rosterRow?.role) || 'student';
          if(initialRole !== 'student') return {data,error:null,isExistingUser:false};
          await (supabase as any).from('profiles').insert({
            id: data.user.id,
            role: initialRole,
            full_name: fullName.trim(),
            phone: null,
            onboarding_complete: initialRole !== 'student',
          });
        }
      } catch (profErr) {
        console.warn('[signUpWithEmail] Profile check/insert notice:', profErr);
      }
    }

    return { data, error: null, isExistingUser };
  };

  // ── resetPasswordForEmail ─────────────────────────────────────────────────
  const resetPasswordForEmail = async (email: string) => {
    const normalizedEmail = email.trim().toLowerCase();
    const redirectTo = `${window.location.origin}/reset-password`;
    return supabase.auth.resetPasswordForEmail(normalizedEmail, { redirectTo });
  };

  const resendVerificationEmail = async (email: string) => {
    return supabase.auth.resend({
      type: 'signup',
      email: email.trim().toLowerCase(),
      options: { emailRedirectTo: `${window.location.origin}/auth/confirm` },
    });
  };

  // ── updatePassword ────────────────────────────────────────────────────────
  const updatePassword = async (password: string) => {
    return await supabase.auth.updateUser({ password });
  };

  // ── signOut ───────────────────────────────────────────────────────────────
  const signOut = async () => {
    setRegistrationAllowed(false);
    setRosterRejected(false);
    setSuspended(false);
    setIsBillingSuspended(false);
    setAuthError(null);
    setFeeStatus(null);
    setProfile(null);
    setUser(null);
    setSession(null);
    profileRef.current = null;
    cachedProfileRef.current = null;
    processingRef.current.clear();
    try {
      await supabase.auth.signOut();
    } finally {
      clearClientAuthCaches();
    }
  };

  // Recover missed changes when a student returns to an open checkout tab.
  useEffect(() => {
    if (!user?.id || (profile?.role !== 'student' && !isBillingSuspended)) return;
    const onFocus = () => {
      if (window.location.pathname === '/student/checkout' || isBillingSuspended) void refreshProfile();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [user?.id, user?.email, profile?.role, isBillingSuspended]);

  useRealtimeTable({
    table: 'profiles',
    filter: user?.id ? 'id=eq.' + user.id : undefined,
    onUpdate: (payload) => {
      const row = payload.new as { id?: string; role?: string };
      if (user?.id && row.id === user.id && normalizeRole(row.role) !== normalizeRole(profileRef.current?.role)) {
        void refreshProfile();
      }
    },
  });

  // ── Realtime global roster watch for suspensions AND deletions ──────────────
  useRealtimeTable({
    table: 'roster',
    filter: user?.email ? `email=eq.${user.email}` : undefined,
    onUpdate: (payload) => {
      const newRoster = payload.new as any;
      const newRole = normalizeRole(newRoster?.role);
      const currentRole = normalizeRole(profileRef.current?.role);
      if (newRoster.suspended) {
        console.warn('[Auth] Realtime: user suspended by admin.');
        setSuspended(true);
        setRosterRejected(true);
        setProfile(null);
        setFeeStatus(null);
      } else if (newRoster.fee_suspended && (newRole === 'student' || (!newRole && currentRole === 'student'))) {
        console.warn('[Auth] Realtime: student fee suspended by admin.');
        setIsBillingSuspended(true);
        setRosterRejected(true);
        cachedProfileRef.current = profileRef.current;
        setProfile(null);
        setFeeStatus(null);
      } else {
        console.log('[Auth] Realtime: roster updated by admin.');
        setSuspended(false);
        setIsBillingSuspended(false);
        setRosterRejected(false);
        refreshProfile();
      }
    },
    onDelete: (_payload) => {
      // Admin has deleted this user's roster entry — eject them immediately.
      console.warn('[Auth] Realtime: roster row deleted by admin. Signing out immediately.');
      setSuspended(false);
      setIsBillingSuspended(false);
      setRosterRejected(true);
      setProfile(null);
      setFeeStatus(null);
      clearClientAuthCaches();
      supabase.auth.signOut();
    }
  });

  // ── Realtime fee_statuses watch — admin approval pushes to student live ──────
  useRealtimeTable({
    table: 'fee_statuses',
    filter: user?.id ? `student_id=eq.${user.id}` : undefined,
    onUpdate: (payload) => {
      if (normalizeRole(profileRef.current?.role) !== 'student') return;
      const newStatus = (payload.new as any)?.status as 'unpaid' | 'pending' | 'paid' | undefined;
      if (!newStatus) return;
      console.log('[Auth] Realtime: fee_statuses updated →', newStatus);
      setFeeStatus(newStatus);
      // If just approved (paid), unblock any billing suspension and refresh profile
      if (newStatus === 'paid') {
        setIsBillingSuspended(false);
        setRosterRejected(false);
        refreshProfile();
      }
    }
  });

  return (
    <AuthContext.Provider value={{
      session,
      user,
      profile,
      loading,
      rosterRejected,
      suspended,
      isBillingSuspended,
      needsOnboarding,
      registrationAllowed,
      feeStatus,
      authError,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      resetPasswordForEmail,
      resendVerificationEmail,
      updatePassword,
      signOut,
      refreshProfile,
      proceedToPaymentCheckout
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextValue => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within <AuthProvider>');
  return ctx;
};
