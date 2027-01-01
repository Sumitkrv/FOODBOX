import { Link } from "react-router-dom";
import { labelOf } from "@/lib/catalogue-labels";
import { quantityText } from "@/lib/inventory-forms";
import { blockReasons, reservationStates } from "@/lib/stock-labels";

/** What the order needs and the batches it comes from. For staff only. */
export default function OrderIngredients({ record }) {
  return (
    <section aria-label="Ingredients and batches" className="space-y-3 text-sm">
      <h2 className="text-xl font-extrabold">Ingredients and batches</h2>
      <p>{labelOf(reservationStates, record.state)} · <Link className="font-semibold text-brand-orange underline" to={`/admin/inventory/reservations/${record.id}`}>Open the reservation</Link></p>
      <ul aria-label="Needed" className="space-y-1">
        {record.requirements.map(({ ingredient, quantity, unit }) => <li key={ingredient.id} className="flex justify-between gap-3"><span className="min-w-0 break-words">{ingredient.name}</span><span className="shrink-0">{quantityText(quantity, unit)}</span></li>)}
      </ul>
      <h3 className="font-bold">Batches</h3>
      <ul aria-label="Batches" className="space-y-1">
        {record.allocations.map(({ batch, ingredient, quantity, unit, blockedBy }) => (
          <li key={batch.id} className="flex flex-wrap justify-between gap-x-3">
            <span className="min-w-0 break-words"><Link className="text-orange-300 underline" to={`/admin/inventory/batches/${batch.id}`}>{batch.reference}</Link> · {ingredient.name}</span>
            <span>{quantityText(quantity, unit)}{blockedBy && <strong className="ml-2 text-amber-200">{labelOf(blockReasons, blockedBy)}</strong>}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
