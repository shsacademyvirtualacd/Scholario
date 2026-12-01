/**
 * Shared Registration Survey Configuration — Single Source of Truth
 *
 * Edit option lists here to automatically update:
 * - Student registration portal (V2 & V1 fallback)
 * - Admin student detail preview
 * - Admin student list filter & source count summary
 */

export interface SurveyOption {
  value: string;
  label: string;
}

export const REFERRAL_SOURCE_OPTIONS: readonly SurveyOption[] = [
  { value: 'instagram', label: 'Instagram' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'whatsapp_friend', label: 'WhatsApp / Friend or Family' },
  { value: 'teacher_school', label: 'Teacher / School' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'google_search', label: 'Google Search' },
  { value: 'poster_banner', label: 'Poster / Banner / Pamphlet' },
  { value: 'another_student', label: 'Another student' },
  { value: 'other', label: 'Other' },
] as const;

export const JOINING_GOAL_OPTIONS: readonly SurveyOption[] = [
  { value: 'board_exam_prep', label: 'Board exam preparation' },
  { value: 'improve_grades', label: 'Improve my grades' },
  { value: 'live_classes', label: 'Live classes with teachers' },
  { value: 'entry_test_prep', label: 'MDCAT / ECAT / entry test prep' },
  { value: 'notes_recorded_lectures', label: 'Notes & recorded lectures' },
  { value: 'practice_weekly_tests', label: 'Practice tests & weekly tests' },
  { value: 'doubt_solving', label: 'Doubt solving with teachers' },
  { value: 'other', label: 'Other' },
] as const;

export const SURVEY_OTHER_VALUE = 'other';
export const SURVEY_OTHER_MAX_LENGTH = 200;

const referralLabelMap = new Map<string, string>(
  REFERRAL_SOURCE_OPTIONS.map((opt) => [opt.value, opt.label])
);

const joiningGoalLabelMap = new Map<string, string>(
  JOINING_GOAL_OPTIONS.map((opt) => [opt.value, opt.label])
);

/** Resolve a stored referral_source key into its human-readable label. */
export function getReferralSourceLabel(value?: string | null): string {
  if (!value) return 'Not specified';
  return referralLabelMap.get(value) || value;
}

/** Format referral_source + optional free-text for display in admin & review cards. */
export function formatReferralSourceDisplay(
  value?: string | null,
  otherText?: string | null
): string | null {
  if (!value) return null;
  const label = getReferralSourceLabel(value);
  const trimmedOther = (otherText || '').trim();
  if (value === SURVEY_OTHER_VALUE && trimmedOther) {
    return `${label}: ${trimmedOther}`;
  }
  return label;
}

/** Resolve a single stored joining_goals key into its human-readable label. */
export function getJoiningGoalLabel(value: string): string {
  return joiningGoalLabelMap.get(value) || value;
}

/** Format joining_goals array + optional free-text into human-readable display labels. */
export function formatJoiningGoalsDisplay(
  goals?: string[] | null,
  otherText?: string | null
): string[] {
  if (!Array.isArray(goals) || goals.length === 0) return [];
  const trimmedOther = (otherText || '').trim();
  return goals
    .filter((g) => typeof g === 'string' && g.trim().length > 0)
    .map((g) => {
      const label = getJoiningGoalLabel(g);
      if (g === SURVEY_OTHER_VALUE && trimmedOther) {
        return `${label}: ${trimmedOther}`;
      }
      return label;
    });
}
