export type RoundMethod = 'round' | 'floor' | 'ceil' | 'half23';

export const ROUND_METHOD_LABELS: Record<RoundMethod, string> = {
  floor: '切り捨て',
  round: '四捨五入',
  half23: '二捨三入',
  ceil: '切り上げ',
};

export interface RoundRule {
  digits: number;
  method: RoundMethod;
}

export interface CalcSettings {
  /** 座標計算: 'round' = 丸め処理（計算の都度丸める） / 'float' = 浮動処理（丸めず、表示時のみ丸める） */
  coordMode: 'round' | 'float';
  coord: RoundRule; // 座標丸め 0〜4桁
  height: RoundRule; // 高さ丸め 0〜4桁
  distance: RoundRule; // 距離丸め 0〜4桁
  angle: RoundRule; // 角度丸め 0〜2桁（秒の小数桁）
  doubleArea: RoundRule; // 倍面積丸め 2〜9桁
  area: RoundRule; // 面積丸め 2〜9桁
  stakeWidth: RoundRule; // 幅杭幅丸め 0〜4桁
}

export const DEFAULT_CALC_SETTINGS: CalcSettings = {
  coordMode: 'float', // 現行動作を維持（浮動処理）
  coord: {digits: 3, method: 'round'},
  height: {digits: 3, method: 'round'},
  distance: {digits: 3, method: 'round'},
  angle: {digits: 0, method: 'round'},
  doubleArea: {digits: 3, method: 'round'},
  area: {digits: 3, method: 'round'},
  stakeWidth: {digits: 3, method: 'round'},
};

// 画面全体で使う「現在の計算条件」。App の描画の先頭で setActiveCalc(settings.calc) を呼ぶ。
// こうすると fmtCoord(v) のように calc を省略でき、多数のコンポーネントへ props を渡さずに済む。
let activeCalc: CalcSettings = DEFAULT_CALC_SETTINGS;
export function setActiveCalc(calc: CalcSettings): void {
  activeCalc = calc;
}
export function getActiveCalc(): CalcSettings {
  return activeCalc;
}

const scaleDec = (abs: number, digits: number): number => {
  const s = String(abs);
  return s.includes('e') ? abs * Math.pow(10, digits) : Number(`${s}e${digits}`);
};
const unscaleDec = (n: number, digits: number): number => {
  const s = String(n);
  return s.includes('e') ? n / Math.pow(10, digits) : Number(`${s}e-${digits}`);
};

/** 十進数として丸める（2進数の誤差で 12.3455 が 12.345 になる toFixed の問題を避ける）。符号は絶対値で丸めて戻す。 */
export function roundDecimal(value: number, digits = 3, method: RoundMethod = 'round'): number {
  if (!Number.isFinite(value)) return value;
  const d = Math.max(0, Math.min(9, Math.trunc(digits)));
  const sign = value < 0 ? -1 : 1;
  const scaled = scaleDec(Math.abs(value), d);
  const EPS = 1e-9;
  let n: number;
  switch (method) {
    case 'floor':
      n = Math.floor(scaled + EPS);
      break;
    case 'ceil':
      n = Math.ceil(scaled - EPS);
      break;
    case 'half23': {
      // 仮定: 端数が 0.3 以上で切り上げ。efit+ の定義が確認できたら修正する（TODO）
      const f = Math.floor(scaled + EPS);
      n = scaled - f >= 0.3 - EPS ? f + 1 : f;
      break;
    }
    default:
      n = Math.floor(scaled + 0.5 + EPS);
      break;
  }
  const out = sign * unscaleDec(n, d);
  return out === 0 ? 0 : out; // -0 を 0 にする
}

/** 丸めて固定小数桁の文字列にする。"-0.000" は出さない。 */
export function formatFixed(value: number, digits = 3, method: RoundMethod = 'round'): string {
  if (!Number.isFinite(value)) return '-';
  const r = roundDecimal(value, digits, method);
  return (r === 0 ? 0 : r).toFixed(digits);
}

export function fmtCoord(v: number, calc: CalcSettings = activeCalc): string {
  return formatFixed(v, calc.coord.digits, calc.coord.method);
}
export function fmtHeight(v: number, calc: CalcSettings = activeCalc): string {
  return formatFixed(v, calc.height.digits, calc.height.method);
}
export function fmtDist(v: number, calc: CalcSettings = activeCalc): string {
  return formatFixed(v, calc.distance.digits, calc.distance.method);
}
export function fmtArea(v: number, calc: CalcSettings = activeCalc): string {
  return formatFixed(v, calc.area.digits, calc.area.method);
}

/** 丸め処理モードのときだけ丸める。浮動処理モードでは値をそのまま返す。 */
export function applyRule(v: number, rule: RoundRule, calc: CalcSettings = activeCalc): number {
  return calc.coordMode === 'round' ? roundDecimal(v, rule.digits, rule.method) : v;
}

/** 角度(ラジアン)を度分秒の文字列にする。秒の小数桁と丸め方法を指定でき、繰り上がりも整数演算で処理する。 */
export function formatDMSRule(
  rad: number,
  rule: RoundRule = activeCalc.angle,
  showSign = false,
  padDeg = true
): string {
  const secDigits = Math.max(0, Math.min(2, rule.digits));
  const deg = (rad * 180) / Math.PI;
  const neg = rad < 0;
  const unit = Math.pow(10, secDigits);
  const total = Math.round(roundDecimal(Math.abs(deg) * 3600, secDigits, rule.method) * unit);
  const perDeg = 3600 * unit;
  const perMin = 60 * unit;
  const d = Math.floor(total / perDeg) % 360;
  const m = Math.floor((total % perDeg) / perMin);
  const s = (total % perMin) / unit;
  const sStr = secDigits > 0 ? s.toFixed(secDigits).padStart(3 + secDigits, '0') : String(s).padStart(2, '0');
  const sign = !showSign || total === 0 ? '' : neg ? '-' : '+';
  const dStr = padDeg ? String(d).padStart(3, '0') : String(d);
  return `${sign}${dStr}°${String(m).padStart(2, '0')}′${sStr}″`;
}

/** 丸め処理モードのとき、角度(ラジアン)を「角度丸め」の桁で秒単位に丸める（0〜360°に正規化）。 */
export function roundAngleRad(rad: number, calc: CalcSettings = activeCalc): number {
  if (calc.coordMode !== 'round') return rad;
  const full = 360 * 3600;
  const sec = (rad * 180 * 3600) / Math.PI;
  const r = roundDecimal(sec, calc.angle.digits, calc.angle.method);
  return ((((r % full) + full) % full) * Math.PI) / (180 * 3600);
}

const METHODS: RoundMethod[] = ['round', 'floor', 'ceil', 'half23'];
const clampInt = (n: unknown, min: number, max: number, fb: number): number => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, Math.trunc(v))) : fb;
};
const normRule = (r: Partial<RoundRule> | undefined, fb: RoundRule, min: number, max: number): RoundRule => ({
  digits: clampInt(r?.digits, min, max, fb.digits),
  method: METHODS.includes(r?.method as RoundMethod) ? (r!.method as RoundMethod) : fb.method,
});

/** 保存済み設定の読み込み用。calc が無い古い設定は、従来の coordDecimals(3|4) から引き継ぐ。 */
export function normalizeCalcSettings(raw: Partial<CalcSettings> | undefined, legacyCoordDecimals?: number): CalcSettings {
  const legacy = legacyCoordDecimals === 4 ? 4 : 3;
  const fb = (d: number): RoundRule => ({digits: d, method: 'round'});
  return {
    coordMode: raw?.coordMode === 'round' ? 'round' : 'float',
    coord: normRule(raw?.coord, fb(legacy), 0, 4),
    height: normRule(raw?.height, fb(legacy), 0, 4),
    distance: normRule(raw?.distance, fb(legacy), 0, 4),
    angle: normRule(raw?.angle, fb(0), 0, 2),
    doubleArea: normRule(raw?.doubleArea, fb(3), 2, 9),
    area: normRule(raw?.area, fb(3), 2, 9),
    stakeWidth: normRule(raw?.stakeWidth, fb(3), 0, 4),
  };
}
