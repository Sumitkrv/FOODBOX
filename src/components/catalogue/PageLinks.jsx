import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { pagesToShow } from "@/lib/catalogue-filters";

const cell = "flex h-11 min-w-11 items-center justify-center rounded-xl px-3 text-sm font-semibold";

export default function PageLinks({ page, totalPages, to }) {
  if (totalPages <= 1) return null;
  const step = (target, label, icon) => target >= 1 && target <= totalPages
    ? <Link to={to(target)} aria-label={label} className={`${cell} border border-gray-300 bg-white text-gray-900 hover:border-gray-900`}>{icon}</Link>
    : <span aria-hidden="true" className={`${cell} text-gray-400`}>{icon}</span>;
  return (
    <nav aria-label="Pages" className="mt-10 flex flex-wrap items-center justify-center gap-2">
      {step(page - 1, "Previous page", <ChevronLeft className="h-4 w-4" aria-hidden="true" />)}
      {pagesToShow(page, totalPages).map((entry, index) => entry === null
        ? <span key={`gap-${index}`} aria-hidden="true" className="px-1 text-gray-600">…</span>
        : (
          <Link key={entry} to={to(entry)} aria-label={`Page ${entry}`} aria-current={entry === page ? "page" : undefined}
            className={`${cell} ${entry === page ? "bg-gray-900 text-white" : "border border-gray-300 bg-white text-gray-900 hover:border-gray-900"}`}>{entry}</Link>
        ))}
      {step(page + 1, "Next page", <ChevronRight className="h-4 w-4" aria-hidden="true" />)}
    </nav>
  );
}
