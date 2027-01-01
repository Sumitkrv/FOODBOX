import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Heart } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { useWishlist } from "@/context/wishlist-context";
import { rememberWish } from "@/lib/wish-intent";

/** The heart. A visitor who is not signed in goes to the sign-in page, and the meal is saved right after it. */
export default function WishButton({ kit, onError, className = "", showLabel = false }) {
  const { user, status } = useAuth();
  const wishlist = useWishlist();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [saving, setSaving] = useState(false);
  const saved = wishlist.saved.has(kit.id);

  async function toggle() {
    if (!user) {
      rememberWish(kit);
      navigate("/login", { state: { next: `${pathname}${search}`, notice: "Sign in to save your favourite meal kits." } });
      return;
    }
    setSaving(true);
    onError?.("");
    try {
      await wishlist.save(kit, !saved);
    } catch (error) {
      onError?.(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <button
      type="button" onClick={toggle} disabled={status === "loading" || saving || wishlist.pending} aria-pressed={saved}
      aria-label={saved ? `Remove ${kit.name} from wishlist` : `Save ${kit.name} to wishlist`}
      className={`flex items-center justify-center gap-2 transition-all duration-200 disabled:opacity-50 ${className}`}
      style={{ background: saved ? "#FF6B35" : "rgba(255,255,255,0.88)", backdropFilter: "blur(8px)", boxShadow: "0 1px 6px rgba(0,0,0,0.10)" }}
    >
      <Heart className="h-4 w-4 transition-all duration-200" aria-hidden="true" style={{ color: saved ? "white" : showLabel ? "#111827" : "#6B7280", fill: saved ? "white" : "none" }} />
      {showLabel && <span className={`text-sm font-semibold ${saved ? "text-gray-950" : "text-gray-900"}`}>{saved ? "Saved" : "Save"}</span>}
    </button>
  );
}
