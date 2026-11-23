import type { GuidedNotesFormatError, GuidedNotesSourceLocation } from "../../shared/guided-notes-contracts.js";
import type { GoogleSheetsWorkbook } from "./google-sheets-reader.js";

export interface ParsedGuidedNotesQuestion {
  number: string;
  text: string;
  groupNumber: string | null;
  questionLocation: GuidedNotesSourceLocation;
  answerArea: { questionNumber: string; location: GuidedNotesSourceLocation };
}

export type MarkerParseResult =
  | { valid: true; sourceTitle: string; questions: ParsedGuidedNotesQuestion[] }
  | { valid: false; errors: GuidedNotesFormatError[] };

interface LocatedMarker extends GuidedNotesSourceLocation {
  number: string;
  kind: "Q" | "A";
  groupNumber?: string;
  text?: string;
}

interface ParsedMarker {
  number: string;
  kind: "Q" | "A";
  groupNumber?: string;
  text?: string;
}

const QUESTION_NUMBER = /^[1-9][0-9]*$/;

/** Scan every worksheet and cell; all coordinates are derived from this response. */
export function parseGuidedNotesWorkbook(workbook: GoogleSheetsWorkbook): MarkerParseResult {
  const questions = new Map<string, LocatedMarker[]>();
  const answers = new Map<string, LocatedMarker[]>();
  const errors: GuidedNotesFormatError[] = [];
  const sheets = workbook.sheets ?? [];

  for (const sheet of sheets) {
    const worksheetTitle = sheet.properties?.title ?? "未命名工作表";
    const merged = sheet.merges ?? [];
    for (const grid of sheet.data ?? []) {
      const firstRowIndex = grid.startRow ?? 0;
      const firstColumnIndex = grid.startColumn ?? 0;
      for (let localRow = 0; localRow < (grid.rowData ?? []).length; localRow += 1) {
        const rowIndex = firstRowIndex + localRow;
        const cells = grid.rowData?.[localRow]?.values ?? [];
        for (let localColumn = 0; localColumn < cells.length; localColumn += 1) {
          const columnIndex = firstColumnIndex + localColumn;
          if (isNonAnchorMergedCell(rowIndex, columnIndex, merged)) continue;
          const value = cells[localColumn]?.userEnteredValue;
          const text = value?.stringValue;
          if (typeof text !== "string" || !text.includes("$")) continue;
          const location = { worksheetTitle, cellAddress: toA1(rowIndex, columnIndex) };
          scanCell(text, location, questions, answers, errors);
        }
      }
    }
  }

  const groups = new Map<string, Map<string, LocatedMarker>>();
  for (const [number, found] of questions) {
    if (found.length > 1) {
      for (const duplicate of found.slice(1)) {
        errors.push(formatError(duplicate, `題號 ${number} 的題目標記重複。`, "每個題號只保留一個題目標記。"));
      }
    }
    if (!answers.has(number)) {
      const source = found[0]!;
      errors.push(formatError(source, `題號 ${number} 找不到對應的填答區。`, `新增一個相同題號的 $A${number}$ 填答區標記。`));
    }
    for (const marker of found) {
      if (!marker.groupNumber) continue;
      const members = groups.get(marker.groupNumber) ?? new Map<string, LocatedMarker>();
      if (!members.has(number)) members.set(number, marker);
      groups.set(marker.groupNumber, members);
    }
  }
  for (const [groupNumber, members] of groups) {
    if (members.size < 2) {
      const marker = members.values().next().value as LocatedMarker | undefined;
      if (marker) {
        errors.push({
          ...marker,
          reason: `題組 ${groupNumber} 只有 ${members.size} 題，至少需要兩題。`,
          correctionHint: `為題組 ${groupNumber} 增加另一個不同題號的題目，或改用單題標記 $Q${marker.number}_題目$。`,
        });
      }
    }
  }
  for (const [number, found] of answers) {
    if (found.length > 1) {
      for (const duplicate of found.slice(1)) {
        errors.push(formatError(duplicate, `題號 ${number} 的填答區標記重複。`, "每個題號只保留一個填答區標記。"));
      }
    }
    if (!questions.has(number)) {
      const source = found[0]!;
      errors.push(formatError(source, `題號 ${number} 的填答區沒有對應題目。`, `新增相同題號的 $Q${number}_題目$ 標記，或移除此填答區。`));
    }
  }

  const pairedNumbers = [...questions.keys()].filter((number) => questions.get(number)?.length === 1 && answers.get(number)?.length === 1);
  if (errors.length === 0 && pairedNumbers.length === 0) {
    const firstSheet = sheets[0]?.properties?.title ?? "工作表";
    errors.push({
      worksheetTitle: firstSheet,
      cellAddress: "未定位",
      reason: "找不到完整配對的題目與填答區。",
      correctionHint: "至少加入一組格式正確且題號相同的 $Q<題號>_<題目>$ 與 $A<題號>$ 標記。",
    });
  }

  if (errors.length > 0) return { valid: false, errors: deduplicateErrors(errors) };
  pairedNumbers.sort(compareCanonicalDecimalStrings);
  const parsedQuestions = pairedNumbers.map((number) => {
    const question = questions.get(number)![0]!;
    const answer = answers.get(number)![0]!;
    return {
      number,
      text: question.text!,
      groupNumber: question.groupNumber ?? null,
      questionLocation: { worksheetTitle: question.worksheetTitle, cellAddress: question.cellAddress },
      answerArea: {
        questionNumber: number,
        location: { worksheetTitle: answer.worksheetTitle, cellAddress: answer.cellAddress },
      },
    };
  });
  return { valid: true, sourceTitle: workbook.properties?.title?.trim() || "未命名 Guided Notes", questions: parsedQuestions };
}

function scanCell(
  value: string,
  location: GuidedNotesSourceLocation,
  questions: Map<string, LocatedMarker[]>,
  answers: Map<string, LocatedMarker[]>,
  errors: GuidedNotesFormatError[],
): void {
  const markerStarts: number[] = [];
  for (let index = 0; index < value.length - 1; index += 1) {
    if (value[index] === "$" && /^[GQA]$/i.test(value[index + 1]!)) markerStarts.push(index);
  }

  for (const start of markerStarts) {
    const close = value.indexOf("$", start + 1);
    const body = value.slice(start + 1, close < 0 ? value.length : close);
    if (close < 0) {
      errors.push({
        ...location,
        ...(recoverNumber(body) ? { questionNumber: recoverNumber(body) } : {}),
        reason: "標記不完整，可能缺少結尾的 $ 或被拆到不同儲存格。",
        correctionHint: "將完整標記放在同一個儲存格，並補齊開頭與結尾的 $。",
      });
      continue;
    }

    // A Q/A start where the current token would close is nested unless there
    // are two dollars (close, then open) separating the adjacent markers.
    if (/^[GQA]$/i.test(value[close + 1] ?? "")) {
      errors.push({
        ...location,
        ...(recoverNumber(body) ? { questionNumber: recoverNumber(body) } : {}),
        ...(recoverGroupNumber(body) ? { groupNumber: recoverGroupNumber(body) } : {}),
        reason: "標記不可巢狀或拆分。",
        correctionHint: "每個題目或填答區標記須完整、分開放置。",
      });
      continue;
    }

    const parsed = parseMarkerBody(body);
    if (!parsed) {
      errors.push({
        ...location,
        ...(recoverNumber(body) ? { questionNumber: recoverNumber(body) } : {}),
        ...(recoverGroupNumber(body) ? { groupNumber: recoverGroupNumber(body) } : {}),
        reason: "題目或填答區標記格式錯誤。",
        correctionHint: "使用完整的 $G<題組號>_Q<題號>_<題目>$、$Q<題號>_<題目>$ 或 $A<題號>$，並讓整個標記位於同一個儲存格。",
      });
      continue;
    }
    const marker: LocatedMarker = { ...location, ...parsed };
    const target = parsed.kind === "Q" ? questions : answers;
    const list = target.get(parsed.number) ?? [];
    list.push(marker);
    target.set(parsed.number, list);
  }

  // Keep reporting a marker whose opening dollar was split away, while plain
  // currency text such as "$5" remains ordinary cell content.
  if (markerStarts.length === 0) {
    const trimmed = value.trim();
    if (/^\$?[GQA][^$]*\$$/i.test(trimmed)) {
      const body = trimmed.replace(/^\$?/, "").slice(0, -1);
      const number = recoverNumber(body);
      errors.push({
        ...location,
        ...(number ? { questionNumber: number } : {}),
        ...(recoverGroupNumber(body) ? { groupNumber: recoverGroupNumber(body) } : {}),
        reason: "標記不完整，可能缺少開頭的 $ 或被拆到不同儲存格。",
        correctionHint: "將完整標記放在同一個儲存格，並補齊開頭與結尾的 $。",
      });
    }
  }
}

function parseMarkerBody(body: string): ParsedMarker | undefined {
  const groupedQuestion = body.match(/^G([^_]*)_Q([^_]*)_([\s\S]+)$/);
  if (groupedQuestion) {
    const rawGroupNumber = groupedQuestion[1]!;
    const rawQuestionNumber = groupedQuestion[2]!;
    const text = groupedQuestion[3]!.trim();
    if (!QUESTION_NUMBER.test(rawGroupNumber) || !QUESTION_NUMBER.test(rawQuestionNumber) ||
      !text || text.includes("$") || text.includes("\u0000")) return undefined;
    return { kind: "Q", number: rawQuestionNumber, groupNumber: rawGroupNumber, text };
  }
  const question = body.match(/^Q([^_]*)_([\s\S]+)$/);
  if (question) {
    const rawNumber = question[1]!;
    const text = question[2]!.trim();
    if (!QUESTION_NUMBER.test(rawNumber) || !text || text.includes("$") || text.includes("\u0000")) return undefined;
    return { kind: "Q", number: rawNumber, text };
  }
  const answer = body.match(/^A([^\s]*)$/);
  if (answer) {
    const rawNumber = answer[1]!;
    if (!QUESTION_NUMBER.test(rawNumber)) return undefined;
    return { kind: "A", number: rawNumber };
  }
  return undefined;
}

function recoverNumber(body: string): string | undefined {
  const candidate = body.match(/^(?:G[^_]*_)?Q([1-9][0-9]*)(?:_|$)|^A([1-9][0-9]*)(?:_|$)/)?.slice(1).find(Boolean);
  return candidate && QUESTION_NUMBER.test(candidate) ? candidate : undefined;
}

function recoverGroupNumber(body: string): string | undefined {
  const candidate = body.match(/^G([1-9][0-9]*)_Q/)?.[1];
  return candidate && QUESTION_NUMBER.test(candidate) ? candidate : undefined;
}

function formatError(marker: LocatedMarker, reason: string, correctionHint: string): GuidedNotesFormatError {
  return {
    worksheetTitle: marker.worksheetTitle,
    cellAddress: marker.cellAddress,
    questionNumber: marker.number,
    ...(marker.groupNumber ? { groupNumber: marker.groupNumber } : {}),
    reason,
    correctionHint,
  };
}

function compareCanonicalDecimalStrings(left: string, right: string): number {
  if (left.length !== right.length) return left.length - right.length;
  return left === right ? 0 : left < right ? -1 : 1;
}

function toA1(rowIndex: number, columnIndex: number): string {
  let value = columnIndex + 1;
  let column = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    column = String.fromCharCode(65 + remainder) + column;
    value = Math.floor((value - 1) / 26);
  }
  return `${column}${rowIndex + 1}`;
}

function isNonAnchorMergedCell(
  rowIndex: number,
  columnIndex: number,
  merges: Array<{ startRowIndex?: number; endRowIndex?: number; startColumnIndex?: number; endColumnIndex?: number }>,
): boolean {
  return merges.some((merge) => {
    const startRow = merge.startRowIndex ?? 0;
    const startColumn = merge.startColumnIndex ?? 0;
    return rowIndex >= startRow && rowIndex < (merge.endRowIndex ?? startRow + 1) &&
      columnIndex >= startColumn && columnIndex < (merge.endColumnIndex ?? startColumn + 1) &&
      (rowIndex !== startRow || columnIndex !== startColumn);
  });
}

function deduplicateErrors(errors: GuidedNotesFormatError[]): GuidedNotesFormatError[] {
  const seen = new Set<string>();
  return errors.filter((error) => {
    const key = `${error.worksheetTitle}\u0000${error.cellAddress}\u0000${error.questionNumber ?? ""}\u0000${error.reason}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
