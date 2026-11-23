import { describe, expect, it } from "vitest";
import {
  buildQuestionGroupSampleWorkbook,
  buildSheetsApiWorkbook,
  formulaCell,
  malformedQuestionGroupMarkers,
  questionGroupSampleCells,
  stringCell,
} from "./guided-notes-fixtures.js";
import { parseGuidedNotesWorkbook } from "../../../src/server/guided-notes/marker-parser.js";

describe("parseGuidedNotesWorkbook", () => {
  it.each([
    ["empty workbook", []],
    ["general text only", [stringCell("頁面", 7, 12, "課程筆記與一般說明")]],
    ["answer only", [stringCell("頁面", 3, 2, "$A1$")]],
    ["question only", [stringCell("頁面", 4, 5, "$Q1_題目$")]],
  ])("rejects %s without creating a partial result", (_label, cells) => {
    expect(parseGuidedNotesWorkbook(buildSheetsApiWorkbook(cells))).toMatchObject({ valid: false });
  });

  it("does not invent a cell address when the workbook contains no markers", () => {
    const result = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([]));
    expect(result).toMatchObject({ valid: false, errors: [{ worksheetTitle: "Sheet1", cellAddress: "未定位" }] });
  });

  it.each([
    "$Q0_零號$", "$Q01_前置零$", "$Q-1_負數$", "$Q1.5_小數$", "$Qabc_文字$",
    "$Q2_$", "$Q3缺底線$", "$Q4_缺尾端", "$Q5_跨格開頭$", "Q6_跨格尾端$", "$Q7_題目$多餘分隔",
  ])("reports malformed markers at their actual cell: %s", (marker) => {
    const result = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([
      stringCell("移動後", 23, 27, marker),
      stringCell("移動後", 25, 28, "$A9$"),
    ]));
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.errors.some((error) => error.worksheetTitle === "移動後" && error.cellAddress === "AB24")).toBe(true);
    }
  });

  it("collects duplicate, missing and extra markers with recoverable source locations", () => {
    const result = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([
      stringCell("一", 1, 2, "$Q1_第一題$"),
      stringCell("二", 9, 11, "$Q1_重複題$"),
      stringCell("二", 15, 4, "$A2$"),
    ]));
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.errors).toEqual(expect.arrayContaining([
        expect.objectContaining({ worksheetTitle: "二", cellAddress: "L10", questionNumber: "1" }),
        expect.objectContaining({ worksheetTitle: "一", cellAddress: "C2", questionNumber: "1" }),
        expect.objectContaining({ worksheetTitle: "二", cellAddress: "E16", questionNumber: "2" }),
      ]));
    }
  });

  it("supports same-cell markers, newlines, underscores, cross-sheet positions, sparse rows and large decimal IDs", () => {
    const numbers = ["9007199254740993", "10", "2", "9007199254740992"];
    const cells = [
      stringCell("答案先出現", 100, 32, `$A${numbers[0]}$`),
      stringCell("答案先出現", 3, 26, `$Q${numbers[1]}_第二_題\n第二行$$A${numbers[1]}$`),
      stringCell("其他工作表", 50, 1, `$Q${numbers[2]}_第一題$`),
      stringCell("其他工作表", 4, 8, `$A${numbers[2]}$`),
      stringCell("答案先出現", 77, 5, `$Q${numbers[0]}_第四題$`),
      stringCell("其他工作表", 18, 14, `$Q${numbers[3]}_第三題$`),
      stringCell("答案先出現", 71, 21, `$A${numbers[3]}$`),
    ];
    const result = parseGuidedNotesWorkbook(buildSheetsApiWorkbook(cells, { worksheetTitles: ["空白表", "答案先出現", "其他工作表"] }));
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.questions.map((question) => question.number)).toEqual([
        "2", "10", "9007199254740992", "9007199254740993",
      ]);
      expect(result.questions[1]?.text).toBe("第二_題\n第二行");
      expect(result.questions[3]?.answerArea.location).toEqual({ worksheetTitle: "答案先出現", cellAddress: "AG101" });
    }
  });

  it("preserves non-BMP question text and uses the actual marker syntax in repair hints", () => {
    const valid = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([
      stringCell("內容", 0, 0, "課程🙂 $Q7_認知🤔題目$"),
      stringCell("內容", 1, 0, "$A7$"),
    ]));
    expect(valid.valid).toBe(true);
    if (valid.valid) expect(valid.questions[0]?.text).toBe("認知🤔題目");

    const missingAnswer = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([
      stringCell("錯誤", 4, 2, "$Q3_缺少填答區$"),
    ]));
    expect(missingAnswer.valid).toBe(false);
    if (!missingAnswer.valid) {
      expect(missingAnswer.errors).toContainEqual(expect.objectContaining({
        cellAddress: "C5",
        correctionHint: "新增一個相同題號的 $A3$ 填答區標記。",
      }));
    }

    const missingQuestion = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([
      stringCell("錯誤", 8, 6, "$A4$"),
    ]));
    expect(missingQuestion.valid).toBe(false);
    if (!missingQuestion.valid) {
      expect(missingQuestion.errors).toContainEqual(expect.objectContaining({
        cellAddress: "G9",
        correctionHint: "新增相同題號的 $Q4_題目$ 標記，或移除此填答區。",
      }));
    }
  });

  it.each([
    "$Q1_題目 $A1$$",
    "$Q1_$A1$$",
    "$A1_$Q1_題目$$",
  ])("rejects nested Q/A marker delimiters: %s", (marker) => {
    const result = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([
      stringCell("巢狀標記", 0, 0, marker),
    ]));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.errors.length).toBeGreaterThan(0);
  });

  it("rejects a complete-looking outer question containing a nested Q marker even when both answers exist", () => {
    const result = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([
      stringCell("巢狀標記", 7, 3, "$Q1_外層題目 $Q2_巢狀題目$"),
      stringCell("填答區", 9, 2, "$A1$"),
      stringCell("填答區", 10, 2, "$A2$"),
    ]));
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.errors).toContainEqual(expect.objectContaining({
        worksheetTitle: "巢狀標記",
        cellAddress: "D8",
        questionNumber: "1",
        reason: "標記不可巢狀或拆分。",
      }));
    }
  });

  it("finds a valid Q marker after ordinary currency text in the same cell", () => {
    const result = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([
      stringCell("題目與金額", 2, 4, "材料費 $5 美元，請回答：$Q7_理解題目$"),
      stringCell("其他位置", 12, 1, "$A7$"),
    ]));
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.questions).toMatchObject([{ number: "7", text: "理解題目" }]);
      expect(result.questions[0]?.questionLocation).toEqual({ worksheetTitle: "題目與金額", cellAddress: "E3" });
    }
  });

  it("uses absolute worksheet row and column offsets from a partial GridData response", () => {
    const result = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([
      stringCell("偏移分頁", 4, 4, "$Q8_位於 E5$"),
      stringCell("偏移分頁", 4, 5, "$Q8_合併區重複標記$"),
      stringCell("偏移分頁", 5, 6, "$A8$"),
    ], {
      gridStartRowIndex: 4,
      gridStartColumnIndex: 4,
      merges: [{ worksheetTitle: "偏移分頁", startRowIndex: 4, endRowIndex: 5, startColumnIndex: 4, endColumnIndex: 6 }],
    }));
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.questions[0]?.questionLocation.cellAddress).toBe("E5");
      expect(result.questions[0]?.answerArea.location.cellAddress).toBe("G6");
    }

    const invalid = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([
      stringCell("偏移分頁", 4, 4, "$Q9_缺少填答區$"),
    ], { gridStartRowIndex: 4, gridStartColumnIndex: 4 }));
    expect(invalid.valid).toBe(false);
    if (!invalid.valid) {
      expect(invalid.errors).toContainEqual(expect.objectContaining({ cellAddress: "E5", questionNumber: "9" }));
    }
  });

  it("ignores formula results, counts only merged anchors and derives dynamic locations", () => {
    const workbook = buildSheetsApiWorkbook([
      formulaCell("變動位置", 11, 25, '="$Q8_公式$"'),
      stringCell("變動位置", 12, 25, "$Q8_題目$") ,
      stringCell("變動位置", 15, 25, "$A8$"),
    ], {
      merges: [{ worksheetTitle: "變動位置", startRowIndex: 12, endRowIndex: 14, startColumnIndex: 25, endColumnIndex: 27 }],
    });
    const result = parseGuidedNotesWorkbook(workbook);
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.questions).toHaveLength(1);
      expect(result.questions[0]?.questionLocation.cellAddress).toBe("Z13");
      expect(result.questions[0]?.answerArea.location.cellAddress).toBe("Z16");
    }
  });

  it("parses the six-question mixed sample and keeps nonadjacent groups distinct", () => {
    const result = parseGuidedNotesWorkbook(buildQuestionGroupSampleWorkbook());

    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.questions).toHaveLength(6);
    expect(result.questions.map(({ number, groupNumber, answerArea }) => [number, groupNumber, answerArea.questionNumber])).toEqual([
      ["1", "1", "1"], ["2", "1", "2"], ["3", "2", "3"],
      ["4", "2", "4"], ["5", null, "5"], ["6", null, "6"],
    ]);
    expect(result.questions[0]?.questionLocation).toMatchObject({ worksheetTitle: "內容甲", cellAddress: "B2" });
    expect(result.questions[1]?.questionLocation).toMatchObject({ worksheetTitle: "內容甲", cellAddress: "D9" });
  });

  it.each([
    ["group/single question-number collision", ["$G1_Q1_組題一$", "$G1_Q2_組題二$", "$Q1_同號單題$"], ["$A1$", "$A2$"]],
    ["duplicate question number inside a group", ["$G1_Q1_組題一$", "$G1_Q1_組題一重複$"] , ["$A1$"]],
  ])("rejects %s without producing partial questions", (_label, questionMarkers, answerMarkers) => {
    const questions = questionMarkers.map((marker, index) => stringCell("題目", index, 0, marker));
    const answers = answerMarkers.map((marker, index) => stringCell("作答", index, 0, marker));
    const result = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([...questions, ...answers]));
    expect(result.valid).toBe(false);
  });

  it.each([
    malformedQuestionGroupMarkers.leadingZeroGroup,
    malformedQuestionGroupMarkers.zeroQuestion,
    malformedQuestionGroupMarkers.malformedSeparators,
    malformedQuestionGroupMarkers.missingClose,
    malformedQuestionGroupMarkers.emptyText,
    "$G0_Q1_零號題組$",
    "$G1_Q01_題號前置零$",
    "$Gabc_Q2_非數字題組$",
  ])("rejects malformed group marker %s at its actual cell", (marker) => {
    const result = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([
      stringCell("題組格式", 12, 5, marker),
      stringCell("作答區", 0, 0, "$A1$"),
      stringCell("作答區", 1, 0, "$A2$"),
    ]));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.errors.some((error) => error.worksheetTitle === "題組格式" && error.cellAddress === "F13")).toBe(true);
  });

  it("rejects a one-member group and points to the group marker", () => {
    const result = parseGuidedNotesWorkbook(buildSheetsApiWorkbook([
      stringCell("單題組", 4, 1, malformedQuestionGroupMarkers.singleMember),
      stringCell("答案", 4, 2, "$A9$"),
    ]));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.errors).toContainEqual(expect.objectContaining({ worksheetTitle: "單題組", cellAddress: "B5" }));
  });

  it("rejects missing, orphaned, and duplicate answer areas for grouped questions", () => {
    const cases = [
      [stringCell("題目", 0, 0, "$G3_Q1_第一題$"), stringCell("題目", 1, 0, "$G3_Q2_第二題$")],
      [stringCell("題目", 0, 0, "$G3_Q1_第一題$"), stringCell("題目", 1, 0, "$G3_Q2_第二題$"), stringCell("答案", 1, 1, "$A1$"), stringCell("答案", 2, 1, "$A2$"), stringCell("答案", 3, 1, "$A3$")],
      [stringCell("題目", 0, 0, "$G3_Q1_第一題$"), stringCell("題目", 1, 0, "$G3_Q2_第二題$"), stringCell("答案", 1, 1, "$A1$"), stringCell("答案", 2, 1, "$A1$")],
    ];
    for (const cells of cases) expect(parseGuidedNotesWorkbook(buildSheetsApiWorkbook(cells)).valid).toBe(false);
  });

  it("retains ordinary worksheet content and pairs group answers only by globally unique number", () => {
    const cells = questionGroupSampleCells();
    cells.push(stringCell("一般說明", 20, 0, "題組 1 與題組 2 依題組號分組，不是標記。"));
    const result = parseGuidedNotesWorkbook(buildSheetsApiWorkbook(cells));
    expect(result.valid).toBe(true);
  });
});
