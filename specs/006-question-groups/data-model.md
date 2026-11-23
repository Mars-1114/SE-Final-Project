# Data Model: 006 - 題組支援

## Overview

題組不是新的獨立持久化 aggregate，而是題目上的 groupNumber 關聯。繼續使用 002 的 current Guided Notes 記錄及 003 的 activity snapshot 和逐題提交紀錄。資料在匯入時建立題組關係；活動啟動後以當時的 ActivityQuestion snapshot 為準。

## Entities

### GuidedNotesQuestionRecord

目前加密 Guided Notes 中的一題。

| 欄位 | 型別 | 必要性 | 規則 |
| --- | --- | --- | --- |
| number | canonical decimal string | required | 正整數，無前置零；全份教材單題及題組共用且唯一。 |
| text | string | required | 去除首尾空白後不可為空；僅作教材文字。 |
| groupNumber | canonical decimal string or null | optional for storage | 正整數、無前置零；相同值關聯同一題組。省略或 null 表示單題，以讀取舊資料相容。 |
| questionLocation | source location | required | 沿用 002 的工作表及儲存格位置。 |
| answerArea | answer-area record | required | 題號等於 number；A 標記依題號全域配對。 |

每個 groupNumber 至少關聯兩個不同 number。題號排序沿用 002 的 canonical decimal string 數值排序；組內題目順序沿用題目排序及活動快照的 displayOrder。

### CurrentGuidedNotes

沿用既有 id、revision、sourceDocumentId、sourceTitle、name、importedAt 及 questions。成功匯入把完整解析結果保存為目前教材；格式錯誤不產生部分結果。刪除一個題組會一起移除全體成員與其 answerArea，並沿用 revision 和 ActivityUseGuard 驗證。

### ActivityQuestion

活動建立時由 CurrentGuidedNotes 複製形成的題目快照。

| 欄位 | 型別 | 規則 |
| --- | --- | --- |
| questionNumber | canonical decimal string | 沿用題號；活動內唯一。 |
| text | string | 活動開始後沿用當時題目內容。 |
| displayOrder | positive integer | 沿用建立活動時的題目順序。 |
| groupNumber | canonical decimal string or null | 新活動複製 Guided Notes 關聯；歷史快照缺欄位或 null 時代表單題。 |

Round selection 依 ActivityQuestion snapshot 驗證，不讀取可能已變更的 current Guided Notes。選取任一題組即須帶入其所有成員；一輪開始後 usedQuestionNumbers 仍逐題記錄完整成員。

### QuestionGroup

由 snapshot 中相同 groupNumber 的至少兩個 ActivityQuestion 所形成的邏輯集合，不另存新的資料列。成員題號不得重複，題組號不得藉工作表位置推斷。

顯示與排序：

- 教師選題：以最早成員 displayOrder 決定題組作為單一選取項的位置。
- 題組區塊：組內依各題 displayOrder 排列。學生介面可集中呈現同組題目。
- 逐題順位：含題組的回合依活動快照 `displayOrder` 保存所選題目至 `round.questionNumbers`，之後按這份固定清單逐題更新。畫面分組、勾選次序與答案陣列次序均不影響此順序。純單題回合沿用現有保存順序。
- 單題仍作為獨立選取與作答單位。

### BuzzerRound

沿用 round id、questionNumbers、時間及 submissions／operations。若 questionNumbers 包含任一 groupNumber，必須包含該組所有成員。驗證失敗不建立 round，不更新活動 phase 或 usedQuestionNumbers。

### BatchOperation

沿用 003 的一次「一次送出」操作紀錄，包括 operationId、groupCode、roundId、receivedAt、receiveSequence、requestFingerprint、questionNumbers 及逐題 result。驗證結果按照題組／單題分單位回報：

- 題組任一非空答案代表學生已嘗試該組；題組全部答案通過欄位規則且皆可提交時，該組所有成員才能被接受。
- 題組提交與重送均使用「一次送出」。題組全部成員空白時略過，不建立空答案。
- 含已填題組的批次依活動快照分成題組或單題提交單位，再檢查欄位長度及完整性。不完整或含超長答案的題組回報整組拒絕及待修正題號，不增加該組提交紀錄。同批其他符合條件的單位仍可接受。
- 每個已接受成員答案使用同一操作 id、接收時間及接收 sequence；不同題目的順位仍依 round 顯示順序計算。
- 同一操作 id 與相同 request fingerprint 的重播沿用既有 idempotency receipt；同 id 不同內容沿用既有衝突拒絕規則。

### GroupSubmission Lifecycle

逐題答案仍由既有 GroupSubmission（每筆對應一位學生組別及一個 questionNumber）保存；每筆有 answerText、status、receivedAt、receiveSequence 及 operationId。題組操作不建立新答案表。

| 狀態／操作 | 題組規則 |
| --- | --- |
| Initial submit | 透過「一次送出」一次驗證及保存所有成員答案；其中任何成員不合格則該組不新增任何 submission。 |
| Recall | 只在本輪搶答中，且該學生組別的全部成員目前答案均為 submitted、沒有成員被教師退回時可用。成員題號只用來指定該題組。接受後所有成員同步改為 recalled 並退出各題順位及計數。 |
| Resubmit | 必須在一次提交中帶上全部成員；全部使用同次新提交時間。任一成員不合格時該組不新增任何答案。 |
| Teacher return | 老師仍只退回指定 questionNumber，該題依 003 規則遞補；其他成員答案及結果維持原狀。 |
| Group locked | 只要該學生組別任一成員的最新提交為 returned，即不可再收回或重送該題組。其他學生組別與該題組不受此鎖定影響。 |

跨活動的答案隔離、權限、重啟復原及加密沿用 003。

## Validation Rules

1. Marker parser 必須驗證 G、Q、A 格式及位置；G groupNumber、Q questionNumber 為無前置零的十進位正整數。
2. 每個 questionNumber 在同一學習單唯一，且恰有一個題目與一個對應 A 填答區。A 不含 groupNumber。
3. 題組至少兩題；single question 不需 groupNumber。
4. round、delete、submit／recall 操作都由 server 對照目前學習單或活動 snapshot 驗證完整題組，不能只信任 client。
5. 學生答案去除首尾空白後為 1–2,000 個 Unicode 碼點。題組所有成員均需符合才接受該組。
6. 不合法的 group unit 不得部分寫入；獨立有效的單題或其他題組仍可依 FR-017 接受。
7. 本功能不得修改來源 Google Sheets；source location 及原 A 佔位符維持 002／003 的 read-only snapshot 邊界。

## Compatibility

- ClassroomAggregate 繼續使用 formatVersion 3。
- 存檔中缺少 groupNumber 的舊 GuidedNotesQuestionRecord 或 ActivityQuestion 讀作 null／單題。
- 新建立的 group question 必須把 groupNumber 複製至加密 current note 及新活動 snapshot。
- 不從已變更的外部試算表推斷或回填歷史活動的題組資訊。
- 既有不帶題組的所有 API payload、學生草稿、提交記錄及結果狀態保持有效。
