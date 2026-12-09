// 서버 액션은 throw하지 않고 이 객체를 돌려준다(운영 빌드는 오류 메시지를 가린다).
// 화면 문구는 클라이언트가 reason으로 고른다.
export type ActionResult<T = void> = { ok: true; data: T } | { ok: false; reason: string };

// PostgREST 오류를 사유 코드로 바꾼다. RPC의 `raise exception 'reason'`은 P0001 + 메시지=사유다
export function rpcReason(error: { code?: string; message: string }): string {
  if (error.code === "P0001") return error.message;
  if (error.code === "42501") return "forbidden";
  if (error.code === "23505") return "duplicate";
  return "unknown";
}
