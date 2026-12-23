import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  Maximize2,
  Ruler,
  Search,
  Tag,
  X,
} from 'lucide-react';
import {
  AlignmentRoute,
  BackgroundMapType,
  BOUNDARY_MARKER_PRESETS,
  MapOverlayConfig,
  PrismPreset,
  RawObservation,
  S5Telemetry,
  SoundSettings,
  StationSetup,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {
  calcAzimuthAndDist,
  calcPointFromPolar,
  calcStakeoutGuidance,
  formatDMS,
} from '../utils/surveyMath';
import {applyRule, fmtCoord, fmtDist, fmtHeight, getActiveCalc} from '../utils/rounding';
import {
  getStakeTrkBeepIntervalMs,
  playStakeTrkProximityBeep,
  playErrorBeep,
  playSuccessBeep,
  playUiBeep,
  triggerStakeGuideFeedback,
} from '../utils/soundEngine';
import {TargetBadgeButton} from './FieldPocketChrome';
import {SurveyPlanMap} from './SurveyPlanMap';
import {StakeoutOrientMode, StakeoutRadarView} from './StakeoutRadarView';
import {normalizeNumericText} from './NumericInput';
import {
  DockIconAutoLock,
  IconCheckOkColor,
  IconCogoTool,
  IconDemoMovePrism,
  IconDirArrowColor,
  IconExchangeTool,
  IconHistoryClockColor,
  IconInspectTool,
  IconMapTool,
  IconMeasureCrosshair,
  IconMoveStationIllust,
  IconNumericReadout,
  IconPlayContinuous,
  IconPointList,
  IconRadarGuide,
  IconRouteAlign,
  IconSettingsPresets,
  IconStakeDrive,
  IconStakeSlew,
  IconStakeoutTile,
  IconStationSetupIllust,
  IconStopContinuous,
  IconTieTool,
  IconViewMenu,
} from './SokurimoIcons';

export interface StakeoutCompleteOptions {
  pointName?: string;
  code?: string;
  boundaryMarker?: string;
  note?: string;
  useCurrentTelemetry?: boolean;
  frozenTelemetry?: {
    haRad: number;
    vaRad: number;
    sd: number;
    ppm: number;
    face: 1 | 2;
  };
  markTargetStaked?: boolean;
}

interface StakeoutPanelProps {
  points: SurveyPoint[];
  lines: SurveyLine[];
  selectedTargetId: string | null;
  station: StationSetup;
  telemetry: S5Telemetry;
  simPrism: {x: number; y: number; z: number};
  scaleFactor: number;
  selectedPrism: PrismPreset;
  ht: number;
  htUnset?: boolean;
  toleranceMm: number;
  voiceEnabled: boolean;
  soundSettings: SoundSettings;
  isSimulator: boolean;
  zone?: number;
  curvatureRefraction?: boolean;
  backgroundMap?: BackgroundMapType;
  onChangeBackgroundMap?: (bg: BackgroundMapType) => void;
  mapOverlay?: MapOverlayConfig | null;
  alignmentRoute?: AlignmentRoute | null;
  onUpdateAlignmentRoute?: (route: AlignmentRoute | null) => void;
  onSelectTarget: (id: string) => void;
  onUpdateToleranceMm: (mm: number) => void;
  onUpdateHt: (ht: number, htUnset?: boolean) => void;
  onToggleVoice: () => void;
  onUpdateSoundSettings?: (patch: Partial<SoundSettings>) => void;
  onOpenStationSetup: () => void;
  onOpenTargetConfig?: () => void;
  onOpenCogo: () => void;
  onOpenExchange: () => void;
  onOpenInspection?: () => void;
  onOpenTieDistance?: () => void;
  onMeasureSingle?: (options?: {holdTrackingRestore?: boolean}) => Promise<S5Telemetry>;
  onCancelMeasure?: (silent?: boolean) => void;
  onSearchPrism?: () => Promise<boolean>;
  onCancelSearch?: () => void;
  onReleaseTracking?: (options?: {silent?: boolean}) => Promise<boolean | void> | void;
  onStartTrkContinuous?: (onShot: (t: S5Telemetry) => void) => Promise<void>;
  onStopTrkContinuous?: () => Promise<void>;
  onContinuousChange?: (active: boolean) => void;
  forceStopSeq?: number;
  onAddLine: (line: Omit<SurveyLine, 'id'>) => void;
  onTurnToTarget: (haRad: number, vaRad: number) => Promise<boolean | void> | void;
  onTurnToPoint?: (pt: SurveyPoint) => Promise<boolean | void> | void;
  observations?: RawObservation[];
  onMoveSimPrism: (x: number, y: number, z?: number) => void;
  onMoveSimPrismNearTarget: (target: SurveyPoint) => void;
  onCompleteStakeout: (
    target: SurveyPoint,
    radialErrorMm?: number,
    options?: StakeoutCompleteOptions
  ) => Promise<boolean | void>;
  onTogglePointStaked?: (
    pt: SurveyPoint,
    nextStaked: boolean,
    deltaMm?: number,
    boundaryMarker?: string
  ) => void;
  boundaryMarkerPresets?: string[];
  stakeAutoAdvance?: 'next' | 'nearest' | 'off';
  onChangeStakeAutoAdvance?: (mode: 'next' | 'nearest' | 'off') => void;
  onlyUnstaked?: boolean;
  onChangeOnlyUnstaked?: (val: boolean) => void;
  listPoints?: SurveyPoint[];
  hiddenPointIds?: string[];
  hiddenPointCount?: number;
  onHidePoint?: (pointId: string) => void;
  onUnhidePoint?: (pointId: string) => void;
  onOpenPointVisibility?: () => void;
  onShowTopNotice?: (text: string | null, tone?: 'ok' | 'warn' | 'error', durationMs?: number) => void;
}

interface GeneratedStationPoint extends SurveyPoint {
  chainageM: number;
}

function suggestStakeObsName(
  targetName: string,
  points: SurveyPoint[],
  observations: RawObservation[]
): string {
  const used = new Set<string>();
  for (const p of points) {
    if (p.name) used.add(p.name.trim());
  }
  for (const o of observations) {
    if (o.targetName) used.add(o.targetName.trim());
  }
  const base = `${targetName}_SO`;
  if (!used.has(base)) return base;
  let idx = 2;
  while (used.has(`${base}_${idx}`)) idx++;
  return `${base}_${idx}`;
}

function getPointTypeLabel(type: SurveyPoint['type']): {label: string; cls: string} {
  switch (type) {
    case 'stakeout':
      return {label: '設計', cls: 'bg-amber-50 border-amber-300 text-amber-900'};
    case 'control':
      return {label: '基準', cls: 'bg-emerald-50 border-emerald-300 text-emerald-800'};
    case 'backsight':
      return {label: '後方', cls: 'bg-slate-100 border-slate-300 text-slate-700'};
    case 'cross_section':
      return {label: '横断', cls: 'bg-orange-50 border-orange-300 text-orange-800'};
    default:
      return {label: '観測', cls: 'bg-sky-50 border-sky-300 text-sky-800'};
  }
}

const BACKGROUND_MAP_OPTIONS: Array<{id: BackgroundMapType; label: string}> = [
  {id: 'grid', label: '白紙(グリッド)'},
  {id: 'gsi_pale', label: '地理院 淡色'},
  {id: 'gsi_std', label: '地理院 標準'},
  {id: 'gsi_photo', label: '地理院 航空写真'},
  {id: 'gsi_blank', label: '地理院 白地図'},
  {id: 'osm', label: 'OSM地図'},
];

export const StakeoutPanel: React.FC<StakeoutPanelProps> = ({
  points,
  lines,
  selectedTargetId,
  station,
  telemetry,
  simPrism,
  scaleFactor,
  selectedPrism,
  ht,
  htUnset = true,
  toleranceMm,
  voiceEnabled,
  soundSettings,
  isSimulator,
  zone = 2,
  curvatureRefraction = true,
  backgroundMap = 'gsi_pale',
  onChangeBackgroundMap,
  mapOverlay,
  alignmentRoute = null,
  onUpdateAlignmentRoute,
  onSelectTarget,
  onUpdateToleranceMm,
  onUpdateHt,
  onToggleVoice,
  onUpdateSoundSettings,
  onOpenStationSetup,
  onOpenCogo,
  onOpenExchange,
  onOpenInspection,
  onOpenTieDistance,
  onMeasureSingle,
  onCancelMeasure,
  onReleaseTracking,
  onStartTrkContinuous,
  onStopTrkContinuous,
  onContinuousChange,
  forceStopSeq = 0,
  onAddLine,
  onTurnToTarget,
  onTurnToPoint,
  observations = [],
  onMoveSimPrism,
  onMoveSimPrismNearTarget,
  onCompleteStakeout,
  onTogglePointStaked,
  boundaryMarkerPresets,
  stakeAutoAdvance = 'next',
  onChangeStakeAutoAdvance,
  onlyUnstaked: onlyUnstakedProp,
  onChangeOnlyUnstaked,
  listPoints,
  hiddenPointIds = [],
  hiddenPointCount = 0,
  onHidePoint,
  onUnhidePoint,
  onOpenPointVisibility,
  onShowTopNotice,
}) => {
  const [stakeSection, setStakeSection] = useState<'coord' | 'route'>('coord');
  const [viewTab, setViewTab] = useState<'list' | 'map' | 'radar' | 'numeric'>('list');
  const [mapPickedCardOpen, setMapPickedCardOpen] = useState(false);
  const [autoRadarThresholdM, setAutoRadarThresholdM] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem('s5_stake_auto_radar_dist_v1');
      if (saved !== null) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 20) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return 2;
  });
  const handleChangeAutoRadarThresholdM = (distM: number) => {
    setAutoRadarThresholdM(distM);
    if (distM <= 0) setAutoRadarTargetId(null);
    try {
      window.localStorage.setItem('s5_stake_auto_radar_dist_v1', String(distM));
    } catch {
      // ignore storage errors
    }
  };
  const [autoRadarTargetId, setAutoRadarTargetId] = useState<string | null>(null);
  const [stakedMapConfirmMode, setStakedMapConfirmMode] = useState(false);
  const [mapGpsPos, setMapGpsPos] = useState<{x: number; y: number; accuracyM: number} | null>(null);
  const navigateViewTab = (nextTab: 'list' | 'radar' | 'map' | 'numeric') => {
    setMapPickedCardOpen(false);
    if (nextTab !== 'map') {
      setAutoRadarTargetId(null);
      setMapGpsPos(null);
      setStakedMapConfirmMode(false);
    }
    setViewTab(nextTab);
  };
  const [guideTab, setGuideTab] = useState<'lr' | 'angle'>('lr');
  const [orientMode, setOrientMode] = useState<StakeoutOrientMode>(() => {
    try {
      const saved = window.localStorage.getItem('s5_stake_orient_mode_v1');
      if (saved === 'mirror' || saved === 'instrument') return saved;
    } catch {
      // ignore storage errors
    }
    return 'mirror';
  });
  const handleChangeOrientMode = (mode: StakeoutOrientMode) => {
    setOrientMode(mode);
    try {
      window.localStorage.setItem('s5_stake_orient_mode_v1', mode);
    } catch {
      // ignore storage errors
    }
  };
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [showPointLabels, setShowPointLabels] = useState(true);
  const [mapFocusRequest, setMapFocusRequest] = useState<{
    seq: number;
    mode: 'fit_visible' | 'point' | 'station';
    pointId?: string;
  } | null>(null);
  const [pickerMode, setPickerMode] = useState<'all' | 'history' | null>(null);
  const [typeFilter, setTypeFilter] = useState<'all' | 'stakeout'>('all');
  const [showConditionModal, setShowConditionModal] = useState(false);
  const [toleranceDraft, setToleranceDraft] = useState(String(toleranceMm));
  const [htDraft, setHtDraft] = useState(String(ht));
  const prevShowConditionModalRef = useRef(false);
  useEffect(() => {
    // Only reset drafts when the modal transitions from closed -> open,
    // so typing intermediate values like "0." or "1.0" isn't overwritten mid-keystroke.
    if (showConditionModal && !prevShowConditionModalRef.current) {
      setToleranceDraft(String(toleranceMm));
      setHtDraft(htUnset ? '' : String(ht));
    }
    prevShowConditionModalRef.current = showConditionModal;
  }, [showConditionModal, toleranceMm, ht, htUnset]);
  const [showRecordConfirm, setShowRecordConfirm] = useState(false);
  const [recordPointName, setRecordPointName] = useState('');
  const activeBoundaryMarkerPresets =
    boundaryMarkerPresets && boundaryMarkerPresets.length > 0
      ? boundaryMarkerPresets
      : [...BOUNDARY_MARKER_PRESETS];
  const [recordCode, setRecordCode] = useState('測設確認');
  const [recordBoundaryMarker, setRecordBoundaryMarker] = useState('');
  const [recordCustomBoundaryMarker, setRecordCustomBoundaryMarker] = useState('');
  const resolvedRecordBoundaryMarker =
    recordBoundaryMarker === 'その他'
      ? recordCustomBoundaryMarker.trim() || 'その他'
      : recordBoundaryMarker || undefined;
  const [recordNote, setRecordNote] = useState('');
  const [recordUseCurrentMeas, setRecordUseCurrentMeas] = useState(true);
  const [recordMarkStaked, setRecordMarkStaked] = useState(true);
  const [isRecordingObs, setIsRecordingObs] = useState(false);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [localOnlyUnstaked, setLocalOnlyUnstaked] = useState(false);
  const effectiveOnlyUnstaked =
    onlyUnstakedProp !== undefined ? onlyUnstakedProp : localOnlyUnstaked;
  const setEffectiveOnlyUnstaked = (val: boolean) => {
    if (onChangeOnlyUnstaked) {
      onChangeOnlyUnstaked(val);
    } else {
      setLocalOnlyUnstaked(val);
    }
  };
  const [rangeRadiusM, setRangeRadiusM] = useState<number | null>(null);
  const [listSearchQuery, setListSearchQuery] = useState('');
  const [listVisibleLimit, setListVisibleLimit] = useState(120);
  const [pickerVisibleLimit, setPickerVisibleLimit] = useState(150);
  useEffect(() => {
    setListVisibleLimit(120);
  }, [effectiveOnlyUnstaked, typeFilter, rangeRadiusM, listSearchQuery]);
  useEffect(() => {
    setPickerVisibleLimit(150);
  }, [pickerMode, typeFilter]);
  const [isContinuous, setIsContinuous] = useState(false);
  const continuousActiveRef = useRef(false);
  const singleShotPendingRef = useRef(false);
  const [slewNotice, setSlewNotice] = useState<string | null>(null);
  const [slewNoticeIsError, setSlewNoticeIsError] = useState(false);

  useEffect(() => {
    if (!onShowTopNotice) return;
    if (!slewNotice) {
      onShowTopNotice(null);
      return;
    }
    const tone: 'ok' | 'warn' | 'error' = slewNoticeIsError
      ? 'error'
      : slewNotice.includes('記録しました') || slewNotice.includes('完了')
      ? 'ok'
      : 'warn';
    const isOngoing = slewNotice.includes('旋回中') || slewNotice.includes('捕捉中');
    onShowTopNotice(slewNotice, tone, isOngoing ? 0 : tone === 'error' ? 3600 : 2600);
  }, [slewNotice, slewNoticeIsError, onShowTopNotice]);
  const [isTurningToTarget, setIsTurningToTarget] = useState(false);
  const latestWarningRef = useRef<string | undefined>(telemetry.lastWarning);
  latestWarningRef.current = telemetry.lastWarning;
  const soundSettingsRef = useRef<SoundSettings>(soundSettings);
  soundSettingsRef.current = soundSettings;

  useEffect(() => {
    if (!slewNotice || slewNoticeIsError) return;
    const t = window.setTimeout(() => {
      setSlewNotice(null);
    }, 3500);
    return () => window.clearTimeout(t);
  }, [slewNotice, slewNoticeIsError]);
  const wasInToleranceRef = useRef(false);

  // Adjacent line distances & arbitrary point distance measurement
  const [showAdjacentDist, setShowAdjacentDist] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('s5_stake_show_adjacent_dist_v1');
      if (saved === '1') return true;
      if (saved === '0') return false;
    } catch {
      // ignore
    }
    return false;
  });
  const handleToggleAdjacentDist = (nextVal: boolean) => {
    setShowAdjacentDist(nextVal);
    try {
      window.localStorage.setItem('s5_stake_show_adjacent_dist_v1', nextVal ? '1' : '0');
    } catch {
      // ignore
    }
  };
  const [measureTarget, setMeasureTarget] = useState<
    | {kind: 'point'; pointId: string}
    | {kind: 'coord'; x: number; y: number; name: string}
    | null
  >(null);
  const [showMeasurePicker, setShowMeasurePicker] = useState(false);
  const [measureSearchQuery, setMeasureSearchQuery] = useState('');
  const [pickMeasureOnMap, setPickMeasureOnMap] = useState(false);
  const [recentStakedTargetIds, setRecentStakedTargetIds] = useState<string[]>([]);

  // Route (路線 / 路線(測点)) state
  const [localRouteIds, setLocalRouteIds] = useState<string[]>(() =>
    alignmentRoute?.pointIds ?? points.slice(0, 2).map((p) => p.id)
  );
  const [routeIntervalM, setRouteIntervalM] = useState<number>(alignmentRoute?.intervalM ?? 10);
  const [selectedStationIdx, setSelectedStationIdx] = useState<number>(0);

  const activeRouteIds = alignmentRoute?.pointIds ?? localRouteIds;
  const isStationReady = station.isOriented && station.setupConfirmed !== false;

  const baseStakeTargets = useMemo(() => {
    return points.filter((p) => {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
      const isOccupiedStation =
        p.name === station.stationName &&
        Math.hypot(p.x - station.stationX, p.y - station.stationY) < 0.005;
      return !isOccupiedStation;
    });
  }, [points, station.stationName, station.stationX, station.stationY]);

  const stakeoutOnlyCount = useMemo(
    () => baseStakeTargets.filter((p) => p.type === 'stakeout').length,
    [baseStakeTargets]
  );

  const typeFilteredTargets = useMemo(
    () =>
      typeFilter === 'stakeout'
        ? baseStakeTargets.filter((p) => p.type === 'stakeout')
        : baseStakeTargets,
    [baseStakeTargets, typeFilter]
  );

  const unstakedTargets = useMemo(
    () => typeFilteredTargets.filter((p) => !p.staked),
    [typeFilteredTargets]
  );

  const stakeTargets = effectiveOnlyUnstaked ? unstakedTargets : typeFilteredTargets;

  const hiddenPointIdSet = useMemo(() => new Set(hiddenPointIds), [hiddenPointIds]);

  const allListBaseTargets = useMemo(() => {
    const src = listPoints ?? points;
    return src.filter((p) => {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
      const isOccupiedStation =
        p.name === station.stationName &&
        Math.hypot(p.x - station.stationX, p.y - station.stationY) < 0.005;
      return !isOccupiedStation;
    });
  }, [listPoints, points, station.stationName, station.stationX, station.stationY]);

  const modalStakeTargets = useMemo(() => {
    const byType =
      typeFilter === 'stakeout'
        ? allListBaseTargets.filter((p) => p.type === 'stakeout')
        : allListBaseTargets;
    return effectiveOnlyUnstaked ? byType.filter((p) => !p.staked) : byType;
  }, [allListBaseTargets, typeFilter, effectiveOnlyUnstaked]);

  const filteredListTargets = useMemo(() => {
    const q = listSearchQuery.trim().toLowerCase();
    if (rangeRadiusM == null && !q) return modalStakeTargets;
    return modalStakeTargets.filter((p) => {
      if (
        rangeRadiusM != null &&
        Math.hypot(p.x - station.stationX, p.y - station.stationY) > rangeRadiusM
      ) {
        return false;
      }
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !(p.code || '').toLowerCase().includes(q) &&
        !(p.note || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [modalStakeTargets, rangeRadiusM, listSearchQuery, station.stationX, station.stationY]);

  const routeSelectPoints = useMemo(() => {
    if (points.length <= 500) return points;
    const base = points.slice(0, 500);
    for (const rid of activeRouteIds) {
      if (rid && !base.some((p) => p.id === rid)) {
        const found = points.find((p) => p.id === rid);
        if (found) base.push(found);
      }
    }
    return base;
  }, [points, activeRouteIds]);

  const historyTargets = useMemo(() => points.filter((p) => p.staked), [points]);
  const historyListTargets = useMemo(
    () => (listPoints ?? points).filter((p) => p.staked),
    [listPoints, points]
  );

  // Generate Alignment Station points along route
  const routeStations: GeneratedStationPoint[] = useMemo(() => {
    const verts = activeRouteIds
      .map((id) => points.find((p) => p.id === id))
      .filter((p): p is SurveyPoint => !!p);
    if (verts.length < 2) return [];
    const interval = Math.max(1, routeIntervalM);
    const out: GeneratedStationPoint[] = [];

    const segLengths: number[] = [];
    for (let i = 0; i < verts.length - 1; i++) {
      segLengths.push(Math.hypot(verts[i + 1].x - verts[i].x, verts[i + 1].y - verts[i].y));
    }
    const totalLen = segLengths.reduce((s, v) => s + v, 0);
    if (totalLen < 0.01) return [];

    const sampleAt = (d: number, label: string): GeneratedStationPoint => {
      let rem = Math.max(0, Math.min(totalLen, d));
      for (let i = 0; i < segLengths.length; i++) {
        const len = segLengths[i];
        if (rem <= len + 1e-6 || i === segLengths.length - 1) {
          const t = len > 1e-6 ? Math.min(1, rem / len) : 0;
          const a = verts[i];
          const b = verts[i + 1];
          return {
            id: `rt_st_${d.toFixed(2)}`,
            name: label,
            x: a.x + (b.x - a.x) * t,
            y: a.y + (b.y - a.y) * t,
            z: a.z + (b.z - a.z) * t,
            code: '路線測点',
            type: 'stakeout',
            createdAt: '',
            chainageM: d,
          };
        }
        rem -= len;
      }
      const last = verts[verts.length - 1];
      return {...last, id: 'rt_ep', name: 'EP', chainageM: totalLen};
    };

    out.push(sampleAt(0, 'BP (0+00)'));
    for (let d = interval; d < totalLen - 0.1; d += interval) {
      const no = Math.floor(d / 20);
      const plus = d - no * 20;
      out.push(sampleAt(d, `NO.${no}+${plus.toFixed(0)}`));
    }
    out.push(sampleAt(totalLen, `EP (${totalLen.toFixed(1)}m)`));
    return out;
  }, [activeRouteIds, points, routeIntervalM]);

  const coordTarget =
    stakeTargets.find((p) => p.id === selectedTargetId) ??
    typeFilteredTargets.find((p) => p.id === selectedTargetId) ??
    baseStakeTargets.find((p) => p.id === selectedTargetId) ??
    points.find(
      (p) => p.id === selectedTargetId && Number.isFinite(p.x) && Number.isFinite(p.y)
    ) ??
    stakeTargets[0] ??
    (effectiveOnlyUnstaked ? null : baseStakeTargets[0]) ??
    null;

  const routeTarget = routeStations[selectedStationIdx] ?? routeStations[0] ?? null;
  const target = stakeSection === 'route' && routeTarget ? routeTarget : coordTarget;

  const mapPoints = useMemo(() => {
    if (stakeSection === 'route' && routeStations.length > 0) {
      const existingIds = new Set(points.map((p) => p.id));
      return [...points, ...routeStations.filter((rs) => !existingIds.has(rs.id))];
    }
    return points;
  }, [points, stakeSection, routeStations]);

  const handlePickTargetFromMap = (pt: SurveyPoint) => {
    playUiBeep(soundSettingsRef.current);
    setPickMeasureOnMap(false);
    if (
      measureTarget &&
      measureTarget.kind === 'point' &&
      measureTarget.pointId === pt.id
    ) {
      setMeasureTarget(null);
    }
    if (pt.id.startsWith('rt_st_') || pt.id === 'rt_ep') {
      const idx = routeStations.findIndex((rs) => rs.id === pt.id);
      if (idx >= 0) {
        setStakeSection('route');
        setSelectedStationIdx(idx);
        setMapPickedCardOpen(true);
      }
      return;
    }
    if (stakeSection === 'route') {
      setStakeSection('coord');
    }
    if (typeFilter === 'stakeout' && pt.type !== 'stakeout') {
      setTypeFilter('all');
    }
    onSelectTarget(pt.id);
    setMapPickedCardOpen(true);
  };

  const [stakeShot, setStakeShot] = useState<{
    targetId: string;
    haRad: number;
    vaRad: number;
    sd: number;
    ppm: number;
    face: 1 | 2;
    sdSeq: number;
  } | null>(null);
  const targetEntrySdSeqRef = useRef<number>(telemetry.sdSeq ?? 0);
  const lastTargetIdForSdRef = useRef<string | null>(target?.id ?? null);
  const latestSdSeqRef = useRef<number>(telemetry.sdSeq ?? 0);
  latestSdSeqRef.current = telemetry.sdSeq ?? 0;

  if (lastTargetIdForSdRef.current !== (target?.id ?? null)) {
    lastTargetIdForSdRef.current = target?.id ?? null;
    targetEntrySdSeqRef.current = telemetry.sdSeq ?? 0;
  }

  useEffect(() => {
    setStakeShot(null);
    targetEntrySdSeqRef.current = latestSdSeqRef.current;
  }, [target?.id]);

  // Latch a completed shot / continuous reading for this target ONLY when the user
  // actively initiated 連続 or 観測 (never merely because a prism was caught).
  useEffect(() => {
    if (!target) return;
    if (!isContinuous && !singleShotPendingRef.current) return;
    const seq = telemetry.sdSeq ?? 0;
    if (
      seq > targetEntrySdSeqRef.current &&
      Number.isFinite(telemetry.sd) &&
      telemetry.sd > 0.001
    ) {
      setStakeShot((prev) => {
        if (prev && prev.targetId === target.id && prev.sdSeq === seq) return prev;
        return {
          targetId: target.id,
          haRad: telemetry.haRad,
          vaRad: telemetry.vaRad,
          sd: telemetry.sd,
          ppm: telemetry.ppm,
          face: telemetry.face,
          sdSeq: seq,
        };
      });
    }
  }, [
    target?.id,
    isContinuous,
    telemetry.sdSeq,
    telemetry.sd,
    telemetry.vaRad,
    telemetry.haRad,
    telemetry.ppm,
    telemetry.face,
  ]);

  const isActivelyObserving = isContinuous || singleShotPendingRef.current;
  const hasLiveSdForTarget =
    isActivelyObserving &&
    Number.isFinite(telemetry.sd) &&
    telemetry.sd > 0.001 &&
    (telemetry.sdSeq ?? 0) > targetEntrySdSeqRef.current;
  const activeStakeShot =
    stakeShot &&
    target &&
    stakeShot.targetId === target.id &&
    Number.isFinite(stakeShot.sd) &&
    stakeShot.sd > 0.001
      ? stakeShot
      : null;
  const hasValidSd = hasLiveSdForTarget || Boolean(activeStakeShot);
  const useLiveSdValues = isContinuous
    ? hasLiveSdForTarget &&
      (!activeStakeShot || (telemetry.sdSeq ?? 0) >= activeStakeShot.sdSeq)
    : singleShotPendingRef.current
    ? hasLiveSdForTarget &&
      (!activeStakeShot || (telemetry.sdSeq ?? 0) > activeStakeShot.sdSeq)
    : false;

  const isPrismCaught = Boolean(
    telemetry.prismLocked &&
      telemetry.edmMode !== 'DR' &&
      telemetry.trackingMode !== 'MANUAL'
  );
  // When a prism is newly caught outside 連続 / 観測, clear any stale distance reading
  // so Stakeout displays Left/Right angle tracking only until 連続 (or 観測) is pressed.
  const prevPrismCaughtRef = useRef<boolean>(isPrismCaught);
  useEffect(() => {
    const wasCaught = prevPrismCaughtRef.current;
    prevPrismCaughtRef.current = isPrismCaught;
    if (!wasCaught && isPrismCaught && !isContinuous && !singleShotPendingRef.current) {
      setStakeShot(null);
      targetEntrySdSeqRef.current = latestSdSeqRef.current;
    }
  }, [isPrismCaught, isContinuous]);
  // Always track live TS horizontal angle (haRad/face) so left/right distance updates
  // when the prism is caught OR when the instrument is moved manually.
  // Observed distance (sd/vaRad) updates continuously only during 連続測距 / active 観測,
  // and stays frozen at activeStakeShot after a normal single-shot precision observation
  // (where autolock is released so the TS stops at that position).
  const effectiveHaRad = telemetry.haRad;
  const effectiveVaRad = useLiveSdValues
    ? telemetry.vaRad
    : activeStakeShot
    ? activeStakeShot.vaRad
    : telemetry.vaRad;
  const effectiveSd = useLiveSdValues
    ? telemetry.sd
    : activeStakeShot
    ? activeStakeShot.sd
    : 0;
  const effectivePpm = useLiveSdValues
    ? telemetry.ppm
    : activeStakeShot
    ? activeStakeShot.ppm
    : telemetry.ppm;
  const effectiveFace = telemetry.face;

  const currentPos = calcPointFromPolar({
    stationX: station.stationX,
    stationY: station.stationY,
    stationZ: station.stationZ,
    hi: station.hiUnset ? 0 : station.hi,
    ht: htUnset ? 0 : ht,
    haRad: effectiveHaRad,
    vaRad: effectiveVaRad,
    sd: effectiveSd,
    zeroOffsetRad: station.backsightZeroOffsetRad,
    scaleFactor,
    prismConstMm: selectedPrism.constantMm,
    ppm: effectivePpm,
    face: effectiveFace,
    curvatureRefraction,
  });

  // When neither 連続 nor 観測 has produced a valid horizontal distance for the current target yet,
  // ALWAYS project along the instrument's current facing angle (telemetry.haRad)
  // so Left/Right target difference updates live from instrument orientation and never collapses to 0.
  const hasEffectiveHd =
    hasValidSd && Number.isFinite(currentPos.hd) && currentPos.hd > 0.01;
  const effectivePos = useMemo(() => {
    if (!target || hasEffectiveHd) return currentPos;
    const targetHdForAngle = Math.hypot(target.x - station.stationX, target.y - station.stationY);
    const projHd = Math.max(0.1, targetHdForAngle);
    const liveAz = currentPos.azimuthRad;
    return {
      ...currentPos,
      x: station.stationX + projHd * Math.cos(liveAz),
      y: station.stationY + projHd * Math.sin(liveAz),
      hd: projHd,
      z: target.z,
    };
  }, [currentPos, target, hasEffectiveHd, station.stationX, station.stationY]);

  const guidance = target
    ? calcStakeoutGuidance({
        stationX: station.stationX,
        stationY: station.stationY,
        stationZ: station.stationZ,
        hi: station.hiUnset ? 0 : station.hi,
        ht: htUnset ? 0 : ht,
        zeroOffsetRad: station.backsightZeroOffsetRad,
        currentHaRad: effectivePos.azimuthRad - station.backsightZeroOffsetRad,
        currentHd: effectivePos.hd,
        currentZ: effectivePos.z,
        target,
        scaleFactor,
      })
    : null;

  const adjacentSegments = useMemo(() => {
    if (!target || stakeSection !== 'coord') return [];
    const pointById = new Map(points.map((p) => [p.id, p]));
    const coordKey = (x: number, y: number) =>
      `${Math.round(x * 500)}_${Math.round(y * 500)}`;
    const pointByCoord = new Map<string, SurveyPoint>();
    for (const p of points) {
      const ck = coordKey(p.x, p.y);
      if (!pointByCoord.has(ck)) pointByCoord.set(ck, p);
    }
    const targetCoordKey = coordKey(target.x, target.y);

    const byNeighborKey = new Map<
      string,
      {
        neighbor: SurveyPoint;
        lineNames: string[];
        hd: number;
        sd: number;
        dz: number;
        azimuthRad: number;
      }
    >();

    const isSameXY = (ax: number, ay: number, bx: number, by: number) =>
      Math.hypot(ax - bx, ay - by) <= 0.002;

    const addNeighborPt = (neighbor: SurveyPoint | null | undefined, lineName: string) => {
      if (!neighbor) return;
      if (neighbor.id === target.id || isSameXY(neighbor.x, neighbor.y, target.x, target.y)) {
        return;
      }
      const dedupeKey = pointById.has(neighbor.id)
        ? `id:${neighbor.id}`
        : `xy:${coordKey(neighbor.x, neighbor.y)}`;
      const existing = byNeighborKey.get(dedupeKey);
      if (existing) {
        if (lineName && !existing.lineNames.includes(lineName)) {
          existing.lineNames.push(lineName);
        }
        return;
      }
      const res = calcAzimuthAndDist(
        target.x,
        target.y,
        target.z,
        neighbor.x,
        neighbor.y,
        neighbor.z
      );
      byNeighborKey.set(dedupeKey, {
        neighbor,
        lineNames: lineName ? [lineName] : [],
        hd: res.hd,
        sd: res.sd,
        dz: neighbor.z - target.z,
        azimuthRad: res.azimuthRad,
      });
    };

    for (const ln of lines) {
      const verts: SurveyPoint[] = [];
      if (ln.pointIds.length >= 2) {
        for (let i = 0; i < ln.pointIds.length; i++) {
          const pid = ln.pointIds[i];
          const byId = pointById.get(pid);
          if (byId) {
            verts.push(byId);
          } else if (ln.coords && ln.coords[i]) {
            const c = ln.coords[i];
            const matched = pointByCoord.get(coordKey(c.x, c.y));
            verts.push(
              matched ?? {
                id: `ln_v_${ln.id}_${i}`,
                name: `${ln.name || '線'}-${i + 1}`,
                x: c.x,
                y: c.y,
                z: target.z,
                code: '',
                type: 'measured',
                createdAt: '',
              }
            );
          }
        }
      } else if (ln.coords && ln.coords.length >= 2) {
        for (let i = 0; i < ln.coords.length; i++) {
          const c = ln.coords[i];
          const matched = pointByCoord.get(coordKey(c.x, c.y));
          verts.push(
            matched ?? {
              id: `ln_v_${ln.id}_${i}`,
              name: `${ln.name || '線'}-${i + 1}`,
              x: c.x,
              y: c.y,
              z: target.z,
              code: '',
              type: 'measured',
              createdAt: '',
            }
          );
        }
      }
      if (verts.length < 2) continue;

      const first = verts[0];
      const last = verts[verts.length - 1];
      const isClosed =
        verts.length >= 3 &&
        (first.id === last.id || isSameXY(first.x, first.y, last.x, last.y));

      for (let i = 0; i < verts.length; i++) {
        const v = verts[i];
        const matchesTarget =
          v.id === target.id ||
          coordKey(v.x, v.y) === targetCoordKey ||
          isSameXY(v.x, v.y, target.x, target.y);
        if (!matchesTarget) continue;

        if (i > 0) addNeighborPt(verts[i - 1], ln.name);
        else if (isClosed) addNeighborPt(verts[verts.length - 2], ln.name);

        if (i + 1 < verts.length) addNeighborPt(verts[i + 1], ln.name);
        else if (isClosed) addNeighborPt(verts[1], ln.name);
      }
    }

    return Array.from(byNeighborKey.values()).sort((a, b) => a.hd - b.hd);
  }, [target, stakeSection, lines, points]);

  const prevStakedInfo = useMemo(() => {
    if (!target) return null;
    const pool = stakeSection === 'route' && routeStations.length > 0 ? routeStations : points;
    let prevPt: SurveyPoint | null = null;

    for (const id of recentStakedTargetIds) {
      if (id === target.id) continue;
      const found = pool.find((p) => p.id === id);
      if (found && Number.isFinite(found.x) && Number.isFinite(found.y)) {
        prevPt = found;
        break;
      }
    }

    if (!prevPt && stakeSection === 'coord') {
      const stakedCandidates = points.filter(
        (p) => p.staked && p.id !== target.id && Number.isFinite(p.x) && Number.isFinite(p.y)
      );
      if (stakedCandidates.length > 0) {
        for (const obs of observations) {
          if (obs.pattern !== '測設') continue;
          const byPrefix = stakedCandidates.find(
            (p) =>
              obs.targetName === `${p.name}_SO` ||
              obs.targetName.startsWith(`${p.name}_SO_`)
          );
          if (byPrefix) {
            prevPt = byPrefix;
            break;
          }
          const near = stakedCandidates.find(
            (p) => Math.hypot(p.x - obs.x, p.y - obs.y) < 0.5
          );
          if (near) {
            prevPt = near;
            break;
          }
        }
        if (!prevPt) {
          prevPt = stakedCandidates[stakedCandidates.length - 1];
        }
      }
    }

    if (!prevPt) return null;
    if (Math.hypot(prevPt.x - target.x, prevPt.y - target.y) <= 0.002) return null;
    const res = calcAzimuthAndDist(prevPt.x, prevPt.y, prevPt.z, target.x, target.y, target.z);
    return {
      point: prevPt,
      hd: res.hd,
      sd: res.sd,
      dz: target.z - prevPt.z,
      azimuthRad: res.azimuthRad,
    };
  }, [target, stakeSection, routeStations, points, recentStakedTargetIds, observations]);

  const mapNeighborItems = useMemo(() => {
    if (!target) return [];
    if (stakeSection === 'route' && routeStations.length > 1) {
      const idx = routeStations.findIndex((s) => s.id === target.id);
      const out: Array<{
        neighbor: SurveyPoint;
        hd: number;
        sd: number;
        dz: number;
        azimuthRad: number;
        isCadLine: boolean;
      }> = [];
      if (idx > 0) {
        const nb = routeStations[idx - 1];
        if (!prevStakedInfo || nb.id !== prevStakedInfo.point.id) {
          const res = calcAzimuthAndDist(target.x, target.y, target.z, nb.x, nb.y, nb.z);
          out.push({
            neighbor: nb,
            hd: res.hd,
            sd: res.sd,
            dz: nb.z - target.z,
            azimuthRad: res.azimuthRad,
            isCadLine: true,
          });
        }
      }
      if (idx >= 0 && idx + 1 < routeStations.length) {
        const nb = routeStations[idx + 1];
        if (!prevStakedInfo || nb.id !== prevStakedInfo.point.id) {
          const res = calcAzimuthAndDist(target.x, target.y, target.z, nb.x, nb.y, nb.z);
          out.push({
            neighbor: nb,
            hd: res.hd,
            sd: res.sd,
            dz: nb.z - target.z,
            azimuthRad: res.azimuthRad,
            isCadLine: true,
          });
        }
      }
      return out;
    }

    if (adjacentSegments.length > 0) {
      return adjacentSegments.map((seg) => ({
        neighbor: seg.neighbor,
        hd: seg.hd,
        sd: seg.sd,
        dz: seg.dz,
        azimuthRad: seg.azimuthRad,
        isCadLine: true,
      }));
    }

    const candidates = baseStakeTargets
      .filter((p) => {
        if (p.id === target.id) return false;
        if (Math.hypot(p.x - target.x, p.y - target.y) <= 0.002) return false;
        if (prevStakedInfo && p.id === prevStakedInfo.point.id) return false;
        return true;
      })
      .map((p) => {
        const res = calcAzimuthAndDist(target.x, target.y, target.z, p.x, p.y, p.z);
        return {
          neighbor: p,
          hd: res.hd,
          sd: res.sd,
          dz: p.z - target.z,
          azimuthRad: res.azimuthRad,
          isCadLine: false,
        };
      })
      .sort((a, b) => a.hd - b.hd);

    return candidates.slice(0, 2);
  }, [target, stakeSection, routeStations, adjacentSegments, baseStakeTargets, prevStakedInfo]);

  const arbitraryMeasure = useMemo(() => {
    if (!target || !measureTarget) return null;
    if (measureTarget.kind === 'point') {
      if (measureTarget.pointId === target.id) return null;
      const pt = points.find((p) => p.id === measureTarget.pointId);
      if (!pt) return null;
      const calc = calcAzimuthAndDist(target.x, target.y, target.z, pt.x, pt.y, pt.z);
      const dx = pt.x - target.x;
      const dy = pt.y - target.y;
      const dz = pt.z - target.z;
      const slopePct = calc.hd > 1e-6 ? (dz / calc.hd) * 100 : null;
      return {
        pointId: pt.id,
        name: pt.name,
        x: pt.x,
        y: pt.y,
        z: pt.z,
        hasZ: true,
        hd: calc.hd,
        sd: calc.sd,
        azimuthRad: calc.azimuthRad,
        dx,
        dy,
        dz,
        slopePct,
      };
    }
    const calc = calcAzimuthAndDist(
      target.x,
      target.y,
      target.z,
      measureTarget.x,
      measureTarget.y,
      target.z
    );
    if (calc.hd < 0.001) return null;
    return {
      pointId: null as string | null,
      name: measureTarget.name,
      x: measureTarget.x,
      y: measureTarget.y,
      z: target.z,
      hasZ: false,
      hd: calc.hd,
      sd: calc.hd,
      azimuthRad: calc.azimuthRad,
      dx: measureTarget.x - target.x,
      dy: measureTarget.y - target.y,
      dz: 0,
      slopePct: null as number | null,
    };
  }, [target, measureTarget, points]);

  const mapPreviewSegments = useMemo(() => {
    if (!target || stakedMapConfirmMode) return [];
    const segs: Array<{
      from: {x: number; y: number};
      to: {x: number; y: number};
      dashed?: boolean;
      color?: string;
      label?: string;
    }> = [];
    const matchesArbitrary = (pt: {id: string; x: number; y: number}) =>
      Boolean(
        arbitraryMeasure &&
          ((arbitraryMeasure.pointId && pt.id === arbitraryMeasure.pointId) ||
            Math.hypot(pt.x - arbitraryMeasure.x, pt.y - arbitraryMeasure.y) < 0.002)
      );

    if (viewTab === 'map') {
      const stationToTargetHd = Math.hypot(
        target.x - station.stationX,
        target.y - station.stationY
      );
      if (stationToTargetHd >= 0.001) {
        segs.push({
          from: {x: station.stationX, y: station.stationY},
          to: {x: target.x, y: target.y},
          dashed: false,
          color: '#2563EB',
          label: `器械 ${fmtDist(stationToTargetHd)}m`,
        });
      }
      if (prevStakedInfo && !matchesArbitrary(prevStakedInfo.point)) {
        segs.push({
          from: {x: prevStakedInfo.point.x, y: prevStakedInfo.point.y},
          to: {x: target.x, y: target.y},
          dashed: true,
          color: '#059669',
          label: `前測設 ${fmtDist(prevStakedInfo.hd)}m`,
        });
      }
      for (const seg of mapNeighborItems) {
        if (matchesArbitrary(seg.neighbor)) continue;
        if (
          prevStakedInfo &&
          (seg.neighbor.id === prevStakedInfo.point.id ||
            Math.hypot(seg.neighbor.x - prevStakedInfo.point.x, seg.neighbor.y - prevStakedInfo.point.y) <
              0.002)
        ) {
          continue;
        }
        segs.push({
          from: {x: target.x, y: target.y},
          to: {x: seg.neighbor.x, y: seg.neighbor.y},
          dashed: true,
          color: '#0284C7',
          label: `隣 ${fmtDist(seg.hd)}m`,
        });
      }
    } else if (showAdjacentDist) {
      for (const seg of adjacentSegments) {
        if (matchesArbitrary(seg.neighbor)) continue;
        segs.push({
          from: {x: target.x, y: target.y},
          to: {x: seg.neighbor.x, y: seg.neighbor.y},
          dashed: true,
          color: '#0284C7',
          label: `${fmtDist(seg.hd)}m`,
        });
      }
    }
    if (arbitraryMeasure) {
      segs.push({
        from: {x: target.x, y: target.y},
        to: {x: arbitraryMeasure.x, y: arbitraryMeasure.y},
        dashed: true,
        color: '#7C3AED',
        label: `${fmtDist(arbitraryMeasure.hd)}m`,
      });
    }
    return segs;
  }, [
    target,
    viewTab,
    station.stationX,
    station.stationY,
    prevStakedInfo,
    mapNeighborItems,
    showAdjacentDist,
    adjacentSegments,
    arbitraryMeasure,
    stakedMapConfirmMode,
  ]);

  const radialMm = guidance ? Math.round(guidance.radialError * 1000) : 9999;
  // Exact radial error of the latched observation (haRad + vaRad + sd from activeStakeShot),
  // so 記録/打設 modal & saved note match frozenTelemetry even if the TS moved afterwards.
  const frozenRadialMm = useMemo(() => {
    if (!target || !activeStakeShot) return null;
    const fPos = calcPointFromPolar({
      stationX: station.stationX,
      stationY: station.stationY,
      stationZ: station.stationZ,
      hi: station.hiUnset ? 0 : station.hi,
      ht: htUnset ? 0 : ht,
      haRad: activeStakeShot.haRad,
      vaRad: activeStakeShot.vaRad,
      sd: activeStakeShot.sd,
      zeroOffsetRad: station.backsightZeroOffsetRad,
      scaleFactor,
      prismConstMm: selectedPrism.constantMm,
      ppm: activeStakeShot.ppm,
      face: activeStakeShot.face,
      curvatureRefraction,
    });
    return Math.round(Math.hypot(target.x - fPos.x, target.y - fPos.y) * 1000);
  }, [
    target,
    activeStakeShot,
    station.stationX,
    station.stationY,
    station.stationZ,
    station.hiUnset,
    station.hi,
    station.backsightZeroOffsetRad,
    htUnset,
    ht,
    scaleFactor,
    selectedPrism.constantMm,
    curvatureRefraction,
  ]);
  const recordEffectiveRadialMm = frozenRadialMm ?? (hasValidSd ? radialMm : null);
  const isWithinTolerance = hasValidSd && radialMm <= toleranceMm;

  useEffect(() => {
    if (
      (viewTab === 'radar' || viewTab === 'map' || viewTab === 'numeric') &&
      isWithinTolerance &&
      !wasInToleranceRef.current
    ) {
      triggerStakeGuideFeedback(soundSettings, '許容範囲内です。打設位置です。');
    }
    wasInToleranceRef.current = isWithinTolerance;
  }, [viewTab, isWithinTolerance, soundSettings]);

  const latestStakeSoundRef = useRef<{
    radialErrorM: number | null;
    isWithinTolerance: boolean;
    soundSettings: SoundSettings;
    isSlewing: boolean;
  }>({
    radialErrorM: hasValidSd ? guidance?.radialError ?? null : null,
    isWithinTolerance,
    soundSettings,
    isSlewing: telemetry.isSlewing || telemetry.isSearching,
  });
  latestStakeSoundRef.current = {
    radialErrorM: hasValidSd ? guidance?.radialError ?? null : null,
    isWithinTolerance,
    soundSettings,
    isSlewing: telemetry.isSlewing || telemetry.isSearching,
  };

  const onContinuousChangeRef = useRef(onContinuousChange);
  onContinuousChangeRef.current = onContinuousChange;

  useEffect(() => {
    onContinuousChangeRef.current?.(isContinuous);
    return () => {
      onContinuousChangeRef.current?.(false);
    };
  }, [isContinuous]);

  useEffect(() => {
    if (!forceStopSeq) return;
    continuousActiveRef.current = false;
    setIsContinuous((prev) => (prev ? false : prev));
    setSlewNotice(null);
    setSlewNoticeIsError(false);
  }, [forceStopSeq]);

  // Stepped distance beep cadence while TRK continuous stakeout is active:
  // >1m (1050ms), <=1m (750ms), <=50cm (540ms), <=20cm (380ms), <=10cm (260ms), <=5cm (170ms), <=1cm (110ms), within tolerance (75ms)
  useEffect(() => {
    if (!isContinuous) return;
    let lastBeepAt = 0;
    let lastVibrateAt = 0;
    const maybePlay = () => {
      const st = latestStakeSoundRef.current;
      if (st.isSlewing || st.radialErrorM === null) return;
      if ((st.soundSettings.measuringTone ?? 'beep') === 'none') return;
      const now = Date.now();
      const intervalMs = getStakeTrkBeepIntervalMs(st.radialErrorM, st.isWithinTolerance);
      if (now - lastBeepAt >= intervalMs) {
        const shouldVib = now - lastVibrateAt >= 280;
        playStakeTrkProximityBeep(
          st.soundSettings,
          st.radialErrorM,
          st.isWithinTolerance,
          shouldVib
        );
        lastBeepAt = now;
        if (shouldVib) lastVibrateAt = now;
      }
    };
    maybePlay();
    const id = window.setInterval(maybePlay, 20);
    return () => window.clearInterval(id);
  }, [isContinuous]);

  const recordStakeSnapshot = (meas: S5Telemetry, fromSingleShot = false): boolean => {
    if (!target || meas.lastMeasureError || !Number.isFinite(meas.sd) || meas.sd <= 0.001) {
      return false;
    }
    setStakeShot({
      targetId: target.id,
      haRad: meas.haRad,
      vaRad: meas.vaRad,
      sd: meas.sd,
      ppm: meas.ppm,
      face: meas.face,
      sdSeq: meas.sdSeq ?? latestSdSeqRef.current,
    });
    setSlewNotice(null);
    setSlewNoticeIsError(false);
    if (fromSingleShot) {
      playSuccessBeep(soundSettingsRef.current);
    }
    return true;
  };

  const recordStakeSnapshotRef = useRef(recordStakeSnapshot);
  recordStakeSnapshotRef.current = recordStakeSnapshot;

  const onStartTrkContinuousRef = useRef(onStartTrkContinuous);
  onStartTrkContinuousRef.current = onStartTrkContinuous;
  const onStopTrkContinuousRef = useRef(onStopTrkContinuous);
  onStopTrkContinuousRef.current = onStopTrkContinuous;
  const onMeasureSingleRef = useRef(onMeasureSingle);
  onMeasureSingleRef.current = onMeasureSingle;

  const continuousSawLockRef = useRef(false);
  const continuousLossTimerRef = useRef<number | null>(null);

  // Stop 連続 automatically once the prism is truly lost.
  // When the driver's startTrkContinuous loop is active, it owns confirmed loss detection
  // so this component won't prematurely abort during 10550 startup or in-flight 10500 shots.
  useEffect(() => {
    const clearLossTimer = () => {
      if (continuousLossTimerRef.current !== null) {
        window.clearTimeout(continuousLossTimerRef.current);
        continuousLossTimerRef.current = null;
      }
    };
    const isNonPrismTarget =
      selectedPrism.kind === 'nonprism' ||
      Boolean(selectedPrism.isNonPrism) ||
      telemetry.edmMode === 'DR';
    const driverOwnsContinuous = Boolean(
      onStartTrkContinuousRef.current && onStopTrkContinuousRef.current
    );
    if (!isContinuous || isNonPrismTarget) {
      clearLossTimer();
      if (!isContinuous) continuousSawLockRef.current = false;
      return clearLossTimer;
    }
    if (isPrismCaught) {
      continuousSawLockRef.current = true;
      clearLossTimer();
      return clearLossTimer;
    }
    if (driverOwnsContinuous) {
      clearLossTimer();
      return clearLossTimer;
    }
    if (
      continuousSawLockRef.current &&
      !telemetry.isSlewing &&
      !telemetry.isSearching &&
      !telemetry.isMeasuring &&
      continuousLossTimerRef.current === null
    ) {
      continuousLossTimerRef.current = window.setTimeout(() => {
        continuousLossTimerRef.current = null;
        if (!continuousActiveRef.current) return;
        continuousActiveRef.current = false;
        setIsContinuous(false);
        setSlewNoticeIsError(true);
        setSlewNotice('プリズムを見失ったため連続測距を停止しました');
        playErrorBeep(soundSettingsRef.current);
        void onStopTrkContinuousRef.current?.();
      }, 3500);
    }
    return clearLossTimer;
  }, [
    isContinuous,
    isPrismCaught,
    telemetry.isSlewing,
    telemetry.isSearching,
    telemetry.isMeasuring,
    telemetry.edmMode,
    selectedPrism.kind,
    selectedPrism.isNonPrism,
  ]);

  // Continuous live TRK tracking loop (runs until user cancels OR prism is lost)
  useEffect(() => {
    if (!isContinuous) {
      continuousActiveRef.current = false;
      return;
    }
    continuousActiveRef.current = true;
    continuousSawLockRef.current = isPrismCaught;
    let cancelled = false;
    const startFn = onStartTrkContinuousRef.current;
    const stopFn = onStopTrkContinuousRef.current;
    if (startFn && stopFn) {
      void startFn((meas) => {
        if (cancelled || !continuousActiveRef.current) return;
        const ok = recordStakeSnapshotRef.current(meas);
        if (ok) {
          continuousSawLockRef.current = true;
        } else if (
          meas.lastMeasureError &&
          !meas.lastMeasureError.includes('中止') &&
          !meas.lastMeasureError.includes('停止')
        ) {
          setSlewNoticeIsError(true);
          setSlewNotice(`測距待機: ${meas.lastMeasureError}`);
        }
      })
        .then(() => {
          if (cancelled || !continuousActiveRef.current) return;
          // startFn returned on its own (e.g., initial search failed or prism lost)
          continuousActiveRef.current = false;
          setIsContinuous(false);
          setSlewNoticeIsError(true);
          setSlewNotice(
            continuousSawLockRef.current
              ? 'プリズムを見失ったため連続測距を停止しました'
              : 'プリズムを捕捉できなかったため連続測距を停止しました'
          );
          playErrorBeep(soundSettingsRef.current);
        })
        .catch((err) => {
          if (cancelled || !continuousActiveRef.current) return;
          continuousActiveRef.current = false;
          setIsContinuous(false);
          setSlewNoticeIsError(true);
          setSlewNotice(`連続測距エラー: ${(err as Error).message}`);
          playErrorBeep(soundSettingsRef.current);
        });
      return () => {
        cancelled = true;
        continuousActiveRef.current = false;
        void onStopTrkContinuousRef.current?.();
      };
    }
    if (!onMeasureSingleRef.current) return;
    const runFallback = async () => {
      while (!cancelled && continuousActiveRef.current) {
        const meas = await onMeasureSingleRef.current?.();
        if (cancelled || !continuousActiveRef.current || !meas) break;
        const ok = recordStakeSnapshotRef.current(meas);
        if (
          !ok &&
          meas.lastMeasureError &&
          !meas.lastMeasureError.includes('中止') &&
          !meas.lastMeasureError.includes('停止')
        ) {
          setSlewNoticeIsError(true);
          setSlewNotice(`測距待機: ${meas.lastMeasureError}`);
        }
        await new Promise((r) => window.setTimeout(r, 80));
      }
    };
    void runFallback();
    return () => {
      cancelled = true;
      continuousActiveRef.current = false;
    };
  }, [isContinuous]);

  // Clear armed auto-radar if user switches to a different target point without slewing
  useEffect(() => {
    if (autoRadarTargetId && autoRadarTargetId !== (target?.id ?? null)) {
      setAutoRadarTargetId(null);
    }
  }, [target?.id, autoRadarTargetId]);

  // Do NOT auto-measure distance just because the prism locked after 偏角 on 平面;
  // front/back distance must only be measured when the user presses 観測 or 連続.

  // Auto-switch from 平面 to 誘導 once prism (or GPS fallback) approaches the slewed target
  useEffect(() => {
    if (
      viewTab !== 'map' ||
      !target ||
      autoRadarThresholdM <= 0 ||
      autoRadarTargetId !== target.id ||
      isTurningToTarget ||
      telemetry.isSlewing
    ) {
      return;
    }
    let liveDistM: number | null = null;
    if (hasValidSd && guidance && Number.isFinite(guidance.radialError)) {
      liveDistM = guidance.radialError;
    } else if (isSimulator && Number.isFinite(simPrism.x) && Number.isFinite(simPrism.y)) {
      liveDistM = Math.hypot(simPrism.x - target.x, simPrism.y - target.y);
    } else if (mapGpsPos && mapGpsPos.accuracyM <= 12) {
      liveDistM = Math.hypot(mapGpsPos.x - target.x, mapGpsPos.y - target.y);
    }
    if (liveDistM !== null && Number.isFinite(liveDistM) && liveDistM <= autoRadarThresholdM) {
      setAutoRadarTargetId(null);
      setMapPickedCardOpen(false);
      setMapGpsPos(null);
      setViewTab('radar');
      playUiBeep(soundSettingsRef.current);
      setSlewNoticeIsError(false);
      setSlewNotice(`${target.name} 付近 (${fmtDist(liveDistM)}m) — 誘導画面へ自動切替`);
    }
  }, [
    viewTab,
    target,
    autoRadarThresholdM,
    autoRadarTargetId,
    isTurningToTarget,
    telemetry.isSlewing,
    hasValidSd,
    guidance,
    isSimulator,
    simPrism.x,
    simPrism.y,
    mapGpsPos,
  ]);

  const cycleTarget = (dir: -1 | 1) => {
    if (stakeSection === 'route') {
      if (routeStations.length === 0) return;
      setSelectedStationIdx((i) => (i + dir + routeStations.length) % routeStations.length);
      return;
    }
    if (stakeTargets.length === 0 || !target) return;
    const idx = stakeTargets.findIndex((p) => p.id === target.id);
    const nextIdx =
      idx === -1 ? 0 : (idx + dir + stakeTargets.length) % stakeTargets.length;
    onSelectTarget(stakeTargets[nextIdx].id);
  };

  if (!target || !guidance) {
    const allCompleted = effectiveOnlyUnstaked && baseStakeTargets.length > 0;
    return (
      <div className="h-full flex flex-col items-center justify-center p-6 text-center bg-[#F6F5F0] text-slate-900 space-y-3">
        <IconStakeoutTile className="w-16 h-16" />
        <div className="text-sm font-extrabold text-slate-800">
          {allCompleted
            ? `未測設の点はありません（全 ${baseStakeTargets.length} 点完了）`
            : '測設可能な座標点がありません'}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {effectiveOnlyUnstaked && (
            <button
              type="button"
              onClick={() => setEffectiveOnlyUnstaked(false)}
              className="min-h-[44px] px-4 rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] border-2 border-[#CA8A04] text-slate-950 text-xs font-extrabold shadow-xs"
            >
              すべて表示
            </button>
          )}
          {onOpenPointVisibility && hiddenPointCount > 0 && (
            <button
              type="button"
              onClick={onOpenPointVisibility}
              className="min-h-[44px] px-4 rounded-2xl bg-amber-100 hover:bg-amber-200 border-2 border-[#CA8A04] text-amber-950 text-xs font-extrabold flex items-center gap-1.5 shadow-xs"
            >
              <Eye className="w-4 h-4 shrink-0" />
              <span>表示点設定 ({hiddenPointCount})</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenExchange}
            className="min-h-[44px] px-4 rounded-2xl border-2 border-amber-300 bg-white hover:bg-[#FEF9C3] text-slate-900 text-xs font-extrabold flex items-center gap-1.5 shadow-xs"
          >
            <IconExchangeTool className="w-5 h-5 shrink-0" />
            <span>データ管理・入出力へ</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 h-full flex flex-col justify-between bg-[#F6F5F0] text-slate-900 relative">
      {/* Permanent Wide-View Compact Single-Row Top Bar: [≡] [<] Target [>] | [一覧|平面|誘導|数値] */}
      <div className="bg-[#FEFCE8] border-b border-[#EAB308] px-1.5 py-1 flex items-center justify-between gap-1 shrink-0 relative z-20">
        <div className="flex items-center gap-1 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setShowHeaderMenu((v) => !v)}
            aria-label="測設メニュー"
            className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
              showHeaderMenu
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                : 'bg-white hover:bg-[#FEF9C3] border-[#EAB308] text-slate-900'
            }`}
          >
            {showHeaderMenu ? <X className="w-4 h-4" /> : <IconViewMenu className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => cycleTarget(-1)}
            aria-label="前の測設点"
            className="w-7 h-8 rounded-lg bg-white hover:bg-[#FEF9C3] border border-amber-300 text-slate-900 flex items-center justify-center shrink-0"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setPickerMode('all')}
            className="min-h-[32px] flex-1 min-w-0 px-1.5 rounded-lg bg-white hover:bg-[#FEF9C3]/70 border border-amber-300 text-left flex items-center justify-between gap-1"
          >
            <span className="font-mono text-xs font-extrabold text-slate-950 truncate">
              {target.name}
            </span>
            {viewTab !== 'map' && (
              <span className="hidden sm:inline text-[10px] font-mono font-bold text-[#92400E] shrink-0">
                {!isStationReady
                  ? '器械点未設置'
                  : hasValidSd
                  ? `残 ${radialMm >= 1000 ? `${(radialMm / 1000).toFixed(2)}m` : `${radialMm}mm`}`
                  : `未測距 · 角差${formatDMS(Math.abs(guidance.dHaRad))}`}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => cycleTarget(1)}
            aria-label="次の測設点"
            className="w-7 h-8 rounded-lg bg-white hover:bg-[#FEF9C3] border border-amber-300 text-slate-900 flex items-center justify-center shrink-0"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="inline-flex rounded-lg bg-white border border-amber-300 p-0.5 shrink-0">
          {(
            [
              {id: 'list', label: stakeSection === 'route' ? '測点' : '一覧'},
              {id: 'map', label: '平面'},
              {id: 'radar', label: '誘導'},
              {id: 'numeric', label: '数値'},
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => navigateViewTab(t.id)}
              className={`min-h-[26px] px-1.5 sm:px-2.5 rounded-md text-[11px] font-extrabold whitespace-nowrap ${
                viewTab === t.id
                  ? 'bg-[#FACC15] text-slate-950'
                  : 'text-slate-600 hover:bg-amber-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* [≡] Menu Drawer */}
        {showHeaderMenu && (
          <>
            <div
              className="fixed inset-0 z-30"
              onClick={() => setShowHeaderMenu(false)}
            />
            <div className="absolute left-1.5 top-10 z-40 w-[268px] rounded-2xl bg-white border-2 border-[#EAB308] shadow-2xl p-2.5 space-y-2 text-xs">
              {/* 測設モード切替: 座標 / 路線 */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setStakeSection('coord');
                    setShowHeaderMenu(false);
                  }}
                  className={`min-h-[42px] px-2 rounded-xl border font-bold flex items-center justify-center gap-1.5 ${
                    stakeSection === 'coord'
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                      : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-amber-50'
                  }`}
                >
                  <DockIconAutoLock className="w-5 h-5 shrink-0" />
                  <span>座標測設</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStakeSection('route');
                    setViewTab('list');
                    setShowHeaderMenu(false);
                  }}
                  className={`min-h-[42px] px-2 rounded-xl border font-bold flex items-center justify-center gap-1.5 ${
                    stakeSection === 'route'
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                      : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-amber-50'
                  }`}
                >
                  <IconRouteAlign className="w-5 h-5 shrink-0" />
                  <span>路線測設</span>
                </button>
              </div>

              {/* Single Station Action */}
              <button
                type="button"
                onClick={() => {
                  setShowHeaderMenu(false);
                  onOpenStationSetup();
                }}
                className={`w-full min-h-[44px] px-3 rounded-xl font-extrabold text-xs flex items-center justify-center gap-2 border transition-colors ${
                  isStationReady
                    ? 'bg-[#FEF9C3] hover:bg-[#FEF08A] border-[#CA8A04] text-[#92400E]'
                    : 'bg-[#FACC15] hover:bg-[#EAB308] border-[#CA8A04] text-slate-950'
                }`}
              >
                {isStationReady ? (
                  <>
                    <IconMoveStationIllust className="w-6 h-6 shrink-0" />
                    <span>器械点移動・再設置 ({station.stationName})</span>
                  </>
                ) : (
                  <>
                    <IconStationSetupIllust className="w-6 h-6 shrink-0" />
                    <span>器械設置</span>
                  </>
                )}
              </button>

              {/* 距離測定・隣点距離・精度管理 */}
              <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    setMeasureSearchQuery('');
                    setShowMeasurePicker(true);
                  }}
                  className="min-h-[40px] px-2 rounded-xl border border-violet-300 bg-violet-50 hover:bg-violet-100 text-violet-900 font-bold flex items-center justify-center gap-1.5"
                >
                  <Ruler className="w-4 h-4 shrink-0" />
                  <span>任意点距離</span>
                </button>
                <button
                  type="button"
                  disabled={adjacentSegments.length === 0}
                  onClick={() => {
                    handleToggleAdjacentDist(!showAdjacentDist);
                    setShowHeaderMenu(false);
                  }}
                  className="min-h-[40px] px-2 rounded-xl border border-sky-300 bg-sky-50 hover:bg-sky-100 disabled:opacity-45 text-sky-900 font-bold flex items-center justify-center gap-1.5"
                >
                  <Eye className="w-4 h-4 shrink-0" />
                  <span>隣点距離 ({adjacentSegments.length})</span>
                </button>
                {onOpenInspection && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      onOpenInspection();
                    }}
                    className="min-h-[40px] px-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-emerald-50 text-slate-800 font-bold flex items-center justify-center gap-1.5"
                  >
                    <IconInspectTool className="w-5 h-5 shrink-0" />
                    <span>検測</span>
                  </button>
                )}
                {onOpenTieDistance && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      onOpenTieDistance();
                    }}
                    className="min-h-[40px] px-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-amber-50 text-slate-800 font-bold flex items-center justify-center gap-1.5"
                  >
                    <IconTieTool className="w-5 h-5 shrink-0" />
                    <span>辺長観測</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    setShowConditionModal(true);
                  }}
                  className="col-span-2 min-h-[40px] px-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold flex items-center justify-center gap-1.5"
                >
                  <IconSettingsPresets className="w-5 h-5 shrink-0" />
                  <span className="text-left text-[11px]">
                    条件設定 (許容 ±{toleranceMm}mm · HT {htUnset ? '設定なし' : `${fmtHeight(ht)}m`})
                  </span>
                </button>
              </div>

              {/* 平面図操作・背景地図 */}
              <div className="pt-1.5 border-t border-slate-200 space-y-1.5">
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMapFocusRequest((prev) => ({
                        seq: (prev?.seq ?? 0) + 1,
                        mode: 'fit_visible',
                      }));
                      if (viewTab !== 'map') navigateViewTab('map');
                      setShowHeaderMenu(false);
                    }}
                    className="min-h-[38px] px-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-amber-50 text-slate-800 text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap"
                  >
                    <Maximize2 className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                    <span>全体</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMapFocusRequest((prev) => ({
                        seq: (prev?.seq ?? 0) + 1,
                        mode: 'station',
                      }));
                      if (viewTab !== 'map') navigateViewTab('map');
                      setShowHeaderMenu(false);
                    }}
                    className="min-h-[38px] px-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-amber-50 text-slate-800 text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap"
                  >
                    <Crosshair className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                    <span>器械点</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={showPointLabels}
                    onClick={() => setShowPointLabels((v) => !v)}
                    className={`min-h-[38px] px-1.5 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap ${
                      showPointLabels
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Tag className="w-3.5 h-3.5 shrink-0" />
                    <span>点名{showPointLabels ? '' : 'OFF'}</span>
                  </button>
                </div>

                {onChangeBackgroundMap && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-600 shrink-0">背景地図</span>
                    <select
                      aria-label="背景地図を選択"
                      value={backgroundMap}
                      onChange={(e) => {
                        onChangeBackgroundMap(e.target.value as BackgroundMapType);
                        setShowHeaderMenu(false);
                      }}
                      className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-900 appearance-none"
                    >
                      {BACKGROUND_MAP_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {!isStationReady && (
        <div className="bg-amber-100 border-b border-amber-400 px-2.5 py-1 flex items-center justify-between gap-2 text-[11px] text-amber-950 shrink-0">
          <div className="flex items-center gap-1.5 font-extrabold min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span className="truncate">
              器械点未設定（杭打ち前に器械設置してください）
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenStationSetup}
            className="min-h-[26px] px-2 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[10.5px] font-extrabold shrink-0 whitespace-nowrap"
          >
            器械設置
          </button>
        </div>
      )}

      {/* Main Active Content Area */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-y-auto">
        {!onShowTopNotice && slewNotice && (
          <div className="pointer-events-none absolute top-1.5 left-2 right-2 z-30 flex justify-center">
            <div
              className={`pointer-events-auto w-full rounded-xl border px-3 py-1.5 text-xs font-mono font-bold flex items-center justify-between gap-2 shadow-md ${
                slewNoticeIsError
                  ? 'bg-red-50 border-red-300 text-red-700'
                  : 'bg-[#FEF9C3] border-[#EAB308] text-[#92400E]'
              }`}
            >
              <span className="min-w-0 break-words">{slewNotice}</span>
              <button
                type="button"
                onClick={() => {
                  setSlewNotice(null);
                  setSlewNoticeIsError(false);
                }}
                className={`w-7 h-7 rounded-lg bg-white border font-bold flex items-center justify-center shrink-0 ${
                  slewNoticeIsError
                    ? 'border-red-300 text-red-700'
                    : 'border-amber-300 text-[#B45309]'
                }`}
              >
                ×
              </button>
            </div>
          </div>
        )}

        {/* Adjacent Line Distances & Arbitrary Point Distance Strip (radar/numeric views only) */}
        {viewTab !== 'list' &&
          viewTab !== 'map' &&
          ((showAdjacentDist && adjacentSegments.length > 0) ||
            Boolean(arbitraryMeasure) ||
            pickMeasureOnMap) && (
          <div className="shrink-0 bg-white border-b border-amber-200 px-2 py-1 space-y-1 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <div className="flex items-center gap-1 min-w-0">
                {adjacentSegments.length > 0 && showAdjacentDist && (
                  <>
                    <span className="px-1.5 py-0.5 rounded bg-sky-100 border border-sky-300 text-sky-900 font-extrabold text-[10px] shrink-0">
                      結線隣点 ({adjacentSegments.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleAdjacentDist(false)}
                      className="min-h-[24px] px-1.5 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-600 font-bold text-[10px] flex items-center gap-0.5 shrink-0"
                    >
                      <EyeOff className="w-3 h-3 shrink-0" />
                      <span>非表示</span>
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setMeasureSearchQuery('');
                    setShowMeasurePicker(true);
                  }}
                  className="min-h-[24px] px-2 rounded-lg bg-violet-50 hover:bg-violet-100 border border-violet-300 text-violet-900 font-extrabold text-[10.5px] flex items-center gap-1"
                >
                  <Ruler className="w-3 h-3 shrink-0" />
                  <span>{arbitraryMeasure ? '任意点変更' : '任意点を選択'}</span>
                </button>
              </div>
            </div>

            {showAdjacentDist && adjacentSegments.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {adjacentSegments.map((seg) => (
                  <button
                    key={seg.neighbor.id}
                    type="button"
                    onClick={() =>
                      setMeasureTarget(
                        seg.neighbor.id.startsWith('ln_v_')
                          ? {
                              kind: 'coord',
                              x: seg.neighbor.x,
                              y: seg.neighbor.y,
                              name: seg.neighbor.name,
                            }
                          : {kind: 'point', pointId: seg.neighbor.id}
                      )
                    }
                    title={`${target.name} → ${seg.neighbor.name} (タップで詳細測定)`}
                    className="shrink-0 px-2 py-0.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 flex items-center gap-1.5 font-mono text-[10.5px] tabular-nums"
                  >
                    <span className="font-sans font-extrabold text-sky-950">
                      → {seg.neighbor.name}
                    </span>
                    <span className="font-extrabold text-sky-700">
                      {fmtDist(seg.hd)}m
                    </span>
                    {Math.abs(seg.sd - seg.hd) >= 0.002 && (
                      <span className="text-[9.5px] text-slate-500">
                        (斜 {fmtDist(seg.sd)}m)
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}

            {arbitraryMeasure && (
              <div className="rounded-lg bg-violet-50 border border-violet-300 px-2 py-1.5 space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-extrabold text-violet-950 text-[11px] truncate">
                    任意点測定: <span className="font-mono">{target.name}</span> ↔{' '}
                    <span className="font-mono">{arbitraryMeasure.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMeasureTarget(null);
                      setPickMeasureOnMap(false);
                    }}
                    aria-label="任意点距離測定を非表示"
                    className="px-1.5 py-0.5 rounded bg-white border border-violet-200 text-violet-700 hover:text-violet-950 text-[10px] font-bold flex items-center gap-0.5 shrink-0"
                  >
                    <X className="w-3 h-3" />
                    <span>非表示</span>
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10.5px] tabular-nums text-slate-800">
                  <span>
                    距離 <strong className="text-violet-800 text-xs">{fmtDist(arbitraryMeasure.hd)}m</strong>
                  </span>
                  <span className="text-slate-600">
                    方位 {formatDMS(arbitraryMeasure.azimuthRad)}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

      {viewTab === 'list' ? (
        stakeSection === 'route' ? (
          /* 路線・路線測点 Builder & Picker */
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            <div className="rounded-2xl bg-white border-2 border-amber-200 p-3 space-y-2.5 text-xs shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-extrabold text-[#92400E] flex items-center gap-1.5">
                  <IconRouteAlign className="w-5 h-5 shrink-0" />
                  <span>路線構成点</span>
                </span>
                <div className="flex items-center gap-1">
                  <span className="text-slate-500 mr-0.5">ピッチ:</span>
                  {[5, 10, 20].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setRouteIntervalM(m);
                        onUpdateAlignmentRoute?.({
                          name: '路線1',
                          pointIds: activeRouteIds,
                          intervalM: m,
                        });
                      }}
                      className={`min-h-[34px] px-2.5 rounded-lg border font-mono font-bold ${
                        routeIntervalM === m
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-slate-100 border-slate-300 text-slate-700'
                      }`}
                    >
                      {m}m
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10.5px] text-slate-500 font-bold mb-1">始点 (BP)</label>
                  <select
                    value={activeRouteIds[0] ?? ''}
                    onChange={(e) => {
                      const next = [e.target.value, activeRouteIds[1] ?? points[1]?.id ?? ''];
                      setLocalRouteIds(next);
                      onUpdateAlignmentRoute?.({name: '路線1', pointIds: next, intervalM: routeIntervalM});
                    }}
                    className="w-full h-11 px-2.5 rounded-xl bg-slate-50 border border-slate-300 font-bold text-sm text-slate-900 appearance-none"
                  >
                    {routeSelectPoints.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10.5px] text-slate-500 font-bold mb-1">終点 (EP)</label>
                  <select
                    value={activeRouteIds[1] ?? ''}
                    onChange={(e) => {
                      const next = [activeRouteIds[0] ?? points[0]?.id ?? '', e.target.value];
                      setLocalRouteIds(next);
                      onUpdateAlignmentRoute?.({name: '路線1', pointIds: next, intervalM: routeIntervalM});
                    }}
                    className="w-full h-11 px-2.5 rounded-xl bg-slate-50 border border-slate-300 font-bold text-sm text-slate-900 appearance-none"
                  >
                    {routeSelectPoints.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-white border-2 border-amber-200 divide-y divide-amber-100 overflow-hidden shadow-xs">
              {routeStations.length === 0 ? (
                <div className="px-3 py-4 text-center text-[11px] sm:text-xs text-slate-500 whitespace-nowrap truncate">
                  異なる2点を選択すると測点が生成されます
                </div>
              ) : (
                routeStations.map((st, idx) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      setSelectedStationIdx(idx);
                      setViewTab('radar');
                    }}
                    className={`w-full min-h-[54px] px-3 py-2.5 flex items-center justify-between text-left text-xs ${
                      idx === selectedStationIdx ? 'bg-[#FEF9C3]' : 'hover:bg-[#FEFCE8]'
                    }`}
                  >
                    <div>
                      <div className="font-mono font-extrabold text-sm text-slate-950">{st.name}</div>
                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                        X {fmtCoord(st.x)} · Y {fmtCoord(st.y)}
                      </div>
                    </div>
                    <span className="min-h-[34px] px-3 rounded-xl bg-[#FACC15] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1">
                      <IconRadarGuide className="w-4 h-4 shrink-0" />
                      <span>誘導</span>
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        ) : (
          /* 座標 Point List + Integrated Distance Range Filter */
          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-1.5 flex-wrap">
              <div className="flex items-center gap-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => setEffectiveOnlyUnstaked(!effectiveOnlyUnstaked)}
                  className={`min-h-[38px] px-2.5 rounded-xl text-xs font-extrabold border-2 ${
                    effectiveOnlyUnstaked
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                      : 'bg-white border-amber-200 text-slate-800 hover:bg-[#FEF9C3]/60'
                  }`}
                >
                  {effectiveOnlyUnstaked
                    ? `✓ 未測設 (${unstakedTargets.length})`
                    : `全座標 (${typeFilteredTargets.length})`}
                </button>
                {stakeoutOnlyCount > 0 && stakeoutOnlyCount < baseStakeTargets.length && (
                  <button
                    type="button"
                    onClick={() =>
                      setTypeFilter((prev) => (prev === 'all' ? 'stakeout' : 'all'))
                    }
                    className={`min-h-[38px] px-2.5 rounded-xl text-xs font-extrabold border-2 ${
                      typeFilter === 'stakeout'
                        ? 'bg-amber-200 border-[#CA8A04] text-slate-950'
                        : 'bg-white border-amber-200 text-slate-700 hover:bg-[#FEF9C3]/60'
                    }`}
                  >
                    {typeFilter === 'stakeout'
                      ? `設計点のみ (${stakeoutOnlyCount})`
                      : `種別: すべて (${baseStakeTargets.length})`}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    navigateViewTab('map');
                    setSlewNoticeIsError(false);
                    setSlewNotice('平面上の点をタップすると測設点に選択できます');
                  }}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[#FEF9C3] hover:bg-[#FEF08A] border-2 border-[#CA8A04] text-xs font-extrabold text-slate-950 flex items-center gap-1 shadow-2xs"
                >
                  <IconMapTool className="w-4 h-4 shrink-0" />
                  <span>平面から選択</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPickerMode('history')}
                  className="min-h-[38px] px-2.5 rounded-xl bg-white hover:bg-[#FEF9C3] border-2 border-amber-200 text-xs font-extrabold text-[#92400E] flex items-center gap-1 shadow-2xs"
                >
                  <IconHistoryClockColor className="w-4 h-4 shrink-0" />
                  <span>済 ({historyTargets.length})</span>
                </button>
                {onOpenPointVisibility && (
                  <button
                    type="button"
                    onClick={onOpenPointVisibility}
                    className={`min-h-[38px] px-2.5 rounded-xl border-2 text-xs font-extrabold flex items-center gap-1 shadow-2xs whitespace-nowrap ${
                      hiddenPointCount > 0
                        ? 'bg-amber-100 border-[#CA8A04] text-amber-950'
                        : 'bg-white hover:bg-[#FEF9C3] border-amber-200 text-slate-700'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span>{hiddenPointCount > 0 ? `表示点 (${hiddenPointCount})` : '表示点'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Integrated Range Filter Pills */}
            <div className="flex items-center gap-1 pb-0.5">
              <span className="text-[11px] font-bold text-slate-500 shrink-0 pr-0.5">範囲:</span>
              {([null, 10, 30, 50, 100] as const).map((r) => (
                <button
                  key={r ?? 'all'}
                  type="button"
                  onClick={() => setRangeRadiusM(r)}
                  className={`flex-1 min-w-0 min-h-[34px] px-1 sm:px-2.5 rounded-xl text-[11px] sm:text-xs font-mono font-bold border-2 whitespace-nowrap ${
                    rangeRadiusM === r
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                      : 'bg-white border-amber-200 text-slate-700 hover:bg-[#FEF9C3]/50'
                  }`}
                >
                  {r == null ? '全て' : `${r}m`}
                </button>
              ))}
            </div>

            {stakeTargets.length > 100 && (
              <div className="relative">
                <input
                  type="search"
                  value={listSearchQuery}
                  onChange={(e) => setListSearchQuery(e.target.value)}
                  placeholder="点名・コードで検索..."
                  className="w-full h-9 px-3 rounded-xl bg-white border-2 border-amber-200 focus:border-[#CA8A04] focus:outline-none text-xs font-mono text-slate-900"
                />
              </div>
            )}

            <div className="w-full max-w-full rounded-2xl bg-white border-2 border-amber-200 divide-y divide-amber-100 overflow-hidden shadow-xs">
              {filteredListTargets.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 space-y-2">
                  <div>該当する測設点はありません</div>
                  {(typeFilter === 'stakeout' || rangeRadiusM !== null || listSearchQuery.trim() !== '') && (
                    <button
                      type="button"
                      onClick={() => {
                        setTypeFilter('all');
                        setRangeRadiusM(null);
                        setListSearchQuery('');
                      }}
                      className="min-h-[34px] px-3 rounded-xl bg-[#FACC15] border border-[#CA8A04] text-slate-950 font-extrabold text-xs"
                    >
                      絞り込みを解除
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {filteredListTargets.slice(0, listVisibleLimit).map((pt) => {
                    const isHidden = hiddenPointIdSet.has(pt.id);
                    const selected = !isHidden && pt.id === target.id;
                    const distFromSt = Math.hypot(pt.x - station.stationX, pt.y - station.stationY);
                    const typeBadge = getPointTypeLabel(pt.type);
                    return (
                      <div
                        key={pt.id}
                        className={`w-full max-w-full box-border overflow-hidden min-h-[56px] px-2.5 py-2 flex items-center justify-between gap-2 ${
                          isHidden
                            ? 'bg-slate-100/80 opacity-75'
                            : selected
                            ? 'bg-[#FEF9C3]'
                            : 'hover:bg-[#FEFCE8]'
                        }`}
                      >
                        {(onHidePoint || onUnhidePoint) && (
                          <input
                            type="checkbox"
                            checked={!isHidden}
                            onChange={() => (isHidden ? onUnhidePoint?.(pt.id) : onHidePoint?.(pt.id))}
                            disabled={isHidden ? !onUnhidePoint : !onHidePoint}
                            aria-label={`${pt.name}を${isHidden ? '表示' : '非表示'}にする`}
                            className="w-4 h-4 accent-[#CA8A04] shrink-0 cursor-pointer"
                          />
                        )}
                        <button
                          type="button"
                          disabled={isHidden}
                          onClick={() => {
                            if (isHidden) return;
                            onSelectTarget(pt.id);
                            setViewTab('radar');
                          }}
                          className={`flex-1 min-w-0 overflow-hidden py-0.5 text-left ${
                            isHidden ? 'cursor-not-allowed opacity-65' : ''
                          }`}
                        >
                          <div
                            className={`flex items-center gap-1 text-sm font-mono font-extrabold flex-wrap min-w-0 ${
                              isHidden ? 'text-slate-400' : 'text-slate-950'
                            }`}
                          >
                            <span className="truncate max-w-full">{pt.name}</span>
                            {isHidden ? (
                              <span className="px-1 py-0.5 rounded border border-slate-300 bg-slate-200 text-slate-500 text-[9px] font-sans font-extrabold shrink-0">
                                非表示
                              </span>
                            ) : (
                              <span
                                className={`px-1 py-0.5 rounded border text-[9px] font-sans font-extrabold shrink-0 ${typeBadge.cls}`}
                              >
                                {typeBadge.label}
                              </span>
                            )}
                            {pt.code && (
                              <span
                                className={`font-sans text-[11px] font-medium truncate ${
                                  isHidden ? 'text-slate-400' : 'text-slate-900'
                                }`}
                              >
                                {pt.code}
                              </span>
                            )}
                            {pt.boundaryMarker && (
                              <span
                                className={`px-1 py-0.5 rounded border text-[9.5px] font-sans font-bold shrink-0 ${
                                  isHidden
                                    ? 'bg-slate-200 border-slate-300 text-slate-400'
                                    : 'bg-amber-50 border-amber-300 text-[#92400E]'
                                }`}
                              >
                                {pt.boundaryMarker}
                              </span>
                            )}
                            {isStationReady && (
                              <span
                                className={`text-[10.5px] font-mono shrink-0 ${
                                  isHidden ? 'text-slate-400' : 'text-slate-900'
                                }`}
                              >
                                ({distFromSt.toFixed(1)}m)
                              </span>
                            )}
                            {pt.staked && (
                              <span
                                className={`px-1 py-0.5 rounded border text-[10px] font-sans shrink-0 ${
                                  isHidden
                                    ? 'bg-slate-200 border-slate-300 text-slate-400'
                                    : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                }`}
                              >
                                {typeof pt.stakedDeltaMm === 'number'
                                  ? `済 ${pt.stakedDeltaMm}mm`
                                  : '済'}
                              </span>
                            )}
                          </div>
                          <div
                            className={`text-[11px] font-mono tabular-nums truncate ${
                              isHidden ? 'text-slate-400' : 'text-slate-900'
                            }`}
                          >
                            X {fmtCoord(pt.x)} · Y {fmtCoord(pt.y)}
                          </div>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          {pt.staked && onTogglePointStaked && !isHidden && (
                            <button
                              type="button"
                              onClick={() => {
                                onTogglePointStaked(pt, false);
                                setRecentStakedTargetIds((prev) =>
                                  prev.filter((id) => id !== pt.id)
                                );
                              }}
                              aria-label={`${pt.name}の測設済みを解除`}
                              className="min-h-[34px] px-2 shrink-0 whitespace-nowrap rounded-xl border border-slate-300 bg-white hover:bg-red-50 hover:border-red-300 text-slate-700 hover:text-red-700 text-[11px] font-bold"
                            >
                              解除
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isHidden}
                            onClick={() => {
                              if (isHidden) return;
                              onSelectTarget(pt.id);
                              setViewTab('radar');
                            }}
                            className={`min-h-[34px] px-2.5 shrink-0 whitespace-nowrap rounded-xl border text-xs font-extrabold flex items-center gap-1 ${
                              isHidden
                                ? 'bg-slate-200 border-slate-300 text-slate-400 cursor-not-allowed'
                                : 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                            }`}
                          >
                            <IconRadarGuide className="w-4 h-4 shrink-0" />
                            <span>誘導</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {filteredListTargets.length > listVisibleLimit && (
                    <button
                      type="button"
                      onClick={() => setListVisibleLimit((n) => n + 150)}
                      className="w-full min-h-[44px] bg-amber-50 hover:bg-amber-100 text-xs font-extrabold text-amber-900"
                    >
                      さらに表示 (残り {filteredListTargets.length - listVisibleLimit} 点)
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )
      ) : viewTab === 'map' ? (
        /* 平面 (Full-Area Map Target Selection + Floating Arbitrary Measure Card Only When Active) */
        <div className="flex-1 min-h-0 flex flex-col bg-white">
          <div className="relative flex-1 min-h-0 flex flex-col bg-white">
            {stakedMapConfirmMode && (
              <div className="absolute top-2 left-2 right-2 z-20 rounded-xl bg-emerald-600/95 backdrop-blur-xs border-2 border-emerald-800 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs text-white shadow-md">
                <div className="flex items-center gap-1.5 min-w-0 font-extrabold">
                  <Check className="w-4 h-4 shrink-0" />
                  <span className="truncate">測設済み確認中 ({historyTargets.length}点)</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setMapPickedCardOpen(false);
                      setPickerMode('history');
                    }}
                    className="min-h-[28px] px-2 rounded-lg bg-white text-emerald-900 text-[11px] font-extrabold whitespace-nowrap"
                  >
                    済一覧
                  </button>
                  <button
                    type="button"
                    onClick={() => setStakedMapConfirmMode(false)}
                    className="min-h-[28px] px-2 rounded-lg bg-emerald-800/80 hover:bg-emerald-900 text-white text-[11px] font-bold whitespace-nowrap"
                  >
                    終了
                  </button>
                </div>
              </div>
            )}

            {!stakedMapConfirmMode && arbitraryMeasure && (
              <div className="absolute top-2 left-2 right-2 z-20 rounded-xl bg-violet-50/95 backdrop-blur-xs border-2 border-violet-300 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs font-mono tabular-nums shadow-md">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 min-w-0 text-slate-800">
                  <span className="font-sans font-extrabold text-violet-950">
                    {target.name} ↔ {arbitraryMeasure.name}
                  </span>
                  <span>
                    水平 <strong className="text-sm font-black text-violet-900">{fmtDist(arbitraryMeasure.hd)}m</strong>
                  </span>
                  <span className="text-slate-600">
                    方位 {formatDMS(arbitraryMeasure.azimuthRad)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMeasureTarget(null);
                    setPickMeasureOnMap(false);
                  }}
                  aria-label="距離表示を閉じる"
                  className="p-1 rounded-lg bg-white border border-violet-200 text-violet-700 hover:text-violet-950 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {isSimulator && !stakedMapConfirmMode && !(mapPickedCardOpen && !pickMeasureOnMap) && (
              <button
                type="button"
                onClick={() => onMoveSimPrismNearTarget(target)}
                className="absolute bottom-7 left-2 z-20 min-h-[32px] px-2.5 rounded-xl border border-[#CA8A04] bg-[#FEF9C3]/95 hover:bg-[#FEF08A] text-slate-950 text-[10.5px] font-extrabold flex items-center gap-1 shadow-md"
              >
                <IconDemoMovePrism className="w-4 h-4 shrink-0" />
                <span>DEMO目標付近へ</span>
              </button>
            )}

            {mapPickedCardOpen && target && !pickMeasureOnMap && (() => {
              const typeBadge = getPointTypeLabel(target.type);
              return (
                <div className="absolute bottom-2 left-2 right-2 sm:right-auto sm:min-w-[320px] sm:max-w-[460px] z-20 rounded-2xl bg-white/95 backdrop-blur-xs border-2 border-[#EAB308] px-3 py-2.5 shadow-xl space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs font-extrabold text-slate-950">
                        <span className="font-mono text-sm">{target.name}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[9.5px] font-sans font-extrabold ${typeBadge.cls}`}
                        >
                          {typeBadge.label}
                        </span>
                        {target.staked && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[9.5px] font-sans font-extrabold">
                            {typeof target.stakedDeltaMm === 'number'
                              ? `済 ${target.stakedDeltaMm}mm`
                              : '測設済'}
                          </span>
                        )}
                        {!stakedMapConfirmMode && isStationReady && guidance.targetHd >= 0.001 && (
                          <span className="text-[10.5px] font-mono font-bold text-[#92400E]">
                            · HD {fmtDist(guidance.targetHd)}m / HA {formatDMS(guidance.targetHaRad)}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 truncate tabular-nums">
                        X {fmtCoord(target.x)} · Y {fmtCoord(target.y)}
                        {target.code ? ` · ${target.code}` : ''}
                        {target.boundaryMarker ? ` · ${target.boundaryMarker}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {onTogglePointStaked && (stakedMapConfirmMode || target.staked) && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = !target.staked;
                            onTogglePointStaked(target, next);
                            if (!next) {
                              setRecentStakedTargetIds((prev) =>
                                prev.filter((id) => id !== target.id)
                              );
                            }
                          }}
                          className={`min-h-[30px] px-2 rounded-lg border text-[11px] font-extrabold flex items-center gap-1 shrink-0 whitespace-nowrap ${
                            target.staked
                              ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-700 text-white'
                              : 'bg-white hover:bg-emerald-50 border-emerald-400 text-emerald-700'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          <span>{target.staked ? '済解除' : '済にする'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setMapPickedCardOpen(false)}
                        aria-label="選択点カードを閉じる"
                        className="min-h-[30px] px-2 rounded-lg border border-slate-300 bg-[#F6F5F0] hover:bg-slate-200 text-slate-700 text-[11px] font-bold flex items-center gap-1 shrink-0 whitespace-nowrap"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>閉じる</span>
                      </button>
                    </div>
                  </div>

                  {!stakedMapConfirmMode && (
                  <div className="grid grid-cols-4 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        playUiBeep(soundSettingsRef.current);
                        setMapPickedCardOpen(false);
                        navigateViewTab('radar');
                      }}
                      className="min-h-[38px] px-1.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center justify-center gap-1 shadow-xs whitespace-nowrap"
                    >
                      <IconRadarGuide className="w-4 h-4 shrink-0" />
                      <span>誘導</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        playUiBeep(soundSettingsRef.current);
                        setMapPickedCardOpen(false);
                        navigateViewTab('numeric');
                      }}
                      className="min-h-[38px] px-1.5 rounded-xl bg-white hover:bg-[#FEF9C3] border border-amber-300 text-slate-900 text-xs font-extrabold flex items-center justify-center gap-1 whitespace-nowrap"
                    >
                      <IconNumericReadout className="w-4 h-4 shrink-0" />
                      <span>数値</span>
                    </button>

                    {!stakedMapConfirmMode && (
                      <>
                        <button
                          type="button"
                          disabled={isTurningToTarget || telemetry.isSlewing}
                          onClick={async () => {
                            if (guidance.targetHd < 0.001) {
                              setSlewNoticeIsError(true);
                              setSlewNotice('測設点が器械点と同位置のため偏角旋回できません');
                              return;
                            }
                            const slewedTargetId = target.id;
                            const slewedTargetName = target.name;
                            setStakeShot(null);
                            targetEntrySdSeqRef.current = latestSdSeqRef.current;
                            setAutoRadarTargetId(null);
                            setSlewNoticeIsError(false);
                            setSlewNotice(`目標角へ旋回中... HA ${formatDMS(guidance.targetHaRad)}`);
                            setIsTurningToTarget(true);
                            try {
                              const ok = await onTurnToTarget(guidance.targetHaRad, guidance.targetVaRad);
                              if (ok === false) {
                                const errMsg = latestWarningRef.current || '旋回を実行できませんでした（接続・整準・設定を確認）';
                                setSlewNoticeIsError(true);
                                setSlewNotice(`偏角旋回エラー: ${errMsg}`);
                              } else {
                                setMapPickedCardOpen(false);
                                setSlewNoticeIsError(false);
                                if (autoRadarThresholdM > 0) {
                                  setAutoRadarTargetId(slewedTargetId);
                                  setSlewNotice(
                                    `旋回完了: ${slewedTargetName} (${fmtDist(guidance.targetHd)}m) · ${autoRadarThresholdM}m以内で誘導へ自動切替`
                                  );
                                } else {
                                  setSlewNotice(
                                    `旋回完了: 目標角 ${formatDMS(guidance.targetHaRad)} · 目標HD ${fmtDist(guidance.targetHd)}m`
                                  );
                                }
                              }
                            } catch (err) {
                              setSlewNoticeIsError(true);
                              setSlewNotice(`偏角旋回エラー: ${(err as Error).message}`);
                            } finally {
                              setIsTurningToTarget(false);
                            }
                          }}
                          className="min-h-[38px] px-1.5 rounded-xl bg-white hover:bg-[#FEF9C3] border border-amber-300 disabled:opacity-60 text-slate-900 text-xs font-extrabold flex items-center justify-center gap-1 whitespace-nowrap"
                        >
                          <IconStakeSlew className={`w-4 h-4 shrink-0 ${isTurningToTarget || telemetry.isSlewing ? 'animate-pulse' : ''}`} />
                          <span>{isTurningToTarget || telemetry.isSlewing ? '旋回中' : '偏角'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            playUiBeep(soundSettingsRef.current);
                            setMeasureTarget(null);
                            setMapPickedCardOpen(false);
                            setPickMeasureOnMap(true);
                          }}
                          className="min-h-[38px] px-1 rounded-xl bg-violet-50 hover:bg-violet-100 border border-violet-300 text-violet-900 text-[11px] font-extrabold flex items-center justify-center gap-1 whitespace-nowrap"
                        >
                          <Ruler className="w-3.5 h-3.5 shrink-0" />
                          <span>任意点</span>
                        </button>
                      </>
                    )}
                  </div>
                  )}
                </div>
              );
            })()}

            <SurveyPlanMap
              points={mapPoints}
              lines={lines}
              observations={observations}
              station={station}
              telemetry={telemetry}
              simPrism={simPrism}
              stakeoutTargetId={stakedMapConfirmMode ? null : target.id}
              showStakedStatus={stakedMapConfirmMode}
              initialHighlightStaked={stakedMapConfirmMode}
              hideStation={stakedMapConfirmMode}
              onTogglePointStaked={onTogglePointStaked}
              isSimulator={isSimulator}
              zone={zone}
              backgroundMap={backgroundMap}
              onChangeBackgroundMap={onChangeBackgroundMap}
              mapOverlay={mapOverlay}
              stakeoutOrientMode={orientMode}
              onChangeStakeoutOrientMode={handleChangeOrientMode}
              onGpsPositionChange={setMapGpsPos}
              showLineDrawTool={false}
              hideTopToolbar={true}
              hideMapHeaderBar={true}
              hidePointPopup={true}
              hideFloatingCadButton={true}
              hideStakeoutRemainingLabel={true}
              hideSightAndPrismVectors={true}
              showPointLabels={showPointLabels}
              onTogglePointLabels={() => setShowPointLabels((v) => !v)}
              focusRequest={mapFocusRequest}
              pickModeLabel={
                !stakedMapConfirmMode && pickMeasureOnMap
                  ? `地図タップで任意点を選択 (${target.name} からの距離測定)`
                  : null
              }
              onPickPointOnMap={
                !stakedMapConfirmMode && pickMeasureOnMap
                  ? (pt) => {
                      if (pt.id === target.id) return;
                      setMeasureTarget({kind: 'point', pointId: pt.id});
                      setPickMeasureOnMap(false);
                    }
                  : handlePickTargetFromMap
              }
              onPickLocationOnMap={
                !stakedMapConfirmMode && pickMeasureOnMap
                  ? (loc) => {
                      const calc = getActiveCalc();
                      const rx =
                        calc.coordMode === 'round'
                          ? applyRule(loc.x, calc.coord, calc)
                          : Number(loc.x.toFixed(3));
                      const ry =
                        calc.coordMode === 'round'
                          ? applyRule(loc.y, calc.coord, calc)
                          : Number(loc.y.toFixed(3));
                      setMeasureTarget({kind: 'coord', x: rx, y: ry, name: '任意点'});
                      setPickMeasureOnMap(false);
                    }
                  : undefined
              }
              onMapEmptyTap={() => setMapPickedCardOpen(false)}
              pickedPointBadges={
                !stakedMapConfirmMode && arbitraryMeasure && arbitraryMeasure.pointId
                  ? {
                      [arbitraryMeasure.pointId]: {
                        label: '',
                        color: '#7C3AED',
                      },
                    }
                  : undefined
              }
              previewLineSegments={stakedMapConfirmMode ? undefined : mapPreviewSegments}
              previewPoint={
                !stakedMapConfirmMode && arbitraryMeasure && !arbitraryMeasure.pointId
                  ? {x: arbitraryMeasure.x, y: arbitraryMeasure.y, label: '任意点'}
                  : null
              }
              onSelectPoint={handlePickTargetFromMap}
              onTurnToPoint={onTurnToPoint}
              onMoveSimPrism={onMoveSimPrism}
              onAddLine={onAddLine}
              className="flex-1 min-h-0 h-full border-0 rounded-none"
            />
          </div>
        </div>
      ) : viewTab === 'radar' ? (
        /* 誘導 (Spacious White Sunlight-Readable Radar + Directional Arrows) */
        <div className="flex-1 min-h-0 flex flex-col">
          <StakeoutRadarView
            target={target}
            stationName={station.stationName}
            stationX={station.stationX}
            stationY={station.stationY}
            guidance={guidance}
            currentPos={effectivePos}
            hasDistanceMeas={hasValidSd}
            toleranceMm={toleranceMm}
            orientMode={orientMode}
            onChangeOrientMode={handleChangeOrientMode}
            isSimulator={isSimulator}
            onMoveSimPrism={onMoveSimPrism}
            onMoveSimPrismNearTarget={
              isSimulator ? () => onMoveSimPrismNearTarget(target) : undefined
            }
          />
        </div>
      ) : (
        /* 数値 Detail Page (Pattern A White & Yellow Cards) */
        <div className="flex-1 min-h-[220px] overflow-y-auto p-2.5 sm:p-3 space-y-2.5 bg-[#F6F5F0]">
          <div className="rounded-2xl bg-white border-2 border-amber-200 px-3 py-2.5 flex items-center justify-between text-xs shadow-xs">
            <span className="font-extrabold text-slate-900">
              点名: <span className="font-mono text-[#92400E] text-sm">{target.name}</span>
            </span>
            <span
              className={`font-extrabold font-mono tabular-nums flex items-center gap-1 ${
                !hasValidSd
                  ? 'text-amber-700'
                  : isWithinTolerance
                  ? 'text-emerald-600'
                  : 'text-[#92400E]'
              }`}
            >
              {isWithinTolerance && <IconCheckOkColor className="w-5 h-5 shrink-0" />}
              <span>
                {hasValidSd
                  ? `水平誤差 ${radialMm} mm (許容 ±${toleranceMm}mm)`
                  : '未測距 (器械向きから左右表示)'}
              </span>
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-white border-2 border-amber-200 shadow-2xs">
            <button
              type="button"
              aria-pressed={orientMode === 'mirror'}
              onClick={() => handleChangeOrientMode('mirror')}
              className={`min-h-[38px] rounded-xl border text-xs font-extrabold ${
                orientMode === 'mirror'
                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                  : 'border-transparent text-slate-600 hover:bg-[#FEF9C3]/50'
              }`}
            >
              ミラー側 (プリズム)
            </button>
            <button
              type="button"
              aria-pressed={orientMode !== 'mirror'}
              onClick={() => handleChangeOrientMode('instrument')}
              className={`min-h-[38px] rounded-xl border text-xs font-extrabold ${
                orientMode !== 'mirror'
                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                  : 'border-transparent text-slate-600 hover:bg-[#FEF9C3]/50'
              }`}
            >
              TS側 (器械)
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-white border-2 border-amber-200 shadow-2xs">
            <button
              type="button"
              onClick={() => setGuideTab('lr')}
              className={`min-h-[42px] rounded-xl border text-xs font-extrabold ${
                guideTab === 'lr' ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950' : 'border-transparent text-slate-600 hover:bg-[#FEF9C3]/50'
              }`}
            >
              左右・前後
            </button>
            <button
              type="button"
              onClick={() => setGuideTab('angle')}
              className={`min-h-[42px] rounded-xl border text-xs font-extrabold ${
                guideTab === 'angle' ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950' : 'border-transparent text-slate-600 hover:bg-[#FEF9C3]/50'
              }`}
            >
              角度・水平距離
            </button>
          </div>

          {(() => {
            const isMirrorSide = orientMode === 'mirror';
            const dispRight = isMirrorSide ? -guidance.leftRight : guidance.leftRight;
            const dispForward = isMirrorSide ? -guidance.inOut : guidance.inOut;
            const forwardLabel = isMirrorSide
              ? dispForward >= 0
                ? '前へ (TS側)'
                : '後へ (離れる)'
              : dispForward >= 0
              ? '奥へ'
              : '手前へ';
            const distDiffDirLabel = isMirrorSide
              ? dispForward >= 0
                ? '前(TS側)'
                : '後(離れる)'
              : dispForward >= 0
              ? '奥'
              : '手前';

            const isBehindTarget = Math.abs(guidance.dHaRad) > Math.PI / 2;
            const turnSign = isMirrorSide ? -guidance.dHaRad : guidance.dHaRad;
            const dispRightEff =
              !hasValidSd && isBehindTarget
                ? (turnSign >= 0 ? 1 : -1) * Math.max(0.001, guidance.targetHd * Math.abs(guidance.dHaRad))
                : dispRight;

            return guideTab === 'lr' ? (
              <div className="rounded-2xl bg-white border-2 border-[#EAB308] p-3.5 space-y-2.5 shadow-xs">
                <div className="flex items-center justify-between border-b border-amber-100 pb-2.5">
                  <div className="flex items-center gap-2 font-extrabold text-sm text-slate-950">
                    <IconDirArrowColor dir={dispRightEff >= 0 ? 'right' : 'left'} className="w-7 h-7 shrink-0" />
                    <span>{dispRightEff >= 0 ? '右へ' : '左へ'}</span>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-2xl font-extrabold tabular-nums text-slate-950 block leading-tight">
                      {`${fmtDist(Math.abs(dispRightEff))} m`}
                    </span>
                    {!hasValidSd && (
                      <span className="font-mono text-[11px] font-bold text-amber-700">
                        未測距 · 角差 {formatDMS(Math.abs(guidance.dHaRad))}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between pt-0.5">
                  <div className="flex items-center gap-2 font-extrabold text-sm text-slate-950">
                    <IconDirArrowColor dir={dispForward >= 0 ? 'up' : 'down'} className="w-7 h-7 shrink-0" />
                    <span>{hasValidSd ? forwardLabel : '前後 (未測距)'}</span>
                  </div>
                  <span className="font-mono text-2xl font-extrabold tabular-nums text-slate-950">
                    {hasValidSd ? `${fmtDist(Math.abs(dispForward))} m` : '---'}
                  </span>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-white border-2 border-[#EAB308] p-3.5 space-y-2.5 font-mono tabular-nums shadow-xs">
                <div className="flex items-center justify-between border-b border-amber-100 pb-2.5">
                  <span className="font-sans text-xs font-bold text-slate-500">
                    {isStationReady
                      ? `水平角差 (TSから${guidance.dHaRad >= 0 ? '右' : '左'})`
                      : '水平角差'}
                  </span>
                  <span className="text-xl font-extrabold text-slate-950">
                    {isStationReady ? formatDMS(Math.abs(guidance.dHaRad)) : '---'}
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-amber-100 pb-2.5">
                  <span className="font-sans text-xs font-bold text-slate-500">
                    距離差 ({!isStationReady ? '器械点未設置' : hasValidSd ? distDiffDirLabel : '未測距'})
                  </span>
                  <span className="text-xl font-extrabold text-[#B45309]">
                    {isStationReady && hasValidSd ? `${fmtDist(Math.abs(dispForward))} m` : '---'}
                  </span>
                </div>
                <div className="flex justify-between text-xs text-slate-500">
                  <span>目標角 {isStationReady ? formatDMS(guidance.targetHaRad) : '---'}</span>
                  <span>目標HD {isStationReady ? `${fmtDist(guidance.targetHd)} m` : '---'}</span>
                </div>
              </div>
            );
          })()}

          <button
            type="button"
            onClick={onOpenCogo}
            className="w-full min-h-[46px] rounded-2xl bg-white hover:bg-[#FEF9C3] border-2 border-amber-300 text-xs font-extrabold text-slate-900 flex items-center justify-center gap-2 shadow-2xs"
          >
            <IconCogoTool className="w-5 h-5 shrink-0" />
            <span>座標計算を開く</span>
          </button>
        </div>
      )}
      </div>

      {viewTab !== 'map' && (isContinuous || isPrismCaught) && (
        <div
          className={`border-t px-3 py-1 flex items-center justify-between text-[11px] font-bold shrink-0 ${
            isContinuous
              ? 'bg-[#FEF9C3] border-[#EAB308] text-amber-950'
              : 'bg-emerald-50 border-emerald-400 text-emerald-950'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isContinuous ? 'bg-red-600 animate-pulse' : 'bg-emerald-600'
              }`}
            />
            <span className="truncate">
              {isContinuous
                ? `TRK連続追尾・測距中 (${selectedPrism.kind === 'nonprism' || selectedPrism.isNonPrism ? 'ノンプリ' : isPrismCaught ? 'プリズム捕捉中' : telemetry.trackingMode === 'AUTOLOCK' ? '自動追尾' : 'プリズム'})`
                : 'プリズム捕捉中（左右追尾のみ）'}
            </span>
          </div>
          <span
            className={`font-mono text-[10.5px] tabular-nums shrink-0 ${
              isContinuous ? 'text-[#92400E]' : 'text-emerald-800'
            }`}
          >
            {!isStationReady
              ? '器械点未設置'
              : hasValidSd
              ? `SD ${fmtDist(effectiveSd)}m · 残 ${radialMm}mm`
              : `未測距 · 角差 ${formatDMS(Math.abs(guidance.dHaRad))}`}
          </span>
        </div>
      )}

      {/* Bottom 4-Button Stakeout Action Bar: 連続 | 観測 | 偏角 | 打設 (Not shown on 平面 view) */}
      {viewTab !== 'map' && (
      <div className="bg-white border-t-2 border-[#EAB308] px-2 py-1 grid grid-cols-4 gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => {
            const next = !isContinuous;
            continuousActiveRef.current = next;
            if (!next) {
              playUiBeep(soundSettings);
              onStopTrkContinuousRef.current?.();
              onCancelMeasure?.(true);
              setSlewNotice(null);
              setSlewNoticeIsError(false);
            } else {
              if (singleShotPendingRef.current || telemetry.isMeasuring) {
                onCancelMeasure?.(true);
              }
              setStakeShot(null);
              targetEntrySdSeqRef.current = latestSdSeqRef.current;
              setSlewNotice(null);
              setSlewNoticeIsError(false);
            }
            onContinuousChange?.(next);
            setIsContinuous(next);
          }}
          className={`min-h-[38px] px-1 rounded-2xl font-extrabold text-[11px] sm:text-xs flex flex-row items-center justify-center gap-1 border-2 transition-colors ${
            isContinuous
              ? 'bg-red-600 border-red-700 text-white shadow-sm'
              : 'bg-[#FEFCE8] hover:bg-[#FEF9C3] border-amber-300 text-slate-900 shadow-2xs'
          }`}
        >
          {isContinuous ? <IconStopContinuous className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" /> : <IconPlayContinuous className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />}
          <span className="leading-none whitespace-nowrap">{isContinuous ? '停止' : '連続'}</span>
        </button>

        {telemetry.isMeasuring && !isContinuous ? (
          <button
            type="button"
            onClick={() => onCancelMeasure?.()}
            className="min-h-[38px] px-1 rounded-2xl bg-red-600 hover:bg-red-700 active:bg-red-800 border-2 border-red-800 text-white font-extrabold text-xs sm:text-sm flex flex-row items-center justify-center gap-1 shadow-md"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
            <span className="leading-none whitespace-nowrap">中 止</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={async () => {
              if (continuousActiveRef.current || isContinuous) return;
              if (onMeasureSingle) {
                if (singleShotPendingRef.current) return;
                singleShotPendingRef.current = true;
                const hadTracking =
                  telemetry.edmMode !== 'DR' &&
                  (telemetry.trackingMode !== 'MANUAL' || telemetry.prismLocked);
                let shouldRelease = hadTracking;
                try {
                  setSlewNoticeIsError(false);
                  setSlewNotice(null);
                  const meas = await onMeasureSingle({holdTrackingRestore: hadTracking});
                  if (continuousActiveRef.current) {
                    shouldRelease = false;
                    return;
                  }
                  shouldRelease =
                    meas.edmMode !== 'DR' &&
                    (hadTracking || meas.trackingMode !== 'MANUAL' || meas.prismLocked);
                  if (!recordStakeSnapshot(meas, true)) {
                    const err = meas.lastMeasureError || '有効な距離を取得できませんでした';
                    if (err.includes('停止')) {
                      setSlewNoticeIsError(false);
                      setSlewNotice(null);
                    } else {
                      setSlewNoticeIsError(!err.includes('中止'));
                      setSlewNotice(err.includes('中止') ? err : `測距エラー: ${err}`);
                    }
                  }
                } finally {
                  singleShotPendingRef.current = false;
                  if (shouldRelease && !continuousActiveRef.current && onReleaseTracking) {
                    await onReleaseTracking({silent: true});
                  }
                }
              }
            }}
            disabled={isContinuous}
            className="min-h-[38px] px-1 rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] border-2 border-[#CA8A04] disabled:opacity-55 text-slate-950 font-extrabold text-xs sm:text-sm flex flex-row items-center justify-center gap-1 shadow-md"
          >
            <IconMeasureCrosshair className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
            <span className="leading-none whitespace-nowrap">観 測</span>
          </button>
        )}

        <button
          type="button"
          disabled={isTurningToTarget || telemetry.isSlewing}
          onClick={async () => {
            if (guidance.targetHd < 0.001) {
              setSlewNoticeIsError(true);
              setSlewNotice('測設点が器械点と同位置のため偏角旋回できません');
              return;
            }
            setStakeShot(null);
            targetEntrySdSeqRef.current = latestSdSeqRef.current;
            setSlewNoticeIsError(false);
            setSlewNotice(`目標角へ旋回中... HA ${formatDMS(guidance.targetHaRad)}`);
            setIsTurningToTarget(true);
            try {
              const ok = await onTurnToTarget(guidance.targetHaRad, guidance.targetVaRad);
              if (ok === false) {
                const errMsg = latestWarningRef.current || '旋回を実行できませんでした（接続・整準・設定を確認）';
                setSlewNoticeIsError(true);
                setSlewNotice(`偏角旋回エラー: ${errMsg}`);
              } else {
                setSlewNoticeIsError(false);
                setSlewNotice(
                  `旋回完了: 目標角 ${formatDMS(guidance.targetHaRad)} · 目標HD ${fmtDist(guidance.targetHd)}m`
                );
              }
            } catch (err) {
              setSlewNoticeIsError(true);
              setSlewNotice(`偏角旋回エラー: ${(err as Error).message}`);
            } finally {
              setIsTurningToTarget(false);
            }
          }}
          className="min-h-[38px] px-1 rounded-2xl bg-[#FEFCE8] hover:bg-[#FEF9C3] border-2 border-amber-300 disabled:opacity-60 text-slate-900 font-extrabold text-[11px] sm:text-xs flex flex-row items-center justify-center gap-1 shadow-2xs"
        >
          <IconStakeSlew className={`w-4 h-4 sm:w-5 sm:h-5 shrink-0 ${isTurningToTarget || telemetry.isSlewing ? 'animate-pulse' : ''}`} />
          <span className="leading-none whitespace-nowrap">{isTurningToTarget || telemetry.isSlewing ? '旋回中' : '偏角'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (isContinuous || continuousActiveRef.current) {
              continuousActiveRef.current = false;
              onStopTrkContinuousRef.current?.();
              onCancelMeasure?.(true);
              onContinuousChange?.(false);
              setIsContinuous(false);
            }
            setRecordPointName(suggestStakeObsName(target.name, points, observations));
            setRecordCode((prev) => prev || '測設確認');
            if (target.boundaryMarker) {
              if (activeBoundaryMarkerPresets.includes(target.boundaryMarker)) {
                setRecordBoundaryMarker(target.boundaryMarker);
                setRecordCustomBoundaryMarker('');
              } else {
                setRecordBoundaryMarker('その他');
                setRecordCustomBoundaryMarker(target.boundaryMarker);
              }
            } else {
              setRecordBoundaryMarker('');
              setRecordCustomBoundaryMarker('');
            }
            setRecordNote(
              hasValidSd && recordEffectiveRadialMm !== null
                ? `誤差 ${recordEffectiveRadialMm}mm`
                : '測設記録'
            );
            setRecordUseCurrentMeas(hasValidSd);
            setRecordMarkStaked(true);
            setRecordError(null);
            setShowRecordConfirm(true);
          }}
          disabled={!isContinuous && telemetry.isMeasuring}
          className={`min-h-[38px] px-0.5 sm:px-1.5 rounded-2xl font-extrabold text-[10.5px] sm:text-xs flex flex-row items-center justify-center gap-0.5 sm:gap-1 border-2 shadow-md ${
            isWithinTolerance
              ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-700 text-white'
              : 'bg-[#EA580C] hover:bg-[#C2410C] border-[#9A3412] text-white'
          }`}
        >
          <IconStakeDrive className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
          <span className="leading-none whitespace-nowrap tracking-tight sm:tracking-normal">
            記録/打設
          </span>
        </button>
      </div>
      )}

      {/* Modal: 測設観測点記録・打設確認 */}
      {showRecordConfirm && (() => {
        const trimmedName = recordPointName.trim();
        const isDupName =
          trimmedName.length > 0 &&
          (points.some((p) => p.name.trim() === trimmedName) ||
            observations.some((o) => o.targetName.trim() === trimmedName));
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-2.5 sm:p-4"
            onClick={() => {
              if (!isRecordingObs) setShowRecordConfirm(false);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl bg-white text-slate-900 border-2 border-[#EAB308] shadow-2xl overflow-hidden max-h-[94dvh] flex flex-col"
            >
              <div className="bg-[#FEF9C3] border-b-2 border-[#CA8A04] px-3 py-2 font-extrabold text-sm text-slate-950 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <IconStakeoutTile className="w-5 h-5 shrink-0" />
                  <span className="truncate">観測点を記録 — {target.name}</span>
                </div>
                <button
                  type="button"
                  disabled={isRecordingObs}
                  onClick={() => setShowRecordConfirm(false)}
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-700 hover:bg-amber-200/60"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-3 space-y-2 text-xs font-mono tabular-nums overflow-y-auto flex-1 min-h-0">
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-700 truncate">
                    X {fmtCoord(target.x)} / Y {fmtCoord(target.y)}
                  </span>
                  <span
                    className={`shrink-0 font-bold ${
                      !hasValidSd || !recordUseCurrentMeas || recordEffectiveRadialMm === null
                        ? 'text-amber-700'
                        : recordEffectiveRadialMm <= toleranceMm
                        ? 'text-emerald-600'
                        : 'text-amber-700'
                    }`}
                  >
                    {hasValidSd && recordUseCurrentMeas && recordEffectiveRadialMm !== null
                      ? `誤差 ${recordEffectiveRadialMm}mm (±${toleranceMm})`
                      : '再測距後に確定'}
                  </span>
                </div>

                {/* 観測点名入力 */}
                <div className="font-sans">
                  <div className="flex items-center justify-between mb-0.5">
                    <label className="text-slate-700 font-extrabold text-[11px]">観測点名</label>
                    <button
                      type="button"
                      onClick={() =>
                        setRecordPointName(suggestStakeObsName(target.name, points, observations))
                      }
                      className="text-[10.5px] font-bold text-[#92400E] hover:underline"
                    >
                      自動採番
                    </button>
                  </div>
                  <input
                    type="text"
                    value={recordPointName}
                    onChange={(e) => {
                      setRecordPointName(e.target.value);
                      setRecordError(null);
                    }}
                    placeholder={`${target.name}_SO`}
                    className="w-full h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-300 font-mono font-bold text-sm text-slate-900"
                  />
                  {isDupName && (
                    <div className="mt-0.5 text-[10px] font-bold text-amber-700">
                      ※ 同名点が既に存在します（自動回避設定時は連番が付与されます）
                    </div>
                  )}
                </div>

                {/* コード & 境界標の種類（横並び・現況観測と同じセレクト） */}
                <div className="font-sans space-y-1.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <label className="block text-slate-700 font-extrabold text-[11px] mb-0.5">
                        コード
                      </label>
                      <input
                        type="text"
                        value={recordCode}
                        onChange={(e) => setRecordCode(e.target.value)}
                        placeholder="測設確認"
                        className="w-full h-8 px-2 rounded-lg bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="block text-slate-700 font-extrabold text-[11px] mb-0.5">
                        境界標の種類
                      </label>
                      <select
                        aria-label="境界標の種類"
                        value={recordBoundaryMarker}
                        onChange={(e) => setRecordBoundaryMarker(e.target.value)}
                        className={`w-full h-8 px-2 rounded-lg border text-xs font-extrabold cursor-pointer truncate ${
                          recordBoundaryMarker
                            ? 'bg-[#FEF9C3] border-[#CA8A04] text-[#92400E]'
                            : 'bg-white border-amber-400 text-slate-600'
                        }`}
                      >
                        <option value="">境界標</option>
                        {activeBoundaryMarkerPresets.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                        {recordBoundaryMarker &&
                          recordBoundaryMarker !== 'その他' &&
                          !activeBoundaryMarkerPresets.includes(recordBoundaryMarker) && (
                            <option value={recordBoundaryMarker}>{recordBoundaryMarker}</option>
                          )}
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {['測設確認', '杭芯', '境界', '基礎'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setRecordCode(preset)}
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                          recordCode === preset
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                            : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-amber-50'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  {recordBoundaryMarker === 'その他' && (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={recordCustomBoundaryMarker}
                        onChange={(e) => setRecordCustomBoundaryMarker(e.target.value)}
                        placeholder="境界標(その他): 例 アルミ鋲、角杭"
                        className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-white border border-[#CA8A04] text-xs font-bold text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setRecordBoundaryMarker('');
                          setRecordCustomBoundaryMarker('');
                        }}
                        className="h-8 px-2 rounded-lg bg-slate-100 border border-slate-300 text-[10.5px] font-bold text-slate-600 shrink-0"
                      >
                        解除
                      </button>
                    </div>
                  )}
                </div>

                {/* 測距方法（現在値利用 vs 再測距） */}
                <div className="font-sans">
                  <label className="block text-slate-700 font-extrabold text-[11px] mb-0.5">
                    記録時の測距
                  </label>
                  {hasValidSd ? (
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setRecordUseCurrentMeas(true)}
                        className={`min-h-[34px] rounded-lg border text-xs font-extrabold ${
                          recordUseCurrentMeas
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                            : 'bg-slate-50 border-slate-300 text-slate-700'
                        }`}
                      >
                        現在値で記録
                      </button>
                      <button
                        type="button"
                        onClick={() => setRecordUseCurrentMeas(false)}
                        className={`min-h-[34px] rounded-lg border text-xs font-extrabold ${
                          !recordUseCurrentMeas
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                            : 'bg-slate-50 border-slate-300 text-slate-700'
                        }`}
                      >
                        再測距して記録
                      </button>
                    </div>
                  ) : (
                    <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[10.5px] font-bold text-[#92400E]">
                      未測距のため、OKで単回測距を実行してから観測点を記録します
                    </div>
                  )}
                </div>

                {/* 備考 + 測設済みマーク */}
                <div className="font-sans flex items-center gap-2">
                  <label className="text-slate-600 font-bold text-[11px] shrink-0">備考</label>
                  <input
                    type="text"
                    value={recordNote}
                    onChange={(e) => setRecordNote(e.target.value)}
                    className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-slate-50 border border-slate-300 text-xs text-slate-900"
                  />
                </div>

                <label className="font-sans flex items-center justify-between min-h-[28px] text-xs font-bold text-slate-800 cursor-pointer">
                  <span>対象点 ({target.name}) を「済」にする</span>
                  <input
                    type="checkbox"
                    checked={recordMarkStaked}
                    onChange={(e) => setRecordMarkStaked(e.target.checked)}
                    className="w-4 h-4 accent-[#CA8A04]"
                  />
                </label>

                {recordError && (
                  <div className="font-sans px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-300 text-red-700 font-bold text-[11px]">
                    {recordError}
                  </div>
                )}
              </div>

              <div className="shrink-0 border-t border-slate-200 bg-slate-50/90 px-3 py-2 space-y-1.5 font-sans text-xs">
                {onTogglePointStaked && (
                  target.staked ? (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isRecordingObs}
                        onClick={() => {
                          onTogglePointStaked(target, false);
                          setRecentStakedTargetIds((prev) =>
                            prev.filter((id) => id !== target.id)
                          );
                          setShowRecordConfirm(false);
                          setSlewNoticeIsError(false);
                          setSlewNotice(`「${target.name}」の測設済みを解除しました`);
                        }}
                        className="min-h-[38px] rounded-xl bg-red-50 hover:bg-red-100 border-2 border-red-400 text-red-800 font-extrabold flex items-center justify-center gap-1 disabled:opacity-50"
                      >
                        <X className="w-4 h-4 shrink-0" />
                        <span>測設済みを解除</span>
                      </button>
                      <button
                        type="button"
                        disabled={isRecordingObs}
                        onClick={() => {
                          const nextDeltaMm =
                            hasValidSd && recordUseCurrentMeas && recordEffectiveRadialMm !== null
                              ? recordEffectiveRadialMm
                              : undefined;
                          onTogglePointStaked(
                            target,
                            true,
                            nextDeltaMm,
                            resolvedRecordBoundaryMarker ?? ''
                          );
                          setShowRecordConfirm(false);
                        }}
                        className="min-h-[38px] rounded-xl bg-emerald-50 hover:bg-emerald-100 border-2 border-emerald-500 text-emerald-900 font-extrabold flex items-center justify-center gap-1 disabled:opacity-50"
                      >
                        <Check className="w-4 h-4 shrink-0" />
                        <span>済を更新(記録なし)</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isRecordingObs}
                      onClick={() => {
                        const nextDeltaMm =
                          hasValidSd && recordUseCurrentMeas && recordEffectiveRadialMm !== null
                            ? recordEffectiveRadialMm
                            : undefined;
                        onTogglePointStaked(
                          target,
                          true,
                          nextDeltaMm,
                          resolvedRecordBoundaryMarker ?? ''
                        );
                        setShowRecordConfirm(false);
                        setRecentStakedTargetIds((prev) => [
                          target.id,
                          ...prev.filter((id) => id !== target.id),
                        ]);
                        if (stakeSection === 'route') {
                          if (
                            stakeAutoAdvance !== 'off' &&
                            routeStations.length > 1 &&
                            selectedStationIdx < routeStations.length - 1
                          ) {
                            const nextIdx = selectedStationIdx + 1;
                            setSelectedStationIdx(nextIdx);
                            setSlewNoticeIsError(false);
                            setSlewNotice(
                              `「${target.name}」を測設済みにしました（記録なし） → 次測点「${routeStations[nextIdx].name}」へ`
                            );
                          }
                          return;
                        }
                        const remaining = baseStakeTargets.filter(
                          (p) => p.id !== target.id && !p.staked
                        );
                        if (remaining.length === 0) {
                          setSlewNoticeIsError(false);
                          setSlewNotice(
                            `「${target.name}」を測設済みにしました（記録なし） — 全 ${baseStakeTargets.length} 点完了`
                          );
                          return;
                        }
                        if (stakeAutoAdvance !== 'off') {
                          let nextPt: SurveyPoint | undefined;
                          if (stakeAutoAdvance === 'nearest') {
                            nextPt = [...remaining].sort(
                              (a, b) =>
                                Math.hypot(a.x - target.x, a.y - target.y) -
                                Math.hypot(b.x - target.x, b.y - target.y)
                            )[0];
                          } else {
                            const curIdx = baseStakeTargets.findIndex((p) => p.id === target.id);
                            const len = baseStakeTargets.length;
                            for (let offset = 1; offset < len; offset++) {
                              const cand = baseStakeTargets[(Math.max(0, curIdx) + offset) % len];
                              if (cand.id !== target.id && !cand.staked) {
                                nextPt = cand;
                                break;
                              }
                            }
                            if (!nextPt) nextPt = remaining[0];
                          }
                          if (nextPt) {
                            onSelectTarget(nextPt.id);
                            setSlewNoticeIsError(false);
                            setSlewNotice(
                              `「${target.name}」を測設済みにしました（記録なし） → 次点「${nextPt.name}」へ切替 (残${remaining.length}点)`
                            );
                          }
                        }
                      }}
                      className="w-full min-h-[38px] rounded-xl bg-emerald-50 hover:bg-emerald-100 border-2 border-emerald-500 text-emerald-900 font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Check className="w-4 h-4 shrink-0" />
                      <span>記録せず測設済みにする</span>
                    </button>
                  )
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isRecordingObs}
                    onClick={() => setShowRecordConfirm(false)}
                    className="min-h-[40px] rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold disabled:opacity-50"
                  >
                    キャンセル
                  </button>
                  <button
                    type="button"
                    disabled={isRecordingObs}
                    onClick={async () => {
                      if (!trimmedName) {
                        setRecordError('観測点名を入力してください');
                        return;
                      }
                      setRecordError(null);
                      setIsRecordingObs(true);
                      let res: boolean | void = false;
                      try {
                        const useCurrentNow = hasValidSd && recordUseCurrentMeas;
                        const isAutoNote =
                          !recordNote.trim() ||
                          /^誤差\s*\d+mm$/.test(recordNote.trim()) ||
                          recordNote.trim() === '測設記録';
                        res = await onCompleteStakeout(
                          target,
                          useCurrentNow && recordEffectiveRadialMm !== null
                            ? recordEffectiveRadialMm
                            : undefined,
                          {
                            pointName: trimmedName,
                            code: recordCode.trim() || '測設確認',
                            boundaryMarker: resolvedRecordBoundaryMarker,
                            note: useCurrentNow || !isAutoNote ? recordNote : undefined,
                            useCurrentTelemetry: useCurrentNow,
                            frozenTelemetry:
                              useCurrentNow && activeStakeShot
                                ? {
                                    haRad: activeStakeShot.haRad,
                                    vaRad: activeStakeShot.vaRad,
                                    sd: activeStakeShot.sd,
                                    ppm: activeStakeShot.ppm,
                                    face: activeStakeShot.face,
                                  }
                                : undefined,
                            markTargetStaked: recordMarkStaked,
                          }
                        );
                      } finally {
                        setIsRecordingObs(false);
                      }
                      if (res === false) {
                        setRecordError('測距に失敗したか、観測が中止されました');
                        return;
                      }
                      setShowRecordConfirm(false);
                      if (!recordMarkStaked) {
                        setSlewNoticeIsError(false);
                        setSlewNotice(`観測点「${trimmedName}」を記録しました`);
                        return;
                      }
                      setRecentStakedTargetIds((prev) => [
                        target.id,
                        ...prev.filter((id) => id !== target.id),
                      ]);
                      if (stakeSection === 'route') {
                        if (
                          stakeAutoAdvance !== 'off' &&
                          routeStations.length > 1 &&
                          selectedStationIdx < routeStations.length - 1
                        ) {
                          const nextIdx = selectedStationIdx + 1;
                          setSelectedStationIdx(nextIdx);
                          setSlewNoticeIsError(false);
                          setSlewNotice(
                            `「${target.name}」完了(${trimmedName}) → 次測点「${routeStations[nextIdx].name}」へ`
                          );
                        }
                        return;
                      }
                      const remaining = baseStakeTargets.filter(
                        (p) => p.id !== target.id && !p.staked
                      );
                      if (remaining.length === 0) {
                        setSlewNoticeIsError(false);
                        setSlewNotice(
                          `「${target.name}」完了(${trimmedName}) — 全 ${baseStakeTargets.length} 点の測設が完了しました`
                        );
                        return;
                      }
                      if (stakeAutoAdvance !== 'off') {
                        let nextPt: SurveyPoint | undefined;
                        if (stakeAutoAdvance === 'nearest') {
                          nextPt = [...remaining].sort(
                            (a, b) =>
                              Math.hypot(a.x - target.x, a.y - target.y) -
                              Math.hypot(b.x - target.x, b.y - target.y)
                          )[0];
                        } else {
                          const curIdx = baseStakeTargets.findIndex((p) => p.id === target.id);
                          const len = baseStakeTargets.length;
                          for (let offset = 1; offset < len; offset++) {
                            const cand = baseStakeTargets[(Math.max(0, curIdx) + offset) % len];
                            if (cand.id !== target.id && !cand.staked) {
                              nextPt = cand;
                              break;
                            }
                          }
                          if (!nextPt) nextPt = remaining[0];
                        }
                        if (nextPt) {
                          onSelectTarget(nextPt.id);
                          setSlewNoticeIsError(false);
                          setSlewNotice(
                            `「${target.name}」完了(${trimmedName}) → 次点「${nextPt.name}」へ切替 (残${remaining.length}点)`
                          );
                        }
                      }
                    }}
                    className="min-h-[40px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold disabled:opacity-60"
                  >
                    {isRecordingObs
                      ? '記録中...'
                      : hasValidSd && recordUseCurrentMeas
                      ? 'OK (記録)'
                      : '測距して記録'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Point / History Picker Modal */}
      {pickerMode && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPickerMode(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl bg-white text-slate-900 border-2 border-[#EAB308] shadow-2xl overflow-hidden max-h-[82dvh] flex flex-col pb-safe"
          >
            <div className="bg-[#FEF9C3] border-b-2 border-[#CA8A04] px-4 py-3 flex items-center justify-between gap-2 shrink-0">
              <span className="text-sm font-extrabold text-slate-950 flex items-center gap-2 min-w-0 truncate">
                <IconPointList className="w-5 h-5 shrink-0" />
                <span className="truncate">{pickerMode === 'all' ? '測設点を選択' : '打設履歴から選択'}</span>
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {onOpenPointVisibility && (
                  <button
                    type="button"
                    onClick={onOpenPointVisibility}
                    className={`min-h-[32px] px-2 rounded-lg border text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap ${
                      hiddenPointCount > 0
                        ? 'bg-amber-200 border-[#CA8A04] text-amber-950'
                        : 'bg-white border-amber-300 text-slate-700 hover:bg-amber-50'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span>{hiddenPointCount > 0 ? `表示点(${hiddenPointCount})` : '表示点'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPickerMode(null)}
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            {pickerMode === 'all' && (
              <div className="px-3 py-2 bg-[#FEFCE8] border-b border-amber-200 space-y-1.5 shrink-0 text-xs">
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEffectiveOnlyUnstaked(false)}
                    className={`min-h-[34px] rounded-lg border font-extrabold ${
                      !effectiveOnlyUnstaked
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-white border-amber-200 text-slate-700'
                    }`}
                  >
                    すべて ({typeFilteredTargets.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setEffectiveOnlyUnstaked(true)}
                    className={`min-h-[34px] rounded-lg border font-extrabold ${
                      effectiveOnlyUnstaked
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-white border-amber-200 text-slate-700'
                    }`}
                  >
                    未測設 ({unstakedTargets.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPickerMode(null);
                      navigateViewTab('map');
                      setSlewNoticeIsError(false);
                      setSlewNotice('平面上の点をタップして測設点を選択してください');
                    }}
                    className="min-h-[34px] rounded-lg border border-[#CA8A04] bg-[#FEF9C3] hover:bg-[#FEF08A] text-slate-950 font-extrabold flex items-center justify-center gap-1"
                  >
                    <IconMapTool className="w-3.5 h-3.5 shrink-0" />
                    <span>平面選択</span>
                  </button>
                </div>
                {stakeoutOnlyCount > 0 && stakeoutOnlyCount < baseStakeTargets.length && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setTypeFilter('all')}
                      className={`min-h-[30px] rounded-lg border text-[11px] font-extrabold ${
                        typeFilter === 'all'
                          ? 'bg-slate-800 border-slate-900 text-white'
                          : 'bg-white border-amber-200 text-slate-700'
                      }`}
                    >
                      全座標 ({baseStakeTargets.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTypeFilter('stakeout')}
                      className={`min-h-[30px] rounded-lg border text-[11px] font-extrabold ${
                        typeFilter === 'stakeout'
                          ? 'bg-slate-800 border-slate-900 text-white'
                          : 'bg-white border-amber-200 text-slate-700'
                      }`}
                    >
                      設計点のみ ({stakeoutOnlyCount})
                    </button>
                  </div>
                )}
              </div>
            )}
            {pickerMode === 'history' && historyListTargets.length > 0 && (
              <div className="px-3 py-2 bg-emerald-50 border-b border-emerald-200 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setPickerMode(null);
                    setPickMeasureOnMap(false);
                    setMeasureTarget(null);
                    setMapPickedCardOpen(false);
                    setStakedMapConfirmMode(true);
                    setViewTab('map');
                    setMapFocusRequest((prev) => ({
                      seq: (prev?.seq ?? 0) + 1,
                      mode: 'fit_visible',
                    }));
                  }}
                  className="w-full min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-700 border border-emerald-800 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-2xs"
                >
                  <IconMapTool className="w-4 h-4 shrink-0" />
                  <span>測設済みを平面図で確認 ({historyListTargets.length}点)</span>
                </button>
              </div>
            )}
            <div className="overflow-y-auto overflow-x-hidden divide-y divide-slate-200 w-full max-w-full">
              {(() => {
                const src = pickerMode === 'all' ? modalStakeTargets : historyListTargets;
                if (src.length === 0) {
                  return (
                    <div className="p-6 text-center text-xs text-slate-500">
                      対象の座標点がありません
                    </div>
                  );
                }
                return (
                  <>
                    {src.slice(0, pickerVisibleLimit).map((pt) => {
                      const isHidden = hiddenPointIdSet.has(pt.id);
                      const typeBadge = getPointTypeLabel(pt.type);
                      return (
                        <div
                          key={pt.id}
                          className={`w-full max-w-full box-border overflow-hidden min-h-[56px] px-2.5 py-2 flex items-center justify-between gap-2 ${
                            isHidden ? 'bg-slate-100/80 opacity-75' : 'hover:bg-[#FEF9C3]'
                          }`}
                        >
                          {(onHidePoint || onUnhidePoint) && (
                            <input
                              type="checkbox"
                              checked={!isHidden}
                              onChange={() => (isHidden ? onUnhidePoint?.(pt.id) : onHidePoint?.(pt.id))}
                              disabled={isHidden ? !onUnhidePoint : !onHidePoint}
                              aria-label={`${pt.name}を${isHidden ? '表示' : '非表示'}にする`}
                              className="w-4 h-4 accent-[#CA8A04] shrink-0 cursor-pointer"
                            />
                          )}
                          <button
                            type="button"
                            disabled={isHidden}
                            onClick={() => {
                              if (isHidden) return;
                              onSelectTarget(pt.id);
                              setPickerMode(null);
                            }}
                            className={`flex-1 min-w-0 overflow-hidden py-1 text-left ${
                              isHidden ? 'cursor-not-allowed opacity-65' : ''
                            }`}
                          >
                            <div
                              className={`text-sm font-mono font-bold flex items-center gap-1 flex-wrap min-w-0 ${
                                isHidden ? 'text-slate-400' : 'text-slate-950'
                              }`}
                            >
                              <span className="truncate max-w-full">{pt.name}</span>
                              {isHidden ? (
                                <span className="px-1 py-0.5 rounded border border-slate-300 bg-slate-200 text-slate-500 text-[9px] font-sans font-extrabold shrink-0">
                                  非表示
                                </span>
                              ) : (
                                <span
                                  className={`px-1 py-0.5 rounded border text-[9px] font-sans font-extrabold shrink-0 ${typeBadge.cls}`}
                                >
                                  {typeBadge.label}
                                </span>
                              )}
                              {pt.code && (
                                <span
                                  className={`font-sans text-xs font-medium truncate ${
                                    isHidden ? 'text-slate-400' : 'text-slate-900'
                                  }`}
                                >
                                  {pt.code}
                                </span>
                              )}
                              {pt.boundaryMarker && (
                                <span
                                  className={`px-1 py-0.5 rounded border text-[9.5px] font-sans font-bold shrink-0 ${
                                    isHidden
                                      ? 'bg-slate-200 border-slate-300 text-slate-400'
                                      : 'bg-amber-50 border-amber-300 text-[#92400E]'
                                  }`}
                                >
                                  {pt.boundaryMarker}
                                </span>
                              )}
                            </div>
                            <div
                              className={`text-[11px] font-mono tabular-nums truncate ${
                                isHidden ? 'text-slate-400' : 'text-slate-900'
                              }`}
                            >
                              X {fmtCoord(pt.x)} · Y {fmtCoord(pt.y)}
                            </div>
                          </button>
                          {pt.staked && (
                            <div className="flex items-center gap-1 shrink-0">
                              <span
                                className={`text-[11px] font-bold shrink-0 ${
                                  isHidden ? 'text-slate-400' : 'text-emerald-600'
                                }`}
                              >
                                {typeof pt.stakedDeltaMm === 'number'
                                  ? `済 ${pt.stakedDeltaMm}mm`
                                  : '済'}
                              </span>
                              {onTogglePointStaked && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onTogglePointStaked(pt, false);
                                    setRecentStakedTargetIds((prev) =>
                                      prev.filter((id) => id !== pt.id)
                                    );
                                  }}
                                  aria-label={`${pt.name}の測設済みを解除`}
                                  className="min-h-[30px] px-2 rounded-lg border border-slate-300 bg-white hover:bg-red-50 hover:border-red-300 text-slate-700 hover:text-red-700 text-[11px] font-bold whitespace-nowrap"
                                >
                                  解除
                                </button>
                              )}
                              {pickerMode === 'history' && !isHidden && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onSelectTarget(pt.id);
                                    setPickerMode(null);
                                    setPickMeasureOnMap(false);
                                    setMeasureTarget(null);
                                    setStakedMapConfirmMode(true);
                                    setViewTab('map');
                                    setMapPickedCardOpen(true);
                                    setMapFocusRequest((prev) => ({
                                      seq: (prev?.seq ?? 0) + 1,
                                      mode: 'point',
                                      pointId: pt.id,
                                    }));
                                  }}
                                  className="min-h-[30px] px-2 rounded-lg border border-emerald-500 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap"
                                >
                                  <IconMapTool className="w-3.5 h-3.5 shrink-0" />
                                  <span>平面</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {src.length > pickerVisibleLimit && (
                      <button
                        type="button"
                        onClick={() => setPickerVisibleLimit((n) => n + 200)}
                        className="w-full min-h-[44px] bg-amber-50 hover:bg-amber-100 text-xs font-extrabold text-amber-900"
                      >
                        さらに表示 (残り {src.length - pickerVisibleLimit} 点)
                      </button>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* 条件設定 Modal */}
      {showConditionModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowConditionModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xs max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white text-slate-900 border-2 border-[#EAB308] shadow-2xl overflow-hidden"
          >
            <div className="bg-[#FEF9C3] border-b-2 border-[#CA8A04] px-3.5 py-2.5 sm:px-4 sm:py-3 flex items-center justify-between shrink-0">
              <span className="text-sm font-extrabold text-slate-950 flex items-center gap-2">
                <IconSettingsPresets className="w-5 h-5 shrink-0" />
                <span>測設 条件設定</span>
              </span>
              <button
                type="button"
                onClick={() => setShowConditionModal(false)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-2.5 sm:space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-600 mb-1">水平許容誤差 (mm)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={toleranceDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setToleranceDraft(val);
                    const normalized = normalizeNumericText(val);
                    if (normalized === '') return;
                    const parsed = parseInt(normalized, 10);
                    if (Number.isFinite(parsed) && parsed >= 1) {
                      onUpdateToleranceMm(parsed);
                    }
                  }}
                  onBlur={() => {
                    const parsed = parseInt(normalizeNumericText(toleranceDraft), 10);
                    const committed = Number.isFinite(parsed) && parsed >= 1 ? parsed : toleranceMm;
                    setToleranceDraft(String(committed));
                    onUpdateToleranceMm(committed);
                  }}
                  className="w-full h-10 sm:h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 font-mono font-bold text-sm text-slate-900"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-600">目標プリズム高 HT (m)</label>
                  <button
                    type="button"
                    onClick={() => {
                      const nextUnset = !htUnset;
                      const nextHt = nextUnset ? 0 : selectedPrism.defaultHt || 1.5;
                      setHtDraft(nextUnset ? '' : String(nextHt));
                      onUpdateHt(nextHt, nextUnset);
                    }}
                    className={`px-2 py-0.5 rounded-lg border text-[11px] font-extrabold transition-colors ${
                      htUnset
                        ? 'bg-slate-800 border-slate-900 text-white'
                        : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-amber-50'
                    }`}
                  >
                    設定なし
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  value={htUnset ? '' : htDraft}
                  placeholder={htUnset ? '設定なし (0.000mとして計算)' : '1.500'}
                  disabled={htUnset}
                  onChange={(e) => {
                    const val = e.target.value;
                    setHtDraft(val);
                    const normalized = normalizeNumericText(val);
                    if (normalized === '' || normalized.endsWith('.')) return;
                    const parsed = parseFloat(normalized);
                    if (Number.isFinite(parsed) && parsed >= 0) {
                      onUpdateHt(parsed, false);
                    }
                  }}
                  onBlur={() => {
                    if (htUnset) return;
                    const parsed = parseFloat(normalizeNumericText(htDraft));
                    const committed = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
                    setHtDraft(String(committed));
                    onUpdateHt(committed, false);
                  }}
                  className={`w-full h-10 sm:h-11 px-3 rounded-xl border border-slate-300 font-mono font-bold text-sm ${
                    htUnset ? 'bg-slate-100 text-slate-400' : 'bg-slate-50 text-slate-900'
                  }`}
                />
              </div>
              <label className="flex items-center justify-between min-h-[38px] font-bold text-slate-800 cursor-pointer gap-2">
                <span>未測設の点のみ表示</span>
                <input
                  type="checkbox"
                  checked={effectiveOnlyUnstaked}
                  onChange={(e) => setEffectiveOnlyUnstaked(e.target.checked)}
                  className="w-5 h-5 accent-[#CA8A04] shrink-0"
                />
              </label>
              <label className="flex items-center justify-between min-h-[38px] font-bold text-slate-800 cursor-pointer gap-2">
                <span>結線された隣点間距離を表示</span>
                <input
                  type="checkbox"
                  checked={showAdjacentDist}
                  onChange={(e) => handleToggleAdjacentDist(e.target.checked)}
                  className="w-5 h-5 accent-[#CA8A04] shrink-0"
                />
              </label>
              <div>
                <div className="font-bold text-slate-600 mb-1.5">打設完了後の次点自動送り</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      {id: 'next', label: '次の未測設'},
                      {id: 'nearest', label: '最寄りの点'},
                      {id: 'off', label: '送りなし'},
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeStakeAutoAdvance?.(opt.id)}
                      className={`min-h-[36px] px-1 rounded-lg border font-extrabold text-[11px] ${
                        stakeAutoAdvance === opt.id
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-slate-50 border-slate-300 text-slate-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="font-bold text-slate-600 mb-1.5">平面偏角後の自動誘導切替</div>
                <div className="grid grid-cols-5 gap-1">
                  {([0, 1, 2, 3, 5] as const).map((distM) => (
                    <button
                      key={distM}
                      type="button"
                      onClick={() => handleChangeAutoRadarThresholdM(distM)}
                      className={`min-h-[34px] px-1 rounded-lg border font-mono font-extrabold text-[11px] ${
                        autoRadarThresholdM === distM
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-slate-50 border-slate-300 text-slate-700'
                      }`}
                    >
                      {distM === 0 ? 'OFF' : `${distM}m`}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-center justify-between min-h-[38px] font-bold text-slate-800 cursor-pointer gap-2">
                <span>音声距離案内・到達ビープ</span>
                <input
                  type="checkbox"
                  checked={voiceEnabled}
                  onChange={onToggleVoice}
                  className="w-5 h-5 accent-[#CA8A04] shrink-0"
                />
              </label>
            </div>
            <div className="shrink-0 p-3 sm:p-4 pt-2 border-t border-amber-100 bg-white pb-safe">
              <button
                type="button"
                onClick={() => setShowConditionModal(false)}
                className="w-full min-h-[44px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-sm"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Arbitrary Point Picker Modal for Distance Measurement */}
      {showMeasurePicker && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowMeasurePicker(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl bg-white text-slate-900 border-2 border-violet-500 shadow-2xl overflow-hidden max-h-[82dvh] flex flex-col pb-safe"
          >
            <div className="bg-violet-50 border-b border-violet-200 px-4 py-3 flex items-center justify-between shrink-0">
              <span className="text-sm font-extrabold text-violet-950 flex items-center gap-2">
                <Ruler className="w-4 h-4 text-violet-700 shrink-0" />
                <span>{target.name} からの距離測定先を選択</span>
              </span>
              <button
                type="button"
                onClick={() => setShowMeasurePicker(false)}
                aria-label="閉じる"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-2.5 border-b border-slate-200 bg-slate-50 flex items-center gap-1.5 shrink-0">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={measureSearchQuery}
                  onChange={(e) => setMeasureSearchQuery(e.target.value)}
                  placeholder="点名・コードで検索"
                  autoFocus
                  className="w-full h-9 pl-8 pr-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowMeasurePicker(false);
                  navigateViewTab('map');
                  setPickMeasureOnMap(true);
                }}
                className="h-9 px-2.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white font-bold text-[11px] whitespace-nowrap shrink-0"
              >
                図面でタップ選択
              </button>
            </div>
            <div className="overflow-y-auto divide-y divide-slate-200">
              {(() => {
                const q = measureSearchQuery.trim().toLowerCase();
                const candidates = points
                  .filter((p) => p.id !== target.id)
                  .filter((p) =>
                    q
                      ? p.name.toLowerCase().includes(q) ||
                        p.code.toLowerCase().includes(q)
                      : true
                  )
                  .map((p) => ({
                    point: p,
                    hd: Math.hypot(p.x - target.x, p.y - target.y),
                  }))
                  .sort((a, b) => a.hd - b.hd);
                if (candidates.length === 0) {
                  return (
                    <div className="p-6 text-center text-xs text-slate-500">
                      選択できる座標点がありません
                    </div>
                  );
                }
                return candidates.map(({point: pt, hd}) => (
                  <button
                    key={pt.id}
                    type="button"
                    onClick={() => {
                      setMeasureTarget({kind: 'point', pointId: pt.id});
                      setPickMeasureOnMap(false);
                      setShowMeasurePicker(false);
                    }}
                    className={`w-full min-h-[52px] px-4 py-2.5 text-left hover:bg-violet-50 flex items-center justify-between gap-2 ${
                      measureTarget?.kind === 'point' && measureTarget.pointId === pt.id
                        ? 'bg-violet-50'
                        : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-mono font-bold text-slate-900">
                        {pt.name}{' '}
                        <span className="font-sans text-xs font-normal text-slate-500">
                          {pt.code}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 tabular-nums truncate">
                        X {fmtCoord(pt.x)} · Y {fmtCoord(pt.y)}
                      </div>
                    </div>
                    <span className="font-mono text-xs font-extrabold text-violet-700 shrink-0 tabular-nums">
                      {fmtDist(hd)}m
                    </span>
                  </button>
                ));
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
