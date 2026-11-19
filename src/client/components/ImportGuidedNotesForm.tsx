import { useState, type FormEvent } from "react";
import type { GuidedNotesFormatError } from "../../shared/guided-notes-contracts.js";

interface ImportGuidedNotesFormProps {
  busy: boolean;
  errors?: GuidedNotesFormatError[];
  message?: string;
  onValidate: (url: string) => void;
}

export default function ImportGuidedNotesForm({ busy, errors = [], message, onValidate }: ImportGuidedNotesFormProps) {
  const [url, setUrl] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onValidate(url);
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label htmlFor="guided-notes-url" className="mb-2 block text-sm font-bold text-[#31473c]">Google Sheets 分享連結</label>
        <input
          id="guided-notes-url"
          type="url"
          inputMode="url"
          autoComplete="url"
          value={url}
          onChange={(event) => setUrl(event.currentTarget.value)}
          placeholder="https://docs.google.com/spreadsheets/d/..."
          disabled={busy}
          required
          className="min-h-12 w-full rounded-xl border border-[#d7dfd6] bg-white px-4 py-3 text-sm outline-none transition focus:border-[#62816c] focus:ring-2 focus:ring-[#dce9dc] disabled:bg-[#f5f6f3]"
        />
      </div>
      <p className="text-sm leading-6 text-[#6c796f]">文件需允許知道連結的人檢視。系統會搜尋所有工作表中的題目與填答區標記。</p>
      {message ? <p role="alert" className="rounded-xl bg-[#fff2ec] px-4 py-3 text-sm text-[#8c452b]">{message}</p> : null}
      {errors.length > 0 ? (
        <div aria-label="格式錯誤清單" className="max-h-52 overflow-y-auto overscroll-contain rounded-xl border border-[#efcbbd] bg-[#fffaf7] p-3" tabIndex={0}>
          <ul className="space-y-3">
            {errors.map((error, index) => (
              <li key={`${error.worksheetTitle}-${error.cellAddress}-${index}`} className="text-sm leading-6 text-[#633f32]">
                <strong>{error.worksheetTitle} · {error.cellAddress}</strong>{error.questionNumber ? ` · 題號 ${error.questionNumber}` : ""}：{error.reason}
                <span className="block text-[#7b6257]">{error.correctionHint}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <button type="submit" disabled={busy || !url.trim()} className="min-h-11 rounded-xl bg-[#244c3c] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#1b3e30] disabled:cursor-not-allowed disabled:opacity-50">
        {busy ? "正在驗證…" : "驗證學習單"}
      </button>
    </form>
  );
}
