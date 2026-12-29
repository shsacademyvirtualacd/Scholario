/** Pure wall-clock state for a running focus/break timer. A late callback can
 * move through more than one phase without counting callback executions. */
export type FocusMode = 'focus' | 'break';
export const FOCUS_MS = 25 * 60_000;
export const BREAK_MS = 5 * 60_000;
const duration = (mode: FocusMode) => mode === 'focus' ? FOCUS_MS : BREAK_MS;
const other = (mode: FocusMode): FocusMode => mode === 'focus' ? 'break' : 'focus';
export type FocusTimerState = { mode: FocusMode; remainingMs: number; deadline: number | null; sessions: number };
export const initialFocusTimer = (): FocusTimerState => ({mode:'focus',remainingMs:FOCUS_MS,deadline:null,sessions:0});
export function advanceFocusTimer(state: FocusTimerState, now: number): FocusTimerState {
  if (state.deadline === null || !Number.isFinite(now)) return state;
  if (now < state.deadline) {
    // A backwards device-clock adjustment must not add time to the timer.
    const remainingMs = Math.min(state.remainingMs, state.deadline - now);
    return remainingMs === state.remainingMs && state.deadline === now + remainingMs
      ? state : {...state,remainingMs,deadline:now+remainingMs};
  }
  let mode=other(state.mode), start=state.deadline;
  let sessions=state.sessions+(state.mode==='focus'?1:0);
  const cycles=Math.floor((now-start)/(FOCUS_MS+BREAK_MS));
  sessions+=cycles; start+=cycles*(FOCUS_MS+BREAK_MS);
  if (now>=start+duration(mode)) {
    if (mode==='focus') sessions++;
    start+=duration(mode); mode=other(mode);
  }
  const deadline=start+duration(mode);
  return {mode,deadline,remainingMs:deadline-now,sessions};
}
export function toggleFocusTimer(state: FocusTimerState, now: number): FocusTimerState {
  const current=advanceFocusTimer(state,now);
  return current.deadline===null?{...current,deadline:now+current.remainingMs}:{...current,deadline:null};
}
export function selectFocusMode(state: FocusTimerState, mode: FocusMode, now: number): FocusTimerState {
  const current=advanceFocusTimer(state,now);
  return {mode,remainingMs:duration(mode),deadline:null,sessions:current.sessions};
}
export function resetFocusTimer(state: FocusTimerState, now: number): FocusTimerState {
  const current=advanceFocusTimer(state,now);
  return selectFocusMode(current,current.mode,now);
}
