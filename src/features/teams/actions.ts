"use server";

import { redirect } from "next/navigation";
import { createServerSupabase } from "@/lib/supabase/server";

// 오류 시 입력값을 돌려줘서 폼이 초기화돼도 값이 유지되게 한다
export type CreateTeamState = { error: string; name: string; venue: string } | null;

const NAME_MAX = 30;

// useActionState용 서버 액션: 검증 실패는 throw 대신 상태로 돌려준다
export async function createTeam(_prev: CreateTeamState, formData: FormData): Promise<CreateTeamState> {
  const name = String(formData.get("name") ?? "").trim();
  const sport = String(formData.get("sport") ?? "futsal");
  const venue = String(formData.get("venue") ?? "").trim();

  if (!name) return { error: "모임 이름을 입력해주세요.", name, venue };
  if (name.length > NAME_MAX) return { error: `모임 이름은 ${NAME_MAX}자 이하로 입력해주세요.`, name, venue };
  if (sport !== "futsal" && sport !== "soccer") return { error: "종목을 선택해주세요.", name, venue };

  const supabase = await createServerSupabase();
  const { data: teamId, error } = await supabase.rpc("create_team", {
    p_name: name,
    p_sport: sport,
    p_venue: venue,
  });
  if (error || !teamId) {
    return {
      name,
      venue,
      error: error?.message.includes("not_authenticated")
        ? "로그인이 필요해요. 다시 로그인해주세요."
        : "모임을 만들지 못했어요. 잠시 후 다시 시도해주세요.",
    };
  }

  // redirect는 예외로 동작하므로 try 밖에서 호출한다
  redirect(`/t/${teamId}/roster/add?onboarding=1`);
}
