"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Sheet } from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import { claimPlayer, createAndClaimPlayer } from "@/features/join/actions";

export type ClaimPlayer = { id: string; name: string; taken: boolean };

// 나는 누구? — 연결된 이름은 색이 아니라 "연결됨" 글자로 막는다
export function ClaimGrid({ teamId, teamName, players }: { teamId: string; teamName: string; players: ClaimPlayer[] }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const joined = (who: string) => {
    toast(`${who}님으로 ${teamName}에 합류했어요`);
    router.push(`/t/${teamId}`);
  };

  const pick = (player: ClaimPlayer) =>
    startTransition(async () => {
      const result = await claimPlayer(teamId, player.id);
      if (result.ok) return joined(player.name);
      if (result.reason === "player_taken") {
        // 동시에 같은 이름을 고른 경우: 목록을 새로 불러와 연결됨으로 보여준다
        toast("이미 다른 분과 연결된 이름이에요");
        router.refresh();
      } else if (result.reason === "already_linked") {
        router.push(`/t/${teamId}`);
      } else {
        toast("연결하지 못했어요. 잠시 후 다시 시도해주세요");
      }
    });

  const create = () =>
    startTransition(async () => {
      setError(null);
      const result = await createAndClaimPlayer(teamId, name);
      if (result.ok) return joined(name.normalize("NFC").trim());
      if (result.reason === "duplicate") setError("이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.");
      else if (result.reason === "invalid") setError("이름은 1~30자로 입력해주세요.");
      else if (result.reason === "already_linked") router.push(`/t/${teamId}`);
      else setError("연결하지 못했어요. 잠시 후 다시 시도해주세요.");
    });

  return (
    <div className="flex-1 px-[18px] pb-10 pt-1.5">
      <p className="mb-1.5 text-[13px] leading-relaxed text-sub">
        팀원 명단에서 나를 골라주세요. 내 출전 쿼터와 득점 기록이 연결돼요.
      </p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {players.map((p) => (
          <button
            key={p.id}
            type="button"
            disabled={p.taken || pending}
            onClick={() => pick(p)}
            className={`min-h-14 rounded-xl px-1.5 py-3 text-center text-[13px] font-bold ${
              p.taken ? "border border-line bg-card text-mute" : "bg-card2 active:scale-[0.98]"
            }`}
          >
            <span className="block break-words">{p.name}</span>
            {p.taken && <small className="mt-0.5 block text-[10px] font-semibold text-sub">연결됨</small>}
          </button>
        ))}
      </div>
      {players.length === 0 && (
        <p className="rounded-[18px] border border-line bg-card p-4 text-center text-[13px] text-sub">
          아직 등록된 팀원이 없어요. 아래에서 이름을 직접 입력해주세요.
        </p>
      )}
      <Button
        variant="secondary"
        className="mt-3.5 !h-[46px] !text-sm"
        disabled={pending}
        onClick={() => {
          setError(null);
          setSheetOpen(true);
        }}
      >
        명단에 없어요
      </Button>

      <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="새 팀원으로 합류">
        <p className="mt-1 text-[13px] text-sub">새 선수 카드를 만들어요. 이름이 겹치면 구분 이름을 붙여요.</p>
        <Field label="이름" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        {error && (
          <p role="alert" className="mt-3 text-[13px] font-bold text-danger">
            ⚠ {error}
          </p>
        )}
        <div className="mt-5">
          <Button variant="primary" disabled={pending || name.trim().length === 0} onClick={create}>
            이 이름으로 합류
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
