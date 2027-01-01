import { useId } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { input, panel, quiet } from "./styles";

const Problem = ({ id, children }) => children ? <span id={id} className="mt-1 block text-sm text-red-300">{children}</span> : null;
const Hint = ({ id, children }) => children ? <span id={id} className="mt-1 block text-xs text-slate-400">{children}</span> : null;

/** A labelled control. `error` is announced with the control, and `options` turns it into a select. */
export function Field({ label, error, hint, options, multiline, className = "", onChange, ...props }) {
  const id = useId();
  const shared = {
    ...props, id, className: `${input} ${error ? "border-red-400" : ""}`, "aria-invalid": Boolean(error),
    "aria-describedby": [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ") || undefined,
    onChange: (event) => onChange?.(event.target.value),
  };
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium text-slate-200">{label}{props.required && <span aria-hidden="true" className="text-orange-300"> *</span>}</label>
      {options ? <select {...shared}>{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>
        : multiline ? <textarea rows={3} {...shared} /> : <input type="text" {...shared} />}
      <Problem id={`${id}-error`}>{error}</Problem>
      <Hint id={`${id}-hint`}>{hint}</Hint>
    </div>
  );
}

export function Check({ label, checked, onChange, ...props }) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm text-slate-200">
      <input type="checkbox" className="h-4 w-4 accent-orange-500" checked={checked} onChange={(event) => onChange(event.target.checked)} {...props} />{label}
    </label>
  );
}

/** A group of checkboxes for a list of codes. */
export function CheckList({ legend, options, value, onChange, error, hint }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-slate-200">{legend}</legend>
      <div className="flex flex-wrap gap-x-5">
        {options.map(([code, label]) => (
          <Check key={code} label={label} checked={value.includes(code)} onChange={(on) => onChange(on ? [...value, code] : value.filter((entry) => entry !== code))} />
        ))}
      </div>
      <Problem>{error}</Problem><Hint>{hint}</Hint>
    </fieldset>
  );
}

export function Section({ title, intro, children, ...props }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${panel} scroll-mt-24 space-y-4`} {...props}>
      <div><h2 id={id} className="text-lg font-bold">{title}</h2>{intro && <p className="mt-1 text-sm text-slate-400">{intro}</p>}</div>
      {children}
    </section>
  );
}

const move = (list, index, step) => {
  const next = [...list];
  [next[index], next[index + step]] = [next[index + step], next[index]];
  return next;
};

/** Up, down, and remove for one row of a list. */
export function RowButtons({ list, index, name, onChange, sortable = true }) {
  return (
    <div className="flex gap-1">
      {sortable && <>
        <button type="button" className={quiet} aria-label={`Move ${name} up`} disabled={index === 0} onClick={() => onChange(move(list, index, -1))}><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
        <button type="button" className={quiet} aria-label={`Move ${name} down`} disabled={index === list.length - 1} onClick={() => onChange(move(list, index, 1))}><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
      </>}
      <button type="button" className={quiet} aria-label={`Remove ${name}`} onClick={() => onChange(list.filter((_, position) => position !== index))}><X className="h-4 w-4" aria-hidden="true" /></button>
    </div>
  );
}
