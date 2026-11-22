# Research: 005 - 搶答結果匯出

本階段依本功能的外部授權、Google Sheets 寫入一致性，以及既有專案資料模型完成設計決策。沒有未解的技術選項。

## Decision 1 - 使用者授權限於原始文件

**Decision**: 老師於匯出操作中使用 Google Identity Services 取得短期存取權杖，並以 Google Picker 將 drive.file 權限授予本活動原始 Google Sheets。Picker 選取的文件識別必須與活動保存的原始文件識別一致，否則不得寫入。瀏覽器僅在記憶體暫存權杖，呼叫本機匯出端點時以 Authorization 標頭傳遞；不保存權杖、refresh token 或完整授權回應。原始文件識別及匯出狀態仍存於加密課堂狀態。

**Rationale**: Google 將 drive.file 列為建議且非敏感的範圍，只授權使用此應用程式開啟或選取的個別 Drive 文件；Google 文件也建議與 Picker 搭配。Picker 需要瀏覽器 API developer key、OAuth token 及 Cloud project number，drive.file 使用時 setAppId 必填；Picker 支援指定 zh-TW locale。GIS token model 可在瀏覽器按需取得短期 access token，不要求後端保存 refresh token。這同時維持本機老師帳號作為角色依據，Google 帳號只供來源文件編輯授權。

**Alternatives considered**:

- 直接要求 spreadsheets scope：不需要讓老師選取原文件，但可讀寫該 Google 使用者的所有試算表，屬敏感 scope，公開使用需額外驗證；權限超過本功能只寫單一來源文件的需求。
- 由伺服器保存 OAuth refresh token：可在伺服器重啟後續用，但新增長期憑證保存與撤銷管理。本機 MVP 可由使用者操作時重新取得短期 token，Google 保留的檔案授權支援後續重匯，因此不採用。
- 單靠現有 Sheets API key：無法代表老師授予私人文件的寫入授權；該 key 只沿用於 002 的來源讀取。

**Sources**: [Google Sheets API scopes](https://developers.google.com/workspace/sheets/api/scopes), [Google Drive scope guidance and Picker](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [Google Picker web integration](https://developers.google.com/workspace/drive/picker/guides/web-picker), [Google Identity Services token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model), [Google Sheets batchUpdate authorization scopes](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate).

## Decision 2 - 單次原子更新及保留版面

**Decision**: 匯出服務先取得來源文件中對應工作表、目標格及目前儲存格值，再比對原佔位符或上次成功匯出值。所有題目的變更使用一個 spreadsheets.batchUpdate，透過 UpdateCells 更新每個儲存格的 userEnteredValue 欄位。任何目標無效、已觀察到外部變更或重複使用同一格時，在送出前拒絕整批操作；Google 拒絕無效批次時不套用其中任何請求。

**Rationale**: 一次 batchUpdate 會先驗證所有 requests，並原子套用或全部不套用。UpdateCells 的欄位遮罩只包含 userEnteredValue，可避免覆寫原儲存格樣式、公式以外欄位、格式或合併範圍。以原始問答標記對應的位置為準，不固定範本座標。

**Alternatives considered**:

- 分別寫入每個儲存格：任何中途失敗都可能留下新舊混合結果，不符合整批匯出要求。
- 只用 values 資源逐格更新：無法利用 batchUpdate 的明確整批驗證與原子套用契約。
- 覆寫來源工作表或建立新文件：會超出原位置結果回填的需求，且可能改動無關內容。

**Sources**: [Google Sheets batchUpdate atomicity](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate), [Google Sheets UpdateCells request and field masks](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/request), [Google Sheets cell values](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/cells).

## Decision 3 - 外部編輯檢查的界線與逾時復原

**Decision**: 在寫入前立即重新讀取所有目標格；若已存在手動修改，保留文件現況並停止整批寫入。執行前顯示 spec 定義的暫停編輯提醒。使用者或協作者在最後一次讀取後才同時修改時，Google Sheets 沒有儲存格值的條件式 compare-and-swap API 可阻止競爭寫入，因此不保證偵測此競爭。Google 批次請求對其自身更新仍提供原子性。遇到寫入逾時或回應遺失時，以同一份 OAuth 權杖重新讀取全部目標格：全部等於預期值則完成本地匯出狀態；仍為預期舊值則可安全重試；混合或不可讀時保留待確認狀態並要求老師檢查文件，不宣稱成功。

**Rationale**: Google 官方保證同一 batch request 的更新一起套用，但也說明協作者編輯可能影響請求完成後的最終文件。API 沒有提供本功能需要的「僅當目標格仍等於剛才讀取值時才寫入」條件，因此只能縮短競爭窗口、揭露剩餘風險，並以回讀處理逾時不確定性。

**Alternatives considered**:

- 宣稱所有同時編輯都能阻止：Sheets API 沒有對應條件式寫入能力，此承諾無法驗收。
- 逾時後直接重送：首次請求可能已套用，故重送前必須回讀並比對目標結果。
- 自動還原已發生的協作者變更：無法判定其變更意圖，且會再引入未授權覆寫。

**Sources**: [Google Sheets batchUpdate collaborative behavior and atomicity](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate), [Google Sheets batch update guide](https://developers.google.com/workspace/sheets/api/guides/batch).

## Decision 4 - 沿用既有課堂活動與加密儲存

**Decision**: 以現有 ClassroomAggregate、ClassroomMutationCoordinator、BuzzerActivityService 的活動摘要及 role guard 為基礎。建立專責 BuzzerResultsExportService 與 GoogleSheetsWriter，集中處理匯出快照、目標比對、外部批次寫入及匯出狀態提交。建立活動時把原始文件識別、每題原填答位置及原佔位符複製進不可變活動來源映射，讓刪除目前教材題目後仍能復原佔位符。每題最近一次成功輸出值與待確認操作放進既有 AES-256-GCM 加密課堂 aggregate；不儲存 Google token，亦不建立歷史查詢功能。

**Rationale**: 002 的 CurrentGuidedNotesRecord 保有 sourceDocumentId 及 question.answerArea 位置，003 建立活動時可取得完整學習單。現有活動只保存題目快照與搶答紀錄；刪除目前教材題目後，僅從 CurrentGuidedNotesRecord 已無法還原原填答位置，因此應在活動建立時保存不可變映射。既有加密 aggregate 已為當前活動及教材的持久狀態來源，可避免新增資料庫或憑證存放點。

**Alternatives considered**:

- 每次匯出只依賴當前 Guided Notes：刪除一題或整份教材後會遺失目標儲存格及原始文件識別。
- 為匯出狀態新增未加密檔案：學生答案和上一個輸出值會以明文離開既有保護邊界。
- 新增資料庫或通用匯出歷史：超出單一目前活動及再次匯出所需範圍。

**Local evidence**: [002 encrypted store and question source mapping](../../src/server/guided-notes/encrypted-guided-notes-store.ts), [002 Google Sheets reader](../../src/server/guided-notes/google-sheets-reader.ts), [003 activity model](../../src/server/buzzer-activity/activity-model.ts), [003 result summary](../../src/server/buzzer-activity/activity-summary.ts), [004 implementation plan](../004-buzzer-ux-fixes/plan.md).

