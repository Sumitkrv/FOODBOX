import { MotionConfig } from "framer-motion";
import App from "./App.jsx";
import ScrollToTop from "./components/ScrollToTop.jsx";
import { RouteSeo } from "./components/seo/RouteSeo.jsx";
import ErrorBoundary from "./components/ui/ErrorBoundary.jsx";
import AuthProvider from "./context/AuthProvider.jsx";
import { CartProvider } from "./context/CartContext.jsx";
import { ThemeProvider } from "./context/ThemeContext.jsx";
import WishlistProvider from "./context/WishlistProvider.jsx";

export default function Site() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <ScrollToTop />
        <RouteSeo />
        <ThemeProvider>
          <AuthProvider>
            <CartProvider>
              <WishlistProvider><App /></WishlistProvider>
            </CartProvider>
          </AuthProvider>
        </ThemeProvider>
      </ErrorBoundary>
    </MotionConfig>
  );
}
