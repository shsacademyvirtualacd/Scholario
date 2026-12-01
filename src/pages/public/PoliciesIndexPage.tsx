import React, { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Calendar, ShieldCheck, Mail, MessageCircle } from 'lucide-react';
import Navbar from '../../components/layout/Navbar';
import Footer from '../../components/layout/Footer';
import {
  ACADEMY_POLICIES,
  CURRENT_POLICY_VERSION,
  POLICIES_LAST_UPDATED,
  POLICY_CATEGORIES,
  POLICY_CONTACTS,
} from '../../config/policies';
import { renderPolicyIcon } from '../../components/policies/PolicyLayout';

export const PoliciesIndexPage: React.FC = () => {
  const navigate = useNavigate();

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/');
    }
  };

  return (
    <div
      className="min-h-screen bg-[#070E1C] text-slate-100 flex flex-col"
      style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}
    >
      <Navbar />

      <main className="flex-1 pt-24 sm:pt-28 pb-16 sm:pb-24 relative">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-80 opacity-45"
          style={{
            background:
              'radial-gradient(60% 55% at 50% 0%, rgba(242, 194, 48, 0.16) 0%, rgba(11, 21, 40, 0) 100%)',
          }}
        />

        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-6 sm:mb-8">
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#0F1B33] hover:bg-[#162646] border border-[#F2C230]/25 text-xs sm:text-sm font-bold text-slate-200 hover:text-[#F7D154] transition-colors cursor-pointer"
            >
              <ArrowLeft size={15} />
              <span>Back</span>
            </button>
          </div>

          <header className="rounded-3xl bg-gradient-to-br from-[#0E1A33] via-[#0B1528] to-[#0A1324] border border-[#F2C230]/25 p-6 sm:p-8 lg:p-10 shadow-[0_20px_50px_rgba(0,0,0,0.45)] mb-10">
            <div className="flex flex-col sm:flex-row sm:items-start gap-4 sm:gap-5">
              <div className="w-14 h-14 rounded-2xl bg-[#F2C230]/15 border border-[#F2C230]/35 text-[#F7D154] flex items-center justify-center shrink-0">
                <ShieldCheck size={28} />
              </div>
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider">
                  <span className="px-2.5 py-1 rounded-md bg-[#F2C230]/15 text-[#F7D154] border border-[#F2C230]/30">
                    SHS Virtual Academy · Scholario
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-slate-400">
                    <Calendar size={12} className="text-[#F2C230]" />
                    Last updated: {POLICIES_LAST_UPDATED}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-400">Version {CURRENT_POLICY_VERSION}</span>
                </div>

                <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
                  Academy Policies &amp; Guidelines
                </h1>
                <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-3xl">
                  Everything students, parents, and teachers need to know about privacy, tuition fees, refunds, live classes, attendance, fair use, AI safety, and support at SHS Virtual Academy.
                </p>
              </div>
            </div>
          </header>

          {/* Categorized Grid of All 13 Policies */}
          <div className="space-y-10">
            {POLICY_CATEGORIES.map((category) => {
              const items = ACADEMY_POLICIES.filter((p) => p.category === category);
              return (
                <section key={category} className="space-y-4">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                    <h2 className="text-sm sm:text-base font-extrabold uppercase tracking-wider text-[#F7D154]">
                      {category}
                    </h2>
                    <span className="text-xs font-semibold text-slate-400">
                      {items.length} {items.length === 1 ? 'policy' : 'policies'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {items.map((policy) => (
                      <Link
                        key={policy.id}
                        to={policy.path}
                        className="group rounded-2xl bg-[#0C172D] hover:bg-[#11203E] border border-white/10 hover:border-[#F2C230]/40 p-5 flex flex-col justify-between transition-all shadow-sm"
                      >
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-3">
                            <div className="w-10 h-10 rounded-xl bg-[#F2C230]/12 border border-[#F2C230]/30 text-[#F7D154] flex items-center justify-center shrink-0">
                              {renderPolicyIcon(policy.icon, 19)}
                            </div>
                            <span className="text-[11px] font-semibold text-slate-400">
                              Updated {policy.lastUpdated}
                            </span>
                          </div>

                          <div>
                            <h3 className="text-base font-extrabold text-white group-hover:text-[#F7D154] transition-colors">
                              {policy.title}
                            </h3>
                            <p className="mt-1.5 text-xs sm:text-sm text-slate-300 leading-relaxed line-clamp-3">
                              {policy.summary}
                            </p>
                          </div>
                        </div>

                        <div className="mt-4 pt-3 border-t border-white/[0.07] flex items-center justify-between text-xs font-bold text-[#F7D154]">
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

          {/* Bottom Contact Strip */}
          <div className="mt-12 rounded-2xl bg-[#0C172D] border border-[#F2C230]/25 p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-extrabold text-white">Need help or have a question?</h3>
              <p className="text-xs sm:text-sm text-slate-300 mt-1">
                Reach our administration team ({POLICY_CONTACTS.supportHours}).
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <a
                href={`mailto:${POLICY_CONTACTS.adminEmail}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F2C230] hover:bg-[#E5B520] text-[#0B1528] text-xs font-extrabold transition-colors"
              >
                <Mail size={14} />
                <span>{POLICY_CONTACTS.adminEmail}</span>
              </a>
              <a
                href={POLICY_CONTACTS.whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-200 text-xs font-bold transition-colors"
              >
                <MessageCircle size={14} />
                <span>WhatsApp {POLICY_CONTACTS.whatsappRaw}</span>
              </a>
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default PoliciesIndexPage;
