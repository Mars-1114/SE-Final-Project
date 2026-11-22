# Data Model: 005 - 搶答結果匯出

## Scope

匯出結果由既有目前活動、結束回合摘要及匯入時保存的 Google Sheets 映射推導。持久資料包含各活動的原始儲存格對應、最近匯出結果及依來源文件保存的待確認操作。Google OAuth 權杖只在記憶體使用。

## Entity: Buzzer Activity Source Snapshot

每次 002 匯入建立 003 活動時，活動保存匯出所需的原始來源映射，使來源教材題目日後遭刪除也能還原佔位符。

| 欄位 | 型別 | 規則與用途 |
| --- | --- | --- |
| activityId | string | 沿用既有活動識別。匯出只允許 currentActivityId 指向的活動。 |
| sourceDocumentId | string | 建立活動時從 Guided Notes 複製的原 Google Sheets 文件識別。不得由匯出請求任意指定。 |
| sourceTitle | string | 匯入時保存的文件名稱，供教師辨識與錯誤訊息使用；不作為文件識別。 |
| sourceMappings | AnswerAreaMapping[] | 每個原始 questionSnapshot 題目一筆；活動生命週期內不可因 current Guided Notes 刪題而刪除。 |
| sourceMappings[].questionNumber | string | 與活動題目快照中的題號相符，整份映射唯一。 |
| sourceMappings[].worksheetTitle | string | 002 動態解析的來源工作表名稱；寫入前需重新解析目前工作表識別。 |
| sourceMappings[].cellAddress | string | 002 解析的 A1 儲存格位置；若原填答區為合併格，沿用 002 解析出的左上方實際位置。 |
| sourceMappings[].placeholder | string | 匯入時原樣保存的填答標記，例如 $A2$；無有效答案或刪題後回填此文字。 |

### Mapping validation

- 每個 activity question number 恰有一個原始 mapping；多題對應同一儲存格時匯出前拒絕。
- 工作表名稱及儲存格位置來自原始 002 匯入解析，不使用範本固定列、欄、工作表或硬編碼座標。
- 活動來源文件識別、題號、worksheetTitle、cellAddress 及 placeholder 均需通過加密 aggregate 的形狀驗證。
- 新活動建立時保存完整映射。舊 v2 活動只可使用相同 guidedNotesId 與 sourceDocumentId 的匯入時保存映射，或等效匯入紀錄補值。現行文件掃描只供衝突診斷；缺少原始位置證據時指出題號並停止整批。

## Entity: Current Buzzer Result Snapshot

沿用 003 的 BuzzerActivityRecord、BuzzerRound、GroupSubmission 與 activity-summary 的計算結果，不另存一份可與活動分歧的 winner。

| 欄位 | 型別 | 規則與用途 |
| --- | --- | --- |
| phase | existing phase enum | 只有 round-ended 與 finished 可匯出。preparing、rushing、paused 一律拒絕。 |
| activityRevision | string | 匯出請求所見的權威活動 revision；提交時再次比對，避免使用過期結果。 |
| endedQuestionNumbers | string[] | 目前活動中已使用且所屬回合已結束的題目。尚未開始或未結束題目使用原佔位符。 |
| winner | BuzzerWinnerDto or null | 由既有活動摘要依 003 規則導出。非 null 時 answer 為保存的答案原文，groupCode 沿用既有值，例如 G01；不從學生端資料重建。 |
| desiredCellValue | string | 有 winner 時為 answer + 底線 + groupCode，例如 答案_G01；沒有 winner 或題目已刪除時為原 placeholder。以明確文字值寫入，答案開頭的等號等符號不可被解讀為公式。 |

答案值只從伺服器保存的目前有效 winner 取得。退回後使用 003 的遞補 winner；沒有有效候選時為 null。學生 DTO 及 SSE 不攜帶匯出資訊。

## Entity: Buzzer Result Export State

隸屬於一個活動並存於加密 ClassroomAggregate 的目前狀態，不提供歷史查詢。

### Export Summary

| 欄位 | 型別 | 規則與用途 |
| --- | --- | --- |
| exportedAt | ISO timestamp | 本次匯出已確認成功的時間。 |
| writtenResultCount | non-negative integer | 本次實際更新為有效答案與組別的題數。 |
| placeholderCount | non-negative integer | 匯出後為原佔位符的題數，包含未變更與恢復佔位符的題目。 |
| unchangedResultCount | non-negative integer | 已符合本次有效答案與組別、因此未送出更新的題數。 |

三個計數互斥且合計等於本次處理的題目數；值只包含數量與時間，不包含答案或儲存格內容。

| 欄位 | 型別 | 規則與用途 |
| --- | --- | --- |
| lastExportedAt | ISO timestamp or null | 最近一次成功確認匯出的時間。 |
| lastActivityRevision | string or null | 最近一次已確認匯出所用活動 revision。相同 revision 的重試可回傳既有操作結果。 |
| lastOperationId | string or null | 最近一次已確認結果的操作識別；綁定原教師、活動與請求 revision。相同請求可重播原摘要。 |
| lastOperationSummary | ExportSummary or null | 僅保存最近一次操作的摘要；`writeSettlement` 由文件待確認狀態即時計算，不凍結於摘要中。 |
| completedOperationIds | set of string | 目前活動所有已確認操作的識別，與最近摘要於同一加密更新保存；辨識過期重試用，不保存舊摘要或舊格值。活動被取代後可丟棄識別清單，舊 activityId 由現行活動驗證拒絕。 |
| lastExportedValues | record by question number | 每題最近一次成功匯出值、worksheetTitle 及 cellAddress；值可為有效答案字串或原佔位符。用於重匯比對與偵測已移動的目標值。 |
| pendingOperation | 依來源文件關聯的 PendingExport | 舊操作仍可能套用時，同一來源文件的後續寫入均須等待。 |
| sourceDocumentId | string | 活動原始來源文件識別。文件授權由伺服器記憶體綁定，無持久授權欄位。 |

## Entity: Pending Export

每份來源文件最多一筆，保存於加密 aggregate，獨立於目前活動指標。活動被替換或程序重啟後仍保留。

| 欄位 | 規則 |
| --- | --- |
| sourceDocumentId、operationId、activityId、activityRevision、teacherIdentity | 來源文件與原操作的不可變識別。僅原老師可重試讀回目前活動的原操作。 |
| targetValues | 本次所有目標的原地址、寫入前值與預定值，用於回讀與摘要。 |
| readBackStatus | 未確認、符合預定值、維持舊值、混合或無法讀取；格值確認可先更新原活動的成功摘要。 |
| writeSettlement | 尚可能套用、已明確套用或已明確拒絕。只在明確結束後解除同文件的寫入限制。查詢端點只讀取該狀態，重啟後仍可使用。 |

送件前先原子保存待確認操作，保存失敗就停止。以原操作識別更新最新 aggregate 的匯出欄位，保留期間新增的退回、回合或活動資料。等待逾時時繼續收原上游結果；傳輸失敗、程序重啟或單次回讀仍不足以證明原批次已結束。相同操作可重試回讀。原批次確認未套用後，任何實際重送均須重新驗證目前活動版本與目標位置。

## Entity: Google File Authorization (Ephemeral)

以本機教師識別、activityId、sourceDocumentId 做為綁定鍵。伺服器交換一次性授權碼，暫存 access token、expiresAt、一次性選檔嘗試識別及啟用狀態。Picker 確認選取原文件後，由伺服器驗證 Drive 編輯能力才啟用；取消、選錯、過期、活動替換、登出或撤銷時清除對應狀態。短期待選權杖只在 Picker 期間於同源教師頁記憶體使用，完成後清除。正式匯出只用伺服器的綁定。權杖、授權碼、client secret 及 Google 回應不得記錄；refresh token 不保存。

## Entity Relationships

- BuzzerActivity 1 對多 BuzzerRound；round submissions 推導出每個活動題目的目前成功答案。
- BuzzerActivity 1 對多 AnswerAreaMapping；映射在活動中不可變，和 current Guided Notes 題目清單分離。
- BuzzerActivity 1 對 0 或 1 BuzzerResultExportState；每次成功匯出替換最近輸出狀態，不建立歷史頁。
- AnswerAreaMapping 指向 BuzzerActivity.sourceDocumentId 中的一個工作表與儲存格。
- Current Buzzer Result Snapshot 決定每個 AnswerAreaMapping 的欲寫入文字；沒有 winner 時使用該 mapping 的原始 placeholder。

## State Transitions

    idle
      -> authorization required or reusable Google file grant
      -> authorized, source file ID matches
      -> result snapshot and all cell mappings validated
      -> pending operation persisted
      -> atomic Google Sheets batch submitted
      -> definite upstream response or bounded read-back after UI timeout
      -> confirm observed values separately from upstream settlement
      -> same-document writes resume only after definitive settlement

任何在授權、phase、result revision、來源 mapping、儲存格衝突或 aggregate 寫入失敗時的拒絕均不得套用不完整的 Sheets batch。Google API 的原子批次不提供跨協作者的條件式 compare-and-swap；最後讀取與寫入間的外部同時編輯為明確保留風險。

