import { useState } from "react";
import { Link } from "react-router-dom";
import { ActionError } from "@/components/admin/feedback";
import { Choice, Filters, InventoryPage, Results, Table, Tag } from "@/components/admin/inventory/shared";
import { useStockList } from "@/components/admin/inventory/use-stock";
import { panel, primary, secondary } from "@/components/admin/styles";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { counted } from "@/lib/admin-forms";
import { privateGet } from "@/lib/auth-client";
import { labelOf, priceText, useCatalogue } from "@/lib/catalogue";
import { momentText, quantityText } from "@/lib/inventory-forms";
import { stockLevels } from "@/lib/stock-labels";

function Card({ label, value, detail, to }) {
  const content = <><p className="text-sm text-slate-300">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p>{detail && <p className="mt-1 text-xs text-slate-400">{detail}</p>}</>;
  return to ? <Link to={to} className={`${panel} block hover:border-slate-600`}>{content}</Link> : <div className={panel}>{content}</div>;
}

const missingCost = (count) => count ? `without ${counted(count, "record")} that ${count === 1 ? "has" : "have"} no cost` : "";

function Summary() {
  const { data, error, pending, reload } = useCatalogue("/admin/inventory/summary", { privateAccess: true });
  if (pending) return <p role="status">Loading the totals…</p>;
  if (!data) return <CatalogueError error={error} retry={reload} />;
  const { ingredients, batches, reservations, waste, value } = data;
  return (
    <section aria-label="Totals" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Card label="Ingredients" value={ingredients.tracked} detail={ingredients.withoutThreshold ? `${ingredients.withoutThreshold} without a low-stock limit` : "All have a low-stock limit"} />
      <Card label="Batches with stock" value={batches.active} detail={[batches.quarantined && `${batches.quarantined} in quarantine`, batches.recalled && `${batches.recalled} recalled`].filter(Boolean).join(", ")} to="/admin/inventory/batches?stock=in" />
      <Card label="Low or out of stock" value={ingredients.low + ingredients.out} detail={`${ingredients.low} low, ${ingredients.out} out`} to={`/admin/inventory?level=${ingredients.low ? "LOW" : "OUT"}`} />
      <Card label="Expire soon" value={batches.nearExpiry} detail={ingredients.withoutExpiryWarning ? `${ingredients.withoutExpiryWarning} ingredients have no warning time` : ""} to="/admin/inventory/batches?stock=in&expiry=soon" />
      <Card label="Expired, still on the shelf" value={batches.expired} to="/admin/inventory/batches?stock=in&expiry=expired" />
      <Card label="Open reservations" value={reservations.held + reservations.committed} detail={reservations.needAttention ? `${reservations.needAttention} need a decision` : `${reservations.committed} promised to orders`} to={`/admin/inventory/reservations${reservations.needAttention ? "?attention=true" : ""}`} />
      <Card label="Recorded waste" value={waste.records} detail={waste.records ? `Known cost ${priceText(waste.knownMinor)} ${missingCost(waste.withoutCost)}` : "Nothing recorded"} to="/admin/inventory/movements?type=WASTE" />
      <Card label="Known stock value" value={priceText(value.physical.knownMinor)} detail={value.physical.complete ? "Purchase cost of everything on hand" : `Not complete: ${counted(value.physical.withoutCost, "batch", "batches")} without a cost`} />
    </section>
  );
}

/** Compares the balances with the movements and the reservations, only when somebody asks. */
function StockCheck() {
  const [state, setState] = useState({});
  async function run() {
    setState({ pending: true });
    try { setState({ result: await privateGet("/admin/inventory/check") }); } catch (error) { setState({ error }); }
  }
  const { result, error, pending } = state;
  return (
    <section aria-label="Stock check" className={`${panel} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-300">The stock check compares every balance with its movements and reservations. It changes nothing.</p>
        <button type="button" className={secondary} disabled={pending} onClick={run}>{pending ? "Checking…" : "Run the stock check"}</button>
      </div>
      <ActionError error={error} />
      {result && (
        <div role="status" className="text-sm">
          <p className={result.ok ? "text-emerald-300" : "text-red-300"}>{result.ok ? `All ${counted(result.batches, "batch", "batches")} match ${counted(result.movements, "movement")}.` : `${counted(result.errorCount, "difference")} found. The database was changed outside FOODBOX. Quarantine these batches and find the cause.`} Checked {momentText(result.checkedAt)}.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">{[...result.errors, ...result.notices].map(({ code, reference, message }) => <li key={`${code}-${reference}-${message}`}>{reference && <strong>{reference}: </strong>}{message}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

export default function AdminInventoryPage() {
  const list = useStockList("/admin/inventory/ingredients", ["q", "level"]);
  return (
    <InventoryPage title="Inventory" intro="Stock is counted per ingredient and per delivery. What customers can order follows from it." action={<Link className={primary} to="/admin/inventory/receive">Add stock</Link>}>
      <Summary />
      <Filters list={list} search="Search ingredients"><Choice list={list} name="level" label="Level" any="Any level" options={stockLevels} /></Filters>
      <Results list={list} empty="There are no ingredients yet. Create them under Ingredients.">
        {(rows) => (
          <Table label="Ingredient stock" head={["Ingredient", "On hand", "Reserved", "Can be promised", "Low-stock limit", "Level", "Actions"]}>
            {rows.map(({ id, name, unit, onHand, reserved, available, batches, lowStock, level }) => (
              <tr key={id}>
                <th scope="row" className="font-semibold">{name}<span className="block text-xs font-normal text-slate-400">{counted(batches, "batch", "batches")} with stock</span></th>
                <td>{quantityText(onHand, unit)}</td><td>{quantityText(reserved, unit)}</td>
                <td>{quantityText(available, unit)}{available < onHand - reserved && <span className="block text-xs text-amber-200">{quantityText(onHand - reserved - available, unit)} blocked</span>}</td>
                <td>{lowStock === null ? <Link className="text-orange-300 underline" to={`/admin/ingredients?edit=${id}`} aria-label={`Set a low-stock limit for ${name}`}>Not set</Link> : quantityText(lowStock, unit)}</td>
                <td><Tag code={level}>{labelOf(stockLevels, level)}</Tag></td>
                <td><span className="flex gap-2">
                  <Link className={secondary} to={`/admin/inventory/batches?ingredient=${id}`} aria-label={`View batches of ${name}`}>View batches</Link>
                  <Link className={secondary} to={`/admin/inventory/receive?ingredient=${id}`} aria-label={`Add stock of ${name}`}>Add</Link>
                </span></td>
              </tr>
            ))}
          </Table>
        )}
      </Results>
      <StockCheck />
    </InventoryPage>
  );
}
