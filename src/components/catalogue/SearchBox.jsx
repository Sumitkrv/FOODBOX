import { useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Clock, Search, Tag, X } from "lucide-react";
import { cataloguePath, useCatalogue } from "@/lib/catalogue";
import { forgetSearch, forgetSearches, readSearches, rememberSearch } from "@/lib/recent-searches";
import { useDebounced } from "@/lib/use-debounced";

/** Search with suggestions. It follows the ARIA combobox pattern: arrow keys move, Enter opens, Escape closes. */
export default function SearchBox({ value, onChange, onSearch }) {
  const id = useId();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState(() => readSearches());
  const text = value.trim();
  const settled = useDebounced(text, 300);
  const wanted = open && settled === text && text.length >= 2;
  const { data, pending } = useCatalogue(wanted ? `/products/suggestions?${new URLSearchParams({ q: text })}` : null);
  const options = wanted && data ? [
    ...data.products.map(({ slug, name, image }) => ({ key: `product-${slug}`, name, image, to: `/product/${slug}` })),
    ...data.categories.map(({ slug, name }) => ({ key: `category-${slug}`, name, category: true, to: cataloguePath({ category: [slug] }) })),
  ] : [];
  const showRecent = open && !text && recent.length > 0;
  const chosen = options[active];

  function close() {
    setOpen(false);
    setActive(-1);
  }
  function search(words) {
    setRecent(rememberSearch(words));
    close();
    onSearch(words);
  }
  function choose(option) {
    if (text) setRecent(rememberSearch(text));
    close();
    navigate(option.to);
  }

  function onKeyDown(event) {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      close();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (chosen) choose(chosen); else search(text);
    } else if (["ArrowDown", "ArrowUp"].includes(event.key) && options.length) {
      event.preventDefault();
      // One step before the first option and one after the last means "back in the text field".
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((active + 1 + step + options.length + 1) % (options.length + 1) - 1);
    } else if (event.key === "ArrowDown") {
      setOpen(true);
    }
  }

  return (
    <div className="relative max-w-xl" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}>
      <label htmlFor={`${id}-input`} className="sr-only">Search meal kits</label>
      <Search className="pointer-events-none absolute left-4 top-3.5 h-5 w-5 text-gray-500" aria-hidden="true" />
      <input
        id={`${id}-input`} type="text" inputMode="search" enterKeyHint="search" autoComplete="off" spellCheck="false" maxLength={80}
        role="combobox" aria-autocomplete="list" aria-expanded={options.length > 0} aria-controls={`${id}-list`}
        aria-activedescendant={chosen ? `${id}-${chosen.key}` : undefined}
        placeholder="Search by meal, ingredient, or category" value={value}
        onChange={(event) => { onChange(event.target.value); setOpen(true); setActive(-1); }}
        onFocus={() => setOpen(true)} onKeyDown={onKeyDown}
        className="h-12 w-full rounded-2xl border border-gray-300 bg-white pl-12 pr-12 text-base text-gray-900 placeholder:text-gray-500 focus:border-gray-900 focus:outline-none"
      />
      {value && (
        <button type="button" aria-label="Clear search" onClick={() => { onChange(""); search(""); }}
          className="absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-xl text-gray-600 hover:bg-gray-100">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      <p role="status" className="sr-only">
        {wanted && !pending && (options.length ? `${options.length} ${options.length === 1 ? "suggestion" : "suggestions"}. Use the arrow keys.` : "No suggestions.")}
      </p>

      <ul id={`${id}-list`} role="listbox" aria-label="Suggestions"
        className={`absolute inset-x-0 top-14 z-30 overflow-hidden rounded-2xl border border-gray-200 bg-white p-2 shadow-float ${options.length ? "" : "hidden"}`}>
        {options.map((option, index) => (
          <li
            key={option.key} id={`${id}-${option.key}`} role="option" aria-selected={index === active}
            onMouseDown={(event) => event.preventDefault()} onClick={() => choose(option)} onMouseMove={() => setActive(index)}
            className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-gray-900 ${index === active ? "bg-gray-100" : ""}`}
          >
            {option.image ? <img src={option.image} alt="" className="h-9 w-9 rounded-lg object-cover" /> : <Tag className="mx-2.5 h-4 w-4 text-gray-500" aria-hidden="true" />}
            <span className="min-w-0 truncate">{option.name}</span>
            {option.category && <span className="ml-auto shrink-0 text-xs text-gray-600">Category</span>}
          </li>
        ))}
      </ul>

      {showRecent && (
        <div className="absolute inset-x-0 top-14 z-30 rounded-2xl border border-gray-200 bg-white p-2 shadow-float">
          <div className="flex items-center justify-between px-3 py-1 text-xs">
            <h2 className="font-semibold text-gray-700">Recent searches on this device</h2>
            <button type="button" className="min-h-9 font-semibold text-gray-900 underline" onClick={() => setRecent(forgetSearches())}>Clear all</button>
          </div>
          <ul>
            {recent.map((words) => (
              <li key={words} className="flex items-center gap-1">
                <button type="button" onClick={() => { onChange(words); search(words); }} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-3 text-left text-sm text-gray-900 hover:bg-gray-100">
                  <Clock className="h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" /><span className="truncate">{words}</span>
                </button>
                <button type="button" aria-label={`Remove “${words}” from recent searches`} onClick={() => setRecent(forgetSearch(words))}
                  className="flex h-11 w-11 items-center justify-center rounded-xl text-gray-600 hover:bg-gray-100"><X className="h-4 w-4" aria-hidden="true" /></button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
