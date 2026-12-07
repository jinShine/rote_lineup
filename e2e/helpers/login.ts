import { createServerClient } from "@supabase/ssr";
import type { Page } from "@playwright/test";
import { loadEnvConfig } from "@next/env";

// Playwright 프로세스에는 .env.local이 로드되지 않으므로 직접 읽는다
loadEnvConfig(process.cwd());

const USERS = {
  owner: "owner@rote.test",
  member: "member@rote.test",
  fresh: "fresh@rote.test",
} as const;

// 로컬 seed 사용자로 로그인한 뒤 @supabase/ssr 쿠키를 브라우저 컨텍스트에 넣는다
export async function loginAs(page: Page, who: keyof typeof USERS) {
  const jar = new Map<string, string>();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        setAll: (list) => list.forEach(({ name, value }) => jar.set(name, value)),
      },
    },
  );
  const { error } = await supabase.auth.signInWithPassword({
    email: USERS[who],
    password: "rote-local-1",
  });
  if (error) throw error;

  const baseURL = new URL(process.env.E2E_BASE_URL ?? "http://localhost:3000");
  await page.context().addCookies(
    [...jar].map(([name, value]) => ({
      name,
      value,
      domain: baseURL.hostname,
      path: "/",
    })),
  );
}
