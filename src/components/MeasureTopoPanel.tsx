import React, {useEffect, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Download,
  Eye,
  EyeOff,
  Link2,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Ruler,
  Trash2,
  Unlink2,
  X,
} from 'lucide-react';
import {
  BackgroundMapType,
  BluetoothShutterConfig,
  BOUNDARY_MARKER_PRESETS,
  CadMemo,
  CadStructure,
  EdmMode,
  JobPhoto,
  MapOverlayConfig,
  OffsetDetail,
  PrismPreset,
  RawObservation,
  S5Telemetry,
  StationSetup,
  SurveyJob,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {getOffsetMethodLabel, OffsetDetailBody} from './OffsetDetailViewer';
import {
  calcAzimuthAndDist,
  calcPointFromPolar,
  DEFAULT_POINT_PREFIX_PRESETS,
  FEATURE_CODES,
  formatDMS,
  formatTiltDMS,
  getNextAvailableNameForPrefix,
  isDuplicatePointName,
  normalizeRad,
  resolveUniquePointName,
  splitPointName,
  stepPointName,
} from '../utils/surveyMath';
import {BACKGROUND_MAP_OPTIONS, SurveyPlanMap} from './SurveyPlanMap';
import {ConfirmDialog} from './ConfirmDialog';
import {getActionShortLabel, normalizeShutterConfig} from '../utils/remoteShutter';
import {planeRectToLatLon} from '../utils/japanGeo';
import {
  buildStationGroups,
  formatStationChipLabel,
  getCombinedPointIdsForStationGroups,
  RetroactiveStationEditParams,
} from '../utils/stationGroups';
import {exportObservationsToCSV, exportToAPA} from '../utils/simaExchange';
import {exportSurveyFile} from '../utils/exportManager';
import {applyRule, fmtCoord, fmtDist, fmtHeight, getActiveCalc} from '../utils/rounding';
import {StationRetroactiveEditModal} from './StationRetroactiveEditModal';
import {
  formatBytesCompact,
  getOfflineTileCacheStats,
  MAX_TILE_ZOOM_BY_TYPE,
  OfflineTileCacheStats,
  prefetchTileArea,
} from '../utils/offlineTileCache';
import {
  IconCadPhotoLink,
  IconCadPoint,
  IconCadTsSlew,
  IconMapTool,
  IconMeasureCrosshair,
  IconMoveStationIllust,
  IconNumericReadout,
  IconObserveTile,
  IconOffsetTool,
  IconPoleHeight,
  IconSettingsPresets,
  IconSpecialObs,
  IconSplitObs,
  IconStationSetupIllust,
  IconThreePtOffset,
  IconTwoPtOffset,
  IconViewMenu,
} from './SokurimoIcons';
import {
  computeThreePointOffset,
  computeTwoPointOffset,
  type OffsetSamplePoint,
} from '../utils/offsetMath';
import {
  PoleOffsetDiagram,
  SingleOffsetDiagram,
  SplitObsDiagram,
  ThreePtOffsetDiagram,
  TwoPtOffsetDiagram,
} from './OffsetDiagrams';

export interface PreviewMeasureResult {
  pointName: string;
  haRad: number;
  vaRad: number;
  sd: number;
  hd: number;
  twoFaceCheck?: RawObservation['twoFaceCheck'];
  meas1: S5Telemetry;
  meas2?: S5Telemetry;
}

export interface VerifyBacksightInfo {
  stationSessionId?: string;
  backsightName: string;
  backsightX?: number;
  backsightY?: number;
  backsightZ?: number;
  preVerifyPointName?: string;
}

interface MeasureTopoPanelProps {
  jobName: string;
  points: SurveyPoint[];
  lines: SurveyLine[];
  memos?: CadMemo[];
  telemetry: S5Telemetry;
  simPrism: {x: number; y: number; z: number};
  station: StationSetup;
  stationHistory?: StationSetup[];
  scaleFactor: number;
  selectedPrism: PrismPreset;
  ht: number;
  htUnset?: boolean;
  nextPointName: string;
  recentPoints: SurveyPoint[];
  observations: RawObservation[];
  coordDecimals: 3 | 4;
  defaultTwoFace: boolean;
  twoFaceToleranceSec?: number;
  tiltToleranceSec?: number;
  showElectronicLevel?: boolean;
  isFtConnect?: boolean;
  onOpenElectronicLevel?: () => void;
  obsResultAutoClose1s: boolean;
  onChangeObsResultAutoClose1s: (val: boolean) => void;
  shutterConfig: BluetoothShutterConfig;
  isSimulator: boolean;
  zone?: number;
  curvatureRefraction?: boolean;
  backgroundMap?: BackgroundMapType;
  onChangeBackgroundMap?: (bg: BackgroundMapType) => void;
  mapOverlay?: MapOverlayConfig | null;
  onChangeHt: (ht: number, htUnset?: boolean) => void;
  onChangeNextPointName: (name: string) => void;
  onSetEdmMode: (mode: EdmMode) => void;
  onHSetZero: (targetHaDeg?: number) => void;
  onOpenStationSetup: () => void;
  onOpenTargetConfig?: () => void;
  onMoveStation: () => void;
  onMoveStationToPoint: (pt: SurveyPoint) => void;
  onMoveSimPrism: (x: number, y: number) => void;
  photos?: JobPhoto[];
  onOpenCamera?: () => void;
  onOpenCameraForPoint?: (pt: SurveyPoint) => void;
  onUnlinkPointPhotos?: (pt: SurveyPoint) => void;
  onTurnToPoint?: (pt: SurveyPoint) => void;
  onPreviewMeasure: (params: {
    pointName: string;
    code: string;
    twoFace: boolean;
    dimension: '2D' | '3D';
    obsMode?: 'HV' | 'HD' | 'SD';
    offsetOut?: number;
    offsetRight?: number;
    offsetZ?: number;
  }) => Promise<PreviewMeasureResult>;
  onMeasureAndStore: (params: {
    pointName: string;
    code: string;
    boundaryMarker?: string;
    twoFace: boolean;
    decrementName: boolean;
    dimension: '2D' | '3D';
    pattern: string;
    obsMode: 'HV' | 'HD' | 'SD';
    offsetOut?: number;
    offsetRight?: number;
    offsetZ?: number;
    offsetDetail?: OffsetDetail;
    preMeasured?: {meas1: S5Telemetry; meas2?: S5Telemetry};
    preComputedCoord?: {x: number; y: number; z: number};
    shouldAbortStore?: () => boolean;
  }) => Promise<RawObservation | undefined>;
  getLatestTelemetry?: () => S5Telemetry;
  onDeletePoint: (id: string) => void;
  structures?: CadStructure[];
  pointPrefixPresets?: string[];
  featureCodes?: string[];
  boundaryMarkerPresets?: string[];
  codePrefixLinks?: Record<string, string>;
  linkCodePrefixEnabled?: boolean;
  defaultObsPointName?: string;
  perPrefixNumbering?: boolean;
  avoidDuplicatePointName?: boolean;
  onChangeCodePrefixLinks?: (links: Record<string, string>) => void;
  onChangeLinkCodePrefixEnabled?: (enabled: boolean) => void;
  onChangePerPrefixNumbering?: (enabled: boolean) => void;
  onChangeAvoidDuplicatePointName?: (enabled: boolean) => void;
  onUndoMeasuredObs?: (params: {
    obsId: string;
    pointId?: string;
    restorePointName: string;
    extraPointId?: string;
  }) => void;
  onDeleteObservation?: (obsId: string) => void;
  onEditStationGroup?: (params: RetroactiveStationEditParams) => void;
  onCancelMeasure?: (silent?: boolean) => void;
  onReleaseTracking?: () => Promise<boolean | void> | void;
  allPointsForNaming?: SurveyPoint[];
  totalPointCount?: number;
  hiddenPointCount?: number;
  onOpenPointVisibility?: () => void;
  verifyBacksight?: VerifyBacksightInfo | null;
  onSkipVerifyBacksight?: () => void;
  modeTitle?: string;
  onBackToMenu?: () => void;
  onOpenOverlapPicker?: () => void;
  onOpenHeightSettings?: () => void;
  heightSettingLabel?: string | null;
  kbmActive?: boolean;
  forcePlotViewSeq?: number;
  mapPointsOverride?: SurveyPoint[];
  mapLinesOverride?: SurveyLine[];
  hidePointPopupOnMap?: boolean;
  pickedPointBadges?: Record<string, {label: string; color?: string}>;
  pointColorOverrides?: Record<string, string>;
  onPickPointOnMapOverride?: (pt: SurveyPoint) => boolean;
  onSelectPointNotify?: (pt: SurveyPoint) => void;
  onPickLocationOnMap?: (coord: {x: number; y: number}) => void;
  mapOverlaySlot?: React.ReactNode;
  topSubBarSlot?: React.ReactNode;
  viewModeRightSlot?: React.ReactNode;
  numericExtraSlot?: React.ReactNode;
  numericBottomListSlot?: React.ReactNode;
  hideNumericReleaseTracking?: boolean;
  compactNumericLayout?: boolean;
  selectedCode?: string;
  onChangeSelectedCode?: (code: string) => void;
  hideSpecialObservation?: boolean;
  showElevation?: boolean;
  mapPointLabelMode?: 'name' | 'elevation';
  afterMeasureStored?: (
    obs: RawObservation,
    meta: {
      dimension: '2D' | '3D';
      code: string;
      offsetOut: number;
      offsetRight: number;
      offsetZ: number;
    }
  ) => void;
  onShowTopNotice?: (text: string | null, tone?: 'ok' | 'warn' | 'error', durationMs?: number) => void;
  obsDate?: string;
  weather?: string;
}

interface ObsUndoEntry {
  obsId: string;
  pointId?: string;
  pointName: string;
  code: string;
  timestamp: string;
}

export const MeasureTopoPanel: React.FC<MeasureTopoPanelProps> = ({
  jobName,
  obsDate,
  weather,
  points,
  lines,
  memos = [],
  telemetry,
  simPrism,
  station,
  stationHistory = [],
  scaleFactor,
  selectedPrism,
  ht,
  htUnset = true,
  nextPointName,
  recentPoints,
  observations,
  coordDecimals,
  defaultTwoFace,
  twoFaceToleranceSec = 20,
  tiltToleranceSec = 30,
  showElectronicLevel = true,
  isFtConnect = false,
  onOpenElectronicLevel,
  obsResultAutoClose1s,
  onChangeObsResultAutoClose1s,
  shutterConfig,
  isSimulator,
  zone = 2,
  curvatureRefraction = true,
  backgroundMap = 'gsi_pale',
  onChangeBackgroundMap,
  mapOverlay = null,
  onChangeHt,
  onChangeNextPointName,
  onSetEdmMode,
  onHSetZero,
  onOpenStationSetup,
  onOpenTargetConfig,
  onMoveStation,
  onMoveStationToPoint,
  onMoveSimPrism,
  photos = [],
  onOpenCamera,
  onOpenCameraForPoint,
  onUnlinkPointPhotos,
  onTurnToPoint,
  onPreviewMeasure,
  onMeasureAndStore,
  getLatestTelemetry,
  onDeletePoint,
  allPointsForNaming,
  totalPointCount,
  hiddenPointCount = 0,
  onOpenPointVisibility,
  structures = [],
  pointPrefixPresets,
  featureCodes,
  boundaryMarkerPresets,
  codePrefixLinks = {},
  linkCodePrefixEnabled = true,
  defaultObsPointName = 'P101',
  perPrefixNumbering = true,
  avoidDuplicatePointName = true,
  onChangeCodePrefixLinks,
  onChangeLinkCodePrefixEnabled,
  onChangePerPrefixNumbering,
  onChangeAvoidDuplicatePointName,
  onDeleteObservation,
  onEditStationGroup,
  onCancelMeasure,
  onReleaseTracking,
  verifyBacksight = null,
  onSkipVerifyBacksight,
  modeTitle = '現況観測',
  onBackToMenu,
  onOpenOverlapPicker,
  onOpenHeightSettings,
  heightSettingLabel = null,
  kbmActive = false,
  forcePlotViewSeq = 0,
  mapPointsOverride,
  mapLinesOverride,
  hidePointPopupOnMap = false,
  pickedPointBadges,
  pointColorOverrides,
  onPickPointOnMapOverride,
  onSelectPointNotify,
  onPickLocationOnMap,
  mapOverlaySlot,
  topSubBarSlot,
  viewModeRightSlot,
  numericExtraSlot,
  numericBottomListSlot,
  hideNumericReleaseTracking = false,
  compactNumericLayout = false,
  selectedCode,
  onChangeSelectedCode,
  hideSpecialObservation = false,
  showElevation = false,
  mapPointLabelMode = 'name',
  afterMeasureStored,
  onShowTopNotice,
}) => {
  const telemetryRef = useRef(telemetry);
  telemetryRef.current = telemetry;
  const [viewMode, setViewMode] = useState<'plot' | 'numeric'>('plot');
  useEffect(() => {
    if (forcePlotViewSeq > 0) {
      setViewMode('plot');
    }
  }, [forcePlotViewSeq]);
  const [showPointLabels, setShowPointLabels] = useState<boolean>(true);
  const [showStationObsModal, setShowStationObsModal] = useState<boolean>(false);
  const [modalStationKey, setModalStationKey] = useState<string>('all');
  const [excludedModalStationKeys, setExcludedModalStationKeys] = useState<string[]>([]);
  const [stationExportNotice, setStationExportNotice] = useState<string | null>(null);
  const [editingStationGroupKey, setEditingStationGroupKey] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    description: string;
    onConfirm: () => void;
  } | null>(null);
  const [numericObsScope, setNumericObsScope] = useState<'current' | 'all' | 'special'>('current');
  const [mapModeReq, setMapModeReq] = useState<{
    mode: 'pan' | 'turn_ts' | 'move_prism' | 'link_photo';
    seq: number;
  } | null>(null);
  const [mapInteractionMode, setMapInteractionMode] = useState<string>('pan');
  const dimension: '2D' | '3D' = '3D';
  const [twoFace, setTwoFace] = useState<boolean>(defaultTwoFace);
  const [obsMode, setObsMode] = useState<'HV' | 'HD' | 'SD'>('SD');
  const activeFeatureCodes =
    featureCodes && featureCodes.length > 0 ? featureCodes : FEATURE_CODES;
  const activeBoundaryMarkerPresets =
    boundaryMarkerPresets && boundaryMarkerPresets.length > 0
      ? boundaryMarkerPresets
      : [...BOUNDARY_MARKER_PRESETS];
  const [internalCode, setInternalCode] = useState<string>(
    selectedCode ?? activeFeatureCodes[0] ?? '境界'
  );
  const code = selectedCode ?? internalCode;
  const setCode = (next: string) => {
    setInternalCode(next);
    onChangeSelectedCode?.(next);
  };
  const [customCodeText, setCustomCodeText] = useState<string>('');
  const resolvedCode = code === '任意' ? customCodeText.trim() || '任意' : code;
  const [boundaryMarker, setBoundaryMarker] = useState<string>('');
  const [customBoundaryMarker, setCustomBoundaryMarker] = useState<string>('');
  const resolvedBoundaryMarker =
    boundaryMarker === 'その他'
      ? customBoundaryMarker.trim() || 'その他'
      : boundaryMarker || undefined;
  const boundaryMarkerLabel = resolvedBoundaryMarker || '境界標';
  const boundaryMarkerVisualLen = Array.from(boundaryMarkerLabel).reduce(
    (sum, ch) => sum + (/[\u0020-\u007e\uff61-\uff9f]/.test(ch) ? 0.58 : 1),
    0
  );
  const boundaryMarkerTextClass =
    boundaryMarkerVisualLen <= 3.5
      ? 'text-[11px] sm:text-xs font-extrabold leading-none whitespace-nowrap'
      : boundaryMarkerVisualLen <= 4.5
      ? 'text-[10px] sm:text-[11.5px] font-extrabold leading-none whitespace-nowrap'
      : boundaryMarkerVisualLen <= 5.5
      ? 'text-[9px] sm:text-[11px] font-bold leading-none whitespace-nowrap'
      : boundaryMarkerVisualLen <= 7.5
      ? 'text-[8px] sm:text-[10.5px] font-bold leading-[1.08] whitespace-nowrap'
      : boundaryMarkerVisualLen <= 10.5
      ? 'text-[8px] sm:text-[9.5px] font-bold leading-[1.08] break-all max-w-[58px] sm:max-w-[116px]'
      : 'text-[7.5px] sm:text-[9px] font-bold leading-[1.05] break-all max-w-[62px] sm:max-w-[132px]';
  const [decrementName, setDecrementName] = useState<boolean>(false);

  // Header [⋮] menu & Condition modal & Result display mode (基本操作-80, 94〜95)
  const [showHeaderMenu, setShowHeaderMenu] = useState<boolean>(false);
  const [showBoundaryMenu, setShowBoundaryMenu] = useState<boolean>(false);
  const [showConditionModal, setShowConditionModal] = useState<boolean>(false);
  const [offlineSaving, setOfflineSaving] = useState<boolean>(false);
  const [offlineStats, setOfflineStats] = useState<OfflineTileCacheStats | null>(null);
  const [offlineStatusText, setOfflineStatusText] = useState<string | null>(null);
  const [obsResultDisplay, setObsResultDisplay] = useState<
    'show' | 'auto1s' | 'none' | 'on_exceed'
  >(obsResultAutoClose1s ? 'auto1s' : 'show');

  useEffect(() => {
    if (showConditionModal) {
      getOfflineTileCacheStats().then(setOfflineStats);
    }
  }, [showConditionModal]);

  // Point-name edit modal (基本操作-92)
  const [showNameModal, setShowNameModal] = useState<boolean>(false);
  const [nameDraft, setNameDraft] = useState<string>(nextPointName);
  const [showCodeLinkModal, setShowCodeLinkModal] = useState<boolean>(false);
  const [obsUndoStack, setObsUndoStack] = useState<ObsUndoEntry[]>([]);
  const prefixDraftMapRef = useRef<Record<string, string>>({});
  const preHashPointNameRef = useRef<string | null>(
    nextPointName.trim() && !nextPointName.trim().endsWith('#') ? nextPointName.trim() : null
  );
  useEffect(() => {
    const trimmed = nextPointName.trim();
    if (trimmed && !trimmed.endsWith('#')) {
      preHashPointNameRef.current = trimmed;
    }
  }, [nextPointName]);

  // Special Observation (特殊観測: 測定のみ / オフセット / 2点オフセット / 3点オフセット / 距離方向個別 / ポール)
  const [showSpecialDrawer, setShowSpecialDrawer] = useState(false);
  const [specialDrawerSize, setSpecialDrawerSize] = useState<'min' | 'normal' | 'large'>('normal');
  const [specialMapCollapsed, setSpecialMapCollapsed] = useState(true);
  const [showSpecialModeList, setShowSpecialModeList] = useState(false);
  const [specialTab, setSpecialTab] = useState<
    'offset' | 'two_pt_offset' | 'three_pt_offset' | 'pole' | 'split' | 'measure_only'
  >('offset');
  const [measureOnlyResult, setMeasureOnlyResult] = useState<{
    haRad: number;
    vaRad: number;
    sd: number;
    hd: number;
    vd: number;
    x: number;
    y: number;
    z: number;
    face: 1 | 2;
    edmMode: EdmMode;
    twoFaceCheck?: RawObservation['twoFaceCheck'];
    measuredAt: string;
  } | null>(null);
  const [offsetDir, setOffsetDir] = useState<'out' | 'in' | 'left' | 'right'>('out');
  const [offsetDistStr, setOffsetDistStr] = useState<string>('0');
  const [offsetOut, setOffsetOut] = useState<number>(0);
  const [offsetRight, setOffsetRight] = useState<number>(0);
  const [poleVertOffsetStr, setPoleVertOffsetStr] = useState<string>('0');
  const [poleHorizOffsetStr, setPoleHorizOffsetStr] = useState<string>('0');
  const parseDecimalInput = (raw: string): number => {
    const normalized = raw
      .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/[．。]/g, '.')
      .replace(/[，,]/g, '.')
      .replace(/[−ー－―]/g, '-')
      .trim();
    const val = parseFloat(normalized);
    return Number.isFinite(val) ? val : 0;
  };

  const poleVertOffset = parseDecimalInput(poleVertOffsetStr);
  const poleHorizOffset = parseDecimalInput(poleHorizOffsetStr);

  // Two-Point Offset (2点オフセット / 隠蔽点・延長・オフセット)
  const [twoPtA, setTwoPtA] = useState<OffsetSamplePoint | null>(null);
  const [twoPtB, setTwoPtB] = useState<OffsetSamplePoint | null>(null);
  const [twoPtOriginMode, setTwoPtOriginMode] = useState<'from_p2' | 'from_p1'>('from_p2');
  const [twoPtDistStr, setTwoPtDistStr] = useState<string>('0.500');
  const [twoPtSideStr, setTwoPtSideStr] = useState<string>('0.000');
  const [twoPtHeightMode, setTwoPtHeightMode] = useState<'3d_line' | 'p2_z'>('3d_line');

  // Three-Point Offset (3点オフセット / 最小二乗近似直線・高精度延長・オフセット)
  const [threePtA, setThreePtA] = useState<OffsetSamplePoint | null>(null);
  const [threePtB, setThreePtB] = useState<OffsetSamplePoint | null>(null);
  const [threePtC, setThreePtC] = useState<OffsetSamplePoint | null>(null);
  const [threePtOriginMode, setThreePtOriginMode] = useState<'from_p3' | 'from_p1'>('from_p3');
  const [threePtDistStr, setThreePtDistStr] = useState<string>('0.500');
  const [threePtSideStr, setThreePtSideStr] = useState<string>('0.000');
  const [threePtHeightMode, setThreePtHeightMode] = useState<'3d_line' | 'p3_z'>('3d_line');

  const applyOffsetSelection = (dir: 'out' | 'in' | 'left' | 'right', distStr: string) => {
    setOffsetDir(dir);
    setOffsetDistStr(distStr);
    const val = Math.max(0, parseDecimalInput(distStr));
    if (dir === 'out') {
      setOffsetOut(val);
      setOffsetRight(0);
    } else if (dir === 'in') {
      setOffsetOut(-val);
      setOffsetRight(0);
    } else if (dir === 'right') {
      setOffsetOut(0);
      setOffsetRight(val);
    } else {
      setOffsetOut(0);
      setOffsetRight(-val);
    }
  };

  // Split angle/distance observation (基本操作-97 距離方向個別)
  const [splitDir, setSplitDir] = useState<{haRad: number; vaRad: number; face: 1 | 2} | null>(
    null
  );
  const [splitDist, setSplitDist] = useState<{
    sd: number;
    ppm: number;
    edmMode: EdmMode;
  } | null>(null);

  const clearSpecialValues = () => {
    setMeasureOnlyResult(null);
    setOffsetDir('out');
    setOffsetDistStr('0');
    setOffsetOut(0);
    setOffsetRight(0);
    setPoleVertOffsetStr('0');
    setPoleHorizOffsetStr('0');
    setSplitDir(null);
    setSplitDist(null);
    setTwoPtA(null);
    setTwoPtB(null);
    setTwoPtOriginMode('from_p2');
    setTwoPtHeightMode('3d_line');
    setTwoPtDistStr('0');
    setTwoPtSideStr('0');
    setThreePtA(null);
    setThreePtB(null);
    setThreePtC(null);
    setThreePtOriginMode('from_p3');
    setThreePtHeightMode('3d_line');
    setThreePtDistStr('0');
    setThreePtSideStr('0');
    setShowSpecialModeList(false);
  };

  const finishSpecialObservation = () => {
    clearSpecialValues();
    setShowSpecialDrawer(false);
    setSpecialTab('offset');
  };

  // Observation Result Confirmation Modal (HA / VA / SD / HD only)
  const [obsResultModal, setObsResultModal] = useState<{
    pointName: string;
    haRad: number;
    vaRad: number;
    sd: number;
    hd: number;
    twoFaceCheck?: RawObservation['twoFaceCheck'];
    mode: 'confirm' | 'auto1s';
    preview?: PreviewMeasureResult;
    measureParams?: {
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
      offsetDetail?: OffsetDetail;
      preMeasured?: {meas1: S5Telemetry; meas2?: S5Telemetry};
      preComputedCoord?: {x: number; y: number; z: number};
      preComputedLabel?: '2点オフセット' | '3点オフセット';
    };
  } | null>(null);
  const autoCloseTimerRef = useRef<number | null>(null);

  const [lastNotice, setLastNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!onShowTopNotice || !lastNotice || obsResultModal) return;
    const isErr =
      lastNotice.startsWith('測距エラー') ||
      lastNotice.includes('エラー') ||
      lastNotice.includes('中止');
    onShowTopNotice(lastNotice, isErr ? 'error' : 'ok', isErr ? 3500 : 2400);
  }, [lastNotice, obsResultModal, onShowTopNotice]);

  useEffect(() => {
    return () => {
      if (autoCloseTimerRef.current !== null) {
        window.clearTimeout(autoCloseTimerRef.current);
      }
    };
  }, []);

  const clearAutoCloseTimer = () => {
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
  };

  const formatKnownPointNameWithHash = (name: string): string => {
    const trimmed = name.trim();
    if (!trimmed) return trimmed;
    return trimmed.endsWith('#') ? trimmed : `${trimmed}#`;
  };

  const activePrefixPresets =
    pointPrefixPresets && pointPrefixPresets.length > 0
      ? pointPrefixPresets
      : DEFAULT_POINT_PREFIX_PRESETS;
  const hasTrailingHash = nextPointName.trim().endsWith('#');
  const displayBaseName = hasTrailingHash ? nextPointName.trim().slice(0, -1) : nextPointName;
  const {prefix: displayPrefix, numStr: displayNumStr} = splitPointName(displayBaseName);
  const {prefix: currentPrefix, numStr: currentNumStr} = splitPointName(nextPointName);
  const prefixChoices = activePrefixPresets.includes(displayPrefix)
    ? activePrefixPresets
    : [displayPrefix, ...activePrefixPresets];
  const codeChoices = activeFeatureCodes.includes(code)
    ? activeFeatureCodes
    : [code, ...activeFeatureCodes];

  const namingPoints = allPointsForNaming ?? points;
  const linkedPrefixForCode = codePrefixLinks[code];
  const obsListForDupCheck = obsMode === 'HV' ? observations : undefined;
  const isStationReady = station.isOriented && station.setupConfirmed !== false;
  const verifyTargetName = verifyBacksight
    ? formatKnownPointNameWithHash(verifyBacksight.backsightName)
    : '';
  const isVerifyBacksightActive = Boolean(verifyBacksight && isStationReady && verifyTargetName);
  const isVerifyNameSelected = Boolean(
    isVerifyBacksightActive && nextPointName.trim() === verifyTargetName
  );

  const formatVerifyResidualFromCoord = (
    targetLabel: string,
    x: number,
    y: number,
    z: number,
    dim: '2D' | '3D'
  ): string | null => {
    if (
      !isVerifyBacksightActive ||
      targetLabel.trim() !== verifyTargetName ||
      verifyBacksight?.backsightX === undefined ||
      verifyBacksight?.backsightY === undefined
    ) {
      return null;
    }
    const dHdMm =
      Math.round(
        Math.hypot(x - verifyBacksight.backsightX, y - verifyBacksight.backsightY) * 1000 * 10
      ) / 10;
    const dZMm =
      dim === '3D' && verifyBacksight.backsightZ !== undefined
        ? Math.round((z - verifyBacksight.backsightZ) * 1000 * 10) / 10
        : null;
    return `確認後視較差: 水平 ${dHdMm.toFixed(1)}mm${
      showElevation && dZMm !== null ? ` / 標高 ${dZMm >= 0 ? '+' : ''}${dZMm.toFixed(1)}mm` : ''
    }`;
  };

  const formatVerifyResidualFromAngles = (
    targetLabel: string,
    haRad: number,
    vaRad: number,
    sd: number,
    face: 1 | 2,
    ppm: number,
    dim: '2D' | '3D'
  ): string | null => {
    if (!isVerifyBacksightActive || targetLabel.trim() !== verifyTargetName) return null;
    const pos = calcPointFromPolar({
      stationX: station.stationX,
      stationY: station.stationY,
      stationZ: station.stationZ,
      hi: station.hiUnset ? 0 : station.hi,
      ht: htUnset ? 0 : ht,
      haRad,
      vaRad,
      sd,
      zeroOffsetRad: station.backsightZeroOffsetRad,
      scaleFactor,
      prismConstMm: selectedPrism.constantMm,
      ppm,
      face,
      curvatureRefraction,
    });
    return formatVerifyResidualFromCoord(targetLabel, pos.x, pos.y, pos.z, dim);
  };

  const isCurrentNameDuplicate = isVerifyNameSelected
    ? false
    : isDuplicatePointName(nextPointName, namingPoints, obsListForDupCheck);

  const activeUndoStack = obsUndoStack.filter(
    (u) =>
      observations.some((o) => o.id === u.obsId) ||
      (u.pointId ? namingPoints.some((p) => p.id === u.pointId) : false)
  );
  const latestUndo = activeUndoStack[0] ?? null;

  const computeNextNameForPrefix = (targetPrefix: string): string => {
    if (!nextPointName.trim().endsWith('#')) {
      prefixDraftMapRef.current[currentPrefix] = nextPointName;
    }
    if (!perPrefixNumbering) {
      const baseNum = currentNumStr || '1';
      return `${targetPrefix}${baseNum}`;
    }
    const nextFromPoints = getNextAvailableNameForPrefix(
      targetPrefix,
      namingPoints,
      defaultObsPointName,
      obsListForDupCheck
    );
    const savedDraft = prefixDraftMapRef.current[targetPrefix];
    if (savedDraft) {
      const parsedDraft = splitPointName(savedDraft);
      const parsedNext = splitPointName(nextFromPoints);
      if (
        parsedDraft.prefix === targetPrefix &&
        parsedDraft.numStr &&
        !isDuplicatePointName(savedDraft, namingPoints, obsListForDupCheck)
      ) {
        const dNum = parseInt(parsedDraft.numStr, 10);
        const nNum = parsedNext.numStr ? parseInt(parsedNext.numStr, 10) : 0;
        if (dNum >= nNum) {
          return savedDraft;
        }
      }
    }
    return nextFromPoints;
  };

  const stepNextPointName = (delta: 1 | -1) => {
    const isHashSelected = nextPointName.trim().endsWith('#');
    const baseName = isHashSelected
      ? preHashPointNameRef.current ||
        verifyBacksight?.preVerifyPointName?.trim() ||
        defaultObsPointName
      : nextPointName;
    const stepped = stepPointName(baseName, delta);
    const nextName = avoidDuplicatePointName
      ? resolveUniquePointName(stepped, namingPoints, delta, obsListForDupCheck).name
      : stepped;
    if (!nextName.trim().endsWith('#')) {
      preHashPointNameRef.current = nextName;
      prefixDraftMapRef.current[splitPointName(nextName).prefix] = nextName;
    }
    onChangeNextPointName(nextName);
  };

  const handlePrefixSelect = (newPrefix: string) => {
    const nextName = computeNextNameForPrefix(newPrefix);
    prefixDraftMapRef.current[newPrefix] = nextName;
    onChangeNextPointName(nextName);
    if (!linkCodePrefixEnabled) return;
    if (codePrefixLinks[code] === newPrefix) return;
    const matchedCode =
      activeFeatureCodes.find((fc) => codePrefixLinks[fc] === newPrefix) ??
      Object.entries(codePrefixLinks).find(
        ([fc, pf]) => pf === newPrefix && activeFeatureCodes.includes(fc)
      )?.[0];
    if (matchedCode) {
      setCode(matchedCode);
      setLastNotice(
        `接頭語「${newPrefix === '' ? '(無)' : newPrefix}」→ 点コード「${matchedCode}」`
      );
      window.setTimeout(() => setLastNotice(null), 1800);
    }
  };

  const handleCodeSelect = (nextCode: string) => {
    setCode(nextCode);
    if (!linkCodePrefixEnabled) return;
    const linkedPrefix = codePrefixLinks[nextCode];
    if (linkedPrefix !== undefined) {
      const nextName = computeNextNameForPrefix(linkedPrefix);
      prefixDraftMapRef.current[linkedPrefix] = nextName;
      if (nextName !== nextPointName) {
        onChangeNextPointName(nextName);
      }
      setLastNotice(
        `点コード「${nextCode}」→ ${nextName} (${linkedPrefix === '' ? '接頭語なし' : linkedPrefix})`
      );
      window.setTimeout(() => setLastNotice(null), 1800);
    }
  };

  const handleUpdateCodeLink = (targetCode: string, prefixVal: string) => {
    if (!onChangeCodePrefixLinks) return;
    const nextLinks = {...codePrefixLinks};
    if (prefixVal === '__UNLINKED__') {
      delete nextLinks[targetCode];
    } else {
      nextLinks[targetCode] = prefixVal;
      if (targetCode === code && linkCodePrefixEnabled) {
        const nextName = computeNextNameForPrefix(prefixVal);
        prefixDraftMapRef.current[prefixVal] = nextName;
        onChangeNextPointName(nextName);
      }
    }
    onChangeCodePrefixLinks(nextLinks);
  };

  const recordUndoEntry = (stored: RawObservation) => {
    const entry: ObsUndoEntry = {
      obsId: stored.id,
      pointId: stored.pointId,
      pointName: stored.targetName,
      code: stored.code,
      timestamp: stored.timestamp,
    };
    setObsUndoStack((prev) => [entry, ...prev].slice(0, 20));
  };

  const resetBoundaryMarkerAfterMeasure = () => {
    setBoundaryMarker('');
    setCustomBoundaryMarker('');
    setShowBoundaryMenu(false);
  };

  const totalOffsetRight = hideSpecialObservation
    ? 0
    : (specialTab === 'offset' ? offsetRight : 0) +
      (specialTab === 'pole' ? poleHorizOffset : 0);
  const totalOffsetOut = hideSpecialObservation
    ? 0
    : specialTab === 'offset'
    ? offsetOut
    : 0;
  const totalOffsetZ = hideSpecialObservation
    ? 0
    : specialTab === 'pole'
    ? poleVertOffset
    : 0;
  const hasActiveOffset =
    !hideSpecialObservation &&
    (Math.abs(totalOffsetRight) > 1e-4 ||
      Math.abs(totalOffsetOut) > 1e-4 ||
      Math.abs(totalOffsetZ) > 1e-4);

  const effectiveHaRad =
    !hideSpecialObservation && specialTab === 'split' && splitDir
      ? splitDir.haRad
      : telemetry.haRad;
  const effectiveVaRad =
    !hideSpecialObservation && specialTab === 'split' && splitDir
      ? splitDir.vaRad
      : telemetry.vaRad;
  const effectiveSd =
    obsMode === 'HV'
      ? 0
      : !hideSpecialObservation && specialTab === 'split' && splitDist
      ? splitDist.sd
      : telemetry.sd;
  const effectiveFace =
    !hideSpecialObservation && specialTab === 'split' && splitDir
      ? splitDir.face
      : telemetry.face;
  const twoPtSpanHd =
    twoPtA && twoPtB ? Math.hypot(twoPtB.x - twoPtA.x, twoPtB.y - twoPtA.y) : 0;
  const twoPtSpanSd =
    twoPtA && twoPtB
      ? Math.hypot(twoPtB.x - twoPtA.x, twoPtB.y - twoPtA.y, twoPtB.z - twoPtA.z)
      : 0;
  const twoPtLongDist = parseDecimalInput(twoPtDistStr);
  const twoPtLatDist = parseDecimalInput(twoPtSideStr);
  const twoPtResult = computeTwoPointOffset(
    twoPtA,
    twoPtB,
    twoPtOriginMode,
    twoPtHeightMode,
    twoPtLongDist,
    twoPtLatDist
  );

  const threePtLongDist = parseDecimalInput(threePtDistStr);
  const threePtLatDist = parseDecimalInput(threePtSideStr);
  const threePtResult = computeThreePointOffset(
    threePtA,
    threePtB,
    threePtC,
    threePtOriginMode,
    threePtHeightMode,
    threePtLongDist,
    threePtLatDist
  );

  const hasSplitCapture =
    !hideSpecialObservation &&
    specialTab === 'split' &&
    (splitDir !== null || splitDist !== null);
  const hasTwoPtCapture =
    !hideSpecialObservation &&
    specialTab === 'two_pt_offset' &&
    (twoPtA !== null || twoPtB !== null);
  const hasThreePtCapture =
    !hideSpecialObservation &&
    specialTab === 'three_pt_offset' &&
    (threePtA !== null || threePtB !== null || threePtC !== null);
  const hasAnySpecialActive =
    !hideSpecialObservation &&
    (hasActiveOffset || hasSplitCapture || hasTwoPtCapture || hasThreePtCapture);

  const previewCoord = calcPointFromPolar({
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
    ppm: splitDist?.ppm ?? telemetry.ppm,
    face: effectiveFace,
    offsetOut: totalOffsetOut,
    offsetRight: totalOffsetRight,
    curvatureRefraction,
  });
  const previewZ = previewCoord.z + totalOffsetZ;

  const buildCurrentMeasureParams = () => {
    const rawPtName =
      nextPointName.trim() || `P${String(recentPoints.length + 1).padStart(3, '0')}`;
    const skipDupAvoid = Boolean(isVerifyBacksightActive && rawPtName === verifyTargetName);
    const dupRes =
      avoidDuplicatePointName && !skipDupAvoid
        ? resolveUniquePointName(rawPtName, namingPoints, decrementName ? -1 : 1, obsListForDupCheck)
        : {name: rawPtName, wasDuplicate: false};
    const ptName = dupRes.name;
    const combinedSplitMeas: S5Telemetry | undefined =
      specialTab === 'split' && (splitDir !== null || splitDist !== null)
        ? {
            ...telemetry,
            haRad: splitDir ? splitDir.haRad : telemetry.haRad,
            vaRad: splitDir ? splitDir.vaRad : telemetry.vaRad,
            face: splitDir ? splitDir.face : telemetry.face,
            sd: splitDist ? splitDist.sd : telemetry.sd,
            ppm: splitDist ? splitDist.ppm : telemetry.ppm,
            edmMode: splitDist ? splitDist.edmMode : telemetry.edmMode,
          }
        : undefined;
    let offsetDetail: OffsetDetail | undefined;
    if (!hideSpecialObservation) {
      if (specialTab === 'split' && (splitDir !== null || splitDist !== null)) {
        offsetDetail = {
          method: 'split',
          sources: [
            ...(splitDir
              ? [
                  {
                    label: '方向角',
                    x: previewCoord.x,
                    y: previewCoord.y,
                    z: previewZ,
                    haRad: splitDir.haRad,
                    vaRad: splitDir.vaRad,
                  },
                ]
              : []),
            ...(splitDist
              ? [
                  {
                    label: '距離',
                    x: previewCoord.x,
                    y: previewCoord.y,
                    z: previewZ,
                    sd: splitDist.sd,
                  },
                ]
              : []),
          ],
        };
      } else if (
        specialTab === 'offset' &&
        (Math.abs(offsetOut) > 1e-4 || Math.abs(offsetRight) > 1e-4)
      ) {
        const dirLabel = {out: '奥', in: '手前', left: '左', right: '右'}[offsetDir];
        offsetDetail = {
          method: 'offset',
          dirLabel,
          distM: Math.abs(parseDecimalInput(offsetDistStr)),
          sources: [
            {
              label: '元観測点',
              x: previewCoord.x,
              y: previewCoord.y,
              z: previewZ,
              sd: effectiveSd,
              haRad: effectiveHaRad,
              vaRad: effectiveVaRad,
            },
          ],
        };
      } else if (
        specialTab === 'pole' &&
        (Math.abs(poleVertOffset) > 1e-4 || Math.abs(poleHorizOffset) > 1e-4)
      ) {
        offsetDetail = {
          method: 'pole',
          vertM: poleVertOffset,
          horizM: poleHorizOffset,
          sources: [
            {
              label: '元観測点',
              x: previewCoord.x,
              y: previewCoord.y,
              z: previewZ,
              sd: effectiveSd,
              haRad: effectiveHaRad,
              vaRad: effectiveVaRad,
            },
          ],
        };
      }
    }
    const effectiveObsMode: 'HV' | 'HD' | 'SD' =
      !hideSpecialObservation &&
      hasActiveOffset &&
      (specialTab === 'offset' || specialTab === 'pole') &&
      obsMode === 'HV'
        ? 'SD'
        : obsMode;
    return {
      pointName: ptName,
      duplicateSkippedFrom: dupRes.wasDuplicate ? rawPtName : undefined,
      code: resolvedCode,
      boundaryMarker: resolvedBoundaryMarker,
      twoFace: combinedSplitMeas ? false : twoFace,
      decrementName,
      dimension,
      pattern: twoFace ? '対回' : '単回',
      obsMode: effectiveObsMode,
      offsetOut: totalOffsetOut,
      offsetRight: totalOffsetRight,
      offsetZ: totalOffsetZ,
      offsetDetail,
      preMeasured: combinedSplitMeas ? {meas1: combinedSplitMeas} : undefined,
    };
  };

  const executeMeasureAndOpenAutoModal = async (
    show1sModal: boolean,
    shouldAbortStore?: () => boolean
  ) => {
    const params = buildCurrentMeasureParams();
    const stored = await onMeasureAndStore({
      ...params,
      shouldAbortStore,
    });
    if (shouldAbortStore?.()) {
      return;
    }
    if (!stored) {
      const latestTel = getLatestTelemetry?.() ?? telemetryRef.current;
      const errText = latestTel.lastMeasureError || latestTel.lastWarning || '応答がありませんでした';
      if (errText.includes('停止') || errText.includes('中止')) {
        setLastNotice(errText);
      } else {
        setLastNotice(`測距エラー: ${errText}`);
      }
      window.setTimeout(() => setLastNotice(null), 3500);
      return;
    }
    recordUndoEntry(stored);
    afterMeasureStored?.(stored, {
      dimension: params.dimension,
      code: params.code,
      offsetOut: params.offsetOut,
      offsetRight: params.offsetRight,
      offsetZ: params.offsetZ,
    });
    resetBoundaryMarkerAfterMeasure();
    const recordedSpecial =
      showSpecialDrawer ||
      hasAnySpecialActive ||
      Boolean(params.offsetDetail) ||
      Math.abs(params.offsetOut ?? 0) > 1e-4 ||
      Math.abs(params.offsetRight ?? 0) > 1e-4 ||
      Math.abs(params.offsetZ ?? 0) > 1e-4;
    if (recordedSpecial) {
      finishSpecialObservation();
    } else if (specialTab === 'split' && (splitDir || splitDist)) {
      setSplitDir(null);
      setSplitDist(null);
    }
    if (show1sModal && stored) {
      clearAutoCloseTimer();
      setObsResultModal({
        pointName: stored.targetName,
        haRad: stored.haRad,
        vaRad: stored.vaRad,
        sd: stored.sd,
        hd: stored.hd,
        twoFaceCheck: stored.twoFaceCheck,
        mode: 'auto1s',
      });
      autoCloseTimerRef.current = window.setTimeout(() => {
        setObsResultModal(null);
        autoCloseTimerRef.current = null;
      }, 1000);
    }
    const verifyResidual = formatVerifyResidualFromCoord(
      stored.targetName,
      stored.x,
      stored.y,
      stored.z,
      params.dimension
    );
    setLastNotice(
      verifyResidual
        ? `${params.pointName} を記録 (${verifyResidual})`
        : params.duplicateSkippedFrom
        ? `重複回避: ${params.duplicateSkippedFrom}→${params.pointName} で記録しました`
        : obsMode === 'HV'
        ? `${params.pointName} の角度を記録しました`
        : hasActiveOffset
        ? `${params.pointName} をオフセット補正付きで記録`
        : `${params.pointName} を記録しました`
    );
    window.setTimeout(() => setLastNotice(null), verifyResidual ? 3600 : 2400);
  };

  const handleTwoPtRecordDirect = async () => {
    clearAutoCloseTimer();
    if (!twoPtResult) {
      setLastNotice('第1点(P1)・第2点(P2)を観測してください (2点間5mm以上)');
      window.setTimeout(() => setLastNotice(null), 2600);
      return;
    }
    const rawPtName =
      nextPointName.trim() || `P${String(recentPoints.length + 1).padStart(3, '0')}`;
    const dupRes = avoidDuplicatePointName
      ? resolveUniquePointName(rawPtName, namingPoints, decrementName ? -1 : 1, obsListForDupCheck)
      : {name: rawPtName, wasDuplicate: false};
    const ptName = dupRes.name;
    const twoPtDetail: OffsetDetail | undefined =
      twoPtA && twoPtB
        ? {
            method: 'two_pt_offset',
            originMode: twoPtOriginMode,
            heightMode: twoPtHeightMode,
            distM: twoPtLongDist,
            sideM: twoPtLatDist,
            spanHdM: twoPtSpanHd,
            spanSdM: twoPtSpanSd,
            sources: [
              {
                label: 'P1',
                x: twoPtA.x,
                y: twoPtA.y,
                z: twoPtA.z,
                sd: twoPtA.sd,
                haRad: twoPtA.haRad,
                vaRad: twoPtA.vaRad,
              },
              {
                label: 'P2',
                x: twoPtB.x,
                y: twoPtB.y,
                z: twoPtB.z,
                sd: twoPtB.sd,
                haRad: twoPtB.haRad,
                vaRad: twoPtB.vaRad,
              },
            ],
          }
        : undefined;
    const twoPtParams = {
      pointName: ptName,
      code: resolvedCode,
      boundaryMarker: resolvedBoundaryMarker,
      twoFace: false,
      decrementName,
      dimension,
      pattern: '単回',
      obsMode: 'SD' as const,
      offsetDetail: twoPtDetail,
      preComputedCoord: twoPtResult,
      preComputedLabel: '2点オフセット' as const,
    };

    if (obsResultDisplay === 'show') {
      const inv = calcAzimuthAndDist(
        station.stationX,
        station.stationY,
        station.stationZ,
        twoPtResult.x,
        twoPtResult.y,
        twoPtResult.z
      );
      const sf = scaleFactor > 0 ? scaleFactor : 1;
      const effHiInv = station.hiUnset ? 0 : station.hi;
      const effHtInv = htUnset ? 0 : ht;
      const vdInv = twoPtResult.z + effHtInv - (station.stationZ + effHiInv);
      const hdInv = inv.hd;
      const groundHdInv = hdInv / sf;
      const sdInv = Math.hypot(groundHdInv, vdInv);
      const haInv = normalizeRad(inv.azimuthRad - station.backsightZeroOffsetRad);
      const vaInv = normalizeRad(Math.atan2(groundHdInv, vdInv));
      setObsResultModal({
        pointName: ptName,
        haRad: haInv,
        vaRad: vaInv,
        sd: sdInv,
        hd: hdInv,
        mode: 'confirm',
        measureParams: twoPtParams,
      });
      return;
    }

    let stored: RawObservation | undefined;
    try {
      stored = await onMeasureAndStore(twoPtParams);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '記録処理でエラーが発生しました';
      setLastNotice(`測距エラー: ${msg}`);
      window.setTimeout(() => setLastNotice(null), 3500);
      return;
    }
    if (!stored) {
      const latestTel = getLatestTelemetry?.() ?? telemetryRef.current;
      const errText = latestTel.lastMeasureError || latestTel.lastWarning || '記録できませんでした';
      setLastNotice(
        errText.includes('停止') || errText.includes('中止')
          ? errText
          : `測距エラー: ${errText}`
      );
      window.setTimeout(() => setLastNotice(null), 3500);
      return;
    }
    recordUndoEntry(stored);
    afterMeasureStored?.(stored, {
      dimension: twoPtParams.dimension,
      code: twoPtParams.code,
      offsetOut: 0,
      offsetRight: 0,
      offsetZ: 0,
    });
    resetBoundaryMarkerAfterMeasure();
    finishSpecialObservation();
    if (obsResultDisplay === 'auto1s' && stored) {
      clearAutoCloseTimer();
      setObsResultModal({
        pointName: stored.targetName,
        haRad: stored.haRad,
        vaRad: stored.vaRad,
        sd: stored.sd,
        hd: stored.hd,
        twoFaceCheck: stored.twoFaceCheck,
        mode: 'auto1s',
      });
      autoCloseTimerRef.current = window.setTimeout(() => {
        setObsResultModal(null);
        autoCloseTimerRef.current = null;
      }, 1000);
    }
    setLastNotice(
      dupRes.wasDuplicate
        ? `重複回避: ${rawPtName}→${ptName} を2点オフセットで記録`
        : `${ptName} を2点オフセットで記録しました`
    );
    window.setTimeout(() => setLastNotice(null), 2400);
  };

  const handleThreePtRecordDirect = async () => {
    clearAutoCloseTimer();
    if (!threePtResult) {
      setLastNotice('P1・P2・P3を観測してください (直線距離5mm以上)');
      window.setTimeout(() => setLastNotice(null), 2600);
      return;
    }
    const rawPtName =
      nextPointName.trim() || `P${String(recentPoints.length + 1).padStart(3, '0')}`;
    const dupRes = avoidDuplicatePointName
      ? resolveUniquePointName(rawPtName, namingPoints, decrementName ? -1 : 1, obsListForDupCheck)
      : {name: rawPtName, wasDuplicate: false};
    const ptName = dupRes.name;
    const coord = {x: threePtResult.x, y: threePtResult.y, z: threePtResult.z};
    const threePtDetail: OffsetDetail | undefined =
      threePtA && threePtB && threePtC
        ? {
            method: 'three_pt_offset',
            originMode: threePtOriginMode,
            heightMode: threePtHeightMode,
            distM: threePtLongDist,
            sideM: threePtLatDist,
            spanHdM: threePtResult.spanHd,
            spanSdM: threePtResult.spanSd,
            slopeDeg: threePtResult.slopeDeg,
            maxResidualMm: threePtResult.maxResidualMm,
            rmseResidualMm: threePtResult.rmseResidualMm,
            sources: [
              {
                label: 'P1',
                x: threePtA.x,
                y: threePtA.y,
                z: threePtA.z,
                sd: threePtA.sd,
                haRad: threePtA.haRad,
                vaRad: threePtA.vaRad,
                residualMm: threePtResult.residualsMm[0],
              },
              {
                label: 'P2',
                x: threePtB.x,
                y: threePtB.y,
                z: threePtB.z,
                sd: threePtB.sd,
                haRad: threePtB.haRad,
                vaRad: threePtB.vaRad,
                residualMm: threePtResult.residualsMm[1],
              },
              {
                label: 'P3',
                x: threePtC.x,
                y: threePtC.y,
                z: threePtC.z,
                sd: threePtC.sd,
                haRad: threePtC.haRad,
                vaRad: threePtC.vaRad,
                residualMm: threePtResult.residualsMm[2],
              },
            ],
          }
        : undefined;
    const threePtParams = {
      pointName: ptName,
      code: resolvedCode,
      boundaryMarker: resolvedBoundaryMarker,
      twoFace: false,
      decrementName,
      dimension,
      pattern: '単回',
      obsMode: 'SD' as const,
      offsetDetail: threePtDetail,
      preComputedCoord: coord,
      preComputedLabel: '3点オフセット' as const,
    };

    if (obsResultDisplay === 'show') {
      const inv = calcAzimuthAndDist(
        station.stationX,
        station.stationY,
        station.stationZ,
        coord.x,
        coord.y,
        coord.z
      );
      const sf = scaleFactor > 0 ? scaleFactor : 1;
      const effHiInv = station.hiUnset ? 0 : station.hi;
      const effHtInv = htUnset ? 0 : ht;
      const vdInv = coord.z + effHtInv - (station.stationZ + effHiInv);
      const hdInv = inv.hd;
      const groundHdInv = hdInv / sf;
      const sdInv = Math.hypot(groundHdInv, vdInv);
      const haInv = normalizeRad(inv.azimuthRad - station.backsightZeroOffsetRad);
      const vaInv = normalizeRad(Math.atan2(groundHdInv, vdInv));
      setObsResultModal({
        pointName: ptName,
        haRad: haInv,
        vaRad: vaInv,
        sd: sdInv,
        hd: hdInv,
        mode: 'confirm',
        measureParams: threePtParams,
      });
      return;
    }

    let stored: RawObservation | undefined;
    try {
      stored = await onMeasureAndStore(threePtParams);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '記録処理でエラーが発生しました';
      setLastNotice(`測距エラー: ${msg}`);
      window.setTimeout(() => setLastNotice(null), 3500);
      return;
    }
    if (!stored) {
      const latestTel = getLatestTelemetry?.() ?? telemetryRef.current;
      const errText = latestTel.lastMeasureError || latestTel.lastWarning || '記録できませんでした';
      setLastNotice(
        errText.includes('停止') || errText.includes('中止')
          ? errText
          : `測距エラー: ${errText}`
      );
      window.setTimeout(() => setLastNotice(null), 3500);
      return;
    }
    recordUndoEntry(stored);
    afterMeasureStored?.(stored, {
      dimension: threePtParams.dimension,
      code: threePtParams.code,
      offsetOut: 0,
      offsetRight: 0,
      offsetZ: 0,
    });
    resetBoundaryMarkerAfterMeasure();
    finishSpecialObservation();
    if (obsResultDisplay === 'auto1s' && stored) {
      clearAutoCloseTimer();
      setObsResultModal({
        pointName: stored.targetName,
        haRad: stored.haRad,
        vaRad: stored.vaRad,
        sd: stored.sd,
        hd: stored.hd,
        twoFaceCheck: stored.twoFaceCheck,
        mode: 'auto1s',
      });
      autoCloseTimerRef.current = window.setTimeout(() => {
        setObsResultModal(null);
        autoCloseTimerRef.current = null;
      }, 1000);
    }
    setLastNotice(
      dupRes.wasDuplicate
        ? `重複回避: ${rawPtName}→${ptName} を3点オフセットで記録 (最大残差 ${threePtResult.maxResidualMm.toFixed(1)}mm)`
        : `${ptName} を3点オフセットで記録 (最大残差 ${threePtResult.maxResidualMm.toFixed(1)}mm)`
    );
    window.setTimeout(() => setLastNotice(null), 2800);
  };

  const handleMeasureOnly = async (shouldAbort?: () => boolean) => {
    clearAutoCloseTimer();
    const preview = await onPreviewMeasure({
      pointName: 'TEMP',
      code: resolvedCode,
      twoFace,
      dimension,
      obsMode: 'SD',
    });
    if (shouldAbort?.()) {
      return;
    }
    const previewErr = preview.meas1.lastMeasureError || preview.meas2?.lastMeasureError;
    if (previewErr) {
      setLastNotice(
        previewErr.includes('中止') || previewErr.includes('停止')
          ? previewErr
          : `測距エラー: ${previewErr}`
      );
      window.setTimeout(() => setLastNotice(null), 3500);
      return;
    }
    const effectivePpm =
      preview.meas2 !== undefined
        ? (preview.meas1.ppm + preview.meas2.ppm) / 2
        : preview.meas1.ppm;
    const calc = calcPointFromPolar({
      stationX: station.stationX,
      stationY: station.stationY,
      stationZ: station.stationZ,
      hi: station.hiUnset ? 0 : station.hi,
      ht: htUnset ? 0 : ht,
      haRad: preview.haRad,
      vaRad: preview.vaRad,
      sd: preview.sd,
      zeroOffsetRad: station.backsightZeroOffsetRad,
      scaleFactor,
      prismConstMm: selectedPrism.constantMm,
      ppm: effectivePpm,
      face: preview.meas2 ? 1 : preview.meas1.face,
      curvatureRefraction,
    });
    setMeasureOnlyResult({
      haRad: preview.haRad,
      vaRad: preview.vaRad,
      sd: preview.sd,
      hd: preview.hd,
      vd: calc.vd,
      x: calc.x,
      y: calc.y,
      z: calc.z,
      face: preview.meas1.face,
      edmMode: preview.meas1.edmMode,
      twoFaceCheck: preview.twoFaceCheck,
      measuredAt: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
    });
    setLastNotice('測定完了（記録なし）');
    window.setTimeout(() => setLastNotice(null), 2200);
  };

  const handleMeasureClick = async () => {
    clearAutoCloseTimer();
    if (!hideSpecialObservation && showSpecialDrawer && specialTab === 'measure_only') {
      await handleMeasureOnly();
      return;
    }
    if (
      !hideSpecialObservation &&
      specialTab === 'two_pt_offset' &&
      (showSpecialDrawer || twoPtA || twoPtB)
    ) {
      if (!twoPtA) {
        await handleCaptureTwoPtPoint(1);
      } else if (!twoPtB) {
        await handleCaptureTwoPtPoint(2);
      } else {
        await handleTwoPtRecordDirect();
      }
      return;
    }
    if (
      !hideSpecialObservation &&
      specialTab === 'three_pt_offset' &&
      (showSpecialDrawer || threePtA || threePtB || threePtC)
    ) {
      if (!threePtA) {
        await handleCaptureThreePtPoint(1);
      } else if (!threePtB) {
        await handleCaptureThreePtPoint(2);
      } else if (!threePtC) {
        await handleCaptureThreePtPoint(3);
      } else {
        await handleThreePtRecordDirect();
      }
      return;
    }
    if (
      !hideSpecialObservation &&
      specialTab === 'split' &&
      (showSpecialDrawer || splitDir !== null || splitDist !== null)
    ) {
      if (!splitDir) {
        handleCaptureSplitDirection();
        return;
      }
      if (!splitDist) {
        await handleCaptureSplitDistance();
        return;
      }
    }
    const isSplitReady =
      !hideSpecialObservation &&
      specialTab === 'split' &&
      splitDir !== null &&
      splitDist !== null;

    if (obsResultDisplay === 'none') {
      await executeMeasureAndOpenAutoModal(false);
      return;
    }

    if (obsResultDisplay === 'auto1s') {
      await executeMeasureAndOpenAutoModal(true);
      return;
    }

    const params = buildCurrentMeasureParams();
    let preview: PreviewMeasureResult;
    if (isSplitReady && params.preMeasured) {
      const m1 = params.preMeasured.meas1;
      const c1 = calcPointFromPolar({
        stationX: station.stationX,
        stationY: station.stationY,
        stationZ: station.stationZ,
        hi: station.hiUnset ? 0 : station.hi,
        ht: htUnset ? 0 : ht,
        haRad: m1.haRad,
        vaRad: m1.vaRad,
        sd: m1.sd,
        zeroOffsetRad: station.backsightZeroOffsetRad,
        scaleFactor,
        prismConstMm: selectedPrism.constantMm,
        ppm: m1.ppm,
        face: m1.face,
        curvatureRefraction,
      });
      preview = {
        pointName: params.pointName,
        haRad: m1.haRad,
        vaRad: m1.vaRad,
        sd: m1.sd,
        hd: c1.hd,
        meas1: m1,
      };
    } else {
      preview = await onPreviewMeasure(params);
    }

    const previewErr = preview.meas1.lastMeasureError || preview.meas2?.lastMeasureError;
    if (previewErr) {
      setLastNotice(previewErr.includes('中止') ? previewErr : `測距エラー: ${previewErr}`);
      window.setTimeout(() => setLastNotice(null), 3500);
      return;
    }

    if (obsResultDisplay === 'on_exceed' && (!preview.twoFaceCheck || !preview.twoFaceCheck.exceeded)) {
      const stored = await onMeasureAndStore({
        ...params,
        preMeasured: {meas1: preview.meas1, meas2: preview.meas2},
      });
      if (!stored) return;
      recordUndoEntry(stored);
      afterMeasureStored?.(stored, {
        dimension: params.dimension,
        code: params.code,
        offsetOut: params.offsetOut,
        offsetRight: params.offsetRight,
        offsetZ: params.offsetZ,
      });
      resetBoundaryMarkerAfterMeasure();
      const recordedSpecialOnExceed =
        showSpecialDrawer ||
        hasAnySpecialActive ||
        isSplitReady ||
        Boolean(params.offsetDetail) ||
        Math.abs(params.offsetOut ?? 0) > 1e-4 ||
        Math.abs(params.offsetRight ?? 0) > 1e-4 ||
        Math.abs(params.offsetZ ?? 0) > 1e-4;
      if (recordedSpecialOnExceed) {
        finishSpecialObservation();
      } else if (isSplitReady) {
        setSplitDir(null);
        setSplitDist(null);
      }
      setLastNotice(
        params.duplicateSkippedFrom
          ? `重複回避: ${params.duplicateSkippedFrom}→${params.pointName} で記録しました`
          : `${params.pointName} を記録しました`
      );
      window.setTimeout(() => setLastNotice(null), 2200);
      return;
    }

    setObsResultModal({
      pointName: preview.pointName,
      haRad: preview.haRad,
      vaRad: preview.vaRad,
      sd: preview.sd,
      hd: preview.hd,
      twoFaceCheck: preview.twoFaceCheck,
      mode: 'confirm',
      preview,
      measureParams: params,
    });
  };

  const handleConfirmObsResult = async () => {
    if (!obsResultModal?.measureParams) return;
    const {measureParams, preview} = obsResultModal;
    setObsResultModal(null);
    const stored = await onMeasureAndStore(
      measureParams.preComputedCoord
        ? measureParams
        : preview
        ? {
            ...measureParams,
            preMeasured: {
              meas1: preview.meas1,
              meas2: preview.meas2,
            },
          }
        : measureParams
    );
    if (!stored) {
      const latestTel = getLatestTelemetry?.() ?? telemetryRef.current;
      const errText = latestTel.lastMeasureError || latestTel.lastWarning || '記録できませんでした';
      setLastNotice(
        errText.includes('停止') || errText.includes('中止')
          ? errText
          : `測距エラー: ${errText}`
      );
      window.setTimeout(() => setLastNotice(null), 3500);
      return;
    }
    recordUndoEntry(stored);
    afterMeasureStored?.(stored, {
      dimension: measureParams.dimension,
      code: measureParams.code,
      offsetOut: measureParams.offsetOut ?? 0,
      offsetRight: measureParams.offsetRight ?? 0,
      offsetZ: measureParams.offsetZ ?? 0,
    });
    resetBoundaryMarkerAfterMeasure();
    const recordedSpecialConfirm =
      showSpecialDrawer ||
      hasAnySpecialActive ||
      Boolean(measureParams.offsetDetail) ||
      Boolean(measureParams.preComputedCoord) ||
      Math.abs(measureParams.offsetOut ?? 0) > 1e-4 ||
      Math.abs(measureParams.offsetRight ?? 0) > 1e-4 ||
      Math.abs(measureParams.offsetZ ?? 0) > 1e-4;
    if (recordedSpecialConfirm) {
      finishSpecialObservation();
    } else {
      if (specialTab === 'split' && (splitDir || splitDist)) {
        setSplitDir(null);
        setSplitDist(null);
      }
      if (measureParams.preComputedCoord) {
        if (measureParams.preComputedLabel === '3点オフセット') {
          setThreePtA(null);
          setThreePtB(null);
          setThreePtC(null);
        } else {
          setTwoPtA(null);
          setTwoPtB(null);
        }
      }
    }
    const verifyResidual = stored
      ? formatVerifyResidualFromCoord(
          stored.targetName,
          stored.x,
          stored.y,
          stored.z,
          measureParams.dimension
        )
      : null;
    setLastNotice(
      verifyResidual
        ? `${measureParams.pointName} を記録 (${verifyResidual})`
        : measureParams.obsMode === 'HV'
        ? `${measureParams.pointName} の角度を記録しました`
        : measureParams.preComputedCoord
        ? `${measureParams.pointName} を${measureParams.preComputedLabel ?? '2点オフセット'}で記録しました`
        : `${measureParams.pointName} を記録しました`
    );
    window.setTimeout(() => setLastNotice(null), verifyResidual ? 3600 : 2200);
  };

  const handleRemeasure = async () => {
    setObsResultModal(null);
    await handleMeasureClick();
  };

  const handleCaptureSplitDirection = () => {
    setSplitDir({
      haRad: telemetry.haRad,
      vaRad: telemetry.vaRad,
      face: telemetry.face,
    });
    setLastNotice('角度(方向)を保持しました');
    window.setTimeout(() => setLastNotice(null), 1800);
  };

  const handleCaptureSplitDistance = async () => {
    const res = await onPreviewMeasure({
      pointName: nextPointName,
      code: resolvedCode,
      twoFace: false,
      dimension,
      obsMode: 'SD',
    });
    if (res.meas1.lastMeasureError) {
      setLastNotice(
        res.meas1.lastMeasureError.includes('中止')
          ? res.meas1.lastMeasureError
          : `測距エラー: ${res.meas1.lastMeasureError}`
      );
      window.setTimeout(() => setLastNotice(null), 3500);
      return;
    }
    setSplitDist({
      sd: res.meas1.sd,
      ppm: res.meas1.ppm,
      edmMode: res.meas1.edmMode,
    });
    setLastNotice(`距離 (${fmtDist(res.meas1.sd)}m) を保持しました`);
    window.setTimeout(() => setLastNotice(null), 1800);
  };

  const handleCaptureTwoPtPoint = async (slot: 1 | 2) => {
    const res = await onPreviewMeasure({
      pointName: slot === 1 ? 'OFF_P1' : 'OFF_P2',
      code: resolvedCode,
      twoFace: false,
      dimension,
      obsMode: 'SD',
    });
    const m = res.meas1;
    if (m.lastMeasureError) {
      setLastNotice(`測距エラー: ${m.lastMeasureError}`);
      window.setTimeout(() => setLastNotice(null), 3500);
      return;
    }
    const c = calcPointFromPolar({
      stationX: station.stationX,
      stationY: station.stationY,
      stationZ: station.stationZ,
      hi: station.hiUnset ? 0 : station.hi,
      ht: htUnset ? 0 : ht,
      haRad: m.haRad,
      vaRad: m.vaRad,
      sd: m.sd,
      zeroOffsetRad: station.backsightZeroOffsetRad,
      scaleFactor,
      prismConstMm: selectedPrism.constantMm,
      ppm: m.ppm,
      face: m.face,
      curvatureRefraction,
    });
    const calc = getActiveCalc();
    const pt = {
      x: calc.coordMode === 'round' ? applyRule(c.x, calc.coord, calc) : Number(c.x.toFixed(4)),
      y: calc.coordMode === 'round' ? applyRule(c.y, calc.coord, calc) : Number(c.y.toFixed(4)),
      z:
        calc.coordMode === 'round'
          ? applyRule(c.z, calc.height, calc)
          : Number(c.z.toFixed(4)),
      sd: m.sd,
      haRad: m.haRad,
      vaRad: m.vaRad,
    };
    if (slot === 1) {
      setTwoPtA(pt);
    } else {
      setTwoPtB(pt);
    }
    setLastNotice(
      `第${slot}点(P${slot})を取得しました (SD ${fmtDist(m.sd)}m)`
    );
    window.setTimeout(() => setLastNotice(null), 2000);
  };

  const handleCaptureThreePtPoint = async (slot: 1 | 2 | 3) => {
    const res = await onPreviewMeasure({
      pointName: `OFF3_P${slot}`,
      code: resolvedCode,
      twoFace: false,
      dimension,
      obsMode: 'SD',
    });
    const m = res.meas1;
    if (m.lastMeasureError) {
      setLastNotice(`測距エラー: ${m.lastMeasureError}`);
      window.setTimeout(() => setLastNotice(null), 3500);
      return;
    }
    const c = calcPointFromPolar({
      stationX: station.stationX,
      stationY: station.stationY,
      stationZ: station.stationZ,
      hi: station.hiUnset ? 0 : station.hi,
      ht: htUnset ? 0 : ht,
      haRad: m.haRad,
      vaRad: m.vaRad,
      sd: m.sd,
      zeroOffsetRad: station.backsightZeroOffsetRad,
      scaleFactor,
      prismConstMm: selectedPrism.constantMm,
      ppm: m.ppm,
      face: m.face,
      curvatureRefraction,
    });
    const calc = getActiveCalc();
    const pt: OffsetSamplePoint = {
      x: calc.coordMode === 'round' ? applyRule(c.x, calc.coord, calc) : Number(c.x.toFixed(4)),
      y: calc.coordMode === 'round' ? applyRule(c.y, calc.coord, calc) : Number(c.y.toFixed(4)),
      z:
        calc.coordMode === 'round'
          ? applyRule(c.z, calc.height, calc)
          : Number(c.z.toFixed(4)),
      sd: m.sd,
      haRad: m.haRad,
      vaRad: m.vaRad,
    };
    if (slot === 1) {
      setThreePtA(pt);
    } else if (slot === 2) {
      setThreePtB(pt);
    } else {
      setThreePtC(pt);
    }
    setLastNotice(`3点オフセット P${slot} を取得 (SD ${fmtDist(m.sd)}m)`);
    window.setTimeout(() => setLastNotice(null), 2000);
  };

  const lastObs = observations[0];
  const tiltAlert =
    Boolean(telemetry.tiltOutOfRange) ||
    (showElectronicLevel &&
      Math.hypot(telemetry.tiltXSec, telemetry.tiltYSec) > Math.max(1, tiltToleranceSec));

  const triggerMapMode = (
    mode: 'pan' | 'turn_ts' | 'move_prism' | 'link_photo'
  ) => {
    setViewMode('plot');
    setMapModeReq((prev) => ({mode, seq: (prev?.seq ?? 0) + 1}));
  };

  return (
    <div className="flex-1 min-h-0 h-full flex flex-col justify-between bg-[#F6F5F0] text-slate-900">
      {/* Sub-Header Bar: Compact Prefix / Number / Code (Pattern-A Yellow & White) + Unified [≡] Menu */}
      <div className="bg-[#FEFCE8] border-b border-[#EAB308] px-1.5 sm:px-2 py-1 flex items-center justify-between gap-1 shrink-0">
        <div className="flex items-center gap-1 min-w-0 flex-1 overflow-hidden">
          {onBackToMenu && (
            <button
              type="button"
              onClick={onBackToMenu}
              aria-label="メニューへ戻る"
              title="縦横断メニューへ戻る"
              className="h-8 sm:h-9 px-1.5 rounded-lg bg-white hover:bg-[#FEF9C3] border border-amber-400 text-slate-900 flex items-center justify-center gap-0.5 text-[11px] font-extrabold shrink-0 shadow-2xs"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">種別</span>
            </button>
          )}
          {/* Prefix Selector (no dropdown arrow) */}
          <select
            aria-label="点名接頭語"
            value={displayPrefix}
            onChange={(e) => handlePrefixSelect(e.target.value)}
            className="appearance-none h-8 sm:h-9 min-w-[32px] sm:min-w-[38px] px-1 sm:px-1.5 rounded-lg bg-white hover:bg-[#FEF9C3] border border-amber-400 font-mono text-xs sm:text-sm font-extrabold text-slate-950 text-center shrink-0 cursor-pointer shadow-2xs"
          >
            {prefixChoices.map((p) => (
              <option key={p || '__none__'} value={p}>
                {p === '' ? '(無)' : p}
              </option>
            ))}
          </select>

          {/* Compact Point Number Stepper (Tap Digits to Edit Directly) */}
          <div
            className={`flex items-center rounded-lg border bg-white overflow-hidden shrink-0 shadow-2xs ${
              isCurrentNameDuplicate ? 'border-red-500' : 'border-amber-400'
            }`}
          >
            <button
              type="button"
              onClick={() => stepNextPointName(-1)}
              aria-label="番号を1減らす"
              className="w-7 sm:w-8 h-8 sm:h-9 bg-[#FEF9C3] hover:bg-[#FEF08A] border-r border-amber-300 flex items-center justify-center text-slate-900"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setNameDraft(nextPointName);
                setShowNameModal(true);
              }}
              aria-label="点名を入力"
              title={
                isCurrentNameDuplicate
                  ? `点名「${nextPointName}」は既に登録されています (タップで変更)`
                  : 'クリックして点名・番号を入力'
              }
              className={`min-w-[36px] sm:min-w-[46px] h-8 sm:h-9 px-1 sm:px-2 font-mono text-xs sm:text-sm font-extrabold text-center flex items-center justify-center gap-0.5 ${
                isCurrentNameDuplicate
                  ? 'bg-red-50 text-red-700 hover:bg-red-100'
                  : 'bg-white text-[#92400E] hover:bg-[#FEF9C3]/60'
              }`}
            >
              <span>
                {displayNumStr
                  ? `${displayNumStr}${hasTrailingHash ? '#' : ''}`
                  : nextPointName}
              </span>
              {isCurrentNameDuplicate && (
                <span className="px-1 py-0.5 rounded bg-red-600 text-white text-[8.5px] font-sans font-extrabold leading-none">
                  重複
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => stepNextPointName(1)}
              aria-label="番号を1増やす"
              className="w-7 sm:w-8 h-8 sm:h-9 bg-[#FEF9C3] hover:bg-[#FEF08A] border-l border-amber-300 flex items-center justify-center text-slate-900"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Inline Feature Code Selector + Prefix Link Button */}
          <div className="flex items-center gap-1 min-w-0 flex-1 max-w-[116px] sm:max-w-[136px]">
            <select
              aria-label="点コード"
              value={code}
              onChange={(e) => handleCodeSelect(e.target.value)}
              className="appearance-none h-8 sm:h-9 px-1.5 sm:px-2 rounded-lg bg-white hover:bg-[#FEF9C3] border border-amber-400 text-[11.5px] sm:text-xs font-extrabold text-[#92400E] text-center min-w-[46px] flex-1 truncate cursor-pointer shadow-2xs"
            >
              {codeChoices.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowCodeLinkModal(true)}
              aria-label="点コード・接頭語リンク設定"
              title={
                !linkCodePrefixEnabled
                  ? '接頭語リンク: OFF (リンクしない)'
                  : linkedPrefixForCode !== undefined
                  ? `リンク中: ${code} → ${linkedPrefixForCode === '' ? '(無)' : linkedPrefixForCode}`
                  : `${code}: リンクしない (タップで設定)`
              }
              className={`h-8 w-8 sm:h-9 sm:w-9 rounded-lg border flex items-center justify-center shrink-0 transition-colors shadow-2xs ${
                !linkCodePrefixEnabled
                  ? 'bg-slate-100 border-slate-300 text-slate-400 hover:bg-slate-200'
                  : linkedPrefixForCode !== undefined
                  ? 'bg-[#FEF9C3] border-[#CA8A04] text-[#92400E] hover:bg-[#FEF08A]'
                  : 'bg-white border-amber-400 text-slate-500 hover:bg-[#FEF9C3]'
              }`}
            >
              {linkCodePrefixEnabled ? (
                <Link2 className="w-3.5 h-3.5" />
              ) : (
                <Unlink2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Inline Boundary Marker Selector (left of [≡] menu button) */}
        <div className="relative shrink-0 min-w-0 max-w-[90px] sm:max-w-[164px]">
          <button
            type="button"
            onClick={() => {
              setShowHeaderMenu(false);
              setShowBoundaryMenu((v) => !v);
            }}
            aria-label="境界標の種類"
            aria-expanded={showBoundaryMenu}
            title={resolvedBoundaryMarker ? `境界標: ${resolvedBoundaryMarker}` : '境界標の種類'}
            className={`h-8 sm:h-9 px-1.5 sm:px-2 rounded-lg border flex items-center justify-center gap-0.5 sm:gap-1 max-w-full cursor-pointer shadow-2xs transition-colors ${
              showBoundaryMenu
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                : boundaryMarker
                ? 'bg-[#FEF9C3] border-[#CA8A04] text-[#92400E]'
                : 'bg-white hover:bg-[#FEF9C3] border-amber-400 text-slate-700'
            }`}
          >
            <span className={`text-center ${boundaryMarkerTextClass}`}>
              {boundaryMarkerLabel}
            </span>
            <ChevronDown className="w-2.5 h-2.5 sm:w-3 sm:h-3 opacity-70 shrink-0" />
          </button>

          {showBoundaryMenu && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setShowBoundaryMenu(false)}
              />
              <div className="absolute right-0 top-9 sm:top-10 z-40 min-w-[176px] max-w-[240px] max-h-[60vh] overflow-y-auto rounded-xl bg-white border-2 border-[#EAB308] shadow-2xl p-1 text-xs text-slate-900">
                <button
                  type="button"
                  onClick={() => {
                    setBoundaryMarker('');
                    setCustomBoundaryMarker('');
                    setShowBoundaryMenu(false);
                  }}
                  className={`w-full px-2.5 py-2 rounded-lg text-left font-bold flex items-center justify-between gap-2 whitespace-nowrap ${
                    !boundaryMarker
                      ? 'bg-[#FEF9C3] text-[#92400E]'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <span>未指定</span>
                  {!boundaryMarker && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
                {activeBoundaryMarkerPresets.map((m) => {
                  const isActive = boundaryMarker === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setBoundaryMarker(m);
                        if (m !== 'その他') setCustomBoundaryMarker('');
                        setShowBoundaryMenu(false);
                      }}
                      className={`w-full px-2.5 py-2 rounded-lg text-left font-bold leading-snug flex items-center justify-between gap-2 ${
                        isActive
                          ? 'bg-[#FEF9C3] text-[#92400E]'
                          : 'text-slate-800 hover:bg-amber-50'
                      }`}
                    >
                      <span className="min-w-0 break-words">{m}</span>
                      {isActive && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                })}
                {boundaryMarker &&
                  boundaryMarker !== 'その他' &&
                  !activeBoundaryMarkerPresets.includes(boundaryMarker) && (
                    <button
                      type="button"
                      onClick={() => setShowBoundaryMenu(false)}
                      className="w-full px-2.5 py-2 rounded-lg text-left font-bold leading-snug flex items-center justify-between gap-2 bg-[#FEF9C3] text-[#92400E]"
                    >
                      <span className="min-w-0 break-words">{boundaryMarker}</span>
                      <Check className="w-3.5 h-3.5 shrink-0" />
                    </button>
                  )}
              </div>
            </>
          )}
        </div>

        {/* Moved [≡] Unified CAD & Observation Menu Button */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => {
              setShowBoundaryMenu(false);
              setShowHeaderMenu((v) => !v);
            }}
            aria-label="メニュー"
            aria-expanded={showHeaderMenu}
            className={`w-9 h-8 sm:w-10 sm:h-9 rounded-xl border-2 flex items-center justify-center transition-colors shadow-xs ${
              showHeaderMenu
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                : 'bg-white hover:bg-[#FEF9C3] border-[#EAB308] text-slate-900'
            }`}
          >
            {showHeaderMenu ? <X className="w-4 h-4" /> : <IconViewMenu className="w-5 h-5" />}
          </button>

          {showHeaderMenu && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setShowHeaderMenu(false)}
              />
              <div className="absolute right-0 top-9 sm:top-10 z-40 w-[264px] rounded-2xl bg-white border-2 border-[#EAB308] shadow-2xl p-2.5 space-y-2.5 text-xs text-slate-900">
                {/* Observation Quick Actions: リンク / TS旋回 */}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={!onOpenCameraForPoint && !onOpenCamera}
                    onClick={() => {
                      setShowHeaderMenu(false);
                      if (onOpenCameraForPoint) {
                        triggerMapMode(mapInteractionMode === 'link_photo' ? 'pan' : 'link_photo');
                      } else {
                        onOpenCamera?.();
                      }
                    }}
                    className={`min-h-[54px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
                      mapInteractionMode === 'link_photo'
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'bg-slate-50 border-slate-200 hover:bg-emerald-50 text-slate-800'
                    }`}
                  >
                    <IconCadPhotoLink className="w-6 h-6" />
                    <span>写真リンク</span>
                  </button>

                  <button
                    type="button"
                    disabled={!onTurnToPoint}
                    onClick={() => {
                      setShowHeaderMenu(false);
                      triggerMapMode(mapInteractionMode === 'turn_ts' ? 'pan' : 'turn_ts');
                    }}
                    className={`min-h-[54px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
                      mapInteractionMode === 'turn_ts'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                        : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                    }`}
                  >
                    <IconCadTsSlew className="w-6 h-6" />
                    <span>TS旋回</span>
                  </button>
                </div>

                {/* Auto-tracking quick release when active */}
                {telemetry.edmMode !== 'DR' &&
                  (telemetry.prismLocked || telemetry.trackingMode !== 'MANUAL') &&
                  onReleaseTracking && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderMenu(false);
                        void onReleaseTracking();
                      }}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-2xs"
                    >
                      <span>自動追尾を解除（手動視準）</span>
                    </button>
                  )}

                {/* Single Station Action: 器械設置 (未設置時) / 器械点移動 (設置後) */}
                <div className="pt-1.5 border-t border-slate-200 space-y-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      if (isStationReady) {
                        onMoveStation();
                      } else {
                        onOpenStationSetup();
                      }
                    }}
                    className={`w-full min-h-[44px] px-3 rounded-xl font-extrabold text-xs flex items-center justify-center gap-1.5 border transition-colors ${
                      isStationReady
                        ? 'bg-amber-50 hover:bg-amber-100 border-[#CA8A04] text-[#92400E]'
                        : 'bg-[#FACC15] hover:bg-[#EAB308] border-[#CA8A04] text-slate-950'
                    }`}
                  >
                    {isStationReady ? (
                      <>
                        <IconMoveStationIllust className="w-5 h-5 shrink-0" />
                        <span>器械点移動</span>
                      </>
                    ) : (
                      <>
                        <IconStationSetupIllust className="w-5 h-5 shrink-0" />
                        <span>器械設置</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      setShowStationObsModal(true);
                    }}
                    className="w-full min-h-[40px] px-3 rounded-xl font-extrabold text-xs flex items-center justify-between gap-1.5 border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-950 transition-colors"
                  >
                    <span className="flex items-center gap-1.5">
                      <Compass className="w-4 h-4 text-sky-700 shrink-0" />
                      <span>器械点別 観測データ</span>
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-white border border-sky-200 font-mono text-[10.5px] font-extrabold">
                      {observations.length}件
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      setShowConditionModal(true);
                    }}
                    className="w-full min-h-[42px] px-2 rounded-xl border-2 border-amber-200 bg-white hover:bg-[#FEF9C3] text-slate-900 font-extrabold text-[11px] flex items-center justify-center gap-1.5"
                  >
                    <IconSettingsPresets className="w-5 h-5 shrink-0" />
                    <span>条件</span>
                  </button>
                </div>

                {(onOpenOverlapPicker || onOpenHeightSettings || onBackToMenu) && (
                  <div className="pt-1.5 border-t border-slate-200 space-y-1.5">
                    {onOpenOverlapPicker && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          setViewMode('plot');
                          onOpenOverlapPicker();
                        }}
                        className="w-full min-h-[40px] px-3 rounded-xl bg-amber-50 hover:bg-amber-100 border border-[#CA8A04] text-[#92400E] font-extrabold text-xs flex items-center justify-center gap-1.5"
                      >
                        <ArrowRightLeft className="w-4 h-4 shrink-0" />
                        <span>高さ揃え（ダブり点結合）</span>
                      </button>
                    )}
                    {onOpenHeightSettings && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onOpenHeightSettings();
                        }}
                        className={`w-full min-h-[40px] px-3 rounded-xl border font-extrabold text-xs flex items-center justify-between gap-1.5 ${
                          kbmActive
                            ? 'bg-emerald-50 hover:bg-emerald-100 border-emerald-400 text-emerald-950'
                            : 'bg-slate-50 hover:bg-emerald-50 border-slate-300 text-slate-800'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <Ruler className="w-4 h-4 text-emerald-700 shrink-0" />
                          <span>高さ設定 (KBM・HT)</span>
                        </span>
                        {heightSettingLabel && (
                          <span className="font-mono text-[10px] font-extrabold text-emerald-700 truncate">
                            {heightSettingLabel}
                          </span>
                        )}
                      </button>
                    )}
                    {onBackToMenu && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onBackToMenu();
                        }}
                        className="w-full min-h-[36px] px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold text-xs flex items-center justify-center gap-1.5"
                      >
                        <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                        <span>縦横断メニューへ戻る</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Background Map & Plot Label Visibility */}
                <div className="pt-1.5 border-t border-slate-200 space-y-1.5">
                  {onChangeBackgroundMap && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-600 shrink-0">
                        背景地図
                      </span>
                      <select
                        aria-label="背景地図を選択"
                        value={backgroundMap}
                        onChange={(e) =>
                          onChangeBackgroundMap(e.target.value as BackgroundMapType)
                        }
                        className="flex-1 min-w-0 h-9 px-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800"
                      >
                        {BACKGROUND_MAP_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowPointLabels((v) => !v)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 flex items-center justify-between"
                  >
                    <span>プロット点名</span>
                    <span className="flex items-center gap-1 text-[#92400E]">
                      {showPointLabels ? (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          <span>表示</span>
                        </>
                      ) : (
                        <>
                          <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                          <span className="text-slate-500">非表示</span>
                        </>
                      )}
                    </span>
                  </button>
                  {onOpenPointVisibility && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderMenu(false);
                        onOpenPointVisibility();
                      }}
                      className={`w-full h-9 px-2.5 rounded-lg border text-xs font-bold flex items-center justify-between ${
                        hiddenPointCount > 0
                          ? 'bg-amber-50 border-[#CA8A04] text-[#92400E]'
                          : 'bg-slate-50 border-slate-300 text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      <span>表示する座標点を選択</span>
                      <span className="font-mono text-[11px] font-extrabold">
                        {points.length}/{totalPointCount ?? points.length}点
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Pattern-A Two-Tab Switcher (CAD平面 | 数値詳細) & Station Bar / Live Telemetry Box */}
      <div className="bg-[#F6F5F0] border-b border-amber-200 px-1.5 sm:px-2 py-1 flex items-center justify-between gap-1.5 min-w-0 w-full overflow-hidden shrink-0">
        <div className="flex items-center gap-0.5 p-0.5 rounded-xl bg-white border border-amber-300 shrink-0 shadow-2xs">
          <button
            type="button"
            onClick={() => setViewMode('plot')}
            className={`min-h-[28px] px-1.5 sm:px-2 rounded-lg border text-[11px] sm:text-[11.5px] font-extrabold flex items-center gap-0.5 sm:gap-1 whitespace-nowrap transition-colors ${
              viewMode === 'plot'
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 shadow-2xs'
                : 'border-transparent text-slate-700 hover:bg-[#FEF9C3]/60'
            }`}
          >
            <IconMapTool className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span>平面図</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('numeric')}
            className={`min-h-[28px] px-1.5 sm:px-2 rounded-lg border text-[11px] sm:text-[11.5px] font-extrabold flex items-center gap-0.5 sm:gap-1 whitespace-nowrap transition-colors ${
              viewMode === 'numeric'
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 shadow-2xs'
                : 'border-transparent text-slate-700 hover:bg-[#FEF9C3]/60'
            }`}
          >
            <IconNumericReadout className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span>数値詳細</span>
          </button>
        </div>

        {viewModeRightSlot !== undefined ? (
          viewModeRightSlot
        ) : (
          /* Live H/V/D Compact Ticker */
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white border border-amber-200 font-mono text-[10.5px] sm:text-[11px] tabular-nums truncate shadow-2xs">
            <span className="text-slate-600 truncate">
              H <strong className="text-slate-950">{formatDMS(normalizeRad(telemetry.haRad))}</strong>
            </span>
            <span className="hidden sm:inline text-slate-600 shrink-0">
              V <strong className="text-slate-950">{formatDMS(normalizeRad(telemetry.vaRad))}</strong>
            </span>
            <span className="text-[#92400E] font-extrabold shrink-0">
              {obsMode === 'HV'
                ? '角度'
                : `${obsMode === 'HD' ? 'HD' : 'SD'} ${fmtDist(obsMode === 'HD' ? previewCoord.hd : telemetry.sd)}m`}
            </span>
          </div>
        )}
      </div>

      {topSubBarSlot}

      {code === '任意' && activeFeatureCodes.includes('任意') && (
        <div className="bg-emerald-50 border-b border-emerald-300 px-2 py-1 flex items-center gap-2 text-xs shrink-0">
          <span className="font-extrabold text-emerald-900 shrink-0 whitespace-nowrap">
            任意種別名
          </span>
          <input
            type="text"
            placeholder="例: 擁壁天端、石積天"
            value={customCodeText}
            onChange={(e) => setCustomCodeText(e.target.value)}
            className="flex-1 min-w-0 h-7 px-2 rounded-lg bg-white border border-emerald-400 text-xs font-bold text-slate-900"
          />
        </div>
      )}

      {boundaryMarker === 'その他' && (
        <div className="bg-[#FAF9F5] border-b border-amber-200 px-2 py-1 flex items-center gap-1.5 text-[11px] shrink-0">
          <span className="font-extrabold text-slate-700 shrink-0 whitespace-nowrap">
            境界標 (その他)
          </span>
          <input
            type="text"
            placeholder="例: アルミ鋲、角杭"
            value={customBoundaryMarker}
            onChange={(e) => setCustomBoundaryMarker(e.target.value)}
            className="flex-1 min-w-[96px] h-7 px-2 rounded-lg bg-white border border-[#CA8A04] text-[11px] font-bold text-slate-900"
          />
          <button
            type="button"
            onClick={() => {
              setBoundaryMarker('');
              setCustomBoundaryMarker('');
            }}
            aria-label="境界標の選択を解除"
            className="h-6 px-1.5 rounded-md bg-white border border-slate-300 text-slate-500 hover:text-slate-800 text-[10px] font-bold flex items-center gap-0.5 shrink-0"
          >
            <X className="w-3 h-3" />
            <span>解除</span>
          </button>
        </div>
      )}

      {!isStationReady && (
        <div className="bg-amber-100 border-b-2 border-amber-400 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-950 shrink-0">
          <div className="flex items-center gap-1.5 font-extrabold min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="truncate">
              {!station.isOriented
                ? `器械点が設定されていません (${station.stationName || '未設定'})。観測前に器械設置を行ってください`
                : `器械点が未確定です (${station.stationName})。観測前に器械設置を行ってください`}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenStationSetup}
            className="min-h-[30px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold shrink-0 whitespace-nowrap"
          >
            器械設置へ
          </button>
        </div>
      )}

      {isVerifyBacksightActive && (
        <div className="bg-emerald-50 border-b-2 border-emerald-400 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-1.5 text-xs text-emerald-950 shrink-0">
          <div className="flex items-center gap-1.5 font-extrabold min-w-0">
            <Compass className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="truncate">
              確認用後視観測: 後視点「{verifyBacksight!.backsightName}」→ 点名{' '}
              <span className="font-mono text-emerald-900">{verifyTargetName}</span>
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {nextPointName.trim() !== verifyTargetName && (
              <button
                type="button"
                onClick={() => {
                  const trimmed = nextPointName.trim();
                  if (trimmed && !trimmed.endsWith('#')) {
                    preHashPointNameRef.current = trimmed;
                  }
                  onChangeNextPointName(verifyTargetName);
                }}
                className="min-h-[28px] px-2 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold whitespace-nowrap"
              >
                点名セット
              </button>
            )}
            {onSkipVerifyBacksight && (
              <button
                type="button"
                onClick={onSkipVerifyBacksight}
                className="min-h-[28px] px-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[11px] font-bold whitespace-nowrap"
              >
                スキップ
              </button>
            )}
          </div>
        </div>
      )}

      {/* Body */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
      {viewMode === 'plot' ? (
        !hideSpecialObservation && showSpecialDrawer && specialMapCollapsed ? (
          <div className="shrink-0 bg-white border-b border-amber-200 px-2.5 py-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-slate-100 border border-slate-200 text-slate-600 shrink-0">
                <MapIcon className="w-3.5 h-3.5" />
              </span>
              <span className="text-[11.5px] font-extrabold text-slate-800 whitespace-nowrap">
                平面図
              </span>
              <span className="text-[10.5px] font-semibold text-slate-500 truncate">
                最小化中
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSpecialMapCollapsed(false);
                setSpecialDrawerSize('normal');
              }}
              aria-label="平面図を展開表示"
              className="min-h-[34px] px-2.5 rounded-lg bg-[#FEFCE8] hover:bg-[#FEF9C3] border border-amber-300 text-[11px] font-extrabold text-[#92400E] flex items-center gap-1 shrink-0 whitespace-nowrap"
            >
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              <span>展開</span>
            </button>
          </div>
        ) : (
        <div className="relative flex-1 min-h-0 flex flex-col bg-white">
          {!hideSpecialObservation && showSpecialDrawer && (
            <div className="shrink-0 bg-white border-b border-amber-200 px-2.5 py-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <MapIcon className="w-3.5 h-3.5 text-[#92400E] shrink-0" />
                <span className="text-[11px] font-extrabold text-slate-900 whitespace-nowrap">
                  平面図
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSpecialMapCollapsed(true);
                  setSpecialDrawerSize('normal');
                }}
                aria-label="平面図を最小化して特殊観測を広く表示"
                className="min-h-[32px] px-2.5 rounded-lg bg-white hover:bg-amber-50 border border-amber-300 text-[11px] font-extrabold text-[#92400E] flex items-center gap-1 shrink-0 whitespace-nowrap"
              >
                <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                <span>最小化</span>
              </button>
            </div>
          )}
          <div className="relative flex-1 min-h-0 flex flex-col bg-white">
            <SurveyPlanMap
              points={mapPointsOverride ?? points}
              lines={mapLinesOverride ?? lines}
              memos={memos}
              observations={observations}
              photos={photos}
              station={station}
              telemetry={telemetry}
              simPrism={simPrism}
              stakeoutTargetId={null}
              isSimulator={isSimulator}
              zone={zone}
              backgroundMap={backgroundMap}
              onChangeBackgroundMap={onChangeBackgroundMap}
              mapOverlay={mapOverlay}
              hideTopToolbar={true}
              hideMapHeaderBar={true}
              hideFloatingCadButton={true}
              hidePointPopup={hidePointPopupOnMap}
              pickedPointBadges={pickedPointBadges}
              pointColorOverrides={pointColorOverrides}
              showLineDrawTool={false}
              cadPalette={false}
              externalModeReq={mapModeReq}
              onInteractionModeChange={setMapInteractionMode}
              showPointLabels={showPointLabels}
              onTogglePointLabels={() => setShowPointLabels((v) => !v)}
              showElevation={showElevation}
              pointLabelMode={mapPointLabelMode}
              structures={structures}
              lastObservedName={observations[0]?.targetName}
              onOpenCamera={onOpenCamera}
              onOpenCameraForPoint={onOpenCameraForPoint}
              onUnlinkPointPhotos={onUnlinkPointPhotos}
              onPickPointOnMap={
                onPickPointOnMapOverride
                  ? (pt) => {
                      if (onPickPointOnMapOverride(pt)) return;
                      const currentTrimmed = nextPointName.trim();
                      if (currentTrimmed && !currentTrimmed.endsWith('#')) {
                        preHashPointNameRef.current = currentTrimmed;
                      }
                      const hashed = formatKnownPointNameWithHash(pt.name);
                      setNameDraft(hashed);
                      onChangeNextPointName(hashed);
                      setLastNotice(`既知点「${pt.name}」を選択 → 点名 ${hashed}`);
                      window.setTimeout(() => setLastNotice(null), 2200);
                    }
                  : undefined
              }
              onPickLocationOnMap={onPickLocationOnMap}
              onSelectPoint={(pt) => {
                onSelectPointNotify?.(pt);
                if (onPickPointOnMapOverride?.(pt)) return;
                const currentTrimmed = nextPointName.trim();
                if (currentTrimmed && !currentTrimmed.endsWith('#')) {
                  preHashPointNameRef.current = currentTrimmed;
                }
                const hashed = formatKnownPointNameWithHash(pt.name);
                setNameDraft(hashed);
                onChangeNextPointName(hashed);
                setLastNotice(`既知点「${pt.name}」を選択 → 点名 ${hashed}`);
                window.setTimeout(() => setLastNotice(null), 2200);
              }}
              onTurnToPoint={onTurnToPoint}
              onMoveStation={onMoveStation}
              onMoveSimPrism={onMoveSimPrism}
              className="flex-1 min-h-0 h-full border-0 rounded-none"
            />
            {mapOverlaySlot}
          </div>
        </div>
        )
      ) : compactNumericLayout ? (
        /* Compact No-Scroll Numeric Detail View (e.g. Radial Cross-Section) */
        <div className="flex-1 min-h-0 overflow-hidden px-2 py-1.5 flex flex-col gap-1.5 bg-[#F6F5F0]">
          <div className="rounded-xl bg-white border border-amber-200 px-2 py-1 flex items-center justify-between gap-1.5 text-[11px] shadow-2xs shrink-0 min-w-0 w-full">
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setTwoFace((v) => !v)}
                className={`h-7 px-2 rounded-lg border font-extrabold text-[11px] ${
                  twoFace
                    ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                    : 'bg-white border-amber-200 hover:bg-[#FEF9C3]/50 text-slate-800'
                }`}
              >
                {twoFace ? '対回' : '単回'}
              </button>
              {(observations.length > 0 || recentPoints.length > 0) && (
                <button
                  type="button"
                  onClick={() => setShowStationObsModal(true)}
                  className="h-7 px-2 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-300 text-sky-900 text-[10.5px] font-extrabold flex items-center gap-1 whitespace-nowrap"
                >
                  <Compass className="w-3.5 h-3.5 shrink-0" />
                  <span>器械点別</span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={onOpenElectronicLevel}
              className={`font-mono h-7 px-1.5 sm:px-2 rounded-lg border text-[10px] sm:text-[10.5px] min-w-0 truncate transition-colors ${
                tiltAlert
                  ? 'bg-red-50 border-red-300 text-red-700 font-extrabold hover:bg-red-100'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-amber-50 hover:border-amber-300'
              }`}
              title="電子気泡管・チルト状態を開く"
            >
              {showElectronicLevel
                ? `チルト ${formatTiltDMS(telemetry.tiltXSec)}/${formatTiltDMS(telemetry.tiltYSec)} · F${telemetry.face}`
                : `${tiltAlert ? '⚠要整準' : 'チルトOK'} · F${telemetry.face}`}
            </button>
          </div>

          {/* Compact High-Contrast H/V/D & Coord Readout */}
          <div className="rounded-xl bg-white border-2 border-[#EAB308] overflow-hidden font-mono tabular-nums shadow-2xs shrink-0 w-full min-w-0">
            <div className="grid grid-cols-2 divide-x divide-amber-100 border-b border-amber-100 min-w-0">
              <div className="px-1.5 sm:px-2.5 py-1 flex items-baseline justify-between gap-1 min-w-0">
                <span className="font-sans text-[10px] sm:text-[10.5px] font-bold text-slate-500 shrink-0">HA</span>
                <span className="text-[13px] sm:text-lg font-extrabold text-slate-950 truncate whitespace-nowrap">
                  {formatDMS(normalizeRad(telemetry.haRad))}
                </span>
              </div>
              <div className="px-1.5 sm:px-2.5 py-1 flex items-baseline justify-between gap-1 min-w-0">
                <span className="font-sans text-[10px] sm:text-[10.5px] font-bold text-slate-500 shrink-0">VA</span>
                <span className="text-[13px] sm:text-lg font-extrabold text-slate-950 truncate whitespace-nowrap">
                  {formatDMS(normalizeRad(telemetry.vaRad))}
                </span>
              </div>
            </div>
            <div className="px-2 sm:px-2.5 py-1 flex items-baseline justify-between gap-2 border-b border-amber-100 bg-[#FEFCE8]/60 min-w-0">
              <span className="font-sans text-[10.5px] sm:text-[11px] font-bold text-slate-600 shrink-0 whitespace-nowrap">
                {obsMode === 'SD' ? '斜距離 (SD)' : obsMode === 'HD' ? '水平距離 (HD)' : '角度のみ'}
              </span>
              <span className="text-lg sm:text-xl font-extrabold text-[#92400E] whitespace-nowrap truncate">
                {obsMode === 'SD'
                  ? `${fmtDist(telemetry.sd)} m`
                  : obsMode === 'HD'
                  ? `${fmtDist(previewCoord.hd)} m`
                  : 'HV'}
              </span>
            </div>
            <div className="px-2 sm:px-2.5 py-1 text-[10.5px] sm:text-[11px] text-slate-700 font-bold truncate flex items-center justify-between gap-2 min-w-0">
              <span className="min-w-0 truncate">
                X {fmtCoord(previewCoord.x)} · Y {fmtCoord(previewCoord.y)}
                {showElevation && (
                  <>
                    {' '}· Z <strong className="text-emerald-700">{fmtHeight(previewZ)}</strong>
                  </>
                )}
              </span>
              <span className="font-sans text-[10px] font-extrabold text-[#92400E] shrink-0">
                F{telemetry.face}
              </span>
            </div>
          </div>

          {lastObs?.twoFaceCheck && (
            <div
              className={`px-2.5 py-1 rounded-xl text-[10.5px] font-mono font-bold border shrink-0 truncate ${
                lastObs.twoFaceCheck.exceeded
                  ? 'bg-red-50 border-red-300 text-red-700'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-700'
              }`}
            >
              正反({lastObs.targetName}): H {lastObs.twoFaceCheck.dHzSec}″ / V{' '}
              {lastObs.twoFaceCheck.dVaSec}″ / 差 {lastObs.twoFaceCheck.dHdMm}mm (
              {lastObs.twoFaceCheck.exceeded ? `⚠ 許容${twoFaceToleranceSec}″超過` : '✓ OK'})
            </div>
          )}

          {numericExtraSlot}
          {numericBottomListSlot}
        </div>
      ) : (
        /* Scrollable Numeric Detail View (Pattern-A Warm Field Paper & Yellow Cards) */
        <div className="flex-1 min-w-0 w-full overflow-y-auto overflow-x-hidden px-2 py-2.5 sm:p-3 md:px-6 md:py-3 space-y-2.5 bg-[#F6F5F0]">
          {/* 2-column Pattern Strip (always 3D) */}
          <div className="grid grid-cols-2 gap-1 sm:gap-1.5 text-[11px] sm:text-xs font-extrabold min-w-0 w-full">
            <div className="min-w-0 min-h-[38px] rounded-xl bg-[#FEF9C3] border-2 border-[#EAB308] text-slate-950 flex items-center justify-center px-1 text-center overflow-hidden">
              <span className="truncate">{modeTitle}</span>
            </div>
            <button
              type="button"
              onClick={() => setTwoFace((v) => !v)}
              className={`min-w-0 min-h-[38px] px-1 rounded-xl border-2 truncate ${
                twoFace
                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                  : 'bg-white border-amber-200 hover:bg-[#FEF9C3]/50 text-slate-900'
              }`}
            >
              {twoFace ? '対回' : '単回'}
            </button>
          </div>

          {!topSubBarSlot && (onOpenOverlapPicker || onOpenHeightSettings) && (
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              {onOpenOverlapPicker && (
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('plot');
                    onOpenOverlapPicker();
                  }}
                  className="min-h-[38px] px-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-[#CA8A04] text-[#92400E] font-extrabold flex items-center justify-center gap-1.5 shadow-2xs"
                >
                  <ArrowRightLeft className="w-4 h-4 shrink-0" />
                  <span>高さ揃え</span>
                </button>
              )}
              {onOpenHeightSettings && (
                <button
                  type="button"
                  onClick={onOpenHeightSettings}
                  className={`min-h-[38px] px-2.5 rounded-xl border font-extrabold flex items-center justify-center gap-1.5 shadow-2xs truncate ${
                    kbmActive
                      ? 'bg-emerald-50 hover:bg-emerald-100 border-emerald-400 text-emerald-900'
                      : 'bg-white hover:bg-emerald-50 border-slate-300 text-slate-800'
                  }`}
                >
                  <Ruler className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="truncate">
                    {heightSettingLabel ? `高さ: ${heightSettingLabel}` : '高さ設定 (KBM)'}
                  </span>
                </button>
              )}
            </div>
          )}

          {numericExtraSlot}

          {/* Large H/V/D Readout Box */}
          <div className="rounded-2xl bg-white border-2 border-[#EAB308] overflow-hidden font-mono tabular-nums shadow-xs min-w-0 w-full">
            <div className="bg-[#FEF9C3] border-b border-amber-200 px-2.5 sm:px-3 py-1.5 flex items-center justify-between gap-2 font-sans text-[11px] font-extrabold text-[#92400E]">
              <span className="flex items-center gap-1.5 min-w-0 truncate">
                <IconNumericReadout className="w-4 h-4 shrink-0" />
                <span className="truncate">リアルタイム測角・測距値</span>
              </span>
              <span className="shrink-0">F{telemetry.face}</span>
            </div>
            <div className="p-2.5 sm:p-3 space-y-1.5 min-w-0">
              <div className="flex items-baseline justify-between gap-2 border-b border-amber-100 pb-1 min-w-0">
                <span className="font-sans text-[11px] sm:text-xs font-bold text-slate-500 shrink-0 whitespace-nowrap">水平角 (HA)</span>
                <span className="text-lg sm:text-2xl font-extrabold text-slate-950 whitespace-nowrap truncate">
                  {formatDMS(normalizeRad(telemetry.haRad))}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2 border-b border-amber-100 pb-1 min-w-0">
                <span className="font-sans text-[11px] sm:text-xs font-bold text-slate-500 shrink-0 whitespace-nowrap">鉛直角 (VA)</span>
                <span className="text-lg sm:text-2xl font-extrabold text-slate-950 whitespace-nowrap truncate">
                  {formatDMS(normalizeRad(telemetry.vaRad))}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2 border-b border-amber-100 pb-1 min-w-0">
                <span className="font-sans text-[11px] sm:text-xs font-bold text-slate-500 shrink-0 whitespace-nowrap">
                  {obsMode === 'SD' ? '斜距離 (SD)' : obsMode === 'HD' ? '水平距離 (HD)' : '角度のみ'}
                </span>
                <span className="text-lg sm:text-2xl font-extrabold text-[#92400E] whitespace-nowrap truncate">
                  {obsMode === 'SD'
                    ? `${fmtDist(telemetry.sd)} m`
                    : obsMode === 'HD'
                    ? `${fmtDist(previewCoord.hd)} m`
                    : 'HV'}
                </span>
              </div>
              <div className="text-[10.5px] sm:text-[11px] text-slate-600 font-bold truncate pt-0.5">
                計算: X {fmtCoord(previewCoord.x)} · Y {fmtCoord(previewCoord.y)}
                {showElevation && <> · Z {fmtHeight(previewZ)}</>}
              </div>
            </div>
          </div>

          {lastObs?.twoFaceCheck && (
            <div
              className={`px-3 py-2 rounded-2xl text-xs font-mono font-bold border-2 ${
                lastObs.twoFaceCheck.exceeded
                  ? 'bg-red-50 border-red-300 text-red-700'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-700'
              }`}
            >
              正反較差({lastObs.targetName}): H {lastObs.twoFaceCheck.dHzSec}″ / V{' '}
              {lastObs.twoFaceCheck.dVaSec}″ / 距離差 {lastObs.twoFaceCheck.dHdMm}mm (
              {lastObs.twoFaceCheck.exceeded ? `⚠ 許容${twoFaceToleranceSec}″超過` : '✓ 許容内'})
            </div>
          )}

          {/* Per-Station Observation List in 数値詳細 */}
          {(() => {
            const stGroups = buildStationGroups({
              station,
              stationHistory,
              observations,
              points,
            });
            const currentGrp = stGroups.find((g) => g.isCurrent);
            const currentObs = currentGrp ? currentGrp.observations : [];
            const specialObs = observations.filter((o) => Boolean(o.offsetDetail));
            const effectiveScope: 'current' | 'all' | 'special' =
              numericObsScope === 'special' && specialObs.length > 0
                ? 'special'
                : numericObsScope === 'special'
                ? 'current'
                : numericObsScope;
            const shownObs =
              effectiveScope === 'special'
                ? specialObs
                : effectiveScope === 'current'
                ? currentObs
                : observations;
            if (observations.length === 0 && recentPoints.length === 0) return null;
            return (
              <div className="rounded-2xl bg-white border-2 border-amber-200 overflow-hidden shadow-xs">
                <div className="px-3 py-2 bg-[#FEFCE8] border-b border-amber-200 flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setNumericObsScope('current')}
                      className={`min-h-[28px] px-2 rounded-lg text-[10.5px] font-extrabold border ${
                        effectiveScope === 'current'
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-white border-amber-200 text-slate-700'
                      }`}
                    >
                      現在({station.stationName || '器械点'}) {currentObs.length}件
                    </button>
                    <button
                      type="button"
                      onClick={() => setNumericObsScope('all')}
                      className={`min-h-[28px] px-2 rounded-lg text-[10.5px] font-extrabold border ${
                        effectiveScope === 'all'
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-white border-amber-200 text-slate-700'
                      }`}
                    >
                      全器械点 {observations.length}件
                    </button>
                    {specialObs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setNumericObsScope('special')}
                        className={`min-h-[28px] px-2 rounded-lg text-[10.5px] font-extrabold border ${
                          effectiveScope === 'special'
                            ? 'bg-amber-500 border-amber-700 text-slate-950'
                            : 'bg-amber-50 border-amber-300 text-[#92400E]'
                        }`}
                      >
                        特殊観測 {specialObs.length}件
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowStationObsModal(true)}
                    className="min-h-[28px] px-2 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-300 text-sky-900 text-[10.5px] font-extrabold flex items-center gap-1"
                  >
                    <Compass className="w-3.5 h-3.5 shrink-0" />
                    <span>器械点別一覧</span>
                  </button>
                </div>

                {shownObs.length > 0 ? (
                  <div className="divide-y divide-amber-100">
                    {(effectiveScope === 'special' ? shownObs : shownObs.slice(0, 6)).map((o) => {
                      const matchedPt = o.pointId ? points.find((p) => p.id === o.pointId) : undefined;
                      return (
                        <div key={o.id} className="px-3 py-2 flex items-start justify-between gap-2 text-xs">
                          <div className="min-w-0 flex-1">
                            <div className="font-mono font-extrabold text-slate-950 flex flex-wrap items-center gap-1.5">
                              <span>{o.targetName}</span>
                              {o.offsetDetail && effectiveScope === 'special' && (
                                <span className="px-1.5 py-0.5 rounded bg-[#FEF9C3] border border-[#CA8A04] text-[#92400E] text-[9.5px] font-sans font-extrabold">
                                  {getOffsetMethodLabel(o.offsetDetail.method)}
                                </span>
                              )}
                              <span className="font-sans text-[10.5px] font-semibold text-slate-500">
                                {o.code}
                              </span>
                              {o.boundaryMarker && (
                                <span className="px-1.5 py-0.2 rounded bg-amber-50 border border-amber-300 text-[#92400E] text-[9.5px] font-sans font-bold">
                                  {o.boundaryMarker}
                                </span>
                              )}
                              {o.stationName && (
                                <span className="px-1.5 py-0.2 rounded bg-sky-50 border border-sky-200 text-sky-900 text-[9.5px] font-bold">
                                  @{o.stationName}
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[10.5px] text-slate-500 truncate tabular-nums">
                              HD {fmtDist(o.hd)}m · X {fmtCoord(o.x)} · Y{' '}
                              {fmtCoord(o.y)}
                              {showElevation && <> · Z {fmtHeight(o.z)}</>}
                            </div>
                            {o.offsetDetail &&
                              (effectiveScope === 'special' ? (
                                <OffsetDetailBody
                                  detail={o.offsetDetail}
                                  showElevation={showElevation}
                                />
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setNumericObsScope('special')}
                                  className="mt-1 min-h-[26px] px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[10px] font-sans font-extrabold text-[#92400E] inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  <span>特殊観測 · {getOffsetMethodLabel(o.offsetDetail.method)} (元座標)</span>
                                </button>
                              ))}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {matchedPt && (
                              <button
                                type="button"
                                onClick={() => onMoveStationToPoint(matchedPt)}
                                className="min-h-[34px] px-2 rounded-xl bg-[#FEF9C3] hover:bg-[#FEF08A] border border-[#CA8A04] text-[10.5px] font-extrabold text-slate-950 flex items-center gap-1"
                              >
                                <IconMoveStationIllust className="w-4 h-4 shrink-0" />
                                <span>器械移動</span>
                              </button>
                            )}
                            {(matchedPt || onDeleteObservation) && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingConfirm({
                                    title: matchedPt
                                      ? `測点「${o.targetName}」を削除しますか？`
                                      : `観測データ「${o.targetName}」を削除しますか？`,
                                    description: matchedPt
                                      ? '座標点および紐づく観測データから削除されます。'
                                      : 'この観測レコードが観測簿から削除されます。',
                                    onConfirm: () => {
                                      if (matchedPt) {
                                        onDeletePoint(matchedPt.id);
                                      } else {
                                        onDeleteObservation?.(o.id);
                                      }
                                      setPendingConfirm(null);
                                    },
                                  })
                                }
                                aria-label={`${o.targetName}を削除`}
                                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="px-3 py-4 text-center text-xs text-slate-500">
                    {effectiveScope === 'special'
                      ? '特殊観測データはありません'
                      : effectiveScope === 'current'
                      ? `${station.stationName || 'この器械点'}での観測データはまだありません`
                      : '観測データはまだありません'}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Special Observation Drawer (測定のみ / オフセット / 2点オフセット / 3点オフセット / 距離方向個別 / ポール) */}
      {!hideSpecialObservation && showSpecialDrawer && (() => {
        const specialTabLabel =
          specialTab === 'measure_only'
            ? '測定のみ'
            : specialTab === 'offset'
            ? 'オフセット'
            : specialTab === 'two_pt_offset'
            ? '2点オフセット'
            : specialTab === 'three_pt_offset'
            ? '3点オフセット'
            : specialTab === 'split'
            ? '距離方向個別'
            : 'ポール';
        const specialStepSummary =
          specialTab === 'two_pt_offset'
            ? `P1${twoPtA ? '✓' : '·'} P2${twoPtB ? '✓' : '·'}${twoPtResult ? ' → 記録可' : ''}`
            : specialTab === 'three_pt_offset'
            ? `P1${threePtA ? '✓' : '·'} P2${threePtB ? '✓' : '·'} P3${threePtC ? '✓' : '·'}${
                threePtResult ? ` · 残差${threePtResult.maxResidualMm.toFixed(1)}mm` : ''
              }`
            : specialTab === 'split'
            ? `方向${splitDir ? '✓' : '·'} 距離${splitDist ? '✓' : '·'}${
                splitDir && splitDist ? ' → 記録可' : ''
              }`
            : specialTab === 'offset'
            ? `${{out: '奥', in: '手前', left: '左', right: '右'}[offsetDir]} ${fmtDist(Math.abs(parseDecimalInput(offsetDistStr)))}m`
            : specialTab === 'pole'
            ? `縦${poleVertOffset >= 0 ? '+' : ''}${fmtDist(poleVertOffset)} / 横${poleHorizOffset >= 0 ? '+' : ''}${fmtDist(poleHorizOffset)}m`
            : measureOnlyResult
            ? `HD ${fmtDist(measureOnlyResult.hd)}m`
            : '記録なし';
        const handleClearSpecial = clearSpecialValues;

        const isMapCollapsedInPlot = viewMode === 'plot' && specialMapCollapsed;
        const useSplitFlex = viewMode === 'plot' && !specialMapCollapsed;

        if (!isMapCollapsedInPlot && specialDrawerSize === 'min') {
          return (
            <div
              className={
                useSplitFlex
                  ? 'shrink-0 bg-[#FEFCE8]/95 border-t-2 border-[#EAB308] px-2 py-1.5 flex items-center justify-between gap-2 shadow-sm'
                  : 'absolute bottom-0 left-0 right-0 z-20 bg-[#FEFCE8]/95 backdrop-blur-sm border-t-2 border-[#EAB308] px-2 py-1.5 flex items-center justify-between gap-2 shadow-lg'
              }
            >
              <button
                type="button"
                onClick={() => setSpecialDrawerSize('normal')}
                className="flex-1 min-w-0 min-h-[34px] px-2 rounded-lg bg-white/90 hover:bg-amber-50 border border-amber-300 flex items-center gap-1.5 text-left"
              >
                <ChevronUp className="w-4 h-4 text-[#92400E] shrink-0" />
                <span className="text-[11px] font-extrabold text-slate-950 whitespace-nowrap shrink-0">
                  {specialTabLabel}
                </span>
                <span className="text-[10.5px] font-mono font-bold text-[#92400E] truncate tabular-nums">
                  {specialStepSummary}
                </span>
              </button>
              <button
                type="button"
                onClick={handleClearSpecial}
                className="min-h-[34px] px-2.5 rounded-lg bg-white hover:bg-red-50 border border-amber-300 text-[10.5px] font-extrabold text-[#92400E] shrink-0 whitespace-nowrap"
              >
                クリア
              </button>
              <button
                type="button"
                onClick={() => setSpecialDrawerSize('normal')}
                aria-label="特殊観測パネルを展開"
                className="min-h-[34px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-[10.5px] font-extrabold text-slate-950 shrink-0 whitespace-nowrap flex items-center gap-1"
              >
                <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                <span>展開</span>
              </button>
            </div>
          );
        }

        const heightClass = isMapCollapsedInPlot
          ? 'flex-1 min-h-0'
          : useSplitFlex
          ? specialDrawerSize === 'large'
            ? 'shrink-0 max-h-[62%]'
            : 'shrink-0 max-h-[46%]'
          : specialDrawerSize === 'large'
          ? 'max-h-[68vh] sm:max-h-[72vh]'
          : 'max-h-[39vh] sm:max-h-[48vh]';

        const specialModeOptions: Array<{
          id: 'measure_only' | 'offset' | 'two_pt_offset' | 'three_pt_offset' | 'split' | 'pole';
          label: string;
          desc: string;
          icon: React.ReactNode;
        }> = [
          {
            id: 'measure_only',
            label: '測定のみ',
            desc: '記録せずに測距値・座標のみ確認',
            icon: <IconMeasureCrosshair className="w-4 h-4 shrink-0" />,
          },
          {
            id: 'offset',
            label: 'オフセット',
            desc: '奥・手前・左・右に距離を補正',
            icon: <IconOffsetTool className="w-4 h-4 shrink-0" />,
          },
          {
            id: 'two_pt_offset',
            label: '2点オフセット',
            desc: 'P1→P2の延長・横オフセットで隠蔽点算出',
            icon: <IconTwoPtOffset className="w-4 h-4 shrink-0" />,
          },
          {
            id: 'three_pt_offset',
            label: '3点オフセット',
            desc: '3点の最小二乗直線で高精度に算出',
            icon: <IconThreePtOffset className="w-4 h-4 shrink-0" />,
          },
          {
            id: 'split',
            label: '距離方向個別',
            desc: '方向角と距離を別々に観測して合成',
            icon: <IconSplitObs className="w-4 h-4 shrink-0" />,
          },
          {
            id: 'pole',
            label: 'ポール',
            desc: '縦・横の偏心補正を加えて観測',
            icon: <IconPoleHeight className="w-4 h-4 shrink-0" />,
          },
        ];
        const activeModeOption =
          specialModeOptions.find((m) => m.id === specialTab) ?? specialModeOptions[1];

        return (
          <div
            className={
              isMapCollapsedInPlot
                ? `bg-[#FEFCE8] border-t-2 border-[#EAB308] px-2 py-1.5 space-y-1.5 text-xs ${heightClass} overflow-y-auto`
                : useSplitFlex
                ? `bg-[#FEFCE8] border-t-2 border-[#EAB308] px-2.5 py-2 space-y-2 text-xs ${heightClass} overflow-y-auto`
                : `absolute bottom-0 left-0 right-0 z-20 bg-[#FEFCE8]/98 border-t-2 border-[#EAB308] px-2.5 py-2 space-y-2 text-xs ${heightClass} overflow-y-auto shadow-xl`
            }
          >
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowSpecialModeList((v) => !v)}
                  aria-expanded={showSpecialModeList}
                  className={`flex-1 min-w-0 px-2 rounded-xl bg-white hover:bg-amber-50 border border-[#CA8A04] flex items-center justify-between gap-2 text-left ${
                    isMapCollapsedInPlot ? 'min-h-[34px]' : 'min-h-[38px]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-[#FACC15] border border-[#CA8A04] text-slate-950 shrink-0">
                      {activeModeOption.icon}
                    </span>
                    <div className="min-w-0 flex items-baseline gap-1.5">
                      <span className="text-[11.5px] font-extrabold text-slate-950 whitespace-nowrap leading-tight">
                        {activeModeOption.label}
                      </span>
                      <span className="text-[9.5px] font-mono font-bold text-[#92400E] truncate leading-tight tabular-nums">
                        {specialStepSummary}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0 text-[10px] font-extrabold text-[#92400E]">
                    <span>切替</span>
                    {showSpecialModeList ? (
                      <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                    )}
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  {!isMapCollapsedInPlot && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setSpecialDrawerSize((prev) => (prev === 'large' ? 'normal' : 'large'))
                        }
                        aria-label={specialDrawerSize === 'large' ? '標準サイズに戻す' : '図解を拡大表示'}
                        title={specialDrawerSize === 'large' ? '標準' : '拡大'}
                        className="min-h-[38px] min-w-[36px] px-1.5 rounded-xl bg-white hover:bg-amber-50 border border-amber-300 text-[#92400E] flex items-center justify-center"
                      >
                        {specialDrawerSize === 'large' ? (
                          <Minimize2 className="w-3.5 h-3.5" />
                        ) : (
                          <Maximize2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowSpecialModeList(false);
                          setSpecialDrawerSize('min');
                        }}
                        aria-label="特殊観測パネルを最小化して平面図を広く表示"
                        title="最小化"
                        className="min-h-[38px] px-2 rounded-xl bg-white hover:bg-amber-50 border border-amber-300 text-[11px] font-extrabold text-[#92400E] flex items-center gap-0.5 whitespace-nowrap"
                      >
                        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                        <span className="hidden sm:inline">最小化</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={handleClearSpecial}
                    className={`px-2 rounded-xl bg-white hover:bg-red-50 border border-amber-300 text-[10.5px] font-extrabold text-[#92400E] whitespace-nowrap ${
                      isMapCollapsedInPlot ? 'min-h-[34px]' : 'min-h-[38px]'
                    }`}
                  >
                    クリア
                  </button>
                </div>
              </div>

              {showSpecialModeList && (
                <div
                  role="listbox"
                  aria-label="特殊観測モード一覧"
                  className="rounded-xl bg-white border border-amber-300 divide-y divide-amber-100 shadow-sm overflow-hidden"
                >
                  {specialModeOptions.map((opt) => {
                    const isActive = specialTab === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        onClick={() => {
                          setSpecialTab(opt.id);
                          setShowSpecialModeList(false);
                        }}
                        className={`w-full px-2.5 py-1 flex items-center justify-between gap-2 text-left transition-colors ${
                          isMapCollapsedInPlot ? 'min-h-[36px]' : 'min-h-[42px]'
                        } ${
                          isActive
                            ? 'bg-[#FEF9C3] text-slate-950'
                            : 'bg-white text-slate-800 hover:bg-amber-50/70'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`inline-flex items-center justify-center w-6 h-6 rounded-md border shrink-0 ${
                              isActive
                                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                : 'bg-amber-50 border-amber-200 text-[#92400E]'
                            }`}
                          >
                            {opt.icon}
                          </span>
                          <div className="min-w-0">
                            <div className="text-[11px] font-extrabold text-slate-950 leading-tight">
                              {opt.label}
                            </div>
                            <div className="text-[9.5px] text-slate-600 truncate leading-tight">
                              {opt.desc}
                            </div>
                          </div>
                        </div>
                        {isActive && (
                          <Check className="w-4 h-4 text-[#92400E] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {specialTab === 'measure_only' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-[#92400E]">
                    記録せずに測定値・座標のみ確認します（点名・観測簿へ未保存）
                  </span>
                  {telemetry.isMeasuring ? (
                    <button
                      type="button"
                      onClick={() => onCancelMeasure?.()}
                      className="min-h-[38px] px-3 rounded-xl bg-red-600 hover:bg-red-700 active:bg-red-800 border-2 border-red-800 text-white font-extrabold text-xs whitespace-nowrap shrink-0 flex items-center gap-1.5"
                    >
                      <X className="w-4 h-4 shrink-0" />
                      <span>測距中止</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleMeasureOnly()}
                      className="min-h-[38px] px-3 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border-2 border-[#CA8A04] text-slate-950 font-extrabold text-xs whitespace-nowrap shrink-0 flex items-center gap-1.5"
                    >
                      <IconMeasureCrosshair className="w-4 h-4 shrink-0" />
                      <span>測定する（記録なし）</span>
                    </button>
                  )}
                </div>

                {measureOnlyResult ? (
                  <div className="rounded-xl bg-white border border-amber-300 p-2.5 space-y-1.5 font-mono tabular-nums">
                    <div className="flex items-center justify-between text-[10.5px] font-sans border-b border-amber-100 pb-1">
                      <span className="font-extrabold text-slate-700">
                        未記録測定結果 · {measureOnlyResult.measuredAt}
                      </span>
                      <span className="font-mono font-bold text-[#92400E]">
                        F{measureOnlyResult.face} ·{' '}
                        {measureOnlyResult.edmMode === 'DR' ? 'ノンプリ' : measureOnlyResult.edmMode}
                      </span>
                    </div>
                    <div className={`grid ${showElevation ? 'grid-cols-3' : 'grid-cols-2'} gap-1.5 text-center`}>
                      <div className="rounded-lg bg-amber-50/70 border border-amber-200 px-1.5 py-1">
                        <div className="font-sans text-[10px] font-bold text-slate-500">水平距離 HD</div>
                        <div className="text-xs font-extrabold text-[#92400E]">
                          {fmtDist(measureOnlyResult.hd)} m
                        </div>
                      </div>
                      <div className="rounded-lg bg-amber-50/70 border border-amber-200 px-1.5 py-1">
                        <div className="font-sans text-[10px] font-bold text-slate-500">斜距離 SD</div>
                        <div className="text-xs font-extrabold text-slate-950">
                          {fmtDist(measureOnlyResult.sd)} m
                        </div>
                      </div>
                      {showElevation && (
                        <div className="rounded-lg bg-amber-50/70 border border-amber-200 px-1.5 py-1">
                          <div className="font-sans text-[10px] font-bold text-slate-500">高低差 VD</div>
                          <div className="text-xs font-extrabold text-slate-950">
                            {measureOnlyResult.vd >= 0 ? '+' : ''}
                            {fmtHeight(measureOnlyResult.vd)} m
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 text-[11px] bg-slate-50 rounded-lg border border-slate-200 px-2.5 py-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-sans font-bold text-slate-500">HA</span>
                        <span className="font-extrabold text-slate-900">
                          {formatDMS(normalizeRad(measureOnlyResult.haRad))}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-sans font-bold text-slate-500">VA</span>
                        <span className="font-extrabold text-slate-900">
                          {formatDMS(normalizeRad(measureOnlyResult.vaRad))}
                        </span>
                      </div>
                    </div>
                    <div className="text-[11px] font-bold text-slate-800 bg-[#FEFCE8] rounded-lg border border-amber-200 px-2.5 py-1 flex flex-wrap items-center justify-between gap-2">
                      <span>X {fmtCoord(measureOnlyResult.x)}</span>
                      <span>Y {fmtCoord(measureOnlyResult.y)}</span>
                      {showElevation && <span>Z {fmtHeight(measureOnlyResult.z)}</span>}
                    </div>
                    {measureOnlyResult.twoFaceCheck && (
                      <div
                        className={`px-2 py-1 rounded text-[10.5px] font-bold border ${
                          measureOnlyResult.twoFaceCheck.exceeded
                            ? 'bg-red-50 border-red-300 text-red-700'
                            : 'bg-emerald-50 border-emerald-300 text-emerald-700'
                        }`}
                      >
                        正反較差: H {measureOnlyResult.twoFaceCheck.dHzSec}″ / V{' '}
                        {measureOnlyResult.twoFaceCheck.dVaSec}″ / {measureOnlyResult.twoFaceCheck.dHdMm}mm
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl bg-white border border-amber-200 px-3 py-2.5 text-[11px] text-slate-600 text-center">
                    「測定する（記録なし）」または下の「測定(記録無)」を押すと測距値と座標を表示します
                  </div>
                )}
              </div>
            ) : specialTab === 'offset' ? (
              <div className={isMapCollapsedInPlot ? 'space-y-1.5' : 'space-y-2'}>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      {id: 'out', label: '奥'},
                      {id: 'in', label: '手前'},
                      {id: 'left', label: '左'},
                      {id: 'right', label: '右'},
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => applyOffsetSelection(item.id, offsetDistStr)}
                      className={`${
                        isMapCollapsedInPlot ? 'min-h-[34px]' : 'min-h-[38px]'
                      } rounded-lg border font-bold text-xs flex items-center justify-center gap-1 ${
                        offsetDir === item.id
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-[11px] text-slate-600 font-bold shrink-0">
                    オフセット距離 (m)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={offsetDistStr}
                    onChange={(e) => applyOffsetSelection(offsetDir, e.target.value)}
                    className={`flex-1 ${
                      isMapCollapsedInPlot ? 'h-8' : 'h-9'
                    } px-2.5 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900 text-right tabular-nums`}
                  />
                </div>
                <SingleOffsetDiagram
                  dir={offsetDir}
                  distVal={parseDecimalInput(offsetDistStr)}
                  compact={isMapCollapsedInPlot}
                />
                <div className="rounded-lg bg-white border border-amber-300 px-2 py-1 flex items-center justify-between gap-2">
                  <div className="min-w-0 font-mono text-[10px] text-slate-700 truncate tabular-nums">
                    補正:{' '}
                    <strong className="text-[#92400E]">
                      {{out: '奥', in: '手前', left: '左', right: '右'}[offsetDir]}{' '}
                      {fmtDist(Math.abs(parseDecimalInput(offsetDistStr)))}m
                    </strong>
                    {obsMode === 'HV' && hasActiveOffset && (
                      <span className="ml-1 font-sans text-slate-500">(測距SD自動)</span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={telemetry.isMeasuring}
                    onClick={() => void handleMeasureClick()}
                    className="min-h-[32px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-40 border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] shrink-0 whitespace-nowrap"
                  >
                    観測・記録
                  </button>
                </div>
              </div>
            ) : specialTab === 'two_pt_offset' ? (
              <div className={isMapCollapsedInPlot ? 'space-y-1.5' : 'space-y-2'}>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={telemetry.isMeasuring}
                    onClick={() => handleCaptureTwoPtPoint(1)}
                    className={`${
                      isMapCollapsedInPlot ? 'min-h-[36px] px-2 py-0.5' : 'min-h-[44px] px-2.5 py-1'
                    } rounded-lg border font-bold text-left disabled:opacity-50 ${
                      twoPtA
                        ? 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950'
                        : 'bg-white border-slate-300 text-slate-800 hover:bg-amber-50'
                    }`}
                  >
                    <div className="text-[9.5px] text-[#92400E] font-extrabold leading-tight">
                      ① 第1点 (P1) {twoPtA ? '✓ 再観測可' : ''}
                    </div>
                    <div className="font-mono text-[10px] font-bold truncate tabular-nums leading-tight">
                      {twoPtA
                        ? `X ${fmtCoord(twoPtA.x)} · Y ${fmtCoord(twoPtA.y)}`
                        : '「1点目」またはここをタップ'}
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={telemetry.isMeasuring}
                    onClick={() => handleCaptureTwoPtPoint(2)}
                    className={`${
                      isMapCollapsedInPlot ? 'min-h-[36px] px-2 py-0.5' : 'min-h-[44px] px-2.5 py-1'
                    } rounded-lg border font-bold text-left disabled:opacity-50 ${
                      twoPtB
                        ? 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950'
                        : 'bg-white border-slate-300 text-slate-800 hover:bg-amber-50'
                    }`}
                  >
                    <div className="text-[9.5px] text-[#92400E] font-extrabold leading-tight">
                      ② 第2点 (P2) {twoPtB ? '✓ 再観測可' : ''}
                    </div>
                    <div className="font-mono text-[10px] font-bold truncate tabular-nums leading-tight">
                      {twoPtB
                        ? `X ${fmtCoord(twoPtB.x)} · Y ${fmtCoord(twoPtB.y)}`
                        : '「2点目」またはここをタップ'}
                    </div>
                  </button>
                </div>

                {(twoPtA || twoPtB) && (
                  <div className="rounded-lg bg-white border border-amber-200 px-2 py-1 space-y-0.5 font-mono text-[9.5px] leading-tight tabular-nums">
                    {(
                      [
                        {label: 'P1', pt: twoPtA},
                        {label: 'P2', pt: twoPtB},
                      ] as const
                    )
                      .filter((item) => item.pt !== null)
                      .map(({label, pt}) => (
                        <div
                          key={label}
                          className="flex items-center justify-between gap-1.5 text-slate-800 truncate"
                        >
                          <span className="font-sans font-extrabold text-[#92400E] shrink-0">
                            {label}
                          </span>
                          <span className="font-semibold text-slate-950 truncate">
                            X {fmtCoord(pt!.x)} Y {fmtCoord(pt!.y)}
                            {showElevation ? ` Z ${fmtHeight(pt!.z)}` : ''}
                          </span>
                          <span className="text-slate-500 shrink-0">SD {fmtDist(pt!.sd)}</span>
                        </div>
                      ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  <div className="flex gap-1 bg-slate-200 p-0.5 rounded-lg border border-slate-300">
                    <button
                      type="button"
                      onClick={() => setTwoPtOriginMode('from_p2')}
                      className={`flex-1 ${
                        isMapCollapsedInPlot ? 'py-1' : 'py-1.5'
                      } rounded text-[10px] font-bold whitespace-nowrap ${
                        twoPtOriginMode === 'from_p2'
                          ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                          : 'text-slate-600'
                      }`}
                    >
                      P2から延長
                    </button>
                    <button
                      type="button"
                      onClick={() => setTwoPtOriginMode('from_p1')}
                      className={`flex-1 ${
                        isMapCollapsedInPlot ? 'py-1' : 'py-1.5'
                      } rounded text-[10px] font-bold whitespace-nowrap ${
                        twoPtOriginMode === 'from_p1'
                          ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                          : 'text-slate-600'
                      }`}
                    >
                      P1から距離
                    </button>
                  </div>
                  <div className="flex gap-1 bg-slate-200 p-0.5 rounded-lg border border-slate-300">
                    <button
                      type="button"
                      onClick={() => setTwoPtHeightMode('3d_line')}
                      className={`flex-1 ${
                        isMapCollapsedInPlot ? 'py-1' : 'py-1.5'
                      } rounded text-[10px] font-bold whitespace-nowrap ${
                        twoPtHeightMode === '3d_line'
                          ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                          : 'text-slate-600'
                      }`}
                    >
                      3D直線
                    </button>
                    <button
                      type="button"
                      onClick={() => setTwoPtHeightMode('p2_z')}
                      className={`flex-1 ${
                        isMapCollapsedInPlot ? 'py-1' : 'py-1.5'
                      } rounded text-[10px] font-bold whitespace-nowrap ${
                        twoPtHeightMode === 'p2_z'
                          ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                          : 'text-slate-600'
                      }`}
                    >
                      2D(P2標高)
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="block text-[9.5px] text-slate-600 font-bold mb-0.5 leading-none">
                      P1→P2方向距離 (m)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={twoPtDistStr}
                      onChange={(e) => setTwoPtDistStr(e.target.value)}
                      className={`w-full ${
                        isMapCollapsedInPlot ? 'h-8 text-[11.5px]' : 'h-9'
                      } px-2 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900 text-right tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className="block text-[9.5px] text-slate-600 font-bold mb-0.5 leading-none">
                      横オフセット (+右/-左 m)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={twoPtSideStr}
                      onChange={(e) => setTwoPtSideStr(e.target.value)}
                      className={`w-full ${
                        isMapCollapsedInPlot ? 'h-8 text-[11.5px]' : 'h-9'
                      } px-2 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900 text-right tabular-nums`}
                    />
                  </div>
                </div>

                <TwoPtOffsetDiagram
                  p1={twoPtA}
                  p2={twoPtB}
                  originMode={twoPtOriginMode}
                  heightMode={twoPtHeightMode}
                  distVal={twoPtLongDist}
                  sideVal={twoPtLatDist}
                  spanHd={twoPtSpanHd}
                  spanSd={twoPtSpanSd}
                  compact={isMapCollapsedInPlot}
                />

                <div className="rounded-lg bg-white border border-amber-300 px-2 py-1 flex items-center justify-between gap-2">
                  <div className="min-w-0 font-mono text-[10px] text-slate-700 leading-tight tabular-nums">
                    <div>
                      P1-P2:{' '}
                      <strong className="text-slate-950">
                        {twoPtA && twoPtB
                          ? `斜${fmtDist(twoPtSpanSd)} / 水平${fmtDist(twoPtSpanHd)}m`
                          : '---'}
                      </strong>
                    </div>
                    <div className="truncate text-[#92400E] font-bold">
                      {twoPtResult
                        ? `X ${fmtCoord(twoPtResult.x)} Y ${fmtCoord(twoPtResult.y)}${
                            showElevation ? ` Z ${fmtHeight(twoPtResult.z)}` : ''
                          }`
                        : twoPtA && twoPtB
                        ? '2点間が近すぎます (5mm以上)'
                        : '1点目 → 2点目 → 記録'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!twoPtResult || telemetry.isMeasuring}
                    onClick={handleTwoPtRecordDirect}
                    className="min-h-[32px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-40 border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] shrink-0 whitespace-nowrap"
                  >
                    記録
                  </button>
                </div>
              </div>
            ) : specialTab === 'three_pt_offset' ? (
              <div className={isMapCollapsedInPlot ? 'space-y-1.5' : 'space-y-2'}>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      {slot: 1 as const, pt: threePtA, label: '① P1'},
                      {slot: 2 as const, pt: threePtB, label: '② P2'},
                      {slot: 3 as const, pt: threePtC, label: '③ P3'},
                    ]
                  ).map(({slot, pt, label}) => (
                    <button
                      key={slot}
                      type="button"
                      disabled={telemetry.isMeasuring}
                      onClick={() => handleCaptureThreePtPoint(slot)}
                      className={`${
                        isMapCollapsedInPlot ? 'min-h-[36px] px-1.5 py-0.5' : 'min-h-[44px] px-2 py-1'
                      } rounded-lg border font-bold text-left disabled:opacity-50 ${
                        pt
                          ? 'bg-[#ECFDF5] border-emerald-500 text-slate-950'
                          : 'bg-white border-slate-300 text-slate-800 hover:bg-amber-50'
                      }`}
                    >
                      <div className="text-[9.5px] text-[#0F766E] font-extrabold leading-tight">
                        {label} {pt ? '✓' : ''}
                      </div>
                      <div className="font-mono text-[9.5px] font-bold truncate tabular-nums leading-tight">
                        {pt ? `${fmtDist(pt.sd)}m` : '未観測'}
                      </div>
                    </button>
                  ))}
                </div>

                {(threePtA || threePtB || threePtC) && (
                  <div className="rounded-lg bg-white border border-emerald-200 px-2 py-1 space-y-0.5 font-mono text-[9.5px] leading-tight tabular-nums">
                    {(
                      [
                        {label: 'P1', pt: threePtA, res: threePtResult?.residualsMm[0]},
                        {label: 'P2', pt: threePtB, res: threePtResult?.residualsMm[1]},
                        {label: 'P3', pt: threePtC, res: threePtResult?.residualsMm[2]},
                      ] as const
                    )
                      .filter((item) => item.pt !== null)
                      .map(({label, pt, res}) => (
                        <div
                          key={label}
                          className="flex items-center justify-between gap-1 text-slate-800 truncate"
                        >
                          <span className="font-sans font-extrabold text-[#0F766E] shrink-0">
                            {label}
                          </span>
                          <span className="font-semibold text-slate-950 truncate">
                            X {fmtCoord(pt!.x)} Y {fmtCoord(pt!.y)}
                            {showElevation ? ` Z ${fmtHeight(pt!.z)}` : ''}
                          </span>
                          <span className="text-slate-500 shrink-0">
                            {res !== undefined ? `${res.toFixed(1)}mm` : `SD${fmtDist(pt!.sd)}`}
                          </span>
                        </div>
                      ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  <div className="flex gap-1 bg-slate-200 p-0.5 rounded-lg border border-slate-300">
                    <button
                      type="button"
                      onClick={() => setThreePtOriginMode('from_p3')}
                      className={`flex-1 ${
                        isMapCollapsedInPlot ? 'py-1' : 'py-1.5'
                      } rounded text-[10px] font-bold whitespace-nowrap ${
                        threePtOriginMode === 'from_p3'
                          ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                          : 'text-slate-600'
                      }`}
                    >
                      P3から延長
                    </button>
                    <button
                      type="button"
                      onClick={() => setThreePtOriginMode('from_p1')}
                      className={`flex-1 ${
                        isMapCollapsedInPlot ? 'py-1' : 'py-1.5'
                      } rounded text-[10px] font-bold whitespace-nowrap ${
                        threePtOriginMode === 'from_p1'
                          ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                          : 'text-slate-600'
                      }`}
                    >
                      P1から距離
                    </button>
                  </div>
                  <div className="flex gap-1 bg-slate-200 p-0.5 rounded-lg border border-slate-300">
                    <button
                      type="button"
                      onClick={() => setThreePtHeightMode('3d_line')}
                      className={`flex-1 ${
                        isMapCollapsedInPlot ? 'py-1' : 'py-1.5'
                      } rounded text-[10px] font-bold whitespace-nowrap ${
                        threePtHeightMode === '3d_line'
                          ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                          : 'text-slate-600'
                      }`}
                    >
                      3D直線
                    </button>
                    <button
                      type="button"
                      onClick={() => setThreePtHeightMode('p3_z')}
                      className={`flex-1 ${
                        isMapCollapsedInPlot ? 'py-1' : 'py-1.5'
                      } rounded text-[10px] font-bold whitespace-nowrap ${
                        threePtHeightMode === 'p3_z'
                          ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                          : 'text-slate-600'
                      }`}
                    >
                      2D(P3標高)
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="block text-[9.5px] text-slate-600 font-bold mb-0.5 leading-none">
                      近似直線方向距離 (m)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={threePtDistStr}
                      onChange={(e) => setThreePtDistStr(e.target.value)}
                      className={`w-full ${
                        isMapCollapsedInPlot ? 'h-8 text-[11.5px]' : 'h-9'
                      } px-2 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900 text-right tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className="block text-[9.5px] text-slate-600 font-bold mb-0.5 leading-none">
                      横オフセット (+右/-左 m)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={threePtSideStr}
                      onChange={(e) => setThreePtSideStr(e.target.value)}
                      className={`w-full ${
                        isMapCollapsedInPlot ? 'h-8 text-[11.5px]' : 'h-9'
                      } px-2 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900 text-right tabular-nums`}
                    />
                  </div>
                </div>

                <ThreePtOffsetDiagram
                  p1={threePtA}
                  p2={threePtB}
                  p3={threePtC}
                  originMode={threePtOriginMode}
                  heightMode={threePtHeightMode}
                  distVal={threePtLongDist}
                  sideVal={threePtLatDist}
                  result={threePtResult}
                  compact={isMapCollapsedInPlot}
                />

                <div className="rounded-lg bg-white border border-emerald-300 px-2 py-1 flex items-center justify-between gap-2">
                  <div className="min-w-0 font-mono text-[10px] text-slate-700 leading-tight tabular-nums">
                    <div>
                      精度:{' '}
                      {threePtResult ? (
                        <strong
                          className={
                            threePtResult.maxResidualMm <= 5
                              ? 'text-emerald-700'
                              : threePtResult.maxResidualMm <= 15
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }
                        >
                          最大{threePtResult.maxResidualMm.toFixed(1)}mm / RMSE{threePtResult.rmseResidualMm.toFixed(1)}mm
                        </strong>
                      ) : (
                        <strong className="text-slate-500">---</strong>
                      )}
                    </div>
                    <div className="truncate text-[#0F766E] font-bold">
                      {threePtResult
                        ? `X ${fmtCoord(threePtResult.x)} Y ${fmtCoord(threePtResult.y)}${
                            showElevation ? ` Z ${fmtHeight(threePtResult.z)}` : ''
                          }`
                        : threePtA && threePtB && threePtC
                        ? '3点の直線距離が近すぎます (5mm以上)'
                        : '1点目 → 2点目 → 3点目 → 記録'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!threePtResult || telemetry.isMeasuring}
                    onClick={handleThreePtRecordDirect}
                    className="min-h-[32px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-40 border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] shrink-0 whitespace-nowrap"
                  >
                    記録
                  </button>
                </div>
              </div>
            ) : specialTab === 'pole' ? (
              <div className={isMapCollapsedInPlot ? 'space-y-1.5' : 'space-y-2'}>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="block text-[9.5px] text-slate-600 font-bold mb-0.5 leading-none">
                      縦方向 上(+) / 下(-) m
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={poleVertOffsetStr}
                      onChange={(e) => setPoleVertOffsetStr(e.target.value)}
                      className={`w-full ${
                        isMapCollapsedInPlot ? 'h-8 text-[11.5px]' : 'h-9'
                      } px-2 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900 text-right tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className="block text-[9.5px] text-slate-600 font-bold mb-0.5 leading-none">
                      横方向 右(+) / 左(-) m
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={poleHorizOffsetStr}
                      onChange={(e) => setPoleHorizOffsetStr(e.target.value)}
                      className={`w-full ${
                        isMapCollapsedInPlot ? 'h-8 text-[11.5px]' : 'h-9'
                      } px-2 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900 text-right tabular-nums`}
                    />
                  </div>
                </div>
                <PoleOffsetDiagram
                  vertVal={poleVertOffset}
                  horizVal={poleHorizOffset}
                  compact={isMapCollapsedInPlot}
                />
                <div className="rounded-lg bg-white border border-amber-300 px-2 py-1 flex items-center justify-between gap-2">
                  <div className="min-w-0 font-mono text-[10px] text-slate-700 truncate tabular-nums">
                    補正: <strong className="text-[#92400E]">縦{poleVertOffset >= 0 ? '+' : ''}{fmtDist(poleVertOffset)} / 横{poleHorizOffset >= 0 ? '+' : ''}{fmtDist(poleHorizOffset)}m</strong>
                  </div>
                  <button
                    type="button"
                    disabled={telemetry.isMeasuring}
                    onClick={() => void handleMeasureClick()}
                    className="min-h-[32px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-40 border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] shrink-0 whitespace-nowrap"
                  >
                    観測・記録
                  </button>
                </div>
              </div>
            ) : (
              <div className={isMapCollapsedInPlot ? 'space-y-1.5' : 'space-y-2'}>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={handleCaptureSplitDirection}
                    className={`${
                      isMapCollapsedInPlot ? 'min-h-[38px]' : 'min-h-[44px]'
                    } px-2 rounded-lg border font-bold text-left ${
                      splitDir
                        ? 'bg-[#FEF9C3] border-[#CA8A04] text-[#92400E]'
                        : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <div className="text-[9.5px] text-slate-500">① 方向角 {splitDir ? '✓' : ''}</div>
                    <div className="font-mono text-[10.5px] font-extrabold truncate tabular-nums">
                      {splitDir ? `H ${formatDMS(normalizeRad(splitDir.haRad))}` : '角度を保持'}
                    </div>
                  </button>
                  {telemetry.isMeasuring ? (
                    <button
                      type="button"
                      onClick={() => onCancelMeasure?.()}
                      className={`${
                        isMapCollapsedInPlot ? 'min-h-[38px]' : 'min-h-[44px]'
                      } px-2 rounded-lg border-2 border-red-800 bg-red-600 hover:bg-red-700 text-white font-bold text-left`}
                    >
                      <div className="text-[9.5px] text-red-100">② 距離取得</div>
                      <div className="font-mono text-[10.5px] font-extrabold truncate">
                        測距を中止する
                      </div>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleCaptureSplitDistance}
                      className={`${
                        isMapCollapsedInPlot ? 'min-h-[38px]' : 'min-h-[44px]'
                      } px-2 rounded-lg border font-bold text-left ${
                        splitDist
                          ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                          : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      <div className="text-[9.5px] text-slate-500">② 距離 {splitDist ? '✓' : ''}</div>
                      <div className="font-mono text-[10.5px] font-extrabold truncate tabular-nums">
                        {splitDist ? `SD ${fmtDist(splitDist.sd)} m` : '測距して保持'}
                      </div>
                    </button>
                  )}
                </div>
                <SplitObsDiagram
                  hasDir={Boolean(splitDir)}
                  hasDist={Boolean(splitDist)}
                  sd={splitDist?.sd}
                  compact={isMapCollapsedInPlot}
                />
                <div className="text-[10px] text-slate-600 flex items-center justify-between gap-2 font-mono tabular-nums">
                  <span className="truncate">
                    合成予定: X {fmtCoord(previewCoord.x)} · Y {fmtCoord(previewCoord.y)}
                  </span>
                  <span className="font-sans font-bold text-[#92400E] whitespace-nowrap shrink-0">
                    {!splitDir ? '次: 方向角' : !splitDist ? '次: 距離' : '次: 記録'}
                  </span>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Most Recent Observation Indicator & Floating Toast inside body wrapper */}
      {latestUndo &&
        !showSpecialDrawer &&
        !(compactNumericLayout && viewMode === 'numeric') &&
        (Boolean(onShowTopNotice) || !(lastNotice && !obsResultModal)) && (
        <div className="pointer-events-none absolute bottom-1.5 left-2 z-10 max-w-[calc(100%-96px)] bg-[#FEFCE8]/95 border border-amber-300 rounded-lg px-2 py-0.5 flex items-center gap-1.5 text-xs shadow-sm">
          <span className="text-[10px] font-bold text-[#92400E] shrink-0">直前:</span>
          <span className="font-mono font-extrabold text-slate-950 truncate">
            {latestUndo.pointName}
          </span>
          <span className="text-[10px] font-semibold text-slate-500 truncate">
            ({latestUndo.code} · {latestUndo.timestamp})
          </span>
        </div>
      )}

      {!onShowTopNotice && lastNotice && !obsResultModal && (
        <div
          className={`pointer-events-none absolute z-30 rounded-xl border-2 px-3 py-1.5 flex items-center gap-1.5 text-xs font-extrabold shadow-md ${
            viewMode === 'plot'
              ? 'bottom-1.5 left-2 right-24'
              : 'top-2 left-3 right-3'
          } ${
            lastNotice.startsWith('測距エラー')
              ? 'bg-red-50/95 border-red-300 text-red-900'
              : 'bg-emerald-50/95 border-emerald-300 text-emerald-900'
          }`}
        >
          {lastNotice.startsWith('測距エラー') ? (
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          )}
          <span className="truncate">{lastNotice}</span>
        </div>
      )}
      </div>

      {/* Bottom 3-Button Action Bar: 連続 | 観測 | 特殊観測 (Pattern A) */}
      <div className="bg-white border-t-2 border-[#EAB308] px-2 py-2 shrink-0 space-y-1">
        {shutterConfig.enabled && viewMode === 'numeric' && (
          <div className="text-[10px] text-center text-slate-500 truncate px-1">
            BTリモコン:{' '}
            {normalizeShutterConfig(shutterConfig)
              .bindings.filter((b) => b.action !== 'none')
              .slice(0, 4)
              .map((b) => `${b.name.split(' ')[0]}:${getActionShortLabel(b.action)}`)
              .join(' / ')}
          </div>
        )}
        <div
          className={`grid gap-2 md:gap-3 md:max-w-5xl md:mx-auto ${
            hideSpecialObservation ? 'grid-cols-1' : 'grid-cols-2'
          }`}
        >
          {telemetry.isMeasuring ? (
            <button
              type="button"
              onClick={() => onCancelMeasure?.()}
              className="min-h-[54px] px-2 rounded-2xl bg-red-600 hover:bg-red-700 active:bg-red-800 border-2 border-red-800 text-white font-extrabold text-[15px] flex items-center justify-center gap-1.5 shadow-md"
            >
              <X className="w-6 h-6 shrink-0" />
              <span className="text-[17px]">中 止</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleMeasureClick}
              className={`min-h-[54px] px-2 rounded-2xl border-2 text-slate-950 font-extrabold text-[15px] flex items-center justify-center gap-1.5 shadow-md transition-colors ${
                !hideSpecialObservation &&
                ((specialTab === 'two_pt_offset' && twoPtResult !== null) ||
                  (specialTab === 'three_pt_offset' && threePtResult !== null) ||
                  (specialTab === 'split' && splitDir && splitDist))
                  ? 'bg-emerald-400 hover:bg-emerald-500 active:bg-emerald-600 border-emerald-700'
                  : 'bg-[#FACC15] hover:bg-[#EAB308] active:bg-[#CA8A04] border-[#CA8A04]'
              }`}
            >
              <IconMeasureCrosshair className="w-6 h-6 sm:w-7 sm:h-7 shrink-0" />
              {(() => {
                let label = '観 測';
                if (!hideSpecialObservation && showSpecialDrawer && specialTab === 'measure_only') {
                  label = '測定(記録無)';
                } else if (
                  !hideSpecialObservation &&
                  specialTab === 'two_pt_offset' &&
                  (showSpecialDrawer || twoPtA || twoPtB)
                ) {
                  label = !twoPtA ? '1点目' : !twoPtB ? '2点目' : '記 録';
                } else if (
                  !hideSpecialObservation &&
                  specialTab === 'three_pt_offset' &&
                  (showSpecialDrawer || threePtA || threePtB || threePtC)
                ) {
                  label = !threePtA ? '1点目' : !threePtB ? '2点目' : !threePtC ? '3点目' : '記 録';
                } else if (
                  !hideSpecialObservation &&
                  specialTab === 'split' &&
                  (showSpecialDrawer || splitDir !== null || splitDist !== null)
                ) {
                  label = !splitDir ? '方向角' : !splitDist ? '距 離' : '記 録';
                } else if (!hideSpecialObservation && specialTab === 'offset' && hasActiveOffset) {
                  label = 'オフセット観測';
                } else if (
                  !hideSpecialObservation &&
                  specialTab === 'pole' &&
                  (poleVertOffset !== 0 || poleHorizOffset !== 0)
                ) {
                  label = 'ポール観測';
                }
                const isLong = label.replace(/\s+/g, '').length >= 5;
                return (
                  <span
                    className={`${
                      isLong ? 'text-[14px] sm:text-[16px]' : 'text-[17px]'
                    } whitespace-nowrap`}
                  >
                    {label}
                  </span>
                );
              })()}
            </button>
          )}

          {!hideSpecialObservation && (
            <button
              type="button"
              onClick={() =>
                setShowSpecialDrawer((v) => {
                  const next = !v;
                  if (next) {
                    setSpecialMapCollapsed(true);
                    setSpecialDrawerSize('normal');
                    setShowSpecialModeList(false);
                  } else {
                    setShowSpecialModeList(false);
                  }
                  return next;
                })
              }
              className={`min-h-[54px] px-2 rounded-2xl font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 border-2 transition-colors ${
                hasAnySpecialActive || showSpecialDrawer
                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 shadow-sm'
                  : 'bg-[#FEFCE8] hover:bg-[#FEF9C3] border-amber-300 text-slate-900 shadow-2xs'
              }`}
            >
              <IconSpecialObs className="w-6 h-6 shrink-0" />
              <span className="text-[17px]">
                {showSpecialDrawer ? '戻る' : hasAnySpecialActive ? '特殊(有)' : '特殊観測'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Modal: [⋮] -> 条件 (基本操作-80, 94〜95) */}
      {showConditionModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowConditionModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm md:max-w-lg rounded-t-2xl sm:rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden pb-safe max-h-[88vh] flex flex-col"
          >
            {/* Header matching Field-Pocket 条件 screen: [← 条件 OK] */}
            <div className="bg-[#FEF9C3] text-slate-950 border-b-2 border-[#CA8A04] px-2 py-2 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setShowConditionModal(false)}
                  aria-label="戻る"
                  className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-amber-200/70 flex items-center justify-center"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-sm font-extrabold">条件</span>
              </div>
              <button
                type="button"
                onClick={() => setShowConditionModal(false)}
                className="min-h-[34px] px-3.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold"
              >
                OK
              </button>
            </div>

            <div className="p-3.5 space-y-3.5 text-xs overflow-y-auto">
              {/* 1. 平面描画設定 */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="text-[11px] font-extrabold text-[#92400E] border-b border-slate-200 pb-1">
                  平面描画設定
                </div>
                <label className="flex items-center justify-between font-bold text-slate-800 cursor-pointer">
                  <span>背景地図を表示する</span>
                  <input
                    type="checkbox"
                    checked={backgroundMap !== 'grid'}
                    onChange={(e) =>
                      onChangeBackgroundMap?.(e.target.checked ? 'gsi_pale' : 'grid')
                    }
                    className="w-4 h-4 accent-[#CA8A04]"
                  />
                </label>
                {backgroundMap !== 'grid' && onChangeBackgroundMap && (
                  <select
                    aria-label="背景地図種別"
                    value={backgroundMap}
                    onChange={(e) => onChangeBackgroundMap(e.target.value as BackgroundMapType)}
                    className="w-full h-9 px-2.5 rounded-lg bg-white border border-slate-300 font-bold text-slate-800"
                  >
                    {BACKGROUND_MAP_OPTIONS.filter((opt) => opt.id !== 'grid').map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                )}
                <label className="flex items-center justify-between font-bold text-slate-800 cursor-pointer pt-1">
                  <span>プロット点名を表示する</span>
                  <input
                    type="checkbox"
                    checked={showPointLabels}
                    onChange={(e) => setShowPointLabels(e.target.checked)}
                    className="w-4 h-4 accent-[#CA8A04]"
                  />
                </label>

                {backgroundMap !== 'grid' && (
                  <div className="pt-2 border-t border-slate-200 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-slate-700">オフライン用地図キャッシュ</span>
                      {offlineStats && (
                        <span className="font-mono text-slate-500">
                          {offlineStats.count}枚 ({formatBytesCompact(offlineStats.totalBytes)})
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={offlineSaving || (typeof navigator !== 'undefined' && !navigator.onLine)}
                      onClick={async () => {
                        setOfflineSaving(true);
                        setOfflineStatusText('周辺500mをダウンロード中...');
                        const geo = planeRectToLatLon(station.stationX, station.stationY, zone);
                        const maxZ = MAX_TILE_ZOOM_BY_TYPE[backgroundMap] ?? 18;
                        const minZ = Math.max(10, maxZ - 4);
                        const res = await prefetchTileArea({
                          mapType: backgroundMap,
                          centerLat: geo.lat,
                          centerLon: geo.lon,
                          radiusMeters: 500,
                          minZoom: minZ,
                          maxZoom: maxZ,
                        });
                        setOfflineSaving(false);
                        const stats = await getOfflineTileCacheStats();
                        setOfflineStats(stats);
                        setOfflineStatusText(
                          `保存完了: 新規 ${res.downloaded}枚 / 既存 ${res.skipped}枚`
                        );
                      }}
                      className="w-full min-h-[36px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-45 border border-[#CA8A04] text-slate-950 font-extrabold flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        {offlineSaving ? '保存中...' : '現場周辺(500m)をオフライン保存'}
                      </span>
                    </button>
                    {offlineStatusText && (
                      <div className="text-[10.5px] font-bold text-emerald-700">
                        {offlineStatusText}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 2. 観測設定 */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                <div className="text-[11px] font-extrabold text-[#92400E] border-b border-slate-200 pb-1">
                  観測設定
                </div>

                <div>
                  <div className="text-slate-600 font-bold mb-1.5">観測回数</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label
                      className={`min-h-[38px] px-2.5 rounded-lg font-bold border flex items-center gap-2 cursor-pointer ${
                        !twoFace
                          ? 'bg-amber-50 border-[#CA8A04] text-[#92400E]'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      <input
                        type="radio"
                        name="obsCountMode"
                        checked={!twoFace}
                        onChange={() => {
                          setTwoFace(false);
                          if (obsResultDisplay === 'on_exceed') {
                            setObsResultDisplay('show');
                          }
                        }}
                        className="w-4 h-4 accent-[#CA8A04]"
                      />
                      <span>1回 (単回)</span>
                    </label>
                    <label
                      className={`min-h-[38px] px-2.5 rounded-lg font-bold border flex items-center gap-2 cursor-pointer ${
                        twoFace
                          ? 'bg-amber-50 border-[#CA8A04] text-[#92400E]'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      <input
                        type="radio"
                        name="obsCountMode"
                        checked={twoFace}
                        onChange={() => {
                          setTwoFace(true);
                          if (obsResultDisplay === 'auto1s') {
                            setObsResultDisplay('on_exceed');
                            onChangeObsResultAutoClose1s(false);
                          }
                        }}
                        className="w-4 h-4 accent-[#CA8A04]"
                      />
                      <span>2回 (対回)</span>
                    </label>
                  </div>
                </div>

                {twoFace && (
                  <div className="rounded-lg bg-white border border-slate-200 px-2.5 py-2 flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-600">許容範囲 (正反較差)</span>
                    <span className="font-mono font-bold text-[#92400E]">
                      角度 {twoFaceToleranceSec}″ / 距離 10mm
                    </span>
                  </div>
                )}

                <div>
                  <div className="text-slate-600 font-bold mb-1">測距対象 (HV/HD/SD)</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['SD', 'HD', 'HV'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setObsMode(m)}
                        className={`min-h-[34px] rounded-lg font-bold border ${
                          obsMode === m
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                            : 'bg-white border-slate-300 text-slate-700'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center justify-between font-bold text-slate-800 cursor-pointer pt-0.5">
                  <span>点名デクリメント (降順採番)</span>
                  <input
                    type="checkbox"
                    checked={decrementName}
                    onChange={(e) => setDecrementName(e.target.checked)}
                    className="w-4 h-4 accent-[#CA8A04]"
                  />
                </label>
              </div>

              {/* 3. 結果表示設定 */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="text-[11px] font-extrabold text-[#92400E] border-b border-slate-200 pb-1">
                  結果表示設定
                </div>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer py-0.5">
                    <input
                      type="radio"
                      name="obsResultDisplayMode"
                      checked={obsResultDisplay === 'none'}
                      onChange={() => {
                        setObsResultDisplay('none');
                        onChangeObsResultAutoClose1s(false);
                      }}
                      className="w-4 h-4 accent-[#CA8A04]"
                    />
                    <span>表示しない</span>
                  </label>
                  <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer py-0.5">
                    <input
                      type="radio"
                      name="obsResultDisplayMode"
                      checked={obsResultDisplay === 'show'}
                      onChange={() => {
                        setObsResultDisplay('show');
                        onChangeObsResultAutoClose1s(false);
                      }}
                      className="w-4 h-4 accent-[#CA8A04]"
                    />
                    <span>表示する</span>
                  </label>
                  {!twoFace ? (
                    <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer py-0.5">
                      <input
                        type="radio"
                        name="obsResultDisplayMode"
                        checked={obsResultDisplay === 'auto1s'}
                        onChange={() => {
                          setObsResultDisplay('auto1s');
                          onChangeObsResultAutoClose1s(true);
                        }}
                        className="w-4 h-4 accent-[#CA8A04]"
                      />
                      <span>1秒自動消去</span>
                    </label>
                  ) : (
                    <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer py-0.5">
                      <input
                        type="radio"
                        name="obsResultDisplayMode"
                        checked={obsResultDisplay === 'on_exceed'}
                        onChange={() => {
                          setObsResultDisplay('on_exceed');
                          onChangeObsResultAutoClose1s(false);
                        }}
                        className="w-4 h-4 accent-[#CA8A04]"
                      />
                      <span>許容範囲を超えた時に表示する</span>
                    </label>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: 観測結果確認 (HA / VA / SD / HD only, optional 1s auto-dismiss) */}
      {obsResultModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          onClick={() => {
            if (obsResultModal.mode === 'auto1s') {
              clearAutoCloseTimer();
              setObsResultModal(null);
            }
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs md:max-w-lg rounded-2xl bg-white text-slate-900 border-2 border-[#EAB308] shadow-2xl overflow-hidden"
          >
            <div className="bg-[#FEF9C3] border-b-2 border-[#CA8A04] px-4 py-2.5 flex items-center justify-between">
              <span className="font-extrabold text-sm text-slate-950 flex items-center gap-1.5">
                <IconObserveTile className="w-5 h-5 shrink-0" />
                <span>観測結果確認</span>
              </span>
              <span className="font-mono font-extrabold text-sm text-[#92400E]">
                {obsResultModal.pointName}
              </span>
            </div>
            <div className="p-4 space-y-2.5 text-xs">
              <div className="rounded-lg bg-slate-50 border border-slate-200 divide-y divide-slate-200 font-mono tabular-nums">
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="font-sans font-bold text-slate-600">水平角 (HA)</span>
                  <span className="text-base font-extrabold text-slate-900">
                    {formatDMS(normalizeRad(obsResultModal.haRad))}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="font-sans font-bold text-slate-600">鉛直角 (VA)</span>
                  <span className="text-base font-extrabold text-slate-900">
                    {formatDMS(normalizeRad(obsResultModal.vaRad))}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="font-sans font-bold text-slate-600">斜距離 (SD)</span>
                  <span className="text-base font-extrabold text-[#B45309]">
                    {fmtDist(obsResultModal.sd)} m
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="font-sans font-bold text-slate-600">水平距離 (HD)</span>
                  <span className="text-base font-extrabold text-[#92400E]">
                    {fmtDist(obsResultModal.hd)} m
                  </span>
                </div>
              </div>

              {obsResultModal.measureParams?.offsetDetail && (
                <div className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border bg-amber-50 border-amber-300 text-[#92400E]">
                  {obsResultModal.measureParams.offsetDetail.method === 'two_pt_offset'
                    ? '2点オフセット算出結果を記録します'
                    : obsResultModal.measureParams.offsetDetail.method === 'three_pt_offset'
                    ? `3点オフセット算出結果 (最大残差 ${obsResultModal.measureParams.offsetDetail.maxResidualMm?.toFixed(1) ?? '-'}mm)`
                    : obsResultModal.measureParams.offsetDetail.method === 'offset'
                    ? `オフセット補正: ${obsResultModal.measureParams.offsetDetail.dirLabel ?? ''} ${fmtDist(obsResultModal.measureParams.offsetDetail.distM ?? 0)}m`
                    : obsResultModal.measureParams.offsetDetail.method === 'pole'
                    ? `ポール補正: 縦${(obsResultModal.measureParams.offsetDetail.vertM ?? 0) >= 0 ? '+' : ''}${fmtDist(obsResultModal.measureParams.offsetDetail.vertM ?? 0)} / 横${(obsResultModal.measureParams.offsetDetail.horizM ?? 0) >= 0 ? '+' : ''}${fmtDist(obsResultModal.measureParams.offsetDetail.horizM ?? 0)}m`
                    : '距離方向個別で合成記録します'}
                </div>
              )}

              {obsResultModal.twoFaceCheck && (
                <div
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold border ${
                    obsResultModal.twoFaceCheck.exceeded
                      ? 'bg-red-50 border-red-300 text-red-700'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-700'
                  }`}
                >
                  正反較差: H {obsResultModal.twoFaceCheck.dHzSec}″ / V{' '}
                  {obsResultModal.twoFaceCheck.dVaSec}″ / {obsResultModal.twoFaceCheck.dHdMm}mm
                </div>
              )}

              {(() => {
                const verifyResText = formatVerifyResidualFromAngles(
                  obsResultModal.pointName,
                  obsResultModal.haRad,
                  obsResultModal.vaRad,
                  obsResultModal.sd,
                  obsResultModal.preview?.meas1.face ?? telemetry.face,
                  obsResultModal.preview?.meas1.ppm ?? telemetry.ppm,
                  obsResultModal.measureParams?.dimension ?? dimension
                );
                if (!verifyResText) return null;
                return (
                  <div className="px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold border bg-emerald-50 border-emerald-300 text-emerald-800">
                    {verifyResText}
                  </div>
                );
              })()}

              {obsResultModal.mode === 'confirm' && (
                <div className="grid grid-cols-2 gap-2 pt-1 font-sans">
                  <button
                    type="button"
                    onClick={handleRemeasure}
                    disabled={telemetry.isMeasuring}
                    className="min-h-[42px] rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold"
                  >
                    再観測
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmObsResult}
                    className="min-h-[42px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                  >
                    OK (記録)
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: 点名直接編集 (基本操作-92) */}
      {showNameModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          onClick={() => setShowNameModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs md:max-w-lg rounded-2xl bg-white text-slate-900 border-2 border-[#EAB308] shadow-2xl overflow-hidden"
          >
            <div className="bg-[#FEF9C3] border-b-2 border-[#CA8A04] px-4 py-2.5 flex items-center justify-between">
              <span className="font-extrabold text-sm text-slate-950 flex items-center gap-1.5">
                <IconCadPoint className="w-5 h-5 shrink-0" />
                <span>点名設定</span>
              </span>
              <button
                type="button"
                onClick={() => setShowNameModal(false)}
                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (nameDraft.trim()) {
                  const trimmed = nameDraft.trim();
                  prefixDraftMapRef.current[splitPointName(trimmed).prefix] = trimmed;
                  onChangeNextPointName(trimmed);
                }
                setShowNameModal(false);
              }}
              className="p-4 space-y-3 text-xs"
            >
              <div>
                <label className="block text-slate-600 font-bold mb-1">
                  観測点名 (例: G530, NO.1)
                </label>
                <input
                  type="text"
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className={`w-full h-11 px-3 rounded-lg border font-mono text-base font-extrabold ${
                    isDuplicatePointName(nameDraft, namingPoints, obsListForDupCheck)
                      ? 'bg-red-50 border-red-400 text-red-700'
                      : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
                {isDuplicatePointName(nameDraft, namingPoints, obsListForDupCheck) && (() => {
                  const suggested = resolveUniquePointName(
                    nameDraft,
                    namingPoints,
                    1,
                    obsListForDupCheck
                  ).name;
                  return (
                    <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-red-50 border border-red-200 px-2 py-1 text-[11px] font-bold text-red-700">
                      <span>※ 同名の点が登録済です</span>
                      <button
                        type="button"
                        onClick={() => setNameDraft(suggested)}
                        className="px-2 py-0.5 rounded bg-white border border-red-300 text-red-700 font-extrabold shrink-0"
                      >
                        {suggested} にする
                      </button>
                    </div>
                  );
                })()}
              </div>
              {/* Quick Numeric Digit Buttons for Point Numbering */}
              <div className="grid grid-cols-6 gap-1 font-mono">
                {(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setNameDraft((prev) => `${prev}${d}`)}
                    className="h-9 rounded-lg bg-slate-100 hover:bg-amber-100 active:bg-[#FACC15] border border-slate-300 text-slate-900 font-extrabold text-sm"
                  >
                    {d}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setNameDraft((prev) => prev.slice(0, -1))}
                  className="h-9 rounded-lg bg-slate-200 hover:bg-slate-300 border border-slate-300 text-slate-800 font-sans font-bold text-xs"
                >
                  ⌫
                </button>
                <button
                  type="button"
                  onClick={() => setNameDraft('')}
                  className="h-9 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 font-sans font-bold text-xs"
                >
                  C
                </button>
              </div>
              {points.length > 0 && (
                <details className="rounded-lg border border-slate-200 bg-slate-50">
                  <summary className="px-2.5 py-2 font-bold text-slate-700 cursor-pointer select-none">
                    既知点・登録点から選択 (点名#)
                  </summary>
                  <div className="max-h-32 overflow-y-auto border-t border-slate-200 divide-y divide-slate-200 bg-white rounded-b-lg">
                    {points.map((pt) => {
                      const hashed = formatKnownPointNameWithHash(pt.name);
                      return (
                        <button
                          key={pt.id}
                          type="button"
                          onClick={() => {
                            const currentTrimmed = nextPointName.trim();
                            if (currentTrimmed && !currentTrimmed.endsWith('#')) {
                              preHashPointNameRef.current = currentTrimmed;
                            }
                            setNameDraft(hashed);
                            onChangeNextPointName(hashed);
                            setShowNameModal(false);
                          }}
                          className="w-full px-2.5 py-1.5 text-left hover:bg-amber-50 flex items-center justify-between gap-2 font-mono"
                        >
                          <span className="font-bold text-slate-900">
                            {pt.name} <span className="text-[#B45309]">→ {hashed}</span>
                          </span>
                          <span className="text-[11px] text-slate-500">{pt.code}</span>
                        </button>
                      );
                    })}
                  </div>
                </details>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setShowNameModal(false)}
                  className="min-h-[42px] rounded-lg bg-slate-100 border border-slate-300 text-slate-700 font-bold"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="min-h-[42px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                >
                  OK
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: 点コード ⇔ 接頭語リンク設定 */}
      {showCodeLinkModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowCodeLinkModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm md:max-w-lg rounded-t-2xl sm:rounded-2xl bg-white text-slate-900 border-2 border-[#EAB308] shadow-2xl overflow-hidden pb-safe max-h-[85vh] flex flex-col"
          >
            <div className="bg-[#FEF9C3] border-b-2 border-[#CA8A04] px-4 py-2.5 flex items-center justify-between shrink-0">
              <span className="font-extrabold text-sm text-slate-950 flex items-center gap-1.5">
                <Link2 className="w-4 h-4 text-[#92400E]" />
                <span>点コード ⇔ 接頭語リンク</span>
              </span>
              <button
                type="button"
                onClick={() => setShowCodeLinkModal(false)}
                aria-label="閉じる"
                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 space-y-3 text-xs overflow-y-auto">
              {/* Master ON / OFF toggle */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                <div className="font-bold text-slate-700">点コード・接頭語を相互に自動変更</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onChangeLinkCodePrefixEnabled?.(true);
                      const linked = codePrefixLinks[code];
                      if (linked !== undefined) {
                        const nextName = computeNextNameForPrefix(linked);
                        prefixDraftMapRef.current[linked] = nextName;
                        onChangeNextPointName(nextName);
                      }
                    }}
                    className={`min-h-[38px] rounded-lg border text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors ${
                      linkCodePrefixEnabled
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-white border-slate-300 text-slate-600'
                    }`}
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>リンクする</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeLinkCodePrefixEnabled?.(false)}
                    className={`min-h-[38px] rounded-lg border text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors ${
                      !linkCodePrefixEnabled
                        ? 'bg-slate-800 border-slate-900 text-white'
                        : 'bg-white border-slate-300 text-slate-600'
                    }`}
                  >
                    <Unlink2 className="w-3.5 h-3.5" />
                    <span>リンクしない</span>
                  </button>
                </div>

                <div className="pt-1 border-t border-slate-200 space-y-1.5">
                  <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                    <span>接頭語ごとに連番を管理 (既存最大+1)</span>
                    <input
                      type="checkbox"
                      checked={perPrefixNumbering}
                      onChange={(e) => onChangePerPrefixNumbering?.(e.target.checked)}
                      className="w-4 h-4 accent-[#CA8A04]"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                    <span>重複点名を自動で空き番号へ回避</span>
                    <input
                      type="checkbox"
                      checked={avoidDuplicatePointName}
                      onChange={(e) => onChangeAvoidDuplicatePointName?.(e.target.checked)}
                      className="w-4 h-4 accent-[#CA8A04]"
                    />
                  </label>
                </div>
              </div>

              {/* Current code quick action */}
              <div className="rounded-xl border border-amber-300 bg-[#FEFCE8] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#92400E]">
                    現在の点コード: <span className="text-slate-950 font-extrabold">「{code}」</span>
                  </span>
                  <span className="font-mono text-[11px] font-bold text-slate-600">
                    今の接頭語: {displayPrefix === '' ? '(無)' : displayPrefix}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label={`${code}のリンク先接頭語`}
                    value={linkedPrefixForCode !== undefined ? linkedPrefixForCode : '__UNLINKED__'}
                    onChange={(e) => handleUpdateCodeLink(code, e.target.value)}
                    className="flex-1 h-9 px-2 rounded-lg border border-amber-300 bg-white font-mono font-extrabold text-slate-900"
                  >
                    <option value="__UNLINKED__">リンクしない</option>
                    {(linkedPrefixForCode !== undefined && !prefixChoices.includes(linkedPrefixForCode)
                      ? [linkedPrefixForCode, ...prefixChoices]
                      : prefixChoices
                    ).map((p) => (
                      <option key={p || '__none__'} value={p}>
                        {p === '' ? '(無)' : p}
                      </option>
                    ))}
                  </select>
                  {linkedPrefixForCode !== displayPrefix ? (
                    <button
                      type="button"
                      onClick={() => handleUpdateCodeLink(code, displayPrefix)}
                      className="h-9 px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold whitespace-nowrap"
                    >
                      「{displayPrefix === '' ? '(無)' : displayPrefix}」をリンク
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleUpdateCodeLink(code, '__UNLINKED__')}
                      className="h-9 px-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold whitespace-nowrap"
                    >
                      リンク解除
                    </button>
                  )}
                </div>
              </div>

              {/* Per-code mapping list */}
              <div className="space-y-1">
                <div className="font-bold text-slate-700">点コード別のリンク先接頭語</div>
                <div className="rounded-xl border border-slate-200 divide-y divide-slate-200 max-h-[34vh] overflow-y-auto bg-white">
                  {Array.from(new Set(codeChoices)).map((fc) => {
                    const linkedVal = codePrefixLinks[fc];
                    const hasLinked = linkedVal !== undefined;
                    const opts =
                      hasLinked && !prefixChoices.includes(linkedVal)
                        ? [linkedVal, ...prefixChoices]
                        : prefixChoices;
                    return (
                      <div
                        key={fc}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 ${
                          fc === code ? 'bg-amber-50/70' : ''
                        }`}
                      >
                        <span className="font-bold text-slate-800 truncate">{fc}</span>
                        <select
                          aria-label={`${fc}の接頭語リンク`}
                          value={hasLinked ? linkedVal : '__UNLINKED__'}
                          onChange={(e) => handleUpdateCodeLink(fc, e.target.value)}
                          className={`h-8 px-2 rounded-md border text-[11px] font-mono font-extrabold shrink-0 ${
                            hasLinked
                              ? 'bg-[#FEF9C3] border-[#CA8A04] text-[#92400E]'
                              : 'bg-slate-50 border-slate-300 text-slate-500'
                          }`}
                        >
                          <option value="__UNLINKED__">リンクしない</option>
                          {opts.map((p) => (
                            <option key={p || '__none__'} value={p}>
                              {p === '' ? '(無)' : p}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowCodeLinkModal(false)}
                className="w-full min-h-[42px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: 器械点別 観測データ一覧 */}
      {showStationObsModal && (() => {
        const stGroups = buildStationGroups({
          station,
          stationHistory,
          observations,
          points,
        });
        const specialObsModal = observations.filter((o) => Boolean(o.offsetDetail));
        const validModalKey =
          modalStationKey === 'special' && specialObsModal.length > 0
            ? 'special'
            : modalStationKey !== 'all' &&
              modalStationKey !== 'special' &&
              stGroups.some((g) => g.key === modalStationKey)
            ? modalStationKey
            : 'all';
        const visibleGroups =
          validModalKey === 'all' || validModalKey === 'special'
            ? stGroups.filter((g) => g.observations.length > 0 || g.isCurrent)
            : stGroups.filter((g) => g.key === validModalKey);
        const selectedCombineKeys =
          validModalKey !== 'all' && validModalKey !== 'special'
            ? [validModalKey]
            : stGroups
                .filter((g) => !excludedModalStationKeys.includes(g.key))
                .map((g) => g.key);
        const buildTempJobForExport = (): SurveyJob => ({
          id: 'measure_export',
          name: jobName,
          zone,
          scaleFactor,
          createdAt: new Date().toISOString(),
          station,
          stationHistory,
          points,
          lines,
          observations,
          traverseHistory: [],
          tieHistory: [],
          inspections: [],
          photos: [],
          mapOverlay: null,
        });
        const handleExportCombinedModal = async (fmt: 'apa' | 'csv') => {
          if (selectedCombineKeys.length === 0) {
            setStationExportNotice('結合する器械点を1つ以上選択してください');
            return;
          }
          const tempJob = buildTempJobForExport();
          const isAll = selectedCombineKeys.length === stGroups.length;
          const suffix = isAll ? '_結合' : `_結合${selectedCombineKeys.length}点`;
          if (fmt === 'apa') {
            const ptIds = isAll
              ? undefined
              : getCombinedPointIdsForStationGroups(tempJob, selectedCombineKeys);
            const content = exportToAPA(tempJob, {
              pointIds: ptIds,
              stationGroupKeys: selectedCombineKeys,
              obsDate,
              weather,
              tempC: telemetry.tempC,
              pressureHpa: telemetry.pressureHpa,
              ppm: telemetry.ppm,
            });
            const res = await exportSurveyFile({
              filename: `${jobName}${suffix}.apa`,
              data: content,
              mime: 'text/plain;charset=utf-8',
              jobName,
            });
            if (res.ok) {
              setStationExportNotice(
                `結合APAを出力しました（${selectedCombineKeys.length}器械点 · ${res.destinationLabel}）`
              );
            }
          } else {
            const content = exportObservationsToCSV(tempJob, {
              stationGroupKeys: selectedCombineKeys,
              obsDate,
              weather,
              tempC: telemetry.tempC,
              pressureHpa: telemetry.pressureHpa,
              ppm: telemetry.ppm,
            });
            const res = await exportSurveyFile({
              filename: `${jobName}${suffix}_obs.csv`,
              data: content,
              mime: 'text/csv;charset=utf-8',
              jobName,
            });
            if (res.ok) {
              setStationExportNotice(
                `結合観測CSVを出力しました（${selectedCombineKeys.length}器械点 · ${res.destinationLabel}）`
              );
            }
          }
        };
        return (
          <div className="fixed inset-0 z-50 bg-white text-slate-900 flex flex-col w-full h-[100dvh] overflow-hidden pt-safe pb-safe">
            <div className="bg-gradient-to-r from-[#FEF9C3] via-[#FFFDF2] to-white border-b-2 border-[#EAB308] px-4 py-2.5 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2 font-extrabold text-sm text-slate-950">
                  <Compass className="w-4 h-4 text-[#CA8A04]" />
                  <span>器械点別 観測データ ({observations.length}件)</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowStationObsModal(false)}
                  aria-label="閉じる"
                  className="min-w-[34px] min-h-[34px] rounded-lg flex items-center justify-center text-slate-700 hover:bg-amber-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-3 py-2 bg-[#F6F5F0] border-b border-amber-200 flex items-center gap-1.5 overflow-x-auto shrink-0">
                <button
                  type="button"
                  onClick={() => setModalStationKey('all')}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-bold whitespace-nowrap border shrink-0 ${
                    validModalKey === 'all'
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                      : 'bg-white border-slate-300 text-slate-700'
                  }`}
                >
                  全器械点 ({observations.length})
                </button>
                {stGroups.map((g) => (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => setModalStationKey(g.key)}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-bold whitespace-nowrap border flex items-center gap-1 shrink-0 ${
                      validModalKey === g.key
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                        : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    {g.isCurrent && (
                      <span className="px-1 rounded bg-emerald-600 text-white text-[9px] font-extrabold">
                        現
                      </span>
                    )}
                    <span className="font-mono">{formatStationChipLabel(g)}</span>
                    <span className="text-[10px] opacity-80">({g.observations.length})</span>
                  </button>
                ))}
                {specialObsModal.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setModalStationKey('special')}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-extrabold whitespace-nowrap border shrink-0 ${
                      validModalKey === 'special'
                        ? 'bg-amber-500 border-amber-700 text-slate-950'
                        : 'bg-amber-50 border-amber-300 text-[#92400E]'
                    }`}
                  >
                    特殊観測 ({specialObsModal.length})
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
                {validModalKey === 'special' ? (
                  specialObsModal.map((o) => (
                    <div
                      key={`sp_mod_${o.id}`}
                      className="rounded-xl border border-amber-300 bg-white p-2.5 shadow-xs space-y-1.5"
                    >
                      <div className="font-mono text-[11px] space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-950">
                          <span className="text-xs font-extrabold">{o.targetName}</span>
                          {o.offsetDetail && (
                            <span className="px-1.5 py-0.5 rounded bg-[#FEF9C3] border border-[#CA8A04] text-[#92400E] text-[10px] font-sans font-extrabold">
                              {getOffsetMethodLabel(o.offsetDetail.method)}
                            </span>
                          )}
                          {o.stationName && (
                            <span className="px-1.5 py-0.2 rounded bg-sky-50 border border-sky-200 text-sky-900 text-[9.5px] font-bold">
                              器械:{o.stationName}
                            </span>
                          )}
                          <span className="text-slate-400">{o.timestamp}</span>
                        </div>
                        <div className="text-[#B45309] font-bold tabular-nums">
                          記録座標: X {fmtCoord(o.x)} · Y {fmtCoord(o.y)}
                          {showElevation && <> · Z {fmtHeight(o.z)}</>}
                        </div>
                      </div>
                      {o.offsetDetail && (
                        <OffsetDetailBody
                          detail={o.offsetDetail}
                          showElevation={showElevation}
                        />
                      )}
                    </div>
                  ))
                ) : observations.length === 0 && stGroups.length === 0 ? (
                  <div className="py-10 text-center text-slate-500">
                    まだ観測データがありません
                  </div>
                ) : (
                  visibleGroups.map((grp) => (
                    <div
                      key={grp.key}
                      className="rounded-xl border border-slate-300 bg-white overflow-hidden shadow-xs"
                    >
                      <div className="px-3 py-2 bg-[#FEFCE8] border-b border-amber-200 flex flex-wrap items-center justify-between gap-1.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-extrabold text-slate-950">
                            {validModalKey === 'all' && (
                              <input
                                type="checkbox"
                                checked={!excludedModalStationKeys.includes(grp.key)}
                                onChange={() =>
                                  setExcludedModalStationKeys((prev) =>
                                    prev.includes(grp.key)
                                      ? prev.filter((k) => k !== grp.key)
                                      : [...prev, grp.key]
                                  )
                                }
                                title="結合出力に含める"
                                className="w-4 h-4 accent-[#CA8A04] rounded shrink-0"
                              />
                            )}
                            <span className="font-mono">器械点: {grp.stationName}</span>
                            {grp.isCurrent && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-900 text-[9.5px] font-extrabold">
                                現在の器械点
                              </span>
                            )}
                            {grp.setupAt && (
                              <span className="font-mono text-[10px] text-slate-500 font-semibold">
                                {grp.setupAt}
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] font-mono text-slate-600">
                            後視点: {grp.backsightName || '未設定'}
                            {grp.stationSetup
                              ? ` · HI ${
                                  grp.stationSetup.hiUnset
                                    ? '設定なし'
                                    : `${fmtHeight(grp.stationSetup.hi)}m`
                                }`
                              : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {onEditStationGroup && grp.key !== 'unassigned' && (
                            <button
                              type="button"
                              onClick={() => setEditingStationGroupKey(grp.key)}
                              className="min-h-[28px] px-2 rounded bg-white hover:bg-amber-100 border border-[#CA8A04] text-[#92400E] text-[10.5px] font-extrabold whitespace-nowrap"
                            >
                              器械・後視を変更
                            </button>
                          )}
                          <span className="px-2 py-0.5 rounded bg-white border border-amber-300 font-mono text-[11px] font-extrabold text-amber-900">
                            {grp.observations.length}件
                          </span>
                        </div>
                      </div>

                      {grp.observations.length === 0 ? (
                        <div className="p-4 text-center text-slate-500 text-[11px]">
                          この器械点からの観測データはまだありません
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-200">
                          {grp.observations.map((o) => {
                            const matchedPt = o.pointId
                              ? points.find((p) => p.id === o.pointId)
                              : undefined;
                            return (
                              <div
                                key={o.id}
                                className="p-2.5 flex items-start justify-between gap-2 font-mono text-[11px]"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-950">
                                    <span>
                                      {o.targetName} [F{o.face} / {o.code || '観測'}]
                                    </span>
                                    <span className="text-slate-400">{o.timestamp}</span>
                                  </div>
                                  <div className="text-slate-600">
                                    HA {formatDMS(o.haRad)} · VA {formatDMS(o.vaRad)} · SD{' '}
                                    {fmtDist(o.sd)}m · HT{' '}
                                    {o.htUnset ? '設定なし' : `${fmtHeight(o.ht)}m`}
                                  </div>
                                  <div className="text-[#B45309]">
                                    HD {fmtDist(o.hd)}m · X {fmtCoord(o.x)} · Y{' '}
                                    {fmtCoord(o.y)}
                                    {showElevation && <> · Z {fmtHeight(o.z)}</>}
                                  </div>
                                  {o.offsetDetail && (
                                    <button
                                      type="button"
                                      onClick={() => setModalStationKey('special')}
                                      className="mt-1 min-h-[26px] px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[10px] font-sans font-extrabold text-[#92400E] inline-flex items-center gap-1 whitespace-nowrap"
                                    >
                                      <span>特殊観測 · {getOffsetMethodLabel(o.offsetDetail.method)} (元座標)</span>
                                    </button>
                                  )}
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {(onDeleteObservation || matchedPt) && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPendingConfirm({
                                          title: matchedPt
                                            ? `測点「${o.targetName}」を削除しますか？`
                                            : `観測データ「${o.targetName}」を削除しますか？`,
                                          description: matchedPt
                                            ? '座標点および紐づく観測データから削除されます。'
                                            : 'この観測レコードが観測簿から削除されます。',
                                          onConfirm: () => {
                                            if (matchedPt) {
                                              onDeletePoint(matchedPt.id);
                                            } else {
                                              onDeleteObservation?.(o.id);
                                            }
                                            setPendingConfirm(null);
                                          },
                                        })
                                      }
                                      aria-label={`${o.targetName}を削除`}
                                      className="min-h-[30px] min-w-[30px] rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 hover:text-red-600"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
              <div className="px-4 py-2.5 border-t border-slate-200 bg-white space-y-2 shrink-0">
                {stationExportNotice && (
                  <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-300 text-[11px] font-bold text-emerald-800 whitespace-normal break-words">
                    {stationExportNotice}
                  </div>
                )}
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={selectedCombineKeys.length === 0}
                    onClick={() => void handleExportCombinedModal('apa')}
                    className="min-h-[42px] rounded-xl bg-amber-100 hover:bg-amber-200 disabled:opacity-45 border border-[#CA8A04] text-slate-950 font-extrabold text-xs"
                  >
                    結合APA出力
                  </button>
                  <button
                    type="button"
                    disabled={selectedCombineKeys.length === 0}
                    onClick={() => void handleExportCombinedModal('csv')}
                    className="min-h-[42px] rounded-xl bg-[#047857] hover:bg-[#065F46] disabled:opacity-45 text-white font-bold text-xs"
                  >
                    結合観測CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStationExportNotice(null);
                      setShowStationObsModal(false);
                    }}
                    className="min-h-[42px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-sm"
                  >
                    閉じる
                  </button>
                </div>
              </div>
          </div>
        );
      })()}

      {editingStationGroupKey && onEditStationGroup && (() => {
        const stGroups = buildStationGroups({
          station,
          stationHistory,
          observations,
          points,
        });
        const targetGrp = stGroups.find((g) => g.key === editingStationGroupKey);
        if (!targetGrp) return null;
        return (
          <StationRetroactiveEditModal
            group={targetGrp}
            points={points}
            coordDecimals={coordDecimals}
            onApply={(params) => {
              onEditStationGroup(params);
              setEditingStationGroupKey(null);
            }}
            onClose={() => setEditingStationGroupKey(null)}
          />
        );
      })()}

      <ConfirmDialog
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title ?? ''}
        description={pendingConfirm?.description}
        onConfirm={() => pendingConfirm?.onConfirm()}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
};
