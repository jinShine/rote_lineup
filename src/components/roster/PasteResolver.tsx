"use client";

import { useId, useMemo, useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import {
  conflictKeys,
  isResolved,
  parsePaste,
  suggestName,
  type PasteItem,
  type RosterEntry,
} from "@/lib/names";

type Props = {
  roster: RosterEntry[];
  // 보관된 선수 이름까지 포함한 사용 중인 이름
  takenNames: Set<string>;
  // true면 붙여넣은 이름을 기존 팀원과 대조한다(참석자 붙여넣기)
  matchRoster: boolean;
  submitLabel: (n: number) => string;
  // 서버에서 이름이 겹치면 { duplicate }를 돌려줘 해당 카드를 충돌 상태로 만든다
  onSubmit: (items: PasteItem[]) => Promise<void | { duplicate: string[] }>;
  placeholder?: string;
  // fixed: 화면 아래 고정 CTA(팀원 등록). inline: 목록 바로 아래(참석자 화면처럼 하단 CTA가 따로 있을 때)
  submitPlacement?: "fixed" | "inline";
};

// 서버·DB와 같은 이름 길이 제한
const NAME_MAX = 30;

// macOS가 만드는 NFD 한글을 NFC로 통일한다
const nfc = (s: string) => s.normalize("NFC");

export function PasteResolver({
  roster,
  takenNames,
  matchRoster,
  submitLabel,
  onSubmit,
  placeholder = "예) 김민수, 이준호",
  submitPlacement = "fixed",
}: Props) {
  // 보존된(Activity) 다른 화면의 붙여넣기 칸과 id가 겹치지 않게 한다
  const rawId = useId();
  const [raw, setRaw] = useState("");
  const [items, setItems] = useState<PasteItem[] | null>(null);
  const [serverTaken, setServerTaken] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalizedRoster = useMemo(() => roster.map((r) => ({ ...r, displayName: nfc(r.displayName) })), [roster]);
  const taken = useMemo(() => {
    const all = new Set<string>();
    takenNames.forEach((n) => all.add(nfc(n)));
    serverTaken.forEach((n) => all.add(n));
    return all;
  }, [takenNames, serverTaken]);

  // 충돌 검사·제출은 앞뒤 공백을 뗀 이름으로 한다(서버 trim과 일치)
  const list = (items ?? []).map((i) => (i.choice?.kind === "new" ? { ...i, name: i.name.trim() } : i));
  const conflicts = conflictKeys(list, taken);
  const hasEmptyName = list.some((i) => i.choice?.kind === "new" && i.name === "");
  // 붙여넣은 이름은 input maxLength로 잘리지 않으므로 직접 검사한다
  const hasLongName = list.some((i) => i.choice?.kind === "new" && i.name.length > NAME_MAX);
  const unresolved = !isResolved(list, taken) || hasEmptyName || hasLongName;

  const preview = () => {
    setItems(parsePaste(nfc(raw), normalizedRoster, { matchRoster }));
    setServerTaken(new Set());
    setError(null);
  };

  const patch = (key: string, next: Partial<PasteItem>) =>
    setItems((cur) => cur?.map((i) => (i.key === key ? { ...i, ...next } : i)) ?? null);
  const remove = (key: string) => setItems((cur) => cur?.filter((i) => i.key !== key) ?? null);

  // 같은 붙여넣기의 다른 새 이름도 추천 후보에서 뺀다
  const takenFor = (item: PasteItem) => {
    const t = new Set(taken);
    list.forEach((o) => {
      if (o.key !== item.key && o.choice?.kind === "new") t.add(o.name);
    });
    return t;
  };

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const result = await onSubmit(list);
      if (result && result.duplicate.length > 0) setServerTaken(new Set(result.duplicate.map(nfc)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "저장하지 못했어요. 잠시 후 다시 시도해주세요.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <label htmlFor={rawId} className="sr-only">
        붙여넣기
      </label>
      <textarea
        id={rawId}
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        placeholder={placeholder}
        className="mt-3.5 min-h-24 w-full resize-none rounded-[14px] border border-line bg-card p-3 text-base text-text outline-none placeholder:text-mute focus:border-lime/60"
      />
      <Button variant="secondary" size="sm" className="mt-2" disabled={raw.trim() === ""} onClick={preview}>
        미리보기
      </Button>

      {items && items.length === 0 && <p className="mt-4 text-[13px] text-sub">이름을 찾지 못했어요. 쉼표나 줄바꿈으로 나눠 붙여넣어 주세요.</p>}

      {list.length > 0 && (
        <>
          <div className="mb-2 mt-[18px] text-xs font-bold text-sub">적용 전에 확인하세요</div>
          <ul className={submitPlacement === "fixed" ? "pb-28" : ""}>
            {list.map((item) => {
              // 후보가 있고 아직 고르지 않음: 확인 필요
              if (item.choice === null) {
                const one = item.candidates.length === 1;
                return (
                  <li key={item.key} className="mt-2 rounded-[14px] border border-warn/45 bg-card px-3 py-2.5">
                    <div className="flex items-center gap-2 text-sm font-bold">
                      <Avatar size="sm" />
                      <span className="min-w-0 flex-1 truncate">{item.raw}</span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-warn/45 bg-warn/15 px-2 py-1 text-[11px] font-bold text-warn">
                        <span aria-hidden="true">!</span>확인 필요
                      </span>
                    </div>
                    <p className="mb-2 mt-1.5 text-xs text-sub">
                      {one ? (
                        <>
                          팀원 <b className="text-text">{item.candidates[0].displayName}</b>님인가요?
                        </>
                      ) : (
                        `같은 이름의 팀원이 ${item.candidates.length}명 있어요. 누구인가요?`
                      )}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {item.candidates.map((c) => (
                        <ActionButton
                          key={c.id}
                          primary
                          onClick={() => patch(item.key, { choice: { kind: "member", playerId: c.id }, name: c.displayName })}
                        >
                          {one ? "맞아요" : c.displayName}
                        </ActionButton>
                      ))}
                      <ActionButton onClick={() => patch(item.key, { choice: { kind: "new" }, name: item.raw })}>다른 사람이에요</ActionButton>
                    </div>
                  </li>
                );
              }

              // 기존 팀원과 연결됨
              if (item.choice.kind === "member") {
                return (
                  <li key={item.key} className="mt-2 rounded-[14px] border border-line bg-card px-3 py-2.5">
                    <div className="flex items-center gap-2 text-sm font-bold">
                      <Avatar size="sm" />
                      <span className="min-w-0 flex-1 truncate">{item.name}</span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-lime/30 bg-lime-dim px-2 py-1 text-[11px] font-bold text-lime">
                        <span aria-hidden="true">✓</span>팀원
                      </span>
                      <button
                        type="button"
                        onClick={() => patch(item.key, { choice: null, name: item.raw })}
                        className="min-h-11 rounded-full px-2.5 text-[11px] font-bold text-sub"
                      >
                        취소
                      </button>
                    </div>
                  </li>
                );
              }

              // 새 이름(이름 수정 가능). 겹치면 오류 카드
              const bad = conflicts.has(item.key);
              const empty = item.name === "";
              const long = item.name.length > NAME_MAX;
              const t = takenFor(item);
              const first = suggestName(item.name || item.raw, t);
              return (
                <li key={item.key} className={`mt-2 rounded-[14px] border bg-card px-3 py-2.5 ${bad || empty || long ? "border-danger/55" : "border-line"}`}>
                  <div className="flex items-center gap-2 text-sm font-bold">
                    <Avatar size="sm" />
                    <input
                      id={`name-${item.key}`}
                      aria-label={`${item.raw} 이름`}
                      maxLength={NAME_MAX}
                      aria-invalid={bad || empty || long}
                      value={items?.find((o) => o.key === item.key)?.name ?? item.name}
                      onChange={(e) => patch(item.key, { name: nfc(e.target.value) })}
                      className="min-h-11 min-w-0 flex-1 rounded-lg border border-line bg-bg2 px-2 text-base text-text outline-none focus:border-lime/60"
                    />
                    <span className="rounded-full border border-line bg-card2 px-2 py-1 text-[11px] font-bold text-sub">
                      {matchRoster ? "임시 선수" : "새 팀원"}
                    </span>
                    <button type="button" onClick={() => remove(item.key)} className="min-h-11 rounded-full px-2.5 text-[11px] font-bold text-sub">
                      빼기
                    </button>
                  </div>
                  {empty && (
                    <p role="alert" className="mt-1.5 text-xs font-bold text-danger">
                      <span aria-hidden="true">⚠ </span>이름을 입력해주세요.
                    </p>
                  )}
                  {long && (
                    <p role="alert" className="mt-1.5 text-xs font-bold text-danger">
                      <span aria-hidden="true">⚠ </span>이름은 {NAME_MAX}자 이하로 줄여주세요. (지금 {item.name.length}자)
                    </p>
                  )}
                  {bad && (
                    <>
                      <p role="alert" className="mt-1.5 text-xs font-bold text-danger">
                        <span aria-hidden="true">⚠ </span>이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <ActionButton primary onClick={() => patch(item.key, { name: first })}>
                          {first}
                        </ActionButton>
                        <ActionButton
                          onClick={() => {
                            const el = document.getElementById(`name-${item.key}`) as HTMLInputElement | null;
                            el?.focus();
                            el?.select();
                          }}
                        >
                          직접 입력
                        </ActionButton>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>

          <div
            className={
              submitPlacement === "fixed"
                ? "fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] bg-gradient-to-b from-transparent to-bg to-30% px-[18px] pb-[max(26px,env(safe-area-inset-bottom))] pt-3.5"
                : "mt-3"
            }
          >
            {error && (
              <p role="alert" className="mb-2 text-center text-[13px] font-bold text-danger">
                {error}
              </p>
            )}
            <Button
              variant={unresolved ? "secondary" : "primary"}
              disabled={unresolved || submitting}
              onClick={submit}
              className={submitPlacement === "inline" ? "h-12! text-[15px]!" : ""}
            >
              {unresolved ? "모든 이름을 확인해주세요" : submitLabel(list.length)}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

// 카드 안의 선택 버튼. 터치 대상 44px
function ActionButton({ primary, onClick, children }: { primary?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-11 rounded-[10px] border px-3 text-xs font-bold ${
        primary ? "border-lime bg-lime text-bg" : "border-line bg-card2 text-text"
      }`}
    >
      {children}
    </button>
  );
}
