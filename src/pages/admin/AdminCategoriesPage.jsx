import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { ActionError } from "@/components/admin/feedback";
import { Check, Field, Section } from "@/components/admin/fields";
import { PhotoField } from "@/components/admin/PhotoFields";
import RecordPage from "@/components/admin/RecordPage";
import { panel, quiet } from "@/components/admin/styles";
import { checkNames, orNull, photoBody, photoForm } from "@/lib/admin-forms";
import { privateWrite } from "@/lib/auth-client";
import { notifyCatalogueChanged } from "@/lib/catalogue";

function CategoryFields({ form, set, errors }) {
  return (
    <>
      <Section title="Details">
        <Field label="Description" multiline maxLength={500} value={form.description} error={errors.description} onChange={(description) => set({ description })} />
        <Field className="max-w-40" label="Icon or emoji" maxLength={20} value={form.icon} error={errors.icon} onChange={(icon) => set({ icon })} />
        <Check label="Featured" checked={form.featured} onChange={(featured) => set({ featured })} />
      </Section>
      <Section title="Picture"><PhotoField value={form.photo} errors={errors} onChange={(photo) => set({ photo })} /></Section>
    </>
  );
}

/** The whole list in its order. Every move is saved at once, for all categories together. */
function OrderedList({ records, row }) {
  const [state, setState] = useState({});
  async function move(index, step) {
    const next = [...records];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    setState({ saving: true });
    try {
      await privateWrite("/admin/categories/reorder", "POST", { items: next.map(({ id, version }) => ({ id, version })) });
      setState({ notice: `${records[index].name} is now number ${index + step + 1}.` });
      notifyCatalogueChanged();
    } catch (error) {
      setState({ error });
    }
  }
  return (
    <div className="space-y-3">
      <p role="status" className="text-sm text-slate-300">{state.notice ?? "Customers see the categories in this order."}</p>
      <ActionError error={state.error} />
      <ol className={`${panel} divide-y divide-slate-800 !py-0`}>
        {records.map((record, index) => (
          <li key={record.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="flex">
              <button type="button" className={quiet} aria-label={`Move ${record.name} up`} disabled={state.saving || index === 0} onClick={() => move(index, -1)}><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
              <button type="button" className={quiet} aria-label={`Move ${record.name} down`} disabled={state.saving || index === records.length - 1} onClick={() => move(index, 1)}><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
            </div>
            {row(record)}
          </li>
        ))}
      </ol>
    </div>
  );
}

const config = {
  kind: "categories", title: "Categories", singular: "category", intro: "Groups of meal kits on the menu. Only active categories are shown to customers.",
  states: [["active", "Active"], ["inactive", "Inactive"], ["archived", "Archived"]], canDeactivate: true, pageSize: 100, Fields: CategoryFields,
  describe: ({ description }) => description ?? "", renderList: (props) => <OrderedList {...props} />,
  toForm: (record) => ({
    name: record?.name ?? "", slug: record?.slug ?? "", description: record?.description ?? "", icon: record?.icon ?? "", featured: record?.featured ?? false, photo: record?.photo ? photoForm(record.photo) : null,
  }),
  toBody: (form) => ({ slug: form.slug, name: form.name.trim(), description: orNull(form.description), icon: orNull(form.icon), featured: form.featured, photo: form.photo ? photoBody(form.photo) : null }),
  validate: checkNames,
};

export default function AdminCategoriesPage() { return <RecordPage config={config} />; }
