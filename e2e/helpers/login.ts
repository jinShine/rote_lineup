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

const AUTH_COOKIE = /^sb-.+-auth-token(\.\d+)?$/;

// 세션 쿠키를 읽어 { refresh_token, expires_at, ... } JSON으로 돌려준다(청크·base64- 접두사 처리)
async function readSessionCookie(page: Page) {
  const cookies = (await page.context().cookies()).filter((c) => AUTH_COOKIE.test(c.name));
  if (cookies.length === 0) throw new Error("auth cookie not found");
  const base = cookies[0].name.replace(/\.\d+$/, "");
  const chunk = (c: { name: string }) => (c.name === base ? -1 : Number(c.name.slice(base.length + 1)));
  const raw = cookies.sort((a, b) => chunk(a) - chunk(b)).map((c) => c.value).join("");
  const json = raw.startsWith("base64-") ? Buffer.from(raw.slice(7), "base64url").toString("utf8") : decodeURIComponent(raw);
  return { base, names: cookies.map((c) => c.name), session: JSON.parse(json) };
}

export async function readRefreshToken(page: Page): Promise<string> {
  return (await readSessionCookie(page)).session.refresh_token;
}

// 테스트 전용: 쿠키 속 세션의 access token 만료 시각을 과거로 바꾼다.
// 다음 서버 요청에서 @supabase/ssr이 refresh token으로 세션을 갱신하게 된다(만료된 세션과 같은 경로)
export async function expireAccessToken(page: Page) {
  const { base, names, session } = await readSessionCookie(page);
  const now = Math.floor(Date.now() / 1000);
  session.expires_at = now - 60;
  session.expires_in = -60;
  const value = "base64-" + Buffer.from(JSON.stringify(session), "utf8").toString("base64url");

  const baseURL = new URL(process.env.E2E_BASE_URL ?? "http://localhost:3000");
  await page.context().clearCookies({ name: AUTH_COOKIE });
  // @supabase/ssr과 같은 3180자 청크 규칙
  const size = 3180;
  const parts = value.length <= size ? [value] : Array.from({ length: Math.ceil(value.length / size) }, (_, i) => value.slice(i * size, (i + 1) * size));
  await page.context().addCookies(
    parts.map((v, i) => ({
      name: parts.length === 1 ? base : `${base}.${i}`,
      value: v,
      domain: baseURL.hostname,
      path: "/",
    })),
  );
  return { removed: names };
}
