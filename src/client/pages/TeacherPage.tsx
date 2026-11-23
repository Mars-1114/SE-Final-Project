import { useCallback, useEffect, useRef, useState } from "react";
import type { SafeIdentity } from "../../shared/auth-contracts.js";
import type { GuidedNotesCurrentStateDto, GuidedNotesFormatError, GuidedNotesImportPreviewDto } from "../../shared/guided-notes-contracts.js";
import { GuidedNotesApiError, guidedNotesApi } from "../api/guided-notes-api.js";
import GuidedNotesCurrentPanel from "../components/GuidedNotesCurrentPanel.js";
import ImportGuidedNotesForm from "../components/ImportGuidedNotesForm.js";
import ImportGuidedNotesPreview from "../components/ImportGuidedNotesPreview.js";
import TeacherBuzzerActivity from "../components/TeacherBuzzerActivity.js";
import type { BuzzerActivityView } from "../api/buzzer-activity-api.js";
import { logout } from "../api/auth-api.js";

interface TeacherPageProps {
  identity: SafeIdentity;
  pageId: string;
  activityView?: BuzzerActivityView | null;
  activityRecovering?: boolean;
  activityMessage?: string | null;
  onActivityRefresh?: () => void;
  onLogout?: () => void;
}

const SEQUENCE_PREFIX = "guided-notes-open-sequence:";
let fallbackSequence = 0;

export default function TeacherPage({ identity, pageId, activityView = null, activityRecovering = false, activityMessage = null, onActivityRefresh = () => undefined, onLogout = () => undefined }: TeacherPageProps) {
  const [state, setState] = useState<GuidedNotesCurrentStateDto | null>(null);
  const [flowId, setFlowId] = useState<string | null>(null);
  const [preview, setPreview] = useState<GuidedNotesImportPreviewDto | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  const [managementMessage, setManagementMessage] = useState("");
  const [formatErrors, setFormatErrors] = useState<GuidedNotesFormatError[]>([]);
  const [success, setSuccess] = useState("");
  const flowRef = useRef<string | null>(null);
  const mounted = useRef(false);
  const lifecycleGeneration = useRef(0);
  const validationGeneration = useRef(0);
  const sequenceRef = useRef(0);
  const [flowInitializationFailed, setFlowInitializationFailed] = useState(false);

  const signOut = async () => {
    setBusy(true);
    try {
      await logout(pageId);
      onLogout();
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "登出失敗，請稍後重試。");
    } finally { setBusy(false); }
  };

  const reloadCurrent = useCallback(async () => {
    const next = await guidedNotesApi.current(pageId);
    setState(next);
    setLoadError("");
    return next;
  }, [pageId]);

  const initializeFlow = useCallback(async (generation: number, sequence: number) => {
    try {
      const created = await guidedNotesApi.initializeFlow(pageId, sequence);
      if (!mounted.current || generation !== lifecycleGeneration.current) {
        void guidedNotesApi.disposeFlow(pageId, created.flowId).catch(() => undefined);
        return;
      }
      flowRef.current = created.flowId;
      setFlowId(created.flowId);
      setFlowInitializationFailed(false);
      setMessage("");
    } catch (cause) {
      if (generation === lifecycleGeneration.current) {
        setMessage(getErrorMessage(cause));
        setFlowInitializationFailed(true);
      }
    }
  }, [pageId]);

  useEffect(() => {
    mounted.current = true;
    const generation = ++lifecycleGeneration.current;
    setLoading(true);
    setMessage("");
    setLoadError("");
    setFlowInitializationFailed(false);
    const oldFlow = flowRef.current;
    flowRef.current = null;
    setFlowId(null);
    setPreview(null);
    setNameDraft("");
    setFormatErrors([]);
    if (oldFlow) void guidedNotesApi.disposeFlow(pageId, oldFlow).catch(() => undefined);
    const sequence = nextOpenSequence(pageId);
    sequenceRef.current = sequence;
    void reloadCurrent().catch((cause: unknown) => {
      if (generation === lifecycleGeneration.current) setLoadError(getErrorMessage(cause));
    }).finally(() => {
      if (generation === lifecycleGeneration.current) setLoading(false);
    });
    void initializeFlow(generation, sequence);
    return () => {
      mounted.current = false;
      lifecycleGeneration.current += 1;
      validationGeneration.current += 1;
      const activeFlow = flowRef.current;
      flowRef.current = null;
      if (activeFlow) void guidedNotesApi.disposeFlow(pageId, activeFlow).catch(() => undefined);
    };
  }, [initializeFlow, pageId, reloadCurrent]);

  const validate = useCallback(async (url: string) => {
    if (!flowId || !state) return;
    const generation = ++validationGeneration.current;
    setBusy(true);
    setMessage("");
    setSuccess("");
    setFormatErrors([]);
    setPreview(null);
    setNameDraft("");
    try {
      const result = await guidedNotesApi.validateImport(pageId, {
        googleSheetsUrl: url,
        flowId,
        expectedRevision: state.revision,
      });
      if (generation !== validationGeneration.current || flowRef.current !== flowId) return;
      setPreview(result);
      setNameDraft(result.sourceTitle);
    } catch (cause) {
      if (generation !== validationGeneration.current) return;
      if (cause instanceof GuidedNotesApiError && cause.code === "STALE_CURRENT_NOTE") {
        await reloadCurrent().catch(() => undefined);
        setMessage("目前教材已更新，已重新載入；請再次驗證來源。");
      } else {
        setMessage(getErrorMessage(cause));
        if (cause instanceof GuidedNotesApiError && cause.errors) setFormatErrors(cause.errors);
      }
    } finally {
      if (generation === validationGeneration.current) setBusy(false);
    }
  }, [flowId, pageId, reloadCurrent, state]);

  const cancelPreview = useCallback(async () => {
    const oldFlow = flowRef.current;
    flowRef.current = null;
    setFlowId(null);
    setPreview(null);
    setNameDraft("");
    setFormatErrors([]);
    setMessage("");
    if (oldFlow) await guidedNotesApi.disposeFlow(pageId, oldFlow).catch(() => undefined);
    const generation = ++lifecycleGeneration.current;
    const sequence = nextOpenSequence(pageId);
    sequenceRef.current = sequence;
    await initializeFlow(generation, sequence);
  }, [initializeFlow, pageId]);

  const retryFlowInitialization = useCallback(() => {
    if (sequenceRef.current > 0) void initializeFlow(lifecycleGeneration.current, sequenceRef.current);
  }, [initializeFlow]);

  const confirmImport = useCallback(async () => {
    if (!preview || !state) return;
    setBusy(true);
    setMessage("");
    try {
      const saved = await guidedNotesApi.confirmImport(pageId, preview.previewId, nameDraft);
      setState(saved);
      onActivityRefresh();
      setPreview(null);
      setNameDraft("");
      setFormatErrors([]);
      setSuccess(`已匯入「${saved.currentNote?.name ?? ""}」，共 ${saved.currentNote?.questionCount ?? 0} 題。`);
    } catch (cause) {
      setMessage(getErrorMessage(cause));
      if (cause instanceof GuidedNotesApiError && cause.code === "STALE_CURRENT_NOTE") {
        await reloadCurrent().catch(() => undefined);
        setPreview(null);
        setNameDraft("");
      }
    } finally { setBusy(false); }
  }, [nameDraft, onActivityRefresh, pageId, preview, reloadCurrent, state]);

  const mutate = useCallback(async (operation: () => Promise<GuidedNotesCurrentStateDto>) => {
    setBusy(true);
    setManagementMessage("");
    setSuccess("");
    try {
      const updated = await operation();
      setState(updated);
      return true;
    } catch (cause) {
      setManagementMessage(getErrorMessage(cause));
      if (cause instanceof GuidedNotesApiError && cause.code === "STALE_CURRENT_NOTE") await reloadCurrent().catch(() => undefined);
      return false;
    } finally { setBusy(false); }
  }, [reloadCurrent]);

  const rename = (noteId: string, revision: string, name: string) => mutate(() => guidedNotesApi.rename(pageId, { expectedNoteId: noteId, expectedRevision: revision, name }));
  const deleteQuestions = (noteId: string, revision: string, questionNumbers: string[]) => mutate(() => guidedNotesApi.deleteQuestions(pageId, { expectedNoteId: noteId, expectedRevision: revision, questionNumbers }));
  const deleteCurrent = (noteId: string, revision: string) => mutate(() => guidedNotesApi.deleteCurrent(pageId, { expectedNoteId: noteId, expectedRevision: revision }));

  return (
    <section className="flex h-full min-h-0 flex-col gap-4 rounded-[28px] border border-[#e3e8e0] bg-white p-4 shadow-[0_18px_55px_rgba(39,59,48,0.08)] sm:gap-5 sm:p-6">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#edf0eb] pb-4">
        <div>
          <p className="text-xs font-bold tracking-[0.16em] text-[#6b806f]">教師工作區</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#20312e]">Guided Notes 學習單</h1>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-[#edf4ed] px-3 py-2 text-xs font-bold text-[#44624e]">老師 {identity.name}</span>
          <button type="button" disabled={busy} onClick={() => void signOut()} className="min-h-10 rounded-lg border border-[#cdd8cd] px-3 text-xs font-semibold text-[#456351] disabled:opacity-50">登出</button>
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(10rem,0.7fr)_minmax(14rem,1fr)_minmax(20rem,1.4fr)] gap-3 xl:grid-cols-[minmax(14rem,0.78fr)_minmax(16rem,1fr)_minmax(22rem,1.55fr)] xl:grid-rows-1 xl:gap-4">
        <section aria-labelledby="import-guided-notes-title" className="min-h-0 overflow-y-auto overscroll-auto rounded-2xl bg-[#fbfcfa] p-4 sm:p-5" tabIndex={0}>
          <h2 id="import-guided-notes-title" className="mb-4 text-lg font-bold text-[#315c4b]">{state?.currentNote ? "匯入或重新匯入" : "匯入學習單"}</h2>
          {loadError ? <p role="alert" className="mb-4 rounded-xl bg-[#fff2ec] px-4 py-3 text-sm text-[#8c452b]">{loadError}</p> : null}
          {preview ? (
            <ImportGuidedNotesPreview preview={preview} name={nameDraft} busy={busy} message={message} onNameChange={setNameDraft} onConfirm={() => void confirmImport()} onCancel={() => void cancelPreview()} />
          ) : (
            <>
              <ImportGuidedNotesForm busy={busy || loading || !flowId || !state} message={message} errors={formatErrors} onValidate={(url) => void validate(url)} />
              {!flowId || loading ? <p role="status" className="mt-3 text-xs text-[#758078]">正在準備匯入流程…</p> : null}
              {flowInitializationFailed ? <button type="button" onClick={retryFlowInitialization} className="mt-3 min-h-10 rounded-lg border border-[#cdd8cd] px-4 text-sm font-semibold text-[#456351]">重試準備匯入</button> : null}
            </>
          )}
          {success ? <p role="status" className="mt-4 rounded-xl bg-[#edf4ed] px-4 py-3 text-sm font-semibold text-[#315c4b]">{success}</p> : null}
        </section>
        <div className="flex min-h-0">
          {state ? (
            <GuidedNotesCurrentPanel
              key={state.revision}
              state={state}
              busy={busy}
              message={managementMessage}
              onRename={(id, revision, name) => { void rename(id, revision, name); }}
              onDeleteQuestions={(id, revision, numbers) => { void deleteQuestions(id, revision, numbers); }}
              onDeleteCurrent={(id, revision) => { void deleteCurrent(id, revision); }}
            />
          ) : <p role="status" className="min-h-0 flex-1 overflow-y-auto rounded-2xl bg-[#f7f8f5] p-5 text-sm text-[#65736b]">{loading ? "正在載入目前教材…" : "目前教材尚未載入。"}</p>}
        </div>
        <div className="flex min-h-0">
          <TeacherBuzzerActivity
            activity={activityView?.role === "teacher" ? activityView.activity : null}
            pageId={pageId}
            recovering={activityRecovering}
            refreshMessage={activityMessage}
            onRefresh={onActivityRefresh}
          />
        </div>
      </div>
    </section>
  );
}

function nextOpenSequence(pageId: string): number {
  const key = `${SEQUENCE_PREFIX}${pageId}`;
  try {
    const previous = Number.parseInt(sessionStorage.getItem(key) ?? "0", 10);
    const next = Number.isSafeInteger(previous) && previous > 0 ? previous + 1 : 1;
    if (!Number.isSafeInteger(next)) throw new Error("sequence overflow");
    sessionStorage.setItem(key, String(next));
    fallbackSequence = next;
    return next;
  } catch {
    fallbackSequence += 1;
    return fallbackSequence;
  }
}

function getErrorMessage(error: unknown): string {
  if (error instanceof GuidedNotesApiError) return error.message;
  return "服務暫時無法使用，請稍後重試。";
}
