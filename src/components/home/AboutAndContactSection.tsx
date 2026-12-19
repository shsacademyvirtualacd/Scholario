import React from 'react';
import { Mail, Phone, MapPin, ArrowRight } from 'lucide-react';

interface AboutAndContactSectionProps {
  onOpenAbout: () => void;
  onOpenContact: () => void;
}

export const AboutAndContactSection: React.FC<AboutAndContactSectionProps> = ({
  onOpenAbout,
  onOpenContact,
}) => {
  return (
    <section className="py-24 bg-gradient-to-b from-white to-[#F7F5FF] border-t border-[#E4DDF8] relative overflow-hidden">
      {/* Decorative background glow */}
      <div 
        className="absolute bottom-0 right-0 w-full max-w-sm sm:max-w-[400px] h-[400px] pointer-events-none"
        style={{
          background: 'radial-gradient(circle, rgba(124,58,237,0.06) 0%, transparent 70%)',
        }}
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
          
          {/* Left Column: About Scholario short version */}
          <div className="lg:col-span-7 flex flex-col justify-between space-y-8">
            <div className="space-y-6">
              <span className="inline-flex items-center gap-2 text-[10px] font-bold tracking-[0.12em] uppercase text-[#7C3AED]">
                <span className="inline-block w-3 h-[2px] bg-[#7C3AED] rounded-full" />
                About Scholario
              </span>
              <h2 className="text-3xl md:text-4xl font-extrabold tracking-tight text-[#1E1B2E] leading-tight">
                Belief in accessible,
                <br />
                <span className="text-[#7C3AED]">structured education</span>
              </h2>
              <p className="text-[#475569] text-base md:text-lg leading-relaxed max-w-2xl font-medium">
                Scholario was built on a simple belief: quality education shouldn't be a privilege reserved for those who can afford expensive infrastructure. Built for SHS Virtual Academy, Scholario brings the clarity and structure of a modern institution to every student, without the cost or complexity usually attached to it.
              </p>
            </div>
            
            <div>
              <button
                onClick={onOpenAbout}
                className="btn btn-gold btn-md group inline-flex items-center gap-2 interactive bg-[#7C3AED] hover:bg-[#6D28D9] text-white border-[#7C3AED]"
              >
                <span>Read Our Full Story</span>
                <ArrowRight size={14} className="group-hover:translate-x-0.5 transition-transform duration-200" />
              </button>
            </div>
          </div>

          {/* Right Column: Contact info & Quick message CTA */}
          <div className="lg:col-span-5 flex flex-col justify-between bg-gradient-to-br from-[#F5F3FF] to-[#EDE9FE] text-[#1E1B2E] p-8 md:p-10 rounded-3xl relative overflow-hidden shadow-[0_14px_34px_rgba(124,58,237,0.1)] border border-[#DDD6FE]">
            {/* Ambient pattern */}
            <div className="absolute top-0 right-0 w-48 h-48 rounded-full bg-[#7C3AED]/10 blur-3xl pointer-events-none" />

            <div className="space-y-6 relative">
              <span className="inline-flex items-center gap-2 text-[10px] font-bold tracking-[0.12em] uppercase text-[#6D28D9]">
                Connect With Us
              </span>
              
              <h3 className="text-2xl font-extrabold tracking-tight text-[#1E1B2E]">
                Have questions or need assistance?
              </h3>
              
              <p className="text-[#475569] text-sm leading-relaxed">
                Whether you're a parent tracking grades, an educator setting up class streams, or looking for institutional setup, our support team is here to help.
              </p>

              <div className="space-y-3.5 pt-2 text-sm text-[#334155]">
                <div className="flex items-center gap-3">
                  <MapPin size={16} className="text-[#7C3AED] shrink-0" />
                  <span>Rawalpindi, Punjab, Pakistan</span>
                </div>
                <div className="flex items-center gap-3">
                  <Mail size={16} className="text-[#7C3AED] shrink-0" />
                  <a href="mailto:shs.academy.virtual@gmail.com" className="hover:text-[#6D28D9] transition-colors">
                    shs.academy.virtual@gmail.com
                  </a>
                </div>
                <div className="flex items-center gap-3">
                  <Phone size={16} className="text-[#7C3AED] shrink-0" />
                  <a href="tel:+9230586969050" className="hover:text-[#6D28D9] transition-colors">
                    +92 305 86969050
                  </a>
                </div>
              </div>
            </div>

            <div className="pt-8 mt-6 border-t border-[#DDD6FE] relative">
              <button
                onClick={onOpenContact}
                className="w-full btn btn-gold btn-md bg-[#7C3AED] text-white hover:bg-[#6D28D9] border-[#7C3AED] interactive"
              >
                Send Us a Message
              </button>
            </div>
          </div>

        </div>
      </div>
    </section>
  );
};
