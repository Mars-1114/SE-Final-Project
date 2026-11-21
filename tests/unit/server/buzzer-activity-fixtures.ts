import type { CurrentGuidedNotesRecord } from "../../../src/server/guided-notes/encrypted-guided-notes-store.js";

export const SYNTHETIC_GROUPS = ["G01", "G02"] as const;

export function makeGuidedNotesFixture(questionCount = 3): CurrentGuidedNotesRecord {
  return {
    id: "note-synthetic",
    name: "合成學習單",
    sourceDocumentId: "synthetic-document-id",
    sourceTitle: "合成來源",
    importedAt: "2026-11-20T00:00:00.000Z",
    questions: Array.from({ length: questionCount }, (_, index) => {
      const number = String(index + 1);
      return {
        number,
        text: `合成題目 ${number}`,
        questionLocation: { worksheetTitle: "合成工作表", cellAddress: `A${index + 1}` },
        answerArea: {
          questionNumber: number,
          location: { worksheetTitle: "合成答案", cellAddress: `B${index + 1}` },
        },
      };
    }),
  };
}

export function makeActivityFixture(note: CurrentGuidedNotesRecord = makeGuidedNotesFixture()) {
  return {
    id: "activity-synthetic",
    revision: "activity-view-1",
    phaseRevision: "activity-phase-1",
    guidedNotesId: note.id,
    guidedNotesName: note.name,
    questionSnapshot: note.questions.map((question, index) => ({
      questionNumber: question.number,
      text: question.text,
      displayOrder: index + 1,
    })),
    usedQuestionNumbers: [],
    phase: "preparing" as const,
    currentRoundId: null,
    createdAt: "2026-11-20T00:00:00.000Z",
    finalizedAt: null,
    rounds: [],
  };
}

export function makeRoundFixture(questionNumbers = ["1"], remainingMs = 60_000) {
  return {
    id: "round-synthetic",
    questionNumbers,
    durationMinutes: Math.max(1, Math.ceil(remainingMs / 60_000)),
    status: "running" as const,
    remainingAtCheckpointMs: remainingMs,
    checkpointedAt: "2026-11-20T00:00:00.000Z",
    startedAt: "2026-11-20T00:00:00.000Z",
    endedAt: null,
    submissions: [],
    operations: [],
  };
}

export function makeClassroomAggregate(note: CurrentGuidedNotesRecord = makeGuidedNotesFixture()) {
  const activity = makeActivityFixture(note);
  return {
    formatVersion: 2 as const,
    classroomRevision: "classroom-revision-1",
    guidedNotesState: { revision: "note-revision-1", currentNote: note },
    currentActivityId: activity.id,
    activities: [activity],
  };
}

export function makeControllableClock(initial = 0) {
  let current = initial;
  return {
    now: () => current,
    advance: (milliseconds: number) => { current += milliseconds; return current; },
    set: (milliseconds: number) => { current = milliseconds; },
  };
}
