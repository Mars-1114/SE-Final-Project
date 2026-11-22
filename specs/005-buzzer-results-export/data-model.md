# Data Model: 005 - 搶答結果匯出

## Scope

匯出結果由既有目前活動、結束回合摘要及 Google Sheets 來源映射推導。新增的持久資料只記錄原始儲存格對應、最近一次成功輸出及需從不確定網路結果復原的 pending 操作。Google OAuth access token 不屬於持久資料。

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
- 新活動在建立時取得完整映射。舊 version 2 活動在可由相同 guidedNotesId 的目前教材重建時補值；刪題造成的缺項可在匯出前由授權來源重新掃描佔位符。無法取得來源文件或無法唯一重建時 fail closed，不猜測寫入位置。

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
| placeholderCount | non-negative integer | 本次實際更新為原始佔位符的題數。 |
| unchangedCount | non-negative integer | 目標格原本已等於本次欲寫入值、未送出更新的題數，不計入前兩項。 |

三個計數互斥且合計等於本次處理的題目數；值只包含數量與時間，不包含答案或儲存格內容。

| 欄位 | 型別 | 規則與用途 |
| --- | --- | --- |
| lastExportedAt | ISO timestamp or null | 最近一次成功確認匯出的時間。 |
| lastActivityRevision | string or null | 最近一次已確認匯出所用活動 revision。相同 revision 的重試可回傳既有操作結果。 |
| lastOperationId | string or null | 最近一次已完成匯出操作識別，用於安全處理該操作重試。 |
| lastOperationSummary | ExportSummary or null | 最近一次操作回應的數量摘要；只保存最新一筆，不形成歷史查詢。 |
| lastExportedValues | record by question number | 每題最近一次成功匯出值、worksheetTitle 及 cellAddress；值可為有效答案字串或原佔位符。用於重匯比對與偵測已移動的目標值。 |
| pendingOperation | PendingExport or null | 外部寫入尚待確認時保存的操作識別、snapshot revision、每個目標格的預期原值及欲寫入值。只供逾時回讀與安全重試。 |
| authorizationDocumentId | string or null | 僅記錄已成功授權的原始文件識別，不記錄 Google 帳號權杖或 refresh token。新活動的原文件不同時須取得相符文件授權。 |

### Pending Export

- 在外部 batchUpdate 前先將 pending 操作寫入加密 aggregate；若此儲存失敗則不得呼叫 Google。
- 包含 operationId、activityId、snapshot activityRevision、建立時間，以及每題目標位置、預期目前值與欲寫入的字串值。
- 使用者答案即使暫存在 pendingOperation 亦僅以 AES-256-GCM 加密資料保存；不得記錄、放入 SSE 或回傳完整待寫批次。
- Google 確認成功並再次保存 aggregate 後，更新 lastExportedValues、lastExportedAt、lastActivityRevision，並清除 pendingOperation。
- 若寫入結果逾時不明，透過相同文件授權讀回所有目標：全數等於欲寫入值時提交狀態；維持預期舊值時允許同一操作重試；混合或無法讀取則保留 pendingOperation 並要求教師檢查來源。

## Entity: Google File Authorization (Ephemeral)

Google Identity Services 短期 OAuth access token 僅在匯出手勢後取得，限 drive.file。Google Picker 需將權杖及 Google Cloud project number 傳入，以選取現有文件；被選檔案識別必須等於活動保存的 sourceDocumentId。取消、不同文件、過期權杖、撤銷權限或 Google 帳號沒有編輯權均拒絕寫入。

access token 只能在瀏覽器記憶體及一次受保護的同源 HTTP Authorization 標頭／伺服器記憶體中使用，不得保存至 aggregate、cookie、localStorage、sessionStorage、URL、錯誤回應或記錄。Google Picker API key、OAuth client ID 與 project number 為公開設定，不是秘密；透過環境變數供應並限制允許來源與 API。現有 GOOGLE_SHEETS_API_KEY 仍限 server-side 的 002 來源讀取。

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
      -> success response or timeout read-back reconciliation
      -> committed last-export state / safe retry / manual-review pending

任何在授權、phase、result revision、來源 mapping、儲存格衝突或 aggregate 寫入失敗時的拒絕均不得套用不完整的 Sheets batch。Google API 的原子批次不提供跨協作者的條件式 compare-and-swap；最後讀取與寫入間的外部同時編輯為明確保留風險。

