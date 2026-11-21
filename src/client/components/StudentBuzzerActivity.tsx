import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { StudentBuzzerActivityView } from "../../shared/buzzer-activity-contracts.js";
import { BuzzerActivityApiError, buzzerActivityApi } from "../api/buzzer-activity-api.js";
import { clearStudentDraftsForPage, clearStudentDraft, loadStudentDraft, saveStudentDraft } from "../buzzer-activity/student-drafts.js";
import { projectRemainingTime } from "../buzzer-activity/clock-projection.js";

interface StudentBuzzerActivityProps {
  view: StudentBuzzerActivityView;
  pageId: string;
  groupCode: string;
  recovering: boolean;
  refreshMessage: string | null;
  onRefresh: () => void;
}

export default function StudentBuzzerActivity({ view, pageId, groupCode, recovering, refreshMessage, onRefresh }: StudentBuzzerActivityProps) {
  const activity = view.activity;
  const live = isLiveActivity(activity) ? activity : null;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [clockNow, setClockNow] = useState(() => Date.now());
  const lastPageId = useRef(pageId);
  const lastActivityId = useRef<string | null>(activity?.id ?? null);
  const lastRoundId = useRef<string | null>(live?.roundId ?? null);

  useEffect(() => {
    if (lastPageId.current !== pageId) {
      clearStudentDraftsForPage(lastPageId.current);
      lastPageId.current = pageId;
    }
    if (activity?.id && lastActivityId.current && lastActivityId.current !== activity.id) {
      clearStudentDraftsForPage(pageId);
    }
    lastActivityId.current = activity?.id ?? lastActivityId.current;

    if (!activity) return;
    if (!live) {
      if (activity.phase === "preparing" || activity.phase === "round-ended" || activity.phase === "finished") {
        clearStudentDraftsForPage(pageId);
        setDrafts({});
        lastRoundId.current = null;
      }
      return;
    }
    if (lastRoundId.current && lastRoundId.current !== live.roundId) {
      clearStudentDraft(pageId, activity.id, lastRoundId.current);
    }
    lastRoundId.current = live.roundId;
    setDrafts(loadStudentDraft(pageId, activity.id, live.roundId)?.answersByQuestion ?? {});
  }, [activity?.id, activity?.phase, live?.roundId, pageId]);

  useEffect(() => {
    if (!live || !activity) return;
    saveStudentDraft({ pageId, activityId: activity.id, roundId: live.roundId, answersByQuestion: drafts });
  }, [activity?.id, drafts, live?.roundId, pageId]);

  useEffect(() => {
    if (!live || live.phase !== "rushing") return;
    const timer = setInterval(() => setClockNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [live?.phase, live?.roundId]);

  const setAnswer = (questionNumber: string, answer: string) => {
    setDrafts((current) => ({ ...current, [questionNumber]: answer }));
    setMessage("");
  };

  const submit = async (questionNumbers?: string[]) => {
    if (!live || !activity) return;
    const candidates = live.questions
      .filter((question) => !questionNumbers || questionNumbers.includes(question.questionNumber))
      .filter((question) => question.canSubmit)
      .map((question) => ({ questionNumber: question.questionNumber, answer: drafts[question.questionNumber] ?? "" }))
      .filter(({ answer }) => answer.trim().length > 0);
    if (candidates.length === 0) {
      setMessage("請先填寫至少一題答案再送出；空白題目不會送出。");
      return;
    }
    const invalid = candidates.find(({ answer }) => answer.trim().length > 2_000 || answer.trim().length < 1);
    if (invalid) {
      setMessage("每題答案需為 1 到 2,000 個字元。");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const receipt = await buzzerActivityApi.submit(pageId, live.roundId, {
        activityId: activity.id,
        operationId: createOperationId(),
        answers: candidates,
      });
      const accepted = new Set(receipt.results.filter((item) => item.status === "accepted").map((item) => item.questionNumber));
      setDrafts((current) => {
        const next = { ...current };
        for (const questionNumber of accepted) delete next[questionNumber];
        return next;
      });
      if (receipt.results.some((item) => item.status === "rejected")) {
        setMessage(receipt.results.filter((item) => item.status === "rejected").map((item) => item.error).filter(Boolean).join("；") || "部分答案目前無法送出，請重新整理狀態。 ");
      } else setMessage("答案已送出並鎖定。 ");
      onRefresh();
    } catch (cause) {
      const rejected = cause instanceof BuzzerActivityApiError ? cause.results?.filter((item) => item.status === "rejected") : undefined;
      setMessage(rejected?.map((item) => item.error).filter(Boolean).join("；") || getErrorMessage(cause));
      onRefresh();
    } finally { setBusy(false); }
  };

  const recall = async (questionNumber: string) => {
    if (!live || !activity) return;
    const answer = live.questions.find((question) => question.questionNumber === questionNumber)?.ownAnswer?.answer ?? "";
    setBusy(true);
    setMessage("");
    try {
      await buzzerActivityApi.recall(pageId, live.roundId, questionNumber, activity.id);
      setDrafts((current) => ({ ...current, [questionNumber]: answer }));
      onRefresh();
    } catch (cause) {
      setMessage(getErrorMessage(cause));
      onRefresh();
    } finally { setBusy(false); }
  };

  if (!activity) {
    return <StudentFrame groupCode={groupCode}>
      <h1 className="text-2xl font-bold text-[#20312e]">請稍候</h1>
      <p className="mt-3 text-sm leading-7 text-[#65736b]">老師正在匯入學習單並準備搶答題目。</p>
    </StudentFrame>;
  }

  if (activity.phase === "preparing") {
    return <StudentFrame groupCode={groupCode}>
      <h1 className="text-2xl font-bold text-[#20312e]">請稍候</h1>
      <p className="mt-3 text-sm leading-7 text-[#65736b]">{activity.waitMessage}</p>
      {refreshMessage ? <p role="status" className="mt-3 text-sm text-[#65736b]">{refreshMessage}</p> : null}
    </StudentFrame>;
  }

  if (activity.phase === "round-ended" || activity.phase === "finished") {
    return <StudentFrame groupCode={groupCode}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-xs font-bold tracking-[0.14em] text-[#6b806f]">{activity.phase === "finished" ? "活動已結束" : "本輪已結束"}</p><h1 className="mt-1 text-2xl font-bold text-[#20312e]">搶答結果</h1></div>
      </header>
      {refreshMessage ? <p role="status" className="mt-3 text-sm text-[#65736b]">{refreshMessage}</p> : null}
      <div className="layout-scroll-region mt-4 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1" aria-label="搶答成功答案與組別" role="region" tabIndex={0}>
        {activity.questions.length > 0 ? activity.questions.map((question) => (
          <article key={question.questionNumber} className="rounded-xl border border-[#e3e8e0] bg-[#f8faf6] p-4">
            <h2 className="font-bold text-[#315c4b]">第 {question.questionNumber} 題</h2>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#31443a]">{question.text}</p>
            {question.winner ? <p className="mt-3 rounded-lg bg-white p-3 text-sm"><strong>{question.winner.groupCode} 搶答成功</strong><span className="mt-1 block whitespace-pre-wrap break-words">{question.winner.answer}</span></p> : <p className="mt-3 text-sm text-[#758078]">本題沒有成功答案。</p>}
          </article>
        )) : <p className="rounded-xl bg-[#f8faf6] p-4 text-sm text-[#65736b]">目前沒有已開始的題目。</p>}
      </div>
    </StudentFrame>;
  }

  if (!live) return null;

  return <StudentFrame groupCode={groupCode}>
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0eb] pb-3">
      <div><p className="text-xs font-bold tracking-[0.14em] text-[#6b806f]">{activity.phase === "paused" ? "搶答已暫停" : "搶答進行中"}</p><h1 className="mt-1 text-2xl font-bold text-[#20312e]">我的答題區</h1></div>
      <div className="rounded-xl bg-[#edf4ed] px-4 py-2 text-center">
        <p className="text-xs font-semibold text-[#6b806f]">剩餘時間</p>
        <p className="text-2xl font-extrabold tabular-nums text-[#244c3c]">{formatTime(projectRemainingTime(live.clock, clockNow))}</p>
      </div>
    </header>
    {live.clock.storageBlocked ? <p role="status" className="mt-3 rounded-lg bg-[#fff2ec] px-3 py-2 text-sm text-[#8c452b]">搶答狀態儲存暫時受阻，送出與收回功能已停用。</p> : null}
    {live.phase === "paused" ? <p role="status" className="mt-3 rounded-lg bg-[#f4f6f2] px-3 py-2 text-sm text-[#52665a]">搶答已暫停；草稿仍可編輯，暫時不能送出或收回。</p> : null}
    {refreshMessage ? <p role="status" className="mt-3 text-sm text-[#65736b]">{refreshMessage}</p> : null}
    {message ? <p
      role={message.startsWith("答案已送出") ? "status" : "alert"}
      className={"mt-3 rounded-lg px-3 py-2 text-sm " + (message.startsWith("答案已送出") ? "bg-[#edf4ed] text-[#315c4b]" : "bg-[#fff2ec] text-[#8c452b]")}
    >{message}</p> : null}
    <div className="layout-scroll-region mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1" aria-label="本輪搶答題目與答案" role="region" tabIndex={0}>
      {live.questions.map((question) => {
        const status = question.ownAnswer?.status;
        const locked = status === "submitted" || status === "returned" || !question.canEdit;
        const draft = drafts[question.questionNumber] ?? "";
        return (
          <article key={question.questionNumber} className="rounded-xl border border-[#e3e8e0] bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-[#315c4b]">第 {question.questionNumber} 題</h2>
              <span className="rounded-full bg-[#f4f6f2] px-3 py-1 text-xs font-semibold text-[#52665a]">{statusLabel(status)}</span>
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#31443a]">{question.text}</p>
            <label className="mt-3 block text-sm font-semibold text-[#40554a]">
              我的答案
              <textarea
                aria-label={`第 ${question.questionNumber} 題答案`}
                className="mt-1 min-h-24 w-full resize-y rounded-lg border border-[#cdd8cd] p-3 text-sm font-normal text-[#20312e] disabled:bg-[#f4f6f2]"
                maxLength={2_000}
                value={draft}
                disabled={locked || recovering}
                onChange={(event) => setAnswer(question.questionNumber, event.target.value)}
              />
            </label>
            <p className="mt-1 text-right text-xs text-[#758078]">最多 2,000 個字元</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {question.canSubmit ? <button type="button" disabled={busy || recovering} onClick={() => void submit([question.questionNumber])} className="min-h-10 rounded-lg bg-[#315c4b] px-4 text-sm font-bold text-white disabled:opacity-50">送出本題</button> : null}
              {question.canRecall ? <button type="button" disabled={busy || recovering} onClick={() => void recall(question.questionNumber)} className="min-h-10 rounded-lg border border-[#cdd8cd] px-4 text-sm font-semibold text-[#456351] disabled:opacity-50">收回並編輯</button> : null}
            </div>
          </article>
        );
      })}
    </div>
    <footer className="shrink-0 border-t border-[#edf0eb] pt-3">
      <p className="mb-2 text-xs leading-5 text-[#758078]">送出後答案會鎖定；仍在搶答期間可收回未被退回的答案。</p>
      <button type="button" disabled={busy || recovering || live.phase !== "rushing" || !live.questions.some((question) => question.canSubmit)} onClick={() => void submit()} className="min-h-11 w-full rounded-lg bg-[#244c3c] px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">一次送出所有已填答案</button>
    </footer>
  </StudentFrame>;
}

function StudentFrame({ groupCode, children }: { groupCode: string; children: ReactNode }) {
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 rounded-[28px] border border-[#e3e8e0] bg-white p-4 shadow-[0_18px_55px_rgba(39,59,48,0.08)] sm:p-6">
      <p className="shrink-0 text-xs font-bold tracking-[0.14em] text-[#6b806f]"><span>學生工作區</span><span aria-hidden="true"> · </span><span>{groupCode}</span></p>
      {children}
    </section>
  );
}

function statusLabel(status: string | null | undefined): string {
  if (status === "submitted") return "已送出，答案已鎖定";
  if (status === "recalled") return "已收回，可修改後再送出";
  if (status === "returned") return "老師已退回，此題不能再次送出";
  return "尚未送出";
}

function isLiveActivity(
  activity: StudentBuzzerActivityView["activity"],
): activity is Extract<NonNullable<StudentBuzzerActivityView["activity"]>, { phase: "rushing" | "paused" }> {
  return activity?.phase === "rushing" || activity?.phase === "paused";
}

function getErrorMessage(error: unknown): string {
  return error instanceof BuzzerActivityApiError ? error.message : "服務暫時無法使用，請稍後重試。";
}

function formatTime(milliseconds: number): string {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1_000));
  return `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

function createOperationId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
