import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ActionError, ConfirmDialog } from "@/components/admin/feedback";
import { Check, Section } from "@/components/admin/fields";
import { Choice, DayFilter, Facts, Filters, InventoryPage, RecordChoice, Results, Table, Tag } from "@/components/admin/inventory/shared";
import { useStockAction, useStockList } from "@/components/admin/inventory/use-stock";
import { primary, secondary } from "@/components/admin/styles";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { counted } from "@/lib/admin-forms";
import { labelOf, useCatalogue } from "@/lib/catalogue";
import { momentText, quantityText } from "@/lib/inventory-forms";
import { blockReasons, reservationStates } from "@/lib/stock-labels";

const linesText = (lines) => lines.map(({ slug, servings, quantity, addOns }) => `${quantity} × ${slug} for ${servings}${addOns.length ? ` with ${addOns.map(({ code, quantity: count }) => `${count} ${code}`).join(", ")}` : ""}`).join("; ");

export default function AdminReservationsPage() {
  const list = useStockList("/admin/inventory/reservations", ["state", "ingredient", "batch", "attention", "from", "to"]);
  return (
    <InventoryPage title="Reservations" intro="Ingredients that are set aside for a selection. Temporary holds end on their own. Stock promised to an order stays until its ingredients are issued or the order is cancelled.">
      <Filters list={list}>
        <Choice list={list} name="state" label="State" any="Any state" options={reservationStates} />
        <RecordChoice list={list} name="ingredient" label="Ingredient" any="All ingredients" kind="ingredients" />
        <DayFilter list={list} name="from" label="From" /><DayFilter list={list} name="to" label="To" />
        <Check label="Needs a decision" checked={list.value("attention") === "true"} onChange={(on) => list.set("attention", on ? "true" : "")} />
      </Filters>
      <Results list={list} empty="Nothing was reserved yet.">
        {(rows) => (
          <Table label="Reservations" head={["Created", "For", "State", "Ingredients", "Actions"]}>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{momentText(row.createdAt)}</td>
                <td className="max-w-72 whitespace-normal"><strong>{row.orderNumber ?? row.owner ?? "No order yet"}</strong><span className="block text-xs text-slate-400">{linesText(row.lines)}</span></td>
                <td><Tag code={row.state}>{labelOf(reservationStates, row.state)}</Tag>{row.needsAttention && <span className="mt-1 block text-xs font-semibold text-amber-200">Needs a decision</span>}{row.overdue && <span className="mt-1 block text-xs text-amber-200">Ends in a moment</span>}</td>
                <td>{counted(row.requirements.length, "ingredient")} from {counted(row.allocations.length, "batch", "batches")}</td>
                <td><Link className={secondary} to={`/admin/inventory/reservations/${row.id}`} aria-label={`Open the reservation of ${row.orderNumber ?? momentText(row.createdAt)}`}>Open</Link></td>
              </tr>
            ))}
          </Table>
        )}
      </Results>
    </InventoryPage>
  );
}

function Reservation({ record }) {
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState("");
  const action = useStockAction();
  async function reallocate() {
    setAsking(false);
    if (await action.send(`/admin/inventory/reservations/${record.id}/reallocate`)) setNotice("The order has other stock now.");
  }
  return (
    <>
      {notice && <p role="status" className="rounded-xl border border-emerald-800 bg-emerald-950/60 p-3 text-sm text-emerald-100">{notice}</p>}
      {record.needsAttention && (
        <div role="alert" className="space-y-3 rounded-xl border border-amber-800 bg-amber-950/60 p-4 text-sm text-amber-100">
          <p>A part of this order comes from a batch that may not be used, so the order is stopped. Give it other stock and then resume it on its page, or cancel the order.</p>
          <button type="button" className={primary} disabled={action.pending} onClick={() => setAsking(true)}>{action.pending ? "Looking for stock…" : "Use other stock"}</button>
        </div>
      )}
      <ActionError error={action.error} />
      <Section title="About">
        <Facts rows={[
          ["State", <Tag key="state" code={record.state}>{labelOf(reservationStates, record.state)}</Tag>], ["Order", record.orderNumber && <Link key="order" className="text-orange-300 underline" to={`/admin/orders/${record.orderNumber}`}>{record.orderNumber}</Link>],
          ["Customer", record.owner], ["Contents", linesText(record.lines)], ["Created", momentText(record.createdAt)], ["Hold ends", record.state === "HELD" && momentText(record.expiresAt)], ["Needed until", momentText(record.neededUntil)], ["Reason", record.reason],
        ].filter(([, value]) => value)} />
      </Section>
      <div className="space-y-3">
        <h2 className="text-lg font-bold">Batches</h2>
        <Table label="Batches of this reservation" head={["Ingredient", "Quantity", "Batch", "Can be used"]}>
          {record.allocations.map(({ batch, ingredient, quantity, unit, blockedBy }) => (
            <tr key={batch.id}><th scope="row">{ingredient.name}</th><td>{quantityText(quantity, unit)}</td><td><Link className="text-orange-300 underline" to={`/admin/inventory/batches/${batch.id}`}>{batch.reference}</Link></td><td>{blockedBy ? <Tag code={blockedBy}>{labelOf(blockReasons, blockedBy)}</Tag> : ["HELD", "COMMITTED"].includes(record.state) ? "Yes" : "—"}</td></tr>
          ))}
        </Table>
      </div>
      <Section title="History">
        <ol className="space-y-2 text-sm">{record.history.map(({ state, at, actor, reason }, index) => <li key={`${at}-${index}`}><strong>{labelOf(reservationStates, state)}</strong> · {momentText(at)} · {actor ?? "FOODBOX system"}{reason && ` · ${reason}`}</li>)}</ol>
        <Link className="text-sm text-orange-300 underline" to={`/admin/inventory/movements?reservation=${record.id}`}>Stock movements of this reservation</Link>
      </Section>
      {asking && (
        <ConfirmDialog title="Use other stock for this order?" confirm="Use other stock" onCancel={() => setAsking(false)} onConfirm={() => void reallocate()}>
          <p>The blocked parts are replaced with usable stock that expires first. If there is not enough for all of them, nothing changes.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

export function AdminReservationPage() {
  const { id } = useParams();
  const { data, error, pending, reload } = useCatalogue(`/admin/inventory/reservations/${encodeURIComponent(id)}`, { privateAccess: true });
  return (
    <InventoryPage title="Reservation" action={<Link className={secondary} to="/admin/inventory/reservations">Back to all reservations</Link>}>
      {pending && <p role="status">Loading the reservation…</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {data && <Reservation key={data.id} record={data} />}
    </InventoryPage>
  );
}
