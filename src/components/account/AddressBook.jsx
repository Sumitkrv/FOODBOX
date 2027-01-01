import { useState } from "react";
import { MapPin } from "lucide-react";
import ConfirmBox from "@/components/ui/ConfirmBox";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { useAuth } from "@/context/auth-context";
import { useCart } from "@/context/CartContext";
import { privateWrite } from "@/lib/auth-client";
import { addressErrors, normalizeAddress } from "@/lib/address-validation";
import { useCatalogue } from "@/lib/catalogue";
import { addressLabels, addressLine, addressName } from "@/lib/delivery-labels";
import { readPin } from "@/lib/delivery-pin";

const fields = [
  { name: "recipientName", label: "Recipient name", required: true, autoComplete: "name", maxLength: 100 },
  { name: "phone", label: "Phone number", required: true, autoComplete: "tel", type: "tel", placeholder: "10 digits", maxLength: 30, hint: "For questions about the delivery." },
  { name: "building", label: "Flat, house, or building", required: true, autoComplete: "address-line1", maxLength: 120 },
  { name: "line1", label: "Street or area", required: true, autoComplete: "address-line2", maxLength: 160 },
  { name: "line2", label: "Second address line", autoComplete: "address-line3", maxLength: 160 },
  { name: "locality", label: "Locality", maxLength: 120 },
  { name: "landmark", label: "Landmark", placeholder: "For example, next to the school", maxLength: 120 },
  { name: "postalCode", label: "PIN code", required: true, autoComplete: "postal-code", inputMode: "numeric", maxLength: 6 },
  { name: "city", label: "City", required: true, autoComplete: "address-level2", maxLength: 100 },
  { name: "state", label: "State", required: true, autoComplete: "address-level1", maxLength: 100 },
];
const inputClass = "mt-1 block min-h-11 w-full rounded-xl border border-gray-300 bg-white p-3 text-gray-900 focus:border-cta focus:outline-none aria-[invalid=true]:border-red-600 dark:border-gray-700 dark:bg-gray-900 dark:text-white";
const problem = "mt-1 block text-red-700 dark:text-red-300";
const serverErrors = (error) => Object.fromEntries((error.details ?? []).map(({ field, message }) => [String(field).replace(/^body\./, ""), message]));


export function AddressForm({ record, onSaved, onCancel }) {
  const [state, setState] = useState({});
  const [label, setLabel] = useState(record?.label ?? "");
  const invalid = state.invalid ?? {};
  // The PIN code that was checked before is a suggestion for a new address, nothing more.
  const start = record ?? { postalCode: readPin() };
  async function save(event) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const input = normalizeAddress({ ...Object.fromEntries(form), isDefault: form.has("isDefault"), countryCode: "IN" });
    if (!input.label) delete input.label;
    const problems = addressErrors(input);
    const focusFirst = (errors) => fields.find(({ name }) => errors[name]) && element.elements[fields.find(({ name }) => errors[name]).name].focus();
    if (Object.keys(problems).length) {
      setState({ invalid: problems });
      focusFirst(problems);
      return;
    }
    setState({ pending: true });
    try {
      onSaved(await privateWrite(record ? `/users/me/addresses/${record.id}` : "/users/me/addresses", record ? "PATCH" : "POST", { ...input, ...(record && { version: record.version }) }));
    } catch (error) {
      setState({ error, invalid: serverErrors(error) });
    }
  }
  return (
    <form onSubmit={save} noValidate className="space-y-4 text-sm">
      <fieldset disabled={state.pending} className="space-y-4">
        <legend className="mb-3 text-base font-bold">{record ? "Edit delivery address" : "Add delivery address"}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map(({ name, label: text, hint, ...props }) => (
            <label key={name} className="block font-medium">{text}
              {props.required && <span aria-hidden="true" className="text-red-700 dark:text-red-300"> *</span>}
              <input name={name} defaultValue={start[name]} {...props} className={inputClass}
                aria-invalid={invalid[name] ? true : undefined} aria-describedby={[invalid[name] && `address-${name}-error`, hint && `address-${name}-hint`].filter(Boolean).join(" ") || undefined} />
              {invalid[name] && <span id={`address-${name}-error`} className={problem}>{invalid[name]}</span>}
              {hint && <span id={`address-${name}-hint`} className="mt-1 block text-xs font-normal text-gray-600 dark:text-gray-400">{hint}</span>}
            </label>
          ))}
        </div>
        <fieldset>
          <legend className="font-medium">Label</legend>
          <div className="mt-1 flex flex-wrap gap-x-5">
            {[["", "None"], ...addressLabels].map(([value, text]) => (
              <label key={value} className="flex min-h-11 items-center gap-2"><input type="radio" name="label" value={value} checked={label === value} onChange={() => setLabel(value)} />{text}</label>
            ))}
          </div>
          {label === "OTHER" && <label className="block font-medium">Name of this address<input name="labelName" maxLength={50} defaultValue={record?.labelName} placeholder="For example, Mum's place" className={inputClass} /></label>}
        </fieldset>
        <label className="block font-medium">Delivery instructions
          <textarea name="deliveryInstructions" maxLength={300} defaultValue={record?.deliveryInstructions} className={inputClass} rows={2} />
        </label>
        <label className="flex min-h-11 items-center gap-2"><input name="isDefault" type="checkbox" value="yes" defaultChecked={record?.isDefault} /> Make this my default address</label>
        <div className="flex flex-wrap gap-3">
          <button type="submit" className="btn-primary disabled:opacity-50">{state.pending ? "Saving…" : "Save address"}</button>
          <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
        </div>
      </fieldset>
      {state.error && <p role="alert" className="text-red-700 dark:text-red-300">{state.error.message}</p>}
    </form>
  );
}

export default function AddressBook() {
  const { user } = useAuth();
  const { checkout, reload } = useCart();
  const addresses = useCatalogue("/users/me/addresses", { privateAccess: true, live: true, scope: user.id });
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [state, setState] = useState({});

  function changed(message) {
    setState({ message });
    addresses.reload();
    // Editing an address can end an open checkout. The cart knows.
    if (checkout) reload();
  }
  async function change(address, remove) {
    setState({ pending: true });
    try {
      await privateWrite(`/users/me/addresses/${address.id}${remove ? "" : "/default"}`, remove ? "DELETE" : "PUT");
      changed(remove ? "Address removed." : "Default address updated.");
    } catch (error) {
      setState({ error });
    }
  }
  return (
    <section className="card-base space-y-4 p-5">
      <div className="flex flex-wrap justify-between gap-3">
        <h3 className="text-lg font-bold">Saved addresses</h3>
        {!editing && <button type="button" disabled={state.pending} className="btn-secondary" onClick={() => setEditing("new")}>Add address</button>}
      </div>
      {state.message && <p role="status" className="text-sm">{state.message}</p>}
      {state.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{state.error.message}</p>}
      {editing && <AddressForm key={editing.id ?? "new"} record={editing === "new" ? null : editing} onCancel={() => setEditing(null)}
        onSaved={() => { setEditing(null); changed("Address saved."); }} />}
      {addresses.pending && <p role="status">Loading addresses…</p>}
      {addresses.error && <CatalogueError error={addresses.error} retry={addresses.reload} />}
      {addresses.data?.length === 0 && !editing && (
        <div className="space-y-2 py-4 text-center text-sm text-gray-700 dark:text-gray-300"><MapPin className="mx-auto h-7 w-7" aria-hidden="true" /><p>You have no saved addresses yet.</p></div>
      )}
      <ul className="space-y-4">
        {addresses.data?.map((address) => (
          <li key={address.id} className="rounded-xl border border-gray-200 p-4 dark:border-gray-800">
            <p className="font-bold">{addressName(address)} {address.isDefault && <span className="text-xs font-medium">· Default</span>}</p>
            <p className="mt-1 break-words text-sm text-gray-600 dark:text-gray-300">{address.recipientName} · {address.phone}</p>
            <p className="mt-1 break-words text-sm text-gray-600 dark:text-gray-300">{addressLine(address)}</p>
            <div className="mt-2 flex flex-wrap gap-4 text-sm font-semibold">
              <button type="button" className="min-h-11" disabled={state.pending} onClick={() => setEditing(address)} aria-label={`Edit ${addressName(address)}`}>Edit</button>
              {!address.isDefault && <button type="button" className="min-h-11" disabled={state.pending} onClick={() => change(address, false)} aria-label={`Make ${addressName(address)} the default`}>Make default</button>}
              <button type="button" disabled={state.pending} className="min-h-11 text-red-700 dark:text-red-300" onClick={() => setRemoving(address)} aria-label={`Remove ${addressName(address)}`}>Remove</button>
            </div>
          </li>
        ))}
      </ul>
      {removing && (
        <ConfirmBox title="Remove this address?" confirm="Remove" onCancel={() => setRemoving(null)} onConfirm={() => { setRemoving(null); void change(removing, true); }}>
          <p className="break-words">{addressLine(removing)}</p>
          <p className="mt-2">Past orders keep it. {removing.isDefault && addresses.data?.length > 1 && "Your oldest other address becomes the default."}</p>
        </ConfirmBox>
      )}
    </section>
  );
}
