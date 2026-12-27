import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../features/auth/AuthContext';
import { recordPageContext, resolvePageContext } from '../../lib/pageContext';

export const PageContextTracker: React.FC = () => {
  const location = useLocation();
  const {profile,session}=useAuth();
  const owner=session?.user?.id;

  useEffect(() => {
    // Automatically capture and record page-aware context on route transition
    const context = resolvePageContext(location.pathname, location.search);
    if (owner && profile?.id === owner) recordPageContext(context, owner);
  }, [location.pathname, location.search, owner, profile?.id]);

  return null;
};
