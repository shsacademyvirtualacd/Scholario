import React from 'react';
import { Smartphone } from 'lucide-react';

export const LandingAndroidPromoCard: React.FC = () => (
  <section aria-labelledby="android-coming-soon-heading" className="relative z-10 mx-auto -mt-6 mb-12 max-w-4xl px-4 sm:-mt-8 sm:mb-16 sm:px-6 lg:px-8">
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-violet-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="flex min-w-0 items-center gap-4">
        <div aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-violet-100 text-violet-900">
          <Smartphone size={25} />
        </div>
        <div>
          <h2 id="android-coming-soon-heading" className="text-lg font-extrabold tracking-tight text-neutral-900 sm:text-xl">Scholario for Android</h2>
          <p className="mt-1 text-sm text-neutral-600">Use Scholario in your browser for now.</p>
        </div>
      </div>
      <span className="rounded-full bg-violet-100 px-3 py-1.5 text-sm font-bold text-violet-900">Coming soon</span>
    </div>
  </section>
);

export default LandingAndroidPromoCard;
