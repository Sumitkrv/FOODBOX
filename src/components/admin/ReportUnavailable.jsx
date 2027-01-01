import { Info } from "lucide-react";

/** Shown wherever an admin report has no authoritative data source yet. */
export default function ReportUnavailable({ children }) {
  return (
    <p role="status" className="flex items-start gap-2 text-sm text-slate-300">
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
