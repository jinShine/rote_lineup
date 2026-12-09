// 종목·경기 인원(포맷)·포메이션 프리셋. 좌표는 팀 기준 (x: 좌우 %, d: 골대에서의 깊이 0~1)
export type Sport = "futsal" | "soccer";
export type PeriodMode = "quarter" | "half";
export type TeamCount = 2 | 3;

export const FORMATS: Record<Sport, number[]> = {
  futsal: [4, 5, 6, 7],
  soccer: [8, 9, 11],
};

export const DEFAULT_FORMAT: Record<Sport, number> = { futsal: 5, soccer: 11 };

type Slot = { pos: string; x: number; d: number };

const s = (pos: string, x: number, d: number): Slot => ({ pos, x, d });

// 슬롯 0은 항상 GK
export const PRESETS: Record<Sport, Record<number, Slot[]>> = {
  futsal: {
    4: [s("GK", 50, 0.03), s("DF", 50, 0.4), s("FW", 28, 0.8), s("FW", 72, 0.8)],
    5: [
      s("GK", 50, 0.03),
      s("DF", 30, 0.38),
      s("DF", 70, 0.38),
      s("FW", 32, 0.8),
      s("FW", 68, 0.8),
    ],
    6: [
      s("GK", 50, 0.03),
      s("DF", 27, 0.33),
      s("DF", 73, 0.33),
      s("MF", 50, 0.58),
      s("FW", 30, 0.84),
      s("FW", 70, 0.84),
    ],
    7: [
      s("GK", 50, 0.03),
      s("DF", 22, 0.3),
      s("DF", 50, 0.27),
      s("DF", 78, 0.3),
      s("MF", 35, 0.6),
      s("MF", 65, 0.6),
      s("FW", 50, 0.87),
    ],
  },
  soccer: {
    8: [
      s("GK", 50, 0.03),
      s("DF", 25, 0.3),
      s("DF", 50, 0.26),
      s("DF", 75, 0.3),
      s("MF", 22, 0.6),
      s("MF", 50, 0.57),
      s("MF", 78, 0.6),
      s("FW", 50, 0.88),
    ],
    9: [
      s("GK", 50, 0.03),
      s("DF", 25, 0.3),
      s("DF", 50, 0.26),
      s("DF", 75, 0.3),
      s("MF", 22, 0.6),
      s("MF", 50, 0.57),
      s("MF", 78, 0.6),
      s("FW", 36, 0.88),
      s("FW", 64, 0.88),
    ],
    11: [
      s("GK", 50, 0.03),
      s("LB", 14, 0.32),
      s("CB", 38, 0.26),
      s("CB", 62, 0.26),
      s("RB", 86, 0.32),
      s("LM", 14, 0.62),
      s("CM", 38, 0.57),
      s("CM", 62, 0.57),
      s("RM", 86, 0.62),
      s("ST", 38, 0.88),
      s("ST", 62, 0.88),
    ],
  },
};

// 9인 이상은 넓은 경기장 배치를 쓴다
export function isBigFormat(format: number): boolean {
  return format >= 9;
}

// 전후반은 축구 2팀 경기에서만 쓴다
export function canUseHalf(sport: Sport, teamCount: TeamCount): boolean {
  return sport === "soccer" && teamCount === 2;
}
