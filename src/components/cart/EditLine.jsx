import { X } from "lucide-react";
import PurchasePanel from "@/components/product/PurchasePanel";
import { usePurchase } from "@/components/product/use-purchase";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import Dialog from "@/components/ui/Dialog";
import { useCart } from "@/context/CartContext";
import { useCatalogue } from "@/lib/catalogue";

function Editor({ kit, line, onDone }) {
  const { changeItem } = useCart();
  const extras = [...line.addOns, ...line.missingAddOns];
  const purchase = usePurchase(kit, {
    label: "Save changes",
    initial: { variantId: line.sku, quantity: Math.min(line.quantity, 25), extras: Object.fromEntries(extras.map(({ code, name, quantity }) => [code, { name: name ?? code.replaceAll("-", " "), quantity }])) },
    async submit(choice) {
      await changeItem(line.id, choice);
      onDone();
    },
  });
  return <PurchasePanel kit={kit} purchase={purchase} />;
}

/** The same choices as on the product page, for a line that is already in the cart. */
export default function EditLine({ line, onClose }) {
  const { data, error, pending, reload } = useCatalogue(`/products/${encodeURIComponent(line.kit.slug)}`, { live: true });
  return (
    <Dialog label={`Change ${line.kit.name}`} onClose={onClose} className="m-auto max-h-[92dvh] w-[min(38rem,96vw)] overflow-y-auto rounded-3xl bg-canvas p-4 text-gray-900 shadow-2xl sm:p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-xl font-extrabold">Change {line.kit.name}</h2>
        <button type="button" aria-label="Close" onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-full bg-white"><X className="h-5 w-5" aria-hidden="true" /></button>
      </div>
      {pending && <p role="status">Loading the meal…</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {data && <Editor kit={data} line={line} onDone={onClose} />}
    </Dialog>
  );
}
