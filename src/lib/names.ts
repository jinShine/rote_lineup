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

export function parsePaste(raw: string, roster: RosterEntry[], opts: { matchRoster: boolean }): PasteItem[] {
  // 보관된 선수는 후보에서 제외
  const active = roster.filter((r) => !r.archived)
  return splitNames(raw).map((name, index) => {
    const candidates = opts.matchRoster
      ? active.filter((r) => r.displayName === name || baseName(r.displayName) === name)
      : []
    return {
      key: `${index}`,
      raw: name,
      name,
      candidates,
      choice: candidates.length === 0 ? { kind: 'new' } : null,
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
