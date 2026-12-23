import { useEffect } from "react";
import HeroSection from "../components/landing/HeroSection";
import FeaturedGames from "../components/landing/FeaturedGames";
import RecentlyViewed from "../components/games/RecentlyViewed";
import TrendingSection from "../components/landing/TrendingSection";
import TrustBanner from "../components/landing/TrustBanner";
import SEO from "../components/ui/SEO";
export default function Home() {


  useEffect(() => {
    window.scrollTo(0, 0);

  }, []);

  return (
    <>
      <SEO
        title="Buy and sell accounts, currency, items and boosting"
        description="Buy and sell gaming accounts, currency, items, and boosting services from independent sellers across popular games."
      />
      <div className="relative min-h-screen">
        <HeroSection />
        <FeaturedGames />
        <RecentlyViewed />
        <TrendingSection />
        <TrustBanner />

        <div className="h-20" />
      </div>
    </>
  );
}
