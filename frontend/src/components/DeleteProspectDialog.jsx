import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Button, Spinner } from "./ui";

// Confirmation for permanently deleting one saved prospect. Mounted only while a prospect is targeted.
// The API cascades the delete to the prospect's saved website audits and, through them, its outreach drafts.
export default function DeleteProspectDialog({ prospect, onClose, onDeleted }) {
  const ref = useRef(null);
  const cancelRef = useRef(null);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    cancelRef.current?.focus(); // safest default: Cancel
  }, []);

  const close = () => {
    if (!inFlight.current) onClose();
  };

  async function confirm() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await api.deleteProspect(prospect.id);
      inFlight.current = false;
      onDeleted(prospect);
    } catch (err) {
      inFlight.current = false;
      setBusy(false);
      setError(err.message || "Couldn't delete this prospect.");
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="delete-prospect-title"
      aria-describedby="delete-prospect-desc"
      onCancel={(e) => {
        e.preventDefault(); // Escape: never close mid-delete
        close();
      }}
      onClose={close}
      onClick={(e) => e.target === ref.current && close()}
      className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-2xl border border-line-strong bg-panel p-0 text-ink backdrop:bg-black/70"
    >
      <div className="space-y-4 p-6">
        <h2 id="delete-prospect-title" className="text-2xl font-bold tracking-tight">
          Delete {prospect.name}?
        </h2>
        <p id="delete-prospect-desc" className="text-[15px] text-soft">
          This permanently deletes <strong className="text-ink">{prospect.name}</strong> along with its saved website audits and outreach drafts. This can’t be undone.
        </p>

        <div role="alert" className="min-h-5 text-sm text-rose">
          {error ? `${error} Your prospect was not deleted — try again.` : ""}
        </div>

        <div className="flex flex-wrap justify-end gap-3">
          <Button ref={cancelRef} onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" onClick={confirm} disabled={busy} aria-disabled={busy}>
            {busy ? <Spinner /> : null} {busy ? "Deleting…" : error ? "Try again" : "Delete prospect"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
