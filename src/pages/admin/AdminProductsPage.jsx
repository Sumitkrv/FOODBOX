import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Package } from "lucide-react";
import { ActionError, ConfirmDialog, PageNav, StateBadge } from "@/components/admin/feedback";
import { Field } from "@/components/admin/fields";
import { ListFilters } from "@/components/admin/RecordPage";
import { panel, primary, secondary } from "@/components/admin/styles";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { counted } from "@/lib/admin-forms";
import { privateWrite } from "@/lib/auth-client";
import { notifyCatalogueChanged, priceText, useCatalogue } from "@/lib/catalogue";

const time = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });
const prices = (range) => !range ? "No price" : range.minMinor === range.maxMinor ? priceText(range.minMinor) : `${priceText(range.minMinor)} to ${priceText(range.maxMinor)}`;
const questions = {
  archive: ["Archive", "It leaves the menu and the lists for new work. It is not deleted, and past orders stay as they are."],
  unpublish: ["Unpublish", "Customers can no longer see or order it. It becomes a draft that you can publish again."],
};

export default function AdminProductsPage() {
  const [params, setParams] = useSearchParams();
  const [asking, setAsking] = useState(null);
  const [action, setAction] = useState({});
  const query = new URLSearchParams([["limit", "20"], ...["q", "status", "category", "page"].filter((name) => params.get(name)).map((name) => [name, params.get(name)])]);
  const { data, meta, error, pending, reload } = useCatalogue(`/admin/products?${query}`, { privateAccess: true, keep: true });
  const categories = useCatalogue("/admin/categories?limit=100", { privateAccess: true });
  const pagePath = (page) => { const next = new URLSearchParams(params); next.set("page", page); return `/admin/products?${next}`; };

  async function run(product, name) {
    setAsking(null);
    setAction({ id: product.id });
    const [method, suffix, done] = { publish: ["POST", "/publish", "published"], unpublish: ["POST", "/unpublish", "unpublished"], archive: ["DELETE", "", "archived"], restore: ["POST", "/unpublish", "restored as a draft"] }[name];
    try {
      await privateWrite(`/admin/products/${product.id}${suffix}`, method, { version: product.version });
      setAction({ message: `${product.name} was ${done}.` });
      notifyCatalogueChanged();
    } catch (failure) {
      setAction({ error: failure, product });
      if (failure.code === "CATALOGUE_CHANGED") reload();
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div><h1 className="text-2xl font-bold">Products</h1><p className="mt-1 text-sm text-slate-400">Meal kits with their sizes, prices, and add-ons.</p></div>
        <Link className={primary} to="/admin/products/new">New product</Link>
      </div>
      <ListFilters params={params} setParams={setParams} options={[["", "Any status"], ["draft", "Draft"], ["published", "Published"], ["archived", "Archived"]]}>
        {(change) => <Field label="Category" options={[["", "Any category"], ...(categories.data ?? []).map(({ id, name }) => [id, name])]} value={params.get("category") ?? ""} onChange={(value) => change("category", value)} />}
      </ListFilters>
      <p role="status" className="text-sm text-slate-300">{action.message ?? (meta ? counted(meta.total, "product") : "")}</p>
      {action.error && <div className="space-y-2"><ActionError error={action.error} /><Link className="text-sm font-semibold text-orange-300 underline" to={`/admin/products/${action.product.id}/edit`}>Open {action.product.name}</Link></div>}
      {pending && <p role="status">Loading products…</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {data?.length === 0 && <p className={panel}>{["q", "status", "category"].some((name) => params.get(name)) ? "No product matches these filters." : "There are no products yet."}</p>}
      {data?.length > 0 && (
        <ul className="space-y-3">
          {data.map((product) => (
            <li key={product.id} className={`${panel} grid items-center gap-x-4 gap-y-3 sm:grid-cols-[4.5rem_minmax(0,1fr)] xl:grid-cols-[4.5rem_minmax(0,1.4fr)_minmax(0,1fr)_auto]`}>
              {product.image ? <img src={product.image} alt="" loading="lazy" className="h-16 w-[4.5rem] rounded-lg object-cover" />
                : <span className="flex h-16 w-[4.5rem] items-center justify-center rounded-lg bg-slate-800 text-slate-500"><Package className="h-6 w-6" aria-hidden="true" /><span className="sr-only">No picture</span></span>}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><h2 className="font-bold">{product.name}</h2><StateBadge state={product.status} />{product.featured && <span className="text-xs text-orange-300">Featured</span>}</div>
                <p className="text-sm text-slate-400">{product.categories.map(({ name }) => name).join(", ") || "No category"}</p>
              </div>
              <div className="text-sm text-slate-300 sm:col-start-2 xl:col-start-auto">
                <p className="font-semibold text-slate-100">{prices(product.priceRange)}</p>
                <p>{counted(product.variants.length, "size")}: {product.variants.map(({ label }) => label).join(", ") || "none"}</p>
                <p className="text-xs text-slate-400">Updated {time.format(new Date(product.updatedAt))}</p>
              </div>
              <div className="flex flex-wrap gap-2 sm:col-start-2 xl:col-start-auto">
                <Link className={secondary} to={`/admin/products/${product.id}/edit`} aria-label={`Edit ${product.name}`}>Edit</Link>
                {product.status === "draft" && <button type="button" className={secondary} disabled={Boolean(action.id)} aria-label={`Publish ${product.name}`} onClick={() => run(product, "publish")}>Publish</button>}
                {product.status === "published" && <button type="button" className={secondary} disabled={Boolean(action.id)} aria-label={`Unpublish ${product.name}`} onClick={() => setAsking({ product, name: "unpublish" })}>Unpublish</button>}
                {product.status === "archived" ? <button type="button" className={secondary} disabled={Boolean(action.id)} aria-label={`Restore ${product.name}`} onClick={() => run(product, "restore")}>Restore</button>
                  : <button type="button" className={secondary} disabled={Boolean(action.id)} aria-label={`Archive ${product.name}`} onClick={() => setAsking({ product, name: "archive" })}>Archive</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <PageNav meta={meta} to={pagePath} />
      {asking && (
        <ConfirmDialog title={`${questions[asking.name][0]} “${asking.product.name}”?`} confirm={questions[asking.name][0]} onCancel={() => setAsking(null)} onConfirm={() => run(asking.product, asking.name)}>
          <p>{questions[asking.name][1]}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
