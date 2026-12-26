import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Toaster } from 'sonner';
import { CheckCircle2, AlertCircle, Info, AlertTriangle, LoaderCircle } from 'lucide-react';
import './portalToaster.css';

export default function PortalToaster() {
  const { pathname } = useLocation();
  const internal = /^\/(admin|teacher|student)(\/|$)/.test(pathname) && !pathname.startsWith('/student/onboarding');
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 768px)');
    const update = () => setWide(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  if (!internal) return <Toaster position="top-right" richColors closeButton />;
  return <Toaster
    className="sch-portal-toaster"
    position={wide ? 'bottom-right' : 'bottom-center'}
    theme="light"
    richColors={false}
    closeButton={false}
    visibleToasts={1}
    expand={false}
    duration={4600}
    offset={{ bottom: 24, right: 24 }}
    mobileOffset={{ bottom: 'calc(88px + env(safe-area-inset-bottom, 0px))', left: 12, right: 12 }}
    swipeDirections={['bottom','left','right']}
    icons={{
      success: <CheckCircle2 size={21} strokeWidth={2}/>,
      error: <AlertCircle size={21} strokeWidth={2}/>,
      info: <Info size={21} strokeWidth={2}/>,
      warning: <AlertTriangle size={21} strokeWidth={2}/>,
      loading: <LoaderCircle size={21} className="animate-spin"/>
    }}
  />;
}
