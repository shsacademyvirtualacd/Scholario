import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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
  Mail,
  MessageCircle,
  MessageSquareWarning,
  RefreshCw,
  Shield,
  UserCheck,
  Users,
  Video,
  BookOpen,
} from 'lucide-react';
import Navbar from '../layout/Navbar';
import Footer from '../layout/Footer';
import {
  ACADEMY_POLICIES,
  CURRENT_POLICY_VERSION,
  POLICY_CONTACTS,
  type PolicyDefinition,
  type PolicyIconKey,
} from '../../config/policies';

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
  const navigate = useNavigate();
  const [activeSection, setActiveSection] = useState<string>(policy.sections[0]?.id ?? '');

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    setActiveSection(policy.sections[0]?.id ?? '');
  }, [policy.id]);

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/');
    }
  };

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

  return (
    <div
      className="min-h-screen bg-[#070E1C] text-slate-100 flex flex-col"
      style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}
    >
      <Navbar />

      <main className="flex-1 pt-24 sm:pt-28 pb-16 sm:pb-24 relative">
        {/* Subtle navy + gold atmospheric accent */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-80 opacity-45"
          style={{
            background:
              'radial-gradient(60% 55% at 50% 0%, rgba(242, 194, 48, 0.16) 0%, rgba(11, 21, 40, 0) 100%)',
          }}
        />

        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Top Navigation Bar: Back button + All Policies link */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-6 sm:mb-8">
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#0F1B33] hover:bg-[#162646] border border-[#F2C230]/25 text-xs sm:text-sm font-bold text-slate-200 hover:text-[#F7D154] transition-colors cursor-pointer"
            >
              <ArrowLeft size={15} />
              <span>Back</span>
            </button>

            <Link
              to="/policies"
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#0F1B33]/80 hover:bg-[#162646] border border-white/10 text-xs sm:text-sm font-semibold text-slate-300 hover:text-[#F7D154] transition-colors"
            >
              <BookOpen size={14} className="text-[#F2C230]" />
              <span>All Academy Policies</span>
            </Link>
          </div>

          {/* Hero Header Card */}
          <header className="rounded-3xl bg-gradient-to-br from-[#0E1A33] via-[#0B1528] to-[#0A1324] border border-[#F2C230]/25 p-6 sm:p-8 lg:p-10 shadow-[0_20px_50px_rgba(0,0,0,0.45)] mb-8 sm:mb-10">
            <div className="flex flex-col sm:flex-row sm:items-start gap-4 sm:gap-5">
              <div className="w-13 h-13 sm:w-14 sm:h-14 rounded-2xl bg-[#F2C230]/15 border border-[#F2C230]/35 text-[#F7D154] flex items-center justify-center shrink-0">
                {renderPolicyIcon(policy.icon, 26)}
              </div>

              <div className="min-w-0 flex-1 space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider">
                  <span className="px-2.5 py-1 rounded-md bg-[#F2C230]/15 text-[#F7D154] border border-[#F2C230]/30">
                    {policy.category}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-slate-400">
                    <Calendar size={12} className="text-[#F2C230]" />
                    Last updated: {policy.lastUpdated}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-400">Version {CURRENT_POLICY_VERSION}</span>
                </div>

                <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white leading-tight">
                  {policy.title}
                </h1>

                <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-3xl">
                  {policy.summary}
                </p>
              </div>
            </div>

            {/* Quick Highlights */}
            {policy.highlights.length > 0 && (
              <div className="mt-6 pt-6 border-t border-white/10">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#F7D154] mb-3">
                  Key Points at a Glance
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                  {policy.highlights.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2.5 rounded-xl bg-[#070E1C]/65 border border-white/[0.07] px-3.5 py-2.5 text-xs sm:text-sm text-slate-200 leading-snug"
                    >
                      <CheckCircle2 size={15} className="text-[#F2C230] shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </header>

          {/* Main Grid: Sticky TOC Sidebar + Article Body */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Sidebar (Desktop Sticky) */}
            <aside className="lg:col-span-4 xl:col-span-3 space-y-5 lg:sticky lg:top-24">
              {/* On This Page */}
              <div className="rounded-2xl bg-[#0C172D] border border-white/10 p-4 sm:p-5">
                <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[#F7D154] mb-3">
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
                            ? 'bg-[#F2C230]/15 text-[#F7D154] border border-[#F2C230]/30'
                            : 'text-slate-300 hover:text-white hover:bg-white/[0.05] border border-transparent'
                        }`}
                      >
                        {section.heading}
                      </button>
                    );
                  })}
                </nav>
              </div>

              {/* Other Policies Quick Switcher (Desktop) */}
              <div className="hidden lg:block rounded-2xl bg-[#0C172D] border border-white/10 p-4 sm:p-5">
                <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-3">
                  Academy Policies ({ACADEMY_POLICIES.length})
                </h2>
                <ul className="space-y-1 max-h-[360px] overflow-y-auto pr-1 custom-scrollbar">
                  {ACADEMY_POLICIES.map((p) => {
                    const isCurrent = p.id === policy.id;
                    return (
                      <li key={p.id}>
                        <Link
                          to={p.path}
                          className={`block px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                            isCurrent
                              ? 'bg-[#F2C230] text-[#0B1528] font-extrabold'
                              : 'text-slate-300 hover:text-[#F7D154] hover:bg-white/[0.05]'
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

            {/* Main Readable Content */}
            <article className="lg:col-span-8 xl:col-span-9 space-y-6">
              {policy.sections.map((section, idx) => (
                <section
                  key={section.id}
                  id={section.id}
                  className="scroll-mt-28 rounded-2xl bg-[#0C172D] border border-white/10 p-5 sm:p-7 space-y-4"
                >
                  <div className="flex items-start gap-3">
                    <span className="w-7 h-7 rounded-lg bg-[#F2C230]/15 border border-[#F2C230]/35 text-[#F7D154] text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                      {idx + 1}
                    </span>
                    <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                      {section.heading.replace(/^\d+\.\s*/, '')}
                    </h2>
                  </div>

                  <div className="space-y-3 text-sm sm:text-[15px] text-slate-300 leading-relaxed">
                    {section.paragraphs.map((para, pIdx) => (
                      <p key={pIdx}>{para}</p>
                    ))}
                  </div>

                  {section.bullets && section.bullets.length > 0 && (
                    <ul className="space-y-2.5 pt-1">
                      {section.bullets.map((bullet, bIdx) => (
                        <li
                          key={bIdx}
                          className="flex items-start gap-2.5 text-sm sm:text-[15px] text-slate-200 leading-relaxed"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-[#F2C230] shrink-0 mt-2.5" />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {section.callout && (
                    <div
                      className={`mt-3 rounded-xl p-4 border text-xs sm:text-sm leading-relaxed ${
                        section.callout.tone === 'warning'
                          ? 'bg-amber-500/10 border-amber-400/35 text-amber-100'
                          : section.callout.tone === 'info'
                          ? 'bg-sky-500/10 border-sky-400/30 text-sky-100'
                          : 'bg-[#F2C230]/10 border-[#F2C230]/35 text-[#FDF3C8]'
                      }`}
                    >
                      <p className="font-extrabold mb-1 text-white">{section.callout.title}</p>
                      <p>{section.callout.body}</p>
                    </div>
                  )}
                </section>
              ))}

              {/* Need Help / Contact Card */}
              <div className="rounded-2xl bg-gradient-to-r from-[#101F3D] to-[#0C172D] border border-[#F2C230]/30 p-5 sm:p-6 space-y-3">
                <h3 className="text-base sm:text-lg font-extrabold text-white">
                  Questions About This Policy?
                </h3>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  Contact {POLICY_CONTACTS.institutionName} administration ({POLICY_CONTACTS.supportHours}) for clarifications, data requests, or complaints.
                </p>
                <div className="flex flex-wrap gap-2.5 pt-1">
                  <a
                    href={`mailto:${POLICY_CONTACTS.adminEmail}`}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#F2C230] hover:bg-[#E5B520] text-[#0B1528] text-xs font-extrabold transition-colors"
                  >
                    <Mail size={14} />
                    <span>{POLICY_CONTACTS.adminEmail}</span>
                  </a>
                  <a
                    href={`mailto:${POLICY_CONTACTS.academyEmail}`}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-bold transition-colors"
                  >
                    <Mail size={14} className="text-[#F7D154]" />
                    <span>{POLICY_CONTACTS.academyEmail}</span>
                  </a>
                  <a
                    href={POLICY_CONTACTS.whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-200 text-xs font-bold transition-colors"
                  >
                    <MessageCircle size={14} />
                    <span>WhatsApp {POLICY_CONTACTS.whatsappRaw}</span>
                  </a>
                </div>
              </div>

              {/* Prev / Next Policy Navigation */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                {prevPolicy ? (
                  <Link
                    to={prevPolicy.path}
                    className="rounded-2xl bg-[#0C172D] hover:bg-[#122242] border border-white/10 hover:border-[#F2C230]/35 p-4 transition-all group"
                  >
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <ArrowLeft size={12} />
                      Previous Policy
                    </span>
                    <p className="mt-1 text-sm font-extrabold text-white group-hover:text-[#F7D154] transition-colors">
                      {prevPolicy.shortTitle}
                    </p>
                  </Link>
                ) : (
                  <div />
                )}

                {nextPolicy && (
                  <Link
                    to={nextPolicy.path}
                    className="rounded-2xl bg-[#0C172D] hover:bg-[#122242] border border-white/10 hover:border-[#F2C230]/35 p-4 transition-all text-left sm:text-right group"
                  >
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 inline-flex items-center gap-1.5">
                      Next Policy
                      <ArrowRight size={12} />
                    </span>
                    <p className="mt-1 text-sm font-extrabold text-white group-hover:text-[#F7D154] transition-colors">
                      {nextPolicy.shortTitle}
                    </p>
                  </Link>
                )}
              </div>
            </article>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default PolicyLayout;
