import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

export default function ScrollToTop() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    if (!hash) {
      window.scrollTo(0, 0);
      return;
    }
    // The page transition mounts the target section after the previous page has left.
    let attempts = 0;
    const timer = setInterval(() => {
      const target = document.getElementById(hash.slice(1));
      if (target) target.scrollIntoView();
      if (target || ++attempts >= 30) clearInterval(timer);
    }, 50);
    return () => clearInterval(timer);
  }, [pathname, hash]);

  return null;
}
