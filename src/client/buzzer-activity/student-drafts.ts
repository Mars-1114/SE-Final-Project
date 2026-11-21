export interface StudentDraftRecord {
  pageId: string;
  activityId: string;
  roundId: string;
  answersByQuestion: Record<string, string>;
}

const DRAFT_PREFIX = "buzzer-activity-draft:";

export function saveStudentDraft(draft: StudentDraftRecord, storage: Storage = window.sessionStorage): void {
  if (!draft.pageId || !draft.activityId || !draft.roundId || !isAnswersMap(draft.answersByQuestion)) return;
  const entries = Object.fromEntries(Object.entries(draft.answersByQuestion).filter(([, answer]) => answer.length > 0));
  const key = draftKey(draft.pageId, draft.activityId, draft.roundId);
  try {
    if (Object.keys(entries).length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify({ ...draft, answersByQuestion: entries } satisfies StudentDraftRecord));
  } catch {
    // Drafts are best-effort and never move to server storage.
  }
}

export function loadStudentDraft(
  pageId: string,
  activityId: string,
  roundId: string,
  storage: Storage = window.sessionStorage,
): StudentDraftRecord | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(draftKey(pageId, activityId, roundId)) ?? "null");
    if (!isRecord(value) || value.pageId !== pageId || value.activityId !== activityId ||
      value.roundId !== roundId || !isAnswersMap(value.answersByQuestion)) return null;
    return { pageId, activityId, roundId, answersByQuestion: value.answersByQuestion };
  } catch {
    return null;
  }
}

export function clearStudentDraft(pageId: string, activityId: string, roundId: string, storage: Storage = window.sessionStorage): void {
  try { storage.removeItem(draftKey(pageId, activityId, roundId)); }
  catch { /* Storage may be disabled by browser policy. */ }
}

export function clearStudentDraftsForPage(pageId: string, storage: Storage = window.sessionStorage): void {
  clearMatchingDrafts(storage, (key) => key.startsWith(`${DRAFT_PREFIX}${encodeURIComponent(pageId)}:`));
}

export function clearAllStudentDrafts(storage: Storage = window.sessionStorage): void {
  clearMatchingDrafts(storage, (key) => key.startsWith(DRAFT_PREFIX));
}

function draftKey(pageId: string, activityId: string, roundId: string): string {
  return `${DRAFT_PREFIX}${encodeURIComponent(pageId)}:${encodeURIComponent(activityId)}:${encodeURIComponent(roundId)}`;
}

function clearMatchingDrafts(storage: Storage, matches: (key: string) => boolean): void {
  try {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && matches(key)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Draft cleanup is best-effort; inaccessible storage must not block sign-in.
  }
}

function isAnswersMap(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.entries(value).every(([questionNumber, answer]) =>
    /^[1-9][0-9]*$/.test(questionNumber) && typeof answer === "string");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
