import { useOutlet } from "react-router-dom";
import Navbar from "@/components/layout/Navbar";
import Footer from "@/components/layout/Footer";
import CartSidebar from "@/components/cart/CartSidebar";
import PageTransition from "@/components/layout/PageTransition";

export default function MarketingLayout() {
  const outlet = useOutlet();
  return (
    <>
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <Navbar />
      <main id="main-content" tabIndex={-1} className="focus:outline-none">
        <PageTransition>
          {outlet}
        </PageTransition>
      </main>
      <Footer />
      <CartSidebar />
    </>
  );
}
