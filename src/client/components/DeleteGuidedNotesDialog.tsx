import type { GuidedNotesCurrentDto } from "../../shared/guided-notes-contracts.js";

interface DeleteGuidedNotesDialogProps {
  note: GuidedNotesCurrentDto;
  busy: boolean;
  message?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function DeleteGuidedNotesDialog({ note, busy, message, onConfirm, onCancel }: DeleteGuidedNotesDialogProps) {
  return (
    <div className="fixed inset-0 z-20 grid place-items-center bg-[#17251f]/45 p-4" role="presentation">
      <section role="dialog" aria-modal="true" aria-labelledby="delete-guided-notes-title" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
        <h2 id="delete-guided-notes-title" className="text-xl font-bold">刪除整份 Guided Notes？</h2>
        <p className="mt-4 break-words text-sm leading-6 text-[#56685d]">將刪除「{note.name}」及其 {note.questionCount} 道題目。此操作不會修改原始 Google Sheets。</p>
        {message ? <p role="alert" className="mt-3 text-sm text-[#8c452b]">{message}</p> : null}
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" disabled={busy} onClick={onCancel} className="min-h-10 rounded-lg border px-4 text-sm font-semibold">取消</button>
          <button type="button" disabled={busy} onClick={onConfirm} className="min-h-10 rounded-lg bg-[#9b4c35] px-4 text-sm font-bold text-white disabled:opacity-50">確認刪除整份</button>
        </div>
      </section>
    </div>
  );
}
