# Contract Delta: 005 - 搶答結果匯出

此文件擴充 [003 Buzzer Activity API Contract](../../003-buzzer-activity/contracts/buzzer-activity-api.md)。沿用原 teacher page-bound session、目前活動權威狀態與 revision-only SSE。新增 teacher-only 匯出路徑，不新增學生 DTO 欄位、不新增 answer-bearing SSE、不改 003 的回合、順位或退回規則。所有自製介面與錯誤訊息使用繁體中文及臺灣用語。

## Google 文件授權

- `POST /api/buzzer-activity/current/export/authorization/exchange` 接收 `activityId` 與一次性 Google 授權碼。限定教師 session、既有 `X-Page-Id`、精確應用程式 Origin、`X-Requested-With` 標頭；只對目前活動交換授權碼，拒絕重放，並使用 Google 期限及 OAuth 回應檢查限定的授權範圍。由伺服器使用 `GOOGLE_OAUTH_CLIENT_SECRET`、對應的公開 client ID 與已設定的本機 app origin 交換 `drive.file` 短期權杖。
- 成功以 `Cache-Control: no-store` 回傳短期 Picker 權杖、目前原文件 ID 與一次性 `attemptId`。瀏覽器僅在 Picker 開啟期間使用該權杖，結束時清除。伺服器保存對應的短期待選狀態，取消或超時即清除。
- `POST /api/buzzer-activity/current/export/authorization/confirm` 接收 `activityId`、`attemptId` 及 `selectedDocumentId`。取消時傳 `null` 以銷毀該次伺服器候選授權。以同樣教師與同源驗證確認該次選檔，比對選取 ID 和已保存原文件，再使用該權杖查詢 Drive `capabilities.canEdit` 及 Sheets 文件類型。回應只含授權狀態；選錯、活動變更或編輯權不足時停止。
- 啟用後於伺服器記憶體依教師、活動、原文件保存至權杖到期。重新整理可沿用；到期、撤銷、登出、程序重啟或新活動均須重新授權，即使新活動使用同一文件。每次寫入仍使用目前的文件權限，原文件不可寫或目標受保護時回報失敗。
- `VITE_GOOGLE_CLIENT_ID`、`VITE_GOOGLE_PICKER_API_KEY`、`VITE_GOOGLE_CLOUD_PROJECT_NUMBER` 是公開設定；Picker key 限制來源及 API。OAuth client secret 限伺服器環境。Google 權杖、授權碼及 secret 不進記錄、URL 或瀏覽器儲存空間，亦不保存 refresh token。既有 `GOOGLE_SHEETS_API_KEY` 仍供 002 匯入讀取。

## Teacher export action

### POST /api/buzzer-activity/current/export

沿用 JSON no-store、X-Page-Id 與相符的教師 HttpOnly session cookie。需呼叫 Google 時，使用伺服器中的有效教師／活動／來源綁定，不接受客戶端傳入 Google bearer token。已完成操作的重播與過期拒絕只需有效的本機教師及現行活動驗證。

Request body:

    {
      "activityId": "opaque-current-activity-id",
      "expectedRevision": "opaque-activity-revision",
      "operationId": "opaque-unique-export-operation-id"
    }

不得接受 caller 指定目標 spreadsheet ID、工作表、儲存格、答案、組別、授權資料或 desired values。Server 僅採用目前活動中加密保存的來源文件、映射及結果；本機角色只能從已驗證 session 決定。Google 文件 ID 由服務端綁定，客戶端 Picker 文件選擇不會成為任意目標參數。

### GET /api/buzzer-activity/current/export/status

僅已登入的目前教師可讀取。沿用 page-bound session 與 `Cache-Control: no-store`。只讀取本機目前活動與其來源文件的待確認狀態，不呼叫 Google、不寫入。回應含 `activityId`、`writeSettlement`（`pending` 表示原批次仍可能套用，`settled` 表示此文件目前無未結束批次）。僅當未結束批次屬於目前活動及同一老師時，另回傳 `recoverableOperation`（`operationId`、原 `expectedRevision`）；其餘情況為 `null`。此端點供頁面載入、重新整理及等待期間查詢，不回傳格值、權杖或其他活動的摘要。

### Success response: 200 OK

    {
      "activityId": "opaque-current-activity-id",
      "operationId": "opaque-unique-export-operation-id",
      "exportedAt": "ISO-8601 timestamp",
      "writtenResultCount": 2,
      "placeholderCount": 3,
      "unchangedResultCount": 0,
      "writeSettlement": "settled"
    }

- writtenResultCount：本次實際更新為有效答案及組別的題數。
- placeholderCount：匯出後為原始佔位符的題數，包含保留及恢復的佔位符。
- unchangedResultCount：目標格原已等於本次有效答案及組別，因此未重寫的題數。
- 三個計數互斥，合計為本次處理的題目數。
- `writeSettlement` 是回應當下的同文件寫入狀態。回讀格值符合預定值時可以回傳原摘要與 `pending`；只有 `settled` 才代表沒有尚可能套用的批次。

## Server authorization and result rules

1. 驗證教師與現行活動後，先比對操作識別，再對新操作驗證 round-ended／finished、同步結果與 `expectedRevision`。同一老師以原請求重試最近一次完成的 `operationId` 時，回傳相同數量摘要及目前的 `writeSettlement`，即使活動 revision 已前進也不寫入。已完成且被更新操作取代的 `operationId` 回傳 `EXPORT_OPERATION_EXPIRED`，不呼叫 Google。最近一次的操作識別搭配不同請求參數時回傳 `EXPORT_IDEMPOTENCY_CONFLICT`。同一活動、老師及待確認操作可用原請求重試回讀；新活動只能查看同來源寫入限制。
2. 伺服器須持有同一位教師、目前活動和原文件的有效授權綁定，確認權限後才可操作。每個匯出請求均使用伺服器所保存的來源與映射。
3. 每題從既有 activity summary 取得目前有效 winner。輸出字串為保存的 answer 加底線及既有 groupCode，例如答案_G01。寫入字串欄位，不把以等號開頭的答案解讀為公式。
4. 無 winner、未開始題目或目前 Guided Notes 已刪除題目以 activity 的 immutable source mapping 找到原格，寫回原 placeholder。
5. 確認目標均有匯入時的原始位置證據。立即驗證所有位置及格值後才可建立批次。現行文件掃描只供辨識移動及提示恢復；缺原始映射、重複位置、觀察到外部修改或授權不足時全批拒絕。
6. 依來源文件保留一筆加密 pendingOperation 後，將變更送為一個原子 batchUpdate，只修改目標的 userEnteredValue。該文件存在未明確結束的操作時禁止新寫入，包括新活動；其他來源文件可依正常規則匯出。
7. UI 等待逾時或回應遺失時，回讀全部格值並繼續等候原上游回應。全部符合預定值可回報該操作結果成功；全部為舊值允許以相同操作重試確認；混合或不可讀時提示人工檢查。回讀本身不解除寫入限制。明確套用或明確未套用才解除限制；重新寫入須依目前授權、版本及目標格重新驗證。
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
| 409 | EXPORT_IN_PROGRESS | 同來源文件的舊操作仍可能套用；此請求不送新寫入。原活動相同操作可觸發回讀確認。 |
| 409 | EXPORT_IDEMPOTENCY_CONFLICT | 最近完成或尚待確認的操作識別與原請求不符；不送出寫入。 |
| 409 | EXPORT_OPERATION_EXPIRED | 該操作已完成且其摘要被更新操作取代；提示查看最新結果。如要重新匯出，必須由老師啟動新操作。此回應不呼叫 Google。 |
| 409 | SOURCE_CELL_MOVED | 已保存原位置與唯一找到的新位置不同；顯示題號並請教師移回原位置。 |
| 409 | SOURCE_MAPPING_UNVERIFIED | 缺少匯入時位置證據；指出受影響題號並停止整批。 |
| 409 | SOURCE_CELL_CONFLICT | 有可觀察的外部手動修改；保留目前文件並停止整批。 |
| 409 | DUPLICATE_TARGET_CELL | 多題對應同一目標格；不猜測內容、不部分匯出。 |
| 503 | GOOGLE_UNAVAILABLE | Google 讀取或寫入不可用；只有明確未套用時才能當成確定失敗。 |
| 503 | EXPORT_OUTCOME_UNCONFIRMED | 回讀未確認預定格值。提示重試確認或檢查原文件；原批次未明確結束時維持同文件寫入限制。 |
| 503 | EXPORT_STATE_UNAVAILABLE | pending 或成功狀態無法加密保存；若 pending 無法先保存，完全不呼叫 Google。 |

所有 error message、檔案授權提示、空結果及成功狀態使用繁體中文。不得在 error payload 中回傳授權權杖、原始答案、其他組答案或完整 Google API payload。

## Client behavior

- 僅 TeacherBuzzerActivity 在 round-ended 或 finished 階段提供匯出操作，沿用 004 持續可見的教師主要控制區。
- 進行中的匯出與 `pending` 狀態停用新寫入。若格值已確認但原批次仍待確認，可顯示摘要與「已確認儲存格內容，原批次仍待確認，請繼續暫停編輯。」載入、重新整理或出現待確認回應後，使用唯讀狀態端點查詢；只有 `settled` 才解除暫停編輯提醒與限制，並沿用既有階段與授權檢查。初次取得狀態前不允許新寫入；查詢失敗時保留已知的限制。僅套用目前活動且未被後續匯出或查詢取代的狀態回應。具可恢復操作時可原樣重試回讀，保留焦點與捲動位置。
- 授權缺少或失效時，由明確教師操作啟動 Google UX。重新整理後已有相同活動有效綁定時直接匯出；授權完成仍須再次確認活動、階段與 revision。
- Picker 選取不同文件時顯示繁體中文錯誤，不將異常 file ID 或 token 送往匯出 API。
- 學生仍呼叫既有 GET /api/buzzer-activity/current，接收原本的 public winner projection；不加入匯出狀態、授權狀態、非成功答案或儲存格內容。
