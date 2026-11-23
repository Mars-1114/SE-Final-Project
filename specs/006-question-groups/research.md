# Research: 006 - 題組支援

## Research Scope

本研究沿用使用者指定的前序 subfeature 規劃，檢視 002 匯入／管理、003 搶答活動、004 同步與介面穩定，以及 005 整合多個前序 plan 的做法。參考文件包含各 feature 的 plan、data model、contracts、PlantUML 圖及現有實作；不引入新技術或外部服務，因此不需要網路資料研究。

### 既有架構與 subfeature 邊界

**Decision**: 沿用 002 的 Guided Notes marker parser、加密儲存、教師管理及同源 API；沿用 003 的 activity snapshot、round selection、submission operation、排名與截止時間協調；介面沿用 004 的穩定輸入與 viewport policy。以 005 plan 的方式把新需求加在既有服務邊界。

**Rationale**: 002 已有全工作表動態掃描、Q/A 配對、定位格式錯誤、刪題 revision check 及活動使用中保護。003 已有每題 round selection、答案批次、按接收時間仲裁、每題順位及加密 ClassroomAggregate。004 已解決背景更新不替換正在編輯欄位、焦點及捲動問題。

**Evidence**: specs/002-import-guided-notes/plan.md、specs/003-buzzer-activity/plan.md、specs/004-buzzer-ux-fixes/plan.md、specs/005-buzzer-results-export/plan.md；src/server/guided-notes/marker-parser.ts、guided-notes-service.ts、encrypted-guided-notes-store.ts、src/server/buzzer-activity/activity-model.ts、buzzer-activity-service.ts、operation-coordinator.ts、src/client/components/TeacherBuzzerActivity.tsx、StudentBuzzerActivity.tsx。

**Alternatives considered**:

- 建立新的題組管理服務或獨立活動流程：不採用；會重複 002／003 的授權、版本、活動與儲存責任。
- 新增題組專屬外部 API：不採用；現有 request 以 questionNumbers 表示選題、答案與收回目標，server 可從目前 snapshot 解出完整題組。

### 標記解析與題號配對

**Decision**: 擴充目前解析器辨識 G 群組標記；題組號及題號分別保存為 canonical decimal string。A 標記仍由整份教材的唯一題號配對。群組以標記中的題組號歸類，而非以儲存格位置或相鄰列推斷。

**Rationale**: 002 的 parser 已動態處理不同工作表、儲存格、標記順序與合併儲存格；題號用字串保留大型整數的精確性，並提供同一錯誤定位模式。延續這些特性可避免改變來源範圍。

**Validation**: 題號全域唯一；每題一個題目標記及一個 A 填答區；題組至少兩個成員；題組／題號格式、空題目、缺漏、孤立與重複標記均整份拒絕。格式錯誤仍返回實際工作表與 cell address；可恢復的 groupNumber 加入格式錯誤資料。

**Alternatives considered**:

- 以列、欄或工作表來分組：不採用；標記才是使用者指定的關係來源，題組成員可以分散排列。
- 將題組號納入 A 標記：不採用；使用者明定填答區維持 A 加全域題號。

### 持久化與歷史資料相容

**Decision**: 在既有 question record 與 shared DTO 增加選用 groupNumber；API 對單題輸出 null，歷史加密紀錄缺欄位也解讀為單題。建立新活動時把群組資訊複製進 ActivityQuestion snapshot。

**Rationale**: 目前 002 GuidedNotesQuestionRecord、003 ActivityQuestion 及 DTO 都允許擴充單題 metadata；驗證器主要驗證所需欄位而容許額外屬性。以選用欄位保存題組，不需要建立群組資料表或改動逐題提交記錄。

**Compatibility**: 保持 ClassroomAggregate formatVersion 3。為 optional groupNumber 增加欄位格式驗證；缺少欄位之舊 current note 與 activity snapshot 保持有效。不得把僅從現存 Google Sheets 重新掃描出的題組資訊回填舊快照，因來源可能已變更。

**Alternatives considered**:

- 將全部歷史記錄升版並遷移：不採用；缺欄位自然代表單題，毋須改寫既有加密紀錄。
- 只保存 current note 的 groupNumber、不複製進 activity snapshot：不採用；活動必須依建立時的題組關係持續運作，即使目前 Guided Notes 後續更新。

### 教師選取及刪除

**Decision**: 教師介面把每個題組呈現為單一選取項；選取狀態在 client 端展開為所有 questionNumbers。createRound 與 GuidedNotesService 仍接受既有題號清單，但在 server 驗證所有受影響的題組均完整包含。刪除同樣送出完整成員題號並做 server-side 完整性驗證。

**Rationale**: 003 round request 已以 questionNumbers 為單位，002 delete API 也使用 questionNumbers，且兩者都已做角色、revision、活動使用中及有效題號驗證。加上集合完整性檢查即可阻止舊 client、手動 request 或 stale state 繞過 UI。

**Error behavior**: 部分選取／刪除或 stale revision 沿用既有 INVALID_QUESTION_SELECTION。未建立 round、未刪除任何題目、未標記 used question；刪除仍須保留至少一題。

**Alternatives considered**:

- 新增 groupNumbers request schema：不採用；既有 API 可以保持 backward-compatible，且 server 擁有完整 snapshot 可自行驗證。
- 只依前端呈現防止單題選取：不採用；不能保護 stale 或直接呼叫 API 的操作。

### 混合提交、整組收回與重送

**Decision**: 保留現有 submission endpoint、BatchOperation、操作佇列、單次接收時間及逐題 GroupSubmission。依題組切分 batch unit，每組全員合格才保存；單題仍各自為單位。已嘗試但不完整的題組回傳整組拒絕及缺漏題號，同批其他有效題組或單題仍可提交。全部成員都空白的題組略過。題組提交及重送共用既有「一次送出」，單題保留「送出本題」。

**Rationale**: 006 spec 已明確指定 mixed batch 部分成功行為。現有 receipt 以每題結果表示接受／拒絕，存檔時活動 aggregate 全量原子保存，能表示 unit-level 結果且維持既有排名。

**Decision**: group recall 以任一成員題號呼叫既有 recall route，由 server 展開成員並全部收回或全部拒絕。resubmit 使用既有 batch route 且須包含所有成員。教師仍逐題退回；只要任一最新成員結果為 returned，即禁止該 student group recall/resubmit。

**Rationale**: 006 的已接受 clarifications 覆蓋群組的完整答案生命週期，003 已有 per-question recall/return 狀態可作為群組鎖定依據；不需新增持久化 lock 欄位。同批成員共用批次識別與接收時間。

**Alternatives considered**:

- 一個不完整 group 使整份一次送出 request 全部失敗：不採用；與 FR-017 指示的其他有效單題／題組照常接受相衝突。
- 題組內仍可逐題收回、重送：不採用；與 Clarifications 中「只能整組收回、整組重送」相衝突。
- 一名老師退回一題便改寫同組其他題目的逐題結果：不採用；明確規格要求既有 per-question 結果保留，只封鎖該學生組別的整組收回／重送。

### 混合批次的驗證邊界

**Decision**: 請求格式、授權與回合檢查維持在既有邊界。含已填題組的批次由前端繼續送出非空白候選答案，伺服器依活動快照分組後驗證欄位長度及完整性，再回傳逐題結果。純單題提交沿用既有驗證。

**Rationale**: 現有前端的 `submit` 與伺服器的 `validateSubmissionRequest` 會在分組前因超長答案中止整批。欄位錯誤留在提交單位內處理，才能讓其餘有效答案照常送出。

**Alternatives considered**: 只調整前端會讓直接透過既有端點送出的混合批次仍遭整批退件。新增題組專用按鈕或請求欄位會增加操作入口，現有共用按鈕已能送出完整題組。

### 混合回合的題目順序

**Decision**: 含題組的回合依活動快照的 `displayOrder` 保存所選題目至 `round.questionNumbers`，維持 003 依這份清單逐題計算成功題數及順位的方式。純單題回合沿用現有保存順序。

**Rationale**: 現有批次作答已依回合題號清單處理。以活動快照保存混合回合順序，可讓同一選題結果維持一致的逐題順位，避免題組區塊或勾選次序影響結果。

**Alternatives considered**: 依畫面上的題組區塊順序處理。非相鄰成員集中顯示時會改變計算快照與可能的得主，因此維持活動快照的題目順序。

### 介面、同步與安全

**Decision**: 教師 current panel、delete dialog、activity preparation controls 及學生作答頁沿用現有元件和 view refresh。DTO 僅增加公開題組號；SSE 仍只送 revision hint。group answer text 維持加密儲存，不進 SSE 或一般 log。

**Rationale**: 004 已定義焦點、caret／selection、textarea key、頁面與內部 scroll 穩定性；003 已定義答案權限、學生只能看到自己組別與公開結果、SSE 不帶答案。題組號是同一輪可見的題目資訊。學生端維持既有答案可見範圍，所有階段均省略順位。

**Validation**: 受影響頁面沿用 390×844、768×1024、1280×720、1280×600 CSS-pixel 視窗，無外層捲動，內容及控制可由滑鼠與鍵盤到達，background refresh 不重載或替換正在編輯欄位。

### 驗收與技術選擇

**Decision**: 沿用 repo scripts：npm run typecheck、npm run test:run、npm run build；實作完成時加上瀏覽器四視窗及合成答案情境。規劃階段不執行這些產品測試。

**Rationale**: 002–005 plan 已將這些命令作為完整專案驗收。新功能沒有新的語言、平台、雲端 API 或 runtime dependency，現有研究與本地 code review 已解決技術 context，無未決 NEEDS CLARIFICATION。

## Open Questions

無。已接受的作答生命週期及混合批次行為已記入 006 spec 的 Clarifications，並在 data-model、contract、quickstart 及 plan 內具體化。
