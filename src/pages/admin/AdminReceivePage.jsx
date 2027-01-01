import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ActionError } from "@/components/admin/feedback";
import { Field, Section } from "@/components/admin/fields";
import { InventoryPage } from "@/components/admin/inventory/shared";
import { useStockAction } from "@/components/admin/inventory/use-stock";
import RecordPicker from "@/components/admin/RecordPicker";
import { panel, primary, secondary } from "@/components/admin/styles";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { unitsFor } from "@/lib/admin-forms";
import { useCatalogue } from "@/lib/catalogue";
import { dayText, quantityText, receiptBody, receiptForm, receiptProblems, today } from "@/lib/inventory-forms";

const Chosen = ({ label, name, onChange, disabled }) => (
  <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-700 p-3">
    <p className="min-w-0 flex-1 text-sm"><span className="block text-xs text-slate-400">{label}</span><strong>{name}</strong></p>
    <button type="button" className={secondary} disabled={disabled} onClick={onChange}>Change<span className="sr-only"> {label.toLowerCase()}</span></button>
  </div>
);

function ReceiptForm({ initial }) {
  const [form, setForm] = useState(() => receiptForm(initial));
  const [problems, setProblems] = useState({});
  const [received, setReceived] = useState(null);
  const action = useStockAction();
  const saved = useRef(null), sheet = useRef(null);
  const errors = { ...action.errors, ...problems };
  const { ingredient, supplier, unit } = form;
  const set = (change) => { setForm((previous) => ({ ...previous, ...change })); setReceived(null); };

  useEffect(() => { if (received) saved.current?.focus(); }, [received]);
  useEffect(() => {
    if (!action.pending) sheet.current?.querySelector("[aria-invalid=true]")?.focus();
  }, [action.pending, problems]);

  async function submit(event) {
    event.preventDefault();
    const found = receiptProblems(form);
    setProblems(found);
    if (Object.keys(found).length) return;
    const batch = await action.send("/admin/inventory/batches", receiptBody(form));
    if (!batch) return;
    setReceived(batch);
    // The next delivery often comes from the same supplier on the same day.
    setForm({ ...receiptForm(), supplier, receivedOn: form.receivedOn });
  }
  const field = (name, label, props) => <Field label={label} value={form[name]} error={errors[name]} onChange={(value) => set({ [name]: value })} {...props} />;

  return (
    <form ref={sheet} noValidate onSubmit={submit} className="space-y-5">
      {received && (
        <div ref={saved} tabIndex={-1} role="status" className="rounded-xl border border-emerald-800 bg-emerald-950/60 p-4 text-sm text-emerald-100">
          <p><strong>{quantityText(received.received, received.unit)} of {received.ingredient.name}</strong> received as batch {received.reference}{received.expiresOn && `, usable until ${dayText(received.expiresOn)}`}.</p>
          <p className="mt-2 flex flex-wrap gap-4"><Link className="font-semibold underline" to={`/admin/inventory/batches/${received.id}`}>Open the batch</Link><Link className="font-semibold underline" to="/admin/inventory">Back to the stock table</Link></p>
        </div>
      )}
      <fieldset disabled={action.pending} className="min-w-0 space-y-5">
        <Section title="What arrived">
          {ingredient ? <Chosen label="Ingredient" name={ingredient.name} onChange={() => set({ ingredient: null })} /> : <RecordPicker kind="ingredients" label="Ingredient *" onPick={(record) => { setProblems({}); set({ ingredient: record, unit: record.displayUnit ?? record.baseUnit }); }} />}
          {errors.ingredientId && <p role="alert" className="text-sm text-red-300">{errors.ingredientId}</p>}
          {ingredient && (
            <div className="grid gap-4 sm:grid-cols-3">
              {field("quantity", "Quantity", { required: true, inputMode: "decimal", autoComplete: "off" })}
              <Field label="Unit" options={unitsFor(ingredient.baseUnit)} value={unit} error={errors.unit} onChange={(value) => set({ unit: value })} />
              <Field label="Cost of the whole delivery (₹)" inputMode="decimal" autoComplete="off" value={form.cost} error={errors.costMinor} hint="Leave it empty when you do not know it" onChange={(cost) => set({ cost })} />
            </div>
          )}
        </Section>
        <Section title="Dates" intro="Copy them from the package. A date is never guessed.">
          <div className="grid gap-4 sm:grid-cols-3">
            {field("receivedOn", "Received on", { type: "date", required: true, max: today() })}
            {field("manufacturedOn", "Made on", { type: "date", max: form.receivedOn })}
            {field("expiresOn", "Expires on", { type: "date", required: ingredient?.expiryPolicy !== "non-expiring", hint: ingredient?.expiryPolicy === "non-expiring" ? "This ingredient is recorded as non-expiring" : "The last day on which it may be used" })}
          </div>
        </Section>
        <Section title="Supplier and papers">
          {supplier ? <Chosen label="Supplier" name={supplier.name} onChange={() => set({ supplier: null })} /> : <RecordPicker kind="suppliers" label="Supplier" onPick={(record) => set({ supplier: record })} />}
          {errors.supplierId && <p role="alert" className="text-sm text-red-300">{errors.supplierId}</p>}
          <p className="text-xs text-slate-400">A new supplier is created under <Link className="underline" to="/admin/suppliers">Suppliers</Link>.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            {field("lotNumber", "Lot number of the supplier", { maxLength: 80 })}
            {field("receiptReference", "Delivery note or invoice", { maxLength: 80 })}
            {field("reference", "Own batch reference", { maxLength: 40, hint: "Leave it empty to get one" })}
            {field("storageLocation", "Storage place", { maxLength: 80 })}
          </div>
          {field("note", "Notes", { multiline: true, maxLength: 500 })}
        </Section>
      </fieldset>
      {(Object.keys(problems).length > 0) && <ActionError error={{ message: "Nothing was saved yet. Check the marked fields." }} />}
      <ActionError error={Object.keys(problems).length ? null : action.error} />
      <button type="submit" className={primary} disabled={action.pending}>{action.pending ? "Saving…" : "Receive stock"}</button>
    </form>
  );
}

export default function AdminReceivePage() {
  const [params] = useSearchParams();
  const id = params.get("ingredient");
  const { data, error, pending, reload } = useCatalogue(id ? `/admin/ingredients/${encodeURIComponent(id)}` : null, { privateAccess: true });
  return (
    <InventoryPage title="Add stock" intro="Each delivery of one ingredient becomes its own batch.">
      {pending ? <p role="status" className={panel}>Loading the ingredient…</p> : <>
        {error && <CatalogueError error={error} retry={reload} />}
        <ReceiptForm key={id ?? "new"} initial={data?.state === "active" ? data : null} />
      </>}
    </InventoryPage>
  );
}
