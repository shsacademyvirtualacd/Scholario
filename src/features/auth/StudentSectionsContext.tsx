import { createContext, useRef, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { supabase } from '../../lib/supabase';
import { isStudentSection, type StudentSection } from '../../lib/studentSections';

type Access = {
  sections: StudentSection[];
  checking: boolean;
  refresh: () => Promise<void>;
};

const Context = createContext<Access>({
  sections: [],
  checking: false,
  refresh: async () => {},
});

export const useStudentSections = () => useContext(Context);

export function StudentSectionsProvider({ children }: { children: ReactNode }) {
  const { profile, feeStatus } = useAuth();
  const id = profile?.role === 'student' ? profile.id : null;
  const [snapshot, setSnapshot] = useState<{
    id: string;
    sections: StudentSection[];
  }>();

  const [failureId, setFailureId] = useState<string | null>(null);
  const request = useRef(0);
  const refresh = useCallback(async () => {
    if (!id) return;
    const sequence = ++request.current;
    let sections: unknown = null;
    try {
      const { data, error } = await (supabase as any)
        .rpc('sch_my_extra_student_sections')
        .abortSignal(AbortSignal.timeout(6000));
      sections = error ? null : data;
    } catch {
      sections = null;
    }
    if (sequence !== request.current) return;
    if (!Array.isArray(sections)) {
      setFailureId(id);
      return;
    }
    setFailureId(null);
    setSnapshot({
      id,
      sections: Array.isArray(sections) ? sections.filter(isStudentSection) : [],
    });
  }, [id]);

  useEffect(() => {
    if (!id) {
      ++request.current;
      setFailureId(null);
      setSnapshot(undefined);
      return;
    }
    const check = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    void refresh();
    const timer = window.setInterval(check, 60_000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [id, refresh]);

  if (id && failureId === id && snapshot?.id !== id && feeStatus !== 'paid' &&
      /^\/student\/(tests|notes)\/?$/.test(window.location.pathname)) {
    return <main role="alert" className="p-6 text-center">
      <p>Could not verify class access. Your payment status has not changed.</p>
      <button type="button" onClick={() => void refresh()}>Retry access check</button>
      <a className="block" href="/student/checkout">Back to account</a>
    </main>;
  }
  return (
    <Context.Provider
      value={{
        sections: id && snapshot?.id === id ? snapshot.sections : [],
        checking: !!id && feeStatus !== 'paid' && snapshot?.id !== id,
        refresh,
      }}
    >
      {children}
    </Context.Provider>
  );
}
