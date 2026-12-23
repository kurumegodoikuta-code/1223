export interface CadLabelCandidateInput {
  id: string;
  kind: 'point' | 'structure' | 'gis';
  text: string;
  badgeText?: string;
  sx: number;
  sy: number;
  markerRadius: number;
  priority: number;
  alwaysShow?: boolean;
  fontSize: number;
  fontWeight: number;
  fill: string;
  badgeFill?: string;
  badgeBg?: string;
  meta?: unknown;
}

export interface CadObstacleRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  softPenalty?: number;
}

export interface CadObstacleSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  halfWidth?: number;
}

export interface CadPlacedLabel {
  id: string;
  kind: 'point' | 'structure' | 'gis';
  text: string;
  badgeText?: string;
  anchorSx: number;
  anchorSy: number;
  labelX: number;
  labelY: number;
  textAnchor: 'start' | 'middle' | 'end';
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  fontSize: number;
  fontWeight: number;
  fill: string;
  badgeFill?: string;
  badgeBg?: string;
  hasLeader: boolean;
  leaderFromX: number;
  leaderFromY: number;
  leaderToX: number;
  leaderToY: number;
  meta?: unknown;
}

export interface CadLabelLayoutResult {
  placed: CadPlacedLabel[];
  hiddenCount: number;
}

/**
 * Estimates pixel width of mixed Japanese / ASCII label strings.
 */
export function estimateCadTextWidth(text: string, fontSize: number): number {
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x3000 && code <= 0x9fff) ||
      (code >= 0xff00 && code <= 0xffef) ||
      (code >= 0x20000 && code <= 0x2fa1f)
    ) {
      w += fontSize * 0.98;
    } else if (code >= 0x30 && code <= 0x39) {
      w += fontSize * 0.62;
    } else if (code === 0x2e || code === 0x2d || code === 0x5f || code === 0x20) {
      w += fontSize * 0.36;
    } else {
      w += fontSize * 0.65;
    }
  }
  return w;
}

interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function overlapArea(a: Box, b: Box): number {
  const ix = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  if (ix <= 0) return 0;
  const iy = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  if (iy <= 0) return 0;
  return ix * iy;
}

function distPointToBox(px: number, py: number, box: Box): number {
  const dx = px < box.x1 ? box.x1 - px : px > box.x2 ? px - box.x2 : 0;
  const dy = py < box.y1 ? box.y1 - py : py > box.y2 ? py - box.y2 : 0;
  return Math.hypot(dx, dy);
}

function distPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const sdx = bx - ax;
  const sdy = by - ay;
  const lenSq = sdx * sdx + sdy * sdy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * sdx + (py - ay) * sdy) / lenSq));
  return Math.hypot(px - (ax + sdx * t), py - (ay + sdy * t));
}

function segmentIntersectsBox(seg: CadObstacleSegment, box: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const checks: Array<[number, number]> = [
    [-dx, seg.x1 - box.x1],
    [dx, box.x2 - seg.x1],
    [-dy, seg.y1 - box.y1],
    [dy, box.y2 - seg.y1],
  ];
  for (let i = 0; i < 4; i++) {
    const p = checks[i][0];
    const q = checks[i][1];
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

function distSegmentToBox(seg: CadObstacleSegment, box: Box): number {
  if (segmentIntersectsBox(seg, box)) return 0;
  let minD = distPointToBox(seg.x1, seg.y1, box);
  const d2 = distPointToBox(seg.x2, seg.y2, box);
  if (d2 < minD) minD = d2;
  const c1 = distPointToSegment(box.x1, box.y1, seg.x1, seg.y1, seg.x2, seg.y2);
  if (c1 < minD) minD = c1;
  const c2 = distPointToSegment(box.x2, box.y1, seg.x1, seg.y1, seg.x2, seg.y2);
  if (c2 < minD) minD = c2;
  const c3 = distPointToSegment(box.x1, box.y2, seg.x1, seg.y1, seg.x2, seg.y2);
  if (c3 < minD) minD = c3;
  const c4 = distPointToSegment(box.x2, box.y2, seg.x1, seg.y1, seg.x2, seg.y2);
  if (c4 < minD) minD = c4;
  return minD;
}

function clampLeaderAnchorOnBox(
  sx: number,
  sy: number,
  box: Box
): {x: number; y: number} {
  const cx = Math.max(box.x1, Math.min(box.x2, sx));
  const cy = Math.max(box.y1, Math.min(box.y2, sy));
  return {x: cx, y: cy};
}

export function computeCadLabelLayout(params: {
  items: CadLabelCandidateInput[];
  viewWidth: number;
  viewHeight: number;
  markerObstacles: CadObstacleRect[];
  lineObstacles?: CadObstacleSegment[];
  extraObstacles?: CadObstacleRect[];
  avoidOverlap?: boolean;
}): CadLabelLayoutResult {
  const {
    items,
    viewWidth,
    viewHeight,
    markerObstacles,
    lineObstacles = [],
    extraObstacles = [],
    avoidOverlap = true,
  } = params;

  if (items.length === 0) {
    return {placed: [], hiddenCount: 0};
  }

  // Fallback legacy/all-labels mode when user turns overlap avoidance off
  if (!avoidOverlap) {
    const placed: CadPlacedLabel[] = items.map((item) => {
      const badgeW = item.badgeText
        ? estimateCadTextWidth(item.badgeText, Math.max(10.5, item.fontSize - 2.5)) + 10
        : 0;
      const textW = estimateCadTextWidth(item.text, item.fontSize);
      const boxW = Math.max(badgeW + (badgeW > 0 ? 5 : 0) + textW, 18) + 4;
      const boxH = item.fontSize + 4;
      const lx = item.sx + item.markerRadius + 5;
      const ly = item.sy + item.fontSize * 0.35;
      return {
        id: item.id,
        kind: item.kind,
        text: item.text,
        badgeText: item.badgeText,
        anchorSx: item.sx,
        anchorSy: item.sy,
        labelX: lx,
        labelY: ly,
        textAnchor: 'start',
        boxX: lx,
        boxY: item.sy - boxH / 2,
        boxW,
        boxH,
        fontSize: item.fontSize,
        fontWeight: item.fontWeight,
        fill: item.fill,
        badgeFill: item.badgeFill,
        badgeBg: item.badgeBg,
        hasLeader: false,
        leaderFromX: item.sx,
        leaderFromY: item.sy,
        leaderToX: lx,
        leaderToY: item.sy,
        meta: item.meta,
      };
    });
    return {placed, hiddenCount: 0};
  }

  // Sort higher priority first; stable tie-breaker near viewport center
  const midX = viewWidth / 2;
  const midY = viewHeight / 2;
  const sorted = [...items].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const da = Math.hypot(a.sx - midX, a.sy - midY);
    const db = Math.hypot(b.sx - midX, b.sy - midY);
    return da - db;
  });

  const maxItemsToPlace = 240;
  const evalItems =
    sorted.length > maxItemsToPlace ? sorted.slice(0, maxItemsToPlace) : sorted;
  const placedBoxes: Box[] = [];
  const placed: CadPlacedLabel[] = [];
  let hiddenCount = Math.max(0, sorted.length - evalItems.length);

  // Spatial hash grids (64px cells) to avoid O(items * candidates * obstacles) scans on large imports
  const CELL_SIZE = 64;
  const toCell = (v: number) => Math.floor(v / CELL_SIZE);
  const cellKey = (cx: number, cy: number) => (cx + 4096) * 8192 + (cy + 4096);

  const markerGrid = new Map<number, number[]>();
  for (let i = 0; i < markerObstacles.length; i++) {
    const m = markerObstacles[i];
    const minCx = toCell(m.x1);
    const maxCx = toCell(m.x2);
    const minCy = toCell(m.y1);
    const maxCy = toCell(m.y2);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const k = cellKey(cx, cy);
        let bucket = markerGrid.get(k);
        if (!bucket) {
          bucket = [];
          markerGrid.set(k, bucket);
        }
        bucket.push(i);
      }
    }
  }
  const markerStamp = new Int32Array(markerObstacles.length);
  let markerStampSeq = 0;

  const lineGrid = new Map<number, number[]>();
  for (let i = 0; i < lineObstacles.length; i++) {
    const seg = lineObstacles[i];
    const clearMargin = (seg.halfWidth ?? 1.5) + 3.5;
    const minSx = (seg.x1 < seg.x2 ? seg.x1 : seg.x2) - clearMargin;
    const maxSx = (seg.x1 > seg.x2 ? seg.x1 : seg.x2) + clearMargin;
    const minSy = (seg.y1 < seg.y2 ? seg.y1 : seg.y2) - clearMargin;
    const maxSy = (seg.y1 > seg.y2 ? seg.y1 : seg.y2) + clearMargin;
    const minCx = toCell(minSx);
    const maxCx = toCell(maxSx);
    const minCy = toCell(minSy);
    const maxCy = toCell(maxSy);
    // Avoid flooding the grid for giant diagonal segments spanning the whole viewport
    if ((maxCx - minCx + 1) * (maxCy - minCy + 1) > 64) {
      continue;
    }
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const k = cellKey(cx, cy);
        let bucket = lineGrid.get(k);
        if (!bucket) {
          bucket = [];
          lineGrid.set(k, bucket);
        }
        bucket.push(i);
      }
    }
  }
  const lineStamp = new Int32Array(lineObstacles.length);
  let lineStampSeq = 0;
  const largeLineIndices: number[] = [];
  for (let i = 0; i < lineObstacles.length; i++) {
    const seg = lineObstacles[i];
    const clearMargin = (seg.halfWidth ?? 1.5) + 3.5;
    const minSx = (seg.x1 < seg.x2 ? seg.x1 : seg.x2) - clearMargin;
    const maxSx = (seg.x1 > seg.x2 ? seg.x1 : seg.x2) + clearMargin;
    const minSy = (seg.y1 < seg.y2 ? seg.y1 : seg.y2) - clearMargin;
    const maxSy = (seg.y1 > seg.y2 ? seg.y1 : seg.y2) + clearMargin;
    if ((toCell(maxSx) - toCell(minSx) + 1) * (toCell(maxSy) - toCell(minSy) + 1) > 64) {
      largeLineIndices.push(i);
    }
  }

  const padX = 2;
  const padY = 1.5;
  const safeTop = 4;
  const safeBottom = Math.max(32, viewHeight - 26);
  const safeLeft = 4;
  const safeRight = Math.max(40, viewWidth - 4);

  // 12 radial directions so labels cleanly slip between radiating lines & nearby points
  const directions: Array<{
    ux: number;
    uy: number;
    anchor: 'start' | 'middle' | 'end';
    vBias: 'middle' | 'top' | 'bottom';
  }> = [
    {ux: 1, uy: 0, anchor: 'start', vBias: 'middle'},
    {ux: 0.78, uy: -0.78, anchor: 'start', vBias: 'top'},
    {ux: 0.78, uy: 0.78, anchor: 'start', vBias: 'bottom'},
    {ux: 0, uy: -1, anchor: 'middle', vBias: 'top'},
    {ux: 0, uy: 1, anchor: 'middle', vBias: 'bottom'},
    {ux: -1, uy: 0, anchor: 'end', vBias: 'middle'},
    {ux: -0.78, uy: -0.78, anchor: 'end', vBias: 'top'},
    {ux: -0.78, uy: 0.78, anchor: 'end', vBias: 'bottom'},
    {ux: 0.87, uy: -0.5, anchor: 'start', vBias: 'top'},
    {ux: 0.87, uy: 0.5, anchor: 'start', vBias: 'bottom'},
    {ux: -0.87, uy: -0.5, anchor: 'end', vBias: 'top'},
    {ux: -0.87, uy: 0.5, anchor: 'end', vBias: 'bottom'},
  ];

  for (const item of evalItems) {
    const badgeFontSize = Math.max(10.5, item.fontSize - 2.5);
    const badgeW = item.badgeText ? estimateCadTextWidth(item.badgeText, badgeFontSize) + 10 : 0;
    const textW = estimateCadTextWidth(item.text, item.fontSize);
    const contentW = badgeW > 0 ? badgeW + (textW > 0 ? 5 + textW : 0) : textW;
    const boxW = Math.max(16, contentW) + padX * 2;
    const boxH = item.fontSize + padY * 2 + 1;

    const r1 = item.markerRadius + 4.5;
    const r2 = item.markerRadius + 12;
    const r3 = item.markerRadius + 20;
    const r4 = item.markerRadius + 28;
    const rings = item.alwaysShow
      ? [
          {dist: r1, isLeader: false, ringPenalty: 0},
          {dist: r2, isLeader: false, ringPenalty: 70},
          {dist: r3, isLeader: false, ringPenalty: 150},
          {dist: r4, isLeader: false, ringPenalty: 250},
        ]
      : [
          {dist: r1, isLeader: false, ringPenalty: 0},
          {dist: r2, isLeader: false, ringPenalty: 80},
          {dist: r3, isLeader: false, ringPenalty: 170},
        ];

    let bestCandidate: {
      box: Box;
      labelX: number;
      labelY: number;
      anchor: 'start' | 'middle' | 'end';
      hasLeader: boolean;
      score: number;
      labelOverlap: number;
      markerPenalty: number;
      linePenalty: number;
    } | null = null;

    for (let ringIdx = 0; ringIdx < rings.length; ringIdx++) {
      const ring = rings[ringIdx];
      for (let dirIdx = 0; dirIdx < directions.length; dirIdx++) {
        const dir = directions[dirIdx];
        const px = item.sx + dir.ux * ring.dist;
        const py = item.sy + dir.uy * ring.dist;

        let boxX: number;
        if (dir.anchor === 'start') {
          boxX = px;
        } else if (dir.anchor === 'end') {
          boxX = px - boxW;
        } else {
          boxX = px - boxW / 2;
        }

        let boxY: number;
        if (dir.vBias === 'top') {
          boxY = py - boxH;
        } else if (dir.vBias === 'bottom') {
          boxY = py;
        } else {
          boxY = py - boxH / 2;
        }

        const box: Box = {
          x1: boxX,
          y1: boxY,
          x2: boxX + boxW,
          y2: boxY + boxH,
        };

        // Bounds check against viewport edges
        const outOfBounds =
          box.x1 < safeLeft ||
          box.x2 > safeRight ||
          box.y1 < safeTop ||
          box.y2 > safeBottom;

        if (outOfBounds && !item.alwaysShow) {
          continue;
        }

        // Check overlap against already placed labels
        let labelOverlap = 0;
        for (let i = 0; i < placedBoxes.length; i++) {
          const area = overlapArea(box, placedBoxes[i]);
          if (area > 0) {
            labelOverlap += area;
            if (!item.alwaysShow) break;
          }
        }

        if (labelOverlap > 0 && !item.alwaysShow) {
          continue;
        }

        // Check overlap against point/structure markers via spatial grid
        let markerPenalty = 0;
        const bMinCx = toCell(box.x1);
        const bMaxCx = toCell(box.x2);
        const bMinCy = toCell(box.y1);
        const bMaxCy = toCell(box.y2);
        markerStampSeq++;
        for (let cx = bMinCx; cx <= bMaxCx; cx++) {
          for (let cy = bMinCy; cy <= bMaxCy; cy++) {
            const bucket = markerGrid.get(cellKey(cx, cy));
            if (!bucket) continue;
            for (let bi = 0; bi < bucket.length; bi++) {
              const i = bucket[bi];
              if (markerStamp[i] === markerStampSeq) continue;
              markerStamp[i] = markerStampSeq;
              const area = overlapArea(box, markerObstacles[i]);
              if (area > 0) {
                markerPenalty += area * 220 + 900;
              }
            }
          }
        }

        if (markerPenalty > 0 && !item.alwaysShow && ringIdx === 0) {
          continue;
        }

        // Check overlap / proximity against line segments via spatial grid
        let linePenalty = 0;
        const checkSeg = (i: number) => {
          const seg = lineObstacles[i];
          const clearMargin = (seg.halfWidth ?? 1.5) + 3.5;
          const minSx = seg.x1 < seg.x2 ? seg.x1 : seg.x2;
          const maxSx = seg.x1 > seg.x2 ? seg.x1 : seg.x2;
          const minSy = seg.y1 < seg.y2 ? seg.y1 : seg.y2;
          const maxSy = seg.y1 > seg.y2 ? seg.y1 : seg.y2;
          if (
            maxSx < box.x1 - clearMargin ||
            minSx > box.x2 + clearMargin ||
            maxSy < box.y1 - clearMargin ||
            minSy > box.y2 + clearMargin
          ) {
            return;
          }
          const d = distSegmentToBox(seg, box);
          if (d < clearMargin) {
            linePenalty += (clearMargin - d) * 200 + (d === 0 ? 800 : 350);
          }
        };
        lineStampSeq++;
        for (let cx = bMinCx; cx <= bMaxCx; cx++) {
          for (let cy = bMinCy; cy <= bMaxCy; cy++) {
            const bucket = lineGrid.get(cellKey(cx, cy));
            if (!bucket) continue;
            for (let bi = 0; bi < bucket.length; bi++) {
              const i = bucket[bi];
              if (lineStamp[i] === lineStampSeq) continue;
              lineStamp[i] = lineStampSeq;
              checkSeg(i);
            }
          }
        }
        for (let li = 0; li < largeLineIndices.length; li++) {
          checkSeg(largeLineIndices[li]);
        }

        if (linePenalty > 0 && !item.alwaysShow && ringIdx === 0) {
          continue;
        }

        // Check soft/hard HUD & memo obstacles
        let extraPenalty = 0;
        for (let i = 0; i < extraObstacles.length; i++) {
          const ex = extraObstacles[i];
          const area = overlapArea(box, ex);
          if (area > 0) {
            extraPenalty += area * (ex.softPenalty ?? 8);
          }
        }

        const oobPenalty = outOfBounds
          ? (Math.max(0, safeLeft - box.x1) +
              Math.max(0, box.x2 - safeRight) +
              Math.max(0, safeTop - box.y1) +
              Math.max(0, box.y2 - safeBottom)) *
            40
          : 0;

        const totalScore =
          labelOverlap * 300 +
          markerPenalty +
          linePenalty +
          extraPenalty +
          oobPenalty +
          ring.ringPenalty +
          dirIdx * 2;

        const labelY = boxY + boxH / 2 + item.fontSize * 0.34;
        const labelX =
          dir.anchor === 'start'
            ? boxX + padX
            : dir.anchor === 'end'
            ? boxX + boxW - padX
            : boxX + boxW / 2;

        if (!bestCandidate || totalScore < bestCandidate.score) {
          bestCandidate = {
            box,
            labelX,
            labelY,
            anchor: dir.anchor,
            hasLeader: ring.isLeader,
            score: totalScore,
            labelOverlap,
            markerPenalty,
            linePenalty,
          };
        }

        // Perfect clean slot in Ring 1 without hitting any marker/line/HUD → take immediately
        if (
          ringIdx === 0 &&
          labelOverlap === 0 &&
          markerPenalty === 0 &&
          linePenalty === 0 &&
          extraPenalty === 0 &&
          !outOfBounds
        ) {
          break;
        }
      }

      if (
        bestCandidate &&
        bestCandidate.labelOverlap === 0 &&
        bestCandidate.markerPenalty === 0 &&
        bestCandidate.linePenalty === 0 &&
        bestCandidate.score < 200
      ) {
        break;
      }
    }

    if (!bestCandidate) {
      hiddenCount++;
      continue;
    }

    const chosen = bestCandidate;
    placedBoxes.push(chosen.box);

    const boxCenterX = (chosen.box.x1 + chosen.box.x2) / 2;
    const boxCenterY = (chosen.box.y1 + chosen.box.y2) / 2;
    const targetEdge = clampLeaderAnchorOnBox(item.sx, item.sy, chosen.box);
    const dx = targetEdge.x - item.sx;
    const dy = targetEdge.y - item.sy;
    const dist = Math.hypot(dx, dy);
    const startOffset = Math.min(dist, item.markerRadius + 1);
    const leaderFromX = dist > 1 ? item.sx + (dx / dist) * startOffset : item.sx;
    const leaderFromY = dist > 1 ? item.sy + (dy / dist) * startOffset : item.sy;
    // Slight inset if box edge vs center
    const leaderToX = targetEdge.x || boxCenterX;
    const leaderToY = targetEdge.y || boxCenterY;

    placed.push({
      id: item.id,
      kind: item.kind,
      text: item.text,
      badgeText: item.badgeText,
      anchorSx: item.sx,
      anchorSy: item.sy,
      labelX: chosen.labelX,
      labelY: chosen.labelY,
      textAnchor: chosen.anchor,
      boxX: chosen.box.x1,
      boxY: chosen.box.y1,
      boxW: chosen.box.x2 - chosen.box.x1,
      boxH: chosen.box.y2 - chosen.box.y1,
      fontSize: item.fontSize,
      fontWeight: item.fontWeight,
      fill: item.fill,
      badgeFill: item.badgeFill,
      badgeBg: item.badgeBg,
      hasLeader: false,
      leaderFromX,
      leaderFromY,
      leaderToX,
      leaderToY,
      meta: item.meta,
    });
  }

  return {placed, hiddenCount};
}
