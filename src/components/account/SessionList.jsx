import { useState } from "react";
import { Laptop, Smartphone } from "lucide-react";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { useAuth } from "@/context/auth-context";
import { authClient } from "@/lib/auth-client";
import { useCatalogue } from "@/lib/catalogue";
import { orderTime } from "@/lib/orders";

const isPhone = (system) => ["Android", "iPhone", "iPad"].includes(system);
const deviceName = ({ browser, system }) => [browser, system].filter(Boolean).join(" on ") || "Unknown device";

export default function SessionList() {
  const { restore } = useAuth();
  const { data, error, pending, reload } = useCatalogue("/auth/sessions", { privateAccess: true, live: true });
  const [ending, setEnding] = useState(null);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");

  async function end(session) {
    setEnding(session.id);
    setFailure("");
    setNotice("");
    try {
      const { message } = await authClient.revokeSession(session.id);
      if (session.current) return void restore();
      setNotice(message);
      reload();
    } catch (problem) {
      setFailure(problem.message);
      if (problem.status === 404) reload();
    } finally {
      setEnding(null);
    }
  }

  return (
    <>
      {pending && !data && <p role="status" className="text-sm">Loading your devices…</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {data && (
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {data.map((session) => {
            const Icon = isPhone(session.system) ? Smartphone : Laptop;
            return (
              <li key={session.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <Icon className="h-5 w-5 shrink-0 text-gray-500" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{deviceName(session)}{session.current && <span className="ml-2 whitespace-nowrap rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-900">This device</span>}</p>
                  <p className="text-xs text-gray-600 dark:text-gray-300">Last active {orderTime(session.lastUsedAt)} · Signed in {orderTime(session.createdAt)}</p>
                </div>
                <button
                  type="button" onClick={() => end(session)} disabled={ending !== null} aria-label={`Sign out ${deviceName(session)}${session.current ? " (this device)" : ""}`}
                  className="btn-secondary px-4 py-2 text-xs disabled:opacity-60"
                >
                  {ending === session.id ? "Signing out…" : "Sign out"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {failure && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{failure}</p>}
      {notice && <p role="status" className="mt-2 text-sm text-emerald-800 dark:text-emerald-300">{notice}</p>}
    </>
  );
}
