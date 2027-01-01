import { ActionError } from "./feedback";
import { primary, secondary } from "./styles";

/** The save button with the result of the last action. */
export default function FormBar({ editor, label = "Save", children }) {
  const { saving, dirty, notice, error, conflict, consent, record, save, takeLatest } = editor;
  return (
    <div className="sticky bottom-0 z-20 -mx-4 space-y-3 border-t border-slate-800 bg-slate-950/95 px-4 py-3 backdrop-blur lg:-mx-8 lg:px-8">
      {conflict ? (
        <div role="alert" className="space-y-3 rounded-xl border border-amber-800 bg-amber-950/60 p-3 text-sm text-amber-100">
          <p>Someone else saved this record after you opened it. Nothing of yours was saved, and your text is still in the form.</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" className={secondary} disabled={saving} onClick={() => takeLatest(true)}>Load the latest and keep my changes</button>
            <button type="button" className={secondary} disabled={saving} onClick={() => takeLatest(false)}>Discard my changes</button>
          </div>
        </div>
      ) : <ActionError error={error} />}
      {error && consent && <button type="button" className={secondary} disabled={saving} onClick={() => void consent()}>End these checkouts and save</button>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={primary} disabled={saving || (Boolean(record) && !dirty)} onClick={(event) => { event.preventDefault(); void save(); }}>{saving ? "Saving…" : label}</button>
        {children}
        <p role="status" className="text-sm text-slate-300">{notice || (dirty && !saving ? "Unsaved changes" : "")}</p>
      </div>
    </div>
  );
}
