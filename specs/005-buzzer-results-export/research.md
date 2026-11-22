# Research: 005 - 搶答結果匯出

本階段依本功能的外部授權、Google Sheets 寫入一致性，以及既有專案資料模型完成設計決策。沒有未解的技術選項。

## Decision 1 - 教師活動文件授權與短期權杖

**Decision**：使用 Google Identity Services 授權碼彈窗，透過既有登入保護的同源端點在伺服器交換授權碼。限 `drive.file`，以 Google Picker 選取原文件並由伺服器查詢 Google Drive 的編輯能力後啟用。短期 access token 依教師帳號、目前活動及原文件儲存於單一 Node 程序記憶體，重新整理頁面後仍可使用至到期。到期、撤銷、登出、程序重啟或開始新活動時重新執行應用程式授權流程，新舊活動使用同一 Google Sheets 時也適用。Google 可沿用既有的同意紀錄。

**Rationale**：應用程式由伺服器呼叫 Google API，採用 GIS code model；只在 Picker 選檔時於受保護且禁止快取的回應將短期權杖交給瀏覽器。授權完成後的匯出請求直接使用伺服器上的有效綁定。伺服器端 client secret 由環境變數供應；不保存 refresh token，也不將 access token 寫入磁碟或瀏覽器儲存空間。

**Alternatives considered**：

- 僅將 token 留在頁面記憶體：重新整理後無法直接沿用同活動的短期授權。
- 保存 refresh token：可以跨程序續用，會增加長期憑證與撤銷管理，且規格要求短期授權到期後重新授權。
- 使用 `spreadsheets` scope：權限超過本功能所需的單一來源文件。採用 `drive.file` 搭配 Picker。

**Sources**：[GIS 授權模式比較](https://developers.google.com/identity/oauth2/web/guides/choose-authorization-model)、[GIS 授權碼模式](https://developers.google.com/identity/oauth2/web/guides/use-code-model)、[Drive 權限範圍](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)、[Picker 整合](https://developers.google.com/workspace/drive/picker/guides/web-picker)、[Drive 文件能力](https://developers.google.com/workspace/drive/api/reference/rest/v3/files)。

## Decision 2 - 單次原子更新及保留版面

**Decision**: 匯出服務先取得來源文件中對應工作表、目標格及目前儲存格值，再比對原佔位符或上次成功匯出值。所有題目的變更使用一個 spreadsheets.batchUpdate，透過 UpdateCells 更新每個儲存格的 userEnteredValue 欄位。任何目標無效、已觀察到外部變更或重複使用同一格時，在送出前拒絕整批操作；Google 拒絕無效批次時不套用其中任何請求。

**Rationale**: 一次 batchUpdate 會先驗證所有 requests，並原子套用或全部不套用。UpdateCells 的欄位遮罩只包含 userEnteredValue，可避免覆寫原儲存格樣式、公式以外欄位、格式或合併範圍。以原始問答標記對應的位置為準，不固定範本座標。

**Alternatives considered**:

- 分別寫入每個儲存格：任何中途失敗都可能留下新舊混合結果，不符合整批匯出要求。
- 只用 values 資源逐格更新：無法利用 batchUpdate 的明確整批驗證與原子套用契約。
- 覆寫來源工作表或建立新文件：會超出原位置結果回填的需求，且可能改動無關內容。

**Sources**: [Google Sheets batchUpdate atomicity](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate), [Google Sheets UpdateCells request and field masks](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/request), [Google Sheets cell values](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/cells).

## Decision 3 - 最後一次位置檢查與逾時後的寫入順序

**Decision**：寫入前立即讀取目標，保留已觀察到的外部修改並停止整批。開始前提醒暫停編輯；最後檢查後的外部編輯可能未被偵測。送件前在加密狀態中以來源文件識別保存一筆待確認操作。介面等待逾時後回讀全部目標，伺服器繼續接收原請求的上游結果。全部符合預定值時可確認此次格值結果，全部維持舊值時可重試確認；混合或不可讀時提示人工檢查。原請求可能仍生效時，同一來源文件只允許讀取確認，涵蓋活動替換與程序重啟。明確套用或明確拒絕才結束原批次，之後新寫入須重新檢查目前版本及目標格。

**Rationale**：Google 的批次原子性不提供條件寫入，也無法從讀回的格值得知一個未回應的請求是否仍會執行。Google 說明單一請求處理逾時限制，並未以該期限保證在傳輸中斷後原請求已停止。將格值確認與原請求結束分開，才能避免延遲的舊批次覆蓋新結果。若始終無法證明原請求結束，該文件持續保留唯讀確認狀態。

**Alternatives considered**：

- 讀到舊值就重送，或經過固定時間即解除限制：原請求仍可能晚到。
- 在試算表建立外部鎖定標記：會改動原始填答格以外的文件資料，超出規格。

**Sources**：[Sheets 批次更新](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate)、[Sheets 處理逾時](https://developers.google.com/workspace/sheets/api/limits)。

## Decision 4 - 沿用既有課堂活動與加密儲存

**Decision**: 以現有 ClassroomAggregate、ClassroomMutationCoordinator、BuzzerActivityService 的活動摘要及 role guard 為基礎。建立專責 BuzzerResultsExportService 與 GoogleSheetsWriter，集中處理匯出快照、目標比對、外部批次寫入及匯出狀態提交。建立活動時把原始文件識別、每題原填答位置及原佔位符複製進不可變活動來源映射，讓刪除目前教材題目後仍能復原佔位符。舊活動僅能以同一份匯入保存的原始映射補值；現行來源掃描僅供錯誤診斷。每題最近一次成功輸出值與待確認操作放進既有 AES-256-GCM 加密課堂 aggregate；不儲存 Google token，亦不建立歷史查詢功能。

**Rationale**: 002 的 CurrentGuidedNotesRecord 保有 sourceDocumentId 及 question.answerArea 位置，003 建立活動時可取得完整學習單。現有活動只保存題目快照與搶答紀錄；刪除目前教材題目後，僅從 CurrentGuidedNotesRecord 已無法還原原填答位置，因此應在活動建立時保存不可變映射。既有加密 aggregate 已為當前活動及教材的持久狀態來源，可避免新增資料庫或憑證存放點。

**Alternatives considered**:

- 每次匯出只依賴當前 Guided Notes：刪除一題或整份教材後會遺失目標儲存格及原始文件識別。
- 為匯出狀態新增未加密檔案：學生答案和上一個輸出值會以明文離開既有保護邊界。
- 新增資料庫或通用匯出歷史：超出單一目前活動及再次匯出所需範圍。

**Local evidence**: [002 encrypted store and question source mapping](../../src/server/guided-notes/encrypted-guided-notes-store.ts), [002 Google Sheets reader](../../src/server/guided-notes/google-sheets-reader.ts), [003 activity model](../../src/server/buzzer-activity/activity-model.ts), [003 result summary](../../src/server/buzzer-activity/activity-summary.ts), [004 implementation plan](../004-buzzer-ux-fixes/plan.md).

