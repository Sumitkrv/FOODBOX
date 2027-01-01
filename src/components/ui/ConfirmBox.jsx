import Dialog from "./Dialog";

/** Asks before something that cannot be taken back. */
export default function ConfirmBox({ title, confirm, cancel = "Keep it", onConfirm, onCancel, children }) {
  return (
    <Dialog label={title} onClose={onCancel} className="m-auto w-[min(26rem,92vw)] rounded-3xl bg-white p-6 text-gray-900 shadow-2xl dark:bg-gray-900 dark:text-white">
      <h2 className="text-lg font-extrabold">{title}</h2>
      <div className="my-3 text-sm">{children}</div>
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" className="btn-secondary" onClick={onCancel}>{cancel}</button>
        <button type="button" className="btn-primary" onClick={onConfirm}>{confirm}</button>
      </div>
    </Dialog>
  );
}
