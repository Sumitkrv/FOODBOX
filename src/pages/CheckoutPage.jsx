import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { CalendarClock, MapPin, Package, ShoppingBag, TimerOff } from "lucide-react";
import { AddressForm } from "@/components/account/AddressBook";
import CartNotices from "@/components/cart/CartNotices";
import CouponForm from "@/components/cart/CouponForm";
import PriceBreakdown from "@/components/cart/PriceBreakdown";
import HeldCheckout from "@/components/checkout/HeldCheckout";
import OrderItems from "@/components/checkout/OrderItems";
import SlotPicker from "@/components/checkout/SlotPicker";
import { PinAnswer } from "@/components/delivery/PinCheck";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { useAuth } from "@/context/auth-context";
import { useCart } from "@/context/CartContext";
import { privateGet, privateWrite } from "@/lib/auth-client";
import { priceText, useCatalogue } from "@/lib/catalogue";
import { quoteChanges, sessionPattern, stepFor, steps } from "@/lib/checkout-steps";
import { addressLine, addressName, longDayText, windowText } from "@/lib/delivery-labels";
import { newKey } from "@/lib/guest-cart";
import { confirmationPath, orderPath } from "@/lib/orders";
import { useOnlinePayment } from "@/lib/use-online-payment";

const panel = "rounded-3xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-gray-900 sm:p-8";
const alertBox = "mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200";
const noteBox = "mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100";
const again = "font-semibold underline";
/** An answer with the moment it arrived, which the countdown starts from. */
const stamped = (data) => ({ data, receivedAt: Date.now() });

function Frame({ children }) {
  return (
    <div data-dark-mode-top className="min-h-screen bg-brand-cream px-4 py-28 text-gray-900 dark:bg-gray-950 dark:text-white sm:px-5">
      <div className="mx-auto max-w-6xl"><h1 className="mb-6 text-4xl font-extrabold">Checkout</h1>{children}</div>
    </div>
  );
}

function Progress({ step, onStep }) {
  return (
    <ol className="mb-6 flex flex-wrap gap-2 text-sm font-semibold sm:gap-3" aria-label="Checkout progress">
      {steps.map((label, index) => (
        <li key={label} aria-current={index === step ? "step" : undefined}>
          {index < step && onStep ? <button type="button" onClick={() => onStep(index)} className="min-h-11 rounded-full bg-emerald-100 px-4 text-emerald-950 hover:underline dark:bg-emerald-950 dark:text-emerald-100">{index + 1}. {label}</button>
            : <span className={`flex min-h-11 items-center rounded-full px-4 ${index === step ? "bg-cta text-white" : "bg-white text-gray-700 dark:bg-gray-800 dark:text-gray-200"}`}>{index + 1}. {label}</span>}
        </li>
      ))}
    </ol>
  );
}

const move = { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0 } };
function Layout({ id, children, summary }) {
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1.5fr_1fr]">
      <AnimatePresence mode="wait"><motion.section key={id} className={`${panel} min-w-0`} {...move}>{children}</motion.section></AnimatePresence>
      <aside className={`${panel} min-w-0 lg:sticky lg:top-24`} aria-label="Order summary"><h2 className="mb-3 text-lg font-extrabold">Order summary</h2>{summary}</aside>
    </div>
  );
}

/* ---------- Steps 1 to 3: nothing is reserved yet ---------- */

function AddressStep({ addresses, address, onChoose, onNext }) {
  const [form, setForm] = useState(null);
  const answer = useCatalogue(address ? `/delivery/serviceability?pincode=${address.postalCode}` : null, { live: true, fresh: true });
  const list = addresses.data ?? [];
  return (
    <div className="space-y-5">
      <h2 className="flex items-center gap-2 text-xl font-extrabold"><MapPin className="h-5 w-5 text-cta" aria-hidden="true" /> Where should we deliver?</h2>
      {addresses.pending && <p role="status">Loading addresses…</p>}
      {addresses.error && <CatalogueError error={addresses.error} retry={addresses.reload} />}
      {list.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="sr-only">Delivery address</legend>
          {list.map((item) => (
            <div key={item.id} className={`flex flex-wrap items-start gap-3 rounded-2xl border p-3 text-sm ${item.id === address?.id ? "border-cta bg-orange-50 dark:bg-orange-950/30" : "border-gray-200 dark:border-gray-700"}`}>
              <label className="flex min-w-0 flex-1 cursor-pointer gap-3">
                <input type="radio" name="delivery-address" className="mt-0.5" checked={item.id === address?.id} onChange={() => onChoose(item)} />
                <span className="min-w-0 break-words"><strong>{addressName(item)}</strong>{item.isDefault && " · Default"}<br />{item.recipientName} · {item.phone}<br />{addressLine(item)}</span>
              </label>
              <button type="button" className="min-h-11 font-semibold underline" onClick={() => setForm(item)} aria-label={`Edit ${addressName(item)}`}>Edit</button>
            </div>
          ))}
        </fieldset>
      )}
      {address && !form && <PinAnswer pin={address.postalCode} />}
      {form ? <AddressForm key={form.id ?? "new"} record={form === "new" ? null : form} onCancel={() => setForm(null)} onSaved={(saved) => { setForm(null); onChoose(saved); addresses.reload(); }} />
        : <button type="button" className="btn-secondary" onClick={() => setForm("new")}>Add delivery address</button>}
      <div><button type="button" className="btn-primary disabled:opacity-50" disabled={!address || Boolean(form) || answer.data?.status !== "SERVICEABLE"} onClick={onNext}>Continue to delivery time</button></div>
    </div>
  );
}

function Review({ quote, changes, address, busy, onBack, onConfirm }) {
  const { data, error, isFetching, refetch } = quote;
  return (
    <div className="space-y-5">
      <h2 className="flex items-center gap-2 text-xl font-extrabold"><Package className="h-5 w-5 text-cta" aria-hidden="true" /> Review your box</h2>
      {changes?.length > 0 && <div role="alert" className={noteBox}><p className="font-bold">Something changed since you last looked. Nothing was reserved.</p><ul className="mt-1 list-disc pl-5">{changes.map((text) => <li key={text}>{text}</li>)}</ul></div>}
      {error && !isFetching && <CatalogueError error={error} retry={() => void refetch()} />}
      {isFetching && !data && <p role="status">Checking prices and availability…</p>}
      {data && (
        <>
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div className="min-w-0"><dt className="font-bold">Address</dt><dd className="break-words">{data.address.recipientName}, {addressLine(data.address)}</dd><dd><button type="button" className={`${again} min-h-9`} onClick={() => onBack(0)}>Change the address</button></dd></div>
            <div><dt className="font-bold">Delivery</dt><dd>{longDayText(data.slot.date)}, {windowText(data.slot)}</dd><dd><button type="button" className={`${again} min-h-9`} onClick={() => onBack(1)}>Change the time</button></dd></div>
          </dl>
          <OrderItems items={data.items} />
          <Link to="/cart" className={`${again} inline-flex min-h-9 items-center text-sm`}>Edit your cart</Link>
        </>
      )}
      {data?.paymentMethods.length === 0 && <p role="alert" className={noteBox}>Ordering is not open yet, because no way to pay is available. Your cart is saved, and nothing was reserved.</p>}
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => onBack(1)}>Back</button>
        <button type="button" className="btn-primary disabled:opacity-50" disabled={!data || !data.paymentMethods.length || !address || busy || isFetching} onClick={onConfirm}>{busy ? "Reserving…" : data ? `Reserve and continue · ${priceText(data.pricing.totalMinor)}` : "Reserve and continue"}</button>
      </div>
      {data && <p className="text-xs text-gray-600 dark:text-gray-400">The next step keeps your ingredients and your delivery place for {Math.round(data.holdSeconds / 60)} minutes. It is not an order yet, and nothing is charged.</p>}
    </div>
  );
}

function Chooser({ start, onHeld }) {
  const { user } = useAuth();
  const cart = useCart();
  const client = useQueryClient();
  const addresses = useCatalogue("/users/me/addresses", { privateAccess: true, live: true, scope: user.id });
  const [step, setStep] = useState(start ? 2 : 0);
  const [addressId, setAddressId] = useState(start?.addressId ?? "");
  const [slot, setSlot] = useState(start?.slot ?? null);
  const [date, setDate] = useState(start?.slot?.date ?? "");
  const [notice, setNotice] = useState("");
  const [changes, setChanges] = useState(null);
  const [action, setAction] = useState({});
  const working = useRef(false);
  const request = useRef({});

  const address = addresses.data?.find(({ id }) => id === addressId) ?? addresses.data?.find(({ isDefault }) => isDefault) ?? addresses.data?.[0];
  const ready = Boolean(step === 2 && address && slot && cart.canCheckout);
  // The versions are part of the key, so an edited cart or address is priced again.
  const wanted = ready ? { addressId: address.id, slotId: slot.id, version: cart.version } : null;
  const quoteKey = ["private", user.id, "checkout-quote", wanted, address?.version];
  const quote = useQuery({ queryKey: quoteKey, queryFn: ({ signal }) => privateWrite("/checkout/quote", "POST", wanted, { signal }), enabled: ready, staleTime: 60_000, gcTime: 0 });
  const shown = action.error ?? (step === 2 && !quote.isFetching ? quote.error : null), helper = shown && stepFor(shown.code);

  function go(next) {
    setStep(next);
    setAction({});
    setChanges(null);
    window.scrollTo({ top: 0 });
  }
  function choose(next) {
    if (slot && address && next.postalCode !== address.postalCode) {
      setSlot(null);
      setDate("");
      setNotice("The delivery time was cleared, because this address has another PIN code. Choose it again.");
    }
    setAddressId(next.id);
    setAction({});
  }

  async function prepare() {
    if (!quote.data || working.current) return;
    working.current = true;
    setAction({ pending: true });
    setChanges(null);
    const body = { ...wanted, fingerprint: quote.data.fingerprint };
    // After a lost answer the same request keeps its key, so nothing is reserved twice.
    if (request.current.text !== JSON.stringify(body)) request.current = { text: JSON.stringify(body), key: newKey() };
    try {
      onHeld(await privateWrite("/checkout/sessions", "POST", body, { idempotencyKey: request.current.key }));
      cart.reload();
    } catch (error) {
      if (error.status !== 0 && error.status < 500) request.current = {};
      if (error.code === "QUOTE_CHANGED" && error.current) {
        setChanges(quoteChanges(quote.data, error.current));
        client.setQueryData(quoteKey, error.current);
        setAction({});
      } else {
        setAction({ error });
        if (error.status === 409 || error.status === 422) cart.reload();
      }
    } finally {
      working.current = false;
      setAction((state) => ({ ...state, pending: false }));
    }
  }

  const summary = quote.data && step === 2 ? <PriceBreakdown pricing={quote.data.pricing} deliveryKnown charge={quote.data.charge} /> : (
    <>
      <PriceBreakdown pricing={cart.pricing} undecided={cart.items.some(({ issues }) => issues.length > 0)} />
      <p className="mt-3 text-xs text-gray-700 dark:text-gray-300">The delivery fee and the final total follow in the review.</p>
    </>
  );
  return (
    <>
      <Progress step={step} onStep={go} />
      <CartNotices />
      {cart.issues.length > 0 && <p role="alert" className={noteBox}>{cart.issues.map(({ message }) => message).join(" ")} <Link to="/cart" className={again}>Open your cart</Link></p>}
      {shown && (action.error || helper !== null) && (
        <p role="alert" className={alertBox}>{shown.message}{" "}
          {helper === 0 && <button type="button" className={again} onClick={() => go(0)}>Choose another address</button>}
          {helper === 1 && <button type="button" className={again} onClick={() => { setSlot(null); go(1); }}>Choose another time</button>}
          {helper === "cart" && <Link to="/cart" className={again}>Open your cart</Link>}
        </p>
      )}
      <Layout id={step} summary={<><OrderItems items={cart.items} /><CouponForm onChange={() => setChanges(null)} />{summary}</>}>
        {step === 0 ? <AddressStep addresses={addresses} address={address} onChoose={choose} onNext={() => go(1)} />
          : step === 1 && address ? (
            <div className="space-y-5">
              <h2 className="flex items-center gap-2 text-xl font-extrabold"><CalendarClock className="h-5 w-5 text-cta" aria-hidden="true" /> When should we deliver?</h2>
              <p className="break-words text-sm">To {addressName(address)}, {address.postalCode}</p>
              {notice && <p role="status" className={noteBox}>{notice}</p>}
              <SlotPicker postalCode={address.postalCode} date={date} slotId={slot?.id} onDate={(next) => { setDate(next); if (next !== date) setSlot(null); }} onSlot={(next) => { setSlot(next); setNotice(""); }} />
              <div className="flex flex-wrap gap-3">
                <button type="button" className="btn-secondary" onClick={() => go(0)}>Back</button>
                <button type="button" className="btn-primary disabled:opacity-50" disabled={!slot || !cart.canCheckout} onClick={() => go(2)}>Continue to review</button>
              </div>
            </div>
          ) : step === 2 ? <Review quote={helper !== null && quote.error ? { ...quote, error: null, data: undefined } : quote} changes={changes} address={address} busy={Boolean(action.pending) || cart.busy} onBack={go} onConfirm={prepare} />
            : <p role="status">Loading addresses…</p>}
      </Layout>
    </>
  );
}

/* ---------- Step 4: a prepared checkout ---------- */

const endings = { EXPIRED: "Your reservation ran out", CANCELLED: "Checkout cancelled", INVALIDATED: "Your reservation ended" };

function Ended({ session, onRestart }) {
  const paid = session.payment;
  return (
    <section className={`${panel} mx-auto max-w-xl space-y-4 text-center`}>
      <TimerOff className="mx-auto h-10 w-10" aria-hidden="true" />
      <h2 className="text-2xl font-extrabold">{endings[session.status]}</h2>
      <p role="status">{session.reason?.message}</p>
      {paid ? <p className="text-sm">Nothing is reserved any more. A payment had been started: <Link className={again} to={orderPath(paid.orderNumber)}>check its status</Link> before paying again. Your cart is saved.</p>
        : <p className="text-sm">Nothing is reserved any more, nothing was ordered, and nothing was charged. Your cart is saved.</p>}
      <div className="flex flex-wrap justify-center gap-3">
        <button type="button" className="btn-primary" onClick={onRestart}>Review and try again</button>
        <Link to="/cart" className="btn-secondary">Open your cart</Link>
      </div>
    </section>
  );
}

export default function CheckoutPage() {
  const { user } = useAuth();
  const cart = useCart();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [start, setStart] = useState(null);
  const navigate = useNavigate();
  // Kept while the answer is unknown, so that pressing again asks for the same order.
  const placement = useRef({});
  const [action, setAction] = useState({});
  const working = useRef(false);
  const online = useOnlinePayment();

  const asked = params.get("session"), id = sessionPattern.test(asked ?? "") ? asked : null;
  const key = (session) => ["private", user.id, "checkout", session];
  // Without a session in the address, an open one from another tab or device is found here.
  const current = useQuery({ queryKey: key("current"), queryFn: ({ signal }) => privateGet("/checkout/sessions/current", { signal }).then(stamped), enabled: !id && !start, staleTime: 0, gcTime: 0, refetchOnWindowFocus: "always" });
  const named = useQuery({ queryKey: key(id), queryFn: ({ signal }) => privateGet(`/checkout/sessions/${id}`, { signal }).then(stamped), enabled: Boolean(id), staleTime: 0, gcTime: 0, refetchOnWindowFocus: "always", refetchInterval: 60_000 });
  const found = id ? named : current, session = found.data?.data;

  // The address names the open checkout from now on. When it ends, the page can say why.
  const open = !id && current.data?.data?.id;
  useEffect(() => {
    if (!open) return;
    client.setQueryData(["private", user.id, "checkout", open], current.data);
    setParams({ session: open }, { replace: true });
  }, [open, client, user.id, current.data, setParams]);

  function show(next) {
    client.setQueryData(key(next.id), stamped(next));
    setParams({ session: next.id }, { replace: true });
  }
  function leave(from) {
    setStart(from && { addressId: from.address.id, slot: { id: from.delivery.slotId, date: from.delivery.date } });
    setAction({});
    client.removeQueries({ queryKey: key("current") });
    setParams({}, { replace: true });
    cart.reload();
  }
  async function act(kind, work) {
    if (working.current) return;
    working.current = true;
    setAction({ pending: kind });
    try {
      await work();
      setAction({});
    } catch (error) {
      setAction({ error });
      // Whatever went wrong, the API knows the state of the checkout now.
      if (error.status) void found.refetch();
    } finally {
      working.current = false;
      cart.reload();
    }
  }
  const reload = () => void found.refetch();

  async function placeOrder(held) {
    if (placement.current.session !== held.id) placement.current = { session: held.id, key: newKey() };
    try {
      const body = { checkoutSessionId: held.id, paymentMethod: "cod", fingerprint: held.fingerprint };
      const order = await privateWrite("/orders", "POST", body, { idempotencyKey: placement.current.key });
      // The confirmation page reads the order from the API itself.
      navigate(confirmationPath(order.orderNumber), { replace: true });
    } catch (error) {
      if (error.status !== 0 && error.status < 500) placement.current = {};
      throw error;
    }
  }
  async function payOnline(held) {
    setAction({});
    const result = await online.pay({ checkoutSessionId: held.id, fingerprint: held.fingerprint });
    cart.reload();
    // The order page reads what the API verified. It never takes the word of the payment window.
    if (result?.paid) navigate(confirmationPath(result.orderNumber), { replace: true });
    else reload();
  }
  // A reservation or its end replaces the whole page, so it is shown from the top.
  const stage = session?.status;
  useEffect(() => { if (stage) window.scrollTo({ top: 0, behavior: "instant" }); }, [stage]);

  if (found.isPending && found.fetchStatus !== "idle") return <Frame><p role="status">Loading your checkout…</p></Frame>;
  if (id && found.error && !session) return (
    <Frame>
      <CatalogueError error={found.error} retry={reload} />
      <button type="button" className="btn-secondary mt-4" onClick={() => leave(null)}>Start a new checkout</button>
    </Frame>
  );
  if (session?.status === "CONSUMED") return (
    <Frame><section className={`${panel} mx-auto max-w-xl space-y-4 text-center`}><h2 className="text-2xl font-extrabold">This checkout is finished</h2><p>It became the order <span className="break-all font-semibold">{session.orderNumber}</span>.</p><Link to={`/dashboard/orders/${session.orderNumber}`} className="btn-primary">View order details</Link></section></Frame>
  );
  if (session?.status === "HELD") return (
    <Frame>
      <Progress step={3} />
      {action.error && <p role="alert" className={alertBox}>{action.error.message}</p>}
      {found.error && <p role="alert" className={alertBox}>{found.error.message} <button type="button" className={again} onClick={reload}>Try again</button></p>}
      <Layout id="held" summary={<PriceBreakdown pricing={session.pricing} deliveryKnown />}>
        <HeldCheckout session={session} receivedAt={found.data.receivedAt} pending={action.pending} online={online} onReload={reload}
          onPay={() => payOnline(session)}
          onOrder={() => act("order", () => placeOrder(session))}
          onCancel={() => act("cancel", async () => show(await privateWrite(`/checkout/sessions/${session.id}/cancel`, "POST")))} />
      </Layout>
    </Frame>
  );
  if (session) return <Frame><Ended session={session} onRestart={() => leave(session)} /></Frame>;
  return (
    <Frame>
      {!id && current.error && !start && <p role="alert" className={noteBox}>We could not look for an open checkout. {current.error.message}</p>}
      {cart.loading ? <p role="status">Loading your cart…</p> : cart.error && !cart.items.length ? <CatalogueError error={cart.error} retry={cart.reload} /> : !cart.items.length ? (
        <><CartNotices /><div className={`${panel} space-y-4 text-center`}><ShoppingBag className="mx-auto h-9 w-9" aria-hidden="true" /><p>Your cart is empty.</p><Link to="/meal-kits" className="btn-primary">Browse meal kits</Link></div></>
      ) : <Chooser key={start?.slot.id ?? "new"} start={start} onHeld={show} />}
    </Frame>
  );
}
