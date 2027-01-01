import Hero from '../components/home/Hero';
import TrustBar from '../components/home/TrustBar';
import HowItWorks from '../components/home/HowItWorks';
import FeaturedMealKits from '../components/home/FeaturedMealKits';
import WhyFoodbox from '../components/home/WhyFoodbox';
import CustomerStories from '../components/home/CustomerStories';
import FAQ from '../components/home/FAQ';
import FinalCTA from '../components/home/FinalCTA';
import Categories from '../components/home/Categories';
import { JsonLd } from '@/components/seo/RouteSeo';
import { productsPath, useCatalogue } from '@/lib/catalogue';
import { buildOrganizationJsonLd, buildWebSiteJsonLd } from '@/lib/seo';

export default function HomePage() {
  const featured = useCatalogue(productsPath({ featured: true }, 4), { live: true });
  const origin = typeof window !== "undefined" ? window.location.origin : undefined;
  return (
    <>
      <JsonLd data={buildOrganizationJsonLd(origin)} />
      <JsonLd data={buildWebSiteJsonLd(origin)} />
      <Hero kits={featured.data} />
      <TrustBar />
      <HowItWorks />
      <FeaturedMealKits featured={featured} />
      <Categories />
      <WhyFoodbox />
      <CustomerStories />
      <FAQ />
      <FinalCTA />
    </>
  );
}
