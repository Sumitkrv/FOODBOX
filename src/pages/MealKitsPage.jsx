import { startTransition, useEffect, useMemo, useOptimistic, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { SlidersHorizontal, Sparkles, X } from "lucide-react";
import FilterPanel from "@/components/catalogue/FilterPanel";
import PageLinks from "@/components/catalogue/PageLinks";
import SearchBox from "@/components/catalogue/SearchBox";
import { CatalogueError, CatalogueSkeletons } from "@/components/ui/CatalogueFeedback";
import Dialog from "@/components/ui/Dialog";
import MealKitCard from "@/components/ui/MealKitCard";
import { cataloguePath, productsPath, useCatalogue } from "@/lib/catalogue";
import { activeChoices, emptyFilters, fromApiFilters, readFilters, sortOptions, writeFilters } from "@/lib/catalogue-filters";
import { useDebounced } from "@/lib/use-debounced";

const mealsText = (count) => `${count} ${count === 1 ? "meal" : "meals"}`;
const tab = "flex min-h-11 shrink-0 items-center rounded-xl px-4 text-sm font-semibold transition-colors";
const tabStyle = (selected) => `${tab} ${selected ? "bg-gray-900 text-white" : "border border-gray-200 bg-white text-gray-800 hover:border-gray-900"}`;

/** On small screens choices are collected first and applied together, with the number of results on the button. */
function FilterSheet({ filters, onApply, onClose }) {
  const [draft, setDraft] = useState(filters);
  const { meta, pending, updating, error } = useCatalogue(productsPath({ ...draft, page: 1 }), { keep: true });
  const count = activeChoices({ ...draft, q: "" }).length;
  const ready = !pending && !updating && !error;
  return (
    <Dialog label="Filters" onClose={onClose} className="m-0 mt-auto max-h-[88dvh] w-full max-w-none rounded-t-3xl bg-white p-0 text-gray-900 open:flex open:flex-col sm:mx-auto sm:max-w-lg">
      <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3">
        <h2 className="text-lg font-bold">Filters{count > 0 && ` (${count})`}</h2>
        <button type="button" aria-label="Close filters" onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-xl hover:bg-gray-100"><X className="h-5 w-5" aria-hidden="true" /></button>
      </div>
      <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4">
        <FilterPanel idPrefix="sheet" filters={draft} facets={meta?.facets} onChange={(change) => setDraft({ ...draft, ...change, page: 1 })} />
      </div>
      <div className="flex gap-3 border-t border-gray-200 px-5 py-4">
        <button type="button" disabled={!count} onClick={() => setDraft({ ...emptyFilters, q: draft.q, sort: draft.sort })} className="min-h-12 flex-1 rounded-xl border border-gray-300 text-sm font-semibold disabled:opacity-50">Clear all</button>
        <button type="button" onClick={() => onApply(draft)} className="min-h-12 flex-[2] rounded-xl bg-gray-900 text-sm font-semibold text-white">{ready ? `Show ${mealsText(meta.total)}` : "Show meals"}</button>
      </div>
    </Dialog>
  );
}

/** Ready-made filters for a visitor who has not chosen anything yet. */
function Collections() {
  const { data } = useCatalogue("/products/collections");
  if (!data?.length) return null;
  return (
    <nav aria-label="Quick choices" className="mt-5 flex flex-wrap items-center gap-2 text-sm">
      <span className="mr-1 font-semibold text-gray-700">Quick choices</span>
      {data.map(({ id, name, rule, count, filters }) => (
        <Link key={id} to={cataloguePath(fromApiFilters(filters))} title={rule} className="flex min-h-10 items-center rounded-full border border-gray-300 bg-white px-4 font-medium text-gray-900 hover:border-gray-900">
          {name}<span className="ml-2 text-xs tabular-nums text-gray-600">{count}<span className="sr-only">{count === 1 ? " meal" : " meals"}</span></span>
        </Link>
      ))}
    </nav>
  );
}

function NothingFound({ filters, choices, onSelect, onClear }) {
  return (
    <div className="rounded-3xl border border-gray-200 bg-white p-8 text-center sm:p-12">
      <h2 className="text-xl font-bold text-gray-900">No meal matches all of this</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-gray-700">
        {filters.excludeAllergen.length > 0 ? "Meals without a reviewed allergen list are left out as well. " : ""}
        {choices.length > 1 ? "Take one choice away to see more:" : filters.q ? "Check the spelling, or search for a single ingredient." : "Take this choice away to see more:"}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {(choices.length > 1 || !filters.q) && choices.map(({ key, label, next }) => (
          <button key={key} type="button" onClick={() => onSelect(next)} className="min-h-11 rounded-full border border-gray-300 px-4 text-sm font-medium text-gray-900 hover:border-gray-900">Without {label}</button>
        ))}
      </div>
      <button type="button" onClick={onClear} className="mt-6 min-h-11 text-sm font-semibold text-gray-900 underline">Show the whole menu</button>
    </div>
  );
}

export default function MealKitsPage() {
  const [url, setUrl] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const filters = useMemo(() => readFilters(url), [url]);
  // The controls show a new choice at once, not only after the address has changed.
  const [shown, setShown] = useOptimistic(filters);
  const [typed, setTyped] = useState(filters.q);
  const [sheetOpen, setSheetOpen] = useState(false);
  const results = useRef(null);

  // The text field follows the address, except when the address changed because of the typing itself.
  const [seenKey, setSeenKey] = useState(location.key);
  if (seenKey !== location.key) {
    setSeenKey(location.key);
    if (navigationType === "POP" || !location.state?.typed) setTyped(filters.q);
  }

  const canonical = String(writeFilters(filters));
  useEffect(() => {
    if (canonical !== String(url)) setUrl(canonical, { replace: true });
  }, [canonical, url, setUrl]);

  function apply(next) {
    startTransition(async () => {
      setShown(next);
      await navigate(cataloguePath(next));
    });
  }
  function search(text) {
    // One entry in the browser history per search, not per letter.
    if (text !== filters.q) setUrl(writeFilters({ ...filters, q: text, page: 1 }), { replace: Boolean(filters.q), state: { typed: true } });
  }
  const settled = useDebounced(typed.trim(), 350);
  const waiting = typed.trim() !== filters.q;
  useEffect(() => {
    if (settled === typed.trim() && settled !== filters.q) search(settled);
    // Only finished typing starts a search. Every other change of the address must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  const catalogue = useCatalogue(productsPath(filters), { live: true, keep: true });
  const { data, meta, error, pending, updating, reload } = catalogue;
  const categories = useCatalogue("/categories", { live: true });
  const names = new Map(categories.data?.map(({ slug, name }) => [slug, name]));
  const choices = activeChoices(shown, names);
  const clear = () => { setTyped(""); apply({ ...emptyFilters, sort: shown.sort }); };
  const change = (part) => apply({ ...shown, q: typed.trim(), ...part, page: 1 });
  const only = shown.category.length === 1 ? shown.category[0] : null;

  // A page that no longer exists, for example after a filter in a shared link found less, shows the last one instead.
  const lastPage = Math.max(1, meta?.totalPages ?? 1);
  const beyond = Boolean(meta) && !updating && filters.page > lastPage;
  useEffect(() => {
    if (beyond) setUrl(writeFilters({ ...filters, page: lastPage }), { replace: true });
  }, [beyond, filters, lastPage, setUrl]);

  const shownPage = useRef(filters.page);
  useEffect(() => {
    if (shownPage.current === filters.page) return;
    shownPage.current = filters.page;
    results.current?.focus({ preventScroll: true });
    results.current?.scrollIntoView({ block: "start" });
  }, [filters.page]);

  const busy = updating || waiting;
  const title = error ? "Meals" : pending ? "Loading meals…" : mealsText(meta.total);
  return (
    <div className="min-h-screen bg-canvas px-5 pb-28 pt-28 sm:px-8">
      <div className="mx-auto max-w-7xl">
        <motion.header initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="mb-8">
          <span className="inline-flex items-center gap-2 rounded-full bg-orange-100 px-4 py-2 text-xs font-bold text-cta"><Sparkles size={14} aria-hidden="true" /> Our Menu</span>
          <h1 className="my-4 text-4xl font-extrabold tracking-tight text-gray-900 md:text-6xl">Indian Culinary Classics</h1>
          <p className="max-w-2xl text-gray-600">Explore meal kits with pre-portioned ingredients for cooking at home.</p>
        </motion.header>

        <SearchBox value={typed} onChange={setTyped} onSearch={search} />
        {choices.length === 0 && !typed && <Collections />}

        {categories.error && <div className="mt-5"><CatalogueError error={categories.error} retry={categories.reload} /></div>}
        <nav aria-label="Meal kit categories" aria-busy={categories.pending} className="-mx-5 mt-6 flex gap-2 overflow-x-auto px-5 pb-2 scrollbar-hide sm:-mx-8 sm:px-8">
          <button type="button" aria-pressed={!shown.category.length} className={tabStyle(!shown.category.length)} onClick={() => change({ category: [] })}>All categories</button>
          {categories.data?.map((item) => (
            <button key={item.slug} type="button" aria-pressed={only === item.slug} className={tabStyle(only === item.slug)} onClick={() => change({ category: [item.slug] })}>
              {item.icon && <span aria-hidden="true" className="mr-1.5">{item.icon}</span>}{item.name}
            </button>
          ))}
        </nav>

        <div className="mt-8 gap-10 lg:grid lg:grid-cols-[250px_minmax(0,1fr)]">
          <aside aria-label="Filters" className="hidden lg:block">
            <FilterPanel idPrefix="side" filters={shown} facets={meta?.facets} onChange={change} />
          </aside>

          <section aria-labelledby="results-title" aria-busy={pending || busy}>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <h2 id="results-title" ref={results} tabIndex={-1} className="mr-auto basis-full scroll-mt-28 text-lg sm:basis-auto font-bold text-gray-900 focus:outline-none">
                {title}
              </h2>
              <p role="status" className="sr-only">{title}</p>
              <button type="button" onClick={() => setSheetOpen(true)} className="flex min-h-11 items-center gap-2 rounded-xl border border-gray-300 bg-white px-4 text-sm font-semibold text-gray-900 lg:hidden">
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" /> Filters{choices.length - (filters.q ? 1 : 0) > 0 && ` (${choices.length - (filters.q ? 1 : 0)})`}
              </button>
              <label className="flex min-w-0 flex-1 items-center text-sm font-medium text-gray-700 sm:flex-none">
                <span className="mr-2 hidden sm:inline">Sort by</span>
                <select aria-label="Sort by" value={shown.sort} onChange={(event) => change({ sort: event.target.value })} className="h-11 w-full min-w-0 rounded-xl sm:max-w-48 border border-gray-300 bg-white px-3 text-sm text-gray-900">
                  {sortOptions.map(([value, label]) => <option key={value} value={value}>{value === "" && filters.q ? "Best match" : label}</option>)}
                </select>
              </label>
            </div>

            {choices.length > 0 && (
              <ul aria-label="Active choices" className="mb-5 flex flex-wrap items-center gap-2">
                {choices.map(({ key, label, next }) => (
                  <li key={key}>
                    <button type="button" aria-label={`Remove ${label}`} onClick={() => { if (key === "q") setTyped(""); apply(next); }}
                      className="flex min-h-9 items-center gap-1.5 rounded-full bg-gray-200/70 px-3 text-xs font-semibold text-gray-900 hover:bg-gray-300">
                      {label}<X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
                <li><button type="button" onClick={clear} className="min-h-9 px-2 text-xs font-semibold text-gray-900 underline">Clear all</button></li>
              </ul>
            )}
            {meta?.corrections.length > 0 && !busy && data?.length > 0 && (
              <p role="status" className="mb-5 text-sm text-gray-700">
                Nothing on the menu matches {meta.corrections.map(({ from }) => `“${from}”`).join(" and ")}. These are the results for <strong>{meta.corrections.map(({ to }) => to).join(" ")}</strong>.
              </p>
            )}

            {pending ? <CatalogueSkeletons /> : error ? <CatalogueError error={error} retry={reload} /> : data.length ? (
              <div className={`grid gap-5 transition-opacity sm:grid-cols-2 xl:grid-cols-3 ${busy ? "opacity-60" : ""}`}>
                {data.map((kit) => <MealKitCard key={kit.id} kit={kit} />)}
              </div>
            ) : !beyond && <NothingFound filters={filters} choices={choices} onSelect={(next) => { setTyped(next.q); apply(next); }} onClear={() => { setTyped(""); apply(emptyFilters); }} />}
            {!error && meta && <PageLinks page={Math.min(filters.page, lastPage)} totalPages={meta.totalPages} to={(page) => cataloguePath({ ...filters, page })} />}
          </section>
        </div>
      </div>
      {sheetOpen && <FilterSheet filters={filters} onClose={() => setSheetOpen(false)} onApply={(next) => { setSheetOpen(false); apply(next); }} />}
    </div>
  );
}
