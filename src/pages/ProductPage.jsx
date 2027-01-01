import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { SearchX } from "lucide-react";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import ProductView from "@/components/product/ProductView";
import { useCatalogue } from "@/lib/catalogue";

function ProductLoading() {
  return (
    <div role="status" aria-label="Loading meal kit" className="mx-auto grid min-h-screen max-w-7xl items-start gap-10 px-5 py-28 lg:grid-cols-2">
      <div className="shimmer aspect-[4/3] rounded-[1.8rem] lg:order-2" />
      <div className="space-y-5"><div className="shimmer h-12 w-3/4" /><div className="shimmer h-20 w-full" /><div className="shimmer h-72 w-full rounded-3xl" /></div>
    </div>
  );
}

export default function ProductPage() {
  const { id } = useParams();
  const { data, error, pending, reload } = useCatalogue(`/products/${encodeURIComponent(id)}`, { live: true });
  // Remembers that this visitor saw the meal, so that a removal is explained and not just "not found".
  const [seen, setSeen] = useState(null);
  if (data && seen !== id) setSeen(id);

  if (error?.status === 404) {
    return (
      <div className="flex min-h-[80vh] flex-col items-center justify-center bg-canvas px-5 py-28 text-center">
        <SearchX className="mb-5 h-12 w-12 text-gray-500" aria-hidden="true" />
        <h1 className="text-3xl font-extrabold text-gray-900">{seen === id ? "This meal just left the menu" : "We couldn't find this meal"}</h1>
        <p className="mt-3 max-w-md text-gray-700">{seen === id ? "It can no longer be ordered. Nothing was added to your cart." : "It may have been renamed or taken off the menu."}</p>
        <Link to="/meal-kits" className="btn-primary mt-7">See the menu</Link>
      </div>
    );
  }
  if (error) return <div className="mx-auto min-h-[70vh] max-w-3xl px-5 py-32"><h1 className="mb-5 text-2xl font-bold text-gray-900">This meal could not be loaded</h1><CatalogueError error={error} retry={reload} /></div>;
  if (pending) return <ProductLoading />;
  return <ProductView key={data.id} kit={data} />;
}
