import { useSyncExternalStore } from 'react';
import { clockSnapshot, subscribeClassClock } from '../lib/classClock';
import { getPKTNow } from '../lib/scheduleUtils';

export function useClassClock() {
  const clock = useSyncExternalStore(subscribeClassClock, clockSnapshot, clockSnapshot);
  return { ...clock, pktnow: getPKTNow(clock.nowMs) };
}
