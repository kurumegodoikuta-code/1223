import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  CheckCircle2,
  Crosshair,
  Download,
  List,
  Map as MapIcon,
  Menu,
  Navigation,
  Plus,
  RotateCcw,
  Ruler,
  Save,
  Trash2,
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
  ElevationUnificationConfig,
  JobPhoto,
  MapOverlayConfig,
  PrismPreset,
  RawObservation,
  S5Telemetry,
  SoundSettings,
  StationOverlapConfig,
  StationOverlapLinkEntry,
  StationSetup,
  SurveyJob,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {ElevationUnificationPanel} from './ElevationUnificationPanel';
import {RadialCrossStudio} from './RadialCrossStudio';
import {computeSequentialMerge} from '../utils/elevationUnification';
import {
  calcAzimuthAndDist,
  calcPointFromPolar,
  DEFAULT_POINT_PREFIX_PRESETS,
  DEFAULT_RADIAL_POINT_KINDS,
  degToRad,
  formatDMS,
  normalizeRad,
  radToDeg,
  resolveUniquePointName,
  stepPointName,
} from '../utils/surveyMath';
import {triggerFileDownload} from '../utils/simaExchange';
import {
  applyRule,
  fmtCoord,
  fmtDist,
  fmtHeight,
  getActiveCalc,
  roundDecimal,
} from '../utils/rounding';
import {
  hasPointElevation,
  isHashNamedPoint,
  isObservedSurveyPoint,
} from '../utils/pointVisibility';
import {SurveyPlanMap} from './SurveyPlanMap';
import {
  PreviewMeasureResult,
  VerifyBacksightInfo,
} from './MeasureTopoPanel';
import {RetroactiveStationEditParams} from '../utils/stationGroups';
import {normalizeShutterConfig} from '../utils/remoteShutter';
import {playErrorBeep, playSuccessBeep} from '../utils/soundEngine';
import {
  IconCrossIllust,
  IconLongitudinalIllust,
  IconMoveStationIllust,
  IconRadialCrossIllust,
  IconStationSetupIllust,
} from './SokurimoIcons';

interface CrossSectionPanelProps {
  jobName: string;
  points: SurveyPoint[];
  lines?: SurveyLine[];
  observations?: RawObservation[];
  station: StationSetup;
  stationHistory?: StationSetup[];
  telemetry: S5Telemetry;
  simPrism?: {x: number; y: number; z: number};
  scaleFactor: number;
  selectedPrism: PrismPreset;
  ht: number;
  htUnset?: boolean;
  records: CrossSectionRecord[];
  backsightToleranceMm?: number;
  isSimulator?: boolean;
  zone?: number;
  curvatureRefraction?: boolean;
  backgroundMap?: BackgroundMapType;
  onChangeBackgroundMap?: (bg: BackgroundMapType) => void;
  mapOverlay?: MapOverlayConfig | null;
  onMoveSimPrism?: (x: number, y: number, z?: number) => void;
  onTurnToPoint?: (pt: SurveyPoint) => void;
  onMeasureSingle: () => Promise<S5Telemetry>;
  onCancelMeasure?: (silent?: boolean) => void;
  onReleaseTracking?: () => Promise<boolean | void> | void;
  onOpenDecimalSettings?: () => void;
  onOpenStationSetup: () => void;
  onOpenTargetConfig?: () => void;
  onApplyStation?: (setup: StationSetup) => void;
  onSaveRecord: (rec: CrossSectionRecord) => void;
  onDeleteRecord: (id: string) => void;
  persistedScreen?: 'hub' | 'work';
  onChangePersistedScreen?: (s: 'hub' | 'work') => void;
  persistedMode?: CrossSectionRecord['mode'];
  onChangePersistedMode?: (m: CrossSectionRecord['mode']) => void;
  persistedSamples?: CrossSectionSample[];
  onChangePersistedSamples?: React.Dispatch<React.SetStateAction<CrossSectionSample[]>>;
  radialPointKinds?: string[];
  defaultSampleName?: string;
  onRequestInternalNav?: (label: string, action: () => void) => void;
  soundSettings?: SoundSettings;
  pendingOverlapAfterMove?: boolean;
  onConsumePendingOverlap?: () => void;
  // Pass-through props for MeasureTopoPanel-compatible radial cross-section observation
  allPointsForNaming?: SurveyPoint[];
  totalPointCount?: number;
  hiddenPointCount?: number;
  showHashPoints?: boolean;
  onOpenPointVisibility?: () => void;
  memos?: CadMemo[];
  structures?: CadStructure[];
  recentPoints?: SurveyPoint[];
  coordDecimals?: 3 | 4;
  defaultTwoFace?: boolean;
  twoFaceToleranceSec?: number;
  tiltToleranceSec?: number;
  showElectronicLevel?: boolean;
  isFtConnect?: boolean;
  onOpenElectronicLevel?: () => void;
  obsResultAutoClose1s?: boolean;
  onChangeObsResultAutoClose1s?: (val: boolean) => void;
  shutterConfig?: BluetoothShutterConfig;
  nextPointName?: string;
  onChangeNextPointName?: (name: string) => void;
  onChangeHt?: (ht: number, htUnset?: boolean) => void;
  onSetEdmMode?: (mode: EdmMode) => void;
  onHSetZero?: (targetHaDeg?: number) => void;
  onMoveStation?: () => void;
  onMoveStationToPoint?: (pt: SurveyPoint) => void;
  photos?: JobPhoto[];
  onOpenCamera?: () => void;
  onOpenCameraForPoint?: (pt: SurveyPoint) => void;
  onUnlinkPointPhotos?: (pt: SurveyPoint) => void;
  onPreviewMeasure?: (params: {
    pointName: string;
    code: string;
    twoFace: boolean;
    dimension: '2D' | '3D';
    obsMode?: 'HV' | 'HD' | 'SD';
    offsetOut?: number;
    offsetRight?: number;
    offsetZ?: number;
  }) => Promise<PreviewMeasureResult>;
  onMeasureAndStore?: (params: {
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
    preMeasured?: {meas1: S5Telemetry; meas2?: S5Telemetry};
    preComputedCoord?: {x: number; y: number; z: number};
    shouldAbortStore?: () => boolean;
  }) => Promise<RawObservation | undefined>;
  getLatestTelemetry?: () => S5Telemetry;
  onUndoMeasuredObs?: (params: {
    obsId: string;
    pointId?: string;
    restorePointName: string;
    extraPointId?: string;
  }) => void;
  onDeletePoint?: (id: string) => void;
  onDeleteObservation?: (obsId: string) => void;
  onEditStationGroup?: (params: RetroactiveStationEditParams) => void;
  pointPrefixPresets?: string[];
  featureCodes?: string[];
  codePrefixLinks?: Record<string, string>;
  linkCodePrefixEnabled?: boolean;
  defaultObsPointName?: string;
  perPrefixNumbering?: boolean;
  avoidDuplicatePointName?: boolean;
  onChangeCodePrefixLinks?: (links: Record<string, string>) => void;
  onChangeLinkCodePrefixEnabled?: (enabled: boolean) => void;
  onChangePerPrefixNumbering?: (enabled: boolean) => void;
  onChangeAvoidDuplicatePointName?: (enabled: boolean) => void;
  verifyBacksight?: VerifyBacksightInfo | null;
  onSkipVerifyBacksight?: () => void;
  onAdjustPointsZ?: (deltaZ: number, pointIds?: string[]) => void;
  onAdjustStationGroupZ?: (params: {
    deltaZ: number;
    targetSessionId?: string;
    targetStationName?: string;
    pointIds?: string[];
    excludePointIds?: string[];
    adjustStationZ?: boolean;
  }) => void;
  onAdjustStationsBatchZ?: (
    adjustments: Array<{
      deltaZ: number;
      targetSessionId?: string;
      targetStationName?: string;
      pointIds?: string[];
      excludePointIds?: string[];
      adjustStationZ?: boolean;
      exactStationZ?: number;
      allSamples?: boolean;
    }>
  ) => void;
  stationOverlapConfigs?: Record<string, StationOverlapConfig>;
  onChangeStationOverlapConfigs?: (configs: Record<string, StationOverlapConfig>) => void;
  activeJob?: SurveyJob;
  elevationUnification?: ElevationUnificationConfig;
  onChangeElevationUnification?: (config: ElevationUnificationConfig) => void;
  onShowTopNotice?: (text: string | null, tone?: 'ok' | 'warn' | 'error', durationMs?: number) => void;
}

type RadialAxisMode = 'auto' | 'azimuth' | 'hd';
type CandidateTab = 'all' | 'samples' | 'points';
type OverlapPickMode = 'measure' | 'pair';
type PairAlignScope = 'station_group' | 'point_only' | 'all_samples';

interface KbmDatumState {
  targetType: 'sample' | 'station' | 'point';
  targetId: string;
  pointName: string;
  benchmarkZ: number;
  appliedDeltaZ: number;
}

interface OverlapCandidate {
  id: string;
  source: 'sample' | 'recsample' | 'point';
  pointEntityId: string;
  name: string;
  kind?: string;
  x: number;
  y: number;
  z: number;
  offsetM?: number;
  stationSessionId?: string;
  stationName?: string;
  stationKey?: string;
  subLabel: string;
}

interface StationSessionChainItem {
  key: string;
  sessionId?: string;
  stationName: string;
  stationX: number;
  stationY: number;
  stationZ: number;
  hi: number;
  hiUnset?: boolean;
  effStationZ: number;
  backsightZeroOffsetRad: number;
  isCurrent: boolean;
  orderIndex: number;
  pointCount: number;
  setupAt?: string;
  backsightName?: string;
}

interface OverlapObservation {
  id: string;
  mode?: 'measure' | 'pair';
  pointId: string;
  pointEntityId: string;
  pointName: string;
  source: 'sample' | 'recsample' | 'point';
  x: number;
  y: number;
  z: number;
  refStationKey?: string;
  refStationName?: string;
  targetCandId?: string;
  targetPointEntityId?: string;
  targetPointName?: string;
  targetPointX?: number;
  targetPointY?: number;
  targetPointZ?: number;
  targetStationSessionId?: string;
  targetStationName?: string;
  haRad: number;
  vaRad: number;
  sd: number;
  ht: number;
  ppm: number;
  rawZBeforeAdjust: number;
  deltaZM: number;
  adjustedStationZ: number;
  excluded?: boolean;
  createdPointName: string;
  createdKind: string;
}

interface OverlapAnalysis {
  activeObs: OverlapObservation[];
  excludedCount: number;
  avgStationZ: number;
  avgDeltaZM: number;
  zSpreadMm: number;
  maxAbsDz: number;
  withinTol: boolean;
  outlierIds: string[];
  suspectIds: string[];
  ambiguousTwoPointDiscrepancy: boolean;
  allScattered: boolean;
  perObsDeviationMm: Record<string, number>;
  warningTitle: string | null;
  warningDetail: string | null;
  cleanAvgStationZ: number | null;
}

function analyzeOverlapObservations(
  obsList: OverlapObservation[],
  tolMm: number
): OverlapAnalysis | null {
  const activeObs = obsList.filter((o) => !o.excluded);
  if (activeObs.length === 0) return null;

  const excludedCount = obsList.length - activeObs.length;
  const stationZs = activeObs.map((o) => o.adjustedStationZ);
  const avgStationZ = stationZs.reduce((sum, z) => sum + z, 0) / stationZs.length;
  const avgDeltaZM =
    activeObs.reduce((sum, o) => sum + o.deltaZM, 0) / activeObs.length;

  const minZ = Math.min(...stationZs);
  const maxZ = Math.max(...stationZs);
  const zSpreadMm = Math.round((maxZ - minZ) * 1000 * 10) / 10;
  const maxAbsDz = Math.max(...stationZs.map((z) => Math.abs(z - avgStationZ)));
  const withinTol = activeObs.length === 1 || zSpreadMm <= tolMm;

  let refZ = avgStationZ;
  let outlierIds: string[] = [];
  let suspectIds: string[] = [];
  let ambiguousTwoPointDiscrepancy = false;
  let allScattered = false;
  let warningTitle: string | null = null;
  let warningDetail: string | null = null;
  let cleanAvgStationZ: number | null = null;

  if (!withinTol) {
    if (activeObs.length === 2) {
      ambiguousTwoPointDiscrepancy = true;
      suspectIds = activeObs.map((o) => o.id);
      warningTitle = 'ダブり点2点の高さ較差が許容差を超えています';
      warningDetail = `「${activeObs[0].pointName}」と「${activeObs[1].pointName}」の較差が ${zSpreadMm.toFixed(1)}mm（許容 ${tolMm}mm）あります。どちらかが異常点の可能性があります。3点目を観測して特定するか視準・点を確認してください。`;
    } else {
      // activeObs.length >= 3: find largest consistent cluster within tolMm
      const tolM = Math.max(0.0005, tolMm / 1000);
      const sorted = [...activeObs].sort(
        (a, b) => a.adjustedStationZ - b.adjustedStationZ
      );
      const midIdx = Math.floor(sorted.length / 2);
      const overallMedianZ =
        sorted.length % 2 === 1
          ? sorted[midIdx].adjustedStationZ
          : (sorted[midIdx - 1].adjustedStationZ + sorted[midIdx].adjustedStationZ) / 2;

      let bestCluster: OverlapObservation[] = [];
      let bestSpan = Infinity;
      let bestDistFromMedian = Infinity;

      for (let i = 0; i < sorted.length; i++) {
        let j = i;
        while (
          j + 1 < sorted.length &&
          sorted[j + 1].adjustedStationZ - sorted[i].adjustedStationZ <= tolM
        ) {
          j++;
        }
        const slice = sorted.slice(i, j + 1);
        const span =
          slice[slice.length - 1].adjustedStationZ - slice[0].adjustedStationZ;
        const centerZ =
          slice.reduce((s, o) => s + o.adjustedStationZ, 0) / slice.length;
        const distFromMed = Math.abs(centerZ - overallMedianZ);
        if (
          slice.length > bestCluster.length ||
          (slice.length === bestCluster.length &&
            (span < bestSpan - 1e-9 ||
              (Math.abs(span - bestSpan) <= 1e-9 &&
                distFromMed < bestDistFromMedian)))
        ) {
          bestCluster = slice;
          bestSpan = span;
          bestDistFromMedian = distFromMed;
        }
      }

      if (bestCluster.length >= 2) {
        const clusterIds = new Set(bestCluster.map((o) => o.id));
        const clusterMeanZ =
          bestCluster.reduce((s, o) => s + o.adjustedStationZ, 0) /
          bestCluster.length;
        refZ = clusterMeanZ;
        cleanAvgStationZ = clusterMeanZ;
        const outlierObs = activeObs.filter((o) => !clusterIds.has(o.id));
        outlierIds = outlierObs.map((o) => o.id);
        suspectIds = outlierIds;
        const outlierSummary = outlierObs
          .map((o) => {
            const diffMm = (o.adjustedStationZ - clusterMeanZ) * 1000;
            return `「${o.pointName}」(${diffMm >= 0 ? '+' : ''}${diffMm.toFixed(1)}mm)`;
          })
          .join('・');
        const goodNames = bestCluster.map((c) => c.pointName).join('・');
        warningTitle = 'おかしいダブり点があります';
        warningDetail = `${outlierSummary} が他点（${goodNames}）の基準と大きくズレています（最大較差 ${zSpreadMm.toFixed(1)}mm / 許容 ${tolMm}mm）。除外または再観測してください。`;
      } else {
        allScattered = true;
        refZ = overallMedianZ;
        suspectIds = activeObs
          .filter((o) => Math.abs(o.adjustedStationZ - overallMedianZ) * 1000 > tolMm / 2)
          .map((o) => o.id);
        if (suspectIds.length === 0) {
          suspectIds = activeObs.map((o) => o.id);
        }
        warningTitle = '複数のダブり点に大きなバラつきがあります';
        warningDetail = `最大較差が ${zSpreadMm.toFixed(1)}mm（許容 ${tolMm}mm）あり一致する組がありません。目標高HT・視準・基準点の高さをご確認ください。`;
      }
    }
  }

  const perObsDeviationMm: Record<string, number> = {};
  for (const o of obsList) {
    perObsDeviationMm[o.id] = Math.round((o.adjustedStationZ - refZ) * 1000 * 10) / 10;
  }

  return {
    activeObs,
    excludedCount,
    avgStationZ,
    avgDeltaZM,
    zSpreadMm,
    maxAbsDz,
    withinTol,
    outlierIds,
    suspectIds,
    ambiguousTwoPointDiscrepancy,
    allScattered,
    perObsDeviationMm,
    warningTitle,
    warningDetail,
    cleanAvgStationZ,
  };
}

const MODE_LABELS: Record<CrossSectionRecord['mode'], string> = {
  longitudinal: '縦断観測',
  cross: '横断観測',
  radial_cross: '放射横断観測',
};

const BACKGROUND_MAP_OPTIONS: Array<{id: BackgroundMapType; label: string}> = [
  {id: 'grid', label: '白紙(グリッド)'},
  {id: 'gsi_pale', label: '地理院 淡色'},
  {id: 'gsi_std', label: '地理院 標準'},
  {id: 'gsi_photo', label: '地理院 航空写真'},
  {id: 'gsi_blank', label: '地理院 白地図'},
  {id: 'osm', label: 'OSM地図'},
];

const MODE_BADGES: Record<CrossSectionRecord['mode'], string> = {
  longitudinal: '縦断',
  cross: '横断',
  radial_cross: '放射横断',
};

function stepSampleName(current: string, existingNames: Set<string> | CrossSectionSample[]): string {
  const used =
    existingNames instanceof Set
      ? existingNames
      : new Set(existingNames.map((s) => s.pointName));
  const m = current.match(/^(.*?)(\d+)$/);
  const prefix = m ? m[1] : current;
  let num = m ? parseInt(m[2], 10) + 1 : 1;
  const width = m ? m[2].length : 1;
  let candidate = `${prefix}${String(num).padStart(width, '0')}`;
  while (used.has(candidate)) {
    num += 1;
    candidate = `${prefix}${String(num).padStart(width, '0')}`;
  }
  return candidate;
}

export const CrossSectionPanel: React.FC<CrossSectionPanelProps> = ({
  jobName,
  points,
  lines = [],
  observations = [],
  station,
  stationHistory = [],
  telemetry,
  simPrism,
  scaleFactor,
  selectedPrism,
  ht,
  htUnset = true,
  records,
  backsightToleranceMm = 15,
  isSimulator = false,
  zone = 2,
  curvatureRefraction = true,
  backgroundMap = 'gsi_pale',
  onChangeBackgroundMap,
  mapOverlay = null,
  onMoveSimPrism,
  onTurnToPoint,
  onMeasureSingle,
  onCancelMeasure,
  onReleaseTracking,
  onOpenDecimalSettings,
  onOpenStationSetup,
  onOpenTargetConfig,
  onApplyStation,
  onSaveRecord,
  onDeleteRecord,
  persistedScreen,
  onChangePersistedScreen,
  persistedMode,
  onChangePersistedMode,
  persistedSamples,
  onChangePersistedSamples,
  radialPointKinds,
  defaultSampleName = 'C1',
  onRequestInternalNav,
  soundSettings,
  pendingOverlapAfterMove = false,
  onConsumePendingOverlap,
  allPointsForNaming,
  totalPointCount,
  hiddenPointCount,
  showHashPoints = false,
  onOpenPointVisibility,
  memos = [],
  structures = [],
  recentPoints = [],
  coordDecimals = 3,
  defaultTwoFace = false,
  twoFaceToleranceSec = 20,
  tiltToleranceSec = 30,
  showElectronicLevel = true,
  isFtConnect = false,
  onOpenElectronicLevel,
  obsResultAutoClose1s = false,
  onChangeObsResultAutoClose1s,
  shutterConfig = normalizeShutterConfig(undefined),
  nextPointName = 'P101',
  onChangeNextPointName,
  onChangeHt,
  onSetEdmMode,
  onHSetZero,
  onMoveStation,
  onMoveStationToPoint,
  photos = [],
  onOpenCamera,
  onOpenCameraForPoint,
  onUnlinkPointPhotos,
  onPreviewMeasure,
  onMeasureAndStore,
  getLatestTelemetry,
  onUndoMeasuredObs,
  onDeletePoint,
  onDeleteObservation,
  onEditStationGroup,
  pointPrefixPresets,
  featureCodes,
  codePrefixLinks,
  linkCodePrefixEnabled,
  defaultObsPointName,
  perPrefixNumbering,
  avoidDuplicatePointName,
  onChangeCodePrefixLinks,
  onChangeLinkCodePrefixEnabled,
  onChangePerPrefixNumbering,
  onChangeAvoidDuplicatePointName,
  verifyBacksight = null,
  onSkipVerifyBacksight,
  onAdjustPointsZ,
  onAdjustStationGroupZ,
  onAdjustStationsBatchZ,
  stationOverlapConfigs: externalOverlapConfigs,
  onChangeStationOverlapConfigs,
  activeJob,
  elevationUnification,
  onChangeElevationUnification,
  onShowTopNotice,
}) => {
  const effectiveRadialKinds = useMemo(() => {
    const base =
      radialPointKinds && radialPointKinds.length > 0
        ? radialPointKinds
        : DEFAULT_RADIAL_POINT_KINDS;
    return base.includes('任意') ? base : [...base, '任意'];
  }, [radialPointKinds]);
  const [internalScreen, setInternalScreen] = useState<'hub' | 'work'>('hub');
  const [workView, setWorkView] = useState<'profile' | 'map'>('profile');
  const [internalMode, setInternalMode] = useState<CrossSectionRecord['mode']>('cross');
  const [stationLabel, setStationLabel] = useState('NO.0+10.0');
  const [chainageM, setChainageM] = useState('10.000');
  const [bpId, setBpId] = useState<string>(points[0]?.id ?? '');
  const [epId, setEpId] = useState<string>(points[1]?.id ?? points[0]?.id ?? '');

  // Radial Cross-Section specific controls
  const [radialAxisMode, setRadialAxisMode] = useState<RadialAxisMode>('auto');
  const [radialCenterId, setRadialCenterId] = useState<string>('__station__');
  const [radialAzDeg, setRadialAzDeg] = useState<string>('90.000');
  const [radialMapLabelMode, setRadialMapLabelMode] = useState<'name' | 'elevation'>(() => {
    try {
      const saved = window.localStorage.getItem('s5_radial_map_label_mode_v1');
      if (saved === 'elevation' || saved === 'name') return saved;
    } catch {
      // ignore
    }
    return 'name';
  });
  const handleChangeRadialMapLabelMode = (nextMode: 'name' | 'elevation') => {
    setRadialMapLabelMode(nextMode);
    try {
      window.localStorage.setItem('s5_radial_map_label_mode_v1', nextMode);
    } catch {
      // ignore
    }
  };
  const [sectionOrigin, setSectionOrigin] = useState<{
    name: string;
    x: number;
    y: number;
  } | null>(null);

  const [internalSamples, setInternalSamples] = useState<CrossSectionSample[]>([]);

  const screen = persistedScreen ?? internalScreen;
  const setScreen = onChangePersistedScreen ?? setInternalScreen;
  const mode = persistedMode ?? internalMode;
  const setMode = onChangePersistedMode ?? setInternalMode;
  const samples = persistedSamples ?? internalSamples;
  const setSamples = onChangePersistedSamples ?? setInternalSamples;

  const [poleVOffset, setPoleVOffset] = useState('0.000');
  const [poleHOffset, setPoleHOffset] = useState('0.000');
  const [sampleName, setSampleName] = useState(defaultSampleName || 'C1');
  const [sampleKind, setSampleKind] = useState<string>(
    effectiveRadialKinds.find((k) => k !== '任意') ?? 'CB天'
  );
  const [customKindText, setCustomKindText] = useState<string>('');
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!onShowTopNotice || !notice) return;
    onShowTopNotice(notice, 'ok', 2600);
  }, [notice, onShowTopNotice]);

  useEffect(() => {
    if (!onShowTopNotice || !errorMsg) return;
    onShowTopNotice(errorMsg, 'error', 3600);
  }, [errorMsg, onShowTopNotice]);

  // Overlap Point Observation & Height-Only Adjustment (ダブり点観測) state
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [showMoveModal, setShowMoveModal] = useState(false);
  const [showUnificationModal, setShowUnificationModal] = useState(false);
  const [localUnificationConfig, setLocalUnificationConfig] = useState<
    ElevationUnificationConfig | undefined
  >(undefined);
  const seqMerge = useMemo(() => {
    const tmpJob: SurveyJob = activeJob ?? {
      id: 'tmp_job',
      name: jobName,
      zone: zone ?? 9,
      scaleFactor,
      createdAt: '',
      points,
      lines: lines ?? [],
      observations: observations ?? [],
      inspections: [],
      station,
      stationHistory,
      photos: photos ?? [],
      traverseHistory: [],
      tieHistory: [],
      crossSections: records,
    };
    return computeSequentialMerge(
      tmpJob,
      elevationUnification ?? localUnificationConfig,
      samples
    );
  }, [
    activeJob,
    jobName,
    zone,
    scaleFactor,
    points,
    lines,
    observations,
    station,
    stationHistory,
    photos,
    records,
    elevationUnification,
    localUnificationConfig,
    samples,
  ]);
  const mapPointColorOverrides = useMemo(
    () => (seqMerge.stations.length >= 2 ? seqMerge.pointColorOverrides : undefined),
    [seqMerge]
  );
  const [hiddenMapStationKeys, setHiddenMapStationKeys] = useState<string[]>([]);
  const [hideNoElevation, setHideNoElevation] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('s5_xs_hide_no_elev_v1') === '1';
    } catch {
      return false;
    }
  });
  const [hideObservedPoints, setHideObservedPoints] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('s5_xs_hide_obs_v1') === '1';
    } catch {
      return false;
    }
  });
  const handleToggleHideNoElevation = () => {
    setHideNoElevation((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('s5_xs_hide_no_elev_v1', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };
  const handleToggleHideObservedPoints = () => {
    setHideObservedPoints((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('s5_xs_hide_obs_v1', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    setHiddenMapStationKeys([]);
  }, [activeJob?.id]);

  const hiddenMapStationKeySet = useMemo(
    () => new Set(hiddenMapStationKeys),
    [hiddenMapStationKeys]
  );

  // Drop stale hidden keys if station list changes (e.g., station deleted)
  useEffect(() => {
    if (hiddenMapStationKeys.length === 0) return;
    const valid = new Set(seqMerge.stations.map((s) => s.key));
    const filtered = hiddenMapStationKeys.filter((k) => valid.has(k));
    if (filtered.length !== hiddenMapStationKeys.length) {
      setHiddenMapStationKeys(filtered);
    }
  }, [seqMerge.stations, hiddenMapStationKeys]);

  const stationLookupMaps = useMemo(() => {
    const keySet = new Set<string>();
    const keyByName = new Map<string, string>();
    for (const s of seqMerge.stations) {
      keySet.add(s.key);
      if (s.name && !keyByName.has(s.name)) {
        keyByName.set(s.name, s.key);
      }
    }
    const keyByPointId = new Map<string, string>();
    for (const co of seqMerge.correctedObservations) {
      if (co.pointId && !keyByPointId.has(co.pointId)) {
        keyByPointId.set(co.pointId, co.stationKey);
      }
    }
    return {keySet, keyByName, keyByPointId};
  }, [seqMerge.stations, seqMerge.correctedObservations]);

  const resolveStationKeyForPoint = (pt: SurveyPoint): string | null => {
    const byObs = stationLookupMaps.keyByPointId.get(pt.id);
    if (byObs) return byObs;
    if (pt.stationSessionId && stationLookupMaps.keySet.has(pt.stationSessionId)) {
      return pt.stationSessionId;
    }
    if (pt.stationName) {
      const byName = stationLookupMaps.keyByName.get(pt.stationName);
      if (byName) return byName;
    }
    if (pt.type === 'station' && pt.name) {
      const byStName = stationLookupMaps.keyByName.get(pt.name);
      if (byStName) return byStName;
    }
    return null;
  };

  const resolveStationKeyForSample = (
    sample: CrossSectionSample,
    fallbackSessionId?: string,
    fallbackStationName?: string
  ): string | null => {
    const sid = sample.stationSessionId || fallbackSessionId;
    if (sid && stationLookupMaps.keySet.has(sid)) return sid;
    const sName = sample.stationName || fallbackStationName;
    if (sName) {
      const byName = stationLookupMaps.keyByName.get(sName);
      if (byName) return byName;
    }
    if (sample.pointId) {
      const byPt = stationLookupMaps.keyByPointId.get(sample.pointId);
      if (byPt) return byPt;
    }
    return null;
  };

  const toggleMapStationVisibility = (stationKey: string) => {
    setHiddenMapStationKeys((prev) =>
      prev.includes(stationKey)
        ? prev.filter((k) => k !== stationKey)
        : [...prev, stationKey]
    );
  };

  const [isPickingOverlapFromMap, setIsPickingOverlapFromMap] = useState(false);
  const [overlapPickMode, setOverlapPickMode] = useState<OverlapPickMode>('measure');
  const [pairRefCandId, setPairRefCandId] = useState<string | null>(null);
  const [pairTargetCandId, setPairTargetCandId] = useState<string | null>(null);
  const [pairActiveSlot, setPairActiveSlot] = useState<'ref' | 'target'>('ref');
  const [pairAlignScope, setPairAlignScope] = useState<PairAlignScope>('station_group');
  const [activeMapOverlapCandId, setActiveMapOverlapCandId] = useState<string | null>(null);
  const [mapOverlapPromptBanner, setMapOverlapPromptBanner] = useState<string | null>(null);
  const [prioritizedOverlapId, setPrioritizedOverlapId] = useState<string | null>(null);
  const [mapPickedNotice, setMapPickedNotice] = useState<string | null>(null);
  const [alignExistingSamples, setAlignExistingSamples] = useState<boolean>(false);
  const [appendOverlapSample, setAppendOverlapSample] = useState<boolean>(false);
  const [confirmOutlierOverride, setConfirmOutlierOverride] = useState<boolean>(false);
  const [candidateTab, setCandidateTab] = useState<CandidateTab>('all');
  const [stationFilterKey, setStationFilterKey] = useState<string>('all');
  const [targetStationKey, setTargetStationKey] = useState<string>('');
  const [nearbyMapOverlapCandIds, setNearbyMapOverlapCandIds] = useState<string[]>([]);
  const [internalOverlapConfigs, setInternalOverlapConfigs] = useState<
    Record<string, StationOverlapConfig>
  >({});
  const effectiveOverlapConfigs = externalOverlapConfigs ?? internalOverlapConfigs;
  const updateOverlapConfigs = (
    updater:
      | Record<string, StationOverlapConfig>
      | ((prev: Record<string, StationOverlapConfig>) => Record<string, StationOverlapConfig>)
  ) => {
    const next =
      typeof updater === 'function' ? updater(effectiveOverlapConfigs) : updater;
    if (onChangeStationOverlapConfigs) {
      onChangeStationOverlapConfigs(next);
    } else {
      setInternalOverlapConfigs(next);
    }
  };
  const [overlapHtInput, setOverlapHtInput] = useState(() => fmtHeight(ht));
  const [overlapHtUnset, setOverlapHtUnset] = useState<boolean>(htUnset);
  const [selectedOverlapIds, setSelectedOverlapIds] = useState<string[]>([]);
  const [overlapObsList, setOverlapObsList] = useState<OverlapObservation[]>([]);
  const [moveHistory, setMoveHistory] = useState<string[]>([]);
  const [moveError, setMoveError] = useState<string | null>(null);
  const pendingOverlapHandledRef = useRef(false);
  const lastMapPickGuardRef = useRef<{id: string; ts: number}>({id: '', ts: 0});

  // KBM Benchmark Elevation Datum state (測点をKBMにして高さ基準にする)
  const [kbmState, setKbmState] = useState<KbmDatumState | null>(null);
  const [showKbmModal, setShowKbmModal] = useState(false);
  const [kbmTargetType, setKbmTargetType] = useState<'sample' | 'station' | 'point'>('sample');
  const [kbmTargetId, setKbmTargetId] = useState<string>('');
  const [kbmValueInput, setKbmValueInput] = useState<string>('10.00');
  const [kbmHtInput, setKbmHtInput] = useState<string>(() => fmtHeight(ht));
  const [inspectedMapPointId, setInspectedMapPointId] = useState<string | null>(null);
  const [radialPlotViewSeq, setRadialPlotViewSeq] = useState<number>(0);

  const isStationReady = station.isOriented && station.setupConfirmed !== false;

  const radialDefaultBase =
    defaultSampleName && defaultSampleName !== 'C1' ? defaultSampleName : 'R1';
  const [radialInputName, setRadialInputName] = useState<string>(() =>
    resolveUniquePointName(radialDefaultBase, allPointsForNaming ?? points, 1).name
  );
  const [radialSelectedCode, setRadialSelectedCode] = useState<string>(
    () => effectiveRadialKinds.find((k) => k !== '任意') ?? 'CB天'
  );
  const radialLastVerifyKeyRef = useRef<string | null>(null);
  const radialLastVerifyTargetRef = useRef<string | null>(null);
  const radialResumeNameRef = useRef<string>(radialInputName);

  const radialPrefixPresets = useMemo(() => {
    const base =
      pointPrefixPresets && pointPrefixPresets.length > 0
        ? pointPrefixPresets
        : DEFAULT_POINT_PREFIX_PRESETS;
    const extra = ['R', 'C'].filter((p) => !base.includes(p));
    return [...extra, ...base];
  }, [pointPrefixPresets]);

  useEffect(() => {
    if (mode !== 'radial_cross') return;
    if (verifyBacksight && isStationReady && verifyBacksight.backsightName?.trim()) {
      const raw = verifyBacksight.backsightName.trim();
      const target = raw.endsWith('#') ? raw : `${raw}#`;
      const key = `${verifyBacksight.stationSessionId || ''}::${target}`;
      if (radialLastVerifyKeyRef.current !== key) {
        radialLastVerifyKeyRef.current = key;
        radialLastVerifyTargetRef.current = target;
        setRadialInputName(target);
      }
      return;
    }
    if (radialLastVerifyTargetRef.current) {
      const prevTarget = radialLastVerifyTargetRef.current;
      radialLastVerifyKeyRef.current = null;
      radialLastVerifyTargetRef.current = null;
      setRadialInputName((cur) =>
        cur.trim() === prevTarget
          ? resolveUniquePointName(
              radialResumeNameRef.current || radialDefaultBase,
              allPointsForNaming ?? points,
              1
            ).name
          : cur
      );
    }
  }, [mode, verifyBacksight, isStationReady, radialDefaultBase, allPointsForNaming, points]);

  const storeDistValue = (v: number): number => {
    const c = getActiveCalc();
    return c.coordMode === 'round'
      ? applyRule(v, c.distance, c)
      : roundDecimal(v, Math.max(4, c.distance.digits), c.distance.method);
  };
  const storeHeightValue = (v: number): number => {
    const c = getActiveCalc();
    return c.coordMode === 'round'
      ? applyRule(v, c.height, c)
      : roundDecimal(v, Math.max(4, c.height.digits), c.height.method);
  };
  const storeCoordValue = (v: number): number => {
    const c = getActiveCalc();
    return c.coordMode === 'round'
      ? applyRule(v, c.coord, c)
      : roundDecimal(v, Math.max(4, c.coord.digits), c.coord.method);
  };

  const resolvedSampleKind =
    mode === 'radial_cross'
      ? sampleKind === '任意'
        ? customKindText.trim()
        : sampleKind
      : '';

  const bp = points.find((p) => p.id === bpId) ?? points[0] ?? null;
  const ep = points.find((p) => p.id === epId) ?? points[1] ?? points[0] ?? null;

  const alignment = useMemo(() => {
    if (!bp || !ep || bp.id === ep.id) return null;
    return calcAzimuthAndDist(bp.x, bp.y, bp.z, ep.x, ep.y, ep.z);
  }, [bp, ep]);

  // Overlap candidate list: observed section points (current + saved records) & job points
  const obsByPointId = useMemo(() => {
    const m = new Map<string, RawObservation>();
    for (const o of observations) {
      if (o.pointId && !m.has(o.pointId)) m.set(o.pointId, o);
    }
    return m;
  }, [observations]);

  const getStationKey = (sid?: string, sname?: string): string => {
    if (sid) return sid;
    if (sname) return `name:${sname}`;
    return '';
  };

  const currentStationKey =
    getStationKey(station.sessionId, station.stationName) || '__current_station__';

  const sampleCandidates = useMemo<OverlapCandidate[]>(() => {
    const ptMap = new Map(points.map((p) => [p.id, p]));
    const seenPointIds = new Set<string>();
    const parseNoteStation = (note?: string) => {
      if (!note) return undefined;
      const m = note.match(/ST:([^·\s]+)/);
      return m ? m[1] : undefined;
    };
    const current = samples.map((s) => {
      const linkedPt = s.pointId ? ptMap.get(s.pointId) : undefined;
      const linkedObs = s.pointId ? obsByPointId.get(s.pointId) : undefined;
      if (s.pointId) seenPointIds.add(s.pointId);
      const effZ = linkedPt ? linkedPt.z : s.elevationZ;
      const stSid =
        linkedPt?.stationSessionId ?? linkedObs?.stationSessionId ?? s.stationSessionId;
      const stName =
        linkedPt?.stationName ??
        linkedObs?.stationName ??
        s.stationName ??
        parseNoteStation(s.note);
      const stKey = getStationKey(stSid, stName);
      return {
        id: `sample:${s.id}`,
        source: 'sample' as const,
        pointEntityId: s.pointId ?? `xs_pt_${s.id}`,
        name: s.pointName,
        kind: s.kind,
        x: linkedPt ? linkedPt.x : s.x,
        y: linkedPt ? linkedPt.y : s.y,
        z: effZ,
        offsetM: s.offsetM,
        stationSessionId: stSid,
        stationName: stName,
        stationKey: stKey || undefined,
        subLabel: `${stName ? `@${stName} · ` : ''}${s.kind ? `${s.kind} · ` : ''}離 ${fmtDist(s.offsetM)}m · Z ${fmtHeight(effZ)}m`,
      };
    });
    const saved = records.flatMap((r) =>
      (r.samples ?? [])
        .filter((s) => !s.pointId || !seenPointIds.has(s.pointId))
        .map((s) => {
          const linkedPt = s.pointId ? ptMap.get(s.pointId) : undefined;
          const linkedObs = s.pointId ? obsByPointId.get(s.pointId) : undefined;
          if (s.pointId) seenPointIds.add(s.pointId);
          const effZ = linkedPt ? linkedPt.z : s.elevationZ;
          const stSid =
            linkedPt?.stationSessionId ??
            linkedObs?.stationSessionId ??
            s.stationSessionId ??
            r.stationSessionId;
          const stName =
            linkedPt?.stationName ??
            linkedObs?.stationName ??
            s.stationName ??
            r.stationName ??
            parseNoteStation(s.note);
          const stKey = getStationKey(stSid, stName);
          return {
            id: `recsample:${r.id}:${s.id}`,
            source: 'recsample' as const,
            pointEntityId: s.pointId ?? `rec_xs_pt_${r.id}:${s.id}`,
            name: s.pointName,
            kind: s.kind,
            x: linkedPt ? linkedPt.x : s.x,
            y: linkedPt ? linkedPt.y : s.y,
            z: effZ,
            offsetM: s.offsetM,
            stationSessionId: stSid,
            stationName: stName,
            stationKey: stKey || undefined,
            subLabel: `${r.stationLabel}${stName ? `(@${stName})` : ''}${s.kind ? ` · ${s.kind}` : ''} · Z ${fmtHeight(effZ)}m`,
          };
        })
    );
    return [...current, ...saved];
  }, [samples, records, points, obsByPointId]);

  const pointCandidates = useMemo<OverlapCandidate[]>(() => {
    const linkedIds = new Set<string>();
    for (const s of samples) {
      if (s.pointId) linkedIds.add(s.pointId);
    }
    for (const r of records) {
      for (const s of r.samples ?? []) {
        if (s.pointId) linkedIds.add(s.pointId);
      }
    }
    return points
      .filter((p) => !linkedIds.has(p.id))
      .map((p) => {
        const linkedObs = obsByPointId.get(p.id);
        const stSid = p.stationSessionId ?? linkedObs?.stationSessionId;
        const stName = p.stationName ?? linkedObs?.stationName;
        const stKey = getStationKey(stSid, stName);
        return {
          id: `point:${p.id}`,
          source: 'point' as const,
          pointEntityId: p.id,
          name: p.name,
          kind: p.code || undefined,
          x: p.x,
          y: p.y,
          z: p.z,
          stationSessionId: stSid,
          stationName: stName,
          stationKey: stKey || undefined,
          subLabel: `${stName ? `@${stName} · ` : ''}${p.code || '登録点'} · Z ${fmtHeight(p.z)}m`,
        };
      });
  }, [points, samples, records, obsByPointId]);

  const allOverlapCandidates = useMemo(
    () => [...sampleCandidates, ...pointCandidates],
    [sampleCandidates, pointCandidates]
  );

  // Chronological station chain: oldest (T1) -> moved (T2) -> ... -> current (Tk)
  const stationSessionsOrdered = useMemo<StationSessionChainItem[]>(() => {
    const map = new Map<string, StationSessionChainItem>();
    const countByKey = new Map<string, number>();
    for (const c of allOverlapCandidates) {
      const k = c.stationKey;
      if (k) {
        countByKey.set(k, (countByKey.get(k) ?? 0) + 1);
      }
    }

    const addOrUpdate = (st: StationSetup, isCurrent: boolean) => {
      if (!st.stationName && !st.sessionId && !st.isOriented) return;
      const key =
        getStationKey(st.sessionId, st.stationName) ||
        (isCurrent ? '__current_station__' : '');
      if (!key) return;
      const hiVal = st.hiUnset ? 0 : st.hi;
      const existing = map.get(key);
      if (existing) {
        existing.stationX = st.stationX;
        existing.stationY = st.stationY;
        existing.stationZ = st.stationZ;
        existing.hi = hiVal;
        existing.hiUnset = st.hiUnset;
        existing.effStationZ = st.stationZ + hiVal;
        existing.backsightZeroOffsetRad = st.backsightZeroOffsetRad;
        if (isCurrent) existing.isCurrent = true;
        if (st.stationName) existing.stationName = st.stationName;
        if (st.setupAt) existing.setupAt = st.setupAt;
        if (st.backsightName) existing.backsightName = st.backsightName;
        return;
      }
      map.set(key, {
        key,
        sessionId: st.sessionId,
        stationName: st.stationName || `器械${map.size + 1}`,
        stationX: st.stationX,
        stationY: st.stationY,
        stationZ: st.stationZ,
        hi: hiVal,
        hiUnset: st.hiUnset,
        effStationZ: st.stationZ + hiVal,
        backsightZeroOffsetRad: st.backsightZeroOffsetRad,
        isCurrent,
        orderIndex: map.size,
        pointCount: countByKey.get(key) ?? 0,
        setupAt: st.setupAt,
        backsightName: st.backsightName,
      });
    };

    const chronoHist = [...stationHistory].reverse();
    for (const h of chronoHist) {
      const isCur = Boolean(
        (station.sessionId && h.sessionId && station.sessionId === h.sessionId) ||
          (!station.sessionId &&
            !h.sessionId &&
            station.stationName &&
            station.stationName === h.stationName)
      );
      addOrUpdate(h, isCur);
    }
    if (station.stationName || station.sessionId || station.isOriented) {
      addOrUpdate(station, true);
    }

    for (const c of allOverlapCandidates) {
      if (!c.stationKey || map.has(c.stationKey)) continue;
      map.set(c.stationKey, {
        key: c.stationKey,
        sessionId: c.stationSessionId,
        stationName: c.stationName || '器械点',
        stationX: station.stationX,
        stationY: station.stationY,
        stationZ: station.stationZ,
        hi: 0,
        hiUnset: true,
        effStationZ: station.stationZ,
        backsightZeroOffsetRad: station.backsightZeroOffsetRad,
        isCurrent: false,
        orderIndex: map.size,
        pointCount: countByKey.get(c.stationKey) ?? 0,
      });
    }

    return Array.from(map.values()).map((item, idx) => ({
      ...item,
      orderIndex: idx,
      pointCount: countByKey.get(item.key) ?? 0,
    }));
  }, [stationHistory, station, allOverlapCandidates]);

  const baseStationKey = useMemo(() => {
    const flagged = stationSessionsOrdered.find(
      (s) => effectiveOverlapConfigs[s.key]?.isBaseDatum
    );
    return flagged?.key ?? stationSessionsOrdered[0]?.key ?? '';
  }, [stationSessionsOrdered, effectiveOverlapConfigs]);

  const resolvedTargetStationKey = useMemo(() => {
    if (
      targetStationKey &&
      stationSessionsOrdered.some((s) => s.key === targetStationKey)
    ) {
      return targetStationKey;
    }
    return (
      stationSessionsOrdered.find((s) => s.key === currentStationKey)?.key ??
      stationSessionsOrdered[stationSessionsOrdered.length - 1]?.key ??
      currentStationKey
    );
  }, [targetStationKey, stationSessionsOrdered, currentStationKey]);

  const activeTargetStation = useMemo<StationSessionChainItem | null>(() => {
    return (
      stationSessionsOrdered.find((s) => s.key === resolvedTargetStationKey) ??
      stationSessionsOrdered[stationSessionsOrdered.length - 1] ??
      null
    );
  }, [stationSessionsOrdered, resolvedTargetStationKey]);

  const buildCalculationFromObsList = (
    obsListToCalc: OverlapObservation[],
    stationForCalc?: StationSessionChainItem | null
  ) => {
    const analysis = analyzeOverlapObservations(obsListToCalc, backsightToleranceMm);
    if (!analysis) return null;

    const baseX = stationForCalc ? stationForCalc.stationX : station.stationX;
    const baseY = stationForCalc ? stationForCalc.stationY : station.stationY;
    const zeroOff = stationForCalc
      ? stationForCalc.backsightZeroOffsetRad
      : station.backsightZeroOffsetRad;
    const stName = stationForCalc ? stationForCalc.stationName : station.stationName;
    const stSid = stationForCalc ? stationForCalc.sessionId : station.sessionId;

    const setup: StationSetup = {
      ...station,
      sessionId: stSid,
      stationName: stName,
      stationX: baseX,
      stationY: baseY,
      backsightZeroOffsetRad: zeroOff,
      isOriented: true,
      setupConfirmed: true,
      stationZ: analysis.avgStationZ,
      hi: 0, // HI omitted — absorbed directly into stationZ by overlap height adjustment
      hiUnset: true,
      residuals: {
        dX: station.residuals?.dX ?? 0,
        dY: station.residuals?.dY ?? 0,
        dZ: analysis.maxAbsDz,
        dHzSec: station.residuals?.dHzSec ?? 0,
      },
    };

    const previewSamples = analysis.activeObs.map((o) => {
      if (o.mode === 'pair') {
        const nextZ = (o.targetPointZ ?? o.rawZBeforeAdjust) + analysis.avgDeltaZM;
        return {
          obsId: o.id,
          sourceName: `${o.pointName}⇄${o.targetPointName ?? ''}`,
          createdPointName: o.targetPointName ?? o.createdPointName,
          createdKind: o.createdKind,
          x: o.targetPointX ?? o.x,
          y: o.targetPointY ?? o.y,
          z: nextZ,
          residualDzMm: Math.round((nextZ - o.z) * 1000 * 10) / 10,
        };
      }
      const pos = calcPointFromPolar({
        stationX: setup.stationX,
        stationY: setup.stationY,
        stationZ: setup.stationZ,
        hi: 0,
        ht: o.ht,
        haRad: o.haRad,
        vaRad: o.vaRad,
        sd: o.sd,
        zeroOffsetRad: setup.backsightZeroOffsetRad,
        scaleFactor,
        prismConstMm: selectedPrism.constantMm,
        ppm: o.ppm,
        face: 1,
        curvatureRefraction,
      });
      return {
        obsId: o.id,
        sourceName: o.pointName,
        createdPointName: o.createdPointName,
        createdKind: o.createdKind,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        residualDzMm: Math.round((pos.z - o.z) * 1000 * 10) / 10,
      };
    });

    return {
      setup,
      deltaZM: analysis.avgDeltaZM,
      zSpreadMm: analysis.zSpreadMm,
      withinTol: analysis.withinTol,
      analysis,
      previewSamples,
    };
  };

  // Calculate height-only adjustment (Z) from active overlap points & detect outliers.
  // XY position & backsight orientation stay strictly as computed by Station Setup (器械点設置)!
  const moveCalculation = useMemo(
    () => buildCalculationFromObsList(overlapObsList, activeTargetStation),
    [
      overlapObsList,
      activeTargetStation,
      station,
      scaleFactor,
      selectedPrism.constantMm,
      backsightToleranceMm,
      curvatureRefraction,
    ]
  );

  const effectiveOrigin = sectionOrigin ?? {
    name: station.stationName,
    x: station.stationX,
    y: station.stationY,
  };

  // Re-project radial_cross samples dynamically based on axis settings
  const projectedSamples = useMemo(() => {
    if (samples.length === 0) return [];
    if (mode !== 'radial_cross') {
      return [...samples].sort((a, b) => a.offsetM - b.offsetM);
    }

    if (radialAxisMode === 'hd') {
      return samples
        .map((s) => {
          const hdFromOrigin = Math.hypot(s.x - effectiveOrigin.x, s.y - effectiveOrigin.y);
          const offRaw = hdFromOrigin + (s.hOffsetM ?? 0);
          return {
            ...s,
            offsetM: storeDistValue(offRaw),
          };
        })
        .sort((a, b) => a.offsetM - b.offsetM);
    }

    // Determine origin (center)
    let originX = effectiveOrigin.x;
    let originY = effectiveOrigin.y;
    if (radialCenterId === '__first__') {
      originX = samples[0].x;
      originY = samples[0].y;
    } else if (radialCenterId !== '__station__') {
      const centerPt = points.find((p) => p.id === radialCenterId);
      if (centerPt) {
        originX = centerPt.x;
        originY = centerPt.y;
      }
    }

    // Determine section axis unit vector
    let azRad = degToRad(parseFloat(radialAzDeg) || 0);
    if (radialAxisMode === 'auto') {
      if (samples.length >= 2) {
        const first = samples[0];
        const last = samples[samples.length - 1];
        const dxSpan = last.x - first.x;
        const dySpan = last.y - first.y;
        if (Math.hypot(dxSpan, dySpan) > 0.01) {
          azRad = Math.atan2(dySpan, dxSpan);
        }
      } else {
        const dx1 = samples[0].x - effectiveOrigin.x;
        const dy1 = samples[0].y - effectiveOrigin.y;
        if (Math.hypot(dx1, dy1) > 0.01) {
          azRad = Math.atan2(dy1, dx1);
        }
      }
    }

    const ux = Math.cos(azRad);
    const uy = Math.sin(azRad);

    return samples
      .map((s) => {
        const proj = (s.x - originX) * ux + (s.y - originY) * uy + (s.hOffsetM ?? 0);
        return {
          ...s,
          offsetM: storeDistValue(proj),
        };
      })
      .sort((a, b) => a.offsetM - b.offsetM);
  }, [
    samples,
    mode,
    radialAxisMode,
    radialCenterId,
    radialAzDeg,
    points,
    effectiveOrigin.x,
    effectiveOrigin.y,
  ]);

  // IMPORTANT: Keep all hooks BEFORE any conditional early return!
  // Map points & section polylines for Plan Map view (job points + saved sections + current section)
  const mapPreviewPoints = useMemo<SurveyPoint[]>(() => {
    const tempPts: SurveyPoint[] = projectedSamples.map((s) => ({
      id: `xs_pt_${s.id}`,
      name: s.pointName,
      x: s.x,
      y: s.y,
      z: s.elevationZ,
      code: s.kind || MODE_BADGES[mode],
      type: 'cross_section',
      createdAt: '',
      stationSessionId: s.stationSessionId || station.sessionId,
      stationName: s.stationName || station.stationName,
    }));
    const savedRecPts: SurveyPoint[] = records.flatMap((r) =>
      (r.samples ?? []).map((s) => ({
        id: `rec_xs_pt_${r.id}:${s.id}`,
        name: s.pointName,
        x: s.x,
        y: s.y,
        z: s.elevationZ,
        code: s.kind || r.stationLabel,
        type: 'cross_section' as const,
        createdAt: '',
        stationSessionId: s.stationSessionId || r.stationSessionId,
        stationName: s.stationName || r.stationName,
      }))
    );
    return [...points, ...savedRecPts, ...tempPts];
  }, [points, projectedSamples, mode, records, station.sessionId, station.stationName]);

  const filteredMapPreviewPoints = useMemo<SurveyPoint[]>(() => {
    const hasStationFilter =
      hiddenMapStationKeySet.size > 0 && seqMerge.stations.length >= 2;
    if (!hasStationFilter && !hideNoElevation && !hideObservedPoints && showHashPoints) {
      return mapPreviewPoints;
    }
    return mapPreviewPoints.filter((pt) => {
      if (!showHashPoints && isHashNamedPoint(pt)) return false;
      if (hideNoElevation && !hasPointElevation(pt)) return false;
      if (hideObservedPoints && isObservedSurveyPoint(pt)) return false;
      if (hasStationFilter) {
        const sk = resolveStationKeyForPoint(pt);
        if (sk && hiddenMapStationKeySet.has(sk)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mapPreviewPoints,
    hiddenMapStationKeySet,
    seqMerge.stations.length,
    stationLookupMaps,
    hideNoElevation,
    hideObservedPoints,
    showHashPoints,
  ]);

  const mapPreviewLines = useMemo<SurveyLine[]>(() => {
    const savedLines: SurveyLine[] = records
      .filter((r) => (r.samples ?? []).length >= 2)
      .map((r) => ({
        id: `rec_xs_line_${r.id}`,
        name: `${r.stationLabel}_断面線`,
        style: 'center',
        pointIds: (r.samples ?? []).map((s) => `rec_xs_pt_${r.id}:${s.id}`),
      }));
    const currentLines: SurveyLine[] =
      projectedSamples.length >= 2
        ? [
            {
              id: 'xs_preview_line',
              name: `${stationLabel}_断面線`,
              style: 'center',
              pointIds: projectedSamples.map((s) => `xs_pt_${s.id}`),
            },
          ]
        : [];
    return [...lines, ...savedLines, ...currentLines];
  }, [lines, records, projectedSamples, stationLabel]);

  const filteredMapPreviewLines = useMemo<SurveyLine[]>(() => {
    const hasAnyFilter =
      (hiddenMapStationKeySet.size > 0 && seqMerge.stations.length >= 2) ||
      hideNoElevation ||
      hideObservedPoints ||
      !showHashPoints;
    if (!hasAnyFilter) {
      return mapPreviewLines;
    }
    const visIds = new Set(filteredMapPreviewPoints.map((p) => p.id));
    return mapPreviewLines.filter(
      (line) =>
        line.pointIds.length === 0 || line.pointIds.every((pid) => visIds.has(pid))
    );
  }, [
    mapPreviewLines,
    filteredMapPreviewPoints,
    hiddenMapStationKeySet,
    seqMerge.stations.length,
    hideNoElevation,
    hideObservedPoints,
    showHashPoints,
  ]);

  useEffect(() => {
    if (!inspectedMapPointId) return;
    const stillVisible = filteredMapPreviewPoints.some((p) => p.id === inspectedMapPointId);
    if (!stillVisible) {
      setInspectedMapPointId(null);
    }
  }, [inspectedMapPointId, filteredMapPreviewPoints]);

  const inspectedMapPoint = useMemo(
    () =>
      inspectedMapPointId
        ? mapPreviewPoints.find((p) => p.id === inspectedMapPointId) ?? null
        : null,
    [inspectedMapPointId, mapPreviewPoints]
  );

  const inspectedMapMeta = useMemo(() => {
    if (!inspectedMapPoint) return null;
    if (inspectedMapPoint.id.startsWith('xs_pt_')) {
      const sampleId = inspectedMapPoint.id.slice(6);
      const s = projectedSamples.find((item) => item.id === sampleId);
      if (s) {
        return {
          kindLabel: s.kind || MODE_BADGES[mode],
          sectionLabel: stationLabel,
          offsetM: s.offsetM,
          kbmTarget: {type: 'sample' as const, id: s.id},
          isKbm: kbmState?.targetType === 'sample' && kbmState.targetId === s.id,
        };
      }
    }
    if (inspectedMapPoint.id.startsWith('rec_xs_pt_')) {
      const rest = inspectedMapPoint.id.slice(10);
      const sep = rest.indexOf(':');
      const recId = sep >= 0 ? rest.slice(0, sep) : '';
      const sampId = sep >= 0 ? rest.slice(sep + 1) : '';
      const rec = records.find((r) => r.id === recId);
      const s = rec?.samples?.find((item) => item.id === sampId);
      if (rec && s) {
        return {
          kindLabel: s.kind || MODE_BADGES[rec.mode] || rec.mode,
          sectionLabel: rec.stationLabel,
          offsetM: s.offsetM,
          kbmTarget: null,
          isKbm: false,
        };
      }
    }
    return {
      kindLabel: inspectedMapPoint.code || '登録点',
      sectionLabel: null as string | null,
      offsetM: null as number | null,
      kbmTarget: {type: 'point' as const, id: inspectedMapPoint.id},
      isKbm: kbmState?.targetType === 'point' && kbmState.targetId === inspectedMapPoint.id,
    };
  }, [inspectedMapPoint, projectedSamples, records, mode, stationLabel, kbmState]);

  const candidateById = useMemo(() => {
    const m = new Map<string, OverlapCandidate>();
    for (const c of allOverlapCandidates) {
      m.set(c.id, c);
    }
    return m;
  }, [allOverlapCandidates]);

  const displayedCandidates = useMemo(() => {
    const base =
      candidateTab === 'all'
        ? allOverlapCandidates
        : candidateTab === 'samples'
        ? sampleCandidates
        : pointCandidates;
    const filtered =
      stationFilterKey === 'all'
        ? base
        : stationFilterKey === '__unassigned__'
        ? base.filter((c) => !c.stationKey)
        : base.filter((c) => c.stationKey === stationFilterKey);

    const priorityIds: string[] = [];
    if (prioritizedOverlapId) priorityIds.push(prioritizedOverlapId);
    for (const nid of nearbyMapOverlapCandIds) {
      if (!priorityIds.includes(nid)) priorityIds.push(nid);
    }
    if (priorityIds.length === 0) return filtered;
    const priSet = new Set(priorityIds);
    const priItems = priorityIds
      .map((id) => filtered.find((c) => c.id === id))
      .filter((c): c is OverlapCandidate => Boolean(c));
    return [...priItems, ...filtered.filter((c) => !priSet.has(c.id))];
  }, [
    candidateTab,
    allOverlapCandidates,
    sampleCandidates,
    pointCandidates,
    stationFilterKey,
    prioritizedOverlapId,
    nearbyMapOverlapCandIds,
  ]);

  const nearbyMapOverlapCands = useMemo(
    () =>
      nearbyMapOverlapCandIds
        .map((id) => candidateById.get(id))
        .filter((c): c is OverlapCandidate => Boolean(c)),
    [nearbyMapOverlapCandIds, candidateById]
  );

  const activeMapOverlapCand = useMemo(
    () =>
      activeMapOverlapCandId
        ? candidateById.get(activeMapOverlapCandId) ?? null
        : null,
    [activeMapOverlapCandId, candidateById]
  );

  const pairRefCand = useMemo(
    () => (pairRefCandId ? candidateById.get(pairRefCandId) ?? null : null),
    [pairRefCandId, candidateById]
  );

  const pairTargetCand = useMemo(
    () => (pairTargetCandId ? candidateById.get(pairTargetCandId) ?? null : null),
    [pairTargetCandId, candidateById]
  );

  const pairStationInfo = useMemo(() => {
    const activePairs = overlapObsList.filter((o) => !o.excluded && o.mode === 'pair');
    const refIds = new Set<string>(activePairs.map((o) => o.pointEntityId));
    if (pairRefCand) refIds.add(pairRefCand.pointEntityId);

    const targetCand = pairTargetCand;
    const dupSessionId =
      targetCand?.stationSessionId ??
      activePairs.find((o) => o.targetStationSessionId)?.targetStationSessionId;
    const dupStationName =
      targetCand?.stationName ??
      activePairs.find((o) => o.targetStationName)?.targetStationName;

    const refSharesSession = Boolean(
      dupSessionId &&
        ((pairRefCand?.stationSessionId && pairRefCand.stationSessionId === dupSessionId) ||
          activePairs.some((o) => {
            const refCand = candidateById.get(o.pointId);
            return refCand?.stationSessionId === dupSessionId;
          }))
    );

    const canGroupShift = Boolean(
      (dupSessionId || dupStationName) && !refSharesSession
    );

    const groupPointCount = canGroupShift
      ? allOverlapCandidates.filter(
          (c) =>
            !refIds.has(c.pointEntityId) &&
            (dupSessionId
              ? c.stationSessionId === dupSessionId
              : !c.stationSessionId && c.stationName === dupStationName)
        ).length
      : 0;

    return {
      dupSessionId,
      dupStationName,
      refSharesSession,
      canGroupShift,
      groupPointCount,
      hasPairItems: activePairs.length > 0 || Boolean(pairRefCand && pairTargetCand),
    };
  }, [overlapObsList, pairRefCand, pairTargetCand, allOverlapCandidates, candidateById]);

  const toStationLinkEntries = (list: OverlapObservation[]): StationOverlapLinkEntry[] =>
    list.map((o) => ({
      id: o.id,
      mode: o.mode === 'pair' ? 'pair' : 'measure',
      pointId: o.pointId,
      pointEntityId: o.pointEntityId,
      pointName: o.pointName,
      source: o.source,
      x: o.x,
      y: o.y,
      z: o.z,
      refStationKey: o.refStationKey ?? candidateById.get(o.pointId)?.stationKey,
      refStationName: o.refStationName ?? candidateById.get(o.pointId)?.stationName,
      targetCandId: o.targetCandId,
      targetPointEntityId: o.targetPointEntityId,
      targetPointName: o.targetPointName,
      targetPointX: o.targetPointX,
      targetPointY: o.targetPointY,
      targetPointZ: o.targetPointZ,
      targetStationSessionId: o.targetStationSessionId,
      targetStationName: o.targetStationName,
      haRad: o.haRad,
      vaRad: o.vaRad,
      sd: o.sd,
      ht: o.ht,
      ppm: o.ppm,
      rawZBeforeAdjust: o.rawZBeforeAdjust,
      deltaZM: o.deltaZM,
      adjustedStationZ: o.adjustedStationZ,
      excluded: o.excluded,
      createdPointName: o.createdPointName,
      createdKind: o.createdKind,
    }));

  const refreshObsEntry = (
    raw: OverlapObservation | StationOverlapLinkEntry,
    stItem: StationSessionChainItem | null,
    zLookup?: (candId?: string, entityId?: string, fallbackZ?: number) => number,
    overrideEffStationZ?: number
  ): OverlapObservation => {
    const refCand =
      candidateById.get(raw.pointId) ??
      allOverlapCandidates.find((c) => c.pointEntityId === raw.pointEntityId);
    const liveRefZ = zLookup
      ? zLookup(raw.pointId, raw.pointEntityId, refCand?.z ?? raw.z)
      : refCand?.z ?? raw.z;

    const effStationZ =
      overrideEffStationZ ??
      stItem?.effStationZ ??
      station.stationZ + (station.hiUnset ? 0 : station.hi);

    if (raw.mode === 'pair') {
      const tgtCand =
        (raw.targetCandId ? candidateById.get(raw.targetCandId) : undefined) ??
        (raw.targetPointEntityId
          ? allOverlapCandidates.find((c) => c.pointEntityId === raw.targetPointEntityId)
          : undefined);
      const liveTargetZ = zLookup
        ? zLookup(
            raw.targetCandId,
            raw.targetPointEntityId,
            tgtCand?.z ?? raw.targetPointZ ?? raw.rawZBeforeAdjust
          )
        : tgtCand?.z ?? raw.targetPointZ ?? raw.rawZBeforeAdjust;
      const deltaZM = liveRefZ - liveTargetZ;
      return {
        ...raw,
        mode: 'pair',
        z: liveRefZ,
        refStationKey: raw.refStationKey ?? refCand?.stationKey,
        refStationName: raw.refStationName ?? refCand?.stationName,
        targetPointX: tgtCand?.x ?? raw.targetPointX,
        targetPointY: tgtCand?.y ?? raw.targetPointY,
        targetPointZ: liveTargetZ,
        targetStationSessionId: tgtCand?.stationSessionId ?? raw.targetStationSessionId,
        targetStationName: tgtCand?.stationName ?? raw.targetStationName,
        rawZBeforeAdjust: liveTargetZ,
        deltaZM,
        adjustedStationZ: effStationZ + deltaZM,
      };
    }

    const stX = stItem?.stationX ?? station.stationX;
    const stY = stItem?.stationY ?? station.stationY;
    const zeroOff = stItem?.backsightZeroOffsetRad ?? station.backsightZeroOffsetRad;
    const polarZero = calcPointFromPolar({
      stationX: stX,
      stationY: stY,
      stationZ: 0,
      hi: 0,
      ht: raw.ht,
      haRad: raw.haRad,
      vaRad: raw.vaRad,
      sd: raw.sd,
      zeroOffsetRad: zeroOff,
      scaleFactor,
      prismConstMm: selectedPrism.constantMm,
      ppm: raw.ppm,
      face: 1,
      curvatureRefraction,
    });
    const rawZBeforeAdjust = effStationZ + polarZero.z;
    const deltaZM = liveRefZ - rawZBeforeAdjust;
    const adjustedStationZ = liveRefZ - polarZero.z;

    return {
      ...raw,
      mode: 'measure',
      z: liveRefZ,
      refStationKey: raw.refStationKey ?? refCand?.stationKey,
      refStationName: raw.refStationName ?? refCand?.stationName,
      rawZBeforeAdjust,
      deltaZM,
      adjustedStationZ,
    };
  };

  const loadOverlapListForStation = (
    stKey: string,
    configsSource: Record<string, StationOverlapConfig> = effectiveOverlapConfigs
  ): OverlapObservation[] => {
    const cfg = configsSource[stKey];
    if (!cfg || cfg.entries.length === 0) return [];
    const stItem =
      stationSessionsOrdered.find((s) => s.key === stKey) ?? activeTargetStation;
    return cfg.entries.map((e) => refreshObsEntry(e, stItem));
  };

  const setOverlapObsListAndPersist = (
    nextOrUpdater:
      | OverlapObservation[]
      | ((prev: OverlapObservation[]) => OverlapObservation[]),
    explicitStKey?: string
  ) => {
    const stKey = explicitStKey || resolvedTargetStationKey;
    const nextList =
      typeof nextOrUpdater === 'function'
        ? nextOrUpdater(overlapObsList)
        : nextOrUpdater;
    setOverlapObsList(nextList);
    if (!stKey) return;
    const stItem = stationSessionsOrdered.find((s) => s.key === stKey);
    updateOverlapConfigs((prev) => ({
      ...prev,
      [stKey]: {
        stationKey: stKey,
        stationSessionId: stItem?.sessionId ?? prev[stKey]?.stationSessionId,
        stationName: stItem?.stationName ?? prev[stKey]?.stationName ?? station.stationName,
        isBaseDatum: prev[stKey]?.isBaseDatum,
        entries: toStationLinkEntries(nextList),
        appliedDeltaZ: prev[stKey]?.appliedDeltaZ,
        updatedAt: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
      },
    }));
  };

  const handleSelectTargetStation = (nextKey: string) => {
    if (!nextKey) return;
    setTargetStationKey(nextKey);
    setMoveError(null);
    setConfirmOutlierOverride(false);
    setActiveMapOverlapCandId(null);
    setPairRefCandId(null);
    setPairTargetCandId(null);
    setNearbyMapOverlapCandIds([]);
    const loaded = loadOverlapListForStation(nextKey);
    setOverlapObsList(loaded);
    setSelectedOverlapIds(loaded.map((o) => o.pointId));
    if (nextKey !== currentStationKey && overlapPickMode === 'measure' && loaded.length === 0) {
      setOverlapPickMode('pair');
    }
  };

  const handleToggleBaseDatumStation = (stKey: string) => {
    const stItem = stationSessionsOrdered.find((s) => s.key === stKey);
    updateOverlapConfigs((prev) => {
      const next: Record<string, StationOverlapConfig> = {};
      for (const s of stationSessionsOrdered) {
        const existing = prev[s.key];
        next[s.key] = {
          stationKey: s.key,
          stationSessionId: s.sessionId,
          stationName: s.stationName,
          isBaseDatum: s.key === stKey,
          entries: s.key === stKey ? [] : existing?.entries ?? [],
          appliedDeltaZ: existing?.appliedDeltaZ,
          updatedAt: existing?.updatedAt,
        };
      }
      return next;
    });
    if (stKey === resolvedTargetStationKey) {
      setOverlapObsList([]);
    }
    setNotice(`基準器械点を「${stItem?.stationName ?? stKey}」に設定しました`);
  };

  const configuredStationCount = useMemo(
    () =>
      stationSessionsOrdered.filter(
        (s) =>
          s.key !== baseStationKey &&
          (s.key === resolvedTargetStationKey
            ? overlapObsList.some((o) => !o.excluded)
            : (effectiveOverlapConfigs[s.key]?.entries ?? []).some((e) => !e.excluded))
      ).length,
    [
      stationSessionsOrdered,
      baseStationKey,
      resolvedTargetStationKey,
      overlapObsList,
      effectiveOverlapConfigs,
    ]
  );

  const overlapMapBadges = useMemo<
    Record<string, {label: string; color?: string}> | undefined
  >(() => {
    if (!isPickingOverlapFromMap) return undefined;
    const map: Record<string, {label: string; color?: string}> = {};
    const analysis = moveCalculation?.analysis ?? null;

    for (const o of overlapObsList) {
      if (o.excluded) {
        map[o.pointEntityId] = {label: '除外', color: '#64748B'};
      } else if (analysis && !analysis.withinTol && analysis.suspectIds.includes(o.id)) {
        const devMm = analysis.perObsDeviationMm[o.id] ?? 0;
        map[o.pointEntityId] = {
          label: `⚠ 異常 ${devMm >= 0 ? '+' : ''}${devMm.toFixed(0)}mm`,
          color: '#DC2626',
        };
      } else {
        map[o.pointEntityId] = {
          label: o.mode === 'pair' ? `✓ 基準(ペア)` : `✓ 基準`,
          color: '#059669',
        };
      }
      if (o.mode === 'pair' && o.targetPointEntityId) {
        map[o.targetPointEntityId] = {
          label: o.excluded ? '除外' : '✓ 合致(ペア)',
          color: o.excluded ? '#64748B' : '#0284C7',
        };
      }
    }

    if (overlapPickMode === 'pair') {
      if (pairRefCand) {
        map[pairRefCand.pointEntityId] = {
          label: `①基準 Z${fmtHeight(pairRefCand.z)}`,
          color: '#059669',
        };
      }
      if (pairTargetCand) {
        map[pairTargetCand.pointEntityId] = {
          label: `②合致 Z${fmtHeight(pairTargetCand.z)}`,
          color: '#D97706',
        };
      }
    } else if (activeMapOverlapCand) {
      map[activeMapOverlapCand.pointEntityId] = {
        label: `選択 Z${fmtHeight(activeMapOverlapCand.z)}`,
        color: '#D97706',
      };
    }

    return Object.keys(map).length > 0 ? map : undefined;
  }, [
    isPickingOverlapFromMap,
    overlapPickMode,
    pairRefCand,
    pairTargetCand,
    activeMapOverlapCand,
    overlapObsList,
    moveCalculation,
  ]);

  useEffect(() => {
    if (!pendingOverlapAfterMove) {
      pendingOverlapHandledRef.current = false;
      return;
    }
    if (pendingOverlapHandledRef.current || !isStationReady) return;
    if (allOverlapCandidates.length === 0) {
      pendingOverlapHandledRef.current = true;
      onConsumePendingOverlap?.();
      return;
    }
    if (screen === 'hub' && samples.length === 0 && records.length === 0) {
      return;
    }
    pendingOverlapHandledRef.current = true;
    if (screen === 'hub') {
      setScreen('work');
    }
    setNotice(
      `器械移動 (${station.stationName}) 完了：このまま観測し、終わったら「高さ揃え」で前の器械点と高さ・色を統一できます`
    );
    setShowMoveModal(false);
    setIsPickingOverlapFromMap(false);
    onConsumePendingOverlap?.();
  }, [
    pendingOverlapAfterMove,
    isStationReady,
    allOverlapCandidates.length,
    screen,
    samples.length,
    records.length,
    setScreen,
    ht,
    htUnset,
    station.stationName,
    currentStationKey,
    onConsumePendingOverlap,
  ]);

  const handleSetRadialAzFromTelescope = () => {
    const f1Ha =
      telemetry.face === 1 ? telemetry.haRad : normalizeRad(telemetry.haRad - Math.PI);
    const currentAz = normalizeRad(f1Ha + station.backsightZeroOffsetRad);
    const deg = radToDeg(currentAz);
    setRadialAzDeg(deg.toFixed(3));
    setRadialAxisMode('azimuth');
    setNotice(`断面方向角を現在視準方向 (${formatDMS(currentAz)}) に設定しました`);
    setErrorMsg(null);
  };

  const handleObserveSample = async () => {
    setErrorMsg(null);
    try {
      const meas = await onMeasureSingle();
      if (meas.lastMeasureError) {
        setErrorMsg(
          meas.lastMeasureError.includes('中止')
            ? meas.lastMeasureError
            : `測距エラー: ${meas.lastMeasureError}`
        );
        return;
      }
      const pos = calcPointFromPolar({
        stationX: station.stationX,
        stationY: station.stationY,
        stationZ: station.stationZ,
        hi: station.hiUnset ? 0 : station.hi,
        ht: htUnset ? 0 : ht,
        haRad: meas.haRad,
        vaRad: meas.vaRad,
        sd: meas.sd,
        zeroOffsetRad: station.backsightZeroOffsetRad,
        scaleFactor,
        prismConstMm: selectedPrism.constantMm,
        ppm: meas.ppm,
        face: meas.face,
        curvatureRefraction,
      });

      const vOff = parseFloat(poleVOffset) || 0;
      const hOff = parseFloat(poleHOffset) || 0;
      const zFinal = pos.z + vOff;

      if (samples.length === 0) {
        setSectionOrigin({
          name: station.stationName,
          x: station.stationX,
          y: station.stationY,
        });
      }

      const computeSectionOffset = (
        px: number,
        py: number,
        refOrigin: {x: number; y: number},
        hOff: number
      ): number => {
        if (mode === 'cross' && bp && ep && alignment && alignment.hd > 0.001) {
          const ux = Math.cos(alignment.azimuthRad);
          const uy = Math.sin(alignment.azimuthRad);
          const rx = -uy;
          const ry = ux;
          const dx = px - bp.x;
          const dy = py - bp.y;
          return dx * rx + dy * ry + hOff;
        }
        if (mode === 'longitudinal' && bp && ep && alignment && alignment.hd > 0.001) {
          const ux = Math.cos(alignment.azimuthRad);
          const uy = Math.sin(alignment.azimuthRad);
          const dx = px - bp.x;
          const dy = py - bp.y;
          return dx * ux + dy * uy + hOff;
        }
        if (mode === 'radial_cross') {
          return Math.hypot(px - refOrigin.x, py - refOrigin.y) + hOff;
        }
        return hOff;
      };

      const refOrigin =
        samples.length === 0
          ? {x: station.stationX, y: station.stationY}
          : effectiveOrigin;
      const offsetM = computeSectionOffset(pos.x, pos.y, refOrigin, hOff);

      const resolvedName = sampleName.trim() || `C${samples.length + 1}`;
      const nextSample: CrossSectionSample = {
        id: `xs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        pointName: resolvedName,
        kind: resolvedSampleKind || undefined,
        offsetM: storeDistValue(offsetM),
        hOffsetM: hOff !== 0 ? storeDistValue(hOff) : undefined,
        elevationZ: storeHeightValue(zFinal),
        x: storeCoordValue(pos.x),
        y: storeCoordValue(pos.y),
        note: `ST:${station.stationName}`,
        stationSessionId: station.sessionId,
        stationName: station.stationName,
        haRad: meas.haRad,
        vaRad: meas.vaRad,
        sd: meas.sd,
        hd: pos.hd,
        vd: pos.vd,
        ht,
        htUnset: htUnset || undefined,
      };

      const nextList = [...samples, nextSample];
      setSamples(nextList);
      setSampleName(stepSampleName(resolvedName, nextList));
      const kindTag = nextSample.kind ? `[${nextSample.kind}] ` : '';
      setNotice(
        mode === 'radial_cross'
          ? `${kindTag}${nextSample.pointName} 観測 (HD ${fmtDist(Math.hypot(pos.x - station.stationX, pos.y - station.stationY))}m / Z ${fmtHeight(nextSample.elevationZ)}m)`
          : `${nextSample.pointName} (距離 ${fmtDist(nextSample.offsetM)}m / Z ${fmtHeight(nextSample.elevationZ)}m)`
      );
    } catch (err) {
      setErrorMsg(`観測エラー: ${(err as Error).message || '測距に失敗しました'}`);
    }
  };

  const startMapOverlapSession = (bannerMsg?: string, loadSaved = true) => {
    const nextKey = currentStationKey;
    const saved = loadSaved ? loadOverlapListForStation(nextKey) : overlapObsList;
    setTargetStationKey(nextKey);
    setStationFilterKey('all');
    setNearbyMapOverlapCandIds([]);
    if (loadSaved) {
      setOverlapHtInput(fmtHeight(ht));
      setOverlapHtUnset(htUnset);
      setOverlapObsList(saved);
      setSelectedOverlapIds(saved.map((o) => o.pointId));
      setActiveMapOverlapCandId(null);
      setPairRefCandId(null);
      setPairTargetCandId(null);
      setPairActiveSlot('ref');
      setPairAlignScope('station_group');
      setPrioritizedOverlapId(null);
      setAlignExistingSamples(false);
      setAppendOverlapSample(false);
    }
    setConfirmOutlierOverride(false);
    setMoveError(null);
    setMapPickedNotice(null);
    setMapOverlapPromptBanner(
      bannerMsg ?? '平面図またはリストから、器械点ごとのダブり点を選択・設定してください'
    );
    setShowMoveModal(false);
    setIsPickingOverlapFromMap(true);
    setWorkView('map');
    setRadialPlotViewSeq((v) => v + 1);
  };

  const handleOpenMoveModal = () => {
    const nextKey = resolvedTargetStationKey || currentStationKey;
    const saved = loadOverlapListForStation(nextKey);
    setTargetStationKey(nextKey);
    setStationFilterKey('all');
    setNearbyMapOverlapCandIds([]);
    setOverlapHtInput(fmtHeight(ht));
    setOverlapHtUnset(htUnset);
    setOverlapObsList(saved);
    setMoveError(null);
    setMapPickedNotice(null);
    setPrioritizedOverlapId(null);
    setActiveMapOverlapCandId(null);
    setPairRefCandId(null);
    setPairTargetCandId(null);
    setPairActiveSlot('ref');
    setPairAlignScope('station_group');
    setAlignExistingSamples(false);
    setAppendOverlapSample(false);
    setConfirmOutlierOverride(false);
    if (allOverlapCandidates.length > 0) {
      setCandidateTab('all');
      const firstCand =
        sampleCandidates[sampleCandidates.length - 1] ?? pointCandidates[0];
      setSelectedOverlapIds(
        saved.length > 0 ? saved.map((o) => o.pointId) : firstCand ? [firstCand.id] : []
      );
    } else {
      setCandidateTab('points');
      setSelectedOverlapIds([]);
    }
    setShowMoveModal(true);
  };

  const handleStartPickOverlapFromMap = () => {
    setShowMoveModal(false);
    setMoveError(null);
    setIsPickingOverlapFromMap(true);
    setWorkView('map');
    setRadialPlotViewSeq((v) => v + 1);
    if (!mapOverlapPromptBanner) {
      setMapOverlapPromptBanner(
        '平面図上の観測点・登録点をタップしてダブり点を選択・観測してください'
      );
    }
  };

  const pickPairCandidate = (cand: OverlapCandidate, explicitSlot?: 'ref' | 'target') => {
    setMoveError(null);
    setConfirmOutlierOverride(false);
    const slot: 'ref' | 'target' =
      explicitSlot ??
      (!pairRefCandId
        ? 'ref'
        : !pairTargetCandId
        ? 'target'
        : pairActiveSlot);

    if (slot === 'ref') {
      if (cand.id === pairTargetCandId) {
        setPairTargetCandId(null);
      }
      if (cand.id === pairRefCandId && !explicitSlot && !pairTargetCandId) {
        setPairRefCandId(null);
        setPairActiveSlot('ref');
        setMapPickedNotice(null);
        return;
      }
      setPairRefCandId(cand.id);
      setPairActiveSlot('target');
      setMapPickedNotice(
        `① 基準点: ${cand.stationName ? `@${cand.stationName} ` : ''}${cand.name} (Z ${fmtHeight(cand.z)}m) → ② 合わせる点を選択`
      );
      return;
    }

    if (cand.id === pairRefCandId) {
      setMoveError('① 基準点と② 合わせる点は異なる2点を選択してください');
      return;
    }
    if (cand.id === pairTargetCandId && !explicitSlot) {
      setPairTargetCandId(null);
      setPairActiveSlot('target');
      setMapPickedNotice(
        pairRefCand
          ? `① 基準点: ${pairRefCand.name} (Z ${fmtHeight(pairRefCand.z)}m) → ② 合わせる点を選択`
          : null
      );
      return;
    }
    setPairTargetCandId(cand.id);
    const refZ = pairRefCand?.z ?? cand.z;
    const dz = refZ - cand.z;
    const refSt = pairRefCand?.stationSessionId;
    const dupSt = cand.stationSessionId;
    if ((dupSt || cand.stationName) && (!refSt || refSt !== dupSt)) {
      setPairAlignScope('station_group');
    } else {
      setPairAlignScope('point_only');
    }
    setMapPickedNotice(
      `② 合致点: ${cand.stationName ? `@${cand.stationName} ` : ''}${cand.name} (ΔZ ${dz >= 0 ? '+' : ''}${fmtHeight(dz)}m)`
    );
  };

  const selectOverlapCandFromMapOrNearby = (cand: OverlapCandidate) => {
    setMoveError(null);
    setConfirmOutlierOverride(false);
    setCandidateTab('all');
    setPrioritizedOverlapId(cand.id);

    if (overlapPickMode === 'pair') {
      pickPairCandidate(cand);
      return;
    }

    setActiveMapOverlapCandId(cand.id);
    setSelectedOverlapIds((prev) =>
      prev.includes(cand.id) ? [cand.id, ...prev.filter((x) => x !== cand.id)] : [cand.id, ...prev]
    );
    setMapPickedNotice(
      `選択中: ${cand.stationName ? `@${cand.stationName} ` : ''}${cand.name} (基準Z ${fmtHeight(cand.z)}m)`
    );
  };

  const handleSelectOverlapFromMap = (pt: SurveyPoint) => {
    if (!isPickingOverlapFromMap) return;
    const now = Date.now();
    if (
      lastMapPickGuardRef.current.id === pt.id &&
      now - lastMapPickGuardRef.current.ts < 80
    ) {
      return;
    }
    lastMapPickGuardRef.current = {id: pt.id, ts: now};

    let cand = allOverlapCandidates.find((c) => c.pointEntityId === pt.id);
    if (!cand) {
      let candId = `point:${pt.id}`;
      if (pt.id.startsWith('xs_pt_')) {
        candId = `sample:${pt.id.slice(6)}`;
      } else if (pt.id.startsWith('rec_xs_pt_')) {
        candId = `recsample:${pt.id.slice(10)}`;
      }
      cand = candidateById.get(candId);
    }
    if (!cand) {
      setMoveError(`図面点「${pt.name}」はダブり点候補に含まれていません`);
      return;
    }

    // Detect overlapping XY candidates from multiple stations (e.g. @T1 R1 and @T2 R1#)
    const sameXy = allOverlapCandidates.filter(
      (c) => Math.hypot(c.x - cand!.x, c.y - cand!.y) <= 0.15
    );
    setNearbyMapOverlapCandIds(sameXy.length >= 2 ? sameXy.map((c) => c.id) : []);

    selectOverlapCandFromMapOrNearby(cand);
  };

  const toggleOverlapSelection = (candId: string) => {
    setSelectedOverlapIds((prev) =>
      prev.includes(candId) ? prev.filter((id) => id !== candId) : [...prev, candId]
    );
  };

  const toggleOverlapObsExcluded = (obsId: string) => {
    setConfirmOutlierOverride(false);
    setOverlapObsListAndPersist((prev) =>
      prev.map((item) =>
        item.id === obsId ? {...item, excluded: !item.excluded} : item
      )
    );
  };

  const handleExcludeOutliers = () => {
    if (!moveCalculation || moveCalculation.analysis.outlierIds.length === 0) return;
    const outSet = new Set(moveCalculation.analysis.outlierIds);
    setConfirmOutlierOverride(false);
    setMoveError(null);
    setOverlapObsListAndPersist((prev) =>
      prev.map((item) => (outSet.has(item.id) ? {...item, excluded: true} : item))
    );
  };

  const handleObserveOverlapCandidate = async (candId: string) => {
    const cand = candidateById.get(candId);
    if (!cand) return;
    if (resolvedTargetStationKey !== currentStationKey) {
      setTargetStationKey(currentStationKey);
    }
    setMoveError(null);
    setConfirmOutlierOverride(false);
    try {
      const meas = await onMeasureSingle();
      if (meas.lastMeasureError) {
        setMoveError(`測距エラー: ${meas.lastMeasureError}`);
        return;
      }
      const f1Ha = meas.face === 1 ? meas.haRad : normalizeRad(meas.haRad - Math.PI);
      const f1Va = meas.face === 1 ? meas.vaRad : normalizeRad(Math.PI * 2 - meas.vaRad);
      const obsHt = overlapHtUnset ? 0 : parseFloat(overlapHtInput) || 0;

      // Compute VD consistently with calcPointFromPolar (prism const, ppm, Earth curvature/refraction)
      const polarZero = calcPointFromPolar({
        stationX: station.stationX,
        stationY: station.stationY,
        stationZ: 0,
        hi: 0,
        ht: obsHt,
        haRad: f1Ha,
        vaRad: f1Va,
        sd: meas.sd,
        zeroOffsetRad: station.backsightZeroOffsetRad,
        scaleFactor,
        prismConstMm: selectedPrism.constantMm,
        ppm: meas.ppm,
        face: 1,
        curvatureRefraction,
      });

      const effStationHi = station.hiUnset ? 0 : station.hi;
      const rawZBeforeAdjust = station.stationZ + effStationHi + polarZero.z;
      const deltaZM = cand.z - rawZBeforeAdjust;
      const adjustedStationZ = cand.z - polarZero.z;

      const curList =
        resolvedTargetStationKey === currentStationKey
          ? overlapObsList
          : loadOverlapListForStation(currentStationKey);
      const existingEntry = curList.find((o) => o.pointId === cand.id);
      const usedNames = new Set([
        ...samples.map((s) => s.pointName),
        ...curList
          .filter((o) => o.pointId !== cand.id)
          .map((o) => o.createdPointName),
      ]);
      const baseSeed = sampleName.trim() || (mode === 'radial_cross' ? 'R1' : 'C1');
      const autoName = usedNames.has(baseSeed)
        ? stepSampleName(baseSeed, usedNames)
        : baseSeed;

      const entry: OverlapObservation = {
        id: `ov_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        mode: 'measure',
        pointId: cand.id,
        pointEntityId: cand.pointEntityId,
        pointName: cand.name,
        source: cand.source,
        x: cand.x,
        y: cand.y,
        z: cand.z,
        refStationKey: cand.stationKey,
        refStationName: cand.stationName,
        haRad: f1Ha,
        vaRad: f1Va,
        sd: meas.sd,
        ht: obsHt,
        ppm: meas.ppm,
        rawZBeforeAdjust,
        deltaZM,
        adjustedStationZ,
        excluded: false,
        createdPointName: existingEntry?.createdPointName ?? autoName,
        createdKind:
          existingEntry?.createdKind ??
          cand.kind ??
          (mode === 'radial_cross' ? resolvedSampleKind || 'マンホール' : ''),
      };

      const nextObsList = [...curList.filter((o) => o.pointId !== cand.id), entry];
      setOverlapObsListAndPersist(nextObsList, currentStationKey);
      if (!selectedOverlapIds.includes(cand.id)) {
        setSelectedOverlapIds((prev) => [...prev, cand.id]);
      }

      const nextAnalysis = analyzeOverlapObservations(nextObsList, backsightToleranceMm);
      if (nextAnalysis && !nextAnalysis.withinTol) {
        if (soundSettings) playErrorBeep(soundSettings);
      } else if (soundSettings) {
        playSuccessBeep(soundSettings);
      }
    } catch (err) {
      setMoveError(`ダブり点観測エラー: ${(err as Error).message || '測距に失敗しました'}`);
    }
  };

  const handleAimSimAtCandidate = (candId: string) => {
    const cand = candidateById.get(candId);
    if (!cand) return;
    if (onMoveSimPrism) {
      onMoveSimPrism(cand.x, cand.y, cand.z);
    }
    if (onTurnToPoint) {
      onTurnToPoint({
        id: cand.pointEntityId,
        name: cand.name,
        x: cand.x,
        y: cand.y,
        z: cand.z,
        code: cand.kind ?? '',
        type: 'control',
        createdAt: '',
      });
    }
  };

  const buildPairObservation = (
    refCand: OverlapCandidate,
    targetCand: OverlapCandidate,
    stationForCalc?: StationSessionChainItem | null
  ): OverlapObservation => {
    const effStationZ =
      stationForCalc?.effStationZ ??
      station.stationZ + (station.hiUnset ? 0 : station.hi);
    const deltaZM = refCand.z - targetCand.z;
    const adjustedStationZ = effStationZ + deltaZM;
    return {
      id: `ovp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      mode: 'pair',
      pointId: refCand.id,
      pointEntityId: refCand.pointEntityId,
      pointName: refCand.name,
      source: refCand.source,
      x: refCand.x,
      y: refCand.y,
      z: refCand.z,
      refStationKey: refCand.stationKey,
      refStationName: refCand.stationName,
      targetCandId: targetCand.id,
      targetPointEntityId: targetCand.pointEntityId,
      targetPointName: targetCand.name,
      targetPointX: targetCand.x,
      targetPointY: targetCand.y,
      targetPointZ: targetCand.z,
      targetStationSessionId: targetCand.stationSessionId,
      targetStationName: targetCand.stationName,
      haRad: 0,
      vaRad: 0,
      sd: 0,
      ht: 0,
      ppm: 0,
      rawZBeforeAdjust: targetCand.z,
      deltaZM,
      adjustedStationZ,
      excluded: false,
      createdPointName: targetCand.name,
      createdKind: targetCand.kind ?? '',
    };
  };

  const executeOverlapChain = (params: {
    runMode: 'single_and_cascade' | 'full_chain';
    primaryStationKey?: string;
    primaryObsList?: OverlapObservation[];
    overrideScope?: PairAlignScope;
  }) => {
    const {
      runMode,
      primaryStationKey = resolvedTargetStationKey,
      primaryObsList,
      overrideScope,
    } = params;

    const workingConfigs: Record<string, StationOverlapConfig> = {
      ...effectiveOverlapConfigs,
    };

    if (primaryStationKey && primaryObsList) {
      const pStItem = stationSessionsOrdered.find((s) => s.key === primaryStationKey);
      workingConfigs[primaryStationKey] = {
        stationKey: primaryStationKey,
        stationSessionId: pStItem?.sessionId ?? workingConfigs[primaryStationKey]?.stationSessionId,
        stationName:
          pStItem?.stationName ??
          workingConfigs[primaryStationKey]?.stationName ??
          station.stationName,
        isBaseDatum: workingConfigs[primaryStationKey]?.isBaseDatum,
        entries: toStationLinkEntries(primaryObsList),
        appliedDeltaZ: workingConfigs[primaryStationKey]?.appliedDeltaZ,
        updatedAt: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
      };
    }

    // Map entities -> station key & initialize in-memory elevation tables
    const ptZ = new Map<string, number>();
    const ptStationKey = new Map<string, string>();
    for (const p of points) {
      ptZ.set(p.id, p.z);
      const linkedObs = obsByPointId.get(p.id);
      const sk = getStationKey(
        p.stationSessionId ?? linkedObs?.stationSessionId,
        p.stationName ?? linkedObs?.stationName
      );
      if (sk) ptStationKey.set(p.id, sk);
    }

    const sampZ = new Map<string, number>();
    const sampStationKey = new Map<string, string>();
    const sampPointId = new Map<string, string>();
    for (const s of samples) {
      const linkedZ = s.pointId && ptZ.has(s.pointId) ? ptZ.get(s.pointId)! : s.elevationZ;
      sampZ.set(s.id, linkedZ);
      if (s.pointId) sampPointId.set(s.id, s.pointId);
      const parseSt = s.note?.match(/ST:([^·\s]+)/)?.[1];
      const sk = getStationKey(
        s.stationSessionId ?? (s.pointId ? undefined : undefined),
        s.stationName ?? parseSt
      ) || (s.pointId ? ptStationKey.get(s.pointId) ?? '' : '');
      if (sk) sampStationKey.set(s.id, sk);
    }

    const recSampZ = new Map<string, number>();
    const recSampStationKey = new Map<string, string>();
    const recSampPointId = new Map<string, string>();
    for (const r of records) {
      for (const s of r.samples ?? []) {
        const rk = `${r.id}:${s.id}`;
        const linkedZ = s.pointId && ptZ.has(s.pointId) ? ptZ.get(s.pointId)! : s.elevationZ;
        recSampZ.set(rk, linkedZ);
        if (s.pointId) recSampPointId.set(rk, s.pointId);
        const parseSt = s.note?.match(/ST:([^·\s]+)/)?.[1];
        const sk =
          getStationKey(
            s.stationSessionId ?? r.stationSessionId,
            s.stationName ?? r.stationName ?? parseSt
          ) || (s.pointId ? ptStationKey.get(s.pointId) ?? '' : '');
        if (sk) recSampStationKey.set(rk, sk);
      }
    }

    const stEffZ = new Map<string, number>();
    const stItemByKey = new Map<string, StationSessionChainItem>();
    for (const st of stationSessionsOrdered) {
      stEffZ.set(st.key, st.effStationZ);
      stItemByKey.set(st.key, st);
    }

    const resolveLiveCandZ = (
      candId?: string,
      entityId?: string,
      fallbackZ?: number
    ): number => {
      if (candId?.startsWith('sample:')) {
        const sid = candId.slice(7);
        if (sampZ.has(sid)) return sampZ.get(sid)!;
      } else if (candId?.startsWith('recsample:')) {
        const rk = candId.slice(10);
        if (recSampZ.has(rk)) return recSampZ.get(rk)!;
      }
      if (entityId && ptZ.has(entityId)) return ptZ.get(entityId)!;
      return fallbackZ ?? 0;
    };

    const resolveRefStationKey = (e: OverlapObservation | StationOverlapLinkEntry): string => {
      if (e.refStationKey) return e.refStationKey;
      const cand = candidateById.get(e.pointId);
      if (cand?.stationKey) return cand.stationKey;
      return ptStationKey.get(e.pointEntityId) ?? '';
    };

    // Configured non-base stations with at least 1 active entry
    const configuredKeys: string[] = [];
    const activeEntriesByKey = new Map<string, OverlapObservation[]>();
    const depsByKey = new Map<string, Set<string>>();

    for (const st of stationSessionsOrdered) {
      if (st.key === baseStationKey) continue;
      const cfg = workingConfigs[st.key];
      const rawList =
        st.key === primaryStationKey && primaryObsList
          ? primaryObsList
          : cfg?.entries ?? [];
      const active = rawList.filter((e) => !e.excluded);
      if (active.length === 0) continue;
      configuredKeys.push(st.key);
      activeEntriesByKey.set(st.key, active);
      const deps = new Set<string>();
      for (const e of active) {
        const rsk = resolveRefStationKey(e);
        if (rsk && rsk !== st.key) {
          deps.add(rsk);
        }
      }
      depsByKey.set(st.key, deps);
    }

    if (configuredKeys.length === 0) {
      setMoveError('高さ統一を実行するダブり点が設定されていません');
      return;
    }

    // Topological sort (upstream dependencies first, breaking ties by chronological orderIndex)
    const configuredSet = new Set(configuredKeys);
    const remaining = new Set(configuredKeys);
    const topoOrder: string[] = [];
    while (remaining.size > 0) {
      let picked: string | null = null;
      for (const k of configuredKeys) {
        if (!remaining.has(k)) continue;
        const deps = depsByKey.get(k);
        const hasUnresolvedConfiguredDep =
          deps &&
          Array.from(deps).some((d) => configuredSet.has(d) && remaining.has(d));
        if (!hasUnresolvedConfiguredDep) {
          picked = k;
          break;
        }
      }
      if (!picked) {
        picked = configuredKeys.find((k) => remaining.has(k)) ?? null;
      }
      if (!picked) break;
      topoOrder.push(picked);
      remaining.delete(picked);
    }

    // Determine which stations to execute
    const runSet = new Set<string>();
    if (runMode === 'full_chain') {
      for (const k of topoOrder) runSet.add(k);
    } else {
      if (primaryStationKey && activeEntriesByKey.has(primaryStationKey)) {
        runSet.add(primaryStationKey);
      }
      // Cascade downstream to any station whose reference depends on a shifted station
      let added = true;
      while (added) {
        added = false;
        for (const k of topoOrder) {
          if (runSet.has(k)) continue;
          const deps = depsByKey.get(k);
          if (deps && Array.from(deps).some((d) => runSet.has(d))) {
            runSet.add(k);
            added = true;
          }
        }
      }
    }

    const batchAdjustments: Array<{
      deltaZ: number;
      targetSessionId?: string;
      targetStationName?: string;
      pointIds?: string[];
      excludePointIds?: string[];
      adjustStationZ?: boolean;
      exactStationZ?: number;
      allSamples?: boolean;
    }> = [];

    const appliedSummaries: string[] = [];
    let primaryMeasureItemsForAppend: OverlapObservation[] = [];
    let primaryFinalSetup: StationSetup | null = null;
    let primaryDeltaZApplied = 0;
    let primaryScopeUsed: PairAlignScope = 'station_group';
    let primaryTargetPtIdSet = new Set<string>();

    for (const stKey of topoOrder) {
      if (!runSet.has(stKey)) continue;
      const stItem = stItemByKey.get(stKey);
      if (!stItem) continue;
      const curEffZ = stEffZ.get(stKey) ?? stItem.effStationZ;
      const cfgEntries = workingConfigs[stKey]?.entries ?? [];
      const sourceList =
        stKey === primaryStationKey && primaryObsList
          ? primaryObsList
          : cfgEntries;

      const recomputedAll = sourceList.map((entry) =>
        refreshObsEntry(entry, stItem, resolveLiveCandZ, curEffZ)
      );
      const calc = buildCalculationFromObsList(recomputedAll, stItem);
      if (!calc) continue;

      if (!calc.withinTol && !confirmOutlierOverride) {
        setTargetStationKey(stKey);
        setOverlapObsList(recomputedAll);
        setConfirmOutlierOverride(true);
        setMoveError(
          `器械点「${stItem.stationName}」のダブり点にZ較差超過があります（${calc.zSpreadMm.toFixed(1)}mm > 許容${backsightToleranceMm}mm）`
        );
        if (soundSettings) playErrorBeep(soundSettings);
        return;
      }

      const {setup, deltaZM, analysis} = calc;
      const pairItems = analysis.activeObs.filter((o) => o.mode === 'pair');
      const measureItems = analysis.activeObs.filter((o) => o.mode !== 'pair');
      const refIds = analysis.activeObs.map((o) => o.pointEntityId);
      const refCandIds = analysis.activeObs.map((o) => o.pointId);
      const refIdSet = new Set([...refIds, ...refCandIds]);
      const targetPtIds = pairItems
        .map((o) => o.targetPointEntityId)
        .filter((id): id is string => Boolean(id));
      const targetPtIdSet = new Set(targetPtIds);
      const targetCandIdSet = new Set(
        pairItems
          .map((o) => o.targetCandId)
          .filter((id): id is string => Boolean(id))
      );

      let scope: PairAlignScope = 'station_group';
      if (stKey === primaryStationKey && runMode === 'single_and_cascade') {
        if (pairItems.length > 0 && measureItems.length === 0) {
          const refSharesSession = analysis.activeObs.some(
            (o) => resolveRefStationKey(o) === stKey
          );
          scope = overrideScope ?? pairAlignScope;
          if (scope === 'station_group' && refSharesSession) {
            scope = 'point_only';
          }
        } else if (alignExistingSamples && samples.length > 0) {
          scope = 'all_samples';
        }
      }

      // Apply Z shift to in-memory elevation maps so downstream chained stations read updated heights
      const matchesWorkingStation = (sk: string | undefined) => sk === stKey;
      for (const [pid, zVal] of ptZ.entries()) {
        if (refIdSet.has(pid)) continue;
        const shouldShift =
          scope === 'all_samples'
            ? sampPointId.size > 0
              ? Array.from(sampPointId.values()).includes(pid) || targetPtIdSet.has(pid)
              : targetPtIdSet.has(pid)
            : scope === 'point_only'
            ? targetPtIdSet.has(pid)
            : matchesWorkingStation(ptStationKey.get(pid)) || targetPtIdSet.has(pid);
        if (shouldShift) {
          ptZ.set(pid, storeHeightValue(zVal + deltaZM));
        }
      }

      for (const [sid, zVal] of sampZ.entries()) {
        const linkedPid = sampPointId.get(sid);
        if ((linkedPid && refIdSet.has(linkedPid)) || refIdSet.has(`xs_pt_${sid}`) || refIdSet.has(`sample:${sid}`)) {
          continue;
        }
        const shouldShift =
          scope === 'all_samples'
            ? true
            : scope === 'point_only'
            ? (linkedPid ? targetPtIdSet.has(linkedPid) : false) ||
              targetCandIdSet.has(`sample:${sid}`)
            : matchesWorkingStation(sampStationKey.get(sid)) ||
              (linkedPid ? targetPtIdSet.has(linkedPid) : false) ||
              targetCandIdSet.has(`sample:${sid}`);
        if (shouldShift) {
          sampZ.set(sid, storeHeightValue(zVal + deltaZM));
        }
      }

      for (const [rk, zVal] of recSampZ.entries()) {
        const linkedPid = recSampPointId.get(rk);
        if ((linkedPid && refIdSet.has(linkedPid)) || refIdSet.has(`recsample:${rk}`)) {
          continue;
        }
        const shouldShift =
          scope === 'all_samples'
            ? true
            : scope === 'point_only'
            ? (linkedPid ? targetPtIdSet.has(linkedPid) : false) ||
              targetCandIdSet.has(`recsample:${rk}`)
            : matchesWorkingStation(recSampStationKey.get(rk)) ||
              (linkedPid ? targetPtIdSet.has(linkedPid) : false) ||
              targetCandIdSet.has(`recsample:${rk}`);
        if (shouldShift) {
          recSampZ.set(rk, storeHeightValue(zVal + deltaZM));
        }
      }

      if (scope !== 'point_only') {
        stEffZ.set(stKey, setup.stationZ);
      }

      batchAdjustments.push({
        deltaZ: deltaZM,
        targetSessionId: stItem.sessionId,
        targetStationName: stItem.stationName,
        pointIds: targetPtIds,
        excludePointIds: refIds,
        adjustStationZ: scope !== 'point_only',
        exactStationZ: scope !== 'point_only' ? setup.stationZ : undefined,
        allSamples: scope === 'all_samples',
      });

      workingConfigs[stKey] = {
        stationKey: stKey,
        stationSessionId: stItem.sessionId,
        stationName: stItem.stationName,
        isBaseDatum: workingConfigs[stKey]?.isBaseDatum,
        entries: toStationLinkEntries(recomputedAll),
        appliedDeltaZ: deltaZM,
        updatedAt: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
      };

      const dzSign = deltaZM >= 0 ? '+' : '';
      const tieNames = analysis.activeObs
        .map((o) => (o.mode === 'pair' ? `${o.pointName}⇄${o.targetPointName ?? ''}` : o.pointName))
        .join('・');
      appliedSummaries.push(`${stItem.stationName}[${tieNames}](${dzSign}${fmtHeight(deltaZM)}m)`);

      if (stKey === primaryStationKey) {
        primaryMeasureItemsForAppend = measureItems;
        primaryFinalSetup = setup;
        primaryDeltaZApplied = deltaZM;
        primaryScopeUsed = scope;
        primaryTargetPtIdSet = targetPtIdSet;
      }
    }

    updateOverlapConfigs(workingConfigs);

    if (onAdjustStationsBatchZ) {
      onAdjustStationsBatchZ(batchAdjustments);
    } else {
      // Fallback when batch handler is not provided
      setSamples((prev) =>
        prev.map((s) =>
          sampZ.has(s.id) ? {...s, elevationZ: sampZ.get(s.id)!} : s
        )
      );
      for (const adj of batchAdjustments) {
        if (onAdjustStationGroupZ) {
          onAdjustStationGroupZ(adj);
        } else if (adj.pointIds && adj.pointIds.length > 0) {
          onAdjustPointsZ?.(adj.deltaZ, adj.pointIds);
        }
      }
      if (primaryFinalSetup && primaryScopeUsed !== 'point_only' && onApplyStation && primaryStationKey === currentStationKey) {
        onApplyStation(primaryFinalSetup);
      }
    }

    // Optionally add observation sample(s) from the active live overlap shot(s)
    if (appendOverlapSample && primaryMeasureItemsForAppend.length > 0 && primaryFinalSetup) {
      const refOrigin =
        samples.length === 0
          ? {x: primaryFinalSetup.stationX, y: primaryFinalSetup.stationY}
          : effectiveOrigin;
      if (samples.length === 0) {
        setSectionOrigin({
          name: primaryFinalSetup.stationName,
          x: primaryFinalSetup.stationX,
          y: primaryFinalSetup.stationY,
        });
      }
      const vOff = parseFloat(poleVOffset) || 0;
      const hOff = parseFloat(poleHOffset) || 0;
      const newOverlapSamples: CrossSectionSample[] = primaryMeasureItemsForAppend.map((o) => {
        const pos = calcPointFromPolar({
          stationX: primaryFinalSetup!.stationX,
          stationY: primaryFinalSetup!.stationY,
          stationZ: primaryFinalSetup!.stationZ,
          hi: 0,
          ht: o.ht,
          haRad: o.haRad,
          vaRad: o.vaRad,
          sd: o.sd,
          zeroOffsetRad: primaryFinalSetup!.backsightZeroOffsetRad,
          scaleFactor,
          prismConstMm: selectedPrism.constantMm,
          ppm: o.ppm,
          face: 1,
          curvatureRefraction,
        });

        let offsetM = hOff;
        if (mode === 'cross' && bp && ep && alignment && alignment.hd > 0.001) {
          const ux = Math.cos(alignment.azimuthRad);
          const uy = Math.sin(alignment.azimuthRad);
          offsetM = (pos.x - bp.x) * -uy + (pos.y - bp.y) * ux + hOff;
        } else if (mode === 'longitudinal' && bp && ep && alignment && alignment.hd > 0.001) {
          const ux = Math.cos(alignment.azimuthRad);
          const uy = Math.sin(alignment.azimuthRad);
          offsetM = (pos.x - bp.x) * ux + (pos.y - bp.y) * uy + hOff;
        } else if (mode === 'radial_cross') {
          offsetM = Math.hypot(pos.x - refOrigin.x, pos.y - refOrigin.y) + hOff;
        }

        const fallbackName = stepSampleName(sampleName.trim() || 'R1', samples);
        return {
          id: `xs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          pointName: o.createdPointName.trim() || fallbackName,
          kind: o.createdKind.trim() || undefined,
          offsetM: storeDistValue(offsetM),
          hOffsetM: hOff !== 0 ? storeDistValue(hOff) : undefined,
          elevationZ: storeHeightValue(pos.z + vOff),
          x: storeCoordValue(pos.x),
          y: storeCoordValue(pos.y),
          note: `ST:${primaryFinalSetup!.stationName} · ダブり:${o.pointName}`,
          stationSessionId: primaryFinalSetup!.sessionId,
          stationName: primaryFinalSetup!.stationName,
          haRad: o.haRad,
          vaRad: o.vaRad,
          sd: o.sd,
          hd: pos.hd,
          vd: pos.vd,
          ht: o.ht,
        };
      });
      setSamples((prev) => {
        const nextList = [...prev, ...newOverlapSamples];
        const lastCreatedName = newOverlapSamples[newOverlapSamples.length - 1].pointName;
        setSampleName(stepSampleName(lastCreatedName, nextList));
        return nextList;
      });
    }

    if (kbmState && Math.abs(primaryDeltaZApplied) >= 1e-9) {
      const kbmWasShifted =
        primaryScopeUsed === 'all_samples' ||
        (kbmState.targetType === 'station' &&
          primaryScopeUsed === 'station_group' &&
          primaryStationKey === currentStationKey) ||
        (kbmState.targetType === 'point' && primaryTargetPtIdSet.has(kbmState.targetId));
      if (kbmWasShifted) {
        setKbmState((prev) =>
          prev
            ? {
                ...prev,
                benchmarkZ: storeHeightValue(prev.benchmarkZ + primaryDeltaZApplied),
                appliedDeltaZ: prev.appliedDeltaZ + primaryDeltaZApplied,
              }
            : null
        );
      }
    }

    onConsumePendingOverlap?.();
    const summary =
      appliedSummaries.length >= 2
        ? `連鎖統一 (${appliedSummaries.join(' → ')})`
        : appliedSummaries.length === 1
        ? `高さ基準を統一: ${appliedSummaries[0]}`
        : '高さ基準を更新しました';
    setMoveHistory((prev) => [summary, ...prev]);
    setNotice(summary);
    setShowMoveModal(false);
    setIsPickingOverlapFromMap(false);
    setActiveMapOverlapCandId(null);
    setPairRefCandId(null);
    setPairTargetCandId(null);
    setNearbyMapOverlapCandIds([]);
    setMapOverlapPromptBanner(null);
    setConfirmOutlierOverride(false);
    if (soundSettings) playSuccessBeep(soundSettings);
  };

  const applyOverlapAdjustment = (
    obsListToApply: OverlapObservation[],
    overrideScope?: PairAlignScope,
    explicitStationKey?: string
  ) => {
    executeOverlapChain({
      runMode: 'single_and_cascade',
      primaryStationKey: explicitStationKey || resolvedTargetStationKey,
      primaryObsList: obsListToApply,
      overrideScope,
    });
  };

  const handleConfirmStationMove = () => {
    applyOverlapAdjustment(overlapObsList);
  };

  const handleUnifyFullChain = () => {
    executeOverlapChain({
      runMode: 'full_chain',
      primaryStationKey: resolvedTargetStationKey,
      primaryObsList: overlapObsList.length > 0 ? overlapObsList : undefined,
    });
  };

  const handleAddPairToOverlapList = (applyImmediately = false) => {
    if (!pairRefCand || !pairTargetCand) return;
    if (pairRefCand.id === pairTargetCand.id) {
      setMoveError('① 基準点と② 合わせる点は異なる2点を選択してください');
      return;
    }
    setMoveError(null);
    setConfirmOutlierOverride(false);

    // Associate the pair with ②合致点's station when available
    const inferredStationKey =
      pairTargetCand.stationKey &&
      stationSessionsOrdered.some((s) => s.key === pairTargetCand.stationKey)
        ? pairTargetCand.stationKey
        : resolvedTargetStationKey;
    const stItem =
      stationSessionsOrdered.find((s) => s.key === inferredStationKey) ??
      activeTargetStation;

    const baseList =
      inferredStationKey === resolvedTargetStationKey
        ? overlapObsList
        : loadOverlapListForStation(inferredStationKey);

    const entry = buildPairObservation(pairRefCand, pairTargetCand, stItem);
    const nextObsList = [
      ...baseList.filter(
        (o) =>
          !(
            o.mode === 'pair' &&
            o.pointId === pairRefCand.id &&
            o.targetCandId === pairTargetCand.id
          )
      ),
      entry,
    ];
    if (inferredStationKey !== resolvedTargetStationKey) {
      setTargetStationKey(inferredStationKey);
    }
    setOverlapObsListAndPersist(nextObsList, inferredStationKey);
    if (applyImmediately) {
      applyOverlapAdjustment(nextObsList, undefined, inferredStationKey);
      return;
    }
    setPairRefCandId(null);
    setPairTargetCandId(null);
    setPairActiveSlot('ref');
    setMapPickedNotice(
      `${stItem ? `[${stItem.stationName}] ` : ''}ペア登録: ${pairRefCand.name} ⇄ ${pairTargetCand.name} (計${nextObsList.length}件)`
    );
    const nextAnalysis = analyzeOverlapObservations(nextObsList, backsightToleranceMm);
    if (nextAnalysis && !nextAnalysis.withinTol) {
      if (soundSettings) playErrorBeep(soundSettings);
    } else if (soundSettings) {
      playSuccessBeep(soundSettings);
    }
  };

  // KBM Benchmark Helpers
  const getKbmTargetInfo = (
    type: 'sample' | 'station' | 'point',
    id: string
  ): {name: string; currentZ: number} | null => {
    if (type === 'sample') {
      const s = samples.find((item) => item.id === id);
      return s ? {name: s.pointName, currentZ: s.elevationZ} : null;
    }
    if (type === 'point') {
      const p = points.find((item) => item.id === id);
      return p ? {name: p.name, currentZ: p.z} : null;
    }
    const curStZ = station.stationZ + (station.hiUnset ? 0 : station.hi);
    return {name: station.stationName || '器械点', currentZ: curStZ};
  };

  const handleOpenKbmModal = (
    presetType?: 'sample' | 'station' | 'point',
    presetId?: string
  ) => {
    const resolvedType: 'sample' | 'station' | 'point' =
      presetType ??
      kbmState?.targetType ??
      (samples.length > 0 ? 'sample' : points.length > 0 ? 'point' : 'station');
    const resolvedId =
      presetId ??
      (resolvedType === 'sample'
        ? kbmState?.targetType === 'sample' && samples.some((s) => s.id === kbmState.targetId)
          ? kbmState.targetId
          : samples[0]?.id ?? ''
        : resolvedType === 'point'
        ? kbmState?.targetType === 'point' && points.some((p) => p.id === kbmState.targetId)
          ? kbmState.targetId
          : points[0]?.id ?? ''
        : '__station__');
    setKbmTargetType(resolvedType);
    setKbmTargetId(resolvedId);
    setKbmHtInput(fmtHeight(ht));
    if (kbmState) {
      setKbmValueInput(String(kbmState.benchmarkZ));
    } else {
      setKbmValueInput('10.00');
    }
    setShowKbmModal(true);
  };

  const kbmTargetInfo = getKbmTargetInfo(kbmTargetType, kbmTargetId);
  const parsedKbmTargetZ = parseFloat(kbmValueInput);
  const kbmPreviewDelta =
    kbmTargetInfo && Number.isFinite(parsedKbmTargetZ)
      ? parsedKbmTargetZ - kbmTargetInfo.currentZ
      : null;

  const handleApplyKbm = () => {
    if (!kbmTargetInfo || !Number.isFinite(parsedKbmTargetZ)) return;
    const delta = parsedKbmTargetZ - kbmTargetInfo.currentZ;
    if (samples.length > 0) {
      setSamples((prev) =>
        prev.map((s) => ({
          ...s,
          elevationZ: storeHeightValue(s.elevationZ + delta),
        }))
      );
    }
    const linkedIds = samples
      .map((s) => s.pointId)
      .filter((id): id is string => Boolean(id));
    if (mode === 'radial_cross' || kbmTargetType === 'point') {
      onAdjustPointsZ?.(delta);
    } else if (linkedIds.length > 0) {
      onAdjustPointsZ?.(delta, linkedIds);
    }
    if (onApplyStation) {
      onApplyStation({
        ...station,
        isOriented: true,
        setupConfirmed: station.setupConfirmed ?? true,
        stationZ: station.stationZ + delta,
      });
    }
    const prevDelta = kbmState?.appliedDeltaZ ?? 0;
    setKbmState({
      targetType: kbmTargetType,
      targetId: kbmTargetId,
      pointName: kbmTargetInfo.name,
      benchmarkZ: parsedKbmTargetZ,
      appliedDeltaZ: prevDelta + delta,
    });
    const signStr = delta >= 0 ? `+${fmtHeight(delta)}` : fmtHeight(delta);
    setNotice(
      `KBM基準を「${kbmTargetInfo.name} = ${fmtHeight(parsedKbmTargetZ)}m」に設定（高さ補正 ${signStr}m）`
    );
    setShowKbmModal(false);
  };

  const handleClearKbm = () => {
    if (!kbmState) return;
    const rev = -kbmState.appliedDeltaZ;
    if (samples.length > 0 && Math.abs(rev) > 1e-9) {
      setSamples((prev) =>
        prev.map((s) => ({
          ...s,
          elevationZ: storeHeightValue(s.elevationZ + rev),
        }))
      );
    }
    if (Math.abs(rev) > 1e-9) {
      const linkedIds = samples
        .map((s) => s.pointId)
        .filter((id): id is string => Boolean(id));
      if (mode === 'radial_cross' || kbmState.targetType === 'point') {
        onAdjustPointsZ?.(rev);
      } else if (linkedIds.length > 0) {
        onAdjustPointsZ?.(rev, linkedIds);
      }
    }
    if (onApplyStation && Math.abs(rev) > 1e-9) {
      onApplyStation({
        ...station,
        stationZ: station.stationZ + rev,
      });
    }
    setNotice(`KBM基準（${kbmState.pointName}）を解除しました`);
    setKbmState(null);
    setShowKbmModal(false);
  };

  const handleDeleteSample = (id: string) => {
    setSamples((prev) => prev.filter((s) => s.id !== id));
    if (kbmState?.targetType === 'sample' && kbmState.targetId === id) {
      setKbmState((prev) => (prev ? {...prev, targetType: 'station', targetId: '__station__'} : null));
    }
  };

  const handleSaveSection = () => {
    if (projectedSamples.length === 0) return;
    const centerSample =
      projectedSamples.reduce((best, s) =>
        Math.abs(s.offsetM) < Math.abs(best.offsetM) ? s : best
      ) ?? projectedSamples[0];
    onSaveRecord({
      id: `cs_${Date.now()}`,
      mode,
      stationLabel: stationLabel.trim() || 'NO.0',
      chainageM: parseFloat(chainageM) || 0,
      centerX: centerSample.x,
      centerY: centerSample.y,
      centerZ: centerSample.elevationZ,
      samples: projectedSamples,
      createdAt: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
    });
    setNotice(`${stationLabel} (${MODE_BADGES[mode]}) を保存しました`);
    setSamples([]);
    setSectionOrigin(null);
    setMoveHistory([]);
    setSampleName(mode === 'radial_cross' ? 'R1' : 'C1');
  };

  const exportCsv = () => {
    const linesOut = ['測点,断面種別,点名,点種別,離れ・距離(m),地盤高Z(m),X,Y'];
    records.forEach((r) => {
      r.samples.forEach((s) => {
        linesOut.push(
          `${r.stationLabel},${MODE_BADGES[r.mode] ?? r.mode},${s.pointName},${s.kind ?? ''},${fmtDist(s.offsetM)},${fmtHeight(s.elevationZ)},${fmtCoord(s.x)},${fmtCoord(s.y)}`
        );
      });
    });
    triggerFileDownload(
      `${jobName}_cross_section.csv`,
      linesOut.join('\r\n'),
      'text/csv;charset=utf-8'
    );
  };

  const startMode = (nextMode: CrossSectionRecord['mode']) => {
    setMode(nextMode);
    setSamples([]);
    setSectionOrigin(null);
    setMoveHistory([]);
    setNotice(null);
    setErrorMsg(null);
    setWorkView('profile');
    if (nextMode === 'radial_cross') {
      setSampleName(radialDefaultBase);
      setStationLabel((prev) => (prev.startsWith('NO.') ? '放射断面1' : prev));
      setRadialSelectedCode(effectiveRadialKinds.find((k) => k !== '任意') ?? 'CB天');
      if (!verifyBacksight || !isStationReady) {
        const freshR = resolveUniquePointName(
          radialDefaultBase,
          allPointsForNaming ?? points,
          1
        ).name;
        radialResumeNameRef.current = freshR;
        setRadialInputName(freshR);
      }
    } else {
      setSampleName(defaultSampleName || 'C1');
      setStationLabel((prev) => (prev.startsWith('放射断面') ? 'NO.0+10.0' : prev));
    }
    setScreen('work');
  };

  const radialExtraMapData = useMemo(() => {
    const existingPointIds = new Set(points.map((p) => p.id));
    const extraSamples = projectedSamples.filter(
      (s) => !s.pointId || !existingPointIds.has(s.pointId)
    );
    const extraRecs = records.flatMap((r) =>
      (r.samples ?? [])
        .filter((s) => !s.pointId || !existingPointIds.has(s.pointId))
        .map((s) => ({r, s}))
    );
    const hasFilter = hiddenMapStationKeySet.size > 0 && seqMerge.stations.length >= 2;
    if (extraSamples.length === 0 && extraRecs.length === 0 && !hasFilter) {
      return {pointsOverride: undefined, linesOverride: undefined};
    }
    const extraPts: SurveyPoint[] = [
      ...extraRecs
        .filter(({r, s}) => {
          if (!hasFilter) return true;
          const sk = resolveStationKeyForSample(s, r.stationSessionId, r.stationName);
          return !sk || !hiddenMapStationKeySet.has(sk);
        })
        .map(({r, s}) => ({
          id: `rec_xs_pt_${r.id}:${s.id}`,
          name: s.pointName,
          x: s.x,
          y: s.y,
          z: s.elevationZ,
          code: s.kind || r.stationLabel,
          type: 'cross_section' as const,
          createdAt: '',
          stationSessionId: s.stationSessionId || r.stationSessionId,
          stationName: s.stationName || r.stationName,
        })),
      ...extraSamples
        .filter((s) => {
          if (!hasFilter) return true;
          const sk = resolveStationKeyForSample(s, station.sessionId, station.stationName);
          return !sk || !hiddenMapStationKeySet.has(sk);
        })
        .map((s) => ({
          id: `xs_pt_${s.id}`,
          name: s.pointName,
          x: s.x,
          y: s.y,
          z: s.elevationZ,
          code: s.kind || MODE_BADGES[mode],
          type: 'cross_section' as const,
          createdAt: '',
          stationSessionId: s.stationSessionId || station.sessionId,
          stationName: s.stationName || station.stationName,
        })),
    ];
    const basePts = hasFilter
      ? points.filter((pt) => {
          const sk = resolveStationKeyForPoint(pt);
          return !sk || !hiddenMapStationKeySet.has(sk);
        })
      : points;
    const combinedPts = [...basePts, ...extraPts];
    if (!hasFilter) {
      return {
        pointsOverride: combinedPts,
        linesOverride: undefined,
      };
    }
    const visIds = new Set(combinedPts.map((p) => p.id));
    const filteredLines = (lines ?? []).filter(
      (line) =>
        line.pointIds.length === 0 || line.pointIds.every((pid) => visIds.has(pid))
    );
    return {
      pointsOverride: combinedPts,
      linesOverride: filteredLines,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    points,
    lines,
    projectedSamples,
    records,
    mode,
    station.sessionId,
    station.stationName,
    hiddenMapStationKeySet,
    seqMerge.stations.length,
    stationLookupMaps,
  ]);

  const handleRadialNameChange = (next: string) => {
    setRadialInputName(next);
    if (!next.trim().endsWith('#')) {
      radialResumeNameRef.current = next;
    }
  };

  const handleRadialUndoMeasuredObs = (params: {
    obsId: string;
    pointId?: string;
    restorePointName: string;
    extraPointId?: string;
  }) => {
    onUndoMeasuredObs?.(params);
    if (params.pointId) {
      setSamples((prev) => prev.filter((s) => s.pointId !== params.pointId));
    }
    setRadialInputName(params.restorePointName);
    if (!params.restorePointName.trim().endsWith('#')) {
      radialResumeNameRef.current = params.restorePointName;
    }
  };

  const handleRadialDeletePoint = (id: string) => {
    onDeletePoint?.(id);
    setSamples((prev) => prev.filter((s) => s.pointId !== id));
  };

  const handleRadialAfterMeasureStored = (
    stored: RawObservation,
    meta: {
      dimension: '2D' | '3D';
      code: string;
      offsetOut: number;
      offsetRight: number;
      offsetZ: number;
    }
  ) => {
    const namingBase = allPointsForNaming ?? points;
    const poolWithStored: SurveyPoint[] = [
      ...namingBase,
      {
        id: stored.pointId ?? `tmp_${Date.now()}`,
        name: stored.targetName,
        x: stored.x,
        y: stored.y,
        z: stored.z,
        code: stored.code,
        type: 'cross_section',
        createdAt: '',
      },
    ];
    if (
      radialLastVerifyTargetRef.current &&
      stored.targetName.trim() === radialLastVerifyTargetRef.current
    ) {
      radialLastVerifyKeyRef.current = null;
      radialLastVerifyTargetRef.current = null;
      const resumed = resolveUniquePointName(
        radialResumeNameRef.current || radialDefaultBase,
        poolWithStored,
        1
      ).name;
      setRadialInputName(resumed);
      return;
    }
    const stepped = stepPointName(stored.targetName, 1);
    const nextR = resolveUniquePointName(stepped, poolWithStored, 1).name;
    radialResumeNameRef.current = nextR;
    setRadialInputName(nextR);

    if (stored.sd <= 0 || !stored.pointId) return;
    const hdVal = Math.hypot(stored.x - station.stationX, stored.y - station.stationY);
    const newSample: CrossSectionSample = {
      id: `xs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      pointId: stored.pointId,
      pointName: stored.targetName,
      kind: meta.code || undefined,
      offsetM: storeDistValue(hdVal),
      elevationZ: storeHeightValue(stored.z),
      x: storeCoordValue(stored.x),
      y: storeCoordValue(stored.y),
      note: `ST:${station.stationName}`,
      stationSessionId: station.sessionId,
      stationName: station.stationName,
      haRad: stored.haRad,
      vaRad: stored.vaRad,
      sd: stored.sd,
      hd: stored.hd,
      vd: stored.vd,
      ht: stored.ht,
      htUnset: stored.htUnset,
    };
    setSamples((prev) => {
      const idx = prev.findIndex((s) => s.pointId === stored.pointId);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = {...next[idx], ...newSample, id: next[idx].id};
        return next;
      }
      return [...prev, newSample];
    });
  };

  const switchOverlapPickMode = (nextMode: OverlapPickMode) => {
    setMoveError(null);
    setOverlapPickMode(nextMode);
    if (nextMode === 'pair') {
      if (activeMapOverlapCandId && !pairRefCandId) {
        setPairRefCandId(activeMapOverlapCandId);
        setPairActiveSlot('target');
      }
    } else if (pairRefCandId && !activeMapOverlapCandId) {
      setActiveMapOverlapCandId(pairRefCandId);
    }
  };

  const renderOverlapTopBanner = () => (
    <div className="pointer-events-none absolute top-2 left-2 right-2 z-30 flex justify-center">
      <div
        className={`pointer-events-auto rounded-xl border-2 px-2.5 py-1.5 shadow-lg space-y-1 text-xs font-extrabold max-w-lg w-full ${
          moveCalculation && !moveCalculation.withinTol
            ? 'bg-red-50 border-red-500 text-red-950'
            : 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
            <span className="truncate">ダブり点</span>
            <div className="inline-flex rounded-lg border border-amber-400 bg-white p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => switchOverlapPickMode('measure')}
                className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                  overlapPickMode === 'measure'
                    ? 'bg-[#FACC15] text-slate-950'
                    : 'text-slate-600'
                }`}
              >
                TS測距
              </button>
              <button
                type="button"
                onClick={() => switchOverlapPickMode('pair')}
                className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                  overlapPickMode === 'pair'
                    ? 'bg-[#FACC15] text-slate-950'
                    : 'text-slate-600'
                }`}
              >
                2点選択
              </button>
            </div>
            {moveCalculation && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold shrink-0 ${
                  moveCalculation.withinTol
                    ? 'bg-emerald-600 text-white'
                    : 'bg-red-600 text-white'
                }`}
              >
                {moveCalculation.analysis.activeObs.length}件{' '}
                {moveCalculation.analysis.activeObs.length >= 2
                  ? moveCalculation.withinTol
                    ? '平均OK'
                    : '⚠ 異常値あり'
                  : '登録済'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setConfirmOutlierOverride(false);
                setIsPickingOverlapFromMap(false);
                setShowMoveModal(true);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold ${
                overlapObsList.length > 0 || configuredStationCount >= 1
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-white hover:bg-amber-50 border border-amber-400 text-slate-900'
              }`}
            >
              {overlapObsList.length > 0 ? '確認・確定' : '器械点・一覧'}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPickingOverlapFromMap(false);
                setActiveMapOverlapCandId(null);
                setPairRefCandId(null);
                setPairTargetCandId(null);
                setNearbyMapOverlapCandIds([]);
                setMapOverlapPromptBanner(null);
              }}
              className="px-2 py-1 rounded-lg bg-white hover:bg-slate-100 border border-amber-400 text-[11px] font-extrabold text-slate-800"
            >
              閉じる
            </button>
          </div>
        </div>

        {stationSessionsOrdered.length >= 2 && (
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            <span className="text-[10px] font-extrabold text-[#92400E] shrink-0">
              対象器械点:
            </span>
            {stationSessionsOrdered.map((s, idx) => {
              const isSelected = s.key === resolvedTargetStationKey;
              const isBase = s.key === baseStationKey;
              const cfgEntries =
                s.key === resolvedTargetStationKey
                  ? overlapObsList.filter((o) => !o.excluded)
                  : (effectiveOverlapConfigs[s.key]?.entries ?? []).filter(
                      (e) => !e.excluded
                    );
              return (
                <React.Fragment key={s.key}>
                  {idx > 0 && (
                    <span className="text-[10px] text-amber-700 shrink-0">→</span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleSelectTargetStation(s.key)}
                    className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold whitespace-nowrap shrink-0 flex items-center gap-1 ${
                      isSelected
                        ? 'bg-slate-900 border-slate-950 text-white shadow-2xs'
                        : isBase
                        ? 'bg-emerald-100 border-emerald-400 text-emerald-950'
                        : cfgEntries.length > 0
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                        : 'bg-white border-amber-300 text-slate-700'
                    }`}
                  >
                    <span>{s.stationName}</span>
                    <span
                      className={`text-[9px] px-1 rounded ${
                        isSelected
                          ? 'bg-white/20 text-white'
                          : isBase
                          ? 'bg-emerald-600 text-white'
                          : cfgEntries.length > 0
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {isBase
                        ? '基準'
                        : cfgEntries.length > 0
                        ? `✓${cfgEntries.length}`
                        : '未'}
                    </span>
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        )}

        <div className="text-[10px] font-bold text-[#92400E] truncate">
          {overlapPickMode === 'pair'
            ? !pairRefCand
              ? `1点目（基準にする点）を平面からタップ${activeTargetStation ? ` · 対象:${activeTargetStation.stationName}` : ''}`
              : !pairTargetCand
              ? `①基準「${pairRefCand.stationName ? `@${pairRefCand.stationName} ` : ''}${pairRefCand.name}」選択済 → 2点目（高さを合わせる観測点）をタップ`
              : `①${pairRefCand.name} ⇄ ②${pairTargetCand.name} (ΔZ ${(pairRefCand.z - pairTargetCand.z) >= 0 ? '+' : ''}${fmtHeight(pairRefCand.z - pairTargetCand.z)}m)`
            : mapOverlapPromptBanner ||
              '平面図上の観測点・登録点をタップしてダブり点を選択・観測してください'}
        </div>
      </div>
    </div>
  );

  const renderOverlapBottomCard = () => (
    <div className="pointer-events-auto absolute bottom-2 left-2 right-2 z-30 rounded-2xl bg-white/95 backdrop-blur-xs border-2 border-[#CA8A04] px-3 py-2.5 shadow-2xl space-y-2 text-xs max-h-[54vh] overflow-y-auto">
      {nearbyMapOverlapCands.length >= 2 && (
        <div className="rounded-xl bg-amber-50 border border-amber-300 px-2.5 py-1.5 space-y-1">
          <div className="text-[10px] font-extrabold text-[#92400E]">
            同じ位置に複数の点があります（使用する器械点の点をタップして選択）
          </div>
          <div className="flex flex-wrap gap-1">
            {nearbyMapOverlapCands.map((nc) => {
              const isPicked =
                overlapPickMode === 'pair'
                  ? pairRefCandId === nc.id || pairTargetCandId === nc.id
                  : activeMapOverlapCandId === nc.id;
              return (
                <button
                  key={nc.id}
                  type="button"
                  onClick={() => selectOverlapCandFromMapOrNearby(nc)}
                  className={`px-2 py-1 rounded-lg border font-mono text-[10.5px] font-extrabold flex items-center gap-1 ${
                    isPicked
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 shadow-2xs'
                      : 'bg-white hover:bg-amber-100 border-amber-300 text-slate-800'
                  }`}
                >
                  {nc.stationName && (
                    <span className="px-1 py-0.2 rounded bg-slate-800 text-white text-[9px] font-sans">
                      @{nc.stationName}
                    </span>
                  )}
                  <span>{nc.name}</span>
                  <span className="text-emerald-700">Z{fmtHeight(nc.z)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {overlapPickMode === 'pair' ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-extrabold text-slate-800 text-[11px]">
              観測点2点を選んでダブり点にする
            </span>
            <div className="flex items-center gap-1 shrink-0">
              {(pairRefCand || pairTargetCand) && (
                <button
                  type="button"
                  onClick={() => {
                    setPairRefCandId(pairTargetCandId);
                    setPairTargetCandId(pairRefCandId);
                    setMoveError(null);
                  }}
                  className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[#92400E] text-[10.5px] font-extrabold flex items-center gap-1"
                >
                  <ArrowRightLeft className="w-3 h-3" />
                  <span>入替</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setIsPickingOverlapFromMap(false);
                  setShowMoveModal(true);
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-[10.5px] font-extrabold shrink-0 whitespace-nowrap"
              >
                リスト・器械点
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <div
              onClick={() => setPairActiveSlot('ref')}
              className={`rounded-xl border-2 px-2.5 py-1.5 cursor-pointer transition-colors ${
                pairActiveSlot === 'ref' && !pairRefCand
                  ? 'bg-emerald-50 border-emerald-500'
                  : pairRefCand
                  ? 'bg-emerald-50/80 border-emerald-400'
                  : 'bg-slate-50 border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-extrabold text-emerald-800">
                  ① 基準点 (固定)
                </span>
                {pairRefCand && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPairRefCandId(null);
                      setPairActiveSlot('ref');
                    }}
                    className="text-slate-400 hover:text-slate-700"
                    aria-label="基準点をクリア"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {pairRefCand ? (
                <div className="font-mono text-xs font-extrabold text-slate-950 truncate flex items-center gap-1">
                  {pairRefCand.stationName && (
                    <span className="px-1 rounded bg-emerald-700 text-white text-[9px] font-sans shrink-0">
                      @{pairRefCand.stationName}
                    </span>
                  )}
                  <span className="truncate">{pairRefCand.name}</span>
                  <span className="text-emerald-700 shrink-0">Z{fmtHeight(pairRefCand.z)}</span>
                </div>
              ) : (
                <div className="text-[10.5px] text-slate-500 font-bold">
                  タップして選択
                </div>
              )}
            </div>

            <div
              onClick={() => setPairActiveSlot('target')}
              className={`rounded-xl border-2 px-2.5 py-1.5 cursor-pointer transition-colors ${
                pairActiveSlot === 'target' && !pairTargetCand
                  ? 'bg-amber-50 border-[#CA8A04]'
                  : pairTargetCand
                  ? 'bg-amber-50/80 border-[#CA8A04]'
                  : 'bg-slate-50 border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-extrabold text-[#92400E]">
                  ② 合わせる点
                </span>
                {pairTargetCand && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPairTargetCandId(null);
                      setPairActiveSlot('target');
                    }}
                    className="text-slate-400 hover:text-slate-700"
                    aria-label="合わせる点をクリア"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {pairTargetCand ? (
                <div className="font-mono text-xs font-extrabold text-slate-950 truncate flex items-center gap-1">
                  {pairTargetCand.stationName && (
                    <span className="px-1 rounded bg-[#92400E] text-white text-[9px] font-sans shrink-0">
                      @{pairTargetCand.stationName}
                    </span>
                  )}
                  <span className="truncate">{pairTargetCand.name}</span>
                  <span className="text-[#B45309] shrink-0">Z{fmtHeight(pairTargetCand.z)}</span>
                </div>
              ) : (
                <div className="text-[10.5px] text-slate-500 font-bold">
                  タップして選択
                </div>
              )}
            </div>
          </div>

          {pairRefCand && pairTargetCand && (() => {
            const dz = pairRefCand.z - pairTargetCand.z;
            return (
              <div className="rounded-xl bg-amber-50/80 border border-amber-300 px-2.5 py-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                  <span className="font-sans font-bold text-slate-700">
                    高さ補正 ({pairTargetCand.name} → {pairRefCand.name})
                  </span>
                  <strong className="text-sm font-black text-[#B45309]">
                    ΔZ {dz >= 0 ? '+' : ''}
                    {fmtHeight(dz)} m
                  </strong>
                </div>
                <div className="text-[10px] font-bold text-slate-600">
                  {pairStationInfo.canGroupShift
                    ? `対象: ${pairStationInfo.dupStationName || '同一器械点'} の観測点(${pairStationInfo.groupPointCount}点)と器械点Zを補正`
                    : `対象: 「${pairTargetCand.name}」のZを補正（基準点 ${pairRefCand.name} は固定）`}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleAddPairToOverlapList(false)}
                    className="min-h-[36px] px-2 rounded-xl bg-white hover:bg-amber-50 border border-[#CA8A04] text-[#92400E] font-extrabold text-[11px]"
                  >
                    ペアに追加 ({overlapObsList.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddPairToOverlapList(true)}
                    className="min-h-[36px] px-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[11px] flex items-center justify-center gap-1"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {overlapObsList.length > 0 ? '追加して統一' : 'この2点で統一'}
                    </span>
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      ) : activeMapOverlapCand ? (() => {
        const hdCand = Math.hypot(
          activeMapOverlapCand.x - station.stationX,
          activeMapOverlapCand.y - station.stationY
        );
        const existingObs = overlapObsList.find(
          (o) => o.pointId === activeMapOverlapCand.id
        );
        const isSuspect =
          existingObs &&
          moveCalculation &&
          !moveCalculation.withinTol &&
          moveCalculation.analysis.suspectIds.includes(existingObs.id);
        return (
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {activeMapOverlapCand.stationName && (
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-white text-[10px] font-extrabold">
                      @{activeMapOverlapCand.stationName}
                    </span>
                  )}
                  <span className="font-mono text-sm font-black text-slate-950">
                    {activeMapOverlapCand.name}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[#FEF08A] text-[#92400E] text-[10px] font-extrabold">
                    {activeMapOverlapCand.source === 'point'
                      ? '登録点'
                      : activeMapOverlapCand.kind || '観測点'}
                  </span>
                  {existingObs && (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                        existingObs.excluded
                          ? 'bg-slate-200 text-slate-700'
                          : isSuspect
                          ? 'bg-red-600 text-white'
                          : 'bg-emerald-600 text-white'
                      }`}
                    >
                      {existingObs.excluded
                        ? '除外中'
                        : isSuspect
                        ? '⚠ 異常疑い'
                        : '✓ 観測済'}
                    </span>
                  )}
                </div>
                <div className="font-mono text-[11px] text-slate-600 mt-0.5">
                  基準Z{' '}
                  <strong className="text-emerald-700">
                    {fmtHeight(activeMapOverlapCand.z)}m
                  </strong>{' '}
                  · HD {fmtDist(hdCand)}m
                  {existingObs && (
                    <>
                      {' '}
                      · 補正{' '}
                      <strong className="text-[#B45309]">
                        {existingObs.deltaZM >= 0 ? '+' : ''}
                        {fmtHeight(existingObs.deltaZM)}m
                      </strong>
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveMapOverlapCandId(null)}
                aria-label="選択を閉じる"
                className="w-7 h-7 rounded-lg border border-slate-300 bg-slate-50 text-slate-600 flex items-center justify-center shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {resolvedTargetStationKey !== currentStationKey && (
              <div className="rounded-lg bg-amber-50 border border-amber-300 px-2.5 py-1.5 text-[10.5px] font-bold text-[#92400E] flex items-center justify-between gap-2">
                <span>
                  TS測距は現在器械点「{station.stationName}」で行います
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleSelectTargetStation(currentStationKey)}
                    className="px-2 py-0.5 rounded bg-white border border-amber-400 text-slate-900 font-extrabold text-[10px]"
                  >
                    {station.stationName}に切替
                  </button>
                  <button
                    type="button"
                    onClick={() => switchOverlapPickMode('pair')}
                    className="px-2 py-0.5 rounded bg-[#FACC15] border border-[#CA8A04] text-slate-950 font-extrabold text-[10px]"
                  >
                    2点選択へ
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
              <div className="flex items-center gap-1">
                <span className="text-[10.5px] font-bold text-slate-600">目標高 HT</span>
                <input
                  type="number"
                  step="0.01"
                  value={overlapHtUnset ? '' : overlapHtInput}
                  placeholder={overlapHtUnset ? '設定なし' : '1.500'}
                  disabled={overlapHtUnset}
                  onChange={(e) => {
                    setOverlapHtUnset(false);
                    setOverlapHtInput(e.target.value);
                  }}
                  className={`w-16 h-7 px-1.5 rounded border border-slate-300 font-mono font-bold text-right ${
                    overlapHtUnset
                      ? 'bg-slate-100 text-slate-400'
                      : 'bg-white text-slate-900'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setOverlapHtUnset((v) => !v)}
                  className={`h-7 px-1.5 rounded border text-[10px] font-extrabold ${
                    overlapHtUnset
                      ? 'bg-slate-800 border-slate-900 text-white'
                      : 'bg-white border-slate-300 text-slate-700'
                  }`}
                >
                  なし
                </button>
              </div>

              <div className="flex items-center gap-1.5 ml-auto">
                {isSimulator ? (
                  <button
                    type="button"
                    onClick={() => handleAimSimAtCandidate(activeMapOverlapCand.id)}
                    className="min-h-[34px] px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-extrabold text-[11px] flex items-center gap-1"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>DEMO視準</span>
                  </button>
                ) : (
                  onTurnToPoint &&
                  hdCand >= 0.001 && (
                    <button
                      type="button"
                      onClick={() =>
                        onTurnToPoint({
                          id: activeMapOverlapCand.pointEntityId,
                          name: activeMapOverlapCand.name,
                          x: activeMapOverlapCand.x,
                          y: activeMapOverlapCand.y,
                          z: activeMapOverlapCand.z,
                          code: activeMapOverlapCand.kind ?? '',
                          type: 'control',
                          createdAt: '',
                        })
                      }
                      className="min-h-[34px] px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-extrabold text-[11px] flex items-center gap-1"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      <span>TS旋回</span>
                    </button>
                  )
                )}
                {telemetry.isMeasuring ? (
                  <button
                    type="button"
                    onClick={() => onCancelMeasure?.()}
                    className="min-h-[34px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs"
                  >
                    観測中止
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      handleObserveOverlapCandidate(activeMapOverlapCand.id)
                    }
                    className="min-h-[34px] px-3.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-xs flex items-center gap-1"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>{existingObs ? '再観測' : 'ダブり観測'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })() : (
        <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-slate-700">
          <span>
            平面上の観測点・登録点をタップしてダブり点観測を行ってください（複数点・複数回移動可）
          </span>
          <button
            type="button"
            onClick={() => {
              setIsPickingOverlapFromMap(false);
              setShowMoveModal(true);
            }}
            className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-[10.5px] font-extrabold shrink-0 whitespace-nowrap"
          >
            リスト・器械点
          </button>
        </div>
      )}

      {moveError && (
        <div className="px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-300 text-red-700 font-bold text-[11px] flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{moveError}</span>
        </div>
      )}

      {moveCalculation && (
        <div className="pt-1.5 border-t border-slate-200 space-y-1.5">
          {!moveCalculation.withinTol ? (
            <div className="rounded-xl bg-red-50 border-2 border-red-400 p-2 space-y-1.5 text-red-900">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-1.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="font-extrabold text-xs text-red-800">
                      {moveCalculation.analysis.warningTitle}
                    </div>
                    <div className="text-[10.5px] font-bold text-red-700 leading-snug">
                      {moveCalculation.analysis.warningDetail}
                    </div>
                  </div>
                </div>
                {moveCalculation.analysis.outlierIds.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExcludeOutliers}
                    className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[10px] font-extrabold shrink-0 whitespace-nowrap"
                  >
                    異常点を除外
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-xl bg-emerald-50 border border-emerald-300 px-2.5 py-1.5 flex items-center justify-between gap-2 text-emerald-900">
              <div className="font-bold text-[11px]">
                {activeTargetStation ? `[${activeTargetStation.stationName}] ` : ''}
                {moveCalculation.analysis.activeObs.length >= 2
                  ? `✓ ${moveCalculation.analysis.activeObs.length}件 誤差範囲内 (${moveCalculation.zSpreadMm.toFixed(1)}mm ≤ ${backsightToleranceMm}mm) · 平均採用`
                  : '✓ 1件登録済（もう1件以上追加すると精度検証できます）'}
              </div>
              <div className="font-mono font-black text-xs text-emerald-800 shrink-0">
                ΔZ {moveCalculation.deltaZM >= 0 ? '+' : ''}
                {fmtHeight(moveCalculation.deltaZM)}m
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1">
            {overlapObsList.map((o) => {
              const devMm = moveCalculation.analysis.perObsDeviationMm[o.id] ?? 0;
              const isSuspect =
                !o.excluded &&
                !moveCalculation.withinTol &&
                moveCalculation.analysis.suspectIds.includes(o.id);
              const labelText =
                o.mode === 'pair'
                  ? `${o.pointName}⇄${o.targetPointName ?? ''}`
                  : o.pointName;
              return (
                <div
                  key={o.id}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10.5px] font-mono ${
                    o.excluded
                      ? 'bg-slate-100 border-slate-300 text-slate-500 line-through'
                      : isSuspect
                      ? 'bg-red-100 border-red-400 text-red-900 font-extrabold'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-950 font-bold'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (o.mode === 'pair') {
                        setOverlapPickMode('pair');
                        setPairRefCandId(o.pointId);
                        setPairTargetCandId(o.targetCandId ?? null);
                      } else {
                        setOverlapPickMode('measure');
                        setActiveMapOverlapCandId(o.pointId);
                      }
                    }}
                    className="flex items-center gap-1"
                  >
                    <span>{labelText}</span>
                    {overlapObsList.length >= 2 && (
                      <span className="text-[9.5px]">
                        ({devMm >= 0 ? '+' : ''}
                        {devMm.toFixed(1)}mm)
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleOverlapObsExcluded(o.id)}
                    title={o.excluded ? '平均計算に戻す' : 'この点を除外'}
                    className="px-1 rounded bg-white/80 border border-current text-[9px] font-sans font-extrabold"
                  >
                    {o.excluded ? '復帰' : '除外'}
                  </button>
                </div>
              );
            })}
          </div>

          <div className={`grid gap-1.5 pt-0.5 ${configuredStationCount >= 2 ? 'grid-cols-3' : 'grid-cols-2'}`}>
            <button
              type="button"
              onClick={() => {
                setConfirmOutlierOverride(false);
                setShowMoveModal(true);
              }}
              className="min-h-[38px] rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold text-xs"
            >
              詳細・一覧
            </button>
            <button
              type="button"
              disabled={!onApplyStation && !onAdjustStationGroupZ && !onAdjustStationsBatchZ}
              onClick={() => {
                if (!moveCalculation.withinTol) {
                  setConfirmOutlierOverride(false);
                  setShowMoveModal(true);
                  if (soundSettings) playErrorBeep(soundSettings);
                  return;
                }
                handleConfirmStationMove();
              }}
              className={`min-h-[38px] px-2 rounded-xl font-extrabold text-xs flex items-center justify-center gap-1 ${
                moveCalculation.withinTol
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-red-600 hover:bg-red-700 text-white'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {moveCalculation.withinTol
                  ? '統一して完了'
                  : '⚠ 警告確認'}
              </span>
            </button>
            {configuredStationCount >= 2 && (
              <button
                type="button"
                disabled={!onApplyStation && !onAdjustStationGroupZ && !onAdjustStationsBatchZ}
                onClick={handleUnifyFullChain}
                className="min-h-[38px] px-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] flex items-center justify-center gap-1"
              >
                <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">全{configuredStationCount}移動連鎖統一</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );

  const renderKbmAndMoveModals = () => (
    <>
      {showMoveModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowMoveModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl bg-white border border-slate-200 text-slate-900 max-h-[90dvh] flex flex-col pb-safe shadow-2xl overflow-hidden"
          >
            <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <div className="text-sm font-extrabold text-slate-900">
                  ダブり点観測（器械点ごとの高さ基準統一）
                </div>
                <div className="text-[11px] text-slate-500">
                  T1→T2→T3…と複数回移動しても器械点ごとにダブり点を設定して高さ基準を連鎖統一します
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMoveModal(false)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
              {/* Section 0: Station Chain Selector (器械点ごとのダブり点設定) */}
              {stationSessionsOrdered.length > 0 && (
                <div className="rounded-xl border border-slate-300 bg-slate-50 p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-slate-800 text-[11px]">
                      器械点ごとのダブり点設定 ({stationSessionsOrdered.length}器械点)
                    </span>
                    {stationSessionsOrdered.length >= 2 &&
                      resolvedTargetStationKey !== baseStationKey && (
                        <button
                          type="button"
                          onClick={() =>
                            handleToggleBaseDatumStation(resolvedTargetStationKey)
                          }
                          className="px-2 py-0.5 rounded-lg bg-white hover:bg-emerald-50 border border-emerald-400 text-emerald-800 text-[10px] font-extrabold"
                        >
                          この器械点を基準(固定)にする
                        </button>
                      )}
                  </div>

                  <div className="flex items-stretch gap-1.5 overflow-x-auto pb-1">
                    {stationSessionsOrdered.map((s, idx) => {
                      const isSelected = s.key === resolvedTargetStationKey;
                      const isBase = s.key === baseStationKey;
                      const entries =
                        s.key === resolvedTargetStationKey
                          ? overlapObsList.filter((o) => !o.excluded)
                          : (effectiveOverlapConfigs[s.key]?.entries ?? []).filter(
                              (e) => !e.excluded
                            );
                      const linkSummary = entries
                        .map((e) =>
                          e.mode === 'pair'
                            ? `${e.pointName}⇄${e.targetPointName ?? ''}`
                            : e.pointName
                        )
                        .join(',');
                      return (
                        <React.Fragment key={s.key}>
                          {idx > 0 && (
                            <div className="flex items-center text-slate-400 font-bold shrink-0">
                              →
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => handleSelectTargetStation(s.key)}
                            className={`min-w-[104px] max-w-[155px] px-2.5 py-1.5 rounded-xl border-2 text-left shrink-0 transition-colors ${
                              isSelected
                                ? 'bg-slate-900 border-slate-950 text-white shadow-2xs'
                                : isBase
                                ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                                : entries.length > 0
                                ? 'bg-emerald-50/70 border-emerald-300 text-slate-900'
                                : 'bg-white border-slate-300 text-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-extrabold text-[11px] truncate">
                                {s.stationName}
                                {s.isCurrent ? '(現在)' : ''}
                              </span>
                              <span
                                className={`px-1 rounded text-[9px] font-extrabold shrink-0 ${
                                  isSelected
                                    ? 'bg-white/20 text-white'
                                    : isBase
                                    ? 'bg-emerald-600 text-white'
                                    : entries.length > 0
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-slate-100 text-slate-500'
                                }`}
                              >
                                {isBase
                                  ? '基準固定'
                                  : entries.length > 0
                                  ? `✓${entries.length}`
                                  : '未設定'}
                              </span>
                            </div>
                            <div
                              className={`font-mono text-[10px] truncate mt-0.5 ${
                                isSelected ? 'text-amber-300' : 'text-slate-600'
                              }`}
                            >
                              {isBase
                                ? `Z ${fmtHeight(s.effStationZ)}m · ${s.pointCount}点`
                                : entries.length > 0
                                ? linkSummary
                                : `Z ${fmtHeight(s.effStationZ)}m · ${s.pointCount}点`}
                            </div>
                          </button>
                        </React.Fragment>
                      );
                    })}
                  </div>

                  {stationSessionsOrdered.length >= 2 &&
                    resolvedTargetStationKey === baseStationKey && (
                      <div className="rounded-lg bg-emerald-50 border border-emerald-300 px-2.5 py-1.5 text-[10.5px] font-bold text-emerald-900">
                        基準点（固定）: 他の器械点（T2, T3...）をタップして、それぞれのダブり点を設定してください。
                      </div>
                    )}
                </div>
              )}

              {/* Mode Switcher: TS測距でダブり vs 観測点2点を選んでダブり */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-300">
                <button
                  type="button"
                  onClick={() => switchOverlapPickMode('measure')}
                  className={`min-h-[36px] rounded-lg font-extrabold text-xs transition-colors ${
                    overlapPickMode === 'measure'
                      ? 'bg-[#FACC15] border border-[#CA8A04] text-slate-950 shadow-2xs'
                      : 'text-slate-600 hover:bg-white/60'
                  }`}
                >
                  TS測距でダブり
                </button>
                <button
                  type="button"
                  onClick={() => switchOverlapPickMode('pair')}
                  className={`min-h-[36px] rounded-lg font-extrabold text-xs transition-colors ${
                    overlapPickMode === 'pair'
                      ? 'bg-[#FACC15] border border-[#CA8A04] text-slate-950 shadow-2xs'
                      : 'text-slate-600 hover:bg-white/60'
                  }`}
                >
                  観測点2点を選んでダブり
                </button>
              </div>

              {overlapPickMode === 'measure' ? (
                <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 space-y-1.5">
                  {resolvedTargetStationKey !== currentStationKey && (
                    <div className="rounded-lg bg-white border border-amber-400 px-2.5 py-1.5 text-[10.5px] font-bold text-[#92400E] flex items-center justify-between gap-2">
                      <span>
                        TS測距は現在器械点「{station.stationName}」が対象になります
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleSelectTargetStation(currentStationKey)}
                          className="px-2 py-0.5 rounded bg-amber-100 border border-amber-400 text-slate-900 font-extrabold text-[10px]"
                        >
                          {station.stationName}へ切替
                        </button>
                        <button
                          type="button"
                          onClick={() => switchOverlapPickMode('pair')}
                          className="px-2 py-0.5 rounded bg-[#FACC15] border border-[#CA8A04] text-slate-950 font-extrabold text-[10px]"
                        >
                          2点選択へ
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#92400E]">
                      器械高(HI)不要・平面位置は器械設置値を使用
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] font-bold text-slate-600">目標高 HT</span>
                      <input
                        type="number"
                        step="0.01"
                        value={overlapHtUnset ? '' : overlapHtInput}
                        placeholder={overlapHtUnset ? '設定なし' : '1.500'}
                        disabled={overlapHtUnset}
                        onChange={(e) => {
                          setOverlapHtUnset(false);
                          setOverlapHtInput(e.target.value);
                        }}
                        className={`w-16 h-7 px-1.5 rounded border border-slate-300 font-mono font-bold text-right ${
                          overlapHtUnset ? 'bg-slate-100 text-slate-400' : 'bg-white text-slate-900'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setOverlapHtUnset((v) => !v)}
                        className={`h-7 px-1.5 rounded border text-[10px] font-extrabold whitespace-nowrap ${
                          overlapHtUnset
                            ? 'bg-slate-800 border-slate-900 text-white'
                            : 'bg-white border-slate-300 text-slate-700'
                        }`}
                      >
                        設定なし
                      </button>
                    </div>
                  </div>
                  <div className="text-[10px] font-mono text-slate-600">
                    対象ST:{activeTargetStation?.stationName ?? station.stationName} (X{' '}
                    {fmtCoord(activeTargetStation?.stationX ?? station.stationX)} · Y{' '}
                    {fmtCoord(activeTargetStation?.stationY ?? station.stationY)})
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-amber-50/70 border border-amber-300 p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-[#92400E]">
                      同じ位置の観測点を2つ選んで高さを揃えます（例: @T1 R1 ⇄ @T2 R1#）
                    </span>
                    {(pairRefCand || pairTargetCand) && (
                      <button
                        type="button"
                        onClick={() => {
                          setPairRefCandId(pairTargetCandId);
                          setPairTargetCandId(pairRefCandId);
                          setMoveError(null);
                        }}
                        className="px-2 py-1 rounded-lg bg-white hover:bg-amber-100 border border-amber-300 text-[#92400E] text-[10px] font-extrabold flex items-center gap-1 shrink-0"
                      >
                        <ArrowRightLeft className="w-3 h-3" />
                        <span>入替</span>
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPairActiveSlot('ref')}
                      className={`rounded-xl border-2 px-2.5 py-1.5 text-left ${
                        pairActiveSlot === 'ref'
                          ? 'bg-emerald-50 border-emerald-500'
                          : 'bg-white border-slate-300'
                      }`}
                    >
                      <div className="text-[10px] font-extrabold text-emerald-800">
                        ① 基準にする点 (固定)
                      </div>
                      <div className="font-mono font-bold text-slate-900 truncate">
                        {pairRefCand
                          ? `${pairRefCand.stationName ? `@${pairRefCand.stationName} ` : ''}${pairRefCand.name} (Z ${fmtHeight(pairRefCand.z)}m)`
                          : '下のリストまたは平面から選択'}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPairActiveSlot('target')}
                      className={`rounded-xl border-2 px-2.5 py-1.5 text-left ${
                        pairActiveSlot === 'target'
                          ? 'bg-amber-50 border-[#CA8A04]'
                          : 'bg-white border-slate-300'
                      }`}
                    >
                      <div className="text-[10px] font-extrabold text-[#92400E]">
                        ② 高さを合わせる点
                      </div>
                      <div className="font-mono font-bold text-slate-900 truncate">
                        {pairTargetCand
                          ? `${pairTargetCand.stationName ? `@${pairTargetCand.stationName} ` : ''}${pairTargetCand.name} (Z ${fmtHeight(pairTargetCand.z)}m)`
                          : '下のリストまたは平面から選択'}
                      </div>
                    </button>
                  </div>
                  {pairRefCand && pairTargetCand && (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="font-mono text-[11px] font-extrabold text-[#B45309]">
                        補正 ΔZ {(pairRefCand.z - pairTargetCand.z) >= 0 ? '+' : ''}
                        {fmtHeight(pairRefCand.z - pairTargetCand.z)} m
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleAddPairToOverlapList(false)}
                          className="min-h-[32px] px-2.5 rounded-lg bg-white hover:bg-amber-100 border border-[#CA8A04] text-[#92400E] font-extrabold text-[11px]"
                        >
                          ペア追加
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddPairToOverlapList(true)}
                          className="min-h-[32px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[11px]"
                        >
                          この2点で統一
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-bold text-slate-700">
                    {overlapPickMode === 'pair'
                      ? pairActiveSlot === 'ref'
                        ? '① 基準にする点を選択'
                        : '② 高さを合わせる点を選択'
                      : '① 高さを合わせるダブり点を選択して観測'}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                    <button
                      type="button"
                      onClick={handleStartPickOverlapFromMap}
                      className="min-h-[28px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[10.5px] font-extrabold flex items-center gap-1 shadow-2xs whitespace-nowrap"
                    >
                      <MapIcon className="w-3.5 h-3.5 shrink-0" />
                      <span>平面図から選択</span>
                    </button>
                    <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setCandidateTab('all')}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          candidateTab === 'all'
                            ? 'bg-[#FACC15] text-slate-950'
                            : 'text-slate-600'
                        }`}
                      >
                        すべて ({allOverlapCandidates.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setCandidateTab('samples')}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          candidateTab === 'samples'
                            ? 'bg-[#FACC15] text-slate-950'
                            : 'text-slate-600'
                        }`}
                      >
                        観測 ({sampleCandidates.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setCandidateTab('points')}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          candidateTab === 'points'
                            ? 'bg-[#FACC15] text-slate-950'
                            : 'text-slate-600'
                        }`}
                      >
                        登録 ({pointCandidates.length})
                      </button>
                    </div>
                  </div>
                </div>

                {stationSessionsOrdered.length >= 2 && (
                  <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                    <span className="text-[10px] font-bold text-slate-500 shrink-0">
                      器械点絞込:
                    </span>
                    <button
                      type="button"
                      onClick={() => setStationFilterKey('all')}
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-bold whitespace-nowrap shrink-0 ${
                        stationFilterKey === 'all'
                          ? 'bg-slate-800 border-slate-900 text-white'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      全器械点
                    </button>
                    {stationSessionsOrdered.map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => setStationFilterKey(s.key)}
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-bold whitespace-nowrap shrink-0 ${
                          stationFilterKey === s.key
                            ? 'bg-slate-800 border-slate-900 text-white'
                            : 'bg-white border-slate-300 text-slate-700'
                        }`}
                      >
                        {s.stationName} ({s.pointCount})
                      </button>
                    ))}
                  </div>
                )}

                {mapPickedNotice && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-800 text-[11px] font-extrabold flex items-center justify-between gap-2">
                    <span>{mapPickedNotice}</span>
                    <button
                      type="button"
                      onClick={() => setMapPickedNotice(null)}
                      className="text-emerald-700 font-black px-1"
                    >
                      ×
                    </button>
                  </div>
                )}

                {displayedCandidates.length === 0 ? (
                  <div className="text-slate-500 py-3 text-center">
                    該当するダブり点候補がありません（器械点絞込やタブを変更するか「平面図から選択」をご利用ください）
                  </div>
                ) : (
                  <div className="max-h-[170px] overflow-y-auto space-y-1 pr-0.5">
                    {displayedCandidates.map((cand) => {
                      const isSelected = selectedOverlapIds.includes(cand.id);
                      const isPairRef = pairRefCandId === cand.id;
                      const isPairTarget = pairTargetCandId === cand.id;
                      const obsItem = overlapObsList.find((o) => o.pointId === cand.id);
                      const isObserved = Boolean(obsItem);
                      return (
                        <div
                          key={cand.id}
                          className={`px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2 ${
                            isPairRef
                              ? 'bg-emerald-50 border-emerald-500'
                              : isPairTarget
                              ? 'bg-amber-50 border-[#CA8A04]'
                              : isObserved
                              ? 'bg-emerald-50 border-emerald-400'
                              : isSelected
                              ? 'bg-amber-50 border-[#CA8A04]'
                              : 'bg-white border-slate-200'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              overlapPickMode === 'pair'
                                ? pickPairCandidate(cand)
                                : toggleOverlapSelection(cand.id)
                            }
                            className="flex-1 text-left flex items-center gap-2 min-w-0"
                          >
                            {overlapPickMode === 'pair' ? (
                              <span
                                className={`px-1.5 h-5 rounded border flex items-center justify-center text-[10px] font-black shrink-0 ${
                                  isPairRef
                                    ? 'bg-emerald-600 border-emerald-700 text-white'
                                    : isPairTarget
                                    ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                    : 'bg-white border-slate-300 text-slate-400'
                                }`}
                              >
                                {isPairRef ? '①基準' : isPairTarget ? '②合致' : '選択'}
                              </span>
                            ) : (
                              <span
                                className={`w-4 h-4 rounded border flex items-center justify-center text-[10px] font-black shrink-0 ${
                                  isSelected
                                    ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                    : 'bg-white border-slate-300 text-transparent'
                                }`}
                              >
                                ✓
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="font-mono font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                                {cand.stationName && (
                                  <span className="px-1 py-0.2 rounded bg-slate-800 text-white text-[9px] font-sans font-extrabold">
                                    @{cand.stationName}
                                  </span>
                                )}
                                <span>{cand.name}</span>
                                <span className="text-[10px] text-emerald-700 font-mono">
                                  Z {fmtHeight(cand.z)}m
                                </span>
                              </div>
                              <div className="font-mono text-[10px] text-slate-500 truncate">
                                {cand.subLabel}
                              </div>
                            </div>
                          </button>

                          {overlapPickMode === 'pair' ? (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => pickPairCandidate(cand, 'ref')}
                                className={`min-h-[30px] px-2 rounded-lg border text-[10.5px] font-extrabold ${
                                  isPairRef
                                    ? 'bg-emerald-600 border-emerald-700 text-white'
                                    : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-900'
                                }`}
                              >
                                ①基準
                              </button>
                              <button
                                type="button"
                                onClick={() => pickPairCandidate(cand, 'target')}
                                className={`min-h-[30px] px-2 rounded-lg border text-[10.5px] font-extrabold ${
                                  isPairTarget
                                    ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                    : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-[#92400E]'
                                }`}
                              >
                                ②合致
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1 shrink-0">
                              {isSimulator && (
                                <button
                                  type="button"
                                  onClick={() => handleAimSimAtCandidate(cand.id)}
                                  title="DEMOプリズムをこの点へ移動"
                                  className="min-h-[34px] px-2 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 text-xs font-bold flex items-center gap-0.5"
                                >
                                  <Navigation className="w-3.5 h-3.5" />
                                  <span>視準</span>
                                </button>
                              )}
                              {telemetry.isMeasuring ? (
                                <button
                                  type="button"
                                  onClick={() => onCancelMeasure?.()}
                                  className="min-h-[34px] px-3 rounded-lg bg-red-600 hover:bg-red-700 border border-red-800 text-white font-bold text-xs"
                                >
                                  中止
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleObserveOverlapCandidate(cand.id)}
                                  className={`min-h-[34px] px-3 rounded-lg border font-bold text-xs ${
                                    isObserved
                                      ? 'bg-emerald-600 border-emerald-700 text-white'
                                      : 'bg-[#FACC15] hover:bg-[#EAB308] border-[#CA8A04] text-slate-950'
                                  }`}
                                >
                                  {isObserved ? '再観測' : '観測'}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {overlapObsList.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-200">
                  <div className="px-3 py-1.5 bg-slate-50 text-[11px] font-bold text-slate-700 flex items-center justify-between">
                    <span>
                      ② {activeTargetStation ? `[${activeTargetStation.stationName}] ` : ''}
                      登録済みダブり点 ({overlapObsList.filter((o) => !o.excluded).length}/
                      {overlapObsList.length}件 採用中)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setOverlapObsListAndPersist([]);
                        setConfirmOutlierOverride(false);
                      }}
                      className="text-slate-500 hover:text-red-600"
                    >
                      リセット
                    </button>
                  </div>
                  {overlapObsList.map((o) => {
                    const devMm =
                      moveCalculation?.analysis.perObsDeviationMm[o.id] ?? 0;
                    const isSuspect =
                      !o.excluded &&
                      moveCalculation &&
                      !moveCalculation.withinTol &&
                      moveCalculation.analysis.suspectIds.includes(o.id);
                    return (
                      <div
                        key={o.id}
                        className={`px-3 py-2 space-y-1.5 ${
                          o.excluded
                            ? 'bg-slate-50/70 opacity-65'
                            : isSuspect
                            ? 'bg-red-50'
                            : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 font-mono text-[11px]">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                              <span>
                                {o.mode === 'pair'
                                  ? `ペア: ${o.refStationName ? `@${o.refStationName} ` : ''}${o.pointName}(Z ${fmtHeight(o.z)}) ⇄ ${o.targetStationName ? `@${o.targetStationName} ` : ''}${o.targetPointName ?? ''}(Z ${fmtHeight(o.targetPointZ ?? 0)})`
                                  : `基準: ${o.refStationName ? `@${o.refStationName} ` : ''}${o.pointName} (Z ${fmtHeight(o.z)}m)`}
                              </span>
                              {o.excluded ? (
                                <span className="px-1.5 py-0.2 rounded bg-slate-200 text-slate-700 text-[9.5px] font-sans font-extrabold">
                                  除外中
                                </span>
                              ) : isSuspect ? (
                                <span className="px-1.5 py-0.2 rounded bg-red-600 text-white text-[9.5px] font-sans font-extrabold">
                                  ⚠ おかしい点
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[10px] text-slate-600">
                              {o.mode !== 'pair' && (
                                <>算出器械Z {fmtHeight(o.adjustedStationZ)}m · </>
                              )}
                              <span className="text-[#B45309] font-bold">
                                ΔZ {o.deltaZM >= 0 ? '+' : ''}
                                {fmtHeight(o.deltaZM)}m
                              </span>
                              {overlapObsList.length >= 2 && (
                                <>
                                  {' '}
                                  · 基準差{' '}
                                  <strong
                                    className={isSuspect ? 'text-red-600' : 'text-emerald-700'}
                                  >
                                    {devMm >= 0 ? '+' : ''}
                                    {devMm.toFixed(1)}mm
                                  </strong>
                                </>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => toggleOverlapObsExcluded(o.id)}
                              className={`min-h-[28px] px-2 rounded-lg border text-[10px] font-sans font-extrabold ${
                                o.excluded
                                  ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                                  : isSuspect
                                  ? 'bg-red-600 border-red-700 text-white'
                                  : 'bg-white border-slate-300 text-slate-700'
                              }`}
                            >
                              {o.excluded ? '復帰' : '除外'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmOutlierOverride(false);
                                setOverlapObsListAndPersist((prev) =>
                                  prev.filter((item) => item.id !== o.id)
                                );
                              }}
                              aria-label="削除"
                              className="min-w-[28px] min-h-[28px] flex items-center justify-center text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {appendOverlapSample && !o.excluded && (
                          <div className="grid grid-cols-2 gap-1.5 bg-slate-50 rounded-lg p-1.5 border border-slate-200">
                            <div>
                              <label className="block text-[9.5px] text-slate-500 font-bold mb-0.5">
                                作成する観測点名
                              </label>
                              <input
                                type="text"
                                value={o.createdPointName}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setOverlapObsListAndPersist((prev) =>
                                    prev.map((item) =>
                                      item.id === o.id
                                        ? {...item, createdPointName: val}
                                        : item
                                    )
                                  );
                                }}
                                className="w-full h-8 px-2 rounded-lg bg-white border border-slate-300 font-mono font-bold text-slate-900 text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[9.5px] text-slate-500 font-bold mb-0.5">
                                観測点の種別
                              </label>
                              <select
                                value={
                                  effectiveRadialKinds.includes(o.createdKind)
                                    ? o.createdKind
                                    : '__custom__'
                                }
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val !== '__custom__') {
                                    setOverlapObsListAndPersist((prev) =>
                                      prev.map((item) =>
                                        item.id === o.id ? {...item, createdKind: val} : item
                                      )
                                    );
                                  }
                                }}
                                className="w-full h-8 px-2 rounded-lg bg-white border border-slate-300 font-bold text-slate-900 text-xs appearance-none"
                              >
                                {effectiveRadialKinds
                                  .filter((k) => k !== '任意')
                                  .map((k) => (
                                    <option key={k} value={k}>
                                      {k}
                                    </option>
                                  ))}
                                {!effectiveRadialKinds.includes(o.createdKind) && (
                                  <option value="__custom__">
                                    {o.createdKind || '未指定'}
                                  </option>
                                )}
                              </select>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {moveCalculation && !moveCalculation.withinTol && (
                <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3 space-y-2 text-red-950">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-extrabold text-xs text-red-800">
                        {moveCalculation.analysis.warningTitle}
                      </div>
                      <div className="text-[11px] font-bold text-red-700 leading-snug">
                        {moveCalculation.analysis.warningDetail}
                      </div>
                    </div>
                  </div>
                  {moveCalculation.analysis.outlierIds.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExcludeOutliers}
                      className="w-full min-h-[38px] rounded-xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs flex items-center justify-center gap-1.5"
                    >
                      <span>
                        おかしいダブり点を除外して正常点のみで平均 (
                        {moveCalculation.analysis.cleanAvgStationZ !== null
                          ? `Z ${fmtHeight(moveCalculation.analysis.cleanAvgStationZ)}m`
                          : ''}
                        )
                      </span>
                    </button>
                  )}
                  {confirmOutlierOverride && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-white border border-red-300 text-[11px] font-extrabold text-red-700">
                      ⚠ 異常値が含まれた状態です。本当にこのまま全点平均で統一する場合は下の「警告を承知で適用」を押してください。
                    </div>
                  )}
                </div>
              )}

              {moveCalculation && (
                <div
                  className={`rounded-xl border p-3 space-y-2 ${
                    moveCalculation.withinTol
                      ? 'border-emerald-300 bg-emerald-50'
                      : 'border-amber-300 bg-amber-50'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span
                      className={
                        moveCalculation.withinTol ? 'text-emerald-800' : 'text-amber-900'
                      }
                    >
                      ③ 高さ基準統一プレビュー ({activeTargetStation?.stationName ?? station.stationName})
                    </span>
                    <span
                      className={
                        moveCalculation.withinTol ? 'text-emerald-700' : 'text-red-600'
                      }
                    >
                      {moveCalculation.withinTol
                        ? moveCalculation.analysis.activeObs.length >= 2
                          ? '誤差範囲内・平均採用'
                          : '高さ基準OK'
                        : 'Z較差超過'}
                    </span>
                  </div>
                  <div className="font-mono text-slate-900 text-[11px] bg-white/85 rounded-lg p-2 border border-emerald-200 space-y-0.5">
                    <div>
                      統一後の器械中心Z:{' '}
                      <strong className="text-emerald-700 text-xs">
                        {fmtHeight(moveCalculation.setup.stationZ)} m
                      </strong>{' '}
                      <span className="text-[#B45309] font-bold">
                        (ΔZ {moveCalculation.deltaZM >= 0 ? '+' : ''}
                        {fmtHeight(moveCalculation.deltaZM)} m)
                      </span>
                    </div>
                    <div className="text-slate-600">
                      器械XY(設置保持): X {fmtCoord(moveCalculation.setup.stationX)} · Y{' '}
                      {fmtCoord(moveCalculation.setup.stationY)}
                    </div>
                    {moveCalculation.analysis.activeObs.length >= 2 && (
                      <div className="text-slate-700">
                        採用{moveCalculation.analysis.activeObs.length}点のZ較差:{' '}
                        <strong
                          className={
                            moveCalculation.withinTol ? 'text-emerald-700' : 'text-red-600'
                          }
                        >
                          {moveCalculation.zSpreadMm.toFixed(1)} mm
                        </strong>{' '}
                        (許容 {backsightToleranceMm} mm)
                      </div>
                    )}
                  </div>

                  {pairStationInfo.hasPairItems &&
                  !moveCalculation.analysis.activeObs.some((o) => o.mode !== 'pair') ? (
                    <div className="space-y-1 bg-white/90 rounded-lg p-2 border border-slate-200">
                      <div className="text-[10.5px] font-bold text-slate-700">
                        2点選択ダブり時の補正範囲
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                        {pairStationInfo.canGroupShift && (
                          <button
                            type="button"
                            onClick={() => setPairAlignScope('station_group')}
                            className={`min-h-[34px] px-2 rounded-lg border text-[10.5px] font-extrabold ${
                              pairAlignScope === 'station_group'
                                ? 'bg-emerald-600 border-emerald-700 text-white'
                                : 'bg-slate-50 border-slate-300 text-slate-700'
                            }`}
                          >
                            {pairStationInfo.dupStationName || '同器械点'}の点({pairStationInfo.groupPointCount}点)+器械Z (推奨)
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPairAlignScope('point_only')}
                          className={`min-h-[34px] px-2 rounded-lg border text-[10.5px] font-extrabold ${
                            pairAlignScope === 'point_only' ||
                            (!pairStationInfo.canGroupShift && pairAlignScope === 'station_group')
                              ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                              : 'bg-slate-50 border-slate-300 text-slate-700'
                          }`}
                        >
                          選択した「②合わせる点」のみ補正
                        </button>
                        {samples.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setPairAlignScope('all_samples')}
                            className={`min-h-[34px] px-2 rounded-lg border text-[10.5px] font-extrabold ${
                              pairAlignScope === 'all_samples'
                                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                : 'bg-slate-50 border-slate-300 text-slate-700'
                            }`}
                          >
                            基準点以外の変化点+器械Z
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      {samples.length > 0 && (
                        <div className="space-y-1 bg-white/90 rounded-lg p-2 border border-slate-200">
                          <div className="text-[10.5px] font-bold text-slate-700">
                            既存変化点 ({samples.length}点) の扱い
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => setAlignExistingSamples(false)}
                              className={`min-h-[34px] px-2 rounded-lg border text-[10.5px] font-extrabold ${
                                !alignExistingSamples
                                  ? 'bg-emerald-600 border-emerald-700 text-white'
                                  : 'bg-slate-50 border-slate-300 text-slate-700'
                              }`}
                            >
                              新器械点のみ揃える (推奨)
                            </button>
                            <button
                              type="button"
                              onClick={() => setAlignExistingSamples(true)}
                              className={`min-h-[34px] px-2 rounded-lg border text-[10.5px] font-extrabold ${
                                alignExistingSamples
                                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                  : 'bg-slate-50 border-slate-300 text-slate-700'
                              }`}
                            >
                              既存変化点も ΔZ 補正
                            </button>
                          </div>
                        </div>
                      )}

                      <label className="flex items-center gap-2 text-[11px] font-bold text-slate-800 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={appendOverlapSample}
                          onChange={(e) => setAppendOverlapSample(e.target.checked)}
                          className="w-4 h-4 accent-emerald-600"
                        />
                        <span>ダブり観測点を変化点リストにも追加する</span>
                      </label>

                      {appendOverlapSample && (
                        <div className="space-y-1">
                          {moveCalculation.previewSamples.map((ps) => (
                            <div
                              key={ps.obsId}
                              className="px-2 py-1 rounded bg-white/80 border border-emerald-200 font-mono text-[10px] flex items-center justify-between gap-2"
                            >
                              <span className="font-bold text-slate-900 truncate">
                                新点 {ps.createdPointName}
                                {ps.createdKind ? ` [${ps.createdKind}]` : ''}
                              </span>
                              <span className="text-slate-600 shrink-0">
                                X {fmtCoord(ps.x)} / Y {fmtCoord(ps.y)} / Z {fmtHeight(ps.z)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {moveError && (
                <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-300 text-red-700 font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{moveError}</span>
                </div>
              )}
            </div>

            <div className="bg-white border-t border-slate-200 px-3.5 py-2.5 flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setConfirmOutlierOverride(false);
                  setShowMoveModal(false);
                }}
                className="min-h-[48px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold shrink-0"
              >
                閉じる
              </button>
              {configuredStationCount >= 2 && (
                <button
                  type="button"
                  disabled={!onApplyStation && !onAdjustStationGroupZ && !onAdjustStationsBatchZ}
                  onClick={handleUnifyFullChain}
                  className="flex-1 min-h-[48px] px-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] disabled:opacity-40 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1"
                >
                  <ArrowRightLeft className="w-4 h-4 shrink-0" />
                  <span className="truncate">全{configuredStationCount}移動を連鎖統一</span>
                </button>
              )}
              <button
                type="button"
                disabled={!moveCalculation || (!onApplyStation && !onAdjustStationGroupZ && !onAdjustStationsBatchZ)}
                onClick={handleConfirmStationMove}
                className={`flex-1 min-h-[48px] px-2 rounded-xl disabled:opacity-40 text-white font-extrabold text-xs flex items-center justify-center gap-1 ${
                  moveCalculation && !moveCalculation.withinTol
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {moveCalculation && !moveCalculation.withinTol
                    ? confirmOutlierOverride
                      ? '警告を承知で適用'
                      : '⚠ 警告あり (確認)'
                    : '高さ基準を統一する'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showKbmModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowKbmModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-2xl sm:rounded-xl bg-white border border-slate-200 text-slate-900 max-h-[90dvh] flex flex-col pb-safe shadow-2xl overflow-hidden"
          >
            <div className="bg-[#FEF9C3] px-4 py-3 border-b-2 border-[#CA8A04] flex items-center justify-between shrink-0">
              <div>
                <div className="text-sm font-extrabold text-slate-950">
                  高さ設定（KBM基準・目標高HT）
                </div>
                <div className="text-[11px] text-[#92400E] font-bold">
                  目標高HTの設定や、指定した測点を基準にした高さ基準(KBM)の統一ができます
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowKbmModal(false)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
              {onChangeHt && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#92400E]">目標高 HT 設定</span>
                    <span className="font-mono font-extrabold text-slate-900">
                      現在: {htUnset ? '設定なし' : `${fmtHeight(ht)} m`}
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    <button
                      type="button"
                      onClick={() => onChangeHt(0, true)}
                      className={`min-h-[34px] rounded-lg border text-[10.5px] font-extrabold ${
                        htUnset
                          ? 'bg-slate-800 border-slate-900 text-white'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      なし
                    </button>
                    {[0, 1.5, 1.6, 1.8].map((preset) => {
                      const active = !htUnset && Math.abs(ht - preset) < 1e-4;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setKbmHtInput(fmtHeight(preset));
                            onChangeHt(preset, false);
                          }}
                          className={`min-h-[34px] rounded-lg border font-mono text-[11px] font-extrabold ${
                            active
                              ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                              : 'bg-white border-slate-300 text-slate-800'
                          }`}
                        >
                          {preset.toFixed(1)}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.001"
                      value={kbmHtInput}
                      onChange={(e) => setKbmHtInput(e.target.value)}
                      className="flex-1 h-9 px-2.5 rounded-lg bg-white border border-slate-300 font-mono font-bold text-right text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const v = parseFloat(kbmHtInput);
                        if (Number.isFinite(v)) {
                          onChangeHt(v, false);
                        }
                      }}
                      className="min-h-[36px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-[11px]"
                    >
                      HT反映
                    </button>
                    {onOpenDecimalSettings && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowKbmModal(false);
                          onOpenDecimalSettings();
                        }}
                        className="min-h-[36px] px-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold text-[10.5px] whitespace-nowrap"
                      >
                        Z桁数({getActiveCalc().height.digits})
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="font-bold text-slate-700">① KBMにする測点を選択</div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    disabled={samples.length === 0}
                    onClick={() => {
                      setKbmTargetType('sample');
                      if (samples[0]) setKbmTargetId(samples[0].id);
                    }}
                    className={`min-h-[36px] rounded-lg border font-bold text-[11px] disabled:opacity-40 ${
                      kbmTargetType === 'sample'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-300 text-slate-700'
                    }`}
                  >
                    変化点 ({samples.length})
                  </button>
                  <button
                    type="button"
                    disabled={points.length === 0}
                    onClick={() => {
                      setKbmTargetType('point');
                      if (points[0]) setKbmTargetId(points[0].id);
                    }}
                    className={`min-h-[36px] rounded-lg border font-bold text-[11px] disabled:opacity-40 ${
                      kbmTargetType === 'point'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-300 text-slate-700'
                    }`}
                  >
                    登録点 ({points.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setKbmTargetType('station');
                      setKbmTargetId('__station__');
                    }}
                    className={`min-h-[36px] rounded-lg border font-bold text-[11px] ${
                      kbmTargetType === 'station'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-300 text-slate-700'
                    }`}
                  >
                    器械点 ({station.stationName})
                  </button>
                </div>

                {kbmTargetType === 'sample' && samples.length > 0 && (
                  <div className="max-h-[145px] overflow-y-auto space-y-1 border border-slate-200 rounded-xl p-1.5 bg-slate-50">
                    {samples.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setKbmTargetId(s.id)}
                        className={`w-full px-2.5 py-1.5 rounded-lg border flex items-center justify-between font-mono text-left ${
                          kbmTargetId === s.id
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-950 font-extrabold'
                            : 'bg-white border-slate-200 text-slate-800'
                        }`}
                      >
                        <span>
                          {s.pointName}
                          {s.kind ? ` [${s.kind}]` : ''}
                        </span>
                        <span className="text-emerald-700">Z {fmtHeight(s.elevationZ)}m</span>
                      </button>
                    ))}
                  </div>
                )}

                {kbmTargetType === 'point' && points.length > 0 && (
                  <select
                    value={kbmTargetId}
                    onChange={(e) => setKbmTargetId(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl bg-slate-50 border border-slate-300 font-mono font-bold text-slate-900"
                  >
                    {points.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (Z {fmtHeight(p.z)}m)
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="font-bold text-slate-700">② KBM基準高 (m)</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['0', '10.00', '100'] as const).map((preset) => {
                    const active = Math.abs((parseFloat(kbmValueInput) || NaN) - parseFloat(preset)) < 1e-6;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setKbmValueInput(preset)}
                        className={`min-h-[42px] rounded-xl border-2 font-mono font-black text-sm ${
                          active
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 shadow-2xs'
                            : 'bg-slate-50 hover:bg-amber-50 border-slate-300 text-slate-800'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-600 shrink-0">任意高さ (m)</span>
                  <input
                    type="number"
                    step="0.001"
                    value={kbmValueInput}
                    onChange={(e) => setKbmValueInput(e.target.value)}
                    className="flex-1 h-10 px-3 rounded-xl bg-white border border-slate-300 font-mono font-extrabold text-right text-sm text-slate-950"
                  />
                </div>
              </div>

              {kbmTargetInfo && kbmPreviewDelta !== null && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-300 p-2.5 font-mono text-[11px] space-y-1">
                  <div className="flex justify-between">
                    <span className="font-sans font-bold text-slate-700">
                      基準点 ({kbmTargetInfo.name}) 現在Z
                    </span>
                    <span className="font-bold text-slate-900">
                      {fmtHeight(kbmTargetInfo.currentZ)} m
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-sans font-bold text-emerald-800">設定KBM高さ</span>
                    <span className="font-extrabold text-emerald-800">
                      {fmtHeight(parsedKbmTargetZ)} m
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-emerald-200 pt-1">
                    <span className="font-sans font-bold text-[#92400E]">全点・器械点への補正 ΔZ</span>
                    <span className="font-extrabold text-[#B45309]">
                      {kbmPreviewDelta >= 0 ? '+' : ''}
                      {fmtHeight(kbmPreviewDelta)} m
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="bg-white border-t border-slate-200 px-3.5 py-2.5 flex items-center gap-2 shrink-0">
              {kbmState && (
                <button
                  type="button"
                  onClick={handleClearKbm}
                  className="min-h-[46px] px-3 rounded-xl bg-red-50 hover:bg-red-100 border border-red-300 text-red-700 font-extrabold text-xs shrink-0"
                >
                  KBM解除
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowKbmModal(false)}
                className="flex-1 min-h-[46px] rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold text-xs"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={!kbmTargetInfo || kbmPreviewDelta === null}
                onClick={handleApplyKbm}
                className="flex-1 min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-extrabold text-xs flex items-center justify-center gap-1"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>KBMを適用</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (screen === 'hub') {
    return (
      <div className="h-full flex flex-col bg-[#F8FAFC] text-slate-900 p-3 space-y-3 overflow-y-auto">
        {!isStationReady && (
          <div className="rounded-xl bg-amber-100 border-2 border-amber-400 px-3 py-2.5 flex items-center justify-between gap-2 text-xs text-amber-950 shrink-0">
            <div className="flex items-center gap-1.5 font-extrabold min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>器械点が設定されていません。観測前に器械設置を行ってください</span>
            </div>
            <button
              type="button"
              onClick={onOpenStationSetup}
              className="min-h-[32px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold shrink-0 whitespace-nowrap"
            >
              器械設置へ
            </button>
          </div>
        )}
        <div className="rounded-xl bg-white border border-slate-200 p-3 flex items-center gap-3 shadow-2xs">
          <div className="w-12 text-xs font-bold text-slate-500 text-center">機器</div>
          <button
            type="button"
            onClick={onOpenStationSetup}
            className="flex-1 min-h-[60px] px-3.5 rounded-xl bg-white hover:bg-[#FEFCE8] border-2 border-slate-200 hover:border-[#CA8A04] flex items-center gap-3 text-left transition-colors shadow-2xs"
          >
            {isStationReady ? (
              <IconMoveStationIllust className="w-10 h-10 shrink-0" />
            ) : (
              <IconStationSetupIllust className="w-10 h-10 shrink-0" />
            )}
            <div>
              <div className="text-sm font-extrabold text-slate-900">
                {isStationReady ? '器械点移動・再設置' : '器械設置'}
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                ST:{station.stationName} · {isStationReady ? '設置済' : '未確定'}
              </div>
            </div>
          </button>
        </div>

        <div className="rounded-xl bg-white border border-slate-200 p-3 flex items-stretch gap-3 shadow-2xs">
          <div className="w-12 text-xs font-bold text-slate-500 flex items-center justify-center">
            観測
          </div>
          <div className="flex-1 space-y-2">
            {(
              [
                {
                  id: 'longitudinal',
                  title: '縦断観測',
                  desc: '中心線(BP→EP)沿いの追加距離・地盤高観測',
                  icon: <IconLongitudinalIllust className="w-10 h-10 shrink-0" />,
                },
                {
                  id: 'cross',
                  title: '横断観測',
                  desc: '路線中心線に対する左右断面オフセット・高低差',
                  icon: <IconCrossIllust className="w-10 h-10 shrink-0" />,
                },
                {
                  id: 'radial_cross',
                  title: '放射横断観測',
                  desc: '任意方向の横断観測（移動後は「高さ揃え」で統合）',
                  icon: <IconRadialCrossIllust className="w-10 h-10 shrink-0" />,
                },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => startMode(item.id)}
                className="w-full min-h-[68px] px-3.5 rounded-xl bg-white hover:bg-[#FEFCE8] border-2 border-slate-200 hover:border-[#CA8A04] text-left flex items-center gap-3 transition-colors shadow-2xs"
              >
                {item.icon}
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-slate-900">{item.title}</div>
                  <div className="text-[11px] text-slate-500">{item.desc}</div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {records.length > 0 && (
          <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2 text-xs shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-700">記録済み断面 ({records.length}件)</span>
              <button
                type="button"
                onClick={exportCsv}
                className="min-h-[38px] px-3 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>CSV出力</span>
              </button>
            </div>
            <div className="divide-y divide-slate-200">
              {records.map((r) => (
                <div key={r.id} className="py-2 flex items-center justify-between">
                  <div>
                    <div className="font-bold text-slate-900 flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-[#FEF08A] text-[#92400E] text-[10px] font-extrabold">
                        {MODE_BADGES[r.mode] ?? r.mode}
                      </span>
                      <span>
                        {r.stationLabel} ({r.samples.length}点)
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">
                      中心Z {fmtHeight(r.centerZ)}m · {r.createdAt}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteRecord(r.id)}
                    aria-label="断面記録を削除"
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {showUnificationModal && (
          <ElevationUnificationPanel
            job={
              activeJob ?? {
                id: 'tmp_job',
                name: jobName,
                zone: zone ?? 9,
                scaleFactor,
                createdAt: '',
                points,
                lines: lines ?? [],
                observations: observations ?? [],
                inspections: [],
                station,
                stationHistory,
                photos: photos ?? [],
                traverseHistory: [],
                tieHistory: [],
                crossSections: records,
              }
            }
            extraCurrentSamples={samples}
            config={elevationUnification ?? localUnificationConfig}
            backgroundMap={backgroundMap}
            onChangeBackgroundMap={onChangeBackgroundMap}
            mapOverlay={mapOverlay}
            onChangeConfig={(next) => {
              if (onChangeElevationUnification) {
                onChangeElevationUnification(next);
              } else {
                setLocalUnificationConfig(next);
              }
            }}
            onClose={() => setShowUnificationModal(false)}
          />
        )}
      </div>
    );
  }

  const renderElevationInspectionCard = (allowSetTargetName = false) => {
    if (!inspectedMapPoint) return null;
    const stBaseZ = station.stationZ + (station.hiUnset ? 0 : station.hi);
    const dzFromStation = inspectedMapPoint.z - stBaseZ;
    const hdFromStation = Math.hypot(
      inspectedMapPoint.x - station.stationX,
      inspectedMapPoint.y - station.stationY
    );
    const kbmDiff = kbmState ? inspectedMapPoint.z - kbmState.benchmarkZ : null;
    return (
      <div className="pointer-events-auto absolute bottom-2 left-2 right-2 z-30 rounded-2xl bg-white/95 backdrop-blur-xs border-2 border-emerald-500 px-3 py-2.5 shadow-xl space-y-2 text-xs">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-mono text-sm font-extrabold text-slate-950">
                {inspectedMapPoint.name}
              </span>
              {inspectedMapMeta?.kindLabel && (
                <span className="px-1.5 py-0.5 rounded bg-[#FEF08A] text-[#92400E] text-[10px] font-extrabold">
                  {inspectedMapMeta.kindLabel}
                </span>
              )}
              {inspectedMapMeta?.sectionLabel && (
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                  {inspectedMapMeta.sectionLabel}
                </span>
              )}
              {inspectedMapMeta?.isKbm && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-extrabold">
                  KBM
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {hasPointElevation(inspectedMapPoint) && (
              <div className="text-right font-mono tabular-nums">
                <span className="text-[10px] font-sans font-bold text-emerald-700 mr-1">
                  高さ Z
                </span>
                <span className="text-lg font-black text-emerald-700">
                  {fmtHeight(inspectedMapPoint.z)}m
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={() => setInspectedMapPointId(null)}
              aria-label="閉じる"
              className="w-8 h-8 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-slate-700 tabular-nums bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
          {hasPointElevation(inspectedMapPoint) && (
            <>
              <span>
                ST比{' '}
                <strong className={dzFromStation >= 0 ? 'text-emerald-700' : 'text-red-600'}>
                  {dzFromStation >= 0 ? '+' : ''}
                  {fmtHeight(dzFromStation)}m
                </strong>
              </span>
              {kbmDiff !== null && kbmState && (
                <span>
                  KBM比{' '}
                  <strong className={kbmDiff >= 0 ? 'text-emerald-700' : 'text-red-600'}>
                  {kbmDiff >= 0 ? '+' : ''}
                  {fmtHeight(kbmDiff)}m
                </strong>
              </span>
              )}
            </>
          )}
          <span>HD {fmtDist(hdFromStation)}m</span>
          {inspectedMapMeta?.offsetM != null && (
            <span className="text-[#B45309] font-bold">
              離 {fmtDist(inspectedMapMeta.offsetM)}m
            </span>
          )}
          <span className="text-slate-500">
            X {fmtCoord(inspectedMapPoint.x)} · Y {fmtCoord(inspectedMapPoint.y)}
          </span>
        </div>

        {(onTurnToPoint ||
          inspectedMapMeta?.kbmTarget ||
          allowSetTargetName ||
          (isSimulator && onMoveSimPrism)) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {onTurnToPoint && hdFromStation >= 0.001 && (
              <button
                type="button"
                onClick={() => onTurnToPoint(inspectedMapPoint)}
                className="min-h-[34px] px-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] flex items-center gap-1 whitespace-nowrap"
              >
                <Navigation className="w-3.5 h-3.5" />
                <span>TS旋回</span>
              </button>
            )}
            {inspectedMapMeta?.kbmTarget && (
              <button
                type="button"
                onClick={() =>
                  handleOpenKbmModal(
                    inspectedMapMeta.kbmTarget!.type,
                    inspectedMapMeta.kbmTarget!.id
                  )
                }
                className="min-h-[34px] px-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-400 text-emerald-900 font-extrabold text-[11px] whitespace-nowrap"
              >
                KBM基準に設定
              </button>
            )}
            {allowSetTargetName && (
              <button
                type="button"
                onClick={() => {
                  const base = inspectedMapPoint.name.trim();
                  handleRadialNameChange(base.endsWith('#') ? base : `${base}#`);
                  setInspectedMapPointId(null);
                }}
                className="min-h-[34px] px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-extrabold text-[11px] whitespace-nowrap"
              >
                この点名で再測
              </button>
            )}
            {isSimulator && onMoveSimPrism && (
              <button
                type="button"
                onClick={() =>
                  onMoveSimPrism(
                    inspectedMapPoint.x,
                    inspectedMapPoint.y,
                    inspectedMapPoint.z
                  )
                }
                className="min-h-[34px] px-2.5 rounded-xl bg-[#FEF9C3] hover:bg-[#FEF08A] border border-amber-400 text-slate-900 font-extrabold text-[11px] whitespace-nowrap"
              >
                DEMOプリズム移動
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  if (mode === 'radial_cross' && onMeasureAndStore) {
    return (
      <>
        <RadialCrossStudio
          points={points}
          lines={lines}
          observations={observations}
          memos={memos}
          structures={structures}
          photos={photos}
          station={station}
          stationHistory={stationHistory}
          telemetry={telemetry}
          simPrism={simPrism}
          scaleFactor={scaleFactor}
          selectedPrism={selectedPrism}
          ht={ht}
          htUnset={htUnset}
          zone={zone}
          curvatureRefraction={curvatureRefraction}
          isSimulator={isSimulator}
          backgroundMap={backgroundMap}
          onChangeBackgroundMap={onChangeBackgroundMap}
          mapOverlay={mapOverlay}
          soundSettings={soundSettings}
          shutterConfig={shutterConfig}
          isStationReady={isStationReady}
          defaultTwoFace={defaultTwoFace}
          showElectronicLevel={showElectronicLevel}
          onOpenElectronicLevel={onOpenElectronicLevel}
          onSetEdmMode={onSetEdmMode}
          onReleaseTracking={onReleaseTracking}
          verifyBacksight={verifyBacksight}
          onSkipVerifyBacksight={onSkipVerifyBacksight}
          samples={projectedSamples}
          records={records}
          pointName={radialInputName}
          onChangePointName={handleRadialNameChange}
          kinds={effectiveRadialKinds}
          selectedKind={radialSelectedCode}
          onChangeSelectedKind={setRadialSelectedCode}
          customKind={customKindText}
          onChangeCustomKind={setCustomKindText}
          labelMode={radialMapLabelMode}
          onChangeLabelMode={handleChangeRadialMapLabelMode}
          kbmState={kbmState}
          seqMerge={seqMerge}
          hiddenStationKeys={hiddenMapStationKeys}
          onToggleStationVisibility={toggleMapStationVisibility}
          onShowAllStations={() => setHiddenMapStationKeys([])}
          hideNoElevation={hideNoElevation}
          onToggleHideNoElevation={handleToggleHideNoElevation}
          hideObservedPoints={hideObservedPoints}
          onToggleHideObservedPoints={handleToggleHideObservedPoints}
          showHashPoints={showHashPoints}
          onBack={() =>
            onRequestInternalNav
              ? onRequestInternalNav('縦横断種別メニュー', () => setScreen('hub'))
              : setScreen('hub')
          }
          onOpenStationSetup={onOpenStationSetup}
          onMoveStation={onMoveStation ?? onOpenStationSetup}
          onOpenTargetConfig={onOpenTargetConfig}
          onOpenKbm={(t, id) => handleOpenKbmModal(t, id)}
          onOpenUnification={() => setShowUnificationModal(true)}
          onClearSamples={() => {
            setSamples([]);
            setSectionOrigin(null);
            setMoveHistory([]);
          }}
          onDeletePoint={handleRadialDeletePoint}
          onTurnToPoint={onTurnToPoint}
          onMoveSimPrism={onMoveSimPrism}
          onCancelMeasure={onCancelMeasure}
          onMeasureAndStore={onMeasureAndStore}
          onAfterMeasureStored={handleRadialAfterMeasureStored}
          onUndoMeasuredObs={handleRadialUndoMeasuredObs}
          onShowTopNotice={onShowTopNotice}
          getLatestTelemetry={getLatestTelemetry}
        />
        {renderKbmAndMoveModals()}
        {showUnificationModal && (
          <ElevationUnificationPanel
            job={
              activeJob ?? {
                id: 'tmp_job',
                name: jobName,
                zone: zone ?? 9,
                scaleFactor,
                createdAt: '',
                points,
                lines: lines ?? [],
                observations: observations ?? [],
                inspections: [],
                station,
                stationHistory,
                photos: photos ?? [],
                traverseHistory: [],
                tieHistory: [],
                crossSections: records,
              }
            }
            extraCurrentSamples={samples}
            config={elevationUnification ?? localUnificationConfig}
            backgroundMap={backgroundMap}
            onChangeBackgroundMap={onChangeBackgroundMap}
            mapOverlay={mapOverlay}
            onChangeConfig={(next) => {
              if (onChangeElevationUnification) {
                onChangeElevationUnification(next);
              } else {
                setLocalUnificationConfig(next);
              }
            }}
            onClose={() => setShowUnificationModal(false)}
          />
        )}
      </>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#F8FAFC] text-slate-900 relative">
      {/* Sub-header: [≡] | [種別] Title (N点) | Single View Toggle [断面図⇄平面図] */}
      <div className="bg-white border-b border-slate-200 px-2 py-1.5 flex items-center justify-between gap-1.5 shrink-0 relative z-20">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => setShowHeaderMenu((v) => !v)}
            aria-label="横断メニュー"
            className={`w-11 h-10 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
              showHeaderMenu
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
            }`}
          >
            <Menu className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() =>
              onRequestInternalNav
                ? onRequestInternalNav('縦横断種別メニュー', () => setScreen('hub'))
                : setScreen('hub')
            }
            className="min-h-[40px] px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-bold text-slate-800 flex items-center gap-1 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>種別</span>
          </button>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-extrabold text-[#92400E] truncate">
              {MODE_LABELS[mode]}
            </div>
          </div>
          <span className="font-mono text-xs text-slate-600 font-bold shrink-0">
            ({projectedSamples.length}点)
          </span>
        </div>

        <button
          type="button"
          onClick={() => setWorkView((v) => (v === 'profile' ? 'map' : 'profile'))}
          className={`min-h-[40px] px-3 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 shrink-0 transition-colors ${
            workView === 'map'
              ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 shadow-xs'
              : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
          }`}
        >
          {workView === 'profile' ? (
            <>
              <MapIcon className="w-4 h-4 text-[#B45309]" />
              <span>平面図</span>
            </>
          ) : (
            <>
              <List className="w-4 h-4" />
              <span>観測一覧</span>
            </>
          )}
        </button>

        {/* [≡] Menu Drawer */}
        {showHeaderMenu && (
          <>
            <div
              className="fixed inset-0 z-30"
              onClick={() => setShowHeaderMenu(false)}
            />
            <div className="absolute left-2 top-12 z-40 w-[256px] rounded-xl bg-white border border-slate-300 shadow-2xl p-2.5 space-y-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setShowHeaderMenu(false);
                  onOpenStationSetup();
                }}
                className={`w-full min-h-[44px] px-3 rounded-xl font-extrabold text-xs flex items-center justify-center gap-1.5 border transition-colors ${
                  isStationReady
                    ? 'bg-[#FEF9C3] hover:bg-[#FEF08A] border-[#CA8A04] text-[#92400E]'
                    : 'bg-[#FACC15] hover:bg-[#EAB308] border-[#CA8A04] text-slate-950'
                }`}
              >
                {isStationReady ? (
                  <>
                    <IconMoveStationIllust className="w-5 h-5 shrink-0" />
                    <span>器械点移動・再設置 ({station.stationName})</span>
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
                  setShowUnificationModal(true);
                }}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#FEF9C3] hover:bg-[#FEF08A] border border-[#CA8A04] text-slate-950 font-extrabold flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4 text-[#92400E]" />
                <span>高さ揃え（ダブり点結合）</span>
              </button>

              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    handleOpenKbmModal();
                  }}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-950 font-bold flex items-center justify-between gap-1.5"
                >
                  <span>KBM高さ基準設定</span>
                  {kbmState && (
                    <span className="font-mono text-[10.5px] font-extrabold text-emerald-700 truncate">
                      {kbmState.pointName}={fmtHeight(kbmState.benchmarkZ)}m
                    </span>
                  )}
                </button>
                {kbmState && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      handleClearKbm();
                    }}
                    className="w-full min-h-[30px] px-2.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 font-bold text-[11px]"
                  >
                    KBM基準を解除
                  </button>
                )}
              </div>

              {onOpenDecimalSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    onOpenDecimalSettings();
                  }}
                  className="w-full min-h-[38px] px-3 rounded-xl bg-slate-50 hover:bg-amber-50 border border-slate-300 text-slate-700 font-bold flex items-center justify-between gap-2 text-[11px]"
                >
                  <span>小数点以下の桁数設定</span>
                  <span className="font-mono font-extrabold text-[#92400E]">
                    Z:{getActiveCalc().height.digits}桁
                  </span>
                </button>
              )}

              {onChangeBackgroundMap && (
                <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between gap-2">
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
          </>
        )}
      </div>

      {!isStationReady && (
        <div className="bg-amber-100 border-b-2 border-amber-400 px-3 py-1.5 flex items-center justify-between gap-2 text-xs text-amber-950 shrink-0">
          <div className="flex items-center gap-1.5 font-extrabold min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="truncate">
              器械点が設定されていません。観測前に器械設置を行ってください
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenStationSetup}
            className="min-h-[28px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold shrink-0 whitespace-nowrap"
          >
            器械設置へ
          </button>
        </div>
      )}

      {workView === 'map' ? (
        <div className="relative flex-1 min-h-0 flex flex-col">
          {isPickingOverlapFromMap ? (
            renderOverlapTopBanner()
          ) : (
            <div className="pointer-events-none absolute top-2 left-2 right-2 z-20 flex flex-col items-center gap-1.5">
              {seqMerge.stations.length >= 2 && (
                <div
                  role="group"
                  aria-label="器械点ごとの図面表示切替"
                  className="pointer-events-auto max-w-full overflow-x-auto flex items-center gap-1 px-1.5 py-1 rounded-full bg-white/95 backdrop-blur-xs border border-slate-300 shadow-md"
                >
                  <button
                    type="button"
                    aria-pressed={hiddenMapStationKeySet.size === 0}
                    onClick={() => setHiddenMapStationKeys([])}
                    className={`h-7 px-2.5 rounded-full text-[11px] font-extrabold border whitespace-nowrap shrink-0 transition-colors ${
                      hiddenMapStationKeySet.size === 0
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    全表示
                  </button>
                  {seqMerge.stations.map((s) => {
                    const isHidden = hiddenMapStationKeySet.has(s.key);
                    return (
                      <button
                        key={s.key}
                        type="button"
                        aria-pressed={!isHidden}
                        onClick={() => toggleMapStationVisibility(s.key)}
                        className={`h-7 px-2 rounded-full text-[11px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-all ${
                          isHidden
                            ? 'bg-slate-100 border border-slate-300 text-slate-400 line-through opacity-80'
                            : 'bg-white border-2 text-slate-950 shadow-2xs hover:bg-slate-50'
                        }`}
                        style={!isHidden ? {borderColor: s.color} : undefined}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={
                            isHidden
                              ? {border: `2px solid ${s.color}`, backgroundColor: 'transparent'}
                              : {backgroundColor: s.color}
                          }
                        />
                        <span className="font-mono">{s.name}</span>
                        <span className="text-[9.5px] font-mono text-slate-500 tabular-nums">
                          {s.obsCount}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-white/95 backdrop-blur-xs border border-slate-300 px-1.5 py-1 shadow-md">
                <button
                  type="button"
                  aria-pressed={hideNoElevation}
                  onClick={handleToggleHideNoElevation}
                  className={`h-6 px-2 rounded-full text-[10.5px] font-extrabold border whitespace-nowrap transition-colors ${
                    hideNoElevation
                      ? 'bg-slate-900 border-slate-900 text-[#FEF08A]'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  高さなし非表示
                </button>
                <button
                  type="button"
                  aria-pressed={hideObservedPoints}
                  onClick={handleToggleHideObservedPoints}
                  className={`h-6 px-2 rounded-full text-[10.5px] font-extrabold border whitespace-nowrap transition-colors ${
                    hideObservedPoints
                      ? 'bg-slate-900 border-slate-900 text-[#FEF08A]'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  観測測点非表示
                </button>
              </div>
              {!inspectedMapPoint && seqMerge.stations.length < 2 && (
                <div className="rounded-full bg-slate-900/80 text-white px-3 py-1 text-[11px] font-bold shadow-md">
                  平面上の点をタップすると高さ (Z) を確認できます
                </div>
              )}
            </div>
          )}

          <SurveyPlanMap
            points={filteredMapPreviewPoints}
            lines={filteredMapPreviewLines}
            observations={observations}
            station={station}
            telemetry={telemetry}
            simPrism={simPrism ?? {x: station.stationX + 10, y: station.stationY + 5, z: station.stationZ}}
            stakeoutTargetId={null}
            isSimulator={isSimulator}
            zone={zone}
            backgroundMap={backgroundMap}
            onChangeBackgroundMap={onChangeBackgroundMap}
            mapOverlay={mapOverlay}
            showElevation={true}
            hidePointPopup={true}
            pickedPointBadges={
              isPickingOverlapFromMap
                ? overlapMapBadges
                : inspectedMapPoint && hasPointElevation(inspectedMapPoint)
                ? {
                    [inspectedMapPoint.id]: {
                      label: `Z ${fmtHeight(inspectedMapPoint.z)}m`,
                      color: '#059669',
                    },
                  }
                : undefined
            }
            pointColorOverrides={mapPointColorOverrides}
            onPickPointOnMap={(pt) => {
              if (isPickingOverlapFromMap) {
                handleSelectOverlapFromMap(pt);
              } else {
                setInspectedMapPointId(pt.id);
              }
            }}
            onPickLocationOnMap={
              !isPickingOverlapFromMap && inspectedMapPoint
                ? () => setInspectedMapPointId(null)
                : undefined
            }
            onSelectPoint={(pt) => {
              if (isPickingOverlapFromMap) {
                handleSelectOverlapFromMap(pt);
              } else {
                setInspectedMapPointId(pt.id);
              }
            }}
            onMoveSimPrism={onMoveSimPrism ?? (() => {})}
            onAddLine={() => {}}
            onTurnToPoint={onTurnToPoint}
            hideTopToolbar={true}
            hideFloatingCadButton={true}
            className="h-full border-0 rounded-none"
          />

          {/* Interactive On-Map Overlap Observation Bottom Card */}
          {isPickingOverlapFromMap && renderOverlapBottomCard()}

          {!isPickingOverlapFromMap && renderElevationInspectionCard(false)}
        </div>
      ) : (
        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
          {/* Mode-specific Header Settings */}
          <div className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-2 shadow-2xs">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10.5px] text-slate-500 font-bold mb-0.5">
                  {mode === 'radial_cross' ? '断面名' : '測点名'}
                </label>
                <input
                  type="text"
                  value={stationLabel}
                  onChange={(e) => setStationLabel(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-sm"
                />
              </div>
              <div>
                <label className="block text-[10.5px] text-slate-500 font-bold mb-0.5">
                  追加距離 (m)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={chainageM}
                  onChange={(e) => setChainageM(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-right text-sm"
                />
              </div>
            </div>

            {mode === 'radial_cross' ? (
              <div className="space-y-2 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-[10.5px] text-slate-500 font-bold mb-1">
                    放射横断の軸基準
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        {id: 'auto', label: '自動 (1→終点)'},
                        {id: 'azimuth', label: '視準/方向角'},
                        {id: 'hd', label: '器械点距離HD'},
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRadialAxisMode(opt.id)}
                        className={`min-h-[40px] px-1.5 rounded-xl font-bold text-[11px] border ${
                          radialAxisMode === opt.id
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                            : 'bg-slate-50 border-slate-300 text-slate-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {radialAxisMode !== 'hd' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10.5px] text-slate-500 font-bold mb-0.5">
                        距離0基準 (中心点)
                      </label>
                      <select
                        value={radialCenterId}
                        onChange={(e) => setRadialCenterId(e.target.value)}
                        className="w-full h-10 px-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-bold text-xs appearance-none"
                      >
                        <option value="__station__">開始器械点 ({effectiveOrigin.name})</option>
                        <option value="__first__">1点目 (始点=0m)</option>
                        {points.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10.5px] text-slate-500 font-bold mb-0.5">
                        横断方向角 (°)
                      </label>
                      <div className="flex gap-1">
                        <input
                          type="number"
                          step="0.01"
                          value={radialAzDeg}
                          onChange={(e) => {
                            setRadialAzDeg(e.target.value);
                            setRadialAxisMode('azimuth');
                          }}
                          disabled={radialAxisMode === 'auto'}
                          className="w-full h-10 px-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-right disabled:opacity-50"
                        />
                        <button
                          type="button"
                          onClick={handleSetRadialAzFromTelescope}
                          title="現在の視準方向を横断軸にする"
                          className="min-h-[40px] px-2.5 rounded-xl bg-[#FEF9C3] hover:bg-[#FEF08A] border border-[#CA8A04] text-[#92400E] font-bold text-[11px] whitespace-nowrap"
                        >
                          視準取得
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10.5px] text-slate-500 font-bold mb-0.5">
                    路線始点 BP
                  </label>
                  <select
                    value={bp?.id ?? ''}
                    onChange={(e) => setBpId(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-bold text-sm appearance-none"
                  >
                    {points.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10.5px] text-slate-500 font-bold mb-0.5">
                    路線終点 EP
                  </label>
                  <select
                    value={ep?.id ?? ''}
                    onChange={(e) => setEpId(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-bold text-sm appearance-none"
                  >
                    {points.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Pole Observation Offset */}
            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200">
              <div>
                <label className="block text-[10.5px] text-slate-500 font-bold mb-0.5">
                  変化点名
                </label>
                <input
                  type="text"
                  value={sampleName}
                  onChange={(e) => setSampleName(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-sm"
                />
              </div>
              <div>
                <label className="block text-[10.5px] text-slate-500 font-bold mb-0.5">
                  縦オフ(m)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={poleVOffset}
                  onChange={(e) => setPoleVOffset(e.target.value)}
                  className="w-full h-10 px-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-right text-sm"
                />
              </div>
              <div>
                <label className="block text-[10.5px] text-slate-500 font-bold mb-0.5">
                  横オフ(m)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={poleHOffset}
                  onChange={(e) => setPoleHOffset(e.target.value)}
                  className="w-full h-10 px-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-right text-sm"
                />
              </div>
            </div>

            {/* Observation Point Kind Selector for Radial Cross-Section */}
            {mode === 'radial_cross' && (
              <div className="pt-2 border-t border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[10.5px] text-slate-500 font-bold">
                    観測点の種別
                  </label>
                  <span className="text-[11px] font-bold text-[#92400E]">
                    選択中: {resolvedSampleKind || '未指定'}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {effectiveRadialKinds.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => setSampleKind(kind)}
                      className={`min-h-[40px] px-1 rounded-xl font-bold text-xs border truncate ${
                        sampleKind === kind
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-slate-50 hover:bg-amber-50 border-slate-300 text-slate-700'
                      }`}
                    >
                      {kind}
                    </button>
                  ))}
                </div>
                {sampleKind === '任意' && (
                  <input
                    type="text"
                    placeholder="任意の種別名を入力（例: 擁壁天端、石積天）"
                    value={customKindText}
                    onChange={(e) => setCustomKindText(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-bold text-xs"
                  />
                )}
              </div>
            )}
          </div>

          {/* Sample Table */}
          {projectedSamples.length > 0 && (
            <div className="rounded-xl bg-white border border-slate-200 divide-y divide-slate-200 shadow-2xs">
              <div className="px-3 py-1.5 bg-slate-50 flex items-center justify-between text-[11px] font-bold text-slate-600">
                <span>取得変化点 ({projectedSamples.length}点)</span>
                <button
                  type="button"
                  onClick={() => {
                    setSamples([]);
                    setSectionOrigin(null);
                    setMoveHistory([]);
                    setNotice('観測中の変化点をクリアしました');
                  }}
                  className="text-slate-500 hover:text-red-600 flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>クリア</span>
                </button>
              </div>
              {projectedSamples.map((s) => {
                const isKbm = kbmState?.targetType === 'sample' && kbmState.targetId === s.id;
                return (
                  <div
                    key={s.id}
                    className={`px-3 py-2 flex items-center justify-between gap-1.5 font-mono ${
                      isKbm ? 'bg-emerald-50/70' : ''
                    }`}
                  >
                    <div className="min-w-[68px]">
                      <div className="font-bold text-slate-900 flex items-center gap-1 flex-wrap">
                        <span>{s.pointName}</span>
                        {isKbm && (
                          <span className="px-1 py-0.2 rounded bg-emerald-600 text-white text-[9px] font-sans font-extrabold">
                            KBM
                          </span>
                        )}
                        {s.kind && (
                          <span className="px-1 py-0.2 rounded bg-[#FEF08A] text-[#92400E] text-[9px] font-sans font-extrabold">
                            {s.kind}
                          </span>
                        )}
                      </div>
                      {s.note && (
                        <div className="text-[9px] text-slate-400 font-sans truncate max-w-[115px]">
                          {s.note}
                        </div>
                      )}
                    </div>
                    <span className="text-[#B45309] font-bold text-[11px]">
                      {mode === 'longitudinal'
                        ? `距離 ${fmtDist(s.offsetM)}m`
                        : mode === 'radial_cross' && radialAxisMode === 'hd'
                        ? `HD ${fmtDist(s.offsetM)}m`
                        : `離 ${s.offsetM >= 0 ? `R+${fmtDist(s.offsetM)}` : `L${fmtDist(s.offsetM)}`}m`}
                    </span>
                    <span className="text-emerald-700 font-bold text-[11px]">
                      Z {fmtHeight(s.elevationZ)}m
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOpenKbmModal('sample', s.id)}
                        title="この測点をKBM基準高に設定"
                        className={`px-1.5 py-0.5 rounded border text-[9.5px] font-sans font-extrabold ${
                          isKbm
                            ? 'bg-emerald-600 border-emerald-700 text-white'
                            : 'bg-slate-50 hover:bg-emerald-50 border-slate-300 text-slate-700'
                        }`}
                      >
                        KBM
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSample(s.id)}
                        aria-label={`${s.pointName}を削除`}
                        className="p-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          </div>

          {!onShowTopNotice && (errorMsg || notice) && (
            <div className="absolute bottom-2 left-3 right-3 z-20 space-y-1.5 pointer-events-none text-xs">
              {errorMsg && (
                <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-300 text-red-700 font-bold flex items-center gap-1.5 shadow-md">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}
              {notice && (
                <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-700 font-bold flex items-center gap-1.5 shadow-md">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{notice}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Bottom Action Row */}
      <div className="bg-white border-t border-slate-200 px-2.5 py-2 flex items-center gap-2 shrink-0">
        {telemetry.isMeasuring ? (
          <button
            type="button"
            onClick={() => onCancelMeasure?.()}
            className="flex-1 min-h-[52px] rounded-xl bg-red-600 hover:bg-red-700 border border-red-800 text-white text-sm font-extrabold flex items-center justify-center gap-1.5 shadow-sm"
          >
            <X className="w-4 h-4" />
            <span>観測中止</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleObserveSample}
            className="flex-1 min-h-[52px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-sm font-extrabold flex items-center justify-center gap-1.5 shadow-sm"
          >
            <Crosshair className="w-4 h-4" />
            <span>{`観 測 (${sampleName})`}</span>
          </button>
        )}
        <button
          type="button"
          onClick={handleSaveSection}
          disabled={projectedSamples.length === 0}
          className="min-h-[52px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs sm:text-sm font-extrabold flex items-center gap-1"
        >
          <Plus className="w-4 h-4" />
          <span>断面保存</span>
        </button>
      </div>

      {renderKbmAndMoveModals()}
      {showUnificationModal && (
        <ElevationUnificationPanel
          job={
            activeJob ?? {
              id: 'tmp_job',
              name: jobName,
              zone: zone ?? 9,
              scaleFactor,
              createdAt: '',
              points,
              lines: lines ?? [],
              observations: observations ?? [],
              inspections: [],
              station,
              stationHistory,
              photos: photos ?? [],
              traverseHistory: [],
              tieHistory: [],
              crossSections: records,
            }
          }
          extraCurrentSamples={samples}
          config={elevationUnification ?? localUnificationConfig}
          backgroundMap={backgroundMap}
          onChangeBackgroundMap={onChangeBackgroundMap}
          mapOverlay={mapOverlay}
          onChangeConfig={(next) => {
            if (onChangeElevationUnification) {
              onChangeElevationUnification(next);
            } else {
              setLocalUnificationConfig(next);
            }
          }}
          onClose={() => setShowUnificationModal(false)}
        />
      )}
    </div>
  );
};
