import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { supabase } from '../../lib/supabase';
import { isStudentSection, type StudentSection } from '../../lib/studentSections';

export type ExamApplication = {
  status: 'ineligible' | 'unassigned' | 'closed' | 'not_applied' | 'pending' | 'approved' | 'declined' | 'changed';
  canApply: boolean;
  grade?: string;
  stream?: string;
  closes?: string;
  submittedAt?: string;
  note?: string;
};

type Access = {
  sections: StudentSection[];
  checking: boolean;
  application: ExamApplication | null | undefined;
  refresh: () => Promise<void>;
};

const Context = createContext<Access>({
  sections: [],
  checking: false,
  application: undefined,
  refresh: async () => {},
});

export const useStudentSections = () => useContext(Context);

export function StudentSectionsProvider({ children }: { children: ReactNode }) {
  const { profile, feeStatus } = useAuth();
  const id = profile?.role === 'student' ? profile.id : null;
  const [snapshot, setSnapshot] = useState<{
    id: string;
    sections: StudentSection[];
    application: ExamApplication | null;
  }>();

  const refresh = useCallback(async () => {
    if (!id) return;
    const read = async (name: string) => {
      try {
        const { data, error } = await (supabase as any).rpc(name).abortSignal(AbortSignal.timeout(6000));
        return error ? null : data;
      } catch {
        return null;
      }
    };
    const [sections, application] = await Promise.all([
      read('sch_my_extra_student_sections'),
      read('sch_exam_application'),
    ]);
    setSnapshot((previous) => ({
      id,
      sections: Array.isArray(sections) ? sections.filter(isStudentSection) : [],
      // A failed refresh must not unmount an already-running approved exam.
      application: application || (previous?.id === id ? previous.application : null),
    }));
  }, [id]);

  useEffect(() => {
    if (!id) {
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

  return (
    <Context.Provider
      value={{
        sections: id && snapshot?.id === id ? snapshot.sections : [],
        checking: !!id && feeStatus !== 'paid' && snapshot?.id !== id,
        application: id && snapshot?.id === id ? snapshot.application : undefined,
        refresh,
      }}
    >
      {children}
    </Context.Provider>
  );
}
