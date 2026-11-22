# Implementation Plan: 005 - 搶答結果匯出

**Branch**: 005-buzzer-results-export（Spec Kit 目標；專案未設定建立 Git branch 的 hook）
**Date**: 2026-11-22
**Spec**: [spec.md](./spec.md)

**Input**: 依 005 規格規劃，並沿用 [003 搶答活動 plan](../003-buzzer-activity/plan.md) 與 [004 搶答體驗修正 plan](../004-buzzer-ux-fixes/plan.md) 所建立的現有架構。本功能目錄原先沒有 plan.md，因此由既有範本建立本文件；不覆寫其他功能規劃。

## Summary

在教師的該輪結束與活動結束結果頁新增匯出動作，將目前已結束回合的有效成功答案及組別寫回該活動原 Google Sheets 對應填答格；無有效答案或題目已刪除時還原原始填答佔位符。重匯時以目前活動結果更新同一格。學生仍使用既有結果檢視。

沿用 002 的來源文件識別、答案標記解析及工作表位置，003 的活動摘要、順位及退回結果，004 的教師工作區、頁面同步和鍵盤可達性。新增專責結果匯出服務及 Google Sheets 寫入邊界，不建立第二套活動狀態、不改學生 DTO 或活動事件內容。

外部寫入採教師逐文件 OAuth 授權及單次原子更新。匯出前比對目前格值與佔位符／最近匯出值，發現已存在的修改即停止整批。Google API 不提供條件式儲存格寫入；規格已揭露最後檢查與套用間的協作者競爭窗口，教師須看到暫停編輯提醒。遇到逾時則回讀並核對，不直接重送。

**Architecture Blueprints**: 本功能的 [元件圖](../../diagrams/buzzer-results-export-components.puml) / [PNG](../../diagrams/buzzer-results-export-components.png)、[類別圖](../../diagrams/buzzer-results-export-classes.puml) / [PNG](../../diagrams/buzzer-results-export-classes.png)、[時序圖](../../diagrams/buzzer-results-export-sequence.puml) / [PNG](../../diagrams/buzzer-results-export-sequence.png)，並參照既有的 [003 活動圖](../../diagrams/buzzer-activity-components.puml) 與 [004 體驗圖及契約](../004-buzzer-ux-fixes/plan.md)。新圖為外部匯出細節的主要藍圖；003／004 圖仍定義原活動生命週期、加密狀態、授權角色與學生資料範圍。

## Technical Context

**Language/Version**: TypeScript 5.9；Node.js 24.7 或更新版本。

**Primary Dependencies**: 現有 React 19、Vite 8、Tailwind CSS 4、Express 5、Vitest 5、React Testing Library、jsdom 與 Node 內建 fetch。瀏覽器使用 Google Identity Services 與 Google Picker 的官方託管程式庫，伺服器以同源 fetch 呼叫 Google Sheets API v4；不新增 NPM 執行期套件。Picker 設定使用公開的 OAuth client ID、受限制的 browser API key 及 Cloud project number，Cloud project 啟用 Sheets API 與 Picker API。

**Storage**: 在既有 AES-256-GCM 加密的 data/guided-notes.enc ClassroomAggregate 加入活動原來源文件、完整原填答位置快照、每題最近匯出值及待確認匯出操作；更新儲存結構驗證與舊版相容轉換。將 aggregate/envelope 格式由 version 2 升至 version 3，保留現有 version 1 筆記資料及 version 2 課堂活動的可讀性，使用既有 GUIDED_NOTES_ENCRYPTION_KEY、同目錄原子替換與 ClassroomMutationCoordinator。OAuth access token 僅暫存在瀏覽器記憶體及單次伺服器呼叫，不寫入磁碟、localStorage、sessionStorage、SSE 或記錄。

**Testing**: 延用 Vitest 伺服器、API、客戶端、整合與加密儲存測試。計畫命令為 npm run typecheck、npm run test:run、npm run build；另以瀏覽器及合成 Google Sheet 驗證 OAuth／Picker、編輯權限、重匯、外部修改、回應逾時、師生資料範圍及四種目標視窗。本規劃階段不執行產品測試。

**Target Platform**: 現有 Windows 單一 Node.js 程序，Vite 網頁及 Express API 只監聽 loopback。Google OAuth Web origin 僅註冊本機教師頁面來源；無公開代管或多程序協調。

**Target Viewports**: 390×844、768×1024、1280×720、1280×600 CSS 像素；瀏覽器縮放 100%。

**Project Type**: 既有單一 repository 的 full-stack web application，共用 TypeScript DTO。

**Performance Goals**: 一次匯出以一個目標資料預讀與一個 Google 原子寫入批次處理全題；單一 upstream request 沿用 002 的 12 秒逾時邊界。逾時後做一次有界回讀以確認是否已套用；前端顯示匯出中及結果狀態。本功能不新增使用者端到端延遲 SLA。

**Constraints**: 僅支援活動原始 Google Sheets 及目前活動已結束回合。須同時符合本機教師 page-bound session 與 Google 文件授權；Google Picker 選取檔案識別需與活動原始識別相同。限制 OAuth scope 為單檔 drive.file，不採用可讀寫所有 Sheets 的 spreadsheets scope。沿用 003 的 server-authoritative current winner、結束階段及答案原文；不新增答題、學生結果欄位或 SSE payload。只更新目標格的 userEnteredValue；Google 批次更新不能防止最後檢查後同時發生的協作者編輯，須保留提醒及已知限制。不得記錄授權 token、完整答案、session cookie、解密 aggregate 或 Google API 回應內的無關教材內容。

**Scale/Scope**: 一個目前課堂、一個原始 Google Sheets、一位既有教師、目前設定組別及所有教材題目目標格。所有目標格合併於一次 batchUpdate；不新增歷史匯出檢視、排行榜、評分、分組、資料庫或跨程序併發控制。

## Constitution Check

| 原則 | Pre-design gate | Post-design gate |
| --- | --- | --- |
| I. MVP 範圍與可驗證品質 | **PASS** — 005 spec 限於教師在結束階段匯出、重匯及還原佔位符；學生端不變。 | **PASS** — 專責匯出路徑只處理目前活動與原文件；[data-model.md](./data-model.md)、[API contract](./contracts/buzzer-results-export-api.md) 未加入歷史頁或其他結果功能。 |
| II. 繁體中文介面與輸入驗證 | **PASS** — 不新增文字欄位；匯出階段、權限、來源與目標格錯誤均在 spec 中定義繁體中文訊息。 | **PASS** — 教師控制、busy／成功／錯誤狀態沿用繁體中文；Picker 僅接受原來源文件，取消、選錯文件及權限不符均停止且提示。 |
| III. 敏感資料保護 | **PASS** — 課堂答案與 Google 授權資料限教師使用，不能硬編碼或寫入一般記錄。 | **PASS** — 採單檔 drive.file；access token 僅短暫保存在記憶體與授權呼叫；原映射與輸出狀態留在加密 aggregate；不改學生 DTO／SSE。 |
| IV. 必要測試涵蓋 | **PASS** — spec 有功能測試及每個 EC-01–EC-10 的對應案例。 | **PASS** — [quickstart.md](./quickstart.md) 對照上述功能及所有邊界案例，包含操作前衝突與無法確認的逾時；實作完成時須執行並回報結果。 |
| V. PlantUML 圖表設計 | **PASS** — 元件、類別、時序 PlantUML 及 PNG 已存在於 diagrams。 | **PASS** — 設計沿用結果匯出三圖中的教師工作區、資格檢查、權威活動結果、原始位置、匯出狀態及 Google Sheets 原文件邊界，並保留 003／004 活動核心。 |
| VI. Viewport fit、overflow、focus stability | **PASS** — spec 指定四種視窗、外層無捲動、內部內容可達及背景更新保留焦點／捲動。 | **PASS** — 匯出按鈕放在 004 持續可見的教師階段控制區；匯出狀態原位回報、不重載頁面、不改學生頁，TC-04 涵蓋四種視窗及焦點。 |
| 測試回報 | **PASS** — 專案提供 typecheck、Vitest、build 命令。 | **PASS** — quickstart 記錄精確命令、人工 OAuth／Picker 驗收及預期結果；本規劃階段未執行產品測試。 |
| 複雜度相稱 | **PASS** — 使用現有課堂 store、活動摘要與 Google API，沒有規格外功能。 | **PASS** — 新增一個匯出協調服務與一個 Google 寫入 adapter，以承接 OAuth／原子文件更新；沒有新資料庫、長期 token vault 或新應用程式邊界。 |

## Design Overview

### 授權及匯出流程

1. 教師結果頁只在 round-ended 或 finished 且資料同步完成時顯示匯出控制。開始匯出時鎖定同頁結果操作與重複觸發，保留焦點並顯示繁中狀態。
2. 需要授權時，瀏覽器由教師手勢啟動 Google Identity Services，請求 drive.file scope；Google Picker 限制 Google Sheets 類型，並驗證被選文件 ID 等於活動保存的原文件 ID。取消、不同文件或缺少編輯權限均不呼叫寫入。
3. 沿用既有 page-bound session 與 page ID 驗證，再依 session identity 確認 teacher role（對應既有 `authorizeTeacher` 路徑）。短期 Google access token 以 Authorization 標頭傳送至同源 teacher-only route，不放在 JSON body 或 browser persistence。
4. BuzzerResultsExportService 在 ClassroomMutationCoordinator 內取得目前 activity revision、phase、結束回合 summary 及不可變原填答映射。資料未同步、活動不符、階段不符或映射不完整時先行拒絕。
5. 對每題計算唯一目標值：有目前有效 winner 時使用 answerText 加底線及既有 groupCode，例如「答案_G01」；無有效 winner 或教材已刪題時使用原始 placeholder。相同問題共用同格時拒絕整批。
6. GoogleSheetsWriter 以 OAuth token 取得目標文件及目前 target values，確認目標格仍是原佔位符或本系統最近成功輸出值。若目標值變更，先搜尋對應 marker／上次輸出值以識別移動位置；能識別時提供移回原位置的明確提示，否則回報衝突。任何 preflight 衝突均不送 batch。
7. 將所有 UpdateCells requests 放入單次 spreadsheets.batchUpdate，field mask 只含 userEnteredValue。先在加密 aggregate 寫入 pending operation，成功後提交最近輸出值與匯出時間並清除 pending operation。權杖、格內容及完整教材不進記錄或學生通知。
8. 若 Sheets 回應逾時，使用同權杖回讀全部目標格：全部符合預期則完成狀態提交；仍等於舊值則允許重試；混合、外部競爭或無法讀取則保留待確認狀態，提示教師檢查文件。由於 Google 無條件式寫入，最後 preflight 後發生的協作者編輯仍可能競爭，介面於開始前提示教師暫停編輯至完成。

### 儲存相容與背景同步

- 新匯入活動建立時，從 CurrentGuidedNotesRecord 複製 sourceDocumentId、每題 answerArea 的 worksheetTitle／cellAddress 及原始 $A<題號>$ 文字到活動快照；保留全部題目對應，包含之後從 current Guided Notes 刪除者。
- 舊 version 2 aggregate 升級至 version 3 時保留所有活動、提交與課堂狀態。若 currentActivityId 對應的 Guided Notes 尚在，先由現有 question.answerArea 補入可得映射；舊活動缺少的標記可在授權後透過原來源文件重建。若原文件識別或位置無法復原，匯出 fail closed，其他活動讀取仍可使用。
- 最近一次成功寫入值、原始 placeholder 與 pending operation 存於加密 aggregate；不存 access token。匯出狀態不加入 public activity DTO、student DTO 或 revision-only SSE event。教師以匯出 POST 回應更新目前狀態。
- 共享 ClassroomMutationCoordinator 負責串列匯出與活動退回／教材異動，避免匯出快照與本機提交順序不一致。Google 網路工作期間前端停用重複操作；操作完成後教師可退回並再次匯出。

### Constitution Check 後設計結論

所有適用原則均通過。沒有 NEEDS CLARIFICATION；單檔 OAuth 權限、整批 Sheets 原子更新、逾時回讀、舊 aggregate 升級、敏感資料邊界及 viewport 驗收皆已在研究與 Phase 1 契約定義。唯一無法由 Google API 保證的是外部協作者於最後一次讀取後、原子更新前的同時修改；spec、研究、介面提醒及 quickstart 均明確描述其界線，沒有對該競爭情境宣稱保證。

## Project Structure

### Documentation（本功能）

    specs/005-buzzer-results-export/
    ├── plan.md
    ├── research.md
    ├── data-model.md
    ├── contracts/
    │   └── buzzer-results-export-api.md
    ├── quickstart.md
    └── tasks.md                         # /speckit-tasks 後續產生

### Source Code（repository root）

    src/
    ├── client/
    │   ├── api/
    │   │   └── buzzer-activity-api.ts   # teacher-only 結果匯出請求
    │   ├── buzzer-activity/
    │   │   └── google-sheets-authorization.ts  # GIS token 及 Picker 單檔授權
    │   └── components/
    │       └── TeacherBuzzerActivity.tsx # 結束階段匯出控制及狀態
    ├── server/
    │   ├── app.ts                       # 建立並注入匯出服務
    │   ├── buzzer-activity/
    │   │   ├── activity-model.ts        # 原位置快照、最近匯出值與 pending state
    │   │   ├── buzzer-activity-routes.ts # role/session protected export route
    │   │   └── buzzer-results-export-service.ts # preflight、狀態協調、逾時復原
    │   └── guided-notes/
    │       ├── encrypted-guided-notes-store.ts # aggregate v3 migration
    │       └── google-sheets-writer.ts # 目標讀取及原子批次更新
    └── shared/
        └── buzzer-results-export-contracts.ts # request、response、錯誤碼

    tests/
    ├── unit/
    │   ├── client/                     # end-stage button、Picker mismatch、focus
    │   └── server/                     # mapping、preflight、batch、migration
    └── integration/                    # protected route、OAuth handoff、re-export

    .env.example                        # 空白公開設定欄位與既有 server key 名稱
    README.md                           # 本機 Cloud project、Picker 與驗收設定說明

**Structure Decision**: 保留 001–004 的 src/client、src/server、src/shared 分層和單一 Express／React 應用。路由沿用 /api/buzzer-activity 與現有 page-bound teacher session；結果與組別沿用 BuzzerActivityService 及 activity-summary。只有外部 Google 寫入與失敗復原採新專責服務及 adapter。Google OAuth 不取代本機登入。學生 GET、DTO、SSE payload 維持原範圍。

## Complexity Tracking

無憲章違規，無需新增專案、資料庫或通用歷史匯出層。新增匯出協調服務、Google Sheets writer、逐文件 OAuth 設定及 aggregate migration 均由原文件寫回、單檔授權、重匯與錯誤復原需求直接支持。

