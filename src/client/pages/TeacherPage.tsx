import type { SafeIdentity } from "../../shared/auth-contracts";

interface TeacherPageProps {
  identity: SafeIdentity;
}

export default function TeacherPage({ identity }: TeacherPageProps) {
  return (
    <section className="min-w-0 rounded-[28px] border border-[#e3e8e0] bg-white p-7 shadow-[0_18px_55px_rgba(39,59,48,0.08)] sm:p-10">
      <div className="mb-7 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e6f0e9] text-[#315c4b]">
        <svg viewBox="0 0 24 24" aria-hidden="true" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d="M4 19.5V5.8A1.8 1.8 0 0 1 5.8 4H20v14H6.1A2.1 2.1 0 0 0 4 20.1" />
          <path d="M8 8h8M8 11.5h8M8 15h4" />
        </svg>
      </div>
      <p className="mb-2 text-sm font-bold tracking-[0.16em] text-[#6b806f]">教師工作區</p>
      <h1 className="text-3xl font-bold tracking-tight text-[#20312e]">歡迎回來，{identity.name}</h1>
      <p className="mt-4 max-w-xl text-[15px] leading-7 text-[#65736b]">
        您已使用教師身分登入。此工作區目前提供登入身分與工作階段驗證。
      </p>
      <div className="mt-8 flex flex-wrap gap-3 border-t border-[#edf0eb] pt-6 text-sm">
        <span className="rounded-full bg-[#f2f5f0] px-3.5 py-2 font-semibold text-[#456351]">教師</span>
        <span className="rounded-full bg-[#f2f5f0] px-3.5 py-2 text-[#65736b]">帳號 {identity.accountId}</span>
      </div>
    </section>
  );
}

