import { useCallback, useEffect, useRef, useState } from 'react';
import { getSessionLink } from '../lib/db';
import { sessionDetails } from '../lib/classLinks';
import { useRealtimeTable } from './useRealtimeTable';
import type { ClassSlot, ClassSessionLink } from '../types';

export function useClassMeeting(slot: ClassSlot, date: string) {
  const key = [slot.id, date, slot.offering_id].join('/');
  const [result, setResult] = useState<{key: string; row: ClassSessionLink | null}>();
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++request.current;
    try {
      const row = await getSessionLink(slot.id, date, slot.offering_id);
      if (n === request.current) setResult({key, row});
    } catch {
      if (n === request.current) {
        // Keep a successful result for this occurrence, or use the slot's own link.
        setResult(previous => previous?.key === key ? previous : {key, row: null});
      }
    }
  }, [key, slot.id, date, slot.offering_id]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 15000);
    return () => { ++request.current; clearInterval(timer); };
  }, [refresh]);
  useRealtimeTable({table:'class_session_links', debounceMs:300, onAny:refresh});
  if (result?.key !== key || slot.is_cancelled) return {link:'',teacher:null};
  return sessionDetails(slot, date, result.row);
}
