import ProductSkeleton from "./ProductSkeleton";

export function CatalogueSkeletons({ count = 4 }) {
  return (
    <div role="status" aria-label="Loading meal kits" className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: count }, (_, index) => <ProductSkeleton key={index} />)}
    </div>
  );
}

export function CatalogueError({ error, retry }) {
  return (
    <div className="rounded-2xl border border-orange-200 bg-orange-50 p-4 text-sm text-gray-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white" role="alert">
      <p>{error.message}</p>
      <button type="button" className="mt-2 font-semibold underline" onClick={retry}>Try again</button>
    </div>
  );
}
