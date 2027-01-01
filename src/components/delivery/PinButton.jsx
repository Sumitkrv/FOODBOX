import { useState } from "react";
import { MapPin, X } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import { useDeliveryPin } from "@/lib/delivery-pin";
import PinCheck from "./PinCheck";

/** The delivery check in the page header. */
export default function PinButton() {
  const pin = useDeliveryPin();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={pin ? `Delivery PIN code ${pin}. Change it` : "Check delivery to your PIN code"}
        className="inline-flex min-h-10 items-center gap-1 rounded-xl px-2 text-sm font-semibold text-gray-800 hover:bg-gray-100/80 on-dark:text-white on-dark:hover:bg-white/10">
        <MapPin className="h-[18px] w-[18px]" aria-hidden="true" /><span className={pin ? "" : "hidden sm:inline"}>{pin || "PIN code"}</span>
      </button>
      {open && (
        <Dialog label="Delivery check" onClose={() => setOpen(false)} className="m-auto w-[min(26rem,92vw)] rounded-3xl bg-white p-6 text-gray-900 shadow-2xl dark:bg-gray-900 dark:text-white">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold">Do we deliver to you?</h2>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800"><X className="h-5 w-5" aria-hidden="true" /></button>
          </div>
          <PinCheck autoFocus />
          <p className="mt-3 text-xs text-gray-600 dark:text-gray-400">Only the PIN code is kept, in this browser. The address of your order decides at the checkout.</p>
        </Dialog>
      )}
    </>
  );
}
