import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BuzzerClockDto, TeacherActivityQuestionDto, TeacherActivityRecordDto } from "../../shared/buzzer-activity-contracts.js";
import type { BuzzerResultsExportResponse, BuzzerResultsExportStatusResponse } from "../../shared/buzzer-results-export-contracts.js";
import { BuzzerActivityApiError, buzzerActivityApi } from "../api/buzzer-activity-api.js";
import { authorizeOriginalSheet } from "../buzzer-activity/google-sheets-authorization.js";
import { projectRemainingTime } from "../buzzer-activity/clock-projection.js";

interface TeacherBuzzerActivityProps {
  activity: TeacherActivityRecordDto | null;
  pageId: string;
  recovering: boolean;
  refreshMessage: string | null;
  onRefresh: () => void;
}

interface QuestionSelectionUnit {
  groupNumber: string | null;
  questions: TeacherActivityQuestionDto[];
}

export default function TeacherBuzzerActivity({ activity, pageId, recovering, refreshMessage, onRefresh }: TeacherBuzzerActivityProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [duration, setDuration] = useState("5");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [inspectedQuestionNumber, setInspectedQuestionNumber] = useState<string | null>(null);
  const [exportStatus, setExportStatus] = useState<BuzzerResultsExportStatusResponse | null>(null);
  const [exportStatusMessage, setExportStatusMessage] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMessage, setExportMessage] = useState("");
  const [exportSummary, setExportSummary] = useState<BuzzerResultsExportResponse | null>(null);
  const [exportStatusContextKey, setExportStatusContextKey] = useState<string | null>(null);
  const [exportStatusOwnerKey, setExportStatusOwnerKey] = useState<string | null>(null);
  const [exportStatusMessageContextKey, setExportStatusMessageContextKey] = useState<string | null>(null);
  const statusRequestVersion = useRef(0);
  const exportRequestVersion = useRef(0);
  const pendingExportMessageOwnerKey = useRef<string | null>(null);
  const exportContextKey = JSON.stringify([pageId, activity?.id ?? null, activity?.revision ?? null]);
  const exportActivityKey = JSON.stringify([pageId, activity?.id ?? null]);
  const currentExportStatus = exportStatusOwnerKey === exportActivityKey && exportStatus?.activityId === activity?.id
    ? exportStatus
    : null;
  const currentExportStatusMessage = exportStatusMessageContextKey === exportContextKey ? exportStatusMessage : "";
  const exportStatusFresh = exportStatusContextKey === exportContextKey && currentExportStatus !== null;
  const currentExportContextKey = useRef(exportContextKey);
  currentExportContextKey.current = exportContextKey;
  const refreshStatusRef = useRef<() => Promise<BuzzerResultsExportStatusResponse | null>>(async () => null);
  const questionSelectionUnits = useMemo<QuestionSelectionUnit[]>(() => {
    const units: QuestionSelectionUnit[] = [];
    const groups = new Map<string, QuestionSelectionUnit>();
    for (const question of activity?.questions ?? []) {
      if (question.groupNumber === null) {
        units.push({ groupNumber: null, questions: [question] });
        continue;
      }
      let group = groups.get(question.groupNumber);
      if (!group) {
        group = { groupNumber: question.groupNumber, questions: [] };
        groups.set(question.groupNumber, group);
        units.push(group);
      }
      group.questions.push(question);
    }
    return units;
  }, [activity?.questions]);

  const refreshExportStatus = useCallback(async () => {
    const contextKey = JSON.stringify([pageId, activity?.id ?? null, activity?.revision ?? null]);
    const requestVersion = ++statusRequestVersion.current;
    const isCurrent = () => requestVersion === statusRequestVersion.current && contextKey === currentExportContextKey.current;
    try {
      const status = await buzzerActivityApi.exportStatus(pageId);
      if (!isCurrent()) return null;
      setExportStatus(status);
      setExportStatusOwnerKey(exportActivityKey);
      setExportStatusContextKey(contextKey);
      setExportStatusMessage("");
      setExportStatusMessageContextKey(null);
      if (status.writeSettlement === "settled" && status.activityId === activity?.id && pendingExportMessageOwnerKey.current === exportActivityKey) {
        pendingExportMessageOwnerKey.current = null;
        setExportMessage("");
      }
      return status;
    } catch (cause) {
      if (!isCurrent()) return null;
      setExportStatusMessage(cause instanceof BuzzerActivityApiError ? cause.message : "無法確認原學習單的匯出狀態。");
      setExportStatusMessageContextKey(contextKey);
      return null;
    }
  }, [activity?.id, activity?.revision, exportActivityKey, pageId]);
  refreshStatusRef.current = refreshExportStatus;

  useEffect(() => {
    void refreshExportStatus();
  }, [refreshExportStatus]);

  useEffect(() => {
    exportRequestVersion.current += 1;
    setExportSummary(null);
    setExportMessage("");
    pendingExportMessageOwnerKey.current = null;
  }, [activity?.id, activity?.revision, pageId]);

  useEffect(() => {
    if (currentExportStatus?.writeSettlement !== "pending") return;
    const timer = setInterval(() => void refreshExportStatus(), 3000);
    return () => clearInterval(timer);
  }, [currentExportStatus?.writeSettlement, refreshExportStatus]);

  useEffect(() => {
    if (activity?.phase === "preparing") setSelected([]);
  }, [activity?.id, activity?.phase]);

  useEffect(() => {
    if (activity?.phase !== "rushing") return;
    const timer = setInterval(() => setClockNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [activity?.id, activity?.phase]);

  const currentRoundId = activity?.currentRoundId;
  const onlyCurrentRound = activity?.phase === "rushing" || activity?.phase === "paused";
  const roundQuestions = activity?.rounds.flatMap((round, roundIndex) => {
    if (onlyCurrentRound && round.id !== currentRoundId) return [];
    return round.questionNumbers.map((questionNumber) => ({
      key: round.id + ":" + questionNumber,
      round,
      roundNumber: roundIndex + 1,
      questionNumber,
    }));
  }) ?? [];

  useEffect(() => {
    if (!activity) return;
    const preferred = activity.currentRoundId
      ? roundQuestions.find((entry) => entry.round.id === activity.currentRoundId)?.key
      : null;
    const availableKeys = activity.phase === "preparing"
      ? activity.questions.map((question) => question.questionNumber)
      : roundQuestions.map((entry) => entry.key);
    setInspectedQuestionNumber((current) => current && availableKeys.includes(current)
      ? current
      : preferred ?? availableKeys[0] ?? null);
  }, [activity?.id, activity?.phase, activity?.currentRoundId, activity?.revision]);

  const run = async (operation: () => Promise<unknown>) => {
    setBusy(true);
    setMessage("");
    try {
      await operation();
      onRefresh();
    } catch (cause) {
      if (cause instanceof BuzzerActivityApiError) {
        const detail = cause.results?.map((item) => item.error).filter(Boolean).join("；");
        setMessage(detail || cause.message);
        onRefresh();
      } else setMessage("搶答服務目前無法使用，請稍後重試。");
    } finally { setBusy(false); }
  };

  if (!activity) {
    return (
      <section aria-labelledby="buzzer-teacher-title" className="min-h-0 rounded-2xl border border-dashed border-[#cbd8cc] bg-[#f8faf6] p-4 sm:p-5">
        <h2 id="buzzer-teacher-title" className="text-lg font-bold text-[#315c4b]">搶答活動</h2>
        <p className="mt-2 text-sm leading-6 text-[#65736b]">成功匯入學習單後，活動會進入準備階段。</p>
        {refreshMessage ? <p role="status" className="mt-3 text-sm text-[#65736b]">{refreshMessage}</p> : null}
      </section>
    );
  }

  const currentRound = activity.rounds.find((round) => round.id === activity.currentRoundId) ?? null;
  const durationNumber = Number(duration);
  const canStart = activity.phase === "preparing" && selected.length > 0 && Number.isInteger(durationNumber) && durationNumber >= 1 && durationNumber <= 180;
  const selectedLabel = activity.phase === "rushing" ? "搶答進行中" : activity.phase === "paused" ? "搶答已暫停" : activity.phase === "round-ended" ? "本輪已結束" : activity.phase === "finished" ? "活動已結束" : "準備階段";
  const exportStage = activity.phase === "round-ended" || activity.phase === "finished";
  const exportPending = currentExportStatus?.writeSettlement === "pending";
  const exportActionUnavailable = busy || exportBusy || recovering || !exportStatusFresh || currentExportStatusMessage !== "" ||
    (currentExportStatus?.writeSettlement === "pending" && !currentExportStatus.recoverableOperation);

  const toggleSelectionUnit = (unit: QuestionSelectionUnit) => {
    const numbers = unit.questions.map((question) => question.questionNumber);
    setSelected((current) => {
      const hasWholeUnit = numbers.every((number) => current.includes(number));
      return hasWholeUnit
        ? current.filter((number) => !numbers.includes(number))
        : [...current.filter((number) => !numbers.includes(number)), ...numbers];
    });
  };

  const start = () => {
    if (!canStart) {
      setMessage(selected.length === 0 ? "請至少選擇一道尚未搶答過的題目。" : "搶答時間需為 1 到 180 分鐘的整數。");
      return;
    }
    void run(() => buzzerActivityApi.startRound(pageId, {
      activityId: activity.id,
      expectedPhaseRevision: activity.phaseRevision,
      questionNumbers: selected,
      durationMinutes: durationNumber,
    }));
  };

  const phaseCommand = (action: "pause" | "continue" | "end") => {
    if (!currentRound) return;
    const request = { activityId: activity.id, expectedPhaseRevision: activity.phaseRevision };
    const operation = action === "pause"
      ? () => buzzerActivityApi.pauseRound(pageId, currentRound.id, request)
      : action === "continue"
        ? () => buzzerActivityApi.continueRound(pageId, currentRound.id, request)
        : () => buzzerActivityApi.endRound(pageId, currentRound.id, request);
    void run(operation);
  };

  const returnToPreparation = () => void run(() => buzzerActivityApi.returnToPreparation(pageId, {
    activityId: activity.id,
    expectedPhaseRevision: activity.phaseRevision,
  }));

  const finish = () => void run(() => buzzerActivityApi.finishActivity(pageId, {
    activityId: activity.id,
    expectedPhaseRevision: activity.phaseRevision,
  }));

  const returnAnswer = (roundId: string, questionNumber: string, groupCode: string) => void run(() => buzzerActivityApi.returnAnswer(pageId, {
    activityId: activity.id,
    expectedRevision: activity.revision,
    roundId,
    questionNumber,
    groupCode,
  }));

  const exportResults = async () => {
    if (!activity || exportBusy || recovering || !currentExportStatus || currentExportStatus.activityId !== activity.id ||
      !exportStatusFresh || currentExportStatusMessage !== "") return;
    const exportActivity = activity;
    const requestContextKey = exportContextKey;
    const requestVersion = ++exportRequestVersion.current;
    const isCurrentRequest = () => requestVersion === exportRequestVersion.current && requestContextKey === currentExportContextKey.current;
    const retry = currentExportStatus.writeSettlement === "pending";
    const recovered = retry ? currentExportStatus.recoverableOperation : null;
    if (retry && !recovered) {
      setExportMessage("原學習單仍有未確認的寫入；請先使用原活動確認完成匯出，暫時無法再次寫入。");
      return;
    }
    const operationId = recovered?.operationId ?? crypto.randomUUID();
    const expectedRevision = recovered?.expectedRevision ?? exportActivity.revision;
    setExportBusy(true);
    setExportMessage("");
    setExportSummary(null);
    let writeMayBePending = false;
    const submit = () => buzzerActivityApi.exportResults(pageId, {
      activityId: exportActivity.id,
      expectedRevision,
      operationId,
    });
    const submitWithPendingFallback = () => {
      writeMayBePending = true;
      return submit();
    };
    const savePendingRestriction = (freshContext: string | null) => {
      setExportStatus({
        activityId: exportActivity.id,
        writeSettlement: "pending",
        recoverableOperation: { operationId, expectedRevision },
      });
      setExportStatusOwnerKey(JSON.stringify([pageId, exportActivity.id]));
      setExportStatusContextKey(freshContext);
      pendingExportMessageOwnerKey.current = JSON.stringify([pageId, exportActivity.id]);
    };
    try {
      let result: BuzzerResultsExportResponse;
      try {
        result = await submitWithPendingFallback();
      } catch (cause) {
        if (!(cause instanceof BuzzerActivityApiError) || cause.code !== "GOOGLE_AUTH_REQUIRED") throw cause;
        writeMayBePending = false;
        const authorized = await authorizeOriginalSheet(pageId, exportActivity.id);
        if (!authorized) {
          if (isCurrentRequest()) setExportMessage("已取消 Google 授權，尚未匯出。");
          return;
        }
        result = await submitWithPendingFallback();
      }
      if (!isCurrentRequest()) {
        if (result.writeSettlement === "pending") void refreshStatusRef.current();
        return;
      }
      setExportStatus({
        activityId: result.activityId,
        writeSettlement: result.writeSettlement,
        recoverableOperation: result.writeSettlement === "pending" ? { operationId, expectedRevision } : null,
      });
      setExportStatusOwnerKey(JSON.stringify([pageId, exportActivity.id]));
      setExportStatusContextKey(requestContextKey);
      setExportSummary(result);
      pendingExportMessageOwnerKey.current = result.writeSettlement === "pending" ? JSON.stringify([pageId, exportActivity.id]) : null;
      setExportMessage(result.writeSettlement === "pending"
        ? "已讀回預定結果，但 Google 批次仍未確認結束。系統會持續檢查狀態，期間不會重複寫入。"
        : "匯出完成。");
      await refreshStatusRef.current();
      if (isCurrentRequest()) onRefresh();
    } catch (cause) {
      const error = cause instanceof BuzzerActivityApiError ? cause : null;
      const uncertain = error?.writeSettlement === "pending" ||
        (writeMayBePending && (!error || error.status >= 500));
      if (!isCurrentRequest()) {
        if (uncertain) void refreshStatusRef.current();
        return;
      }
      pendingExportMessageOwnerKey.current = uncertain ? JSON.stringify([pageId, exportActivity.id]) : null;
      if (uncertain) savePendingRestriction(requestContextKey);
      else if (error?.writeSettlement === "settled") {
        setExportStatus({ activityId: exportActivity.id, writeSettlement: "settled", recoverableOperation: null });
        setExportStatusOwnerKey(JSON.stringify([pageId, exportActivity.id]));
        setExportStatusContextKey(requestContextKey);
      }
      setExportMessage(error?.message ?? (cause instanceof Error ? cause.message : "匯出服務目前無法使用，請稍後重試。"));
      await refreshStatusRef.current();
    } finally {
      setExportBusy(false);
    }
  };

  const inspectQuestion = activity?.phase === "preparing"
    ? activity.questions.find((question) => question.questionNumber === inspectedQuestionNumber) ?? activity.questions.find((question) => !question.used) ?? activity.questions[0] ?? null
    : null;
  const inspectedSelectionUnit = questionSelectionUnits.find((unit) =>
    unit.questions.some((question) => question.questionNumber === inspectQuestion?.questionNumber),
  );
  const inspectedRoundQuestion = roundQuestions.find((entry) => entry.key === inspectedQuestionNumber)
    ?? roundQuestions.find((entry) => entry.round.id === activity?.currentRoundId)
    ?? roundQuestions[0]
    ?? null;
  const inspectedQuestionSummary = activity?.summary.questions.find((question) => question.questionNumber === (inspectQuestion?.questionNumber ?? inspectedRoundQuestion?.questionNumber));

  return (
    <section aria-labelledby="buzzer-teacher-title" className="flex min-h-0 flex-1 flex-col rounded-2xl border border-[#e3e8e0] bg-white p-4 sm:p-5">
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-[#edf0eb] pb-3">
        <div>
          <p className="text-xs font-bold tracking-[0.12em] text-[#738477]">搶答活動</p>
          <h2 id="buzzer-teacher-title" className="mt-1 text-lg font-bold text-[#20312e]">{activity.guidedNotesName}</h2>
        </div>
        <span className="rounded-full bg-[#edf4ed] px-3 py-1.5 text-xs font-bold text-[#44624e]">{selectedLabel}</span>
      </header>

      {refreshMessage ? <p role="status" className="mt-3 rounded-lg bg-[#f4f6f2] px-3 py-2 text-sm text-[#52665a]">{refreshMessage}</p> : null}
      {message ? <p role="alert" className="mt-3 rounded-lg bg-[#fff2ec] px-3 py-2 text-sm text-[#8c452b]">{message}</p> : null}

      {exportPending ? <p role="status" className="mt-3 rounded-lg bg-[#fff6e7] px-3 py-2 text-sm text-[#805d23]">{currentExportStatus?.recoverableOperation ? "原活動仍有一筆匯出尚未確認完成；請先檢查匯出狀態，確認前不會再次寫入同一文件。" : "原學習單仍有屬於其他活動或老師的匯出尚未確認；目前活動只能保留文件寫入限制，不能重讀舊操作。"} 在原批次確認結束前，請老師與協作者暫停編輯原 Google Sheets，並暫停退回答案。</p> : null}
      {exportStage ? (
        <section aria-label="匯出搶答結果" className="mt-3 shrink-0 rounded-xl border border-[#dce7dc] bg-[#f8faf6] p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" aria-disabled={exportActionUnavailable} onClick={() => { if (!exportActionUnavailable) void exportResults(); }} className="min-h-11 rounded-lg bg-[#244c3c] px-4 text-sm font-bold text-white aria-disabled:cursor-not-allowed aria-disabled:opacity-50">
              {exportBusy ? "正在匯出…" : currentExportStatus?.writeSettlement === "pending" ? "檢查匯出狀態" : "匯出至原學習單"}
            </button>
            <p className="min-w-0 flex-1 text-sm leading-6 text-[#52665a]">匯出完成前，請暫停編輯原 Google Sheets，並請協作者暫停編輯；也請暫停退回答案。本次會依送出時的有效答案更新原儲存格。</p>
          </div>
          {currentExportStatusMessage ? <p role="status" className="mt-2 text-sm text-[#8c452b]">{currentExportStatusMessage}</p> : null}
          {exportMessage ? <p role="status" className="mt-2 text-sm text-[#315c4b]">{exportMessage}</p> : null}
          {exportSummary ? <p className="mt-2 text-xs font-semibold text-[#65736b]">寫入答案 {exportSummary.writtenResultCount} 題 · 原佔位符 {exportSummary.placeholderCount} 題 · 未變更答案 {exportSummary.unchangedResultCount} 題</p> : null}
        </section>
      ) : null}

      {activity.phase === "preparing" ? (
        <section aria-label="準備階段控制" className="mt-3 shrink-0 rounded-xl bg-[#f8faf6] p-3 sm:p-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm font-semibold text-[#40554a]">
              搶答時間（分鐘）
              <input className="min-h-10 w-36 rounded-lg border border-[#cdd8cd] px-3" type="number" min="1" max="180" step="1" inputMode="numeric" value={duration} disabled={busy} onChange={(event) => setDuration(event.target.value)} />
            </label>
            <button type="button" disabled={!canStart || busy || recovering} onClick={start} className="min-h-10 rounded-lg bg-[#244c3c] px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">開始搶答</button>
            <button type="button" disabled={busy || recovering} onClick={finish} className="min-h-10 rounded-lg border border-[#e8c8bc] px-4 text-sm font-semibold text-[#9b4c35] disabled:opacity-50">結束活動</button>
          </div>
        </section>
      ) : null}
      {activity.phase === "rushing" || activity.phase === "paused" ? (
        <section aria-label="本輪控制" className="mt-3 shrink-0 rounded-xl bg-[#f8faf6] p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-[#738477]">本輪剩餘時間</p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums text-[#244c3c]">{formatDuration(currentRound?.clock, clockNow)}</p>
              {currentRound?.clock?.storageBlocked ? <p role="alert" className="mt-1 text-xs text-[#9b4c35]">計時儲存暫時受阻，搶答操作已暫停。</p> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {activity.phase === "rushing" ? <button type="button" disabled={busy || recovering || currentRound?.clock?.storageBlocked} onClick={() => phaseCommand("pause")} className="min-h-10 rounded-lg border border-[#cdd8cd] px-3 text-sm font-semibold text-[#456351] disabled:opacity-50">暫停</button> : <button type="button" disabled={busy || recovering} onClick={() => phaseCommand("continue")} className="min-h-10 rounded-lg bg-[#315c4b] px-3 text-sm font-semibold text-white disabled:opacity-50">繼續搶答</button>}
              <button type="button" disabled={busy || recovering || currentRound?.clock?.storageBlocked} onClick={() => phaseCommand("end")} className="min-h-10 rounded-lg border border-[#e8c8bc] px-3 text-sm font-semibold text-[#9b4c35] disabled:opacity-50">提前結束本輪</button>
            </div>
          </div>
        </section>
      ) : null}
      {activity.phase === "round-ended" ? <button type="button" disabled={busy || recovering} onClick={returnToPreparation} className="mt-3 min-h-11 shrink-0 rounded-lg bg-[#315c4b] px-4 text-sm font-bold text-white disabled:opacity-50">返回準備階段</button> : null}
      <div className="mt-3 grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(4rem,0.5fr)_minmax(0,0.5fr)] gap-3 lg:grid-cols-[minmax(10rem,0.3fr)_minmax(0,0.7fr)] lg:grid-rows-1">
        <nav className="layout-scroll-region min-h-0 overflow-y-auto overscroll-auto rounded-xl border border-[#edf0eb] bg-[#fbfcfa] p-3" aria-label="題目導覽" role="region" tabIndex={0}>
          <h3 className="mb-2 font-bold text-[#315c4b]">{activity.phase === "preparing" ? "選擇本輪題目" : "題目導覽"}</h3>
          {activity.phase === "preparing" ? (
              questionSelectionUnits.some((unit) => unit.questions.every((question) => !question.used)) ? (
              <fieldset className="space-y-2">
                <legend className="sr-only">選擇尚未搶答過的題目或題組</legend>
                {questionSelectionUnits.map((unit) => {
                  const numbers = unit.questions.map((question) => question.questionNumber);
                  const disabled = unit.questions.some((question) => question.used) || busy;
                  const checked = numbers.every((number) => selected.includes(number));
                  const firstQuestion = unit.questions[0]!;
                  const label = unit.groupNumber === null
                    ? `選擇第 ${firstQuestion.questionNumber} 題`
                    : `選擇題組 ${unit.groupNumber}（${unit.questions.length} 題）`;
                  return (
                  <div key={unit.groupNumber === null ? `question:${firstQuestion.questionNumber}` : `group:${unit.groupNumber}`} className={"flex items-center gap-2 rounded-lg border p-2 text-sm " + (disabled ? "border-[#e5e9e2] text-[#9aa39b]" : "border-[#e3e8e0] bg-white text-[#31443a]")}>
                    <input type="checkbox" aria-label={label} className="h-4 w-4 accent-[#315c4b]" checked={checked} disabled={disabled} onChange={() => { toggleSelectionUnit(unit); setInspectedQuestionNumber(firstQuestion.questionNumber); }} />
                    <button type="button" aria-current={inspectedQuestionNumber === firstQuestion.questionNumber ? "true" : undefined} onClick={() => setInspectedQuestionNumber(firstQuestion.questionNumber)} className="min-h-9 flex-1 rounded px-2 text-left font-semibold hover:bg-[#edf4ed]">
                      {unit.groupNumber === null ? <>第 {firstQuestion.questionNumber} 題</> : <>題組 {unit.groupNumber}（{unit.questions.length} 題）</>}{disabled ? "（已使用）" : ""}
                    </button>
                  </div>
                  );
                })}
              </fieldset>
            ) : <p className="text-sm text-[#65736b]">目前沒有可選題目；仍可結束活動。</p>
          ) : roundQuestions.length > 0 ? roundQuestions.map((entry) => (
            <button key={entry.key} type="button" aria-current={inspectedQuestionNumber === entry.key ? "true" : undefined} onClick={() => setInspectedQuestionNumber(entry.key)} className={"mb-2 block min-h-10 w-full rounded-lg border px-3 py-2 text-left text-sm font-semibold " + (inspectedQuestionNumber === entry.key ? "border-[#9cb79e] bg-[#edf4ed] text-[#244c3c]" : "border-[#e3e8e0] bg-white text-[#40554a]")}>
              第 {entry.roundNumber} 輪 · 第 {entry.questionNumber} 題
            </button>
          )) : <p className="text-sm text-[#65736b]">目前尚無題目明細。</p>}
        </nav>
        <section className="layout-scroll-region min-h-0 overflow-y-auto overscroll-auto rounded-xl border border-[#edf0eb] p-3 sm:p-4" aria-label="題目內容與答案明細" role="region" tabIndex={0}>
          {activity.phase === "preparing" ? (
            inspectQuestion && inspectedSelectionUnit ? <article>
              <h3 className="font-bold text-[#315c4b]">
                {inspectedSelectionUnit.groupNumber === null
                  ? `第 ${inspectQuestion.questionNumber} 題`
                  : `題組 ${inspectedSelectionUnit.groupNumber}（${inspectedSelectionUnit.questions.length} 題）`}
              </h3>
              <ol className="mt-3 space-y-4">
                {inspectedSelectionUnit.questions.map((question) => (
                  <li key={question.questionNumber}>
                    <h4 className="text-sm font-semibold text-[#52665a]">第 {question.questionNumber} 題</h4>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[#31443a]">{question.text}</p>
                  </li>
                ))}
              </ol>
            </article> : <p className="text-sm text-[#65736b]">目前沒有題目可預覽。</p>
          ) : inspectedRoundQuestion ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-bold text-[#315c4b]">第 {inspectedRoundQuestion.questionNumber} 題答案明細</h3>
                  <p className="mt-1 text-xs text-[#65736b]">第 {activity.rounds.indexOf(inspectedRoundQuestion.round) + 1} 輪 · 目前提交組別 {inspectedRoundQuestion.round.submittedGroupCounts[inspectedRoundQuestion.questionNumber] ?? 0} 組</p>
                </div>
                {inspectedQuestionSummary ? <p className="text-sm font-semibold text-[#52665a]">作答率 {inspectedQuestionSummary.ratePercent}%（{inspectedQuestionSummary.groupCount}/{inspectedQuestionSummary.groupDenominator} 組）</p> : null}
              </div>
              <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-[#31443a]">{activity.questions.find((question) => question.questionNumber === inspectedRoundQuestion.questionNumber)?.text}</p>
              {inspectedRoundQuestion.round.submissions.filter((submission) => submission.questionNumber === inspectedRoundQuestion.questionNumber).length > 0 ? (
                <ol className="mt-4 space-y-2">
                  {inspectedRoundQuestion.round.submissions.filter((submission) => submission.questionNumber === inspectedRoundQuestion.questionNumber).map((submission) => (
                    <li key={submission.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[#e3e8e0] bg-[#f8faf6] p-3 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-[#315c4b]">第 {submission.rank ?? "—"} 順位 · {submission.groupCode} · {submission.status === "returned" ? "已退回" : "已提交"}</p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-[#31443a]">{submission.answer}</p>
                        <p className="mt-1 text-xs text-[#758078]">提交時剩餘 {formatMs(submission.remainingTimeAtReceiveMs)}</p>
                      </div>
                      {((activity.phase === "rushing" || activity.phase === "paused") ? inspectedRoundQuestion.round.id === activity.currentRoundId : (activity.phase === "round-ended" || activity.phase === "finished") && inspectedRoundQuestion.round.status === "ended") && submission.status === "submitted" ? <button type="button" disabled={busy || recovering} onClick={() => returnAnswer(inspectedRoundQuestion.round.id, inspectedRoundQuestion.questionNumber, submission.groupCode)} className="min-h-9 rounded-lg border border-[#e8c8bc] px-3 text-xs font-semibold text-[#9b4c35] disabled:opacity-50">退回答案</button> : null}
                    </li>
                  ))}
                </ol>
              ) : <p className="mt-4 text-sm text-[#758078]">尚無組別提交答案。</p>}
              {inspectedRoundQuestion.round.winners.find((winner) => winner.questionNumber === inspectedRoundQuestion.questionNumber) ? <p className="mt-3 text-sm font-bold text-[#315c4b]">目前成功組別：{inspectedRoundQuestion.round.winners.find((winner) => winner.questionNumber === inspectedRoundQuestion.questionNumber)?.groupCode}</p> : null}
              {inspectedQuestionSummary?.winner ? <p className="mt-2 break-words text-sm text-[#52665a]">成功答案（{inspectedQuestionSummary.winner.groupCode}）：{inspectedQuestionSummary.winner.answer}</p> : null}
              {activity.summary.questions.length > 0 ? <p className="mt-4 border-t border-[#edf0eb] pt-3 text-xs text-[#65736b]">活動整體作答率 {activity.summary.overallRatePercent}%（{activity.summary.answerCount}/{activity.summary.questionCount * activity.summary.groupDenominator}）</p> : null}
            </>
          ) : activity.phase === "finished" && activity.summary.questions.length > 0 ? (
            <div>
              <h3 className="font-bold text-[#315c4b]">活動摘要</h3>
              <p className="mt-2 text-sm font-semibold text-[#52665a]">整體作答率 {activity.summary.overallRatePercent}%（{activity.summary.answerCount}/{activity.summary.questionCount * activity.summary.groupDenominator}）</p>
            </div>
          ) : <p className="text-sm text-[#65736b]">請從題目導覽選擇要查看的題目。</p>}
        </section>
      </div>
    </section>
  );
}

function formatDuration(clock?: BuzzerClockDto, now = Date.now()): string {
  return clock ? formatMs(projectRemainingTime(clock, now)) : "—";
}

function formatMs(value: number): string {
  const totalSeconds = Math.max(0, Math.ceil(value / 1000));
  return `${Math.floor(totalSeconds / 60).toString().padStart(2, "0")}:${(totalSeconds % 60).toString().padStart(2, "0")}`;
}
