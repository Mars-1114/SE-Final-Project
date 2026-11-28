import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError, restoreSession } from "./api/auth-api";
import LoginForm from "./components/LoginForm";
import { PageIdentityError, PageIdentityManager } from "./auth/page-id";
import StudentPage from "./pages/StudentPage";
import TeacherPage from "./pages/TeacherPage";
import type { SafeIdentity } from "../shared/auth-contracts";
import { AUTH_MESSAGES, SESSION_REPLACED_CODE } from "../shared/auth-contracts";
import { clearStudentDraftsForPage } from "./buzzer-activity/student-drafts.js";
import { useBuzzerActivity } from "./buzzer-activity/activity-events.js";

type ViewState =
  | { kind: "checking" }
  | { kind: "blocked"; message: string }
  | { kind: "login"; pageId: string; message?: string }
  | { kind: "authenticated"; pageId: string; identity: SafeIdentity };

export default function App() {
  const [view, setView] = useState<ViewState>({ kind: "checking" });
  const [pageIdentity] = useState(() => new PageIdentityManager());
  const eventSource = useRef<EventSource | null>(null);
  const restoreGeneration = useRef(0);
  const lastPageId = useRef<string | null>(null);

  const closeEventSource = useCallback(() => {
    eventSource.current?.close();
    eventSource.current = null;
  }, []);

  const restore = useCallback(async () => {
    const generation = ++restoreGeneration.current;
    setView({ kind: "checking" });
    closeEventSource();

    let pageId: string;
    try {
      pageId = await pageIdentity.acquirePageId();
    } catch (error) {
      if (generation !== restoreGeneration.current) return;
      setView({
        kind: "blocked",
        message: error instanceof PageIdentityError ? error.message : AUTH_MESSAGES.pageIdentityUnavailable,
      });
      return;
    }

    // The page may have entered BFCache while Web Locks was still resolving.
    // A stale acquisition must never start session recovery or open an event stream.
    if (generation !== restoreGeneration.current || pageIdentity.currentPageId !== pageId) return;
    if (lastPageId.current && lastPageId.current !== pageId) clearStudentDraftsForPage(lastPageId.current);
    lastPageId.current = pageId;

    try {
      const identity = await restoreSession(pageId);
      if (generation !== restoreGeneration.current || pageIdentity.currentPageId !== pageId) return;
      setView({ kind: "authenticated", pageId, identity });
      const source = new EventSource(`/api/auth/events?pageId=${encodeURIComponent(pageId)}`);
      eventSource.current = source;
      const endSession = () => {
        source.close();
        if (eventSource.current === source) eventSource.current = null;
        clearStudentDraftsForPage(pageId);
        if (generation === restoreGeneration.current && pageIdentity.currentPageId === pageId) {
          setView({ kind: "login", pageId, message: AUTH_MESSAGES.sessionReplaced });
        }
      };
      source.addEventListener("session-revoked", endSession);
      source.addEventListener("session-expired", endSession);
      source.onerror = () => {
        if (generation !== restoreGeneration.current || pageIdentity.currentPageId !== pageId) return;
        void restoreSession(pageId).catch((error: unknown) => {
            if (
              error instanceof ApiClientError &&
              (error.status === 401 || error.status === 409) &&
              generation === restoreGeneration.current &&
              pageIdentity.currentPageId === pageId
            ) {
              source.close();
              if (eventSource.current === source) eventSource.current = null;
              clearStudentDraftsForPage(pageId);
              setView({ kind: "login", pageId, message: error.message });
            }
          });
      };
    } catch (error) {
      if (generation !== restoreGeneration.current) return;
      if (error instanceof ApiClientError && (error.status === 401 || error.status === 409)) {
        clearStudentDraftsForPage(pageId);
        setView({
          kind: "login",
          pageId,
          message: error.code === SESSION_REPLACED_CODE ? error.message : undefined,
        });
      } else {
        setView({ kind: "login", pageId, message: AUTH_MESSAGES.serviceUnavailable });
      }
    }
  }, [closeEventSource, pageIdentity]);

  const activityUnauthorized = useCallback((pageId: string) => {
    clearStudentDraftsForPage(pageId);
    setView((current) => current.kind === "authenticated" && current.pageId === pageId
      ? { kind: "login", pageId, message: AUTH_MESSAGES.sessionReplaced }
      : current);
  }, []);

  useEffect(() => {
    const handlePageHide = () => {
      restoreGeneration.current += 1;
      closeEventSource();
      setView({ kind: "checking" });
      void pageIdentity.releaseForPageHide();
    };
    const handlePageShow = () => void restore();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void restore();
    };

    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("pageshow", handlePageShow);
    document.addEventListener("visibilitychange", handleVisibility);
    void restore();

    return () => {
      restoreGeneration.current += 1;
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("pageshow", handlePageShow);
      document.removeEventListener("visibilitychange", handleVisibility);
      closeEventSource();
    };
  }, [closeEventSource, pageIdentity, restore]);

  const handleAuthenticated = useCallback((expectedPageId: string, generation: number) => {
    // Login responses can arrive after pagehide. Ignore those callbacks instead
    // of reacquiring a lock or restarting session recovery from a suspended page.
    if (
      generation !== restoreGeneration.current ||
      pageIdentity.currentPageId !== expectedPageId
    ) return;
    void restore();
  }, [pageIdentity, restore]);

  const renderGeneration = restoreGeneration.current;
  const isAuthenticated = view.kind === "authenticated";

  return (
<<<<<<< HEAD
    <main className="relative h-dvh min-h-0 min-w-0 overflow-hidden bg-[#f4f0e8] px-4 py-3 text-[#20312e] sm:px-8 sm:py-4 lg:py-5">
=======
    <main className="relative h-dvh min-h-0 min-w-0 overflow-hidden bg-[#f4f0e8] px-3 py-3 text-[#20312e] sm:px-8 sm:py-4 lg:py-5">
>>>>>>> 3aa4a40261ee5a124fd43a41317f0b5585f40a19
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-28 h-80 w-80 rounded-full bg-[#dfe9df] blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -left-20 h-96 w-96 rounded-full bg-[#f0dfcb] blur-3xl" />

      <div className="relative mx-auto grid h-full min-h-0 w-full max-w-6xl grid-rows-[auto_minmax(0,1fr)_auto]">
        <header className="flex items-center justify-between py-2">
          <a href="/" className="flex items-center gap-3 text-inherit no-underline" aria-label="課堂登入首頁">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#244c3c] text-white shadow-sm">
              <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M4 6.5c2.8-1.4 5.5-1.2 8 .6v12c-2.5-1.8-5.2-2-8-.6zM20 6.5c-2.8-1.4-5.5-1.2-8 .6v12c2.5-1.8 5.2-2 8-.6z" />
              </svg>
            </span>
            <span>
              <span className="block text-sm font-extrabold tracking-wide">課堂入口</span>
              <span className="block text-[10px] font-semibold tracking-[0.2em] text-[#7d8980]">課堂登入</span>
            </span>
          </a>
          <span className="inline-flex shrink-0 whitespace-nowrap rounded-full border border-[#d8ded6] bg-white/60 px-2.5 py-1.5 text-[10px] font-semibold text-[#728078] sm:px-4 sm:py-2 sm:text-xs">
            本機安全登入
          </span>
        </header>

        <div className="min-h-0 min-w-0 py-2">
          <div
            aria-label="課堂登入與介紹內容"
            className="layout-scroll-region flex h-full min-h-0 min-w-0 flex-col overflow-x-hidden overflow-y-auto overscroll-auto px-1 py-2"
            role="region"
            tabIndex={0}
          >
<<<<<<< HEAD
            <div className={`${isAuthenticated ? "h-full min-h-0 grid-rows-[minmax(0,1fr)] items-stretch" : "my-auto lg:grid-cols-2 lg:items-stretch lg:gap-12"} grid min-w-0 grid-cols-1 gap-6 py-2`}>
              <section className={`${isAuthenticated ? "h-full min-h-0 max-w-none" : "max-w-xl lg:flex lg:flex-col"} mx-auto w-full`}>
=======
            <div className={`${isAuthenticated ? "h-full min-h-0 grid-rows-[minmax(0,1fr)] items-stretch" : "my-auto items-center"} grid min-w-0 grid-cols-1 gap-6 py-3 sm:gap-8`}>
              <section className={`${isAuthenticated ? "h-full min-h-0" : ""} mx-auto w-full ${isAuthenticated ? "max-w-none" : "max-w-3xl"}`}>
>>>>>>> 3aa4a40261ee5a124fd43a41317f0b5585f40a19
                {view.kind === "checking" ? (
                  <div role="status" className="rounded-[28px] border border-[#e3e8e0] bg-white p-10 text-center shadow-[0_18px_55px_rgba(39,59,48,0.08)]">
                    <div className="mx-auto mb-4 h-9 w-9 animate-spin rounded-full border-4 border-[#dce6de] border-t-[#315c4b]" />
                    <p className="text-sm font-semibold text-[#65736b]">正在確認分頁登入狀態…</p>
                  </div>
                ) : view.kind === "blocked" ? (
                  <div role="alert" className="rounded-[28px] border border-[#f0cbbd] bg-white p-8 shadow-[0_18px_55px_rgba(39,59,48,0.08)]">
                    <h1 className="text-2xl font-bold">無法安全確認分頁</h1>
                    <p className="mt-4 text-sm leading-7 text-[#65736b]">{view.message}</p>
                    <button onClick={() => void restore()} className="mt-6 rounded-xl bg-[#244c3c] px-5 py-3 text-sm font-bold text-white hover:bg-[#1b3e30]">
                      重新確認
                    </button>
                  </div>
                ) : view.kind === "authenticated" ? (
                  <AuthenticatedWorkspace view={view} onUnauthorized={activityUnauthorized} />
                ) : (
                  <section className="rounded-[28px] border border-[#e3e8e0] bg-white p-7 shadow-[0_18px_55px_rgba(39,59,48,0.08)] sm:p-10 lg:h-full">
                    <div className="mb-7 inline-flex items-center gap-2 rounded-full bg-[#edf4ed] px-3.5 py-2 text-xs font-bold text-[#44624e]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#739b71]" />
                      登入後進入專屬課堂空間
                    </div>
                    <h1 className="text-[2.1rem] font-extrabold leading-tight tracking-[-0.04em] text-[#20312e] sm:text-[2.7rem]">
                      準備好了嗎？<br />
                      <span className="text-[#62816c]">從這裡開始今天的課堂。</span>
                    </h1>
                    <p className="mb-8 mt-4 text-sm leading-7 text-[#758078]">
                      請輸入課堂提供的帳號資料。系統會自動辨識教師或學生身分，並帶入既有組別。
                    </p>
                    {view.message ? (
                      <p role="status" className="mb-5 rounded-lg bg-[#f4f6f2] px-3 py-2.5 text-sm text-[#52665a]">
                        {view.message}
                      </p>
                    ) : null}
                    <LoginForm
                      pageId={view.pageId}
                      onAuthenticated={() =>
                        handleAuthenticated(view.pageId, renderGeneration)
                      }
                    />
                  </section>
                )}
              </section>

              {!isAuthenticated ? (
<<<<<<< HEAD
                <aside className="mx-auto w-full max-w-xl lg:h-full">
                  <div className="relative overflow-hidden rounded-[30px] bg-[#244c3c] p-9 text-white shadow-[0_24px_70px_rgba(29,62,47,0.24)] lg:h-full">
=======
                <aside className="mx-auto w-full max-w-3xl">
                  <div className="relative overflow-hidden rounded-[30px] bg-[#244c3c] p-9 text-white shadow-[0_24px_70px_rgba(29,62,47,0.24)]">
>>>>>>> 3aa4a40261ee5a124fd43a41317f0b5585f40a19
                    <div aria-hidden="true" className="absolute -right-14 -top-16 h-52 w-52 rounded-full border border-white/10" />
                    <div aria-hidden="true" className="absolute -right-2 -top-4 h-28 w-28 rounded-full border border-white/10" />
                    <div className="relative">
                      <p className="text-xs font-bold tracking-[0.22em] text-[#bed0bf]">一起學習</p>
                      <h2 className="mt-5 text-3xl font-bold leading-snug tracking-tight">每個人都有<br />自己的課堂位置。</h2>
                      <p className="mt-4 text-sm leading-7 text-[#cfddd0]">
                        登入後會依照預先設定的身分與組別進入對應空間，讓課堂活動順利開始。
                      </p>
                      <div className="mt-9 space-y-3">
                        <div className="flex min-w-0 items-center gap-3 rounded-2xl bg-white/10 p-4">
                          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-sm font-bold">01</span>
                          <span className="min-w-0 break-words text-sm font-semibold">使用課堂帳號登入</span>
                        </div>
                        <div className="flex min-w-0 items-center gap-3 rounded-2xl bg-white/10 p-4">
                          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-sm font-bold">02</span>
                          <span className="min-w-0 break-words text-sm font-semibold">系統辨識身分與組別</span>
                        </div>
                        <div className="flex min-w-0 items-center gap-3 rounded-2xl bg-white/10 p-4">
                          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-sm font-bold">03</span>
                          <span className="min-w-0 break-words text-sm font-semibold">安全返回你的課堂介面</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </aside>
              ) : null}
            </div>
          </div>
        </div>

        <footer className="flex flex-col gap-2 border-t border-[#dfe4dc] py-2 text-xs text-[#879189] sm:flex-row sm:items-center sm:justify-between sm:py-3">
          <span>課堂登入系統 · 僅供本機課堂活動使用</span>
          <span>請勿使用個人或重複使用的密碼</span>
        </footer>
      </div>
    </main>
  );
}

type AuthenticatedView = Extract<ViewState, { kind: "authenticated" }>;

function AuthenticatedWorkspace({ view, onUnauthorized }: { view: AuthenticatedView; onUnauthorized: (pageId: string) => void }) {
  const handleUnauthorized = useCallback(() => onUnauthorized(view.pageId), [onUnauthorized, view.pageId]);
  const activity = useBuzzerActivity(view.pageId, view.identity.accountId, handleUnauthorized);
  if (view.identity.role === "teacher") {
    return <TeacherPage
      identity={view.identity}
      pageId={view.pageId}
      activityView={activity.view}
      activityRecovering={activity.recovering}
      activityMessage={activity.message}
      onActivityRefresh={activity.refreshAfterMutation}
      onLogout={() => onUnauthorized(view.pageId)}
    />;
  }
  return <StudentPage
    identity={view.identity}
    pageId={view.pageId}
    activityView={activity.view}
    activityRecovering={activity.recovering}
    activityMessage={activity.message}
    onActivityRefresh={activity.refreshAfterMutation}
  />;
}

