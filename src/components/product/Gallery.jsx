import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Package, X, ZoomIn } from "lucide-react";
import Dialog from "@/components/ui/Dialog";

const round = "flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-gray-900 shadow-sm hover:bg-white";

/** Pictures with thumbnails, arrow keys, swiping, and a large view. */
export default function Gallery({ photos, name }) {
  const [index, setIndex] = useState(0);
  const [large, setLarge] = useState(false);
  const touch = useRef(null);
  const current = Math.min(index, photos.length - 1);
  const photo = photos[current];
  const several = photos.length > 1;
  const move = (step) => setIndex((current + step + photos.length) % photos.length);
  const keys = (event) => {
    if (!several || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    move(event.key === "ArrowRight" ? 1 : -1);
  };
  const swipe = {
    onTouchStart: (event) => { touch.current = event.touches[0].clientX; },
    onTouchEnd: (event) => {
      const distance = event.changedTouches[0].clientX - touch.current;
      if (several && Math.abs(distance) > 45) move(distance < 0 ? 1 : -1);
    },
  };

  if (!photo) {
    return (
      <div className="flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-[1.8rem] border border-gray-200 bg-white text-sm text-gray-600 sm:aspect-square">
        <Package className="h-10 w-10 text-gray-400" aria-hidden="true" /> No picture yet
      </div>
    );
  }
  const arrows = several && (
    <>
      <button type="button" aria-label="Previous picture" onClick={() => move(-1)} className={`${round} absolute left-3 top-1/2 -translate-y-1/2`}><ChevronLeft className="h-5 w-5" aria-hidden="true" /></button>
      <button type="button" aria-label="Next picture" onClick={() => move(1)} className={`${round} absolute right-3 top-1/2 -translate-y-1/2`}><ChevronRight className="h-5 w-5" aria-hidden="true" /></button>
    </>
  );
  return (
    <section aria-label={`Pictures of ${name}`} onKeyDown={keys}>
      <div {...swipe} className="relative aspect-[4/3] overflow-hidden rounded-[1.8rem] border border-gray-200/80 bg-white shadow-[0_12px_45px_rgba(0,0,0,0.06)] sm:aspect-square">
        <img key={photo.url} src={photo.url} alt={photo.alt || name} fetchPriority="high" className="h-full w-full object-cover" />
        <button type="button" aria-label="Show the picture larger" onClick={() => setLarge(true)} className={`${round} absolute right-3 top-3`}><ZoomIn className="h-5 w-5" aria-hidden="true" /></button>
        {arrows}
      </div>
      {several && (
        <ul className="mt-3 flex gap-2 overflow-x-auto p-1 scrollbar-hide">
          {photos.map((entry, position) => (
            <li key={entry.url}>
              <button type="button" aria-label={`Picture ${position + 1} of ${photos.length}`} aria-current={position === current} onClick={() => setIndex(position)}
                className={`block h-16 w-16 overflow-hidden rounded-xl ring-offset-2 ${position === current ? "ring-2 ring-gray-900" : "opacity-75 hover:opacity-100"}`}>
                <img src={entry.url} alt="" loading="lazy" className="h-full w-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {large && (
        <Dialog label={`Pictures of ${name}`} onClose={() => setLarge(false)} className="m-auto max-h-none max-w-none bg-transparent p-0">
          <div {...swipe} onKeyDown={keys} className="relative">
            <img src={photo.url} alt={photo.alt || name} className="max-h-[88dvh] w-auto max-w-[94vw] rounded-2xl object-contain" />
            <button type="button" aria-label="Close" onClick={() => setLarge(false)} className={`${round} absolute right-3 top-3`}><X className="h-5 w-5" aria-hidden="true" /></button>
            {arrows}
            <p aria-live="polite" className="mt-2 text-center text-sm text-white">{photo.alt}{several && ` (${current + 1} of ${photos.length})`}</p>
          </div>
        </Dialog>
      )}
    </section>
  );
}
