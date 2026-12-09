// 여러 서버 액션·페이지에서 같이 쓰는 검증 상수와 정규화

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 표시 이름·모임 이름 최대 길이
export const NAME_MAX = 30;

// 한글 조합형/완성형 차이로 같은 이름이 달라지지 않도록 NFC로 맞추고 양끝 공백을 없앤다
export function normalizeName(s: string): string {
  return s.normalize("NFC").trim();
}
