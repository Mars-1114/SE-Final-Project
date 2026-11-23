import { useState } from "react";
import type { GuidedNotesCurrentStateDto } from "../../shared/guided-notes-contracts.js";
import DeleteGuidedNotesDialog from "./DeleteGuidedNotesDialog.js";
import DeleteQuestionsDialog from "./DeleteQuestionsDialog.js";
import RenameGuidedNotesDialog from "./RenameGuidedNotesDialog.js";

interface GuidedNotesCurrentPanelProps {
  state: GuidedNotesCurrentStateDto;
  busy: boolean;
  message?: string;
  onRename: (noteId: string, revision: string, name: string) => void;
  onDeleteQuestions: (noteId: string, revision: string, questionNumbers: string[]) => void;
  onDeleteCurrent: (noteId: string, revision: string) => void;
}

export default function GuidedNotesCurrentPanel({ state, busy, message, onRename, onDeleteQuestions, onDeleteCurrent }: GuidedNotesCurrentPanelProps) {
  const [dialog, setDialog] = useState<"rename" | "questions" | "all" | null>(null);
  const [target, setTarget] = useState<GuidedNotesCurrentStateDto | null>(null);
  const note = state.currentNote;
  const open = (kind: NonNullable<typeof dialog>) => { setTarget(state); setDialog(kind); };
  const close = () => { if (!busy) { setDialog(null); setTarget(null); } };

  if (!note) {
    return (
      <section aria-labelledby="current-guided-notes-title" className="rounded-2xl border border-dashed border-[#cbd8cc] bg-[#f8faf6] p-5 sm:p-6">
        <h2 id="current-guided-notes-title" className="text-lg font-bold text-[#315c4b]">目前沒有 Guided Notes</h2>
        <p className="mt-2 text-sm leading-6 text-[#65736b]">匯入一份 Google Sheets 學習單後，題目會顯示在這裡。</p>
        {message ? <p role="alert" className="mt-3 text-sm text-[#8c452b]">{message}</p> : null}
      </section>
    );
  }

  const captured = target?.currentNote;
  const capturedRevision = target?.revision ?? "";
  return (
    <>
      <section aria-labelledby="current-guided-notes-title" className="flex min-h-0 flex-1 flex-col rounded-2xl border border-[#e3e8e0] bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-bold tracking-[0.12em] text-[#738477]">目前教材</p>
            <h2 id="current-guided-notes-title" className="mt-1 break-words text-xl font-bold text-[#20312e]">{note.name}</h2>
            <p className="mt-1 text-sm text-[#65736b]">{note.questionCount} 題 · 來源：{note.sourceTitle}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => open("rename")} className="min-h-10 rounded-lg border border-[#cdd8cd] px-3 text-sm font-semibold text-[#456351] hover:bg-[#f5f7f3]">重新命名</button>
            <button type="button" disabled={busy} onClick={() => open("questions")} className="min-h-10 rounded-lg border border-[#cdd8cd] px-3 text-sm font-semibold text-[#456351] hover:bg-[#f5f7f3]">刪除題目</button>
            <button type="button" disabled={busy} onClick={() => open("all")} className="min-h-10 rounded-lg border border-[#e8c8bc] px-3 text-sm font-semibold text-[#9b4c35] hover:bg-[#fff6f1]">刪除整份</button>
          </div>
        </div>
        {message ? <p role="alert" className="mt-3 rounded-lg bg-[#fff2ec] px-3 py-2 text-sm text-[#8c452b]">{message}</p> : null}
      <div aria-label="題目清單" className="mt-4 min-h-0 flex-1 overflow-y-auto overscroll-auto rounded-xl border border-[#edf0eb] p-2" tabIndex={0}>
          <ol className="space-y-2">
            {note.questions.map((question) => (
              <li key={question.number} className="rounded-lg bg-[#f8faf6] px-3 py-3 text-sm leading-6">
                <strong className="mr-2 text-[#315c4b]">第 {question.number} 題</strong>
                {question.groupNumber ? <span className="mr-2 rounded-full bg-[#e8f0e8] px-2 py-0.5 text-xs font-semibold text-[#315c4b]">題組 {question.groupNumber}</span> : null}
                <span className="break-words">{question.text}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>
      {dialog === "rename" && captured ? <RenameGuidedNotesDialog open currentName={captured.name} busy={busy} message={message} onCancel={close} onSubmit={(name) => onRename(captured.id, capturedRevision, name)} /> : null}
      {dialog === "questions" && captured ? <DeleteQuestionsDialog note={captured} busy={busy} message={message} onCancel={close} onConfirm={(numbers) => onDeleteQuestions(captured.id, capturedRevision, numbers)} /> : null}
      {dialog === "all" && captured ? <DeleteGuidedNotesDialog note={captured} busy={busy} message={message} onCancel={close} onConfirm={() => onDeleteCurrent(captured.id, capturedRevision)} /> : null}
    </>
  );
}
