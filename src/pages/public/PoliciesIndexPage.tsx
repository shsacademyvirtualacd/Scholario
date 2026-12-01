import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  LayoutDashboard,
  Mail,
  MessageCircle,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  ACADEMY_POLICIES,
  CURRENT_POLICY_VERSION,
  POLICIES_LAST_UPDATED,
  POLICY_CATEGORIES,
  POLICY_CONTACTS,
  type PolicyCategory,
} from '../../config/policies';
import { renderPolicyIcon } from '../../components/policies/PolicyLayout';
import { PolicyShell, usePolicyContext } from '../../components/policies/PolicyShell';

export const PoliciesIndexPage: React.FC = () => {
  const navigate = useNavigate();
  const { isLoggedIn, dashboardHomePath, getPolicyHref, acceptedDateLabel } = usePolicyContext();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'All' | PolicyCategory>('All');

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handlePublicBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/');
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredPolicies = useMemo(() => {
    return ACADEMY_POLICIES.filter((policy) => {
      if (selectedCategory !== 'All' && policy.category !== selectedCategory) {
        return false;
      }
      if (!normalizedQuery) return true;

      const haystack = [
        policy.title,
        policy.shortTitle,
        policy.category,
        policy.summary,
        ...policy.highlights,
        ...policy.sections.map((s) => s.heading),
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(normalizedQuery);
    });
  }, [selectedCategory, normalizedQuery]);

  const visibleCategories = useMemo(() => {
    return POLICY_CATEGORIES.filter((cat) =>
      filteredPolicies.some((policy) => policy.category === cat)
    );
  }, [filteredPolicies]);

  return (
    <PolicyShell>
      {/* Top Action Row: Back to Dashboard (logged-in) or Back (public) + Accepted Badge */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 mb-5 sm:mb-7">
        {isLoggedIn ? (
          <Link
            to={dashboardHomePath}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[var(--policy-surface)] hover:bg-[var(--policy-surface-hover)] border border-[var(--policy-border)] hover:border-[var(--policy-accent-border)] text-xs sm:text-sm font-bold text-[var(--policy-text-primary)] transition-colors shadow-2xs"
          >
            <LayoutDashboard size={15} className="text-[var(--policy-accent)]" />
            <span>Back to Dashboard</span>
          </Link>
        ) : (
          <button
            type="button"
            onClick={handlePublicBack}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[var(--policy-surface)] hover:bg-[var(--policy-surface-hover)] border border-[var(--policy-border)] hover:border-[var(--policy-accent-border)] text-xs sm:text-sm font-bold text-[var(--policy-text-primary)] transition-colors cursor-pointer shadow-2xs"
          >
            <ArrowLeft size={15} className="text-[var(--policy-accent)]" />
            <span>Back</span>
          </button>
        )}

        {acceptedDateLabel && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs font-bold">
            <ShieldCheck size={14} className="shrink-0" />
            <span>Accepted on {acceptedDateLabel}</span>
          </span>
        )}
      </div>

      {/* Compact Header Card */}
      <header
        className="rounded-2xl sm:rounded-3xl border border-[var(--policy-border-gold)] p-5 sm:p-7 lg:p-8 shadow-sm dark:shadow-[0_18px_45px_rgba(0,0,0,0.4)] mb-6 sm:mb-8 transition-colors"
        style={{
          background:
            'linear-gradient(135deg, var(--policy-hero-from) 0%, var(--policy-hero-to) 100%)',
        }}
      >
        <div className="flex flex-col sm:flex-row sm:items-start gap-4">
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-[var(--policy-accent-bg)] border border-[var(--policy-accent-border)] text-[var(--policy-accent)] flex items-center justify-center shrink-0">
            <ShieldCheck size={26} />
          </div>
          <div className="space-y-2.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider">
              <span className="px-2.5 py-1 rounded-md bg-[var(--policy-accent-bg)] text-[var(--policy-accent)] border border-[var(--policy-accent-border)]">
                SHS Virtual Academy · Scholario
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--policy-text-muted)]">
                <Calendar size={12} className="text-[var(--policy-accent)]" />
                Last updated: {POLICIES_LAST_UPDATED}
              </span>
              <span className="text-[var(--policy-text-muted)]" aria-hidden="true">
                ·
              </span>
              <span className="text-[var(--policy-text-muted)]">
                Version {CURRENT_POLICY_VERSION}
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-[var(--policy-text-primary)]">
              Academy Policies &amp; Guidelines
            </h1>
            <p className="text-sm sm:text-[15px] text-[var(--policy-text-secondary)] leading-relaxed max-w-3xl">
              Everything students, parents, and teachers need to know about privacy, tuition fees, refunds, live classes, attendance, fair use, AI safety, and support at SHS Virtual Academy.
            </p>
          </div>
        </div>
      </header>

      {/* Search Box + Category Filter Chips Row */}
      <div className="space-y-3 mb-7 sm:mb-8">
        <div className="relative">
          <Search
            size={16}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--policy-text-muted)]"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search policies (e.g. refund, fees, recording, attendance, privacy)..."
            aria-label="Search academy policies"
            className="w-full h-11 pl-10 pr-10 rounded-xl bg-[var(--policy-surface)] border border-[var(--policy-border)] focus:border-[#D4A017] dark:focus:border-[#F2C230] focus:outline-none focus:ring-2 focus:ring-[#F2C230]/25 text-sm text-[var(--policy-text-primary)] placeholder:text-[var(--policy-text-muted)] transition-colors shadow-2xs"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear policy search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-[var(--policy-text-muted)] hover:text-[var(--policy-text-primary)] hover:bg-[var(--policy-surface-subtle)] transition-colors cursor-pointer"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* Category Filter Chips (horizontally scrollable on mobile) */}
        <div
          role="tablist"
          aria-label="Filter policies by category"
          className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1 hide-scrollbar"
        >
          {(['All', ...POLICY_CATEGORIES] as const).map((category) => {
            const isActive = selectedCategory === category;
            const count =
              category === 'All'
                ? ACADEMY_POLICIES.length
                : ACADEMY_POLICIES.filter((p) => p.category === category).length;

            return (
              <button
                key={category}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setSelectedCategory(category)}
                className={`shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  isActive
                    ? 'bg-[#F2C230] text-[#111111] border-[#D4A017] shadow-2xs'
                    : 'bg-[var(--policy-surface)] text-[var(--policy-text-secondary)] border-[var(--policy-border)] hover:border-[var(--policy-accent-border)] hover:text-[var(--policy-text-primary)]'
                }`}
              >
                <span>{category}</span>
                <span
                  className={`ml-1.5 text-[11px] ${
                    isActive ? 'text-[#111111]/75' : 'text-[var(--policy-text-muted)]'
                  }`}
                >
                  ({count})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Categorized Policy Cards */}
      {visibleCategories.length === 0 ? (
        <div className="rounded-2xl bg-[var(--policy-surface)] border border-[var(--policy-border)] p-8 text-center space-y-3">
          <p className="text-base font-extrabold text-[var(--policy-text-primary)]">
            No matching policies found
          </p>
          <p className="text-xs sm:text-sm text-[var(--policy-text-secondary)]">
            Try a different keyword or reset the category filter to view all {ACADEMY_POLICIES.length} academy policies.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSelectedCategory('All');
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F2C230] hover:bg-[#E5B520] text-[#111111] text-xs font-extrabold transition-colors cursor-pointer"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          {visibleCategories.map((category) => {
            const items = filteredPolicies.filter((p) => p.category === category);
            return (
              <section key={category} className="space-y-3.5">
                <div className="flex items-center justify-between border-b border-[var(--policy-border)] pb-2">
                  <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[var(--policy-accent)]">
                    {category}
                  </h2>
                  <span className="text-xs font-semibold text-[var(--policy-text-muted)]">
                    {items.length} {items.length === 1 ? 'policy' : 'policies'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
                  {items.map((policy) => (
                    <Link
                      key={policy.id}
                      to={getPolicyHref(policy)}
                      className="group rounded-2xl bg-[var(--policy-surface)] hover:bg-[var(--policy-surface-hover)] border border-[var(--policy-border)] hover:border-[var(--policy-accent-border)] p-4 sm:p-5 flex flex-col justify-between transition-all shadow-2xs"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="w-10 h-10 rounded-xl bg-[var(--policy-accent-bg)] border border-[var(--policy-accent-border)] text-[var(--policy-accent)] flex items-center justify-center shrink-0">
                            {renderPolicyIcon(policy.icon, 19)}
                          </div>
                          <span className="text-[11px] font-semibold text-[var(--policy-text-muted)]">
                            Updated {policy.lastUpdated}
                          </span>
                        </div>

                        <div>
                          <h3 className="text-[15px] sm:text-base font-extrabold text-[var(--policy-text-primary)] group-hover:text-[var(--policy-accent)] transition-colors leading-snug">
                            {policy.title}
                          </h3>
                          <p className="mt-1.5 text-xs sm:text-[13px] text-[var(--policy-text-secondary)] leading-relaxed line-clamp-3">
                            {policy.summary}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 pt-3 border-t border-[var(--policy-border)] flex items-center justify-between text-xs font-extrabold text-[var(--policy-accent)]">
                        <span>Read policy</span>
                        <ArrowRight
                          size={14}
                          className="group-hover:translate-x-1 transition-transform"
                        />
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Bottom Need Help? Card */}
      <div className="mt-10 rounded-2xl bg-[var(--policy-surface-subtle)] border border-[var(--policy-border-gold)] p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-extrabold text-[var(--policy-text-primary)]">
            Need help?
          </h3>
          <p className="text-xs sm:text-sm text-[var(--policy-text-secondary)] mt-1">
            Reach our administration team ({POLICY_CONTACTS.supportHours}).
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <a
            href={`mailto:${POLICY_CONTACTS.adminEmail}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F2C230] hover:bg-[#E5B520] text-[#111111] text-xs font-extrabold transition-colors shadow-2xs"
          >
            <Mail size={14} />
            <span>{POLICY_CONTACTS.adminEmail}</span>
          </a>
          <a
            href={`mailto:${POLICY_CONTACTS.academyEmail}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--policy-surface)] hover:bg-[var(--policy-surface-hover)] border border-[var(--policy-border)] text-[var(--policy-text-primary)] text-xs font-bold transition-colors"
          >
            <Mail size={14} className="text-[var(--policy-accent)]" />
            <span>{POLICY_CONTACTS.academyEmail}</span>
          </a>
          <a
            href={POLICY_CONTACTS.whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600/12 hover:bg-emerald-600/20 border border-emerald-600/30 text-emerald-800 dark:text-emerald-200 text-xs font-bold transition-colors"
          >
            <MessageCircle size={14} />
            <span>WhatsApp {POLICY_CONTACTS.whatsappRaw}</span>
          </a>
        </div>
      </div>
    </PolicyShell>
  );
};

export default PoliciesIndexPage;
