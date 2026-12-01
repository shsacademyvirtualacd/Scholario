import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';

export const PortalPolicyFooter: React.FC = () => {
  return (
    <footer className="border-t border-neutral-200/80 dark:border-neutral-800/80 bg-white/70 dark:bg-[#0B0F1A]/80 px-4 sm:px-6 lg:px-8 py-3 text-[11px] text-neutral-500 dark:text-neutral-400">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <div className="inline-flex items-center gap-1.5 font-semibold text-neutral-600 dark:text-neutral-300">
          <ShieldCheck size={13} className="text-[#D4A017] dark:text-[#F2C230] shrink-0" />
          <span>SHS Virtual Academy Policies</span>
        </div>

        <nav aria-label="Portal policies" className="flex flex-wrap items-center gap-x-3.5 gap-y-1 font-medium">
          <Link to="/dashboard/policies" className="hover:text-[#8A6A00] dark:hover:text-[#F2C230] transition-colors font-semibold">
            All Policies
          </Link>
          <Link to="/dashboard/policies/privacy" className="hover:text-[#8A6A00] dark:hover:text-[#F2C230] transition-colors">
            Privacy
          </Link>
          <Link to="/dashboard/policies/terms" className="hover:text-[#8A6A00] dark:hover:text-[#F2C230] transition-colors">
            Terms
          </Link>
          <Link to="/dashboard/policies/fees" className="hover:text-[#8A6A00] dark:hover:text-[#F2C230] transition-colors">
            Fee Policy
          </Link>
          <Link to="/dashboard/policies/refund" className="hover:text-[#8A6A00] dark:hover:text-[#F2C230] transition-colors">
            Refunds
          </Link>
          <Link to="/dashboard/policies/conduct" className="hover:text-[#8A6A00] dark:hover:text-[#F2C230] transition-colors">
            Code of Conduct
          </Link>
          <Link to="/dashboard/policies/grievance" className="hover:text-[#8A6A00] dark:hover:text-[#F2C230] transition-colors">
            Complaints &amp; Support
          </Link>
        </nav>
      </div>
    </footer>
  );
};

export default PortalPolicyFooter;
