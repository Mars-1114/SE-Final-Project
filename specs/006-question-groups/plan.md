# Implementation Plan: 006 - 題組支援

**Branch**: `006-question-groups`（Spec Kit feature identifier；專案未設定建立 Git branch 的 hook）  
**Date**: 2026-11-23  
**Spec**: [spec.md](./spec.md)

**Input**: 依 006 題組支援規格規劃，沿用 [002 題目匯入 plan](../002-import-guided-notes/plan.md) 的標記解析、加密學習單與管理邊界，[003 搶答活動 plan](../003-buzzer-activity/plan.md) 的題目選取、批次答案與逐題結果，以及 [004 搶答體驗修正 plan](../004-buzzer-ux-fixes/plan.md) 的背景同步、焦點保留及視窗配置。整合方式比照 [005 結果匯出 plan](../005-buzzer-results-export/plan.md)：擴充既有邊界，不建立第二套活動或學習單服務。

## Summary

擴充 002 的 Guided Notes 標記解析，將題組號保存在每題資料中並透過既有教師介面呈現；教師選題及刪題時以完整題組為單位。擴充 003 的活動題目快照、準備階段選取、學生答案畫面與既有批次操作，使題組作答、收回與重送均整組處理，同時保留逐題答案、順位、老師退回及結果呈現。

沿用現有 TypeScript／React／Express 邊界、同源端點、AES-256-GCM 加密 classroom aggregate、課堂 mutation coordinator 及答案操作佇列。不新增服務程序、資料庫、外部 API 或 runtime dependency。新 question metadata 為選用欄位；舊資料缺欄位時視為單題，沿用 aggregate v3，不要求全體資料遷移。題組完整性由伺服器依活動題目快照驗證；一次批次中的不完整題組可個別拒絕，其他有效題組與單題仍照常處理。

**Architecture Blueprints**: 本功能的 [元件圖](../../diagrams/question-groups-components.puml) / [PNG](../../diagrams/question-groups-components.png)、[類別圖](../../diagrams/question-groups-classes.puml) / [PNG](../../diagrams/question-groups-classes.png)、[時序圖](../../diagrams/question-groups-sequence.puml) / [PNG](../../diagrams/question-groups-sequence.png) 是題組整合的主要藍圖。既有 [002 導入圖](../../diagrams/guided-notes-components.puml)、[003 活動圖](../../diagrams/buzzer-activity-components.puml) 及 [004 體驗規範](../004-buzzer-ux-fixes/plan.md) 分別界定來源解析／加密儲存、活動生命週期／答案順位，以及同步和介面穩定性。

## Technical Context

**Language/Version**: TypeScript 5.9.3；Node.js 24.7.0 或更新版本。

**Primary Dependencies**: 沿用 React 19.3.1、Vite 8.3.8、Tailwind CSS 4.3.5、Express 5.3.0、tsx 4.23.15、Vitest 5.1.0、React Testing Library 16.3.3 及 jsdom 31.0.1。只使用既有 Node.js、瀏覽器及測試依賴，不新增套件。

**Storage**: 沿用加密檔案 data/guided-notes.enc 及 ClassroomAggregate formatVersion 3。Current Guided Notes 與 ActivityQuestion 快照新增選用 groupNumber；缺少此欄位的歷史資料代表單題。逐題答案、BatchOperation、時間及結果仍放在現有加密活動紀錄，不新增群組答案資料庫或格式版本。

**Testing**: 沿用 Vitest parser、storage、活動模型／service、API、client 與整合測試，另做四種目標視窗的瀏覽器驗收。規劃命令：npm run typecheck、npm run test:run、npm run build。此規劃階段不執行產品測試。

**Target Platform**: Windows 本機 Node.js 應用程式；Vite 與 Express 維持 loopback 監聽。沿用 001 page-bound session 及 teacher／student group 身分。

**Target Viewports**: 390×844、768×1024、1280×720、1280×600 CSS pixels；瀏覽器縮放 100%。

**Project Type**: 既有單一 repository 的 React／Vite client、Express／Node server 及 shared TypeScript contracts。

**Performance Goals**: 按 SC-005 計時：教師從準備畫面選取一個兩題題組及一題單題並開始，限 30 秒；學生完成同一題組並一次送出，限 2 分鐘。按 SC-001–SC-004 驗證 100% 成員完整性及零部分題組狀態。

**Constraints**: 題組號依標記識別，不能依工作表位置判定。題號跨題組及單題唯一；每組至少兩題。教師選取與刪除由伺服器確認包含全部成員。答案一次送出時按題組／單題分開驗證；不完整題組拒絕整組而不阻擋其他有效項目。題組收回及重送限整組；老師退回任一成員後，該學生組別不得再收回或重送整組。逐題排名及老師逐題退回沿用 003。無效操作不得部分改變所屬題組或教材；同批其他有效單位依規格處理。

**Scale/Scope**: 一份目前 Guided Notes、一個目前活動、既有老師及學生組別；支援同份學習單混合單題及多個題組，不設硬編碼題數或題組數。附件為六題兩組的格式樣本。

## Constitution Check

| 原則 | Pre-design gate | Post-design gate |
| --- | --- | --- |
| I. MVP 範圍與可驗證品質 | **PASS** — 006 規格只要求標記辨識、整組選取／刪除、整組答案生命週期；不新增題組評分、編輯器或外部文件寫入。 | **PASS** — 設計只在 002／003 現有流程上保存及操作 groupNumber；資料模型、契約及 quickstart 對應 FR-001–FR-017 與 SC-001–SC-007。 |
| II. 繁體中文介面與輸入驗證 | **PASS** — 規格定義標記、題組完整性、題目選取／刪除、答案長度及可行動錯誤訊息。 | **PASS** — 契約沿用既有繁體中文錯誤格式，新增題組錯誤包含組號、缺少題號或需整組操作的提示。 |
| III. 敏感資料保護 | **PASS** — 沿用 001、002、003 的 session／角色權限與加密答案儲存；不新增秘密或外部權杖。 | **PASS** — 題目與答案仍只經授權頁面及加密 aggregate 傳遞；驗收使用合成資料，確認學生的回應與介面不公開順位，記錄不包含完整答案或憑證。 |
| IV. 必要測試涵蓋 | **PASS** — TC-01–TC-08 及 TC-E01–TC-E10 涵蓋每一功能及邊界情境。 | **PASS** — 任務與 quickstart 納入 TC-E06 超長題組的介面與端點回歸測試、TC-E10 伺服器狀態測試、最後一組刪除、交錯題號順位及 SC-005 人工計時。 |
| V. PlantUML 圖表設計 | **PASS** — 006 元件、類別、時序圖及 PNG 均存在；同時參照 002、003、004 的既有架構圖。 | **PASS** — 三張 006 圖描繪共用匯入與加密儲存、活動驗證、混合批次接受／拒絕，以及整組收回／重送；三張圖的 PlantUML 原始檔均通過語法檢查，修正後的時序圖已重新渲染並檢視。 |
| VI. Viewport fit、reachable overflow、focus stability | **PASS** — 規格涵蓋教師學習單管理／準備及學生作答頁的四個目標視窗、內部可達區域與背景更新狀態保留。 | **PASS** — 延用 004 內部捲動與穩定 keyed 輸入；quickstart 要求每種視窗驗證頁面無捲動及輸入／焦點／選取／捲動不變。 |
| 測試回報 | **PASS** — 002–005 已建立專案驗收命令。 | **PASS** — quickstart 列出精確命令及人工案例；本 plan 階段不執行產品測試，實作完成時須回報實際結果。 |
| 複雜度相稱 | **PASS** — 專案技術及同一課堂資料模型皆已確立，無未決技術選擇。 | **PASS** — 將群組作為題目 metadata 與既有操作集合，不增加外部服務、資料庫、活動程序或必要 schema migration。 |

## Design Overview

### 匯入、保存及刪題（沿用 002）

1. 擴充 marker-parser 的起始標記偵測及語法解析以識別 G 題組標記；將 groupNumber 與既有題號、題目文字、來源位置、填答區一同解析。A 標記仍只由全域唯一題號配對。
2. 驗證 groupNumber 與 questionNumber 均為正整數 canonical decimal string，Q/A 各自唯一且完整配對，每組至少兩題；任何錯誤均使整個 preview 無效，並保留現有動態儲存格定位及錯誤彙整方式。
3. 擴充 GuidedNotesQuestionRecord 與 GuidedNotesQuestionDto。新資料對群組題目填 groupNumber，單題在回應中為 null；歷史資料欄位缺失時正規化為 null。只增加選用欄位，維持 encrypted aggregate v3 與舊資料可讀性。
4. current panel 以題組標籤呈現成員；刪除 dialog 以題組為選項，前端送出組內完整 questionNumbers。GuidedNotesService 在同一 mutation coordinator 內再次核對 note ID、revision、ActivityUseGuard、題號有效性及整組完整性，避免手動或舊 client 刪除單一成員。
5. 不改變 002 的 source reader、匯入確認、原始 Google Sheets 只讀邊界或答案位置快照。

### 教師準備階段選取（沿用 003）

1. createBuzzerActivity 將 groupNumber 從 Guided Notes 快照複製至 ActivityQuestion；未帶欄位的舊紀錄在活動 view 視為單題。
2. TeacherBuzzerActivity 依同一 question snapshot 建立可選單位：單題各自一項、相同 groupNumber 所有成員合成一項。單位依最早成員的 displayOrder 排序，組內仍依既有題目順序顯示。勾選或取消題組會同步選取／取消全部成員。
3. client 延用 create-round request 的 questionNumbers，以既有 round API 傳送題組全體成員。伺服器核對活動身分及階段版本後，由 createRound 確認所選題組皆完整，題目屬目前活動且未使用。含題組時，依活動快照的 `displayOrder` 篩出選定題目並保存為 `round.questionNumbers`。只有單題的回合沿用現有保存順序。違規時整次拒絕，保留回合及已用題號。學習單使用中限制只適用於刪題，老師仍可在準備階段選取未使用的題目。

### 學生答案、整組收回與重送（沿用 003／004）

1. 學生 view 中每題 DTO 加 groupNumber；學生 UI 將同組題目與答案欄呈現在同一區塊，保留各題的文字、答案欄及本組逐題提交狀態。順位僅由伺服器計算並依 003 提供給老師。學生回應及介面在各階段均不公開順位，並維持既有階段的結果公開範圍。題組提交與重送共用既有「一次送出」，單題保有「送出本題」。
2. 一次送出時，前端略過全空白題組，並將已輸入的非空白答案送往既有批次端點。含已填題組的批次不走前端的整批答案長度攔截。伺服器先沿用請求格式、授權及回合檢查，再依活動快照辨識提交單位。將這類批次的長度與完整性檢查移出整批格式驗證，按題組或單題套用。缺漏或含超長答案的題組整組拒絕，回傳待修正題號及原因，前端保留該組草稿並套用其他單位的接受結果。只有單題答案的批次保留既有驗證流程。逐題答案處理沿用 003 的共同接收時間與接收序號，依建立回合時固定的 `round.questionNumbers` 處理。學生畫面的題組區塊與答案請求陣列順序均不影響逐題成功題數快照與順位。
3. 對同一批次成功的題組成員，沿用同一 BatchOperation、operation ID、接收時間及 storage save。各 GroupSubmission 仍分題保存，成功順位及摘要仍逐題計算。儲存失敗時不提交該次 aggregate。
4. 在本輪仍開放且該組所有目前答案均可收回時，學生以一個組內題號指定題組並呼叫既有 recall 路由。伺服器由 ActivityQuestion.groupNumber 取得全體成員，一次收回全部。若任一成員已被老師退回、已收回或狀態不完整，整組 recall 拒絕並維持所有提交狀態。
5. 重送沿用既有 batch endpoint，但題組的有效 payload 必須含全部成員。每題取得同一新接收時間，依固定回合題目順序更新逐題順位。教師仍可逐題退回；只要同組任一最新答案 status 為 returned，該學生組別的 group recall/resubmit 全部關閉。
6. 所有操作留在 ActivityOperationCoordinator、共享時鐘／截止接收判定、現有 idempotency fingerprint 與加密儲存流程內。SSE 仍只送 revision hint，不夾帶答案；client 依 004 套用新 view 時穩定題組區塊及 textarea key，保留焦點、插入點、選取和捲動。

### Phase 0: Research

研究結論見 [research.md](./research.md)。依 002–005 plan、現有 marker parser／encrypted store／activity service／client 與測試確認 extension seam。React、Express、Vitest、Google Sheets source reader、加密儲存與活動 coordinator 均為既有技術；沒有新依賴、外部整合或待研究的技術選擇，無 NEEDS CLARIFICATION 留待 Phase 0 解決。

### Phase 1: Design & Contracts

- [data-model.md](./data-model.md) 說明選用 groupNumber、舊資料相容、整組選取／刪除，以及混合提交、收回、重送和教師退回狀態。
- [contracts/question-groups.md](./contracts/question-groups.md) 擴充既有 Guided Notes 與活動 DTO／端點語義，不建立新端點；記錄全組驗證、每單位結果、錯誤與權限邊界。
- [quickstart.md](./quickstart.md) 列出 parser、教師 round、混合批次及 group lifecycle 的 runnable 驗收命令與四種視窗人工檢查；實作期執行並回報結果。
- 圖表來源與 PNG 已依最新 spec 同步；完成實作後須逐張比對程式與 006 圖，並確保 002–004 既有邊界未被繞過。

## Project Structure

### Documentation（本功能）

    specs/006-question-groups/
    ├── plan.md
    ├── research.md
    ├── data-model.md
    ├── quickstart.md
    ├── contracts/
    │   └── question-groups.md
    └── tasks.md                         # /speckit-tasks 後續產生

### Source Code（repository root）

    src/
    ├── client/
    │   ├── api/
    │   │   ├── guided-notes-api.ts     # 維持既有端點，擴充題目 DTO 型別
    │   │   └── buzzer-activity-api.ts  # 維持既有批次／收回操作契約
    │   └── components/
    │       ├── GuidedNotesCurrentPanel.tsx
    │       ├── DeleteQuestionsDialog.tsx
    │       ├── TeacherBuzzerActivity.tsx
    │       └── StudentBuzzerActivity.tsx
    ├── server/
    │   ├── guided-notes/
    │   │   ├── marker-parser.ts
    │   │   ├── guided-notes-service.ts
    │   │   └── encrypted-guided-notes-store.ts
    │   └── buzzer-activity/
    │       ├── activity-model.ts
    │       └── buzzer-activity-service.ts
    └── shared/
        ├── guided-notes-contracts.ts
        └── buzzer-activity-contracts.ts

    tests/
    ├── unit/
    │   ├── server/marker-parser.test.ts
    │   ├── server/encrypted-guided-notes-store.test.ts
    │   ├── server/buzzer-activity-model.test.ts
    │   ├── server/buzzer-activity-service.test.ts
    │   ├── client/guided-notes-management.test.tsx
    │   ├── client/teacher-buzzer-activity.test.tsx
    │   └── client/buzzer-activity-submissions.test.tsx
    └── integration/
        ├── guided-notes-import.test.ts
        ├── guided-notes-management.test.ts
        └── buzzer-activity-submissions.test.ts

**Structure Decision**: 留在目前單一 full-stack repository 的 src/client、src/server、src/shared 分層。擴充現有相同來源 API 及 services；使用既有 Coordinator、store、operation queue 與角色判定，不新增 route namespace 或服務邊界。

## Complexity Tracking

無憲章 gate 失敗，無需額外專案或架構例外。選用 groupNumber 是既有題目集合上的最小持久化資訊；群組操作共用目前 endpoint 和持久層，不增加 schema version。
