import { createClient } from "@supabase/supabase-js";
import { loadEnvConfig } from "@next/env";

// 테스트 전용: 서비스 롤 키로 RLS를 우회해 DB 상태를 검증한다. 앱 코드에서 쓰지 않는다
loadEnvConfig(process.cwd());

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
}

// 모임의 팀원 이름(보관 포함)을 이름순으로 돌려준다
export async function listPlayerNames(teamId: string): Promise<string[]> {
  const { data, error } = await admin().from("players").select("display_name").eq("team_id", teamId);
  if (error) throw error;
  return (data ?? []).map((p) => p.display_name).sort();
}
