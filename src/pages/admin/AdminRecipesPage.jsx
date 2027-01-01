import { AllergenFields, NutritionFields } from "@/components/admin/FoodFields";
import { CheckList, Field, RowButtons, Section } from "@/components/admin/fields";
import RecordPage from "@/components/admin/RecordPage";
import RecordPicker from "@/components/admin/RecordPicker";
import { secondary } from "@/components/admin/styles";
import { counted, recipeBody, recipeForm, recipeProblems, unitsFor } from "@/lib/admin-forms";
import { cuisines, dietaryTags, diets, difficulties, spiceLabels } from "@/lib/catalogue";

function RecipeFields({ form, set, errors, record }) {
  const setLines = (ingredients) => set({ ingredients, ...(record?.allergensReviewed && { allergensReviewed: false }) });
  const line = (index, change) => setLines(form.ingredients.map((entry, position) => position === index ? { ...entry, ...change } : entry));
  const step = (index, change) => set({ steps: form.steps.map((entry, position) => position === index ? { ...entry, ...change } : entry) });
  return (
    <>
      <Section title="Overview">
        <Field label="Description" multiline maxLength={2000} value={form.description} error={errors.description} onChange={(description) => set({ description })} />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="The amounts below are for (servings)" required inputMode="numeric" value={form.servings} error={errors.servings} onChange={(servings) => set({ servings })} />
          <Field label="Preparation (minutes)" inputMode="numeric" value={form.prepMinutes} error={errors.prepMinutes} onChange={(prepMinutes) => set({ prepMinutes })} />
          <Field label="Cooking (minutes)" required inputMode="numeric" value={form.cookMinutes} error={errors.cookMinutes} onChange={(cookMinutes) => set({ cookMinutes })} />
          <Field label="Difficulty" options={[["", "Not listed"], ...difficulties]} value={form.difficulty} error={errors.difficulty} onChange={(difficulty) => set({ difficulty })} />
          <Field label="Cuisine" options={[["", "Not listed"], ...cuisines]} value={form.cuisine} error={errors.cuisine} onChange={(cuisine) => set({ cuisine })} />
          <Field label="Spice" options={spiceLabels.map((label, index) => [String(index + 1), label])} value={form.spiceLevel} error={errors.spiceLevel} onChange={(spiceLevel) => set({ spiceLevel })} />
          <Field label="Diet" options={[["unspecified", "Not listed"], ...diets]} value={form.dietType} error={errors.dietType} onChange={(dietType) => set({ dietType })} />
        </div>
        <CheckList legend="Dietary preferences" options={dietaryTags} value={form.dietaryTags} error={errors.dietaryTags} hint="Tick only what the recipe really meets." onChange={(tags) => set({ dietaryTags: tags })} />
      </Section>

      <Section title="Ingredients" intro="Larger and smaller kits are calculated from these amounts.">
        {errors.ingredients && <p role="alert" className="text-sm text-red-300">{errors.ingredients}</p>}
        <ol className="space-y-3">
          {form.ingredients.map((entry, index) => (
            <li key={entry.ingredientId} className="rounded-xl border border-slate-800 p-3">
              <div className="flex items-center justify-between gap-3"><p className="font-semibold">{entry.name}</p><RowButtons list={form.ingredients} index={index} name={entry.name} onChange={setLines} /></div>
              {errors[`ingredients.${index}`] && <p role="alert" className="text-sm text-red-300">{errors[`ingredients.${index}`]}</p>}
              <div className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Field label="Amount" required inputMode="decimal" value={entry.amount} error={errors[`ingredients.${index}.amount`]} onChange={(amount) => line(index, { amount })} />
                <Field label="Unit" options={unitsFor(entry.baseUnit)} value={entry.unit} onChange={(unit) => line(index, { unit })} />
                <Field label="Note" maxLength={200} placeholder="finely chopped" value={entry.note} onChange={(note) => line(index, { note })} />
                <Field label="In a larger kit" options={[["linear", "Grows with servings"], ["fixed", "Stays the same"]]} value={entry.scaling} onChange={(scaling) => line(index, { scaling })} />
              </div>
            </li>
          ))}
        </ol>
        <RecordPicker kind="ingredients" label="Add an ingredient" taken={form.ingredients.map(({ ingredientId }) => ingredientId)} describe={({ baseUnit }) => baseUnit}
          onPick={({ id, name, baseUnit, displayUnit }) => setLines([...form.ingredients, { ingredientId: id, name, baseUnit, amount: "", unit: displayUnit ?? baseUnit, note: "", scaling: "linear" }])} />
      </Section>

      <Section title="Cooking steps">
        {errors.steps && <p role="alert" className="text-sm text-red-300">{errors.steps}</p>}
        <ol className="space-y-3">
          {form.steps.map((entry, index) => (
            <li key={entry.key} className="rounded-xl border border-slate-800 p-3">
              <div className="flex items-center justify-between"><p className="font-semibold">Step {index + 1}</p><RowButtons list={form.steps} index={index} name={`step ${index + 1}`} onChange={(steps) => set({ steps })} /></div>
              <div className="mt-2 grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
                <Field label="What to do" required multiline rows={2} maxLength={1000} value={entry.text} error={errors[`steps.${index}.text`]} onChange={(text) => step(index, { text })} />
                <Field label="Minutes" inputMode="numeric" value={entry.minutes} error={errors[`steps.${index}.minutes`]} onChange={(minutes) => step(index, { minutes })} />
              </div>
              <Field className="mt-3" label="Tip" maxLength={300} value={entry.note} onChange={(note) => step(index, { note })} />
            </li>
          ))}
        </ol>
        <button type="button" className={secondary} onClick={() => set({ steps: [...form.steps, { key: crypto.randomUUID(), text: "", minutes: "", note: "" }] })}>Add a step</button>
        <Field label="Equipment, one item per line" multiline value={form.equipment} error={errors.equipment} onChange={(equipment) => set({ equipment })} />
      </Section>

      <Section title="Food information">
        <NutritionFields legend="Nutrition per serving" value={form.nutrition} errors={errors} onChange={(nutrition) => set({ nutrition })} />
        <AllergenFields form={form} set={set} errors={errors} again={record?.allergensReviewed} hint="The allergens of the ingredients are added automatically." />
        <Field label="Note about traces" maxLength={300} value={form.crossContactNote} error={errors.crossContactNote} onChange={(crossContactNote) => set({ crossContactNote })} />
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
          <Field label="Storage" multiline maxLength={500} value={form.storageInstructions} error={errors.storageInstructions} onChange={(storageInstructions) => set({ storageInstructions })} />
          <Field label="Keeps for (days)" inputMode="numeric" value={form.shelfLifeDays} error={errors.shelfLifeDays} onChange={(shelfLifeDays) => set({ shelfLifeDays })} />
        </div>
      </Section>
    </>
  );
}

const config = {
  kind: "recipes", title: "Recipes", singular: "recipe", intro: "Ingredients, steps, times, diet, allergens, and nutrition. Every product takes this information from its recipe.",
  states: [["active", "Active"], ["archived", "Archived"]], Fields: RecipeFields, toForm: recipeForm, toBody: recipeBody, validate: recipeProblems,
  describe: ({ servings, cookMinutes, ingredients, steps }) => [counted(servings, "serving"), `${cookMinutes} min`, counted(ingredients.length, "ingredient"), counted(steps.length, "step")].join(" · "),
};

export default function AdminRecipesPage() { return <RecordPage config={config} />; }
