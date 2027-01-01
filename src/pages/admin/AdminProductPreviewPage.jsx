import { Link, useParams } from "react-router-dom";
import ProductView from "@/components/product/ProductView";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { useCatalogue } from "@/lib/catalogue";

/** The product page as customers would see it. The API sends it only to administrators. */
export default function AdminProductPreviewPage() {
  const { id } = useParams();
  const { data, error, pending, reload } = useCatalogue(`/admin/products/${encodeURIComponent(id)}/preview`, { privateAccess: true, live: true });
  const complete = data?.recipe && data.variants.length > 0;
  return (
    <main className="min-h-screen bg-canvas">
      <div className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 bg-slate-900 px-4 py-3 text-sm text-white">
        <p role="status">{pending ? "Loading preview…" : data ? <><strong>Preview</strong> · {data.status === "published" ? "this product is published" : "customers cannot see this product"}. Ordering is off here.</> : "Preview"}</p>
        <Link className="font-semibold underline" to={`/admin/products/${id}/edit`}>Back to the editor</Link>
      </div>
      {error && <div className="mx-auto max-w-3xl p-8"><CatalogueError error={error} retry={reload} /></div>}
      {data && (complete ? <ProductView key={data.revision} kit={data} preview /> : <p className="mx-auto max-w-xl p-10 text-center text-gray-800">Choose a recipe and add an active size to “{data.name}” first. The preview needs both.</p>)}
    </main>
  );
}
