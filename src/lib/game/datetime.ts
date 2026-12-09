// 경기 시각은 Asia/Seoul 기준으로 입력·표시한다 (games.starts_at은 timestamptz)
const TZ = "Asia/Seoul";

// 오늘(서울) + days일의 YYYY-MM-DD
export function seoulDatePlus(days: number, now: Date = new Date()): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// date(YYYY-MM-DD) + time(HH:mm) 입력을 서울 시각 ISO 문자열로
export function toSeoulIso(date: string, time: string): string {
  return `${date}T${time}:00+09:00`;
}

// "12월 13일 (토) 19:00"
export function formatGameDate(iso: string): string {
  const parts = new Intl.DateTimeFormat("ko-KR", {
    timeZone: TZ,
    month: "long",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("month")} ${get("day")}일 (${get("weekday")}) ${get("hour")}:${get("minute")}`;
}

// "12/13 (토)" — 헤더 오른쪽처럼 좁은 곳에 쓰는 짧은 날짜
export function formatGameDateShort(iso: string): string {
  const parts = new Intl.DateTimeFormat("ko-KR", {
    timeZone: TZ,
    month: "numeric",
    day: "numeric",
    weekday: "short",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("month")}/${get("day")} (${get("weekday")})`;
}
