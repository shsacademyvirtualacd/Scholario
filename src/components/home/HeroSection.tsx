import React from 'react';
import { ArrowRight, LogIn, Video, BookOpen, ClipboardCheck, UserCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import DashboardPreview from './DashboardPreview';
import { isRedesignEnabled } from '../../lib/featureFlags';
import { HeroSectionOld } from './HeroSectionOld';

interface HeroSectionProps {
  onNavigate: (page: string) => void;
}

const HeroSection: React.FC<HeroSectionProps> = ({ onNavigate }) => {
  if (!isRedesignEnabled()) {
    return <HeroSectionOld onNavigate={onNavigate} />;
  }

  const navigate = useNavigate();

  const handleGetStarted = () => {
    navigate('/register');
  };

  const handleSignIn = () => {
    navigate('/login');
  };

  return (
    <section className="relative pt-[94px] sm:pt-[104px] pb-8 sm:pb-12 overflow-hidden bg-gradient-to-b from-white via-[#FAF9FF] to-white transition-colors">
      {/* ── Soft violet radial glow in top-right corner ── */}
      <div
        aria-hidden="true"
        className="absolute -top-24 -right-24 w-[360px] sm:w-[500px] md:w-[650px] h-[360px] sm:h-[500px] md:h-[650px] rounded-full pointer-events-none opacity-45 lg:blur-3xl"
        style={{
          background: 'radial-gradient(circle, rgba(124,58,237,0.22) 0%, rgba(167,139,250,0.12) 50%, transparent 70%)',
        }}
      />

      {/* ── Subtle dot grid fading out toward the bottom ── */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-dot-pattern opacity-20 pointer-events-none"
        style={{
          maskImage: 'linear-gradient(to bottom, black 25%, transparent 85%)',
          WebkitMaskImage: 'linear-gradient(to bottom, black 25%, transparent 85%)',
        }}
      />

      <div className="relative max-w-[1200px] mx-auto px-4 sm:px-8 lg:px-12">
        {/* ── 2-Column Grid on Desktop (55% / 45%), Stacked on Mobile & Tablet ── */}
        <div className="lg:grid lg:grid-cols-12 lg:gap-10 lg:items-center">

          {/* Left Column (about 55% on desktop: col-span-7) */}
          <div className="lg:col-span-7 flex flex-col items-start md:items-center lg:items-start text-left md:text-center lg:text-left max-w-xl md:max-w-3xl lg:max-w-none mx-auto lg:mx-0">

            {/* ── 1. Compact Content-Width Glass Pill Badge ── */}
            <div className="hero-stagger-1 mb-5 self-start md:self-center lg:self-start w-fit max-w-full">
              <div className="inline-flex items-center gap-1.5 h-[32px] min-h-[32px] px-3 rounded-full bg-[#F7F5FF] border border-[#DDD6FE] shadow-xs max-w-full">
                <span className="text-[13px] font-semibold text-[#5B21B6] tracking-tight whitespace-nowrap truncate">
                  Official Portal · SHS Virtual Academy
                </span>
              </div>
            </div>

            {/* ── 2. Headline (Mobile ~30px, Tablet ~44px, Desktop ~56px) ── */}
            <h1 className="hero-stagger-2 text-[30px] min-[390px]:text-[34px] sm:text-[44px] lg:text-[56px] font-[800] leading-[1.12] tracking-[-0.02em] text-[#1E1B2E] mb-4 [text-wrap:balance]">
              The Official Virtual Academy Portal for{' '}
              <span className="relative inline-block text-[#7C3AED] whitespace-nowrap">
                <span>SHS Virtual Academy</span>
                <svg
                  className="absolute -bottom-1 left-0 w-full overflow-visible pointer-events-none"
                  height="9"
                  viewBox="0 0 240 9"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                >
                  <path
                    d="M2 6.5 C60 1.5, 180 1.5, 238 5.5"
                    stroke="#7C3AED"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    className="hero-swoosh-path"
                  />
                </svg>
              </span>
            </h1>

            {/* ── 3. Description ── */}
            <p className="hero-stagger-3 text-[15px] sm:text-[16px] lg:text-[17px] leading-[1.6] text-[#4C4766] max-w-[36ch] md:max-w-2xl lg:max-w-xl mb-6">
              Built exclusively for enrolled students — live Federal Board (<strong className="font-semibold text-[#1E1B2E]">FBISE</strong>), <strong className="font-semibold text-[#1E1B2E]">Punjab, Sindh, KPK &amp; Balochistan Boards</strong>, <strong className="font-semibold text-[#1E1B2E]">Cambridge O/A Levels</strong>, and <strong className="font-semibold text-[#1E1B2E]">IELTS</strong> preparation with structured subject note vaults and daily timetables.
            </p>

            {/* ── 4. Buttons (Side by side auto width on tablet & desktop) ── */}
            <div className="hero-stagger-4 w-full sm:w-auto flex flex-col min-[340px]:flex-row gap-3 items-center justify-start md:justify-center lg:justify-start mb-5">
              <button
                id="hero-get-started-btn"
                type="button"
                onClick={handleGetStarted}
                className="w-full sm:w-auto min-[340px]:w-[58%] min-[340px]:flex-[6] sm:flex-initial h-[52px] min-h-[52px] px-6 rounded-full bg-[#7C3AED] hover:bg-[#6D28D9] text-white font-extrabold text-[15px] sm:text-base shadow-[0_6px_22px_rgba(124,58,237,0.3)] active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED]"
              >
                <span>Get Started</span>
                <ArrowRight size={16} className="shrink-0" />
              </button>

              <button
                id="hero-signin-btn"
                type="button"
                onClick={handleSignIn}
                className="w-full sm:w-auto min-[340px]:w-[42%] min-[340px]:flex-[4] sm:flex-initial h-[52px] min-h-[52px] px-6 rounded-full bg-white border border-[#DDD6FE] hover:bg-[#F7F5FF] text-[#1E1B2E] font-bold text-[15px] sm:text-base active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED]"
              >
                <LogIn size={16} className="shrink-0 text-[#7C3AED]" />
                <span>Sign in</span>
              </button>
            </div>

            {/* ── 5. Small Trust Row ── */}
            <div className="hero-stagger-5 flex items-center gap-2 text-[13px] text-[#6B6584] font-medium mb-6">
              <div className="flex -space-x-1.5 overflow-hidden">
                <div className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#7C3AED] text-white font-extrabold text-[9px] ring-2 ring-white">
                  SA
                </div>
                <div className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#4C1D95] text-white font-extrabold text-[9px] ring-2 ring-white">
                  DM
                </div>
                <div className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#6B6584] text-white font-extrabold text-[9px] ring-2 ring-white">
                  ZK
                </div>
              </div>
              <span>2,800+ active learners</span>
            </div>

            {/* ── 6. Feature Chips (4-col on tablet, 2x2 grid on desktop) ── */}
            <div className="hero-stagger-6 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-3 w-full max-w-xl md:max-w-3xl lg:max-w-md mb-8 lg:mb-0">
              <div className="h-[48px] min-h-[48px] px-3.5 rounded-2xl bg-white border border-[#E4DDF8] shadow-xs flex items-center gap-2.5">
                <Video size={16} className="text-[#7C3AED] shrink-0" />
                <span className="text-[14px] font-semibold text-[#1E1B2E] truncate">Live Classes</span>
              </div>

              <div className="h-[48px] min-h-[48px] px-3.5 rounded-2xl bg-white border border-[#E4DDF8] shadow-xs flex items-center gap-2.5">
                <BookOpen size={16} className="text-[#7C3AED] shrink-0" />
                <span className="text-[14px] font-semibold text-[#1E1B2E] truncate">Notes Vault</span>
              </div>

              <div className="h-[48px] min-h-[48px] px-3.5 rounded-2xl bg-white border border-[#E4DDF8] shadow-xs flex items-center gap-2.5">
                <ClipboardCheck size={16} className="text-[#7C3AED] shrink-0" />
                <span className="text-[14px] font-semibold text-[#1E1B2E] truncate">Test Assessments</span>
              </div>

              <div className="h-[48px] min-h-[48px] px-3.5 rounded-2xl bg-white border border-[#E4DDF8] shadow-xs flex items-center gap-2.5">
                <UserCheck size={16} className="text-[#7C3AED] shrink-0" />
                <span className="text-[14px] font-semibold text-[#1E1B2E] truncate">Real-time Attendance</span>
              </div>
            </div>

          </div>

          {/* Use one interactive preview across breakpoints. */}
          <div className="relative mx-auto mt-4 w-full max-w-xl sm:mt-6 sm:max-w-[640px] lg:col-span-5 lg:mt-0 lg:mr-0 lg:max-w-[520px] lg:rounded-[32px] lg:shadow-[0_20px_60px_rgba(124,58,237,0.14)]">
            <DashboardPreview />
          </div>
        </div>

        {/* ── Scroll hint ── */}
        <div className="flex justify-center mt-8 sm:mt-12 mb-2">
          <div className="flex flex-col items-center gap-1.5 text-[#6B6584]">
            <span className="text-[10px] font-bold tracking-widest uppercase">Scroll to explore</span>
            <div className="w-5 h-8 border border-[#DDD6FE] rounded-full flex items-start justify-center pt-1.5">
              <div
                className="w-1 h-2 bg-[#7C3AED] rounded-full"
                style={{ animation: 'scrollHint 1.6s ease-in-out infinite' }}
              />
            </div>
          </div>
        </div>
      </div>

      <style>{`
        /* Staggered entrance animations (60ms apart) */
        .hero-stagger-1 { animation: heroFadeUp 0.5s cubic-bezier(0.16, 1, 0.3, 1) 0ms both; }
        .hero-stagger-2 { animation: heroFadeUp 0.5s cubic-bezier(0.16, 1, 0.3, 1) 60ms both; }
        .hero-stagger-3 { animation: heroFadeUp 0.5s cubic-bezier(0.16, 1, 0.3, 1) 120ms both; }
        .hero-stagger-4 { animation: heroFadeUp 0.5s cubic-bezier(0.16, 1, 0.3, 1) 180ms both; }
        .hero-stagger-5 { animation: heroFadeUp 0.5s cubic-bezier(0.16, 1, 0.3, 1) 240ms both; }
        .hero-stagger-6 { animation: heroFadeUp 0.5s cubic-bezier(0.16, 1, 0.3, 1) 300ms both; }

        @keyframes heroFadeUp {
          from {
            opacity: 0;
            transform: translateY(12px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        /* Subtle gold swoosh draw animation */
        .hero-swoosh-path {
          stroke-dasharray: 250;
          stroke-dashoffset: 250;
          animation: drawSwoosh 0.75s ease-out 0.35s forwards;
        }

        @keyframes drawSwoosh {
          to {
            stroke-dashoffset: 0;
          }
        }

        @keyframes scrollHint {
          0%, 100% { transform: translateY(0); opacity: 1; }
          50% { transform: translateY(7px); opacity: 0.25; }
        }

        @media (prefers-reduced-motion: reduce) {
          .hero-stagger-1,
          .hero-stagger-2,
          .hero-stagger-3,
          .hero-stagger-4,
          .hero-stagger-5,
          .hero-stagger-6 {
            animation: none !important;
            opacity: 1 !important;
            transform: none !important;
          }
          .hero-swoosh-path {
            stroke-dashoffset: 0 !important;
            animation: none !important;
          }
        }
      `}</style>
    </section>
  );
};

export default HeroSection;
