import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ChefHat, Clock, Flame, Gauge, Leaf, Package, Sparkles, Star } from "lucide-react";
import MealKitCard from "@/components/ui/MealKitCard";
import MealKitReviews from "@/components/ui/MealKitReviews";
import WishButton from "@/components/ui/WishButton";
import { JsonLd } from "@/components/seo/RouteSeo";
import { buildProductJsonLd } from "@/lib/seo";
import { cataloguePath, dietaryTags, diets, difficulties, labelOf, labelsOf, priceText, spiceLabels, useCatalogue } from "@/lib/catalogue";
import { servingsText } from "@/lib/line-price";
import { AllergenCard, NutritionCard } from "./FoodFacts";
import Gallery from "./Gallery";
import PinCheck from "@/components/delivery/PinCheck";
import PurchasePanel, { AddButton } from "./PurchasePanel";
import { usePurchase } from "./use-purchase";

const card = "rounded-3xl border border-gray-200/80 bg-white p-6 shadow-[0_2px_12px_rgba(0,0,0,0.03)] sm:p-8";
const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const units = { pc: ["piece", "pieces"], pack: ["pack", "packs"] };
const amountText = (amount, unit) => `${number.format(amount)} ${units[unit]?.[amount === 1 ? 0 : 1] ?? unit}`;

function Fact({ icon: Icon, label, value }) {
  return (
    <div className="rounded-xl border border-gray-200/80 bg-white p-3">
      <dt className="text-xs font-medium text-gray-600">{label}</dt>
      <dd className="mt-0.5 flex items-center gap-1.5 text-sm font-bold text-gray-900"><Icon className="h-4 w-4 shrink-0 text-cta" aria-hidden="true" />{value}</dd>
    </div>
  );
}

function Related({ kit }) {
  const { data } = useCatalogue(`/products/${kit.slug}/related?limit=4`);
  if (!data?.length) return null;
  return (
    <section aria-labelledby="related-title" className="mx-auto max-w-7xl px-5 py-12 sm:px-6 lg:px-8">
      <h2 id="related-title" className="mb-6 text-2xl font-extrabold text-gray-900">You may also like</h2>
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">{data.map((entry) => <MealKitCard key={entry.id} kit={entry} note={entry.reason} />)}</div>
    </section>
  );
}

/** Follows the visitor while the main button is out of sight. It lives in the body, because the page transition would hold it back. */
function StickySummary({ kit, purchase, visible }) {
  const { choice, variant, subtotalMinor } = purchase;
  const extras = Object.keys(choice.extras).length;
  return createPortal(
    <AnimatePresence>
      {visible && variant && (
        <motion.section
          aria-label="Selection summary" initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }} transition={{ type: "spring", stiffness: 350, damping: 32 }}
          className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 text-gray-900 shadow-[0_-8px_32px_rgba(0,0,0,0.08)] backdrop-blur-xl sm:px-6"
        >
          <div className="mx-auto flex max-w-7xl items-center gap-4">
            {kit.photos[0] && <img src={kit.photos[0].url} alt="" className="hidden h-12 w-12 rounded-xl object-cover sm:block" />}
            <div className="min-w-0 flex-1">
              <p className="hidden truncate text-sm font-bold sm:block">{kit.name}</p>
              <p className="truncate text-xs text-gray-700">{variant.label}{choice.quantity > 1 && ` · ${choice.quantity} kits`}{extras > 0 && ` · ${extras} ${extras === 1 ? "extra" : "extras"}`}</p>
              <p className="text-lg font-extrabold leading-tight sm:hidden">{priceText(subtotalMinor)}</p>
            </div>
            <p className="hidden text-xl font-extrabold sm:block">{priceText(subtotalMinor)}</p>
            <AddButton purchase={purchase} className="h-11 rounded-xl px-5 text-sm" />
          </div>
        </motion.section>
      )}
    </AnimatePresence>, document.body);
}

export default function ProductView({ kit, preview = false }) {
  const purchase = usePurchase(kit, { preview });
  const { choice, variant, quote } = purchase;
  const button = useRef(null);
  const [sticky, setSticky] = useState(false);
  const [wishError, setWishError] = useState("");
  const hasPrice = Boolean(variant);
  const productLd = !preview ? buildProductJsonLd(kit, typeof window !== "undefined" ? window.location.origin : undefined) : null;
  useEffect(() => {
    if (!button.current) return;
    const observer = new IntersectionObserver(([entry]) => setSticky(!entry.isIntersecting));
    observer.observe(button.current);
    return () => observer.disconnect();
  }, [hasPrice]);

  const chosenExtras = kit.addOns.filter(({ id }) => choice.extras[id]);
  const shown = variant ?? kit.variants[0];
  const [category] = kit.categories;
  const tags = labelsOf(dietaryTags, kit.dietaryTags);
  const fade = (delay) => ({ initial: { opacity: 0, y: 20 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.5, delay, ease: [0.22, 1, 0.36, 1] } });

  return (
    <div className="relative min-h-screen overflow-hidden bg-canvas pb-24">
      {productLd && <JsonLd data={productLd} />}
      <div className="pointer-events-none absolute right-0 top-0 h-[500px] w-[600px] max-w-full" style={{ background: "radial-gradient(ellipse at 80% 20%, rgba(255,107,53,0.06) 0%, transparent 60%)" }} />

      <section className="relative z-10 px-5 pb-10 pt-20 sm:px-6 lg:px-8 lg:pt-24">
        <div className="mx-auto max-w-7xl">
          <motion.nav {...fade(0)} aria-label="Breadcrumb" className="mb-5 text-xs font-semibold text-gray-600">
            <ol className="flex flex-wrap items-center gap-2">
              <li><Link className="hover:text-gray-900" to="/">Home</Link></li>
              <li className="flex gap-2"><span aria-hidden="true">/</span><Link className="hover:text-gray-900" to="/meal-kits">Meal Kits</Link></li>
              {category && <li className="flex gap-2"><span aria-hidden="true">/</span><Link className="hover:text-gray-900" to={cataloguePath({ category: [category.slug] })}>{category.name}</Link></li>}
              <li className="flex min-w-0 gap-2 text-gray-900"><span aria-hidden="true">/</span><span aria-current="page" className="truncate">{kit.name}</span></li>
            </ol>
          </motion.nav>

          <div className="grid items-start gap-8 lg:grid-cols-[1.1fr_0.9fr] lg:gap-14">
            <div className="order-2 min-w-0 lg:order-1">
              <motion.div {...fade(0.1)}>
                {kit.featured && (
                  <p className="mb-3.5 inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-bold text-orange-800"><Sparkles size={12} aria-hidden="true" /> Chosen by FOODBOX</p>
                )}
                <h1 className="mb-3.5 text-[clamp(2.1rem,3.8vw,3.1rem)] font-extrabold leading-[1.08] tracking-tight text-gray-900">{kit.name}</h1>
                {kit.rating.count > 0 && (
                  <a href="#reviews" className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-gray-900 underline-offset-4 hover:underline">
                    <Star className="h-4 w-4 fill-amber-400 text-amber-500" aria-hidden="true" />{kit.rating.average.toFixed(1)} out of 5 · {kit.rating.count} {kit.rating.count === 1 ? "review" : "reviews"}
                  </a>
                )}
                <p className="mb-6 max-w-xl text-[0.95rem] leading-relaxed text-gray-700">{kit.description}</p>
              </motion.div>
              <motion.dl {...fade(0.2)} className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Fact icon={Clock} label={kit.recipe.prepMinutes ? "Prepare and cook" : "Cooking time"} value={`${kit.recipe.cookMinutes + (kit.recipe.prepMinutes ?? 0)} min`} />
                <Fact icon={Flame} label="Spice" value={spiceLabels[kit.spiceLevel - 1]} />
                <Fact icon={Leaf} label="Diet" value={kit.dietType === "unspecified" ? "Not listed" : labelOf(diets, kit.dietType)} />
                <Fact icon={Gauge} label="Difficulty" value={kit.difficulty ? labelOf(difficulties, kit.difficulty) : "Not listed"} />
              </motion.dl>
              {tags && <p className="mb-6 text-sm text-gray-700"><strong className="text-gray-900">Also:</strong> {tags}</p>}
              <motion.div {...fade(0.25)}><PurchasePanel kit={kit} purchase={purchase} buttonRef={button} /></motion.div>
              {!preview && <section aria-labelledby="delivery-check" className="mt-4 rounded-3xl border border-gray-200 bg-white p-5 text-gray-900 sm:p-6"><h2 id="delivery-check" className="mb-3 text-sm font-bold">Delivery to your PIN code</h2><PinCheck /></section>}
            </div>
            <motion.div {...fade(0.1)} className="order-1 mx-auto w-full max-w-[480px] lg:sticky lg:top-24 lg:order-2 lg:mx-0 lg:max-w-none">
              <Gallery photos={kit.photos} name={kit.name} />
              {!preview && <WishButton kit={kit} showLabel onError={setWishError} className="mt-4 min-h-11 rounded-2xl border border-gray-200 px-5" />}
              {wishError && <p role="alert" className="mt-2 text-sm text-red-700">{wishError}</p>}
            </motion.div>
          </div>
        </div>
      </section>

      <section className="relative z-10 px-5 py-10 sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl items-start gap-8 lg:grid-cols-12">
          <div className="space-y-8 lg:col-span-5">
            <section className={card} aria-labelledby="ingredients-title">
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-100 pb-4">
                <h2 id="ingredients-title" className="text-xl font-bold tracking-tight text-gray-900">Ingredients</h2>
                {shown && <p className="text-sm text-gray-700">In one kit for {servingsText(shown.servings)}</p>}
              </div>
              <ul>
                {shown?.ingredients.map(({ name, amount, exactAmount, unit, note }) => (
                  <li key={name} className="flex justify-between gap-4 border-b border-gray-100 py-3 text-sm last:border-0">
                    <span className="font-medium text-gray-900">{name}{note && <span className="block text-xs font-normal text-gray-600">{note}</span>}</span>
                    <span className="shrink-0 text-right tabular-nums text-gray-800">{amountText(amount, unit)}{exactAmount && <span className="block text-xs text-gray-600">The recipe uses {number.format(exactAmount)}</span>}</span>
                  </li>
                ))}
              </ul>
            </section>
            <AllergenCard kit={kit} extras={chosenExtras} />
          </div>

          <div className="space-y-8 lg:col-span-7">
            <NutritionCard kit={kit} variant={variant} quote={quote} hasExtras={chosenExtras.length > 0} />
            <section aria-labelledby="steps-title" className="relative overflow-hidden rounded-3xl bg-gray-950 p-6 text-white shadow-xl sm:p-10">
              <div className="pointer-events-none absolute right-0 top-0 h-[300px] w-[400px] max-w-full" style={{ background: "radial-gradient(circle at 80% 0%, rgba(255,107,53,0.1) 0%, transparent 65%)" }} />
              <div className="relative z-10">
                <div className="mb-8 flex items-center gap-4 border-b border-white/10 pb-5">
                  <ChefHat className="h-8 w-8 shrink-0 text-cta" aria-hidden="true" />
                  <h2 id="steps-title" className="text-2xl font-extrabold tracking-tight">Simple Cooking Steps</h2>
                </div>
                {kit.recipe.equipment.length > 0 && <p className="mb-6 text-sm text-gray-300"><strong className="text-white">You need:</strong> {kit.recipe.equipment.join(", ")}</p>}
                <ol className="space-y-7">
                  {kit.recipe.steps.map(({ text, minutes, note, image }, index) => (
                    <li key={index} className="flex gap-5">
                      <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/5 text-xs font-bold">{index + 1}</span>
                      <div className="min-w-0 pt-1 text-sm leading-relaxed text-gray-200">
                        <p>{text}{minutes && <span className="ml-2 whitespace-nowrap text-gray-400">about {minutes} min</span>}</p>
                        {note && <p className="mt-1 text-gray-400">{note}</p>}
                        {image && <img src={image} alt="" loading="lazy" className="mt-3 max-h-60 rounded-2xl object-cover" />}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </section>
            <section className={card} aria-labelledby="box-title">
              <h2 id="box-title" className="mb-4 flex items-center gap-2 text-lg font-bold tracking-tight text-gray-900"><Package className="h-5 w-5 text-cta" aria-hidden="true" /> What's Included In Your Box</h2>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-gray-700">
                <li>The ingredients listed on this page, measured for your serving size</li>
                <li>A recipe guide with {kit.recipe.steps.length} {kit.recipe.steps.length === 1 ? "step" : "steps"}</li>
                {chosenExtras.map(({ id, name }) => <li key={id}>{name}{choice.extras[id].quantity > 1 && ` × ${choice.extras[id].quantity}`}</li>)}
              </ul>
            </section>
          </div>
        </div>
      </section>

      {!preview && <><Related kit={kit} /><div id="reviews" className="scroll-mt-24 px-5"><MealKitReviews kit={kit} /></div></>}
      <StickySummary kit={kit} purchase={purchase} visible={sticky && !preview} />
    </div>
  );
}
