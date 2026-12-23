import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  AlignJustify,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  LocateFixed,
  Minus,
  Navigation,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  BackgroundMapType,
  BluetoothShutterConfig,
  CadMemo,
  CadStructure,
  CrossSectionRecord,
  CrossSectionSample,
  EdmMode,
  JobPhoto,
  MapOverlayConfig,
  PrismPreset,
  RawObservation,
  S5Telemetry,
  SoundSettings,
  StationSetup,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {computeSequentialMerge} from '../utils/elevationUnification';
import {calcPointFromPolar, formatDMS, stepPointName} from '../utils/surveyMath';
import {fmtCoord, fmtDist, fmtHeight} from '../utils/rounding';
import {
  hasPointElevation,
  isHashNamedPoint,
  isObservedSurveyPoint,
} from '../utils/pointVisibility';
import {matchRemoteBinding} from '../utils/remoteShutter';
import {playErrorBeep, playSuccessBeep} from '../utils/soundEngine';
import {BACKGROUND_MAP_OPTIONS, SurveyPlanMap} from './SurveyPlanMap';
import {ConfirmDialog} from './ConfirmDialog';

export interface RadialCrossStudioProps {
  points: SurveyPoint[];
  lines?: SurveyLine[];
  observations?: RawObservation[];
  memos?: CadMemo[];
  structures?: CadStructure[];
  photos?: JobPhoto[];
  station: StationSetup;
  stationHistory?: StationSetup[];
  telemetry: S5Telemetry;
  simPrism?: {x: number; y: number; z: number};
  scaleFactor: number;
  selectedPrism: PrismPreset;
  ht: number;
  htUnset?: boolean;
  zone?: number;
  curvatureRefraction?: boolean;
  isSimulator?: boolean;
  backgroundMap?: BackgroundMapType;
  onChangeBackgroundMap?: (bg: BackgroundMapType) => void;
  mapOverlay?: MapOverlayConfig | null;
  soundSettings?: SoundSettings;
  shutterConfig: BluetoothShutterConfig;
  isStationReady: boolean;
  defaultTwoFace?: boolean;
  showElectronicLevel?: boolean;
  onOpenElectronicLevel?: () => void;
  onSetEdmMode?: (mode: EdmMode) => void;
  onReleaseTracking?: () => Promise<boolean | void> | void;
  verifyBacksight?: {
    backsightName: string;
    stationSessionId?: string;
    targetX?: number;
    targetY?: number;
    targetZ?: number;
  } | null;
  onSkipVerifyBacksight?: () => void;

  // Radial-specific state passed from CrossSectionPanel
  samples: CrossSectionSample[];
  records: CrossSectionRecord[];
  pointName: string;
  onChangePointName: (name: string) => void;
  kinds: string[];
  selectedKind: string;
  onChangeSelectedKind: (kind: string) => void;
  customKind: string;
  onChangeCustomKind: (text: string) => void;
  labelMode: 'name' | 'elevation';
  onChangeLabelMode: (mode: 'name' | 'elevation') => void;
  kbmState: {
    targetType: 'sample' | 'station' | 'point';
    targetId: string;
    pointName: string;
    benchmarkZ: number;
    appliedDeltaZ: number;
  } | null;
  seqMerge: ReturnType<typeof computeSequentialMerge>;
  hiddenStationKeys: string[];
  onToggleStationVisibility: (stationKey: string) => void;
  onShowAllStations: () => void;
  hideNoElevation?: boolean;
  onToggleHideNoElevation?: () => void;
  hideObservedPoints?: boolean;
  onToggleHideObservedPoints?: () => void;
  showHashPoints?: boolean;

  // Actions
  onBack: () => void;
  onOpenStationSetup: () => void;
  onMoveStation: () => void;
  onOpenTargetConfig?: () => void;
  onOpenKbm: (targetType?: 'sample' | 'station' | 'point', targetId?: string) => void;
  onOpenUnification: () => void;
  onClearSamples: () => void;
  onDeletePoint?: (id: string) => void;
  onTurnToPoint?: (pt: SurveyPoint) => void;
  onMoveSimPrism?: (x: number, y: number, z?: number) => void;
  onCancelMeasure?: (silent?: boolean) => void;
  onMeasureAndStore: (params: {
    pointName: string;
    code: string;
    twoFace: boolean;
    decrementName: boolean;
    dimension: '2D' | '3D';
    pattern: string;
    obsMode: 'HV' | 'HD' | 'SD';
    offsetOut?: number;
    offsetRight?: number;
    offsetZ?: number;
    shouldAbortStore?: () => boolean;
  }) => Promise<RawObservation | undefined>;
  onAfterMeasureStored: (
    stored: RawObservation,
    meta: {
      dimension: '2D' | '3D';
      code: string;
      offsetOut: number;
      offsetRight: number;
      offsetZ: number;
    }
  ) => void;
  onUndoMeasuredObs: (params: {
    obsId: string;
    pointId?: string;
    restorePointName: string;
    extraPointId?: string;
  }) => void;
  onShowTopNotice?: (text: string | null, tone?: 'ok' | 'warn' | 'error', durationMs?: number) => void;
  getLatestTelemetry?: () => S5Telemetry;
}

type StudioTab = 'map' | 'numeric' | 'list';

export const RadialCrossStudio: React.FC<RadialCrossStudioProps> = ({
  points,
  lines = [],
  observations = [],
  memos = [],
  structures = [],
  photos = [],
  station,
  telemetry,
  simPrism,
  scaleFactor,
  selectedPrism,
  ht,
  htUnset = true,
  zone = 2,
  curvatureRefraction = true,
  isSimulator = false,
  backgroundMap = 'gsi_pale',
  onChangeBackgroundMap,
  mapOverlay = null,
  soundSettings,
  shutterConfig,
  isStationReady,
  defaultTwoFace = false,
  showElectronicLevel = true,
  onOpenElectronicLevel,
  onSetEdmMode,
  verifyBacksight = null,
  onSkipVerifyBacksight,
  samples,
  records,
  pointName,
  onChangePointName,
  kinds,
  selectedKind,
  onChangeSelectedKind,
  customKind,
  onChangeCustomKind,
  labelMode,
  onChangeLabelMode,
  kbmState,
  seqMerge,
  hiddenStationKeys,
  onToggleStationVisibility,
  onShowAllStations,
  hideNoElevation = false,
  onToggleHideNoElevation,
  hideObservedPoints = false,
  onToggleHideObservedPoints,
  showHashPoints = false,
  onBack,
  onOpenStationSetup,
  onMoveStation,
  onOpenTargetConfig,
  onOpenKbm,
  onOpenUnification,
  onClearSamples,
  onDeletePoint,
  onTurnToPoint,
  onMoveSimPrism,
  onCancelMeasure,
  onMeasureAndStore,
  onAfterMeasureStored,
  onUndoMeasuredObs,
  onShowTopNotice,
  getLatestTelemetry,
}) => {
  const [tab, setTab] = useState<StudioTab>('map');
  const [showRadialLines, setShowRadialLines] = useState<boolean>(true);
  const [showMapMenu, setShowMapMenu] = useState<boolean>(false);
  const [showKindDrawer, setShowKindDrawer] = useState<boolean>(false);
  const [twoFace, setTwoFace] = useState<boolean>(defaultTwoFace);
  const [isMeasuringLocal, setIsMeasuringLocal] = useState(false);
  const [inspectedPtId, setInspectedPtId] = useState<string | null>(null);
  const [mapFitSeq, setMapFitSeq] = useState<number>(1);
  const [listStationFilter, setListStationFilter] = useState<string>('all');
  const [recentHistory, setRecentHistory] = useState<
    Array<{
      obsId: string;
      pointId?: string;
      pointName: string;
      code: string;
      z: number;
      hd: number;
      restorePointName: string;
    }>
  >([]);
  const [feedbackMsg, setFeedbackMsg] = useState<{text: string; tone: 'ok' | 'err'} | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  const abortRef = useRef(false);
  const isMeasuringRef = useRef(false);
  const lastRemoteAtRef = useRef(0);

  const resolvedCode = selectedKind === '任意' ? customKind.trim() : selectedKind;
  const hiddenKeySet = useMemo(() => new Set(hiddenStationKeys), [hiddenStationKeys]);
  const lastStored = recentHistory[0] ?? null;

  const showToast = (text: string, tone: 'ok' | 'err' = 'ok') => {
    setFeedbackMsg({text, tone});
    onShowTopNotice?.(text, tone === 'err' ? 'error' : 'ok', tone === 'err' ? 3000 : 2000);
    window.setTimeout(() => {
      setFeedbackMsg((cur) => (cur?.text === text ? null : cur));
    }, 2200);
  };

  const livePos = useMemo(() => {
    if (!Number.isFinite(telemetry.sd) || telemetry.sd <= 0.01) return null;
    const effHt = htUnset ? 0 : ht;
    const effHi = station.hiUnset ? 0 : station.hi;
    return calcPointFromPolar({
      stationX: station.stationX,
      stationY: station.stationY,
      stationZ: station.stationZ,
      hi: effHi,
      ht: effHt,
      haRad: telemetry.haRad,
      vaRad: telemetry.vaRad,
      sd: telemetry.sd,
      zeroOffsetRad: station.backsightZeroOffsetRad,
      scaleFactor,
      prismConstMm: selectedPrism.constantMm,
      ppm: telemetry.ppm,
      face: telemetry.face,
      curvatureRefraction,
    });
  }, [
    telemetry.sd,
    telemetry.haRad,
    telemetry.vaRad,
    telemetry.ppm,
    telemetry.face,
    station.stationX,
    station.stationY,
    station.stationZ,
    station.hi,
    station.hiUnset,
    station.backsightZeroOffsetRad,
    ht,
    htUnset,
    scaleFactor,
    selectedPrism.constantMm,
    curvatureRefraction,
  ]);

  const mapPoints = useMemo<SurveyPoint[]>(() => {
    const existingIds = new Set(points.map((p) => p.id));
    const keyByName = new Map<string, string>();
    const keySet = new Set<string>();
    for (const s of seqMerge.stations) {
      keySet.add(s.key);
      if (s.name && !keyByName.has(s.name)) keyByName.set(s.name, s.key);
    }
    const keyByPtId = new Map<string, string>();
    for (const co of seqMerge.correctedObservations) {
      if (co.pointId && !keyByPtId.has(co.pointId)) keyByPtId.set(co.pointId, co.stationKey);
    }

    const resolvePtStKey = (pt: SurveyPoint): string | null => {
      const byObs = keyByPtId.get(pt.id);
      if (byObs) return byObs;
      if (pt.stationSessionId && keySet.has(pt.stationSessionId)) return pt.stationSessionId;
      if (pt.stationName && keyByName.has(pt.stationName)) return keyByName.get(pt.stationName)!;
      if (pt.type === 'station' && pt.name && keyByName.has(pt.name)) return keyByName.get(pt.name)!;
      return null;
    };

    const resolveSampleStKey = (
      s: CrossSectionSample,
      fallbackSid?: string,
      fallbackName?: string
    ): string | null => {
      const sid = s.stationSessionId || fallbackSid;
      if (sid && keySet.has(sid)) return sid;
      const sn = s.stationName || fallbackName;
      if (sn && keyByName.has(sn)) return keyByName.get(sn)!;
      if (s.pointId && keyByPtId.has(s.pointId)) return keyByPtId.get(s.pointId)!;
      return null;
    };

    const shouldIncludePt = (pt: SurveyPoint) => {
      if (!showHashPoints && isHashNamedPoint(pt)) return false;
      if (hideNoElevation && !hasPointElevation(pt)) return false;
      if (hideObservedPoints && isObservedSurveyPoint(pt)) return false;
      return true;
    };

    const hasFilter = hiddenKeySet.size > 0 && seqMerge.stations.length >= 2;
    const basePts = points.filter((pt) => {
      if (!shouldIncludePt(pt)) return false;
      if (hasFilter) {
        const sk = resolvePtStKey(pt);
        if (sk && hiddenKeySet.has(sk)) return false;
      }
      return true;
    });

    const extra: SurveyPoint[] = [];
    for (const r of records) {
      for (const s of r.samples ?? []) {
        if (s.pointId && existingIds.has(s.pointId)) continue;
        if (hasFilter) {
          const sk = resolveSampleStKey(s, r.stationSessionId, r.stationName);
          if (sk && hiddenKeySet.has(sk)) continue;
        }
        const candidate: SurveyPoint = {
          id: `rec_xs_pt_${r.id}:${s.id}`,
          name: s.pointName,
          x: s.x,
          y: s.y,
          z: s.elevationZ,
          code: s.kind || r.stationLabel,
          type: 'cross_section',
          createdAt: '',
          stationSessionId: s.stationSessionId || r.stationSessionId,
          stationName: s.stationName || r.stationName,
        };
        if (!shouldIncludePt(candidate)) continue;
        extra.push(candidate);
      }
    }
    for (const s of samples) {
      if (s.pointId && existingIds.has(s.pointId)) continue;
      if (hasFilter) {
        const sk = resolveSampleStKey(s, station.sessionId, station.stationName);
        if (sk && hiddenKeySet.has(sk)) continue;
      }
      const candidate: SurveyPoint = {
        id: `xs_pt_${s.id}`,
        name: s.pointName,
        x: s.x,
        y: s.y,
        z: s.elevationZ,
        code: s.kind || '放射横断',
        type: 'cross_section',
        createdAt: '',
        stationSessionId: s.stationSessionId || station.sessionId,
        stationName: s.stationName || station.stationName,
      };
      if (!shouldIncludePt(candidate)) continue;
      extra.push(candidate);
    }
    return [...basePts, ...extra];
  }, [
    points,
    samples,
    records,
    seqMerge,
    hiddenKeySet,
    station.sessionId,
    station.stationName,
    hideNoElevation,
    hideObservedPoints,
    showHashPoints,
  ]);

  const mapLines = useMemo(() => {
    const hasAnyFilter =
      (hiddenKeySet.size > 0 && seqMerge.stations.length >= 2) ||
      hideNoElevation ||
      hideObservedPoints ||
      !showHashPoints;
    if (!hasAnyFilter) return lines;
    const vis = new Set(mapPoints.map((p) => p.id));
    return lines.filter((l) => l.pointIds.length === 0 || l.pointIds.every((id) => vis.has(id)));
  }, [
    lines,
    mapPoints,
    hiddenKeySet.size,
    seqMerge.stations.length,
    hideNoElevation,
    hideObservedPoints,
    showHashPoints,
  ]);

  const radialSegments = useMemo(() => {
    if (!showRadialLines) return undefined;
    const segs: Array<{
      from: {x: number; y: number};
      to: {x: number; y: number};
      dashed?: boolean;
      color?: string;
      strokeWidth?: number;
      opacity?: number;
      skipObstacle?: boolean;
    }> = [];

    if (seqMerge.stations.length >= 2) {
      const stCoords = new Map<string, {x: number; y: number}>();
      for (const s of seqMerge.stations) {
        if (typeof s.stationX === 'number' && typeof s.stationY === 'number') {
          stCoords.set(s.key, {x: s.stationX, y: s.stationY});
        }
      }
      for (const o of seqMerge.correctedObservations) {
        if (hiddenKeySet.has(o.stationKey)) continue;
        const sc = stCoords.get(o.stationKey);
        if (!sc) continue;
        if (Math.hypot(o.x - sc.x, o.y - sc.y) < 0.02) continue;
        segs.push({
          from: sc,
          to: {x: o.x, y: o.y},
          color: o.stationColor,
          strokeWidth: 1.2,
          opacity: 0.42,
          skipObstacle: true,
        });
      }
    } else {
      for (const s of samples) {
        if (Math.hypot(s.x - station.stationX, s.y - station.stationY) < 0.02) continue;
        segs.push({
          from: {x: station.stationX, y: station.stationY},
          to: {x: s.x, y: s.y},
          color: '#059669',
          strokeWidth: 1.3,
          opacity: 0.45,
          skipObstacle: true,
        });
      }
    }
    return segs.length > 0 ? segs : undefined;
  }, [showRadialLines, seqMerge, hiddenKeySet, samples, station.stationX, station.stationY]);

  const pointColorOverrides = useMemo(
    () => (seqMerge.stations.length >= 2 ? seqMerge.pointColorOverrides : undefined),
    [seqMerge]
  );

  const inspectedPt = useMemo(
    () => (inspectedPtId ? mapPoints.find((p) => p.id === inspectedPtId) ?? null : null),
    [inspectedPtId, mapPoints]
  );

  const inspectedSample = useMemo(() => {
    if (!inspectedPt) return null;
    if (inspectedPt.id.startsWith('xs_pt_')) {
      const sid = inspectedPt.id.slice('xs_pt_'.length);
      return samples.find((s) => s.id === sid) ?? null;
    }
    return samples.find((s) => s.pointId === inspectedPt.id) ?? null;
  }, [inspectedPt, samples]);

  const handleMeasure = async () => {
    if (isMeasuringRef.current) {
      abortRef.current = true;
      onCancelMeasure?.(true);
      isMeasuringRef.current = false;
      setIsMeasuringLocal(false);
      showToast('測距を中止しました', 'ok');
      return;
    }
    if (!isStationReady) {
      showToast('先に器械設置を完了してください', 'err');
      onOpenStationSetup();
      return;
    }
    const reqName = pointName.trim() || 'R1';
    abortRef.current = false;
    isMeasuringRef.current = true;
    setIsMeasuringLocal(true);
    try {
      const stored = await onMeasureAndStore({
        pointName: reqName,
        code: resolvedCode,
        twoFace,
        decrementName: false,
        dimension: '3D',
        pattern: twoFace ? '対回' : '単回',
        obsMode: 'SD',
        shouldAbortStore: () => abortRef.current,
      });
      if (abortRef.current) return;
      if (!stored) {
        const latest = getLatestTelemetry?.() ?? telemetry;
        const msg = latest.lastMeasureError || latest.lastWarning || '応答がありませんでした';
        playErrorBeep(soundSettings);
        showToast(msg, 'err');
        return;
      }
      playSuccessBeep(soundSettings);
      const hdVal = Math.hypot(stored.x - station.stationX, stored.y - station.stationY);
      setRecentHistory((prev) => [
        {
          obsId: stored.id,
          pointId: stored.pointId,
          pointName: stored.targetName,
          code: stored.code,
          z: stored.z,
          hd: hdVal,
          restorePointName: reqName,
        },
        ...prev.slice(0, 2),
      ]);
      onAfterMeasureStored(stored, {
        dimension: '3D',
        code: resolvedCode,
        offsetOut: 0,
        offsetRight: 0,
        offsetZ: 0,
      });
      showToast(`${stored.targetName} 記録 Z ${fmtHeight(stored.z)}m`, 'ok');
    } catch (e) {
      playErrorBeep(soundSettings);
      showToast(e instanceof Error ? e.message : '測距エラー', 'err');
    } finally {
      isMeasuringRef.current = false;
      setIsMeasuringLocal(false);
    }
  };

  const handleUndoLast = () => {
    if (!lastStored) return;
    const target = lastStored;
    setPendingConfirm({
      title: `「${target.pointName}」を取り消して削除しますか？`,
      description: '直前の観測データと登録された測点が削除されます。',
      confirmLabel: '取消・削除',
      onConfirm: () => {
        onUndoMeasuredObs({
          obsId: target.obsId,
          pointId: target.pointId,
          restorePointName: target.restorePointName,
        });
        showToast(`${target.pointName} を取消`, 'ok');
        setRecentHistory((prev) => prev.slice(1));
        setPendingConfirm(null);
      },
    });
  };

  const handleMeasureRef = useRef(handleMeasure);
  handleMeasureRef.current = handleMeasure;
  const pointNameRef = useRef(pointName);
  pointNameRef.current = pointName;
  useEffect(() => {
    if (!shutterConfig.enabled) return;
    const bindings = shutterConfig.bindings ?? [];
    if (bindings.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      const matched = matchRemoteBinding(bindings, e.key);
      if (!matched || matched.action === 'none') return;
      const now = Date.now();
      if (now - lastRemoteAtRef.current < (shutterConfig.debounceMs ?? 600)) return;
      lastRemoteAtRef.current = now;
      if (matched.action === 'measure_store' || matched.action === 'measure_only') {
        e.preventDefault();
        void handleMeasureRef.current();
      } else if (matched.action === 'next_target') {
        e.preventDefault();
        onChangePointName(stepPointName(pointNameRef.current || 'R1', 1));
      } else if (matched.action === 'prev_target') {
        e.preventDefault();
        onChangePointName(stepPointName(pointNameRef.current || 'R1', -1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shutterConfig, onChangePointName]);

  const unalignedCount =
    seqMerge.stations.length >= 2 ? seqMerge.unalignedStationKeys.length : 0;

  const mapFocusRequest = useMemo(
    () => ({seq: mapFitSeq, mode: 'fit_visible' as const}),
    [mapFitSeq]
  );

  const allListObs = useMemo(() => {
    if (seqMerge.correctedObservations.length > 0) {
      return seqMerge.correctedObservations.map((o) => ({
        id: o.id,
        pointId: o.pointId,
        pointName: o.pointName,
        stationKey: o.stationKey,
        stationName: o.stationName,
        stationColor: o.stationColor,
        z: o.isAligned && o.correctedZ !== null ? o.correctedZ : o.observedZ,
        isAligned: o.isAligned,
        rawZ: o.observedZ,
        x: o.x,
        y: o.y,
        code: '',
        source: 'obs' as const,
      }));
    }
    return points
      .filter((p) => p.type !== 'station')
      .map((p) => ({
        id: p.id,
        pointId: p.id,
        pointName: p.name,
        stationKey: p.stationSessionId || 'default',
        stationName: p.stationName || station.stationName || '',
        stationColor: '#059669',
        z: p.z,
        isAligned: true,
        rawZ: p.z,
        x: p.x,
        y: p.y,
        code: p.code || '',
        source: 'point' as const,
      }));
  }, [seqMerge.correctedObservations, points, station.stationName]);

  const filteredAllListObs = useMemo(() => {
    if (listStationFilter === 'all') return allListObs;
    return allListObs.filter((o) => o.stationKey === listStationFilter);
  }, [allListObs, listStationFilter]);

  const totalListCount = allListObs.length > 0 ? allListObs.length : samples.length;

  const liveKbmDiff =
    livePos && kbmState ? livePos.z - kbmState.benchmarkZ : null;

  return (
    <div className="h-full flex flex-col bg-[#F8FAFC] text-slate-900 relative">
      {/* Compact 44px single-row header */}
      <header className="h-11 px-1.5 bg-white border-b border-slate-200 flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="戻る"
          className="h-9 px-2 rounded-lg hover:bg-slate-100 text-slate-800 text-xs font-bold flex items-center gap-0.5 shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>

        <div className="flex-1 min-w-0 grid grid-cols-3 gap-0.5 bg-slate-100 p-0.5 rounded-xl">
          {(
            [
              {id: 'map', label: '図面'},
              {id: 'numeric', label: '数値'},
              {id: 'list', label: `一覧(${totalListCount})`},
            ] as Array<{id: StudioTab; label: string}>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`h-8 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                tab === t.id
                  ? 'bg-white text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative shrink-0">
          <button
            type="button"
            aria-label="メニュー"
            aria-expanded={showMapMenu}
            onClick={() => setShowMapMenu((v) => !v)}
            className={`relative h-9 w-9 rounded-lg border flex items-center justify-center transition-colors ${
              showMapMenu
                ? 'bg-slate-900 border-slate-900 text-white'
                : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
            }`}
          >
            {showMapMenu ? (
              <X className="w-4 h-4" />
            ) : (
              <AlignJustify className="w-4 h-4" />
            )}
            {unalignedCount > 0 && !showMapMenu && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#FACC15] border border-[#CA8A04] text-[10px] leading-none font-bold text-slate-950 flex items-center justify-center">
                {unalignedCount}
              </span>
            )}
          </button>

          {showMapMenu && (
            <>
              <div
                className="fixed inset-0 z-40"
                aria-hidden="true"
                onClick={() => setShowMapMenu(false)}
              />
              <div className="absolute top-11 right-0 z-50 w-60 rounded-2xl bg-white/98 backdrop-blur-sm border border-slate-300 shadow-xl p-2.5 space-y-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowMapMenu(false);
                    onOpenUnification();
                  }}
                  className={`w-full h-9 px-2.5 rounded-xl border text-xs font-bold flex items-center justify-between transition-colors ${
                    unalignedCount > 0
                      ? 'bg-[#FACC15] hover:bg-[#EAB308] border-[#CA8A04] text-slate-950'
                      : seqMerge.stations.length >= 2 && seqMerge.mergedStepCount > 0
                      ? 'bg-emerald-600 border-emerald-700 text-white'
                      : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <span>高さ揃え</span>
                  {unalignedCount > 0 ? (
                    <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-slate-950/15 text-slate-950">
                      未{unalignedCount}
                    </span>
                  ) : seqMerge.stations.length >= 2 && seqMerge.mergedStepCount > 0 ? (
                    <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-white/20 text-white">
                      済
                    </span>
                  ) : null}
                </button>

                {tab === 'map' && (
                  <>
                    <div className="pt-2 border-t border-slate-100 space-y-1">
                      <div className="text-[10.5px] font-bold text-slate-500 px-0.5">
                        ラベル表示
                      </div>
                      <div
                        role="group"
                        aria-label="ラベル表示"
                        className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-0.5"
                      >
                        <button
                          type="button"
                          aria-pressed={labelMode === 'name'}
                          onClick={() => onChangeLabelMode('name')}
                          className={`h-8 rounded-lg text-xs font-bold transition-colors ${
                            labelMode === 'name'
                              ? 'bg-slate-900 text-white shadow-sm'
                              : 'text-slate-700 hover:bg-white/70'
                          }`}
                        >
                          点名表示
                        </button>
                        <button
                          type="button"
                          aria-pressed={labelMode === 'elevation'}
                          onClick={() => onChangeLabelMode('elevation')}
                          className={`h-8 rounded-lg text-xs font-bold transition-colors ${
                            labelMode === 'elevation'
                              ? 'bg-emerald-600 text-white shadow-sm'
                              : 'text-slate-700 hover:bg-white/70'
                          }`}
                        >
                          高さ表示
                        </button>
                      </div>
                    </div>

                    {(onToggleHideNoElevation || onToggleHideObservedPoints) && (
                      <div className="pt-2 border-t border-slate-100 space-y-1">
                        <div className="text-[10.5px] font-bold text-slate-500 px-0.5">
                          表示フィルタ
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          {onToggleHideNoElevation && (
                            <button
                              type="button"
                              aria-pressed={hideNoElevation}
                              onClick={onToggleHideNoElevation}
                              className={`h-8 px-1.5 rounded-lg border text-[10.5px] font-bold transition-colors ${
                                hideNoElevation
                                  ? 'bg-slate-900 border-slate-900 text-[#FEF08A]'
                                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              高さなし非表示
                            </button>
                          )}
                          {onToggleHideObservedPoints && (
                            <button
                              type="button"
                              aria-pressed={hideObservedPoints}
                              onClick={onToggleHideObservedPoints}
                              className={`h-8 px-1.5 rounded-lg border text-[10.5px] font-bold transition-colors ${
                                hideObservedPoints
                                  ? 'bg-slate-900 border-slate-900 text-[#FEF08A]'
                                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              観測測点非表示
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="pt-2 border-t border-slate-100 flex gap-1.5">
                      <button
                        type="button"
                        aria-pressed={showRadialLines}
                        onClick={() => setShowRadialLines((v) => !v)}
                        className={`flex-1 h-9 px-2.5 rounded-xl border text-xs font-bold flex items-center justify-between transition-colors ${
                          showRadialLines
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span>線表示</span>
                        <span
                          className={`text-[10.5px] font-mono px-1.5 py-0.5 rounded ${
                            showRadialLines
                              ? 'bg-white/20 text-white'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {showRadialLines ? 'ON' : 'OFF'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMapFitSeq((n) => n + 1);
                          setShowMapMenu(false);
                        }}
                        className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold flex items-center gap-1 shrink-0"
                        title="全体表示"
                      >
                        <LocateFixed className="w-3.5 h-3.5" />
                        <span>全体</span>
                      </button>
                    </div>

                    {onChangeBackgroundMap && (
                      <div className="pt-2 border-t border-slate-100 space-y-1">
                        <div className="text-[10.5px] font-bold text-slate-500 px-0.5">
                          背景地図
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          {BACKGROUND_MAP_OPTIONS.map((opt) => {
                            const active = backgroundMap === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => {
                                  onChangeBackgroundMap(opt.id);
                                  setShowMapMenu(false);
                                }}
                                className={`h-8 px-1.5 rounded-lg border text-[10.5px] font-bold truncate transition-colors ${
                                  active
                                    ? 'bg-emerald-600 border-emerald-700 text-white'
                                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                {opt.label.replace(/^地理院\s*/, '')}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </header>

      {/* Brief floating toast */}
      {feedbackMsg && (
        <div className="pointer-events-none fixed top-12 inset-x-3 z-[60] flex justify-center">
          <div
            className={`px-3 py-1.5 rounded-xl border shadow-md text-xs font-bold flex items-center gap-1.5 ${
              feedbackMsg.tone === 'err'
                ? 'bg-red-50 border-red-400 text-red-900'
                : 'bg-slate-900 border-slate-900 text-white'
            }`}
          >
            {feedbackMsg.tone === 'err' ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
            )}
            <span>{feedbackMsg.text}</span>
          </div>
        </div>
      )}

      {/* ==================== TAB 1: MAP (MAXIMUM MAP SPACE + TINY 2-ROW DOCK) ==================== */}
      {tab === 'map' && (
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Huge unobstructed map */}
          <div className="flex-1 min-h-0 relative bg-white">
            <SurveyPlanMap
              points={mapPoints}
              lines={mapLines}
              memos={memos}
              observations={observations}
              photos={photos}
              structures={structures}
              station={station}
              telemetry={telemetry}
              simPrism={
                simPrism ?? {
                  x: station.stationX + 10,
                  y: station.stationY + 5,
                  z: station.stationZ,
                }
              }
              stakeoutTargetId={null}
              isSimulator={isSimulator}
              zone={zone}
              backgroundMap={backgroundMap}
              onChangeBackgroundMap={onChangeBackgroundMap}
              mapOverlay={mapOverlay}
              focusRequest={mapFocusRequest}
              hideTopToolbar={true}
              hideMapHeaderBar={true}
              hideFloatingCadButton={true}
              hidePointPopup={true}
              showLineDrawTool={false}
              cadPalette={false}
              showPointLabels={true}
              showElevation={labelMode === 'elevation'}
              pointLabelMode={labelMode}
              pointColorOverrides={pointColorOverrides}
              previewLineSegments={radialSegments}
              pickedPointBadges={
                inspectedPt
                  ? {
                      [inspectedPt.id]: {
                        label: '',
                        color: '#2563EB',
                      },
                    }
                  : undefined
              }
              onPickPointOnMap={(pt) => {
                setShowMapMenu(false);
                setInspectedPtId(pt.id);
              }}
              onSelectPoint={(pt) => {
                setShowMapMenu(false);
                setInspectedPtId(pt.id);
              }}
              onPickLocationOnMap={
                inspectedPt || showMapMenu
                  ? () => {
                      setShowMapMenu(false);
                      setInspectedPtId(null);
                    }
                  : undefined
              }
              onMoveSimPrism={(x, y) => onMoveSimPrism?.(x, y)}
              className="h-full w-full border-0 rounded-none"
            />

            {/* Top-left overlay */}
            {verifyBacksight && (
              <div className="pointer-events-none absolute top-2 left-2 z-20 flex items-center gap-1">
                <button
                  type="button"
                  onClick={onSkipVerifyBacksight}
                  className="pointer-events-auto h-8 px-2 rounded-lg bg-blue-600 text-white text-[10.5px] font-bold shadow-sm whitespace-nowrap"
                >
                  BS確認スキップ
                </button>
              </div>
            )}

            {/* Multi-station visibility strip */}
            {!inspectedPt && seqMerge.stations.length >= 2 && (
              <div className="pointer-events-none absolute bottom-2 left-2 right-12 z-20 flex items-center gap-1 overflow-x-auto">
                {seqMerge.stations.map((s) => {
                  const isHidden = hiddenKeySet.has(s.key);
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => onToggleStationVisibility(s.key)}
                      className={`pointer-events-auto h-7 px-2 rounded-lg border text-[10.5px] font-mono font-bold inline-flex items-center gap-1 shadow-sm shrink-0 ${
                        isHidden
                          ? 'bg-white/75 border-slate-300 text-slate-400 line-through'
                          : 'bg-white/95 border-slate-300 text-slate-900'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{backgroundColor: s.color}}
                      />
                      <span>{s.name}</span>
                      {isHidden ? (
                        <EyeOff className="w-3 h-3 text-slate-400" />
                      ) : (
                        <Eye className="w-3 h-3 text-slate-400" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Tap-to-inspect card */}
            {inspectedPt && (
              <div className="absolute bottom-2 left-2 right-2 z-30 rounded-2xl bg-white/98 border border-slate-300 shadow-lg p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-sm font-bold text-slate-950 truncate">
                      {inspectedPt.name}
                      {inspectedPt.code ? (
                        <span className="font-sans text-xs font-medium text-slate-500 ml-1">
                          · {inspectedPt.code}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500">
                      HD {fmtDist(Math.hypot(inspectedPt.x - station.stationX, inspectedPt.y - station.stationY))}m
                      {kbmState && hasPointElevation(inspectedPt)
                        ? ` · KBM ${inspectedPt.z - kbmState.benchmarkZ >= 0 ? '+' : ''}${fmtHeight(inspectedPt.z - kbmState.benchmarkZ)}`
                        : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {hasPointElevation(inspectedPt) && (
                      <span className="font-mono text-lg font-bold text-emerald-700 tabular-nums">
                        Z {fmtHeight(inspectedPt.z)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setInspectedPtId(null)}
                      aria-label="閉じる"
                      className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {onTurnToPoint && (
                    <button
                      type="button"
                      onClick={() => onTurnToPoint(inspectedPt)}
                      className="h-9 px-3 rounded-lg bg-[#FACC15] border border-[#CA8A04] text-slate-950 text-xs font-bold flex items-center gap-1"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      <span>旋回</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      inspectedSample
                        ? onOpenKbm('sample', inspectedSample.id)
                        : onOpenKbm('point', inspectedPt.id)
                    }
                    className="h-9 px-3 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-bold"
                  >
                    KBM設定
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const base = inspectedPt.name.trim();
                      onChangePointName(base.endsWith('#') ? base : `${base}#`);
                      setInspectedPtId(null);
                    }}
                    className="h-9 px-3 rounded-lg bg-slate-100 border border-slate-200 text-slate-800 text-xs font-bold"
                  >
                    再測
                  </button>
                  {isSimulator && onMoveSimPrism && (
                    <button
                      type="button"
                      onClick={() => onMoveSimPrism(inspectedPt.x, inspectedPt.y, inspectedPt.z)}
                      className="h-9 px-3 rounded-lg bg-white border border-slate-300 text-slate-800 text-xs font-bold"
                    >
                      プリズム移動
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Expandable Kind Picker Grid (only when tapped) */}
          {showKindDrawer && (
            <div className="bg-slate-50 border-t border-slate-200 p-2 space-y-1.5 shrink-0">
              <div className="grid grid-cols-5 gap-1">
                {kinds.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => {
                      onChangeSelectedKind(kind);
                      if (kind !== '任意') setShowKindDrawer(false);
                    }}
                    className={`h-9 px-1 rounded-lg border text-[11px] font-bold truncate ${
                      selectedKind === kind
                        ? 'bg-emerald-600 border-emerald-700 text-white'
                        : 'bg-white border-slate-300 text-slate-800'
                    }`}
                  >
                    {kind}
                  </button>
                ))}
              </div>
              {selectedKind === '任意' && (
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={customKind}
                    onChange={(e) => onChangeCustomKind(e.target.value)}
                    placeholder="種別名を入力"
                    className="flex-1 h-9 px-2.5 rounded-lg border border-emerald-400 bg-white text-xs font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKindDrawer(false)}
                    className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-bold"
                  >
                    決定
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Ultra-compact 2-row bottom control bar (~102px total!) */}
          <div className="bg-white border-t border-slate-200 px-2 py-1.5 space-y-1.5 pb-safe shrink-0">
            <div className="flex items-center gap-1.5">
              {/* Point Name with - / + */}
              <div className="flex items-center rounded-xl border border-slate-300 bg-slate-50 overflow-hidden shrink-0">
                <button
                  type="button"
                  aria-label="前の点名"
                  onClick={() => onChangePointName(stepPointName(pointName || 'R1', -1))}
                  className="w-8 h-9 flex items-center justify-center text-slate-600 hover:bg-slate-200"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <input
                  type="text"
                  value={pointName}
                  onChange={(e) => onChangePointName(e.target.value)}
                  className="w-16 h-9 bg-white text-center font-mono text-xs font-bold text-slate-950 border-x border-slate-200"
                />
                <button
                  type="button"
                  aria-label="次の点名"
                  onClick={() => onChangePointName(stepPointName(pointName || 'R1', 1))}
                  className="w-8 h-9 flex items-center justify-center text-slate-600 hover:bg-slate-200"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Kind drawer button */}
              <button
                type="button"
                onClick={() => setShowKindDrawer((v) => !v)}
                className={`flex-1 min-w-0 h-9 px-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-1 ${
                  showKindDrawer
                    ? 'bg-emerald-600 border-emerald-700 text-white'
                    : 'bg-emerald-50 border-emerald-300 text-emerald-950'
                }`}
              >
                <span className="truncate">{resolvedCode || '種別'}</span>
                {showKindDrawer ? (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleMeasure()}
                className={`flex-1 h-12 rounded-xl border text-sm font-bold flex items-center justify-center gap-2 shadow-sm active:scale-[0.99] transition-transform ${
                  isMeasuringLocal
                    ? 'bg-red-600 border-red-800 text-white'
                    : 'bg-[#FACC15] hover:bg-[#EAB308] border-[#CA8A04] text-slate-950'
                }`}
              >
                {isMeasuringLocal ? (
                  <>
                    <Square className="w-4 h-4 fill-current" />
                    <span>中止</span>
                  </>
                ) : (
                  <span>観測・記録</span>
                )}
              </button>
              {lastStored && (
                <button
                  type="button"
                  onClick={handleUndoLast}
                  className="h-12 px-3 rounded-xl border border-slate-300 bg-white hover:bg-red-50 text-slate-700 hover:text-red-700 text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Undo2 className="w-4 h-4" />
                  <span>取消</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: BIG-NUMBER SIGHTING VIEW ==================== */}
      {tab === 'numeric' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-y-auto p-3 gap-3 max-w-2xl w-full mx-auto">
          {/* Station & Target Quick Bar */}
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={isStationReady ? onMoveStation : onOpenStationSetup}
                className={`h-9 px-3 rounded-xl border font-bold whitespace-nowrap ${
                  isStationReady
                    ? 'bg-white border-slate-300 text-slate-900'
                    : 'bg-amber-100 border-amber-500 text-amber-950'
                }`}
              >
                {isStationReady ? `ST:${station.stationName}` : '器械設置へ'}
              </button>
              <button
                type="button"
                onClick={onOpenTargetConfig ?? onOpenStationSetup}
                className="h-9 px-3 rounded-xl bg-white border border-slate-300 text-slate-900 font-mono font-bold whitespace-nowrap"
              >
                {htUnset ? 'HTなし' : `HT ${fmtHeight(ht)}m`}
              </button>
            </div>
            <button
              type="button"
              onClick={() => onOpenKbm()}
              className={`h-9 px-3 rounded-xl border font-bold whitespace-nowrap ${
                kbmState
                  ? 'bg-emerald-600 border-emerald-700 text-white'
                  : 'bg-white border-slate-300 text-slate-800'
              }`}
            >
              {kbmState ? `KBM ${fmtHeight(kbmState.benchmarkZ)}m` : 'KBM設定'}
            </button>
          </div>

          {/* Big Elevation Hero Readout */}
          <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-bold text-slate-500">標高 Z</span>
              <div className="text-right font-mono tabular-nums">
                <span className="text-4xl font-bold text-emerald-700">
                  {livePos ? fmtHeight(livePos.z) : '—.—'}
                </span>
                <span className="text-sm font-bold text-slate-500 ml-1">m</span>
                {liveKbmDiff !== null && (
                  <div className="text-xs font-bold text-slate-500 mt-0.5">
                    KBM比 {liveKbmDiff >= 0 ? '+' : ''}
                    {fmtHeight(liveKbmDiff)}m
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 font-mono tabular-nums">
              <div>
                <div className="text-[11px] font-sans text-slate-500">水平距離 HD</div>
                <div className="text-lg font-bold text-slate-950">
                  {telemetry.hd > 0 ? fmtDist(telemetry.hd) : '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-sans text-slate-500">高低差 VD</div>
                <div className="text-lg font-bold text-slate-950">
                  {telemetry.sd > 0 ? fmtHeight(telemetry.vd) : '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-sans text-slate-500">斜距離 SD</div>
                <div className="text-lg font-bold text-slate-950">
                  {telemetry.sd > 0 ? fmtDist(telemetry.sd) : '—'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 font-mono tabular-nums text-xs text-slate-600">
              <div>HA {formatDMS(telemetry.haRad)}</div>
              <div>VA {formatDMS(telemetry.vaRad)}</div>
            </div>
          </div>

          {/* Observation Settings Row: Two-face + EDM */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setTwoFace((v) => !v)}
              className={`h-9 px-3 rounded-xl border text-xs font-bold ${
                twoFace
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-300 text-slate-700'
              }`}
            >
              {twoFace ? '対回 ON' : '単回'}
            </button>
          </div>

          {/* Point Name + Full Visible Kind Grid */}
          <div className="rounded-2xl bg-white border border-slate-200 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-600">次の点名</span>
              <div className="flex items-center rounded-xl border border-slate-300 bg-slate-50 overflow-hidden">
                <button
                  type="button"
                  onClick={() => onChangePointName(stepPointName(pointName || 'R1', -1))}
                  className="w-10 h-10 flex items-center justify-center hover:bg-slate-200"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <input
                  type="text"
                  value={pointName}
                  onChange={(e) => onChangePointName(e.target.value)}
                  className="w-24 h-10 bg-white text-center font-mono text-base font-bold text-slate-950 border-x border-slate-200"
                />
                <button
                  type="button"
                  onClick={() => onChangePointName(stepPointName(pointName || 'R1', 1))}
                  className="w-10 h-10 flex items-center justify-center hover:bg-slate-200"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              {kinds.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => onChangeSelectedKind(kind)}
                  className={`h-10 px-1 rounded-xl border text-xs font-bold truncate ${
                    selectedKind === kind
                      ? 'bg-emerald-600 border-emerald-700 text-white'
                      : 'bg-slate-50 hover:bg-emerald-50 border-slate-200 text-slate-800'
                  }`}
                >
                  {kind}
                </button>
              ))}
            </div>
            {selectedKind === '任意' && (
              <input
                type="text"
                value={customKind}
                onChange={(e) => onChangeCustomKind(e.target.value)}
                placeholder="自由な種別名を入力"
                className="w-full h-10 px-3 rounded-xl border border-emerald-400 bg-emerald-50/40 text-xs font-bold"
              />
            )}
          </div>

          {/* Huge Observe Button */}
          <button
            type="button"
            onClick={() => void handleMeasure()}
            className={`w-full min-h-[60px] rounded-2xl border text-base font-bold flex items-center justify-center gap-2 shadow-sm active:scale-[0.99] transition-transform ${
              isMeasuringLocal
                ? 'bg-red-600 border-red-800 text-white'
                : 'bg-[#FACC15] hover:bg-[#EAB308] border-[#CA8A04] text-slate-950'
            }`}
          >
            {isMeasuringLocal ? (
              <>
                <Square className="w-5 h-5 fill-current" />
                <span>測距を中止</span>
              </>
            ) : (
              <span>観測して記録</span>
            )}
          </button>

          {/* Last 3 recorded shots */}
          {recentHistory.length > 0 && (
            <div className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100 overflow-hidden">
              {recentHistory.map((item, idx) => (
                <div
                  key={item.obsId}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-mono tabular-nums"
                >
                  <div className="min-w-0 truncate">
                    <span className="font-bold text-slate-950">{item.pointName}</span>
                    {item.code ? (
                      <span className="font-sans text-slate-500"> · {item.code}</span>
                    ) : null}
                    <span className="text-emerald-700 font-bold"> · Z {fmtHeight(item.z)}</span>
                    <span className="text-slate-500"> · HD {fmtDist(item.hd)}</span>
                  </div>
                  {idx === 0 && (
                    <button
                      type="button"
                      onClick={handleUndoLast}
                      className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-red-50 text-slate-700 hover:text-red-700 font-sans font-bold flex items-center gap-1 shrink-0"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>取消</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: OBSERVED POINTS LIST ==================== */}
      {tab === 'list' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-3">
          <div className="max-w-3xl mx-auto space-y-3">
            {/* Current unsaved radial cross-section samples (shown when present) */}
            {samples.length > 0 && (
              <div className="rounded-2xl bg-white border border-slate-200 overflow-hidden">
                <div className="px-3.5 py-2 border-b border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">
                    今回の取得点（{samples.length}点）
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        title: `今回の取得点（${samples.length}点）をクリアしますか？`,
                        description: 'この一覧の表示から外れます。登録済みの座標点は残ります。',
                        confirmLabel: 'クリアする',
                        onConfirm: () => {
                          onClearSamples();
                          setPendingConfirm(null);
                        },
                      })
                    }
                    className="h-7 px-2.5 rounded-lg border border-slate-200 hover:bg-red-50 text-slate-600 hover:text-red-700 text-[11px] font-bold flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>クリア</span>
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {samples.map((s) => {
                    const isKbm = kbmState?.targetType === 'sample' && kbmState.targetId === s.id;
                    const stColor =
                      seqMerge.stations.length >= 2
                        ? (s.stationSessionId
                            ? seqMerge.stationColorByKey[s.stationSessionId]
                            : undefined) ??
                          (s.stationName ? seqMerge.stationColorByName[s.stationName] : undefined)
                        : '#059669';
                    const kbmDiff = kbmState ? s.elevationZ - kbmState.benchmarkZ : null;
                    return (
                      <div
                        key={s.id}
                        className={`px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs ${
                          isKbm ? 'bg-emerald-50/60' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{backgroundColor: stColor || '#059669'}}
                          />
                          <div className="min-w-0">
                            <div className="font-mono font-bold text-slate-950 truncate">
                              {s.pointName}
                              {s.kind ? (
                                <span className="font-sans font-medium text-slate-500 ml-1">
                                  · {s.kind}
                                </span>
                              ) : null}
                              {isKbm ? (
                                <span className="font-sans font-bold text-emerald-700 ml-1">
                                  · KBM
                                </span>
                              ) : null}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                              HD {fmtDist(s.hd ?? s.offsetM)}m · Z{' '}
                              <span className="text-emerald-700 font-bold">
                                {fmtHeight(s.elevationZ)}m
                              </span>
                              {kbmDiff !== null
                                ? ` (KBM ${kbmDiff >= 0 ? '+' : ''}${fmtHeight(kbmDiff)})`
                                : ''}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => onOpenKbm('sample', s.id)}
                            className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-700"
                          >
                            KBM
                          </button>
                          {s.pointId && onDeletePoint && (
                            <button
                              type="button"
                              aria-label="削除"
                              onClick={() =>
                                setPendingConfirm({
                                  title: `測点「${s.pointName}」を削除しますか？`,
                                  description: '座標点および紐づく観測データから削除されます。',
                                  confirmLabel: '削除する',
                                  onConfirm: () => {
                                    onDeletePoint(s.pointId!);
                                    setPendingConfirm(null);
                                  },
                                })
                              }
                              className="w-8 h-8 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-600 flex items-center justify-center"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* All observation points across stations (ensures 一覧 is never empty when job has data) */}
            <div className="rounded-2xl bg-white border border-slate-200 overflow-hidden">
              <div className="px-3.5 py-2 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold text-slate-900">
                  観測点一覧（{filteredAllListObs.length}点）
                </span>
                {seqMerge.stations.length >= 2 && (
                  <select
                    aria-label="器械点で絞り込み"
                    value={listStationFilter}
                    onChange={(e) => setListStationFilter(e.target.value)}
                    className="h-8 px-2 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold text-slate-900"
                  >
                    <option value="all">すべての器械点</option>
                    {seqMerge.stations.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.name} ({s.obsCount}点)
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {filteredAllListObs.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  まだ観測点はありません
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {filteredAllListObs.map((o) => {
                    const isKbm =
                      (seqMerge.kbmObsId && o.id === seqMerge.kbmObsId) ||
                      (kbmState?.targetType === 'point' &&
                        Boolean(o.pointId) &&
                        o.pointId === kbmState.targetId);
                    const kbmDiff = kbmState ? o.z - kbmState.benchmarkZ : null;
                    return (
                      <div
                        key={o.id}
                        className={`px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs ${
                          isKbm ? 'bg-emerald-50/60' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{backgroundColor: o.stationColor || '#059669'}}
                          />
                          <div className="min-w-0">
                            <div className="font-mono font-bold text-slate-950 truncate">
                              {o.pointName}
                              {o.stationName ? (
                                <span className="font-sans font-medium text-slate-500 ml-1">
                                  · 器械点{o.stationName}
                                </span>
                              ) : null}
                              {o.code ? (
                                <span className="font-sans font-medium text-slate-500 ml-1">
                                  · {o.code}
                                </span>
                              ) : null}
                              {isKbm ? (
                                <span className="font-sans font-bold text-emerald-700 ml-1">
                                  · KBM
                                </span>
                              ) : null}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                              Z{' '}
                              <span className="text-emerald-700 font-bold">
                                {fmtHeight(o.z)}m
                              </span>
                              {!o.isAligned && seqMerge.stations.length >= 2 && (
                                <span className="font-sans text-amber-700 font-bold ml-1">
                                  (未揃い)
                                </span>
                              )}
                              {kbmDiff !== null
                                ? ` · KBM ${kbmDiff >= 0 ? '+' : ''}${fmtHeight(kbmDiff)}`
                                : ''}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {o.pointId && (
                            <button
                              type="button"
                              onClick={() => onOpenKbm('point', o.pointId)}
                              className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-700"
                            >
                              KBM
                            </button>
                          )}
                          {o.pointId && onDeletePoint && (
                            <button
                              type="button"
                              aria-label="削除"
                              onClick={() =>
                                setPendingConfirm({
                                  title: `測点「${o.pointName}」を削除しますか？`,
                                  description: '座標点および紐づく観測データから削除されます。',
                                  confirmLabel: '削除する',
                                  onConfirm: () => {
                                    onDeletePoint(o.pointId!);
                                    setPendingConfirm(null);
                                  },
                                })
                              }
                              className="w-8 h-8 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-600 flex items-center justify-center"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title ?? ''}
        description={pendingConfirm?.description}
        confirmLabel={pendingConfirm?.confirmLabel}
        onConfirm={() => pendingConfirm?.onConfirm()}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
};
