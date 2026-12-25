import {applyRule, getActiveCalc} from './rounding';

export interface OffsetSamplePoint {
  x: number;
  y: number;
  z: number;
  sd: number;
  haRad?: number;
  vaRad?: number;
}

export interface OffsetCalcCoord {
  x: number;
  y: number;
  z: number;
}

export interface ThreePtOffsetResult extends OffsetCalcCoord {
  spanHd: number;
  spanSd: number;
  slopeDeg: number;
  dzTotal: number;
  residualsMm: [number, number, number];
  maxResidualMm: number;
  rmseResidualMm: number;
  signedOffsetsMm: [number, number, number];
  /** Normalized positions [0..1] of P1, P2, P3 projected onto the fitted line */
  tNorms: [number, number, number];
  /** True when the 3 points are nearly vertical (horizontal unit vector unreliable) */
  isNearVertical: boolean;
}

function roundCoord(v: number): number {
  const calc = getActiveCalc();
  return calc.coordMode === 'round' ? applyRule(v, calc.coord, calc) : Number(v.toFixed(4));
}

function roundHeight(v: number): number {
  const calc = getActiveCalc();
  return calc.coordMode === 'round' ? applyRule(v, calc.height, calc) : Number(v.toFixed(4));
}

/**
 * Exact Jacobi eigensolver for a real symmetric 3x3 matrix.
 * Returns the unit eigenvector corresponding to the largest eigenvalue.
 */
function largestEigenvector3x3(m: [
  [number, number, number],
  [number, number, number],
  [number, number, number],
]): [number, number, number] {
  const a: number[][] = [
    [m[0][0], m[0][1], m[0][2]],
    [m[1][0], m[1][1], m[1][2]],
    [m[2][0], m[2][1], m[2][2]],
  ];
  const v: number[][] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];

  for (let iter = 0; iter < 16; iter++) {
    let p = 0;
    let q = 1;
    let maxOff = Math.abs(a[0][1]);
    if (Math.abs(a[0][2]) > maxOff) {
      p = 0;
      q = 2;
      maxOff = Math.abs(a[0][2]);
    }
    if (Math.abs(a[1][2]) > maxOff) {
      p = 1;
      q = 2;
      maxOff = Math.abs(a[1][2]);
    }
    if (maxOff < 1e-15) break;

    const app = a[p][p];
    const aqq = a[q][q];
    const apq = a[p][q];
    const phi = 0.5 * Math.atan2(2 * apq, aqq - app);
    const c = Math.cos(phi);
    const s = Math.sin(phi);

    for (let k = 0; k < 3; k++) {
      if (k === p || k === q) continue;
      const akp = a[k][p];
      const akq = a[k][q];
      a[k][p] = c * akp - s * akq;
      a[p][k] = a[k][p];
      a[k][q] = s * akp + c * akq;
      a[q][k] = a[k][q];
    }

    a[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    a[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    a[p][q] = 0;
    a[q][p] = 0;

    for (let k = 0; k < 3; k++) {
      const vkp = v[k][p];
      const vkq = v[k][q];
      v[k][p] = c * vkp - s * vkq;
      v[k][q] = s * vkp + c * vkq;
    }
  }

  let best = 0;
  if (a[1][1] > a[best][best]) best = 1;
  if (a[2][2] > a[best][best]) best = 2;
  const ex = v[0][best];
  const ey = v[1][best];
  const ez = v[2][best];
  const len = Math.hypot(ex, ey, ez) || 1;
  return [ex / len, ey / len, ez / len];
}

export function computeTwoPointOffset(
  p1: OffsetSamplePoint | null,
  p2: OffsetSamplePoint | null,
  originMode: 'from_p2' | 'from_p1',
  heightMode: '3d_line' | 'p2_z',
  longDist: number,
  latDist: number
): OffsetCalcCoord | null {
  if (!p1 || !p2) return null;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dz = p2.z - p1.z;
  const spanHd = Math.hypot(dx, dy);
  const spanSd = Math.hypot(dx, dy, dz);
  if (spanSd < 0.005) return null;

  const origin = originMode === 'from_p2' ? p2 : p1;
  const ux2 = spanHd >= 0.002 ? dx / spanHd : 0;
  const uy2 = spanHd >= 0.002 ? dy / spanHd : 0;
  const rx = -uy2;
  const ry = ux2;

  let baseX: number;
  let baseY: number;
  let baseZ: number;
  if (heightMode === '3d_line') {
    const ux3 = dx / spanSd;
    const uy3 = dy / spanSd;
    const uz3 = dz / spanSd;
    baseX = origin.x + ux3 * longDist;
    baseY = origin.y + uy3 * longDist;
    baseZ = origin.z + uz3 * longDist;
  } else {
    baseX = origin.x + ux2 * longDist;
    baseY = origin.y + uy2 * longDist;
    baseZ = p2.z;
  }

  return {
    x: roundCoord(baseX + rx * latDist),
    y: roundCoord(baseY + ry * latDist),
    z: roundHeight(baseZ),
  };
}

/**
 * Computes a high-precision 3-point offset using exact least-squares line fitting
 * (2D covariance eigenvector for horizontal mode, 3D Jacobi PCA for 3D tilted line mode).
 */
export function computeThreePointOffset(
  p1: OffsetSamplePoint | null,
  p2: OffsetSamplePoint | null,
  p3: OffsetSamplePoint | null,
  originMode: 'from_p3' | 'from_p1',
  heightMode: '3d_line' | 'p3_z',
  longDist: number,
  latDist: number
): ThreePtOffsetResult | null {
  if (!p1 || !p2 || !p3) return null;
  const pts: [OffsetSamplePoint, OffsetSamplePoint, OffsetSamplePoint] = [p1, p2, p3];

  const cx = (p1.x + p2.x + p3.x) / 3;
  const cy = (p1.y + p2.y + p3.y) / 3;
  const cz = (p1.z + p2.z + p3.z) / 3;

  const q = pts.map((p) => ({x: p.x - cx, y: p.y - cy, z: p.z - cz}));

  // 2D horizontal best-fit direction via exact symmetric 2x2 eigenvector
  let cxx = 0;
  let cxy = 0;
  let cyy = 0;
  for (const qi of q) {
    cxx += qi.x * qi.x;
    cxy += qi.x * qi.y;
    cyy += qi.y * qi.y;
  }
  const theta2d = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  let ux2 = Math.cos(theta2d);
  let uy2 = Math.sin(theta2d);
  // Orient consistently along P1 -> P3 (fallback P1 -> P2)
  const refDx = Math.hypot(p3.x - p1.x, p3.y - p1.y) >= 0.002 ? p3.x - p1.x : p2.x - p1.x;
  const refDy = Math.hypot(p3.x - p1.x, p3.y - p1.y) >= 0.002 ? p3.y - p1.y : p2.y - p1.y;
  if (ux2 * refDx + uy2 * refDy < 0) {
    ux2 = -ux2;
    uy2 = -uy2;
  }

  // 3D best-fit direction via exact Jacobi 3x3 eigensolver
  let cxz = 0;
  let cyz = 0;
  let czz = 0;
  for (const qi of q) {
    cxz += qi.x * qi.z;
    cyz += qi.y * qi.z;
    czz += qi.z * qi.z;
  }
  let [ux3, uy3, uz3] = largestEigenvector3x3([
    [cxx, cxy, cxz],
    [cxy, cyy, cyz],
    [cxz, cyz, czz],
  ]);
  const r3x = Math.hypot(p3.x - p1.x, p3.y - p1.y, p3.z - p1.z) >= 0.002 ? p3.x - p1.x : p2.x - p1.x;
  const r3y = Math.hypot(p3.x - p1.x, p3.y - p1.y, p3.z - p1.z) >= 0.002 ? p3.y - p1.y : p2.y - p1.y;
  const r3z = Math.hypot(p3.x - p1.x, p3.y - p1.y, p3.z - p1.z) >= 0.002 ? p3.z - p1.z : p2.z - p1.z;
  if (ux3 * r3x + uy3 * r3y + uz3 * r3z < 0) {
    ux3 = -ux3;
    uy3 = -uy3;
    uz3 = -uz3;
  }

  // Horizontal span and 3D span along fitted axes
  const t2 = q.map((qi) => qi.x * ux2 + qi.y * uy2);
  const t3 = q.map((qi) => qi.x * ux3 + qi.y * uy3 + qi.z * uz3);
  const spanHd = Math.max(...t2) - Math.min(...t2);
  const spanSd = Math.max(...t3) - Math.min(...t3);
  if (heightMode === '3d_line' ? spanSd < 0.005 : spanHd < 0.005) {
    return null;
  }

  const isNearVertical = spanHd < 0.005;
  const activeT = heightMode === '3d_line' ? t3 : t2;
  const tMin = Math.min(...activeT);
  const tSpan = Math.max(0.001, Math.max(...activeT) - tMin);
  const tNorms: [number, number, number] = [
    (activeT[0] - tMin) / tSpan,
    (activeT[1] - tMin) / tSpan,
    (activeT[2] - tMin) / tSpan,
  ];

  // Signed lateral deviation in 2D plane (+right / -left) for residual visualization
  const rx = isNearVertical ? 0 : -uy2;
  const ry = isNearVertical ? 0 : ux2;
  const signedOffsetsMm: [number, number, number] = [
    (q[0].x * rx + q[0].y * ry) * 1000,
    (q[1].x * rx + q[1].y * ry) * 1000,
    (q[2].x * rx + q[2].y * ry) * 1000,
  ];

  const residualsMm: [number, number, number] = [0, 0, 0];
  let sumSq = 0;
  for (let i = 0; i < 3; i++) {
    const rM =
      heightMode === '3d_line'
        ? Math.hypot(
            q[i].x - t3[i] * ux3,
            q[i].y - t3[i] * uy3,
            q[i].z - t3[i] * uz3
          )
        : Math.abs(q[i].x * -uy2 + q[i].y * ux2);
    const rMm = Number((rM * 1000).toFixed(1));
    residualsMm[i] = rMm;
    sumSq += rMm * rMm;
  }
  const maxResidualMm = Math.max(...residualsMm);
  const rmseResidualMm = Number(Math.sqrt(sumSq / 3).toFixed(1));

  const originIdx = originMode === 'from_p3' ? 2 : 0;
  let baseX: number;
  let baseY: number;
  let baseZ: number;
  if (heightMode === '3d_line') {
    const tOrigin = t3[originIdx];
    baseX = cx + ux3 * (tOrigin + longDist);
    baseY = cy + uy3 * (tOrigin + longDist);
    baseZ = cz + uz3 * (tOrigin + longDist);
  } else {
    const tOrigin = t2[originIdx];
    baseX = cx + ux2 * (tOrigin + longDist);
    baseY = cy + uy2 * (tOrigin + longDist);
    baseZ = p3.z;
  }

  const slopeDeg =
    heightMode === '3d_line'
      ? Number(((Math.asin(Math.max(-1, Math.min(1, uz3))) * 180) / Math.PI).toFixed(1))
      : 0;
  const dzTotal = Number((p3.z - p1.z).toFixed(3));

  return {
    x: roundCoord(baseX + rx * latDist),
    y: roundCoord(baseY + ry * latDist),
    z: roundHeight(baseZ),
    spanHd,
    spanSd,
    slopeDeg,
    dzTotal,
    residualsMm,
    maxResidualMm,
    rmseResidualMm,
    signedOffsetsMm,
    tNorms,
    isNearVertical,
  };
}
