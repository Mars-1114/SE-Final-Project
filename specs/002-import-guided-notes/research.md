# Research: 002 - 題目匯入

## 1. 公開 Google Sheets 唯讀讀取

**Decision**: 由 Node 伺服器使用 Google Sheets API v4 的 `spreadsheets.get` 取得公開試算表的標題、所有工作表、儲存格文字值與合併範圍。只接受規格驗證通過的 Google Sheets 文件識別碼；伺服器固定呼叫 `sheets.googleapis.com`，不把使用者提供的 URL 當成任意外部抓取目標。以 API 欄位遮罩只請求文件標題、工作表名稱、合併範圍及儲存格文字值。Google API key 透過 `X-Goog-Api-Key` 請求標頭從伺服器環境設定讀取，限制該 key 僅能呼叫 Google Sheets API，不送到瀏覽器、不寫入來源 URL、不記錄。

**Rationale**: Google 說明 API key 可匿名讀取設為「知道連結的任何人」的公開 Workspace 文件，且建議限制 key 可呼叫的 API；`spreadsheets.get` 可讀取試算表格線資料並讓呼叫端指定回傳欄位。這符合 002 的公開唯讀來源假設，不需老師登入 Google，也能以同一次讀取取得名稱與題目快照。[Google Workspace 憑證指引](https://developers.google.com/workspace/guides/create-credentials)、[Sheets API spreadsheets.get](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get)、[Google API key 傳送與保護指引](https://docs.cloud.google.com/docs/authentication/api-keys-use?hl=en)、[API key 最佳作法](https://docs.cloud.google.com/docs/authentication/api-keys-best-practices)

**Alternatives considered**:

- Google OAuth 或服務帳號：可讀私人或明確授權文件，但會增加登入、授權及憑證管理流程，超出目前公開唯讀 MVP。
- Google Drive `files.export` 下載 XLSX：官方支援 XLSX，但匯出需要存取憑證，另有 10 MB 匯出限制；CSV／TSV 只包含第一個工作表，不符合全工作表掃描。[Drive 匯出格式](https://developers.google.com/workspace/drive/api/guides/ref-export-formats)、[Drive 下載與匯出](https://developers.google.com/workspace/drive/api/guides/manage-downloads)
- 瀏覽器直接呼叫 Google API：會暴露 API key，且讓 CORS 和外部讀取錯誤落到產品介面；改由現有 Node API 代讀。
- 未文件化的 `docs.google.com/.../export` 網址：依賴未承諾的網頁匯出行為，回應與重新導向較難穩定限制；不採用。

**Operational boundary**: 若文件未允許透過連結檢視、API key 缺少／遭限制、Google Workspace 管理政策禁止公開連結，或外部 API 逾時，回傳規格定義的來源錯誤；不得退回讀取私有資料或猜測其他來源。Google key 放在本機未追蹤的 `.env.local`，範例設定只留空值提示。

## 2. 標記掃描與來源位置

**Decision**: 直接掃描 Google Sheets API 回傳的所有工作表格線資料，僅把儲存格明確輸入的文字值視為標記來源；公式、格式、圖片及一般儲存格樣式不匯入。使用 API 的工作表名稱、列／欄索引與合併範圍計算目前 A1 儲存格位置；合併儲存格只讀取左上角錨點一次。對每個完整標記套用規格語法，再跨全部工作表以題號配對 Q 與 A。程式不依賴任何模板座標、分頁名稱、列間距或固定題數。

**Rationale**: Sheets API 已提供此功能需要的工作表格線資料和合併範圍，直接消除下載及解壓 XLSX 的額外轉換步驟，也不需要新增工作簿解析套件。動態位置來自本次 API 回應，能用於格式錯誤定位；只讀文字值避免把公式或來源內容當成可執行邏輯。

**決策補充**：解析、持久化、API 和刪題選取一律使用無前置零的 ASCII 十進位字串。配對用完整字串，排序先比位數、位數相同再按字典順序。這保留規格允許的正整數題號，也能區分 `9007199254740992` 與 `9007199254740993`。以 JavaScript `number` 儲存會失去精度，另設題號上限則會縮小既有格式範圍。

**Alternatives considered**:

- 下載 XLSX 再使用 ExcelJS：可讀工作表及合併儲存格，但增加依賴和 XLSX 解壓／解析流程；在已使用 Sheets API 取得格線資料時沒有必要。
- 只讀第一個工作表的 CSV：不能涵蓋規格允許的多工作表與跨工作表配對。
- 依範本座標擷取題目：違反 FR-019，且移動標記後會漏題。

## 3. 預覽確認與快照生命週期

**Decision**: 使用兩階段流程。驗證端點從來源讀取一次、驗證完整文件，再將解析後的不可變快照暫存在伺服器記憶體，回傳短效預覽識別碼、文件名稱與題數。老師確認名稱時，確認端點只消耗該快照、不重新讀取來源；名稱以確認時輸入為準。預覽綁定有效老師工作階段與頁面識別，單一匯入頁只保留一個待確認預覽；取消、離開匯入頁、重新整理或逾時即失效。前端不將預覽識別碼或名稱草稿存入持久瀏覽器儲存。預覽逾時採 15 分鐘，作為規格未指定的合理預設；逾期需重新驗證。

**Rationale**: 這落實規格 Q1/Q3 的已確認決策：確認要保存已驗證的版本；離開或重新整理則捨棄未確認預覽。伺服器暫存可避免來源在驗證後被編輯或撤回分享而改變確認結果，短效且不持久化則限制未確認內容的存留時間。

**決策補充**：進入或重新整理時，前端先遞增並保存該頁面的初始化序號。伺服器只用較高序號建立新匯入流程，以免晚到的舊開啟請求使新流程失效。同序號重試沿用仍有效的流程；清除後保留已接受的最高序號。每次驗證在等待 I/O 前預留代次，回傳結果前核對工作階段、流程及代次。離頁清除指向特定流程，延遲送達時不會清除新流程。

**Alternatives considered**:

- 確認時重新讀 Google Sheets：可能讓老師確認的題數／名稱與最後保存內容不一致，違反快照決策。
- 將完整教材預覽或 token 寫入 `localStorage`／`sessionStorage`：增加敏感題目在瀏覽器儲存中的暴露，也會在重新整理後恢復預覽，違反 FR-021。
- 來源驗證後立即存檔，再讓老師命名：無法保證確認前資料不變，也讓取消流程難以維持原子性。

## 4. 加密持久化與原子覆蓋

**Decision**: 在 `data/guided-notes.enc` 保存唯一目前教材的加密 JSON 記錄。使用 Node.js 內建 AES-256-GCM；每次儲存使用新的隨機 IV，保存版本、IV、認證標籤與密文。`GUIDED_NOTES_ENCRYPTION_KEY` 環境值採 Base64，解碼後必須恰為 32 bytes。每次更新先在同一資料夾寫入唯一暫存檔、完成寫入／同步並關閉，再以 rename 取代正式檔；同一 Node 程序中的教材變更序列化。驗證、名稱檢核、活動使用檢查或寫入任一步驟失敗時，保留原檔及原記憶體狀態。

**Rationale**: 延續 001 的單一 Node 程序、檔案持久化及無資料庫設計，同時符合憲章敏感資料加密與 002 的單一目前教材／失敗不影響舊版本要求。Node 內建 crypto 可提供認證加密；檔案 API 提供寫入、同步及 rename，不需新增加密或資料庫依賴。[Node.js crypto](https://nodejs.org/download/release/v24.21.0/docs/api/crypto.html)、[Node.js fs promises](https://nodejs.org/download/release/v24.21.0/docs/api/fs.html)

**決策補充**：目前教材與空狀態一律具有獨立的修訂版本，與內容在同一次寫入持久化。每次提交都在變更協調器內比對作業開始時的版本。匯入預覽綁定開始驗證時的版本。只比對教材 ID 無法辨識同一份教材的改名或刪題，也無法辨識「無教材 → 有教材 → 無教材」期間的變更。

**Alternatives considered**:

- 明文 JSON：不符合憲章敏感資料保護。
- 新增資料庫或分散式存放：單筆目前教材和本機單程序沒有此複雜度需求。
- 在來源碼或 `.env.example` 放入可用金鑰：會暴露密鑰；範例只列變數名稱，不含有效值。

**Operational boundary**: 遺失或更換金鑰會使既有密文無法解密；服務必須拒絕覆寫並顯示安全、繁體中文錯誤，保留密文供修復，而不是初始化空資料。跨 Windows、macOS、Linux 的 rename 覆蓋語義須由實作驗收確認；若平台不能安全取代既有檔案，須以保留舊版的替代流程處理，不可先刪除目前檔案。

## 5. 既有登入、活動保護與版面

**Decision**: 所有功能 API 由現有 Express 應用提供，沿用 001 的 page ID、配對 HttpOnly cookie、SessionRegistry 驗證及老師角色檢查。抽出共用的受保護請求驗證，避免新路由自行解析其他頁 cookie。活動使用狀態維持為外部保護介面；002 不建立活動功能。前端擴充既有教師頁，沿用 001 的四個 viewport 基準，讓題目清單和多筆錯誤在可操作的內部區域溢位。

**Rationale**: 001 已確立全端架構、教師身分及頁面工作階段唯一性。重用它能讓新管理 API 遵守既有登入取代規則；四個 viewport 和內部溢位要求是憲章 VI 與 001 的既定專案基準。

**Alternatives considered**:

- 新建認證方式、獨立服務或第二套帳號：重複 001 能力且增加不必要的部署邊界。
- 把題目清單塞在外層頁面捲動：違反憲章 VI 和 FR-020。
- 在 002 建立搶答活動或活動完成分組：超出本功能 MVP。

