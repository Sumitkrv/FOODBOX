import { useState } from "react";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { useCatalogue } from "@/lib/catalogue";
import { useDebounced } from "@/lib/use-debounced";
import { Field } from "./fields";
import { secondary } from "./styles";

const shown = 8;

/** Finds an active record by name and hands it over. Records in `taken` are left out. */
export default function RecordPicker({ kind, label, taken = [], describe = () => "", filter = { state: "active" }, onPick }) {
  const [text, setText] = useState("");
  const q = useDebounced(text.trim(), 300);
  const { data, meta, error, pending, reload } = useCatalogue(`/admin/${kind}?${new URLSearchParams({ ...filter, limit: "50", ...(q && { q }) })}`, { privateAccess: true, keep: true });
  const free = data?.filter(({ id }) => !taken.includes(id)) ?? [];
  return (
    <div className="space-y-2 rounded-xl border border-dashed border-slate-700 p-3">
      <Field label={label} type="search" value={text} onChange={setText} placeholder="Type a part of the name" />
      {pending && <p role="status" className="text-sm">Loading…</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {data && (
        <div className="flex flex-wrap gap-2">
          {free.slice(0, shown).map((record) => (
            <button key={record.id} type="button" className={secondary} onClick={() => { onPick(record); setText(""); }}>+ {record.name}{describe(record) && <span className="ml-1 font-normal text-slate-400">{describe(record)}</span>}</button>
          ))}
        </div>
      )}
      {data && free.length === 0 && <p className="text-sm text-slate-400">{q ? "No active record has this name." : taken.length ? "There is nothing left to add." : "There is nothing to choose yet."}</p>}
      {(free.length > shown || meta?.hasNext) && <p className="text-xs text-slate-400">Type more letters to see others.</p>}
    </div>
  );
}
