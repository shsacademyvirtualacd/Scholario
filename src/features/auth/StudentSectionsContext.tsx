import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { supabase } from '../../lib/supabase';
import { isStudentSection, type StudentSection } from '../../lib/studentSections';

type Access = { sections: StudentSection[]; checking: boolean; refresh: () => Promise<void> };
const Context = createContext<Access>({ sections: [], checking: false, refresh: async () => {} });
export const useStudentSections = () => useContext(Context);

export function StudentSectionsProvider({ children }: { children: ReactNode }) {
  const { profile, feeStatus } = useAuth();
  const id = profile?.role === 'student' && feeStatus !== 'paid' ? profile.id : null;
  const [snapshot, setSnapshot] = useState<{ id: string; sections: StudentSection[] }>();
  const refresh = useCallback(async () => {
    if (!id) return;
    try {
      const { data, error } = await (supabase as any).rpc('sch_my_extra_student_sections').abortSignal(AbortSignal.timeout(6000));
      setSnapshot({ id, sections: !error && Array.isArray(data) ? data.filter(isStudentSection) : [] });
    } catch {
      setSnapshot({ id, sections: [] });
    }
  }, [id]);
  useEffect(() => {
    if (!id) { setSnapshot(undefined); return; }
    const check = () => { if (document.visibilityState === 'visible') void refresh(); };
    void refresh();
    const timer = window.setInterval(check, 60_000);
    window.addEventListener('focus', check);
    return () => { clearInterval(timer); window.removeEventListener('focus', check); };
  }, [id, refresh]);

  return <Context.Provider value={{
    sections: id && snapshot?.id === id ? snapshot.sections : [],
    checking: !!id && snapshot?.id !== id,
    refresh,
  }}>{children}</Context.Provider>;
}
