import type { GuidedNotesImportPreviewDto } from "../../shared/guided-notes-contracts.js";

interface ImportGuidedNotesPreviewProps {
  preview: GuidedNotesImportPreviewDto;
  name: string;
  busy: boolean;
  message?: string;
  onNameChange: (name: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ImportGuidedNotesPreview({ preview, name, busy, message, onNameChange, onConfirm, onCancel }: ImportGuidedNotesPreviewProps) {
  return (
    <section aria-labelledby="import-preview-title" className="space-y-5">
      <div className="rounded-2xl bg-[#f2f6f0] p-4 sm:p-5">
        <h2 id="import-preview-title" className="text-lg font-bold text-[#244c3c]">驗證完成，請確認匯入</h2>
        <p className="mt-3 break-words text-sm leading-6 text-[#506459]">來源文件：{preview.sourceTitle}</p>
        <p className="mt-1 text-sm text-[#506459]">共 {preview.questionCount} 題</p>
      </div>
      <div>
        <label htmlFor="guided-notes-name" className="mb-2 block text-sm font-bold text-[#31473c]">學習單名稱</label>
        <input id="guided-notes-name" value={name} maxLength={200} disabled={busy} onChange={(event) => onNameChange(event.currentTarget.value)} className="min-h-12 w-full rounded-xl border border-[#d7dfd6] px-4 py-3 text-sm outline-none focus:border-[#62816c] focus:ring-2 focus:ring-[#dce9dc]" />
        <p className="mt-2 text-xs text-[#758078]">名稱長度為 1–100 個字元。</p>
      </div>
      {message ? <p role="alert" className="rounded-xl bg-[#fff2ec] px-4 py-3 text-sm text-[#8c452b]">{message}</p> : null}
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={onConfirm} disabled={busy || !name.trim()} className="min-h-11 rounded-xl bg-[#244c3c] px-5 py-3 text-sm font-bold text-white hover:bg-[#1b3e30] disabled:opacity-50">{busy ? "正在儲存…" : "確認匯入"}</button>
        <button type="button" onClick={onCancel} disabled={busy} className="min-h-11 rounded-xl border border-[#cdd8cd] px-5 py-3 text-sm font-bold text-[#456351] hover:bg-[#f5f7f3] disabled:opacity-50">取消</button>
      </div>
    </section>
  );
}
