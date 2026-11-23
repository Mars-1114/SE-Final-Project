import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { StudentBuzzerActivityView } from "../../shared/buzzer-activity-contracts.js";
import { BuzzerActivityApiError, buzzerActivityApi } from "../api/buzzer-activity-api.js";
import { clearStudentAnswerSelection, clearStudentDraftsForPage, clearStudentDraft, loadStudentAnswerSelection, loadStudentDraft, saveStudentAnswerSelection, saveStudentDraft, type StudentAnswerSelectionRecord } from "../buzzer-activity/student-drafts.js";
import { projectRemainingTime } from "../buzzer-activity/clock-projection.js";
import type { StudentLiveQuestionDto } from "../../shared/buzzer-activity-contracts.js";

interface StudentBuzzerActivityProps {
  view: StudentBuzzerActivityView;
  pageId: string;
  sessionId?: string;
  groupCode: string;
  recovering: boolean;
  refreshMessage: string | null;
  onRefresh: () => void;
}

export default function StudentBuzzerActivity({ view, pageId, sessionId = pageId, groupCode, recovering, refreshMessage, onRefresh }: StudentBuzzerActivityProps) {
  const activity = view.activity;
  const live = isLiveActivity(activity) ? activity : null;
  const operationScopeKey = live && activity
    ? [pageId, sessionId, activity.id, live.roundId].join("\u001f")
    : null;
  const operationScope = useRef({ key: operationScopeKey, generation: 0 });
  if (operationScope.current.key !== operationScopeKey) {
    operationScope.current = { key: operationScopeKey, generation: operationScope.current.generation + 1 };
  }
  const componentGeneration = useRef(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pendingAcceptedAnswers, setPendingAcceptedAnswers] = useState<Record<string, string>>({});
  const [pendingRecalledAnswers, setPendingRecalledAnswers] = useState<Record<string, string>>({});
  const [loadedDraftScope, setLoadedDraftScope] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [clockNow, setClockNow] = useState(() => Date.now());
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const answerHadFocus = useRef(false);
  const focusedAnswerField = useRef(false);
  const lastAnswerSelection = useRef<StudentAnswerSelectionRecord | null>(null);
  const restoredSelectionScope = useRef<string | null>(null);
  const lastFocusActivityId = useRef<string | null>(activity?.id ?? null);
  const lastFocusPhase = useRef<string | null>(activity?.phase ?? null);
  const lastPageId = useRef(pageId);
  const lastActivityId = useRef<string | null>(activity?.id ?? null);
  const lastRoundId = useRef<string | null>(null);

  useEffect(() => {
    const generation = ++componentGeneration.current;
    return () => {
      if (componentGeneration.current === generation) componentGeneration.current += 1;
    };
  }, []);

  useEffect(() => {
    setBusy(false);
    setMessage("");
  }, [operationScopeKey]);

  useLayoutEffect(() => {
    const previousPhase = lastFocusPhase.current;
    const previousActivityId = lastFocusActivityId.current;
    const ended = activity?.phase === "round-ended" || activity?.phase === "finished";
    const wasLive = previousPhase === "rushing" || previousPhase === "paused";
    if (activity && previousActivityId === activity.id && ended && wasLive && answerHadFocus.current) {
      resultHeadingRef.current?.focus();
      answerHadFocus.current = false;
    }
    lastFocusActivityId.current = activity?.id ?? null;
    lastFocusPhase.current = activity?.phase ?? null;
  }, [activity?.id, activity?.phase]);

  useEffect(() => {
    if (lastPageId.current !== pageId) {
      clearStudentDraftsForPage(lastPageId.current);
      lastPageId.current = pageId;
      lastActivityId.current = activity?.id ?? null;
      lastRoundId.current = null;
      setDrafts({});
      setPendingAcceptedAnswers({});
      setPendingRecalledAnswers({});
      setLoadedDraftScope(null);
    }
    if (activity?.id && lastActivityId.current && lastActivityId.current !== activity.id) {
      clearStudentDraftsForPage(pageId);
      lastRoundId.current = null;
      setDrafts({});
      setPendingAcceptedAnswers({});
      setPendingRecalledAnswers({});
      setLoadedDraftScope(null);
    }
    lastActivityId.current = activity?.id ?? lastActivityId.current;

    if (!activity) return;
    if (!live) {
      if (activity.phase === "preparing" || activity.phase === "round-ended" || activity.phase === "finished") {
        clearStudentDraftsForPage(pageId);
        setDrafts({});
        setPendingAcceptedAnswers({});
        setPendingRecalledAnswers({});
        setLoadedDraftScope(null);
        lastRoundId.current = null;
      }
      return;
    }
    if (lastRoundId.current && lastRoundId.current !== live.roundId) {
      clearStudentDraft(pageId, activity.id, lastRoundId.current);
    }
    lastRoundId.current = live.roundId;
    const scope = `${pageId}:${activity.id}:${live.roundId}`;
    if (loadedDraftScope !== scope) {
      setDrafts(loadStudentDraft(pageId, activity.id, live.roundId)?.answersByQuestion ?? {});
      setPendingAcceptedAnswers({});
      setPendingRecalledAnswers({});
      setLoadedDraftScope(scope);
    }
  }, [activity?.id, activity?.phase, live?.roundId, pageId]);

  useLayoutEffect(() => {
    if (!live || !activity || recovering) return;
    const scope = `${pageId}:${activity.id}:${live.roundId}`;
    if (loadedDraftScope !== scope || restoredSelectionScope.current === scope) return;
    restoredSelectionScope.current = scope;

    const selection = loadStudentAnswerSelection(pageId, activity.id, live.roundId);
    if (!selection?.wasFocused) return;
    lastAnswerSelection.current = selection;
    focusedAnswerField.current = true;
    const question = live.questions.find((item) => item.questionNumber === selection.questionNumber);
    if (!question || !question.canEdit || pendingAcceptedAnswers[selection.questionNumber] !== undefined || question.ownAnswer?.status === "submitted" || question.ownAnswer?.status === "returned") {
      clearStudentAnswerSelection(pageId, activity.id, live.roundId);
      lastAnswerSelection.current = null;
      return;
    }
    const input = [...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-answer-field="true"]')]
      .find((item) => item.dataset.questionNumber === selection.questionNumber);
    if (!input) return;
    const selectionStart = Math.min(selection.selectionStart, input.value.length);
    const selectionEnd = Math.min(selection.selectionEnd, input.value.length);
    input.focus({ preventScroll: true });
    input.setSelectionRange(selectionStart, selectionEnd, selection.selectionDirection);
  }, [activity, loadedDraftScope, live, pageId, pendingAcceptedAnswers, recovering]);

  useLayoutEffect(() => {
    if (!live || !activity || recovering || !focusedAnswerField.current) return;
    const selection = lastAnswerSelection.current;
    if (!selection || selection.pageId !== pageId || selection.activityId !== activity.id || selection.roundId !== live.roundId) return;

    const question = live.questions.find((item) => item.questionNumber === selection.questionNumber);
    if (!question || !question.canEdit || pendingAcceptedAnswers[selection.questionNumber] !== undefined || question.ownAnswer?.status === "submitted" || question.ownAnswer?.status === "returned") {
      focusedAnswerField.current = false;
      clearStudentAnswerSelection(pageId, activity.id, live.roundId);
      lastAnswerSelection.current = null;
      return;
    }
    const input = [...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-answer-field="true"]')]
      .find((item) => item.dataset.questionNumber === selection.questionNumber);
    if (!input) return;
    const active = document.activeElement;
    const selectionStart = Math.min(selection.selectionStart, input.value.length);
    const selectionEnd = Math.min(selection.selectionEnd, input.value.length);
    const focusWasLost = active === document.body || active === document.documentElement;
    const textSelectionWasLost = active === input && (
      input.selectionStart !== selectionStart || input.selectionEnd !== selectionEnd ||
      (selectionStart !== selectionEnd && input.selectionDirection !== selection.selectionDirection)
    );
    if (!focusWasLost && !textSelectionWasLost) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(selectionStart, selectionEnd, selection.selectionDirection);
  }, [activity?.id, activity?.phase, activity?.revision, clockNow, drafts, live?.roundId, live?.questions, pageId, pendingAcceptedAnswers, recovering]);

  useEffect(() => {
    if (!live || !activity) return;
    const saveActiveSelection = () => {
      const active = document.activeElement;
      if (active instanceof HTMLTextAreaElement && active.dataset.answerField === "true" && active.dataset.questionNumber) {
        const selection = {
          pageId,
          activityId: activity.id,
          roundId: live.roundId,
          questionNumber: active.dataset.questionNumber,
          selectionStart: active.selectionStart,
          selectionEnd: active.selectionEnd,
          selectionDirection: active.selectionDirection,
          wasFocused: true,
        };
        lastAnswerSelection.current = selection;
        saveStudentAnswerSelection(selection);
      } else if (lastAnswerSelection.current) {
        saveStudentAnswerSelection(lastAnswerSelection.current);
      }
    };
    window.addEventListener("pagehide", saveActiveSelection);
    return () => window.removeEventListener("pagehide", saveActiveSelection);
  }, [activity, live, pageId]);

  useEffect(() => {
    if (!live) return;
    const confirmed = new Set(live.questions
      .filter((question) => pendingAcceptedAnswers[question.questionNumber] !== undefined &&
        (question.ownAnswer?.status === "submitted" || question.ownAnswer?.status === "returned"))
      .map((question) => question.questionNumber));
    if (confirmed.size === 0) return;
    setPendingAcceptedAnswers((current) => Object.fromEntries(
      Object.entries(current).filter(([questionNumber]) => !confirmed.has(questionNumber)),
    ));
    setDrafts((current) => Object.fromEntries(
      Object.entries(current).filter(([questionNumber]) => !confirmed.has(questionNumber)),
    ));
  }, [live, pendingAcceptedAnswers]);

  useEffect(() => {
    if (!live) return;
    const confirmed = new Set(live.questions
      .filter((question) => question.ownAnswer?.status === "recalled" || question.ownAnswer?.status === "returned")
      .map((question) => question.questionNumber));
    if (confirmed.size === 0) return;
    setPendingRecalledAnswers((current) => Object.fromEntries(
      Object.entries(current).filter(([questionNumber]) => !confirmed.has(questionNumber)),
    ));
  }, [live]);

  useEffect(() => {
    if (!live || !activity || loadedDraftScope !== `${pageId}:${activity.id}:${live.roundId}`) return;
    saveStudentDraft({ pageId, activityId: activity.id, roundId: live.roundId, answersByQuestion: drafts });
  }, [activity?.id, drafts, live?.roundId, loadedDraftScope, pageId]);

  useEffect(() => {
    if (!live || live.phase !== "rushing") return;
    const timer = setInterval(() => setClockNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [live?.phase, live?.roundId]);

  const setAnswer = (questionNumber: string, answer: string) => {
    setDrafts((current) => ({ ...current, [questionNumber]: answer }));
    setMessage("");
  };

  const rememberAnswerSelection = (questionNumber: string, input: HTMLTextAreaElement) => {
    if (!live || !activity) return;
    const selection = {
      pageId,
      activityId: activity.id,
      roundId: live.roundId,
      questionNumber,
      selectionStart: input.selectionStart,
      selectionEnd: input.selectionEnd,
        selectionDirection: input.selectionDirection,
        wasFocused: true,
    };
    lastAnswerSelection.current = selection;
    saveStudentAnswerSelection(selection);
  };

  const submit = async (questionNumbers?: string[]) => {
    if (!live || !activity) return;
    const operationKey = [pageId, sessionId, activity.id, live.roundId].join("\u001f");
    const operation = { ...operationScope.current, key: operationKey, componentGeneration: componentGeneration.current };
    const isCurrentOperation = () => operationScope.current.key === operation.key &&
      operationScope.current.generation === operation.generation &&
      componentGeneration.current === operation.componentGeneration;
    const candidates = live.questions
      .filter((question) => !questionNumbers || questionNumbers.includes(question.questionNumber))
      .filter((question) => question.canSubmit)
      .filter((question) => pendingAcceptedAnswers[question.questionNumber] === undefined)
      .map((question) => ({ questionNumber: question.questionNumber, answer: drafts[question.questionNumber] ?? "" }))
      .filter(({ answer }) => Array.from(answer.trim()).length > 0);
    if (candidates.length === 0) {
      setMessage("請先填寫至少一題答案再送出；空白題目不會送出。");
      return;
    }
    const attemptedGroup = candidates.some(({ questionNumber, answer }) => {
      const question = live.questions.find((item) => item.questionNumber === questionNumber);
      return Boolean(question?.groupNumber) && Array.from(answer.trim()).length > 0;
    });
    const invalidSingle = candidates.find(({ questionNumber, answer }) => {
      const question = live.questions.find((item) => item.questionNumber === questionNumber);
      if (question?.groupNumber) return false;
      const length = Array.from(answer.trim()).length;
      return length > 2_000 || length < 1;
    });
    if (invalidSingle && !attemptedGroup) {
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
      if (!isCurrentOperation()) return;
      const accepted = new Set(receipt.results.filter((item) => item.status === "accepted").map((item) => item.questionNumber));
      setPendingAcceptedAnswers((current) => ({
        ...current,
        ...Object.fromEntries([...accepted].map((questionNumber) => [questionNumber, (drafts[questionNumber] ?? "").trim()])),
      }));
      if (receipt.results.some((item) => item.status === "rejected")) {
        setMessage(receipt.results.filter((item) => item.status === "rejected").map((item) => item.error).filter(Boolean).join("；") || "部分答案目前無法送出，請重新整理狀態。 ");
      } else setMessage("答案已送出並鎖定。 ");
      onRefresh();
    } catch (cause) {
      if (!isCurrentOperation()) return;
      const rejected = cause instanceof BuzzerActivityApiError ? cause.results?.filter((item) => item.status === "rejected") : undefined;
      setMessage(rejected?.map((item) => item.error).filter(Boolean).join("；") || getErrorMessage(cause));
      onRefresh();
    } finally { if (isCurrentOperation()) setBusy(false); }
  };

  const recall = async (questionNumber: string) => {
    if (!live || !activity) return;
    const operationKey = [pageId, sessionId, activity.id, live.roundId].join("\u001f");
    const operation = { ...operationScope.current, key: operationKey, componentGeneration: componentGeneration.current };
    const isCurrentOperation = () => operationScope.current.key === operation.key &&
      operationScope.current.generation === operation.generation &&
      componentGeneration.current === operation.componentGeneration;
    const target = live.questions.find((question) => question.questionNumber === questionNumber);
    const recalledQuestions = target?.groupNumber
      ? live.questions.filter((question) => question.groupNumber === target.groupNumber)
      : target ? [target] : [];
    setBusy(true);
    setMessage("");
    try {
      await buzzerActivityApi.recall(pageId, live.roundId, questionNumber, activity.id);
      if (!isCurrentOperation()) return;
      setDrafts((current) => ({ ...current, ...Object.fromEntries(recalledQuestions.map((question) => [question.questionNumber, question.ownAnswer?.answer ?? ""])) }));
      setPendingRecalledAnswers((current) => ({ ...current, ...Object.fromEntries(recalledQuestions.map((question) => [question.questionNumber, question.ownAnswer?.answer ?? ""])) }));
      setPendingAcceptedAnswers((current) => {
        const next = { ...current };
        for (const question of recalledQuestions) delete next[question.questionNumber];
        return next;
      });
      onRefresh();
    } catch (cause) {
      if (!isCurrentOperation()) return;
      setMessage(getErrorMessage(cause));
      onRefresh();
    } finally { if (isCurrentOperation()) setBusy(false); }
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
        <div><p className="text-xs font-bold tracking-[0.14em] text-[#6b806f]">{activity.phase === "finished" ? "活動已結束" : "本輪已結束"}</p><h1 ref={resultHeadingRef} tabIndex={-1} className="mt-1 text-2xl font-bold text-[#20312e]">搶答結果</h1></div>
      </header>
      {refreshMessage ? <p role="status" className="mt-3 text-sm text-[#65736b]">{refreshMessage}</p> : null}
      <div className="layout-scroll-region mt-4 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-auto pr-1" aria-label="搶答成功答案與組別" role="region" tabIndex={0}>
        {activity.questions.length > 0 ? activity.questions.map((question) => (
          <article key={question.questionNumber} className="rounded-xl border border-[#e3e8e0] bg-[#f8faf6] p-4">
            <h2 className="font-bold text-[#315c4b]">第 {question.questionNumber} 題</h2>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#31443a]">{question.text}</p>
            {question.ownAnswer?.answer !== null && question.ownAnswer?.answer !== undefined ? (
              <p className="mt-3 rounded-lg border border-[#dce8dc] bg-white p-3 text-sm">
                <strong>本組答案 · {statusLabel(question.ownAnswer.status)}</strong>
                <span className="mt-1 block whitespace-pre-wrap break-words">{question.ownAnswer.answer}</span>
              </p>
            ) : null}
            {question.winner ? <p className="mt-3 rounded-lg bg-white p-3 text-sm"><strong>{question.winner.groupCode} 搶答成功</strong><span className="mt-1 block whitespace-pre-wrap break-words">{question.winner.answer}</span></p> : <p className="mt-3 text-sm text-[#758078]">本題沒有成功答案。</p>}
          </article>
        )) : <p className="rounded-xl bg-[#f8faf6] p-4 text-sm text-[#65736b]">目前沒有已開始的題目。</p>}
      </div>
    </StudentFrame>;
  }

  if (!live) return null;

  const questionUnits = makeQuestionUnits(live.questions);
  const renderQuestionFields = (question: StudentLiveQuestionDto, forceLocked: boolean) => {
    const status = question.ownAnswer?.status;
    const pendingAnswer = pendingAcceptedAnswers[question.questionNumber];
    const pendingRecall = pendingRecalledAnswers[question.questionNumber];
    const locallyRecalled = pendingRecall !== undefined && status !== "returned";
    const locked = forceLocked || status === "returned" || pendingAnswer !== undefined || (!locallyRecalled && (status === "submitted" || !question.canEdit));
    const draft = drafts[question.questionNumber] ?? "";
    const answerValue = locallyRecalled
      ? draft ?? pendingRecall
      : status === "submitted" || status === "returned"
      ? question.ownAnswer?.answer ?? ""
      : pendingAnswer ?? draft;
    return <section key={question.questionNumber} className="rounded-lg bg-[#f8faf6] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-[#315c4b]">第 {question.questionNumber} 題</h3>
        <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#52665a]">{locallyRecalled ? statusLabel("recalled") : statusLabel(pendingAnswer !== undefined ? "submitted" : status)}</span>
      </div>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#31443a]">{question.text}</p>
      <label className="mt-3 block text-sm font-semibold text-[#40554a]">
        我的答案
        <textarea
          aria-label={`第 ${question.questionNumber} 題答案`}
          data-answer-field="true"
          data-question-number={question.questionNumber}
          className="mt-1 min-h-24 w-full resize-y rounded-lg border border-[#cdd8cd] p-3 text-sm font-normal text-[#20312e] disabled:bg-[#f4f6f2]"
          value={answerValue}
          disabled={locked}
          onFocus={(event) => {
            answerHadFocus.current = true;
            focusedAnswerField.current = true;
            rememberAnswerSelection(question.questionNumber, event.currentTarget);
          }}
          onSelect={(event) => rememberAnswerSelection(question.questionNumber, event.currentTarget)}
          onKeyUp={(event) => rememberAnswerSelection(question.questionNumber, event.currentTarget)}
          onMouseUp={(event) => rememberAnswerSelection(question.questionNumber, event.currentTarget)}
          onBlur={(event) => {
            const next = event.relatedTarget;
            const anotherAnswerHasFocus = next instanceof HTMLTextAreaElement && next.dataset.answerField === "true";
            if (anotherAnswerHasFocus || document.visibilityState === "hidden") return;
            answerHadFocus.current = false;
            focusedAnswerField.current = false;
            clearStudentAnswerSelection(pageId, activity.id, live.roundId);
            if (lastAnswerSelection.current?.questionNumber === question.questionNumber) lastAnswerSelection.current = null;
          }}
          onChange={(event) => {
            setAnswer(question.questionNumber, event.target.value);
            rememberAnswerSelection(question.questionNumber, event.currentTarget);
          }}
        />
      </label>
      <p className="mt-1 text-right text-xs text-[#758078]">答案去除前後空白後需為 1 到 2,000 個 Unicode 碼點</p>
      {question.groupNumber === null && (question.canSubmit && pendingAnswer === undefined || question.canRecall) ? <div className="mt-3 flex flex-wrap gap-2">
        {question.canSubmit && pendingAnswer === undefined ? <button type="button" disabled={busy || recovering} onClick={() => void submit([question.questionNumber])} className="min-h-10 rounded-lg bg-[#315c4b] px-4 text-sm font-bold text-white disabled:opacity-50">送出本題</button> : null}
        {question.canRecall ? <button type="button" disabled={busy || recovering} onClick={() => void recall(question.questionNumber)} className="min-h-10 rounded-lg border border-[#cdd8cd] px-4 text-sm font-semibold text-[#456351] disabled:opacity-50">收回並編輯</button> : null}
      </div> : null}
    </section>;
  };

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
    <div className="layout-scroll-region mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-auto pr-1" aria-label="本輪搶答題目與答案" role="region" tabIndex={0}>
      {questionUnits.map((unit) => {
        if (unit.groupNumber === null) {
          const question = unit.questions[0]!;
          return <article key={`question-${question.questionNumber}`} className="rounded-xl border border-[#e3e8e0] bg-white p-4">{renderQuestionFields(question, false)}</article>;
        }
        const lockedByReturn = unit.questions.some((question) => question.ownAnswer?.status === "returned" || question.returned);
        const canRecallGroup = !lockedByReturn && unit.questions.length > 0 && unit.questions.every((question) => question.canRecall);
        return <article key={`group-${unit.groupNumber}`} aria-label={`題組 ${unit.groupNumber}`} className="rounded-xl border border-[#b9cfbd] bg-white p-4">
          <h2 className="font-bold text-[#315c4b]">題組 {unit.groupNumber}</h2>
          <div className="mt-3 space-y-3">{unit.questions.map((question) => renderQuestionFields(question, lockedByReturn))}</div>
          {lockedByReturn ? <p role="status" className="mt-3 rounded-lg bg-[#fff2ec] px-3 py-2 text-sm text-[#8c452b]">此題組有答案已被老師退回，無法整組收回或重送。</p> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            {canRecallGroup ? <button type="button" disabled={busy || recovering} onClick={() => void recall(unit.questions[0]!.questionNumber)} className="min-h-10 rounded-lg border border-[#cdd8cd] px-4 text-sm font-semibold text-[#456351] disabled:opacity-50">收回題組 {unit.groupNumber} 並編輯</button> : null}
          </div>
        </article>;
      })}
    </div>
    <footer className="shrink-0 border-t border-[#edf0eb] pt-3">
      <p className="mb-2 text-xs leading-5 text-[#758078]">送出後答案會鎖定；仍在搶答期間可收回未被退回的答案。</p>
      <button type="button" disabled={busy || recovering || live.phase !== "rushing" || !live.questions.some((question) => question.canSubmit && pendingAcceptedAnswers[question.questionNumber] === undefined)} onClick={() => void submit()} className="min-h-11 w-full rounded-lg bg-[#244c3c] px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">一次送出所有已填答案</button>
    </footer>
  </StudentFrame>;
}

function StudentFrame({ groupCode, children }: { groupCode: string; children: ReactNode }) {
  return (
    <section className="flex h-full min-h-0 flex-1 flex-col gap-4 rounded-[28px] border border-[#e3e8e0] bg-white p-4 shadow-[0_18px_55px_rgba(39,59,48,0.08)] sm:p-6">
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

function makeQuestionUnits(questions: StudentLiveQuestionDto[]): Array<{ groupNumber: string | null; questions: StudentLiveQuestionDto[] }> {
  const units: Array<{ groupNumber: string | null; questions: StudentLiveQuestionDto[] }> = [];
  const groupUnits = new Map<string, { groupNumber: string; questions: StudentLiveQuestionDto[] }>();
  for (const question of questions) {
    if (question.groupNumber === null) {
      units.push({ groupNumber: null, questions: [question] });
      continue;
    }
    let unit = groupUnits.get(question.groupNumber);
    if (!unit) {
      unit = { groupNumber: question.groupNumber, questions: [] };
      groupUnits.set(question.groupNumber, unit);
      units.push(unit);
    }
    unit.questions.push(question);
  }
  return units;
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
