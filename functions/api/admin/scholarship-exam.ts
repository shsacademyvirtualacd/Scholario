import { handleStudentSections } from './student-sections';
import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../env';

export function onRequest({ request, env }: EventContext<Env, string, unknown>) {
  return handleStudentSections(request, env);
}
