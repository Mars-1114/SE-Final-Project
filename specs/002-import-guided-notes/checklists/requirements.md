# Specification Quality Checklist: 002 - 題目匯入

**Purpose**: 驗證題目匯入規格完整性、明確性與規劃準備程度
**Created**: 2026-11-17
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified
- [x] Scope contains no unrequested features and identifies the MVP
- [x] Every user-input field has validation rules and clear invalid-input behavior
- [x] User-facing interface language follows Traditional Chinese and Taiwan usage, when applicable
- [x] Page-based interfaces define target viewport dimensions, avoid page-level scrolling, and keep overflow operable without hiding or clipping content, when applicable
- [x] Sensitive-data handling prevents hard-coding and logging, when applicable
- [x] Verification Plan covers every feature and every identified edge case
- [x] Import scans tags dynamically and never depends on fixed template cell positions
- [x] The single current note, atomic overwrite, and no activity-status grouping rules are consistent across scenarios, requirements, and verification cases
- [x] Viewport requirements from Constitution VI are defined and covered by feature and edge-case verification
- [x] PlantUML component, class, and sequence diagrams and their PNG renders are present in `./diagrams/`

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Notes

- 原始規格檢核：初版 18 項 FR、13 項 EC 皆有驗證案例；當時僅圖表 PNG 尚未產生。
- 第二輪檢核紀錄：當時 checklist 22 項通過；本次移除舊版的多份教材與完成狀態分組流程，改以單一目前教材及重新匯入覆蓋流程為準。規格品質通過不代表產品已實作。
- 依 2026-11-18 更新後的憲章 1.2.0 新增 Principle VI；四種目標視窗、頁面不捲動、內部溢位區域可操作及不得隱藏／裁切，已寫入 Project Constraints、FR-020、EC-15、SC-007、TC-09 與 TC-E15。
- 本次更新後，依需求重新渲染三種 002 圖並目視確認輸出正常；目前規格品質檢核 26 項皆通過。
- 依使用者補充增加 FR-019、EC-14、TC-E14 及 SC-006；依憲章更新新增 FR-020、EC-15、TC-09、TC-E15 及 SC-007；目前 20 項 FR、15 項 EC 均有對應驗收案例。
- 圖表驗證命令：`java '-Djava.awt.headless=true' -jar 'C:/Users/user/.codex/visualizations/2026/11/17/01a1e711-db97-7dc1-b34b-0157a2b5da81/plantuml.jar' -charset UTF-8 './diagrams/*.puml'`；結果成功，六份來源皆產生 PNG。
- `git diff --check` 通過。未執行產品測試，原因是本次僅新增規格與圖表、未修改產品程式；產品驗收列於 Verification Plan。
- 「一份文件的所有工作表匯為一份」「同份文件每個題號恰有一個 Q 與一個 A」明定解析規則。系統只保留一份目前教材，成功重新匯入才會完整覆蓋；驗證失敗則保留目前版本。
- Google Sheets 是使用者指定的產品來源，不屬實作技術選型；PlantUML 為憲章要求，記於專案限制。新圖均為概念模型。
- 2026-11-18 讀取使用者提供的 `SE Guided Notes.xlsx`：工作表「學習單」有六組 Q/A 標記及合併欄位；當前樣本版面資訊僅作為來源觀察，不是程式固定位置。已查看表格值及渲染圖，未發現公式。規格要求標記位置可移動，並新增 TC-E14 驗證不同列、欄及工作表的配對。
- 範本以外文件仍依 Assumptions A-01–A-07 處理；公開連結存取、多工作表彙整及活動使用中的覆蓋／刪除保護是 MVP 預設，可在 speckit-clarify 修訂。活動完成狀態不建立分組。
- 未設定 `.specify/extensions.yml`，before_specify／after_specify hooks 均不適用，未建立新分支。
- Items marked incomplete require spec updates before `/speckit-clarify` or `/speckit-plan`.
