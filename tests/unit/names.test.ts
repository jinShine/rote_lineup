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
