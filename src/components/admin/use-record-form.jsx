import { useEffect, useRef, useState } from "react";
import { useBlocker, useNavigate } from "react-router-dom";
import { changedBody, same } from "@/lib/admin-forms";
import { privateGet, privateWrite } from "@/lib/auth-client";
import { notifyCatalogueChanged } from "@/lib/catalogue";
import { ConfirmDialog } from "./feedback";

const fieldErrors = (error) => Object.fromEntries((error.details ?? []).map(({ field, message }) => [String(field).replace(/^body\./, ""), message]));

/**
 * The state of one catalogue form. It sends only what changed together with the record's version,
 * says "Saved" only after the API confirmed it, and keeps the typed text whatever goes wrong.
 */
export function useRecordForm({ path, initial, toForm, toBody, validate, editPath, notice: firstNotice = "" }) {
  const navigate = useNavigate();
  const [record, setRecord] = useState(initial);
  const [form, setForm] = useState(() => toForm(initial));
  const [state, setState] = useState({ notice: firstNotice, errors: {}, error: null, saving: false });
  const working = useRef(false);
  const allowed = useRef(false);
  const base = toForm(record);
  const dirty = !same(form, base);

  // Leaving with unsaved work asks first: links and the back button here, closing the tab in the browser.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !allowed.current &&
    currentLocation.pathname + currentLocation.search !== nextLocation.pathname + nextLocation.search);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // The first problem gets the focus, once the fields are enabled again. A disabled one cannot take it.
  const { errors: problems, saving: busy } = state;
  useEffect(() => {
    if (!busy) document.querySelector("form [aria-invalid=true]")?.focus();
  }, [problems, busy]);

  async function run(work) {
    if (working.current) return null;
    working.current = true;
    setState({ notice: "", errors: {}, error: null, saving: true });
    try {
      const { saved, notice } = await work();
      setRecord(saved);
      setForm(toForm(saved));
      setState({ notice, errors: {}, error: null, saving: false });
      notifyCatalogueChanged();
      return saved;
    } catch (error) {
      setState({ notice: "", errors: fieldErrors(error), error, saving: false });
      return null;
    } finally {
      working.current = false;
    }
  }

  /** Some changes end the open checkouts of customers. The API refuses them first, and `consent` repeats the same request with an agreement. */
  async function request(method, suffix, fields, notice) {
    const saved = await run(async () => ({ saved: await privateWrite(`${path}/${record.id}${suffix}`, method, { ...fields, version: record.version }), notice }));
    if (!saved) setState((latest) => latest.error?.code === "CHECKOUTS_ACTIVE" ? { ...latest, consent: () => request(method, suffix, { ...fields, endCheckouts: true }, notice) } : latest);
    return saved;
  }

  async function save() {
    const errors = validate(form);
    if (Object.keys(errors).length) {
      setState({ notice: "", errors, error: new Error("Nothing was saved yet. Check the marked fields."), saving: false });
      return;
    }
    const body = toBody(form);
    if (!record) {
      const saved = await run(async () => ({ saved: await privateWrite(path, "POST", body), notice: "Created." }));
      if (saved) {
        allowed.current = true;
        navigate(editPath(saved.id), { replace: true, state: { notice: "Created." } });
      }
      return;
    }
    const changed = changedBody(body, toBody(base));
    await request("PATCH", "", changed, "Saved.");
  }

  /** Someone else saved first. Takes their version and puts only the fields changed here back on top. */
  async function takeLatest(keepMine) {
    setState({ ...state, saving: true });
    try {
      const latest = await privateGet(`${path}/${record.id}`);
      const mine = Object.fromEntries(Object.entries(form).filter(([name, value]) => !same(value, base[name])));
      setRecord(latest);
      setForm({ ...toForm(latest), ...(keepMine && mine) });
      setState({ notice: keepMine ? "The latest version is loaded, with your changes on top. Check them and save again." : "The latest version is loaded.", errors: {}, error: null, saving: false });
    } catch (error) {
      setState({ ...state, error, saving: false });
    }
  }

  return {
    ...state, record, form, dirty, save, takeLatest, conflict: state.error?.code === "CATALOGUE_CHANGED",
    set: (change) => { setForm((previous) => ({ ...previous, ...change })); if (state.notice) setState({ ...state, notice: "" }); },
    /** For publish, archive, and similar. They work on the saved record, so unsaved text has to be saved first. */
    act: (method, suffix, notice) => request(method, suffix, {}, notice),
    change: (fields, notice) => request("PATCH", "", fields, notice),
    guard: blocker.state === "blocked" ? (
      <ConfirmDialog title="Leave without saving?" confirm="Leave" cancel="Stay here" onCancel={() => blocker.reset()} onConfirm={() => blocker.proceed()}>
        <p>The changes on this page are not saved yet.</p>
      </ConfirmDialog>
    ) : null,
  };
}
