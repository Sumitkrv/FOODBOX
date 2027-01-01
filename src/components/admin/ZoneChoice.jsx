import RecordPicker from "./RecordPicker";
import { secondary } from "./styles";

/** The delivery area of a slot or a plan. */
export default function ZoneChoice({ zone, error, fixed, onChange }) {
  if (zone) return (
    <div className="text-sm">
      <p className="font-medium text-slate-200">Delivery area</p>
      <p className="mt-1 flex min-h-10 flex-wrap items-center gap-3 font-semibold">{zone.name}{!fixed && <button type="button" className={secondary} onClick={() => onChange(null)}>Choose another area</button>}</p>
    </div>
  );
  return (
    <div className="space-y-2">
      <RecordPicker kind="delivery-zones" filter={{}} label="Delivery area" describe={({ state }) => state === "active" ? "" : "(inactive)"} onPick={({ id, name }) => onChange({ id, name })} />
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    </div>
  );
}
