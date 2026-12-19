export const studentSections = {
  tests: { label: 'Testing Center', path: '/student/tests' },
  notes: { label: 'Class notes', path: '/student/notes' },
} as const;

export type StudentSection = keyof typeof studentSections;

export function isStudentSection(value: unknown): value is StudentSection {
  return value === 'tests' || value === 'notes';
}

const accountPaths = [
  '/student/checkout',
  '/student/store',
  '/student/scholarship-test',
  '/student/scholarship',
  '/dashboard/policies',
  '/policies',
  '/comments',
  '/student/comments',
];

export function canOpenStudentPath(path: string, paid: boolean, grants: readonly StudentSection[]) {
  return paid || accountPaths.includes(path) || grants.some((section) => studentSections[section].path === path);
}

export function unpaidStudentHome(grants: readonly StudentSection[]) {
  return grants.includes('tests')
    ? '/student/tests?tab=timed'
    : grants.includes('notes')
      ? '/student/notes'
      : '/student/checkout';
}
