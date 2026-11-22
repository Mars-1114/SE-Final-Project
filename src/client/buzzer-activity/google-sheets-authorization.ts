import { buzzerActivityApi } from "../api/buzzer-activity-api.js";

const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

interface GoogleCodeResponse { code?: string; error?: string; }
interface GoogleCodeClient { requestCode(): void; }
interface GooglePickerDocument { id?: string; }
interface GooglePickerEvent { action?: string; docs?: GooglePickerDocument[]; }
interface GoogleCodeClientOptions {
  client_id: string;
  scope: string;
  ux_mode: "popup";
  select_account?: boolean;
  callback(response: GoogleCodeResponse): void;
}

declare global {
  interface Window {
    google?: {
      accounts?: { oauth2?: { initCodeClient(options: GoogleCodeClientOptions): GoogleCodeClient } };
      picker?: Record<string, unknown>;
    };
    gapi?: { load(name: string, callback: () => void): void };
  }
  interface ImportMetaEnv {
    readonly VITE_GOOGLE_CLIENT_ID?: string;
    readonly VITE_GOOGLE_PICKER_API_KEY?: string;
    readonly VITE_GOOGLE_CLOUD_PROJECT_NUMBER?: string;
  }
}

export class GoogleSheetsAuthorizationClientError extends Error {
  constructor(message: string) { super(message); this.name = "GoogleSheetsAuthorizationClientError"; }
}

/** Authorize the protected Picker exchange and immediately discard the browser-side token. */
export async function authorizeOriginalSheet(pageId: string, activityId: string): Promise<boolean> {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  const apiKey = import.meta.env.VITE_GOOGLE_PICKER_API_KEY;
  const projectNumber = import.meta.env.VITE_GOOGLE_CLOUD_PROJECT_NUMBER;
  if (!clientId || !apiKey || !projectNumber) {
    throw new GoogleSheetsAuthorizationClientError("Google Picker 尚未完成設定，請聯絡老師確認系統設定。");
  }

  const code = await requestAuthorizationCode(clientId);
  const exchange = await buzzerActivityApi.exchangeGoogleAuthorization(pageId, { activityId, code });
  let pickerToken: string | undefined = exchange.accessToken;
  let attemptConsumed = false;
  try {
    const selectedDocumentId = await chooseSheet(pickerToken, apiKey, projectNumber);
    pickerToken = undefined;
    const confirmed = await buzzerActivityApi.confirmGoogleAuthorization(pageId, {
      activityId,
      attemptId: exchange.attemptId,
      selectedDocumentId,
    });
    attemptConsumed = true;
    if (!confirmed.authorized) return false;
    if (selectedDocumentId !== exchange.sourceDocumentId) {
      throw new GoogleSheetsAuthorizationClientError("請選擇此活動匯入時使用的原學習單。");
    }
    return true;
  } finally {
    pickerToken = undefined;
    if (!attemptConsumed) {
      void buzzerActivityApi.confirmGoogleAuthorization(pageId, {
        activityId,
        attemptId: exchange.attemptId,
        selectedDocumentId: null,
      }).catch(() => undefined);
    }
  }
}

function requestAuthorizationCode(clientId: string): Promise<string> {
  return new Promise((resolve, reject) => {
    void loadIdentityServices().then(() => {
      const oauth = window.google?.accounts?.oauth2;
      if (!oauth) throw new GoogleSheetsAuthorizationClientError("Google 授權服務載入失敗，請重試。");
      const client = oauth.initCodeClient({
        client_id: clientId,
        scope: DRIVE_FILE_SCOPE,
        ux_mode: "popup",
        select_account: true,
        callback: (response) => {
          if (response.code) resolve(response.code);
          else reject(new GoogleSheetsAuthorizationClientError(response.error ? "Google 授權未完成，請重試。" : "Google 未回傳授權碼，請重試。"));
        },
      });
      client.requestCode();
    }).catch(reject);
  });
}

async function chooseSheet(accessToken: string, apiKey: string, projectNumber: string): Promise<string | null> {
  await loadPicker();
  const picker = window.google?.picker as unknown as PickerNamespace | undefined;
  if (!picker) throw new GoogleSheetsAuthorizationClientError("Google Picker 載入失敗，請重試。");
  return new Promise((resolve) => {
    let dialog: { setVisible(visible: boolean): void } | undefined;
    let handled = false;
    let builder = new picker.PickerBuilder()
      .addView(picker.ViewId.SPREADSHEETS)
      .setOAuthToken(accessToken)
      .setDeveloperKey(apiKey)
      .setAppId(projectNumber)
      .setCallback((event: GooglePickerEvent) => {
        if (handled) return;
        if (event.action === picker.Action.PICKED) {
          handled = true;
          const id = event.docs?.[0]?.id;
          dialog?.setVisible(false);
          builder.setOAuthToken("");
          resolve(typeof id === "string" ? id : null);
        } else if (event.action === picker.Action.CANCEL) {
          handled = true;
          dialog?.setVisible(false);
          builder.setOAuthToken("");
          resolve(null);
        }
      });
    dialog = builder.build();
    dialog.setVisible(true);
  });
}

interface PickerNamespace {
  ViewId: { SPREADSHEETS: string };
  Action: { PICKED: string; CANCEL: string };
  PickerBuilder: new () => PickerBuilder;
}

interface PickerBuilder {
    addView(view: string): PickerBuilder;
    setOAuthToken(token: string): PickerBuilder;
    setDeveloperKey(key: string): PickerBuilder;
    setAppId(id: string): PickerBuilder;
    setCallback(callback: (event: GooglePickerEvent) => void): PickerBuilder;
    build(): { setVisible(visible: boolean): void };
}

let identityServicesPromise: Promise<void> | undefined;
function loadIdentityServices(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  identityServicesPromise ??= loadScript("https://accounts.google.com/gsi/client");
  return identityServicesPromise.then(() => {
    if (!window.google?.accounts?.oauth2) throw new GoogleSheetsAuthorizationClientError("Google 授權服務載入失敗，請重試。");
  });
}

let pickerPromise: Promise<void> | undefined;
function loadPicker(): Promise<void> {
  if (window.google?.picker && window.gapi) return Promise.resolve();
  pickerPromise ??= loadScript("https://apis.google.com/js/api.js").then(() => new Promise<void>((resolve, reject) => {
    if (!window.gapi) { reject(new GoogleSheetsAuthorizationClientError("Google Picker 載入失敗，請重試。")); return; }
    window.gapi.load("picker", resolve);
  }));
  return pickerPromise.then(() => {
    if (!window.google?.picker) throw new GoogleSheetsAuthorizationClientError("Google Picker 載入失敗，請重試。");
  });
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existing?.dataset.loaded === "true") { resolve(); return; }
    const script = existing ?? document.createElement("script");
    const onLoad = () => { script.dataset.loaded = "true"; resolve(); };
    const onError = () => reject(new GoogleSheetsAuthorizationClientError("Google 授權服務載入失敗，請檢查網路後重試。"));
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });
    if (!existing) { script.src = src; script.async = true; document.head.append(script); }
  });
}
