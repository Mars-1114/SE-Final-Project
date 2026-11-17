import type { AccountStore } from "../accounts/account-store.js";
import { verifyPassword } from "./password-hasher.js";
import type { ActiveSession, SessionRegistry } from "../sessions/session-registry.js";
import type { AccountRecord, SafeIdentity } from "../../shared/auth-contracts.js";

export class AuthFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "AuthFailure";
  }
}

export interface LoginResult {
  identity: SafeIdentity;
  session: ActiveSession;
}

export class AuthService {
  constructor(
    private readonly accountStore: AccountStore,
    private readonly sessionRegistry: SessionRegistry,
  ) {}

  async login(accountId: string, password: string, pageId: string): Promise<LoginResult> {
    const account = this.accountStore.getById(accountId);
    if (!account || !(await verifyPassword(password, account.passwordHash))) {
      throw new AuthFailure(401, "帳號或密碼錯誤，請重新輸入。");
    }

    const identity = toSafeIdentity(account);
    const loginKey =
      account.role === "teacher"
        ? `teacher:${account.id}`
        : `student-group:${account.groupId}`;
    const session = this.sessionRegistry.replace(loginKey, identity, pageId);
    return { identity, session };
  }
}

export function toSafeIdentity(account: AccountRecord): SafeIdentity {
  return {
    accountId: account.id,
    name: account.name,
    role: account.role,
    groupId: account.groupId,
  };
}

