// 실패 사유 코드 → 한국어 문구. 화면마다 흩어져 있던 문구를 한곳에 모았다.
// ctx.scope: 같은 코드라도 화면마다 문구가 다를 때 고른다. ctx.fallback: 모르는 코드의 문구(없으면 기본 문구)
// ctx.unit: 경기 단위("쿼터"·"하프"). 없으면 쿼터
type Ctx = Record<string, string | number>;

const DEFAULT_COPY = "잠시 후 다시 시도해주세요";

const COPY: Record<string, string | ((ctx: Ctx) => string | undefined)> = {
  not_authenticated: "다시 로그인해주세요",
  not_member: "모임 멤버만 할 수 있어요",
  not_found: (ctx) => (ctx.scope === "settings" ? "경기를 찾을 수 없어요." : undefined),
  invalid_input: "입력한 내용을 확인해주세요.",
  invalid_settings: "입력한 내용을 확인해주세요.",
  already_drawn: (ctx) =>
    ctx.scope === "settings" ? "추첨 뒤에는 종목과 팀 수를 바꿀 수 없어요." : "추첨 후에는 참석자를 바꾸려면 다시 추첨해야 해요",
  duplicate_name: "이미 같은 이름이 있어요. 구분할 이름을 붙여주세요.",
  invalid_name: (ctx) => `이름은 1~${ctx.max}자로 적어주세요.`,
  invalid_attendee: "참석자가 바뀌었어요. 다시 골라주세요.",
  invalid_player: "보관된 팀원이 있어요. 새로고침 후 다시 시도해주세요",
  invalid_draw: "참석자가 바뀌었어요. 다시 추첨해주세요.",
  not_enough: "참석자가 부족해서 추첨할 수 없어요.",
  bundles_unbalanced: "묶음 때문에 팀을 고르게 나눌 수 없어요 · 묶음을 풀어주세요",
  nothing_to_copy: "복사할 이전 배치가 없어요",
  too_many_matches: (ctx) => `${ctx.unit ?? "쿼터"}는 30개까지 만들 수 있어요`,
  not_drawn: "팀 추첨을 먼저 해주세요",
  invalid_order: (ctx) => `${ctx.unit ?? "쿼터"}가 바뀌었어요. 다시 확인해주세요`,
  invalid_fill: "배치가 바뀌었어요. 다시 골라주세요",
  already_excluded: "이미 제외된 선수예요",
  last_attendee: "마지막 남은 참석자는 제외할 수 없어요",
  invalid_side: "팀이 바뀌었어요. 새로고침 후 다시 기록해주세요",
  invalid_scorer: "선수 명단이 바뀌었어요. 다시 골라주세요",
  has_goals: "득점 기록이 있어 무승부로 표시할 수 없어요",
  invalid_draft: "짜 둔 라인업을 불러오지 못했어요. 처음부터 다시 짜주세요",
  name_taken: "이미 같은 이름이 있어요. 구분할 이름을 붙여주세요",
};

export const REASON_CODES = Object.keys(COPY);

export function reasonCopy(reason: string, ctx: Ctx = {}): string {
  const entry = Object.hasOwn(COPY, reason) ? COPY[reason] : undefined;
  const text = typeof entry === "function" ? entry(ctx) : entry;
  if (text !== undefined) return text;
  return typeof ctx.fallback === "string" ? ctx.fallback : DEFAULT_COPY;
}
