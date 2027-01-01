import { useLayoutEffect, useRef } from "react";

/**
 * A native modal dialog. The browser keeps focus inside, closes it on Escape, and gives focus back.
 * It lives only while it is open, so render it conditionally.
 */
export default function Dialog({ label, onClose, className = "", children }) {
  const dialog = useRef(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    node.showModal();
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      node.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog} aria-label={label} className={`backdrop:bg-black/50 ${className}`}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClose={() => { if (dialog.current && !dialog.current.open) onClose(); }}
      onClick={(event) => { if (event.target === dialog.current) onClose(); }}
    >
      {children}
    </dialog>
  );
}
