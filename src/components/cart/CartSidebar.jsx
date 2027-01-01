import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { X, Plus, Minus, Trash2, ShoppingBag, ArrowRight } from "lucide-react";
import { useCart } from "@/context/CartContext";
import { priceText } from "@/lib/catalogue";
import { motion, AnimatePresence } from "framer-motion";
import { hoverLiftSm, tapPress, ease } from "@/lib/animations";
import { maxKits } from "@/lib/guest-cart";
import CartNotices from "./CartNotices";
import ClearCart from "./ClearCart";
import LineBreakdown from "./LineBreakdown";
import LineIssues from "./LineIssues";
import PriceBreakdown from "./PriceBreakdown";

export default function CartSidebar() {
  const { items, boxes, isOpen, setIsOpen, setQuantity, removeItem, removeBox, pricing, priced, updating, loading, busy, authUnavailable, error, coupon, canCheckout } = useCart();
  const drawer = useRef(null);
  const totalSelections = items.length + boxes.length;
  const hasContent = totalSelections > 0;

  // Move focus into the drawer while it is open, close on Escape, and restore focus afterwards.
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement;
    drawer.current?.focus({ preventScroll: true });
    function onKeyDown(event) {
      // A question on top of the drawer handles its own keys.
      if (document.querySelector("dialog[open]")) return;
      if (event.key === "Escape") setIsOpen(false);
      if (event.key !== "Tab" || !drawer.current) return;
      const controls = [...drawer.current.querySelectorAll("a[href], button:not(:disabled)")];
      const edge = event.shiftKey ? controls[0] : controls.at(-1);
      const atStart = event.shiftKey && document.activeElement === drawer.current;
      if (atStart || document.activeElement === edge || !drawer.current.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  // setIsOpen is recreated on every provider render; only open/close should move focus.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop Blur Overlayer */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-[5px]"
            onClick={() => setIsOpen(false)}
          />

          {/* Premium Cart Drawer */}
          <motion.aside
            ref={drawer}
            role="dialog"
            aria-modal="true"
            aria-label="Shopping cart"
            tabIndex={-1}
            initial={{ x: "100%", opacity: 0.96 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: "100%", opacity: 0.96 }}
            transition={{ type: "spring", stiffness: 360, damping: 32 }}
            className="fixed right-0 top-0 z-[70] flex h-full w-full max-w-md flex-col focus:outline-none bg-[#FAFAF8] dark:bg-[#121210] shadow-[0_0_50px_rgba(0,0,0,0.15)] border-l border-gray-200/50 dark:border-neutral-800"
          >
            {/* Header section with cross button */}
            <div className="flex items-center justify-between border-b border-gray-200 dark:border-neutral-800/80 px-6 py-5 bg-white dark:bg-[#181816]">
              <div>
                <h2 className="text-lg font-extrabold text-gray-900 dark:text-white">Your FoodBox</h2>
                <p className="text-xs text-gray-400 mt-0.5">{totalSelections} {totalSelections === 1 ? "selection" : "selections"}</p>
              </div>
              <motion.button
                type="button"
                onClick={() => setIsOpen(false)}
                whileHover={{ scale: 1.1, rotate: 90 }}
                whileTap={{ scale: 0.92 }}
                className="rounded-full w-9 h-9 flex items-center justify-center bg-gray-50 hover:bg-gray-100 dark:bg-neutral-800 dark:hover:bg-neutral-750 text-gray-500 hover:text-gray-950 dark:text-gray-400 dark:hover:text-orange transition-colors"
                aria-label="Close cart"
              >
                <X className="h-5 w-5" />
              </motion.button>
            </div>

            {/* Scrollable Content */}
            <div className="flex-1 overflow-y-auto px-6 py-6 scrollbar-thin">
              <CartNotices />
              {loading ? <p role="status" className="text-sm">Loading your cart…</p> : !hasContent && (error || authUnavailable) ? null : !hasContent ? (
                /* Sleek Empty State */
                <div className="flex flex-col items-center justify-center py-20 text-center h-full">
                  <motion.div
                    initial={{ scale: 0.8, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ delay: 0.1, ...ease.spring }}
                    className="w-20 h-20 rounded-full bg-orange-50 dark:bg-orange-950/20 flex items-center justify-center text-brand-orange mb-6 shadow-[0_8px_20px_rgba(255,107,53,0.06)]"
                  >
                    <ShoppingBag className="w-10 h-10" />
                  </motion.div>
                  <h3 className="text-lg font-bold text-gray-900 dark:text-white">Your Box is Empty</h3>
                  <p className="mt-2 text-sm text-gray-500 dark:text-gray-400 max-w-xs leading-relaxed">
                    Choose from our collection of chef-curated meals to start cooking smarter!
                  </p>
                  <motion.div
                    whileHover={hoverLiftSm}
                    whileTap={tapPress}
                    className="mt-8"
                  >
                    <Link
                      to="/meal-kits"
                      onClick={() => setIsOpen(false)}
                      className="inline-flex items-center gap-2 px-6 py-3 bg-[#FF6B35] hover:bg-[#E85A24] text-white font-semibold text-sm rounded-xl shadow-[0_4px_14px_rgba(255,107,53,0.25)] transition-all duration-200"
                    >
                      Explore Meal Kits
                      <ArrowRight className="w-4 h-4" />
                    </Link>
                  </motion.div>
                </div>
              ) : (
                <>
                  {/* Cart Boxes & Items List */}
                  <ul className="space-y-4">
                    {boxes.map((box) => (
                      <motion.li
                        key={box.id}
                        initial={{ opacity: 0, y: 15 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="bg-white dark:bg-[#1A1A18] rounded-2xl border border-orange-200/70 dark:border-orange-900/40 p-4"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-bold text-gray-900 dark:text-white">{box.planName}</p>
                            <p className="text-xs text-gray-500">{(box.meals ?? []).reduce((s, m) => s + m.quantity, 0)} meals · {box.servings} servings</p>
                          </div>
                          <button type="button" disabled={busy} onClick={() => void removeBox(box.id)} className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20" aria-label={`Remove ${box.planName} box`}>
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                        <p className="mt-2 text-xs text-gray-600 dark:text-gray-300 line-clamp-2">{(box.meals ?? []).map((m) => `${m.quantity}× ${m.name}`).join(", ")}</p>
                        {box.issues?.length > 0 && <p className="mt-2 text-xs font-medium text-amber-800 dark:text-amber-200">{box.issues[0].message}</p>}
                        <p className="mt-2 font-extrabold text-sm text-[#FF6B35]">{box.totalMinor === null ? "—" : priceText(box.totalMinor)}</p>
                      </motion.li>
                    ))}
                    {items.map((item) => (
                      <motion.li
                        key={item.id}
                        initial={{ opacity: 0, y: 15 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="flex gap-4 bg-white dark:bg-[#1A1A18] rounded-2xl border border-gray-200/60 dark:border-neutral-800/80 p-4 shadow-[0_2px_8px_rgba(0,0,0,0.01)] hover:shadow-[0_4px_14px_rgba(0,0,0,0.02)] transition-shadow"
                      >
                        {item.kit.image && <img
                          src={item.kit.image}
                          alt={item.kit.name}
                          className="h-20 w-20 shrink-0 rounded-xl object-cover border border-gray-100 dark:border-neutral-800"
                          loading="lazy"
                        />}
                        <div className="flex min-w-0 flex-1 flex-col justify-between">
                          <div>
                            <h3 className="text-sm font-bold text-gray-900 dark:text-white line-clamp-1 leading-snug">
                              {item.kit.name}
                            </h3>
                            {item.unitAmountMinor !== null ? <LineBreakdown item={item} /> : <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">{item.label ?? item.sku}</p>}
                            <LineIssues line={item} />
                          </div>

                          <div className="mt-2 flex items-center justify-between gap-1.5">
                            <span className="font-extrabold text-sm text-[#FF6B35]">
                              {item.lineAmountMinor === null ? "—" : priceText(item.lineAmountMinor)}
                            </span>

                            {/* Quantity Controls */}
                            <div className="flex items-center gap-1.5 bg-gray-50 dark:bg-neutral-800/60 px-1.5 py-1 rounded-xl border border-gray-200 dark:border-neutral-700/30">
                              <motion.button
                                type="button"
                                whileTap={{ scale: 0.85 }}
                                onClick={() => item.quantity > 1 ? setQuantity(item.id, Math.min(item.quantity - 1, maxKits)) : void removeItem(item.id)}
                                aria-label={`Decrease ${item.kit.name} quantity`}
                                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-white disabled:opacity-40 dark:hover:bg-neutral-700 text-gray-500 hover:text-gray-900 dark:hover:text-white transition-colors"
                              >
                                <Minus className="h-3 w-3" />
                              </motion.button>
                              <span className="w-5 text-center text-xs font-bold text-gray-800 dark:text-gray-200">
                                {item.quantity}
                              </span>
                              <motion.button
                                type="button"
                                whileTap={{ scale: 0.85 }}
                                onClick={() => setQuantity(item.id, item.quantity + 1)}
                                aria-label={`Increase ${item.kit.name} quantity`}
                                disabled={item.quantity >= Math.min(maxKits, item.maxQuantity)}
                                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-white disabled:opacity-40 dark:hover:bg-neutral-700 text-gray-500 hover:text-gray-900 dark:hover:text-white transition-colors"
                              >
                                <Plus className="h-3 w-3" />
                              </motion.button>
                            </div>

                            <motion.button
                              type="button"
                              whileHover={{ scale: 1.1 }}
                              whileTap={{ scale: 0.9 }}
                              onClick={() => void removeItem(item.id)}
                              disabled={busy}
                              className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors"
                              aria-label={`Remove ${item.kit.name}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </motion.button>
                          </div>
                        </div>
                      </motion.li>
                    ))}
                  </ul>
                </>
              )}
            </div>

            {/* Footer Summary & Checkout */}
            {hasContent && (
              <div className="border-t border-gray-200 dark:border-neutral-800/80 px-6 py-6 bg-white dark:bg-[#181816]">
                {priced ? <div className={updating ? "opacity-60" : ""}><PriceBreakdown pricing={pricing} undecided={items.some(({ issues }) => issues.length > 0) || boxes.some(({ issues }) => issues?.length > 0)} /></div> : <p className="text-sm text-gray-700 dark:text-gray-300">{error ? "The total could not be calculated." : "Calculating…"}</p>}
                {coupon?.message && <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-300">{coupon.message}</p>}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-xs font-semibold text-gray-700 dark:text-gray-300">
                  <Link to="/cart" onClick={() => setIsOpen(false)} className="inline-flex min-h-9 items-center underline">View full cart</Link>
                  <ClearCart className="min-h-9 underline disabled:opacity-50" />
                </div>

                <motion.div
                  whileHover={hoverLiftSm}
                  whileTap={tapPress}
                  className="mt-5"
                >
                  <Link
                    to={canCheckout || updating ? "/checkout" : "/cart"}
                    onClick={() => setIsOpen(false)}
                    className="btn-primary block w-full text-center py-4 rounded-xl font-bold text-sm shadow-[0_6px_18px_rgba(255,107,53,0.3)] bg-gradient-to-r from-[#FF6B35] to-[#FF8C5A]"
                  >
                    {canCheckout || updating ? "Proceed to Checkout" : "Review your cart"}
                  </Link>
                </motion.div>
              </div>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
