import { useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { toSlug } from "@/lib/admin-forms";
import { useCatalogue } from "@/lib/catalogue";
import FormBar from "./FormBar";
import { ConfirmDialog, PageNav, StateBadge, UsedBy } from "./feedback";
import { Field } from "./fields";
import { panel, primary, secondary } from "./styles";
import { useRecordForm } from "./use-record-form";

/** Search and state filters that live in the address. */
export function ListFilters({ params, setParams, options, label = "Status", name = label === "Status" ? "status" : "state", searchLabel = "Search by name", children }) {
  const change = (field, value) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    if (value) next.set(field, value); else next.delete(field);
    next.delete("page");
    return next;
  }, { replace: true });
  return (
    <form role="search" className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); change("q", new FormData(event.currentTarget).get("q").trim()); }}>
      <Field key={params.get("q") ?? ""} className="min-w-52 flex-1" label={searchLabel} name="q" type="search" maxLength={80} defaultValue={params.get("q") ?? ""} />
      <Field label={label} options={options} value={params.get(name) ?? ""} onChange={(value) => change(name, value)} />
      {children?.(change)}
      <button type="submit" className={secondary}>Search</button>
    </form>
  );
}

const nameField = ({ name }) => name, stateBadge = ({ state }) => state;

function Names({ form, errors, set, record }) {
  return (
    <>
      <Field label="Name" required maxLength={120} value={form.name} error={errors.name} onChange={(name) => set({ name, ...(!record && form.slug === toSlug(form.name) && { slug: toSlug(name) }) })} />
      <Field label="Address name" required maxLength={80} value={form.slug} error={errors.slug} readOnly={Boolean(record)} hint={record ? "It never changes, because links and orders use it." : "Lowercase letters, digits, and hyphens"} onChange={(slug) => set({ slug })} />
    </>
  );
}

function Editor({ config, record, path, listPath }) {
  const { singular, Identity = Names, Fields, Related, archiveNote, toForm, toBody, validate, canDeactivate, deactivated = "Deactivated. Customers no longer see it.", nameOf = nameField, badge = stateBadge } = config;
  const location = useLocation();
  const [asking, setAsking] = useState(false);
  const editor = useRecordForm({ path, initial: record, toForm, toBody, validate, notice: location.state?.notice, editPath: (id) => `${listPath}?edit=${id}` });
  const { record: saved, form, errors, set, saving, dirty } = editor;
  const archived = saved?.state === "archived";
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{saved ? nameOf(saved) : `New ${singular}`}</h1>
        {saved && <StateBadge state={badge(saved)} />}
        <Link className={`${secondary} ml-auto`} to={listPath}>Back to the list</Link>
      </div>
      <form noValidate onSubmit={(event) => { event.preventDefault(); void editor.save(); }} className="space-y-5">
        <fieldset disabled={saving} className="min-w-0 space-y-5">
          <section className={`${panel} grid gap-4 sm:grid-cols-2`}>
            <Identity form={form} errors={errors} set={set} record={saved} />
          </section>
          <Fields form={form} errors={errors} set={set} record={saved} />
        </fieldset>
        {saved && Related && <Related record={saved} />}
        {saved && !Related && (
          <section className={`${panel} space-y-3`}>
            <h2 className="text-lg font-bold">Used by</h2>
            <UsedBy records={saved.usedBy} />
          </section>
        )}
        <FormBar editor={editor} label={saved ? "Save changes" : `Create ${singular}`}>
          {canDeactivate && saved?.state === "active" && <button type="button" className={secondary} disabled={saving || dirty} onClick={() => editor.change({ state: "inactive" }, deactivated)}>Deactivate</button>}
          {saved && saved.state !== "active" && <button type="button" className={secondary} disabled={saving || dirty} onClick={() => editor.change({ state: "active" }, "Activated.")}>Activate</button>}
          {saved && !archived && <button type="button" className={secondary} disabled={saving || dirty} onClick={() => setAsking(true)}>Archive</button>}
        </FormBar>
      </form>
      {asking && (
        <ConfirmDialog title={`Archive “${nameOf(saved)}”?`} confirm="Archive" onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); void editor.act("DELETE", "", "Archived. It is kept and can be activated again."); }}>
          <p>{archiveNote ?? "It is not deleted. It disappears from the lists for new work, and past orders stay as they are."}</p>
        </ConfirmDialog>
      )}
      {editor.guard}
    </div>
  );
}

/** List and editor for one kind of record. The address decides which one is open, so "Back" works. */
export default function RecordPage({ config }) {
  const { kind, title, singular, intro, describe, states, renderList, usedText = ({ usedByCount }) => usedByCount ? `used by ${usedByCount}` : "not used", filter = "state", anyState = "Any state", extraFilters = [], Filters, Tools, nameOf = nameField, badge = stateBadge } = config;
  const [params, setParams] = useSearchParams();
  const path = `/admin/${kind}`, editing = params.get("edit");
  const existing = editing && editing !== "new";
  const opened = useCatalogue(existing ? `${path}/${encodeURIComponent(editing)}` : null, { privateAccess: true });
  const query = new URLSearchParams([["limit", String(config.pageSize ?? 25)], ...["q", filter, ...extraFilters, "page"].filter((name) => params.get(name)).map((name) => [name, params.get(name)])]);
  const list = useCatalogue(editing ? null : `${path}?${query}`, { privateAccess: true, keep: true });
  const pagePath = (page) => { const next = new URLSearchParams(params); next.set("page", page); return `${path}?${next}`; };

  if (editing) {
    if (existing && opened.pending) return <p role="status">Loading {singular}…</p>;
    if (existing && !opened.data) return <div className="space-y-4"><CatalogueError error={opened.error} retry={opened.reload} /><Link className={secondary} to={path}>Back to the list</Link></div>;
    return <Editor key={editing} config={config} record={existing ? opened.data : null} path={path} listPath={path} />;
  }
  const row = (record) => (
    <>
      {record.photo && <img src={record.photo.url} alt="" className="h-12 w-14 rounded-lg object-cover" />}
      <div className="min-w-40 flex-1">
        <p className="font-bold">{nameOf(record)}</p>
        <p className="text-sm text-slate-400">{describe(record)}{describe(record) && " · "}{usedText(record)}</p>
      </div>
      <StateBadge state={badge(record)} />
      <Link className={secondary} to={`${path}?edit=${record.id}`} aria-label={`Edit ${nameOf(record)}`}>Edit</Link>
    </>
  );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div><h1 className="text-2xl font-bold">{title}</h1><p className="mt-1 max-w-2xl text-sm text-slate-400">{intro}</p></div>
        <Link className={primary} to={`${path}?edit=new`}>New {singular}</Link>
      </div>
      <ListFilters params={params} setParams={setParams} label="State" name={filter} searchLabel={config.searchLabel} options={[["", anyState], ...states]}>{Filters && ((change) => <Filters params={params} change={change} />)}</ListFilters>
      {Tools && <Tools onDone={list.reload} />}
      {list.pending && <p role="status">Loading {title.toLowerCase()}…</p>}
      {list.error && <CatalogueError error={list.error} retry={list.reload} />}
      {list.data?.length === 0 && <p className={panel}>{["q", filter, ...extraFilters].some((name) => params.get(name)) ? "Nothing matches these filters." : `There are no ${title.toLowerCase()} yet.`}</p>}
      {list.data?.length > 0 && (renderList && !params.get("q") && !params.get(filter) && !list.meta.hasNext && list.meta.page === 1 ? renderList({ records: list.data, row }) : (
        <ul className={`${panel} divide-y divide-slate-800 !py-0`}>{list.data.map((record) => <li key={record.id} className="flex flex-wrap items-center gap-3 py-3">{row(record)}</li>)}</ul>
      ))}
      <PageNav meta={list.meta} to={pagePath} />
    </div>
  );
}
