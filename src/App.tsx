import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlignmentRoute,
  AppSettings,
  AppTab,
  BackgroundMapType,
  BOUNDARY_MARKER_PRESETS,
  CadMemo,
  CadStructure,
  CadStructureKind,
  CommLogEntry,
  ConnectionMode,
  ConnectionState,
  CrossSectionRecord,
  CrossSectionSample,
  DEFAULT_SERVO_SLEW_SPEEDS,
  EdmMode,
  ElevationUnificationConfig,
  GisLayer,
  ImportBatch,
  JobPhoto,
  LineStyleType,
  MapOverlayConfig,
  normalizeServoSlewSpeeds,
  OffsetDetail,
  PointType,
  PrismPreset,
  RawObservation,
  RoundObservationRecord,
  S5Telemetry,
  ServoSlewSpeeds,
  SoundSettings,
  StationOverlapConfig,
  StationSetup,
  SurveyJob,
  SurveyLine,
  SurveyPoint,
  TieDistanceRecord,
  TrackingMode,
  TraverseRecord,
} from './types/survey';
import {
  deletePmtilesBlobFromIdb,
  gisFeatureToSurveyPoint,
  loadJobGisLayersFromIdb,
  reprojectGisLayersToZone,
  saveJobGisLayersToIdb,
  unregisterPmtilesLayer,
} from './utils/gisExchange';
import {
  AndroidBluetoothDevice,
  FtJoystickConfig,
  FtJoystickPresetId,
  SimPrismState,
  TrimbleS5Driver,
} from './services/trimbleS5Driver';
import {AndroidBtConnectOptions, AndroidBtModal} from './components/AndroidBtModal';
import {
  createEmptyJob,
  createHeightAlignSampleJob,
  createInitialJob,
  HEIGHT_ALIGN_SAMPLE_JOB_ID,
} from './utils/simaExchange';
import {
  calcAzimuthAndDist,
  calcPointFromPolar,
  DEFAULT_HT_PRESETS,
  DEFAULT_POINT_PREFIX_PRESETS,
  DEFAULT_RADIAL_POINT_KINDS,
  degToRad,
  FEATURE_CODES,
  formatTiltDMS,
  normalizeRad,
  PRISM_PRESETS,
  radToArcSec,
  resolveUniquePointName,
  signedAngleDiffRad,
  stepPointName,
} from './utils/surveyMath';
import {
  DEFAULT_TSIP_MEASURE_CONFIG,
  DEFAULT_TSIP_SCAN_CONFIG,
  normalizeTsipMeasureConfig,
  normalizeTsipScanConfig,
} from './utils/tsipProtocol';
import {
  playErrorBeep,
  playMeasuringBeep,
  playOriginBeep,
  playSuccessBeep,
  playUiBeep,
  triggerConnectionFeedback,
  triggerObserveFeedback,
  triggerOriginTieFeedback,
  triggerPrismLockFeedback,
} from './utils/soundEngine';
import {
  matchRemoteBinding,
  normalizeShutterConfig,
} from './utils/remoteShutter';
import {
  recalculateStationGroupInJob,
  RetroactiveStationEditParams,
} from './utils/stationGroups';
import {
  clearSavedExportDirectory,
  DEFAULT_EXPORT_SETTINGS,
  getExportCapabilities,
  getSavedExportDirectoryInfo,
  normalizeExportSettings,
  pickExportDirectory,
  setActiveExportContext,
} from './utils/exportManager';
import {
  exportWorkspaceBackupFile,
  loadWorkspaceFromIdb,
  loadWorkspaceMeta,
  loadWorkspaceMetaFromIdb,
  parseWorkspaceBackupFile,
  readWorkspaceFromDirectory,
  requestPersistentBrowserStorage,
  saveImportedSourceFileToDirectory,
  saveWorkspaceMeta,
  saveWorkspaceToIdb,
  serializeGisLayersForWorkspace,
  summarizeSnapshot,
  WorkspaceSnapshotV1,
  writeWorkspaceToDirectory,
} from './utils/workspaceStorage';
import {
  DEFAULT_CAD_EXCHANGE_SETTINGS,
  isCadDrawingLine,
  normalizeCadExchangeSettings,
} from './utils/cadExchange';
import {
  applyRule,
  DEFAULT_CALC_SETTINGS,
  fmtCoord,
  fmtDist,
  fmtHeight,
  getActiveCalc,
  normalizeCalcSettings,
  setActiveCalc,
} from './utils/rounding';

import {
  FieldPocketTopBar,
  FieldPocketHardwareBar,
  TargetBadgeButton,
  TargetPrismModal,
  TopBarNotice,
} from './components/FieldPocketChrome';
import {HomeTileMenu} from './components/HomeTileMenu';
import {JobsManagerPanel} from './components/JobsManagerPanel';
import {MeasureTopoPanel} from './components/MeasureTopoPanel';
import {ElectronicFieldbookPanel} from './components/ElectronicFieldbookPanel';
import {CrossSectionPanel} from './components/CrossSectionPanel';
import {StakeoutCompleteOptions, StakeoutPanel} from './components/StakeoutPanel';
import {CogoIntersectionPanel} from './components/CogoIntersectionPanel';
import {PointsManagerPanel} from './components/PointsManagerPanel';
import {TraversePanel} from './components/TraversePanel';
import {DataExchangePanel} from './components/DataExchangePanel';
import {SettingsScreen, SettingsSection} from './components/SettingsScreen';
import {SurveyPlanMap} from './components/SurveyPlanMap';
import {PlaneTablePanel} from './components/PlaneTablePanel';
import {SiteCameraPanel} from './components/SiteCameraPanel';
import {StationSetupPanel} from './components/StationSetupPanel';
import {InspectionPanel} from './components/InspectionPanel';
import {AlertTriangle, ArrowLeft, Bluetooth, CheckCircle2, Compass, Download, Pin, Settings, X} from 'lucide-react';
import {ElectronicLevelModal, isTiltExceeded} from './components/ElectronicLevelModal';
import {PointVisibilityModal} from './components/PointVisibilityModal';
import {DataStorageSetupModal} from './components/DataStorageSetupModal';
import {getVisiblePoints} from './utils/pointVisibility';
import {computeSequentialMerge} from './utils/elevationUnification';
import {
  AutoOfflineDownloadProgress,
  prefetchOfflineMapsForPoints,
} from './utils/offlineTileCache';

const JOBS_STORAGE_KEY = 's5_sokurimo_jobs_v1';
const ACTIVE_JOB_KEY = 's5_sokurimo_active_job_v1';
const SETTINGS_STORAGE_KEY = 's5_sokurimo_settings_v1';
const LAST_TAB_KEY = 's5_sokurimo_last_tab_v1';
const ACTIVE_TAB_KEY = 's5_sokurimo_active_tab_v1';
const INSPECT_SUBTAB_KEY = 's5_sokurimo_inspect_subtab_v1';
const SETUP_RETURN_TAB_KEY = 's5_sokurimo_setup_return_tab_v1';
const CAMERA_RETURN_TAB_KEY = 's5_sokurimo_camera_return_tab_v1';
const CROSS_SECTION_UI_KEY = 's5_sokurimo_cross_section_ui_v1';
const SPLASH_SHOWN_SESSION_KEY = 's5_sokurimo_splash_shown_v1';
const PIN_IMMERSIVE_STORAGE_KEY = 's5_android_pin_immersive_v1';

const VALID_APP_TABS: ReadonlySet<string> = new Set<AppTab>([
  'home',
  'jobs',
  'observe',
  'fieldbook',
  'cross_section',
  'stakeout',
  'cogo',
  'browse',
  'traverse',
  'exchange',
  'settings',
  'map',
  'plane_table',
  'camera',
  'tie',
  'setup',
  'inspect',
]);

function loadSavedAppTab(key: string, fallback: AppTab): AppTab {
  try {
    const raw = localStorage.getItem(key);
    if (raw && VALID_APP_TABS.has(raw)) {
      return raw === 'tie' ? 'inspect' : (raw as AppTab);
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function loadSavedCrossSectionUi(): {
  screen: 'hub' | 'work';
  mode: CrossSectionRecord['mode'];
} {
  try {
    const raw = localStorage.getItem(CROSS_SECTION_UI_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        screen?: string;
        mode?: string;
      };
      const screen = parsed.screen === 'work' ? 'work' : 'hub';
      const mode: CrossSectionRecord['mode'] =
        parsed.mode === 'longitudinal' ||
        parsed.mode === 'radial_cross' ||
        parsed.mode === 'cross'
          ? parsed.mode
          : 'cross';
      return {screen, mode};
    }
  } catch {
    // ignore
  }
  return {screen: 'hub', mode: 'cross'};
}

const TAB_TITLES: Record<AppTab, string> = {
  home: 'ホーム',
  jobs: '現場管理',
  observe: '現況観測',
  fieldbook: '電子野帳',
  cross_section: '縦横断観測',
  stakeout: '測設',
  cogo: '座標計算',
  browse: 'データ管理',
  traverse: 'トラバース計算',
  exchange: 'データ入出力',
  settings: '設定・接続',
  map: '図面マップ (GIS・既知点)',
  plane_table: '電子平板',
  camera: 'カメラ・写真',
  tie: '検測・辺長観測',
  setup: '器械設置',
  inspect: '検測・辺長観測',
};

const HARDWARE_BAR_TABS = new Set<AppTab>([
  'observe',
  'fieldbook',
  'cross_section',
  'stakeout',
  'setup',
  'inspect',
]);

const OBSERVATION_TABS = new Set<AppTab>([
  'observe',
  'fieldbook',
  'cross_section',
  'stakeout',
  'setup',
  'inspect',
  'tie',
]);

const STATION_CONFIRM_TABS = new Set<AppTab>([
  'observe',
  'fieldbook',
  'cross_section',
  'stakeout',
  'inspect',
  'tie',
]);

const REMOTE_SHUTTER_ACTIVE_TABS = new Set<AppTab>([
  'observe',
  'fieldbook',
  'cross_section',
  'stakeout',
  'setup',
  'inspect',
  'tie',
  'plane_table',
  'map',
]);

const DEFAULT_SETTINGS: AppSettings = {
  checksumEnabled: false,
  defaultTwoFace: false,
  stakeToleranceMm: 10,
  inspectToleranceMm: 10,
  backsightToleranceMm: 15,
  twoFaceToleranceSec: 20,
  tiltToleranceSec: 30,
  tempC: 20.0,
  pressureHpa: 1013.2,
  curvatureRefraction: true,
  coordDecimals: 3,
  calc: DEFAULT_CALC_SETTINGS,
  beepOnMeasure: true,
  voiceGuidance: true,
  backgroundMap: 'gsi_pale',
  showConfirmOnRecord: false,
  obsResultAutoClose1s: false,
  continuousIntervalMs: 2500,
  targetPresets: PRISM_PRESETS,
  htPresets: DEFAULT_HT_PRESETS,
  pointPrefixPresets: DEFAULT_POINT_PREFIX_PRESETS,
  featureCodes: FEATURE_CODES,
  boundaryMarkerPresets: [...BOUNDARY_MARKER_PRESETS],
  codePrefixLinks: {},
  linkCodePrefixEnabled: true,
  perPrefixNumbering: true,
  avoidDuplicatePointName: true,
  verifyBacksightAfterSetup: true,
  photoOrientation: 'landscape',
  stakeAutoAdvance: 'next',
  stakeOnlyUnstaked: false,
  radialPointKinds: DEFAULT_RADIAL_POINT_KINDS,
  defaultObsPointName: 'P101',
  defaultFieldbookPointName: 'T-1',
  defaultCrossSectionName: 'C1',
  servoSpeeds: {...DEFAULT_SERVO_SLEW_SPEEDS},
  tsipScan: {...DEFAULT_TSIP_SCAN_CONFIG},
  tsipMeasure: {...DEFAULT_TSIP_MEASURE_CONFIG},
  sound: {
    uiTap: 'beep',
    measuringTone: 'beep',
    measureSuccess: 'beep',
    errorAlert: 'beep',
    originComplete: 'beep',
    voiceGender: 'female',
    stakeDistanceGuide: 'voice',
    observeRecordGuide: 'voice',
    originTieGuide: 'voice',
    connectionGuide: 'voice',
    beepVolume: 80,
    voiceVolume: 100,
    vibrationEnabled: true,
  },
  shutter: normalizeShutterConfig({
    enabled: true,
    triggerKey: 'AudioVolumeUp',
    triggerLabel: 'VOL_UP (音量＋)',
    debounceMs: 600,
  }),
  importSettings: {
    coordOrder: 'XY',
    skipHeader: false,
    scaleFactor: 1.0,
    defaultPointType: 'stakeout',
    replaceExisting: false,
  },
  exportSettings: {...DEFAULT_EXPORT_SETTINGS},
  cadSettings: {...DEFAULT_CAD_EXCHANGE_SETTINGS},
  gisCsvMode: 'auto',
  gisMaxDisplaySpanM: 2500,
};

function loadInitialJobs(): SurveyJob[] {
  try {
    const raw = localStorage.getItem(JOBS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SurveyJob[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const normalized = parsed.map((j) => {
          const fallbackSid = j.station?.isOriented
            ? j.station.sessionId || `${j.id}_st_init`
            : j.station?.sessionId;
          const normalizedStation: StationSetup = j.station
            ? {
                ...j.station,
                sessionId: fallbackSid,
                setupConfirmed:
                  j.station.isOriented && j.station.setupConfirmed === undefined
                    ? true
                    : j.station.setupConfirmed,
              }
            : j.station;
          const normalizedHistory =
            j.stationHistory && j.stationHistory.length > 0
              ? j.stationHistory
              : normalizedStation?.isOriented
              ? [normalizedStation]
              : [];
          return {
            ...j,
            station: normalizedStation,
            stationHistory: normalizedHistory,
            photos: j.photos ?? [],
            traverseHistory: j.traverseHistory ?? [],
            tieHistory: j.tieHistory ?? [],
            mapOverlay: j.mapOverlay ?? null,
            memos: j.memos ?? [],
            structures: j.structures ?? [],
            rounds: j.rounds ?? [],
            crossSections: j.crossSections ?? [],
            alignmentRoute: j.alignmentRoute ?? null,
            hiddenPointIds: Array.isArray(j.hiddenPointIds) ? j.hiddenPointIds : [],
            stakeoutHiddenPointIds: Array.isArray(j.stakeoutHiddenPointIds)
              ? j.stakeoutHiddenPointIds
              : [],
            showHashPoints: Boolean(j.showHashPoints),
          };
        });
        const sampleFlag = 's5_seeded_height_align_sample_v1';
        if (
          !localStorage.getItem(sampleFlag) &&
          !normalized.some((j) => j.id === HEIGHT_ALIGN_SAMPLE_JOB_ID)
        ) {
          localStorage.setItem(sampleFlag, '1');
          return [createHeightAlignSampleJob(), ...normalized];
        }
        return normalized;
      }
    }
  } catch {
    // fallback
  }
  try {
    localStorage.setItem('s5_seeded_height_align_sample_v1', '1');
  } catch {
    // ignore
  }
  return [
    createHeightAlignSampleJob(),
    createInitialJob('FIELD_サンプル現場', 'job_demo_sokurimo'),
    createInitialJob('令和8年度 道路改良B工区', 'job_road_b'),
  ];
}

function normalizeAppSettings(parsed?: Partial<AppSettings>): AppSettings {
  if (!parsed) return DEFAULT_SETTINGS;
  const rawBg = parsed.backgroundMap as string | undefined;
  const normalizedBackgroundMap: BackgroundMapType =
    rawBg === 'google_photo'
      ? 'gsi_photo'
      : rawBg === 'google_map'
      ? 'gsi_pale'
      : rawBg === 'grid' ||
        rawBg === 'gsi_pale' ||
        rawBg === 'gsi_std' ||
        rawBg === 'gsi_photo' ||
        rawBg === 'gsi_blank' ||
        rawBg === 'osm'
      ? rawBg
      : DEFAULT_SETTINGS.backgroundMap;
  return {
    ...DEFAULT_SETTINGS,
    ...parsed,
    backgroundMap: normalizedBackgroundMap,
    codePrefixLinks: parsed.codePrefixLinks ?? {},
    linkCodePrefixEnabled: parsed.linkCodePrefixEnabled ?? true,
    perPrefixNumbering: parsed.perPrefixNumbering ?? true,
    avoidDuplicatePointName: parsed.avoidDuplicatePointName ?? true,
    verifyBacksightAfterSetup: parsed.verifyBacksightAfterSetup ?? true,
    photoOrientation: parsed.photoOrientation === 'portrait' ? 'portrait' : 'landscape',
    stakeAutoAdvance: parsed.stakeAutoAdvance ?? 'next',
    stakeOnlyUnstaked: parsed.stakeOnlyUnstaked ?? false,
    servoSpeeds: (() => {
      const rawSpeeds = parsed.servoSpeeds;
      let legacyStep: number | undefined;
      if (rawSpeeds?.stepHaDeg === undefined || rawSpeeds?.stepVaDeg === undefined) {
        try {
          const saved = parseFloat(localStorage.getItem('s5_remote_step_deg_v1') ?? '');
          if (Number.isFinite(saved) && saved >= 0.1 && saved <= 180) {
            legacyStep = saved;
          }
        } catch {
          // ignore
        }
      }
      return normalizeServoSlewSpeeds({
        ...rawSpeeds,
        stepHaDeg: rawSpeeds?.stepHaDeg ?? legacyStep,
        stepVaDeg: rawSpeeds?.stepVaDeg ?? legacyStep,
      });
    })(),
    tsipScan: normalizeTsipScanConfig(parsed.tsipScan),
    tsipMeasure: normalizeTsipMeasureConfig(parsed.tsipMeasure),
    sound: {...DEFAULT_SETTINGS.sound, ...(parsed.sound ?? {})},
    shutter: normalizeShutterConfig(parsed.shutter),
    importSettings: {...DEFAULT_SETTINGS.importSettings, ...(parsed.importSettings ?? {})},
    exportSettings: normalizeExportSettings(parsed.exportSettings),
    cadSettings: normalizeCadExchangeSettings(parsed.cadSettings),
    calc: normalizeCalcSettings(parsed.calc, parsed.coordDecimals),
    gisCsvMode:
      parsed.gisCsvMode === 'wgs84' || parsed.gisCsvMode === 'plane_rect'
        ? parsed.gisCsvMode
        : 'auto',
    gisMaxDisplaySpanM:
      typeof parsed.gisMaxDisplaySpanM === 'number' &&
      Number.isFinite(parsed.gisMaxDisplaySpanM) &&
      parsed.gisMaxDisplaySpanM >= 0
        ? parsed.gisMaxDisplaySpanM
        : 2500,
  };
}

function loadInitialSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      return normalizeAppSettings(JSON.parse(raw) as Partial<AppSettings>);
    }
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

function formatKnownPointNameWithHash(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return trimmed;
  return trimmed.endsWith('#') ? trimmed : `${trimmed}#`;
}

export default function App() {
  const [jobs, setJobs] = useState<SurveyJob[]>(loadInitialJobs);
  const [activeJobId, setActiveJobId] = useState<string>(() => {
    const saved = localStorage.getItem(ACTIVE_JOB_KEY);
    const list = loadInitialJobs();
    if (saved && list.some((j) => j.id === saved)) return saved;
    return list[0].id;
  });
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);
  setActiveCalc(settings.calc ?? DEFAULT_CALC_SETTINGS);

  const [activeTab, setActiveTab] = useState<AppTab>(() =>
    loadSavedAppTab(ACTIVE_TAB_KEY, 'home')
  );
  const [inspectSubTab, setInspectSubTab] = useState<'inspect' | 'tie'>(() => {
    try {
      if (localStorage.getItem(ACTIVE_TAB_KEY) === 'tie') return 'tie';
      const saved = localStorage.getItem(INSPECT_SUBTAB_KEY);
      if (saved === 'tie' || saved === 'inspect') return saved;
    } catch {
      // ignore
    }
    return 'inspect';
  });
  const [lastActiveTab, setLastActiveTab] = useState<AppTab>(() => {
    const saved = loadSavedAppTab(LAST_TAB_KEY, 'observe');
    return saved !== 'home' ? saved : 'observe';
  });

  const job = jobs.find((j) => j.id === activeJobId) ?? jobs[0];
  const visiblePoints = useMemo(
    () => getVisiblePoints(job.points, job.hiddenPointIds, Boolean(job.showHashPoints)),
    [job.points, job.hiddenPointIds, job.showHashPoints]
  );
  const hiddenPointCount = job.points.length - visiblePoints.length;
  const dxfLineCount = useMemo(
    () => job.lines.filter((ln) => isCadDrawingLine(ln)).length,
    [job.lines]
  );
  const visibleLines = useMemo(() => {
    const hiddenBatches = new Set(job.hiddenImportBatchIds ?? []);
    const hideAllDxf = Boolean(job.hideDxfLines);
    if (hiddenBatches.size === 0 && !hideAllDxf) return job.lines;
    return job.lines.filter((ln) => {
      if (ln.importBatchId && hiddenBatches.has(ln.importBatchId)) return false;
      if (hideAllDxf && isCadDrawingLine(ln)) return false;
      return true;
    });
  }, [job.lines, job.hiddenImportBatchIds, job.hideDxfLines]);
  const seqMergeForColors = useMemo(
    () => computeSequentialMerge(job, job.elevationUnification),
    [job]
  );
  const activePointColorOverrides = useMemo(
    () =>
      seqMergeForColors.stations.length >= 2
        ? seqMergeForColors.pointColorOverrides
        : undefined,
    [seqMergeForColors]
  );
  const activePointAlignedMetaById = useMemo(
    () =>
      seqMergeForColors.stations.length >= 2
        ? seqMergeForColors.pointAlignedMetaById
        : undefined,
    [seqMergeForColors]
  );
  const activeTabRef = useRef<AppTab>(activeTab);
  activeTabRef.current = activeTab;

  const activeTargetPresets =
    settings.targetPresets && settings.targetPresets.length > 0
      ? settings.targetPresets
      : PRISM_PRESETS;
  const activeHtPresets =
    settings.htPresets && settings.htPresets.length > 0
      ? settings.htPresets
      : DEFAULT_HT_PRESETS;
  const activePointPrefixPresets =
    settings.pointPrefixPresets && settings.pointPrefixPresets.length > 0
      ? settings.pointPrefixPresets
      : DEFAULT_POINT_PREFIX_PRESETS;
  const activeFeatureCodes =
    settings.featureCodes && settings.featureCodes.length > 0
      ? settings.featureCodes
      : FEATURE_CODES;
  const activeBoundaryMarkerPresets =
    settings.boundaryMarkerPresets && settings.boundaryMarkerPresets.length > 0
      ? settings.boundaryMarkerPresets
      : [...BOUNDARY_MARKER_PRESETS];
  const activeRadialPointKinds =
    settings.radialPointKinds && settings.radialPointKinds.length > 0
      ? settings.radialPointKinds
      : DEFAULT_RADIAL_POINT_KINDS;

  const [selectedPrism, setSelectedPrism] = useState<PrismPreset>(() => activeTargetPresets[0]);
  const [ht, setHt] = useState<number>(0);
  const [htUnset, setHtUnset] = useState<boolean>(true);
  const [nextPointName, setNextPointName] = useState<string>(
    () => settings.defaultObsPointName?.trim() || 'P101'
  );
  const [stakeoutTargetId, setStakeoutTargetId] = useState<string | null>(
    job.points.find((p) => p.type === 'stakeout')?.id ?? null
  );
  const [mapFocusSeq, setMapFocusSeq] = useState<number>(0);
  const [mapFocusRequest, setMapFocusRequest] = useState<{
    seq: number;
    mode: 'fit_visible' | 'point';
    pointId?: string;
  } | null>(null);
  const [mapReturnTab, setMapReturnTab] = useState<AppTab | null>(null);
  const [mapReturnPointVisibility, setMapReturnPointVisibility] = useState<boolean>(false);
  const [settingsReturnTab, setSettingsReturnTab] = useState<AppTab | null>(null);
  const [prevStationName, setPrevStationName] = useState<string | null>(null);
  const [setupReturnTab, setSetupReturnTab] = useState<AppTab>(() =>
    loadSavedAppTab(SETUP_RETURN_TAB_KEY, 'observe')
  );
  const [crossSectionScreen, setCrossSectionScreen] = useState<'hub' | 'work'>(
    () => loadSavedCrossSectionUi().screen
  );
  const [crossSectionMode, setCrossSectionMode] = useState<CrossSectionRecord['mode']>(
    () => loadSavedCrossSectionUi().mode
  );
  const [crossSectionSamples, setCrossSectionSamples] = useState<CrossSectionSample[]>([]);
  const nonCrossData = useMemo(() => {
    const excludedPtIds = new Set<string>();
    const excludedObsIds = new Set<string>();
    const unlinkedSamples: Array<{name: string; x: number; y: number}> = [];
    const collectSample = (s: CrossSectionSample) => {
      if (s.pointId) {
        excludedPtIds.add(s.pointId);
      } else if (s.pointName && Number.isFinite(s.x) && Number.isFinite(s.y)) {
        unlinkedSamples.push({name: s.pointName, x: s.x, y: s.y});
      }
    };
    for (const rec of job.crossSections ?? []) {
      for (const s of rec.samples) collectSample(s);
    }
    for (const s of crossSectionSamples) collectSample(s);
    for (const obs of job.observations) {
      if (obs.source === 'cross_section' || (obs.pointId && excludedPtIds.has(obs.pointId))) {
        excludedObsIds.add(obs.id);
        if (obs.pointId) excludedPtIds.add(obs.pointId);
      }
    }
    const isCrossPt = (p: SurveyPoint) => {
      if (p.type === 'cross_section' || p.source === 'cross_section') return true;
      if (excludedPtIds.has(p.id)) return true;
      if (
        p.type === 'measured' &&
        unlinkedSamples.some(
          (s) => s.name === p.name && Math.hypot(p.x - s.x, p.y - s.y) < 0.005
        )
      ) {
        return true;
      }
      return false;
    };
    return {
      points: visiblePoints.filter((p) => !isCrossPt(p)),
      observations: job.observations.filter((o) => !excludedObsIds.has(o.id)),
    };
  }, [visiblePoints, job.points, job.crossSections, job.observations, crossSectionSamples]);
  const stakeoutHiddenPointIds = job.stakeoutHiddenPointIds ?? [];
  const stakeoutHiddenIdSet = useMemo(
    () => new Set(stakeoutHiddenPointIds),
    [stakeoutHiddenPointIds]
  );
  // Data Management hidden points are excluded from all measurement features including Stakeout.
  // Stakeout-hidden points stay in Stakeout lists (grayed out & unselectable) and are hidden only in Stakeout.
  const stakeoutListPoints = nonCrossData.points;
  const stakeoutPoints = useMemo(
    () => nonCrossData.points.filter((p) => !stakeoutHiddenIdSet.has(p.id)),
    [nonCrossData.points, stakeoutHiddenIdSet]
  );
  const [pendingCrossSectionOverlap, setPendingCrossSectionOverlap] = useState<{
    stationSessionId?: string;
    stationName: string;
  } | null>(null);
  const [showTargetModal, setShowTargetModal] = useState<boolean>(false);
  const [showLevelModal, setShowLevelModal] = useState<boolean>(false);
  const [showSplash, setShowSplash] = useState<boolean>(() => {
    try {
      if (sessionStorage.getItem(SPLASH_SHOWN_SESSION_KEY) === '1') return false;
      const savedTab = loadSavedAppTab(ACTIVE_TAB_KEY, 'home');
      if (savedTab !== 'home') return false;
    } catch {
      // ignore
    }
    return true;
  });
  const [stationConfirmOpen, setStationConfirmOpen] = useState<boolean>(false);
  const [pointVisibilityOpen, setPointVisibilityOpen] = useState<boolean>(false);
  const [browseFocusPointsSeq, setBrowseFocusPointsSeq] = useState<number>(0);
  const [pendingVerifyBacksight, setPendingVerifyBacksight] = useState<{
    jobId: string;
    stationSessionId?: string;
    backsightName: string;
    backsightX?: number;
    backsightY?: number;
    backsightZ?: number;
    preVerifyPointName: string;
    appliedObserve?: boolean;
  } | null>(null);
  const [cameraTargetPoint, setCameraTargetPoint] = useState<SurveyPoint | null>(null);
  const [cameraAutoCapture, setCameraAutoCapture] = useState<boolean>(false);
  const [cameraReturnTab, setCameraReturnTab] = useState<AppTab>(() =>
    loadSavedAppTab(CAMERA_RETURN_TAB_KEY, 'map')
  );
  const [settingsRequest, setSettingsRequest] = useState<
    {section: SettingsSection; seq: number} | undefined
  >(undefined);
  const [importTileDl, setImportTileDl] = useState<{
    active: boolean;
    progress: AutoOfflineDownloadProgress | null;
    summary: string | null;
  } | null>(null);
  const importTileAbortRef = useRef<AbortController | null>(null);
  const importTileDismissTimerRef = useRef<number | null>(null);
  const [topNotice, setTopNotice] = useState<TopBarNotice | null>(null);
  const topNoticeTimerRef = useRef<number | null>(null);

  const showTopNotice = useCallback(
    (text: string | null, tone: 'ok' | 'warn' | 'error' = 'ok', durationMs?: number) => {
      if (topNoticeTimerRef.current !== null) {
        window.clearTimeout(topNoticeTimerRef.current);
        topNoticeTimerRef.current = null;
      }
      if (!text) {
        setTopNotice(null);
        return;
      }
      setTopNotice({text, tone});
      const ms = durationMs ?? (tone === 'error' ? 3600 : 2400);
      if (ms > 0) {
        topNoticeTimerRef.current = window.setTimeout(() => {
          topNoticeTimerRef.current = null;
          setTopNotice(null);
        }, ms);
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      importTileAbortRef.current?.abort();
      if (importTileDismissTimerRef.current !== null) {
        window.clearTimeout(importTileDismissTimerRef.current);
      }
      if (topNoticeTimerRef.current !== null) {
        window.clearTimeout(topNoticeTimerRef.current);
      }
    };
  }, []);

  const startAutoOfflineDownloadForImport = useCallback(
    (importedPts: SurveyPoint[], targetZone: number) => {
      if (importedPts.length === 0) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (importTileDismissTimerRef.current !== null) {
        window.clearTimeout(importTileDismissTimerRef.current);
        importTileDismissTimerRef.current = null;
      }
      importTileAbortRef.current?.abort();
      const ctrl = new AbortController();
      importTileAbortRef.current = ctrl;
      setImportTileDl({active: true, progress: null, summary: null});

      prefetchOfflineMapsForPoints({
        points: importedPts,
        zone: targetZone,
        mapTypes: ['gsi_pale', 'gsi_photo', 'gsi_std'],
        signal: ctrl.signal,
        onProgress: (p) => {
          if (ctrl.signal.aborted) return;
          setImportTileDl({active: true, progress: p, summary: null});
        },
      })
        .then((res) => {
          if (importTileAbortRef.current === ctrl) {
            importTileAbortRef.current = null;
          }
          if (res.aborted) {
            setImportTileDl(null);
            return;
          }
          setImportTileDl({
            active: false,
            progress: null,
            summary: `オフライン用 地理院地図・航空写真を保存しました (新規 ${res.totalDownloaded}枚 / 既存 ${res.totalSkipped}枚)`,
          });
          importTileDismissTimerRef.current = window.setTimeout(() => {
            setImportTileDl(null);
          }, 6000);
        })
        .catch(() => {
          setImportTileDl(null);
        });
    },
    []
  );
  const [gisLayersByJob, setGisLayersByJob] = useState<Record<string, GisLayer[]>>({});
  const [planeTableHistoryByJob, setPlaneTableHistoryByJob] = useState<
    Record<
      string,
      {
        undo: Array<{
          points: SurveyPoint[];
          lines: SurveyLine[];
          memos: CadMemo[];
          structures: CadStructure[];
        }>;
        redo: Array<{
          points: SurveyPoint[];
          lines: SurveyLine[];
          memos: CadMemo[];
          structures: CadStructure[];
        }>;
      }
    >
  >({});
  const loadedGisJobsRef = useRef<Set<string>>(new Set());
  const prevJobZoneRef = useRef<{jobId: string; zone: number}>({
    jobId: job.id,
    zone: job.zone,
  });

  const driverRef = useRef<TrimbleS5Driver | null>(null);
  if (!driverRef.current) {
    driverRef.current = new TrimbleS5Driver(job.station);
  }

  const [telemetry, setTelemetry] = useState<S5Telemetry>(() => driverRef.current!.getTelemetry());
  const [isStakeTrkContinuous, setIsStakeTrkContinuous] = useState(false);
  const isStakeTrkContinuousRef = useRef(false);
  isStakeTrkContinuousRef.current = isStakeTrkContinuous;
  const prismUnlockedAtRef = useRef<number>(0);
  const [activeObsCount, setActiveObsCount] = useState(0);
  const [fieldbookObsBusy, setFieldbookObsBusy] = useState(false);
  const [setupObsBusy, setSetupObsBusy] = useState(false);
  const [obsAbortSeq, setObsAbortSeq] = useState(0);
  const obsAbortEpochRef = useRef(0);
  const [pendingNavConfirm, setPendingNavConfirm] = useState<{
    targetLabel: string;
    obsLabel: string;
    isObserving: boolean;
    isReturnHome?: boolean;
    onConfirm: () => void;
  } | null>(null);
  const [simPrism, setSimPrism] = useState<SimPrismState>(() => driverRef.current!.getSimPrism());
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>(() =>
    TrimbleS5Driver.isAndroidNative()
      ? TrimbleS5Driver.isFtConnectAvailable()
        ? 'android_ftconnect'
        : 'android_bt'
      : 'simulator'
  );
  const [connectionState, setConnectionState] = useState<ConnectionState>(() =>
    TrimbleS5Driver.isAndroidNative() ? 'disconnected' : 'connected'
  );
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [connectionBanner, setConnectionBanner] = useState<{
    id: number;
    variant: 'success' | 'error' | 'info';
    title: string;
    detail?: string;
  } | null>(null);
  const connectionBannerTimerRef = useRef<number | null>(null);
  const showConnectionBanner = useCallback(
    (variant: 'success' | 'error' | 'info', title: string, detail?: string) => {
      if (connectionBannerTimerRef.current) {
        window.clearTimeout(connectionBannerTimerRef.current);
      }
      const id = Date.now();
      setConnectionBanner({id, variant, title, detail});
      connectionBannerTimerRef.current = window.setTimeout(() => {
        setConnectionBanner((curr) => (curr?.id === id ? null : curr));
      }, 5000);
    },
    []
  );
  const [androidBtModalOpen, setAndroidBtModalOpen] = useState<boolean>(false);
  const [androidBtConnectingAddr, setAndroidBtConnectingAddr] = useState<string | null>(null);
  const [androidBtError, setAndroidBtError] = useState<string | null>(null);
  const [isScreenPinned, setIsScreenPinned] = useState<boolean>(
    () => TrimbleS5Driver.getAndroidBridge()?.isScreenPinned?.() ?? false
  );
  const [pinImmersive, setPinImmersive] = useState<boolean>(() => {
    try {
      return localStorage.getItem(PIN_IMMERSIVE_STORAGE_KEY) !== 'false';
    } catch {
      return true;
    }
  });
  const [pinSettingsHintOpen, setPinSettingsHintOpen] = useState<boolean>(false);
  const [storageSetupOpen, setStorageSetupOpen] = useState<boolean>(false);
  const [storageSetupIsStartup, setStorageSetupIsStartup] = useState<boolean>(false);
  const [detectedFolderForModal, setDetectedFolderForModal] = useState<{
    snapshot: WorkspaceSnapshotV1;
    dirName: string;
    sourceFilename: string;
  } | null>(null);
  const [storageDirInfo, setStorageDirInfo] = useState<{configured: boolean; name: string}>({
    configured: false,
    name: settings.exportSettings?.directoryName || '',
  });
  const [storageNeedsPermission, setStorageNeedsPermission] = useState<boolean>(false);
  const [workspaceLastSyncedAt, setWorkspaceLastSyncedAt] = useState<number | undefined>(() =>
    loadWorkspaceMeta().lastSyncedAt
  );
  const hadLocalStorageAtBootRef = useRef<boolean>((() => {
    try {
      return Boolean(localStorage.getItem(JOBS_STORAGE_KEY));
    } catch {
      return false;
    }
  })());
  const workspaceSyncReadyRef = useRef<boolean>(false);
  const suppressNextWorkspaceSyncRef = useRef<boolean>(false);
  const storageDirInfoRef = useRef<{configured: boolean; name: string}>(storageDirInfo);
  storageDirInfoRef.current = storageDirInfo;
  const exportCapabilities = useMemo(() => getExportCapabilities(), []);
  const [commLogs, setCommLogs] = useState<CommLogEntry[]>([]);
  const lastShutterAtRef = useRef<number>(0);
  const settingsRef = useRef<AppSettings>(settings);
  const connectionModeRef = useRef<ConnectionMode>(connectionMode);
  const [ftJoystickConfig, setFtJoystickConfig] = useState<FtJoystickConfig>(() =>
    driverRef.current!.getFtJoystickConfig()
  );
  const prevTelFlagsRef = useRef<{
    telInitialized: boolean;
    s5Verified: boolean;
    isSearching: boolean;
    prismLocked: boolean;
    tiltError: boolean;
    lastTiltWarnAt: number;
    lastBatteryWarnStage: number;
  }>({
    telInitialized: false,
    s5Verified: false,
    isSearching: false,
    prismLocked: false,
    tiltError: false,
    lastTiltWarnAt: 0,
    lastBatteryWarnStage: 0,
  });
  const searchCancelledRef = useRef(false);
  const connectionStateRef = useRef(connectionState);
  connectionStateRef.current = connectionState;
  const telemetryRef = useRef(telemetry);
  telemetryRef.current = telemetry;
  const reconnectInFlightRef = useRef(false);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    connectionModeRef.current = connectionMode;
  }, [connectionMode]);

  useEffect(() => {
    try {
      sessionStorage.setItem(SPLASH_SHOWN_SESSION_KEY, '1');
    } catch {
      // ignore
    }
    if (!showSplash) return;
    const timer = window.setTimeout(() => setShowSplash(false), 1300);
    return () => window.clearTimeout(timer);
  }, [showSplash]);

  // Debounced jobs persistence (avoids blocking UI thread on every tap/photo/stroke)
  // with synchronous flush when app is minimized/hidden/unloaded.
  const latestJobsPersistRef = useRef<{jobs: SurveyJob[]; activeJobId: string}>({
    jobs,
    activeJobId,
  });
  const jobsDirtyRef = useRef(false);
  const jobsSaveTimerRef = useRef<number | null>(null);

  const flushJobsToStorage = useCallback(() => {
    if (jobsSaveTimerRef.current !== null) {
      window.clearTimeout(jobsSaveTimerRef.current);
      jobsSaveTimerRef.current = null;
    }
    if (!jobsDirtyRef.current) return;
    jobsDirtyRef.current = false;
    try {
      localStorage.setItem(JOBS_STORAGE_KEY, JSON.stringify(latestJobsPersistRef.current.jobs));
      localStorage.setItem(ACTIVE_JOB_KEY, latestJobsPersistRef.current.activeJobId);
    } catch {
      // ignore quota limits
    }
  }, []);

  useEffect(() => {
    latestJobsPersistRef.current = {jobs, activeJobId};
    jobsDirtyRef.current = true;
    try {
      localStorage.setItem(ACTIVE_JOB_KEY, activeJobId);
    } catch {
      // ignore
    }
    if (jobsSaveTimerRef.current !== null) {
      window.clearTimeout(jobsSaveTimerRef.current);
    }
    jobsSaveTimerRef.current = window.setTimeout(() => {
      jobsSaveTimerRef.current = null;
      flushJobsToStorage();
    }, 450);
  }, [jobs, activeJobId, flushJobsToStorage]);

  const latestWorkspaceRef = useRef<{
    jobs: SurveyJob[];
    activeJobId: string;
    settings: AppSettings;
    gisLayersByJob: Record<string, GisLayer[]>;
  }>({
    jobs,
    activeJobId,
    settings,
    gisLayersByJob,
  });
  latestWorkspaceRef.current = {jobs, activeJobId, settings, gisLayersByJob};

  const buildCurrentWorkspaceSnapshot = useCallback(
    (updatedAt = Date.now()): WorkspaceSnapshotV1 => ({
      format: 's5_fieldsurvey_workspace',
      version: 1,
      updatedAt,
      activeJobId: latestWorkspaceRef.current.activeJobId,
      jobs: latestWorkspaceRef.current.jobs,
      settings: latestWorkspaceRef.current.settings,
      gisLayersByJob: serializeGisLayersForWorkspace(
        latestWorkspaceRef.current.gisLayersByJob
      ),
    }),
    []
  );

  const applyWorkspaceSnapshot = useCallback(
    (
      snap: WorkspaceSnapshotV1,
      options?: {showNoticeTitle?: string; markPromptDone?: boolean}
    ) => {
      suppressNextWorkspaceSyncRef.current = true;
      setJobs(snap.jobs);
      setActiveJobId(snap.activeJobId);
      const nextSettings = snap.settings
        ? normalizeAppSettings(snap.settings)
        : settingsRef.current;
      if (snap.settings) {
        setSettings(nextSettings);
        setActiveCalc(nextSettings.calc ?? DEFAULT_CALC_SETTINGS);
      }
      if (snap.gisLayersByJob) {
        const nextByJob: Record<string, GisLayer[]> = {};
        for (const j of snap.jobs) {
          const list = snap.gisLayersByJob[j.id];
          if (Array.isArray(list) && list.length > 0) {
            const reprojected = reprojectGisLayersToZone(list, j.zone);
            nextByJob[j.id] = reprojected;
            loadedGisJobsRef.current.add(j.id);
            saveJobGisLayersToIdb(j.id, reprojected);
          }
        }
        setGisLayersByJob((prev) => ({...prev, ...nextByJob}));
      }
      try {
        localStorage.setItem(JOBS_STORAGE_KEY, JSON.stringify(snap.jobs));
        localStorage.setItem(ACTIVE_JOB_KEY, snap.activeJobId);
        if (snap.settings) {
          localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(nextSettings));
        }
      } catch {
        // ignore quota limits
      }
      saveWorkspaceMeta({
        updatedAt: snap.updatedAt,
        hasUserData: true,
        ...(options?.markPromptDone ? {storagePromptDone: true} : {}),
      });
      void saveWorkspaceToIdb(snap);
      if (options?.showNoticeTitle) {
        const sum = summarizeSnapshot(snap);
        showConnectionBanner(
          'success',
          options.showNoticeTitle,
          `現場 ${sum.jobCount}件 / 座標 ${sum.pointCount}点 / 観測 ${sum.obsCount}件`
        );
      }
    },
    [showConnectionBanner]
  );

  const workspaceSyncTimerRef = useRef<number | null>(null);

  const syncWorkspaceToDestinations = useCallback(
    async (opts?: {requestPermission?: boolean; forceBanner?: boolean}) => {
      if (workspaceSyncTimerRef.current !== null) {
        window.clearTimeout(workspaceSyncTimerRef.current);
        workspaceSyncTimerRef.current = null;
      }
      const now = Date.now();
      const snap = buildCurrentWorkspaceSnapshot(now);
      saveWorkspaceMeta({
        updatedAt: now,
        hasUserData: true,
      });
      await saveWorkspaceToIdb(snap);

      const dirInfo = await getSavedExportDirectoryInfo();
      setStorageDirInfo(dirInfo);
      if (!dirInfo.configured) {
        if (opts?.forceBanner) {
          showConnectionBanner(
            'success',
            '端末内ストレージへ保存しました',
            '別端末への引継ぎは「全データ保存 (.s5ws.json)」が利用できます'
          );
        }
        return {ok: true, pathLabel: '端末内 (IndexedDB)'};
      }

      const res = await writeWorkspaceToDirectory(snap, {
        requestPermission: opts?.requestPermission,
      });
      if (res.ok) {
        setStorageNeedsPermission(false);
        setWorkspaceLastSyncedAt(now);
        saveWorkspaceMeta({
          lastSyncedAt: now,
          lastDirName: dirInfo.name,
        });
        if (opts?.forceBanner) {
          showConnectionBanner(
            'success',
            '保存先フォルダへ自動保存しました',
            res.pathLabel || dirInfo.name
          );
        }
      } else if (res.needsPermission) {
        setStorageNeedsPermission(true);
      } else if (opts?.forceBanner && res.error) {
        showConnectionBanner('error', '保存先フォルダへの書込に失敗しました', res.error);
      }
      return res;
    },
    [buildCurrentWorkspaceSnapshot, showConnectionBanner]
  );

  // Startup hydration: restore from IndexedDB / configured storage directory before enabling auto-save
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const localMeta = loadWorkspaceMeta();
        const idbMeta = await loadWorkspaceMetaFromIdb();
        const idbSnap = await loadWorkspaceFromIdb();
        const hadLocal = hadLocalStorageAtBootRef.current;

        let bestSnap: WorkspaceSnapshotV1 | null = null;
        let bestUpdatedAt = localMeta.updatedAt || 0;

        if (idbSnap) {
          if (!hadLocal || idbSnap.updatedAt > bestUpdatedAt + 1000) {
            bestSnap = idbSnap;
            bestUpdatedAt = idbSnap.updatedAt;
          }
        }
        if (bestSnap && !cancelled) {
          applyWorkspaceSnapshot(bestSnap, {
            showNoticeTitle: !hadLocal ? '端末内保存データを自動復元しました' : undefined,
          });
        }

        const dirInfo = await getSavedExportDirectoryInfo();
        if (cancelled) return;
        setStorageDirInfo(dirInfo);

        if (dirInfo.configured) {
          const dirRes = await readWorkspaceFromDirectory({requestPermission: false});
          if (cancelled) return;
          if (dirRes.status === 'found') {
            setStorageNeedsPermission(false);
            const hasNoRealLocalData = !hadLocal && !localMeta.hasUserData && !idbSnap;
            if (hasNoRealLocalData || dirRes.snapshot.updatedAt > bestUpdatedAt + 1500) {
              applyWorkspaceSnapshot(dirRes.snapshot, {
                showNoticeTitle: `保存先「${dirRes.dirName}」からデータを自動読込しました`,
                markPromptDone: true,
              });
            }
            const syncTs = dirRes.snapshot.updatedAt || Date.now();
            setWorkspaceLastSyncedAt(syncTs);
            saveWorkspaceMeta({
              storagePromptDone: true,
              lastSyncedAt: syncTs,
              lastDirName: dirRes.dirName,
            });
          } else if (dirRes.status === 'permission_required') {
            setStorageNeedsPermission(true);
          } else if (dirRes.status === 'empty' && (hadLocal || localMeta.hasUserData || idbSnap)) {
            const snap = buildCurrentWorkspaceSnapshot(bestUpdatedAt || Date.now());
            const wr = await writeWorkspaceToDirectory(snap, {requestPermission: false});
            if (!cancelled && wr.ok) {
              setWorkspaceLastSyncedAt(snap.updatedAt);
              saveWorkspaceMeta({
                storagePromptDone: true,
                lastSyncedAt: snap.updatedAt,
                lastDirName: dirInfo.name,
              });
            }
          }
        } else {
          const promptDone = Boolean(localMeta.storagePromptDone || idbMeta?.storagePromptDone);
          if (!promptDone && !cancelled) {
            setStorageSetupIsStartup(true);
            setStorageSetupOpen(true);
          }
        }
      } finally {
        if (!cancelled) {
          workspaceSyncReadyRef.current = true;
          void requestPersistentBrowserStorage();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced automatic workspace sync whenever jobs, activeJobId, settings, or GIS layers change
  const hasMountedSyncEffectRef = useRef(false);
  useEffect(() => {
    if (!hasMountedSyncEffectRef.current) {
      hasMountedSyncEffectRef.current = true;
      return;
    }
    if (!workspaceSyncReadyRef.current) return;
    if (suppressNextWorkspaceSyncRef.current) {
      suppressNextWorkspaceSyncRef.current = false;
      return;
    }
    if (workspaceSyncTimerRef.current !== null) {
      window.clearTimeout(workspaceSyncTimerRef.current);
    }
    workspaceSyncTimerRef.current = window.setTimeout(() => {
      workspaceSyncTimerRef.current = null;
      void syncWorkspaceToDestinations({requestPermission: false});
    }, 900);
  }, [jobs, activeJobId, settings, gisLayersByJob, syncWorkspaceToDestinations]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushJobsToStorage();
        if (workspaceSyncReadyRef.current && workspaceSyncTimerRef.current !== null) {
          void syncWorkspaceToDestinations({requestPermission: false});
        }
      }
    };
    const onPageHide = () => {
      flushJobsToStorage();
      if (workspaceSyncReadyRef.current) {
        void syncWorkspaceToDestinations({requestPermission: false});
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      flushJobsToStorage();
    };
  }, [flushJobsToStorage, syncWorkspaceToDestinations]);

  // Load GIS layers from IndexedDB when switching jobs
  useEffect(() => {
    const jid = job.id;
    const jZone = job.zone;
    if (loadedGisJobsRef.current.has(jid)) return;
    loadedGisJobsRef.current.add(jid);
    loadJobGisLayersFromIdb(jid).then((layers) => {
      if (layers.length === 0) return;
      const reprojected = reprojectGisLayersToZone(layers, jZone);
      setGisLayersByJob((prev) => {
        const existing = prev[jid] ?? [];
        if (existing.length > 0) return prev;
        return {...prev, [jid]: reprojected};
      });
    });
  }, [job.id, job.zone]);

  // Reproject GIS layers automatically if the job's JGD2011 zone changes
  useEffect(() => {
    const prev = prevJobZoneRef.current;
    if (prev.jobId === job.id && prev.zone !== job.zone) {
      setGisLayersByJob((curr) => {
        const list = curr[job.id];
        if (!list || list.length === 0) return curr;
        const nextList = reprojectGisLayersToZone(list, job.zone);
        saveJobGisLayersToIdb(job.id, nextList);
        return {...curr, [job.id]: nextList};
      });
    }
    prevJobZoneRef.current = {jobId: job.id, zone: job.zone};
  }, [job.id, job.zone]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    setActiveExportContext(
      settings.exportSettings ?? DEFAULT_EXPORT_SETTINGS,
      job.name
    );
  }, [settings.exportSettings, job.name]);

  const handleOpenStorageSetup = useCallback(() => {
    playUiBeep(settingsRef.current.sound);
    setDetectedFolderForModal(null);
    setStorageSetupIsStartup(false);
    setStorageSetupOpen(true);
  }, []);

  const handleStorageDirChangedFromSubpanel = useCallback(
    async (info: {configured: boolean; name: string}) => {
      if (info.configured && info.name === storageDirInfoRef.current.name && storageDirInfoRef.current.configured) {
        return;
      }
      if (!info.configured && !storageDirInfoRef.current.configured) {
        return;
      }
      if (workspaceSyncTimerRef.current !== null) {
        window.clearTimeout(workspaceSyncTimerRef.current);
        workspaceSyncTimerRef.current = null;
      }
      suppressNextWorkspaceSyncRef.current = true;
      setStorageDirInfo(info);
      setStorageNeedsPermission(false);
      if (!info.configured) return;
      const res = await readWorkspaceFromDirectory({requestPermission: true});
      if (res.status === 'found') {
        setDetectedFolderForModal({
          snapshot: res.snapshot,
          dirName: res.dirName,
          sourceFilename: res.sourceFilename,
        });
        setStorageSetupIsStartup(false);
        setStorageSetupOpen(true);
      } else if (res.status === 'empty') {
        await syncWorkspaceToDestinations({requestPermission: true});
      }
    },
    [syncWorkspaceToDestinations]
  );

  const handlePickStorageDirectory = useCallback(async () => {
    const picked = await pickExportDirectory();
    if (picked.ok && picked.name) {
      const nextInfo = {configured: true, name: picked.name};
      setStorageDirInfo(nextInfo);
      setStorageNeedsPermission(false);
      setSettings((prev) => ({
        ...prev,
        exportSettings: normalizeExportSettings({
          ...(prev.exportSettings ?? DEFAULT_EXPORT_SETTINGS),
          mode: 'directory',
          directoryName: picked.name!,
        }),
      }));
      saveWorkspaceMeta({storagePromptDone: true, lastDirName: picked.name});
    }
    return picked;
  }, []);

  const handleApplyLoadedWorkspaceSnapshot = useCallback(
    async (snap: WorkspaceSnapshotV1, mode: 'replace' | 'keep_local') => {
      if (mode === 'replace') {
        applyWorkspaceSnapshot(snap, {
          showNoticeTitle: '保存先データを読み込みました',
          markPromptDone: true,
        });
        await syncWorkspaceToDestinations({requestPermission: true});
      } else {
        saveWorkspaceMeta({storagePromptDone: true, hasUserData: true});
        await syncWorkspaceToDestinations({requestPermission: true, forceBanner: true});
      }
      playSuccessBeep(settingsRef.current.sound);
    },
    [applyWorkspaceSnapshot, syncWorkspaceToDestinations]
  );

  const handleRestoreWorkspaceFile = useCallback(
    async (file: File) => {
      const snap = await parseWorkspaceBackupFile(file);
      if (!snap) {
        return {
          ok: false,
          error: '有効なバックアップファイル（.s5ws.json / .s5job.json）ではありません',
        };
      }
      applyWorkspaceSnapshot(snap, {
        showNoticeTitle: `${file.name} からデータを復元しました`,
        markPromptDone: true,
      });
      await syncWorkspaceToDestinations({requestPermission: false});
      playSuccessBeep(settingsRef.current.sound);
      const sum = summarizeSnapshot(snap);
      return {
        ok: true,
        summary: `現場 ${sum.jobCount}件（座標 ${sum.pointCount}点 / 観測 ${sum.obsCount}件）を復元し、保存先へ同期しました`,
      };
    },
    [applyWorkspaceSnapshot, syncWorkspaceToDestinations]
  );

  const handleReloadWorkspaceFromDir = useCallback(async () => {
    const res = await readWorkspaceFromDirectory({requestPermission: true});
    if (res.status === 'found') {
      setStorageNeedsPermission(false);
      applyWorkspaceSnapshot(res.snapshot, {
        showNoticeTitle: `「${res.dirName}」から最新データを読み込みました`,
        markPromptDone: true,
      });
      const ts = res.snapshot.updatedAt || Date.now();
      setWorkspaceLastSyncedAt(ts);
      saveWorkspaceMeta({lastSyncedAt: ts, lastDirName: res.dirName, storagePromptDone: true});
      playSuccessBeep(settingsRef.current.sound);
      return {
        ok: true,
        message: `フォルダ「${res.dirName}」のデータ（${res.sourceFilename}）を読み込みました`,
      };
    }
    if (res.status === 'empty') {
      setStorageNeedsPermission(false);
      await syncWorkspaceToDestinations({requestPermission: true});
      return {
        ok: true,
        message: `フォルダ「${res.dirName}」は空でしたので現在のデータを保存しました`,
      };
    }
    if (res.status === 'permission_required') {
      setStorageNeedsPermission(true);
      return {ok: false, message: 'フォルダへのアクセス権限が許可されませんでした'};
    }
    if (res.status === 'not_configured') {
      return {ok: false, message: '保存先フォルダが設定されていません'};
    }
    return {ok: false, message: res.error || 'フォルダの読込に失敗しました'};
  }, [applyWorkspaceSnapshot, syncWorkspaceToDestinations]);

  const handleExportFullWorkspace = useCallback(async () => {
    const snap = buildCurrentWorkspaceSnapshot(Date.now());
    const res = await exportWorkspaceBackupFile(snap);
    if (res.ok) {
      playSuccessBeep(settingsRef.current.sound);
      showConnectionBanner(
        'success',
        '全現場データを書き出しました (.s5ws.json)',
        res.destinationLabel
      );
    } else if (!res.cancelled) {
      showConnectionBanner('error', '全データ保存に失敗しました', res.error);
    }
  }, [buildCurrentWorkspaceSnapshot, showConnectionBanner]);

  const handleClearStorageDirectory = useCallback(async () => {
    await clearSavedExportDirectory();
    setStorageDirInfo({configured: false, name: ''});
    setStorageNeedsPermission(false);
    setSettings((prev) => ({
      ...prev,
      exportSettings: normalizeExportSettings({
        ...(prev.exportSettings ?? DEFAULT_EXPORT_SETTINGS),
        directoryName: '',
        mode:
          prev.exportSettings?.mode === 'directory'
            ? 'download'
            : (prev.exportSettings?.mode ?? 'download'),
      }),
    }));
  }, []);

  useEffect(() => {
    setSelectedPrism((prev) => {
      const updated = activeTargetPresets.find((p) => p.id === prev.id);
      if (!updated) return prev;
      if (
        updated.name === prev.name &&
        updated.kind === prev.kind &&
        updated.constantMm === prev.constantMm &&
        updated.defaultHt === prev.defaultHt &&
        Boolean(updated.isNonPrism) === Boolean(prev.isNonPrism)
      ) {
        return prev;
      }
      return updated;
    });
  }, [activeTargetPresets]);

  const prevActiveTabRef = useRef<AppTab>(activeTab);
  const tabHistoryRef = useRef<AppTab[]>([]);
  const isPoppingBackRef = useRef<boolean>(false);
  const lastHomeBackAtRef = useRef<number>(0);

  useEffect(() => {
    const prevTab = prevActiveTabRef.current;
    prevActiveTabRef.current = activeTab;
    if (prevTab !== activeTab) {
      if (activeTab === 'home') {
        tabHistoryRef.current = [];
        isPoppingBackRef.current = false;
      } else if (isPoppingBackRef.current) {
        isPoppingBackRef.current = false;
      } else if (prevTab !== 'home') {
        const stack = tabHistoryRef.current;
        if (stack[stack.length - 1] !== prevTab) {
          stack.push(prevTab);
          if (stack.length > 20) stack.shift();
        }
      }
    }
    if (activeTab !== 'map' && activeTab !== 'camera' && activeTab !== 'setup') {
      setMapReturnTab(null);
    }
    if (
      STATION_CONFIRM_TABS.has(activeTab) &&
      prevTab !== activeTab &&
      !STATION_CONFIRM_TABS.has(prevTab) &&
      prevTab !== 'setup' &&
      prevTab !== 'camera'
    ) {
      setStationConfirmOpen(true);
    }
  }, [activeTab]);

  useEffect(() => {
    try {
      localStorage.setItem(ACTIVE_TAB_KEY, activeTab);
      localStorage.setItem(INSPECT_SUBTAB_KEY, inspectSubTab);
      localStorage.setItem(SETUP_RETURN_TAB_KEY, setupReturnTab);
      localStorage.setItem(CAMERA_RETURN_TAB_KEY, cameraReturnTab);
      localStorage.setItem(
        CROSS_SECTION_UI_KEY,
        JSON.stringify({screen: crossSectionScreen, mode: crossSectionMode})
      );
      if (activeTab !== 'home' && activeTab !== 'setup') {
        const persisted = activeTab === 'tie' ? 'inspect' : activeTab;
        setLastActiveTab(persisted);
        localStorage.setItem(LAST_TAB_KEY, persisted);
      }
    } catch {
      // ignore storage errors
    }
  }, [
    activeTab,
    inspectSubTab,
    setupReturnTab,
    cameraReturnTab,
    crossSectionScreen,
    crossSectionMode,
  ]);

  // Connect simulator on boot
  useEffect(() => {
    const driver = driverRef.current!;
    const unsubTel = driver.subscribeTelemetry((t, p) => {
      setTelemetry(t);
      setSimPrism((prev) =>
        prev.x === p.x && prev.y === p.y && prev.z === p.z ? prev : p
      );
      const nextJoy = driver.getFtJoystickConfig();
      setFtJoystickConfig((prev) =>
        prev.presetId === nextJoy.presetId &&
        prev.up === nextJoy.up &&
        prev.down === nextJoy.down &&
        prev.left === nextJoy.left &&
        prev.right === nextJoy.right &&
        prev.calibrated === nextJoy.calibrated &&
        prev.speedLevels[0] === nextJoy.speedLevels[0] &&
        prev.speedLevels[1] === nextJoy.speedLevels[1] &&
        prev.speedLevels[2] === nextJoy.speedLevels[2]
          ? prev
          : nextJoy
      );

      const prev = prevTelFlagsRef.current;
      const curSound = settingsRef.current.sound;
      const isReal = connectionModeRef.current !== 'simulator';
      const now = Date.now();
      const tolSec = settingsRef.current.tiltToleranceSec ?? 30;
      const tiltOver = isTiltExceeded(t, tolSec, connectionModeRef.current);
      const lockedNow = Boolean(
        t.prismLocked && t.edmMode !== 'DR' && t.trackingMode !== 'MANUAL'
      );

      if (!prev.telInitialized) {
        prev.telInitialized = true;
        prev.s5Verified = !!t.s5Verified;
        prev.isSearching = !!t.isSearching;
        prev.prismLocked = lockedNow;
        prev.tiltError = tiltOver;
        return;
      }

      if (isReal && !prev.s5Verified && t.s5Verified) {
        const modelName = t.instrumentModel || 'トリンブルS5';
        triggerConnectionFeedback(
          curSound,
          'verified',
          `${modelName}の応答を確認しました`
        );
        showConnectionBanner('success', 'TS接続・応答確認完了', `${modelName} から応答を受信しました`);
      }

      if (prev.prismLocked && !lockedNow) {
        prismUnlockedAtRef.current = now;
      }
      const searchJustFinished = prev.isSearching && !t.isSearching;
      const prismCaughtRaw = Boolean(!prev.prismLocked && lockedNow && t.s5Verified);
      const longEnoughUnlock =
        searchJustFinished ||
        prismUnlockedAtRef.current === 0 ||
        now - prismUnlockedAtRef.current >= 300;
      const prismCaught = prismCaughtRaw && longEnoughUnlock;
      if (prismCaught) {
        triggerPrismLockFeedback(curSound, 'プリズムをキャッチしました');
        showConnectionBanner('success', 'プリズムをキャッチしました！', '自動追尾ロック中');
      }

      if (searchJustFinished) {
        if (searchCancelledRef.current) {
          searchCancelledRef.current = false;
          triggerConnectionFeedback(curSound, 'info', 'サーチを中止しました');
        } else if (lockedNow && t.s5Verified) {
          if (!prismCaught) {
            triggerPrismLockFeedback(curSound, 'プリズムをロックしました');
            showConnectionBanner('success', 'プリズムをロックしました', 'サーチ完了・自動追尾中');
          }
        } else if (!isStakeTrkContinuousRef.current) {
          triggerConnectionFeedback(curSound, 'info', 'プリズムが見つかりませんでした');
        }
      }

      if (tiltOver && (!prev.tiltError || now - prev.lastTiltWarnAt > 15000)) {
        prev.lastTiltWarnAt = now;
        triggerConnectionFeedback(
          curSound,
          'error',
          connectionModeRef.current === 'android_ftconnect'
            ? 'チルトが範囲外です。整準を確認してください'
            : `チルトが設定範囲プラスマイナス${tolSec}秒を超えています`
        );
      }

      if (t.s5Verified && Number.isFinite(t.batteryPct) && t.batteryPct > 0 && t.batteryPct <= 100) {
        const pct = Math.round(t.batteryPct);
        if (pct <= 5 && prev.lastBatteryWarnStage < 3) {
          prev.lastBatteryWarnStage = 3;
          triggerConnectionFeedback(
            curSound,
            'error',
            `バッテリー切れ間近です。残り${pct}パーセント。直ちに交換してください`
          );
          showConnectionBanner(
            'error',
            `バッテリー切れ間近 (${pct}%)`,
            '直ちに電源を切って予備電池と交換してください'
          );
        } else if (pct <= 15 && prev.lastBatteryWarnStage < 2) {
          prev.lastBatteryWarnStage = 2;
          triggerConnectionFeedback(
            curSound,
            'error',
            `バッテリー残りわずかです。残り${pct}パーセント`
          );
          showConnectionBanner(
            'error',
            `バッテリー残りわずか (${pct}%)`,
            '観測データの保存と電池交換を行ってください'
          );
        } else if (pct <= 30 && prev.lastBatteryWarnStage < 1) {
          prev.lastBatteryWarnStage = 1;
          triggerConnectionFeedback(
            curSound,
            'info',
            `バッテリー残量が低下しています。残り${pct}パーセント`
          );
          showConnectionBanner(
            'info',
            `バッテリー残量低下 (${pct}%)`,
            'まもなく予備電池の準備をおすすめします'
          );
        } else if (pct >= 35 && prev.lastBatteryWarnStage !== 0) {
          prev.lastBatteryWarnStage = 0;
        }
      } else if (!t.s5Verified) {
        prev.lastBatteryWarnStage = 0;
      }

      prev.s5Verified = !!t.s5Verified;
      prev.isSearching = !!t.isSearching;
      prev.prismLocked = lockedNow;
      prev.tiltError = tiltOver;
    });
    const pendingLogs: CommLogEntry[] = [];
    let logFlushTimer: number | null = null;
    const flushLogs = () => {
      logFlushTimer = null;
      if (pendingLogs.length === 0) return;
      const batch = pendingLogs.splice(0, pendingLogs.length);
      batch.reverse();
      setCommLogs((prev) => [...batch, ...prev].slice(0, 300));
    };
    const unsubLog = driver.subscribeLog((entry) => {
      pendingLogs.push(entry);
      if (logFlushTimer === null) {
        logFlushTimer = window.setTimeout(flushLogs, 200);
      }
    });
    let cancelledReconnect = false;
    let reconnectTimer: number | null = null;
    const waitMs = (ms: number) =>
      new Promise<void>((resolve) => {
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          resolve();
        }, ms);
      });

    const tryAutoReconnect = async (reason: string) => {
      if (cancelledReconnect || reconnectInFlightRef.current || !driver.hasReconnectTarget()) {
        if (!driver.hasReconnectTarget()) {
          setConnectionState('error');
          setConnectionError(reason);
          triggerConnectionFeedback(settingsRef.current.sound, 'disconnected', 'TSとの接続が切れました');
          showConnectionBanner('error', 'TS接続が切断されました', reason);
        }
        return;
      }
      reconnectInFlightRef.current = true;
      setConnectionState('connecting');
      setConnectionError('自動再接続中...');
      triggerConnectionFeedback(
        settingsRef.current.sound,
        'disconnected',
        'TSとの接続が切れました。再接続します'
      );
      showConnectionBanner(
        'error',
        'TS接続が切断されました',
        '自動再接続を試みています...'
      );
      try {
        for (const delayMs of [1500]) {
          await waitMs(delayMs);
          if (cancelledReconnect || !driver.hasReconnectTarget()) return;
          const ok = await driver.attemptReconnect();
          if (cancelledReconnect) return;
          if (ok) {
            driver.setAtmosphere(
              settingsRef.current.tempC ?? 20.0,
              settingsRef.current.pressureHpa ?? 1013.2
            );
            setConnectionState('connected');
            setConnectionError(null);
            triggerConnectionFeedback(settingsRef.current.sound, 'connected', 'TSに自動再接続しました');
            showConnectionBanner('success', 'TS再接続完了', '通信を自動で復旧しました');
            return;
          }
        }
        if (cancelledReconnect) return;
        setConnectionState('error');
        setConnectionError(reason);
        showConnectionBanner('error', 'TS接続が切断されました', `${reason}（再接続に失敗しました）`);
      } finally {
        reconnectInFlightRef.current = false;
      }
    };

    const unsubLost = driver.subscribeConnectionLost((reason) => {
      void tryAutoReconnect(reason);
    });

    const handleResumeCheck = () => {
      if (
        !cancelledReconnect &&
        connectionModeRef.current !== 'simulator' &&
        connectionStateRef.current === 'error' &&
        driver.hasReconnectTarget() &&
        !reconnectInFlightRef.current
      ) {
        void tryAutoReconnect('画面復帰による自動再接続');
      }
    };
    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        handleResumeCheck();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    (window as unknown as {__onAndroidAppResumed?: () => void}).__onAndroidAppResumed =
      handleResumeCheck;

    if (TrimbleS5Driver.isAndroidNative()) {
      driver.initAndroidIdleMode();
      setConnectionMode(
        TrimbleS5Driver.isFtConnectAvailable() ? 'android_ftconnect' : 'android_bt'
      );
      setConnectionState('disconnected');
    } else {
      driver.connectSimulator().then(() => {
        setConnectionMode('simulator');
        setConnectionState('connected');
        driver.setAtmosphere(
          settingsRef.current.tempC ?? 20.0,
          settingsRef.current.pressureHpa ?? 1013.2
        );
      });
    }

    return () => {
      cancelledReconnect = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      document.removeEventListener('visibilitychange', onVisChange);
      delete (window as unknown as {__onAndroidAppResumed?: () => void}).__onAndroidAppResumed;
      if (connectionBannerTimerRef.current) {
        window.clearTimeout(connectionBannerTimerRef.current);
      }
      unsubTel();
      unsubLog();
      if (logFlushTimer !== null) {
        window.clearTimeout(logFlushTimer);
      }
      unsubLost();
      driver.disconnect();
    };
  }, [showConnectionBanner]);

  useEffect(() => {
    if (settings.tsipScan) driverRef.current?.setTsipScanConfig(settings.tsipScan);
    if (settings.tsipMeasure) driverRef.current?.setTsipMeasureConfig(settings.tsipMeasure);
  }, [settings.tsipScan, settings.tsipMeasure]);

  const wakeLockRef = useRef<{release?: () => Promise<void>} | null>(null);
  const wasWebFullscreenRef = useRef<boolean>(false);

  const isObservingActive =
    telemetry.isMeasuring ||
    telemetry.isSearching ||
    isStakeTrkContinuous ||
    activeObsCount > 0 ||
    fieldbookObsBusy ||
    setupObsBusy;

  const isObservingActiveRef = useRef(isObservingActive);
  isObservingActiveRef.current = isObservingActive;

  const activeObsLabel = isStakeTrkContinuous
    ? '連続測距（杭打ち誘導）'
    : telemetry.isSearching
    ? 'プリズムサーチ'
    : setupObsBusy
    ? '器械設置の後視観測'
    : fieldbookObsBusy
    ? '対回・電子野帳観測'
    : '測距・観測';
  const activeObsLabelRef = useRef(activeObsLabel);
  activeObsLabelRef.current = activeObsLabel;

  const abortActiveObservation = useCallback(() => {
    obsAbortEpochRef.current += 1;
    setObsAbortSeq((s) => s + 1);
    setIsStakeTrkContinuous(false);
    setFieldbookObsBusy(false);
    setSetupObsBusy(false);
    searchCancelledRef.current = true;
    const driver = driverRef.current;
    if (driver) {
      void driver.stopTrkContinuous();
      driver.cancelSearch();
      driver.cancelMeasure(true);
    }
  }, []);

  const executeWithObsGuard = useCallback(
    (
      targetLabel: string,
      action: () => void,
      options?: {forceConfirm?: boolean; isReturnHome?: boolean}
    ) => {
      const observing = isObservingActiveRef.current;
      if (!observing && !options?.forceConfirm) {
        action();
        return;
      }
      if (observing) {
        playErrorBeep(settingsRef.current.sound);
      }
      setPendingNavConfirm({
        targetLabel,
        obsLabel: activeObsLabelRef.current,
        isObserving: observing,
        isReturnHome: options?.isReturnHome,
        onConfirm: action,
      });
    },
    []
  );

  const navigateToTab = useCallback(
    (tab: AppTab, preAction?: () => void) => {
      const fromTab = activeTabRef.current;
      const isReturnHome = tab === 'home' && fromTab !== 'home';
      const shouldConfirmReturnHome = isReturnHome && OBSERVATION_TABS.has(fromTab);
      executeWithObsGuard(
        isReturnHome ? 'メイン画面' : (TAB_TITLES[tab] ?? '他の画面'),
        () => {
          const curFromTab = activeTabRef.current;
          if (tab === 'settings') {
            if (curFromTab !== 'settings' && curFromTab !== 'home') {
              setSettingsReturnTab(curFromTab);
            } else if (curFromTab === 'home') {
              setSettingsReturnTab(null);
            }
          } else if (tab === 'home') {
            setSettingsReturnTab(null);
            setMapReturnTab(null);
            setMapReturnPointVisibility(false);
          } else if (tab !== 'map') {
            setMapReturnPointVisibility(false);
          }
          preAction?.();
          setActiveTab(tab);
        },
        shouldConfirmReturnHome ? {forceConfirm: true, isReturnHome: true} : undefined
      );
    },
    [executeWithObsGuard]
  );

  const handleOpenSettingsSection = useCallback(
    (section: SettingsSection) => {
      navigateToTab('settings', () => {
        setSettingsRequest((prev) => ({section, seq: (prev?.seq ?? 0) + 1}));
      });
    },
    [navigateToTab]
  );

  const handleReturnFromSettings = useCallback(() => {
    const target = settingsReturnTab;
    playUiBeep(settings.sound);
    setSettingsReturnTab(null);
    if (!target || target === 'settings') {
      navigateToTab('home');
      return;
    }
    if (tabHistoryRef.current[tabHistoryRef.current.length - 1] === target) {
      tabHistoryRef.current.pop();
    }
    isPoppingBackRef.current = true;
    setActiveTab(target);
  }, [navigateToTab, settings.sound, settingsReturnTab]);

  useEffect(() => {
    TrimbleS5Driver.getAndroidBridge()?.setObservingActive?.(isObservingActive);
  }, [isObservingActive]);

  // Sync Screen Pinning state and lifecycle notifications (Android native + Web/PWA guard)
  useEffect(() => {
    const win = window as unknown as {
      __onAndroidScreenPinChanged?: (pinned: boolean) => void;
      __onAndroidScreenPinAttemptResult?: (pinned: boolean) => void;
      __onAndroidScreenPinBackBlocked?: () => void;
      __onAndroidBackPressedDuringObservation?: () => void;
      __onAndroidHardwareBack?: () => void;
    };

    if (TrimbleS5Driver.isAndroidNative()) {
      win.__onAndroidScreenPinChanged = (pinned: boolean) => {
        setIsScreenPinned(pinned);
        if (pinned) {
          setPinSettingsHintOpen(false);
        }
      };
      win.__onAndroidScreenPinAttemptResult = (pinned: boolean) => {
        const effectivePinned =
          pinned || (TrimbleS5Driver.getAndroidBridge()?.isScreenPinned?.() ?? false);
        setIsScreenPinned(effectivePinned);
        if (effectivePinned) {
          setPinSettingsHintOpen(false);
          showConnectionBanner(
            'success',
            '画面固定 ON',
            'ホーム・履歴キー誤操作をブロック中（解除はホームボタン長押し、または端末同時長押し）'
          );
        } else {
          setPinSettingsHintOpen(true);
        }
      };
      win.__onAndroidScreenPinBackBlocked = () => {
        showConnectionBanner(
          'info',
          '画面固定中',
          '戻るボタンでの終了をブロックしました（解除はホームボタン長押し）'
        );
      };
      win.__onAndroidBackPressedDuringObservation = () => {
        executeWithObsGuard(
          'メイン画面',
          () => {
            setActiveTab('home');
          },
          {forceConfirm: true, isReturnHome: true}
        );
      };
      setIsScreenPinned(TrimbleS5Driver.getAndroidBridge()?.isScreenPinned?.() ?? false);
      return () => {
        delete win.__onAndroidScreenPinChanged;
        delete win.__onAndroidScreenPinAttemptResult;
        delete win.__onAndroidScreenPinBackBlocked;
        delete win.__onAndroidBackPressedDuringObservation;
      };
    }

    const handleFullscreenChange = () => {
      const isFs = !!document.fullscreenElement;
      if (wasWebFullscreenRef.current && !isFs) {
        setIsScreenPinned(false);
        wakeLockRef.current?.release?.().catch(() => {});
        wakeLockRef.current = null;
      }
      wasWebFullscreenRef.current = isFs;
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, [executeWithObsGuard, showConnectionBanner]);

  // Android hardware Back (◁): step back one screen toward main/home screen instead of minimizing
  const androidBackHandlerRef = useRef<() => void>(() => {});
  androidBackHandlerRef.current = () => {
    const ev = new CustomEvent('s5-android-back', {cancelable: true});
    window.dispatchEvent(ev);
    if (ev.defaultPrevented) {
      return;
    }

    if (showSplash) {
      setShowSplash(false);
      return;
    }
    if (storageSetupOpen) {
      saveWorkspaceMeta({storagePromptDone: true});
      setStorageSetupOpen(false);
      return;
    }
    if (pendingNavConfirm) {
      setPendingNavConfirm(null);
      return;
    }
    if (showLevelModal) {
      setShowLevelModal(false);
      return;
    }
    if (showTargetModal) {
      setShowTargetModal(false);
      return;
    }
    if (androidBtModalOpen) {
      if (androidBtConnectingAddr) {
        driverRef.current?.cancelPendingAndroidConnect();
        setAndroidBtConnectingAddr(null);
        setConnectionState('disconnected');
      }
      setAndroidBtModalOpen(false);
      return;
    }
    if (pointVisibilityOpen) {
      setPointVisibilityOpen(false);
      return;
    }
    if (stationConfirmOpen) {
      setStationConfirmOpen(false);
      return;
    }
    if (pinSettingsHintOpen) {
      setPinSettingsHintOpen(false);
      return;
    }

    if (activeTab === 'cross_section' && crossSectionScreen === 'work') {
      setCrossSectionScreen('hub');
      return;
    }

    if (activeTab !== 'home') {
      if (activeTab === 'map' && mapReturnPointVisibility) {
        handleReturnFromMap();
        return;
      }
      let targetTab: AppTab = 'home';
      if (activeTab === 'settings' && settingsReturnTab && settingsReturnTab !== 'settings') {
        targetTab = settingsReturnTab;
        if (tabHistoryRef.current[tabHistoryRef.current.length - 1] === targetTab) {
          tabHistoryRef.current.pop();
        }
        setSettingsReturnTab(null);
      } else {
        const popped = tabHistoryRef.current.pop();
        if (popped && popped !== activeTab) {
          targetTab = popped;
        } else if (activeTab === 'setup' && setupReturnTab && setupReturnTab !== 'setup') {
          targetTab = setupReturnTab;
        } else if (activeTab === 'camera' && cameraReturnTab && cameraReturnTab !== 'camera') {
          targetTab = cameraReturnTab;
        }
      }
      const isReturnHome = targetTab === 'home';
      const shouldConfirmReturnHome = isReturnHome && OBSERVATION_TABS.has(activeTab);
      executeWithObsGuard(
        isReturnHome ? 'メイン画面' : (TAB_TITLES[targetTab] ?? 'ホーム画面'),
        () => {
          isPoppingBackRef.current = true;
          setActiveTab(targetTab);
        },
        shouldConfirmReturnHome ? {forceConfirm: true, isReturnHome: true} : undefined
      );
      return;
    }

    const pinned =
      isScreenPinned || (TrimbleS5Driver.getAndroidBridge()?.isScreenPinned?.() ?? false);
    if (pinned) {
      showConnectionBanner(
        'info',
        '画面固定中',
        '戻るボタンでの終了をブロックしました（解除はホームボタン長押し）'
      );
      return;
    }

    const now = Date.now();
    if (now - lastHomeBackAtRef.current < 2000) {
      TrimbleS5Driver.getAndroidBridge()?.moveTaskToBackApp?.();
    } else {
      lastHomeBackAtRef.current = now;
      showConnectionBanner(
        'info',
        'メイン画面です',
        'アプリを終了するには、もう一度「戻る (◁)」を押してください'
      );
    }
  };

  useEffect(() => {
    if (!TrimbleS5Driver.isAndroidNative()) return;
    const win = window as unknown as {
      __onAndroidHardwareBack?: () => void;
    };
    win.__onAndroidHardwareBack = () => {
      androidBackHandlerRef.current();
    };
    return () => {
      delete win.__onAndroidHardwareBack;
    };
  }, []);

  // Guard accidental browser Back / Tab close while screen pinning or observation is active
  useEffect(() => {
    if (!isScreenPinned && !isObservingActive) return;
    if (!TrimbleS5Driver.isAndroidNative()) {
      try {
        window.history.pushState(
          {s5Guard: isScreenPinned ? 'pinned' : 'observing'},
          ''
        );
      } catch {
        // ignore
      }
    }
    const handlePopState = () => {
      if (!TrimbleS5Driver.isAndroidNative()) {
        try {
          window.history.pushState(
            {s5Guard: isScreenPinned ? 'pinned' : 'observing'},
            ''
          );
        } catch {
          // ignore
        }
        if (isScreenPinned) {
          showConnectionBanner(
            'info',
            '画面固定中',
            '誤操作防止のため戻る操作をブロックしました（解除はホームボタン長押し）'
          );
        } else if (isObservingActiveRef.current) {
          executeWithObsGuard(
            'メイン画面',
            () => {
              setActiveTab('home');
            },
            {forceConfirm: true, isReturnHome: true}
          );
        }
      }
    };
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [executeWithObsGuard, isObservingActive, isScreenPinned, showConnectionBanner]);

  const handleToggleScreenPinning = useCallback(async () => {
    playUiBeep(settingsRef.current.sound);
    const bridge = TrimbleS5Driver.getAndroidBridge();
    if (bridge) {
      const currentlyPinned = bridge.isScreenPinned?.() ?? isScreenPinned;
      if (currentlyPinned) {
        bridge.stopScreenPinning?.();
        setIsScreenPinned(false);
        setPinSettingsHintOpen(false);
        showConnectionBanner('info', '画面固定を解除しました');
      } else {
        setPinSettingsHintOpen(false);
        bridge.startScreenPinning?.(pinImmersive);
      }
      return;
    }

    // Web / PWA fallback: Fullscreen + WakeLock + Back/Close guard
    if (isScreenPinned) {
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          // ignore
        }
      }
      wasWebFullscreenRef.current = false;
      wakeLockRef.current?.release?.().catch(() => {});
      wakeLockRef.current = null;
      setIsScreenPinned(false);
      showConnectionBanner('info', '画面固定を解除しました');
    } else {
      let enteredFullscreen = false;
      try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
          enteredFullscreen = !!document.fullscreenElement;
          wasWebFullscreenRef.current = enteredFullscreen;
        }
      } catch {
        enteredFullscreen = false;
      }
      try {
        const nav = navigator as unknown as {
          wakeLock?: {request: (type: 'screen') => Promise<{release?: () => Promise<void>}>};
        };
        if (nav.wakeLock?.request) {
          wakeLockRef.current = await nav.wakeLock.request('screen');
        }
      } catch {
        // ignore wakeLock errors
      }
      setIsScreenPinned(true);
      showConnectionBanner(
        'success',
        enteredFullscreen ? '全画面・誤操作ガード ON' : '誤操作ガード ON',
        enteredFullscreen
          ? '全画面表示・画面消灯防止・誤操作ガードが有効です（OSのホーム固定はAndroidアプリ版で対応）'
          : '画面消灯防止・戻る/タブ閉じ防止が有効です（OSのホーム固定はAndroidアプリ版で対応）'
      );
    }
  }, [isScreenPinned, pinImmersive, showConnectionBanner]);

  const handleTogglePinImmersive = useCallback(
    (enabled: boolean) => {
      setPinImmersive(enabled);
      try {
        localStorage.setItem(PIN_IMMERSIVE_STORAGE_KEY, enabled ? 'true' : 'false');
      } catch {
        // ignore
      }
      if (isScreenPinned) {
        TrimbleS5Driver.getAndroidBridge()?.setImmersiveMode?.(enabled);
      }
    },
    [isScreenPinned]
  );

  const handleOpenScreenPinSettings = useCallback(() => {
    playUiBeep(settingsRef.current.sound);
    TrimbleS5Driver.getAndroidBridge()?.openScreenPinningSettings?.();
  }, []);

  const handleOpenFtConnect = useCallback(() => {
    playUiBeep(settingsRef.current.sound);
    executeWithObsGuard('FTConnect（気泡管）', () => {
      const bridge = TrimbleS5Driver.getAndroidBridge();
      if (bridge) {
        const ok = bridge.openFtConnectApp?.() ?? false;
        if (!ok) {
          showConnectionBanner(
            'error',
            'FTConnectを開けませんでした',
            '端末にFTConnectがインストールされているか確認してください'
          );
        }
        return;
      }
      showConnectionBanner(
        'info',
        'FTConnectを開く (Android版専用)',
        'Androidアプリ版からタップすると端末のFTConnectを直接起動できます'
      );
    });
  }, [executeWithObsGuard, showConnectionBanner]);

  // Periodic ranging beep while EDM measurement is active
  // (In Stakeout TRK continuous mode, StakeoutPanel drives distance-proportional cadence instead)
  useEffect(() => {
    if (!telemetry.isMeasuring) return;
    if (activeTab === 'stakeout' && isStakeTrkContinuous) return;
    if ((settings.sound.measuringTone ?? 'beep') === 'none') return;
    playMeasuringBeep(settings.sound);
    const id = window.setInterval(() => {
      playMeasuringBeep(settingsRef.current.sound);
    }, 320);
    return () => window.clearInterval(id);
  }, [telemetry.isMeasuring, activeTab, isStakeTrkContinuous, settings.sound]);

  useEffect(() => {
    driverRef.current?.updateContext(
      job.station,
      selectedPrism.constantMm,
      ht,
      job.scaleFactor
    );
  }, [job.station, selectedPrism.constantMm, ht, job.scaleFactor]);

  // Keep stakeout target synced when switching jobs or modifying/importing/hiding points
  useEffect(() => {
    const pool = visiblePoints.length > 0 ? visiblePoints : job.points;
    if (stakeoutTargetId && pool.some((p) => p.id === stakeoutTargetId)) return;
    const fallback =
      pool.find((p) => p.type === 'stakeout') ?? pool[0] ?? null;
    setStakeoutTargetId(fallback?.id ?? null);
  }, [job.id, job.points, visiblePoints, stakeoutTargetId]);

  const updateActiveJob = useCallback(
    (updater: (prev: SurveyJob) => SurveyJob) => {
      setJobs((prevList) =>
        prevList.map((j) => (j.id === activeJobId ? updater(j) : j))
      );
    },
    [activeJobId]
  );

  const handleApplyImportedData = useCallback(
    (payload: {
      points: SurveyPoint[];
      lines: SurveyLine[];
      observations?: RawObservation[];
      memos?: CadMemo[];
      replaceExisting: boolean;
      source?: string;
      sourceFile?: File;
    }) => {
      const {
        points: importedPts,
        lines: importedLines,
        observations: importedObs,
        memos: importedMemos,
        replaceExisting,
        source,
        sourceFile,
      } = payload;
      const batchId = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const taggedPts = importedPts.map((p) => ({...p, importBatchId: batchId}));
      const taggedLines = importedLines.map((ln) => ({...ln, importBatchId: batchId}));
      const taggedObs =
        importedObs && importedObs.length > 0
          ? importedObs.map((o) => ({...o, importBatchId: batchId}))
          : undefined;
      const taggedMemos =
        importedMemos && importedMemos.length > 0
          ? importedMemos.map((m) => ({...m, importBatchId: batchId}))
          : undefined;
      const fmtUpper = (source || 'data').toUpperCase();
      const batch: ImportBatch = {
        id: batchId,
        fileName: sourceFile?.name || `${fmtUpper}取込`,
        format: fmtUpper,
        importedAt: new Date().toISOString(),
        pointCount: taggedPts.length,
        lineCount: taggedLines.length,
        observationCount: taggedObs?.length ?? 0,
        memoCount: taggedMemos?.length ?? 0,
        replaceExisting,
      };

      updateActiveJob((prev) => ({
        ...prev,
        points: replaceExisting ? taggedPts : [...prev.points, ...taggedPts],
        lines: replaceExisting ? taggedLines : [...prev.lines, ...taggedLines],
        hiddenPointIds: replaceExisting ? [] : (prev.hiddenPointIds ?? []),
        stakeoutHiddenPointIds: replaceExisting
          ? []
          : (prev.stakeoutHiddenPointIds ?? []),
        observations: taggedObs
          ? replaceExisting
            ? taggedObs
            : [...prev.observations, ...taggedObs]
          : replaceExisting
          ? []
          : prev.observations,
        memos: taggedMemos
          ? replaceExisting
            ? taggedMemos
            : [...(prev.memos ?? []), ...taggedMemos]
          : replaceExisting
          ? []
          : (prev.memos ?? []),
        importBatches: replaceExisting ? [batch] : [batch, ...(prev.importBatches ?? [])],
        hiddenImportBatchIds: replaceExisting ? [] : (prev.hiddenImportBatchIds ?? []),
      }));
    },
    [updateActiveJob]
  );

  const handleToggleHideDxfLines = useCallback(() => {
    updateActiveJob((prev) => ({
      ...prev,
      hideDxfLines: !prev.hideDxfLines,
    }));
    playUiBeep(settings.sound);
  }, [settings.sound, updateActiveJob]);

  const handleToggleImportBatchVisibility = useCallback(
    (batchId: string) => {
      updateActiveJob((prev) => {
        const cur = prev.hiddenImportBatchIds ?? [];
        const next = cur.includes(batchId)
          ? cur.filter((id) => id !== batchId)
          : [...cur, batchId];
        return {...prev, hiddenImportBatchIds: next};
      });
      playUiBeep(settings.sound);
    },
    [settings.sound, updateActiveJob]
  );

  const handleDeleteImportBatch = useCallback(
    (batchId: string) => {
      updateActiveJob((prev) => {
        const deletedPtIds = new Set(
          prev.points.filter((p) => p.importBatchId === batchId).map((p) => p.id)
        );
        const remainingPts = prev.points.filter((p) => p.importBatchId !== batchId);
        const remainingLines = prev.lines.filter((ln) => ln.importBatchId !== batchId);
        const remainingObs = prev.observations.filter((o) => o.importBatchId !== batchId);
        const remainingMemos = (prev.memos ?? []).filter((m) => m.importBatchId !== batchId);
        if (stakeoutTargetId && deletedPtIds.has(stakeoutTargetId)) {
          setStakeoutTargetId(remainingPts[0]?.id ?? null);
        }
        return {
          ...prev,
          points: remainingPts,
          lines: remainingLines,
          observations: remainingObs,
          memos: remainingMemos,
          hiddenPointIds: (prev.hiddenPointIds ?? []).filter((id) => !deletedPtIds.has(id)),
          stakeoutHiddenPointIds: (prev.stakeoutHiddenPointIds ?? []).filter(
            (id) => !deletedPtIds.has(id)
          ),
          importBatches: (prev.importBatches ?? []).filter((b) => b.id !== batchId),
          hiddenImportBatchIds: (prev.hiddenImportBatchIds ?? []).filter((id) => id !== batchId),
        };
      });
      playUiBeep(settings.sound);
    },
    [settings.sound, stakeoutTargetId, updateActiveJob]
  );

  const handleUpdateHiddenPointIds = useCallback(
    (nextHiddenIds: string[], nextShowHashPoints?: boolean) => {
      const validIds = new Set(job.points.map((p) => p.id));
      const cleaned = Array.from(new Set(nextHiddenIds.filter((id) => validIds.has(id))));
      updateActiveJob((prev) => ({
        ...prev,
        hiddenPointIds: cleaned,
        ...(nextShowHashPoints !== undefined ? {showHashPoints: nextShowHashPoints} : {}),
      }));
      playUiBeep(settings.sound);
    },
    [job.points, settings.sound, updateActiveJob]
  );

  const handleHideSinglePoint = useCallback(
    (pointId: string) => {
      const targetPt = job.points.find((p) => p.id === pointId);
      if (!targetPt) return;
      updateActiveJob((prev) => ({
        ...prev,
        hiddenPointIds: Array.from(new Set([...(prev.hiddenPointIds ?? []), pointId])),
      }));
      playUiBeep(settings.sound);
      showTopNotice(`「${targetPt.name}」を非表示にしました（一覧でグレー表示・平面非表示）`, 'ok', 2200);
    },
    [job.points, settings.sound, showTopNotice, updateActiveJob]
  );

  const handleUnhideSinglePoint = useCallback(
    (pointId: string) => {
      const targetPt = job.points.find((p) => p.id === pointId);
      if (!targetPt) return;
      updateActiveJob((prev) => ({
        ...prev,
        hiddenPointIds: (prev.hiddenPointIds ?? []).filter((hid) => hid !== pointId),
      }));
      playUiBeep(settings.sound);
      showTopNotice(`「${targetPt.name}」を再表示しました`, 'ok', 1800);
    },
    [job.points, settings.sound, showTopNotice, updateActiveJob]
  );

  const handleHideStakeoutPoint = useCallback(
    (pointId: string) => {
      const targetPt = job.points.find((p) => p.id === pointId);
      if (!targetPt) return;
      updateActiveJob((prev) => ({
        ...prev,
        stakeoutHiddenPointIds: Array.from(
          new Set([...(prev.stakeoutHiddenPointIds ?? []), pointId])
        ),
      }));
      playUiBeep(settings.sound);
      showTopNotice(
        `「${targetPt.name}」を測設で非表示にしました（測設の一覧でグレー表示・測設の平面で非表示）`,
        'ok',
        2200
      );
    },
    [job.points, settings.sound, showTopNotice, updateActiveJob]
  );

  const handleUnhideStakeoutPoint = useCallback(
    (pointId: string) => {
      const targetPt = job.points.find((p) => p.id === pointId);
      if (!targetPt) return;
      updateActiveJob((prev) => ({
        ...prev,
        stakeoutHiddenPointIds: (prev.stakeoutHiddenPointIds ?? []).filter(
          (hid) => hid !== pointId
        ),
      }));
      playUiBeep(settings.sound);
      showTopNotice(`「${targetPt.name}」を測設で再表示しました`, 'ok', 1800);
    },
    [job.points, settings.sound, showTopNotice, updateActiveJob]
  );

  const handleOpenMapForVisiblePoints = useCallback(
    (pointId?: string, opts?: {fromPointVisibility?: boolean}) => {
      if (opts?.fromPointVisibility) {
        if (activeTab !== 'map') {
          setMapReturnTab(activeTab);
        }
        setMapReturnPointVisibility(true);
      } else {
        setMapReturnPointVisibility(false);
        if (activeTab === 'browse' || activeTab === 'jobs' || activeTab === 'settings') {
          setMapReturnTab(activeTab);
        }
      }
      setMapFocusRequest((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        mode: pointId ? 'point' : 'fit_visible',
        pointId,
      }));
      setActiveTab('map');
    },
    [activeTab]
  );

  const handleReturnFromMap = useCallback(() => {
    const target = mapReturnTab;
    const reopenVisibility = mapReturnPointVisibility;
    playUiBeep(settings.sound);
    setMapReturnPointVisibility(false);
    setMapReturnTab(null);
    if (reopenVisibility) {
      if (target && target !== 'map') {
        if (tabHistoryRef.current[tabHistoryRef.current.length - 1] === target) {
          tabHistoryRef.current.pop();
        }
        isPoppingBackRef.current = true;
        setActiveTab(target);
      }
      setPointVisibilityOpen(true);
      return;
    }
    if (!target) {
      navigateToTab('home');
      return;
    }
    if (tabHistoryRef.current[tabHistoryRef.current.length - 1] === target) {
      tabHistoryRef.current.pop();
    }
    isPoppingBackRef.current = true;
    setActiveTab(target);
  }, [mapReturnPointVisibility, mapReturnTab, navigateToTab, settings.sound]);

  const applyStationToJob = useCallback((prev: SurveyJob, setup: StationSetup): SurveyJob => {
    const nowTime = new Date().toLocaleTimeString('ja-JP', {hour12: false});
    const sid =
      setup.sessionId ||
      (setup.isOriented ? `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` : undefined);
    const stamped: StationSetup = {
      ...setup,
      sessionId: sid,
      setupAt: setup.setupAt || (setup.isOriented ? nowTime : undefined),
      setupConfirmed: setup.isOriented ? true : false,
    };
    const prevHist = prev.stationHistory ?? [];
    let nextHist = prevHist;
    if (stamped.isOriented && sid) {
      const idx = prevHist.findIndex((h) => h.sessionId === sid);
      nextHist =
        idx >= 0
          ? prevHist.map((h, i) => (i === idx ? stamped : h))
          : [stamped, ...prevHist];
    }
    return {
      ...prev,
      station: stamped,
      stationHistory: nextHist,
    };
  }, []);

  const verifyBacksightEnabled = settings.verifyBacksightAfterSetup ?? true;
  const activeVerifyBacksight = useMemo(() => {
    if (!verifyBacksightEnabled || !pendingVerifyBacksight) return null;
    if (pendingVerifyBacksight.jobId !== job.id || !job.station.isOriented) return null;
    if (
      pendingVerifyBacksight.stationSessionId &&
      job.station.sessionId &&
      pendingVerifyBacksight.stationSessionId !== job.station.sessionId
    ) {
      return null;
    }
    return pendingVerifyBacksight;
  }, [
    verifyBacksightEnabled,
    pendingVerifyBacksight,
    job.id,
    job.station.isOriented,
    job.station.sessionId,
  ]);

  useEffect(() => {
    const isRadialCrossObserve =
      activeTab === 'cross_section' &&
      crossSectionScreen === 'work' &&
      crossSectionMode === 'radial_cross';
    if (
      (activeTab !== 'observe' && !isRadialCrossObserve) ||
      !activeVerifyBacksight ||
      activeVerifyBacksight.appliedObserve
    ) {
      return;
    }
    const verifyName = formatKnownPointNameWithHash(activeVerifyBacksight.backsightName);
    if (verifyName) {
      setNextPointName(verifyName);
    }
    setPendingVerifyBacksight((prev) =>
      prev && prev.stationSessionId === activeVerifyBacksight.stationSessionId
        ? {...prev, appliedObserve: true}
        : prev
    );
  }, [activeTab, crossSectionScreen, crossSectionMode, activeVerifyBacksight]);

  const handleStationSetupApplied = useCallback(
    (setup: StationSetup, feedbackMode: 'origin' | 'simple' = 'origin') => {
      const hadPriorState = Boolean(
        job.station.isOriented ||
          (job.stationHistory?.length ?? 0) > 0 ||
          prevStationName ||
          crossSectionSamples.length > 0 ||
          (job.crossSections?.length ?? 0) > 0
      );
      const hasOverlapCandidates =
        crossSectionSamples.length > 0 ||
        (job.crossSections?.length ?? 0) > 0 ||
        job.points.length > 0;

      if (job.station.stationName && job.station.stationName !== setup.stationName) {
        setPrevStationName(job.station.stationName);
      }
      const sid =
        setup.sessionId ||
        (setup.isOriented ? `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` : undefined);
      const stampedSetup: StationSetup = {
        ...setup,
        sessionId: sid,
      };
      updateActiveJob((prev) => applyStationToJob(prev, stampedSetup));

      if (
        feedbackMode === 'origin' &&
        stampedSetup.isOriented &&
        stampedSetup.setupConfirmed !== false &&
        hadPriorState &&
        hasOverlapCandidates
      ) {
        setPendingCrossSectionOverlap({
          stationSessionId: sid,
          stationName: stampedSetup.stationName,
        });
      } else if (feedbackMode === 'simple') {
        setPendingCrossSectionOverlap(null);
      }

      if (
        feedbackMode === 'origin' &&
        stampedSetup.isOriented &&
        stampedSetup.setupConfirmed !== false &&
        stampedSetup.backsightName &&
        !stampedSetup.backsightName.startsWith('任意角(')
      ) {
        const fallbackDefault = settingsRef.current.defaultObsPointName?.trim() || 'P101';
        const curName = nextPointName.trim();
        const preVerifyPointName =
          curName && !curName.endsWith('#') ? curName : fallbackDefault;
        setPendingVerifyBacksight({
          jobId: job.id,
          stationSessionId: sid,
          backsightName: stampedSetup.backsightName,
          backsightX: stampedSetup.backsightX,
          backsightY: stampedSetup.backsightY,
          backsightZ: stampedSetup.backsightZ,
          preVerifyPointName,
          appliedObserve: false,
        });
      } else if (feedbackMode === 'origin') {
        setPendingVerifyBacksight(null);
      }
      if (feedbackMode === 'origin') {
        triggerOriginTieFeedback(
          settings.sound,
          stampedSetup.isOriented
            ? `${stampedSetup.stationName}、器械設置を確定しました`
            : '器械点情報を保存しました'
        );
      } else {
        playOriginBeep(settings.sound);
      }
    },
    [
      applyStationToJob,
      crossSectionSamples.length,
      job.crossSections,
      job.id,
      job.points.length,
      job.station.isOriented,
      job.station.stationName,
      job.stationHistory,
      nextPointName,
      prevStationName,
      settings.sound,
      updateActiveJob,
    ]
  );

  const handleCompleteVerifyBacksight = useCallback(() => {
    setPendingVerifyBacksight(null);
  }, []);

  const handleSkipVerifyBacksight = useCallback(() => {
    if (pendingVerifyBacksight) {
      const verifyName = formatKnownPointNameWithHash(pendingVerifyBacksight.backsightName);
      if (nextPointName.trim() === verifyName) {
        const restoreBase =
          pendingVerifyBacksight.preVerifyPointName ||
          settings.defaultObsPointName?.trim() ||
          'P101';
        const restored =
          (settings.avoidDuplicatePointName ?? true)
            ? resolveUniquePointName(restoreBase, job.points, 1).name
            : restoreBase;
        setNextPointName(restored);
      }
    }
    setPendingVerifyBacksight(null);
    playUiBeep(settings.sound);
  }, [
    pendingVerifyBacksight,
    nextPointName,
    settings.defaultObsPointName,
    settings.avoidDuplicatePointName,
    settings.sound,
    job.points,
  ]);

  // Connection handlers
  const handleConnectSimulator = async () => {
    if (TrimbleS5Driver.isAndroidNative()) {
      await handleConnectWebBle();
      return;
    }
    setConnectionError(null);
    setConnectionState('connecting');
    await driverRef.current!.connectSimulator();
    setConnectionMode('simulator');
    setConnectionState('connected');
    triggerConnectionFeedback(settings.sound, 'connected', 'デモモードに接続しました');
  };

  const handleConnectWebBle = async () => {
    setConnectionError(null);
    if (TrimbleS5Driver.isAndroidNative()) {
      setAndroidBtError(null);
      setAndroidBtModalOpen(true);
      return;
    }
    setConnectionState('connecting');
    try {
      await driverRef.current!.connectWebBluetooth();
      driverRef.current!.setAtmosphere(
        settingsRef.current.tempC ?? 20.0,
        settingsRef.current.pressureHpa ?? 1013.2
      );
      setConnectionMode('web_ble');
      setConnectionState('connected');
      triggerConnectionFeedback(settings.sound, 'connected', 'ブルートゥースで接続しました');
      showConnectionBanner('success', 'Bluetooth 接続成功', 'Trimble S5 と通信を開始しました');
    } catch (err) {
      const msg = (err as Error).message;
      setConnectionError(msg);
      setConnectionState('error');
      triggerConnectionFeedback(settings.sound, 'error', 'ブルートゥース接続に失敗しました');
      showConnectionBanner('error', 'Bluetooth 接続失敗', msg);
    }
  };

  const handleSelectAndroidBtDevice = async (
    device: AndroidBluetoothDevice,
    options?: AndroidBtConnectOptions
  ) => {
    setAndroidBtError(null);
    setConnectionError(null);
    setAndroidBtConnectingAddr(device.address);
    setConnectionState('connecting');
    try {
      if (options?.viaFtConnect) {
        await driverRef.current!.connectAndroidFtConnect(device.address, options.deviceType ?? 2);
        setConnectionMode('android_ftconnect');
      } else {
        await driverRef.current!.connectAndroidBluetooth(device.address);
        setConnectionMode('android_bt');
      }
      driverRef.current!.setAtmosphere(
        settingsRef.current.tempC ?? 20.0,
        settingsRef.current.pressureHpa ?? 1013.2
      );
      setConnectionState('connected');
      setAndroidBtConnectingAddr(null);
      setAndroidBtModalOpen(false);
      const viaLabel = options?.viaFtConnect ? 'FTConnect経由' : '直接SLIP';
      const deviceLabel = device.name ? `${device.name} (${viaLabel})` : `Bluetooth (${viaLabel})`;
      showConnectionBanner('success', 'Bluetooth 接続成功', `${deviceLabel} で接続しました`);
      triggerConnectionFeedback(
        settings.sound,
        'connected',
        `${device.name ? `${device.name} に` : 'ブルートゥースで'}${
          options?.viaFtConnect ? ' (FTConnect経由)' : ''
        }接続しました`
      );
    } catch (err) {
      const msg = (err as Error).message;
      setAndroidBtError(msg);
      setConnectionError(msg);
      setConnectionState('error');
      setAndroidBtConnectingAddr(null);
      showConnectionBanner('error', 'Bluetooth 接続失敗', msg);
      triggerConnectionFeedback(settings.sound, 'error', 'ブルートゥース接続に失敗しました');
    }
  };

  const handleChangeHt = useCallback((nextHt: number, nextUnset = false) => {
    setHt(nextUnset ? 0 : Math.max(0, nextHt));
    setHtUnset(nextUnset);
  }, []);

  const lastPrismStateRef = useRef<{
    prism: PrismPreset;
    ht: number;
    htUnset: boolean;
  }>({
    prism: activeTargetPresets[0],
    ht: 0,
    htUnset: true,
  });

  const latestSelectionRef = useRef<{
    selectedPrism: PrismPreset;
    ht: number;
    htUnset: boolean;
  }>({selectedPrism, ht, htUnset});
  latestSelectionRef.current = {selectedPrism, ht, htUnset};

  const prevHwTargetRef = useRef<{
    edmMode: EdmMode;
    targetKind?: S5Telemetry['targetKind'];
  }>({
    edmMode: telemetry.edmMode,
    targetKind: telemetry.targetKind,
  });

  // Sync UI target/prism state ONLY when hardware telemetry actually changes (prevents overwriting optimistic UI selection mid-command)
  useEffect(() => {
    const prevHw = prevHwTargetRef.current;
    const hwChanged =
      prevHw.edmMode !== telemetry.edmMode || prevHw.targetKind !== telemetry.targetKind;
    prevHwTargetRef.current = {
      edmMode: telemetry.edmMode,
      targetKind: telemetry.targetKind,
    };
    if (telemetry.isMeasuring) return;
    if (!hwChanged) return;

    const {selectedPrism: curPrism, ht: curHt, htUnset: curHtUnset} = latestSelectionRef.current;
    const hwKind =
      telemetry.edmMode === 'DR'
        ? 'nonprism'
        : telemetry.targetKind ?? (curPrism.kind === 'nonprism' ? 'prism' : curPrism.kind);

    if (hwKind === 'nonprism' && !curPrism.isNonPrism && curPrism.kind !== 'nonprism') {
      lastPrismStateRef.current = {prism: curPrism, ht: curHt, htUnset: curHtUnset};
      const drPreset =
        activeTargetPresets.find((p) => p.isNonPrism || p.kind === 'nonprism') ??
        PRISM_PRESETS.find((p) => p.isNonPrism || p.kind === 'nonprism')!;
      setSelectedPrism(drPreset);
      setHt(0);
      setHtUnset(true);
    } else if (
      hwKind !== 'nonprism' &&
      (curPrism.isNonPrism || curPrism.kind === 'nonprism')
    ) {
      const saved = lastPrismStateRef.current;
      const matched =
        saved && saved.prism.kind === hwKind
          ? saved
          : (() => {
              const found =
                activeTargetPresets.find((p) => p.kind === hwKind) ??
                PRISM_PRESETS.find((p) => p.kind === hwKind) ??
                activeTargetPresets[0];
              return {prism: found, ht: 0, htUnset: true};
            })();
      setSelectedPrism(matched.prism);
      setHt(matched.ht);
      setHtUnset(matched.htUnset);
    } else if (
      telemetry.targetKind &&
      telemetry.targetKind !== 'nonprism' &&
      curPrism.kind !== telemetry.targetKind
    ) {
      const nextPreset =
        activeTargetPresets.find((p) => p.kind === telemetry.targetKind) ??
        PRISM_PRESETS.find((p) => p.kind === telemetry.targetKind);
      if (nextPreset) {
        lastPrismStateRef.current = {
          prism: nextPreset,
          ht: curHt,
          htUnset: curHtUnset,
        };
        setSelectedPrism(nextPreset);
      }
    }
  }, [telemetry.edmMode, telemetry.targetKind, telemetry.isMeasuring, activeTargetPresets]);

  const handleSetEdmMode = useCallback(
    (mode: EdmMode) => {
      void driverRef.current?.setEdmMode(mode);
      if (mode === 'DR') {
        if (!selectedPrism.isNonPrism && selectedPrism.kind !== 'nonprism') {
          lastPrismStateRef.current = {prism: selectedPrism, ht, htUnset};
        }
        const drPreset =
          activeTargetPresets.find((p) => p.isNonPrism || p.kind === 'nonprism') ??
          PRISM_PRESETS.find((p) => p.isNonPrism || p.kind === 'nonprism')!;
        setSelectedPrism(drPreset);
        setHt(0);
        setHtUnset(true);
      } else if (selectedPrism.isNonPrism || selectedPrism.kind === 'nonprism') {
        const fallbackPrism =
          activeTargetPresets.find((p) => !p.isNonPrism && p.kind !== 'nonprism') ??
          PRISM_PRESETS[0];
        const saved = lastPrismStateRef.current;
        const restore =
          saved && !saved.prism.isNonPrism && saved.prism.kind !== 'nonprism'
            ? saved
            : {prism: fallbackPrism, ht: 0, htUnset: true};
        setSelectedPrism(restore.prism);
        setHt(restore.ht);
        setHtUnset(restore.htUnset);
      }
    },
    [activeTargetPresets, ht, htUnset, selectedPrism]
  );

  const handleSelectPrism = (preset: PrismPreset) => {
    const isNonPrismTarget = Boolean(preset.isNonPrism || preset.kind === 'nonprism');
    const currentlyNonPrism = Boolean(selectedPrism.isNonPrism || selectedPrism.kind === 'nonprism');
    const nextHt = isNonPrismTarget
      ? 0
      : currentlyNonPrism
      ? lastPrismStateRef.current.ht
      : ht;
    const nextHtUnset = isNonPrismTarget
      ? true
      : currentlyNonPrism
      ? lastPrismStateRef.current.htUnset
      : htUnset;
    if (!isNonPrismTarget) {
      lastPrismStateRef.current = {
        prism: preset,
        ht: nextHt,
        htUnset: nextHtUnset,
      };
    } else if (!currentlyNonPrism) {
      lastPrismStateRef.current = {
        prism: selectedPrism,
        ht,
        htUnset,
      };
    }
    setSelectedPrism(preset);
    setHt(nextHt);
    setHtUnset(nextHtUnset);
    if (isNonPrismTarget) {
      driverRef.current?.setTargetKind('nonprism');
    } else {
      driverRef.current?.setTargetKind(preset.kind);
    }
  };

  const handleUpdateCustomPrismConst = (
    constantMm: number,
    newHt: number,
    nextKind?: PrismPreset['kind'],
    newHtUnset = false
  ) => {
    const resolvedKind = nextKind ?? selectedPrism.kind;
    driverRef.current?.setTargetKind(resolvedKind);
    const resolvedHt = newHtUnset ? 0 : Math.max(0, newHt);
    setSelectedPrism((prev) => {
      const targetKind = nextKind ?? prev.kind;
      const matchedPreset = activeTargetPresets.find(
        (p) => p.kind === targetKind && p.constantMm === constantMm && p.id === prev.id
      );
      let nextPrism: PrismPreset;
      if (matchedPreset) {
        nextPrism = matchedPreset;
      } else if (prev.kind === targetKind && prev.constantMm === constantMm) {
        nextPrism = prev;
      } else {
        const signStr = constantMm > 0 ? `+${constantMm}` : `${constantMm}`;
        const kindLabel =
          targetKind === 'nonprism'
            ? 'ノンプリ'
            : targetKind === 'sheet'
            ? 'シート'
            : 'プリズム';
        nextPrism = {
          ...prev,
          id: `custom_${targetKind}_${constantMm}`,
          kind: targetKind,
          isNonPrism: targetKind === 'nonprism',
          name: `${kindLabel} (${signStr}mm)`,
          constantMm,
        };
      }
      if (!nextPrism.isNonPrism && nextPrism.kind !== 'nonprism') {
        lastPrismStateRef.current = {
          prism: nextPrism,
          ht: resolvedHt,
          htUnset: newHtUnset,
        };
      }
      return nextPrism;
    });
    setHt(resolvedHt);
    setHtUnset(newHtUnset);
  };

  const handleHSetZero = (targetHaDeg = 0) => {
    const f1Ha =
      telemetry.face === 1 ? telemetry.haRad : normalizeRad(telemetry.haRad - Math.PI);
    const currentAz = normalizeRad(f1Ha + job.station.backsightZeroOffsetRad);
    const newTargetHa = degToRad(targetHaDeg);
    const newZeroOffset = normalizeRad(currentAz - newTargetHa);
    driverRef.current?.shiftHorizontalTo(f1Ha, newTargetHa);
    updateActiveJob((prev) => ({
      ...prev,
      station: {
        ...prev.station,
        backsightZeroOffsetRad: newZeroOffset,
      },
    }));
    triggerOriginTieFeedback(
      settings.sound,
      targetHaDeg === 0 ? '水平角をゼロにセットしました' : `水平角を${targetHaDeg}度にセットしました`
    );
  };

  const handleSetTrackingMode = useCallback(
    (m: TrackingMode) => {
      if (telemetry.edmMode === 'DR' && m !== 'MANUAL') {
        playErrorBeep(settings.sound);
        showConnectionBanner(
          'error',
          'ノンプリ(DR)モード中です',
          '自動追尾を使うには測距モードでプリズム(STD等)へ切り替えてください'
        );
        return;
      }
      driverRef.current?.setTrackingMode(m);
      triggerConnectionFeedback(
        settings.sound,
        'info',
        m === 'MANUAL'
          ? '手動視準に切り替えました'
          : m === 'FINELOCK'
          ? 'ファインロックに切り替えました'
          : '自動追尾に切り替えました'
      );
    },
    [settings.sound, telemetry.edmMode, showConnectionBanner]
  );

  const handleReleaseTracking = useCallback(async (options?: {silent?: boolean}) => {
    if (isStakeTrkContinuousRef.current) {
      setIsStakeTrkContinuous(false);
      setObsAbortSeq((s) => s + 1);
    }
    const ok = await driverRef.current?.releaseAutoTracking();
    if (!options?.silent) {
      if (ok) {
        triggerConnectionFeedback(settings.sound, 'info', '自動追尾を解除しました（手動視準）');
      } else {
        triggerConnectionFeedback(settings.sound, 'error', '自動追尾の解除に失敗しました');
      }
    }
    return Boolean(ok);
  }, [settings.sound, showConnectionBanner]);

  const handlePreviewMeasure = useCallback(
    async (params: {
      pointName: string;
      code: string;
      twoFace: boolean;
      dimension: '2D' | '3D';
      obsMode?: 'HV' | 'HD' | 'SD';
      offsetOut?: number;
      offsetRight?: number;
      offsetZ?: number;
    }) => {
      const driver = driverRef.current!;
      const mode = params.obsMode ?? 'SD';
      const offOut = params.offsetOut ?? 0;
      const offRight = params.offsetRight ?? 0;

      if (mode === 'HV') {
        const curTel = driver.getTelemetry();
        return {
          pointName: params.pointName,
          haRad: curTel.haRad,
          vaRad: curTel.vaRad,
          sd: 0,
          hd: 0,
          meas1: curTel,
        };
      }

      const startEpoch = obsAbortEpochRef.current;
      let keepPausedForConfirm = false;
      setActiveObsCount((c) => c + 1);
      try {
        const meas1 = await driver.measureSingle({holdTrackingRestore: true});
        if (obsAbortEpochRef.current !== startEpoch) {
          return {
            pointName: params.pointName,
            haRad: meas1.haRad,
            vaRad: meas1.vaRad,
            sd: meas1.sd,
            hd: meas1.hd,
            meas1: {...meas1, lastMeasureError: '観測を中止しました'},
          };
        }
        if (meas1.lastMeasureError) {
          if (!meas1.lastMeasureError.includes('中止') && !meas1.lastMeasureError.includes('停止')) {
            playErrorBeep(settings.sound);
          }
          return {
            pointName: params.pointName,
            haRad: meas1.haRad,
            vaRad: meas1.vaRad,
            sd: meas1.sd,
            hd: meas1.hd,
            meas1,
          };
        }
        const coord1 = calcPointFromPolar({
          stationX: job.station.stationX,
          stationY: job.station.stationY,
          stationZ: job.station.stationZ,
          hi: job.station.hiUnset ? 0 : job.station.hi,
          ht: htUnset ? 0 : ht,
          haRad: meas1.haRad,
          vaRad: meas1.vaRad,
          sd: meas1.sd,
          zeroOffsetRad: job.station.backsightZeroOffsetRad,
          scaleFactor: job.scaleFactor,
          prismConstMm: selectedPrism.constantMm,
          ppm: meas1.ppm,
          face: meas1.face,
          offsetOut: offOut,
          offsetRight: offRight,
          curvatureRefraction: settings.curvatureRefraction ?? true,
        });

        let meas2: S5Telemetry | undefined;
        let meanHaRad = meas1.haRad;
        let meanVaRad = meas1.vaRad;
        let meanSd = meas1.sd;
        let finalHd = coord1.hd;
        let twoFaceCheck: RawObservation['twoFaceCheck'] = undefined;

        if (params.twoFace) {
          const flipped = await driver.changeFace();
          if (obsAbortEpochRef.current !== startEpoch) {
            return {
              pointName: params.pointName,
              haRad: meas1.haRad,
              vaRad: meas1.vaRad,
              sd: meas1.sd,
              hd: coord1.hd,
              meas1: {...meas1, lastMeasureError: '観測を中止しました'},
            };
          }
          if (!flipped) {
            playErrorBeep(settings.sound);
            return {
              pointName: params.pointName,
              haRad: meas1.haRad,
              vaRad: meas1.vaRad,
              sd: meas1.sd,
              hd: coord1.hd,
              meas1,
              meas2: {
                ...meas1,
                lastMeasureError: '反対面(F2)への旋回に失敗しました',
              },
            };
          }
          await new Promise((r) => setTimeout(r, 250));
          if (obsAbortEpochRef.current !== startEpoch) {
            return {
              pointName: params.pointName,
              haRad: meas1.haRad,
              vaRad: meas1.vaRad,
              sd: meas1.sd,
              hd: coord1.hd,
              meas1: {...meas1, lastMeasureError: '観測を中止しました'},
            };
          }
          meas2 = await driver.measureSingle({holdTrackingRestore: true});
          if (obsAbortEpochRef.current !== startEpoch) {
            return {
              pointName: params.pointName,
              haRad: meas1.haRad,
              vaRad: meas1.vaRad,
              sd: meas1.sd,
              hd: coord1.hd,
              meas1: {...meas1, lastMeasureError: '観測を中止しました'},
            };
          }
          if (meas2.lastMeasureError) {
            if (!meas2.lastMeasureError.includes('中止')) {
              await driver.changeFace();
            }
            if (!meas2.lastMeasureError.includes('中止') && !meas2.lastMeasureError.includes('停止')) {
              playErrorBeep(settings.sound);
            }
            return {
              pointName: params.pointName,
              haRad: meas1.haRad,
              vaRad: meas1.vaRad,
              sd: meas1.sd,
              hd: coord1.hd,
              meas1,
              meas2,
            };
          }
          const coord2 = calcPointFromPolar({
            stationX: job.station.stationX,
            stationY: job.station.stationY,
            stationZ: job.station.stationZ,
            hi: job.station.hiUnset ? 0 : job.station.hi,
            ht: htUnset ? 0 : ht,
            haRad: meas2.haRad,
            vaRad: meas2.vaRad,
            sd: meas2.sd,
            zeroOffsetRad: job.station.backsightZeroOffsetRad,
            scaleFactor: job.scaleFactor,
            prismConstMm: selectedPrism.constantMm,
            ppm: meas2.ppm,
            face: meas2.face,
            offsetOut: offOut,
            offsetRight: offRight,
            curvatureRefraction: settings.curvatureRefraction ?? true,
          });
          finalHd = (coord1.hd + coord2.hd) / 2;
          meanSd = (meas1.sd + meas2.sd) / 2;

          const effHa1 =
            meas1.face === 2 ? normalizeRad(meas1.haRad - Math.PI) : normalizeRad(meas1.haRad);
          const effHa2 =
            meas2.face === 2 ? normalizeRad(meas2.haRad - Math.PI) : normalizeRad(meas2.haRad);
          const effVa1 =
            meas1.face === 2 ? normalizeRad(Math.PI * 2 - meas1.vaRad) : normalizeRad(meas1.vaRad);
          const effVa2 =
            meas2.face === 2 ? normalizeRad(Math.PI * 2 - meas2.vaRad) : normalizeRad(meas2.vaRad);
          meanHaRad = normalizeRad(effHa1 + signedAngleDiffRad(effHa2, effHa1) / 2);
          meanVaRad = normalizeRad(effVa1 + signedAngleDiffRad(effVa2, effVa1) / 2);

          const dHzSec =
            Math.round(Math.abs(radToArcSec(signedAngleDiffRad(effHa1, effHa2))) * 10) / 10;
          const dVaSec =
            Math.round(Math.abs(radToArcSec(signedAngleDiffRad(effVa1, effVa2))) * 10) / 10;
          const dHdMm = Math.round(Math.abs(coord1.hd - coord2.hd) * 1000 * 10) / 10;
          const exceeded =
            dHzSec > settings.twoFaceToleranceSec ||
            dVaSec > settings.twoFaceToleranceSec ||
            dHdMm > 5;
          twoFaceCheck = {dHzSec, dVaSec, dHdMm, exceeded};

          await driver.changeFace();
        }

        keepPausedForConfirm = true;
        return {
          pointName: params.pointName,
          haRad: meanHaRad,
          vaRad: meanVaRad,
          sd: meanSd,
          hd: finalHd,
          twoFaceCheck,
          meas1,
          meas2,
        };
      } finally {
        if (!keepPausedForConfirm) {
          await driver.restoreTrackingAfterStdRecord();
        }
        setActiveObsCount((c) => Math.max(0, c - 1));
      }
    },
    [
      job.station,
      job.scaleFactor,
      ht,
      htUnset,
      selectedPrism.constantMm,
      settings.sound,
      settings.twoFaceToleranceSec,
      settings.curvatureRefraction,
    ]
  );

  // Single / Two-Face Observation Measure & Record (with optional preMeasured or Offset/Pole offsets)
  const handleMeasureAndStore = useCallback(
    async (params: {
      pointName: string;
      code: string;
      boundaryMarker?: string;
      twoFace: boolean;
      decrementName: boolean;
      dimension: '2D' | '3D';
      pattern: string;
      obsMode?: 'HV' | 'HD' | 'SD';
      offsetOut?: number;
      offsetRight?: number;
      offsetZ?: number;
      offsetDetail?: OffsetDetail;
      preMeasured?: {meas1: S5Telemetry; meas2?: S5Telemetry};
      preComputedCoord?: {x: number; y: number; z: number};
      shouldAbortStore?: () => boolean;
    }): Promise<RawObservation | undefined> => {
      const driver = driverRef.current!;
      const mode = params.obsMode ?? 'SD';
      const boundaryMarker = params.boundaryMarker?.trim() || undefined;
      const offOut = params.offsetOut ?? 0;
      const offRight = params.offsetRight ?? 0;
      const offZ = params.offsetZ ?? 0;

      const advanceNextNameAfterMeasure = (storedName: string, pool: SurveyPoint[]) => {
        const verifyName = activeVerifyBacksight
          ? formatKnownPointNameWithHash(activeVerifyBacksight.backsightName)
          : '';
        if (verifyName && storedName.trim() === verifyName) {
          setPendingVerifyBacksight(null);
          const restoreBase =
            activeVerifyBacksight!.preVerifyPointName ||
            settings.defaultObsPointName?.trim() ||
            'P101';
          const restored =
            (settings.avoidDuplicatePointName ?? true)
              ? resolveUniquePointName(restoreBase, pool, params.decrementName ? -1 : 1).name
              : restoreBase;
          setNextPointName(restored);
          return;
        }
        const stepped = stepPointName(storedName, params.decrementName ? -1 : 1);
        const nextResolved =
          (settings.avoidDuplicatePointName ?? true)
            ? resolveUniquePointName(stepped, pool, params.decrementName ? -1 : 1).name
            : stepped;
        setNextPointName(nextResolved);
      };

      if (params.preComputedCoord) {
        const curTel = driver.getTelemetry();
        const calc = getActiveCalc();
        const fx =
          calc.coordMode === 'round'
            ? applyRule(params.preComputedCoord.x, calc.coord, calc)
            : Number(params.preComputedCoord.x.toFixed(4));
        const fy =
          calc.coordMode === 'round'
            ? applyRule(params.preComputedCoord.y, calc.coord, calc)
            : Number(params.preComputedCoord.y.toFixed(4));
        const rawFz =
          params.dimension === '2D'
            ? job.station.stationZ
            : params.preComputedCoord.z;
        const fz =
          calc.coordMode === 'round'
            ? applyRule(rawFz, calc.height, calc)
            : Number(rawFz.toFixed(4));
        const inv = calcAzimuthAndDist(
          job.station.stationX,
          job.station.stationY,
          job.station.stationZ,
          fx,
          fy,
          fz
        );
        const sf = job.scaleFactor > 0 ? job.scaleFactor : 1;
        const effHiPre = job.station.hiUnset ? 0 : job.station.hi;
        const effHtPre = htUnset ? 0 : ht;
        const fVd = fz + effHtPre - (job.station.stationZ + effHiPre);
        const fHd = inv.hd;
        const groundHd = fHd / sf;
        const fSd = Math.hypot(groundHd, fVd);
        const fHa = normalizeRad(inv.azimuthRad - job.station.backsightZeroOffsetRad);
        const fVa = normalizeRad(Math.atan2(groundHd, fVd));
        const obsSource =
          activeTabRef.current === 'cross_section' ? 'cross_section' : undefined;
        const newPoint: SurveyPoint = {
          id: `pt_${Date.now()}`,
          name: params.pointName,
          x: fx,
          y: fy,
          z: fz,
          code: params.code,
          ...(boundaryMarker ? {boundaryMarker} : {}),
          type: obsSource === 'cross_section' ? 'cross_section' : 'measured',
          createdAt: new Date().toISOString(),
          stationSessionId: job.station.sessionId,
          stationName: job.station.stationName,
          ...(obsSource ? {source: obsSource} : {}),
        };
        const newObs: RawObservation = {
          id: `obs_${Date.now()}`,
          pointId: newPoint.id,
          targetName: params.pointName,
          code: params.code,
          ...(boundaryMarker ? {boundaryMarker} : {}),
          face: curTel.face,
          haRad: fHa,
          vaRad: fVa,
          sd: fSd,
          hd: fHd,
          vd: fVd,
          ht,
          htUnset: htUnset || undefined,
          x: fx,
          y: fy,
          z: fz,
          edmMode: curTel.edmMode,
          prismConstMm: selectedPrism.constantMm,
          pattern: params.pattern,
          timestamp: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
          stationSessionId: job.station.sessionId,
          stationName: job.station.stationName,
          backsightName: job.station.backsightName,
          ...(params.offsetDetail ? {offsetDetail: params.offsetDetail} : {}),
          ...(obsSource ? {source: obsSource} : {}),
        };
        updateActiveJob((prev) => ({
          ...prev,
          points: [...prev.points, newPoint],
          observations: [newObs, ...prev.observations],
        }));
        advanceNextNameAfterMeasure(params.pointName, [...job.points, newPoint]);
        await driver.restoreTrackingAfterStdRecord();
        triggerObserveFeedback(settings.sound, params.pointName);
        return newObs;
      }

      if (mode === 'HV') {
        const curTel = params.preMeasured?.meas1 ?? driver.getTelemetry();
        const obsSource =
          activeTabRef.current === 'cross_section' ? 'cross_section' : undefined;
        const newObs: RawObservation = {
          id: `obs_${Date.now()}`,
          targetName: params.pointName,
          code: `${params.code} (角度のみ)`,
          ...(boundaryMarker ? {boundaryMarker} : {}),
          face: curTel.face,
          haRad: curTel.haRad,
          vaRad: curTel.vaRad,
          sd: 0,
          hd: 0,
          vd: 0,
          ht,
          htUnset: htUnset || undefined,
          x: job.station.stationX,
          y: job.station.stationY,
          z: job.station.stationZ,
          edmMode: curTel.edmMode,
          prismConstMm: selectedPrism.constantMm,
          pattern: params.pattern,
          timestamp: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
          stationSessionId: job.station.sessionId,
          stationName: job.station.stationName,
          backsightName: job.station.backsightName,
          ...(obsSource ? {source: obsSource} : {}),
        };
        updateActiveJob((prev) => ({
          ...prev,
          observations: [newObs, ...prev.observations],
        }));
        advanceNextNameAfterMeasure(params.pointName, job.points);
        triggerObserveFeedback(settings.sound, `${params.pointName} 角度記録`);
        return newObs;
      }

      const startEpoch = obsAbortEpochRef.current;
      setActiveObsCount((c) => c + 1);
      try {
        const meas1 =
          params.preMeasured?.meas1 ?? (await driver.measureSingle({holdTrackingRestore: true}));
        if (obsAbortEpochRef.current !== startEpoch || params.shouldAbortStore?.()) {
          return undefined;
        }
        if (meas1.lastMeasureError) {
          if (!meas1.lastMeasureError.includes('停止') && !meas1.lastMeasureError.includes('中止')) {
            playErrorBeep(settings.sound);
          }
          return undefined;
        }
        const coord1 = calcPointFromPolar({
          stationX: job.station.stationX,
          stationY: job.station.stationY,
          stationZ: job.station.stationZ,
          hi: job.station.hiUnset ? 0 : job.station.hi,
          ht: htUnset ? 0 : ht,
          haRad: meas1.haRad,
          vaRad: meas1.vaRad,
          sd: meas1.sd,
          zeroOffsetRad: job.station.backsightZeroOffsetRad,
          scaleFactor: job.scaleFactor,
          prismConstMm: selectedPrism.constantMm,
          ppm: meas1.ppm,
          face: meas1.face,
          offsetOut: offOut,
          offsetRight: offRight,
          curvatureRefraction: settings.curvatureRefraction ?? true,
        });

        let finalX = coord1.x;
        let finalY = coord1.y;
        let finalZ = params.dimension === '2D' ? job.station.stationZ : coord1.z + offZ;
        let finalHd = coord1.hd;
        let finalVd = coord1.vd;
        let finalHaRad = meas1.haRad;
        let finalVaRad = meas1.vaRad;
        let finalSd = meas1.sd;
        let finalPpm = meas1.ppm;
        let twoFaceCheck: RawObservation['twoFaceCheck'] = undefined;

        if (params.twoFace) {
          let meas2 = params.preMeasured?.meas2;
          if (!meas2) {
            const flipped = await driver.changeFace();
            if (obsAbortEpochRef.current !== startEpoch || params.shouldAbortStore?.()) {
              return undefined;
            }
            if (!flipped) {
              playErrorBeep(settings.sound);
              return undefined;
            }
            await new Promise((r) => setTimeout(r, 250));
            if (obsAbortEpochRef.current !== startEpoch || params.shouldAbortStore?.()) {
              return undefined;
            }
            meas2 = await driver.measureSingle({holdTrackingRestore: true});
            if (obsAbortEpochRef.current !== startEpoch || params.shouldAbortStore?.()) {
              return undefined;
            }
            if (!meas2.lastMeasureError?.includes('中止')) {
              await driver.changeFace();
            }
          }
          if (obsAbortEpochRef.current !== startEpoch || params.shouldAbortStore?.()) {
            return undefined;
          }
          if (meas2.lastMeasureError) {
            if (!meas2.lastMeasureError.includes('停止') && !meas2.lastMeasureError.includes('中止')) {
              playErrorBeep(settings.sound);
            }
            return undefined;
          }
          const coord2 = calcPointFromPolar({
            stationX: job.station.stationX,
            stationY: job.station.stationY,
            stationZ: job.station.stationZ,
            hi: job.station.hiUnset ? 0 : job.station.hi,
            ht: htUnset ? 0 : ht,
            haRad: meas2.haRad,
            vaRad: meas2.vaRad,
            sd: meas2.sd,
            zeroOffsetRad: job.station.backsightZeroOffsetRad,
            scaleFactor: job.scaleFactor,
            prismConstMm: selectedPrism.constantMm,
            ppm: meas2.ppm,
            face: meas2.face,
            offsetOut: offOut,
            offsetRight: offRight,
            curvatureRefraction: settings.curvatureRefraction ?? true,
          });
          finalX = (coord1.x + coord2.x) / 2;
          finalY = (coord1.y + coord2.y) / 2;
          finalZ =
            params.dimension === '2D'
              ? job.station.stationZ
              : (coord1.z + coord2.z) / 2 + offZ;
          finalHd = (coord1.hd + coord2.hd) / 2;
          finalVd = (coord1.vd + coord2.vd) / 2;
          finalSd = (meas1.sd + meas2.sd) / 2;
          finalPpm = (meas1.ppm + meas2.ppm) / 2;

          const effHa1 =
            meas1.face === 2 ? normalizeRad(meas1.haRad - Math.PI) : normalizeRad(meas1.haRad);
          const effHa2 =
            meas2.face === 2 ? normalizeRad(meas2.haRad - Math.PI) : normalizeRad(meas2.haRad);
          const effVa1 =
            meas1.face === 2 ? normalizeRad(Math.PI * 2 - meas1.vaRad) : normalizeRad(meas1.vaRad);
          const effVa2 =
            meas2.face === 2 ? normalizeRad(Math.PI * 2 - meas2.vaRad) : normalizeRad(meas2.vaRad);
          finalHaRad = normalizeRad(effHa1 + signedAngleDiffRad(effHa2, effHa1) / 2);
          finalVaRad = normalizeRad(effVa1 + signedAngleDiffRad(effVa2, effVa1) / 2);

          const dHzSec =
            Math.round(Math.abs(radToArcSec(signedAngleDiffRad(effHa1, effHa2))) * 10) / 10;
          const dVaSec =
            Math.round(Math.abs(radToArcSec(signedAngleDiffRad(effVa1, effVa2))) * 10) / 10;
          const dHdMm = Math.round(Math.abs(coord1.hd - coord2.hd) * 1000 * 10) / 10;
          const exceeded =
            dHzSec > settings.twoFaceToleranceSec ||
            dVaSec > settings.twoFaceToleranceSec ||
            dHdMm > 5;
          twoFaceCheck = {dHzSec, dVaSec, dHdMm, exceeded};
        }

        const calcSave = getActiveCalc();
        const obsSource =
          activeTabRef.current === 'cross_section' ? 'cross_section' : undefined;
        const newPoint: SurveyPoint = {
          id: `pt_${Date.now()}`,
          name: params.pointName,
          x:
            calcSave.coordMode === 'round'
              ? applyRule(finalX, calcSave.coord, calcSave)
              : Number(finalX.toFixed(4)),
          y:
            calcSave.coordMode === 'round'
              ? applyRule(finalY, calcSave.coord, calcSave)
              : Number(finalY.toFixed(4)),
          z:
            calcSave.coordMode === 'round'
              ? applyRule(finalZ, calcSave.height, calcSave)
              : Number(finalZ.toFixed(4)),
          code: params.code,
          ...(boundaryMarker ? {boundaryMarker} : {}),
          type: obsSource === 'cross_section' ? 'cross_section' : 'measured',
          createdAt: new Date().toISOString(),
          stationSessionId: job.station.sessionId,
          stationName: job.station.stationName,
          ...(obsSource ? {source: obsSource} : {}),
        };

        let resolvedOffsetDetail = params.offsetDetail;
        if (
          resolvedOffsetDetail &&
          (resolvedOffsetDetail.method === 'offset' || resolvedOffsetDetail.method === 'pole')
        ) {
          const rawCoord = calcPointFromPolar({
            stationX: job.station.stationX,
            stationY: job.station.stationY,
            stationZ: job.station.stationZ,
            hi: job.station.hiUnset ? 0 : job.station.hi,
            ht: htUnset ? 0 : ht,
            haRad: finalHaRad,
            vaRad: finalVaRad,
            sd: finalSd,
            zeroOffsetRad: job.station.backsightZeroOffsetRad,
            scaleFactor: job.scaleFactor,
            prismConstMm: selectedPrism.constantMm,
            ppm: finalPpm,
            face: params.twoFace ? 1 : meas1.face,
            offsetOut: 0,
            offsetRight: 0,
            curvatureRefraction: settings.curvatureRefraction ?? true,
          });
          const calcRaw = getActiveCalc();
          resolvedOffsetDetail = {
            ...resolvedOffsetDetail,
            sources: [
              {
                label: '元観測点',
                x:
                  calcRaw.coordMode === 'round'
                    ? applyRule(rawCoord.x, calcRaw.coord, calcRaw)
                    : Number(rawCoord.x.toFixed(4)),
                y:
                  calcRaw.coordMode === 'round'
                    ? applyRule(rawCoord.y, calcRaw.coord, calcRaw)
                    : Number(rawCoord.y.toFixed(4)),
                z:
                  params.dimension === '2D'
                    ? job.station.stationZ
                    : calcRaw.coordMode === 'round'
                    ? applyRule(rawCoord.z, calcRaw.height, calcRaw)
                    : Number(rawCoord.z.toFixed(4)),
                sd: finalSd,
                haRad: finalHaRad,
                vaRad: finalVaRad,
              },
            ],
          };
        }

        const newObs: RawObservation = {
          id: `obs_${Date.now()}`,
          pointId: newPoint.id,
          targetName: params.pointName,
          code: params.code,
          ...(boundaryMarker ? {boundaryMarker} : {}),
          face: params.twoFace ? 1 : meas1.face,
          haRad: finalHaRad,
          vaRad: finalVaRad,
          sd: finalSd,
          hd: finalHd,
          vd: finalVd,
          ht,
          htUnset: htUnset || undefined,
          x: newPoint.x,
          y: newPoint.y,
          z: newPoint.z,
          edmMode: meas1.edmMode,
          prismConstMm: selectedPrism.constantMm,
          ppm: finalPpm,
          ...(offOut !== 0 ? {offsetOut: offOut} : {}),
          ...(offRight !== 0 ? {offsetRight: offRight} : {}),
          ...(offZ !== 0 ? {offsetZ: offZ} : {}),
          ...(resolvedOffsetDetail ? {offsetDetail: resolvedOffsetDetail} : {}),
          pattern: params.pattern,
          timestamp: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
          twoFaceCheck,
          stationSessionId: job.station.sessionId,
          stationName: job.station.stationName,
          backsightName: job.station.backsightName,
          ...(obsSource ? {source: obsSource} : {}),
        };

        if (obsAbortEpochRef.current !== startEpoch || params.shouldAbortStore?.()) {
          return undefined;
        }
        updateActiveJob((prev) => ({
          ...prev,
          points: [...prev.points, newPoint],
          observations: [newObs, ...prev.observations],
        }));

        advanceNextNameAfterMeasure(params.pointName, [...job.points, newPoint]);
        if (twoFaceCheck?.exceeded) {
          playErrorBeep(settings.sound);
        } else {
          triggerObserveFeedback(settings.sound, params.pointName);
        }
        return newObs;
      } finally {
        await driver.restoreTrackingAfterStdRecord();
        setActiveObsCount((c) => Math.max(0, c - 1));
      }
    },
    [
      activeVerifyBacksight,
      job.points,
      job.station,
      job.scaleFactor,
      ht,
      htUnset,
      selectedPrism.constantMm,
      settings.avoidDuplicatePointName,
      settings.defaultObsPointName,
      settings.sound,
      settings.twoFaceToleranceSec,
      settings.curvatureRefraction,
      updateActiveJob,
    ]
  );

  const handleUndoMeasuredObs = useCallback(
    (params: {
      obsId: string;
      pointId?: string;
      restorePointName: string;
      extraPointId?: string;
    }) => {
      updateActiveJob((prev) => ({
        ...prev,
        points: prev.points.filter(
          (p) => p.id !== params.pointId && p.id !== params.extraPointId
        ),
        observations: prev.observations.filter((o) => o.id !== params.obsId),
      }));
      setNextPointName(params.restorePointName);
      playUiBeep(settings.sound);
    },
    [settings.sound, updateActiveJob]
  );

  const handleAdjustPointsZ = useCallback(
    (deltaZ: number, pointIds?: string[]) => {
      if (!Number.isFinite(deltaZ) || Math.abs(deltaZ) < 1e-9) return;
      const calc = getActiveCalc();
      const idSet = pointIds ? new Set(pointIds) : null;
      updateActiveJob((prev) => ({
        ...prev,
        points: prev.points.map((p) => {
          if (idSet && !idSet.has(p.id)) return p;
          const nextZ = p.z + deltaZ;
          return {
            ...p,
            z:
              calc.coordMode === 'round'
                ? applyRule(nextZ, calc.height, calc)
                : Number(nextZ.toFixed(4)),
          };
        }),
        observations: prev.observations.map((o) => {
          if (idSet && (!o.pointId || !idSet.has(o.pointId))) return o;
          if (o.sd <= 0) return o;
          const nextZ = o.z + deltaZ;
          return {
            ...o,
            z:
              calc.coordMode === 'round'
                ? applyRule(nextZ, calc.height, calc)
                : Number(nextZ.toFixed(4)),
          };
        }),
      }));
    },
    [updateActiveJob]
  );

  const handleAdjustStationsBatchZ = useCallback(
    (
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
    ) => {
      const valid = adjustments.filter(
        (a) =>
          (Number.isFinite(a.deltaZ) && Math.abs(a.deltaZ) >= 1e-9) ||
          (a.adjustStationZ && a.exactStationZ !== undefined)
      );
      if (valid.length === 0) return;

      const calc = getActiveCalc();
      const roundZ = (val: number) =>
        calc.coordMode === 'round'
          ? applyRule(val, calc.height, calc)
          : Number(val.toFixed(4));

      const matchesSession = (
        sid: string | undefined,
        sname: string | undefined,
        targetSessionId?: string,
        targetStationName?: string
      ) => {
        if (targetSessionId) return sid === targetSessionId;
        if (targetStationName) return !sid && sname === targetStationName;
        return false;
      };

      const pointSessionLookup = new Map<
        string,
        {stationSessionId?: string; stationName?: string}
      >();
      for (const p of job.points) {
        pointSessionLookup.set(p.id, {
          stationSessionId: p.stationSessionId,
          stationName: p.stationName,
        });
      }

      updateActiveJob((prev) => {
        let points = prev.points;
        let observations = prev.observations;
        let crossSections = prev.crossSections ?? [];
        let station = prev.station;
        let stationHistory = prev.stationHistory ?? [];

        for (const adj of valid) {
          const {
            deltaZ,
            targetSessionId,
            targetStationName,
            pointIds,
            excludePointIds,
            adjustStationZ = true,
            exactStationZ,
            allSamples = false,
          } = adj;
          const idSet = pointIds ? new Set(pointIds) : null;
          const excludeSet = new Set(excludePointIds ?? []);
          const hasDelta = Number.isFinite(deltaZ) && Math.abs(deltaZ) >= 1e-9;

          if (hasDelta) {
            const matchedPointIds = new Set<string>();
            points = points.map((p) => {
              if (excludeSet.has(p.id)) return p;
              const isTarget =
                (idSet && idSet.has(p.id)) ||
                ((targetSessionId || targetStationName) &&
                  matchesSession(
                    p.stationSessionId,
                    p.stationName,
                    targetSessionId,
                    targetStationName
                  ));
              if (!isTarget) return p;
              matchedPointIds.add(p.id);
              return {...p, z: roundZ(p.z + deltaZ)};
            });

            observations = observations.map((o) => {
              if (o.sd <= 0) return o;
              if (o.pointId && excludeSet.has(o.pointId)) return o;
              const hitByPt = o.pointId
                ? matchedPointIds.has(o.pointId) || (idSet?.has(o.pointId) ?? false)
                : false;
              const hitBySession =
                (targetSessionId || targetStationName) &&
                matchesSession(
                  o.stationSessionId,
                  o.stationName,
                  targetSessionId,
                  targetStationName
                );
              if (!hitByPt && !hitBySession) return o;
              return {...o, z: roundZ(o.z + deltaZ)};
            });

            crossSections = crossSections.map((rec) => {
              const recMatches =
                (targetSessionId || targetStationName) &&
                matchesSession(
                  rec.stationSessionId,
                  rec.stationName,
                  targetSessionId,
                  targetStationName
                );
              let changed = false;
              const nextSamples = rec.samples.map((s) => {
                if (s.pointId && excludeSet.has(s.pointId)) return s;
                if (excludeSet.has(`xs_pt_${s.id}`)) return s;
                const sampleMatches =
                  allSamples ||
                  (s.pointId &&
                    (matchedPointIds.has(s.pointId) ||
                      (idSet?.has(s.pointId) ?? false))) ||
                  recMatches ||
                  ((targetSessionId || targetStationName) &&
                    matchesSession(
                      s.stationSessionId,
                      s.stationName ?? s.note?.match(/ST:([^·\s]+)/)?.[1],
                      targetSessionId,
                      targetStationName
                    ));
                if (!sampleMatches) return s;
                changed = true;
                return {...s, elevationZ: roundZ(s.elevationZ + deltaZ)};
              });
              if (!changed) return rec;
              return {
                ...rec,
                centerZ: recMatches ? roundZ(rec.centerZ + deltaZ) : rec.centerZ,
                samples: nextSamples,
              };
            });
          }

          if (adjustStationZ && (targetSessionId || targetStationName)) {
            if (
              matchesSession(
                station.sessionId,
                station.stationName,
                targetSessionId,
                targetStationName
              )
            ) {
              const effZ = station.stationZ + (station.hiUnset ? 0 : station.hi);
              station = {
                ...station,
                isOriented: true,
                setupConfirmed: true,
                stationZ:
                  exactStationZ !== undefined
                    ? roundZ(exactStationZ)
                    : roundZ(effZ + deltaZ),
                hi: 0,
                hiUnset: true,
              };
            }
            stationHistory = stationHistory.map((h) => {
              if (
                !matchesSession(
                  h.sessionId,
                  h.stationName,
                  targetSessionId,
                  targetStationName
                )
              ) {
                return h;
              }
              const effZ = h.stationZ + (h.hiUnset ? 0 : h.hi);
              return {
                ...h,
                isOriented: true,
                setupConfirmed: true,
                stationZ:
                  exactStationZ !== undefined
                    ? roundZ(exactStationZ)
                    : roundZ(effZ + deltaZ),
                hi: 0,
                hiUnset: true,
              };
            });
          }
        }

        return {
          ...prev,
          station,
          stationHistory,
          points,
          observations,
          crossSections,
        };
      });

      setCrossSectionSamples((prevSamples) => {
        let next = prevSamples;
        for (const adj of valid) {
          if (!Number.isFinite(adj.deltaZ) || Math.abs(adj.deltaZ) < 1e-9) continue;
          const idSet = adj.pointIds ? new Set(adj.pointIds) : null;
          const excludeSet = new Set(adj.excludePointIds ?? []);
          next = next.map((s) => {
            if (s.pointId && excludeSet.has(s.pointId)) return s;
            if (excludeSet.has(`xs_pt_${s.id}`)) return s;
            const ptMeta = s.pointId ? pointSessionLookup.get(s.pointId) : undefined;
            const sid = s.stationSessionId ?? ptMeta?.stationSessionId;
            const sname =
              s.stationName ??
              ptMeta?.stationName ??
              s.note?.match(/ST:([^·\s]+)/)?.[1];
            const isMatch =
              Boolean(adj.allSamples) ||
              (s.pointId && (idSet?.has(s.pointId) ?? false)) ||
              ((adj.targetSessionId || adj.targetStationName) &&
                matchesSession(
                  sid,
                  sname,
                  adj.targetSessionId,
                  adj.targetStationName
                ));
            if (!isMatch) return s;
            return {...s, elevationZ: roundZ(s.elevationZ + adj.deltaZ)};
          });
        }
        return next;
      });
    },
    [job.points, updateActiveJob]
  );

  const handleAdjustStationGroupZ = useCallback(
    (params: {
      deltaZ: number;
      targetSessionId?: string;
      targetStationName?: string;
      pointIds?: string[];
      excludePointIds?: string[];
      adjustStationZ?: boolean;
    }) => {
      handleAdjustStationsBatchZ([params]);
    },
    [handleAdjustStationsBatchZ]
  );

  // Stakeout record
  const handleCompleteStakeout = useCallback(
    async (
      target: SurveyPoint,
      radialErrorMm?: number,
      options?: StakeoutCompleteOptions
    ): Promise<boolean> => {
      const startEpoch = obsAbortEpochRef.current;
      const curTel = telemetryRef.current;
      const frozenTel = options?.frozenTelemetry;
      const canUseFrozen =
        Boolean(options?.useCurrentTelemetry) &&
        Boolean(frozenTel) &&
        Number.isFinite(frozenTel!.sd) &&
        frozenTel!.sd > 0.001;
      const canReuseCurrent =
        Boolean(options?.useCurrentTelemetry) &&
        curTel &&
        Number.isFinite(curTel.sd) &&
        curTel.sd > 0.001;

      let meas: S5Telemetry;
      let usedFreshShot = false;
      if (canUseFrozen && frozenTel) {
        meas = {
          ...curTel,
          haRad: frozenTel.haRad,
          vaRad: frozenTel.vaRad,
          sd: frozenTel.sd,
          ppm: frozenTel.ppm,
          face: frozenTel.face,
        };
      } else if (canReuseCurrent) {
        meas = curTel;
      } else {
        usedFreshShot = true;
        setActiveObsCount((c) => c + 1);
        try {
          meas = await driverRef.current!.measureSingle();
        } finally {
          setActiveObsCount((c) => Math.max(0, c - 1));
        }
        if (obsAbortEpochRef.current !== startEpoch) {
          return false;
        }
        if (meas.lastMeasureError) {
          if (!meas.lastMeasureError.includes('中止') && !meas.lastMeasureError.includes('停止')) {
            playErrorBeep(settings.sound);
          }
          return false;
        }
      }
      const pos = calcPointFromPolar({
        stationX: job.station.stationX,
        stationY: job.station.stationY,
        stationZ: job.station.stationZ,
        hi: job.station.hiUnset ? 0 : job.station.hi,
        ht: htUnset ? 0 : ht,
        haRad: meas.haRad,
        vaRad: meas.vaRad,
        sd: meas.sd,
        zeroOffsetRad: job.station.backsightZeroOffsetRad,
        scaleFactor: job.scaleFactor,
        prismConstMm: selectedPrism.constantMm,
        ppm: meas.ppm,
        face: meas.face,
        curvatureRefraction: settings.curvatureRefraction ?? true,
      });

      const measuredRadialMm = Math.round(
        Math.hypot(target.x - pos.x, target.y - pos.y) * 1000
      );
      const effectiveRadialMm = usedFreshShot
        ? measuredRadialMm
        : radialErrorMm ?? measuredRadialMm;
      const desiredName = options?.pointName?.trim() || `${target.name}_SO`;
      const obsCode = options?.code?.trim() || '測設確認';
      const boundaryMarker = options?.boundaryMarker?.trim() || undefined;
      const obsNote =
        options?.note !== undefined
          ? options.note.trim()
          : `誤差 ${effectiveRadialMm}mm`;
      const markTargetStaked = options?.markTargetStaked !== false;

      const calcStake = getActiveCalc();
      const nowIso = new Date().toISOString();
      const nowTime = new Date().toLocaleTimeString('ja-JP', {hour12: false});
      const ptId = `so_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;

      updateActiveJob((prev) => {
        const finalName =
          settingsRef.current.avoidDuplicatePointName ?? true
            ? resolveUniquePointName(desiredName, prev.points, 1, prev.observations).name
            : desiredName;

        const asBuiltPt: SurveyPoint = {
          id: ptId,
          name: finalName,
          x:
            calcStake.coordMode === 'round'
              ? applyRule(pos.x, calcStake.coord, calcStake)
              : Number(pos.x.toFixed(4)),
          y:
            calcStake.coordMode === 'round'
              ? applyRule(pos.y, calcStake.coord, calcStake)
              : Number(pos.y.toFixed(4)),
          z:
            calcStake.coordMode === 'round'
              ? applyRule(pos.z, calcStake.height, calcStake)
              : Number(pos.z.toFixed(4)),
          code: obsCode,
          ...(boundaryMarker ? {boundaryMarker} : {}),
          type: 'measured',
          createdAt: nowIso,
          note: obsNote,
          stationSessionId: job.station.sessionId,
          stationName: job.station.stationName,
        };

        const stakeoutObs: RawObservation = {
          id: `obs_so_${Date.now()}`,
          pointId: asBuiltPt.id,
          targetName: asBuiltPt.name,
          code: obsCode,
          ...(boundaryMarker ? {boundaryMarker} : {}),
          face: meas.face,
          haRad: meas.haRad,
          vaRad: meas.vaRad,
          sd: meas.sd,
          hd: pos.hd,
          vd: pos.vd,
          ht,
          htUnset: htUnset || undefined,
          x: asBuiltPt.x,
          y: asBuiltPt.y,
          z: asBuiltPt.z,
          edmMode: meas.edmMode,
          prismConstMm: selectedPrism.constantMm,
          pattern: '測設',
          timestamp: nowTime,
          stationSessionId: job.station.sessionId,
          stationName: job.station.stationName,
          backsightName: job.station.backsightName,
        };

        return {
          ...prev,
          points: [
            ...prev.points.map((p) =>
              markTargetStaked && p.id === target.id
                ? {
                    ...p,
                    staked: true,
                    stakedDeltaMm: effectiveRadialMm,
                    ...(boundaryMarker ? {boundaryMarker} : {}),
                  }
                : p
            ),
            asBuiltPt,
          ],
          observations: [stakeoutObs, ...prev.observations],
        };
      });
      triggerObserveFeedback(settings.sound, `${desiredName} を記録しました`);
      return true;
    },
    [
      job.station,
      job.scaleFactor,
      ht,
      htUnset,
      selectedPrism.constantMm,
      settings.sound,
      settings.curvatureRefraction,
      updateActiveJob,
    ]
  );

  const handleTogglePointStaked = useCallback(
    (pt: SurveyPoint, nextStaked: boolean, deltaMm?: number, boundaryMarker?: string) => {
      const hasMarkerArg = boundaryMarker !== undefined;
      const cleanedMarker = boundaryMarker?.trim() || undefined;
      updateActiveJob((prev) => ({
        ...prev,
        points: prev.points.map((p) => {
          if (p.id !== pt.id) return p;
          if (!nextStaked) {
            return {...p, staked: false, stakedDeltaMm: undefined};
          }
          return {
            ...p,
            staked: true,
            ...(typeof deltaMm === 'number' && Number.isFinite(deltaMm)
              ? {stakedDeltaMm: Math.round(deltaMm)}
              : {}),
            ...(hasMarkerArg ? {boundaryMarker: cleanedMarker} : {}),
          };
        }),
      }));
      playUiBeep(settingsRef.current.sound);
      showTopNotice(
        nextStaked
          ? `「${pt.name}」を測設済みにしました（記録なし${cleanedMarker ? ` · ${cleanedMarker}` : ''}）`
          : `「${pt.name}」の測設済みを解除しました`,
        'ok',
        2600
      );
    },
    [showTopNotice, updateActiveJob]
  );

  // CAD Map Handlers (Memo, Tap-Point, Rect/Parallel Polyline)
  const handleAddMemo = useCallback(
    (memo: Omit<CadMemo, 'id' | 'createdAt'>) => {
      updateActiveJob((prev) => ({
        ...prev,
        memos: [
          ...(prev.memos ?? []),
          {
            ...memo,
            id: `memo_${Date.now()}`,
            createdAt: new Date().toISOString(),
          },
        ],
      }));
      playUiBeep(settings.sound);
    },
    [settings.sound, updateActiveJob]
  );

  const handleDeleteMemo = useCallback(
    (id: string) => {
      updateActiveJob((prev) => ({
        ...prev,
        memos: (prev.memos ?? []).filter((m) => m.id !== id),
      }));
    },
    [updateActiveJob]
  );

  const handleAddStructure = useCallback(
    (params: {
      kind: CadStructureKind;
      x: number;
      y: number;
      topZ: number;
      pointId?: string;
      pointName?: string;
    }): CadStructure => {
      const existing = job.structures ?? [];
      const prefix =
        params.kind === 'gutter_u'
          ? 'U側溝'
          : params.kind === 'gutter_l'
          ? 'L側溝'
          : params.kind === 'catch_basin'
          ? '溜桝'
          : params.kind === 'cb'
          ? 'CB'
          : '人孔';
      const count = existing.filter((s) => s.kind === params.kind).length + 1;
      const isGutter = params.kind === 'gutter_u' || params.kind === 'gutter_l';
      const isCb = params.kind === 'cb';
      const defaultDepthMm = isGutter ? 300 : 600;
      const calcStr = getActiveCalc();
      const rawInvertZ = params.topZ - (isGutter ? 0.3 : isCb ? 0.6 : 0.45);
      const created: CadStructure = {
        id: `str_${Date.now()}`,
        kind: params.kind,
        label: params.pointName ? `${prefix}(${params.pointName})` : `${prefix}${count}`,
        pointId: params.pointId,
        pointName: params.pointName,
        x: params.x,
        y: params.y,
        topZ:
          calcStr.coordMode === 'round'
            ? applyRule(params.topZ, calcStr.height, calcStr)
            : Number(params.topZ.toFixed(4)),
        widthMm: isCb ? 120 : isGutter ? 300 : 400,
        depthMm: defaultDepthMm,
        thicknessMm: isCb ? 120 : isGutter ? 50 : undefined,
        tiers: isCb ? 3 : undefined,
        heightOrDiaMm: isCb ? 120 : isGutter ? 50 : 400,
        sumpMm: isGutter || isCb ? undefined : 150,
        pipeDiaMm: isGutter || isCb ? undefined : 150,
        invertZ:
          calcStr.coordMode === 'round'
            ? applyRule(rawInvertZ, calcStr.height, calcStr)
            : Number(rawInvertZ.toFixed(4)),
        memo: '',
        sketchStrokes: [],
        createdAt: new Date().toISOString(),
      };
      updateActiveJob((prev) => ({
        ...prev,
        structures: [...(prev.structures ?? []), created],
      }));
      playUiBeep(settings.sound);
      return created;
    },
    [job.structures, settings.sound, updateActiveJob]
  );

  const handleUpdateStructure = useCallback(
    (updated: CadStructure) => {
      updateActiveJob((prev) => ({
        ...prev,
        structures: (prev.structures ?? []).map((s) => (s.id === updated.id ? updated : s)),
      }));
      playUiBeep(settings.sound);
    },
    [settings.sound, updateActiveJob]
  );

  const handleDeleteStructure = useCallback(
    (id: string) => {
      updateActiveJob((prev) => ({
        ...prev,
        structures: (prev.structures ?? []).filter((s) => s.id !== id),
      }));
    },
    [updateActiveJob]
  );

  const handleAddPointFromMap = useCallback(
    (pt: {x: number; y: number}) => {
      const name = nextPointName.trim() || `P${job.points.length + 1}`;
      const newPt: SurveyPoint = {
        id: `cadpt_${Date.now()}`,
        name,
        x: pt.x,
        y: pt.y,
        z: job.station.stationZ,
        code: '図上作成',
        type: 'measured',
        createdAt: new Date().toISOString(),
      };
      updateActiveJob((prev) => ({
        ...prev,
        points: [...prev.points, newPt],
      }));
      setNextPointName(stepPointName(name, 1));
      playUiBeep(settings.sound);
    },
    [job.points.length, job.station.stationZ, nextPointName, settings.sound, updateActiveJob]
  );

  const handleAddCadPolyline = useCallback(
    (
      coords: Array<{x: number; y: number}>,
      lineName: string,
      style: LineStyleType,
      closed = false,
      color?: string
    ) => {
      if (coords.length < 2) return;
      const now = Date.now();
      const calcPoly = getActiveCalc();
      const roundedCoords = coords.map((c) => ({
        x:
          calcPoly.coordMode === 'round'
            ? applyRule(c.x, calcPoly.coord, calcPoly)
            : Number(c.x.toFixed(4)),
        y:
          calcPoly.coordMode === 'round'
            ? applyRule(c.y, calcPoly.coord, calcPoly)
            : Number(c.y.toFixed(4)),
      }));
      if (closed && roundedCoords.length >= 3) {
        const first = roundedCoords[0];
        const last = roundedCoords[roundedCoords.length - 1];
        if (Math.hypot(last.x - first.x, last.y - first.y) > 1e-6) {
          roundedCoords.push({...first});
        }
      }
      const newLine: SurveyLine = {
        id: `ln_${now}_${Math.random().toString(36).slice(2, 5)}`,
        name: lineName,
        style,
        ...(color ? {color} : {}),
        pointIds: [],
        coords: roundedCoords,
      };
      updateActiveJob((prev) => ({
        ...prev,
        lines: [...prev.lines, newLine],
      }));
      playUiBeep(settings.sound);
    },
    [settings.sound, updateActiveJob]
  );

  const pushPlaneTableSnapshot = useCallback(
    (snap: {
      points: SurveyPoint[];
      lines: SurveyLine[];
      memos: CadMemo[];
      structures: CadStructure[];
    }) => {
      setPlaneTableHistoryByJob((prev) => {
        const entry = prev[activeJobId] ?? {undo: [], redo: []};
        return {
          ...prev,
          [activeJobId]: {
            undo: [...entry.undo.slice(-49), snap],
            redo: [],
          },
        };
      });
    },
    [activeJobId]
  );

  const recordPlaneTableUndo = useCallback(() => {
    pushPlaneTableSnapshot({
      points: job.points,
      lines: job.lines,
      memos: job.memos ?? [],
      structures: job.structures ?? [],
    });
  }, [job.lines, job.memos, job.points, job.structures, pushPlaneTableSnapshot]);

  const handlePlaneTableUndo = useCallback(() => {
    const entry = planeTableHistoryByJob[activeJobId];
    if (!entry || entry.undo.length === 0) return;
    const targetSnap = entry.undo[entry.undo.length - 1];
    const currentSnap = {
      points: job.points,
      lines: job.lines,
      memos: job.memos ?? [],
      structures: job.structures ?? [],
    };
    setPlaneTableHistoryByJob((prev) => {
      const cur = prev[activeJobId];
      if (!cur || cur.undo.length === 0) return prev;
      return {
        ...prev,
        [activeJobId]: {
          undo: cur.undo.slice(0, -1),
          redo: [...cur.redo.slice(-49), currentSnap],
        },
      };
    });
    updateActiveJob((prev) => ({
      ...prev,
      points: targetSnap.points,
      lines: targetSnap.lines,
      memos: targetSnap.memos,
      structures: targetSnap.structures,
    }));
    playUiBeep(settings.sound);
  }, [
    activeJobId,
    job.lines,
    job.memos,
    job.points,
    job.structures,
    planeTableHistoryByJob,
    settings.sound,
    updateActiveJob,
  ]);

  const handlePlaneTableRedo = useCallback(() => {
    const entry = planeTableHistoryByJob[activeJobId];
    if (!entry || entry.redo.length === 0) return;
    const targetSnap = entry.redo[entry.redo.length - 1];
    const currentSnap = {
      points: job.points,
      lines: job.lines,
      memos: job.memos ?? [],
      structures: job.structures ?? [],
    };
    setPlaneTableHistoryByJob((prev) => {
      const cur = prev[activeJobId];
      if (!cur || cur.redo.length === 0) return prev;
      return {
        ...prev,
        [activeJobId]: {
          undo: [...cur.undo.slice(-49), currentSnap],
          redo: cur.redo.slice(0, -1),
        },
      };
    });
    updateActiveJob((prev) => ({
      ...prev,
      points: targetSnap.points,
      lines: targetSnap.lines,
      memos: targetSnap.memos,
      structures: targetSnap.structures,
    }));
    playUiBeep(settings.sound);
  }, [
    activeJobId,
    job.lines,
    job.memos,
    job.points,
    job.structures,
    planeTableHistoryByJob,
    settings.sound,
    updateActiveJob,
  ]);

  const [shutterSettingsIntercept, setShutterSettingsIntercept] = useState<{
    active: boolean;
    capturing: boolean;
  }>({active: false, capturing: false});

  const handleShutterInterceptChange = useCallback(
    (next: {active: boolean; capturing: boolean}) => {
      setShutterSettingsIntercept((prev) =>
        prev.active === next.active && prev.capturing === next.capturing ? prev : next
      );
    },
    []
  );

  const shouldInterceptRemoteShutter =
    (settings.shutter.enabled && REMOTE_SHUTTER_ACTIVE_TABS.has(activeTab)) ||
    (activeTab === 'settings' &&
      (shutterSettingsIntercept.capturing ||
        (settings.shutter.enabled && shutterSettingsIntercept.active)));

  // Sync Android hardware remote key interception with shutter setting & active screen
  useEffect(() => {
    TrimbleS5Driver.getAndroidBridge()?.setRemoteShutterIntercept?.(
      shouldInterceptRemoteShutter,
      activeTab === 'settings' && shutterSettingsIntercept.capturing
    );
  }, [shouldInterceptRemoteShutter, activeTab, shutterSettingsIntercept.capturing]);

  // Global Bluetooth Shutter Key Listener (multi-button arbitrary assignment on survey tabs)
  useEffect(() => {
    if (!settings.shutter.enabled || !REMOTE_SHUTTER_ACTIVE_TABS.has(activeTab)) return;
    const normalized = normalizeShutterConfig(settings.shutter);
    const onKeyDown = (e: KeyboardEvent) => {
      if ((window as unknown as {__remoteShutterCapturing?: boolean}).__remoteShutterCapturing) {
        return;
      }
      const binding = matchRemoteBinding(normalized.bindings, e.key);
      if (!binding || binding.action === 'none') return;

      const el = document.activeElement;
      const isTextControl =
        el &&
        (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
      if (isTextControl && (e.key === 'Enter' || e.key === ' ')) {
        return;
      }

      const now = Date.now();
      if (now - lastShutterAtRef.current < normalized.debounceMs) return;
      lastShutterAtRef.current = now;
      e.preventDefault();

      switch (binding.action) {
        case 'measure_store': {
          const isRadialCrossActive =
            activeTab === 'cross_section' &&
            crossSectionScreen === 'work' &&
            crossSectionMode === 'radial_cross';
          if ((activeTab === 'observe' || isRadialCrossActive) && !telemetry.isMeasuring) {
            handleMeasureAndStore({
              pointName: nextPointName,
              code: activeFeatureCodes[0] ?? '境界',
              twoFace: settings.defaultTwoFace,
              decrementName: false,
              dimension: '3D',
              pattern: 'パターン1',
              obsMode: 'SD',
            });
          } else if (activeTab === 'stakeout' && !telemetry.isMeasuring) {
            const target = job.points.find((p) => p.id === stakeoutTargetId);
            if (target) {
              handleCompleteStakeout(target);
            } else {
              const drv = driverRef.current;
              const hadTrk =
                telemetry.edmMode !== 'DR' &&
                (telemetry.trackingMode !== 'MANUAL' || telemetry.prismLocked);
              void drv?.measureSingle({holdTrackingRestore: hadTrk}).then((meas) => {
                if (
                  !isStakeTrkContinuousRef.current &&
                  meas.edmMode !== 'DR' &&
                  (hadTrk || meas.trackingMode !== 'MANUAL' || meas.prismLocked)
                ) {
                  void drv.releaseAutoTracking();
                }
              });
            }
          } else if (!telemetry.isMeasuring) {
            driverRef.current?.measureSingle();
          }
          break;
        }
        case 'measure_only': {
          if (!telemetry.isMeasuring) {
            playUiBeep(settings.sound);
            const drv = driverRef.current;
            const releaseAfter = activeTab === 'stakeout' && !isStakeTrkContinuousRef.current;
            const hadTrk =
              releaseAfter &&
              telemetry.edmMode !== 'DR' &&
              (telemetry.trackingMode !== 'MANUAL' || telemetry.prismLocked);
            void drv?.measureSingle({holdTrackingRestore: hadTrk}).then((meas) => {
              if (
                releaseAfter &&
                !isStakeTrkContinuousRef.current &&
                meas.edmMode !== 'DR' &&
                (hadTrk || meas.trackingMode !== 'MANUAL' || meas.prismLocked)
              ) {
                void drv.releaseAutoTracking();
              }
            });
          }
          break;
        }
        case 'search_prism': {
          if (!telemetry.s5Verified && connectionMode !== 'simulator') {
            triggerConnectionFeedback(settings.sound, 'info', 'トータルステーション未接続です');
            break;
          }
          if (telemetry.edmMode === 'DR') {
            triggerConnectionFeedback(settings.sound, 'info', 'ノンプリズムモードではサーチできません');
            break;
          }
          searchCancelledRef.current = false;
          triggerConnectionFeedback(settings.sound, 'info', 'プリズムをサーチします');
          driverRef.current?.searchPrism();
          break;
        }
        case 'toggle_tracking': {
          if (telemetry.trackingMode !== 'MANUAL' && telemetry.prismLocked) {
            triggerConnectionFeedback(settings.sound, 'info', 'プリズムロック維持中');
            break;
          }
          const nextMode: TrackingMode =
            connectionMode === 'android_ftconnect'
              ? telemetry.trackingMode === 'MANUAL'
                ? 'AUTOLOCK'
                : 'MANUAL'
              : telemetry.trackingMode === 'AUTOLOCK'
              ? 'FINELOCK'
              : telemetry.trackingMode === 'FINELOCK'
              ? 'MANUAL'
              : 'AUTOLOCK';
          handleSetTrackingMode(nextMode);
          break;
        }
        case 'change_face': {
          const nextFace = telemetry.face === 1 ? 2 : 1;
          triggerConnectionFeedback(settings.sound, 'info', `反転、F${nextFace}`);
          driverRef.current?.changeFace();
          break;
        }
        case 'next_target':
        case 'prev_target': {
          const delta = binding.action === 'next_target' ? 1 : -1;
          playUiBeep(settings.sound);
          if (activeTab === 'stakeout') {
            const pool = stakeoutPoints.filter(
              (p) => Number.isFinite(p.x) && Number.isFinite(p.y)
            );
            if (pool.length > 0) {
              const idx = pool.findIndex((p) => p.id === stakeoutTargetId);
              const nextIdx =
                idx < 0 ? 0 : (idx + delta + pool.length) % pool.length;
              setStakeoutTargetId(pool[nextIdx].id);
            }
          } else {
            setNextPointName((prev) => stepPointName(prev, delta));
          }
          break;
        }
        case 'toggle_tracklight': {
          playUiBeep(settings.sound);
          driverRef.current?.toggleTracklight();
          break;
        }
        case 'toggle_laser': {
          playUiBeep(settings.sound);
          driverRef.current?.toggleLaserPointer();
          break;
        }
        case 'toggle_level': {
          playUiBeep(settings.sound);
          setShowLevelModal((v) => !v);
          break;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    connectionMode,
    settings.shutter,
    settings.defaultTwoFace,
    settings.sound,
    settings.curvatureRefraction,
    activeTab,
    crossSectionScreen,
    crossSectionMode,
    activeFeatureCodes,
    telemetry,
    nextPointName,
    job.points,
    job.station,
    job.scaleFactor,
    ht,
    selectedPrism.constantMm,
    stakeoutTargetId,
    stakeoutPoints,
    handleMeasureAndStore,
    handleCompleteStakeout,
    handleSetTrackingMode,
  ]);

  const isDemo = connectionMode === 'simulator';
  const isFtConnect = connectionMode === 'android_ftconnect';
  const tiltToleranceSec = settings.tiltToleranceSec ?? 30;
  const tiltErrorActive = isTiltExceeded(telemetry, tiltToleranceSec, connectionMode);
  const tiltMagSec = Math.hypot(telemetry.tiltXSec, telemetry.tiltYSec);
  const recentMeasured = nonCrossData.points.filter((p) => p.type === 'measured').slice(-6).reverse();

  const handleMoveStationToPoint = useCallback(
    (pt: SurveyPoint) => {
      navigateToTab('setup', () => {
        const curName = job.station.stationName;
        if (curName && curName !== pt.name) {
          setPrevStationName(curName);
        }
        const prevStPt = job.points.find((p) => p.name === curName);
        const fallbackBs =
          prevStPt && prevStPt.id !== pt.id
            ? prevStPt
            : job.points.find(
                (p) => p.id !== pt.id && p.type !== 'measured' && p.type !== 'cross_section'
              ) ??
              job.points.find((p) => p.id !== pt.id);

        updateActiveJob((prev) => ({
          ...prev,
          station: {
            ...prev.station,
            isOriented: false,
            setupConfirmed: false,
            sessionId: undefined,
            setupAt: undefined,
            method: 'known_backsight',
            stationName: pt.name,
            stationX: pt.x,
            stationY: pt.y,
            stationZ: pt.z,
            backsightName: fallbackBs?.name ?? prev.station.backsightName,
            backsightX: fallbackBs?.x ?? prev.station.backsightX,
            backsightY: fallbackBs?.y ?? prev.station.backsightY,
            backsightZ: fallbackBs?.z ?? prev.station.backsightZ,
          },
        }));
        setPendingVerifyBacksight(null);
        playUiBeep(settings.sound);
        setSetupReturnTab(activeTab === 'setup' || activeTab === 'home' ? 'observe' : activeTab);
      });
    },
    [activeTab, job.points, job.station.stationName, navigateToTab, settings.sound, updateActiveJob]
  );

  const handleEditStationGroup = useCallback(
    (params: RetroactiveStationEditParams) => {
      const preview = recalculateStationGroupInJob(job, {
        ...params,
        ppm: telemetry.ppm,
        curvatureRefraction: settings.curvatureRefraction ?? true,
      });
      updateActiveJob((prev) =>
        recalculateStationGroupInJob(prev, {
          ...params,
          ppm: telemetry.ppm,
          curvatureRefraction: settings.curvatureRefraction ?? true,
        }).job
      );
      playSuccessBeep(settings.sound);
      showConnectionBanner(
        'success',
        `器械点 ${params.newStation.name} に修正しました`,
        params.recalculate
          ? `観測 ${preview.updatedObsCount}件・座標点 ${preview.updatedPointCount}点を再計算しました`
          : '設定のみ更新しました（既存座標は変更なし）'
      );
    },
    [
      job,
      settings.curvatureRefraction,
      settings.sound,
      showConnectionBanner,
      telemetry.ppm,
      updateActiveJob,
    ]
  );

  const handleTurnToPoint = useCallback(
    async (pt: SurveyPoint): Promise<boolean> => {
      const {azimuthRad, hd} = calcAzimuthAndDist(
        job.station.stationX,
        job.station.stationY,
        job.station.stationZ,
        pt.x,
        pt.y,
        pt.z
      );
      if (hd < 0.001) {
        playErrorBeep(settings.sound);
        return false;
      }
      const targetHaRad = normalizeRad(azimuthRad - job.station.backsightZeroOffsetRad);
      const reqVd = pt.z + ht - (job.station.stationZ + job.station.hi);
      const groundHd = hd / (job.scaleFactor > 0 ? job.scaleFactor : 1);
      const targetVaRad = normalizeRad(Math.atan2(groundHd, reqVd));
      playUiBeep(settings.sound);
      const ok = (await driverRef.current?.turnToAngles(targetHaRad, targetVaRad)) ?? false;
      if (!ok) {
        playErrorBeep(settings.sound);
      }
      return ok;
    },
    [
      job.station.stationX,
      job.station.stationY,
      job.station.stationZ,
      job.station.hi,
      job.station.backsightZeroOffsetRad,
      job.scaleFactor,
      ht,
      settings.sound,
    ]
  );

  const handleCancelMeasure = useCallback((silent?: boolean) => {
    driverRef.current?.cancelMeasure(Boolean(silent));
    if (!silent) {
      playUiBeep(settingsRef.current.sound);
    }
  }, []);

  const handleMeasureSingle = useCallback(async (options?: {holdTrackingRestore?: boolean}) => {
    const driver = driverRef.current!;
    const startEpoch = obsAbortEpochRef.current;
    setActiveObsCount((c) => c + 1);
    try {
      const meas = await driver.measureSingle(options);
      if (obsAbortEpochRef.current !== startEpoch) {
        return {...meas, lastMeasureError: '観測を中止しました'};
      }
      return meas;
    } finally {
      setActiveObsCount((c) => Math.max(0, c - 1));
    }
  }, []);

  const handleSearchPrism = useCallback(async (): Promise<boolean> => {
    const driver = driverRef.current;
    if (!driver) return false;
    const startEpoch = obsAbortEpochRef.current;
    setActiveObsCount((c) => c + 1);
    try {
      const ok = await driver.searchPrism();
      if (obsAbortEpochRef.current !== startEpoch) return false;
      if (ok) {
        triggerPrismLockFeedback(settingsRef.current.sound, 'プリズムをキャッチしました');
      }
      return ok;
    } finally {
      setActiveObsCount((c) => Math.max(0, c - 1));
    }
  }, []);

  const handleCancelSearch = useCallback(() => {
    searchCancelledRef.current = true;
    driverRef.current?.cancelSearch();
    playUiBeep(settingsRef.current.sound);
  }, []);

  const handleStartTrkContinuous = useCallback((onShot: (t: S5Telemetry) => void) => {
    isStakeTrkContinuousRef.current = true;
    return driverRef.current!.startTrkContinuous(onShot);
  }, []);

  const handleStopTrkContinuous = useCallback(() => {
    isStakeTrkContinuousRef.current = false;
    return driverRef.current!.stopTrkContinuous();
  }, []);

  const handleRemoteObserve = useCallback(async (): Promise<string | null> => {
    const driver = driverRef.current;
    if (!driver) return null;
    const isRadialCrossActive =
      activeTab === 'cross_section' &&
      crossSectionScreen === 'work' &&
      crossSectionMode === 'radial_cross';
    if (activeTab === 'observe' || isRadialCrossActive) {
      const rawName =
        nextPointName.trim() || `P${String(recentMeasured.length + 1).padStart(3, '0')}`;
      const resolvedName =
        settings.avoidDuplicatePointName ?? true
          ? resolveUniquePointName(rawName, job.points, 1, job.observations).name
          : rawName;
      const stored = await handleMeasureAndStore({
        pointName: resolvedName,
        code: activeFeatureCodes[0] ?? '境界',
        twoFace: false,
        decrementName: false,
        dimension: '3D',
        pattern: 'パターン1',
        obsMode: 'SD',
      });
      if (!stored) return null;
      return `${stored.targetName} を記録しました (SD ${fmtDist(stored.sd)}m)`;
    }
    const startEpoch = obsAbortEpochRef.current;
    const isStakeSingle = activeTab === 'stakeout' && !isStakeTrkContinuousRef.current;
    const startTel = driver.getTelemetry();
    const hadTrk =
      isStakeSingle &&
      startTel.edmMode !== 'DR' &&
      (startTel.trackingMode !== 'MANUAL' || startTel.prismLocked);
    const res = await handleMeasureSingle();
    if (
      isStakeSingle &&
      !isStakeTrkContinuousRef.current &&
      res.edmMode !== 'DR' &&
      (hadTrk || res.trackingMode !== 'MANUAL' || res.prismLocked)
    ) {
      await driver.releaseAutoTracking();
    }
    if (obsAbortEpochRef.current !== startEpoch) return null;
    if (res.lastMeasureError) {
      if (!res.lastMeasureError.includes('中止') && !res.lastMeasureError.includes('停止')) {
        playErrorBeep(settings.sound);
      }
      return null;
    }
    playSuccessBeep(settings.sound);
    return `測距完了 SD ${fmtDist(res.sd)}m · HD ${fmtDist(res.hd)}m`;
  }, [
    activeFeatureCodes,
    activeTab,
    crossSectionMode,
    crossSectionScreen,
    handleMeasureAndStore,
    handleMeasureSingle,
    job.observations,
    job.points,
    nextPointName,
    recentMeasured.length,
    settings.avoidDuplicatePointName,
    settings.sound,
  ]);

  const handleOpenCameraForPoint = useCallback(
    (pt: SurveyPoint, returnTo?: AppTab) => {
      navigateToTab('camera', () => {
        playUiBeep(settings.sound);
        setCameraTargetPoint(pt);
        setCameraAutoCapture(true);
        setCameraReturnTab(
          returnTo ?? (activeTab === 'camera' || activeTab === 'home' ? 'map' : activeTab)
        );
      });
    },
    [activeTab, navigateToTab, settings.sound]
  );

  const handleUnlinkPointPhotos = useCallback(
    (pt: SurveyPoint) => {
      updateActiveJob((prev) => ({
        ...prev,
        photos: prev.photos.map((ph) =>
          ph.pointId === pt.id || ph.pointName === pt.name
            ? {...ph, pointId: undefined, pointName: undefined}
            : ph
        ),
      }));
      playUiBeep(settings.sound);
    },
    [settings.sound, updateActiveJob]
  );

  const gisLayers = gisLayersByJob[job.id] ?? [];

  const handleAddGisLayer = useCallback(
    (layer: GisLayer) => {
      loadedGisJobsRef.current.add(job.id);
      setGisLayersByJob((prev) => {
        const nextList = [...(prev[job.id] ?? []), layer];
        saveJobGisLayersToIdb(job.id, nextList);
        return {...prev, [job.id]: nextList};
      });
      playSuccessBeep(settings.sound);
    },
    [job.id, settings.sound]
  );

  const handleUpdateGisLayer = useCallback(
    (layerId: string, patch: Partial<GisLayer>) => {
      setGisLayersByJob((prev) => {
        const list = prev[job.id] ?? [];
        const nextList = list.map((l) => (l.id === layerId ? {...l, ...patch} : l));
        saveJobGisLayersToIdb(job.id, nextList);
        return {...prev, [job.id]: nextList};
      });
    },
    [job.id]
  );

  const handleDeleteGisLayer = useCallback(
    (layerId: string) => {
      unregisterPmtilesLayer(layerId);
      deletePmtilesBlobFromIdb(layerId);
      setGisLayersByJob((prev) => {
        const list = prev[job.id] ?? [];
        const nextList = list.filter((l) => l.id !== layerId);
        saveJobGisLayersToIdb(job.id, nextList);
        return {...prev, [job.id]: nextList};
      });
      playUiBeep(settings.sound);
    },
    [job.id, settings.sound]
  );

  const handleImportGisKnownPoints = useCallback(
    (layer: GisLayer): number => {
      const pointFeats = layer.features.filter((f) => f.geometryType === 'Point');
      const sourceFeats = pointFeats.length > 0 ? pointFeats : layer.features;
      const nowIso = new Date().toISOString();
      const baseTs = Date.now();
      const candidates = sourceFeats.map((f, idx) => {
        const base = gisFeatureToSurveyPoint(f, {pointType: 'control'});
        return {
          ...base,
          id: `gis_pt_${baseTs}_${idx}`,
          createdAt: nowIso,
        } satisfies SurveyPoint;
      });

      const existing = job.points;
      const toAdd: SurveyPoint[] = [];
      for (const c of candidates) {
        const dup =
          existing.some(
            (p) =>
              p.name === c.name && Math.hypot(p.x - c.x, p.y - c.y) < 0.005
          ) ||
          toAdd.some(
            (p) =>
              p.name === c.name && Math.hypot(p.x - c.x, p.y - c.y) < 0.005
          );
        if (!dup) toAdd.push(c);
      }

      if (toAdd.length > 0) {
        updateActiveJob((prev) => ({
          ...prev,
          points: [...prev.points, ...toAdd],
        }));
        playSuccessBeep(settings.sound);
      }
      return toAdd.length;
    },
    [job.points, settings.sound, updateActiveJob]
  );

  const handlePromoteGisPoint = useCallback(
    (
      ptData: Omit<SurveyPoint, 'id' | 'createdAt'>,
      action: 'register' | 'station' | 'backsight'
    ): SurveyPoint => {
      const existing = job.points.find(
        (p) =>
          p.name === ptData.name &&
          Math.hypot(p.x - ptData.x, p.y - ptData.y) < 0.005
      );
      const saved: SurveyPoint =
        existing ?? {
          ...ptData,
          id: `gis_pt_${Date.now()}`,
          createdAt: new Date().toISOString(),
        };

      if (action === 'station') {
        const curName = job.station.stationName;
        if (curName && curName !== saved.name) {
          setPrevStationName(curName);
        }
        const prevStPt = job.points.find((p) => p.name === curName);
        const fallbackBs =
          prevStPt && prevStPt.id !== saved.id
            ? prevStPt
            : job.points.find(
                (p) => p.id !== saved.id && p.type !== 'measured' && p.type !== 'cross_section'
              ) ??
              job.points.find((p) => p.id !== saved.id);

        updateActiveJob((prev) => ({
          ...prev,
          points: existing ? prev.points : [...prev.points, saved],
          station: {
            ...prev.station,
            isOriented: false,
            setupConfirmed: false,
            sessionId: undefined,
            setupAt: undefined,
            method: 'known_backsight',
            stationName: saved.name,
            stationX: saved.x,
            stationY: saved.y,
            stationZ: saved.z,
            backsightName: fallbackBs?.name ?? prev.station.backsightName,
            backsightX: fallbackBs?.x ?? prev.station.backsightX,
            backsightY: fallbackBs?.y ?? prev.station.backsightY,
            backsightZ: fallbackBs?.z ?? prev.station.backsightZ,
          },
        }));
        playUiBeep(settings.sound);
        if (activeTab !== 'setup') {
          setSetupReturnTab(activeTab === 'home' ? 'map' : activeTab);
          setActiveTab('setup');
        }
      } else if (action === 'backsight') {
        updateActiveJob((prev) => ({
          ...prev,
          points: existing ? prev.points : [...prev.points, saved],
          station: {
            ...prev.station,
            backsightName: saved.name,
            backsightX: saved.x,
            backsightY: saved.y,
            backsightZ: saved.z,
          },
        }));
        playUiBeep(settings.sound);
        if (activeTab !== 'setup') {
          setSetupReturnTab(activeTab === 'home' ? 'map' : activeTab);
          setActiveTab('setup');
        }
      } else {
        if (!existing) {
          updateActiveJob((prev) => ({
            ...prev,
            points: [...prev.points, saved],
          }));
        }
        playSuccessBeep(settings.sound);
      }

      return saved;
    },
    [activeTab, job.points, job.station.stationName, settings.sound, updateActiveJob]
  );

  const showHardwareBar = HARDWARE_BAR_TABS.has(activeTab);

  return (
    <div className="relative h-[100dvh] w-full flex flex-col overflow-hidden bg-[#F6F5F0] text-slate-950">

      {/* Overlay Top Alert / Status Banners directly over Header Bar (never shrinks workspace) */}
      {activeTab !== 'cogo' &&
        (connectionBanner ||
          importTileDl ||
          (pinSettingsHintOpen &&
            TrimbleS5Driver.isAndroidNative() &&
            !isScreenPinned) ||
          (activeTab !== 'plane_table' &&
            (tiltErrorActive || telemetry.lastWarning))) && (
          <div className="pointer-events-none absolute top-0 left-0 right-0 z-40 flex flex-col pt-safe">
            {/* Automatic Offline Map Download Banner (on SIMA / Coordinate Import) */}
            {importTileDl && (
              <div
                role="status"
                className={`pointer-events-auto px-3 py-1.5 border-b flex items-center justify-between gap-2 text-xs font-extrabold shadow-md ${
                  importTileDl.active
                    ? 'bg-sky-700/95 text-white border-sky-900'
                    : 'bg-emerald-700/95 text-white border-emerald-900'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Download className={`w-4 h-4 shrink-0 ${importTileDl.active ? 'animate-bounce' : ''}`} />
                  <span className="truncate">
                    {importTileDl.active
                      ? importTileDl.progress
                        ? `オフライン地図保存中 (${importTileDl.progress.layerIndex}/${importTileDl.progress.layerTotal}: ${
                            importTileDl.progress.mapType === 'gsi_photo'
                              ? '地理院航空写真'
                              : importTileDl.progress.mapType === 'gsi_std'
                              ? '地理院標準地図'
                              : '地理院淡色地図'
                          } ${importTileDl.progress.done}/${importTileDl.progress.total})`
                        : 'オフライン用 地理院地図・航空写真をダウンロード準備中...'
                      : importTileDl.summary}
                  </span>
                </div>
                {importTileDl.active ? (
                  <button
                    type="button"
                    onClick={() => {
                      importTileAbortRef.current?.abort();
                      setImportTileDl(null);
                    }}
                    className="px-2 py-0.5 rounded bg-white/20 hover:bg-white/30 text-white text-[11px] font-extrabold shrink-0"
                  >
                    中断
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setImportTileDl(null)}
                    aria-label="閉じる"
                    className="p-1 rounded-md bg-white/15 hover:bg-white/25 text-white shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* Bluetooth / TS Connection Status Banner (visible on Home and all sub-screens) */}
            {connectionBanner && (
              <div
                role="status"
                className={`pointer-events-auto px-3 py-1.5 border-b flex items-center justify-between gap-2 text-xs font-extrabold shadow-md ${
                  connectionBanner.variant === 'success'
                    ? 'bg-emerald-600/95 text-white border-emerald-800'
                    : connectionBanner.variant === 'error'
                    ? 'bg-red-600/95 text-white border-red-800'
                    : 'bg-sky-600/95 text-white border-sky-800'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {connectionBanner.variant === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-100" />
                  ) : connectionBanner.variant === 'error' ? (
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-200" />
                  ) : (
                    <Bluetooth className="w-4 h-4 shrink-0 text-sky-100" />
                  )}
                  <div className="min-w-0 truncate">
                    <span>{connectionBanner.title}</span>
                    {connectionBanner.detail && (
                      <span className="ml-1.5 font-semibold opacity-95">
                        — {connectionBanner.detail}
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setConnectionBanner(null)}
                  aria-label="閉じる"
                  className="p-1 rounded-md bg-white/15 hover:bg-white/25 text-white shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Android Screen Pinning Permission / Settings Guidance Banner */}
            {pinSettingsHintOpen &&
              TrimbleS5Driver.isAndroidNative() &&
              !isScreenPinned && (
              <div
                role="status"
                className="pointer-events-auto bg-amber-500/95 text-slate-950 px-3 py-2 border-b border-amber-700 flex items-center justify-between gap-2 text-xs font-extrabold shadow-md"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Pin className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    画面固定が開始できませんでした — Androidの「設定 ＞ セキュリティ ＞ 画面の固定」をONにしてください
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleOpenScreenPinSettings}
                    className="px-2.5 py-1 rounded-md bg-slate-950 text-white hover:bg-slate-800 text-[11px] font-extrabold whitespace-nowrap"
                  >
                    Android設定を開く
                  </button>
                  <button
                    type="button"
                    onClick={() => setPinSettingsHintOpen(false)}
                    aria-label="閉じる"
                    className="p-1 rounded-md bg-black/10 hover:bg-black/20 text-slate-950 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Global Tilt / Level Error Alert Banner (both FTConnect & Direct SLIP) */}
            {activeTab !== 'plane_table' && tiltErrorActive && (
              <div
                role="alert"
                className="pointer-events-auto bg-red-600/95 text-white px-3 py-2 border-b border-red-800 flex items-center justify-between gap-2 text-xs font-extrabold shadow-md"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-200" />
                  <span className="truncate">
                    {isFtConnect
                      ? `チルトエラー: ${telemetry.lastWarning || '設定範囲外を検出しました — 本体を整準してください'}`
                      : `チルトエラー: 傾斜 ${formatTiltDMS(tiltMagSec, false)} (許容 ±${formatTiltDMS(tiltToleranceSec, false)} 超過${
                          telemetry.tiltOutOfRange ? ' · 補償範囲外' : ''
                        })`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      playUiBeep(settings.sound);
                      setShowLevelModal(true);
                    }}
                    className="px-2 py-1 rounded-md bg-white/20 hover:bg-white/30 text-white text-[11px] font-extrabold whitespace-nowrap"
                  >
                    詳細
                  </button>
                  {isFtConnect && (
                    <>
                      <button
                        type="button"
                        onClick={handleOpenFtConnect}
                        className="px-2 py-1 rounded-md bg-sky-700 hover:bg-sky-800 text-white text-[11px] font-extrabold whitespace-nowrap"
                      >
                        気泡管を開く
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          playUiBeep(settings.sound);
                          driverRef.current?.clearTiltAlert();
                        }}
                        className="px-2.5 py-1 rounded-md bg-white text-red-700 hover:bg-red-50 text-[11px] font-extrabold whitespace-nowrap"
                      >
                        確認・解除
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Global Hardware / Command Warning Alert Banner */}
            {activeTab !== 'plane_table' && !tiltErrorActive && telemetry.lastWarning && (
              <div
                role="alert"
                className="pointer-events-auto bg-amber-600/95 text-white px-3 py-2 border-b border-amber-800 flex items-center justify-between gap-2 text-xs font-extrabold shadow-md"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-100" />
                  <span className="truncate">{telemetry.lastWarning}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      playUiBeep(settings.sound);
                      navigateToTab('settings');
                    }}
                    className="px-2 py-1 rounded-md bg-white/20 hover:bg-white/30 text-white text-[11px] font-extrabold whitespace-nowrap"
                  >
                    接続/ログ
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playUiBeep(settings.sound);
                      driverRef.current?.clearWarning();
                    }}
                    className="px-2 py-1 rounded-md bg-white text-amber-900 hover:bg-amber-50 text-[11px] font-extrabold whitespace-nowrap"
                  >
                    閉じる
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

      {/* Persistent FIELD-POCKET TopBar on all sub-screens except full-screen plane_table */}
      {activeTab !== 'home' && activeTab !== 'plane_table' && (
        <FieldPocketTopBar
          title={TAB_TITLES[activeTab]}
          jobName={job.name}
          leftIcon="home"
          isScreenPinned={isScreenPinned}
          onLeftLongPress={handleToggleScreenPinning}
          topNotice={topNotice}
          onDismissTopNotice={() => showTopNotice(null)}
          station={activeTab === 'map' || activeTab === 'cogo' ? undefined : job.station}
          onStationClick={
            activeTab === 'map' || activeTab === 'cogo'
              ? undefined
              : () => {
                  executeWithObsGuard('器械点・後視点の確認', () => {
                    playUiBeep(settings.sound);
                    setStationConfirmOpen(true);
                  });
                }
          }
          onLeftClick={() => {
            playUiBeep(settings.sound);
            navigateToTab('home');
          }}
          rightBadge={
            activeTab === 'cogo' ||
            (activeTab === 'map' && !showHardwareBar && !mapReturnTab && !mapReturnPointVisibility) ? undefined : (
              <div className="flex items-center gap-1 shrink-0">
                {activeTab === 'map' && (mapReturnTab || mapReturnPointVisibility) && (
                  <button
                    type="button"
                    onClick={handleReturnFromMap}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {mapReturnPointVisibility
                        ? '座標選択へ戻る'
                        : mapReturnTab === 'browse'
                        ? 'データ管理へ'
                        : mapReturnTab === 'jobs'
                        ? '現場管理へ'
                        : mapReturnTab === 'settings'
                        ? '設定へ'
                        : '戻る'}
                    </span>
                  </button>
                )}
                {activeTab !== 'map' && (
                  <button
                    type="button"
                    onClick={handleOpenFtConnect}
                    title="FTConnectを開く（気泡管）"
                    aria-label="FTConnectを開く"
                    className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg border border-sky-400 bg-sky-50 hover:bg-sky-100 flex items-center justify-center shrink-0 transition-colors"
                  >
                    <svg viewBox="0 0 22 22" className="w-6 h-6 sm:w-7 sm:h-7 shrink-0" aria-hidden="true">
                      <circle cx="11" cy="11" r="9" fill="#ECFDF5" stroke="#0369A1" strokeWidth="1.7" />
                      <circle cx="11" cy="11" r="5" fill="#FFFFFF" stroke="#0284C7" strokeWidth="1.2" />
                      <path d="M11 2V5M11 17V20M2 11H5M17 11H20" stroke="#0369A1" strokeWidth="1.2" strokeLinecap="round" />
                      <circle cx="11" cy="11" r="2.8" fill="#10B981" stroke="#047857" strokeWidth="0.9" />
                      <circle cx="10.1" cy="10.1" r="0.9" fill="#FFFFFF" fillOpacity="0.85" />
                    </svg>
                  </button>
                )}
                {showHardwareBar ? (
                  <TargetBadgeButton
                    selectedPrism={selectedPrism}
                    compact
                    onClick={() => {
                      playUiBeep(settings.sound);
                      setShowTargetModal(true);
                    }}
                  />
                ) : activeTab === 'settings' && settingsReturnTab ? (
                  <button
                    type="button"
                    onClick={handleReturnFromSettings}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {settingsReturnTab === 'cross_section' && crossSectionScreen === 'work'
                        ? crossSectionMode === 'radial_cross'
                          ? '放射横断へ戻る'
                          : crossSectionMode === 'longitudinal'
                          ? '縦断へ戻る'
                          : '横断へ戻る'
                        : `${TAB_TITLES[settingsReturnTab] ?? '元の画面'}へ戻る`}
                    </span>
                  </button>
                ) : activeTab === 'settings' ? (
                  <span
                    aria-hidden="true"
                    className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-amber-100 border border-amber-300 text-amber-800 flex items-center justify-center shrink-0 pointer-events-none"
                  >
                    <Settings className="w-5 h-5 sm:w-6 sm:h-6" />
                  </span>
                ) : activeTab !== 'map' ? (
                  <button
                    type="button"
                    onClick={() => {
                      playUiBeep(settings.sound);
                      navigateToTab('settings');
                    }}
                    aria-label="設定・接続"
                    title="設定・接続"
                    className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg flex items-center justify-center text-slate-700 hover:bg-amber-100 hover:text-slate-950 transition-colors shrink-0"
                  >
                    <Settings className="w-5 h-5 sm:w-6 sm:h-6" />
                  </button>
                ) : null}
              </div>
            )
          }
        />
      )}

      {/* Main Content View */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
        <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {activeTab === 'home' && (
          <HomeTileMenu
            jobName={job.name}
            station={job.station}
            telemetry={telemetry}
            connectionMode={connectionMode}
            connectionState={connectionState}
            isAndroidApp={TrimbleS5Driver.isAndroidNative()}
            pointCount={job.points.length}
            obsCount={job.observations.length}
            photoCount={job.photos.length}
            lastActiveTab={lastActiveTab}
            isScreenPinned={isScreenPinned}
            onToggleScreenPinning={handleToggleScreenPinning}
            onOpenFtConnect={handleOpenFtConnect}
            onStationClick={() => {
              playUiBeep(settings.sound);
              setStationConfirmOpen(true);
            }}
            onConnectTs={() => {
              playUiBeep(settings.sound);
              handleOpenSettingsSection('ts');
            }}
            onSelectTab={(tab) => {
              playUiBeep(settings.sound);
              if (tab === 'tie') {
                setInspectSubTab('tie');
                setActiveTab('inspect');
                return;
              }
              if (tab === 'camera') {
                setCameraTargetPoint(null);
                setCameraAutoCapture(false);
                setCameraReturnTab('home');
              }
              if (tab === 'setup') {
                setSetupReturnTab('observe');
              }
              if (tab === 'cross_section') {
                setCrossSectionScreen('hub');
              }
              setActiveTab(tab);
            }}
          />
        )}

        {activeTab === 'jobs' && (
          <JobsManagerPanel
            jobs={jobs}
            activeJobId={job.id}
            onSelectJob={(id) => {
              setActiveJobId(id);
              setMapFocusSeq((s) => s + 1);
              setActiveTab('home');
            }}
            onCreateJob={(name, zone, sf) => {
              const newId = `job_${Date.now()}`;
              const created = createEmptyJob(name, newId, zone);
              if (typeof sf === 'number' && Number.isFinite(sf) && sf > 0) {
                created.scaleFactor = sf;
              }
              setJobs((prev) => [created, ...prev]);
              setActiveJobId(newId);
              setMapFocusSeq((s) => s + 1);
              setStakeoutTargetId(null);
              setNextPointName(settings.defaultObsPointName?.trim() || 'P101');
              setActiveTab('home');
            }}
            onDeleteJob={(id) => {
              if (jobs.length <= 1) return;
              setJobs((prev) => {
                const filtered = prev.filter((j) => j.id !== id);
                if (activeJobId === id && filtered[0]) {
                  setActiveJobId(filtered[0].id);
                  setMapFocusSeq((s) => s + 1);
                }
                return filtered;
              });
            }}
            onUpdateJobMeta={(jobId, patch) =>
              setJobs((prev) => prev.map((j) => (j.id === jobId ? {...j, ...patch} : j)))
            }
            onOpenStationSetup={() => {
              setSetupReturnTab('jobs');
              setActiveTab('setup');
            }}
            onAddSampleJob={() => {
              const newId = `job_height_align_${Date.now()}`;
              const sample = createHeightAlignSampleJob(newId);
              setJobs((prev) => [sample, ...prev]);
              setActiveJobId(newId);
              setMapFocusSeq((s) => s + 1);
              setStakeoutTargetId(null);
            }}
          />
        )}

        {activeTab === 'observe' && (
          <MeasureTopoPanel
            jobName={job.name}
            obsDate={job.obsDate}
            weather={job.weather}
            points={nonCrossData.points}
            allPointsForNaming={job.points}
            totalPointCount={job.points.length}
            hiddenPointCount={hiddenPointCount}
            onOpenPointVisibility={() => setPointVisibilityOpen(true)}
            lines={visibleLines}
            memos={job.memos ?? []}
            structures={job.structures ?? []}
            telemetry={telemetry}
            simPrism={simPrism}
            station={job.station}
            stationHistory={job.stationHistory ?? []}
            scaleFactor={job.scaleFactor}
            selectedPrism={selectedPrism}
            ht={ht}
            htUnset={htUnset}
            nextPointName={nextPointName}
            recentPoints={recentMeasured}
            observations={nonCrossData.observations}
            coordDecimals={settings.coordDecimals}
            defaultTwoFace={settings.defaultTwoFace}
            twoFaceToleranceSec={settings.twoFaceToleranceSec}
            tiltToleranceSec={tiltToleranceSec}
            showElectronicLevel={!isFtConnect}
            isFtConnect={isFtConnect}
            onOpenElectronicLevel={() => {
              playUiBeep(settings.sound);
              setShowLevelModal(true);
            }}
            shutterConfig={settings.shutter}
            isSimulator={isDemo}
            zone={job.zone}
            pointPrefixPresets={activePointPrefixPresets}
            featureCodes={activeFeatureCodes}
            boundaryMarkerPresets={activeBoundaryMarkerPresets}
            codePrefixLinks={settings.codePrefixLinks ?? {}}
            linkCodePrefixEnabled={settings.linkCodePrefixEnabled ?? true}
            defaultObsPointName={settings.defaultObsPointName ?? 'P101'}
            perPrefixNumbering={settings.perPrefixNumbering ?? true}
            avoidDuplicatePointName={settings.avoidDuplicatePointName ?? true}
            onChangeCodePrefixLinks={(links) =>
              setSettings((prev) => ({...prev, codePrefixLinks: links}))
            }
            onChangeLinkCodePrefixEnabled={(enabled) =>
              setSettings((prev) => ({...prev, linkCodePrefixEnabled: enabled}))
            }
            onChangePerPrefixNumbering={(enabled) =>
              setSettings((prev) => ({...prev, perPrefixNumbering: enabled}))
            }
            onChangeAvoidDuplicatePointName={(enabled) =>
              setSettings((prev) => ({...prev, avoidDuplicatePointName: enabled}))
            }
            curvatureRefraction={settings.curvatureRefraction ?? true}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) =>
              setSettings((prev) => ({...prev, backgroundMap: bg}))
            }
            mapOverlay={job.mapOverlay}
            onChangeHt={handleChangeHt}
            onChangeNextPointName={setNextPointName}
            onSetEdmMode={handleSetEdmMode}
            onHSetZero={handleHSetZero}
            onOpenStationSetup={() =>
              navigateToTab('setup', () => setSetupReturnTab('observe'))
            }
            onOpenTargetConfig={() => {
              playUiBeep(settings.sound);
              setShowTargetModal(true);
            }}
            onMoveStation={() =>
              navigateToTab('setup', () => {
                setPrevStationName(job.station.stationName);
                playUiBeep(settings.sound);
                setSetupReturnTab('observe');
              })
            }
            onMoveStationToPoint={handleMoveStationToPoint}
            onMoveSimPrism={(x, y) => driverRef.current?.moveSimPrism(x, y)}
            photos={job.photos}
            onOpenCamera={() =>
              navigateToTab('camera', () => {
                setCameraTargetPoint(null);
                setCameraAutoCapture(false);
                setCameraReturnTab('observe');
              })
            }
            onOpenCameraForPoint={(pt) => handleOpenCameraForPoint(pt, 'observe')}
            onUnlinkPointPhotos={handleUnlinkPointPhotos}
            onTurnToPoint={handleTurnToPoint}
            obsResultAutoClose1s={!!settings.obsResultAutoClose1s}
            onChangeObsResultAutoClose1s={(val) =>
              setSettings((prev) => ({...prev, obsResultAutoClose1s: val}))
            }
            onPreviewMeasure={handlePreviewMeasure}
            onMeasureAndStore={handleMeasureAndStore}
            getLatestTelemetry={() => driverRef.current!.getTelemetry()}
            onUndoMeasuredObs={handleUndoMeasuredObs}
            onDeletePoint={(id) =>
              updateActiveJob((prev) => ({
                ...prev,
                points: prev.points.filter((p) => p.id !== id),
                observations: prev.observations.filter((o) => o.pointId !== id),
                hiddenPointIds: (prev.hiddenPointIds ?? []).filter((hid) => hid !== id),
                stakeoutHiddenPointIds: (prev.stakeoutHiddenPointIds ?? []).filter(
                  (hid) => hid !== id
                ),
              }))
            }
            onDeleteObservation={(obsId) =>
              updateActiveJob((prev) => ({
                ...prev,
                observations: prev.observations.filter((o) => o.id !== obsId),
              }))
            }
            onEditStationGroup={handleEditStationGroup}
            onCancelMeasure={handleCancelMeasure}
            onReleaseTracking={handleReleaseTracking}
            verifyBacksight={activeVerifyBacksight}
            onSkipVerifyBacksight={handleSkipVerifyBacksight}
            onShowTopNotice={showTopNotice}
          />
        )}

        {activeTab === 'fieldbook' && (
          <ElectronicFieldbookPanel
            jobId={job.id}
            points={nonCrossData.points}
            lines={visibleLines}
            station={job.station}
            stationHistory={job.stationHistory ?? []}
            telemetry={telemetry}
            simPrism={simPrism}
            rounds={job.rounds ?? []}
            scaleFactor={job.scaleFactor}
            selectedPrism={selectedPrism}
            ht={ht}
            htUnset={htUnset}
            twoFaceToleranceSec={settings.twoFaceToleranceSec}
            obsResultAutoClose1s={!!settings.obsResultAutoClose1s}
            isSimulator={isDemo}
            zone={job.zone}
            pointPrefixPresets={activePointPrefixPresets}
            defaultTargetName={settings.defaultFieldbookPointName?.trim() || 'T-1'}
            curvatureRefraction={settings.curvatureRefraction ?? true}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) =>
              setSettings((prev) => ({...prev, backgroundMap: bg}))
            }
            mapOverlay={job.mapOverlay}
            onMeasureSingle={handleMeasureSingle}
            onChangeFace={() => driverRef.current!.changeFace()}
            getLatestTelemetry={() => driverRef.current!.getTelemetry()}
            onOpenStationSetup={() =>
              navigateToTab('setup', () => setSetupReturnTab('fieldbook'))
            }
            obsAbortSeq={obsAbortSeq}
            onObservingChange={setFieldbookObsBusy}
            onRequestInternalNav={executeWithObsGuard}
            onSaveRoundRecord={(rec: RoundObservationRecord) => {
              updateActiveJob((prev) => ({
                ...prev,
                rounds: [
                  {
                    ...rec,
                    stationSessionId: rec.stationSessionId ?? prev.station.sessionId,
                    backsightName: rec.backsightName ?? prev.station.backsightName,
                  },
                  ...(prev.rounds ?? []),
                ],
              }));
              playSuccessBeep(settings.sound);
            }}
            onPreviewSinglePoint={handlePreviewMeasure}
            onStoreSinglePoint={handleMeasureAndStore}
            onMoveSimPrism={(x, y) => driverRef.current?.moveSimPrism(x, y)}
            observations={nonCrossData.observations}
            onTurnToPoint={handleTurnToPoint}
            onCancelMeasure={handleCancelMeasure}
            verifyBacksight={activeVerifyBacksight}
            onCompleteVerifyBacksight={handleCompleteVerifyBacksight}
            onSkipVerifyBacksight={handleSkipVerifyBacksight}
            onShowTopNotice={showTopNotice}
          />
        )}

        {activeTab === 'cross_section' && (
          <CrossSectionPanel
            jobName={job.name}
            points={visiblePoints}
            allPointsForNaming={job.points}
            totalPointCount={job.points.length}
            hiddenPointCount={hiddenPointCount}
            showHashPoints={Boolean(job.showHashPoints)}
            onOpenPointVisibility={() => setPointVisibilityOpen(true)}
            lines={visibleLines}
            memos={job.memos}
            structures={job.structures}
            observations={job.observations}
            station={job.station}
            stationHistory={job.stationHistory ?? []}
            telemetry={telemetry}
            simPrism={simPrism}
            scaleFactor={job.scaleFactor}
            selectedPrism={selectedPrism}
            ht={ht}
            htUnset={htUnset}
            nextPointName={nextPointName}
            recentPoints={recentMeasured}
            coordDecimals={settings.coordDecimals}
            defaultTwoFace={settings.defaultTwoFace}
            twoFaceToleranceSec={settings.twoFaceToleranceSec}
            tiltToleranceSec={tiltToleranceSec}
            showElectronicLevel={!isFtConnect}
            isFtConnect={isFtConnect}
            onOpenElectronicLevel={() => {
              playUiBeep(settings.sound);
              setShowLevelModal(true);
            }}
            obsResultAutoClose1s={!!settings.obsResultAutoClose1s}
            onChangeObsResultAutoClose1s={(val) =>
              setSettings((prev) => ({...prev, obsResultAutoClose1s: val}))
            }
            shutterConfig={settings.shutter}
            records={job.crossSections ?? []}
            isSimulator={isDemo}
            zone={job.zone}
            pointPrefixPresets={activePointPrefixPresets}
            featureCodes={activeFeatureCodes}
            codePrefixLinks={settings.codePrefixLinks ?? {}}
            linkCodePrefixEnabled={settings.linkCodePrefixEnabled ?? true}
            defaultObsPointName={settings.defaultObsPointName ?? 'P101'}
            perPrefixNumbering={settings.perPrefixNumbering ?? true}
            avoidDuplicatePointName={settings.avoidDuplicatePointName ?? true}
            onChangeCodePrefixLinks={(links) =>
              setSettings((prev) => ({...prev, codePrefixLinks: links}))
            }
            onChangeLinkCodePrefixEnabled={(enabled) =>
              setSettings((prev) => ({...prev, linkCodePrefixEnabled: enabled}))
            }
            onChangePerPrefixNumbering={(enabled) =>
              setSettings((prev) => ({...prev, perPrefixNumbering: enabled}))
            }
            onChangeAvoidDuplicatePointName={(enabled) =>
              setSettings((prev) => ({...prev, avoidDuplicatePointName: enabled}))
            }
            radialPointKinds={activeRadialPointKinds}
            defaultSampleName={settings.defaultCrossSectionName?.trim() || 'C1'}
            curvatureRefraction={settings.curvatureRefraction ?? true}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) =>
              setSettings((prev) => ({...prev, backgroundMap: bg}))
            }
            mapOverlay={job.mapOverlay}
            onChangeHt={handleChangeHt}
            onChangeNextPointName={setNextPointName}
            onSetEdmMode={handleSetEdmMode}
            onHSetZero={handleHSetZero}
            onMoveSimPrism={(x, y, z) => driverRef.current?.moveSimPrism(x, y, z)}
            onTurnToPoint={handleTurnToPoint}
            onMeasureSingle={handleMeasureSingle}
            onPreviewMeasure={handlePreviewMeasure}
            onMeasureAndStore={handleMeasureAndStore}
            getLatestTelemetry={() => driverRef.current!.getTelemetry()}
            onUndoMeasuredObs={handleUndoMeasuredObs}
            onDeletePoint={(id) =>
              updateActiveJob((prev) => ({
                ...prev,
                points: prev.points.filter((p) => p.id !== id),
                observations: prev.observations.filter((o) => o.pointId !== id),
                hiddenPointIds: (prev.hiddenPointIds ?? []).filter((hid) => hid !== id),
                stakeoutHiddenPointIds: (prev.stakeoutHiddenPointIds ?? []).filter(
                  (hid) => hid !== id
                ),
              }))
            }
            onDeleteObservation={(obsId) =>
              updateActiveJob((prev) => ({
                ...prev,
                observations: prev.observations.filter((o) => o.id !== obsId),
              }))
            }
            onEditStationGroup={handleEditStationGroup}
            onCancelMeasure={handleCancelMeasure}
            onReleaseTracking={handleReleaseTracking}
            onOpenDecimalSettings={() => handleOpenSettingsSection('style')}
            backsightToleranceMm={settings.backsightToleranceMm}
            soundSettings={settings.sound}
            pendingOverlapAfterMove={Boolean(
              pendingCrossSectionOverlap &&
                (!pendingCrossSectionOverlap.stationSessionId ||
                  pendingCrossSectionOverlap.stationSessionId === job.station.sessionId)
            )}
            onConsumePendingOverlap={() => setPendingCrossSectionOverlap(null)}
            onOpenStationSetup={() =>
              navigateToTab('setup', () => setSetupReturnTab('cross_section'))
            }
            onMoveStation={() =>
              navigateToTab('setup', () => {
                setPrevStationName(job.station.stationName);
                playUiBeep(settings.sound);
                setSetupReturnTab('cross_section');
              })
            }
            onMoveStationToPoint={handleMoveStationToPoint}
            photos={job.photos}
            onOpenCamera={() =>
              navigateToTab('camera', () => {
                setCameraTargetPoint(null);
                setCameraAutoCapture(false);
                setCameraReturnTab('cross_section');
              })
            }
            onOpenCameraForPoint={(pt) => handleOpenCameraForPoint(pt, 'cross_section')}
            onUnlinkPointPhotos={handleUnlinkPointPhotos}
            verifyBacksight={activeVerifyBacksight}
            onSkipVerifyBacksight={handleSkipVerifyBacksight}
            onAdjustPointsZ={handleAdjustPointsZ}
            onAdjustStationGroupZ={handleAdjustStationGroupZ}
            onAdjustStationsBatchZ={handleAdjustStationsBatchZ}
            stationOverlapConfigs={job.stationOverlapConfigs}
            onChangeStationOverlapConfigs={(configs: Record<string, StationOverlapConfig>) =>
              updateActiveJob((prev) => ({
                ...prev,
                stationOverlapConfigs: configs,
              }))
            }
            activeJob={job}
            elevationUnification={job.elevationUnification}
            onChangeElevationUnification={(cfg: ElevationUnificationConfig) =>
              updateActiveJob((prev) => ({
                ...prev,
                elevationUnification: cfg,
              }))
            }
            onRequestInternalNav={executeWithObsGuard}
            onOpenTargetConfig={() => {
              playUiBeep(settings.sound);
              setShowTargetModal(true);
            }}
            onApplyStation={(setup: StationSetup) => handleStationSetupApplied(setup, 'simple')}
            persistedScreen={crossSectionScreen}
            onChangePersistedScreen={setCrossSectionScreen}
            persistedMode={crossSectionMode}
            onChangePersistedMode={setCrossSectionMode}
            persistedSamples={crossSectionSamples}
            onChangePersistedSamples={setCrossSectionSamples}
            onSaveRecord={(rec: CrossSectionRecord) => {
              updateActiveJob((prev) => ({
                ...prev,
                crossSections: [
                  {
                    ...rec,
                    stationSessionId: rec.stationSessionId ?? prev.station.sessionId,
                    stationName: rec.stationName ?? prev.station.stationName,
                  },
                  ...(prev.crossSections ?? []),
                ],
              }));
              playSuccessBeep(settings.sound);
            }}
            onDeleteRecord={(id) =>
              updateActiveJob((prev) => ({
                ...prev,
                crossSections: (prev.crossSections ?? []).filter((r) => r.id !== id),
              }))
            }
            onShowTopNotice={showTopNotice}
          />
        )}

        {activeTab === 'stakeout' && (
          <StakeoutPanel
            points={stakeoutPoints}
            lines={visibleLines}
            selectedTargetId={stakeoutTargetId}
            station={job.station}
            telemetry={telemetry}
            simPrism={simPrism}
            scaleFactor={job.scaleFactor}
            selectedPrism={selectedPrism}
            ht={ht}
            htUnset={htUnset}
            toleranceMm={settings.stakeToleranceMm}
            voiceEnabled={settings.voiceGuidance && settings.sound.stakeDistanceGuide !== 'none'}
            soundSettings={settings.sound}
            isSimulator={isDemo}
            zone={job.zone}
            curvatureRefraction={settings.curvatureRefraction ?? true}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) => setSettings((prev) => ({...prev, backgroundMap: bg}))}
            mapOverlay={job.mapOverlay}
            alignmentRoute={job.alignmentRoute ?? null}
            onUpdateAlignmentRoute={(route: AlignmentRoute | null) =>
              updateActiveJob((prev) => ({...prev, alignmentRoute: route}))
            }
            onSelectTarget={(id) => setStakeoutTargetId(id)}
            onUpdateToleranceMm={(mm) =>
              setSettings((prev) => ({...prev, stakeToleranceMm: mm}))
            }
            onUpdateHt={handleChangeHt}
            onToggleVoice={() =>
              setSettings((prev) => {
                const currentlyEnabled =
                  prev.voiceGuidance && prev.sound.stakeDistanceGuide !== 'none';
                const nextEnabled = !currentlyEnabled;
                return {
                  ...prev,
                  voiceGuidance: nextEnabled,
                  sound: {
                    ...prev.sound,
                    stakeDistanceGuide: nextEnabled ? 'voice' : 'none',
                  },
                };
              })
            }
            onUpdateSoundSettings={(patch: Partial<SoundSettings>) =>
              setSettings((prev) => ({
                ...prev,
                sound: {
                  ...prev.sound,
                  ...patch,
                },
              }))
            }
            onOpenStationSetup={() =>
              navigateToTab('setup', () => setSetupReturnTab('stakeout'))
            }
            onOpenTargetConfig={() => {
              playUiBeep(settings.sound);
              setShowTargetModal(true);
            }}
            onOpenCogo={() => navigateToTab('cogo')}
            onOpenExchange={() => navigateToTab('exchange')}
            onOpenInspection={() =>
              navigateToTab('inspect', () => setInspectSubTab('inspect'))
            }
            onOpenTieDistance={() =>
              navigateToTab('inspect', () => setInspectSubTab('tie'))
            }
            onMeasureSingle={handleMeasureSingle}
            onCancelMeasure={handleCancelMeasure}
            onSearchPrism={handleSearchPrism}
            onCancelSearch={handleCancelSearch}
            onReleaseTracking={handleReleaseTracking}
            onStartTrkContinuous={handleStartTrkContinuous}
            onStopTrkContinuous={handleStopTrkContinuous}
            onContinuousChange={setIsStakeTrkContinuous}
            forceStopSeq={obsAbortSeq}
            onAddLine={(line: Omit<SurveyLine, 'id'>) =>
              updateActiveJob((prev) => ({
                ...prev,
                lines: [...prev.lines, {...line, id: `ln_${Date.now()}`}],
              }))
            }
            onTurnToTarget={(ha, va) => driverRef.current?.turnToAngles(ha, va)}
            onTurnToPoint={handleTurnToPoint}
            observations={job.observations}
            onMoveSimPrism={(x, y, z) => driverRef.current?.moveSimPrism(x, y, z)}
            onMoveSimPrismNearTarget={(t) =>
              driverRef.current?.moveSimPrism(
                t.x + (Math.random() - 0.5) * 0.08,
                t.y + (Math.random() - 0.5) * 0.08,
                t.z
              )
            }
            onCompleteStakeout={handleCompleteStakeout}
            boundaryMarkerPresets={activeBoundaryMarkerPresets}
            onTogglePointStaked={handleTogglePointStaked}
            stakeAutoAdvance={settings.stakeAutoAdvance ?? 'next'}
            onChangeStakeAutoAdvance={(mode) =>
              setSettings((prev) => ({...prev, stakeAutoAdvance: mode}))
            }
            onlyUnstaked={settings.stakeOnlyUnstaked ?? false}
            onChangeOnlyUnstaked={(val) =>
              setSettings((prev) => ({...prev, stakeOnlyUnstaked: val}))
            }
            listPoints={stakeoutListPoints}
            hiddenPointIds={stakeoutHiddenPointIds}
            hiddenPointCount={hiddenPointCount}
            onHidePoint={handleHideStakeoutPoint}
            onUnhidePoint={handleUnhideStakeoutPoint}
            onOpenPointVisibility={() => setPointVisibilityOpen(true)}
            onShowTopNotice={showTopNotice}
          />
        )}

        {(activeTab === 'inspect' || activeTab === 'tie') && (
          <InspectionPanel
            points={visiblePoints}
            lines={visibleLines}
            inspections={job.inspections}
            tieHistory={job.tieHistory}
            station={job.station}
            telemetry={telemetry}
            simPrism={simPrism}
            isSimulator={isDemo}
            zone={job.zone}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) =>
              setSettings((prev) => ({...prev, backgroundMap: bg}))
            }
            mapOverlay={job.mapOverlay}
            scaleFactor={job.scaleFactor}
            selectedPrism={selectedPrism}
            ht={ht}
            htUnset={htUnset}
            soundSettings={settings.sound}
            curvatureRefraction={settings.curvatureRefraction ?? true}
            activeSubTab={inspectSubTab}
            onChangeSubTab={setInspectSubTab}
            onMeasureSingle={handleMeasureSingle}
            onCancelMeasure={handleCancelMeasure}
            onOpenStationSetup={() =>
              navigateToTab('setup', () => setSetupReturnTab('inspect'))
            }
            onSaveInspection={(rec) => {
              updateActiveJob((prev) => ({
                ...prev,
                inspections: [
                  {
                    ...rec,
                    id: `insp_${Date.now()}`,
                    timestamp: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
                  },
                  ...prev.inspections,
                ],
              }));
              playSuccessBeep(settings.sound);
            }}
            onDeleteInspection={(id) =>
              updateActiveJob((prev) => ({
                ...prev,
                inspections: prev.inspections.filter((r) => r.id !== id),
              }))
            }
            onSaveTieRecord={(rec: TieDistanceRecord) =>
              updateActiveJob((prev) => ({
                ...prev,
                tieHistory: [rec, ...prev.tieHistory],
              }))
            }
          />
        )}

        {activeTab === 'cogo' && (
          <div className="h-full overflow-y-auto p-2 sm:p-2.5 bg-[#F8FAFC] text-slate-900">
            <CogoIntersectionPanel
              points={visiblePoints}
              lines={job.lines}
              station={job.station}
              telemetry={telemetry}
              simPrism={simPrism}
              isSimulator={isDemo}
              zone={job.zone}
              backgroundMap={settings.backgroundMap}
              onChangeBackgroundMap={(bg) =>
                setSettings((prev) => ({...prev, backgroundMap: bg}))
              }
              mapOverlay={job.mapOverlay}
              gisLayers={gisLayers}
              gisMaxDisplaySpanM={settings.gisMaxDisplaySpanM ?? 2500}
              onSaveCalculatedPoint={(pt) => {
                const created: SurveyPoint = {
                  ...pt,
                  id: `calc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  createdAt: new Date().toISOString(),
                };
                updateActiveJob((prev) => ({
                  ...prev,
                  points: [...prev.points, created],
                }));
                return created;
              }}
              onCreateLine={(line) =>
                updateActiveJob((prev) => ({
                  ...prev,
                  lines: [
                    ...prev.lines,
                    {...line, id: `ln_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`},
                  ],
                }))
              }
              savedAreas={job.areas ?? []}
              onSaveArea={(area) =>
                updateActiveJob((prev) => ({
                  ...prev,
                  areas: [
                    ...(prev.areas ?? []),
                    {
                      ...area,
                      id: `area_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                      createdAt: new Date().toISOString(),
                    },
                  ],
                }))
              }
              onDeleteArea={(areaId) =>
                updateActiveJob((prev) => ({
                  ...prev,
                  areas: (prev.areas ?? []).filter((a) => a.id !== areaId),
                }))
              }
            />
          </div>
        )}

        {activeTab === 'browse' && (
          <PointsManagerPanel
            job={job}
            hiddenPointIds={job.hiddenPointIds ?? []}
            onUpdateHiddenPointIds={handleUpdateHiddenPointIds}
            onOpenPointVisibility={() => setPointVisibilityOpen(true)}
            focusPointsSeq={browseFocusPointsSeq}
            pointColorOverrides={activePointColorOverrides}
            pointAlignedMetaById={activePointAlignedMetaById}
            coordDecimals={settings.coordDecimals}
            boundaryMarkerPresets={activeBoundaryMarkerPresets}
            photoOrientation={settings.photoOrientation ?? 'landscape'}
            zone={job.zone}
            tempC={settings.tempC ?? 20}
            pressureHpa={settings.pressureHpa ?? 1013.2}
            importSettings={settings.importSettings}
            onUpdateImportSettings={(patch) =>
              setSettings((prev) => ({
                ...prev,
                importSettings: {...prev.importSettings, ...patch},
              }))
            }
            onAddPoint={(pt) =>
              updateActiveJob((prev) => ({
                ...prev,
                points: [
                  ...prev.points,
                  {
                    ...pt,
                    id: `pt_${Date.now()}`,
                    createdAt: new Date().toISOString(),
                  },
                ],
              }))
            }
            onUpdatePoint={(
              id: string,
              patch: {
                name: string;
                x: number;
                y: number;
                z: number;
                code: string;
                boundaryMarker?: string;
                type: PointType;
              }
            ) =>
              updateActiveJob((prev) => ({
                ...prev,
                points: prev.points.map((p) => (p.id === id ? {...p, ...patch} : p)),
              }))
            }
            onDeletePoint={(id) =>
              updateActiveJob((prev) => ({
                ...prev,
                points: prev.points.filter((p) => p.id !== id),
                hiddenPointIds: (prev.hiddenPointIds ?? []).filter((hid) => hid !== id),
                stakeoutHiddenPointIds: (prev.stakeoutHiddenPointIds ?? []).filter(
                  (hid) => hid !== id
                ),
              }))
            }
            onBulkDeletePoints={(ids) => {
              const idSet = new Set(ids);
              updateActiveJob((prev) => ({
                ...prev,
                points: prev.points.filter((p) => !idSet.has(p.id)),
                hiddenPointIds: (prev.hiddenPointIds ?? []).filter((hid) => !idSet.has(hid)),
                stakeoutHiddenPointIds: (prev.stakeoutHiddenPointIds ?? []).filter(
                  (hid) => !idSet.has(hid)
                ),
              }));
              playUiBeep(settings.sound);
            }}
            onBulkChangePointType={(ids, nextType) => {
              const idSet = new Set(ids);
              updateActiveJob((prev) => ({
                ...prev,
                points: prev.points.map((p) => (idSet.has(p.id) ? {...p, type: nextType} : p)),
              }));
              playUiBeep(settings.sound);
            }}
            onDuplicatePoint={(pt) =>
              updateActiveJob((prev) => ({
                ...prev,
                points: [
                  ...prev.points,
                  {
                    ...pt,
                    id: `pt_${Date.now()}`,
                    name: `${pt.name}_copy`,
                    createdAt: new Date().toISOString(),
                  },
                ],
              }))
            }
            onDeleteObservation={(obsId) =>
              updateActiveJob((prev) => ({
                ...prev,
                observations: prev.observations.filter((o) => o.id !== obsId),
              }))
            }
            onUpdateObservation={(obsId, patch) =>
              updateActiveJob((prev) => ({
                ...prev,
                observations: prev.observations.map((o) => (o.id === obsId ? {...o, ...patch} : o)),
              }))
            }
            onSetAsStation={(pt) => {
              handleMoveStationToPoint(pt);
            }}
            onSetAsBacksight={(pt) => {
              updateActiveJob((prev) => ({
                ...prev,
                station: {
                  ...prev.station,
                  backsightName: pt.name,
                  backsightX: pt.x,
                  backsightY: pt.y,
                  backsightZ: pt.z,
                },
              }));
              playUiBeep(settings.sound);
            }}
            onOpenStationSetup={() => {
              setSetupReturnTab('browse');
              setActiveTab('setup');
            }}
            onOpenMap={handleOpenMapForVisiblePoints}
            onOpenExchange={() => setActiveTab('exchange')}
            onOpenCamera={() => {
              setCameraTargetPoint(null);
              setCameraAutoCapture(false);
              setCameraReturnTab('browse');
              setActiveTab('camera');
            }}
            onOpenCameraForPoint={(pt) => handleOpenCameraForPoint(pt, 'browse')}
            onDeleteImportBatch={handleDeleteImportBatch}
            onToggleImportBatchVisibility={handleToggleImportBatchVisibility}
            onImportData={({
              points: importedPts,
              lines: importedLines,
              observations: importedObs,
              replaceExisting,
              source,
              sourceFile,
            }) => {
              if (sourceFile) {
                void saveImportedSourceFileToDirectory(sourceFile, job.name);
              }
              handleApplyImportedData({
                points: importedPts,
                lines: importedLines,
                observations: importedObs,
                replaceExisting,
                source,
                sourceFile,
              });
              if (importedPts[0]) {
                setStakeoutTargetId(importedPts[0].id);
              }
              setMapFocusSeq((s) => s + 1);
              playSuccessBeep(settings.sound);
              startAutoOfflineDownloadForImport(importedPts, job.zone);
              if (source === 'sima' && importedPts.length > 0) {
                setBrowseFocusPointsSeq((s) => s + 1);
                setPointVisibilityOpen(true);
              }
            }}
            onRestoreJobBackup={(restoredJob) => {
              const uid = `${restoredJob.id}_restored_${Date.now()}`;
              const restoredStation: StationSetup = restoredJob.station?.isOriented
                ? {
                    ...restoredJob.station,
                    sessionId: restoredJob.station.sessionId || `${uid}_st_init`,
                  }
                : restoredJob.station;
              const copy: SurveyJob = {
                ...restoredJob,
                id: uid,
                station: restoredStation,
                stationHistory:
                  restoredJob.stationHistory && restoredJob.stationHistory.length > 0
                    ? restoredJob.stationHistory
                    : restoredStation?.isOriented
                    ? [restoredStation]
                    : [],
                memos: restoredJob.memos ?? [],
                structures: restoredJob.structures ?? [],
                rounds: restoredJob.rounds ?? [],
                crossSections: restoredJob.crossSections ?? [],
                alignmentRoute: restoredJob.alignmentRoute ?? null,
                hiddenPointIds: restoredJob.hiddenPointIds ?? [],
                stakeoutHiddenPointIds: restoredJob.stakeoutHiddenPointIds ?? [],
                importBatches: restoredJob.importBatches ?? [],
                hiddenImportBatchIds: restoredJob.hiddenImportBatchIds ?? [],
                hideDxfLines: restoredJob.hideDxfLines ?? false,
              };
              setJobs((prev) => [copy, ...prev]);
              setActiveJobId(uid);
              setMapFocusSeq((s) => s + 1);
              playSuccessBeep(settings.sound);
            }}
            onOpenSettingsGis={() => handleOpenSettingsSection('gis')}
            onAddLine={(line) =>
              updateActiveJob((prev) => ({
                ...prev,
                lines: [...prev.lines, {...line, id: `ln_${Date.now()}`}],
              }))
            }
            onUpdateLine={(lineId, patch) =>
              updateActiveJob((prev) => ({
                ...prev,
                lines: prev.lines.map((l) => (l.id === lineId ? {...l, ...patch} : l)),
              }))
            }
            onDeleteLine={(lineId) =>
              updateActiveJob((prev) => ({
                ...prev,
                lines: prev.lines.filter((l) => l.id !== lineId),
              }))
            }
            onDeleteRound={(roundId) =>
              updateActiveJob((prev) => ({
                ...prev,
                rounds: (prev.rounds ?? []).filter((r) => r.id !== roundId),
              }))
            }
            onDeleteCrossSection={(secId) =>
              updateActiveJob((prev) => ({
                ...prev,
                crossSections: (prev.crossSections ?? []).filter((c) => c.id !== secId),
              }))
            }
            onDeleteInspection={(inspId) =>
              updateActiveJob((prev) => ({
                ...prev,
                inspections: prev.inspections.filter((i) => i.id !== inspId),
              }))
            }
            onDeleteTie={(tieId) =>
              updateActiveJob((prev) => ({
                ...prev,
                tieHistory: prev.tieHistory.filter((t) => t.id !== tieId),
              }))
            }
            onDeleteStructure={(id) =>
              updateActiveJob((prev) => ({
                ...prev,
                structures: (prev.structures ?? []).filter((s) => s.id !== id),
              }))
            }
            onDeleteMemo={(id) =>
              updateActiveJob((prev) => ({
                ...prev,
                memos: (prev.memos ?? []).filter((m) => m.id !== id),
              }))
            }
            onUpdatePhoto={(updated: JobPhoto) =>
              updateActiveJob((prev) => ({
                ...prev,
                photos: prev.photos.map((ph) => (ph.id === updated.id ? updated : ph)),
              }))
            }
            onDeletePhoto={(photoId) =>
              updateActiveJob((prev) => ({
                ...prev,
                photos: prev.photos.filter((ph) => ph.id !== photoId),
              }))
            }
            onEditStationGroup={handleEditStationGroup}
          />
        )}

        {activeTab === 'traverse' && (
          <TraversePanel
            points={job.points}
            observations={job.observations}
            rounds={job.rounds ?? []}
            station={job.station}
            stationHistory={job.stationHistory ?? []}
            history={job.traverseHistory}
            scaleFactor={job.scaleFactor}
            onRegisterCalculatedPoints={(pts, record: TraverseRecord) => {
              const now = new Date().toISOString();
              updateActiveJob((prev) => ({
                ...prev,
                points: [
                  ...prev.points,
                  ...pts.map((p, i) => ({
                    ...p,
                    id: `tr_${Date.now()}_${i}`,
                    createdAt: now,
                  })),
                ],
                traverseHistory: [record, ...prev.traverseHistory],
              }));
              playOriginBeep(settings.sound);
            }}
          />
        )}

        {activeTab === 'exchange' && (
          <DataExchangePanel
            job={job}
            tempC={settings.tempC ?? telemetry.tempC}
            pressureHpa={settings.pressureHpa ?? telemetry.pressureHpa}
            onUpdateExportMeta={(patch) => {
              if (patch.obsDate !== undefined || patch.weather !== undefined) {
                updateActiveJob((prev) => ({
                  ...prev,
                  ...(patch.obsDate !== undefined ? {obsDate: patch.obsDate} : {}),
                  ...(patch.weather !== undefined ? {weather: patch.weather} : {}),
                }));
              }
              if (patch.tempC !== undefined || patch.pressureHpa !== undefined) {
                const nextT = patch.tempC ?? settings.tempC ?? telemetry.tempC;
                const nextP = patch.pressureHpa ?? settings.pressureHpa ?? telemetry.pressureHpa;
                setSettings((prev) => ({...prev, tempC: nextT, pressureHpa: nextP}));
                driverRef.current?.setAtmosphere(nextT, nextP);
              }
            }}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) =>
              setSettings((prev) => ({
                ...prev,
                backgroundMap: bg,
              }))
            }
            hiddenPointCount={hiddenPointCount}
            onOpenPointVisibility={() => setPointVisibilityOpen(true)}
            onChangeElevationUnification={(cfg: ElevationUnificationConfig) =>
              updateActiveJob((prev) => ({
                ...prev,
                elevationUnification: cfg,
              }))
            }
            importSettings={settings.importSettings}
            onUpdateImportSettings={(patch) =>
              setSettings((prev) => ({
                ...prev,
                importSettings: {...prev.importSettings, ...patch},
              }))
            }
            exportSettings={settings.exportSettings ?? DEFAULT_EXPORT_SETTINGS}
            onUpdateExportSettings={(patch) =>
              setSettings((prev) => ({
                ...prev,
                exportSettings: normalizeExportSettings({
                  ...(prev.exportSettings ?? DEFAULT_EXPORT_SETTINGS),
                  ...patch,
                }),
              }))
            }
            cadSettings={settings.cadSettings ?? DEFAULT_CAD_EXCHANGE_SETTINGS}
            onUpdateCadSettings={(patch) =>
              setSettings((prev) => ({
                ...prev,
                cadSettings: normalizeCadExchangeSettings({
                  ...(prev.cadSettings ?? DEFAULT_CAD_EXCHANGE_SETTINGS),
                  ...patch,
                }),
              }))
            }
            onAddPoint={(pt) =>
              updateActiveJob((prev) => ({
                ...prev,
                points: [
                  ...prev.points,
                  {...pt, id: `pt_${Date.now()}`, createdAt: new Date().toISOString()},
                ],
              }))
            }
            onDeleteImportBatch={handleDeleteImportBatch}
            onToggleImportBatchVisibility={handleToggleImportBatchVisibility}
            onImportData={({
              points: importedPts,
              lines: importedLines,
              observations: importedObs,
              memos: importedMemos,
              replaceExisting,
              source,
              sourceFile,
            }) => {
              if (sourceFile) {
                void saveImportedSourceFileToDirectory(sourceFile, job.name);
              }
              handleApplyImportedData({
                points: importedPts,
                lines: importedLines,
                observations: importedObs,
                memos: importedMemos,
                replaceExisting,
                source,
                sourceFile,
              });
              if (importedPts[0]) {
                setStakeoutTargetId(importedPts[0].id);
              }
              setMapFocusSeq((s) => s + 1);
              playSuccessBeep(settings.sound);
              startAutoOfflineDownloadForImport(importedPts, job.zone);
              if (source === 'sima' && importedPts.length > 0) {
                setActiveTab('browse');
                setBrowseFocusPointsSeq((s) => s + 1);
                setPointVisibilityOpen(true);
              }
            }}
            onRestoreJobBackup={(restoredJob) => {
              const uid = `${restoredJob.id}_restored_${Date.now()}`;
              const restoredStation: StationSetup = restoredJob.station?.isOriented
                ? {
                    ...restoredJob.station,
                    sessionId: restoredJob.station.sessionId || `${uid}_st_init`,
                  }
                : restoredJob.station;
              const copy: SurveyJob = {
                ...restoredJob,
                id: uid,
                station: restoredStation,
                stationHistory:
                  restoredJob.stationHistory && restoredJob.stationHistory.length > 0
                    ? restoredJob.stationHistory
                    : restoredStation?.isOriented
                    ? [restoredStation]
                    : [],
                memos: restoredJob.memos ?? [],
                structures: restoredJob.structures ?? [],
                rounds: restoredJob.rounds ?? [],
                crossSections: restoredJob.crossSections ?? [],
                alignmentRoute: restoredJob.alignmentRoute ?? null,
                hiddenPointIds: restoredJob.hiddenPointIds ?? [],
                stakeoutHiddenPointIds: restoredJob.stakeoutHiddenPointIds ?? [],
                importBatches: restoredJob.importBatches ?? [],
                hiddenImportBatchIds: restoredJob.hiddenImportBatchIds ?? [],
                hideDxfLines: restoredJob.hideDxfLines ?? false,
              };
              setJobs((prev) => [copy, ...prev]);
              setActiveJobId(uid);
              setMapFocusSeq((s) => s + 1);
              playSuccessBeep(settings.sound);
            }}
            onOpenSettingsGis={() => handleOpenSettingsSection('gis')}
            gisLayerCount={gisLayers.length}
            onOpenBrowse={() => setActiveTab('browse')}
            onOpenMap={() => {
              setMapReturnTab('jobs');
              setActiveTab('map');
            }}
            onOpenStorageSetup={handleOpenStorageSetup}
            onExportFullWorkspace={() => void handleExportFullWorkspace()}
            onRestoreFullWorkspace={(snap) => {
              applyWorkspaceSnapshot(snap, {
                showNoticeTitle: `全現場データ（${snap.jobs.length}現場）を復元しました`,
                markPromptDone: true,
              });
              void syncWorkspaceToDestinations({requestPermission: false});
              playSuccessBeep(settingsRef.current.sound);
            }}
            onReloadWorkspaceFromDir={() => void handleReloadWorkspaceFromDir()}
            onSyncWorkspaceNow={() =>
              void syncWorkspaceToDestinations({requestPermission: true, forceBanner: true})
            }
            onRestoreWorkspaceFile={(file) => void handleRestoreWorkspaceFile(file)}
            workspaceLastSyncedAt={workspaceLastSyncedAt}
            workspaceNeedsPermission={storageNeedsPermission}
            onStorageDirChanged={(info) => void handleStorageDirChangedFromSubpanel(info)}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsScreen
            settings={settings}
            onUpdateSettings={(patch) =>
              setSettings((prev) => ({...prev, ...patch}))
            }
            telemetry={telemetry}
            connectionMode={connectionMode}
            connectionState={connectionState}
            connectionError={connectionError}
            commLogs={commLogs}
            onConnectSimulator={handleConnectSimulator}
            onConnectWebBle={handleConnectWebBle}
            onSetEdmMode={handleSetEdmMode}
            onSetTrackingMode={handleSetTrackingMode}
            onSetAtmosphere={(t, p) => {
              setSettings((prev) => ({...prev, tempC: t, pressureHpa: p}));
              driverRef.current?.setAtmosphere(t, p);
            }}
            onRunS5Handshake={() => driverRef.current?.runS5Handshake()}
            onJogServo={(dHa, dVa) => driverRef.current?.jogServo(dHa, dVa)}
            onStartJog={(ha, va, spd) => driverRef.current?.startJog(ha, va, spd)}
            onStopServo={() => driverRef.current?.stopJog()}
            onAutoCalibrateJoystick={async () => {
              const res = await driverRef.current!.autoCalibrateFtJoystick();
              setFtJoystickConfig(res.config);
              showConnectionBanner(
                res.ok ? 'success' : 'error',
                res.ok ? 'FTConnect 旋回方向チェック完了' : '旋回方向チェック未完了',
                res.message
              );
              return res;
            }}
            initialSection={settingsRequest}
            jobName={job.name}
            zone={job.zone}
            stationX={job.station.stationX}
            stationY={job.station.stationY}
            gisLayers={gisLayers}
            onAddGisLayer={handleAddGisLayer}
            onUpdateGisLayer={handleUpdateGisLayer}
            onDeleteGisLayer={handleDeleteGisLayer}
            onImportGisKnownPoints={handleImportGisKnownPoints}
            onOpenMap={() => {
              setMapReturnTab('settings');
              setActiveTab('map');
            }}
            onApplyObsNextPointName={setNextPointName}
            isScreenPinned={isScreenPinned}
            pinImmersive={pinImmersive}
            onTogglePinImmersive={handleTogglePinImmersive}
            onToggleScreenPinning={handleToggleScreenPinning}
            onOpenScreenPinSettings={handleOpenScreenPinSettings}
            onShutterInterceptChange={handleShutterInterceptChange}
            driver={driverRef.current}
            workspaceLastSyncedAt={workspaceLastSyncedAt}
            workspaceNeedsPermission={storageNeedsPermission}
            onOpenStorageSetup={handleOpenStorageSetup}
            onReloadWorkspaceFromDir={() => void handleReloadWorkspaceFromDir()}
            onSyncWorkspaceNow={() =>
              void syncWorkspaceToDestinations({requestPermission: true, forceBanner: true})
            }
            onExportFullWorkspace={() => void handleExportFullWorkspace()}
            onRestoreWorkspaceFile={(file) => void handleRestoreWorkspaceFile(file)}
            onStorageDirChanged={(info) => void handleStorageDirChangedFromSubpanel(info)}
          />
        )}

        {activeTab === 'map' && (
          <div className="h-full flex flex-col bg-white text-slate-900">
            <SurveyPlanMap
              points={visiblePoints}
              totalPointCount={job.points.length}
              hiddenPointCount={hiddenPointCount}
              onOpenPointVisibility={() => setPointVisibilityOpen(true)}
              dxfLineCount={dxfLineCount}
              hideDxfLines={Boolean(job.hideDxfLines)}
              onToggleHideDxfLines={handleToggleHideDxfLines}
              importBatches={job.importBatches ?? []}
              hiddenImportBatchIds={job.hiddenImportBatchIds ?? []}
              onToggleImportBatchVisibility={handleToggleImportBatchVisibility}
              pointColorOverrides={activePointColorOverrides}
              lines={visibleLines}
              memos={job.memos ?? []}
              structures={job.structures ?? []}
              observations={job.observations}
              station={job.station}
              telemetry={telemetry}
              simPrism={simPrism}
              stakeoutTargetId={null}
              isSimulator={isDemo}
              jobId={job.id}
              zone={job.zone}
              savedAreas={job.areas ?? []}
              backgroundMap={settings.backgroundMap}
              onChangeBackgroundMap={(bg) =>
                setSettings((prev) => ({...prev, backgroundMap: bg}))
              }
              focusSeq={mapFocusSeq}
              focusRequest={mapFocusRequest}
              showLayerTools={true}
              gisKnownPointMode={true}
              cadPalette={false}
              showLineDrawTool={false}
              mapOverlay={job.mapOverlay}
              onUpdateMapOverlay={(overlay: MapOverlayConfig | null) =>
                updateActiveJob((prev) => ({...prev, mapOverlay: overlay}))
              }
              photos={job.photos}
              onSelectPoint={(pt) => {
                if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
                  setStakeoutTargetId(pt.id);
                }
              }}
              onMoveSimPrism={() => {}}
              gisLayers={gisLayers}
              gisMaxDisplaySpanM={settings.gisMaxDisplaySpanM ?? 2500}
              onChangeGisMaxDisplaySpanM={(spanM) =>
                setSettings((prev) => ({...prev, gisMaxDisplaySpanM: spanM}))
              }
              onUpdateGisLayer={handleUpdateGisLayer}
              onOpenSettingsGis={() => handleOpenSettingsSection('gis')}
              onPromoteGisFeature={(ptData) => handlePromoteGisPoint(ptData, 'register')}
              onRegisterGpsPoint={(ptData) => handlePromoteGisPoint(ptData, 'register')}
              onOpenCamera={() => {
                setCameraTargetPoint(null);
                setCameraAutoCapture(false);
                setCameraReturnTab('map');
                setActiveTab('camera');
              }}
              onOpenCameraForPoint={(pt) => handleOpenCameraForPoint(pt, 'map')}
              onUnlinkPointPhotos={handleUnlinkPointPhotos}
              className="h-full border-0 rounded-none"
            />
          </div>
        )}

        {activeTab === 'plane_table' && (
          <PlaneTablePanel
            jobName={job.name}
            points={visiblePoints}
            totalPointCount={job.points.length}
            hiddenPointCount={hiddenPointCount}
            onOpenPointVisibility={() => setPointVisibilityOpen(true)}
            lines={visibleLines}
            memos={job.memos ?? []}
            structures={job.structures ?? []}
            photos={job.photos}
            zone={job.zone}
            coordDecimals={settings.coordDecimals}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) =>
              setSettings((prev) => ({...prev, backgroundMap: bg}))
            }
            mapOverlay={job.mapOverlay}
            onUpdateMapOverlay={(overlay: MapOverlayConfig | null) =>
              updateActiveJob((prev) => ({...prev, mapOverlay: overlay}))
            }
            gisLayers={gisLayers}
            gisMaxDisplaySpanM={settings.gisMaxDisplaySpanM ?? 2500}
            onChangeGisMaxDisplaySpanM={(spanM) =>
              setSettings((prev) => ({...prev, gisMaxDisplaySpanM: spanM}))
            }
            onUpdateGisLayer={handleUpdateGisLayer}
            onOpenSettingsGis={() => handleOpenSettingsSection('gis')}
            onPromoteGisFeature={(ptData, action) => {
              recordPlaneTableUndo();
              return handlePromoteGisPoint(ptData, action);
            }}
            onRegisterGpsPoint={(ptData, action) => {
              recordPlaneTableUndo();
              return handlePromoteGisPoint(ptData, action);
            }}
            onAddLine={(line: Omit<SurveyLine, 'id'>) => {
              recordPlaneTableUndo();
              updateActiveJob((prev) => ({
                ...prev,
                lines: [
                  ...prev.lines,
                  {...line, id: `ln_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`},
                ],
              }));
            }}
            onUpdateLine={(lineId, patch) => {
              recordPlaneTableUndo();
              updateActiveJob((prev) => ({
                ...prev,
                lines: prev.lines.map((l) => (l.id === lineId ? {...l, ...patch} : l)),
              }));
            }}
            onDeleteLine={(lineId: string) => {
              recordPlaneTableUndo();
              updateActiveJob((prev) => ({
                ...prev,
                lines: prev.lines.filter((l) => l.id !== lineId),
              }));
            }}
            onAddPointFromMap={(pt) => {
              recordPlaneTableUndo();
              handleAddPointFromMap(pt);
            }}
            onAddCadPolyline={(coords, name, style, closed, color) => {
              recordPlaneTableUndo();
              handleAddCadPolyline(coords, name, style, closed, color);
            }}
            onAddMemo={(memo) => {
              recordPlaneTableUndo();
              handleAddMemo(memo);
            }}
            onDeleteMemo={(id) => {
              recordPlaneTableUndo();
              handleDeleteMemo(id);
            }}
            onAddStructure={(params) => {
              recordPlaneTableUndo();
              return handleAddStructure(params);
            }}
            onUpdateStructure={(updated) => {
              recordPlaneTableUndo();
              handleUpdateStructure(updated);
            }}
            onDeleteStructure={(id) => {
              recordPlaneTableUndo();
              handleDeleteStructure(id);
            }}
            canUndo={(planeTableHistoryByJob[activeJobId]?.undo.length ?? 0) > 0}
            canRedo={(planeTableHistoryByJob[activeJobId]?.redo.length ?? 0) > 0}
            onUndo={handlePlaneTableUndo}
            onRedo={handlePlaneTableRedo}
            onOpenCamera={() => {
              setCameraTargetPoint(null);
              setCameraAutoCapture(false);
              setCameraReturnTab('plane_table');
              setActiveTab('camera');
            }}
            onOpenCameraForPoint={(pt) => handleOpenCameraForPoint(pt, 'plane_table')}
            onUnlinkPointPhotos={handleUnlinkPointPhotos}
            onExitToHome={() => {
              playUiBeep(settings.sound);
              navigateToTab('home');
            }}
            isScreenPinned={isScreenPinned}
            onLongPressHome={handleToggleScreenPinning}
          />
        )}

        {activeTab === 'camera' && (
          <SiteCameraPanel
            activeJob={job}
            preselectedPoint={cameraTargetPoint}
            autoOpenCapture={cameraAutoCapture}
            photoOrientation={settings.photoOrientation ?? 'landscape'}
            backLabel={
              cameraReturnTab === 'home'
                ? 'ホームへ'
                : cameraReturnTab === 'observe'
                ? '観測へ'
                : cameraReturnTab === 'stakeout'
                ? '測設へ'
                : cameraReturnTab === 'fieldbook'
                ? '野帳へ'
                : cameraReturnTab === 'cross_section'
                ? '縦横断へ'
                : cameraReturnTab === 'inspect' || cameraReturnTab === 'tie'
                ? '検測へ'
                : cameraReturnTab === 'browse'
                ? '点管理へ'
                : cameraReturnTab === 'plane_table'
                ? '電子平板へ'
                : cameraReturnTab === 'setup'
                ? '設置へ'
                : cameraReturnTab === 'settings'
                ? '設定へ'
                : cameraReturnTab === 'jobs'
                ? '現場へ'
                : cameraReturnTab === 'cogo'
                ? '計算へ'
                : cameraReturnTab === 'exchange'
                ? '入出力へ'
                : cameraReturnTab === 'traverse'
                ? 'トラバースへ'
                : 'マップ'
            }
            onAddPhoto={(photo: JobPhoto) =>
              updateActiveJob((prev) => ({
                ...prev,
                photos: [photo, ...prev.photos],
              }))
            }
            onUpdatePhoto={(updated: JobPhoto) =>
              updateActiveJob((prev) => ({
                ...prev,
                photos: prev.photos.map((p) => (p.id === updated.id ? updated : p)),
              }))
            }
            onDeletePhotos={(ids) =>
              updateActiveJob((prev) => ({
                ...prev,
                photos: prev.photos.filter((p) => !ids.includes(p.id)),
              }))
            }
            onBackToMap={() => {
              setCameraAutoCapture(false);
              setActiveTab(cameraReturnTab);
            }}
          />
        )}



        {activeTab === 'setup' && (
          <StationSetupPanel
            points={visiblePoints}
            lines={visibleLines}
            station={job.station}
            previousStationName={
              prevStationName && prevStationName !== job.station.stationName
                ? prevStationName
                : [...(job.stationHistory ?? [])]
                    .reverse()
                    .find((h) => h.stationName && h.stationName !== job.station.stationName)
                    ?.stationName ?? null
            }
            telemetry={telemetry}
            simPrism={simPrism}
            isSimulator={isDemo}
            zone={job.zone}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) =>
              setSettings((prev) => ({...prev, backgroundMap: bg}))
            }
            mapOverlay={job.mapOverlay}
            scaleFactor={job.scaleFactor}
            prismConstMm={selectedPrism.constantMm}
            curvatureRefraction={settings.curvatureRefraction ?? true}
            tempC={settings.tempC ?? telemetry.tempC}
            pressureHpa={settings.pressureHpa ?? telemetry.pressureHpa}
            onSetAtmosphere={(t, p) => {
              setSettings((prev) => ({...prev, tempC: t, pressureHpa: p}));
              driverRef.current?.setAtmosphere(t, p);
            }}
            ht={ht}
            htUnset={htUnset}
            backsightToleranceMm={settings.backsightToleranceMm}
            soundSettings={settings.sound}
            onMeasureSingle={handleMeasureSingle}
            onCancelMeasure={handleCancelMeasure}
            obsAbortSeq={obsAbortSeq}
            onObservingChange={setSetupObsBusy}
            onApplyStation={(setup: StationSetup) => handleStationSetupApplied(setup, 'origin')}
            onApplyHorizontalZero={(currentDisplayedF1Ha: number) => {
              driverRef.current?.zeroHorizontalAt(currentDisplayedF1Ha);
            }}
            onReturnToObserve={() =>
              navigateToTab(setupReturnTab, () => playUiBeep(settings.sound))
            }
            pendingOverlapForCrossSection={Boolean(
              pendingCrossSectionOverlap && setupReturnTab === 'cross_section'
            )}
            hiddenPointCount={hiddenPointCount}
            onHidePoint={handleHideSinglePoint}
            onOpenPointVisibility={() => setPointVisibilityOpen(true)}
            onGoToObserve={
              setupReturnTab === 'fieldbook'
                ? undefined
                : () => navigateToTab('observe', () => playUiBeep(settings.sound))
            }
            returnLabel={
              setupReturnTab === 'cross_section'
                ? crossSectionScreen === 'work'
                  ? crossSectionMode === 'longitudinal'
                    ? '縦断観測へ戻る'
                    : crossSectionMode === 'radial_cross'
                    ? '放射横断観測へ戻る'
                    : '横断観測へ戻る'
                  : '縦横断観測へ戻る'
                : setupReturnTab === 'fieldbook'
                ? '電子野帳へ戻る'
                : setupReturnTab === 'stakeout'
                ? '測設画面へ戻る'
                : setupReturnTab === 'inspect'
                ? '検測画面へ戻る'
                : setupReturnTab === 'map'
                ? '図面・マップへ戻る'
                : setupReturnTab === 'plane_table'
                ? '電子平板へ戻る'
                : setupReturnTab === 'browse'
                ? 'データ管理へ戻る'
                : setupReturnTab === 'jobs'
                ? '現場管理へ戻る'
                : '観測画面へ戻る'
            }
            onMoveSimPrism={(x, y, z) => driverRef.current?.moveSimPrism(x, y, z)}
            onTurnToAngles={(ha, va) => driverRef.current?.turnToAngles(ha, va)}
            onTurnToPoint={handleTurnToPoint}
            gisLayers={gisLayers}
            gisMaxDisplaySpanM={settings.gisMaxDisplaySpanM ?? 2500}
            onPromoteGisFeature={handlePromoteGisPoint}
            onRegisterPoint={(ptData) => {
              const calc = getActiveCalc();
              const rx = applyRule(ptData.x, calc.coord, calc);
              const ry = applyRule(ptData.y, calc.coord, calc);
              const rz = applyRule(ptData.z, calc.height, calc);
              const trimmedName = ptData.name.trim();
              const existing = job.points.find((p) => p.name === trimmedName);
              const saved: SurveyPoint = existing
                ? {
                    ...existing,
                    name: trimmedName,
                    x: rx,
                    y: ry,
                    z: rz,
                    code: ptData.code,
                    type: ptData.type,
                  }
                : {
                    id: `pt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    name: trimmedName,
                    x: rx,
                    y: ry,
                    z: rz,
                    code: ptData.code,
                    type: ptData.type,
                    createdAt: new Date().toISOString(),
                  };
              updateActiveJob((prev) => {
                const idx = prev.points.findIndex((p) => p.name === trimmedName);
                if (idx >= 0) {
                  const nextPoints = [...prev.points];
                  nextPoints[idx] = saved;
                  return {...prev, points: nextPoints};
                }
                return {...prev, points: [...prev.points, saved]};
              });
              return saved;
            }}
          />
        )}
        </main>
      </div>

      {/* Persistent FIELD-POCKET 5-Icon + Battery TS Hardware Control Bar */}
      {showHardwareBar && (
        <FieldPocketHardwareBar
          telemetry={telemetry}
          connectionMode={connectionMode}
          connectionState={connectionState}
          connectionError={connectionError}
          selectedPrism={selectedPrism}
          prismPresets={activeTargetPresets}
          ht={ht}
          htUnset={htUnset}
          htPresets={activeHtPresets}
          tiltToleranceSec={tiltToleranceSec}
          tempC={settings.tempC ?? telemetry.tempC}
          pressureHpa={settings.pressureHpa ?? telemetry.pressureHpa}
          onSetAtmosphere={(t, p) => {
            setSettings((prev) => ({...prev, tempC: t, pressureHpa: p}));
            driverRef.current?.setAtmosphere(t, p);
          }}
          onConnectSimulator={handleConnectSimulator}
          onConnectWebBle={handleConnectWebBle}
          onSetEdmMode={handleSetEdmMode}
          onSetTrackingMode={handleSetTrackingMode}
          onSelectPrism={handleSelectPrism}
          onUpdateCustomPrismConst={handleUpdateCustomPrismConst}
          onToggleLaserPointer={() => driverRef.current?.toggleLaserPointer()}
          onToggleTracklight={() => driverRef.current?.toggleTracklight()}
          onSearchPrism={() => {
            searchCancelledRef.current = false;
            triggerConnectionFeedback(settings.sound, 'info', 'プリズムをサーチします');
            driverRef.current?.searchPrism();
          }}
          onCancelSearch={() => {
            searchCancelledRef.current = true;
            driverRef.current?.cancelSearch();
          }}
          onReleaseTracking={handleReleaseTracking}
          onChangeFace={() => {
            const nextFace = telemetry.face === 1 ? 2 : 1;
            triggerConnectionFeedback(settings.sound, 'info', `反転、F${nextFace}`);
            driverRef.current?.changeFace();
          }}
          onJogServo={(dHa, dVa) => driverRef.current?.jogServo(dHa, dVa)}
          onStartJog={(ha, va, spd) => driverRef.current?.startJog(ha, va, spd)}
          onStopServo={() => driverRef.current?.stopJog()}
          onTurnToAngles={(ha, va) => {
            void driverRef.current?.turnToAngles(ha, va);
          }}
          onObserveInRemote={handleRemoteObserve}
          onCancelMeasure={handleCancelMeasure}
          remoteObserveLabel={
            activeTab === 'observe' ||
            (activeTab === 'cross_section' &&
              crossSectionScreen === 'work' &&
              crossSectionMode === 'radial_cross')
              ? '観測記録'
              : '測距'
          }
          remotePointName={nextPointName}
          remotePointNameDuplicate={(() => {
            const trimmed = nextPointName.trim();
            if (!trimmed) return false;
            return (
              job.points.some((p) => p.name === trimmed) ||
              job.observations.some((o) => o.targetName === trimmed)
            );
          })()}
          onChangeRemotePointName={(name) => setNextPointName(name)}
          onStepRemotePointName={(delta) =>
            setNextPointName((prev) => stepPointName(prev || 'P101', delta))
          }
          servoSpeeds={normalizeServoSlewSpeeds(settings.servoSpeeds)}
          onUpdateServoSpeeds={(next: ServoSlewSpeeds) =>
            setSettings((prev) => ({...prev, servoSpeeds: normalizeServoSlewSpeeds(next)}))
          }
          backsightZeroOffsetRad={job.station.backsightZeroOffsetRad}
          stationOriented={job.station.isOriented}
          ftJoystickConfig={ftJoystickConfig}
          onAutoCalibrateJoystick={async () => {
            const res = await driverRef.current!.autoCalibrateFtJoystick();
            setFtJoystickConfig(res.config);
            showConnectionBanner(
              res.ok ? 'success' : 'error',
              res.ok ? 'FTConnect 旋回方向チェック完了' : '旋回方向チェック未完了',
              res.message
            );
            return res;
          }}
          onSelectFtJoystickPreset={(presetId: Exclude<FtJoystickPresetId, 'custom'>) => {
            const next = driverRef.current!.setFtJoystickPreset(presetId);
            setFtJoystickConfig(next);
          }}
          onUiClick={() => playUiBeep(settings.sound)}
        />
      )}

      {showTargetModal && (
        <TargetPrismModal
          selectedPrism={selectedPrism}
          prismPresets={activeTargetPresets}
          ht={ht}
          htUnset={htUnset}
          onSelectPrism={(p) => {
            playUiBeep(settings.sound);
            handleSelectPrism(p);
          }}
          onApplyCustom={(constMm, newHt, nextKind, nextHtUnset) => {
            playUiBeep(settings.sound);
            handleUpdateCustomPrismConst(constMm, newHt, nextKind, nextHtUnset);
          }}
          onClose={() => setShowTargetModal(false)}
        />
      )}

      {stationConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => setStationConfirmOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md md:max-w-lg rounded-2xl bg-white text-slate-950 border-2 border-[#EAB308] shadow-2xl overflow-hidden"
          >
            <div className="bg-gradient-to-r from-[#FEF9C3] via-[#FFFDF2] to-white border-b border-amber-300 px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2 font-extrabold text-sm text-slate-950">
                <Compass className="w-4 h-4 text-[#CA8A04]" />
                <span>現在の器械点・後視点の確認</span>
              </div>
              <button
                type="button"
                onClick={() => setStationConfirmOpen(false)}
                aria-label="閉じる"
                className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-slate-700 hover:bg-amber-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs">
              <div className="rounded-xl border border-amber-300 bg-[#FEFCE8] p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-amber-200 border border-amber-400 text-[10px] font-extrabold text-slate-950">
                      器械点
                    </span>
                    <span className="font-mono font-black text-base text-slate-950">
                      {job.station.stationName || '未設定'}
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10.5px] font-extrabold border ${
                      job.station.isOriented
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-amber-100 text-amber-900 border-amber-300'
                    }`}
                  >
                    {job.station.isOriented ? '設置確定' : '未設置'}
                  </span>
                </div>
                <div className="font-mono tabular-nums text-[11.5px] text-slate-700">
                  X {fmtCoord(job.station.stationX)} · Y{' '}
                  {fmtCoord(job.station.stationY)}
                  {activeTab === 'cross_section' && (
                    <> · Z {fmtHeight(job.station.stationZ)}</>
                  )}
                </div>
                <div className="font-mono text-[11px] font-bold text-[#92400E]">
                  器械高 HI: {job.station.hiUnset ? '設定なし' : `${fmtHeight(job.station.hi)} m`}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-slate-200 border border-slate-300 text-[10px] font-extrabold text-slate-800">
                      後視点
                    </span>
                    <span className="font-mono font-black text-sm text-slate-950">
                      {job.station.method === 'resection'
                        ? job.station.backsightName || '後方交会'
                        : job.station.backsightName || '未設定'}
                    </span>
                  </div>
                  <span className="text-[10.5px] font-bold text-slate-600">
                    {job.station.method === 'resection' ? '後方交会' : '既知点バック'}
                  </span>
                </div>
                {job.station.method !== 'resection' &&
                  job.station.backsightX !== undefined &&
                  job.station.backsightY !== undefined &&
                  job.station.backsightZ !== undefined && (
                    <div className="font-mono tabular-nums text-[11.5px] text-slate-700">
                      X {fmtCoord(job.station.backsightX)} · Y{' '}
                      {fmtCoord(job.station.backsightY)}
                      {activeTab === 'cross_section' && (
                        <> · Z {fmtHeight(job.station.backsightZ)}</>
                      )}
                    </div>
                  )}
              </div>

              <div className="text-center font-extrabold text-sm text-slate-900 pt-1">
                {job.station.isOriented
                  ? '器械点を移動（変更）しますか？'
                  : '器械点が未設置です。器械設置を行いますか？'}
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    playUiBeep(settings.sound);
                    setStationConfirmOpen(false);
                  }}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white hover:bg-slate-50 font-bold text-slate-800"
                >
                  このまま
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playUiBeep(settings.sound);
                    setStationConfirmOpen(false);
                    navigateToTab('setup', () => {
                      setSetupReturnTab(
                        activeTab === 'setup'
                          ? setupReturnTab
                          : activeTab === 'home'
                          ? 'observe'
                          : activeTab
                      );
                    });
                  }}
                  className="min-h-[44px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                >
                  {job.station.isOriented ? '器械点を移動する' : '器械設置へ'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {pointVisibilityOpen && (
        <PointVisibilityModal
          points={job.points}
          lines={job.lines}
          hiddenPointIds={job.hiddenPointIds ?? []}
          showHashPoints={Boolean(job.showHashPoints)}
          coordDecimals={settings.coordDecimals}
          onApply={handleUpdateHiddenPointIds}
          onApplyAndOpenMap={(nextHiddenIds, nextShowHashPoints) => {
            handleUpdateHiddenPointIds(nextHiddenIds, nextShowHashPoints);
            handleOpenMapForVisiblePoints(undefined, {fromPointVisibility: true});
          }}
          onClose={() => setPointVisibilityOpen(false)}
        />
      )}

      {showSplash && (
        <div
          onClick={() => setShowSplash(false)}
          role="dialog"
          aria-label="アプリ起動画面"
          className="fixed inset-0 z-[100] bg-gradient-to-b from-[#FFFDF2] via-[#F6F5F0] to-[#FEF9C3] flex flex-col items-center justify-center p-6 select-none cursor-pointer"
        >
          <div className="flex flex-col items-center gap-4 text-center">
            <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-3xl bg-white border-[3px] border-[#EAB308] shadow-xl p-2 flex items-center justify-center">
              <img
                src="/pwa-512x512.png"
                alt="トータルステーション"
                className="w-full h-full object-contain rounded-2xl"
              />
            </div>
            <div className="space-y-1">
              <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-950">
                S5 FieldSurvey
              </h1>
              <p className="text-xs sm:text-sm font-bold text-[#92400E]">
                トリンブルS5 測量コントローラ
              </p>
            </div>
          </div>
        </div>
      )}

      <ElectronicLevelModal
        isOpen={showLevelModal}
        telemetry={telemetry}
        connectionMode={connectionMode}
        tiltToleranceSec={tiltToleranceSec}
        onClose={() => setShowLevelModal(false)}
        onToggleLaserPlummet={() => driverRef.current?.toggleLaserPlummet()}
        onToggleLaserPointer={() => driverRef.current?.toggleLaserPointer()}
        onCalibrateZero={() => driverRef.current?.calibrateTiltZero()}
        onResetCalibration={() => driverRef.current?.resetTiltCalibration()}
        onRefreshTiltStream={() => driverRef.current?.refreshTiltStream()}
        onSetSimTilt={(x, y) => driverRef.current?.setSimTilt(x, y)}
        onOpenFtConnect={handleOpenFtConnect}
        onClearTiltAlert={() => driverRef.current?.clearTiltAlert()}
      />

      <AndroidBtModal
        isOpen={androidBtModalOpen}
        connectingAddress={androidBtConnectingAddr}
        errorMessage={androidBtError}
        onSelectDevice={handleSelectAndroidBtDevice}
        onCancelConnect={() => {
          driverRef.current?.cancelPendingAndroidConnect();
          setAndroidBtConnectingAddr(null);
          setConnectionState('disconnected');
        }}
        onClose={() => {
          if (androidBtConnectingAddr) {
            driverRef.current?.cancelPendingAndroidConnect();
            setAndroidBtConnectingAddr(null);
            setConnectionState('disconnected');
          }
          setAndroidBtModalOpen(false);
        }}
      />

      <DataStorageSetupModal
        isOpen={storageSetupOpen && !showSplash}
        isStartupPrompt={storageSetupIsStartup}
        supportsDirectoryPicker={exportCapabilities.supportsDirectoryPicker}
        isAndroidNative={exportCapabilities.isAndroidNative}
        currentDirInfo={storageDirInfo}
        dirNeedsPermission={storageNeedsPermission}
        lastSyncedAt={workspaceLastSyncedAt}
        initialDetectedFolder={detectedFolderForModal}
        currentWorkspace={buildCurrentWorkspaceSnapshot(Date.now())}
        onPickDirectory={handlePickStorageDirectory}
        onApplyLoadedSnapshot={handleApplyLoadedWorkspaceSnapshot}
        onRestoreFileSelected={handleRestoreWorkspaceFile}
        onEnableLocalIdbFallback={async () => {
          saveWorkspaceMeta({storagePromptDone: true});
          await requestPersistentBrowserStorage();
          await syncWorkspaceToDestinations({requestPermission: false});
        }}
        onExportFullBackup={handleExportFullWorkspace}
        onReloadFromDirectory={handleReloadWorkspaceFromDir}
        onClearDirectory={handleClearStorageDirectory}
        onClose={(markDismissed) => {
          if (markDismissed) {
            saveWorkspaceMeta({storagePromptDone: true});
          }
          setDetectedFolderForModal(null);
          setStorageSetupOpen(false);
        }}
      />

      {pendingNavConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="観測中止の確認"
          className="fixed inset-0 z-[80] bg-slate-950/65 flex items-center justify-center p-4"
          onClick={() => setPendingNavConfirm(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm rounded-2xl bg-white text-slate-950 border-2 shadow-2xl overflow-hidden ${
              pendingNavConfirm.isObserving ? 'border-red-500' : 'border-amber-500'
            }`}
          >
            <div
              className={`border-b px-4 py-3 flex items-center gap-2 ${
                pendingNavConfirm.isObserving
                  ? 'bg-red-50 border-red-200'
                  : 'bg-amber-50 border-amber-200'
              }`}
            >
              <AlertTriangle
                className={`w-5 h-5 shrink-0 ${
                  pendingNavConfirm.isObserving ? 'text-red-600' : 'text-amber-600'
                }`}
              />
              <span
                className={`font-extrabold text-sm ${
                  pendingNavConfirm.isObserving ? 'text-red-950' : 'text-amber-950'
                }`}
              >
                {pendingNavConfirm.isObserving ? '観測中です' : 'メイン画面へ戻る'}
              </span>
            </div>
            <div className="p-4 space-y-3 text-xs sm:text-sm text-slate-800">
              {pendingNavConfirm.isObserving && (
                <p className="font-bold leading-relaxed">
                  現在「<span className="text-red-700">{pendingNavConfirm.obsLabel}</span>」を実行中です。
                </p>
              )}
              <p className="font-bold leading-relaxed text-slate-950">
                {pendingNavConfirm.isReturnHome
                  ? '観測を中止してメイン画面に戻りますか？'
                  : `観測を中止して「${pendingNavConfirm.targetLabel}」へ移動しますか？`}
              </p>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    playUiBeep(settings.sound);
                    setPendingNavConfirm(null);
                  }}
                  className="min-h-[46px] px-3 rounded-xl border-2 border-slate-300 bg-white hover:bg-slate-50 font-extrabold text-slate-900"
                >
                  観測を続ける
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playUiBeep(settings.sound);
                    const act = pendingNavConfirm.onConfirm;
                    setPendingNavConfirm(null);
                    setStationConfirmOpen(false);
                    abortActiveObservation();
                    act();
                  }}
                  className="min-h-[46px] px-3 rounded-xl bg-red-600 hover:bg-red-700 border-2 border-red-800 text-white font-extrabold"
                >
                  {pendingNavConfirm.isReturnHome ? 'メイン画面に戻る' : '観測を中止して移動'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
