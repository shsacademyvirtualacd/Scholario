import React from 'react';
import AdminShell from '../../components/admin/AdminShell';
import AssessmentCentre from '../../components/tests/AssessmentCentre';
import { useAuth } from '../../features/auth/AuthContext';

export const AdminTestsPage: React.FC = () => {
  const { profile } = useAuth();
  return <AdminShell>
    {profile?.id && <AssessmentCentre key={profile.id} role="admin" />}
  </AdminShell>;
};

export default AdminTestsPage;
