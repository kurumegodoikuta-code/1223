import React, {useEffect, useMemo, useRef, useState} from 'react';
import {CheckCircle2, GitCommitHorizontal, Map as MapIcon, MousePointerClick, Plus, Scissors, Trash2} from 'lucide-react';
import {
  BackgroundMapType,
  GisLayer,
  LINE_COLOR_PRESETS,
  MapOverlayConfig,
  S5Telemetry,
  SavedAreaRecord,
  StationSetup,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {
  adjustEdgePointForTargetArea,
  calcAzimuthAndDist,
  calcExtensionOffset,
  calcFourPointIntersection,
  calcPerpendicularPoint,
  calcPolygonArea,
  degToRad,
  EdgePointRef,
  evalEdgePoint,
  formatDMS,
  PolygonSplitResult,
  projectLocationToPolygonEdge,
  resolveUniquePointName,
  solveEdgePointsAreaSplit,
  solveHingeAreaSplit,
  solveParallelAreaSplit,
  splitPolygonByLine,
} from '../utils/surveyMath';
import {applyRule, fmtArea, fmtCoord, fmtDist, getActiveCalc} from '../utils/rounding';
import {SurveyPlanMap} from './SurveyPlanMap';

interface CogoIntersectionPanelProps {
  points: SurveyPoint[];
  lines?: SurveyLine[];
  station?: StationSetup;
  telemetry?: S5Telemetry;
  simPrism?: {x: number; y: number; z: number};
  isSimulator?: boolean;
  zone?: number;
  backgroundMap?: BackgroundMapType;
  onChangeBackgroundMap?: (bg: BackgroundMapType) => void;
  mapOverlay?: MapOverlayConfig | null;
  gisLayers?: GisLayer[];
  gisMaxDisplaySpanM?: number;
  savedAreas?: SavedAreaRecord[];
  onSaveArea?: (area: Omit<SavedAreaRecord, 'id' | 'createdAt'>) => void;
  onDeleteArea?: (id: string) => void;
  onSaveCalculatedPoint: (pt: Omit<SurveyPoint, 'id' | 'createdAt'>) => SurveyPoint | void;
  onCreateLine?: (line: Omit<SurveyLine, 'id'>) => void;
}

type PickSlot = 'p1' | 'p2' | 'p3' | 'p4' | 'area' | 'split1' | 'split2' | 'edge1' | 'edge2';
type AreaSplitMethod = 'parallel' | 'hinge' | 'two_pt' | 'edge_free';

function nextCalcPointName(current: string): string {
  const m = current.match(/^(.*?)(\d+)$/);
  if (!m) return `${current}-2`;
  const num = parseInt(m[2], 10) + 1;
  return `${m[1]}${String(num).padStart(m[2].length, '0')}`;
}

const DEFAULT_STATION: StationSetup = {
  method: 'known_backsight',
  stationName: 'ST-1',
  stationX: 0,
  stationY: 0,
  stationZ: 0,
  hi: 0,
  backsightAzimuthRad: 0,
  backsightZeroOffsetRad: 0,
  isOriented: false,
};

const DEFAULT_TELEMETRY: S5Telemetry = {
  haRad: 0,
  vaRad: Math.PI / 2,
  sd: 0,
  hd: 0,
  vd: 0,
  tiltXSec: 0,
  tiltYSec: 0,
  batteryPct: 100,
  edmMode: 'STD',
  trackingMode: 'MANUAL',
  face: 1,
  prismLocked: false,
  laserPointer: false,
  tracklight: false,
  laserPlummet: false,
  isMeasuring: false,
  isSearching: false,
  isSlewing: false,
  tempC: 20,
  pressureHpa: 1013.2,
  ppm: 0,
};

export const CogoIntersectionPanel: React.FC<CogoIntersectionPanelProps> = ({
  points,
  lines = [],
  station = DEFAULT_STATION,
  telemetry = DEFAULT_TELEMETRY,
  simPrism = {x: 0, y: 0, z: 0},
  isSimulator = true,
  zone = 2,
  backgroundMap = 'gsi_pale',
  onChangeBackgroundMap,
  mapOverlay = null,
  gisLayers = [],
  gisMaxDisplaySpanM = 2500,
  savedAreas = [],
  onSaveArea,
  onDeleteArea,
  onSaveCalculatedPoint,
  onCreateLine,
}) => {
  const [mode, setMode] = useState<'st' | 'four' | 'perp' | 'ext' | 'area'>('st');
  const [p1Id, setP1Id] = useState(points[0]?.id ?? '');
  const [p2Id, setP2Id] = useState(points[1]?.id ?? points[0]?.id ?? '');
  const [p3Id, setP3Id] = useState(points[2]?.id ?? points[0]?.id ?? '');
  const [p4Id, setP4Id] = useState(points[3]?.id ?? points[1]?.id ?? points[0]?.id ?? '');
  const [activePickSlot, setActivePickSlot] = useState<PickSlot>('p1');
  const [showMap, setShowMap] = useState<boolean>(true);
  const [extOrigin, setExtOrigin] = useState<'p1' | 'p2'>('p1');
  const [distAlong, setDistAlong] = useState('10.000');
  const [offsetRight, setOffsetRight] = useState('0.000');

  // ST Radial Polar Coordinates (Azimuth DMS + HD + dZ -> New Point)
  const [radDeg, setRadDeg] = useState('45');
  const [radMin, setRadMin] = useState('0');
  const [radSec, setRadSec] = useState('0');
  const [radHd, setRadHd] = useState('10.000');
  const [radDz, setRadDz] = useState('0.000');

  const [saveName, setSaveName] = useState('CALC-1');
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const [areaNameInput, setAreaNameInput] = useState<string>(() => `区域-${(savedAreas?.length ?? 0) + 1}`);
  const [areaLineColor, setAreaLineColor] = useState<string | null>(null);
  const [showAreaDivider, setShowAreaDivider] = useState<boolean>(false);
  const [splitMethod, setSplitMethod] = useState<AreaSplitMethod>('parallel');
  const [splitBaseEdgeIdx, setSplitBaseEdgeIdx] = useState<number>(0);
  const [splitParallelSide, setSplitParallelSide] = useState<'baseline' | 'opposite'>('baseline');
  const [splitParallelMode, setSplitParallelMode] = useState<'area' | 'distance'>('area');
  const [splitParallelDist, setSplitParallelDist] = useState<string>('5.000');
  const [splitHingeIdx, setSplitHingeIdx] = useState<number>(0);
  const [splitHingeSide, setSplitHingeSide] = useState<'cw' | 'ccw'>('cw');
  const [splitHingeMode, setSplitHingeMode] = useState<'area' | 'angle'>('area');
  const [splitHingeAngleDeg, setSplitHingeAngleDeg] = useState<string>('45.0');
  const [splitTargetAreaInput, setSplitTargetAreaInput] = useState<string>('');
  const [splitPt1Id, setSplitPt1Id] = useState<string>('');
  const [splitPt2Id, setSplitPt2Id] = useState<string>('');
  const [splitEdge1, setSplitEdge1] = useState<EdgePointRef>({edgeIdx: 0, t: 0.5});
  const [splitEdge2, setSplitEdge2] = useState<EdgePointRef>({edgeIdx: 2, t: 0.5});
  const [splitEdgeSide, setSplitEdgeSide] = useState<'side1' | 'side2'>('side1');
  const [splitEdgeAdjustMsg, setSplitEdgeAdjustMsg] = useState<string | null>(null);
  const [splitSavePrefix, setSplitSavePrefix] = useState<string>('DIV-1');
  const [splitLineColor, setSplitLineColor] = useState<string>('#2563EB');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const lastAreaPolyKeyRef = useRef<string>('');

  useEffect(() => {
    if (points.length === 0) {
      setP1Id('');
      setP2Id('');
      setP3Id('');
      setP4Id('');
      setAreaIds([]);
      return;
    }
    if (!points.some((p) => p.id === p1Id)) setP1Id(points[0].id);
    if (!points.some((p) => p.id === p2Id)) setP2Id((points[1] ?? points[0]).id);
    if (!points.some((p) => p.id === p3Id)) setP3Id((points[2] ?? points[0]).id);
    if (!points.some((p) => p.id === p4Id)) setP4Id((points[3] ?? points[1] ?? points[0]).id);
    setAreaIds((prev) => prev.filter((id) => points.some((p) => p.id === id)));
  }, [points, p1Id, p2Id, p3Id, p4Id]);

  const handleModeChange = (nextMode: 'st' | 'four' | 'perp' | 'ext' | 'area') => {
    setMode(nextMode);
    setActivePickSlot(nextMode === 'area' ? 'area' : 'p1');
  };

  const p1 = points.find((p) => p.id === p1Id) ?? points[0] ?? null;
  const p2 = points.find((p) => p.id === p2Id) ?? points[1] ?? points[0] ?? null;
  const p3 = points.find((p) => p.id === p3Id) ?? points[2] ?? points[0] ?? null;
  const p4 = points.find((p) => p4Id === p.id) ?? points[3] ?? points[1] ?? points[0] ?? null;

  const stResult = useMemo(() => {
    if (!p1 || !p2 || p1.id === p2.id) return null;
    const res = calcAzimuthAndDist(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
    const grade = res.hd > 0 ? (res.vd / res.hd) * 100 : 0;
    return {...res, grade};
  }, [p1, p2]);

  const radialResult = useMemo(() => {
    if (!p1) return null;
    const degTrim = radDeg.trim();
    const degRaw = parseFloat(degTrim) || 0;
    const minVal = Math.abs(parseFloat(radMin) || 0);
    const secVal = Math.abs(parseFloat(radSec) || 0);
    const sign = degTrim.startsWith('-') || degRaw < 0 ? -1 : 1;
    const azRad = degToRad(sign * (Math.abs(degRaw) + minVal / 60 + secVal / 3600));
    const hd = parseFloat(radHd) || 0;
    const dz = parseFloat(radDz) || 0;
    return {
      x: p1.x + hd * Math.cos(azRad),
      y: p1.y + hd * Math.sin(azRad),
      z: p1.z + dz,
    };
  }, [p1, radDeg, radMin, radSec, radHd, radDz]);

  const fourPtResult = useMemo(() => {
    if (!p1 || !p2 || !p3 || !p4) return null;
    return calcFourPointIntersection(p1, p2, p3, p4);
  }, [p1, p2, p3, p4]);

  const perpResult = useMemo(() => {
    if (!p1 || !p2 || !p3) return null;
    return calcPerpendicularPoint(p1, p2, p3);
  }, [p1, p2, p3]);

  const extResult = useMemo(() => {
    if (!p1 || !p2) return null;
    const baseLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const inputDist = parseFloat(distAlong) || 0;
    const distFromP1 = extOrigin === 'p2' ? baseLen + inputDist : inputDist;
    return calcExtensionOffset(p1, p2, distFromP1, parseFloat(offsetRight) || 0);
  }, [p1, p2, extOrigin, distAlong, offsetRight]);

  const areaPoints = useMemo(
    () =>
      areaIds
        .map((id) => points.find((p) => p.id === id))
        .filter((p): p is SurveyPoint => !!p),
    [areaIds, points]
  );
  const areaResult = useMemo(() => calcPolygonArea(areaPoints), [areaPoints]);

  const loadableBoundaryLines = useMemo(
    () =>
      lines.filter((ln) => {
        const uniq = new Set(ln.pointIds.filter((id) => points.some((p) => p.id === id)));
        return uniq.size >= 3;
      }),
    [lines, points]
  );

  // Sync default split edge/hinge/2pt selectors when polygon changes
  useEffect(() => {
    if (areaPoints.length < 3) {
      lastAreaPolyKeyRef.current = '';
      return;
    }
    if (splitBaseEdgeIdx >= areaPoints.length) setSplitBaseEdgeIdx(0);
    if (splitHingeIdx >= areaPoints.length) setSplitHingeIdx(0);
    if (splitEdge1.edgeIdx >= areaPoints.length) {
      setSplitEdge1({edgeIdx: 0, t: 0.5});
    }
    if (splitEdge2.edgeIdx >= areaPoints.length) {
      setSplitEdge2({edgeIdx: Math.floor(areaPoints.length / 2), t: 0.5});
    }
    if (!points.some((p) => p.id === splitPt1Id)) setSplitPt1Id(areaPoints[0].id);
    if (!points.some((p) => p.id === splitPt2Id)) {
      setSplitPt2Id(areaPoints[Math.floor(areaPoints.length / 2)].id);
    }
    const polyKey = areaPoints.map((p) => p.id).join('|');
    if (polyKey !== lastAreaPolyKeyRef.current && areaResult.areaM2 > 0) {
      lastAreaPolyKeyRef.current = polyKey;
      setSplitTargetAreaInput(fmtArea(areaResult.areaM2 / 2));
      setSplitEdge1({edgeIdx: 0, t: 0.5});
      setSplitEdge2({edgeIdx: Math.floor(areaPoints.length / 2), t: 0.5});
      setSplitEdgeAdjustMsg(null);
    }
  }, [areaPoints, areaResult.areaM2, points, splitBaseEdgeIdx, splitHingeIdx, splitEdge1.edgeIdx, splitEdge2.edgeIdx, splitPt1Id, splitPt2Id]);

  const splitResult: (PolygonSplitResult & {metaLabel?: string}) | null = useMemo(() => {
    if (mode !== 'area' || !showAreaDivider || areaPoints.length < 3 || areaResult.areaM2 <= 1e-6) {
      return null;
    }
    const poly = areaPoints.map((p) => ({x: p.x, y: p.y, z: p.z}));
    const targetVal = parseFloat(splitTargetAreaInput);

    if (splitMethod === 'parallel') {
      const idx = Math.min(splitBaseEdgeIdx, areaPoints.length - 1);
      const a = areaPoints[idx];
      const b = areaPoints[(idx + 1) % areaPoints.length];
      const res = solveParallelAreaSplit({
        poly,
        baselineP1: a,
        baselineP2: b,
        keepSide: splitParallelSide,
        mode: splitParallelMode,
        offsetDistM: parseFloat(splitParallelDist) || 0,
        targetAreaM2: Number.isFinite(targetVal) ? targetVal : undefined,
      });
      if (!res) return null;
      return {
        ...res,
        metaLabel: `基準辺(${a.name}→${b.name})より ${fmtDist(res.offsetDistM)} m`,
      };
    }

    if (splitMethod === 'hinge') {
      const hIdx = Math.min(splitHingeIdx, areaPoints.length - 1);
      const res = solveHingeAreaSplit({
        poly,
        hingeIdx: hIdx,
        keepSide: splitHingeSide,
        mode: splitHingeMode,
        angleOffsetDeg: parseFloat(splitHingeAngleDeg) || 0,
        targetAreaM2: Number.isFinite(targetVal) ? targetVal : undefined,
      });
      if (!res) return null;
      return {
        ...res,
        metaLabel: `支点 ${areaPoints[hIdx].name} より ${res.angleFromNextDeg.toFixed(2)}°`,
      };
    }

    if (splitMethod === 'edge_free') {
      const res = solveEdgePointsAreaSplit({
        poly,
        p1: splitEdge1,
        p2: splitEdge2,
        keepSide: splitEdgeSide,
      });
      if (!res) return null;
      const e1 = splitEdge1.edgeIdx % areaPoints.length;
      const e2 = splitEdge2.edgeIdx % areaPoints.length;
      const a1 = areaPoints[e1];
      const b1 = areaPoints[(e1 + 1) % areaPoints.length];
      const a2 = areaPoints[e2];
      const b2 = areaPoints[(e2 + 1) % areaPoints.length];
      const len1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
      const len2 = Math.hypot(b2.x - a2.x, b2.y - a2.y);
      return {
        ...res,
        metaLabel: `辺${a1.name}→${b1.name}(${fmtDist(splitEdge1.t * len1)}m) — 辺${a2.name}→${b2.name}(${fmtDist(splitEdge2.t * len2)}m)`,
      };
    }

    // two_pt
    const ptA = points.find((p) => p.id === splitPt1Id);
    const ptB = points.find((p) => p.id === splitPt2Id);
    if (!ptA || !ptB || ptA.id === ptB.id) return null;
    const dx = ptB.x - ptA.x;
    const dy = ptB.y - ptA.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-8) return null;
    const res = splitPolygonByLine(poly, ptA, dx / len, dy / len, 'left');
    return {
      ...res,
      metaLabel: `${ptA.name} — ${ptB.name} 通過線`,
    };
  }, [
    mode,
    showAreaDivider,
    areaPoints,
    areaResult.areaM2,
    splitMethod,
    splitBaseEdgeIdx,
    splitParallelSide,
    splitParallelMode,
    splitParallelDist,
    splitTargetAreaInput,
    splitHingeIdx,
    splitHingeSide,
    splitHingeMode,
    splitHingeAngleDeg,
    splitEdge1,
    splitEdge2,
    splitEdgeSide,
    points,
    splitPt1Id,
    splitPt2Id,
  ]);

  const slotList: Array<{slot: PickSlot; label: string}> = useMemo(() => {
    if (mode === 'st') {
      return [
        {slot: 'p1', label: '始点 P1'},
        {slot: 'p2', label: '終点 P2'},
      ];
    }
    if (mode === 'four') {
      return [
        {slot: 'p1', label: '線1始点 P1'},
        {slot: 'p2', label: '線1終点 P2'},
        {slot: 'p3', label: '線2始点 P3'},
        {slot: 'p4', label: '線2終点 P4'},
      ];
    }
    if (mode === 'perp') {
      return [
        {slot: 'p1', label: '基準 P1'},
        {slot: 'p2', label: '基準 P2'},
        {slot: 'p3', label: '対象点 P3'},
      ];
    }
    if (mode === 'ext') {
      return [
        {slot: 'p1', label: '基点 P1'},
        {slot: 'p2', label: '方向 P2'},
      ];
    }
    if (showAreaDivider && splitMethod === 'edge_free') {
      return [
        {slot: 'edge1', label: '辺上 端点1'},
        {slot: 'edge2', label: '辺上 端点2'},
        {slot: 'area', label: '求積頂点'},
      ];
    }
    if (showAreaDivider && splitMethod === 'two_pt') {
      return [
        {slot: 'area', label: '求積頂点'},
        {slot: 'split1', label: '分割線 点1'},
        {slot: 'split2', label: '分割線 点2'},
      ];
    }
    return [{slot: 'area', label: '求積頂点'}];
  }, [mode, showAreaDivider, splitMethod]);

  const handlePickPointFromMap = (pt: SurveyPoint) => {
    if (mode === 'area') {
      if (
        showAreaDivider &&
        splitMethod === 'edge_free' &&
        (activePickSlot === 'edge1' || activePickSlot === 'edge2') &&
        areaPoints.length >= 3
      ) {
        const vIdx = areaPoints.findIndex((ap) => ap.id === pt.id);
        if (vIdx >= 0) {
          if (activePickSlot === 'edge1') {
            setSplitEdge1({edgeIdx: vIdx, t: 0});
            setActivePickSlot('edge2');
          } else {
            setSplitEdge2({edgeIdx: vIdx, t: 0});
            setActivePickSlot('edge1');
          }
          setSplitEdgeAdjustMsg(null);
          return;
        }
      }
      if (showAreaDivider && splitMethod === 'two_pt' && activePickSlot === 'split1') {
        setSplitPt1Id(pt.id);
        setActivePickSlot('split2');
        return;
      }
      if (showAreaDivider && splitMethod === 'two_pt' && activePickSlot === 'split2') {
        setSplitPt2Id(pt.id);
        setActivePickSlot('split1');
        return;
      }
      setAreaIds((prev) =>
        prev.includes(pt.id) ? prev.filter((id) => id !== pt.id) : [...prev, pt.id]
      );
      return;
    }
    if (activePickSlot === 'area') {
      setAreaIds((prev) =>
        prev.includes(pt.id) ? prev.filter((id) => id !== pt.id) : [...prev, pt.id]
      );
      return;
    }

    if (activePickSlot === 'p1') setP1Id(pt.id);
    else if (activePickSlot === 'p2') setP2Id(pt.id);
    else if (activePickSlot === 'p3') setP3Id(pt.id);
    else if (activePickSlot === 'p4') setP4Id(pt.id);

    const curIdx = slotList.findIndex((s) => s.slot === activePickSlot);
    if (curIdx >= 0 && slotList.length > 1) {
      const next = slotList[(curIdx + 1) % slotList.length];
      setActivePickSlot(next.slot);
    }
  };

  const handlePickLocationFromMap = (loc: {x: number; y: number}) => {
    if (
      mode !== 'area' ||
      !showAreaDivider ||
      splitMethod !== 'edge_free' ||
      areaPoints.length < 3
    ) {
      return;
    }
    if (activePickSlot !== 'edge1' && activePickSlot !== 'edge2') return;
    const poly = areaPoints.map((p) => ({x: p.x, y: p.y, z: p.z}));
    const proj = projectLocationToPolygonEdge(poly, loc);
    if (!proj) return;
    if (activePickSlot === 'edge1') {
      setSplitEdge1({edgeIdx: proj.edgeIdx, t: proj.t});
      setActivePickSlot('edge2');
    } else {
      setSplitEdge2({edgeIdx: proj.edgeIdx, t: proj.t});
      setActivePickSlot('edge1');
    }
    setSplitEdgeAdjustMsg(null);
  };

  const handleAdjustEdgeEndpoint = (which: 'edge1' | 'edge2') => {
    if (areaPoints.length < 3 || areaResult.areaM2 <= 1e-6) return;
    const targetVal = parseFloat(splitTargetAreaInput);
    if (!Number.isFinite(targetVal) || targetVal <= 0 || targetVal >= areaResult.areaM2) {
      setSplitEdgeAdjustMsg(
        `目標面積は 0 〜 ${fmtArea(areaResult.areaM2)} m² の範囲で入力してください`
      );
      return;
    }
    const poly = areaPoints.map((p) => ({x: p.x, y: p.y, z: p.z}));
    const res = adjustEdgePointForTargetArea({
      poly,
      fixed: which === 'edge1' ? splitEdge2 : splitEdge1,
      moveEdgeIdx: which === 'edge1' ? splitEdge1.edgeIdx : splitEdge2.edgeIdx,
      moveIsP1: which === 'edge1',
      targetAreaM2: targetVal,
      keepSide: splitEdgeSide,
    });
    if (!res) {
      setSplitEdgeAdjustMsg('調整計算に失敗しました（別の辺を選択してください）');
      return;
    }
    if (!res.ok) {
      setSplitEdgeAdjustMsg(
        `この辺で調整できる範囲: ${fmtArea(res.minAreaM2)} 〜 ${fmtArea(res.maxAreaM2)} m²（別の辺を選ぶか目標値を変更）`
      );
      return;
    }
    const movedEdgeIdx = which === 'edge1' ? splitEdge1.edgeIdx : splitEdge2.edgeIdx;
    const a = areaPoints[movedEdgeIdx % areaPoints.length];
    const b = areaPoints[(movedEdgeIdx + 1) % areaPoints.length];
    const edgeLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (which === 'edge1') setSplitEdge1({edgeIdx: movedEdgeIdx, t: res.t});
    else setSplitEdge2({edgeIdx: movedEdgeIdx, t: res.t});
    setSplitEdgeAdjustMsg(null);
    showNotice(
      `${which === 'edge1' ? '端点1' : '端点2'}を ${a.name}→${b.name} の ${fmtDist(
        res.t * edgeLen
      )}m に調整しました (区域A ${fmtArea(res.result.areaAM2)}m²)`
    );
  };

  const pickedPointBadges = useMemo(() => {
    const map: Record<string, {label: string; color?: string}> = {};
    if (mode === 'area') {
      areaIds.forEach((id, idx) => {
        map[id] = {label: String(idx + 1), color: '#DC2626'};
      });
      if (showAreaDivider && splitMethod === 'two_pt') {
        const pushSplitBadge = (id: string, lbl: string) => {
          if (!id) return;
          map[id] = map[id]
            ? {label: `${map[id].label}/${lbl}`, color: '#2563EB'}
            : {label: lbl, color: '#2563EB'};
        };
        pushSplitBadge(splitPt1Id, '線1');
        pushSplitBadge(splitPt2Id, '線2');
      }
      return map;
    }
    const pushBadge = (id: string, lbl: string, color: string) => {
      if (!id) return;
      if (map[id]) {
        map[id] = {label: `${map[id].label}/${lbl}`, color: map[id].color};
      } else {
        map[id] = {label: lbl, color};
      }
    };
    pushBadge(p1Id, 'P1', '#0284C7');
    pushBadge(p2Id, 'P2', '#059669');
    if (mode === 'four' || mode === 'perp') {
      pushBadge(p3Id, 'P3', '#D97706');
    }
    if (mode === 'four') {
      pushBadge(p4Id, 'P4', '#DC2626');
    }
    return map;
  }, [mode, p1Id, p2Id, p3Id, p4Id, areaIds, showAreaDivider, splitMethod, splitPt1Id, splitPt2Id]);

  const previewLineSegments = useMemo(() => {
    const segs: Array<{
      from: {x: number; y: number};
      to: {x: number; y: number};
      dashed?: boolean;
      color?: string;
    }> = [];
    if (mode === 'st') {
      if (p1 && p2 && p1.id !== p2.id) {
        segs.push({from: p1, to: p2, color: '#0284C7'});
      }
      if (p1 && radialResult && (parseFloat(radHd) || 0) > 0) {
        segs.push({from: p1, to: radialResult, dashed: true, color: '#CA8A04'});
      }
    } else if (mode === 'four') {
      if (p1 && p2) segs.push({from: p1, to: p2, color: '#0284C7'});
      if (p3 && p4) segs.push({from: p3, to: p4, color: '#D97706'});
      if (fourPtResult && p1) segs.push({from: p1, to: fourPtResult, dashed: true, color: '#0284C7'});
      if (fourPtResult && p3) segs.push({from: p3, to: fourPtResult, dashed: true, color: '#D97706'});
    } else if (mode === 'perp') {
      if (p1 && p2) segs.push({from: p1, to: p2, color: '#0284C7'});
      if (p3 && perpResult) segs.push({from: p3, to: perpResult, dashed: true, color: '#DC2626'});
      if (p1 && perpResult) segs.push({from: p1, to: perpResult, dashed: true, color: '#0284C7'});
    } else if (mode === 'ext') {
      if (p1 && p2) segs.push({from: p1, to: p2, color: '#0284C7'});
      const extStart = extOrigin === 'p2' ? p2 : p1;
      if (extStart && extResult) segs.push({from: extStart, to: extResult, dashed: true, color: '#D97706'});
    } else if (mode === 'area' && areaPoints.length >= 2) {
      const boundColor = areaLineColor || '#DC2626';
      for (let i = 0; i < areaPoints.length - 1; i++) {
        segs.push({from: areaPoints[i], to: areaPoints[i + 1], color: boundColor});
      }
      if (areaPoints.length >= 3) {
        segs.push({
          from: areaPoints[areaPoints.length - 1],
          to: areaPoints[0],
          dashed: true,
          color: boundColor,
        });
      }
      if (splitResult) {
        if (splitMethod === 'edge_free' && areaPoints.length >= 3) {
          const e1 = splitEdge1.edgeIdx % areaPoints.length;
          const e2 = splitEdge2.edgeIdx % areaPoints.length;
          segs.push({
            from: areaPoints[e1],
            to: areaPoints[(e1 + 1) % areaPoints.length],
            dashed: true,
            color: '#D97706',
          });
          if (e2 !== e1) {
            segs.push({
              from: areaPoints[e2],
              to: areaPoints[(e2 + 1) % areaPoints.length],
              dashed: true,
              color: '#059669',
            });
          }
        }
        if (splitMethod === 'two_pt') {
          const ptA = points.find((p) => p.id === splitPt1Id);
          const ptB = points.find((p) => p.id === splitPt2Id);
          if (ptA && ptB) {
            segs.push({from: ptA, to: ptB, dashed: true, color: '#64748B'});
          }
        }
        splitResult.cutSegments.forEach((cs) => {
          segs.push({from: cs.p1, to: cs.p2, color: splitLineColor});
        });
      }
    }
    return segs;
  }, [
    mode,
    p1,
    p2,
    p3,
    p4,
    radialResult,
    radHd,
    fourPtResult,
    perpResult,
    extOrigin,
    extResult,
    areaPoints,
    areaLineColor,
    splitResult,
    splitMethod,
    splitEdge1,
    splitEdge2,
    splitPt1Id,
    splitPt2Id,
    points,
    splitLineColor,
  ]);

  const previewPoint = useMemo(() => {
    const label = saveName.trim() || 'CALC';
    if (mode === 'st' && radialResult && (parseFloat(radHd) || 0) > 0) {
      return {x: radialResult.x, y: radialResult.y, label};
    }
    if (mode === 'four' && fourPtResult) {
      return {x: fourPtResult.x, y: fourPtResult.y, label};
    }
    if (mode === 'perp' && perpResult) {
      return {x: perpResult.x, y: perpResult.y, label};
    }
    if (mode === 'ext' && extResult) {
      return {x: extResult.x, y: extResult.y, label};
    }
    if (mode === 'area' && splitMethod === 'edge_free' && areaPoints.length >= 3) {
      const poly = areaPoints.map((p) => ({x: p.x, y: p.y, z: p.z}));
      const isE2 = activePickSlot === 'edge2';
      const pt = evalEdgePoint(poly, isE2 ? splitEdge2 : splitEdge1);
      return {x: pt.x, y: pt.y, label: isE2 ? '端点2' : '端点1'};
    }
    if (mode === 'area' && splitResult && splitResult.cutSegments.length > 0) {
      const firstSeg = splitResult.cutSegments[0];
      const pt =
        firstSeg.p2.matchedVertexIdx === undefined ? firstSeg.p2 : firstSeg.p1;
      return {x: pt.x, y: pt.y, label: splitSavePrefix.trim() || 'DIV'};
    }
    return null;
  }, [
    mode,
    saveName,
    radialResult,
    radHd,
    fourPtResult,
    perpResult,
    extResult,
    splitMethod,
    areaPoints,
    activePickSlot,
    splitEdge1,
    splitEdge2,
    splitResult,
    splitSavePrefix,
  ]);

  const activeSlotLabel =
    slotList.find((s) => s.slot === activePickSlot)?.label ?? slotList[0]?.label ?? '';

  const showNotice = (msg: string) => {
    setSavedNotice(msg);
    window.setTimeout(() => setSavedNotice(null), 2600);
  };

  const handleSave = (coord: {x: number; y: number; z: number}, code: string) => {
    const rawName = saveName.trim() || `CALC-${Date.now().toString().slice(-3)}`;
    const dupRes = resolveUniquePointName(rawName, points, 1);
    const name = dupRes.name;
    const calc = getActiveCalc();
    const saveC = (v: number) =>
      calc.coordMode === 'round' ? applyRule(v, calc.coord, calc) : Number(v.toFixed(4));
    const saveH = (v: number) =>
      calc.coordMode === 'round' ? applyRule(v, calc.height, calc) : Number(v.toFixed(4));
    onSaveCalculatedPoint({
      name,
      x: saveC(coord.x),
      y: saveC(coord.y),
      z: saveH(coord.z),
      code,
      type: 'stakeout',
    });
    setSaveName(nextCalcPointName(name));
    showNotice(
      dupRes.wasDuplicate
        ? `重複回避: ${rawName}→${name} を測設点として登録しました`
        : `${name} を測設点として登録しました`
    );
  };

  const handleRegisterAreaSplit = (alsoCreateLine: boolean) => {
    if (!splitResult || splitResult.cutSegments.length === 0) return;
    let curPrefix = splitSavePrefix.trim() || 'DIV-1';
    const createdNames: string[] = [];
    const createdPointsInBatch: SurveyPoint[] = [];
    const segEndpointIds: Array<[string, string]> = [];
    const calc = getActiveCalc();
    const saveC = (v: number) =>
      calc.coordMode === 'round' ? applyRule(v, calc.coord, calc) : Number(v.toFixed(4));
    const saveH = (v: number) =>
      calc.coordMode === 'round' ? applyRule(v, calc.height, calc) : Number(v.toFixed(4));

    for (const seg of splitResult.cutSegments) {
      const resolveEndId = (cp: typeof seg.p1): string | null => {
        if (cp.matchedVertexIdx !== undefined && areaPoints[cp.matchedVertexIdx]) {
          return areaPoints[cp.matchedVertexIdx].id;
        }
        const pool = [...points, ...createdPointsInBatch];
        const existingNear = pool.find(
          (p) => Math.hypot(p.x - cp.x, p.y - cp.y) < 0.0005
        );
        if (existingNear) return existingNear.id;

        const ptName = resolveUniquePointName(curPrefix, pool, 1).name;
        const rx = saveC(cp.x);
        const ry = saveC(cp.y);
        const rz = saveH(cp.z);
        const saved = onSaveCalculatedPoint({
          name: ptName,
          x: rx,
          y: ry,
          z: rz,
          code: '面積分割',
          type: 'stakeout',
        });
        createdPointsInBatch.push(
          saved ?? {
            id: `tmp_div_${Date.now()}_${createdPointsInBatch.length}`,
            name: ptName,
            x: rx,
            y: ry,
            z: rz,
            code: '面積分割',
            type: 'stakeout',
            createdAt: new Date().toISOString(),
          }
        );
        createdNames.push(ptName);
        curPrefix = nextCalcPointName(ptName);
        return saved ? saved.id : null;
      };

      const id1 = resolveEndId(seg.p1);
      const id2 = resolveEndId(seg.p2);
      if (id1 && id2 && id1 !== id2) {
        segEndpointIds.push([id1, id2]);
      }
    }

    setSplitSavePrefix(curPrefix);

    if (alsoCreateLine && onCreateLine) {
      segEndpointIds.forEach(([id1, id2], idx) => {
        const suffix = segEndpointIds.length > 1 ? `_${idx + 1}` : '';
        onCreateLine({
          name: `分割線${suffix} (A:${fmtArea(splitResult.areaAM2)}㎡)`,
          style: 'boundary',
          color: splitLineColor,
          pointIds: [id1, id2],
        });
      });
    }

    if (createdNames.length > 0 && alsoCreateLine) {
      showNotice(`交点 ${createdNames.join(', ')} と分割線を登録しました`);
    } else if (createdNames.length > 0) {
      showNotice(`分割交点 ${createdNames.join(', ')} を座標登録しました`);
    } else if (alsoCreateLine && segEndpointIds.length > 0) {
      showNotice('既存頂点を結ぶ分割線をマップに登録しました');
    } else {
      showNotice('新規登録すべき交点はありません（既存頂点と一致）');
    }
  };

  const renderSelect = (
    slot: PickSlot,
    label: string,
    val: string,
    onChange: (v: string) => void
  ) => {
    const isActive = activePickSlot === slot;
    return (
      <div>
        <div className="flex items-center justify-between gap-1 mb-0.5">
          <label className="text-[10.5px] font-semibold text-slate-600 truncate">{label}</label>
          <button
            type="button"
            onClick={() => setActivePickSlot(slot)}
            className={`px-1.5 py-0.5 rounded text-[9.5px] font-extrabold border flex items-center gap-0.5 transition-colors whitespace-nowrap shrink-0 ${
              isActive
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                : 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-amber-50'
            }`}
          >
            <MousePointerClick className="w-2.5 h-2.5" />
            <span>{isActive ? '選択中' : '図面'}</span>
          </button>
        </div>
        <select
          value={val}
          onFocus={() => setActivePickSlot(slot)}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full h-9 px-2 rounded-lg border text-xs font-bold text-slate-900 ${
            isActive
              ? 'border-[#CA8A04] bg-[#FEFCE8] ring-2 ring-amber-200'
              : 'border-slate-300 bg-slate-50'
          }`}
        >
          {points.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.code})
            </option>
          ))}
        </select>
      </div>
    );
  };

  if (points.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
        計算に使用できる座標点がありません。「データ交換」または「観測」から点を追加してください。
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col gap-2">
      {/* Calculation Mode Select List + Map Toggle */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="flex-1 min-w-0 flex items-center gap-1.5">
          <label htmlFor="cogo-mode-select" className="text-[11px] font-extrabold text-slate-600 whitespace-nowrap shrink-0">
            計算メニュー
          </label>
          <select
            id="cogo-mode-select"
            aria-label="座標計算メニュー"
            value={mode}
            onChange={(e) =>
              handleModeChange(e.target.value as 'st' | 'four' | 'perp' | 'ext' | 'area')
            }
            className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border-2 border-[#CA8A04] bg-[#FEFCE8] text-xs font-extrabold text-slate-950 shadow-2xs"
          >
            <option value="st">ST・放射計算</option>
            <option value="four">4点交点計算</option>
            <option value="perp">3点垂直 (垂線足)</option>
            <option value="ext">延長・幅員オフセット</option>
            <option value="area">面積・分割計算</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => setShowMap((v) => !v)}
          className={`h-9 px-2.5 rounded-lg border text-xs font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0 ${
            showMap
              ? 'bg-slate-900 border-slate-950 text-[#FEF08A]'
              : 'bg-white border-slate-300 text-slate-800 hover:bg-amber-50'
          }`}
        >
          <MapIcon className="w-3.5 h-3.5" />
          <span>{showMap ? '図面を隠す' : '図面表示'}</span>
        </button>
      </div>

      {/* Main Responsive Split: Map Picker + COGO Form */}
      <div
        className={`flex-1 min-h-0 grid gap-2 ${
          showMap ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'
        }`}
      >
        {showMap && (
          <div className="lg:col-span-6 xl:col-span-7 flex flex-col min-h-[210px] sm:min-h-[260px] lg:min-h-[400px]">
            <SurveyPlanMap
              points={points}
              lines={lines}
              station={station}
              telemetry={telemetry}
              simPrism={simPrism}
              stakeoutTargetId={null}
              isSimulator={isSimulator}
              planeTableOnly={true}
              zone={zone}
              backgroundMap={backgroundMap}
              onChangeBackgroundMap={onChangeBackgroundMap}
              mapOverlay={mapOverlay}
              gisLayers={gisLayers}
              gisMaxDisplaySpanM={gisMaxDisplaySpanM}
              savedAreas={savedAreas}
              hideTopToolbar={true}
              hidePointPopup={true}
              compactToolbar={true}
              pickModeLabel={
                mode === 'area' &&
                showAreaDivider &&
                splitMethod === 'edge_free' &&
                (activePickSlot === 'edge1' || activePickSlot === 'edge2')
                  ? `辺上をタップして [${activePickSlot === 'edge1' ? '端点1' : '端点2'}] の位置を指定`
                  : mode === 'area' && activePickSlot === 'area'
                  ? `図面の点を順にタップして求積頂点を追加/解除 (${areaPoints.length}点選択中)`
                  : `図面の点をタップして [${activeSlotLabel}] に設定`
              }
              onPickPointOnMap={handlePickPointFromMap}
              onPickLocationOnMap={
                mode === 'area' &&
                showAreaDivider &&
                splitMethod === 'edge_free' &&
                (activePickSlot === 'edge1' || activePickSlot === 'edge2')
                  ? handlePickLocationFromMap
                  : undefined
              }
              pickedPointBadges={pickedPointBadges}
              previewLineSegments={previewLineSegments}
              previewPoint={previewPoint}
              onSelectPoint={handlePickPointFromMap}
              onMoveSimPrism={() => {}}
              onAddLine={() => {}}
              className="h-full border-2 border-amber-300 rounded-xl shadow-xs"
            />
          </div>
        )}

        <div
          className={`${
            showMap ? 'lg:col-span-6 xl:col-span-5' : ''
          } relative min-h-0 flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden`}
        >
          <div className="flex-1 overflow-y-auto p-2.5 sm:p-3 space-y-2">
          {mode === 'st' && (
            <>
              <div className="text-[11px] font-bold text-[#92400E]">ST計算 (2点間の方向角・距離)</div>
              <div className="grid grid-cols-2 gap-1.5">
                {renderSelect('p1', '始点 (P1)', p1Id, setP1Id)}
                {renderSelect('p2', '終点 (P2)', p2Id, setP2Id)}
              </div>
              {stResult ? (
                <div className="grid grid-cols-3 gap-1.5 p-2 rounded-lg bg-slate-50 border border-slate-200 font-mono tabular-nums text-xs">
                  <div>
                    <div className="text-[10px] text-slate-500">水平距離 HD</div>
                    <div className="text-sm font-bold text-[#B45309]">
                      {fmtDist(stResult.hd)} m
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">方向角</div>
                    <div className="text-sm font-bold text-slate-900">
                      {formatDMS(stResult.azimuthRad)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">斜距離 SD</div>
                    <div className="text-sm font-bold text-slate-900">{fmtDist(stResult.sd)} m</div>
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-slate-500">異なる2点を選択すると方向角・距離を算出します</div>
              )}

              {/* 放射新点計算 */}
              <div className="pt-2 border-t border-slate-200 space-y-1.5">
                <div className="text-[11px] font-bold text-[#92400E]">
                  P1からの放射新点算出 (方向角・HD → 座標登録)
                </div>
                <div className="grid grid-cols-5 gap-1 text-xs">
                  <div>
                    <label className="block text-[10px] text-slate-500">度</label>
                    <input
                      type="number"
                      value={radDeg}
                      onChange={(e) => setRadDeg(e.target.value)}
                      className="w-full h-8 px-1 rounded-lg border border-slate-300 font-mono tabular-nums text-center font-bold text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">分</label>
                    <input
                      type="number"
                      value={radMin}
                      onChange={(e) => setRadMin(e.target.value)}
                      className="w-full h-8 px-1 rounded-lg border border-slate-300 font-mono tabular-nums text-center font-bold text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">秒</label>
                    <input
                      type="number"
                      value={radSec}
                      onChange={(e) => setRadSec(e.target.value)}
                      className="w-full h-8 px-1 rounded-lg border border-slate-300 font-mono tabular-nums text-center font-bold text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">HD(m)</label>
                    <input
                      type="number"
                      step="0.001"
                      value={radHd}
                      onChange={(e) => setRadHd(e.target.value)}
                      className="w-full h-8 px-1.5 rounded-lg border border-slate-300 font-mono tabular-nums text-right font-bold text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">dZ(m)</label>
                    <input
                      type="number"
                      step="0.001"
                      value={radDz}
                      onChange={(e) => setRadDz(e.target.value)}
                      className="w-full h-8 px-1.5 rounded-lg border border-slate-300 font-mono tabular-nums text-right font-bold text-xs"
                    />
                  </div>
                </div>
                {radialResult && (
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                    <div className="font-mono text-[11.5px] font-bold text-slate-900">
                      算出座標: X {fmtCoord(radialResult.x)} · Y {fmtCoord(radialResult.y)}
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={saveName}
                        onChange={(e) => setSaveName(e.target.value)}
                        className="flex-1 h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold"
                      />
                      <button
                        type="button"
                        onClick={() => handleSave(radialResult, '放射計算')}
                        className="min-h-[32px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>座標登録</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {mode === 'four' && (
            <>
              <div className="text-[11px] font-bold text-slate-700">
                直線(P1–P2) と 直線(P3–P4) の交点を算出
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {renderSelect('p1', '線1 始点 (P1)', p1Id, setP1Id)}
                {renderSelect('p2', '線1 終点 (P2)', p2Id, setP2Id)}
                {renderSelect('p3', '線2 始点 (P3)', p3Id, setP3Id)}
                {renderSelect('p4', '線2 終点 (P4)', p4Id, setP4Id)}
              </div>
              {fourPtResult ? (
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="font-mono tabular-nums text-[11.5px] font-bold text-slate-900">
                    交点座標: X {fmtCoord(fourPtResult.x)} · Y {fmtCoord(fourPtResult.y)}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={saveName}
                      onChange={(e) => setSaveName(e.target.value)}
                      className="flex-1 h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => handleSave(fourPtResult, '4点交点')}
                      className="min-h-[32px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>座標登録</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-amber-600">2直線が平行のため交点がありません</div>
              )}
            </>
          )}

          {mode === 'perp' && (
            <>
              <div className="text-[11px] font-bold text-slate-700">
                点 P3 から 直線(P1–P2) へ下ろした垂線の足を算出
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {renderSelect('p1', '基準 P1', p1Id, setP1Id)}
                {renderSelect('p2', '基準 P2', p2Id, setP2Id)}
                <div className="col-span-2 sm:col-span-1">
                  {renderSelect('p3', '対象点 P3', p3Id, setP3Id)}
                </div>
              </div>
              {perpResult && (
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="font-mono tabular-nums text-[11px] text-slate-700">
                    P1からの距離: {fmtDist(perpResult.distFromP1)}m · 離れ:{' '}
                    {perpResult.offsetRight >= 0 ? '右 ' : '左 '}
                    {fmtDist(Math.abs(perpResult.offsetRight))}m
                  </div>
                  <div className="font-mono tabular-nums text-[11.5px] font-bold text-slate-900">
                    垂線足: X {fmtCoord(perpResult.x)} · Y {fmtCoord(perpResult.y)}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={saveName}
                      onChange={(e) => setSaveName(e.target.value)}
                      className="flex-1 h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => handleSave(perpResult, '3点垂直')}
                      className="min-h-[32px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>座標登録</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {mode === 'ext' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-[11px] font-bold text-slate-700">
                  P1→P2 方向の延長距離・幅員オフセット点を算出
                </span>
                <div className="inline-flex rounded-lg bg-slate-200 p-0.5 border border-slate-300">
                  <button
                    type="button"
                    onClick={() => setExtOrigin('p1')}
                    className={`px-2 py-0.5 rounded text-[11px] font-extrabold whitespace-nowrap ${
                      extOrigin === 'p1'
                        ? 'bg-[#FACC15] text-slate-950 shadow-2xs'
                        : 'text-slate-600'
                    }`}
                  >
                    P1から延長
                  </button>
                  <button
                    type="button"
                    onClick={() => setExtOrigin('p2')}
                    className={`px-2 py-0.5 rounded text-[11px] font-extrabold whitespace-nowrap ${
                      extOrigin === 'p2'
                        ? 'bg-[#FACC15] text-slate-950 shadow-2xs'
                        : 'text-slate-600'
                    }`}
                  >
                    P2から延長
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {renderSelect('p1', '基点 P1', p1Id, setP1Id)}
                {renderSelect('p2', '方向点 P2', p2Id, setP2Id)}
                <div>
                  <label className="block text-[10.5px] text-slate-500 mb-0.5">
                    {extOrigin === 'p2' ? 'P2からの延長距離 (m)' : 'P1からの距離 (m)'}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={distAlong}
                    onChange={(e) => setDistAlong(e.target.value)}
                    className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-slate-50 font-mono tabular-nums text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] text-slate-500 mb-0.5">
                    幅員オフセット (+右/-左 m)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={offsetRight}
                    onChange={(e) => setOffsetRight(e.target.value)}
                    className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-slate-50 font-mono tabular-nums text-xs font-bold"
                  />
                </div>
              </div>
              {(() => {
                const dVal = parseFloat(distAlong) || 0;
                const sVal = parseFloat(offsetRight) || 0;
                const baseLen = p1 && p2 ? Math.hypot(p2.x - p1.x, p2.y - p1.y) : 0;
                const fromP2 = extOrigin === 'p2';
                const W = 380;
                const H = 192;
                const y0 = 96;

                // Dynamic horizontal spacing so the diagram fills the full width cleanly
                let p1x = 58;
                let p2x = 202;
                let ex = 318;
                if (dVal === 0) {
                  p1x = 76;
                  p2x = 304;
                  ex = fromP2 ? p2x : p1x;
                } else if (!fromP2 && dVal > 0) {
                  if (baseLen > 0 && dVal <= baseLen) {
                    p1x = 52;
                    p2x = 324;
                    const ratio = Math.max(0.24, Math.min(0.76, dVal / baseLen));
                    ex = p1x + (p2x - p1x) * ratio;
                  } else {
                    p1x = 46;
                    p2x = 186;
                    ex = 324;
                  }
                } else if (!fromP2 && dVal < 0) {
                  p1x = 176;
                  p2x = 326;
                  ex = 52;
                } else if (fromP2 && dVal > 0) {
                  p1x = 46;
                  p2x = 186;
                  ex = 324;
                } else {
                  // fromP2 && dVal < 0
                  if (baseLen > 0 && Math.abs(dVal) <= baseLen) {
                    p1x = 52;
                    p2x = 324;
                    const ratio = Math.max(0.24, Math.min(0.76, Math.abs(dVal) / baseLen));
                    ex = p2x - (p2x - p1x) * ratio;
                  } else {
                    p1x = 176;
                    p2x = 326;
                    ex = 52;
                  }
                }

                const ox = fromP2 ? p2x : p1x;
                const hasExt = Math.abs(ex - ox) > 2;
                const hasSide = Math.abs(sVal) > 0.0001;
                const offsetUp = sVal < 0;
                const cy = !hasSide ? y0 : offsetUp ? 48 : 144;

                // Dedicated outer CAD dimension track for P1-P2 so it never collides with extension/offset labels
                const dimY = offsetUp ? 168 : 26;
                const baseMidX = (p1x + p2x) / 2;
                const baseLabel = baseLen > 0 ? `${fmtDist(baseLen)}m` : 'P1-P2';
                const basePillW = Math.max(66, baseLabel.length * 8.4 + 18);

                // Extension distance pill sits on the opposite side of baseline from offset
                const extMidXRaw = (ox + ex) / 2;
                const extLabel = `${dVal >= 0 ? '+' : ''}${fmtDist(dVal)}m`;
                const extPillW = Math.max(62, extLabel.length * 8.4 + 18);
                const extMidX = Math.max(extPillW / 2 + 8, Math.min(W - extPillW / 2 - 8, extMidXRaw));
                const extPillY = offsetUp ? y0 + 28 : y0 - 28;

                // Offset distance pill automatically flips left if near right edge
                const sideLabel = `${sVal > 0 ? '右' : '左'} ${fmtDist(Math.abs(sVal))}m`;
                const sidePillW = Math.max(72, sideLabel.length * 8.4 + 20);
                const sideOnLeft = ex + sidePillW + 16 > W;
                const sidePillX = sideOnLeft ? ex - sidePillW - 10 : ex + 10;
                const sideMidY = (y0 + cy) / 2;

                // Node labels sit clear of the offset vertical line and extension pill
                const nodeLblY = offsetUp ? y0 - 15 : y0 + 24;
                const p1NearEx = hasSide && Math.abs(ex - p1x) < 56;
                const p2NearEx = hasSide && Math.abs(ex - p2x) < 56;
                const p1LblAnchor: 'middle' | 'end' | 'start' = p1NearEx
                  ? ex >= p1x ? 'end' : 'start'
                  : 'middle';
                const p1LblX = p1NearEx ? (ex >= p1x ? p1x - 10 : p1x + 10) : p1x;
                const p2LblAnchor: 'middle' | 'end' | 'start' = p2NearEx
                  ? ex <= p2x ? 'start' : 'end'
                  : 'middle';
                const p2LblX = p2NearEx ? (ex <= p2x ? p2x + 10 : p2x - 10) : p2x;

                // Target label placement avoids edge clipping and overlapping origin node label
                const targetLblY =
                  !hasSide && !hasExt
                    ? offsetUp
                      ? y0 + 26
                      : y0 - 16
                    : offsetUp
                    ? cy - 13
                    : cy + 22;
                const targetLblAnchor: 'middle' | 'end' | 'start' =
                  ex > W - 46 ? 'end' : ex < 46 ? 'start' : 'middle';
                const targetLblX = ex > W - 46 ? ex + 6 : ex < 46 ? ex - 6 : ex;

                const dirSign = ex >= ox ? 1 : -1;
                const sqSize = 9;
                const sqY = offsetUp ? y0 - sqSize : y0 + sqSize;
                const sqX = ex - dirSign * sqSize;

                return (
                  <div className="w-full rounded-lg border border-slate-200 bg-white overflow-hidden">
                    <svg
                      viewBox={`0 0 ${W} ${H}`}
                      preserveAspectRatio="xMidYMid meet"
                      className="w-full h-auto block"
                    >
                      <defs>
                        <marker
                          id="cogoExtBaseArrow"
                          markerWidth="8"
                          markerHeight="8"
                          refX="7"
                          refY="4"
                          orient="auto"
                        >
                          <path d="M0,0 L8,4 L0,8 Z" fill="#0284C7" />
                        </marker>
                        <marker
                          id="cogoExtDistArrow"
                          markerWidth="7"
                          markerHeight="7"
                          refX="6"
                          refY="3.5"
                          orient="auto"
                        >
                          <path d="M0,0 L7,3.5 L0,7 Z" fill="#D97706" />
                        </marker>
                        <marker
                          id="cogoExtSideArrow"
                          markerWidth="7"
                          markerHeight="7"
                          refX="6"
                          refY="3.5"
                          orient="auto"
                        >
                          <path d="M0,0 L7,3.5 L0,7 Z" fill="#DC2626" />
                        </marker>
                      </defs>

                      {/* Reference axis */}
                      <line x1="0" y1={y0} x2={W} y2={y0} stroke="#E2E8F0" strokeWidth="1.2" strokeDasharray="4 4" />

                      {/* Direction hints */}
                      <text x="10" y="18" fontSize="11.5" fontWeight="800" fill="#64748B">左(−)</text>
                      <text x="10" y={H - 10} fontSize="11.5" fontWeight="800" fill="#64748B">右(+)</text>

                      {/* Dedicated CAD dimension line for P1-P2 base length */}
                      <line x1={p1x} y1={y0} x2={p1x} y2={dimY} stroke="#CBD5E1" strokeWidth="1.1" strokeDasharray="2.5 2.5" />
                      <line x1={p2x} y1={y0} x2={p2x} y2={dimY} stroke="#CBD5E1" strokeWidth="1.1" strokeDasharray="2.5 2.5" />
                      <line x1={p1x} y1={dimY} x2={p2x} y2={dimY} stroke="#0284C7" strokeWidth="1.6" />
                      <circle cx={p1x} cy={dimY} r="2.6" fill="#0284C7" />
                      <circle cx={p2x} cy={dimY} r="2.6" fill="#0284C7" />
                      <rect
                        x={baseMidX - basePillW / 2}
                        y={dimY - 11}
                        width={basePillW}
                        height={22}
                        rx="5"
                        fill="#E0F2FE"
                        stroke="#0284C7"
                        strokeWidth="1.2"
                      />
                      <text
                        x={baseMidX}
                        y={dimY + 4.5}
                        textAnchor="middle"
                        fontSize="12.5"
                        fontWeight="800"
                        fill="#0369A1"
                        className="font-mono tabular-nums"
                      >
                        {baseLabel}
                      </text>

                      {/* Base line P1 -> P2 */}
                      <line
                        x1={p1x}
                        y1={y0}
                        x2={p2x - 8}
                        y2={y0}
                        stroke="#0284C7"
                        strokeWidth="3.6"
                        markerEnd="url(#cogoExtBaseArrow)"
                      />

                      {/* Extension distance segment & non-overlapping pill */}
                      {hasExt && (
                        <>
                          <line
                            x1={ox}
                            y1={y0}
                            x2={ex}
                            y2={y0}
                            stroke="#D97706"
                            strokeWidth="3"
                            strokeDasharray="6 3.5"
                            markerEnd="url(#cogoExtDistArrow)"
                          />
                          <rect
                            x={extMidX - extPillW / 2}
                            y={extPillY - 11}
                            width={extPillW}
                            height={22}
                            rx="5"
                            fill="#FEF3C7"
                            stroke="#D97706"
                            strokeWidth="1.2"
                          />
                          <text
                            x={extMidX}
                            y={extPillY + 4.5}
                            textAnchor="middle"
                            fontSize="12.5"
                            fontWeight="800"
                            fill="#92400E"
                            className="font-mono tabular-nums"
                          >
                            {extLabel}
                          </text>
                        </>
                      )}

                      {/* Right-angle marker + Offset distance segment & pill */}
                      {hasSide && (
                        <>
                          <path
                            d={`M${sqX},${y0} L${sqX},${sqY} L${ex},${sqY}`}
                            fill="none"
                            stroke="#DC2626"
                            strokeWidth="1.5"
                          />
                          <line
                            x1={ex}
                            y1={y0}
                            x2={ex}
                            y2={cy}
                            stroke="#DC2626"
                            strokeWidth="3"
                            strokeDasharray="5 3.5"
                            markerEnd="url(#cogoExtSideArrow)"
                          />
                          <rect
                            x={sidePillX}
                            y={sideMidY - 11}
                            width={sidePillW}
                            height={22}
                            rx="5"
                            fill="#FEE2E2"
                            stroke="#DC2626"
                            strokeWidth="1.2"
                          />
                          <text
                            x={sidePillX + sidePillW / 2}
                            y={sideMidY + 4.5}
                            textAnchor="middle"
                            fontSize="12.5"
                            fontWeight="800"
                            fill="#991B1B"
                            className="font-mono tabular-nums"
                          >
                            {sideLabel}
                          </text>
                        </>
                      )}

                      {/* P1 & P2 nodes and labels */}
                      <circle
                        cx={p1x}
                        cy={y0}
                        r={fromP2 ? 6.5 : 8.5}
                        fill="#0284C7"
                        stroke="#FFFFFF"
                        strokeWidth="2"
                      />
                      <text
                        x={p1LblX}
                        y={nodeLblY}
                        textAnchor={p1LblAnchor}
                        fontSize="13"
                        fontWeight="900"
                        fill="#0F172A"
                        stroke="#FFFFFF"
                        strokeWidth="3.5"
                        paintOrder="stroke"
                      >
                        P1{!fromP2 ? '(基点)' : ''}
                      </text>

                      <circle
                        cx={p2x}
                        cy={y0}
                        r={fromP2 ? 8.5 : 6.5}
                        fill="#16A34A"
                        stroke="#FFFFFF"
                        strokeWidth="2"
                      />
                      <text
                        x={p2LblX}
                        y={nodeLblY}
                        textAnchor={p2LblAnchor}
                        fontSize="13"
                        fontWeight="900"
                        fill="#0F172A"
                        stroke="#FFFFFF"
                        strokeWidth="3.5"
                        paintOrder="stroke"
                      >
                        P2{fromP2 ? '(基点)' : ''}
                      </text>

                      {/* Target calculated point */}
                      <circle cx={ex} cy={cy} r="8" fill="#DC2626" stroke="#FFFFFF" strokeWidth="2" />
                      <circle cx={ex} cy={cy} r="2.6" fill="#FFFFFF" />
                      <text
                        x={targetLblX}
                        y={targetLblY}
                        textAnchor={targetLblAnchor}
                        fontSize="13"
                        fontWeight="900"
                        fill="#991B1B"
                        stroke="#FFFFFF"
                        strokeWidth="3.5"
                        paintOrder="stroke"
                      >
                        算出点
                      </text>
                    </svg>
                  </div>
                );
              })()}
              {extResult && (
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="font-mono text-[11.5px] font-bold text-slate-900">
                    算出座標: X {fmtCoord(extResult.x)} · Y {fmtCoord(extResult.y)}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={saveName}
                      onChange={(e) => setSaveName(e.target.value)}
                      className="flex-1 h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => handleSave(extResult, '延長オフセット')}
                      className="min-h-[32px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>座標登録</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {mode === 'area' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                <span className="font-bold text-slate-700">
                  図面または一覧から点を順にタップ ({areaPoints.length}点)
                </span>
                <div className="flex items-center gap-2">
                  {loadableBoundaryLines.length > 0 && (
                    <select
                      aria-label="既存結線から外周を読込"
                      value=""
                      onChange={(e) => {
                        const ln = loadableBoundaryLines.find((l) => l.id === e.target.value);
                        if (!ln) return;
                        const ordered: string[] = [];
                        for (const pid of ln.pointIds) {
                          if (!points.some((p) => p.id === pid)) continue;
                          if (ordered.length > 0 && pid === ordered[0]) continue;
                          if (!ordered.includes(pid)) ordered.push(pid);
                        }
                        if (ordered.length >= 3) {
                          setAreaIds(ordered);
                          setActivePickSlot('area');
                          const loadedPts = ordered
                            .map((id) => points.find((p) => p.id === id))
                            .filter((p): p is SurveyPoint => !!p);
                          const a = calcPolygonArea(loadedPts);
                          if (a.areaM2 > 0) setSplitTargetAreaInput(fmtArea(a.areaM2 / 2));
                          showNotice(`「${ln.name}」の頂点を読み込みました`);
                        }
                      }}
                      className="h-7 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-700"
                    >
                      <option value="">結線から外周読込...</option>
                      {loadableBoundaryLines.map((ln) => (
                        <option key={ln.id} value={ln.id}>
                          {ln.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {areaIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setAreaIds([]);
                        setShowAreaDivider(false);
                      }}
                      className="text-slate-500 hover:text-red-600 font-semibold"
                    >
                      クリア
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                {points.map((p) => {
                  const idx = areaIds.indexOf(p.id);
                  const selected = idx >= 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setActivePickSlot('area');
                        setAreaIds((prev) =>
                          selected ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                        );
                      }}
                      className={`min-h-[28px] px-2 rounded-md text-[11px] font-mono font-bold border ${
                        selected
                          ? 'bg-[#FACC15] text-slate-950 border-[#CA8A04] font-extrabold'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {selected ? `${idx + 1}. ` : ''}
                      {p.name}
                    </button>
                  );
                })}
              </div>

              <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 font-mono text-xs space-y-1.5">
                <div className="text-[11px] text-slate-500">
                  順路: {areaPoints.map((p) => p.name).join(' → ') || '3点以上を選択'}
                </div>
                <div className="flex items-baseline justify-between pt-0.5">
                  <span className="text-base font-bold text-[#B45309]">
                    {fmtArea(areaResult.areaM2)} m²
                  </span>
                  <span className="text-[11.5px] font-bold text-slate-700">
                    {areaResult.tsubo.toFixed(2)} 坪 · 周長 {fmtDist(areaResult.perimeter)} m
                  </span>
                </div>
                {onCreateLine && areaPoints.length >= 3 && (
                  <div className="space-y-1.5 pt-1 font-sans">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[11px] font-bold text-slate-600">外周線の色</span>
                      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="外周結線カラー">
                        {LINE_COLOR_PRESETS.map((preset) => {
                          const active = (areaLineColor ?? '#DC2626') === preset.hex;
                          return (
                            <button
                              key={preset.hex}
                              type="button"
                              onClick={() => setAreaLineColor(preset.hex)}
                              aria-label={`外周線色: ${preset.label}`}
                              style={{backgroundColor: preset.hex}}
                              className={`w-5 h-5 rounded-md ${preset.swatchClass} border ${
                                active ? 'border-slate-950 ring-2 ring-slate-900 ring-offset-1' : 'border-white/80 opacity-85'
                              }`}
                            />
                          );
                        })}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onCreateLine({
                            name: `求積境界 (${fmtArea(areaResult.areaM2)}㎡)`,
                            style: 'boundary',
                            color: areaLineColor ?? undefined,
                            pointIds: [...areaIds, areaIds[0]],
                          });
                          showNotice('求積外周を現場マップの境界線として登録しました');
                        }}
                        className="w-full min-h-[34px] px-2 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] flex items-center justify-center gap-1"
                      >
                        <GitCommitHorizontal className="w-3.5 h-3.5 shrink-0" />
                        <span>外周境界をマップ登録</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowAreaDivider((v) => !v);
                          if (!splitTargetAreaInput && areaResult.areaM2 > 0) {
                            setSplitTargetAreaInput(fmtArea(areaResult.areaM2 / 2));
                          }
                        }}
                        className={`w-full min-h-[34px] px-2 rounded-lg border font-extrabold text-[11px] flex items-center justify-center gap-1 ${
                          showAreaDivider
                            ? 'bg-blue-600 border-blue-700 text-white'
                            : 'bg-white border-blue-300 text-blue-700 hover:bg-blue-50'
                        }`}
                      >
                        <Scissors className="w-3.5 h-3.5 shrink-0" />
                        <span>{showAreaDivider ? '区域分割を閉じる' : '線を入れて面積分割'}</span>
                      </button>
                    </div>
                  </div>
                )}
                {onSaveArea && areaPoints.length >= 3 && areaResult.areaM2 > 0 && (
                  <div className="flex items-center gap-1.5 pt-1 font-sans border-t border-slate-200">
                    <input
                      type="text"
                      aria-label="保存する面積の名前"
                      placeholder="区域名 (例: A工区)"
                      value={areaNameInput}
                      onChange={(e) => setAreaNameInput(e.target.value)}
                      className="flex-1 min-w-0 h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const finalName = areaNameInput.trim() || `区域-${savedAreas.length + 1}`;
                        onSaveArea({
                          name: finalName,
                          pointIds: [...areaIds],
                          coords: areaPoints.map((pt) => ({x: pt.x, y: pt.y, z: pt.z})),
                          areaM2: areaResult.areaM2,
                          tsubo: areaResult.tsubo,
                          perimeter: areaResult.perimeter,
                          color: areaLineColor ?? '#DC2626',
                        });
                        setAreaNameInput(nextCalcPointName(finalName));
                        showNotice(`面積「${finalName}」(${fmtArea(areaResult.areaM2)} m²) を保存しました`);
                      }}
                      className="min-h-[32px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>面積を保存</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Saved Multiple Areas List */}
              {savedAreas.length > 0 && (
                <div className="rounded-lg bg-white border border-slate-200 overflow-hidden text-xs">
                  <div className="px-2.5 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <span className="font-extrabold text-slate-800">
                      保存済み面積 ({savedAreas.length}件)
                    </span>
                    <span className="font-mono text-[11px] font-bold text-[#B45309] tabular-nums">
                      合計 {fmtArea(savedAreas.reduce((s, a) => s + a.areaM2, 0))} m² (
                      {savedAreas.reduce((s, a) => s + a.tsubo, 0).toFixed(2)}坪)
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200 max-h-40 overflow-y-auto">
                    {savedAreas.map((a) => (
                      <div
                        key={a.id}
                        className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            const validIds = a.pointIds.filter((id) => points.some((p) => p.id === id));
                            if (validIds.length >= 3) {
                              setAreaIds(validIds);
                              if (a.color) setAreaLineColor(a.color);
                              setAreaNameInput(a.name);
                              showNotice(`「${a.name}」を表示・読込しました`);
                            } else {
                              showNotice(`「${a.name}」の頂点が現在の点一覧に見つかりません`);
                            }
                          }}
                          className="min-w-0 flex-1 text-left flex items-center gap-2 hover:bg-amber-50/60 rounded px-1 py-0.5 -mx-1"
                        >
                          <span
                            className="w-3 h-3 rounded-sm shrink-0 border border-slate-400/50"
                            style={{backgroundColor: a.color || '#DC2626'}}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="font-extrabold text-slate-900 truncate">{a.name}</div>
                            <div className="font-mono text-[10.5px] text-slate-600 tabular-nums truncate">
                              {fmtArea(a.areaM2)} m² · {a.tsubo.toFixed(2)}坪 · 周長 {fmtDist(a.perimeter)}m ({a.coords.length}点)
                            </div>
                          </div>
                        </button>
                        {onDeleteArea && (
                          <button
                            type="button"
                            onClick={() => onDeleteArea(a.id)}
                            aria-label={`${a.name}を削除`}
                            className="min-w-[30px] min-h-[30px] flex items-center justify-center text-slate-400 hover:text-red-600 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Closed Area Divider & Target-Area Coordinate Registration */}
              {showAreaDivider && areaPoints.length >= 3 && areaResult.areaM2 > 0 && (
                <div className="p-2.5 rounded-lg border-2 border-blue-200 bg-blue-50/45 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-blue-950 flex items-center gap-1">
                      <Scissors className="w-3.5 h-3.5 text-blue-600" />
                      区域分割・面積指定登録
                    </span>
                    <span className="font-mono text-[11px] font-bold text-slate-600">
                      全 {fmtArea(areaResult.areaM2)} m²
                    </span>
                  </div>

                  {/* Division Method Selector */}
                  <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-slate-200/80">
                    {(
                      [
                        {id: 'parallel', label: '平行線'},
                        {id: 'hinge', label: '頂点回転'},
                        {id: 'two_pt', label: '2点通過'},
                        {id: 'edge_free', label: '辺上任意'},
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setSplitMethod(opt.id);
                          setSplitEdgeAdjustMsg(null);
                          setActivePickSlot(
                            opt.id === 'two_pt'
                              ? 'split1'
                              : opt.id === 'edge_free'
                              ? 'edge1'
                              : 'area'
                          );
                        }}
                        className={`min-h-[30px] rounded-md text-[11px] font-extrabold transition-colors whitespace-nowrap ${
                          splitMethod === opt.id
                            ? 'bg-blue-600 text-white shadow-2xs'
                            : 'text-slate-700 hover:bg-white/70'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {splitMethod === 'parallel' && (
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                            基準辺 (平行移動元)
                          </label>
                          <select
                            value={splitBaseEdgeIdx}
                            onChange={(e) => setSplitBaseEdgeIdx(Number(e.target.value))}
                            className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white font-bold text-xs"
                          >
                            {areaPoints.map((a, idx) => {
                              const b = areaPoints[(idx + 1) % areaPoints.length];
                              const len = Math.hypot(b.x - a.x, b.y - a.y);
                              return (
                                <option key={`${a.id}_${idx}`} value={idx}>
                                  {a.name} → {b.name} ({fmtDist(len)}m)
                                </option>
                              );
                            })}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                            区域 A の側
                          </label>
                          <div className="grid grid-cols-2 gap-1">
                            <button
                              type="button"
                              onClick={() => setSplitParallelSide('baseline')}
                              className={`h-8 rounded-lg border text-[11px] font-extrabold ${
                                splitParallelSide === 'baseline'
                                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                  : 'bg-white border-slate-300 text-slate-700'
                              }`}
                            >
                              基準辺側
                            </button>
                            <button
                              type="button"
                              onClick={() => setSplitParallelSide('opposite')}
                              className={`h-8 rounded-lg border text-[11px] font-extrabold ${
                                splitParallelSide === 'opposite'
                                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                  : 'bg-white border-slate-300 text-slate-700'
                              }`}
                            >
                              反対側
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSplitParallelMode('area')}
                          className={`min-h-[30px] rounded-lg border text-[11px] font-extrabold ${
                            splitParallelMode === 'area'
                              ? 'bg-slate-900 border-slate-950 text-[#FEF08A]'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          面積を指定して分割
                        </button>
                        <button
                          type="button"
                          onClick={() => setSplitParallelMode('distance')}
                          className={`min-h-[30px] rounded-lg border text-[11px] font-extrabold ${
                            splitParallelMode === 'distance'
                              ? 'bg-slate-900 border-slate-950 text-[#FEF08A]'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          平行距離を指定 (m)
                        </button>
                      </div>

                      {splitParallelMode === 'area' ? (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <label className="text-[10.5px] font-bold text-slate-600">
                              区域 A 目標面積 (m²)
                            </label>
                            <div className="flex items-center gap-1">
                              {[
                                {label: '1/3', frac: 1 / 3},
                                {label: '1/2', frac: 0.5},
                                {label: '2/3', frac: 2 / 3},
                              ].map((q) => (
                                <button
                                  key={q.label}
                                  type="button"
                                  onClick={() =>
                                    setSplitTargetAreaInput(fmtArea(areaResult.areaM2 * q.frac))
                                  }
                                  className="px-2 py-0.5 rounded bg-white border border-blue-300 text-blue-700 font-bold text-[10px] hover:bg-blue-50"
                                >
                                  {q.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          <input
                            type="number"
                            step="0.01"
                            value={splitTargetAreaInput}
                            onChange={(e) => setSplitTargetAreaInput(e.target.value)}
                            className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-xs text-right"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                            基準辺からの平行距離 (m)
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            value={splitParallelDist}
                            onChange={(e) => setSplitParallelDist(e.target.value)}
                            className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-xs text-right"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {splitMethod === 'hinge' && (
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                            固定頂点 (支点)
                          </label>
                          <select
                            value={splitHingeIdx}
                            onChange={(e) => setSplitHingeIdx(Number(e.target.value))}
                            className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white font-bold text-xs"
                          >
                            {areaPoints.map((pt, idx) => (
                              <option key={`${pt.id}_hinge_${idx}`} value={idx}>
                                {idx + 1}. {pt.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                            区域 A の側
                          </label>
                          <div className="grid grid-cols-2 gap-1">
                            <button
                              type="button"
                              onClick={() => setSplitHingeSide('cw')}
                              className={`h-8 rounded-lg border text-[11px] font-extrabold ${
                                splitHingeSide === 'cw'
                                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                  : 'bg-white border-slate-300 text-slate-700'
                              }`}
                            >
                              時計回り側
                            </button>
                            <button
                              type="button"
                              onClick={() => setSplitHingeSide('ccw')}
                              className={`h-8 rounded-lg border text-[11px] font-extrabold ${
                                splitHingeSide === 'ccw'
                                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                  : 'bg-white border-slate-300 text-slate-700'
                              }`}
                            >
                              反時計側
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSplitHingeMode('area')}
                          className={`min-h-[30px] rounded-lg border text-[11px] font-extrabold ${
                            splitHingeMode === 'area'
                              ? 'bg-slate-900 border-slate-950 text-[#FEF08A]'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          面積を指定して分割
                        </button>
                        <button
                          type="button"
                          onClick={() => setSplitHingeMode('angle')}
                          className={`min-h-[30px] rounded-lg border text-[11px] font-extrabold ${
                            splitHingeMode === 'angle'
                              ? 'bg-slate-900 border-slate-950 text-[#FEF08A]'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          内角で分割線確認 (°)
                        </button>
                      </div>

                      {splitHingeMode === 'area' ? (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <label className="text-[10.5px] font-bold text-slate-600">
                              区域 A 目標面積 (m²)
                            </label>
                            <div className="flex items-center gap-1">
                              {[
                                {label: '1/3', frac: 1 / 3},
                                {label: '1/2', frac: 0.5},
                                {label: '2/3', frac: 2 / 3},
                              ].map((q) => (
                                <button
                                  key={q.label}
                                  type="button"
                                  onClick={() =>
                                    setSplitTargetAreaInput(fmtArea(areaResult.areaM2 * q.frac))
                                  }
                                  className="px-2 py-0.5 rounded bg-white border border-blue-300 text-blue-700 font-bold text-[10px] hover:bg-blue-50"
                                >
                                  {q.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          <input
                            type="number"
                            step="0.01"
                            value={splitTargetAreaInput}
                            onChange={(e) => setSplitTargetAreaInput(e.target.value)}
                            className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-xs text-right"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                            内角オフセット (°)
                          </label>
                          <input
                            type="number"
                            step="1"
                            value={splitHingeAngleDeg}
                            onChange={(e) => setSplitHingeAngleDeg(e.target.value)}
                            className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-xs text-right"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {splitMethod === 'two_pt' && (
                    <div className="grid grid-cols-2 gap-1.5">
                      {renderSelect('split1', '分割線 通過点 1', splitPt1Id, setSplitPt1Id)}
                      {renderSelect('split2', '分割線 通過点 2', splitPt2Id, setSplitPt2Id)}
                    </div>
                  )}

                  {splitMethod === 'edge_free' && (
                    <div className="space-y-2">
                      <div className="rounded-lg bg-amber-50/80 border border-amber-200 px-2 py-1 text-[10.5px] font-semibold text-amber-900">
                        図面上の辺を直接タップするか、下のスライダー・距離入力で任意の位置を指定できます。目標面積で端点を自動調整することも可能です。
                      </div>

                      {(['edge1', 'edge2'] as const).map((slot) => {
                        const isE1 = slot === 'edge1';
                        const ref = isE1 ? splitEdge1 : splitEdge2;
                        const setRef = isE1 ? setSplitEdge1 : setSplitEdge2;
                        const eIdx = ref.edgeIdx % areaPoints.length;
                        const ptA = areaPoints[eIdx];
                        const ptB = areaPoints[(eIdx + 1) % areaPoints.length];
                        const edgeLen = Math.hypot(ptB.x - ptA.x, ptB.y - ptA.y);
                        const distFromStart = ref.t * edgeLen;
                        const isPicking = activePickSlot === slot;
                        return (
                          <div
                            key={slot}
                            className={`rounded-lg border p-2 space-y-1.5 bg-white ${
                              isPicking
                                ? 'border-[#CA8A04] ring-1 ring-amber-300'
                                : 'border-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span
                                className={`text-[11px] font-extrabold ${
                                  isE1 ? 'text-amber-700' : 'text-emerald-700'
                                }`}
                              >
                                {isE1 ? '端点 1 (始端)' : '端点 2 (終端)'}
                              </span>
                              <button
                                type="button"
                                onClick={() => setActivePickSlot(slot)}
                                className={`px-2 py-0.5 rounded text-[10px] font-extrabold border flex items-center gap-0.5 whitespace-nowrap ${
                                  isPicking
                                    ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                    : 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-amber-50'
                                }`}
                              >
                                <MousePointerClick className="w-3 h-3" />
                                <span>{isPicking ? '辺タップ受付中' : '図面の辺をタップ'}</span>
                              </button>
                            </div>

                            <select
                              value={eIdx}
                              onChange={(e) => {
                                setRef({edgeIdx: Number(e.target.value), t: 0.5});
                                setSplitEdgeAdjustMsg(null);
                              }}
                              className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-slate-50 font-bold text-xs"
                            >
                              {areaPoints.map((a, idx) => {
                                const b = areaPoints[(idx + 1) % areaPoints.length];
                                const len = Math.hypot(b.x - a.x, b.y - a.y);
                                return (
                                  <option key={`${slot}_${a.id}_${idx}`} value={idx}>
                                    辺 {idx + 1}: {a.name} → {b.name} ({fmtDist(len)}m)
                                  </option>
                                );
                              })}
                            </select>

                            <div className="flex items-center gap-2">
                              <input
                                type="range"
                                min={0}
                                max={1000}
                                value={Math.round(ref.t * 1000)}
                                onChange={(e) => {
                                  setRef({
                                    edgeIdx: eIdx,
                                    t: Math.max(0, Math.min(1, Number(e.target.value) / 1000)),
                                  });
                                  setSplitEdgeAdjustMsg(null);
                                }}
                                className="flex-1 accent-blue-600 h-2"
                                aria-label={`${isE1 ? '端点1' : '端点2'} 辺上の位置`}
                              />
                              <span className="w-12 text-right font-mono text-[10.5px] font-bold text-slate-600 tabular-nums">
                                {(ref.t * 100).toFixed(1)}%
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1">
                              <span className="text-[10px] font-bold text-slate-500 whitespace-nowrap">
                                {ptA.name}から
                              </span>
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                max={Number(edgeLen.toFixed(4))}
                                value={Number(distFromStart.toFixed(3))}
                                onChange={(e) => {
                                  const d = parseFloat(e.target.value);
                                  if (Number.isFinite(d) && edgeLen > 1e-6) {
                                    setRef({
                                      edgeIdx: eIdx,
                                      t: Math.max(0, Math.min(1, d / edgeLen)),
                                    });
                                    setSplitEdgeAdjustMsg(null);
                                  }
                                }}
                                className="w-20 h-7 px-1.5 rounded border border-slate-300 bg-white font-mono text-xs font-bold text-right"
                              />
                              <span className="text-[10px] text-slate-500">m</span>
                              <div className="flex items-center gap-0.5 ml-auto">
                                {[
                                  {label: '始点', nextT: 0},
                                  {label: '中点', nextT: 0.5},
                                  {label: '終点', nextT: 1},
                                ].map((preset) => (
                                  <button
                                    key={preset.label}
                                    type="button"
                                    onClick={() => {
                                      setRef({edgeIdx: eIdx, t: preset.nextT});
                                      setSplitEdgeAdjustMsg(null);
                                    }}
                                    className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[10px] font-bold text-slate-700"
                                  >
                                    {preset.label}
                                  </button>
                                ))}
                                {([-0.1, 0.1] as const).map((delta) => (
                                  <button
                                    key={delta}
                                    type="button"
                                    onClick={() => {
                                      if (edgeLen <= 1e-6) return;
                                      const nextD = Math.max(
                                        0,
                                        Math.min(edgeLen, distFromStart + delta)
                                      );
                                      setRef({edgeIdx: eIdx, t: nextD / edgeLen});
                                      setSplitEdgeAdjustMsg(null);
                                    }}
                                    className="px-1.5 py-0.5 rounded bg-white hover:bg-blue-50 border border-blue-200 text-[10px] font-mono font-bold text-blue-700"
                                  >
                                    {delta > 0 ? '+0.1' : '-0.1'}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {/* Target Area Auto-Adjustment along Either Edge */}
                      <div className="rounded-lg border border-blue-200 bg-white p-2 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="text-[11px] font-extrabold text-blue-950">
                            目標面積に合わせて調整 (区域A)
                          </span>
                          <div className="flex items-center gap-1">
                            {[
                              {label: '1/3', frac: 1 / 3},
                              {label: '1/2', frac: 0.5},
                              {label: '2/3', frac: 2 / 3},
                            ].map((q) => (
                              <button
                                key={q.label}
                                type="button"
                                onClick={() => {
                                  setSplitTargetAreaInput(fmtArea(areaResult.areaM2 * q.frac));
                                  setSplitEdgeAdjustMsg(null);
                                }}
                                className="px-2 py-0.5 rounded bg-white border border-blue-300 text-blue-700 font-bold text-[10px] hover:bg-blue-50"
                              >
                                {q.label}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() =>
                                setSplitEdgeSide((s) => (s === 'side1' ? 'side2' : 'side1'))
                              }
                              className="px-2 py-0.5 rounded bg-[#FEF9C3] border border-[#CA8A04] text-slate-900 font-extrabold text-[10px]"
                            >
                              A⇄B切替
                            </button>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            step="0.01"
                            value={splitTargetAreaInput}
                            onChange={(e) => {
                              setSplitTargetAreaInput(e.target.value);
                              setSplitEdgeAdjustMsg(null);
                            }}
                            className="flex-1 h-8 px-2 rounded-lg border border-slate-300 bg-slate-50 font-mono font-bold text-xs text-right"
                          />
                          <span className="text-[11px] font-bold text-slate-600">m²</span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleAdjustEdgeEndpoint('edge1')}
                            className="min-h-[32px] px-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-[11px]"
                          >
                            端点1を辺上で調整
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAdjustEdgeEndpoint('edge2')}
                            className="min-h-[32px] px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[11px]"
                          >
                            端点2を辺上で調整
                          </button>
                        </div>
                        {splitEdgeAdjustMsg && (
                          <div className="rounded-md bg-amber-50 border border-amber-300 px-2 py-1 text-[10.5px] font-bold text-amber-900">
                            {splitEdgeAdjustMsg}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Split Readout & Coordinate Registration */}
                  {splitResult && splitResult.cutSegments.length > 0 ? (
                    <div className="rounded-lg bg-white border border-blue-200 p-2 space-y-1.5">
                      {splitResult.metaLabel && (
                        <div className="text-[11px] font-bold text-blue-800">{splitResult.metaLabel}</div>
                      )}
                      <div className="grid grid-cols-2 gap-1.5 font-mono tabular-nums">
                        <div className="p-1.5 rounded-lg bg-blue-50 border border-blue-200">
                          <div className="text-[10px] font-sans font-bold text-blue-700">
                            区域 A ({((splitResult.areaAM2 / splitResult.totalAreaM2) * 100).toFixed(1)}%)
                          </div>
                          <div className="text-xs font-extrabold text-blue-950">
                            {fmtArea(splitResult.areaAM2)} m²
                          </div>
                          <div className="text-[10px] text-slate-600">
                            {splitResult.areaATsubo.toFixed(2)} 坪
                          </div>
                        </div>
                        <div className="p-1.5 rounded-lg bg-slate-50 border border-slate-200">
                          <div className="text-[10px] font-sans font-bold text-slate-600">
                            区域 B ({((splitResult.areaBM2 / splitResult.totalAreaM2) * 100).toFixed(1)}%)
                          </div>
                          <div className="text-xs font-extrabold text-slate-900">
                            {fmtArea(splitResult.areaBM2)} m²
                          </div>
                          <div className="text-[10px] text-slate-600">
                            {splitResult.areaBTsubo.toFixed(2)} 坪
                          </div>
                        </div>
                      </div>

                      <div className="space-y-0.5 font-mono text-[10.5px] bg-slate-50 rounded-lg p-1.5 border border-slate-200">
                        {splitResult.cutSegments.map((seg, i) => (
                          <div key={i} className="space-y-0.5">
                            <div className="font-bold text-slate-700">
                              分割線{splitResult.cutSegments.length > 1 ? i + 1 : ''}: 長さ {fmtDist(seg.length)}m · 方向角{' '}
                              {formatDMS(seg.azimuthRad)}
                            </div>
                            <div className="text-slate-600">
                              交点1:{' '}
                              {seg.p1.matchedVertexIdx !== undefined && areaPoints[seg.p1.matchedVertexIdx]
                                ? `既存点 ${areaPoints[seg.p1.matchedVertexIdx].name}`
                                : `X ${fmtCoord(seg.p1.x)} · Y ${fmtCoord(seg.p1.y)}`}
                            </div>
                            <div className="text-slate-600">
                              交点2:{' '}
                              {seg.p2.matchedVertexIdx !== undefined && areaPoints[seg.p2.matchedVertexIdx]
                                ? `既存点 ${areaPoints[seg.p2.matchedVertexIdx].name}`
                                : `X ${fmtCoord(seg.p2.x)} · Y ${fmtCoord(seg.p2.y)}`}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10.5px] font-bold text-slate-600">登録点名</span>
                            <input
                              type="text"
                              value={splitSavePrefix}
                              onChange={(e) => setSplitSavePrefix(e.target.value)}
                              className="w-20 h-7 px-2 rounded-md border border-slate-300 bg-white font-mono font-bold text-xs"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="分割線の色">
                            <span className="text-[10.5px] font-bold text-slate-600 mr-0.5">線色</span>
                            {LINE_COLOR_PRESETS.map((preset) => {
                              const active = splitLineColor === preset.hex;
                              return (
                                <button
                                  key={preset.hex}
                                  type="button"
                                  onClick={() => setSplitLineColor(preset.hex)}
                                  aria-label={`分割線色: ${preset.label}`}
                                  style={{backgroundColor: preset.hex}}
                                  className={`w-5 h-5 rounded-md ${preset.swatchClass} border ${
                                    active ? 'border-slate-950 ring-2 ring-slate-900 ring-offset-1' : 'border-white/80 opacity-85'
                                  }`}
                                />
                              );
                            })}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleRegisterAreaSplit(false)}
                            className="min-h-[34px] px-2 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] flex items-center justify-center gap-1"
                          >
                            <Plus className="w-3.5 h-3.5 shrink-0" />
                            <span>分割交点を座標登録</span>
                          </button>
                          {onCreateLine && (
                            <button
                              type="button"
                              onClick={() => handleRegisterAreaSplit(true)}
                              className="min-h-[34px] px-2 rounded-lg bg-blue-600 hover:bg-blue-700 border border-blue-700 text-white font-extrabold text-[11px] flex items-center justify-center gap-1"
                            >
                              <GitCommitHorizontal className="w-3.5 h-3.5 shrink-0" />
                              <span>座標＋分割線を登録</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                      {splitMethod !== 'two_pt' &&
                      ((splitMethod === 'parallel' && splitParallelMode === 'area') ||
                        (splitMethod === 'hinge' && splitHingeMode === 'area'))
                        ? `目標面積は 0 〜 ${fmtArea(areaResult.areaM2)} m² の範囲で指定してください`
                        : 'この位置では閉合区域と分割線が交差しません（距離・点を見直してください）'}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          </div>

          {savedNotice && (
            <div className="pointer-events-none absolute bottom-2 left-3 right-3 z-20 flex items-center gap-1.5 p-2.5 rounded-xl bg-emerald-50/95 border border-emerald-200 text-xs font-bold text-emerald-700 shadow-md">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
