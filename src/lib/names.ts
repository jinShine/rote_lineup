export type RosterEntry = { id: string; displayName: string; archived?: boolean }
export type Choice = { kind: 'member'; playerId: string } | { kind: 'new' } | null
export type PasteItem = { key: string; raw: string; name: string; candidates: RosterEntry[]; choice: Choice }

// 구분자(, ， 줄바꿈 탭)로 나누고 공백 제거, 빈 항목 버림
export function splitNames(raw: string): string[] {
  return raw
    .split(/[,，\n\t]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

// 끝의 "(…)" 제거 후, 끝의 영문 대문자 한 글자 제거
export function baseName(name: string): string {
  return name
    .trim()
    .replace(/\([^)]*\)$/, '')
    .trim()
    .replace(/[A-Z]$/, '')
    .trim()
}

// autoConfirmExact(참석자 붙여넣기): 후보가 한 명뿐이고 그 이름과 정확히 같으면 미리 그 팀원으로 고른다.
// 구분 이름 팀원(김민수B 등)과 함께 겹치면 그대로 묻는다
export function parsePaste(
  raw: string,
  roster: RosterEntry[],
  opts: { matchRoster: boolean; autoConfirmExact?: boolean },
): PasteItem[] {
  // 보관된 선수는 후보에서 제외
  const active = roster.filter((r) => !r.archived)
  return splitNames(raw).map((name, index) => {
    const candidates = opts.matchRoster
      ? active.filter((r) => r.displayName === name || baseName(r.displayName) === name)
      : []
    const exact = opts.autoConfirmExact && candidates.length === 1 && candidates[0].displayName === name ? candidates[0] : null
    return {
      key: `${index}`,
      raw: name,
      name,
      candidates,
      choice: exact ? { kind: 'member', playerId: exact.id } : candidates.length === 0 ? { kind: 'new' } : null,
    }
  })
}

// 새로 만들 이름이 기존 이름(보관 포함)이나 앞선 새 항목과 겹치는 key 집합
export function conflictKeys(items: PasteItem[], takenNames: Set<string>): Set<string> {
  const conflicts = new Set<string>()
  const seen = new Set<string>()
  for (const item of items) {
    if (item.choice?.kind !== 'new') continue
    if (takenNames.has(item.name) || seen.has(item.name)) conflicts.add(item.key)
    seen.add(item.name)
  }
  return conflicts
}

// base + B..Z 중 비어 있는 첫 이름, 모두 쓰였으면 base2, base3 ...
export function suggestName(name: string, taken: Set<string>): string {
  // baseName이 비면(예: 'A') 원래 이름을 기본으로 쓴다
  const base = baseName(name) || name.trim()
  for (let code = 66; code <= 90; code++) {
    const candidate = base + String.fromCharCode(code)
    if (!taken.has(candidate)) return candidate
  }
  let n = 2
  while (taken.has(`${base}${n}`)) n++
  return `${base}${n}`
}

export function isResolved(items: PasteItem[], takenNames: Set<string>): boolean {
  return items.every((i) => i.choice !== null) && conflictKeys(items, takenNames).size === 0
}
