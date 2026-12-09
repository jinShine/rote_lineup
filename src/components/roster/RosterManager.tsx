"use client";

import { useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { PlayerEditSheet } from "./PlayerEditSheet";

export type RosterPlayer = {
  id: string;
  displayName: string;
  mainPos: string | null;
  subPos: string | null;
  photoUrl: string | null;
  // 운영자에게만 채워진다
  memo?: string;
  phone?: string;
};

// 팀원 목록. 항목을 누르면 수정 시트가 열린다
export function RosterManager({
  players,
  sport,
  isOwner,
}: {
  players: RosterPlayer[];
  sport: "futsal" | "soccer";
  isOwner: boolean;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 시트에서 저장하는 동안 다른 행을 열지 못하게 한다
  const [saving, setSaving] = useState(false);
  const selected = players.find((p) => p.id === selectedId) ?? null;

  if (players.length === 0) {
    return (
      <p className="rounded-[18px] border border-line bg-card p-4 text-center text-[13px] text-sub">
        아직 등록된 팀원이 없어요.
      </p>
    );
  }

  return (
    <>
      <div className="mb-2 text-xs font-bold text-sub">팀원 {players.length}명</div>
      <ul className="divide-y divide-line rounded-[18px] border border-line bg-card px-3.5 py-1">
        {players.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              disabled={saving}
              onClick={() => setSelectedId(p.id)}
              className="flex min-h-14 w-full items-center gap-3 px-1 py-2.5 text-left"
            >
              <Avatar src={p.photoUrl} alt={`${p.displayName} 사진`} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">{p.displayName}</span>
                <span className="block text-xs text-sub">
                  {p.mainPos ? `${p.mainPos}${p.subPos ? ` · ${p.subPos}` : ""}` : "포지션 미정"}
                </span>
              </span>
              <span className="text-sub" aria-hidden="true">
                ›
              </span>
            </button>
          </li>
        ))}
      </ul>
      {/* key로 선수가 바뀔 때마다 입력 상태를 새로 시작한다 */}
      {selected && (
        <PlayerEditSheet
          key={selected.id}
          player={selected}
          sport={sport}
          isOwner={isOwner}
          onClose={() => setSelectedId(null)}
          onPendingChange={setSaving}
        />
      )}
    </>
  );
}
