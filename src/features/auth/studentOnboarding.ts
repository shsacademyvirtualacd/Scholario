import type { Profile } from '../../types';

type OnboardingProfile = Pick<Profile, 'role' | 'onboarding_complete' | 'class_id' | 'stream'>;

export function studentNeedsOnboarding(profile: OnboardingProfile | null): boolean {
  if (profile?.role !== 'student') return false;
  // Admin-assigned classes can be valid without a stream. A class assignment
  // alone still does not substitute for the student's one-time setup.
  return profile.onboarding_complete !== true || !(
    profile.class_id || profile.stream?.trim()
  );
}
