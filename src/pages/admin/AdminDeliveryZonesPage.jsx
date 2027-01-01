import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, CheckList, Field, Section } from "@/components/admin/fields";
import RecordPage from "@/components/admin/RecordPage";
import { panel, secondary } from "@/components/admin/styles";
import { counted } from "@/lib/admin-forms";
import { priceText } from "@/lib/catalogue";
import { isDay, splitPins, zoneBody, zoneForm, zoneProblems } from "@/lib/delivery-forms";
import { dayText, recordStates, weekdays } from "@/lib/delivery-labels";
import { momentText } from "@/lib/inventory-forms";

function NameFields({ form, errors, set }) {
  const pins = splitPins(form.pins).length;
  return (
    <>
      <Field label="Name" required maxLength={120} value={form.name} error={errors.name} hint="For the team only. Customers never see it." onChange={(name) => set({ name })} />
      <Field className="sm:row-span-2" label="PIN codes" required multiline rows={5} value={form.pins} error={errors.postalCodes} hint={`${counted(pins, "PIN code")}. Separate them with commas, spaces, or lines.`} onChange={(value) => set({ pins: value })} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="City" maxLength={100} value={form.city} error={errors.city} onChange={(city) => set({ city })} />
        <Field label="State" maxLength={100} value={form.stateName} error={errors.stateName} onChange={(stateName) => set({ stateName })} />
      </div>
    </>
  );
}

function ClosedDates({ list, onChange }) {
  const [date, setDate] = useState("");
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Date without deliveries" type="date" value={date} onChange={setDate} />
        <button type="button" className={secondary} disabled={!isDay(date) || list.includes(date)} onClick={() => { onChange([...list, date].sort()); setDate(""); }}>Add date</button>
      </div>
      {list.length > 0 && <ul className="flex flex-wrap gap-2">{list.map((day) => <li key={day}><button type="button" className={secondary} aria-label={`Remove ${dayText(day)}`} onClick={() => onChange(list.filter((entry) => entry !== day))}>{dayText(day)} {day.slice(0, 4)}<span aria-hidden="true" className="ml-2">×</span></button></li>)}</ul>}
    </div>
  );
}

function ZoneFields({ form, errors, set }) {
  const field = (name, label, key, props) => <Field label={label} value={form[name]} error={errors[key]} onChange={(value) => set({ [name]: value })} {...props} />;
  return (
    <>
      <Section title="Fee and minimum" intro="Both amounts are compared with the meal kits before a coupon.">
        <div className="grid gap-4 sm:grid-cols-3">
          {field("fee", "Delivery fee (₹)", "baseFeeMinor", { required: true, inputMode: "decimal", hint: "0 means no fee" })}
          {field("minimum", "Smallest order (₹)", "minimumSubtotalMinor", { inputMode: "decimal", hint: "Empty means no minimum" })}
          {field("freeFrom", "No delivery fee from (₹)", "freeDeliveryFromMinor", { inputMode: "decimal", hint: "Empty means the fee always counts. A surcharge of a slot stays." })}
        </div>
      </Section>
      <Section title="Days and times">
        <CheckList legend="Delivery days" options={weekdays} value={form.deliveryDays} error={errors.deliveryDays} onChange={(deliveryDays) => set({ deliveryDays })} />
        {field("leadTime", "Preparation time before a delivery (minutes)", "leadTimeMinutes", { required: true, inputMode: "numeric", hint: "Bookings close this long before a window starts, or at the cutoff of the slot when that is earlier.", className: "max-w-sm" })}
        <ClosedDates list={form.closedDates} onChange={(closedDates) => set({ closedDates })} />
      </Section>
      <Section title="Payment" intro="Cash on delivery also has to be switched on for the whole shop.">
        <Check label="Cash on delivery is offered in this area" checked={form.codAvailable} onChange={(codAvailable) => set({ codAvailable })} />
      </Section>
      <Section title="Pause" intro="For a short problem, such as flooded roads. Customers see that deliveries are paused, together with your note.">
        <Check label="Deliveries to this area are paused" checked={form.paused} onChange={(paused) => set({ paused })} />
        {field("pauseNote", "Note for customers", "pauseNote", { maxLength: 200 })}
      </Section>
    </>
  );
}

function Related({ record }) {
  return (
    <section className={`${panel} space-y-3 text-sm`} aria-label="In use">
      <h2 className="text-lg font-bold">In use</h2>
      <p>{counted(record.upcomingSlots, "delivery slot")} ahead · {counted(record.openCheckouts, "open checkout")} · last change {momentText(record.updatedAt)}</p>
      <Link className={secondary} to={`/admin/delivery-slots?zoneId=${record.id}`}>Show the slots of this area</Link>
    </section>
  );
}

const config = {
  kind: "delivery-zones", title: "Delivery areas", singular: "delivery area", intro: "FOODBOX delivers only to the PIN codes of an active area. A PIN code can be in one active area. A new area is inactive until you activate it, and it needs delivery slots.",
  states: recordStates, searchLabel: "Search by name, city, or PIN code", Identity: NameFields, Fields: ZoneFields, Related, canDeactivate: true,
  deactivated: "Deactivated. Nobody can order to this area now.", archiveNote: "It is not deleted. Nobody can order to it any more, and past orders stay as they are.",
  describe: (zone) => [zone.city, counted(zone.postalCodes.length, "PIN code"), zone.baseFeeMinor ? `fee ${priceText(zone.baseFeeMinor)}` : "no fee", zone.paused && "paused"].filter(Boolean).join(" · "),
  usedText: ({ upcomingSlots }) => `${counted(upcomingSlots, "slot")} ahead`, toForm: zoneForm, toBody: zoneBody, validate: zoneProblems,
};

export default function AdminDeliveryZonesPage() { return <RecordPage config={config} />; }
