import { useEffect, useId, useRef, useState } from "react";
import { motion } from "framer-motion";
import { ArrowRight, ChefHat, Eye, EyeOff } from "lucide-react";
import { Link } from "react-router-dom";

const inputStyle = "w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-gray-900 focus:border-brand-green focus:outline-none focus:ring-2 focus:ring-brand-green/20 aria-invalid:border-red-600 dark:border-gray-700 dark:bg-gray-800 dark:text-white";

export function AccountPanel({ title, description, children, wide = false }) {
  return (
    <div data-dark-top className="relative grid min-h-screen place-items-center overflow-hidden bg-gray-950 px-4 py-28">
      <div className="absolute -left-36 top-1/4 h-96 w-96 rounded-full bg-brand-green/20 blur-3xl" aria-hidden="true" />
      <div className="absolute -right-36 bottom-1/4 h-96 w-96 rounded-full bg-brand-orange/20 blur-3xl" aria-hidden="true" />
      <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} className={`relative w-full ${wide ? "max-w-2xl" : "max-w-md"}`}>
        <div className="mb-8 text-center">
          <div className="inline-flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-tr from-brand-green to-brand-green-light shadow-xl">
            <ChefHat className="h-9 w-9 text-white" aria-hidden="true" />
          </div>
          <p className="mt-4 text-3xl font-extrabold text-white">FOOD<span className="text-brand-orange">BOX</span></p>
        </div>
        <div className="rounded-3xl border border-gray-200/50 bg-white/95 p-6 shadow-2xl backdrop-blur-2xl sm:p-8 dark:border-gray-800 dark:bg-gray-900/95">
          <div className="mb-6 text-center">
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{title}</h1>
            {description && <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{description}</p>}
          </div>
          {children}
        </div>
      </motion.div>
    </div>
  );
}

function Field({ field, id, error, pending, initialValue }) {
  const { name, label, hint, type = "text", required = true, ...attributes } = field;
  const [visible, setVisible] = useState(false);
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  const shared = { id, name, disabled: pending, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy };

  if (type === "checkbox") return (
    <label htmlFor={id} className="flex items-center gap-2.5 text-sm font-medium text-gray-800 dark:text-gray-100">
      <input {...shared} type="checkbox" className="h-4 w-4 accent-brand-orange" /> {label}
    </label>
  );
  const Icon = visible ? EyeOff : Eye;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-gray-800 dark:text-gray-100">{label}</label>
      <div className="relative">
        <input
          {...attributes} {...shared} required={required} defaultValue={initialValue ?? ""}
          type={type === "password" && visible ? "text" : type}
          className={`${inputStyle} ${type === "password" ? "pr-12" : ""}`}
        />
        {type === "password" && (
          <button
            type="button" onClick={() => setVisible(!visible)} aria-pressed={visible} aria-controls={id} aria-label={`Show ${label.toLowerCase()}`}
            className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-xl text-gray-500 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-brand-orange dark:text-gray-300 dark:hover:text-white"
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-xs text-gray-600 dark:text-gray-300">{hint}</p>}
      {error && <p id={`${id}-error`} className="mt-1.5 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </div>
  );
}

// Optional fields that are left empty are not sent. `prepare` turns the typed values into the request.
export default function AccountForm({ fields, submitLabel, onSubmit, prepare = (values) => values, initialValues = {}, links = [], notice }) {
  const formId = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [success, setSuccess] = useState("");
  const formRef = useRef(null);

  // The first problem gets the focus, once the inputs are enabled again. A disabled one cannot take it.
  useEffect(() => {
    if (!pending) formRef.current?.querySelector("[aria-invalid=true]")?.focus();
  }, [fieldErrors, pending]);

  function showFieldErrors(errors) {
    setFieldErrors(errors);
    return fields.some(({ name }) => errors[name]);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const typed = Object.fromEntries(new FormData(form));
    const { confirmPassword, ...values } = Object.fromEntries(fields
      .map(({ name, type }) => [name, type === "checkbox" ? name in typed : typed[name]])
      .filter(([name, value]) => value !== "" || fields.find((field) => field.name === name).required !== false));
    setError("");
    setSuccess("");
    setFieldErrors({});
    if (confirmPassword !== undefined && confirmPassword !== values.password) {
      showFieldErrors({ confirmPassword: "The passwords do not match." });
      return;
    }
    setPending(true);
    try {
      const result = await onSubmit(prepare(values));
      if (result?.message) setSuccess(result.message);
      for (const field of fields) {
        const input = form.elements.namedItem(field.name);
        if (field.type === "password" && input) input.value = "";
      }
    } catch (failure) {
      const details = Object.fromEntries((failure.details ?? []).map(({ field, message }) => [field.replace(/^body\./, ""), message]).reverse());
      if (failure.code === "WEAK_PASSWORD") details.password = failure.message;
      if (!showFieldErrors(details)) setError(failure.message || "We couldn't complete your request. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <form ref={formRef} onSubmit={handleSubmit} className="space-y-4" aria-busy={pending}>
        {fields.map((field) => (
          <Field key={field.name} field={field} id={`${formId}-${field.name}`} error={fieldErrors[field.name]} pending={pending} initialValue={initialValues[field.name]} />
        ))}
        {error && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{error}</p>}
        {(success || notice) && <p className="text-sm text-emerald-800 dark:text-emerald-300" role="status">{success || notice}</p>}
        <button type="submit" disabled={pending} className="btn-primary mt-2 flex w-full items-center justify-center gap-2 py-3.5 font-bold disabled:opacity-60">
          {pending ? "Please wait…" : submitLabel}
          <ArrowRight className="h-5 w-5" aria-hidden="true" />
        </button>
      </form>
      {links.length > 0 && (
        <div className="mt-6 flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm font-semibold">
          {links.map(({ to, label }) => <Link key={to} to={to} className="text-brand-green hover:underline dark:text-gray-200">{label}</Link>)}
        </div>
      )}
    </>
  );
}
