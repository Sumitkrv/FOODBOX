import { useState } from "react";
import { CheckList, Field, RowButtons, Section } from "@/components/admin/fields";
import { ActionError } from "@/components/admin/feedback";
import RecordPage from "@/components/admin/RecordPage";
import { panel, primary, secondary } from "@/components/admin/styles";
import ZoneChoice from "@/components/admin/ZoneChoice";
import { counted } from "@/lib/admin-forms";
import { privateWrite } from "@/lib/auth-client";
import { priceText } from "@/lib/catalogue";
import { planBody, planForm, planProblems, slotBody, slotForm, slotProblems } from "@/lib/delivery-forms";
import { closingText, dayText, slotViews, weekdays } from "@/lib/delivery-labels";
import { momentText } from "@/lib/inventory-forms";

/** The three numbers that a slot and a plan have in common. */
function Numbers({ form, errors, set }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field label="Capacity (orders)" required inputMode="numeric" value={form.capacity} error={errors.capacity} hint="One order takes one place, whatever is in the box." onChange={(capacity) => set({ capacity })} />
      <Field label="Bookings close before the start (minutes)" required inputMode="numeric" value={form.cutoff} error={errors.cutoffMinutes} hint="For example 180 for three hours" onChange={(cutoff) => set({ cutoff })} />
      <Field label="Surcharge (₹)" inputMode="decimal" value={form.surcharge} error={errors.surchargeMinor} hint="Added to the fee of the area. Empty means none" onChange={(surcharge) => set({ surcharge })} />
    </div>
  );
}

function ZoneField({ form, errors, set, record }) {
  return <div className="sm:col-span-2"><ZoneChoice zone={form.zone} error={errors.zoneId} fixed={Boolean(record)} onChange={(zone) => set({ zone })} /></div>;
}

function SlotFields({ form, errors, set, record }) {
  const taken = record ? record.held + record.committed : 0;
  return (
    <Section title="Window" intro={taken ? "Customers have a place in this window, so its date and times cannot change." : "Dates and times are in India time."}>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Date" required type="date" value={form.date} error={errors.date} readOnly={taken > 0} onChange={(date) => set({ date })} />
        <Field label="Starts" required type="time" value={form.startTime} error={errors.startTime} readOnly={taken > 0} onChange={(startTime) => set({ startTime })} />
        <Field label="Ends" required type="time" value={form.endTime} error={errors.endTime} readOnly={taken > 0} onChange={(endTime) => set({ endTime })} />
      </div>
      <Numbers form={form} errors={errors} set={set} />
    </Section>
  );
}

function Places({ record }) {
  const rows = [["Capacity", record.capacity], ["Held for a checkout", record.held], ["Taken by orders", record.committed], ["Free", record.available]];
  return (
    <section className={`${panel} space-y-3`} aria-label="Places">
      <h2 className="text-lg font-bold">Places</h2>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">{rows.map(([name, value]) => <div key={name}><dt className="text-slate-400">{name}</dt><dd className="text-lg font-bold tabular-nums">{value}</dd></div>)}</dl>
      <p className="text-xs text-slate-400">Bookings close {closingText(record.cutoffAt)}, or earlier when the area needs a longer preparation. Last change {momentText(record.updatedAt)}.</p>
    </section>
  );
}

function PlanSlots({ onDone }) {
  const [form, setForm] = useState(planForm);
  const [state, setState] = useState({ errors: {} });
  const { errors, pending } = state, set = (change) => setForm((previous) => ({ ...previous, ...change }));
  const setWindow = (index, change) => set({ windows: form.windows.map((window, position) => position === index ? { ...window, ...change } : window) });
  async function create(event) {
    event.preventDefault();
    const problems = planProblems(form);
    if (Object.keys(problems).length) return void setState({ errors: problems, error: new Error("Nothing was created yet. Check the marked fields.") });
    setState({ errors: {}, pending: true });
    try {
      const { created, existing, skipped } = await privateWrite("/admin/delivery-slots/generate", "POST", planBody(form));
      setState({ errors: {}, message: [`${counted(created, "slot")} created.`, existing && `${counted(existing, "slot")} existed already and stayed as they are.`, skipped && `${counted(skipped, "slot")} left out, because bookings would be closed.`].filter(Boolean).join(" ") });
      onDone();
    } catch (error) {
      setState({ errors: Object.fromEntries((error.details ?? []).map(({ field, message }) => [String(field).replace(/^body\./, ""), message])), error });
    }
  }
  return (
    <details className={panel}>
      <summary className="min-h-8 cursor-pointer text-lg font-bold">Create slots for many days</summary>
      <form noValidate onSubmit={create} className="mt-4 space-y-4" aria-label="Create slots for many days">
        <p className="text-sm text-slate-400">Creates the same windows on every chosen day. Closed dates of the area are left out. Running it again adds only what is missing.</p>
        <fieldset disabled={pending} className="min-w-0 space-y-4">
          <ZoneChoice zone={form.zone} error={errors.zoneId} onChange={(zone) => set({ zone })} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="First date" required type="date" value={form.from} error={errors.from} onChange={(from) => set({ from })} />
            <Field label="Last date" required type="date" value={form.to} error={errors.to} hint="At most three months" onChange={(to) => set({ to })} />
          </div>
          <CheckList legend="On these days" options={weekdays} value={form.days} error={errors.days} onChange={(days) => set({ days })} />
          <ul className="space-y-3">
            {form.windows.map((window, index) => (
              <li key={index} className="flex flex-wrap items-start gap-3">
                <Field label={`Window ${index + 1} starts`} required type="time" value={window.startTime} error={errors[`windows.${index}.startTime`]} onChange={(startTime) => setWindow(index, { startTime })} />
                <Field label={`Window ${index + 1} ends`} required type="time" value={window.endTime} error={errors[`windows.${index}.endTime`]} onChange={(endTime) => setWindow(index, { endTime })} />
                {form.windows.length > 1 && <div className="pt-6"><RowButtons list={form.windows} index={index} name={`window ${index + 1}`} sortable={false} onChange={(windows) => set({ windows })} /></div>}
              </li>
            ))}
          </ul>
          <button type="button" className={secondary} disabled={form.windows.length >= 12} onClick={() => set({ windows: [...form.windows, { startTime: "", endTime: "" }] })}>Add another window</button>
          <Numbers form={form} errors={errors} set={set} />
        </fieldset>
        <ActionError error={state.error} />
        <div className="flex flex-wrap items-center gap-3"><button type="submit" className={primary} disabled={pending}>{pending ? "Creating…" : "Create slots"}</button><p role="status" className="text-sm text-slate-300">{state.message}</p></div>
      </form>
    </details>
  );
}

const nameOf = ({ date, startTime, endTime }) => `${dayText(date)}, ${startTime} to ${endTime}`;
const config = {
  kind: "delivery-slots", title: "Delivery slots", singular: "delivery slot", intro: "A window of one area on one date. Customers see the open ones of the next days. Held places belong to customers who are checking out right now.",
  filter: "view", anyState: "Upcoming", states: slotViews.filter(([code]) => code !== "upcoming"), badge: ({ phase }) => phase, nameOf, searchLabel: "Search by delivery area",
  extraFilters: ["date", "zoneId"], Filters: ({ params, change }) => (
    <>
      <Field label="Date" type="date" value={params.get("date") ?? ""} onChange={(date) => change("date", date)} />
      {params.get("zoneId") && <button type="button" className={secondary} onClick={() => change("zoneId", "")}>Show all areas</button>}
    </>
  ),
  Tools: PlanSlots, Identity: ZoneField, Fields: SlotFields, Related: Places, canDeactivate: true, deactivated: "Switched off. Nobody can book it now.",
  archiveNote: "It is not deleted. It disappears from the ordinary list, and past orders stay as they are.",
  describe: (slot) => [slot.zone?.name, slot.surchargeMinor > 0 && `surcharge ${priceText(slot.surchargeMinor)}`].filter(Boolean).join(" · "),
  usedText: ({ capacity, held, committed, available }) => `${available} of ${capacity} free, ${held} held, ${committed} taken`,
  toForm: slotForm, toBody: slotBody, validate: slotProblems,
};

export default function AdminDeliverySlotsPage() { return <RecordPage config={config} />; }
