import { AllergenFields, NutritionFields } from "@/components/admin/FoodFields";
import { Field, Section } from "@/components/admin/fields";
import { PhotoField } from "@/components/admin/PhotoFields";
import RecordPage from "@/components/admin/RecordPage";
import { checkNames, checkNutrition, checkPrice, checkWhole, nutritionBody, nutritionForm, orNull, photoBody, photoForm, problems } from "@/lib/admin-forms";
import { priceText } from "@/lib/catalogue";
import { parseRupees, rupeesInput } from "@/lib/money";

function AddOnFields({ form, set, errors, record }) {
  return (
    <>
      <Section title="Price and quantity" intro={record?.usedByCount ? `A new price counts at once for all ${record.usedByCount} products with this add-on. Past orders keep their price.` : undefined}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Price (₹)" required inputMode="decimal" value={form.price} error={errors.priceMinor} onChange={(price) => set({ price })} />
          <Field label="Smallest quantity per kit" inputMode="numeric" value={form.minQuantity} error={errors.minQuantity} onChange={(minQuantity) => set({ minQuantity })} />
          <Field label="Largest quantity per kit" inputMode="numeric" value={form.maxPerKit} error={errors.maxPerKit} onChange={(maxPerKit) => set({ maxPerKit })} />
        </div>
        <Field label="Description" multiline maxLength={500} value={form.description} error={errors.description} onChange={(description) => set({ description })} />
      </Section>
      <Section title="Picture"><PhotoField value={form.photo} errors={errors} onChange={(photo) => set({ photo })} /></Section>
      <Section title="Food information">
        <NutritionFields legend="Nutrition for one add-on" value={form.nutrition} errors={errors} onChange={(nutrition) => set({ nutrition })} />
        <AllergenFields form={form} set={set} errors={errors} />
      </Section>
    </>
  );
}

const config = {
  kind: "add-ons", title: "Add-ons", singular: "add-on", intro: "Extras that customers can put into a kit. Choose in each product which add-ons fit.",
  states: [["active", "Active"], ["archived", "Archived"]], Fields: AddOnFields, describe: ({ priceMinor, minQuantity, maxPerKit }) => `${priceText(priceMinor)} · ${minQuantity} to ${maxPerKit} per kit`,
  toForm: (record) => ({
    name: record?.name ?? "", slug: record?.slug ?? "", description: record?.description ?? "", price: rupeesInput(record?.priceMinor), minQuantity: String(record?.minQuantity ?? 1), maxPerKit: String(record?.maxPerKit ?? 1),
    photo: record?.photo ? photoForm(record.photo) : null, nutrition: nutritionForm(record?.nutrition), allergenCodes: record?.allergenCodes ?? [], allergensReviewed: record?.allergensReviewed ?? false,
  }),
  toBody: ({ price, photo, nutrition, ...form }) => ({
    ...form, name: form.name.trim(), description: orNull(form.description), priceMinor: parseRupees(price), minQuantity: Number(form.minQuantity), maxPerKit: Number(form.maxPerKit),
    photo: photo ? photoBody(photo) : null, nutrition: nutritionBody(nutrition),
  }),
  validate: (form) => ({
    ...checkNames(form), ...checkNutrition(form.nutrition),
    ...problems({
      priceMinor: checkPrice(form.price), minQuantity: checkWhole(form.minQuantity, 1, 10, "Enter 1 to 10."),
      maxPerKit: checkWhole(form.maxPerKit, 1, 10, "Enter 1 to 10.") ?? (Number(form.maxPerKit) < Number(form.minQuantity) ? "It must not be below the smallest quantity." : null),
    }),
  }),
};

export default function AdminAddOnsPage() { return <RecordPage config={config} />; }
