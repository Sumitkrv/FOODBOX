import { useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { Check as Tick, Circle, TriangleAlert } from "lucide-react";
import { ConfirmDialog, StateBadge } from "@/components/admin/feedback";
import { Check, CheckList, Field, RowButtons, Section } from "@/components/admin/fields";
import FormBar from "@/components/admin/FormBar";
import { PhotoList } from "@/components/admin/PhotoFields";
import RecordPicker from "@/components/admin/RecordPicker";
import { secondary } from "@/components/admin/styles";
import { useRecordForm } from "@/components/admin/use-record-form";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { counted, productBody, productForm, productProblems, toSlug } from "@/lib/admin-forms";
import { allergens, dietaryTags, diets, difficulties, labelOf, labelsOf, priceText, spiceLabels, useCatalogue } from "@/lib/catalogue";
import { listedNutrients, nutrientText } from "@/lib/nutrition";

const sections = [["basics", "Basics"], ["media", "Pictures"], ["recipe", "Recipe"], ["variants", "Sizes and prices"], ["add-ons", "Add-ons"], ["diet", "Diet and nutrition"], ["publishing", "Publishing"]];
const time = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });

function Facts({ rows }) {
  return <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">{rows.map(([label, value]) => <div key={label} className="flex justify-between gap-4 border-b border-slate-800 pb-1"><dt className="text-slate-400">{label}</dt><dd className="text-right">{value}</dd></div>)}</dl>;
}

/** The picker sends full recipe records. The saved product sends a summary. Both become the same facts here. */
const recipeSummary = (recipe) => ({
  id: recipe.id, name: recipe.name, active: true, servings: recipe.servings, prepMinutes: recipe.prepMinutes, cookMinutes: recipe.cookMinutes, difficulty: recipe.difficulty, spiceLevel: recipe.spiceLevel,
  dietType: recipe.dietType, dietaryTags: recipe.dietaryTags, allergens: { codes: recipe.allergenCodes, reviewed: recipe.allergensReviewed }, nutrition: recipe.nutrition,
  storageInstructions: recipe.storageInstructions, shelfLifeDays: recipe.shelfLifeDays, ingredientCount: recipe.ingredients.length, stepCount: recipe.steps.length,
});

function Sizes({ form, set, errors }) {
  const change = (index, part) => set({ variants: form.variants.map((entry, position) => position === index ? { ...entry, ...part } : entry) });
  return (
    <>
      {errors.variants && <p role="alert" className="text-sm text-red-300">{errors.variants}</p>}
      <ol className="space-y-3">
        {form.variants.map((variant, index) => (
          <li key={variant.key} className="rounded-xl border border-slate-800 p-3">
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 break-words text-sm text-slate-400">{variant.id ? <>ID <span className="font-mono text-slate-200">{variant.id}</span></> : "New size. It gets its ID when you save."}</p>
              <RowButtons list={form.variants} index={index} name={variant.label || `size ${index + 1}`} onChange={(variants) => set({ variants })} />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Field label="Name" required maxLength={60} placeholder="2 servings" value={variant.label} error={errors[`variants.${index}.label`]} onChange={(label) => change(index, { label })} />
              <Field label="Servings" required inputMode="numeric" value={variant.servings} error={errors[`variants.${index}.servings`]} onChange={(servings) => change(index, { servings })} />
              <Field label="Price (₹)" required inputMode="decimal" value={variant.price} error={errors[`variants.${index}.priceMinor`]} onChange={(price) => change(index, { price })} />
              <Field label="Earlier price (₹)" inputMode="decimal" value={variant.compareAt} error={errors[`variants.${index}.compareAtMinor`]} hint="Only a price you really charged" onChange={(compareAt) => change(index, { compareAt })} />
            </div>
            <Check label="Active" checked={variant.enabled} onChange={(enabled) => change(index, { enabled })} />
          </li>
        ))}
      </ol>
      <button type="button" className={secondary} onClick={() => set({ variants: [...form.variants, { key: crypto.randomUUID(), label: "", servings: "", price: "", compareAt: "", enabled: true }] })}>Add a size</button>
      <p className="text-xs text-slate-400">Set each price yourself. A price is never calculated from another size. What can be ordered follows from the <Link className="underline" to="/admin/inventory">ingredient stock</Link>.</p>
    </>
  );
}

function Extras({ form, set, errors }) {
  const change = (index, part) => set({ addOns: form.addOns.map((entry, position) => position === index ? { ...entry, ...part } : entry) });
  const sizes = form.variants.filter(({ id }) => id);
  return (
    <>
      {errors.addOns && <p role="alert" className="text-sm text-red-300">{errors.addOns}</p>}
      <ul className="space-y-3">
        {form.addOns.map((offer, index) => (
          <li key={offer.addOnId} className="space-y-2 rounded-xl border border-slate-800 p-3">
            <div className="flex items-center justify-between gap-3">
              <p className="font-semibold">{offer.name} <span className="font-normal text-slate-400">{priceText(offer.priceMinor)}{!offer.active && " · not active, so customers do not see it"}</span></p>
              <RowButtons list={form.addOns} index={index} name={offer.name} onChange={(addOns) => set({ addOns })} />
            </div>
            {errors[`addOns.${index}`] && <p role="alert" className="text-sm text-red-300">{errors[`addOns.${index}`]}</p>}
            <Field className="max-w-60" label={`Most per kit (up to ${offer.maxPerKit})`} inputMode="numeric" placeholder={String(offer.maxPerKit)} value={offer.maxQuantity} error={errors[`addOns.${index}.maxQuantity`]} onChange={(maxQuantity) => change(index, { maxQuantity })} />
            {sizes.length > 1 && <CheckList legend="Only with these sizes" hint="Tick nothing to offer it with every size." options={sizes.map(({ id, label }) => [id, label])} value={offer.variants} onChange={(variants) => change(index, { variants })} />}
          </li>
        ))}
      </ul>
      <RecordPicker kind="add-ons" label="Add an add-on" taken={form.addOns.map(({ addOnId }) => addOnId)} describe={({ priceMinor }) => priceText(priceMinor)}
        onPick={({ id, name, priceMinor, maxPerKit }) => set({ addOns: [...form.addOns, { addOnId: id, name, priceMinor, maxPerKit, active: true, maxQuantity: "", variants: [] }] })} />
    </>
  );
}

function Checklist({ items }) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {items.map(({ key, label, ok, required, message }) => {
        const Icon = ok ? Tick : required ? Circle : TriangleAlert;
        return (
          <li key={key} className="flex gap-2 text-sm">
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${ok ? "text-emerald-300" : required ? "text-red-300" : "text-amber-300"}`} aria-hidden="true" />
            <span><span className="font-semibold">{label}</span><span className="sr-only">{ok ? ": done" : required ? ": missing, needed to publish" : ": missing, optional"}</span>{!ok && <span className="block text-slate-400">{message}</span>}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Editor({ product }) {
  const location = useLocation();
  const [asking, setAsking] = useState(null);
  const categories = useCatalogue("/admin/categories?limit=100", { privateAccess: true });
  const editor = useRecordForm({
    path: "/admin/products", initial: product, toForm: productForm, toBody: productBody, validate: productProblems, notice: location.state?.notice, editPath: (id) => `/admin/products/${id}/edit`,
  });
  const { record, form, errors, set, saving, dirty } = editor;
  const { recipe } = form;
  const archived = record?.status === "archived", published = record?.status === "published";
  const locked = saving || dirty;
  const usable = categories.data?.filter(({ id, state }) => state !== "archived" || form.categoryIds.includes(id)) ?? [];
  const nutrition = listedNutrients(recipe?.nutrition ?? {});
  const act = (method, suffix, notice) => () => { setAsking(null); void editor.act(method, suffix, notice); };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{record ? record.name : "New product"}</h1>
        {record && <StateBadge state={record.status} />}
        <Link className={`${secondary} ml-auto`} to="/admin/products">Back to the list</Link>
      </div>
      <nav aria-label="Sections" className="flex gap-2 overflow-x-auto pb-1 text-sm scrollbar-hide">
        {sections.map(([id, label]) => <button key={id} type="button" className="shrink-0 rounded-lg bg-slate-800 px-3 py-2 font-medium hover:bg-slate-700" onClick={() => document.getElementById(id)?.scrollIntoView({ block: "start" })}>{label}</button>)}
      </nav>
      {archived && <p role="status" className="rounded-xl border border-slate-700 bg-slate-900 p-3 text-sm">This product is archived. Restore it as a draft to change it.</p>}
      <form noValidate onSubmit={(event) => { event.preventDefault(); void editor.save(); }} className="space-y-5">
        <fieldset disabled={saving || archived} className="min-w-0 space-y-5">
          <Section id="basics" title="Basics">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" required maxLength={120} value={form.name} error={errors.name} onChange={(name) => set({ name, ...(!record && form.slug === toSlug(form.name) && { slug: toSlug(name) }) })} />
              <Field label="Address name" required maxLength={80} value={form.slug} error={errors.slug} readOnly={Boolean(record)} hint={record ? "It never changes, because links and orders use it." : "The last part of the page address"} onChange={(slug) => set({ slug })} />
            </div>
            <Field label="Short description" maxLength={200} value={form.shortDescription} error={errors.shortDescription} hint="Shown on the menu" onChange={(shortDescription) => set({ shortDescription })} />
            <Field label="Description" multiline rows={4} maxLength={2000} value={form.description} error={errors.description} onChange={(description) => set({ description })} />
            {categories.error ? <CatalogueError error={categories.error} retry={categories.reload} />
              : <CheckList legend="Categories" options={usable.map(({ id, name, state }) => [id, state === "active" ? name : `${name} (${state})`])} value={form.categoryIds} error={errors.categoryIds} hint={categories.pending ? "Loading…" : "Up to five"} onChange={(categoryIds) => set({ categoryIds })} />}
            <div className="flex flex-wrap items-end gap-6">
              <Check label="Featured on the home page" checked={form.featured} onChange={(featured) => set({ featured })} />
              <Field className="max-w-48" label="Place in the menu" inputMode="numeric" value={form.sortOrder} error={errors.sortOrder} hint="Lower numbers come first" onChange={(sortOrder) => set({ sortOrder })} />
            </div>
          </Section>

          <Section id="media" title="Pictures" intro="The first picture is the main one. Up to eight.">
            <PhotoList name="photos" max={8} value={form.photos} errors={errors} onChange={(photos) => set({ photos })} />
          </Section>

          <Section id="recipe" title="Recipe" intro="Times, ingredients, and steps come from the recipe and are changed there.">
            {recipe ? (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <p className="font-semibold">{recipe.name}{!recipe.active && <span className="text-amber-200"> (archived)</span>}</p>
                  <Link className={secondary} to={`/admin/recipes?edit=${recipe.id}`}>Open recipe</Link>
                  <button type="button" className={secondary} onClick={() => set({ recipe: null })}>Choose another</button>
                </div>
                <Facts rows={[["Amounts written for", counted(recipe.servings, "serving")], ["Preparation", recipe.prepMinutes ? `${recipe.prepMinutes} min` : "Not listed"], ["Cooking", `${recipe.cookMinutes} min`],
                  ["Difficulty", recipe.difficulty ? labelOf(difficulties, recipe.difficulty) : "Not listed"], ["Ingredients", recipe.ingredientCount], ["Steps", recipe.stepCount]]} />
              </>
            ) : <RecordPicker kind="recipes" label="Choose a recipe" describe={({ cookMinutes }) => `${cookMinutes} min`} onPick={(picked) => set({ recipe: recipeSummary(picked) })} />}
            {errors.recipeId && <p role="alert" className="text-sm text-red-300">{errors.recipeId}</p>}
          </Section>

          <Section id="variants" title="Sizes and prices" intro="Each size is one choice for customers, with its own price."><Sizes form={form} set={set} errors={errors} /></Section>
          <Section id="add-ons" title="Add-ons" intro="The price belongs to the add-on, so it is the same in every product."><Extras form={form} set={set} errors={errors} /></Section>

          <Section id="diet" title="Diet and nutrition" intro="This is what customers will see. It comes from the recipe.">
            {recipe ? (
              <Facts rows={[
                ["Diet", recipe.dietType === "unspecified" ? "Not listed" : labelOf(diets, recipe.dietType)], ["Preferences", labelsOf(dietaryTags, recipe.dietaryTags) || "None"], ["Spice", spiceLabels[recipe.spiceLevel - 1]],
                ["Allergens", `${labelsOf(allergens, recipe.allergens.codes) || "None listed"}${recipe.allergens.reviewed ? "" : " (not checked yet)"}`],
                ...(nutrition.length ? nutrition.map(([key, label, unit]) => [`${label} per serving`, nutrientText(recipe.nutrition[key], unit)]) : [["Nutrition", "Not listed"]]),
                ["Storage", recipe.storageInstructions ?? "Not listed"], ["Keeps for", recipe.shelfLifeDays ? counted(recipe.shelfLifeDays, "day") : "Not listed"],
              ]} />
            ) : <p className="text-sm text-slate-400">Choose a recipe first.</p>}
          </Section>
        </fieldset>

        <Section id="publishing" title="Publishing">
          {record ? (
            <>
              {dirty && <p className="text-sm text-amber-200">This list shows the saved version. Save to check your changes.</p>}
              <Checklist items={record.checklist} />
              <p className="text-xs text-slate-400">Last saved {time.format(new Date(record.updatedAt))}{record.updatedBy && ` by ${record.updatedBy}`}</p>
              <div className="flex flex-wrap gap-3">
                <a className={secondary} href={`/admin/products/${record.id}/preview`} target="_blank" rel="noreferrer">Preview the saved version</a>
                {!published && !archived && <button type="button" className={secondary} disabled={locked} onClick={act("POST", "/publish", "Published. Customers can see it now.")}>Publish</button>}
                {published && <button type="button" className={secondary} disabled={locked} onClick={() => setAsking("unpublish")}>Unpublish</button>}
                {archived ? <button type="button" className={secondary} disabled={saving} onClick={act("POST", "/unpublish", "Restored as a draft.")}>Restore as a draft</button>
                  : <button type="button" className={secondary} disabled={locked} onClick={() => setAsking("archive")}>Archive</button>}
              </div>
              {dirty && !archived && <p className="text-sm text-slate-400">Save or undo your changes before you publish or archive.</p>}
            </>
          ) : <p className="text-sm text-slate-400">Save the draft first. The list of what is still missing appears here.</p>}
        </Section>
        {!archived && <FormBar editor={editor} label={published ? "Save changes" : "Save draft"} />}
        {archived && <p role="status" className="text-sm">{editor.notice}</p>}
      </form>
      {asking === "archive" && <ConfirmDialog title={`Archive “${record.name}”?`} confirm="Archive" onCancel={() => setAsking(null)} onConfirm={act("DELETE", "", "Archived.")}><p>It leaves the menu. It is not deleted, and past orders stay as they are.</p></ConfirmDialog>}
      {asking === "unpublish" && <ConfirmDialog title={`Unpublish “${record.name}”?`} confirm="Unpublish" onCancel={() => setAsking(null)} onConfirm={act("POST", "/unpublish", "Unpublished. It is a draft again.")}><p>Customers can no longer see or order it.</p></ConfirmDialog>}
      {editor.guard}
    </div>
  );
}

export default function AdminProductEditPage() {
  const { id } = useParams();
  const { data, error, pending, reload } = useCatalogue(id ? `/admin/products/${encodeURIComponent(id)}` : null, { privateAccess: true });
  if (id && pending) return <p role="status">Loading product…</p>;
  if (id && !data) return <div className="space-y-4"><h1 className="text-2xl font-bold">Product</h1><CatalogueError error={error} retry={reload} /><Link className={secondary} to="/admin/products">Back to the list</Link></div>;
  return <Editor key={id ?? "new"} product={id ? data : null} />;
}
