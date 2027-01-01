import { Link } from "react-router-dom";
import { Field, Section } from "@/components/admin/fields";
import { Table, Tag } from "@/components/admin/inventory/shared";
import RecordPage from "@/components/admin/RecordPage";
import RecordPicker from "@/components/admin/RecordPicker";
import { panel, secondary } from "@/components/admin/styles";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { checkNames, counted, orNull } from "@/lib/admin-forms";
import { labelOf, useCatalogue } from "@/lib/catalogue";
import { momentText, quantityText } from "@/lib/inventory-forms";
import { batchStatuses } from "@/lib/stock-labels";

function SupplierFields({ form, set, errors }) {
  const field = (name, label, props) => <Field label={label} value={form[name]} error={errors[name]} onChange={(value) => set({ [name]: value })} {...props} />;
  return (
    <>
      <Section title="Contact" intro="Only administrators see this. Enter only what the supplier gave you.">
        <div className="grid gap-4 sm:grid-cols-2">
          {field("contactName", "Contact person", { maxLength: 120 })}{field("registrationReference", "Registration number", { maxLength: 60 })}
          {field("email", "Email", { type: "email", maxLength: 254 })}{field("phone", "Phone", { type: "tel", maxLength: 30 })}
        </div>
        {field("address", "Address", { multiline: true, maxLength: 500 })}{field("notes", "Notes", { multiline: true, maxLength: 1000 })}
      </Section>
      <Section title="Delivers" intro="What usually comes from this supplier.">
        {form.ingredients.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {form.ingredients.map(({ id, name }) => <li key={id}><button type="button" className={secondary} aria-label={`Remove ${name}`} onClick={() => set({ ingredients: form.ingredients.filter((entry) => entry.id !== id) })}>{name}<span aria-hidden="true" className="ml-2">×</span></button></li>)}
          </ul>
        )}
        {errors.ingredientIds && <p role="alert" className="text-sm text-red-300">{errors.ingredientIds}</p>}
        <RecordPicker kind="ingredients" label="Add an ingredient" taken={form.ingredients.map(({ id }) => id)} onPick={({ id, name }) => set({ ingredients: [...form.ingredients, { id, name }] })} />
      </Section>
    </>
  );
}

function Deliveries({ record }) {
  const { data, meta, error, pending, reload } = useCatalogue(`/admin/inventory/batches?supplier=${record.id}&limit=10`, { privateAccess: true });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Deliveries</h2>{meta?.totalPages > 1 && <Link className={secondary} to={`/admin/inventory/batches?supplier=${record.id}`}>All {meta.total}</Link>}</div>
      {pending && <p role="status">Loading deliveries…</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {data?.length === 0 && <p className={panel}>Nothing was received from this supplier yet.</p>}
      {data?.length > 0 && (
        <Table label="Deliveries" head={["Received", "Ingredient", "Quantity", "Lot", "Status", "Batch"]}>
          {data.map((batch) => (
            <tr key={batch.id}><td>{momentText(batch.receivedAt)}</td><td>{batch.ingredient.name}</td><td>{quantityText(batch.received, batch.unit)}</td><td>{batch.lotNumber ?? "—"}</td><td><Tag code={batch.status}>{labelOf(batchStatuses, batch.status)}</Tag></td>
              <td><Link className="text-orange-300 underline" to={`/admin/inventory/batches/${batch.id}`}>{batch.reference}</Link></td></tr>
          ))}
        </Table>
      )}
    </div>
  );
}

const texts = ["contactName", "email", "phone", "address", "registrationReference", "notes"];
const config = {
  kind: "suppliers", title: "Suppliers", singular: "supplier", intro: "Who delivers the ingredients. Customers never see suppliers or purchase costs.",
  states: [["active", "Active"], ["archived", "Archived"]], Fields: SupplierFields, Related: Deliveries,
  usedText: ({ usedByCount }) => usedByCount ? counted(usedByCount, "delivery", "deliveries") : "no deliveries yet",
  archiveNote: "It is not deleted. It cannot be chosen for new deliveries, and past deliveries keep its name.",
  describe: ({ ingredients }) => ingredients.slice(0, 4).map(({ name }) => name).join(", ") + (ingredients.length > 4 ? ` and ${ingredients.length - 4} more` : ""),
  toForm: (record) => ({ name: record?.name ?? "", slug: record?.slug ?? "", ...Object.fromEntries(texts.map((name) => [name, record?.[name] ?? ""])), ingredients: record?.ingredients ?? [] }),
  toBody: ({ ingredients, name, slug, ...form }) => ({ slug, name: name.trim(), ...Object.fromEntries(texts.map((field) => [field, orNull(form[field])])), ingredientIds: ingredients.map(({ id }) => id) }),
  validate: checkNames,
};

export default function AdminSuppliersPage() { return <RecordPage config={config} />; }
