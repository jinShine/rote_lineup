import type { PeriodMode, Sport } from "@/lib/game/formats";
import type { TeamLabel } from "@/lib/teamColors";

// 게시본 스냅샷(games.published_snapshot). publish_game이 DB에서 만든다(Plan 3 계약).
// key는 경기 안에서만 쓰는 불투명 문자열(예: "A3")이다. uuid는 담지 않는다
export type SharedSnapshot = {
  game: {
    starts_at: string;
    venue: string | null;
    sport: Sport;
    period_mode: PeriodMode;
    format: number;
    team_count: number;
    quarter_minutes: number;
    // 게시한 멤버의 표시 이름(배너 "(박서진님)"). 표시 이름이 없거나 이전 형식이면 null·없음
    published_by_name?: string | null;
  };
  attendees: { key: string; name: string; side: TeamLabel }[];
  matches: {
    order: number;
    // 쿼터 키(match_key). get_shared_goals의 key와 같다. 키가 생기기 전의 게시본에는 없다
    key?: string;
    home: TeamLabel;
    away: TeamLabel;
    slots: { key: string; role: "field" | "bench"; pos: string | null; x: number; d: number }[];
  }[];
};

export type SharedResult =
  | { kind: "not_found" }
  // DB·네트워크 오류. 링크가 틀린 것과 구분해 다시 열기를 안내한다
  | { kind: "error" }
  | { kind: "closed" }
  | { kind: "unpublished" }
  // rev: 게시 리비전(games.published_rev). 게시 신호의 rev와 비교해 이미 본 게시본이면 다시 읽지 않는다
  | { kind: "ok"; teamName: string; publishedAt: string; rev: number; snapshot: SharedSnapshot };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const LABELS = new Set(["A", "B", "C"]);
const isLabel = (v: unknown): v is TeamLabel => typeof v === "string" && LABELS.has(v);

// 스냅샷 모양을 확인한다. 화면이 깨지지 않을 만큼만 본다(내용은 서버가 만든다)
function isSnapshot(v: unknown): v is SharedSnapshot {
  if (!isObj(v) || !isObj(v.game) || !Array.isArray(v.attendees) || !Array.isArray(v.matches)) return false;
  const g = v.game;
  if (typeof g.starts_at !== "string" || (g.sport !== "futsal" && g.sport !== "soccer")) return false;
  if (g.period_mode !== "quarter" && g.period_mode !== "half") return false;
  if (typeof g.format !== "number" || typeof g.team_count !== "number" || typeof g.quarter_minutes !== "number") return false;
  if (g.published_by_name !== undefined && g.published_by_name !== null && typeof g.published_by_name !== "string") return false;
  if (!v.attendees.every((a) => isObj(a) && typeof a.key === "string" && typeof a.name === "string" && isLabel(a.side))) return false;
  return v.matches.every(
    (m) =>
      isObj(m) &&
      (m.key === undefined || typeof m.key === "string") &&
      isLabel(m.home) &&
      isLabel(m.away) &&
      Array.isArray(m.slots) &&
      m.slots.every(
        (s) => isObj(s) && typeof s.key === "string" && (s.role === "field" || s.role === "bench") && typeof s.x === "number" && typeof s.d === "number",
      ),
  );
}

// get_shared_game 결과를 화면 상태로 바꾼다. 알 수 없는 값은 "없는 링크"로 본다
export function parseShared(raw: unknown): SharedResult {
  if (!isObj(raw)) return { kind: "not_found" };
  if (raw.closed === true) return { kind: "closed" };
  if (raw.unpublished === true) return { kind: "unpublished" };
  if (typeof raw.team_name !== "string" || typeof raw.published_at !== "string" || !isSnapshot(raw.snapshot)) {
    return { kind: "not_found" };
  }
  const rev = typeof raw.rev === "number" ? raw.rev : 0;
  return { kind: "ok", teamName: raw.team_name, publishedAt: raw.published_at, rev, snapshot: raw.snapshot };
}

// RPC 응답 전체({data, error})를 화면 상태로 바꾼다. 오류는 "없는 링크"가 아니라 연결 오류다
export function sharedFromRpc({ data, error }: { data: unknown; error: unknown }): SharedResult {
  if (error) return { kind: "error" };
  return parseShared(data);
}
