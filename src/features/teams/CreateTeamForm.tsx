"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { createTeam } from "./actions";

const SPORTS = [
  { value: "futsal", label: "풋살" },
  { value: "soccer", label: "축구" },
] as const;

export function CreateTeamForm() {
  const [state, action, pending] = useActionState(createTeam, null);
  const [sport, setSport] = useState<string>("futsal");

  return (
    <form action={action} className="flex flex-1 flex-col">
      <div className="flex-1 px-[18px] pb-[130px] pt-1.5">
        <h2 className="mb-1 mt-2 text-2xl font-bold leading-tight tracking-[-0.6px]">어떤 모임인가요?</h2>
        <p className="text-[13px] text-sub">만든 사람이 운영자가 돼요. 나중에 바꿀 수 있어요.</p>

        <Field label="모임 이름" name="name" defaultValue={state?.name} placeholder="FC 수요일" maxLength={30} autoComplete="off" />

        <div className="mb-2 mt-[18px] text-xs font-bold text-sub">주로 하는 종목</div>
        <input type="hidden" name="sport" value={sport} />
        <div className="flex gap-1 rounded-[14px] border border-line bg-card p-1">
          {SPORTS.map((s) => (
            <button
              key={s.value}
              type="button"
              aria-pressed={sport === s.value}
              onClick={() => setSport(s.value)}
              className={`h-11 flex-1 rounded-[10px] text-sm font-bold ${
                sport === s.value ? "bg-card2 text-text shadow-[inset_0_0_0_1px_var(--color-lime)]" : "text-sub"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-sub">경기마다 바꿀 수 있어요.</p>

        <Field
          label="평소 구장"
          name="venue"
          defaultValue={state?.venue}
          placeholder={sport === "futsal" ? "상암 풋살장 B구장" : "난지 천연잔디 축구장"}
          maxLength={60}
          autoComplete="off"
        />

        {state?.error && (
          <p role="alert" className="mt-4 text-[13px] font-bold text-danger">
            {state.error}
          </p>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] bg-gradient-to-b from-transparent to-bg to-30% px-[18px] pb-[max(26px,env(safe-area-inset-bottom))] pt-3.5">
        <Button variant="primary" type="submit" disabled={pending}>
          다음 · 팀원 등록
        </Button>
      </div>
    </form>
  );
}
