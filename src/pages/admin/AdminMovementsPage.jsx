import { Link } from "react-router-dom";
import { Choice, DayFilter, Filters, InventoryPage, RecordChoice, Results, Table, Tag } from "@/components/admin/inventory/shared";
import { useStockList } from "@/components/admin/inventory/use-stock";
import { labelOf, priceText, useCatalogue } from "@/lib/catalogue";
import { changeText, momentText, quantityText } from "@/lib/inventory-forms";
import { movementTypes, wasteReasons } from "@/lib/stock-labels";

export default function AdminMovementsPage() {
  const list = useStockList("/admin/inventory/movements", ["ingredient", "batch", "reservation", "type", "actor", "from", "to"]);
  const { data: people = [] } = useCatalogue("/admin/inventory/operators", { privateAccess: true });
  return (
    <InventoryPage title="Movements" intro="Every change of stock, newest first. Nobody can edit or delete a movement.">
      <Filters list={list}>
        <RecordChoice list={list} name="ingredient" label="Ingredient" any="All ingredients" kind="ingredients" />
        <Choice list={list} name="type" label="Kind" any="Every kind" options={movementTypes} />
        <Choice list={list} name="actor" label="Person" any="Everyone" options={people.map(({ id, name }) => [id, name])} />
        <DayFilter list={list} name="from" label="From" /><DayFilter list={list} name="to" label="To" />
      </Filters>
      {(list.value("batch") || list.value("reservation")) && <p className="text-sm text-slate-300">Only movements of one {list.value("batch") ? "batch" : "reservation"}. Clear the filters to see all.</p>}
      <Results list={list} empty="Nothing moved yet.">
        {(rows) => (
          <Table label="Movements" head={["When", "Kind", "Ingredient and batch", "On hand", "Reserved", "By", "Reason"]}>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{momentText(row.createdAt)}</td><td><Tag code={row.type}>{labelOf(movementTypes, row.type)}</Tag></td>
                <td><strong>{row.ingredient.name}</strong><Link className="block text-xs text-orange-300 underline" to={`/admin/inventory/batches/${row.batch.id}`}>{row.batch.reference}</Link></td>
                <td>{changeText(row.onHandChange, row.unit)}<span className="block text-xs text-slate-400">{quantityText(row.onHandBefore, row.unit)} → {quantityText(row.onHandAfter, row.unit)}</span></td>
                <td>{changeText(row.reservedChange, row.unit)}<span className="block text-xs text-slate-400">{quantityText(row.reservedBefore, row.unit)} → {quantityText(row.reservedAfter, row.unit)}</span></td>
                <td>{row.actor?.name ?? "FOODBOX system"}</td>
                <td className="max-w-72 whitespace-normal">{row.reason}{row.wasteReason && <span className="block text-xs text-slate-400">{labelOf(wasteReasons, row.wasteReason)} · {row.wasteCostMinor === undefined ? "cost not known" : `cost ${priceText(row.wasteCostMinor)}`}</span>}
                  {row.reservationId && <Link className="block text-xs text-orange-300 underline" to={`/admin/inventory/reservations/${row.reservationId}`}>Reservation</Link>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Results>
    </InventoryPage>
  );
}
