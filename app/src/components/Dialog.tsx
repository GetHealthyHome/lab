import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ErrorBanner } from "./Banner";

/** A side panel holding one form. `onSave` may throw; the message shows and the form stays open. */
export default function Dialog({ title, save = "Save", danger, onSave, onClose, children }: {
  title: string; save?: string; danger?: boolean; onSave: () => Promise<void>; onClose: () => void; children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("input:not([disabled]), select, textarea")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSave();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className="overlay">
      <form ref={ref} className="drawer stack" role="dialog" aria-modal="true" aria-label={title} onSubmit={submit}>
        <h2>{title}</h2>
        {children}
        <ErrorBanner error={error} />
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} style={danger ? { background: "var(--bad)", borderColor: "var(--bad)" } : undefined}>{busy ? "Saving…" : save}</button>
        </div>
      </form>
    </div>
  );
}
