import { AllergenFields } from "@/components/admin/FoodFields";
import { Field, Section } from "@/components/admin/fields";
import RecordPage from "@/components/admin/RecordPage";
import { baseUnits, checkNames, checkWhole, orNull, problems, unitsFor, wholeNumber } from "@/lib/admin-forms";
import { allergens, labelOf, labelsOf } from "@/lib/catalogue";
import { checkThreshold, orAmount } from "@/lib/inventory-forms";
import { expiryPolicies } from "@/lib/stock-labels";

function IngredientFields({ form, set, errors, record }) {
  return (
    <>
      <Section title="Measuring">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Measured in" options={baseUnits} value={form.baseUnit} error={errors.baseUnit} hint={record ? "It can change only while no recipe or add-on uses this ingredient." : "Recipes calculate in this unit."}
            onChange={(baseUnit) => set({ baseUnit, displayUnit: baseUnit })} />
          <Field label="Preferred unit" options={unitsFor(form.baseUnit)} value={form.displayUnit} error={errors.displayUnit} onChange={(displayUnit) => set({ displayUnit })} />
        </div>
        <Field label="Description" multiline maxLength={500} value={form.description} error={errors.description} onChange={(description) => set({ description })} />
      </Section>
      <Section title="Allergens and storage">
        <AllergenFields form={form} set={set} errors={errors} hint="Every recipe with this ingredient shows these allergens." />
        <Field label="Handling" multiline maxLength={500} value={form.handlingRequirements} error={errors.handlingRequirements} onChange={(handlingRequirements) => set({ handlingRequirements })} />
        <Field label="Storage" multiline maxLength={500} value={form.storageInstructions} error={errors.storageInstructions} onChange={(storageInstructions) => set({ storageInstructions })} />
        <Field label="Where this information comes from" maxLength={300} value={form.sourceNote} error={errors.sourceNote} hint="Only for the team" onChange={(sourceNote) => set({ sourceNote })} />
      </Section>
      <Section title="Stock rules" intro="An empty field means that nobody decided yet. FOODBOX then gives no such warning.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={`Low-stock limit (${form.baseUnit})`} inputMode="decimal" value={form.lowStock} error={errors.lowStock} hint="An alert opens at this quantity" onChange={(lowStock) => set({ lowStock })} />
          <Field label={`Reorder at (${form.baseUnit})`} inputMode="decimal" value={form.reorder} error={errors.reorder} onChange={(reorder) => set({ reorder })} />
          <Field label="Expiry" options={expiryPolicies} value={form.expiryPolicy} error={errors.expiryPolicy} hint={form.expiryPolicy === "non-expiring" ? "Say above where this information comes from" : "Every delivery needs the date from its package"} onChange={(expiryPolicy) => set({ expiryPolicy })} />
          <Field label="Warn before expiry (days)" inputMode="numeric" value={form.expiryWarningDays} error={errors.expiryWarningDays} onChange={(expiryWarningDays) => set({ expiryWarningDays })} />
        </div>
      </Section>
    </>
  );
}

const text = (value) => value === undefined || value === null ? "" : String(value);
const config = {
  kind: "ingredients", title: "Ingredients", singular: "ingredient", intro: "The items that recipes are made of. Their stock is under Inventory.",
  states: [["active", "Active"], ["archived", "Archived"]], Fields: IngredientFields,
  describe: ({ baseUnit, allergenCodes, allergensReviewed }) => [labelOf(baseUnits, baseUnit), allergenCodes.length ? labelsOf(allergens, allergenCodes) : allergensReviewed ? "no allergens" : "allergens not checked"].join(" · "),
  toForm: (record) => ({
    name: record?.name ?? "", slug: record?.slug ?? "", description: record?.description ?? "", baseUnit: record?.baseUnit ?? "g", displayUnit: record?.displayUnit ?? record?.baseUnit ?? "g",
    allergenCodes: record?.allergenCodes ?? [], allergensReviewed: record?.allergensReviewed ?? false, storageInstructions: record?.storageInstructions ?? "", sourceNote: record?.sourceNote ?? "",
    handlingRequirements: record?.handlingRequirements ?? "", lowStock: text(record?.lowStock), reorder: text(record?.reorder), expiryPolicy: record?.expiryPolicy ?? "tracked", expiryWarningDays: text(record?.expiryWarningDays),
  }),
  toBody: (form) => ({
    ...form, name: form.name.trim(), description: orNull(form.description), storageInstructions: orNull(form.storageInstructions), sourceNote: orNull(form.sourceNote),
    handlingRequirements: orNull(form.handlingRequirements), lowStock: orAmount(form.lowStock), reorder: orAmount(form.reorder), expiryWarningDays: wholeNumber(form.expiryWarningDays),
  }),
  validate: (form) => ({
    ...checkNames(form),
    ...problems({
      lowStock: checkThreshold(form.lowStock), reorder: checkThreshold(form.reorder), expiryWarningDays: form.expiryWarningDays.trim() ? checkWhole(form.expiryWarningDays, 1, 730, "Enter 1 to 730 days, or leave it empty.") : null,
      sourceNote: form.expiryPolicy === "non-expiring" && !form.sourceNote.trim() ? "Say who confirmed that this ingredient does not expire." : null,
    }),
  }),
};

export default function AdminIngredientsPage() { return <RecordPage config={config} />; }
