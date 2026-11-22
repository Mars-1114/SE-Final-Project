# Contract Delta: 005 - 搶答結果匯出

此文件擴充 [003 Buzzer Activity API Contract](../../003-buzzer-activity/contracts/buzzer-activity-api.md)。沿用原 teacher page-bound session、目前活動權威狀態與 revision-only SSE。新增 teacher-only 匯出路徑，不新增學生 DTO 欄位、不新增 answer-bearing SSE、不改 003 的回合、順位或退回規則。所有自製介面與錯誤訊息使用繁體中文及臺灣用語。

## Google 文件授權

- 使用者先以既有本機教師帳號登入；Google 帳號僅用於授權來源文件編輯，不作為本機應用程式登入或角色依據。
- 匯出由明確的教師操作手勢啟動 Google Identity Services，請求 OAuth scope https://www.googleapis.com/auth/drive.file。短期 access token 傳給 Google Picker 以取得單一文件授權。
- Picker 使用 Cloud project number、瀏覽器 API key、zh-TW locale（若可用），並限制可選類型為 Google Sheets。Picker 傳回的文件 ID 必須與目前活動伺服器保存的 sourceDocumentId 完全相同；不相同時不得呼叫匯出路徑。
- 取消選取、不同文件、缺少 scope、權杖逾時／撤銷或該 Google 帳號沒有文件編輯權時，不寫入任何資料並提示下一步。
- 本機 app session 與 Google token 分別驗證。Access token 只保存在執行中的瀏覽器記憶體，透過同源 HTTPS／localhost API 的 Authorization: Bearer 標頭送交一次匯出及必要回讀；不可放在 JSON body、URL、cookie、localStorage、sessionStorage、SSE 或一般記錄。
- 新增的公開設定由 .env.local 提供：VITE_GOOGLE_CLIENT_ID、VITE_GOOGLE_PICKER_API_KEY、VITE_GOOGLE_CLOUD_PROJECT_NUMBER。這些值不視為秘密；Picker API key 限制為本機 app HTTP referrer 與 Picker API。現有 GOOGLE_SHEETS_API_KEY 保持 server-side，只供 002 匯入讀取。不得新增含個人資料的 client secret 或記錄 OAuth token。

## Teacher export action

### POST /api/buzzer-activity/current/export

沿用 JSON no-store 標頭、X-Page-Id 與該 page ID 對應的 HttpOnly session cookie；另外要求有效 Google OAuth access token。

Request body:

    {
      "activityId": "opaque-current-activity-id",
      "expectedRevision": "opaque-activity-revision",
      "operationId": "opaque-unique-export-operation-id"
    }

不得接受 caller 指定目標 spreadsheet ID、工作表、儲存格、答案、組別、授權資料或 desired values。Server 僅採用目前活動中加密保存的來源文件、映射及結果；本機角色只能從已驗證 session 決定。Google 文件 ID 由服務端綁定，客戶端 Picker 文件選擇不會成為任意目標參數。

### Success response: 200 OK

    {
      "activityId": "opaque-current-activity-id",
      "operationId": "opaque-unique-export-operation-id",
      "exportedAt": "ISO-8601 timestamp",
      "writtenResultCount": 2,
      "placeholderCount": 3,
      "unchangedCount": 0
    }

- writtenResultCount：本次實際更新為有效答案及組別的題數。
- placeholderCount：本次實際更新為原始佔位符的題數。
- unchangedCount：目標格已等於這次要求值、因此未送出更新的題數；不計入前兩項。
- 三個計數互斥，合計為本次處理的題目數。
- 回應只含數量與操作摘要，不回傳 Google token、其他組答案、完整填答格或來源文件完整內容。相同 operationId 的完成重試回傳同一結果，不重複附加文字。

## Server authorization and result rules

1. 只接受現行活動且目前 phase 為 round-ended 或 finished，且最新 view 已同步的匯出。preparing、rushing、paused、過期 activityId、過期 expectedRevision 或學生角色均拒絕。
2. Google token 必須可讀寫目前活動保存的 sourceDocumentId。Google Picker 文件 ID 與來源 ID 不符時由客戶端攔截；server 仍自行選擇儲存的 sourceDocumentId，不接受 client 改寫目標。
3. 每題從既有 activity summary 取得目前有效 winner。輸出字串為保存的 answer 加底線及既有 groupCode，例如答案_G01。寫入字串欄位，不把以等號開頭的答案解讀為公式。
4. 無 winner、未開始題目或目前 Guided Notes 已刪除題目以 activity 的 immutable source mapping 找到原格，寫回原 placeholder。
5. 先驗證所有目標位置唯一、工作表仍存在、原儲存格符合 placeholder 或上次成功輸出值，再開始任何外部變更。若原標記／上次輸出值唯一移到其他位置，回覆移動錯誤並要求教師移回。若來源位置遺失、目標重複、存在可觀察的手動修改或教師授權不足，停止整批，保留目前文件內容。
6. 儲存匯出 pendingOperation 後，將各目標以一個 Google spreadsheets.batchUpdate 原子套用；每個 UpdateCells 更新範圍僅修改 userEnteredValue。不得清除或覆蓋樣式、合併格、公式以外的儲存格屬性或無關工作表內容。
7. Google 正常確認後更新加密 lastExportedValues 並清除 pendingOperation。逾時／回應遺失時，以相同授權回讀所有目標格：全部符合 planned values 時完成本地狀態；仍是 preflight values 時可安全重試；混合、不一致或無法回讀時回報匯出狀態待確認並要求人工檢查，不回傳成功。
8. API 只回覆呼叫的教師頁面；不為匯出狀態發布活動 SSE。前端保留結果資料、目前焦點與捲動位置，成功／錯誤狀態在同頁更新。

Google batchUpdate 保證同一請求內的更新一起套用或都不套用，但不提供根據讀到的 cell value 作為條件的 compare-and-swap。教師於提醒後仍應等候匯出完成再編輯來源；外部協作者恰於最後一次讀取後修改的競爭窗口無法由 API 完全阻止，未觀察到的同時編輯不保證可偵測。

## Error responses

錯誤格式延用 { "error": "繁體中文訊息", "code": "STABLE_CODE" }，並帶 Cache-Control: no-store。

| HTTP | Code | 行為 |
| --- | --- | --- |
| 401 | AUTH_REQUIRED | 無有效本機教師 page session，不呼叫 Google。 |
| 403 | ROLE_FORBIDDEN | 學生角色不得匯出。 |
| 401 | GOOGLE_AUTH_REQUIRED | 權杖缺少、逾時或撤銷；提示重新授權。 |
| 403 | GOOGLE_FILE_NOT_WRITABLE | 文件存在但此 Google 帳號無編輯權；不送 batch。 |
| 404 | SOURCE_DOCUMENT_NOT_FOUND | 原始文件或工作表已移除；不寫入。 |
| 409 | INVALID_PHASE | 不是該輪結束或活動結束階段，或結果尚未同步。 |
| 409 | STALE_ACTIVITY | activityId 或 expectedRevision 不再是目前值；要求教師重新整理結果後再試。 |
| 409 | EXPORT_IN_PROGRESS | 同一活動已有匯出進行中；不啟動第二個寫入批次。 |
| 409 | EXPORT_IDEMPOTENCY_CONFLICT | operationId 被不同 request 重用；不套用第二份資料。 |
| 409 | SOURCE_CELL_MOVED | 原標記或上次匯出值在新位置唯一找到；顯示題號並請教師移回原位置。 |
| 409 | SOURCE_CELL_CONFLICT | 有可觀察的外部手動修改；保留目前文件並停止整批。 |
| 409 | DUPLICATE_TARGET_CELL | 多題對應同一目標格；不猜測內容、不部分匯出。 |
| 503 | GOOGLE_UNAVAILABLE | Google 讀取／寫入不可用；若結果可由讀回確認則依確認結果處理，否則回報待確認，不可宣稱成功。 |
| 503 | EXPORT_STATE_UNAVAILABLE | pending 或成功狀態無法加密保存；若 pending 無法先保存，完全不呼叫 Google。 |

所有 error message、檔案授權提示、空結果及成功狀態使用繁體中文。不得在 error payload 中回傳授權權杖、原始答案、其他組答案或完整 Google API payload。

## Client behavior

- 僅 TeacherBuzzerActivity 在 round-ended 或 finished 階段提供匯出操作，沿用 004 持續可見的教師主要控制區。
- 同一個按鈕以 aria-disabled 及操作 guard 防止匯出進行期間重複觸發，避免移除目前焦點；結果使用即時狀態文字更新，不重新載入頁面、不導頁。
- 權杖未取得或過期時，只有明確教師操作才能啟動 Google UX；取消不會觸發 API。授權完成仍須再次確認活動 phase 與 revision。
- Picker 選取不同文件時顯示繁體中文錯誤，不將異常 file ID 或 token 送往匯出 API。
- 學生仍呼叫既有 GET /api/buzzer-activity/current，接收原本的 public winner projection；不加入匯出狀態、授權狀態、非成功答案或儲存格內容。
