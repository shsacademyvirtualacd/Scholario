import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Cookie,
  Copyright,
  CreditCard,
  FileText,
  HeartHandshake,
  LayoutDashboard,
  Mail,
  MessageCircle,
  MessageSquareWarning,
  RefreshCw,
  Shield,
  ShieldCheck,
  UserCheck,
  Users,
  Video,
} from 'lucide-react';
import {
  ACADEMY_POLICIES,
  CURRENT_POLICY_VERSION,
  getPolicyById,
  POLICY_CONTACTS,
  type PolicyDefinition,
  type PolicyIconKey,
} from '../../config/policies';
import { PolicyShell, usePolicyContext } from './PolicyShell';

export function renderPolicyIcon(icon: PolicyIconKey, size = 22) {
  switch (icon) {
    case 'shield':
      return <Shield size={size} />;
    case 'file-text':
      return <FileText size={size} />;
    case 'credit-card':
      return <CreditCard size={size} />;
    case 'refresh-cw':
      return <RefreshCw size={size} />;
    case 'users':
      return <Users size={size} />;
    case 'video':
      return <Video size={size} />;
    case 'clipboard-check':
      return <ClipboardCheck size={size} />;
    case 'user-check':
      return <UserCheck size={size} />;
    case 'copyright':
      return <Copyright size={size} />;
    case 'bot':
      return <Bot size={size} />;
    case 'heart-handshake':
      return <HeartHandshake size={size} />;
    case 'message-square-warning':
      return <MessageSquareWarning size={size} />;
    case 'cookie':
      return <Cookie size={size} />;
    default:
      return <FileText size={size} />;
  }
}

interface PolicyLayoutProps {
  policy: PolicyDefinition;
}

export const PolicyLayout: React.FC<PolicyLayoutProps> = ({ policy }) => {
  const {
    isLoggedIn,
    dashboardHomePath,
    policiesIndexPath,
    getPolicyHref,
    acceptedDateLabel,
  } = usePolicyContext();

  const [activeSection, setActiveSection] = useState<string>(policy.sections[0]?.id ?? '');

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    setActiveSection(policy.sections[0]?.id ?? '');
  }, [policy.id]);

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setActiveSection(id);
    }
  };

  const currentIdx = ACADEMY_POLICIES.findIndex((p) => p.id === policy.id);
  const prevPolicy = currentIdx > 0 ? ACADEMY_POLICIES[currentIdx - 1] : null;
  const nextPolicy =
    currentIdx >= 0 && currentIdx < ACADEMY_POLICIES.length - 1
      ? ACADEMY_POLICIES[currentIdx + 1]
      : null;

  // Give generous anchor clearance below fixed public navbar vs sticky dashboard header
  const stickyTopClass = isLoggedIn ? 'lg:top-20' : 'lg:top-28';
  const sectionScrollMarginClass = isLoggedIn ? 'scroll-mt-24' : 'scroll-mt-32';

  return (
    <PolicyShell>
      {/* Top Action Row: Back to Policies + optional Back to Dashboard / Accepted Badge */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 mb-5 sm:mb-7">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={policiesIndexPath}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[var(--policy-surface)] hover:bg-[var(--policy-surface-hover)] border border-[var(--policy-border)] text-xs sm:text-sm font-bold text-[var(--policy-text-primary)] hover:border-[var(--policy-accent-border)] transition-colors shadow-2xs"
          >
            <ArrowLeft size={15} className="text-[var(--policy-accent)]" />
            <span>Back to Policies</span>
          </Link>

          {isLoggedIn && (
            <Link
              to={dashboardHomePath}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--policy-surface-subtle)] hover:bg-[var(--policy-surface-hover)] border border-[var(--policy-border)] text-xs font-semibold text-[var(--policy-text-secondary)] hover:text-[var(--policy-text-primary)] transition-colors"
            >
              <LayoutDashboard size={14} className="text-[var(--policy-accent)]" />
              <span>Back to Dashboard</span>
            </Link>
          )}
        </div>

        {acceptedDateLabel && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs font-bold">
            <ShieldCheck size={14} className="shrink-0" />
            <span>Accepted on {acceptedDateLabel}</span>
          </span>
        )}
      </div>

      {/* Hero Header Card */}
      <header
        className="rounded-2xl sm:rounded-3xl border border-[var(--policy-border-gold)] p-5 sm:p-7 lg:p-8 shadow-sm dark:shadow-[0_18px_45px_rgba(0,0,0,0.4)] mb-7 sm:mb-9 transition-colors"
        style={{
          background:
            'linear-gradient(135deg, var(--policy-hero-from) 0%, var(--policy-hero-to) 100%)',
        }}
      >
        <div className="flex flex-col sm:flex-row sm:items-start gap-4 sm:gap-5">
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-[var(--policy-accent-bg)] border border-[var(--policy-accent-border)] text-[var(--policy-accent)] flex items-center justify-center shrink-0">
            {renderPolicyIcon(policy.icon, 24)}
          </div>

          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider">
              <span className="px-2.5 py-1 rounded-md bg-[var(--policy-accent-bg)] text-[var(--policy-accent)] border border-[var(--policy-accent-border)]">
                {policy.category}
              </span>
              {policy.id === 'refund' ? (
                <Link
                  to={getPolicyHref(getPolicyById('terms'))}
                  className="text-[var(--policy-text-muted)] hover:text-[var(--policy-accent)] underline underline-offset-2"
                >
                  Publication details
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[var(--policy-text-muted)]">
                  <Calendar size={12} className="text-[var(--policy-accent)]" />
                  Last updated: {policy.lastUpdated}
                </span>
              )}
              <span className="text-[var(--policy-text-muted)]" aria-hidden="true">
                ·
              </span>
              <span className="text-[var(--policy-text-muted)]">
                Version {CURRENT_POLICY_VERSION}
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-[var(--policy-text-primary)] leading-tight">
              {policy.title}
            </h1>

            <p className="text-sm sm:text-[15px] text-[var(--policy-text-secondary)] leading-relaxed max-w-3xl">
              {policy.summary}
            </p>
          </div>
        </div>

        {/* Key Points at a Glance */}
        {policy.highlights.length > 0 && (
          <div className="mt-5 pt-5 border-t border-[var(--policy-border)]">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--policy-accent)] mb-3">
              Key Points at a Glance
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {policy.highlights.map((item, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-2.5 rounded-xl bg-[var(--policy-surface)] border border-[var(--policy-border)] px-3.5 py-2.5 text-xs sm:text-sm text-[var(--policy-text-secondary)] leading-snug"
                >
                  <CheckCircle2
                    size={15}
                    className="text-[var(--policy-accent)] shrink-0 mt-0.5"
                  />
                  <span>{item}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </header>

      {/* Main Grid: Sticky TOC Sidebar (Desktop) + Readable Article Column */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* Sticky Sidebar */}
        <aside className={`lg:col-span-4 xl:col-span-3 space-y-4 lg:sticky ${stickyTopClass}`}>
          {/* On This Page */}
          <div className="rounded-2xl bg-[var(--policy-surface)] border border-[var(--policy-border)] p-4 sm:p-5 shadow-2xs">
            <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--policy-accent)] mb-3">
              On This Page
            </h2>
            <nav aria-label="Policy sections" className="space-y-1">
              {policy.sections.map((section) => {
                const isActive = activeSection === section.id;
                return (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => scrollToSection(section.id)}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs sm:text-[13px] font-semibold transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[var(--policy-accent-bg)] text-[var(--policy-accent)] border border-[var(--policy-accent-border)] font-bold'
                        : 'text-[var(--policy-text-secondary)] hover:text-[var(--policy-text-primary)] hover:bg-[var(--policy-surface-subtle)] border border-transparent'
                    }`}
                  >
                    {section.heading}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* All Policies Quick Switcher (Desktop) */}
          <div className="hidden lg:block rounded-2xl bg-[var(--policy-surface)] border border-[var(--policy-border)] p-4 sm:p-5 shadow-2xs">
            <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--policy-text-muted)] mb-3">
              Academy Policies ({ACADEMY_POLICIES.length})
            </h2>
            <ul className="space-y-1 max-h-[340px] overflow-y-auto pr-1 custom-scrollbar">
              {ACADEMY_POLICIES.map((p) => {
                const isCurrent = p.id === policy.id;
                return (
                  <li key={p.id}>
                    <Link
                      to={getPolicyHref(p)}
                      className={`block px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        isCurrent
                          ? 'bg-[#F2C230] text-[#111111] font-extrabold'
                          : 'text-[var(--policy-text-secondary)] hover:text-[var(--policy-text-primary)] hover:bg-[var(--policy-surface-subtle)]'
                      }`}
                    >
                      {p.shortTitle}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>

        {/* Readable Article Column (max-w-3xl for comfortable reading line width) */}
        <article className="lg:col-span-8 xl:col-span-9 max-w-3xl w-full space-y-5">
          {policy.sections.map((section, idx) => (
            <section
              key={section.id}
              id={section.id}
              className={`${sectionScrollMarginClass} rounded-2xl bg-[var(--policy-surface)] border border-[var(--policy-border)] p-5 sm:p-7 space-y-3.5 shadow-2xs`}
            >
              <div className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg bg-[var(--policy-accent-bg)] border border-[var(--policy-accent-border)] text-[var(--policy-accent)] text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                  {idx + 1}
                </span>
                <h2 className="text-lg sm:text-xl font-extrabold text-[var(--policy-text-primary)] tracking-tight leading-snug">
                  {section.heading.replace(/^\d+\.\s*/, '')}
                </h2>
              </div>

              <div className="space-y-3 text-sm sm:text-[15px] text-[var(--policy-text-secondary)] leading-relaxed">
                {section.paragraphs.map((para, pIdx) => (
                  <p key={pIdx}>{para}</p>
                ))}
              </div>

              {section.bullets && section.bullets.length > 0 && (
                <ul className="space-y-2.5 pt-1">
                  {section.bullets.map((bullet, bIdx) => (
                    <li
                      key={bIdx}
                      className="flex items-start gap-2.5 text-sm sm:text-[15px] text-[var(--policy-text-primary)] leading-relaxed"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-[#D4A017] dark:bg-[#F2C230] shrink-0 mt-2.5" />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              )}

              {section.callout && (
                <div
                  className={`mt-3 rounded-xl p-4 border text-xs sm:text-sm leading-relaxed ${
                    section.callout.tone === 'warning'
                      ? 'bg-amber-500/10 border-amber-500/35 text-amber-950 dark:text-amber-100'
                      : section.callout.tone === 'info'
                      ? 'bg-sky-500/10 border-sky-500/30 text-sky-950 dark:text-sky-100'
                      : 'bg-[var(--policy-accent-bg)] border-[var(--policy-accent-border)] text-[var(--policy-text-primary)]'
                  }`}
                >
                  <p className="font-extrabold mb-1 text-[var(--policy-text-primary)]">
                    {section.callout.title}
                  </p>
                  <p>{section.callout.body}</p>
                </div>
              )}
            </section>
          ))}

          {/* Need Help? Contact Card */}
          <div className="rounded-2xl bg-[var(--policy-surface-subtle)] border border-[var(--policy-border-gold)] p-5 sm:p-6 space-y-3">
            <h3 className="text-base sm:text-lg font-extrabold text-[var(--policy-text-primary)]">
              Need help?
            </h3>
            <p className="text-xs sm:text-sm text-[var(--policy-text-secondary)] leading-relaxed">
              Contact {POLICY_CONTACTS.institutionName} administration ({POLICY_CONTACTS.supportHours}) for clarifications, data requests, or complaints.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <a
                href={`mailto:${POLICY_CONTACTS.adminEmail}`}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#F2C230] hover:bg-[#E5B520] text-[#111111] text-xs font-extrabold transition-colors shadow-2xs"
              >
                <Mail size={14} />
                <span>{POLICY_CONTACTS.adminEmail}</span>
              </a>
              <a
                href={`mailto:${POLICY_CONTACTS.academyEmail}`}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[var(--policy-surface)] hover:bg-[var(--policy-surface-hover)] border border-[var(--policy-border)] text-[var(--policy-text-primary)] text-xs font-bold transition-colors"
              >
                <Mail size={14} className="text-[var(--policy-accent)]" />
                <span>{POLICY_CONTACTS.academyEmail}</span>
              </a>
              <a
                href={POLICY_CONTACTS.whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-600/12 hover:bg-emerald-600/20 border border-emerald-600/30 text-emerald-800 dark:text-emerald-200 text-xs font-bold transition-colors"
              >
                <MessageCircle size={14} />
                <span>WhatsApp {POLICY_CONTACTS.whatsappRaw}</span>
              </a>
            </div>
          </div>

          {/* Prev / Next Policy Navigation */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {prevPolicy ? (
              <Link
                to={getPolicyHref(prevPolicy)}
                className="rounded-2xl bg-[var(--policy-surface)] hover:bg-[var(--policy-surface-hover)] border border-[var(--policy-border)] hover:border-[var(--policy-accent-border)] p-4 transition-all group shadow-2xs"
              >
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--policy-text-muted)] flex items-center gap-1.5">
                  <ArrowLeft size={12} />
                  Previous Policy
                </span>
                <p className="mt-1 text-sm font-extrabold text-[var(--policy-text-primary)] group-hover:text-[var(--policy-accent)] transition-colors">
                  {prevPolicy.shortTitle}
                </p>
              </Link>
            ) : (
              <div />
            )}

            {nextPolicy && (
              <Link
                to={getPolicyHref(nextPolicy)}
                className="rounded-2xl bg-[var(--policy-surface)] hover:bg-[var(--policy-surface-hover)] border border-[var(--policy-border)] hover:border-[var(--policy-accent-border)] p-4 transition-all text-left sm:text-right group shadow-2xs"
              >
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--policy-text-muted)] inline-flex items-center gap-1.5">
                  Next Policy
                  <ArrowRight size={12} />
                </span>
                <p className="mt-1 text-sm font-extrabold text-[var(--policy-text-primary)] group-hover:text-[var(--policy-accent)] transition-colors">
                  {nextPolicy.shortTitle}
                </p>
              </Link>
            )}
          </div>
        </article>
      </div>
    </PolicyShell>
  );
};

export default PolicyLayout;
