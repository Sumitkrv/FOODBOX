import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Plus, Trash2 } from "lucide-react";
import { privateGet } from "@/lib/auth-client";
import { priceText } from "@/lib/catalogue";
import { closingText, dayText } from "@/lib/delivery-labels";
import {
  adminArchiveWeeklyMenu, adminCreateWeeklyMenu, adminGetWeeklyMenu, adminListWeeklyMenus, adminPublishWeeklyMenu, adminUpdateWeeklyMenu,
} from "@/lib/subscription-api";
import { istMoment, menuStatuses, subscriptionLabel, subscriptionTone, toIstInputs } from "@/lib/subscription-labels";

const card = "rounded-2xl border border-slate-800 bg-slate-900 p-5";
const inputClass = "w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100";
const btn = "min-h-10 rounded-xl px-4 text-sm font-semibold transition disabled:opacity-45";

function blankDraft() {
  return {
    title: "",
    description: "",
    startDate: "",
    endDate: "",
    deadlineDate: "",
    deadlineTime: "18:00",
    zones: [],
    plans: [],
    entries: [],
  };
}

function toDraft(menu) {
  const deadline = toIstInputs(menu.selectionDeadline);
  return {
    title: menu.title,
    description: menu.description ?? "",
    startDate: menu.startDate,
    endDate: menu.endDate,
    deadlineDate: deadline.date,
    deadlineTime: deadline.time,
    zones: menu.zones ?? [],
    plans: menu.plans ?? [],
    entries: (menu.entries ?? []).map((entry) => ({
      productId: entry.productId,
      skus: entry.skus ?? [],
      premiumRupees: String((entry.premiumMinor ?? 0) / 100),
      maxPerBox: String(entry.maxPerBox ?? 0),
      available: entry.available !== false,
    })),
  };
}

export default function AdminWeeklyMenusPage() {
  const client = useQueryClient();
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [version, setVersion] = useState(0);
  const [draft, setDraft] = useState(blankDraft);
  const [publishAtDate, setPublishAtDate] = useState("");
  const [publishAtTime, setPublishAtTime] = useState("09:00");
  const [pickProduct, setPickProduct] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const listQuery = useQuery({
    queryKey: ["admin", "weekly-menus", statusFilter],
    queryFn: ({ signal }) => adminListWeeklyMenus({ status: statusFilter || undefined, page: 1, limit: 50 }, signal),
  });
  const productsQuery = useQuery({
    queryKey: ["admin", "products-published"],
    queryFn: ({ signal }) => privateGet("/admin/products?status=published&limit=100", { signal }),
  });
  const zonesQuery = useQuery({
    queryKey: ["admin", "zones-list"],
    queryFn: ({ signal }) => privateGet("/admin/delivery-zones?limit=100", { signal }),
  });

  const menus = listQuery.data?.data ?? [];
  const products = productsQuery.data ?? [];
  const productById = new Map(products.map((p) => [p.id, p]));
  const zones = zonesQuery.data ?? [];

  async function openMenu(id) {
    setError("");
    setMessage("");
    const menu = await adminGetWeeklyMenu(id);
    setSelectedId(menu.id);
    setVersion(menu.version);
    setDraft(toDraft(menu));
  }

  function startNew() {
    setSelectedId("new");
    setVersion(0);
    setDraft(blankDraft());
    setError("");
    setMessage("");
  }

  function addEntry() {
    if (!pickProduct || draft.entries.some((e) => e.productId === pickProduct)) return;
    setDraft((prev) => ({
      ...prev,
      entries: [...prev.entries, { productId: pickProduct, skus: [], premiumRupees: "0", maxPerBox: "0", available: true }],
    }));
    setPickProduct("");
  }

  function payloadFromDraft() {
    return {
      title: draft.title.trim(),
      description: draft.description.trim(),
      startDate: draft.startDate,
      endDate: draft.endDate,
      selectionDeadline: istMoment(draft.deadlineDate || draft.startDate, draft.deadlineTime || "18:00"),
      zones: draft.zones,
      plans: draft.plans,
      entries: draft.entries.map((entry) => ({
        productId: entry.productId,
        skus: entry.skus,
        premiumMinor: Math.max(0, Math.round((Number(entry.premiumRupees) || 0) * 100)),
        maxPerBox: Math.max(0, Number.parseInt(entry.maxPerBox, 10) || 0),
        available: Boolean(entry.available),
      })),
    };
  }

  async function handleSave(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const payload = payloadFromDraft();
      const saved = selectedId === "new"
        ? await adminCreateWeeklyMenu(payload)
        : await adminUpdateWeeklyMenu(selectedId, { version, ...payload });
      setSelectedId(saved.id);
      setVersion(saved.version);
      setDraft(toDraft(saved));
      setMessage(selectedId === "new" ? "Draft menu created." : "Menu draft saved.");
      await client.invalidateQueries({ queryKey: ["admin", "weekly-menus"] });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish() {
    if (!selectedId || selectedId === "new") return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const publishAt = publishAtDate ? istMoment(publishAtDate, publishAtTime || "09:00") : undefined;
      const saved = await adminPublishWeeklyMenu(selectedId, { version, ...(publishAt && { publishAt }) });
      setVersion(saved.version);
      setDraft(toDraft(saved));
      setMessage(`Published version v${saved.publishedVersion} (${saved.status}).`);
      await client.invalidateQueries({ queryKey: ["admin", "weekly-menus"] });
    } catch (err) {
      const detail = err.details?.map((d) => d.message).join(" ");
      setError(detail ? `${err.message} ${detail}` : err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleArchive() {
    if (!selectedId || selectedId === "new") return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const saved = await adminArchiveWeeklyMenu(selectedId, version);
      setVersion(saved.version);
      setMessage("Menu archived.");
      await client.invalidateQueries({ queryKey: ["admin", "weekly-menus"] });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const currentMenu = menus.find((m) => m.id === selectedId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold">
            <CalendarDays className="h-6 w-6 text-brand-orange" aria-hidden="true" />
            Weekly Menus
          </h1>
          <p className="mt-1 text-sm text-slate-400">Create rotating draft menus, assign published meals and surcharges, schedule or publish immutable versions.</p>
        </div>
        <button type="button" onClick={startNew} className={`${btn} inline-flex items-center gap-2 bg-brand-orange text-slate-950`}>
          <Plus className="h-4 w-4" aria-hidden="true" /> New weekly menu
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter menus by status" className={`${inputClass} w-auto`}>
          <option value="">Active & draft menus</option>
          {menuStatuses.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_1.4fr]">
        <section className={`${card} space-y-3`}>
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-400">Menus</h2>
          {listQuery.isPending && <p role="status" className="text-sm text-slate-400">Loading menus…</p>}
          {listQuery.error && <p role="alert" className="text-sm text-red-400">{listQuery.error.message}</p>}
          {!listQuery.isPending && menus.length === 0 && <p className="text-sm text-slate-400">No weekly menus found.</p>}
          <ul className="space-y-2">
            {menus.map((menu) => (
              <li key={menu.id}>
                <button
                  type="button"
                  onClick={() => openMenu(menu.id)}
                  className={`w-full rounded-xl border p-3 text-left transition ${selectedId === menu.id ? "border-brand-orange bg-slate-800" : "border-slate-800 hover:border-slate-600"}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-bold text-white">{menu.title}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${subscriptionTone(menu.status)}`}>
                      {subscriptionLabel(menuStatuses, menu.status)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    {dayText(menu.startDate)} – {dayText(menu.endDate)} · {menu.entries.length} meals · v{menu.publishedVersion}
                    {menu.unpublishedChanges && " (unpublished changes)"}
                  </p>
                  <p className="text-[11px] text-slate-500">Deadline: {closingText(menu.selectionDeadline)} IST</p>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className={card}>
          {!selectedId ? (
            <p className="text-sm text-slate-400">Select a menu to edit or click "New weekly menu".</p>
          ) : (
            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold">{selectedId === "new" ? "New draft menu" : `Edit: ${draft.title}`}</h2>
                {currentMenu && <span className="text-xs text-slate-400">Code: {currentMenu.code} · Published v{currentMenu.publishedVersion}</span>}
              </div>

              {error && <p role="alert" className="rounded-xl bg-red-950/60 p-3 text-sm text-red-200">{error}</p>}
              {message && <p role="status" className="rounded-xl bg-emerald-950/60 p-3 text-sm text-emerald-200">{message}</p>}

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm">
                  <span className="mb-1 block text-slate-300">Title</span>
                  <input required value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={inputClass} />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-slate-300">Delivery start (IST)</span>
                  <input required type="date" value={draft.startDate} onChange={(e) => setDraft({ ...draft, startDate: e.target.value })} className={inputClass} />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-slate-300">Delivery end (IST)</span>
                  <input required type="date" value={draft.endDate} onChange={(e) => setDraft({ ...draft, endDate: e.target.value })} className={inputClass} />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-sm">
                    <span className="mb-1 block text-slate-300">Deadline date</span>
                    <input required type="date" value={draft.deadlineDate} onChange={(e) => setDraft({ ...draft, deadlineDate: e.target.value })} className={inputClass} />
                  </label>
                  <label className="text-sm">
                    <span className="mb-1 block text-slate-300">Deadline (IST)</span>
                    <input required type="time" value={draft.deadlineTime} onChange={(e) => setDraft({ ...draft, deadlineTime: e.target.value })} className={inputClass} />
                  </label>
                </div>
              </div>

              <label className="block text-sm">
                <span className="mb-1 block text-slate-300">Description</span>
                <textarea rows={2} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className={inputClass} />
              </label>

              {zones.length > 0 && (
                <fieldset className="space-y-2 text-sm">
                  <legend className="text-slate-300">Eligible delivery zones (leave all unchecked for global menu)</legend>
                  <div className="flex flex-wrap gap-2">
                    {zones.map((zone) => {
                      const checked = draft.zones.includes(zone.id);
                      return (
                        <label key={zone.id} className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs ${checked ? "border-brand-orange bg-brand-orange/20 text-white" : "border-slate-700 text-slate-300"}`}>
                          <input
                            type="checkbox"
                            className="mr-1.5 accent-brand-orange"
                            checked={checked}
                            onChange={(e) => setDraft((prev) => ({
                              ...prev,
                              zones: e.target.checked ? [...prev.zones, zone.id] : prev.zones.filter((id) => id !== zone.id),
                            }))}
                          />
                          {zone.name}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              <div className="space-y-3 border-t border-slate-800 pt-4">
                <h3 className="text-sm font-bold text-slate-200">Meals on this menu</h3>
                <div className="flex flex-wrap gap-2">
                  <select value={pickProduct} onChange={(e) => setPickProduct(e.target.value)} aria-label="Choose product to add" className={`${inputClass} flex-1`}>
                    <option value="">Select a published meal kit…</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <button type="button" onClick={addEntry} className={`${btn} bg-slate-800 text-white hover:bg-slate-700`}>Add meal</button>
                </div>

                {draft.entries.length === 0 ? (
                  <p className="text-xs text-slate-500">No meals added yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {draft.entries.map((entry, idx) => (
                      <li key={entry.productId} className="grid items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs sm:grid-cols-[1.5fr_1fr_0.8fr_auto_auto]">
                        <span className="font-semibold text-slate-100">{productById.get(entry.productId)?.name ?? entry.productId}</span>
                        <label className="flex items-center gap-1">
                          <span className="text-slate-400">+₹</span>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={entry.premiumRupees}
                            onChange={(e) => setDraft((prev) => ({
                              ...prev,
                              entries: prev.entries.map((item, i) => i === idx ? { ...item, premiumRupees: e.target.value } : item),
                            }))}
                            aria-label="Premium surcharge in rupees"
                            className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1"
                          />
                        </label>
                        <label className="flex items-center gap-1">
                          <span className="text-slate-400">Max</span>
                          <input
                            type="number"
                            min="0"
                            max="21"
                            value={entry.maxPerBox}
                            onChange={(e) => setDraft((prev) => ({
                              ...prev,
                              entries: prev.entries.map((item, i) => i === idx ? { ...item, maxPerBox: e.target.value } : item),
                            }))}
                            aria-label="Maximum per box"
                            className="w-16 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1"
                          />
                        </label>
                        <label className="flex items-center gap-1 text-slate-300">
                          <input
                            type="checkbox"
                            checked={entry.available}
                            onChange={(e) => setDraft((prev) => ({
                              ...prev,
                              entries: prev.entries.map((item, i) => i === idx ? { ...item, available: e.target.checked } : item),
                            }))}
                          />
                          Avail
                        </label>
                        <button
                          type="button"
                          onClick={() => setDraft((prev) => ({ ...prev, entries: prev.entries.filter((_, i) => i !== idx) }))}
                          aria-label="Remove meal"
                          className="rounded-lg p-1.5 text-red-400 hover:bg-red-950/50"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {draft.entries.length > 0 && (
                  <p className="text-[11px] text-slate-500">
                    Surcharges are stored as exact integer paise (e.g. {priceText(Math.round((Number(draft.entries[0]?.premiumRupees) || 0) * 100))}).
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
                <button type="submit" disabled={busy} className={`${btn} bg-brand-orange text-slate-950`}>
                  {busy ? "Saving…" : "Save draft"}
                </button>

                {selectedId !== "new" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input type="date" value={publishAtDate} onChange={(e) => setPublishAtDate(e.target.value)} aria-label="Optional scheduled publish date" className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs" />
                    <input type="time" value={publishAtTime} onChange={(e) => setPublishAtTime(e.target.value)} aria-label="Optional scheduled publish time" className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs" />
                    <button type="button" disabled={busy} onClick={handlePublish} className={`${btn} bg-emerald-500 text-slate-950`}>
                      {publishAtDate ? "Schedule publish" : "Publish version"}
                    </button>
                    <button type="button" disabled={busy} onClick={handleArchive} className={`${btn} border border-red-700 text-red-300 hover:bg-red-950/40`}>
                      Archive
                    </button>
                  </div>
                )}
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
