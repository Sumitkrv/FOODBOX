import { Link } from "react-router-dom";
import { Choice, Filters, InventoryPage, RecordChoice, Results, Table, Tag } from "@/components/admin/inventory/shared";
import { useStockList } from "@/components/admin/inventory/use-stock";
import { primary, secondary } from "@/components/admin/styles";
import { labelOf } from "@/lib/catalogue";
import { dayText, momentText, quantityText } from "@/lib/inventory-forms";
import { batchSorts, batchStatuses, expiryStates } from "@/lib/stock-labels";

const expiryChoices = [["ok", "Not expired"], ["soon", "Expires soon"], ["expired", "Expired"], ["none", "Without a date"]];
const stockChoices = [["in", "With stock"], ["empty", "Empty"]];

export default function AdminBatchesPage() {
  const list = useStockList("/admin/inventory/batches", ["q", "ingredient", "supplier", "status", "expiry", "stock", "sort"]);
  return (
    <InventoryPage title="Batches" intro="Every delivery with its own expiry date. The one that expires first is used first." action={<Link className={primary} to="/admin/inventory/receive">Add stock</Link>}>
      <Filters list={list} search="Search by ingredient, reference, lot, or delivery note">
        <RecordChoice list={list} name="ingredient" label="Ingredient" any="All ingredients" kind="ingredients" />
        <RecordChoice list={list} name="supplier" label="Supplier" any="All suppliers" kind="suppliers" />
        <Choice list={list} name="status" label="Status" any="Any status" options={batchStatuses} />
        <Choice list={list} name="expiry" label="Expiry" any="Any date" options={expiryChoices} />
        <Choice list={list} name="stock" label="Stock" any="With and without" options={stockChoices} />
        <Choice list={list} name="sort" label="Order" options={[["", batchSorts[0][1]], ...batchSorts.slice(1)]} />
      </Filters>
      <Results list={list} empty="No stock was received yet.">
        {(rows) => (
          <Table label="Batches" head={["Batch", "Supplier", "On hand", "Reserved", "Expires", "Status", "Actions"]}>
            {rows.map((batch) => (
              <tr key={batch.id}>
                <th scope="row" className="font-semibold">{batch.ingredient.name}<span className="block text-xs font-normal text-slate-400">{batch.reference}{batch.lotNumber && ` · lot ${batch.lotNumber}`}</span></th>
                <td>{batch.supplier?.name ?? "Not recorded"}<span className="block text-xs text-slate-400">{momentText(batch.receivedAt)}</span></td>
                <td>{quantityText(batch.onHand, batch.unit)}<span className="block text-xs text-slate-400">of {quantityText(batch.received, batch.unit)}</span></td>
                <td>{quantityText(batch.reserved, batch.unit)}</td>
                <td>{dayText(batch.expiresOn)} {batch.expiry !== "OK" && <Tag code={batch.expiry}>{labelOf(expiryStates, batch.expiry)}</Tag>}</td>
                <td><Tag code={batch.status}>{labelOf(batchStatuses, batch.status)}</Tag></td>
                <td><Link className={secondary} to={`/admin/inventory/batches/${batch.id}`} aria-label={`Open batch ${batch.reference}`}>Open</Link></td>
              </tr>
            ))}
          </Table>
        )}
      </Results>
    </InventoryPage>
  );
}
