import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Package, ShoppingBag } from "lucide-react";
import CartNotices from "@/components/cart/CartNotices";
import ClearCart from "@/components/cart/ClearCart";
import CouponForm from "@/components/cart/CouponForm";
import EditLine from "@/components/cart/EditLine";
import LineBreakdown from "@/components/cart/LineBreakdown";
import LineIssues from "@/components/cart/LineIssues";
import PriceBreakdown from "@/components/cart/PriceBreakdown";
import QuantityField from "@/components/cart/QuantityField";
import PinCheck from "@/components/delivery/PinCheck";
import { useCart } from "@/context/CartContext";
import { lineStates } from "@/lib/cart-labels";
import { labelOf, priceText } from "@/lib/catalogue";
import { rememberWish } from "@/lib/wish-intent";

const panel = "rounded-3xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-gray-900 sm:p-6";
const quiet = "min-h-11 text-sm font-semibold underline-offset-4 hover:underline disabled:opacity-50";
const tone = (state) => state === "VALID" ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
  : ["PRICE_CHANGED", "REVIEW_REQUIRED", "UNCHECKED"].includes(state) ? "bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100" : "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200";

function Line({ line, onEdit, onRemove }) {
  const { busy, setQuantity, saveForLater, isGuest } = useCart();
  const navigate = useNavigate();
  const { kit } = line, page = kit.slug && `/product/${kit.slug}?size=${encodeURIComponent(line.sku)}`;
  function later() {
    if (!isGuest) return void saveForLater(line);
    rememberWish(kit);
    navigate("/login", { state: { next: "/cart", notice: "Sign in to save this meal for later. Your cart comes with you." } });
  }
  return (
    <li className={panel} aria-label={kit.name}>
      <div className="flex flex-wrap gap-4 sm:flex-nowrap">
        {kit.image ? <img src={kit.image} alt="" loading="lazy" className="h-24 w-24 shrink-0 rounded-2xl object-cover sm:h-28 sm:w-28" />
          : <span className="flex h-24 w-24 shrink-0 items-center justify-center rounded-2xl bg-gray-100 dark:bg-gray-800"><Package className="h-8 w-8 text-gray-500" aria-hidden="true" /></span>}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h2 className="min-w-0 break-words text-lg font-extrabold">{page ? <Link to={page} className="hover:underline">{kit.name}</Link> : kit.name}</h2>
            <span className={`rounded-lg px-2.5 py-1 text-xs font-bold ${tone(line.state)}`}>{line.state === "UNCHECKED" ? "Not checked yet" : labelOf(lineStates, line.state)}</span>
          </div>
          {line.unitAmountMinor !== null ? <LineBreakdown item={line} /> : <p className="mt-1 text-xs text-gray-700 dark:text-gray-300">{line.label ?? line.sku}</p>}
          <LineIssues line={line} />
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-gray-100 pt-3 dark:border-gray-800">
        <QuantityField line={line} onChange={(quantity) => setQuantity(line.id, quantity)} />
        <div className="flex flex-wrap items-center gap-x-5">
          {kit.slug && <button type="button" className={quiet} disabled={busy} onClick={() => onEdit(line.id)} aria-label={`Edit ${kit.name}`}>Edit</button>}
          {kit.slug && <button type="button" className={quiet} disabled={busy} onClick={later} aria-label={`Save ${kit.name} for later`}>Save for later</button>}
          <button type="button" className={`${quiet} text-red-700 dark:text-red-300`} disabled={busy} onClick={() => onRemove(line.id)} aria-label={`Remove ${kit.name}`}>Remove</button>
        </div>
        <p className="ml-auto text-lg font-extrabold tabular-nums">{line.lineAmountMinor === null ? "—" : priceText(line.lineAmountMinor)}</p>
      </div>
    </li>
  );
}

function BoxLine({ box, onRemove }) {
  const { busy, acceptBox } = useCart();
  const mealCount = (box.meals ?? []).reduce((sum, m) => sum + m.quantity, 0);
  const priceChanged = box.issues?.some(({ code }) => code === "PRICE_CHANGED") && box.totalMinor !== null;
  const hasIssues = Boolean(box.issues?.length);
  return (
    <li className={panel} aria-label={`${box.planName} meal box`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-extrabold">{box.planName}</h2>
            <span className="rounded-lg bg-brand-orange/15 px-2.5 py-0.5 text-xs font-bold text-brand-orange">Meal Box</span>
          </div>
          <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">
            {mealCount} {mealCount === 1 ? "meal" : "meals"} · {box.servings} {box.servings === 1 ? "serving" : "servings"}
            {box.week && ` · ${box.week.title} (${box.week.startDate} to ${box.week.endDate})`}
          </p>
        </div>
        <span className={`rounded-lg px-2.5 py-1 text-xs font-bold ${hasIssues ? "bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100" : "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"}`}>
          {hasIssues ? "Review needed" : "Ready"}
        </span>
      </div>
      <ul className="mt-3 space-y-1.5 border-t border-gray-100 pt-3 text-sm dark:border-gray-800">
        {(box.meals ?? []).map((meal) => (
          <li key={meal.productId} className="flex flex-wrap justify-between gap-2">
            <span>{meal.quantity}× {meal.name}{meal.label ? ` (${meal.label})` : ""}{meal.addOns?.length ? ` + ${meal.addOns.map((a) => `${a.quantity}× ${a.name}`).join(", ")}` : ""}</span>
            {meal.premiumMinor > 0 && <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">+{priceText(meal.premiumMinor * meal.quantity)}</span>}
          </li>
        ))}
      </ul>
      {hasIssues && (
        <ul className="mt-3 space-y-1 rounded-xl bg-amber-50 p-3 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
          {box.issues.map(({ code, message }, i) => <li key={`${code}-${i}`}>{message}</li>)}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-gray-100 pt-3 dark:border-gray-800">
        <div className="flex flex-wrap items-center gap-x-5">
          <Link to={`/build-your-box?plan=${encodeURIComponent(box.planId)}&menu=${encodeURIComponent(box.menuId)}`} className={quiet}>Build another</Link>
          {priceChanged && (
            <button type="button" className={`${quiet} text-amber-800 dark:text-amber-200`} disabled={busy} onClick={() => acceptBox(box)}>
              Accept {priceText(box.totalMinor)}
            </button>
          )}
          <button type="button" className={`${quiet} text-red-700 dark:text-red-300`} disabled={busy} onClick={() => onRemove(box.id)} aria-label={`Remove ${box.planName} box`}>
            Remove box
          </button>
        </div>
        <p className="ml-auto text-lg font-extrabold tabular-nums">{box.totalMinor === null ? "—" : priceText(box.totalMinor)}</p>
      </div>
    </li>
  );
}

function Summary() {
  const { items, boxes, pricing, priced, canCheckout, updating, issues, isGuest, error } = useCart();
  const open = issues.filter(({ code }) => code !== "SHARED_INGREDIENTS");
  const undecided = items.some(({ issues: problems }) => problems.length > 0) || boxes.some(({ issues: problems }) => problems?.length > 0);
  return (
    <aside className={`${panel} lg:sticky lg:top-24`} aria-label="Cart summary">
      <h2 className="mb-3 text-lg font-extrabold">Summary</h2>
      <CouponForm />
      {priced ? <div className={updating ? "opacity-60" : ""}><PriceBreakdown pricing={pricing} undecided={undecided} /></div> : <p className="text-sm">{error ? "The total could not be calculated." : "Calculating…"}</p>}
      <p className="mt-3 text-xs text-gray-700 dark:text-gray-300">This is the price of the meal kits now. The delivery fee follows at the checkout, and nothing is reserved before you confirm your review there.</p>
      <details className="mt-3 rounded-xl border border-gray-200 p-3 text-sm dark:border-gray-700"><summary className="min-h-6 cursor-pointer font-semibold">Check delivery to your PIN code</summary><div className="mt-3"><PinCheck /></div></details>
      <p role="status" className="mt-3 text-sm font-medium text-amber-900 dark:text-amber-200">{updating ? "Updating…" : open.map(({ message }) => message).join(" ")}</p>
      {canCheckout ? <Link to="/checkout" className="btn-primary mt-4 block w-full py-4 text-center">Proceed to Checkout</Link>
        : <button type="button" disabled className="btn-primary mt-4 block w-full py-4 text-center opacity-50">{undecided ? "Review your selections first" : "Proceed to Checkout"}</button>}
      {isGuest && <p className="mt-3 text-xs text-gray-700 dark:text-gray-300">You sign in at the checkout. Your cart is saved in this browser until then.</p>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><Link to="/meal-kits" className={`${quiet} inline-flex items-center`}>Continue shopping</Link><ClearCart className={quiet} /></div>
    </aside>
  );
}

export default function CartPage() {
  const cart = useCart();
  const [editing, setEditing] = useState(null);
  const heading = useRef(null);
  const line = cart.items.find(({ id }) => id === editing);
  const hasContent = cart.items.length > 0 || cart.boxes.length > 0;
  async function remove(id) {
    // The button goes away with its line, so the focus needs another place.
    if (await cart.removeItem(id)) heading.current?.focus();
  }
  async function removeBox(id) {
    if (await cart.removeBox(id)) heading.current?.focus();
  }
  const failed = Boolean(cart.error || cart.authUnavailable);
  return (
    <div data-dark-mode-top className="min-h-screen bg-brand-cream px-4 py-28 text-gray-900 dark:bg-gray-950 dark:text-white sm:px-5">
      <div className="mx-auto max-w-6xl">
        <h1 ref={heading} tabIndex={-1} className="mb-1 text-4xl font-extrabold focus:outline-none">Your cart</h1>
        <p className="mb-6 text-sm text-gray-700 dark:text-gray-300">{!cart.loading && !(failed && !hasContent) && `${cart.itemCount} ${cart.itemCount === 1 ? "meal" : "meals"}${cart.boxes.length ? ` · ${cart.boxes.length} ${cart.boxes.length === 1 ? "box" : "boxes"}` : ""}`}</p>
        <CartNotices />
        {cart.loading ? <p role="status">Loading your cart…</p> : hasContent ? (
          <div className="grid items-start gap-6 lg:grid-cols-[1.6fr_1fr]">
            <ul className="min-w-0 space-y-4" aria-label="Selections">
              {cart.boxes.map((box) => <BoxLine key={box.id} box={box} onRemove={removeBox} />)}
              {cart.items.map((item) => <Line key={item.id} line={item} onEdit={setEditing} onRemove={remove} />)}
            </ul>
            <Summary />
          </div>
        ) : !failed && (
          <div className={`${panel} space-y-4 text-center`}>
            <ShoppingBag className="mx-auto h-9 w-9" aria-hidden="true" />
            <p className="font-semibold">Your cart is empty.</p>
            <div className="flex flex-wrap justify-center gap-3">
              <Link to="/meal-kits" className="btn-primary">Browse meal kits</Link>
              <Link to="/build-your-box" className="btn-secondary">Build a meal box</Link>
            </div>
          </div>
        )}
      </div>
      {line?.kit.slug && <EditLine key={line.id} line={line} onClose={() => setEditing(null)} />}
    </div>
  );
}
