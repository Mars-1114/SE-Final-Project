import { useMemo, useState } from "react";
import type { GuidedNotesCurrentDto } from "../../shared/guided-notes-contracts.js";

interface DeleteQuestionsDialogProps {
  note: GuidedNotesCurrentDto;
  busy: boolean;
  message?: string;
  onConfirm: (questionNumbers: string[]) => void;
  onCancel: () => void;
}

export default function DeleteQuestionsDialog({ note, busy, message, onConfirm, onCancel }: DeleteQuestionsDialogProps) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const numbers = useMemo(() => note.questions.map((question) => question.number), [note.questions]);
  const toggle = (number: string) => setSelected((previous) => {
    const next = new Set(previous);
    next.has(number) ? next.delete(number) : next.add(number);
    return next;
  });
  const wouldDeleteAll = selected.size >= note.questionCount;
  return (
    <div className="fixed inset-0 z-20 grid place-items-center bg-[#17251f]/45 p-4" role="presentation">
      <section role="dialog" aria-modal="true" aria-labelledby="delete-questions-title" className="flex max-h-[min(88dvh,44rem)] w-full max-w-lg flex-col rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
        <h2 id="delete-questions-title" className="text-xl font-bold">刪除選取題目</h2>
        <p className="mt-2 text-sm text-[#65736b]">{note.name} · 選取 {selected.size} 題</p>
        <div aria-label="題目選擇清單" className="my-4 min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-xl border border-[#e3e8e0] p-2" tabIndex={0}>
          <ul className="space-y-1">
            {note.questions.map((question) => (
              <li key={question.number}>
                <label className="flex cursor-pointer gap-3 rounded-lg px-3 py-2.5 hover:bg-[#f4f7f2]">
                  <input type="checkbox" checked={selected.has(question.number)} onChange={() => toggle(question.number)} disabled={busy} className="mt-1 accent-[#315c4b]" />
                  <span className="min-w-0 text-sm"><strong className="mr-2">第 {question.number} 題</strong><span className="break-words">{question.text}</span></span>
                </label>
              </li>
            ))}
          </ul>
        </div>
        {wouldDeleteAll ? <p role="status" className="mb-3 rounded-lg bg-[#fff3eb] px-3 py-2 text-sm text-[#8c452b]">至少需保留一道題目；如要清空，請刪除整份 Guided Notes。</p> : null}
        {message ? <p role="alert" className="mb-3 text-sm text-[#8c452b]">{message}</p> : null}
        <div className="flex justify-end gap-3">
          <button type="button" disabled={busy} onClick={onCancel} className="min-h-10 rounded-lg border px-4 text-sm font-semibold">取消</button>
          <button type="button" disabled={busy || selected.size === 0 || wouldDeleteAll} onClick={() => onConfirm(numbers.filter((number) => selected.has(number)))} className="min-h-10 rounded-lg bg-[#9b4c35] px-4 text-sm font-bold text-white disabled:opacity-50">確認刪除 {selected.size} 題</button>
        </div>
      </section>
    </div>
  );
}
