# SE-Final-Project：課堂登入系統

使用 Vite、React、TypeScript、Tailwind CSS、Node.js 與 Express 建立的本機課堂登入 app。登入後依預先設定的帳號資料顯示教師或學生介面；學生介面顯示既有組別。

## 需求

- Node.js 24.7 或更新版本與 npm。
- 支援 Web Locks API 的瀏覽器。
- 不需要資料庫。使用匯出功能需設定測試用 Google Cloud 專案與 OAuth。

## 安裝與首次設定

```text
npm install
```

將 `.env.example` 複製為 `.env.local`，設定本機測試用的 `DEMO_INITIAL_PASSWORD`。這組密碼供五個合成帳號共用，請勿使用個人密碼或提交 `.env.local`。

若要驗證搶答結果匯出，請在 Google Cloud 測試專案啟用 Google Drive API、Google Sheets API 及 Google Picker API，並將測試老師帳號加入 OAuth consent screen 的測試使用者。建立 OAuth Web client，授權 JavaScript origin 設為 `http://localhost:5173`；將 client ID 放入 `VITE_GOOGLE_CLIENT_ID`，client secret 放入伺服器專用的 `GOOGLE_OAUTH_CLIENT_SECRET`，並將同一 origin 設為 `GOOGLE_OAUTH_APP_ORIGIN`。建立僅限 Google Picker API 的瀏覽器 API key，限制允許來源為 `http://localhost:5173/*`，並確認 Picker iframe 在 `docs.google.com` 執行時可載入。將 API key 與 Cloud project number 分別放入 `VITE_GOOGLE_PICKER_API_KEY`、`VITE_GOOGLE_CLOUD_PROJECT_NUMBER`。`VITE_` 設定會提供給瀏覽器，不得放入 secret；OAuth client secret 不可加上 `VITE_` 前綴。

以有編輯權的測試老師 Google 帳號建立合成 Google Sheets，放入多題標記及答案區後，再透過教師頁匯入。不要使用正式課程文件或學生真實資料。匯出只支援該活動最初匯入的文件。

```text
npm run seed:demo
```

Seeder 只建立一次 `data/accounts.json`，其中包含固定帳號 `T001`、`S001`、`S002`、`S003`、`S004`。JSON 只保存 Argon2id 密碼雜湊；伺服器重新啟動時不會重設資料。Seeder 遇到既有檔案會停止，不會覆寫。

## 在 localhost 啟動

開兩個終端機，從專案根目錄分別執行：

```text
npm run api:dev
npm run dev
```

開啟 <http://localhost:5173>。Vite 只監聽 loopback，並將 `/api` 轉送到 `127.0.0.1:3001`。

## 檢查

```text
npm run typecheck
npm run test:run
npm run build
```

Vitest 涵蓋帳號資料、Argon2id、工作階段取代、API cookie 選擇與 React 頁面。真實瀏覽器的多分頁、背景恢復和 SSE 重連步驟列在[快速驗證指南](./specs/001-login-authentication/quickstart.md)。

## 設計摘要

- 帳號資料持久保存於 `data/accounts.json`；活動工作階段只存在單一 Node.js 程序記憶體中，因此 API 重啟後需重新登入。
- 每個頁面以 `sessionStorage` 保存非秘密 page ID，並持有同 origin 的 Web Lock；複製分頁會更換 page ID，且必須重新登入。
- Session ID 只放在對應 page ID 的 HttpOnly、SameSite=Lax cookie。伺服器只選取與請求 page ID 相符的 cookie，不會退回使用其他分頁的 cookie。
- 老師、G01、G02 各自可在同一瀏覽器保持登入；同一登入識別的新成功登入會撤銷先前工作階段，並以 SSE 通知舊頁。
