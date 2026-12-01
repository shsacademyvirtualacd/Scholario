import React from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { PolicyLayout } from '../../components/policies/PolicyLayout';
import {
  ACADEMY_POLICIES,
  getPolicyById,
  type PolicyDefinition,
  type PolicyId,
} from '../../config/policies';
import { usePolicyContext } from '../../components/policies/PolicyShell';

interface PolicyDetailPageProps {
  policyId?: PolicyId;
}

function resolvePolicyBySlug(slug?: string): PolicyDefinition | undefined {
  if (!slug) return undefined;
  const clean = slug.trim().toLowerCase();
  return ACADEMY_POLICIES.find((p) => {
    if (p.id === clean) return true;
    if (p.path === `/${clean}` || p.path === `/policies/${clean}`) return true;
    return Boolean(
      p.aliases?.some((a) => a === `/${clean}` || a === `/policies/${clean}`)
    );
  });
}

export const PolicyDetailPage: React.FC<PolicyDetailPageProps> = ({ policyId }) => {
  const { slug } = useParams<{ slug?: string }>();
  const { policiesIndexPath } = usePolicyContext();

  const policy = policyId ? getPolicyById(policyId) : resolvePolicyBySlug(slug);

  if (!policy) {
    return <Navigate to={policiesIndexPath} replace />;
  }

  return <PolicyLayout policy={policy} />;
};

export default PolicyDetailPage;
