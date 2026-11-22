# Quickstart: 搶答結果匯出

## Purpose

驗證 teacher-only 結果匯出、Google 單檔授權、重匯更新／還原原佔位符及失敗保護。自動化測試以合成 Google API 與工作表資料完成，不會連到真實 Google Cloud 專案。

## Prerequisites

- Node.js 24.7 或更新版本、npm，及支援 Web Locks 的桌面瀏覽器。
- 專案既有教師與學生合成帳號；首次建立時依 README 設定 DEMO_INITIAL_PASSWORD 並執行 npm run seed:demo。
- 已設定既有 GUIDED_NOTES_ENCRYPTION_KEY 及 server-side GOOGLE_SHEETS_API_KEY，用於加密課堂狀態與 002 公開來源讀取。
- 建立測試 Google Cloud project，啟用 Drive、Sheets 與 Picker API，並加入合成教師 Google 帳號至 OAuth 測試使用者。
- 建立 OAuth Web client，註冊本機應用程式 origin `http://localhost:5173`，將 client secret 設為僅供伺服器讀取的 `GOOGLE_OAUTH_CLIENT_SECRET` 環境變數。
- 建立 Picker Browser API key，限制為 app 本機 HTTP referrer、Google Picker API；依 Google Picker 官方需求，允許 Picker iframe 使用 docs.google.com。
- 以 .env.local 設定 VITE_GOOGLE_CLIENT_ID、VITE_GOOGLE_PICKER_API_KEY、VITE_GOOGLE_CLOUD_PROJECT_NUMBER。這三者是瀏覽器使用的公開設定，需設定 API／來源限制，不得當作秘密或放入其他來源的環境。
- 準備一份合成 Google Sheets 學習單，含多題 Q/A 標記，且授權測試老師帳號有編輯權。不要使用學生真實資料或正式課程文件。

如果合成帳號資料尚未建立，從專案根目錄執行：

    npm run seed:demo

## Start the app

開兩個終端機，在專案根目錄分別執行：

    npm run api:dev

    npm run dev

在瀏覽器開啟 http://localhost:5173，以既有 T001 教師合成帳號登入。使用此登入頁與 Google 測試帳號分別驗證本機教師角色及原來源文件編輯權限。

## End-to-end acceptance

1. 匯入測試 Google Sheets。確認題目標記與原 $A<n>$ 填答標記已動態解析，並完成至少兩個組別、兩個題目的搶答。
2. 在 round-ended 結果頁按匯出，完成 Google 授權碼流程並在 Picker 選取原文件。取消或選錯文件時確認未寫入。
3. 有成功答案的題目於對應來源格寫入答案與既有 groupCode，例如 正確答案_G01；驗收答案包含換行及特殊符號。無成功答案、尚未開始及未產生結果的題目保留原 $A<n>$。確認其他格值、公式、樣式、合併及工作表未變。
4. 老師退回目前 winner。若有遞補組別，再匯出並確認同一來源格更新為遞補答案與組別，不附加舊內容。若沒有有效候選，或從目前 Guided Notes 刪除題目後匯出，確認原來源格恢復原 $A<n>$ 標記。
5. 建立同一次匯出同時保留一個原佔位符並恢復另一個的情境，確認摘要佔位符題數為 2。重新整理後在同一活動重匯，確認沿用有效授權且沒有新 Picker。用相同 Google Sheets 建立新活動（先復原匯入標記），確認首次匯出須完成新的活動授權；再驗證到期及撤銷也須重授權。
6. 匯出前在 Google Sheets 手動修改一個目標格；確認頁面顯示暫停編輯提醒、衝突題號及未寫入，且批次其他格也未被部分更新。另將原 placeholder 或上次輸出值移至其他儲存格，確認指出題號並要求移回原位置；來源標記／格子遺失時不可猜測位置。再測試權限撤銷、來源刪除、錯誤 Picker 檔案及權杖逾時，確認沒有成功訊息或未授權寫入。
7. 用 Google API 測試替身暫停第一批並觸發退回答案、重試與同文件的新活動匯出。模擬逾時後讀到舊值、預定值、混合值及讀取失敗，分別驗證可重試確認、可確認格值成功或提示檢查。原批次沒有明確結束前，同文件的新請求不得再送批次。讓原批次晚到並明確結束後，核對下一次匯出使用最新快照。全部值符合但批次仍未結束時，確認成功摘要同時顯示暫停編輯提醒；重新整理後限制仍在，原批次確認結束後才解除。另模擬程序重啟，確認文件寫入限制保留。
8. 完成一次有結果匯出，再用瀏覽器重新開啟學生組別頁。確認學生端仍只有 003 規定的結束階段 winner 與 groupCode，沒有匯出控制、授權狀態、其他組答案或儲存格位置。
9. 在 390×844、768×1024、1280×720、1280×600 CSS 像素及 100% 縮放測試匯出按鈕、提醒、進度、摘要及錯誤訊息。確認滑鼠／鍵盤可及、頁面無外層捲動且焦點及內部捲動位置穩定。
10. 使用合成舊版活動，分別提供同一份匯入保存的原始映射，以及僅能從現行文件找到唯一移動標記的資料。確認前者可依原始證據驗證位置，後者指出缺少原始映射的題號且整批無寫入。
11. 以測試替身讓 A、B 依序完成，保留原請求並重送 A 與 B。驗證 A 回傳 `EXPORT_OPERATION_EXPIRED` 且沒有 Google 呼叫；B 回傳同一份摘要及目前寫入狀態，兩者均不送出寫入。

最後一次 preflight 讀取後才發生的協作者同時編輯，Google Sheets API 無法提供 compare-and-swap 以保證偵測或阻止。驗收需確認匯出前的提醒清楚可見，並驗證預先存在且可觀察到的修改會被整批拒絕；不可宣稱涵蓋未觀察到的競爭窗口。

## Automated validation commands

功能實作後從專案根目錄執行：

    npm run typecheck

預期結果：client、shared、server TypeScript 無錯誤。

    npm run test:run

預期結果：既有及新增單元、API、integration、client tests 全部通過。新增測試須涵蓋 data migration、原始映射、winner 格式、佔位符復原、scope／role／phase、conflict、atomic request、逾時 reconciliation、學生資料範圍及每項 spec edge case。

    npm run build

預期結果：server typecheck 與 Vite production build 成功。

## Implementation validation results (2026-11-22)

- `npm run typecheck` — passed; client, shared and server TypeScript checks completed without errors.
- `npm run test:run -- --maxWorkers=4` — passed: 41 test files and 309 tests. This includes the synthetic Google API integration journey plus service, writer, authorization, recovery, migration and client tests. The missing-configuration client test explicitly stubs all three public Google settings to empty values, so the configured local `.env.local` cannot accidentally start GIS loading.
- `npm run build` — passed; server typecheck and Vite production build completed.
- The synthetic Google scenarios for refresh/re-authorization, permissions, retained/restored placeholders, legacy moved targets, pending and late batch settlement, and ordered operation replay are covered by automated tests. No real Google Cloud account or sheet was contacted.
- The Google client ID, Picker key, project number and server client secret are present in `.env.local` (values were not displayed). The signed-in synthetic teacher page and its session/status API requests returned successfully. The first live export against an older activity failed closed because Q1 had no saved import-time cell mapping; it sent no write. The same user-confirmed synthetic `SE Guided Notes` sheet was re-imported, creating an activity with original mappings for Q1–Q6.
- Live Google acceptance completed through the user-operated OAuth and Picker flow on the dedicated synthetic sheet. T001 ended a round containing accepted Q1/G01 answer `合成答案` followed by a newline and `符號 & <測試>`, plus Q2/G02 answer `第二題答案 / ?`, then exported. The persisted operation summary reported 2 written results, 4 placeholders, and 0 unchanged results. Sheet review confirmed Q1 contains the multiline answer followed by `_G01`, Q2=`第二題答案 / ?_G02`, and Q3–Q6 retained `$A3$` through `$A6$` in their original cells. A brief manual range-entry typo during review was undone; Q3 was then re-read as `$A3$` before continuing.
- In the same ended activity, T001 returned the Q1/G01 answer and exported again without a new OAuth/Picker flow. The operation summary reported 0 written answers, 5 placeholders, and 1 unchanged answer. Read-back confirmed Q1 restored `$A1$` while Q2 remained `第二題答案 / ?_G02`.
- Late-batch recovery now waits for and returns a persisted success or definite rejection when settlement arrives during target read-back, while reporting a newer same-document pending restriction. Client regressions confirm a prior activity's late pending success/error triggers current-activity status refresh without carrying its recovery ID or warning into the replacement activity.
- `tests/unit/server/encrypted-guided-notes-store.test.ts` passed three consecutive runs (18 tests each). Each run performs 24 encrypted record replacements and 12 v2 migration-to-v3 atomic replacements. The controlled rename dependency deterministically throws `EPERM` twice and succeeds on its third call; a separate exhausted-retry test makes six controlled `EPERM` failures while using the real temporary file, then verifies the prior encrypted file is unchanged and the temporary file is removed. Permanent non-transient failures report only the operation stage and safe filesystem error code.
- Pending-write guidance is visible after reload even during preparation, where no export control is shown. When same-revision polling confirms settlement, the pending-only message clears while the valid cell-value summary stays visible.
- Responsive emulation was used to inspect 390×844, 768×1024, 1280×720 and 1280×600 CSS-pixel viewports at 100% zoom. At each size `window.innerWidth/innerHeight` matched the requested viewport, and document/body `scrollWidth/scrollHeight` equaled their client dimensions (no outer overflow). Visual review showed the teacher ended-activity controls and content at each size. At 1280×600 the page has internal overflow containers; their `tabIndex=0` and mouse-wheel plus focused `PageDown` both moved the answer-detail panel internally. Component tests verify keyboard focusability, preservation of the duration draft and focus, and preservation of both internal panel `scrollTop` values across same-phase background refreshes. The teacher view's only input is `type="number"`; native number inputs do not expose text caret/selection ranges, so caret/selection preservation is not applicable to this screen.
- The PlantUML component, class and sequence diagrams were reviewed against the implementation; no diagram changes were needed.

The automated outcomes above are the actual results for this implementation run. The manual real-Google OAuth/Picker, export, and cell readback acceptance is complete. T027 is complete: all four viewport sizes were checked with no outer scrolling; internal overflow is reachable with mouse and keyboard; and the component regression test confirms input value/focus and internal scroll positions survive same-phase background refreshes. Caret/selection does not apply to the teacher view's number input.

