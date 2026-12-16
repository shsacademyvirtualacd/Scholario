import { handleStudentSections } from './student-sections';
import type { IntakeEnv } from '../scholarship-intake';

export function onRequest({ request, env }: { request: Request; env: IntakeEnv }) {
  return handleStudentSections(request, env);
}
