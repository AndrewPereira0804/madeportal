import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button, Textarea } from "../ui";

export default function FinanceReasonDialog({ title, description, context, confirmLabel, onCancel, onConfirm }: {
  title: string; description: string; confirmLabel: string; onCancel: () => void; onConfirm: (reason: string) => Promise<void>;
  context?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="expense-decision-dialog finance-confirmation-dialog" aria-labelledby="finance-reason-title"
    onCancel={event => { event.preventDefault(); if (!saving) onCancel(); }}>
    <form className="p-3" onSubmit={async event => {
      event.preventDefault();
      if (saving || !reason.trim()) return;
      setSaving(true); setError(null);
      try { await onConfirm(reason.trim()); }
      catch (e) { setError(e instanceof Error ? e.message : "Could not save this action."); setSaving(false); }
    }}>
      <h2 id="finance-reason-title">{title}</h2>{context}<p>{description}</p>
      {error && <p className="alert alert-danger" role="alert">{error}</p>}
      <Textarea label="Reason" required maxLength={2000} value={reason} disabled={saving} onChange={event => setReason(event.target.value)} />
      <div className="d-flex gap-2 mt-3 finance-confirmation-actions">
        <Button type="button" variant="outline-secondary" disabled={saving} onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="danger" loading={saving} disabled={saving || !reason.trim()}>{confirmLabel}</Button>
      </div>
    </form>
  </dialog>;
}
