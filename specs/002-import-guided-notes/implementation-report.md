# 002 - 題目匯入實作報告

## 結果摘要

- US1 匯入與 US2 管理功能已實作：公開 Google Sheets 唯讀驗證、依 `$Q<題號>_<題目>$` / `$A<題號>$` 配對、預覽確認時保存驗證快照、重新匯入覆蓋單一教材、改名、刪題及刪除整份教材。
- 題目掃描遍歷 API 回傳的所有工作表與儲存格；實際位置由來源列欄動態換算，沒有固定範本座標。空白文件無可指認標記時回報「未定位」，不虛構 A1。
- 自動測試、型別檢查及正式建置皆通過。
- 本機 `.env.local` 已設定 Google Sheets API key 與有效的 32-byte Base64 加密 key。原範本的直接來源讀取與解析，以及使用者提供的 100 題表瀏覽器匯入均成功；T032 的完整瀏覽器驗收仍有未執行情境。

## 驗證命令與結果

| 命令 | 結果 |
|---|---|
| `npm run typecheck` | 通過；前端與伺服器 TypeScript 檢查皆成功。 |
| `npm run test:run -- tests/unit/server/marker-parser.test.ts` | 通過；1 個檔案、26 個測試，包含具體題號提示、非 BMP 文字、一般金額文字及巢狀 Q/A 標記。 |
| `npm run test:run -- tests/unit/server/marker-parser.test.ts tests/integration/guided-notes-import.test.ts tests/integration/guided-notes-management.test.ts` | 通過；3 個檔案、52 個測試，包含 nested marker rejection、currency-prefixed Q import、session replacement during final import/management reads、預覽生命週期及寫入失敗保留原狀。 |
| `npm run test:run -- tests/unit/client/viewport-layout.test.tsx` | 通過；1 個檔案、7 個測試。 |
| `npm run test:run` | 最新通過；17 個檔案、150 個測試。首次全套執行曾發現一個 viewport 測試仍預期舊教師標籤；更新為目前教師頁顯示後，重跑全套通過。 |
| `npm run build` | 通過；伺服器型別檢查與 Vite production build 成功。 |
| `git diff --check` | 通過；無 whitespace 錯誤。Git 僅提示工作目錄換行格式轉換。 |
| Google Sheets reader + parser 直接驗收 | 通過；使用 `.env.local` 的 key 讀取使用者提供的公開範本，解析出標題 `SE Guided Notes`、6 題（題號 1–6），Q/A 位置由實際回應動態取得。僅輸出題號和位置，不輸出題目或答案文字、key。 |
| 100 題臨時 API 整合流程 | 通過；使用真實 Google Sheets reader、合成老師 session、臨時 AES-256-GCM store，完成 flow 初始化、驗證、預覽及確認保存。保存名稱 `SE Guided Notes 100 Questions`、題數 100，伺服器端流程耗時 830 ms。此數值不代表瀏覽器 SC-003 時間。 |

自動化單元、API 整合及 UI 測試涵蓋需求追蹤表中的 TC-01–TC-08、TC-E01–TC-E14、TC-E16，以及 TC-09 / TC-E15 的 DOM overflow 與操作結構檢查。上述測試使用合成教材與臨時加密金鑰；測試後移除 36 個自動化測試產生的暫存目錄，保留既有 `data/accounts.json`。

## 真實瀏覽器驗收（T032）

- 瀏覽器與版本：Opera GX 138.0.6044.65（Chromium 154.0.8037.99），Windows 11 64-bit。先用 `Ctrl+0` 將瀏覽器縮放重設為 100%，再以 DevTools responsive emulation 設定 CSS viewport 尺寸。
- 使用者提供的公開 100 題 Google Sheet：在真實瀏覽器中貼上連結、驗證預覽並確認保存成功；結果畫面顯示名稱 `SE Guided Notes 100 Questions` 與 100 題。教材保存至本機設定的加密 store，作為本次驗收資料保留。初次計時為 61.86 秒；T041/T042 修正後的 final-code rerun 從開始貼上連結至辨識已保存名稱與題數，計時 **37.69 秒**，SC-003 **通過**（≤120 秒）。最後重新匯入此表並確認仍保存同名及 100 題。
- 使用者提供的 100 題表亦以臨時 API harness 完成 flow、讀取、預覽及確認；伺服器流程耗時 830 ms。這是補充的 API 結果，不替代上述瀏覽器 SC-003 計時。
- 提供的六題範本 Google Sheet：已在真實瀏覽器驗證並確認匯入，預覽顯示來源名稱 `SE Guided Notes`、6 題；保存後目前教材面板顯示 6 題。之後匯入 100 題表完成替換並恢復為 100 題。

| 情境 | 真實瀏覽器結果 |
|---|---|
| 無效來源主機 | 輸入 `example.com` 連結後顯示有效 Google Sheets 連結提示，現有 100 題教材保持不變。 |
| 不存在的 Google Sheet | 輸入符合 Google Sheets 網址格式但不存在的 ID 後顯示「找不到這份 Google Sheets」提示，現有 100 題教材保持不變。 |
| 私有與格式錯誤來源 | 私有文件顯示「目前無法讀取此文件，請將分享權限設為知道連結的檢視者。」；格式錯誤文件顯示格式錯誤提示與可捲動的定位錯誤清單，可見 C5、G7 等實際位置。兩種失敗後目前 100 題教材均保留。尚未測試服務暫時故障。 |
| 預覽丟棄 | 取得六題範本預覽後重新整理；預覽草稿消失，之前的 100 題教材仍在。 |
| 命名與題目管理 | 將 100 題教材改為臨時驗收名稱；選取並刪除第 1 題後顯示 99 題，其餘題號由第 2 題開始；開啟整份刪除後取消，教材仍在；再次確認刪除後顯示空狀態。之後重新匯入 100 題表恢復原始名稱及題數。 |
| 鍵盤與滑鼠 overflow | 聚焦 app 內部內容區後，`Page Down` 可向下移動，`End` 可到達第 100 題，`Home` 回到頂部；滑鼠滾輪也可在該內部區域向上、向下捲動。依更新後的憲章，觸控輸入不屬於驗收項目。 |

| CSS viewport | 實際瀏覽器檢視結果 | 範圍 |
|---|---|---|
| 390×844 | 單欄；匯入狀態及目前教材在 app 內部捲動區域中。 | 100% zoom；檢視已保存狀態，未逐項驗證其它狀態。 |
| 768×1024 | 單欄；匯入表單、目前教材與部分題目可見，內容延伸至 app 內部捲動區域。 | 100% zoom；檢視已保存狀態，未逐項驗證其它狀態。 |
| 1280×720 | 匯入表單與目前教材並列；題目清單在 app 內容區域中延伸。 | 100% zoom；檢視已保存狀態，未逐項驗證其它狀態。 |
| 1280×600 | 較矮視窗仍保留並列內容；剩餘教材內容可在 app 內部區域捲動到達。 | 100% zoom；檢視已保存狀態，未逐項驗證其它狀態。 |

- 四種 viewport 的 saved-state 檢視均未觀察到瀏覽器外層頁面捲軸；可見的捲動區域位於 app 內容內。各尺寸下的匯入預覽、錯誤長清單、管理對話框、空狀態及活動使用中狀態尚未逐一檢查；跨尺寸的 pointer／keyboard 操作也未全部重跑。
- 快速入門尚未完成：長錯誤清單在四種 viewport 的可達性、服務暫時故障、活動使用中拒絕操作，以及所有 UI 狀態在四種 viewport 的完整矩陣。私有來源與格式錯誤已在瀏覽器檢查；活動使用中狀態另由自動化 API／UI 測試覆蓋，但不視為瀏覽器情境已通過。
- **T032 保持未完成**；尚需完成上述來源與全狀態 viewport 瀏覽器驗收。

範本直接驗收使用以下命令。key 僅在伺服器端以 `X-Goog-Api-Key` header 傳遞，沒有寫入檔案或輸出。

```powershell
node --import tsx --input-type=module -e "import dotenv from 'dotenv'; dotenv.config({path:'.env.local'}); const {GoogleSheetsReader}=await import('./src/server/guided-notes/google-sheets-reader.ts'); const {parseGuidedNotesWorkbook}=await import('./src/server/guided-notes/marker-parser.ts'); try { const source=await new GoogleSheetsReader().read('https://docs.google.com/spreadsheets/d/1zmiN5pD0Z5x3eZZe6IHQfPFnWRZzuYG6SNiO2uMgXss/edit?usp=sharing'); const parsed=parseGuidedNotesWorkbook(source.workbook); if(!parsed.valid){ console.log(JSON.stringify({valid:false,errors:parsed.errors.map(({worksheetTitle,cellAddress,questionNumber,reason})=>({worksheetTitle,cellAddress,questionNumber,reason}))})); process.exitCode=2; } else { console.log(JSON.stringify({valid:true,sourceTitle:parsed.sourceTitle,questionCount:parsed.questions.length,questionNumbers:parsed.questions.map(q=>q.number),locations:parsed.questions.map(q=>({question:q.questionLocation,answer:q.answerArea.location}))})); } } catch(error) { console.log(JSON.stringify({valid:false,code:error && typeof error==='object' && 'code' in error ? error.code : 'SOURCE_UNAVAILABLE'})); process.exitCode=1; }"
```

100 題臨時 API 驗收使用以下命令；測試 harness 建立的加密檔在結束時刪除，沒有寫入正式 `data/guided-notes.enc`。

```powershell
node --import tsx --input-type=module -e "import dotenv from 'dotenv'; dotenv.config({path:'.env.local'}); const {GoogleSheetsReader}=await import('./src/server/guided-notes/google-sheets-reader.ts'); const {createGuidedNotesHarness}=await import('./tests/integration/guided-notes-harness.ts'); const sourceUrl='https://docs.google.com/spreadsheets/d/1JqSSOVNJuQjLn9Ld0YTBbxyHN8CYOF1aNIgt6ReO4Q0/edit?usp=sharing'; let harness; let stage='setup'; let status; let code; const started=performance.now(); try { harness=await createGuidedNotesHarness({reader:new GoogleSheetsReader()}); stage='flow'; const flowResponse=await harness.request('/import-flows',{method:'POST',body:JSON.stringify({openSequence:1})}); if(!flowResponse.ok){status=flowResponse.status;throw new Error('flow failed')} const {flowId}=await flowResponse.json(); const currentResponse=await harness.request('/current'); const current=await currentResponse.json(); stage='validate'; const previewResponse=await harness.request('/import-previews',{method:'POST',body:JSON.stringify({googleSheetsUrl:sourceUrl,flowId,expectedRevision:current.revision})}); const preview=await previewResponse.json(); if(!previewResponse.ok){status=previewResponse.status;code=preview.code;throw new Error('preview failed')} if(preview.questionCount!==100)throw new Error('wrong preview count'); stage='confirm'; const savedResponse=await harness.request('/import-previews/'+encodeURIComponent(preview.previewId)+'/confirm',{method:'POST',body:JSON.stringify({name:preview.sourceTitle})}); const saved=await savedResponse.json(); if(!savedResponse.ok){status=savedResponse.status;code=saved.code;throw new Error('confirm failed')} if(saved.currentNote.questionCount!==100)throw new Error('wrong saved count'); console.log(JSON.stringify({pass:true,sourceTitle:saved.currentNote.sourceTitle,savedName:saved.currentNote.name,questionCount:saved.currentNote.questionCount,firstQuestion:saved.currentNote.questions[0].number,lastQuestion:saved.currentNote.questions.at(-1).number,serverFlowElapsedMs:Math.round(performance.now()-started),encryptedTempStore:true})); } catch(error) { console.log(JSON.stringify({pass:false,stage,status,code:code??'ACCEPTANCE_FAILED'})); process.exitCode=1; } finally { if(harness) await harness.close(); }"
```

## 資料處理與安全檢視（T031）

- 僅接受 HTTPS `docs.google.com` 試算表路徑；API 呼叫固定到 `sheets.googleapis.com`，key 僅透過 `X-Goog-Api-Key` request header 傳遞。API key 不在網址、客戶端 bundle 或 DTO 中。
- 來源讀取錯誤會轉成穩定的繁體中文錯誤；整合測試確認帶有來源網址、key 及 provider 細節的例外不會出現在 API 回應。功能程式碼沒有輸出教材內容或密鑰的 console log。
- 持久化使用 AES-256-GCM；明文僅在伺服器記憶體處理。安全 DTO 不包含來源 URL／文件 ID、答案值、密鑰、ciphertext 或 session internals。儲存測試確認磁碟 envelope 不含教材名稱、題目文字及來源文件 ID。
- 題目文字以 React 一般文字節點顯示；UI 測試確認類 HTML 題目不會變成可執行元素。
- `.env.example` 只新增空白變數及說明；`.gitignore` 排除加密檔與同目錄暫存檔。

## 圖表一致性（T033）

已比對 `diagrams/guided-notes-components.puml`、`diagrams/guided-notes-classes.puml` 及 `diagrams/guided-notes-sequence.puml` 與最終 `src/client/`、`src/server/`、`src/shared/` 實作。角色授權、匯入流程／預覽生命週期、解析器、單一加密教材狀態、revision 與活動使用保護一致；圖表來源無須修改，既有 PNG 與來源相符。

## Speckit hooks

專案根目錄沒有 `.specify/extensions.yml`，因此沒有 before/after implement hooks 可執行。

## 實作更新（2026-11-19）

- 修正解析器的格式建議：錯誤提示會依實際題號輸出 `$A3$` 或 `$Q4_題目$`，不會把 `${number}` 當成文字顯示。`tests/unit/server/marker-parser.test.ts` 驗證具體題號格式；匯入整合測試也驗證格式錯誤回應包含 `$A2$` 建議。
- 題目與填答區標記掃描改用一致的 UTF-16 索引，避免非 BMP 字元造成錯誤定位；巢狀或格式損壞的標記會產生定位錯誤。Google Sheets 部分格線回應依 `startRow`、`startColumn` 換算絕對位置，而儲存格值仍使用格線局部索引。
- 匯入確認在非同步儲存開始前原子接受並消耗預覽。預覽在接受前過期時不會寫入；成功接受後即使儲存期間預覽到期或被取代，確認仍回報已提交狀態；儲存失敗則保留原教材及 revision。
- 最新驗證：`npm run typecheck` 通過；`npm run test:run` 通過（17 個檔案、144 項）；`npm run build` 通過。相關 parser / Sheets reader 測試為 2 個檔案、40 項；匯入 API 整合測試為 1 個檔案、12 項。
- Windows 加密儲存驗證：Windows 11 x64，`npm run test:run -- tests/unit/server/encrypted-guided-notes-store.test.ts` 通過（1 個檔案、10 項），涵蓋既有檔案替換及寫入失敗保留舊資料。
- 非 Windows 實測紀錄：Linux 嘗試透過 Docker/WSL 執行時，Docker engine pipe 無法連線且 `wsl --list --quiet` 回報 `Wsl/E_ACCESSDENIED`；沒有 macOS 主機或遠端 runner。使用者後續明確指定 Windows 為目標平台，無須驗證其他作業系統，因此這些檢查不再是待辦或驗收阻礙。
- 修正後瀏覽器複驗：使用者重新開啟 Opera 並完成登入後，在匯入頁載入格式錯誤的 Google Sheet `1TjPsbzJbilE6MzEXZrOWQp191K9Am1XxwHcTWvFbxH0`。錯誤清單顯示題號 1、3 的具體建議 `$A1$`、`$A3$`，沒有顯示字面 `${number}`；清單可捲動，原先保存的 `SE Guided Notes 100 Questions`／100 題仍保留。完整狀態矩陣及四種 viewport 的逐狀態驗收仍未完成，T032/T039 仍保持未完成。
- 進一步修正解析器：直接掃描 `$Q`／`$A` token 起點，普通文字中的 `$5` 不會消耗後續有效 Q 標記的開頭；若下一個 marker start 與目前 token 重疊，則以巢狀錯誤拒絕。單元及整合測試驗證巢狀 Q1/Q2 即使各有 A1/A2 仍拒絕並定位，且保留舊教材；一般貨幣文字前置的有效 Q7 可成功匯入。
- 匯入確認與管理寫入在最後一次狀態讀取完成後、消耗預覽／保存之前再次驗證原 teacher session。確定性整合測試在最後讀取期間替換 session，確認匯入確認與改名均回報 `SESSION_REPLACED` 且教材、revision 和寫入次數保持不變。
- T041、T042 已完成。最新 `npm run typecheck`、`npm run build` 通過；完整 Vitest 為 17 個檔案、150 項通過。T043 的全狀態四尺寸瀏覽器矩陣仍未完成；T044 已依 Windows-only 目標範圍豁免。
- T041/T042 後一次瀏覽器嘗試遇到教師登入表單，故當時沒有代替使用者輸入憑證；使用者之後完成登入，以下 final-code 複驗已接續完成。這解除了登入阻礙，但不代表其餘矩陣項目已完成。
- 使用者登入後完成 final-code 複驗：Opera GX 138.0.6044.65（Chromium 154.0.8037.99），Windows 11，100% zoom，DevTools responsive emulation。重新載入格式錯誤來源，顯示定位錯誤及具體 `$A1$`／`$A3$` 建議；現有 `SE Guided Notes 100 Questions`／100 題不變。SC-003 重新計時 37.69 秒，最後畫面確認同名與 100 題保存成功。
- final-code viewport 檢視（全部 100% zoom）：390×844 單欄，錯誤提示可見，捲動在 app 內容區內；768×1024 單欄，可見 C5/C9/G7 格式錯誤與既有 100 題教材；1280×720 雙欄，滑鼠可捲動錯誤清單，改名及整份刪除確認對話框可開啟並取消，刪題清單可在內部捲動且取消後保留 100 題；1280×600 雙欄較矮版可顯示 100 題有效來源預覽及名稱、確認/取消控制，取消後既有教材不變，亦檢查了改名對話框。四個尺寸均未觀察到外層頁面捲動或水平裁切。這些是實際觀察到的狀態，不代表每個尺寸已完成所有操作組合。
- **T032/T039/T043 仍未完成。** 尚未用瀏覽器驗證 long-question 題目、合成服務暫時故障及 active-use 拒絕狀態；尚未在四尺寸下對每種狀態完整執行滑鼠與鍵盤可達性矩陣。刪題清單的內部滑鼠捲動已觀察，登入阻礙已解除。現有自動化測試對活動使用保護有覆蓋，但不替代指定的合成瀏覽器驗收。T044 已依使用者決定豁免：本功能以 Windows 為唯一目標平台，Windows 11 x64 儲存測試 1 個檔案、10 項均通過。
