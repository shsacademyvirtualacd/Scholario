import ScholarshipIntake from '../components/home/ScholarshipIntake';
import StorePreview from '../components/store/StorePreview';
import SessionCalendar from '../components/tests/SessionCalendar';
import React from 'react';
import HeroSection from '../components/home/HeroSection';
import LandingAndroidPromoCard from '../components/home/LandingAndroidPromoCard';
import RevisionTestSession from '../components/home/RevisionTestSession';
import FeaturesSection from '../components/home/FeaturesSection';
import HowItWorksSection from '../components/home/HowItWorksSection';
import ComparisonSection from '../components/home/ComparisonSection';
import PricingSection from '../components/home/PricingSection';
import PublicReviewsSection from '../components/home/PublicReviewsSection';
import FAQSection from '../components/home/FAQSection';
import PublicTangoGuide from '../components/home/PublicTangoGuide';

interface HomePageProps {
  onNavigate: (page: string) => void;
}

const HomePage: React.FC<HomePageProps> = ({ onNavigate }) => {
  return (
    <main className="relative">
      <HeroSection onNavigate={onNavigate} />
      <ScholarshipIntake />
      <LandingAndroidPromoCard />
      <RevisionTestSession />
      <div className="mx-4 sm:mx-8 lg:mx-auto lg:max-w-[1120px]"><SessionCalendar /></div>
      <StorePreview />
      <FeaturesSection />
      <HowItWorksSection onNavigate={onNavigate} />
      <ComparisonSection />
      <PricingSection />
      <PublicReviewsSection />
      <FAQSection />
      {/* Slow-roaming Tango Cat Guide on the public home page before login */}
      <PublicTangoGuide onNavigate={onNavigate} />
    </main>
  );
};

export default HomePage;
