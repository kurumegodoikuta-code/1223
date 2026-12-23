import React, {useEffect, useRef, useState} from 'react';
import {StakeoutGuidance, SurveyPoint} from '../types/survey';
import {formatDMS, normalizeRad} from '../utils/surveyMath';
import {fmtDist} from '../utils/rounding';
import {
  IconDemoMovePrism,
  IconZoomInColor,
  IconZoomOutColor,
} from './SokurimoIcons';

export type StakeoutOrientMode = 'mirror' | 'instrument';

interface StakeoutRadarViewProps {
  target: SurveyPoint;
  stationName: string;
  stationX: number;
  stationY: number;
  guidance: StakeoutGuidance;
  currentPos: {x: number; y: number; z: number};
  toleranceMm: number;
  orientMode: StakeoutOrientMode;
  onChangeOrientMode: (mode: StakeoutOrientMode) => void;
  hasDistanceMeas?: boolean;
  isSimulator: boolean;
  onMoveSimPrism: (x: number, y: number, z?: number) => void;
  onMoveSimPrismNearTarget?: () => void;
}

const RANGE_STEPS_M = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];

function pickAutoRangeM(distM: number): number {
  if (distM <= 0.1) return 0.1;
  if (distM <= 1.0) return 1.0;
  if (distM <= 5.0) return 5.0;
  const needed = Math.max(6, distM * 1.25);
  for (const s of RANGE_STEPS_M) {
    if (s >= needed) return s;
  }
  return RANGE_STEPS_M[RANGE_STEPS_M.length - 1];
}

function getFieldPocketScaleLabel(distM: number, manualRangeM: number | null): string {
  if (manualRangeM !== null) {
    return manualRangeM < 1
      ? `手動 ${Math.round(manualRangeM * 100)}cm`
      : `手動 ${manualRangeM}m`;
  }
  if (distM > 5.0) return '5m以上';
  if (distM > 1.0) return '5m以内';
  if (distM > 0.1) return '1m以内';
  return '0.1m以内';
}

export const StakeoutRadarView: React.FC<StakeoutRadarViewProps> = ({
  target,
  stationName,
  stationX,
  stationY,
  guidance,
  currentPos,
  toleranceMm,
  orientMode,
  onChangeOrientMode,
  hasDistanceMeas = true,
  isSimulator,
  onMoveSimPrism,
  onMoveSimPrismNearTarget,
}) => {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [outerWidth, setOuterWidth] = useState<number>(360);
  const [size, setSize] = useState<{w: number; h: number}>({w: 360, h: 320});
  const [manualRangeM, setManualRangeM] = useState<number | null>(null);
  const [isDraggingSim, setIsDraggingSim] = useState(false);

  useEffect(() => {
    const el = outerRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.max(240, Math.round(el.clientWidth));
      setOuterWidth((prev) => (prev === w ? prev : w));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.max(200, Math.round(el.clientWidth));
      const h = Math.max(180, Math.round(el.clientHeight));
      setSize((prev) => (prev.w === w && prev.h === h ? prev : {w, h}));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isWide = outerWidth >= 560;
  const distM = guidance.radialError;
  const radialMm = Math.round(distM * 1000);
  const inTol = hasDistanceMeas && radialMm <= toleranceMm;
  const isBehindTarget = Math.abs(guidance.dHaRad) > Math.PI / 2;
  const idleLateralM = isBehindTarget
    ? guidance.targetHd * Math.abs(guidance.dHaRad)
    : Math.abs(guidance.leftRight);
  const effectiveAutoDistM = hasDistanceMeas ? distM : idleLateralM;
  const maxRangeM = manualRangeM ?? pickAutoRangeM(effectiveAutoDistM);
  const isFarChevronMode = hasDistanceMeas && distM > 5.0 && manualRangeM === null;
  const scaleLabel = getFieldPocketScaleLabel(effectiveAutoDistM, manualRangeM);

  // Determine screen UP world azimuth based on FIELD-POCKET orientation mode:
  // - mirror: user holding prism facing TS -> screen UP = toward TS (targetAzimuth + PI)
  // - instrument: from TS toward target -> screen UP = targetAzimuth
  const upAzRad =
    orientMode === 'instrument'
      ? guidance.targetAzimuthRad
      : normalizeRad(guidance.targetAzimuthRad + Math.PI);

  const ux = Math.cos(upAzRad);
  const uy = Math.sin(upAzRad);
  const rx = -Math.sin(upAzRad);
  const ry = Math.cos(upAzRad);

  // Move vector FROM current prism TO target
  const dN = target.x - currentPos.x;
  const dE = target.y - currentPos.y;
  const moveUpM = dN * ux + dE * uy; // > 0 => move ⬆ (screen up)
  const rawMoveRightM = dN * rx + dE * ry; // > 0 => move ➡ (screen right)
  const turnSign = orientMode === 'mirror' ? -guidance.dHaRad : guidance.dHaRad;
  const moveRightM =
    !hasDistanceMeas && isBehindTarget
      ? (turnSign >= 0 ? 1 : -1) * Math.max(0.001, idleLateralM)
      : rawMoveRightM;

  // Center the radar cleanly across the full available SVG canvas
  const cx = size.w / 2;
  const cy = size.h / 2;
  const radarRadiusPx = Math.max(64, Math.min(size.w / 2 - 24, size.h / 2 - 20));
  const pxPerMeter = radarRadiusPx / maxRangeM;

  // Target is centered at (cx, cy). Target -> Prism offset in screen coordinates:
  // When no distance measurement exists yet, keep dot on horizontal Left/Right axis (dy=0)
  const rawDxPx = -moveRightM * pxPerMeter;
  const rawDyPx = hasDistanceMeas ? moveUpM * pxPerMeter : 0;
  const rawPxDist = Math.hypot(rawDxPx, rawDyPx);
  const isClamped = rawPxDist > radarRadiusPx - 6;
  const clampedScale = isClamped ? (radarRadiusPx - 6) / rawPxDist : 1;
  const prismSx = cx + rawDxPx * clampedScale;
  const prismSy = cy + rawDyPx * clampedScale;

  // Compute screen angle (degrees, 0 = UP) for large green chevron pointing toward target
  const chevronDeg = (Math.atan2(moveRightM, moveUpM) * 180) / Math.PI;
  const arrowScale = Math.max(0.9, Math.min(1.85, Math.min(size.w, size.h) / 215));

  // North arrow angle in current view (0 = North UP)
  const northArrowDeg = (-upAzRad * 180) / Math.PI;

  // TS direction badge around outer circle (clamped inside viewBox)
  const azToTs = Math.atan2(stationY - target.y, stationX - target.x);
  const tsDirRight = Math.cos(azToTs) * rx + Math.sin(azToTs) * ry;
  const tsDirUp = Math.cos(azToTs) * ux + Math.sin(azToTs) * uy;
  const tsBadgeX = Math.max(28, Math.min(size.w - 28, cx + (radarRadiusPx + 14) * tsDirRight));
  const tsBadgeY = Math.max(14, Math.min(size.h - 14, cy - (radarRadiusPx + 14) * tsDirUp));

  const tolRadiusPx = Math.max(
    4,
    Math.min(radarRadiusPx * 0.65, (toleranceMm / 1000) * pxPerMeter)
  );

  // Prism -> Target vector arrowhead midpoint/near target
  const vecDx = cx - prismSx;
  const vecDy = cy - prismSy;
  const vecLen = Math.hypot(vecDx, vecDy);
  const vecAngleDeg = (Math.atan2(vecDy, vecDx) * 180) / Math.PI;
  const arrowTipX = vecLen > 18 ? cx - (vecDx / vecLen) * 9 : cx;
  const arrowTipY = vecLen > 18 ? cy - (vecDy / vecLen) * 9 : cy;

  const svgRectRef = useRef<DOMRect | null>(null);

  // Interactive simulator tap/drag on white radar
  const moveSimFromPointer = (clientX: number, clientY: number) => {
    if (!isSimulator || !svgRef.current) return;
    const rect = svgRectRef.current ?? svgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const sx = ((clientX - rect.left) / rect.width) * size.w;
    const sy = ((clientY - rect.top) / rect.height) * size.h;
    const effPpm = isFarChevronMode ? radarRadiusPx / 15 : pxPerMeter;
    const mRight = (sx - cx) / effPpm;
    const mUp = -(sy - cy) / effPpm;

    const worldX = target.x + mUp * ux + mRight * rx;
    const worldY = target.y + mUp * uy + mRight * ry;
    onMoveSimPrism(Number(worldX.toFixed(3)), Number(worldY.toFixed(3)), target.z);
  };

  const stepRange = (dir: -1 | 1) => {
    const cur = manualRangeM ?? pickAutoRangeM(effectiveAutoDistM);
    const idx = RANGE_STEPS_M.findIndex((s) => s >= cur);
    const baseIdx = idx === -1 ? RANGE_STEPS_M.length - 1 : idx;
    const nextIdx = Math.max(0, Math.min(RANGE_STEPS_M.length - 1, baseIdx + dir));
    setManualRangeM(RANGE_STEPS_M[nextIdx]);
  };

  const currentHdM = Math.hypot(currentPos.x - stationX, currentPos.y - stationY);
  const lrZero =
    hasDistanceMeas &&
    currentHdM > 0.01 &&
    !isBehindTarget &&
    Math.abs(moveRightM) * 1000 <= toleranceMm;
  const angleAligned =
    !isBehindTarget && Math.abs(guidance.dHaRad) <= (0.05 * Math.PI) / 180;
  const udZero = hasDistanceMeas && Math.abs(moveUpM) * 1000 <= toleranceMm;
  const idleAngleDiffText = formatDMS(Math.abs(guidance.dHaRad));

  const upLabelShort =
    orientMode === 'mirror'
      ? moveUpM >= 0
        ? '前(TS) ⬆'
        : '⬇ 後(離)'
      : moveUpM >= 0
      ? '奥へ ⬆'
      : '⬇ 手前';

  const upLabelFull =
    orientMode === 'mirror'
      ? moveUpM >= 0
        ? '前(TS側) ⬆'
        : '⬇ 後(離れる)'
      : moveUpM >= 0
      ? '奥へ ⬆'
      : '⬇ 手前へ';

  const farCenterY = Math.max(64, cy - Math.round(16 * arrowScale));
  const rangeCircleLabel =
    maxRangeM < 1 ? `${Math.round(maxRangeM * 100)}cm` : `${maxRangeM}m`;

  return (
    <div
      ref={outerRef}
      className="flex-1 min-h-0 flex flex-col bg-white text-slate-900"
    >
      {/* Top Compact Control Strip: Mirror/TS + Remaining + Scale + Zoom + Sim Move */}
      <div className="px-2 py-1 bg-[#F6F5F0] text-slate-900 border-b border-amber-200 flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1 min-w-0">
          <div
            role="group"
            aria-label="誘導視点切替"
            className="inline-flex rounded-xl bg-white border border-amber-300 p-0.5 shadow-2xs shrink-0"
          >
            {(
              [
                {id: 'mirror', label: 'ミラー側'},
                {id: 'instrument', label: 'TS側'},
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={orientMode === opt.id}
                onClick={() => onChangeOrientMode(opt.id)}
                className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-extrabold whitespace-nowrap transition-colors ${
                  orientMode === opt.id
                    ? 'bg-[#FACC15] text-slate-950 shadow-2xs'
                    : 'text-slate-600 hover:bg-amber-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <span
            className={`px-2 py-0.5 rounded-lg font-mono text-[11px] font-extrabold tabular-nums truncate ${
              !hasDistanceMeas
                ? 'bg-amber-100 text-[#92400E] border border-[#EAB308]'
                : inTol
                ? 'bg-emerald-600 text-white'
                : 'bg-[#FEF9C3] text-[#92400E] border border-[#EAB308]'
            }`}
          >
            {!hasDistanceMeas
              ? angleAligned
                ? '未測距 · 方向OK'
                : `未測距 · ${moveRightM >= 0 ? '右' : '左'}旋回 ${idleAngleDiffText}`
              : inTol
              ? `✓ OK (${radialMm}mm)`
              : `残 ${distM >= 1 ? `${distM.toFixed(2)}m` : `${radialMm}mm`}`}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isSimulator && onMoveSimPrismNearTarget && (
            <button
              type="button"
              onClick={onMoveSimPrismNearTarget}
              title="DEMOプリズムを目標点付近へ移動"
              className="min-h-[30px] px-2 rounded-lg bg-[#FEF9C3] hover:bg-[#FEF08A] border border-[#EAB308] text-slate-950 text-[10.5px] font-extrabold flex items-center gap-1 whitespace-nowrap"
            >
              <IconDemoMovePrism className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xs:inline sm:inline">付近へ</span>
            </button>
          )}
          {manualRangeM !== null && (
            <button
              type="button"
              onClick={() => setManualRangeM(null)}
              className="min-h-[30px] px-2 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-[10.5px] font-extrabold text-slate-950 whitespace-nowrap"
            >
              自動
            </button>
          )}
          <span className="hidden sm:inline px-1.5 py-0.5 rounded bg-white border border-amber-200 text-[10px] font-mono font-bold text-slate-700 whitespace-nowrap">
            {scaleLabel}
          </span>
          <button
            type="button"
            onClick={() => stepRange(-1)}
            aria-label="レーダー拡大"
            className="w-8 h-8 rounded-xl bg-white hover:bg-[#FEF9C3] border border-amber-300 text-slate-900 flex items-center justify-center shadow-2xs"
          >
            <IconZoomInColor className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => stepRange(1)}
            aria-label="レーダー縮小"
            className="w-8 h-8 rounded-xl bg-white hover:bg-[#FEF9C3] border border-amber-300 text-slate-900 flex items-center justify-center shadow-2xs"
          >
            <IconZoomOutColor className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Responsive Radar + Directional Guidance Area */}
      <div className={`flex-1 min-h-0 flex ${isWide ? 'flex-row' : 'flex-col'}`}>
        {/* High-Contrast Sunlight-Readable White Radar Canvas */}
        <div
          ref={wrapRef}
          className="relative flex-1 min-h-[180px] bg-white touch-none select-none overflow-hidden"
        >
          <svg
            ref={svgRef}
            viewBox={`0 0 ${size.w} ${size.h}`}
            preserveAspectRatio="none"
            style={{touchAction: 'none'}}
            className={`w-full h-full block touch-none ${isSimulator ? 'cursor-crosshair' : ''}`}
            onPointerDown={(e) => {
              if (!isSimulator) return;
              svgRectRef.current = e.currentTarget.getBoundingClientRect();
              try {
                (e.currentTarget as Element).setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              setIsDraggingSim(true);
              moveSimFromPointer(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (!isSimulator || !isDraggingSim) return;
              moveSimFromPointer(e.clientX, e.clientY);
            }}
            onPointerUp={() => {
              svgRectRef.current = null;
              setIsDraggingSim(false);
            }}
            onPointerCancel={() => {
              svgRectRef.current = null;
              setIsDraggingSim(false);
            }}
          >
            <rect x="0" y="0" width={size.w} height={size.h} fill="#FFFFFF" />

            {/* Top-left North Compass Indicator */}
            <g transform={`translate(22, 22) rotate(${northArrowDeg})`}>
              <circle r="13" fill="#F8FAFC" stroke="#94A3B8" strokeWidth="1.2" />
              <polygon points="0,-9 3.5,2 0,-0.5 -3.5,2" fill="#DC2626" />
              <text
                x="0"
                y="10"
                textAnchor="middle"
                fontSize="7.5"
                fontWeight="800"
                fill="#334155"
              >
                N
              </text>
            </g>

            {/* Top-right Range / Mode Badge inside SVG */}
            <g transform={`translate(${size.w - 10}, 10)`}>
              <rect
                x="-76"
                y="0"
                width="76"
                height="19"
                rx="5"
                fill="#F8FAFC"
                stroke="#CBD5E1"
                strokeWidth="1"
              />
              <text
                x="-38"
                y="13"
                textAnchor="middle"
                fontSize="10"
                fontWeight="800"
                fill="#334155"
                className="font-mono"
              >
                {!hasDistanceMeas
                  ? '未測距'
                  : isFarChevronMode
                  ? scaleLabel
                  : `外円 ${rangeCircleLabel}`}
              </text>
            </g>

            {isFarChevronMode ? (
              /* FIELD-POCKET "5m以上" Large Green Directional Chevron View */
              <g>
                <circle
                  cx={cx}
                  cy={farCenterY}
                  r={Math.round(58 * arrowScale)}
                  fill="#F0FDF4"
                  stroke="#BBF7D0"
                  strokeWidth="1.8"
                  strokeDasharray="5 4"
                />
                <g transform={`translate(${cx}, ${farCenterY}) rotate(${chevronDeg}) scale(${arrowScale})`}>
                  <polygon
                    points="0,-54 38,30 0,8 -38,30"
                    fill="#16A34A"
                    stroke="#14532D"
                    strokeWidth="2.4"
                    strokeLinejoin="round"
                  />
                </g>
                <text
                  x={cx}
                  y={farCenterY + Math.round(62 * arrowScale) + 18}
                  textAnchor="middle"
                  fontSize={isWide ? '28' : '24'}
                  fontWeight="900"
                  fill="#0F172A"
                  className="font-mono"
                >
                  {distM.toFixed(1)} m
                </text>
                <text
                  x={cx}
                  y={farCenterY + Math.round(62 * arrowScale) + 37}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="800"
                  fill="#15803D"
                >
                  緑矢印の方向へ直進 → 目標 {target.name}
                </text>
              </g>
            ) : (
              /* FIELD-POCKET Bullseye Circle Radar (5m以内 / 1m以内 / 0.1m以内) */
              <g>
                {/* Outer Black Ring + Inner Dashed Half-Ring */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={radarRadiusPx}
                  fill="#FFFFFF"
                  stroke="#0F172A"
                  strokeWidth="2"
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r={radarRadiusPx * 0.5}
                  fill="none"
                  stroke="#94A3B8"
                  strokeWidth="1.2"
                  strokeDasharray="4 4"
                />

                {/* Black Crosshair */}
                <line
                  x1={cx - radarRadiusPx}
                  y1={cy}
                  x2={cx + radarRadiusPx}
                  y2={cy}
                  stroke="#334155"
                  strokeWidth="1.2"
                />
                <line
                  x1={cx}
                  y1={cy - radarRadiusPx}
                  x2={cx}
                  y2={cy + radarRadiusPx}
                  stroke="#334155"
                  strokeWidth="1.2"
                />

                {/* Tolerance Bullseye Circle */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={tolRadiusPx}
                  fill={inTol ? 'rgba(22, 163, 74, 0.28)' : 'rgba(22, 163, 74, 0.14)'}
                  stroke="#16A34A"
                  strokeWidth={inTol ? '2.6' : '1.5'}
                />

                {/* TS Direction Tag */}
                <g transform={`translate(${tsBadgeX}, ${tsBadgeY})`}>
                  <rect
                    x="-22"
                    y="-9"
                    width="44"
                    height="17"
                    rx="4"
                    fill="#0F172A"
                  />
                  <text
                    x="0"
                    y="3"
                    textAnchor="middle"
                    fontSize="9"
                    fontWeight="800"
                    fill="#FACC15"
                  >
                    TS {stationName.slice(0, 4)}
                  </text>
                </g>

                {/* Target Point at Bullseye Center */}
                <circle
                  cx={cx}
                  cy={cy}
                  r="6"
                  fill={inTol ? '#16A34A' : '#FFFFFF'}
                  stroke="#0F172A"
                  strokeWidth="2.4"
                />
                <text
                  x={cx + 9}
                  y={cy - 9}
                  fontSize="12.5"
                  fontWeight="900"
                  fill="#0F172A"
                  paintOrder="stroke"
                  stroke="#FFFFFF"
                  strokeWidth="3.5"
                  className="font-mono"
                >
                  {target.name}
                </text>

                {/* Guide Vector Line + Arrowhead pointing toward Target */}
                {vecLen > 6 && (
                  <g>
                    <line
                      x1={prismSx}
                      y1={prismSy}
                      x2={cx}
                      y2={cy}
                      stroke={inTol ? '#16A34A' : '#DC2626'}
                      strokeWidth="2.2"
                      strokeDasharray="5 3"
                    />
                    {vecLen > 18 && (
                      <polygon
                        points="0,0 -11,-4.5 -11,4.5"
                        fill={inTol ? '#16A34A' : '#DC2626'}
                        transform={`translate(${arrowTipX}, ${arrowTipY}) rotate(${vecAngleDeg})`}
                      />
                    )}
                  </g>
                )}

                {/* Prism Red Dot (turns Green when inTol) */}
                <g transform={`translate(${prismSx}, ${prismSy})`}>
                  <circle
                    r="14"
                    fill={inTol ? '#16A34A' : '#DC2626'}
                    fillOpacity="0.18"
                    stroke={inTol ? '#16A34A' : '#DC2626'}
                    strokeWidth="2"
                  />
                  <circle
                    r="6.5"
                    fill={inTol ? '#16A34A' : '#DC2626'}
                    stroke="#FFFFFF"
                    strokeWidth="2"
                  />
                  <text
                    x={prismSx > size.w - 64 ? -12 : 11}
                    y={prismSy > size.h - 24 ? -10 : 15}
                    textAnchor={prismSx > size.w - 64 ? 'end' : 'start'}
                    fontSize="13.5"
                    fontWeight="900"
                    fill={inTol ? '#15803D' : '#DC2626'}
                    paintOrder="stroke"
                    stroke="#FFFFFF"
                    strokeWidth="4"
                    className="font-mono"
                  >
                    {hasDistanceMeas ? fmtDist(distM) : idleAngleDiffText}
                  </text>
                </g>
              </g>
            )}
          </svg>

          {isSimulator && (
            <div className="pointer-events-none absolute bottom-1.5 left-2 px-1.5 py-0.5 rounded bg-white/90 border border-amber-300 text-[10px] text-[#92400E] font-extrabold flex items-center gap-1 shadow-2xs">
              <IconDemoMovePrism className="w-3 h-3 shrink-0" />
              <span>タップ/ドラッグで移動</span>
            </div>
          )}
        </div>

        {/* Dedicated Directional Guidance Panel (Bottom 2-col on Portrait, Right Sidebar on Wide) */}
        {isWide ? (
          <div className="w-[204px] lg:w-[224px] shrink-0 bg-[#F6F5F0] border-l border-amber-200 p-2 flex flex-col justify-between gap-2">
            <div className="rounded-xl bg-white border border-amber-300 px-2.5 py-1.5 space-y-0.5">
              <div className="flex items-center justify-between text-[10.5px] font-bold text-slate-500">
                <span>目標 {target.name}</span>
                <span>{orientMode === 'mirror' ? 'ミラー視点' : 'TS視点'}</span>
              </div>
              <div
                className={`font-mono text-lg font-black tabular-nums leading-tight ${
                  !hasDistanceMeas
                    ? 'text-[#92400E]'
                    : inTol
                    ? 'text-emerald-600'
                    : 'text-slate-950'
                }`}
              >
                {hasDistanceMeas
                  ? `残 ${fmtDist(distM)} m`
                  : `未測距 · 角差 ${idleAngleDiffText}`}
              </div>
            </div>

            <div className="space-y-2.5 flex-1 flex flex-col justify-center">
              <div
                className={`rounded-xl px-2.5 py-3 text-center shadow-sm border ${
                  !hasDistanceMeas
                    ? angleAligned
                      ? 'bg-[#16A34A] border-emerald-700 text-white'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                    : lrZero
                    ? 'bg-[#16A34A] border-emerald-700 text-white'
                    : 'bg-[#DC2626] border-red-800 text-white'
                }`}
              >
                <div className="text-xs font-extrabold leading-none mb-1 opacity-95">
                  {!hasDistanceMeas
                    ? angleAligned
                      ? '✓ 方向OK (未測距)'
                      : moveRightM >= 0
                      ? '右へ ➡ (未測距)'
                      : '⬅ 左へ (未測距)'
                    : lrZero
                    ? '✓ 左右OK'
                    : moveRightM >= 0
                    ? '右へ ➡'
                    : '⬅ 左へ'}
                </div>
                <div className="font-mono text-2xl font-black tabular-nums leading-tight">
                  {`${fmtDist(Math.abs(moveRightM))} m`}
                </div>
                {!hasDistanceMeas && (
                  <div className="font-mono text-[10.5px] font-bold opacity-85 mt-0.5">
                    角差 {idleAngleDiffText}
                  </div>
                )}
              </div>

              <div
                className={`rounded-xl px-2.5 py-3 text-center shadow-sm border ${
                  !hasDistanceMeas
                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                    : udZero
                    ? 'bg-[#16A34A] border-emerald-700 text-white'
                    : 'bg-[#DC2626] border-red-800 text-white'
                }`}
              >
                <div className="text-xs font-extrabold leading-none mb-1 opacity-95">
                  {!hasDistanceMeas ? '前後 (未測距)' : udZero ? '✓ 前後OK' : upLabelFull}
                </div>
                <div className="font-mono text-2xl font-black tabular-nums leading-tight">
                  {hasDistanceMeas ? `${fmtDist(Math.abs(moveUpM))} m` : '---'}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-[#F6F5F0] border-t border-amber-200 px-1.5 py-1.5 grid grid-cols-2 gap-1.5 shrink-0">
            <div
              className={`rounded-xl px-2 py-1.5 text-center shadow-xs border ${
                !hasDistanceMeas
                  ? angleAligned
                    ? 'bg-[#16A34A] border-emerald-700 text-white'
                    : 'bg-amber-50 border-amber-300 text-amber-900'
                  : lrZero
                  ? 'bg-[#16A34A] border-emerald-700 text-white'
                  : 'bg-[#DC2626] border-red-800 text-white'
              }`}
            >
              <div className="text-[11px] font-extrabold leading-none mb-0.5 opacity-95 whitespace-nowrap">
                {!hasDistanceMeas
                  ? angleAligned
                    ? '✓ 方向OK (未測距)'
                    : moveRightM >= 0
                    ? '右へ ➡ (未測距)'
                    : '⬅ 左へ (未測距)'
                  : lrZero
                  ? '✓ 左右OK'
                  : moveRightM >= 0
                  ? '右へ ➡'
                  : '⬅ 左へ'}
              </div>
              <div className="font-mono text-[19px] font-black tabular-nums leading-tight">
                {`${fmtDist(Math.abs(moveRightM))} m`}
              </div>
              {!hasDistanceMeas && (
                <div className="font-mono text-[9.5px] font-bold opacity-80 leading-none mt-0.5">
                  角差 {idleAngleDiffText}
                </div>
              )}
            </div>

            <div
              className={`rounded-xl px-2 py-1.5 text-center shadow-xs border ${
                !hasDistanceMeas
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : udZero
                  ? 'bg-[#16A34A] border-emerald-700 text-white'
                  : 'bg-[#DC2626] border-red-800 text-white'
              }`}
            >
              <div className="text-[11px] font-extrabold leading-none mb-0.5 opacity-95 whitespace-nowrap">
                {!hasDistanceMeas ? '前後 未測距' : udZero ? '✓ 前後OK' : upLabelShort}
              </div>
              <div className="font-mono text-[19px] font-black tabular-nums leading-tight">
                {hasDistanceMeas ? `${fmtDist(Math.abs(moveUpM))} m` : '---'}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
