import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Star, Clock, Users, Flame, ShoppingCart, Eye, Check, Package } from 'lucide-react';
import WishButton from './WishButton';
import { useCart } from '../../context/CartContext';
import { showsOldCatalogue } from '@/lib/cart-api';
import { availabilityText, diets, labelOf, notifyCatalogueChanged, priceText, spiceLabels } from '@/lib/catalogue';

/* ─── Spice color helpers ─────────────────────────── */
const spiceColor = (level) =>
  level >= 4 ? '#FF6B35' : level === 3 ? '#F59E0B' : '#16A34A';

const list = new Intl.ListFormat('en-IN', { type: 'disjunction' });

/**
 * One product. `kit.offer` is the serving size the price belongs to. Only a product with a single
 * size can go straight into the cart. For the others the customer picks the size first.
 */
export default function MealKitCard({ kit, categoryName = kit.categoryName ?? '', note }) {
  const { addItem, busy, loading } = useCart();
  const [added, setAdded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { offer, variants } = kit;
  const single = variants.length === 1;
  const servings = [...new Set(variants.map((variant) => variant.servings))].sort((a, b) => a - b);
  // A filter such as "4 servings" may leave only some sizes. The page then opens with the one shown here.
  const page = `/product/${kit.slug}${offer && kit.matching.length < variants.length ? `?size=${offer.id}` : ''}`;

  async function handleAdd(event) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await addItem(kit, { variantId: offer.id });
      setAdded(true);
    } catch (failure) {
      setError(failure.message);
      if (showsOldCatalogue(failure)) notifyCatalogueChanged();
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    if (!added) return;
    const timer = setTimeout(() => setAdded(false), 1600);
    return () => clearTimeout(timer);
  }, [added]);

  return (
    <motion.article
      onHoverStart={() => setHovered(true)}
      onHoverEnd={() => setHovered(false)}
      whileHover={{ y: -6 }}
      transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
      className="group relative flex flex-col bg-white rounded-[20px] overflow-hidden"
      style={{
        border: '1px solid rgba(0,0,0,0.07)',
        boxShadow: hovered
          ? '0 20px 60px rgba(0,0,0,0.10), 0 0 0 1px rgba(255,107,53,0.08)'
          : '0 2px 12px rgba(0,0,0,0.04)',
        transition: 'box-shadow 0.3s ease',
      }}
    >
      {/* ── Image ──────────────────────────────────── */}
      <Link to={page} tabIndex={-1} aria-hidden="true" className="block relative overflow-hidden bg-gray-50" style={{ aspectRatio: '4/3' }}>
        {/* Photo with zoom */}
        {kit.image ? <motion.img
          src={kit.image}
          alt=""
          loading="lazy"
          decoding="async"
          className="w-full h-full object-cover"
          animate={{ scale: hovered ? 1.06 : 1 }}
          transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
        /> : <Package className="absolute left-1/2 top-1/2 h-9 w-9 -translate-x-1/2 -translate-y-1/2 text-gray-300" aria-hidden="true" />}

        {/* Bottom gradient scrim */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent" />

        {/* Quick-view overlay */}
        <AnimatePresence>
          {hovered && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="absolute inset-0 flex items-center justify-center"
              style={{ background: 'rgba(0,0,0,0.22)', backdropFilter: 'blur(2px)' }}
            >
              <motion.span
                initial={{ scale: 0.88, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.88, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-bold text-white"
                style={{ background: 'rgba(255,255,255,0.18)', border: '1px solid rgba(255,255,255,0.35)', backdropFilter: 'blur(8px)' }}
              >
                <Eye className="w-3.5 h-3.5" />
                Quick View
              </motion.span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── Top-left: Spice badge ── */}
        <div
          className="absolute top-3 left-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold tracking-wide"
          style={{
            background: 'rgba(255,255,255,0.92)',
            backdropFilter: 'blur(8px)',
            color: spiceColor(kit.spiceLevel),
            boxShadow: '0 1px 6px rgba(0,0,0,0.08)',
          }}
        >
          🌶️ {spiceLabels[(kit.spiceLevel ?? 1) - 1]}
        </div>

        {/* ── Bottom-left: cook time chip ── */}
        <div
          className="absolute bottom-3 left-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold"
          style={{
            background: 'rgba(0,0,0,0.55)',
            backdropFilter: 'blur(6px)',
            color: 'white',
          }}
        >
          <Clock className="w-3 h-3" />
          {kit.cookTimeMinutes} min
        </div>
      </Link>
        {/* ── Top-right: Save / heart ── */}
        <WishButton kit={kit} onError={setError} className="absolute top-3 right-3 z-10 h-10 w-10 rounded-full" />



      {/* ── Body ────────────────────────────────────── */}
      <div className="flex flex-col flex-grow p-5">

        {/* Category + rating row */}
        <div className="flex items-center justify-between mb-2">
          {categoryName ? (
            <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">
              {categoryName}
            </span>
          ) : (
            <span />
          )}
          {kit.rating.count > 0 && (
            <span
              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md"
              style={{ background: '#FFF7ED', color: '#C2410C' }}
              aria-label={`Rated ${kit.rating.average.toFixed(1)} out of 5 in ${kit.rating.count} ${kit.rating.count === 1 ? 'review' : 'reviews'}`}
            >
              <Star className="w-3 h-3 fill-current" aria-hidden="true" />
              {kit.rating.average.toFixed(1)}
            </span>
          )}
        </div>

        {/* Title */}
        <Link to={page} className="block">
          <h3
            className="font-bold text-[0.95rem] leading-snug transition-colors duration-200"
            style={{ color: hovered ? '#FF6B35' : '#111827' }}
          >
            {kit.name}
          </h3>
        </Link>

        {/* Description */}
        <p className="mt-1.5 text-gray-600 text-xs leading-relaxed line-clamp-2 flex-grow">
          {note && <span className="mb-1 block font-semibold text-gray-800">{note}</span>}
          {kit.shortDescription}
        </p>

        {/* Meta pills */}
        <div className="mt-3 flex items-center gap-2 flex-wrap">
          <span
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold text-gray-500"
            style={{ background: '#F9FAFB', border: '1px solid #F3F4F6' }}
          >
            <Users className="w-3 h-3" />
            {list.format(servings.map(String))} serving{servings.length === 1 && servings[0] === 1 ? '' : 's'}
          </span>
          {kit.dietType !== "unspecified" && (
            <span
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold text-gray-500"
              style={{ background: '#F9FAFB', border: '1px solid #F3F4F6' }}
            >
              <Flame className="w-3 h-3" />
              {labelOf(diets, kit.dietType)}
            </span>
          )}
        </div>

        {/* Divider */}
        <div className="my-4 border-t border-gray-100" />

        {/* Price + CTA */}
        <div className="flex items-center justify-between gap-3">
          {/* Price block */}
          <div className="flex flex-col leading-none">
            <span className="text-[11px] font-semibold text-gray-600">{offer?.label}</span>
            <span className="mt-1 text-xl font-extrabold tracking-tight text-gray-900">
              {offer ? priceText(offer.priceMinor) : 'No price yet'}
            </span>
            {offer?.compareAtMinor && <s className="mt-1 text-xs text-gray-600"><span className="sr-only">Earlier price </span>{priceText(offer.compareAtMinor)}</s>}
          </div>

          {/* Add to Cart CTA */}
          {!kit.available ? <span className="text-right text-xs font-semibold text-gray-700">{availabilityText(kit.availability)}</span> : !single ? (
            <Link to={page} aria-label={`Choose size for ${kit.name}`} className="inline-flex min-h-10 min-w-[110px] items-center justify-center rounded-xl px-4 text-xs font-bold text-white"
              style={{ background: 'linear-gradient(135deg, #FF6B35, #FF8C5A)', boxShadow: '0 4px 14px rgba(255,107,53,0.35)' }}>Choose size</Link>
          ) : <motion.button
            type="button"
            onClick={handleAdd}
            disabled={!offer?.available || pending || busy || loading}
            aria-label={`Add ${kit.name} to your box`}
            whileTap={{ scale: 0.95 }}
            className="relative inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-white overflow-hidden disabled:opacity-55"
            style={{
              background: added
                ? 'linear-gradient(135deg, #16A34A, #15803D)'
                : 'linear-gradient(135deg, #FF6B35, #FF8C5A)',
              boxShadow: added
                ? '0 4px 14px rgba(22,163,74,0.35)'
                : '0 4px 14px rgba(255,107,53,0.35)',
              transition: 'background 0.3s ease, box-shadow 0.3s ease',
              minWidth: '110px',
              justifyContent: 'center',
            }}
          >
            <AnimatePresence mode="wait" initial={false}>
              {added ? (
                <motion.span
                  key="added"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ duration: 0.18 }}
                  className="flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" /> Added!
                </motion.span>
              ) : (
                <motion.span
                  key="add"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ duration: 0.18 }}
                  className="flex items-center gap-1.5"
                >
                  <ShoppingCart className="w-3.5 h-3.5" /> {pending ? "Checking…" : "Add to Box"}
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>}
        </div>
        {error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
      </div>

      {/* ── Brand-color bottom glow line on hover ── */}
      <motion.div
        animate={{ opacity: hovered ? 1 : 0, scaleX: hovered ? 1 : 0.6 }}
        transition={{ duration: 0.3 }}
        className="absolute bottom-0 left-0 right-0 h-[3px] rounded-b-[20px]"
        style={{
          background: 'linear-gradient(90deg, transparent 0%, #FF6B35 40%, #FF9A5C 60%, transparent 100%)',
        }}
      />
    </motion.article>
  );
}
