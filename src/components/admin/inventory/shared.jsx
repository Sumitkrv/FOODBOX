import { NavLink } from "react-router-dom";
import { PageNav } from "@/components/admin/feedback";
import { Field } from "@/components/admin/fields";
import { panel, secondary } from "@/components/admin/styles";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { useCatalogue } from "@/lib/catalogue";

const pages = [["", "Stock"], ["/receive", "Add stock"], ["/batches", "Batches"], ["/movements", "Movements"], ["/reservations", "Reservations"], ["/alerts", "Alerts"]];

export function InventoryPage({ title, intro, action, children }) {
  return (
    <div className="space-y-5">
      <nav aria-label="Inventory" className="flex flex-wrap gap-2">
        {pages.map(([path, label]) => (
          <NavLink key={path} end={!path} to={`/admin/inventory${path}`} className={({ isActive }) => `rounded-lg px-3 py-2 text-sm font-semibold ${isActive ? "bg-orange-600 text-white" : "border border-slate-700 text-slate-200 hover:bg-slate-800"}`}>{label}</NavLink>
        ))}
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div><h1 className="text-2xl font-bold">{title}</h1>{intro && <p className="mt-1 max-w-3xl text-sm text-slate-400">{intro}</p>}</div>
        {action}
      </div>
      {children}
    </div>
  );
}

const colours = {
  good: "bg-emerald-950 text-emerald-200", warn: "bg-amber-950 text-amber-200", bad: "bg-red-950 text-red-200", plain: "bg-slate-800 text-slate-300",
};
const tones = {
  OK: "good", AVAILABLE: "good", CONSUMED: "good", COMMITTED: "good", HELD: "warn", REORDER: "warn", LOW: "warn", SOON: "warn", LOW_STOCK: "warn", NEAR_EXPIRY: "warn", QUARANTINED: "warn", UNKNOWN: "warn", EXPIRY_UNKNOWN: "warn",
  OUT: "bad", EXPIRED: "bad", RECALLED: "bad", INVALIDATED: "bad", ACTIVE: "bad",
};
/** The colour repeats the text and never replaces it. */
export const Tag = ({ code, children }) => <span className={`inline-block whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold ${colours[tones[code] ?? "plain"]}`}>{children}</span>;

/** A wide table scrolls inside its own frame, also with the keyboard. */
export function Table({ label, head, children }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className={`${panel} overflow-x-auto !p-0 focus-visible:outline-2 focus-visible:outline-orange-400`}>
      <table className="w-full min-w-max text-left text-sm">
        <thead className="border-b border-slate-800 text-xs text-slate-400"><tr>{head.map((title) => <th key={title} scope="col" className="px-4 py-3 font-semibold">{title}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-800 [&_td]:px-4 [&_td]:py-3 [&_td]:align-top [&_th]:px-4 [&_th]:py-3 [&_th]:align-top">{children}</tbody>
      </table>
    </div>
  );
}

export function Filters({ list, search, children }) {
  return (
    <form role="search" className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); if (search) list.set("q", new FormData(event.currentTarget).get("q").trim()); }}>
      {search && <Field key={list.value("q")} className="min-w-52 flex-1" label={search} name="q" type="search" maxLength={80} defaultValue={list.value("q")} />}
      {children}
      {search && <button type="submit" className={secondary}>Search</button>}
      {list.filtered && <button type="button" className={secondary} onClick={list.clear}>Clear filters</button>}
    </form>
  );
}
export const Choice = ({ list, name, label, any, options, hint }) => <Field label={label} hint={hint} options={[...(any ? [["", any]] : []), ...options]} value={list.value(name)} onChange={(value) => list.set(name, value)} />;
export const DayFilter = ({ list, name, label }) => <Field label={label} type="date" value={list.value(name)} onChange={(value) => list.set(name, value)} />;

/** Chooses a record by name. A record that came with a link stays chosen when it is not among the first 100. */
export function RecordChoice({ list, name, label, any, kind }) {
  const { data = [], meta } = useCatalogue(`/admin/${kind}?limit=100`, { privateAccess: true });
  const value = list.value(name), known = data.some(({ id }) => id === value);
  return (
    <Choice list={list} name={name} label={label} any={any} hint={meta?.hasNext ? "The first 100. For others, start from their own page." : undefined}
      options={[...(value && !known ? [[value, "The one you opened"]] : []), ...data.map((record) => [record.id, record.name])]} />
  );
}

/** Loading, error, and empty states of a list, then the list and its pages. */
export function Results({ list, empty, children }) {
  return (
    <>
      {list.pending && <p role="status">Loading…</p>}
      {list.error && <CatalogueError error={list.error} retry={list.reload} />}
      {list.data?.length === 0 && <p className={panel}>{list.filtered ? "Nothing matches these filters." : empty}</p>}
      {list.data?.length > 0 && children(list.data)}
      <PageNav meta={list.meta} to={list.pagePath} />
    </>
  );
}

export const Facts = ({ rows }) => (
  <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
    {rows.filter(([, value]) => value !== null && value !== undefined && value !== "").map(([label, value]) => (
      <div key={label} className="flex justify-between gap-4 border-b border-slate-800 pb-1"><dt className="text-slate-400">{label}</dt><dd className="min-w-0 break-words text-right">{value}</dd></div>
    ))}
  </dl>
);
