import React from 'react';
import type {OffsetSamplePoint, ThreePtOffsetResult} from '../utils/offsetMath';

interface TwoPtOffsetDiagramProps {
  p1: OffsetSamplePoint | null;
  p2: OffsetSamplePoint | null;
  originMode: 'from_p2' | 'from_p1';
  heightMode: '3d_line' | 'p2_z';
  distVal: number;
  sideVal: number;
  spanHd: number;
  spanSd: number;
  compact?: boolean;
}

/**
 * Shorten the end of a line segment so an arrowhead tip stops cleanly
 * outside the target point marker instead of hiding behind it.
 */
function trimLineEnd(x1: number, y1: number, x2: number, y2: number, pad: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len <= pad + 2) return null;
  const s = (len - pad) / len;
  return {x2: x1 + dx * s, y2: y1 + dy * s};
}

/**
 * Clean 2D top-down surveying plan OR 3D isometric tilted-line illustration
 * for 2-point offset with non-overlapping point names only (no distance text).
 */
export const TwoPtOffsetDiagram: React.FC<TwoPtOffsetDiagramProps> = ({
  p1,
  p2,
  originMode,
  heightMode,
  distVal,
  sideVal,
  compact = false,
}) => {
  const isFromP2 = originMode === 'from_p2';
  const is3D = heightMode === '3d_line';

  if (is3D) {
    // Downward 3D line: P1 (top) -> P2 (mid) -> G0 (ground plane)
    // Exact collinear steps: dx=+78, dy=+44, dg=+2 (heights: 84 -> 42 -> 0)
    const p1x = 68;
    const p1y = 30;
    const p1g = 114;
    const p2x = 146;
    const p2y = 74;
    const p2g = 116;
    const g0x = 224;
    const g0y = 118;
    const g0g = 118;

    const dirX = p2x - p1x;
    const dirY = p2y - p1y;
    const dirG = p2g - p1g;
    const originX = isFromP2 ? p2x : p1x;
    const originY = isFromP2 ? p2y : p1y;
    const originG = isFromP2 ? p2g : p1g;

    let extX = originX;
    let extY = originY;
    let extG = originG;
    if (distVal > 0) {
      // Extend straight down to the ground intersection G0
      extX = g0x;
      extY = g0y;
      extG = g0g;
    } else if (distVal < 0) {
      const backRatio = Math.max(-0.85, Math.min(-0.32, distVal * 0.32));
      extX = Math.max(36, Math.min(266, originX + dirX * backRatio));
      extY = Math.max(24, Math.min(118, originY + dirY * backRatio));
      extG = Math.max(106, Math.min(126, originG + dirG * backRatio));
    }

    const onGround = Math.abs(extY - extG) < 0.5;
    const sideAmt =
      sideVal === 0 ? 0 : Math.sign(sideVal) * Math.min(28, Math.max(16, Math.abs(sideVal) * 14));
    const calcX = Math.max(40, Math.min(282, extX + sideAmt * 0.85));
    const calcY = onGround
      ? Math.max(96, Math.min(138, extY + sideAmt * 0.36))
      : Math.max(24, Math.min(124, extY + sideAmt * 0.36));
    const calcG = onGround ? calcY : Math.max(96, Math.min(140, extG + sideAmt * 0.36));
    const calcOnGround = Math.abs(calcY - calcG) < 0.5;

    const hasExtLine = Math.hypot(extX - originX, extY - originY) > 4;
    const hasSideOffset = Math.hypot(calcX - extX, calcY - extY) > 3;
    const baseArrowEnd = trimLineEnd(p1x, p1y, p2x, p2y, 11.5);
    const extArrowEnd = hasExtLine
      ? trimLineEnd(originX, originY, extX, extY, hasSideOffset ? 5.5 : 11)
      : null;
    const sideArrowEnd = hasSideOffset ? trimLineEnd(extX, extY, calcX, calcY, 11) : null;

    // Keep 記録点 label clearly separated from P1/P2 and inside viewBox
    const calcNearP1 = Math.hypot(calcX - p1x, calcY - p1y) < 34;
    const calcNearP2 = Math.hypot(calcX - p2x, calcY - p2y) < 34;
    const calcLabelY = calcOnGround
      ? calcY > 122
        ? calcY - 13
        : Math.min(145, calcY + 21)
      : calcY > extY
      ? Math.min(145, calcY + 21)
      : Math.max(24, calcY - 14);
    const showCalcLabel = !(calcNearP1 && distVal === 0 && sideVal === 0) && !(calcNearP2 && distVal === 0 && sideVal === 0);

    return (
      <div className="rounded-xl border border-amber-300/90 bg-white overflow-hidden">
        <div className="px-2.5 py-1 bg-slate-900 text-white flex items-center justify-between gap-2 text-[10.5px]">
          <span className="font-extrabold tracking-wide whitespace-nowrap">
            3D 2点オフセット · {isFromP2 ? 'P2から延長' : 'P1から距離'}
          </span>
        </div>
        <svg
          viewBox="10 10 300 144"
          className={`w-full block bg-[#F8FAFC] ${
            compact ? 'h-[152px] sm:h-[180px]' : 'h-[178px] sm:h-[192px]'
          }`}
        >
          <defs>
            <linearGradient id="isoFloor2" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#E2E8F0" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#CBD5E1" stopOpacity="0.34" />
            </linearGradient>
            <marker id="arr3dBlue" markerWidth="10" markerHeight="10" refX="8.5" refY="5" orient="auto" markerUnits="userSpaceOnUse">
              <path d="M1,1 L9,5 L1,9 Z" fill="#0284C7" />
            </marker>
            <marker id="arr3dAmber" markerWidth="9" markerHeight="9" refX="7.8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
              <path d="M0.8,0.8 L8.2,4.5 L0.8,8.2 Z" fill="#D97706" />
            </marker>
            <marker id="arr3dRed" markerWidth="9" markerHeight="9" refX="7.8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
              <path d="M0.8,0.8 L8.2,4.5 L0.8,8.2 Z" fill="#DC2626" />
            </marker>
          </defs>

          {/* Isometric ground plane */}
          <polygon points="18,108 196,86 302,118 124,146" fill="url(#isoFloor2)" stroke="#CBD5E1" strokeWidth="1" />
          <line x1="71" y1="127" x2="249" y2="102" stroke="#CBD5E1" strokeWidth="0.8" strokeDasharray="3 3" />
          <line x1="77" y1="101" x2="183" y2="136" stroke="#CBD5E1" strokeWidth="0.8" strokeDasharray="3 3" />
          <line x1="137" y1="93" x2="243" y2="127" stroke="#CBD5E1" strokeWidth="0.8" strokeDasharray="3 3" />

          {/* Ground shadow projection line */}
          <line x1={p1x} y1={p1g} x2={extX} y2={extG} stroke="#94A3B8" strokeWidth="1.2" strokeDasharray="3 3" />

          {/* Plumb drop-lines from elevated points to ground */}
          <line x1={p1x} y1={p1y} x2={p1x} y2={p1g} stroke="#0284C7" strokeWidth="1.3" strokeDasharray="2.5 2.5" opacity="0.65" />
          <line x1={p2x} y1={p2y} x2={p2x} y2={p2g} stroke="#16A34A" strokeWidth="1.3" strokeDasharray="2.5 2.5" opacity="0.65" />
          {!calcOnGround && (
            <line x1={calcX} y1={calcY} x2={calcX} y2={calcG} stroke="#DC2626" strokeWidth="1.3" strokeDasharray="2.5 2.5" opacity="0.7" />
          )}
          <ellipse cx={p1x} cy={p1g} rx="4.2" ry="2" fill="#0284C7" opacity="0.3" />
          <ellipse cx={p2x} cy={p2g} rx="4.2" ry="2" fill="#16A34A" opacity="0.3" />
          <ellipse cx={calcX} cy={calcG} rx={calcOnGround ? 10 : 5} ry={calcOnGround ? 4 : 2.2} fill="#DC2626" opacity="0.26" />

          {/* Slope reference triangle (horizontal leg from P1 plumb line to P2) */}
          <line x1={p1x} y1={p2y} x2={p2x} y2={p2y} stroke="#94A3B8" strokeWidth="0.9" strokeDasharray="2 2" />
          <line x1={p1x} y1={p1y} x2={p1x} y2={p2y} stroke="#0F766E" strokeWidth="1.5" />

          {/* 3D baseline P1 (top) -> P2 (lower) */}
          {baseArrowEnd && (
            <line x1={p1x} y1={p1y} x2={baseArrowEnd.x2} y2={baseArrowEnd.y2} stroke="#0284C7" strokeWidth="3" markerEnd="url(#arr3dBlue)" />
          )}

          {/* 3D extension vector down to the ground plane */}
          {extArrowEnd && (
            <line
              x1={originX}
              y1={originY}
              x2={extArrowEnd.x2}
              y2={extArrowEnd.y2}
              stroke="#D97706"
              strokeWidth="2.5"
              strokeDasharray="5 3"
              markerEnd="url(#arr3dAmber)"
            />
          )}

          {/* Small corner dot when turning laterally */}
          {hasExtLine && hasSideOffset && (
            <circle cx={extX} cy={extY} r="3.2" fill="#D97706" stroke="#FFFFFF" strokeWidth="1.2" />
          )}

          {/* Lateral offset along the ground plane */}
          {sideArrowEnd && (
            <line
              x1={extX}
              y1={extY}
              x2={sideArrowEnd.x2}
              y2={sideArrowEnd.y2}
              stroke="#DC2626"
              strokeWidth="2.4"
              strokeDasharray="4 2.5"
              markerEnd="url(#arr3dRed)"
            />
          )}

          {/* P1 node (top) */}
          {!isFromP2 && <circle cx={p1x} cy={p1y} r="10.5" fill="#FACC15" opacity="0.32" />}
          <circle cx={p1x} cy={p1y} r={p1 ? 7 : 6.5} fill={p1 ? '#0284C7' : '#FFFFFF'} stroke={p1 ? '#FFFFFF' : '#64748B'} strokeWidth="2.2" />
          <text
            x={p1x - 14}
            y={p1y + 4}
            textAnchor="end"
            fontSize="11.5"
            fontWeight="900"
            fill="#0F172A"
            style={{paintOrder: 'stroke', stroke: '#F8FAFC', strokeWidth: 4}}
          >
            P1
          </text>

          {/* P2 node (mid slope) */}
          {isFromP2 && <circle cx={p2x} cy={p2y} r="10.5" fill="#FACC15" opacity="0.32" />}
          <circle cx={p2x} cy={p2y} r={p2 ? 7.2 : 6.5} fill={p2 ? '#16A34A' : '#FFFFFF'} stroke={p2 ? '#FFFFFF' : '#64748B'} strokeWidth="2.2" />
          <text
            x={isFromP2 && distVal === 0 && sideVal < 0 ? p2x - 14 : p2x + 14}
            y={isFromP2 && distVal === 0 && sideVal < 0 ? p2y + 10 : p2y - 8}
            textAnchor={isFromP2 && distVal === 0 && sideVal < 0 ? 'end' : 'start'}
            fontSize="11.5"
            fontWeight="900"
            fill="#0F172A"
            style={{paintOrder: 'stroke', stroke: '#F8FAFC', strokeWidth: 4}}
          >
            P2
          </text>

          {/* Target bullseye (grounded when distVal > 0) */}
          <circle cx={calcX} cy={calcY} r="7.2" fill="#DC2626" stroke="#FFFFFF" strokeWidth="2" />
          <circle cx={calcX} cy={calcY} r="2.2" fill="#FFFFFF" />
          {showCalcLabel && (
            <text
              x={Math.max(32, Math.min(286, calcX))}
              y={calcLabelY}
              textAnchor="middle"
              fontSize="11.5"
              fontWeight="900"
              fill="#991B1B"
              style={{paintOrder: 'stroke', stroke: '#F8FAFC', strokeWidth: 4}}
            >
              記録点
            </text>
          )}
        </svg>
      </div>
    );
  }

  // 2D Top-Down Plan Diagram (P2標高維持 / 水平面)
  const p1x = 84;
  const p1y = 72;
  const p2x = 186;
  const p2y = 72;
  const baseOriginX = isFromP2 ? p2x : p1x;
  const extPxRaw =
    distVal === 0 ? 0 : Math.sign(distVal) * Math.min(72, Math.max(26, Math.abs(distVal) * 24));
  const extX = Math.max(38, Math.min(274, baseOriginX + extPxRaw));
  const extY = p1y;
  const sidePxRaw =
    sideVal === 0 ? 0 : Math.sign(sideVal) * Math.min(38, Math.max(20, Math.abs(sideVal) * 20));
  const calcX = extX;
  const calcY = Math.max(30, Math.min(116, extY + sidePxRaw));

  const hasExtLine2 = Math.abs(extX - baseOriginX) > 2;
  const hasSideOffset2 = Math.abs(calcY - extY) > 2;
  const baseArrowEnd2 = trimLineEnd(p1x, p1y, p2x, p2y, 11.5);
  const extArrowEnd2 = hasExtLine2
    ? trimLineEnd(baseOriginX, p1y, extX, extY, hasSideOffset2 ? 5.5 : 11)
    : null;
  const sideArrowEnd2 = hasSideOffset2 ? trimLineEnd(extX, extY, calcX, calcY, 11) : null;

  const calcLabelY = calcY < extY ? Math.max(24, calcY - 13) : Math.min(134, calcY + 21);
  const showCalcLabel = !(distVal === 0 && sideVal === 0);

  return (
    <div className="rounded-xl border border-amber-300/90 bg-white overflow-hidden">
      <div className="px-2.5 py-1 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-[10.5px] text-amber-950">
        <span className="font-extrabold whitespace-nowrap">
          2D 2点オフセット · {isFromP2 ? 'P2から延長' : 'P1から距離'}
        </span>
      </div>
      <svg
        viewBox="8 10 304 134"
        className={`w-full block bg-[#FFFEF8] ${
          compact ? 'h-[146px] sm:h-[174px]' : 'h-[172px] sm:h-[186px]'
        }`}
      >
        <defs>
          <pattern id="planGrid2" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#E2E8F0" strokeWidth="0.6" />
          </pattern>
          <marker id="twoPtArrow" markerWidth="10" markerHeight="10" refX="8.5" refY="5" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M1,1 L9,5 L1,9 Z" fill="#0284C7" />
          </marker>
          <marker id="twoPtExtArrow" markerWidth="9" markerHeight="9" refX="7.8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M0.8,0.8 L8.2,4.5 L0.8,8.2 Z" fill="#D97706" />
          </marker>
          <marker id="twoPtSideArrow" markerWidth="9" markerHeight="9" refX="7.8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M0.8,0.8 L8.2,4.5 L0.8,8.2 Z" fill="#DC2626" />
          </marker>
        </defs>

        <rect x="8" y="10" width="304" height="134" fill="url(#planGrid2)" />
        <line x1="8" y1={p1y} x2="312" y2={p1y} stroke="#CBD5E1" strokeWidth="1" strokeDasharray="3 3" />

        {/* TS sightline rays */}
        <polygon points="26,110 34,126 18,126" fill="#FACC15" stroke="#1E293B" strokeWidth="1.4" />
        <text
          x="26"
          y="138"
          textAnchor="middle"
          fontSize="10.5"
          fontWeight="900"
          fill="#1E293B"
          style={{paintOrder: 'stroke', stroke: '#FFFEF8', strokeWidth: 3}}
        >
          TS
        </text>
        <line x1="28" y1="112" x2={p1x} y2={p1y} stroke="#94A3B8" strokeWidth="0.9" strokeDasharray="2 3" />
        <line x1="30" y1="113" x2={p2x} y2={p2y} stroke="#94A3B8" strokeWidth="0.9" strokeDasharray="2 3" />

        {/* Baseline P1 -> P2 (trimmed before P2 marker) */}
        {baseArrowEnd2 && (
          <line x1={p1x} y1={p1y} x2={baseArrowEnd2.x2} y2={baseArrowEnd2.y2} stroke="#0284C7" strokeWidth="3" markerEnd="url(#twoPtArrow)" />
        )}

        {/* Extension segment */}
        {extArrowEnd2 && (
          <line
            x1={baseOriginX}
            y1={p1y}
            x2={extArrowEnd2.x2}
            y2={extArrowEnd2.y2}
            stroke="#D97706"
            strokeWidth="2.5"
            strokeDasharray="5 3"
            markerEnd="url(#twoPtExtArrow)"
          />
        )}

        {/* Perpendicular offset */}
        {sideArrowEnd2 && (
          <>
            <path
              d={`M${extX - 7},${extY} L${extX - 7},${extY + (calcY > extY ? 7 : -7)} L${extX},${extY + (calcY > extY ? 7 : -7)}`}
              fill="none"
              stroke="#DC2626"
              strokeWidth="1.2"
            />
            {hasExtLine2 && (
              <circle cx={extX} cy={extY} r="3" fill="#D97706" stroke="#FFFFFF" strokeWidth="1.2" />
            )}
            <line
              x1={extX}
              y1={extY}
              x2={sideArrowEnd2.x2}
              y2={sideArrowEnd2.y2}
              stroke="#DC2626"
              strokeWidth="2.4"
              strokeDasharray="4 3"
              markerEnd="url(#twoPtSideArrow)"
            />
          </>
        )}

        {/* P1 & P2 markers */}
        {!isFromP2 && <circle cx={p1x} cy={p1y} r="10.5" fill="#FACC15" opacity="0.35" />}
        <circle cx={p1x} cy={p1y} r="7" fill={p1 ? '#0284C7' : '#FFFFFF'} stroke={p1 ? '#FFFFFF' : '#64748B'} strokeWidth="2.2" />
        <text
          x={p1x}
          y={!isFromP2 && sideVal < 0 ? p1y + 22 : p1y - 14}
          textAnchor="middle"
          fontSize="11.5"
          fontWeight="900"
          fill="#0F172A"
          style={{paintOrder: 'stroke', stroke: '#FFFEF8', strokeWidth: 4}}
        >
          P1
        </text>

        {isFromP2 && <circle cx={p2x} cy={p2y} r="10.5" fill="#FACC15" opacity="0.35" />}
        <circle cx={p2x} cy={p2y} r="7.2" fill={p2 ? '#16A34A' : '#FFFFFF'} stroke={p2 ? '#FFFFFF' : '#64748B'} strokeWidth="2.2" />
        <text
          x={p2x}
          y={isFromP2 && sideVal < 0 ? p2y + 22 : p2y - 14}
          textAnchor="middle"
          fontSize="11.5"
          fontWeight="900"
          fill="#0F172A"
          style={{paintOrder: 'stroke', stroke: '#FFFEF8', strokeWidth: 4}}
        >
          P2
        </text>

        {/* Target marker */}
        <circle cx={calcX} cy={calcY} r="7.2" fill="#DC2626" stroke="#FFFFFF" strokeWidth="2" />
        <circle cx={calcX} cy={calcY} r="2.2" fill="#FFFFFF" />
        {showCalcLabel && (
          <text
            x={Math.max(30, Math.min(288, calcX))}
            y={calcLabelY}
            textAnchor="middle"
            fontSize="11.5"
            fontWeight="900"
            fill="#991B1B"
            style={{paintOrder: 'stroke', stroke: '#FFFEF8', strokeWidth: 4}}
          >
            記録点
          </text>
        )}
      </svg>
    </div>
  );
};

interface ThreePtOffsetDiagramProps {
  p1: OffsetSamplePoint | null;
  p2: OffsetSamplePoint | null;
  p3: OffsetSamplePoint | null;
  originMode: 'from_p3' | 'from_p1';
  heightMode: '3d_line' | 'p3_z';
  distVal: number;
  sideVal: number;
  result: ThreePtOffsetResult | null;
  compact?: boolean;
}

/**
 * Clean 2D or 3D least-squares 3-point offset diagram showing fitted axis,
 * residual whiskers, and non-overlapping point names only (no distance text).
 */
export const ThreePtOffsetDiagram: React.FC<ThreePtOffsetDiagramProps> = ({
  p1,
  p2,
  p3,
  originMode,
  heightMode,
  distVal,
  sideVal,
  compact = false,
}) => {
  const isFromP3 = originMode === 'from_p3';
  const is3D = heightMode === '3d_line';

  if (is3D) {
    // Downward collinear 3D line: P1 (top) -> P2 -> P3 -> G0 (ground plane)
    // Exact step: dx=+52, dy=+29, dg=+2 (heights: 81 -> 54 -> 27 -> 0)
    const a1 = {x: 62, y: 31, g: 112};
    const a2 = {x: 114, y: 60, g: 114};
    const a3 = {x: 166, y: 89, g: 116};
    const g0 = {x: 218, y: 118, g: 118};

    const origin = isFromP3 ? a3 : a1;
    const stepX = a2.x - a1.x;
    const stepY = a2.y - a1.y;
    const stepG = a2.g - a1.g;

    let extX = origin.x;
    let extY = origin.y;
    let extG = origin.g;
    if (distVal > 0) {
      // Extend straight down along fitted axis onto the ground plane at G0
      extX = g0.x;
      extY = g0.y;
      extG = g0.g;
    } else if (distVal < 0) {
      const backRatio = Math.max(-0.9, Math.min(-0.32, distVal * 0.35));
      extX = Math.max(36, Math.min(266, origin.x + stepX * backRatio));
      extY = Math.max(24, Math.min(118, origin.y + stepY * backRatio));
      extG = Math.max(106, Math.min(126, origin.g + stepG * backRatio));
    }

    const onGround = Math.abs(extY - extG) < 0.5;
    const sideAmt =
      sideVal === 0 ? 0 : Math.sign(sideVal) * Math.min(28, Math.max(16, Math.abs(sideVal) * 14));
    const calcX = Math.max(36, Math.min(284, extX + sideAmt * 0.85));
    const calcY = onGround
      ? Math.max(96, Math.min(138, extY + sideAmt * 0.36))
      : Math.max(24, Math.min(124, extY + sideAmt * 0.36));
    const calcG = onGround ? calcY : Math.max(96, Math.min(140, extG + sideAmt * 0.36));
    const calcOnGround = Math.abs(calcY - calcG) < 0.5;

    const hasExtLine = Math.hypot(extX - origin.x, extY - origin.y) > 4;
    const hasSideOffset = Math.hypot(calcX - extX, calcY - extY) > 3;
    const extArrowEnd = hasExtLine
      ? trimLineEnd(origin.x, origin.y, extX, extY, hasSideOffset ? 5.5 : 11)
      : null;
    const sideArrowEnd = hasSideOffset ? trimLineEnd(extX, extY, calcX, calcY, 11) : null;

    const nodes = [
      {
        label: 'P1',
        ax: a1.x,
        ay: a1.y,
        g: a1.g,
        done: Boolean(p1),
        color: '#0284C7',
        origin: !isFromP3,
        lx: a1.x - 14,
        ly: a1.y + 4,
        anchor: 'end' as const,
      },
      {
        label: 'P2',
        ax: a2.x,
        ay: a2.y,
        g: a2.g,
        done: Boolean(p2),
        color: '#0D9488',
        origin: false,
        lx: a2.x + 12,
        ly: a2.y - 8,
        anchor: 'start' as const,
      },
      {
        label: 'P3',
        ax: a3.x,
        ay: a3.y,
        g: a3.g,
        done: Boolean(p3),
        color: '#16A34A',
        origin: isFromP3,
        lx: isFromP3 && distVal === 0 && sideVal < 0 ? a3.x - 13 : a3.x + 12,
        ly: isFromP3 && distVal === 0 && sideVal < 0 ? a3.y + 10 : a3.y - 8,
        anchor: (isFromP3 && distVal === 0 && sideVal < 0 ? 'end' : 'start') as 'end' | 'start',
      },
    ];

    const calcLabelY = calcOnGround
      ? calcY > 122
        ? calcY - 13
        : Math.min(146, calcY + 21)
      : calcY >= extY
      ? Math.min(146, calcY + 21)
      : Math.max(24, calcY - 14);
    const showCalcLabel = !(distVal === 0 && sideVal === 0);

    return (
      <div className="rounded-xl border border-amber-300/90 bg-white overflow-hidden">
        <div className="px-2.5 py-1 bg-slate-900 text-white flex items-center justify-between gap-2 text-[10.5px]">
          <span className="font-extrabold whitespace-nowrap">
            3D 3点近似直線 · {isFromP3 ? 'P3から延長' : 'P1から距離'}
          </span>
        </div>
        <svg
          viewBox="12 12 296 144"
          className={`w-full block bg-[#F8FAFC] ${
            compact ? 'h-[152px] sm:h-[180px]' : 'h-[178px] sm:h-[192px]'
          }`}
        >
          <defs>
            <linearGradient id="isoFloor3" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#E2E8F0" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#CBD5E1" stopOpacity="0.34" />
            </linearGradient>
            <marker id="arr3ptExt" markerWidth="9" markerHeight="9" refX="7.8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
              <path d="M0.8,0.8 L8.2,4.5 L0.8,8.2 Z" fill="#D97706" />
            </marker>
            <marker id="arr3ptRed" markerWidth="9" markerHeight="9" refX="7.8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
              <path d="M0.8,0.8 L8.2,4.5 L0.8,8.2 Z" fill="#DC2626" />
            </marker>
          </defs>

          {/* Ground plane */}
          <polygon points="18,108 196,86 302,118 124,146" fill="url(#isoFloor3)" stroke="#CBD5E1" strokeWidth="1" />
          <line x1="71" y1="127" x2="249" y2="102" stroke="#CBD5E1" strokeWidth="0.8" strokeDasharray="3 3" />
          <line x1="77" y1="101" x2="183" y2="136" stroke="#CBD5E1" strokeWidth="0.8" strokeDasharray="3 3" />
          <line x1="137" y1="93" x2="243" y2="127" stroke="#CBD5E1" strokeWidth="0.8" strokeDasharray="3 3" />

          {/* Ground shadow of best-fit axis */}
          <line x1={a1.x} y1={a1.g} x2={extX} y2={extG} stroke="#94A3B8" strokeWidth="1.2" strokeDasharray="3 3" />

          {/* Plumb drop-lines for elevated points */}
          {nodes.map((n) => (
            <React.Fragment key={n.label}>
              <line x1={n.ax} y1={n.ay} x2={n.ax} y2={n.g} stroke={n.color} strokeWidth="1.1" strokeDasharray="2 2.5" opacity="0.6" />
              <ellipse cx={n.ax} cy={n.g} rx="3.8" ry="1.8" fill={n.color} opacity="0.3" />
            </React.Fragment>
          ))}
          {!calcOnGround && (
            <line x1={calcX} y1={calcY} x2={calcX} y2={calcG} stroke="#DC2626" strokeWidth="1.2" strokeDasharray="2 2.5" opacity="0.65" />
          )}
          <ellipse cx={calcX} cy={calcG} rx={calcOnGround ? 10 : 5} ry={calcOnGround ? 4 : 2.2} fill="#DC2626" opacity="0.26" />

          {/* Best-fit 3D axis line passing exactly through P1 (top), P2, and P3 */}
          <line x1={a1.x - 13} y1={a1.y - 7.25} x2={a3.x + 13} y2={a3.y + 7.25} stroke="#0F766E" strokeWidth="3" strokeLinecap="round" opacity="0.92" />

          {/* 3D extension along fitted line down to the ground plane */}
          {extArrowEnd && (
            <line x1={origin.x} y1={origin.y} x2={extArrowEnd.x2} y2={extArrowEnd.y2} stroke="#D97706" strokeWidth="2.5" strokeDasharray="5 3" markerEnd="url(#arr3ptExt)" />
          )}

          {/* Corner dot when turning laterally */}
          {hasExtLine && hasSideOffset && (
            <circle cx={extX} cy={extY} r="3.2" fill="#D97706" stroke="#FFFFFF" strokeWidth="1.2" />
          )}

          {/* Lateral offset along ground plane */}
          {sideArrowEnd && (
            <line x1={extX} y1={extY} x2={sideArrowEnd.x2} y2={sideArrowEnd.y2} stroke="#DC2626" strokeWidth="2.4" strokeDasharray="4 2.5" markerEnd="url(#arr3ptRed)" />
          )}

          {/* P1, P2, P3 nodes — all centered directly on the fitted line */}
          {nodes.map((n) => (
            <React.Fragment key={`n-${n.label}`}>
              {n.origin && <circle cx={n.ax} cy={n.ay} r="10.5" fill="#FACC15" opacity="0.35" />}
              <circle cx={n.ax} cy={n.ay} r="6.5" fill={n.done ? n.color : '#FFFFFF'} stroke={n.done ? '#FFFFFF' : '#64748B'} strokeWidth="2" />
              <text
                x={n.lx}
                y={n.ly}
                textAnchor={n.anchor}
                fontSize="11.5"
                fontWeight="900"
                fill="#0F172A"
                style={{paintOrder: 'stroke', stroke: '#F8FAFC', strokeWidth: 4}}
              >
                {n.label}
              </text>
            </React.Fragment>
          ))}

          {/* Target marker (grounded when distVal > 0) */}
          <circle cx={calcX} cy={calcY} r="7.2" fill="#DC2626" stroke="#FFFFFF" strokeWidth="2" />
          <circle cx={calcX} cy={calcY} r="2.2" fill="#FFFFFF" />
          {showCalcLabel && (
            <text
              x={Math.max(32, Math.min(286, calcX))}
              y={calcLabelY}
              textAnchor="middle"
              fontSize="11.5"
              fontWeight="900"
              fill="#991B1B"
              style={{paintOrder: 'stroke', stroke: '#F8FAFC', strokeWidth: 4}}
            >
              記録点
            </text>
          )}
        </svg>
      </div>
    );
  }

  // 2D Top-Down 3-Point Line Fit Diagram — P1, P2, P3 all centered on axisY
  const axisY = 74;
  const x1 = 56;
  const x2 = 120;
  const x3 = 184;
  const baseOriginX = isFromP3 ? x3 : x1;
  const extPxRaw =
    distVal === 0 ? 0 : Math.sign(distVal) * Math.min(72, Math.max(26, Math.abs(distVal) * 24));
  const extX = Math.max(34, Math.min(276, baseOriginX + extPxRaw));
  const sidePxRaw =
    sideVal === 0 ? 0 : Math.sign(sideVal) * Math.min(38, Math.max(20, Math.abs(sideVal) * 20));
  const calcX = extX;
  const calcY = Math.max(30, Math.min(118, axisY + sidePxRaw));

  const hasExtLine2 = Math.abs(extX - baseOriginX) > 2;
  const hasSideOffset2 = Math.abs(calcY - axisY) > 2;
  const extArrowEnd2 = hasExtLine2
    ? trimLineEnd(baseOriginX, axisY, extX, axisY, hasSideOffset2 ? 5.5 : 11)
    : null;
  const sideArrowEnd2 = hasSideOffset2 ? trimLineEnd(extX, axisY, calcX, calcY, 11) : null;

  const nodes2d = [
    {label: 'P1', ax: x1, done: Boolean(p1), color: '#0284C7', origin: !isFromP3, labelDy: !isFromP3 && distVal === 0 && sideVal < 0 ? 21 : -13},
    {label: 'P2', ax: x2, done: Boolean(p2), color: '#0D9488', origin: false, labelDy: 21},
    {label: 'P3', ax: x3, done: Boolean(p3), color: '#16A34A', origin: isFromP3, labelDy: isFromP3 && distVal === 0 && sideVal < 0 ? 21 : -13},
  ];

  const calcLabelY = calcY < axisY ? Math.max(24, calcY - 13) : Math.min(136, calcY + 21);
  const showCalcLabel = !(distVal === 0 && sideVal === 0);

  return (
    <div className="rounded-xl border border-amber-300/90 bg-white overflow-hidden">
      <div className="px-2.5 py-1 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between gap-2 text-[10.5px]">
        <span className="font-extrabold text-emerald-950 whitespace-nowrap">
          2D 3点近似直線 · {isFromP3 ? 'P3から延長' : 'P1から距離'}
        </span>
      </div>
      <svg
        viewBox="8 10 304 134"
        className={`w-full block bg-[#FFFEF8] ${
          compact ? 'h-[146px] sm:h-[174px]' : 'h-[172px] sm:h-[186px]'
        }`}
      >
        <defs>
          <pattern id="planGrid3" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#E2E8F0" strokeWidth="0.6" />
          </pattern>
          <marker id="twoD3Ext" markerWidth="9" markerHeight="9" refX="7.8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M0.8,0.8 L8.2,4.5 L0.8,8.2 Z" fill="#D97706" />
          </marker>
          <marker id="twoD3Side" markerWidth="9" markerHeight="9" refX="7.8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M0.8,0.8 L8.2,4.5 L0.8,8.2 Z" fill="#DC2626" />
          </marker>
        </defs>

        <rect x="8" y="10" width="304" height="134" fill="url(#planGrid3)" />
        {/* Subtle band along fitted axis */}
        <rect x="34" y={axisY - 9} width="174" height="18" rx="4" fill="#10B981" opacity="0.08" />
        {/* Fitted axis */}
        <line x1="20" y1={axisY} x2="302" y2={axisY} stroke="#0F766E" strokeWidth="2.6" strokeDasharray="6 3" />

        {/* Extension vector */}
        {extArrowEnd2 && (
          <line x1={baseOriginX} y1={axisY} x2={extArrowEnd2.x2} y2={extArrowEnd2.y2} stroke="#D97706" strokeWidth="2.5" strokeDasharray="5 3" markerEnd="url(#twoD3Ext)" />
        )}

        {/* Perpendicular offset */}
        {sideArrowEnd2 && (
          <>
            <path d={`M${extX - 7},${axisY} L${extX - 7},${axisY + (calcY > axisY ? 7 : -7)} L${extX},${axisY + (calcY > axisY ? 7 : -7)}`} fill="none" stroke="#DC2626" strokeWidth="1.2" />
            {hasExtLine2 && (
              <circle cx={extX} cy={axisY} r="3" fill="#D97706" stroke="#FFFFFF" strokeWidth="1.2" />
            )}
            <line x1={extX} y1={axisY} x2={sideArrowEnd2.x2} y2={sideArrowEnd2.y2} stroke="#DC2626" strokeWidth="2.4" strokeDasharray="4 3" markerEnd="url(#twoD3Side)" />
          </>
        )}

        {/* Nodes — all centered directly on the straight axis */}
        {nodes2d.map((n) => (
          <React.Fragment key={`n2-${n.label}`}>
            {n.origin && <circle cx={n.ax} cy={axisY} r="10.5" fill="#FACC15" opacity="0.35" />}
            <circle cx={n.ax} cy={axisY} r="6.8" fill={n.done ? n.color : '#FFFFFF'} stroke={n.done ? '#FFFFFF' : '#64748B'} strokeWidth="2" />
            <text
              x={n.ax}
              y={axisY + n.labelDy}
              textAnchor="middle"
              fontSize="11.5"
              fontWeight="900"
              fill="#0F172A"
              style={{paintOrder: 'stroke', stroke: '#FFFEF8', strokeWidth: 4}}
            >
              {n.label}
            </text>
          </React.Fragment>
        ))}

        {/* Target marker */}
        <circle cx={calcX} cy={calcY} r="7.2" fill="#DC2626" stroke="#FFFFFF" strokeWidth="2" />
        <circle cx={calcX} cy={calcY} r="2.2" fill="#FFFFFF" />
        {showCalcLabel && (
          <text
            x={Math.max(30, Math.min(288, calcX))}
            y={calcLabelY}
            textAnchor="middle"
            fontSize="11.5"
            fontWeight="900"
            fill="#991B1B"
            style={{paintOrder: 'stroke', stroke: '#FFFEF8', strokeWidth: 4}}
          >
            記録点
          </text>
        )}
      </svg>
    </div>
  );
};

interface SingleOffsetDiagramProps {
  dir: 'out' | 'in' | 'left' | 'right';
  distVal: number;
  compact?: boolean;
}

/** 2D top-down sightline diagram for 1-point TS-relative offset (point names only). */
export const SingleOffsetDiagram: React.FC<SingleOffsetDiagramProps> = ({
  dir,
  distVal,
  compact = false,
}) => {
  const tsX = 48;
  const tsY = 64;
  const prX = 166;
  const prY = 64;
  const shift = distVal === 0 ? 40 : Math.min(64, Math.max(36, Math.abs(distVal) * 26));
  const tgt =
    dir === 'out'
      ? {x: Math.min(280, prX + shift), y: prY}
      : dir === 'in'
      ? {x: Math.max(98, prX - shift), y: prY}
      : dir === 'left'
      ? {x: prX, y: Math.max(26, prY - Math.min(38, shift * 0.72))}
      : {x: prX, y: Math.min(100, prY + Math.min(38, shift * 0.72))};

  const arrowEnd = trimLineEnd(prX, prY, tgt.x, tgt.y, 11);
  const prLabelY = dir === 'right' ? prY - 14 : prY + 23;
  const tgtLabelY =
    dir === 'left'
      ? Math.max(16, tgt.y - 12)
      : dir === 'right'
      ? Math.min(115, tgt.y + 19)
      : tgt.y - 13;

  return (
    <div className="rounded-xl border border-amber-200 bg-white overflow-hidden">
      <svg
        viewBox="12 4 296 116"
        className={`w-full block bg-[#FFFEF8] ${
          compact ? 'h-[138px] sm:h-[162px]' : 'h-[154px] sm:h-[170px]'
        }`}
      >
        <defs>
          <pattern id="planGrid1" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#E2E8F0" strokeWidth="0.6" />
          </pattern>
          <marker id="off1Arr" markerWidth="9" markerHeight="9" refX="7.8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M0.8,0.8 L8.2,4.5 L0.8,8.2 Z" fill="#DC2626" />
          </marker>
        </defs>
        <rect x="12" y="4" width="296" height="116" fill="url(#planGrid1)" />
        <line x1={tsX} y1={tsY} x2={prX} y2={prY} stroke="#0284C7" strokeWidth="2.4" strokeDasharray="5 3" />
        {arrowEnd && (
          <line x1={prX} y1={prY} x2={arrowEnd.x2} y2={arrowEnd.y2} stroke="#DC2626" strokeWidth="2.6" markerEnd="url(#off1Arr)" />
        )}

        <polygon points={`${tsX},${tsY - 9} ${tsX + 9},${tsY + 8} ${tsX - 9},${tsY + 8}`} fill="#FACC15" stroke="#1E293B" strokeWidth="1.6" />
        <text
          x={tsX}
          y={tsY + 24}
          textAnchor="middle"
          fontSize="11.2"
          fontWeight="900"
          fill="#0F172A"
          style={{paintOrder: 'stroke', stroke: '#FFFEF8', strokeWidth: 4}}
        >
          TS
        </text>

        <circle cx={prX} cy={prY} r="7" fill="#10B981" stroke="#FFFFFF" strokeWidth="2" />
        <text
          x={dir === 'left' || dir === 'right' ? prX - 15 : prX}
          y={dir === 'left' || dir === 'right' ? prY + 4 : prLabelY}
          textAnchor={dir === 'left' || dir === 'right' ? 'end' : 'middle'}
          fontSize="11"
          fontWeight="900"
          fill="#065F46"
          style={{paintOrder: 'stroke', stroke: '#FFFEF8', strokeWidth: 4}}
        >
          実測
        </text>

        <circle cx={tgt.x} cy={tgt.y} r="7.2" fill="#DC2626" stroke="#FFFFFF" strokeWidth="2" />
        <circle cx={tgt.x} cy={tgt.y} r="2.2" fill="#FFFFFF" />
        <text
          x={dir === 'left' || dir === 'right' ? tgt.x + 14 : Math.max(32, Math.min(286, tgt.x))}
          y={dir === 'left' || dir === 'right' ? tgt.y + 4 : tgtLabelY}
          textAnchor={dir === 'left' || dir === 'right' ? 'start' : 'middle'}
          fontSize="11.2"
          fontWeight="900"
          fill="#991B1B"
          style={{paintOrder: 'stroke', stroke: '#FFFEF8', strokeWidth: 4}}
        >
          記録点
        </text>
      </svg>
    </div>
  );
};

interface SplitObsDiagramProps {
  hasDir: boolean;
  hasDist: boolean;
  sd?: number;
  compact?: boolean;
}

/** 2D diagram illustrating separate direction + distance synthesis (point names only). */
export const SplitObsDiagram: React.FC<SplitObsDiagramProps> = ({
  hasDir,
  hasDist,
  compact = false,
}) => {
  const tsX = 48;
  const tsY = 96;
  const r = 136;
  const dirEnd = {x: tsX + r * Math.cos(-0.46), y: tsY + r * Math.sin(-0.46)};
  const distEnd = {x: tsX + r * Math.cos(-0.08), y: tsY + r * Math.sin(-0.08)};

  return (
    <div className="rounded-xl border border-amber-200 bg-white overflow-hidden">
      <svg
        viewBox="16 8 288 114"
        className={`w-full block bg-[#FFFEF8] ${
          compact ? 'h-[136px] sm:h-[160px]' : 'h-[152px] sm:h-[168px]'
        }`}
      >
        <defs>
          <pattern id="planGridSp" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#E2E8F0" strokeWidth="0.6" />
          </pattern>
        </defs>
        <rect x="16" y="8" width="288" height="114" fill="url(#planGridSp)" />
        {/* Constant-SD arc */}
        <path
          d={`M ${distEnd.x} ${distEnd.y} A ${r} ${r} 0 0 0 ${dirEnd.x} ${dirEnd.y}`}
          fill="none"
          stroke={hasDist ? '#10B981' : '#94A3B8'}
          strokeWidth="2"
          strokeDasharray="4 3"
        />
        {/* Direction ray */}
        <line
          x1={tsX}
          y1={tsY}
          x2={dirEnd.x}
          y2={dirEnd.y}
          stroke={hasDir ? '#D97706' : '#94A3B8'}
          strokeWidth={hasDir ? '3' : '2'}
        />
        {/* Distance ray */}
        <line
          x1={tsX}
          y1={tsY}
          x2={distEnd.x}
          y2={distEnd.y}
          stroke={hasDist ? '#10B981' : '#94A3B8'}
          strokeWidth={hasDist ? '3' : '2'}
          strokeDasharray="6 3"
        />
        {/* Angle arc */}
        <path
          d={`M ${tsX + 42} ${tsY} A 42 42 0 0 0 ${tsX + 42 * Math.cos(-0.46)} ${tsY + 42 * Math.sin(-0.46)}`}
          fill="none"
          stroke={hasDir ? '#D97706' : '#CBD5E1'}
          strokeWidth="2.4"
        />

        <polygon points={`${tsX},${tsY - 9} ${tsX + 9},${tsY + 8} ${tsX - 9},${tsY + 8}`} fill="#FACC15" stroke="#1E293B" strokeWidth="1.6" />
        <text
          x={tsX}
          y={tsY + 20}
          textAnchor="middle"
          fontSize="10.8"
          fontWeight="900"
          fill="#0F172A"
          style={{paintOrder: 'stroke', stroke: '#FFFEF8', strokeWidth: 3.5}}
        >
          TS
        </text>

        <circle cx={distEnd.x} cy={distEnd.y} r="6.5" fill={hasDist ? '#10B981' : '#FFFFFF'} stroke={hasDist ? '#FFFFFF' : '#64748B'} strokeWidth="2" />
        <text
          x={distEnd.x + 12}
          y={distEnd.y + 4}
          fontSize="11.2"
          fontWeight="900"
          fill={hasDist ? '#065F46' : '#475569'}
          style={{paintOrder: 'stroke', stroke: '#FFFEF8', strokeWidth: 4}}
        >
          距離点
        </text>

        <circle cx={dirEnd.x} cy={dirEnd.y} r="7.5" fill={hasDir && hasDist ? '#DC2626' : '#FFFFFF'} stroke={hasDir && hasDist ? '#FFFFFF' : '#DC2626'} strokeWidth="2" />
        {hasDir && hasDist && <circle cx={dirEnd.x} cy={dirEnd.y} r="2.4" fill="#FFFFFF" />}
        <text
          x={dirEnd.x + 12}
          y={dirEnd.y + 4}
          fontSize="11.2"
          fontWeight="900"
          fill="#991B1B"
          style={{paintOrder: 'stroke', stroke: '#FFFEF8', strokeWidth: 4}}
        >
          合成点
        </text>
      </svg>
    </div>
  );
};

interface PoleOffsetDiagramProps {
  vertVal: number;
  horizVal: number;
  compact?: boolean;
}

/** 2D elevation / cross-section diagram for vertical & horizontal pole offsets (point names only). */
export const PoleOffsetDiagram: React.FC<PoleOffsetDiagramProps> = ({
  vertVal,
  horizVal,
  compact = false,
}) => {
  const px = 152;
  const py = 60;
  const dx = horizVal === 0 ? 0 : Math.sign(horizVal) * Math.min(64, Math.max(28, Math.abs(horizVal) * 28));
  const dy = vertVal === 0 ? 0 : -Math.sign(vertVal) * Math.min(34, Math.max(20, Math.abs(vertVal) * 22));
  const tx = px + dx;
  const ty = py + dy;
  const labelY = ty < py ? Math.max(16, ty - 11) : Math.min(91, ty + 19);
  const horizArrowEnd = dx !== 0 && dy === 0 ? trimLineEnd(px, py, tx, py, 10) : null;
  const vertArrowEnd = dy !== 0 ? trimLineEnd(tx, py, tx, ty, 10) : null;

  return (
    <div className="rounded-xl border border-amber-200 bg-white overflow-hidden">
      <svg
        viewBox="14 4 292 104"
        className={`w-full block bg-[#F8FAFC] ${
          compact ? 'h-[132px] sm:h-[156px]' : 'h-[146px] sm:h-[162px]'
        }`}
      >
        <defs>
          <marker id="poleArrAmber" markerWidth="9" markerHeight="9" refX="7.8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M0.8,0.8 L8.2,4.5 L0.8,8.2 Z" fill="#D97706" />
          </marker>
          <marker id="poleArr" markerWidth="9" markerHeight="9" refX="7.8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M0.8,0.8 L8.2,4.5 L0.8,8.2 Z" fill="#DC2626" />
          </marker>
        </defs>
        <line x1="20" y1="96" x2="300" y2="96" stroke="#94A3B8" strokeWidth="2" />
        <line x1={px} y1="96" x2={px} y2={py} stroke="#334155" strokeWidth="3" strokeLinecap="round" />
        <polygon points={`${px},${py - 9} ${px + 8},${py + 5} ${px - 8},${py + 5}`} fill="#FACC15" stroke="#1E293B" strokeWidth="1.5" />
        <text
          x={dx < 0 ? px + 14 : px - 14}
          y={py + 4}
          textAnchor={dx < 0 ? 'start' : 'end'}
          fontSize="10.8"
          fontWeight="900"
          fill="#0F172A"
          style={{paintOrder: 'stroke', stroke: '#F8FAFC', strokeWidth: 4}}
        >
          プリズム
        </text>
        {dx !== 0 && dy === 0 && horizArrowEnd && (
          <line x1={px} y1={py} x2={horizArrowEnd.x2} y2={horizArrowEnd.y2} stroke="#D97706" strokeWidth="2.4" strokeDasharray="4 2.5" markerEnd="url(#poleArrAmber)" />
        )}
        {dx !== 0 && dy !== 0 && (
          <>
            <line x1={px} y1={py} x2={tx} y2={py} stroke="#D97706" strokeWidth="2.2" strokeDasharray="4 2.5" />
            <circle cx={tx} cy={py} r="2.8" fill="#D97706" stroke="#FFFFFF" strokeWidth="1.1" />
          </>
        )}
        {vertArrowEnd && (
          <line x1={tx} y1={py} x2={vertArrowEnd.x2} y2={vertArrowEnd.y2} stroke="#DC2626" strokeWidth="2.4" markerEnd="url(#poleArr)" />
        )}
        {(dx !== 0 || dy !== 0) && (
          <>
            <circle cx={tx} cy={ty} r="6.5" fill="#DC2626" stroke="#FFFFFF" strokeWidth="2" />
            <circle cx={tx} cy={ty} r="2" fill="#FFFFFF" />
            <text
              x={Math.max(32, Math.min(286, tx))}
              y={labelY}
              textAnchor="middle"
              fontSize="11"
              fontWeight="900"
              fill="#991B1B"
              style={{paintOrder: 'stroke', stroke: '#F8FAFC', strokeWidth: 4}}
            >
              記録点
            </text>
          </>
        )}
      </svg>
    </div>
  );
};
