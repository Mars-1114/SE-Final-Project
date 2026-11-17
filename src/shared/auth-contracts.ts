export type Role = "teacher" | "student";

/** Server-only account record. Never serialize this type to the browser. */
export interface AccountRecord {
  id: string;
  name: string;
  role: Role;
  groupId: string | null;
  passwordHash: string;
}

export interface SafeIdentity {
  accountId: string;
  name: string;
  role: Role;
  groupId: string | null;
}

export interface LoginRequest {
  accountId: string;
  password: string;
  pageId: string;
}

export interface IdentityResponse {
  identity: SafeIdentity;
}

export interface ApiErrorResponse {
  error: string;
  code?: string;
}

export const AUTH_MESSAGES = {
  emptyAccount: "請輸入帳號。",
  emptyPassword: "請輸入密碼。",
  invalidCredentials: "帳號或密碼錯誤，請重新輸入。",
  invalidPageId: "分頁識別無效，請重新整理頁面。",
  sessionReplaced: "登入狀態已在其他分頁更新，請重新登入。",
  pageIdentityUnavailable:
    "無法安全確認此分頁的登入狀態，請重新整理頁面，或改用支援 Web Locks 的瀏覽器。",
  serviceUnavailable: "登入服務暫時無法連線，請稍後再試。",
} as const;

export const SESSION_REPLACED_CODE = "SESSION_REPLACED";

