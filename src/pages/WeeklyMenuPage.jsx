import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, Box, CalendarDays, ChefHat, Clock, MapPin, UtensilsCrossed } from "lucide-react";
import PageHero from "@/components/ui/PageHero";
import { allergens as allergenLabels, cuisines, dietaryTags, diets, difficulties, labelOf, priceText } from "@/lib/catalogue";
import { closingText, dayText } from "@/lib/delivery-labels";
import { useDeliveryPin } from "@/lib/delivery-pin";
import { fetchMenuWeek, fetchMenuWeeks } from "@/lib/subscription-api";
import { subscriptionTone } from "@/lib/subscription-labels";

const panel = "rounded-3xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-gray-900 sm:p-6";
const pill = (active) => `min-h-10 rounded-full border px-4 py-1.5 text-sm font-semibold transition ${active
  ? "border-brand-orange bg-brand-orange text-gray-950"
  : "border-gray-200 bg-white text-gray-700 hover:border-brand-orange/60 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"}`;

function AvailabilityPill({ state }) {
  if (state === "AVAILABLE") return <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200">Available</span>;
  if (state === "UNKNOWN") return <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-950 dark:bg-amber-950/70 dark:text-amber-200">Not confirmed</span>;
  return <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-bold text-red-900 dark:bg-red-950/70 dark:text-red-200">Unavailable</span>;
}

function MealCard({ meal, menuId }) {
  const nutrition = meal.nutritionPerServing;
  const knownEnergy = nutrition?.energyKcal;
  const knownProtein = nutrition?.proteinG;
  const allergenText = meal.allergens?.reviewed
    ? (meal.allergens.codes?.length ? meal.allergens.codes.map((code) => labelOf(allergenLabels, code)).join(", ") : "None listed (reviewed)")
    : "Not confirmed";

  return (
    <article className="flex flex-col overflow-hidden rounded-3xl border border-gray-200 bg-white shadow-sm transition hover:shadow-md dark:border-gray-800 dark:bg-gray-900">
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-gray-100 dark:bg-gray-800">
        {meal.image ? (
          <img src={meal.image} alt={meal.imageAlt || meal.name} loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-gray-400">
            <UtensilsCrossed className="h-10 w-10" aria-hidden="true" />
          </div>
        )}
        <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
          <AvailabilityPill state={meal.availability} />
          {meal.premiumMinor > 0 && (
            <span className="rounded-full bg-gray-950/85 px-2.5 py-0.5 text-xs font-bold text-amber-300">
              +{priceText(meal.premiumMinor)} premium
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col p-5">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-gray-600 dark:text-gray-300">
          <span className="rounded-md bg-gray-100 px-2 py-0.5 dark:bg-gray-800">{labelOf(diets, meal.dietType)}</span>
          {meal.cuisine && <span>{labelOf(cuisines, meal.cuisine)}</span>}
          {meal.difficulty && (
            <span className="inline-flex items-center gap-1">
              <ChefHat className="h-3.5 w-3.5" aria-hidden="true" />
              {labelOf(difficulties, meal.difficulty)}
            </span>
          )}
          {meal.cookTimeMinutes && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {meal.cookTimeMinutes} min
            </span>
          )}
        </div>

        <h3 className="mt-2.5 text-lg font-extrabold text-gray-900 dark:text-white">
          <Link to={`/product/${meal.slug}`} className="hover:underline">{meal.name}</Link>
        </h3>
        <p className="mt-1 line-clamp-2 text-sm text-gray-600 dark:text-gray-300">{meal.shortDescription}</p>

        {meal.dietaryTags?.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {meal.dietaryTags.map((tag) => (
              <span key={tag} className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
                {labelOf(dietaryTags, tag)}
              </span>
            ))}
          </div>
        )}

        <dl className="mt-4 grid grid-cols-2 gap-2 rounded-2xl bg-gray-50 p-3 text-xs dark:bg-gray-800/70">
          <div>
            <dt className="text-gray-500 dark:text-gray-400">Nutrition / serving</dt>
            <dd className="mt-0.5 font-semibold text-gray-800 dark:text-gray-100">
              {knownEnergy !== undefined || knownProtein !== undefined
                ? [knownEnergy !== undefined && `${knownEnergy} kcal`, knownProtein !== undefined && `${knownProtein} g protein`].filter(Boolean).join(" · ")
                : "Not listed"}
            </dd>
          </div>
          <div>
            <dt className="text-gray-500 dark:text-gray-400">Allergens</dt>
            <dd className="mt-0.5 font-semibold text-gray-800 dark:text-gray-100">{allergenText}</dd>
          </div>
        </dl>

        {meal.variants?.length > 0 && (
          <p className="mt-3 text-xs text-gray-600 dark:text-gray-300">
            Sizes: {meal.variants.map((variant) => `${variant.label} (${variant.servings})`).join(", ")}
          </p>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
          <Link to={`/product/${meal.slug}`} className="btn-secondary flex-1 px-3 py-2 text-center text-sm">
            View recipe
          </Link>
          <Link to={`/build-your-box?menu=${encodeURIComponent(menuId)}`} className="btn-primary flex-1 px-3 py-2 text-center text-sm">
            Add to box
          </Link>
        </div>
      </div>
    </article>
  );
}

export default function WeeklyMenuPage() {
  const [params, setParams] = useSearchParams();
  const savedPin = useDeliveryPin();
  const [pinInput, setPinInput] = useState(savedPin);
  const [activePin, setActivePin] = useState(savedPin);
  const [dietFilter, setDietFilter] = useState("ALL");
  const [cuisineFilter, setCuisineFilter] = useState("ALL");
  const [tagFilter, setTagFilter] = useState("ALL");

  const validPin = /^\d{6}$/.test(activePin) ? activePin : undefined;
  const weeksQuery = useQuery({
    queryKey: ["public", "menu-weeks", validPin ?? "all"],
    queryFn: ({ signal }) => fetchMenuWeeks(validPin, signal),
    staleTime: 30_000,
  });
  const weeks = weeksQuery.data ?? [];
  const selectedId = params.get("week") && weeks.some((w) => w.id === params.get("week"))
    ? params.get("week")
    : weeks[0]?.id;

  const detailQuery = useQuery({
    queryKey: ["public", "menu-week", selectedId],
    queryFn: ({ signal }) => fetchMenuWeek(selectedId, signal),
    enabled: Boolean(selectedId),
    staleTime: 30_000,
  });

  const detail = detailQuery.data;
  const cuisineOptions = useMemo(() => [...new Set((detail?.items ?? []).map((item) => item.cuisine).filter(Boolean))], [detail]);
  const tagOptions = useMemo(() => [...new Set((detail?.items ?? []).flatMap((item) => item.dietaryTags ?? []))], [detail]);

  const filteredItems = useMemo(() => {
    return (detail?.items ?? []).filter((item) => {
      if (dietFilter !== "ALL" && item.dietType !== dietFilter) return false;
      if (cuisineFilter !== "ALL" && item.cuisine !== cuisineFilter) return false;
      if (tagFilter !== "ALL" && !(item.dietaryTags ?? []).includes(tagFilter)) return false;
      return true;
    });
  }, [detail, dietFilter, cuisineFilter, tagFilter]);

  function applyPin(event) {
    event.preventDefault();
    const cleaned = pinInput.trim();
    if (!cleaned) {
      setActivePin("");
      return;
    }
    if (/^\d{6}$/.test(cleaned)) setActivePin(cleaned);
  }

  return (
    <div className="min-h-screen bg-brand-cream pb-20 text-gray-900 dark:bg-gray-950 dark:text-gray-100">
      <PageHero
        title="Weekly Menu"
        subtitle="Rotating chef-curated meal kits published for upcoming delivery weeks. Choose meals before each week's deadline."
        breadcrumbs={[{ label: "Weekly Menu" }]}
      />

      <div className="mx-auto max-w-7xl space-y-8 px-4 py-10 lg:px-8">
        {/* PIN filter + CTA */}
        <section className={`${panel} flex flex-wrap items-end justify-between gap-4`}>
          <form onSubmit={applyPin} className="flex flex-wrap items-end gap-3" aria-label="Filter menus by PIN code">
            <div>
              <label htmlFor="weekly-menu-pin" className="mb-1 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-gray-600 dark:text-gray-300">
                <MapPin className="h-3.5 w-3.5 text-brand-orange" aria-hidden="true" />
                Delivery PIN code
              </label>
              <input
                id="weekly-menu-pin"
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="e.g. 400001"
                value={pinInput}
                onChange={(event) => setPinInput(event.target.value.replace(/\D/g, ""))}
                className="min-h-11 w-40 rounded-xl border border-gray-300 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-800"
              />
            </div>
            <button type="submit" className="btn-secondary min-h-11 px-4 text-sm">Check area menus</button>
            {activePin && (
              <button type="button" onClick={() => { setPinInput(""); setActivePin(""); }} className="min-h-11 text-sm font-semibold underline">
                Clear PIN
              </button>
            )}
          </form>

          <Link to={selectedId ? `/build-your-box?menu=${encodeURIComponent(selectedId)}` : "/build-your-box"} className="btn-primary inline-flex min-h-11 items-center gap-2 px-5 text-sm">
            <Box className="h-4 w-4" aria-hidden="true" />
            Build Your Own Box
          </Link>
        </section>

        {/* States for weeks list */}
        {weeksQuery.isPending && <p role="status" className="text-sm font-medium">Loading published weekly menus…</p>}
        {weeksQuery.error && (
          <div role="alert" className={`${panel} flex items-start gap-3 text-red-700 dark:text-red-300`}>
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-bold">Weekly menus could not be loaded.</p>
              <p className="text-sm">{weeksQuery.error.message}</p>
            </div>
          </div>
        )}
        {!weeksQuery.isPending && !weeksQuery.error && weeks.length === 0 && (
          <div className={`${panel} space-y-3 text-center`}>
            <CalendarDays className="mx-auto h-10 w-10 text-gray-400" aria-hidden="true" />
            <h2 className="text-xl font-extrabold">No published weekly menus right now</h2>
            <p className="mx-auto max-w-md text-sm text-gray-600 dark:text-gray-300">
              Upcoming weeks will appear here once published{validPin ? ` for PIN code ${validPin}` : ""}. You can still browse all regular meal kits.
            </p>
            <Link to="/meal-kits" className="btn-primary inline-flex px-5 py-2.5 text-sm">Browse all meal kits</Link>
          </div>
        )}

        {/* Week navigation */}
        {weeks.length > 0 && (
          <>
            <nav aria-label="Upcoming weekly menus" className="flex flex-wrap gap-3">
              {weeks.map((week) => {
                const active = week.id === selectedId;
                return (
                  <button
                    key={week.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setParams({ week: week.id })}
                    className={`rounded-2xl border px-4 py-3 text-left transition ${active
                      ? "border-brand-orange bg-brand-orange/10 text-gray-950 dark:bg-brand-orange/20 dark:text-white"
                      : "border-gray-200 bg-white hover:border-brand-orange/50 dark:border-gray-800 dark:bg-gray-900"}`}
                  >
                    <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      <span>{week.current ? "This week" : "Upcoming"}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] ${subscriptionTone(week.status)}`}>
                        {week.status === "PUBLISHED" ? "Open" : "Closed"}
                      </span>
                    </p>
                    <p className="mt-1 text-sm font-extrabold">{week.title}</p>
                    <p className="text-xs text-gray-600 dark:text-gray-300">{dayText(week.startDate)} – {dayText(week.endDate)}</p>
                  </button>
                );
              })}
            </nav>

            {detailQuery.isPending && <p role="status" className="text-sm font-medium">Loading recipes for this week…</p>}
            {detailQuery.error && (
              <p role="alert" className={`${panel} text-sm text-red-700 dark:text-red-300`}>
                {detailQuery.error.message}
              </p>
            )}

            {detail && (
              <section className="space-y-6" aria-label={detail.title}>
                <div className={`${panel} flex flex-wrap items-start justify-between gap-4`}>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-2xl font-extrabold">{detail.title}</h2>
                      <span className={`rounded-full px-3 py-1 text-xs font-bold ${subscriptionTone(detail.status)}`}>
                        {detail.status === "PUBLISHED" ? "Open for selection" : "Selection closed"}
                      </span>
                      {detail.areaSpecific && <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-bold text-sky-900 dark:bg-sky-950/60 dark:text-sky-200">Area-specific menu</span>}
                    </div>
                    {detail.description && <p className="max-w-2xl text-sm text-gray-600 dark:text-gray-300">{detail.description}</p>}
                    <p className="text-sm text-gray-700 dark:text-gray-200">
                      Delivery dates: <strong>{dayText(detail.startDate)} to {dayText(detail.endDate)}</strong> · Selection deadline: <strong>{closingText(detail.selectionDeadline)} IST</strong>
                    </p>
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Menu v{detail.version} · {detail.items.length} {detail.items.length === 1 ? "recipe" : "recipes"}
                  </p>
                </div>

                {/* Filters */}
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by diet">
                    <button type="button" className={pill(dietFilter === "ALL")} onClick={() => setDietFilter("ALL")}>All diets</button>
                    {[...new Set(detail.items.map((item) => item.dietType))].map((diet) => (
                      <button key={diet} type="button" className={pill(dietFilter === diet)} onClick={() => setDietFilter(diet)}>
                        {labelOf(diets, diet)}
                      </button>
                    ))}
                  </div>
                  {cuisineOptions.length > 0 && (
                    <label className="text-sm font-semibold">
                      <span className="sr-only">Cuisine</span>
                      <select
                        value={cuisineFilter}
                        onChange={(event) => setCuisineFilter(event.target.value)}
                        className="min-h-10 rounded-full border border-gray-200 bg-white px-4 text-sm dark:border-gray-700 dark:bg-gray-900"
                      >
                        <option value="ALL">All cuisines</option>
                        {cuisineOptions.map((code) => <option key={code} value={code}>{labelOf(cuisines, code)}</option>)}
                      </select>
                    </label>
                  )}
                  {tagOptions.length > 0 && (
                    <label className="text-sm font-semibold">
                      <span className="sr-only">Dietary preference</span>
                      <select
                        value={tagFilter}
                        onChange={(event) => setTagFilter(event.target.value)}
                        className="min-h-10 rounded-full border border-gray-200 bg-white px-4 text-sm dark:border-gray-700 dark:bg-gray-900"
                      >
                        <option value="ALL">All dietary tags</option>
                        {tagOptions.map((code) => <option key={code} value={code}>{labelOf(dietaryTags, code)}</option>)}
                      </select>
                    </label>
                  )}
                </div>

                {filteredItems.length === 0 ? (
                  <p className={`${panel} text-sm text-gray-600 dark:text-gray-300`}>
                    No recipes on this week's menu match your current filters.
                  </p>
                ) : (
                  <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredItems.map((meal) => <MealCard key={meal.productId} meal={meal} menuId={detail.id} />)}
                  </div>
                )}

                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Nutrition and allergen notes come directly from confirmed recipe records. Values marked "Not listed" or "Not confirmed" are incomplete and should not be treated as zero or allergen-free.
                </p>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
