import type { SafeIdentity } from "../../shared/auth-contracts";

interface StudentPageProps {
  identity: SafeIdentity;
}

export default function StudentPage({ identity }: StudentPageProps) {
  return (
    <section className="min-w-0 rounded-[28px] border border-[#e3e8e0] bg-white p-7 shadow-[0_18px_55px_rgba(39,59,48,0.08)] sm:p-10">
      <div className="mb-7 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e6f0e9] text-[#315c4b]">
        <svg viewBox="0 0 24 24" aria-hidden="true" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d="m3.5 8.8 8.5-4 8.5 4-8.5 4-8.5-4Z" />
          <path d="M7 10.5v5c2.8 2 7.2 2 10 0v-5M20.5 9v6" />
        </svg>
      </div>
      <p className="mb-2 text-sm font-bold tracking-[0.16em] text-[#6b806f]">學生工作區</p>
      <h1 className="text-3xl font-bold tracking-tight text-[#20312e]">嗨，{identity.name}</h1>
      <p className="mt-4 max-w-xl text-[15px] leading-7 text-[#65736b]">
        登入已完成，系統會依照預先指派的組別顯示您的身分資料。
      </p>
      <div className="mt-8 grid gap-3 border-t border-[#edf0eb] pt-6 sm:grid-cols-2">
        <div className="rounded-2xl bg-[#f5f7f3] p-4">
          <p className="text-xs font-semibold tracking-wide text-[#7a897f]">我的組別</p>
          <p className="mt-1 text-2xl font-bold text-[#315c4b]">{identity.groupId}</p>
        </div>
        <div className="rounded-2xl bg-[#f5f7f3] p-4">
          <p className="text-xs font-semibold tracking-wide text-[#7a897f]">登入帳號</p>
          <p className="mt-1 text-lg font-bold text-[#315c4b]">{identity.accountId}</p>
        </div>
      </div>
    </section>
  );
}

