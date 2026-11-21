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

  useEffect(() => {
    if (activity?.phase === "preparing") setSelected([]);
  }, [activity?.id, activity?.phase, activity?.revision]);

  useEffect(() => {
    if (activity?.phase !== "rushing") return;
    const timer = setInterval(() => setClockNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [activity?.id, activity?.phase]);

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

      <div className="layout-scroll-region mt-3 min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pr-1" aria-label="搶答活動控制與結果" role="region" tabIndex={0}>
        {activity.phase === "preparing" ? (
          <section aria-labelledby="buzzer-question-selection-title" className="rounded-xl bg-[#f8faf6] p-3 sm:p-4">
            <h3 id="buzzer-question-selection-title" className="font-bold text-[#315c4b]">選擇本輪題目</h3>
            {activity.questions.some((question) => !question.used) ? (
              <fieldset className="mt-2 space-y-2">
                <legend className="sr-only">選擇尚未搶答過的題目</legend>
                {activity.questions.map((question) => (
                  <label key={question.questionNumber} className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${question.used ? "border-[#e5e9e2] text-[#9aa39b]" : "border-[#e3e8e0] bg-white text-[#31443a]"}`}>
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 accent-[#315c4b]"
                      checked={selected.includes(question.questionNumber)}
                      disabled={question.used || busy || recovering}
                      onChange={() => toggleQuestion(question.questionNumber)}
                    />
                    <span className="min-w-0"><strong>第 {question.questionNumber} 題</strong>{question.used ? "（已使用）" : ""}<span className="mt-1 block break-words">{question.text}</span></span>
                  </label>
                ))}
              </fieldset>
            ) : <p className="mt-2 text-sm text-[#65736b]">目前沒有可選題目；仍可結束活動。</p>}
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-sm font-semibold text-[#40554a]">
                搶答時間（分鐘）
                <input className="min-h-10 w-36 rounded-lg border border-[#cdd8cd] px-3" type="number" min="1" max="180" step="1" inputMode="numeric" value={duration} disabled={busy || recovering} onChange={(event) => setDuration(event.target.value)} />
              </label>
              <button type="button" disabled={!canStart || busy || recovering} onClick={start} className="min-h-10 rounded-lg bg-[#244c3c] px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">開始搶答</button>
              <button type="button" disabled={busy || recovering} onClick={finish} className="min-h-10 rounded-lg border border-[#e8c8bc] px-4 text-sm font-semibold text-[#9b4c35] disabled:opacity-50">結束活動</button>
            </div>
          </section>
        ) : null}

        {activity.phase === "rushing" || activity.phase === "paused" ? (
          <section aria-label="本輪控制" className="rounded-xl bg-[#f8faf6] p-3 sm:p-4">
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

        {activity.summary.questions.length > 0 ? (
          <section aria-labelledby="buzzer-summary-title" className="rounded-xl border border-[#edf0eb] p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="buzzer-summary-title" className="font-bold text-[#315c4b]">活動摘要</h3>
              <p className="text-sm font-semibold text-[#52665a]">整體作答率 {activity.summary.overallRatePercent}%（{activity.summary.answerCount}/{activity.summary.questionCount * activity.summary.groupDenominator}）</p>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {activity.summary.questions.map((question) => (
                <article key={question.questionNumber} className="rounded-lg bg-[#f8faf6] p-3 text-sm">
                  <h4 className="font-bold text-[#31443a]">第 {question.questionNumber} 題 · 作答率 {question.ratePercent}%（{question.groupCount}/{question.groupDenominator} 組）</h4>
                  {question.winner ? <p className="mt-2 break-words text-[#52665a]">成功答案（{question.winner.groupCode}）：{question.winner.answer}</p> : <p className="mt-2 text-[#758078]">目前沒有成功答案。</p>}
                </article>
              ))}
            </div>
          </section>
        ) : null}

        {activity.rounds.map((round) => {
          const canReturnFromThisPhase = activity.phase === "rushing" || activity.phase === "paused"
            ? round.id === activity.currentRoundId
            : (activity.phase === "round-ended" || activity.phase === "finished") && round.status === "ended";
          return (
            <section key={round.id} aria-label={`第 ${activity.rounds.indexOf(round) + 1} 輪答案明細`} className="rounded-xl border border-[#edf0eb] p-3 sm:p-4">
              <h3 className="font-bold text-[#315c4b]">本輪答案明細</h3>
              {round.questionNumbers.map((questionNumber) => {
                const rows = round.submissions.filter((submission) => submission.questionNumber === questionNumber);
                return (
                  <div key={questionNumber} className="mt-3 rounded-lg bg-[#f8faf6] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-bold text-[#31443a]">第 {questionNumber} 題</h4>
                      <span className="text-xs font-semibold text-[#65736b]">目前提交組別 {round.submittedGroupCounts[questionNumber] ?? 0} 組</span>
                    </div>
                    {rows.length > 0 ? (
                      <ol className="mt-2 space-y-2">
                        {rows.map((submission) => (
                          <li key={submission.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[#e3e8e0] bg-white p-3 text-sm">
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-[#315c4b]">第 {submission.rank ?? "—"} 順位 · {submission.groupCode} · {submission.status === "returned" ? "已退回" : "已提交"}</p>
                              <p className="mt-1 whitespace-pre-wrap break-words text-[#31443a]">{submission.answer}</p>
                              <p className="mt-1 text-xs text-[#758078]">提交時剩餘 {formatMs(submission.remainingTimeAtReceiveMs)}</p>
                            </div>
                            {canReturnFromThisPhase && submission.status === "submitted" ? <button type="button" disabled={busy || recovering} onClick={() => returnAnswer(round.id, questionNumber, submission.groupCode)} className="min-h-9 rounded-lg border border-[#e8c8bc] px-3 text-xs font-semibold text-[#9b4c35] disabled:opacity-50">退回答案</button> : null}
                          </li>
                        ))}
                      </ol>
                    ) : <p className="mt-2 text-sm text-[#758078]">尚無組別提交答案。</p>}
                    {round.winners.find((winner) => winner.questionNumber === questionNumber) ? <p className="mt-2 text-sm font-bold text-[#315c4b]">目前成功組別：{round.winners.find((winner) => winner.questionNumber === questionNumber)?.groupCode}</p> : null}
                  </div>
                );
              })}
            </section>
          );
        })}

        {activity.phase === "round-ended" ? <button type="button" disabled={busy || recovering} onClick={returnToPreparation} className="min-h-11 w-full rounded-lg bg-[#315c4b] px-4 text-sm font-bold text-white disabled:opacity-50">返回準備階段</button> : null}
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
