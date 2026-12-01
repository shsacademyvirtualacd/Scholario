import React from 'react';
import { PolicyLayout } from '../../components/policies/PolicyLayout';
import { getPolicyById, type PolicyId } from '../../config/policies';

interface PolicyDetailPageProps {
  policyId: PolicyId;
}

export const PolicyDetailPage: React.FC<PolicyDetailPageProps> = ({ policyId }) => {
  const policy = getPolicyById(policyId);
  return <PolicyLayout policy={policy} />;
};

export default PolicyDetailPage;
