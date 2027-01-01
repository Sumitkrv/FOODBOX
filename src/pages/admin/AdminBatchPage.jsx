import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ActionError } from "@/components/admin/feedback";
import { Field, Section } from "@/components/admin/fields";
import { Facts, InventoryPage, Table, Tag } from "@/components/admin/inventory/shared";
import { useStockAction } from "@/components/admin/inventory/use-stock";
import { primary, secondary } from "@/components/admin/styles";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import Dialog from "@/components/ui/Dialog";
import { counted, unitsFor } from "@/lib/admin-forms";
import { labelOf, priceText, useCatalogue } from "@/lib/catalogue";
import { adjustBody, adjustForm, adjustProblems, changeText, dayText, momentText, quantityText } from "@/lib/inventory-forms";
import { adjustmentTypes, batchStatuses, blockReasons, movementTypes, reservationStates, wasteReasons } from "@/lib/stock-labels";

function Adjust({ batch, onDone }) {
  const [form, setForm] = useState(() => adjustForm(batch.unit));
  const [problems, setProblems] = useState({});
  const action = useStockAction();
  const errors = { ...action.errors, ...problems };
  const set = (change) => setForm((previous) => ({ ...previous, ...change }));
  async function submit(event) {
    event.preventDefault();
    const found = adjustProblems(form);
    setProblems(found);
    if (Object.keys(found).length) return;
    const saved = await action.send(`/admin/inventory/batches/${batch.id}/adjust`, adjustBody(form, batch.version));
    if (!saved) return;
    setForm(adjustForm(batch.unit));
    onDone(`Saved. ${quantityText(saved.onHand, saved.unit)} on hand now.`);
  }
  return (
    <Section title="Correct the stock" intro="Each correction is kept in the history with your name and reason.">
      <form noValidate onSubmit={submit} className="space-y-4">
        <fieldset disabled={action.pending} className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="What happened" options={adjustmentTypes} value={form.type} onChange={(type) => set({ type })} />
          <Field label={form.type === "COUNT" ? "Counted quantity" : "Quantity"} required inputMode="decimal" autoComplete="off" value={form.quantity} error={errors.quantity} hint={form.type === "COUNT" ? "Everything in the batch, with the reserved part" : undefined} onChange={(quantity) => set({ quantity })} />
          <Field label="Unit" options={unitsFor(batch.unit)} value={form.unit} error={errors.unit} onChange={(unit) => set({ unit })} />
          {form.type === "WASTE" && <Field label="Why it was thrown away" required options={[["", "Choose"], ...wasteReasons]} value={form.wasteReason} error={errors.wasteReason} onChange={(wasteReason) => set({ wasteReason })} />}
          <Field className="sm:col-span-2 lg:col-span-4" label="Reason" required maxLength={200} value={form.reason} error={errors.reason} onChange={(reason) => set({ reason })} />
        </fieldset>
        <ActionError error={action.error} />
        <button type="submit" className={primary} disabled={action.pending}>{action.pending ? "Saving…" : "Save correction"}</button>
      </form>
    </Section>
  );
}

const steps = {
  QUARANTINED: { button: "Put in quarantine", title: "Put this batch in quarantine?", text: "It cannot be used until somebody makes it usable again.", done: "The batch is in quarantine." },
  RECALLED: { button: "Recall", title: "Recall this batch?", text: "A recalled batch can never be used again.", done: "The batch is recalled." },
  AVAILABLE: { button: "Make usable again", title: "Make this batch usable again?", text: "Orders can use it from now on.", done: "The batch can be used again." },
  ARCHIVED: { button: "Archive", title: "Archive this empty batch?", text: "It keeps its history and cannot change any more.", done: "The batch is archived." },
};
const nextSteps = { AVAILABLE: ["QUARANTINED", "RECALLED", "ARCHIVED"], QUARANTINED: ["AVAILABLE", "RECALLED", "ARCHIVED"], RECALLED: ["ARCHIVED"], ARCHIVED: [] };

function StatusDialog({ batch, status, onClose, onDone }) {
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const action = useStockAction();
  const { title, text, button, done } = steps[status];
  const { HELD: holds = 0, COMMITTED: orders = 0 } = batch.reservationCounts;
  const blocks = ["QUARANTINED", "RECALLED"].includes(status);
  async function submit(event) {
    event.preventDefault();
    setMissing(!reason.trim());
    if (reason.trim() && await action.send(`/admin/inventory/batches/${batch.id}/status`, { version: batch.version, status, reason: reason.trim() })) onDone(done);
  }
  return (
    <Dialog label={title} onClose={() => { if (!action.pending) onClose(); }} className="m-auto w-[min(30rem,92vw)] rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-100">
      <form noValidate onSubmit={submit} className="space-y-3">
        <h2 className="text-lg font-bold">{title}</h2>
        <p className="text-sm text-slate-300">{batch.ingredient.name}, batch {batch.reference}, {quantityText(batch.onHand, batch.unit)} on hand. {text}</p>
        {blocks && (
          <div className="rounded-xl border border-amber-800 bg-amber-950/60 p-3 text-sm text-amber-100">
            {holds + orders === 0 ? <p>Nothing is reserved from this batch.</p> : (
              <ul className="list-disc space-y-1 pl-5">
                {holds > 0 && <li>{counted(holds, "temporary hold")} will end.</li>}
                {orders > 0 && <li>{counted(orders, "order")} with {quantityText(batch.reserved, batch.unit)} cannot continue until you give {orders === 1 ? "it" : "them"} other stock or cancel {orders === 1 ? "it" : "them"}: {batch.affected.filter(({ orderNumber }) => orderNumber).map(({ orderNumber }) => orderNumber).join(", ")}</li>}
              </ul>
            )}
          </div>
        )}
        <Field label="Reason" required maxLength={300} value={reason} error={missing && !reason.trim() ? "Say why." : action.errors.reason} onChange={setReason} />
        <ActionError error={action.error} />
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" className={secondary} disabled={action.pending} onClick={onClose}>Cancel</button>
          <button type="submit" className={primary} disabled={action.pending}>{action.pending ? "Saving…" : button}</button>
        </div>
      </form>
    </Dialog>
  );
}

function History({ id }) {
  const { data, error, pending, reload, meta } = useCatalogue(`/admin/inventory/movements?batch=${id}&limit=10`, { privateAccess: true, keep: true });
  if (pending) return <p role="status">Loading the history…</p>;
  if (error) return <CatalogueError error={error} retry={reload} />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Latest movements</h2>{meta.totalPages > 1 && <Link className={secondary} to={`/admin/inventory/movements?batch=${id}`}>All {meta.total}</Link>}</div>
      <Table label="Latest movements" head={["When", "What", "On hand", "Reserved", "By", "Reason"]}>
        {data.map((row) => (
          <tr key={row.id}>
            <td>{momentText(row.createdAt)}</td><td>{labelOf(movementTypes, row.type)}</td>
            <td>{changeText(row.onHandChange, row.unit)}<span className="block text-xs text-slate-400">now {quantityText(row.onHandAfter, row.unit)}</span></td><td>{changeText(row.reservedChange, row.unit)}</td>
            <td>{row.actor?.name ?? "FOODBOX system"}</td><td className="max-w-64">{row.reason ?? ""}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

function Batch({ batch }) {
  const [asking, setAsking] = useState(null);
  const [notice, setNotice] = useState("");
  const choices = nextSteps[batch.status].filter((status) => status !== "ARCHIVED" || batch.onHand === 0);
  return (
    <>
      <p role="status" className={notice ? "rounded-xl border border-emerald-800 bg-emerald-950/60 p-3 text-sm text-emerald-100" : "sr-only"}>{notice}</p>
      <Section title="Balance">
        <div className="flex flex-wrap items-center gap-3">
          <Tag code={batch.status}>{labelOf(batchStatuses, batch.status)}</Tag>
          {batch.blockedBy && batch.blockedBy !== batch.status && <Tag code={batch.blockedBy}>{labelOf(blockReasons, batch.blockedBy)}</Tag>}
          {choices.map((status) => <button key={status} type="button" className={secondary} onClick={() => { setNotice(""); setAsking(status); }}>{steps[status].button}</button>)}
        </div>
        <Facts rows={[
          ["On hand", quantityText(batch.onHand, batch.unit)], ["Reserved", quantityText(batch.reserved, batch.unit)], ["Can be promised", quantityText(batch.available, batch.unit)], ["Received", quantityText(batch.received, batch.unit)],
          ["Cost of the delivery", batch.costMinor === null ? "Not recorded" : priceText(batch.costMinor)], ["Value on hand", batch.valueMinor === null ? "Not known" : priceText(batch.valueMinor)], ["Reason for the status", batch.statusReason],
        ]} />
      </Section>
      <Section title="Origin">
        <Facts rows={[
          ["Supplier", batch.supplier?.name ?? "Not recorded"], ["Received", momentText(batch.receivedAt)], ["Expires on", batch.expiresOn ? dayText(batch.expiresOn) : batch.expiry === "NOT_EXPIRING" ? "Does not expire" : "Not known"], ["Made on", dayText(batch.manufacturedOn)],
          ["Lot number", batch.lotNumber], ["Delivery note", batch.receiptReference], ["Storage place", batch.storageLocation], ["Notes", batch.note], ["Entered by", batch.createdBy],
        ]} />
        <p className="text-xs text-slate-400">These facts cannot change. If one is wrong, set the batch to zero and receive it again.</p>
      </Section>
      {batch.affected.length > 0 && (
        <Section title="Reserved from this batch">
          <ul className="space-y-2 text-sm">{batch.affected.map(({ id, state, orderNumber, quantity }) => (
            <li key={id} className="flex flex-wrap items-center gap-3"><Tag code={state}>{labelOf(reservationStates, state)}</Tag>{quantityText(quantity, batch.unit)}<Link className="font-semibold text-orange-300 underline" to={`/admin/inventory/reservations/${id}`}>{orderNumber ?? "Open reservation"}</Link></li>
          ))}</ul>
        </Section>
      )}
      {batch.reservationCounts.CONSUMED > 0 && (
        <p className="text-sm"><Link className="font-semibold text-orange-300 underline" to={`/admin/inventory/reservations?batch=${batch.id}&state=CONSUMED`}>{counted(batch.reservationCounts.CONSUMED, "order")} used this batch</Link></p>
      )}
      {batch.status !== "ARCHIVED" && <Adjust batch={batch} onDone={setNotice} />}
      <History id={batch.id} />
      {asking && <StatusDialog batch={batch} status={asking} onClose={() => setAsking(null)} onDone={(text) => { setAsking(null); setNotice(text); }} />}
    </>
  );
}

export default function AdminBatchPage() {
  const { id } = useParams();
  const { data, error, pending, reload } = useCatalogue(`/admin/inventory/batches/${encodeURIComponent(id)}`, { privateAccess: true });
  return (
    <InventoryPage title={data ? data.ingredient.name : "Batch"} intro={data && `Batch ${data.reference}`} action={<Link className={secondary} to="/admin/inventory/batches">Back to all batches</Link>}>
      {pending && <p role="status">Loading the batch…</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {data && <Batch key={data.id} batch={data} />}
    </InventoryPage>
  );
}
