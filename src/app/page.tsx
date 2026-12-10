import { Suspense } from "react";
import { LandingActions, LandingActionsView } from "@/components/auth/LandingActions";

// 팀 A/B 말 위치 [x, y]
const TEAM_A = [[60, 40], [160, 40], [110, 62]];
const TEAM_B = [[60, 130], [160, 130], [110, 108]];

function Pieces({ points, fill, label }: { points: number[][]; fill: string; label: string }) {
  return points.map(([x, y]) => (
    <g key={`${x}-${y}`}>
      <circle cx={x} cy={y} r={10} fill={fill} />
      <text x={x} y={y + 4} textAnchor="middle" fontSize={10} fontWeight={900} fill="#0b0f14">
        {label}
      </text>
    </g>
  ));
}

export default function Landing() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-1 flex-col px-[22px] pb-[30px] pt-10">
      <div className="text-[44px] font-black tracking-[-2px] text-lime">로테</div>
      <h1 className="mb-2.5 mt-[18px] text-[26px] font-extrabold leading-[1.3] tracking-[-0.6px]">
        오늘 라인업,
        <br />
        단톡방 링크 하나로.
      </h1>
      <p className="break-keep text-sm leading-[1.6] text-sub">
        참석자 고르기부터 팀 추첨, 쿼터별 배치, 현장 순서 변경, 득점 기록까지.
        <br />
        보는 사람은 로그인 없이 내 팀과 출전 쿼터를 확인해요.
      </p>
      <div className="flex justify-center pt-10">
        <svg width="220" height="170" viewBox="0 0 220 170" role="img" aria-label="경기장 배치 그림">
          <rect x="10" y="5" width="200" height="160" rx="14" fill="#11261a" stroke="rgba(255,255,255,.15)" />
          <line x1="10" y1="85" x2="210" y2="85" stroke="rgba(255,255,255,.15)" />
          <circle cx="110" cy="85" r="22" fill="none" stroke="rgba(255,255,255,.15)" />
          <Pieces points={TEAM_A} fill="#ff8a3d" label="A" />
          <Pieces points={TEAM_B} fill="#4cc3ff" label="B" />
          <circle cx="110" cy="108" r="14" fill="none" stroke="#fff" strokeWidth="2.5" />
        </svg>
      </div>
      {/* 그림은 설명 바로 아래, 버튼은 다른 화면처럼 맨 아래 */}
      <div className="min-h-6 flex-1" />
      <Suspense fallback={<LandingActionsView next={null} login={null} />}>
        <LandingActions />
      </Suspense>
      <p className="mt-3.5 text-center text-xs text-sub">
        초대 링크를 받으셨나요? 받은 링크를 그대로 열면 바로 들어갈 수 있어요.
      </p>
    </main>
  );
}
