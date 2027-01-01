import { Link } from "react-router-dom";
import Dialog from "@/components/ui/Dialog";
import { primary, secondary } from "./styles";

const tones = {
  published: "bg-emerald-950 text-emerald-200", active: "bg-emerald-950 text-emerald-200", draft: "bg-amber-950 text-amber-200", inactive: "bg-amber-950 text-amber-200",
  archived: "bg-slate-800 text-slate-300", running: "bg-emerald-950 text-emerald-200", scheduled: "bg-sky-950 text-sky-200", expired: "bg-slate-800 text-slate-300",
  open: "bg-emerald-950 text-emerald-200", full: "bg-amber-950 text-amber-200", closed: "bg-slate-800 text-slate-300", past: "bg-slate-800 text-slate-300",
};
export const StateBadge = ({ state }) => <span className={`inline-block rounded-md px-2 py-1 text-xs font-semibold capitalize ${tones[state]}`}>{state}</span>;

const kinds = { product: "Product", recipe: "Recipe", "add-on": "Add-on", category: "Category", ingredient: "Ingredient" };

/** A failed action, with the records that stand in its way. */
export function ActionError({ error }) {
  if (!error) return null;
  const listed = ["RECORD_IN_USE", "PUBLICATION_BLOCKED", "MEDIA_IN_USE"].includes(error.code) ? error.details ?? [] : [];
  return (
    <div role="alert" className="rounded-xl border border-red-900 bg-red-950/60 p-3 text-sm text-red-100">
      <p>{error.message}</p>
      {listed.length > 0 && <ul className="mt-2 list-disc pl-5">{listed.map(({ field, message }) => <li key={`${field}-${message}`}>{kinds[field] ? `${kinds[field]}: ${message}` : message}</li>)}</ul>}
    </div>
  );
}

export function ConfirmDialog({ title, children, confirm, onConfirm, onCancel, cancel = "Cancel" }) {
  return (
    <Dialog label={title} onClose={onCancel} className="m-auto w-[min(28rem,92vw)] rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-100">
      <h2 className="text-lg font-bold">{title}</h2>
      <div className="my-3 text-sm text-slate-300">{children}</div>
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" className={secondary} onClick={onCancel}>{cancel}</button>
        <button type="button" className={primary} onClick={onConfirm}>{confirm}</button>
      </div>
    </Dialog>
  );
}

export function PageNav({ meta, to }) {
  if (!meta || meta.totalPages <= 1) return null;
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center gap-3 text-sm">
      {meta.hasPrevious ? <Link className={secondary} to={to(meta.page - 1)}>Previous</Link> : <span className={`${secondary} opacity-40`}>Previous</span>}
      <span>Page {meta.page} of {meta.totalPages}</span>
      {meta.hasNext ? <Link className={secondary} to={to(meta.page + 1)}>Next</Link> : <span className={`${secondary} opacity-40`}>Next</span>}
    </nav>
  );
}

/** Records that point to this one. */
export function UsedBy({ records }) {
  if (!records?.length) return <p className="text-sm text-slate-400">Nothing uses this record.</p>;
  const pages = { product: (id) => `/admin/products/${id}/edit`, recipe: (id) => `/admin/recipes?edit=${id}`, "add-on": (id) => `/admin/add-ons?edit=${id}` };
  return (
    <ul className="space-y-1 text-sm">
      {records.map(({ type, id, name, active }) => (
        <li key={`${type}-${id}`}>{kinds[type]}: <Link className="font-semibold text-orange-300 hover:underline" to={pages[type](id)}>{name}</Link>{!active && " (not active)"}</li>
      ))}
    </ul>
  );
}
