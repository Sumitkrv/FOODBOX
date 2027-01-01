import { useState } from "react";
import { privateGet } from "@/lib/auth-client";
import { saveFile } from "@/lib/download";

/** Downloads the PDF that the API has for an order now: a payment receipt, or an order summary. */
export default function DocumentButton({ path, orderNumber, document: available, className = "btn-secondary" }) {
  const [state, setState] = useState({});
  async function download() {
    setState({ pending: true });
    try {
      saveFile(await privateGet(path, { download: true }), `FOODBOX-${available.kind.replaceAll("_", "-")}-${orderNumber}.pdf`);
      setState({ message: "Download started." });
    } catch (error) {
      setState({ error: error.message });
    }
  }
  return (
    <div className="space-y-1">
      <button type="button" className={`${className} disabled:opacity-50`} disabled={state.pending} onClick={download}>
        {state.pending ? "Preparing PDF…" : `Download ${available.label.toLowerCase()} (PDF)`}
      </button>
      {state.error && <p role="alert" className="text-sm text-red-600 dark:text-red-300">{state.error}</p>}
      {state.message && <p role="status" className="text-sm">{state.message}</p>}
    </div>
  );
}
