import { Link } from "react-router-dom";
import { ActionError } from "@/components/admin/feedback";
import { Choice, Filters, InventoryPage, Results, Tag } from "@/components/admin/inventory/shared";
import { useStockAction, useStockList } from "@/components/admin/inventory/use-stock";
import { panel, secondary } from "@/components/admin/styles";
import { labelOf } from "@/lib/catalogue";
import { dayText, momentText, quantityText } from "@/lib/inventory-forms";
import { alertStates, alertTypes } from "@/lib/stock-labels";

const text = ({ type, unit, quantity, threshold, batch }) => type === "LOW_STOCK"
  ? `${quantityText(quantity, unit)} can be promised. The limit is ${quantityText(threshold, unit)}.`
  : `${quantityText(quantity, unit)} in batch ${batch?.reference ?? "without a record"}${batch?.expiresOn ? `, last usable day ${dayText(batch.expiresOn)}` : ""}.`;

export default function AdminStockAlertsPage() {
  const list = useStockList("/admin/inventory/alerts", ["state", "type"]);
  const action = useStockAction();
  return (
    <InventoryPage title="Stock alerts" intro="An alert closes on its own when the stock changes. Low stock uses the limit of the ingredient, and “expires soon” uses its warning time. Without them there is no such alert.">
      <Filters list={list}>
        <Choice list={list} name="state" label="State" options={[["", "Open"], ...alertStates]} />
        <Choice list={list} name="type" label="Kind" any="Every kind" options={alertTypes} />
      </Filters>
      <ActionError error={action.error} />
      <Results list={list} empty="There are no open alerts.">
        {(rows) => (
          <ul className={`${panel} divide-y divide-slate-800 !py-0`}>
            {rows.map((alert) => (
              <li key={alert.id} className="flex flex-wrap items-center gap-3 py-3">
                <Tag code={alert.type}>{labelOf(alertTypes, alert.type)}</Tag>
                <div className="min-w-52 flex-1 text-sm">
                  <p><strong>{alert.ingredient.name}</strong>: {text(alert)}</p>
                  <p className="text-xs text-slate-400">Since {momentText(alert.createdAt)}{alert.acknowledgedBy && ` · seen by ${alert.acknowledgedBy}`}{alert.resolvedAt && ` · resolved ${momentText(alert.resolvedAt)}`}</p>
                </div>
                <Link className={secondary} to={alert.batch ? `/admin/inventory/batches/${alert.batch.id}` : `/admin/inventory/batches?ingredient=${alert.ingredient.id}&stock=in`} aria-label={`Open the ${alert.batch ? "batch" : "batches"} of ${alert.ingredient.name}`}>{alert.batch ? "Open batch" : "View batches"}</Link>
                {alert.state === "ACTIVE" && <button type="button" className={secondary} disabled={action.pending} aria-label={`Mark the alert for ${alert.ingredient.name} as seen`} onClick={() => action.send(`/admin/inventory/alerts/${alert.id}/acknowledge`)}>Mark as seen</button>}
              </li>
            ))}
          </ul>
        )}
      </Results>
    </InventoryPage>
  );
}
