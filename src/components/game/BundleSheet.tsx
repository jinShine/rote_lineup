"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Sheet } from "@/components/ui/Sheet";
import { BundleBadge } from "@/components/game/BundleBadge";
import { bundleFailCopy, checkBundles, previewBundle } from "@/lib/game/bundles";
import type { TeamCount } from "@/lib/game/formats";

export type BundlePerson = { id: string; name: string; bundle: number | null; guest: boolean };

// "같은 팀으로 묶기" 시트. 열 때마다 새로 그려서(부모가 열 때만 렌더) 고른 사람이 남지 않는다
export function BundleSheet({
  people,
  teamCount,
  onClose,
  onSubmit,
}: {
  people: BundlePerson[];
  teamCount: TeamCount;
  onClose: () => void;
  // 실패하면 시트에 보여줄 문구, 성공하면 null(시트는 부모가 닫는다)
  onSubmit: (ids: string[]) => Promise<string | null>;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const toggle = (id: string) => {
    setServerError(null);
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  };

  // 고른 사람이 이미 속한 묶음들(합쳐질 묶음)
  const merging = useMemo(() => {
    const nos = new Set<number>();
    for (const p of people) if (picked.includes(p.id) && p.bundle != null) nos.add(p.bundle);
    return [...nos].sort((a, b) => a - b);
  }, [people, picked]);

  const check = useMemo(
    () => (picked.length >= 2 ? checkBundles(previewBundle(people, picked), teamCount) : ({ ok: true } as const)),
    [people, picked, teamCount],
  );
  const fail = check.ok ? null : bundleFailCopy(teamCount, check);
  const canSubmit = picked.length >= 2 && check.ok && !saving;

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    setServerError(null);
    const message = await onSubmit(picked);
    setSaving(false);
    if (message) setServerError(message);
  };

  return (
    <Sheet open onClose={onClose} title="같은 팀으로 묶기">
      <p className="mb-2 break-keep text-[13px] text-sub">함께 온 사람을 2명 이상 고르면 추첨할 때 같은 팀이 돼요</p>
      <ul className="divide-y divide-line">
        {people.map((p) => {
          const on = picked.includes(p.id);
          return (
            <li key={p.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => toggle(p.id)}
                className="flex min-h-12 w-full items-center gap-2 px-1 py-2 text-left"
              >
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[15px] font-semibold">
                  <span className="truncate">{p.name}</span>
                  {p.guest && <Chip>게스트</Chip>}
                  {p.bundle != null && <BundleBadge no={p.bundle} />}
                </span>
                <span
                  aria-hidden="true"
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-[1.5px] text-sm font-black ${
                    on ? "border-lime bg-lime text-bg" : "border-line"
                  }`}
                >
                  {on ? "✓" : ""}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {/* 제출 버튼과 안내는 목록이 길어도 보이게 시트 아래에 붙인다 */}
      <div className="sticky bottom-0 -mx-[18px] mt-2 bg-card px-[18px] pb-1 pt-3">
        {merging.length > 0 && !fail && (
          <p className="mb-2 flex gap-1.5 text-[13px] text-sub">
            <span aria-hidden="true">🔗</span>
            <span>묶음 {merging.join("·")}에 합쳐져요</span>
          </p>
        )}
        {fail && (
          <div className="mb-2 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2.5">
            <p className="flex gap-1.5 break-keep text-[13px] font-bold text-text">
              <span aria-hidden="true">⚠</span>
              <span>{fail.title}</span>
            </p>
            <p className="mt-0.5 break-keep pl-5 text-xs text-sub">{fail.reason}</p>
          </div>
        )}
        {serverError && (
          <p role="alert" className="mb-2 text-xs font-bold text-danger">
            <span aria-hidden="true">⚠ </span>
            {serverError}
          </p>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" className="w-2/5! shrink-0" onClick={onClose}>
            취소
          </Button>
          <Button variant="primary" disabled={!canSubmit} onClick={submit}>
            {picked.length}명 묶기
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
