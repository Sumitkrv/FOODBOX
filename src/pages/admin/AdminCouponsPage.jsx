import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Field, Section } from "@/components/admin/fields";
import RecordPage from "@/components/admin/RecordPage";
import RecordPicker from "@/components/admin/RecordPicker";
import { panel, secondary } from "@/components/admin/styles";
import { couponPhases } from "@/lib/cart-labels";
import { priceText } from "@/lib/catalogue";
import { counted } from "@/lib/admin-forms";
import { couponBody, couponForm, couponProblems, couponRule, discountText } from "@/lib/coupon-forms";
import { momentText } from "@/lib/inventory-forms";
import { parseRupees } from "@/lib/money";
import { privateWrite } from "@/lib/auth-client";
import { useDebounced } from "@/lib/use-debounced";

function CodeFields({ form, errors, set, record }) {
  return (
    <>
      <Field label="Code" required maxLength={32} value={form.code} error={errors.code} readOnly={Boolean(record)} hint={record ? "It never changes, because orders use it." : "Letters, digits, hyphens, and underscores"} onChange={(code) => set({ code: code.toUpperCase() })} />
      <Field label="Note for the team" maxLength={300} value={form.description} error={errors.description} hint="Customers never see it." onChange={(description) => set({ description })} />
    </>
  );
}

/** The result comes from the API, from the same calculation as in a cart. */
function RulePreview({ form }) {
  const [sample, setSample] = useState("500");
  const sampleMinor = parseRupees(sample), rule = couponRule(form);
  const { amountMinor, discountBasisPoints, maxDiscountMinor, minimumSubtotalMinor } = couponProblems(form);
  const ready = sampleMinor > 0 && !amountMinor && !discountBasisPoints && !maxDiscountMinor && !minimumSubtotalMinor;
  const request = useDebounced(ready ? JSON.stringify({ ...rule, sampleMinor }) : "", 300);
  const { data, error } = useQuery({
    queryKey: ["private", null, "coupon-preview", request], queryFn: ({ signal }) => privateWrite("/admin/coupons/preview", "POST", JSON.parse(request), { signal }), enabled: Boolean(request), gcTime: 0,
  });
  return (
    <div className="grid items-end gap-4 rounded-xl border border-dashed border-slate-700 p-3 sm:grid-cols-2">
      <Field label="Try it with eligible meal kits for (₹)" inputMode="decimal" value={sample} onChange={setSample} />
      <p role="status" className="pb-2 text-sm">{!ready ? "Enter the discount and an amount to see the result." : error ? error.message : !data ? "Calculating…"
        : data.minimumReached ? <>Discount <strong>{priceText(data.discountMinor)}</strong>, so the customer pays <strong>{priceText(data.totalMinor)}</strong>.</> : "Below the minimum: no discount."}</p>
    </div>
  );
}

function Scope({ label, kind, filter, list, error, onChange }) {
  return (
    <div className="space-y-2">
      {list.length > 0 && <ul className="flex flex-wrap gap-2">{list.map(({ id, name }) => <li key={id}><button type="button" className={secondary} aria-label={`Remove ${name}`} onClick={() => onChange(list.filter((entry) => entry.id !== id))}>{name}<span aria-hidden="true" className="ml-2">×</span></button></li>)}</ul>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <RecordPicker kind={kind} filter={filter} label={label} taken={list.map(({ id }) => id)} onPick={({ id, name }) => onChange([...list, { id, name }])} />
    </div>
  );
}

function CouponFields({ form, errors, set }) {
  const field = (name, label, key = name, props) => <Field label={label} value={form[name]} error={errors[key]} onChange={(value) => set({ [name]: value })} {...props} />;
  const fixed = form.discountType === "fixed";
  return (
    <>
      <Section title="Discount">
        <div className="grid gap-4 sm:grid-cols-2">
          {field("discountType", "Type", "discountType", { options: [["percentage", "Percentage"], ["fixed", "Fixed amount"]] })}
          {fixed ? field("amount", "Amount (₹)", "amountMinor", { required: true, inputMode: "decimal" }) : field("percent", "Percentage", "discountBasisPoints", { required: true, inputMode: "decimal", hint: "For example 10 or 12.5" })}
          {!fixed && field("maxDiscount", "Highest discount (₹)", "maxDiscountMinor", { inputMode: "decimal", hint: "Empty means no maximum" })}
          {field("minimum", "Smallest eligible amount (₹)", "minimumSubtotalMinor", { inputMode: "decimal", hint: "Only eligible meal kits count. Empty means no minimum" })}
        </div>
        <RulePreview form={form} />
      </Section>
      <Section title="Where it counts" intro="With both lists empty, it counts for every meal kit. Otherwise a meal kit counts when it is listed, or when one of its categories is.">
        <div className="grid gap-4 lg:grid-cols-2">
          <Scope label="Add a product" kind="products" filter={{ status: "published" }} list={form.products} error={errors.productIds} onChange={(products) => set({ products })} />
          <Scope label="Add a category" kind="categories" list={form.categories} error={errors.categoryIds} onChange={(categories) => set({ categories })} />
        </div>
      </Section>
      <Section title="When and how often" intro="Times are in India time. The end itself does not belong to the period.">
        <div className="grid gap-4 sm:grid-cols-2">
          {field("startsAt", "Starts", "startsAt", { type: "datetime-local", required: true })}{field("expiresAt", "Ends", "expiresAt", { type: "datetime-local", required: true })}
          {field("totalLimit", "Uses in total", "totalLimit", { inputMode: "numeric", hint: "Empty means no limit" })}{field("perCustomerLimit", "Uses per customer", "perCustomerLimit", { inputMode: "numeric", hint: "Empty means no limit" })}
        </div>
        <Check label="Only for a customer's first order" checked={form.firstOrderOnly} onChange={(firstOrderOnly) => set({ firstOrderOnly })} />
      </Section>
    </>
  );
}

function Usage({ record }) {
  const { usage, totalLimit, createdBy, updatedBy, createdAt, updatedAt } = record;
  const rows = [
    ["Used", `${counted(usage.used, "order")}${totalLimit ? ` of ${totalLimit}` : ""}`], ["Held for a checkout", String(usage.held)], ["Discount given", priceText(usage.discountMinor)],
    ["Created", `${momentText(createdAt)}${createdBy ? ` by ${createdBy}` : ""}`], ["Last change", `${momentText(updatedAt)}${updatedBy ? ` by ${updatedBy}` : ""}`],
  ];
  return (
    <section className={`${panel} space-y-3`} aria-label="Recorded uses">
      <h2 className="text-lg font-bold">Recorded uses</h2>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">{rows.map(([name, value]) => <div key={name}><dt className="text-slate-400">{name}</dt><dd className="font-semibold">{value}</dd></div>)}</dl>
      <p className="text-xs text-slate-400">Counted from real orders. A cancelled order gives its use back, and a coupon in a cart is not used yet.</p>
    </section>
  );
}

const config = {
  kind: "coupons", title: "Coupons", singular: "coupon", intro: "A new coupon is inactive until you activate it. Customers have to know the code: coupons are never listed on the website.",
  filter: "phase", states: couponPhases, badge: ({ phase }) => phase, nameOf: ({ code }) => code, searchLabel: "Search by code or note", Identity: CodeFields, Fields: CouponFields, Related: Usage, canDeactivate: true,
  deactivated: "Deactivated. Nobody can use it now.", archiveNote: "It is not deleted. Nobody can use it any more, and past orders keep their discount.",
  usedText: ({ usage, totalLimit }) => usage.used || totalLimit ? `${counted(usage.used, "use")}${totalLimit ? ` of ${totalLimit}` : ""}` : "not used yet",
  describe: (coupon) => `${discountText(coupon)} · ends ${momentText(coupon.expiresAt)}`,
  toForm: couponForm, toBody: couponBody, validate: couponProblems,
};

export default function AdminCouponsPage() { return <RecordPage config={config} />; }
