import Link from "next/link";

// 만료된 링크(재발급·잘못된 토큰·내보낸 계정)는 같은 화면을 보여준다
export function ExpiredInvite() {
  return (
    <div className="flex flex-1 flex-col px-[22px] pb-[30px] pt-16 text-center">
      <h1 className="text-[22px] font-extrabold leading-[1.35] tracking-[-0.5px]">만료된 초대 링크예요</h1>
      <p className="mt-2.5 text-sm leading-[1.6] text-sub">운영자에게 새 초대 링크를 요청해주세요.</p>
      <Link
        href="/"
        className="mx-auto mt-6 flex h-12 items-center justify-center rounded-[14px] border border-line bg-card2 px-6 text-sm font-extrabold"
      >
        로테 홈으로
      </Link>
    </div>
  );
}
