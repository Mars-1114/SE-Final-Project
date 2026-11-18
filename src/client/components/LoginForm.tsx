import { useRef, useState } from "react";
import { ApiClientError, login } from "../api/auth-api";
import type { SafeIdentity } from "../../shared/auth-contracts";
import { AUTH_MESSAGES } from "../../shared/auth-contracts";

interface LoginFormProps {
  pageId: string;
  onAuthenticated: (identity: SafeIdentity) => void;
}

export default function LoginForm({ pageId, onAuthenticated }: LoginFormProps) {
  const [accountId, setAccountId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setError("");

    const normalizedAccountId = accountId.trim();
    if (normalizedAccountId.length === 0) {
      setError(AUTH_MESSAGES.emptyAccount);
      return;
    }
    if (password.length === 0) {
      setError(AUTH_MESSAGES.emptyPassword);
      return;
    }

    submitting.current = true;
    setPending(true);
    try {
      const identity = await login({
        accountId: normalizedAccountId,
        password,
        pageId,
      });
      setPassword("");
      onAuthenticated(identity);
    } catch (cause) {
      setError(cause instanceof ApiClientError ? cause.message : AUTH_MESSAGES.serviceUnavailable);
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <form className="min-w-0 space-y-5" onSubmit={submit} noValidate>
      <div className="space-y-2">
        <label htmlFor="account-id" className="block text-sm font-semibold text-[#263b36]">
          帳號 ID
        </label>
        <input
          id="account-id"
          name="accountId"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={accountId}
          onChange={(event) => setAccountId(event.target.value)}
          aria-invalid={Boolean(error && error === AUTH_MESSAGES.emptyAccount)}
          aria-describedby={error ? "login-error" : undefined}
          placeholder="請輸入帳號 ID"
          className="h-12 w-full min-w-0 rounded-xl border border-[#d9ded7] bg-[#fbfcfa] px-4 text-[15px] text-[#20312e] placeholder:text-[#98a39c] transition focus:border-[#315c4b] focus:bg-white focus:outline-none"
          disabled={pending}
        />
      </div>

      <div className="space-y-2">
        <label htmlFor="account-password" className="block text-sm font-semibold text-[#263b36]">
          密碼
        </label>
        <input
          id="account-password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          aria-invalid={Boolean(error && error === AUTH_MESSAGES.emptyPassword)}
          aria-describedby={error ? "login-error" : undefined}
          placeholder="請輸入密碼"
          className="h-12 w-full min-w-0 rounded-xl border border-[#d9ded7] bg-[#fbfcfa] px-4 text-[15px] text-[#20312e] placeholder:text-[#98a39c] transition focus:border-[#315c4b] focus:bg-white focus:outline-none"
          disabled={pending}
        />
      </div>

      {error ? (
        <p id="login-error" role="alert" className="rounded-lg bg-[#fff0e9] px-3 py-2.5 text-sm text-[#a24328]">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="group flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#244c3c] px-5 text-sm font-bold tracking-wide text-white shadow-[0_8px_18px_rgba(36,76,60,0.18)] transition hover:bg-[#1b3e30] disabled:cursor-wait disabled:opacity-70"
      >
        <span>{pending ? "正在確認登入…" : "登入課堂"}</span>
        {!pending ? <span aria-hidden="true" className="transition-transform group-hover:translate-x-1">→</span> : null}
      </button>
      <p className="text-center text-xs leading-5 text-[#79847d]">
        請使用課堂提供的帳號與密碼登入
      </p>
    </form>
  );
}

