import { describe, expect, it } from 'vitest'
import { baseName, conflictKeys, isResolved, parsePaste, splitNames, suggestName } from '@/lib/names'

const roster = [
  { id: 'p1', displayName: '김민수B' },
  { id: 'p2', displayName: '김민수(92)' },
  { id: 'p3', displayName: '이준호' },
  { id: 'p4', displayName: '박서진', archived: true },
]

describe('names', () => {
  it('splitNames: 구분자 혼합·공백·빈 항목 처리', () => {
    expect(splitNames(' 김민수, 이준호\n\n박서진，최도윤\t정우성 ')).toEqual(['김민수', '이준호', '박서진', '최도윤', '정우성'])
    expect(splitNames(' ,  ，\n\t ')).toEqual([])
  })

  it('baseName', () => {
    expect(baseName('김민수B')).toBe('김민수')
    expect(baseName('김민수(92)')).toBe('김민수')
    expect(baseName('Kim')).toBe('Kim')
  })

  const items = parsePaste('김민수, 이준호, 홍길동, 홍길동, 박서진', roster, { matchRoster: true })
  const taken = new Set(['김민수B', '김민수(92)', '이준호', '박서진'])

  it('parsePaste: 후보·선택 초기값', () => {
    expect(items.map((i) => i.candidates.map((c) => c.id))).toEqual([['p1', 'p2'], ['p3'], [], [], []])
    expect(items.map((i) => i.choice)).toEqual([null, null, { kind: 'new' }, { kind: 'new' }, { kind: 'new' }])
    expect(items.map((i) => i.key)).toEqual(['0', '1', '2', '3', '4'])
  })

  it('parsePaste autoConfirmExact: 팀원 한 명과 정확히 같은 이름만 미리 그 팀원으로 고른다', () => {
    const r = parsePaste(' 김민수 , 이준호, 홍길동', roster, { matchRoster: true, autoConfirmExact: true })
    // 김민수: 김민수B·김민수(92) 두 명과 겹치므로 묻는다. 이준호: 정확히 한 명. 홍길동: 팀원 아님
    expect(r.map((i) => i.choice)).toEqual([null, { kind: 'member', playerId: 'p3' }, { kind: 'new' }])
    expect(r[1].name).toBe('이준호')
    // 구분 이름으로만 겹치면(정확히 같지 않음) 묻는다
    expect(parsePaste('김민수', [{ id: 'p1', displayName: '김민수B' }], { matchRoster: true, autoConfirmExact: true })[0].choice).toBeNull()
    // 정확히 같은 팀원이 있어도 구분 이름 팀원이 함께 겹치면 묻는다
    const both = [{ id: 'a', displayName: '김민수' }, { id: 'b', displayName: '김민수B' }]
    expect(parsePaste('김민수', both, { matchRoster: true, autoConfirmExact: true })[0].choice).toBeNull()
    // 보관된 팀원은 후보가 아니다
    expect(parsePaste('박서진', roster, { matchRoster: true, autoConfirmExact: true })[0].choice).toEqual({ kind: 'new' })
    // 옵션이 없으면 그대로 묻는다(팀원 등록 등 기존 동작)
    expect(parsePaste('이준호', roster, { matchRoster: true })[0].choice).toBeNull()
  })

  it('parsePaste: matchRoster=false면 항상 new', () => {
    expect(parsePaste('김민수', roster, { matchRoster: false })[0].choice).toEqual({ kind: 'new' })
  })

  it('conflictKeys: 중복·보관된 이름 충돌', () => {
    expect([...conflictKeys(items, taken)]).toEqual(['3', '4'])
  })

  it('suggestName', () => {
    expect(suggestName('홍길동', new Set(['홍길동']))).toBe('홍길동B')
    // baseName이 비면 원래 이름을 기본으로 쓴다
    expect(suggestName('A', new Set(['A']))).toBe('AB')
    expect(suggestName('김민수', new Set(['김민수B', '김민수C']))).toBe('김민수D')
    expect(suggestName('김민수B', new Set(['김민수B']))).toBe('김민수C')
    const all = new Set(['가', ...'BCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => (c === '가' ? c : `가${c}`)))
    expect(suggestName('가', all)).toBe('가2')
  })

  it('isResolved', () => {
    expect(isResolved(items, taken)).toBe(false)
    const ok = parsePaste('홍길동, 최도윤', roster, { matchRoster: true })
    expect(isResolved(ok, taken)).toBe(true)
    expect(isResolved(ok, new Set(['홍길동']))).toBe(false)
  })
})
