import { useEffect, useState } from "react";
import type { BuzzerClockDto, TeacherActivityRecordDto } from "../../shared/buzzer-activity-contracts.js";
import { BuzzerActivityApiError, buzzerActivityApi } from "../api/buzzer-activity-api.js";
import { projectRemainingTime } from "../buzzer-activity/clock-projection.js";

interface TeacherBuzzerActivityProps {
  activity: TeacherActivityRecordDto | null;
  pageId: string;
  recovering: boolean;
  refreshMessage: string | null;
  onRefresh: () => void;
}

export default function TeacherBuzzerActivity({ activity, pageId, recovering, refreshMessage, onRefresh }: TeacherBuzzerActivityProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [duration, setDuration] = useState("5");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [inspectedQuestionNumber, setInspectedQuestionNumber] = useState<string | null>(null);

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

  const toggleQuestion = (number: string) => {
    setSelected((current) => current.includes(number) ? current.filter((value) => value !== number) : [...current, number]);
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

  const inspectQuestion = activity?.phase === "preparing"
    ? activity.questions.find((question) => question.questionNumber === inspectedQuestionNumber) ?? activity.questions.find((question) => !question.used) ?? activity.questions[0] ?? null
    : null;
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
            activity.questions.some((question) => !question.used) ? (
              <fieldset className="space-y-2">
                <legend className="sr-only">選擇尚未搶答過的題目</legend>
                {activity.questions.map((question) => (
                  <div key={question.questionNumber} className={"flex items-center gap-2 rounded-lg border p-2 text-sm " + (question.used ? "border-[#e5e9e2] text-[#9aa39b]" : "border-[#e3e8e0] bg-white text-[#31443a]")}>
                    <input type="checkbox" aria-label={"選擇第 " + question.questionNumber + " 題"} className="h-4 w-4 accent-[#315c4b]" checked={selected.includes(question.questionNumber)} disabled={question.used || busy} onChange={() => { toggleQuestion(question.questionNumber); setInspectedQuestionNumber(question.questionNumber); }} />
                    <button type="button" aria-current={inspectedQuestionNumber === question.questionNumber ? "true" : undefined} onClick={() => setInspectedQuestionNumber(question.questionNumber)} className="min-h-9 flex-1 rounded px-2 text-left font-semibold hover:bg-[#edf4ed]">第 {question.questionNumber} 題{question.used ? "（已使用）" : ""}</button>
                  </div>
                ))}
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
            inspectQuestion ? <article>
              <h3 className="font-bold text-[#315c4b]">第 {inspectQuestion.questionNumber} 題</h3>
              <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-[#31443a]">{inspectQuestion.text}</p>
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
