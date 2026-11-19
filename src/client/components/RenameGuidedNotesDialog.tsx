import { useEffect, useState, type FormEvent } from "react";

interface RenameGuidedNotesDialogProps {
  open: boolean;
  currentName: string;
  busy: boolean;
  message?: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}

export default function RenameGuidedNotesDialog({ open, currentName, busy, message, onSubmit, onCancel }: RenameGuidedNotesDialogProps) {
  const [name, setName] = useState(currentName);
  useEffect(() => { if (open) setName(currentName); }, [open, currentName]);
  if (!open) return null;
  const submit = (event: FormEvent) => { event.preventDefault(); onSubmit(name); };
  return (
    <div className="fixed inset-0 z-20 grid place-items-center bg-[#17251f]/45 p-4" role="presentation">
      <section role="dialog" aria-modal="true" aria-labelledby="rename-guided-notes-title" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
        <h2 id="rename-guided-notes-title" className="text-xl font-bold">重新命名 Guided Notes</h2>
        <form onSubmit={submit} className="mt-5 space-y-4">
          <label className="block text-sm font-semibold">新名稱
            <input autoFocus value={name} maxLength={200} disabled={busy} onChange={(event) => setName(event.currentTarget.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#d7dfd6] px-4 py-3 outline-none focus:border-[#62816c]" />
          </label>
          <p className="text-xs text-[#758078]">名稱需為 1–100 個字元，不可換行。</p>
          {message ? <p role="alert" className="text-sm text-[#8c452b]">{message}</p> : null}
          <div className="flex justify-end gap-3">
            <button type="button" disabled={busy} onClick={onCancel} className="min-h-10 rounded-lg border px-4 text-sm font-semibold">取消</button>
            <button type="submit" disabled={busy || !name.trim()} className="min-h-10 rounded-lg bg-[#244c3c] px-4 text-sm font-bold text-white disabled:opacity-50">儲存名稱</button>
          </div>
        </form>
      </section>
    </div>
  );
}
