# Implementation Plan: 005 - 搶答結果匯出

**Branch**: 005-buzzer-results-export（Spec Kit 目標；專案未設定建立 Git branch 的 hook）
**Date**: 2026-11-22
**Spec**: [spec.md](./spec.md)

**Input**: 依 005 規格規劃，並沿用 [003 搶答活動 plan](../003-buzzer-activity/plan.md) 與 [004 搶答體驗修正 plan](../004-buzzer-ux-fixes/plan.md) 所建立的現有架構。本功能目錄原先沒有 plan.md，因此由既有範本建立本文件；不覆寫其他功能規劃。

## Summary

在教師的該輪結束與活動結束結果頁新增匯出動作，將目前已結束回合的有效成功答案及組別寫回該活動原 Google Sheets 對應填答格；無有效答案或題目已刪除時還原原始填答佔位符。重匯時以目前活動結果更新同一格。學生仍使用既有結果檢視。

沿用 002 的來源文件識別、答案標記解析及工作表位置，003 的活動摘要、順位及退回結果，004 的教師工作區、頁面同步和鍵盤可達性。新增專責結果匯出服務及 Google Sheets 寫入邊界，不建立第二套活動狀態、不改學生 DTO 或活動事件內容。

外部寫入採教師、活動與單一文件綁定的 OAuth 授權及單次原子更新。重新整理沿用伺服器的有效短期授權。匯出前立即驗證原位置與格值，發現已存在的修改即停止整批；介面提醒暫停編輯。逾時時回讀目標格，並防止尚未結束的舊批次與同文件的新寫入重疊。

**Architecture Blueprints**: 本功能的 [元件圖](../../diagrams/buzzer-results-export-components.puml) / [PNG](../../diagrams/buzzer-results-export-components.png)、[類別圖](../../diagrams/buzzer-results-export-classes.puml) / [PNG](../../diagrams/buzzer-results-export-classes.png)、[時序圖](../../diagrams/buzzer-results-export-sequence.puml) / [PNG](../../diagrams/buzzer-results-export-sequence.png)，並參照既有的 [003 活動圖](../../diagrams/buzzer-activity-components.puml) 與 [004 體驗圖及契約](../004-buzzer-ux-fixes/plan.md)。新圖為外部匯出細節的主要藍圖；003／004 圖仍定義原活動生命週期、加密狀態、授權角色與學生資料範圍。

## Technical Context

**Language/Version**: TypeScript 5.9；Node.js 24.7 或更新版本。

**Primary Dependencies**: 沿用 React 19、Vite 8、Tailwind CSS 4、Express 5、Vitest 5、React Testing Library、jsdom 與 Node fetch。瀏覽器使用 Google Identity Services 授權碼彈窗與 Google Picker；伺服器交換 OAuth 授權碼，透過 Drive API v3 驗證原文件的編輯能力，再透過 Sheets API v4 原子寫入。Cloud project 啟用 Drive、Sheets 與 Picker API。公開 OAuth client ID、受限制的 Picker key、Cloud project number 供前端使用；OAuth client secret 只由伺服器環境提供。

**Storage**: 既有 AES-256-GCM 加密 ClassroomAggregate 升級至 v3，保留 v1／v2 相容性。原始位置與最近匯出摘要依活動保存，待確認操作依來源文件保存，跨活動或重啟仍可限制該文件的後續寫入。短期 OAuth access token 僅存在伺服器記憶體及選檔期間的瀏覽器記憶體。

**Testing**: 延用 Vitest 伺服器、API、客戶端、整合與加密儲存測試。計畫命令為 npm run typecheck、npm run test:run、npm run build；另以瀏覽器及合成 Google Sheet 驗證 OAuth／Picker、編輯權限、重匯、外部修改、回應逾時、師生資料範圍及四種目標視窗。本規劃階段不執行產品測試。

**Target Platform**: 現有 Windows 單一 Node.js 程序，Vite 網頁及 Express API 只監聽 loopback。Google OAuth Web origin 僅註冊本機教師頁面來源；無公開代管或多程序協調。

**Target Viewports**: 390×844、768×1024、1280×720、1280×600 CSS 像素；瀏覽器縮放 100%。

**Project Type**: 既有單一 repository 的 full-stack web application，共用 TypeScript DTO。

**Performance Goals**: 正常匯出以一次目標預讀及一次 Google 原子批次處理。12 秒為介面等待邊界；逾時後執行有界回讀，伺服器仍接收原請求結果。待確認期間以文件為單位限制後續寫入。

**Constraints**: 僅支援活動原始 Google Sheets 及目前活動已結束回合。須同時符合本機教師 page-bound session 與 Google 文件授權；Google Picker 選取檔案識別需與活動原始識別相同。限制 OAuth scope 為單檔 drive.file，不採用可讀寫所有 Sheets 的 spreadsheets scope。沿用 003 的 server-authoritative current winner、結束階段及答案原文；不新增答題、學生結果欄位或 SSE payload。只更新目標格的 userEnteredValue；Google 批次更新不能防止最後檢查後同時發生的協作者編輯，須保留提醒及已知限制。不得記錄授權 token、完整答案、session cookie、解密 aggregate 或 Google API 回應內的無關教材內容。

**Scale/Scope**: 一個目前課堂、一個原始 Google Sheets、一位既有教師、目前設定組別及所有教材題目目標格。所有目標格合併於一次 batchUpdate；不新增歷史匯出檢視、排行榜、評分、分組、資料庫或跨程序併發控制。

## Constitution Check

| 原則 | Pre-design gate | Post-design gate |
| --- | --- | --- |
| I. MVP 範圍與可驗證品質 | **PASS** — 005 spec 限於教師在結束階段匯出、重匯及還原佔位符；學生端不變。 | **PASS** — 專責匯出路徑只處理目前活動與原文件；[data-model.md](./data-model.md)、[API contract](./contracts/buzzer-results-export-api.md) 未加入歷史頁或其他結果功能。 |
| II. 繁體中文介面與輸入驗證 | **PASS** — 不新增文字欄位；匯出階段、權限、來源與目標格錯誤均在 spec 中定義繁體中文訊息。 | **PASS** — 教師控制、busy／成功／錯誤狀態沿用繁體中文；Picker 僅接受原來源文件，取消、選錯文件及權限不符均停止且提示。 |
| III. 敏感資料保護 | **PASS** — 課堂答案與 Google 授權資料限教師使用，不能硬編碼或寫入一般記錄。 | **PASS** — 採單檔 drive.file；access token 僅短暫保存在記憶體與授權呼叫；原映射與輸出狀態留在加密 aggregate；不改學生 DTO／SSE。 |
| IV. 必要測試涵蓋 | **PASS** — spec 有功能測試及每個 EC-01–EC-10 的對應案例。 | **PASS** — [quickstart.md](./quickstart.md) 對照上述功能及所有邊界案例，包含操作前衝突與無法確認的逾時；實作完成時須執行並回報結果。 |
| V. PlantUML 圖表設計 | **PASS** — 元件、類別、時序 PlantUML 及 PNG 齊備。 | **PASS** — 三圖明列活動文件授權、來源文件待確認操作與逾時確認，供實作依循；任務清單的最終藍圖核對負責驗證實作。 |
| VI. Viewport fit、overflow、focus stability | **PASS** — spec 指定四種視窗、外層無捲動、內部內容可達及背景更新保留焦點／捲動。 | **PASS** — 匯出按鈕放在 004 持續可見的教師階段控制區；匯出狀態原位回報、不重載頁面、不改學生頁，TC-04 涵蓋四種視窗及焦點。 |
| 測試回報 | **PASS** — 專案提供 typecheck、Vitest、build 命令。 | **PASS** — quickstart 記錄精確命令、人工 OAuth／Picker 驗收及預期結果；本規劃階段未執行產品測試。 |
| 複雜度相稱 | **PASS** — 使用現有課堂 store、活動摘要與 Google API，沒有規格外功能。 | **PASS** — 新增一個匯出協調服務與一個 Google 寫入 adapter，以承接 OAuth／原子文件更新；沒有新資料庫、長期 token vault 或新應用程式邊界。 |

## Design Overview

### 授權及匯出流程

1. 結果已同步且處於 round-ended 或 finished 時顯示教師匯出控制及暫停編輯提醒。操作過程維持焦點與捲動位置。
2. 首次匯出由教師手勢啟動 GIS 授權碼流程。伺服器驗證既有教師 session、精確來源與一次性請求，交換短期 `drive.file` 權杖。Picker 選取原文件後，伺服器比對保存的文件識別並驗證 Drive 編輯能力，才啟用綁定。
3. 同一教師與活動重新整理後可沿用有效綁定。新活動即使使用相同文件，仍須重新授權；權杖過期、撤銷、登出或程序重啟時也須重新授權。匯出端點依伺服器綁定取得權杖，無須由瀏覽器提交權杖。
4. 匯出服務驗證目前活動、階段及 revision，讀取權威結果並鎖定該次快照。每題只使用持有原始證據的匯入映射；有有效答案則使用答案與既有組別代碼，其餘使用原佔位符。
5. 在送件前立即讀取目標格，驗證位置唯一、仍可辨識且值符合原佔位符或最近成功值。發現衝突、位置移動或缺少原始映射就停止整批。掃描移動的標記只供提示回原位置。
6. 同一來源文件沒有尚未結束的批次時，先持久化待確認操作，再原子寫入目標值欄位。送件後允許其他活動狀態操作更新本機狀態；原批次維持確認時的快照。寫入成功後以最新 aggregate 為基礎，只更新該操作的匯出狀態。
7. 回應逾時後回讀目標格。格值摘要與原批次是否結束分開回報；原批次仍未結束時，同一文件維持寫入限制，教師端在重新整理後亦以唯讀狀態端點恢復暫停編輯提醒。確認原批次結束後，下一批仍須重新驗證授權、目前 revision 與目標格。
8. 成功摘要分列寫入答案、原已相同的答案及保留／恢復的佔位符。只重播最近一次完成操作的摘要，較舊的已完成操作識別用於拒絕延遲重試，避免再寫入。學生 DTO 與 SSE 沿用既有內容。

### 儲存相容與背景同步

- 新匯入活動建立時，從 CurrentGuidedNotesRecord 複製 sourceDocumentId、每題 answerArea 的 worksheetTitle／cellAddress 及原始 $A<題號>$ 文字到活動快照；保留全部題目對應，包含之後從 current Guided Notes 刪除者。
- 舊 v2 aggregate 保留所有活動、提交與課堂狀態。僅用同一份匯入（相同 guidedNotesId 及來源文件）的既有原始映射或等效的匯入時紀錄補值。缺少題目的原始位置證據時指出題號並停止整批，即使現行文件只有一個匹配標記也適用。
- 最近成功值與摘要依活動保存。尚未確認結束的操作依來源文件保存在加密 aggregate，跨活動替換及程序重啟仍有效。Teacher POST 只回應該頁的操作狀態；學生 DTO／SSE 不含此資料。
- ClassroomMutationCoordinator 串列化取得快照、確認版本、保留來源文件待確認操作與開始寫入，並在送件後釋放本機 mutation。應用程式可退回答案或變更活動；完成或回讀更新時以操作識別核對最新 aggregate，避免覆寫已更新的本機結果。同一文件直到原批次明確結束才可新寫入。

### Constitution Check 後設計結論

適用憲章原則均已納入設計，並重新繪製三張主要藍圖。任務清單已涵蓋活動授權、佔位符摘要、既有映射及在途寫入驗收。最後 preflight 後的外部編輯仍可能未被偵測；若無法證明原批次已結束，同文件持續只允許回讀確認。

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
    │   │   ├── buzzer-results-export-service.ts # preflight、狀態協調、逾時復原
    │   │   └── google-sheets-authorization.ts # OAuth 交換、選檔確認、活動授權綁定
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

    .env.example                        # 空白公開設定欄位與伺服器端 OAuth secret 名稱
    README.md                           # 本機 Cloud project、Picker 與驗收設定說明

**Structure Decision**: 保留 001–004 的 src/client、src/server、src/shared 分層和單一 Express／React 應用。路由沿用 /api/buzzer-activity 與現有 page-bound teacher session；結果與組別沿用 BuzzerActivityService 及 activity-summary。只有外部 Google 寫入與失敗復原採新專責服務及 adapter。Google OAuth 不取代本機登入。學生 GET、DTO、SSE payload 維持原範圍。

## Complexity Tracking

無憲章違規，無需新增專案、資料庫或通用歷史匯出層。新增匯出協調服務、Google Sheets writer、逐活動文件 OAuth 設定及 aggregate migration 均由原文件寫回、單檔授權、重匯與錯誤復原需求直接支持。

