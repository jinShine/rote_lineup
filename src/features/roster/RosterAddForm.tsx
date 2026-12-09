"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { PasteResolver } from "@/components/roster/PasteResolver";
import { useToast } from "@/components/ui/Toast";
import type { PasteItem, RosterEntry } from "@/lib/names";
import { addPlayers } from "./actions";

export function RosterAddForm({ teamId, roster, takenNames }: { teamId: string; roster: RosterEntry[]; takenNames: string[] }) {
  const router = useRouter();
  const toast = useToast();
  const taken = useMemo(() => new Set(takenNames), [takenNames]);

  const onSubmit = async (items: PasteItem[]) => {
    const names = items.filter((i) => i.choice?.kind === "new").map((i) => i.name);
    const result = await addPlayers(teamId, names);
    if (!result.ok) {
      if (result.duplicate.length > 0) return { duplicate: result.duplicate };
      throw new Error(result.error ?? "저장하지 못했어요. 잠시 후 다시 시도해주세요.");
    }
    toast(`${names.length}명을 팀원으로 저장했어요`);
    router.push(`/t/${teamId}`);
  };

  return (
    <PasteResolver
      roster={roster}
      takenNames={taken}
      matchRoster={false}
      placeholder="여기에 이름을 적거나 붙여넣으세요"
      submitLabel={(n) => `${n}명 팀원으로 저장`}
      onSubmit={onSubmit}
    />
  );
}
