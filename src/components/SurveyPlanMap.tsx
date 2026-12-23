import React, {useEffect, useId, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Download,
  Eye,
  EyeOff,
  GitCommitHorizontal,
  ImagePlus,
  Layers,
  LocateFixed,
  Navigation,
  Pencil,
  Ruler,
  Trash2,
  Undo2,
  WifiOff,
  X,
} from 'lucide-react';
import {
  IconCadDelete,
  IconCadLine,
  IconCadMemo,
  IconCadParallel,
  IconCadPhotoLink,
  IconCadPoint,
  IconCadRect,
  IconCadStructure,
  IconCadTsSlew,
  IconCenterStationColor,
  IconDemoMovePrism,
  IconFitAllColor,
  IconGpsPinColor,
  IconMeasureCrosshair,
  IconMoveStationIllust,
  IconStationSetupIllust,
  IconViewMenu,
  IconZoomInColor,
  IconZoomOutColor,
} from './SokurimoIcons';
import {
  BackgroundMapType,
  CadMemo,
  CadStructure,
  CadStructureKind,
  formatGisSpanShort,
  GIS_DISPLAY_SPAN_OPTIONS,
  GisFeatureItem,
  GisLayer,
  GpsLocationState,
  ImportBatch,
  JobPhoto,
  LINE_COLOR_PRESETS,
  LineStyleType,
  MapOverlayConfig,
  RawObservation,
  S5Telemetry,
  SavedAreaRecord,
  StationSetup,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {isCadDrawingLine} from '../utils/cadExchange';
import {calcAzimuthAndDist, formatDMS, normalizeRad} from '../utils/surveyMath';
import {applyRule, fmtArea, fmtCoord, fmtDist, fmtHeight, getActiveCalc} from '../utils/rounding';
import {hasPointElevation} from '../utils/pointVisibility';
import {
  latLonToPlaneRect,
  latLonToTile,
  planeRectToLatLon,
  tileToLatLon,
} from '../utils/japanGeo';
import {
  fetchPmtilesRasterTile,
  fetchPmtilesVectorTile,
  getCachedRasterTileUrl,
  getCachedVectorTileFeatures,
  gisFeatureToSurveyPoint,
} from '../utils/gisExchange';
import {
  buildBgTileUrl,
  clearOfflineTileCache,
  estimatePrefetchTiles,
  formatBytesCompact,
  getAutoCacheEnabled,
  getOfflineTileCacheStats,
  getSyncCachedTileSrc,
  MAX_TILE_ZOOM_BY_TYPE,
  OFFLINE_CACHE_EVENT,
  OfflineTileCacheStats,
  prefetchTileArea,
  PrefetchProgress,
  resolveMapTileSrc,
  setAutoCacheEnabled,
} from '../utils/offlineTileCache';
import {
  CadLabelCandidateInput,
  CadObstacleRect,
  CadObstacleSegment,
  computeCadLabelLayout,
  estimateCadTextWidth,
} from '../utils/cadLabelLayout';

export const BACKGROUND_MAP_OPTIONS: Array<{
  id: BackgroundMapType;
  label: string;
  attribution: string;
  maxZoom: number;
}> = [
  {id: 'gsi_pale', label: '地理院 淡色地図', attribution: '地理院タイル (淡色)', maxZoom: 18},
  {id: 'gsi_std', label: '地理院 標準地図', attribution: '地理院タイル (標準)', maxZoom: 18},
  {id: 'gsi_photo', label: '地理院 航空写真', attribution: '地理院タイル (空中写真)', maxZoom: 18},
  {id: 'gsi_blank', label: '地理院 白地図', attribution: '地理院タイル (白地図)', maxZoom: 14},
  {id: 'osm', label: 'OpenStreetMap', attribution: '© OpenStreetMap contributors', maxZoom: 18},
  {id: 'grid', label: 'グリッド白紙', attribution: '平面直角座標グリッド', maxZoom: 18},
];

export type MapOrientMode = 'north' | 'ts_up' | 'mirror_up' | 'compass' | 'manual';

function normalizeSignedDeg(deg: number): number {
  let d = ((deg % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}

const MAP_ORIENT_STORAGE_KEY = 's5_plan_map_orient_v1';
let persistedMapOrientCache: {orientMode: MapOrientMode; mapRotationDeg: number} | null = null;
let compassPermissionGrantedInSession = false;

function isValidMapOrientMode(v: unknown): v is MapOrientMode {
  return (
    v === 'north' ||
    v === 'ts_up' ||
    v === 'mirror_up' ||
    v === 'compass' ||
    v === 'manual'
  );
}

function loadPersistedMapOrient(): {
  orientMode: MapOrientMode;
  mapRotationDeg: number;
  autoRotateByHeading: boolean;
} {
  let raw = persistedMapOrientCache;
  if (!raw) {
    try {
      const saved = window.localStorage.getItem(MAP_ORIENT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as {orientMode?: unknown; mapRotationDeg?: unknown};
        if (isValidMapOrientMode(parsed.orientMode)) {
          const deg =
            typeof parsed.mapRotationDeg === 'number' && Number.isFinite(parsed.mapRotationDeg)
              ? normalizeSignedDeg(parsed.mapRotationDeg)
              : 0;
          raw = {orientMode: parsed.orientMode, mapRotationDeg: deg};
          persistedMapOrientCache = raw;
        }
      }
    } catch {
      // ignore storage errors
    }
  }
  if (!raw) {
    return {orientMode: 'north', mapRotationDeg: 0, autoRotateByHeading: false};
  }
  if (raw.orientMode === 'compass') {
    const devOrient =
      typeof window !== 'undefined'
        ? (window.DeviceOrientationEvent as
            | (typeof DeviceOrientationEvent & {
                requestPermission?: () => Promise<'granted' | 'denied'>;
              })
            | undefined)
        : undefined;
    const needsPrompt = Boolean(devOrient && typeof devOrient.requestPermission === 'function');
    if (needsPrompt && !compassPermissionGrantedInSession) {
      return {
        orientMode: Math.abs(raw.mapRotationDeg) > 0.05 ? 'manual' : 'north',
        mapRotationDeg: raw.mapRotationDeg,
        autoRotateByHeading: false,
      };
    }
    return {
      orientMode: 'compass',
      mapRotationDeg: raw.mapRotationDeg,
      autoRotateByHeading: true,
    };
  }
  return {
    orientMode: raw.orientMode,
    mapRotationDeg: raw.orientMode === 'north' ? 0 : raw.mapRotationDeg,
    autoRotateByHeading: false,
  };
}

function savePersistedMapOrient(orientMode: MapOrientMode, mapRotationDeg: number): void {
  const safeDeg =
    orientMode === 'north'
      ? 0
      : Number.isFinite(mapRotationDeg)
      ? normalizeSignedDeg(mapRotationDeg)
      : 0;
  persistedMapOrientCache = {orientMode, mapRotationDeg: safeDeg};
  try {
    window.localStorage.setItem(
      MAP_ORIENT_STORAGE_KEY,
      JSON.stringify(persistedMapOrientCache)
    );
  } catch {
    // ignore storage errors
  }
}

const MAP_VIEWPORT_STORAGE_KEY = 's5_plan_map_viewport_v1';
const MAP_JOB_VIEWPORTS_STORAGE_KEY = 's5_plan_map_job_viewports_v1';
const EDGE_LENGTHS_STORAGE_KEY = 's5_plan_map_show_edge_lengths_v1';
type SavedViewportEntry = {
  zone: number;
  cx: number;
  cy: number;
  ppm: number;
  updatedAt?: number;
};
let persistedMapViewportCache: SavedViewportEntry | null = null;
let persistedJobViewportsCache: Record<string, SavedViewportEntry> | null = null;
let lastHandledFocusSeq = 0;
let lastHandledFocusRequestSeq = 0;

const MIN_MAP_PPM = 0.0005;
const MAX_MAP_PPM = 1000;

function isValidViewportEntry(entry: unknown): entry is SavedViewportEntry {
  if (!entry || typeof entry !== 'object') return false;
  const parsed = entry as {zone?: unknown; cx?: unknown; cy?: unknown; ppm?: unknown};
  return (
    typeof parsed.zone === 'number' &&
    typeof parsed.cx === 'number' &&
    typeof parsed.cy === 'number' &&
    typeof parsed.ppm === 'number' &&
    Number.isFinite(parsed.cx) &&
    Number.isFinite(parsed.cy) &&
    Number.isFinite(parsed.ppm) &&
    parsed.ppm >= MIN_MAP_PPM &&
    parsed.ppm <= MAX_MAP_PPM
  );
}

function getJobViewportsMap(): Record<string, SavedViewportEntry> {
  if (persistedJobViewportsCache) return persistedJobViewportsCache;
  const map: Record<string, SavedViewportEntry> = {};
  try {
    const saved = window.localStorage.getItem(MAP_JOB_VIEWPORTS_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (isValidViewportEntry(v)) {
            map[k] = v;
          }
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  persistedJobViewportsCache = map;
  return map;
}

function loadPersistedMapViewport(
  zone: number,
  jobId?: string
): {center: {cx: number; cy: number}; ppm: number} | null {
  if (jobId) {
    const entry = getJobViewportsMap()[jobId];
    if (!entry || entry.zone !== zone) return null;
    return {
      center: {cx: entry.cx, cy: entry.cy},
      ppm: entry.ppm,
    };
  }
  let raw = persistedMapViewportCache;
  if (!raw) {
    try {
      const saved = window.localStorage.getItem(MAP_VIEWPORT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as unknown;
        if (isValidViewportEntry(parsed)) {
          raw = parsed;
          persistedMapViewportCache = raw;
        }
      }
    } catch {
      // ignore storage errors
    }
  }
  if (!raw || raw.zone !== zone) return null;
  return {
    center: {cx: raw.cx, cy: raw.cy},
    ppm: raw.ppm,
  };
}

function savePersistedMapViewport(
  zone: number,
  cx: number,
  cy: number,
  ppm: number,
  jobId?: string
): void {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(ppm)) return;
  const safePpm = Math.max(MIN_MAP_PPM, Math.min(MAX_MAP_PPM, ppm));
  const entry: SavedViewportEntry = {zone, cx, cy, ppm: safePpm, updatedAt: Date.now()};
  if (jobId) {
    const map = getJobViewportsMap();
    map[jobId] = entry;
    const keys = Object.keys(map);
    if (keys.length > 25) {
      keys
        .sort((a, b) => (map[a].updatedAt ?? 0) - (map[b].updatedAt ?? 0))
        .slice(0, keys.length - 25)
        .forEach((oldKey) => {
          delete map[oldKey];
        });
    }
    try {
      window.localStorage.setItem(MAP_JOB_VIEWPORTS_STORAGE_KEY, JSON.stringify(map));
    } catch {
      // ignore storage errors
    }
    return;
  }
  persistedMapViewportCache = entry;
  try {
    window.localStorage.setItem(
      MAP_VIEWPORT_STORAGE_KEY,
      JSON.stringify(persistedMapViewportCache)
    );
  } catch {
    // ignore storage errors
  }
}

function niceGridStep(targetMeters: number): number {
  const safe = Math.max(0.05, targetMeters);
  const exp = Math.floor(Math.log10(safe));
  const base = Math.pow(10, exp);
  const f = safe / base;
  if (f <= 1.5) return base;
  if (f <= 3.5) return 2 * base;
  if (f <= 7.5) return 5 * base;
  return 10 * base;
}

interface SurveyPlanMapProps {
  points: SurveyPoint[];
  lines: SurveyLine[];
  station: StationSetup;
  telemetry: S5Telemetry;
  simPrism: {x: number; y: number; z: number};
  stakeoutTargetId: string | null;
  isSimulator: boolean;
  jobId?: string;
  zone?: number;
  backgroundMap?: BackgroundMapType;
  onChangeBackgroundMap?: (bg: BackgroundMapType) => void;
  focusSeq?: number;
  focusRequest?: {
    seq: number;
    mode: 'fit_visible' | 'point' | 'station';
    pointId?: string;
  } | null;
  isExpanded?: boolean;
  showLayerTools?: boolean;
  mapOverlay?: MapOverlayConfig | null;
  onUpdateMapOverlay?: (overlay: MapOverlayConfig | null) => void;
  photos?: JobPhoto[];
  onOpenCamera?: () => void;
  onOpenCameraForPoint?: (pt: SurveyPoint) => void;
  onUnlinkPointPhotos?: (pt: SurveyPoint) => void;
  onToggleExpand?: () => void;
  onSelectPoint: (pt: SurveyPoint) => void;
  onMoveSimPrism: (x: number, y: number) => void;
  onAddLine?: (line: Omit<SurveyLine, 'id'>) => void;
  onUpdateLine?: (lineId: string, patch: Partial<SurveyLine>) => void;
  onDeleteLine?: (lineId: string) => void;
  highlightStationId?: string | null;
  highlightBacksightId?: string | null;
  highlightResectionIds?: string[];
  compactToolbar?: boolean;
  hidePointPopup?: boolean;
  showLineDrawTool?: boolean;
  onSetAsStationPoint?: (pt: SurveyPoint) => void;
  onSetAsBacksightPoint?: (pt: SurveyPoint) => void;
  onMoveStation?: () => void;
  onMoveStationToPoint?: (pt: SurveyPoint) => void;
  observations?: RawObservation[];
  onTurnToPoint?: (pt: SurveyPoint) => void;
  cadPalette?: boolean;
  cadObsMode?: 'point' | 'line' | 'parallel' | 'rect' | null;
  cadObsModeLabel?: string;
  cadActivePointIds?: string[];
  cadLineStyle?: LineStyleType;
  onChangeCadLineStyle?: (style: LineStyleType) => void;
  cadLineColor?: string | null;
  onChangeCadLineColor?: (color: string | null) => void;
  onUndoCadLineVertex?: () => void;
  onCloseCadLinePolygon?: () => void;
  onCadTapPoint?: (pt: SurveyPoint) => void;
  onStartLineFromPoint?: (pt: SurveyPoint) => void;
  lastObservedName?: string;
  parallelPickTrigger?: number;
  onSelectCadObsMode?: (mode: 'point' | 'line' | 'parallel' | 'rect') => void;
  onClearCadObsMode?: () => void;
  memos?: CadMemo[];
  onAddMemo?: (memo: Omit<CadMemo, 'id' | 'createdAt'>) => void;
  onDeleteMemo?: (id: string) => void;
  onAddPointFromMap?: (pt: {x: number; y: number}) => void;
  onAddCadPolyline?: (
    coords: Array<{x: number; y: number}>,
    name: string,
    style: LineStyleType,
    closed?: boolean,
    color?: string
  ) => void;
  hideTopToolbar?: boolean;
  hideMapHeaderBar?: boolean;
  hideFloatingCadButton?: boolean;
  planeTableOnly?: boolean;
  gisKnownPointMode?: boolean;
  externalModeReq?: {
    mode:
      | 'pan'
      | 'turn_ts'
      | 'move_prism'
      | 'draw_line'
      | 'add_point'
      | 'draw_rect'
      | 'parallel_line'
      | 'delete_item'
      | 'add_memo'
      | 'link_photo'
      | 'place_structure';
    seq: number;
  } | null;
  onInteractionModeChange?: (mode: string) => void;
  showPointLabels?: boolean;
  onTogglePointLabels?: () => void;
  savedAreas?: SavedAreaRecord[];
  showEdgeLengths?: boolean;
  onToggleEdgeLengths?: () => void;
  showSavedAreas?: boolean;
  onToggleSavedAreas?: () => void;
  structures?: CadStructure[];
  onPlaceStructure?: (params: {
    kind: CadStructureKind;
    x: number;
    y: number;
    topZ: number;
    pointId?: string;
    pointName?: string;
  }) => void;
  onOpenStructure?: (st: CadStructure) => void;
  onDeleteStructure?: (id: string) => void;
  gisLayers?: GisLayer[];
  gisMaxDisplaySpanM?: number;
  onChangeGisMaxDisplaySpanM?: (spanM: number) => void;
  onUpdateGisLayer?: (layerId: string, patch: Partial<GisLayer>) => void;
  onOpenSettingsGis?: () => void;
  onPromoteGisFeature?: (
    pt: Omit<SurveyPoint, 'id' | 'createdAt'>,
    action: 'register' | 'station' | 'backsight'
  ) => SurveyPoint | void;
  onRegisterGpsPoint?: (
    pt: Omit<SurveyPoint, 'id' | 'createdAt'>,
    action: 'register' | 'station'
  ) => SurveyPoint | void;
  quickAction?: {
    label: string;
    disabled?: boolean;
    onClick: () => void;
  };
  pickModeLabel?: string | null;
  onPickPointOnMap?: (pt: SurveyPoint) => void;
  onPickLocationOnMap?: (loc: {x: number; y: number}) => void;
  onMapEmptyTap?: () => void;
  pickedPointBadges?: Record<string, {label: string; color?: string}>;
  /** Optional per-point color override (e.g., station color before merge, unified color after merge) */
  pointColorOverrides?: Record<string, string>;
  previewLineSegments?: Array<{
    from: {x: number; y: number};
    to: {x: number; y: number};
    dashed?: boolean;
    color?: string;
    label?: string;
    strokeWidth?: number;
    opacity?: number;
    skipObstacle?: boolean;
  }>;
  previewPoint?: {x: number; y: number; label: string} | null;
  totalPointCount?: number;
  hiddenPointCount?: number;
  onOpenPointVisibility?: () => void;
  dxfLineCount?: number;
  hideDxfLines?: boolean;
  onToggleHideDxfLines?: () => void;
  importBatches?: ImportBatch[];
  hiddenImportBatchIds?: string[];
  onToggleImportBatchVisibility?: (batchId: string) => void;
  showStakedStatus?: boolean;
  initialHighlightStaked?: boolean;
  onTogglePointStaked?: (pt: SurveyPoint, nextStaked: boolean, deltaMm?: number) => void;
  planeTableToolbarSlot?: React.ReactNode;
  planeTableCollapsedSlot?: React.ReactNode;
  stakeoutOrientMode?: 'mirror' | 'instrument';
  onChangeStakeoutOrientMode?: (mode: 'mirror' | 'instrument') => void;
  onGpsPositionChange?: (pos: {x: number; y: number; accuracyM: number} | null) => void;
  hideStakeoutRemainingLabel?: boolean;
  hideSightAndPrismVectors?: boolean;
  hideStation?: boolean;
  showElevation?: boolean;
  pointLabelMode?: 'name' | 'elevation';
  className?: string;
}

export const SurveyPlanMap: React.FC<SurveyPlanMapProps> = ({
  points,
  lines,
  station,
  telemetry,
  simPrism,
  stakeoutTargetId,
  isSimulator,
  jobId,
  zone = 2,
  backgroundMap = 'gsi_pale',
  onChangeBackgroundMap,
  focusSeq = 0,
  focusRequest = null,
  isExpanded = false,
  showLayerTools = false,
  mapOverlay = null,
  onUpdateMapOverlay,
  photos = [],
  onOpenCamera,
  onOpenCameraForPoint,
  onUnlinkPointPhotos,
  onToggleExpand,
  onSelectPoint,
  onMoveSimPrism,
  onAddLine,
  onUpdateLine,
  onDeleteLine,
  highlightStationId = null,
  highlightBacksightId = null,
  highlightResectionIds,
  compactToolbar = false,
  hidePointPopup = false,
  showLineDrawTool = true,
  onSetAsStationPoint,
  onSetAsBacksightPoint,
  onMoveStation,
  onMoveStationToPoint,
  observations = [],
  onTurnToPoint,
  cadPalette = false,
  cadObsMode = null,
  cadObsModeLabel,
  cadActivePointIds = [],
  cadLineStyle = 'boundary',
  onChangeCadLineStyle,
  cadLineColor: cadLineColorProp,
  onChangeCadLineColor,
  onUndoCadLineVertex,
  onCloseCadLinePolygon,
  onCadTapPoint,
  onStartLineFromPoint,
  lastObservedName,
  parallelPickTrigger = 0,
  onSelectCadObsMode,
  onClearCadObsMode,
  memos = [],
  onAddMemo,
  onDeleteMemo,
  onAddPointFromMap,
  onAddCadPolyline,
  hideTopToolbar = false,
  hideMapHeaderBar = false,
  hideFloatingCadButton = false,
  planeTableOnly = false,
  gisKnownPointMode = false,
  externalModeReq = null,
  onInteractionModeChange,
  showPointLabels: showPointLabelsProp = true,
  onTogglePointLabels,
  savedAreas = [],
  showEdgeLengths: showEdgeLengthsProp,
  onToggleEdgeLengths,
  showSavedAreas: showSavedAreasProp,
  onToggleSavedAreas,
  structures = [],
  onPlaceStructure,
  onOpenStructure,
  onDeleteStructure,
  gisLayers = [],
  gisMaxDisplaySpanM = 2500,
  onChangeGisMaxDisplaySpanM,
  onUpdateGisLayer,
  onOpenSettingsGis,
  onPromoteGisFeature,
  onRegisterGpsPoint,
  quickAction,
  pickModeLabel = null,
  onPickPointOnMap,
  onPickLocationOnMap,
  onMapEmptyTap,
  pickedPointBadges,
  pointColorOverrides,
  previewLineSegments,
  previewPoint = null,
  totalPointCount,
  hiddenPointCount = 0,
  onOpenPointVisibility,
  dxfLineCount = 0,
  hideDxfLines = false,
  onToggleHideDxfLines,
  importBatches = [],
  hiddenImportBatchIds = [],
  onToggleImportBatchVisibility,
  showStakedStatus = false,
  initialHighlightStaked = false,
  onTogglePointStaked,
  planeTableToolbarSlot,
  planeTableCollapsedSlot,
  onChangeStakeoutOrientMode,
  onGpsPositionChange,
  hideStakeoutRemainingLabel = false,
  hideSightAndPrismVectors = false,
  hideStation = false,
  showElevation = false,
  pointLabelMode = 'name',
  className = '',
}) => {
  const rawSvgUid = useId();
  const labelShadowId = `cadLblSh_${rawSvgUid.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const svgTransformRef = useRef<HTMLDivElement | null>(null);
  const overlayFileRef = useRef<HTMLInputElement | null>(null);
  const activePointersRef = useRef<Map<number, {x: number; y: number}>>(new Map());
  const wasMultiTouchRef = useRef(false);
  const pinchEndedAtRef = useRef(0);
  const pinchPointerIdsRef = useRef<[number, number] | null>(null);
  const pinchStateRef = useRef<{
    dist: number;
    ppm: number;
    rotDeg: number;
    worldMid: {x: number; y: number};
  } | null>(null);
  const wrapRectRef = useRef<DOMRect | null>(null);
  const pendingViewRef = useRef<{cx: number; cy: number; ppm: number; rotDeg: number} | null>(null);
  const gestureRafRef = useRef<number | null>(null);
  const memoRafRef = useRef<number | null>(null);
  const panDragRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    cx: number;
    cy: number;
    ppm: number;
    rotDeg: number;
    startedOnNode: boolean;
    moved: boolean;
  } | null>(null);
  const [internalExpanded, setInternalExpanded] = useState(false);
  const [canvasSize, setCanvasSize] = useState<{width: number; height: number}>({
    width: 380,
    height: 440,
  });
  const hasMeasuredRef = useRef(false);

  const viewWidth = canvasSize.width;
  const viewHeight = canvasSize.height;

  const computePointsFit = (w = viewWidth, h = viewHeight) => {
    const src = points.length > 0 ? points : [{x: station.stationX, y: station.stationY}];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < src.length; i++) {
      const p = src[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const cx = (minY + maxY) / 2;
    const cy = (minX + maxX) / 2;
    const spanX = Math.max(12, maxX - minX);
    const spanY = Math.max(12, maxY - minY);
    const ppm = Math.min((w * 0.72) / spanY, (h * 0.72) / spanX);
    return {
      center: {cx, cy},
      ppm: Math.max(0.001, Math.min(35, ppm)),
    };
  };

  const computeInitialFit = (w = viewWidth, h = viewHeight) => {
    const fit = computePointsFit(w, h);
    if (focusRequest?.mode === 'point' && focusRequest.pointId) {
      const reqPt = points.find((p) => p.id === focusRequest.pointId);
      if (reqPt) {
        return {
          center: {cx: reqPt.y, cy: reqPt.x},
          ppm: Math.max(12, fit.ppm),
        };
      }
    }
    if (focusRequest?.mode === 'fit_visible') {
      return fit;
    }
    const targetPt = stakeoutTargetId ? points.find((p) => p.id === stakeoutTargetId) : null;
    const highlightPt = highlightStationId ? points.find((p) => p.id === highlightStationId) : null;
    const stationPt = points.find((p) => p.name === station.stationName);

    let focusX = fit.center.cy;
    let focusY = fit.center.cx;

    if (targetPt) {
      if (Math.hypot(targetPt.x - station.stationX, targetPt.y - station.stationY) > 60) {
        focusX = targetPt.x;
        focusY = targetPt.y;
      } else {
        focusX = (targetPt.x + station.stationX) / 2;
        focusY = (targetPt.y + station.stationY) / 2;
      }
    } else if (highlightPt) {
      focusX = highlightPt.x;
      focusY = highlightPt.y;
    } else if (stationPt) {
      const nearby = points.filter(
        (p) => Math.hypot(p.x - stationPt.x, p.y - stationPt.y) <= 80
      );
      if (nearby.length > 1) {
        const avgX = nearby.reduce((s, p) => s + p.x, 0) / nearby.length;
        const avgY = nearby.reduce((s, p) => s + p.y, 0) / nearby.length;
        focusX = stationPt.x * 0.45 + avgX * 0.55;
        focusY = stationPt.y * 0.45 + avgY * 0.55;
      } else {
        focusX = stationPt.x;
        focusY = stationPt.y;
      }
    } else if (points.length === 0) {
      const firstGisWithBounds = gisLayers.find((g) => g.visible && g.bounds);
      if (firstGisWithBounds?.bounds) {
        const b = firstGisWithBounds.bounds;
        const spanX = Math.max(12, b.maxX - b.minX);
        const spanY = Math.max(12, b.maxY - b.minY);
        const gisPpm = Math.min((w * 0.72) / spanY, (h * 0.72) / spanX);
        return {
          center: {cx: (b.minY + b.maxY) / 2, cy: (b.minX + b.maxX) / 2},
          ppm: Math.max(0.001, Math.min(35, gisPpm)),
        };
      }
      focusX = station.stationX;
      focusY = station.stationY;
    }

    const zoomedPpm =
      fit.ppm >= 16
        ? Math.min(45, fit.ppm * 1.4)
        : Math.min(40, Math.max(12, fit.ppm * 2.5));

    return {
      center: {cx: focusY, cy: focusX},
      ppm: zoomedPpm,
    };
  };

  const initialViewportRef = useRef<{
    center: {cx: number; cy: number};
    ppm: number;
    hasPersisted: boolean;
  } | null>(null);
  if (!initialViewportRef.current) {
    const saved = loadPersistedMapViewport(zone, jobId);
    if (saved) {
      initialViewportRef.current = {center: saved.center, ppm: saved.ppm, hasPersisted: true};
    } else {
      const fit = computeInitialFit();
      initialViewportRef.current = {center: fit.center, ppm: fit.ppm, hasPersisted: false};
    }
  }
  const hasPersistedViewportRef = useRef<boolean>(initialViewportRef.current.hasPersisted);
  const [center, setCenter] = useState<{cx: number; cy: number}>(
    initialViewportRef.current.center
  );
  const [pixelsPerMeter, setPixelsPerMeter] = useState<number>(initialViewportRef.current.ppm);
  const initialOrient = useMemo(() => loadPersistedMapOrient(), []);
  const [mapRotationDeg, setMapRotationDeg] = useState<number>(initialOrient.mapRotationDeg);
  const [orientMode, setOrientMode] = useState<MapOrientMode>(initialOrient.orientMode);
  const [showOrientMenu, setShowOrientMenu] = useState<boolean>(false);
  const [autoRotateByHeading, setAutoRotateByHeading] = useState<boolean>(
    initialOrient.autoRotateByHeading
  );

  useEffect(() => {
    savePersistedMapOrient(orientMode, mapRotationDeg);
  }, [orientMode, mapRotationDeg]);
  const centerRef = useRef(center);
  centerRef.current = center;
  const ppmRef = useRef(pixelsPerMeter);
  ppmRef.current = pixelsPerMeter;
  const zoneRef = useRef(zone);
  zoneRef.current = zone;
  const jobIdRef = useRef(jobId);
  jobIdRef.current = jobId;
  const prevJobZoneRef = useRef<{jobId?: string; zone: number}>({jobId, zone});
  const skipFirstViewportSaveRef = useRef(!initialViewportRef.current.hasPersisted);
  useEffect(() => {
    const prev = prevJobZoneRef.current;
    if (prev.jobId === jobId && prev.zone === zone) return;
    prevJobZoneRef.current = {jobId, zone};
    const saved = loadPersistedMapViewport(zone, jobId);
    if (saved) {
      setCenter(saved.center);
      setPixelsPerMeter(saved.ppm);
      hasPersistedViewportRef.current = true;
    } else {
      const fit = computeInitialFit();
      setCenter(fit.center);
      setPixelsPerMeter(fit.ppm);
      hasPersistedViewportRef.current = false;
      skipFirstViewportSaveRef.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, zone]);
  useEffect(() => {
    if (skipFirstViewportSaveRef.current) {
      skipFirstViewportSaveRef.current = false;
      return;
    }
    savePersistedMapViewport(zone, center.cx, center.cy, pixelsPerMeter, jobId);
  }, [jobId, zone, center.cx, center.cy, pixelsPerMeter]);
  useEffect(() => {
    return () => {
      if (hasPersistedViewportRef.current) {
        savePersistedMapViewport(
          zoneRef.current,
          centerRef.current.cx,
          centerRef.current.cy,
          ppmRef.current,
          jobIdRef.current
        );
      }
    };
  }, []);
  const rotRef = useRef(mapRotationDeg);
  rotRef.current = mapRotationDeg;
  const renderedViewRef = useRef<{cx: number; cy: number; ppm: number; rotDeg: number}>({
    cx: center.cx,
    cy: center.cy,
    ppm: pixelsPerMeter,
    rotDeg: mapRotationDeg,
  });
  const autoRotateRef = useRef(autoRotateByHeading);
  autoRotateRef.current = autoRotateByHeading;
  const headingSensorSeenAtRef = useRef(0);
  const absOrientationActiveRef = useRef(false);
  const smoothedHeadingRef = useRef<number | null>(null);
  const viewSizeRef = useRef({w: viewWidth, h: viewHeight});
  viewSizeRef.current = {w: viewWidth, h: viewHeight};
  const [interactionMode, setInteractionMode] = useState<
    | 'pan'
    | 'turn_ts'
    | 'move_prism'
    | 'draw_line'
    | 'add_point'
    | 'add_known_point'
    | 'draw_rect'
    | 'parallel_line'
    | 'delete_item'
    | 'add_memo'
    | 'link_photo'
    | 'place_structure'
  >('pan');
  const [structureKindDraft, setStructureKindDraft] = useState<CadStructureKind>('gutter_u');
  const [slewFeedback, setSlewFeedback] = useState<string | null>(null);
  const slewTimerRef = useRef<number | null>(null);
  const [cadDrawerOpen, setCadDrawerOpen] = useState(false);
  const [rectMethod, setRectMethod] = useState<'2pt' | '3pt'>('2pt');
  const [rectDraftPts, setRectDraftPts] = useState<
    Array<{x: number; y: number; name?: string}>
  >([]);
  const [draftMemoStroke, setDraftMemoStroke] = useState<Array<{x: number; y: number}>>([]);
  const draftMemoStrokeRef = useRef<Array<{x: number; y: number}>>([]);
  const isDrawingMemoRef = useRef(false);
  const [pendingParallelLineId, setPendingParallelLineId] = useState<string | null>(null);
  const [pendingParallelOffset, setPendingParallelOffset] = useState('1.0');
  const [pendingParallelSide, setPendingParallelSide] = useState<'right' | 'left'>('right');
  const [pendingParallelColor, setPendingParallelColor] = useState<string | null>(null);
  const [draftLineIds, setDraftLineIds] = useState<string[]>([]);
  const [draftLineStyle, setDraftLineStyle] = useState<LineStyleType>('boundary');
  const [internalDraftLineColor, setInternalDraftLineColor] = useState<string | null>(null);
  const effectiveLineColor =
    cadLineColorProp !== undefined ? cadLineColorProp : internalDraftLineColor;
  const setEffectiveLineColor = (nextColor: string | null) => {
    setInternalDraftLineColor(nextColor);
    onChangeCadLineColor?.(nextColor);
  };

  useEffect(() => {
    if (parallelPickTrigger > 0) {
      setPendingParallelLineId(null);
      setInteractionMode('parallel_line');
    }
  }, [parallelPickTrigger]);

  useEffect(() => {
    if (!externalModeReq) return;
    if (externalModeReq.mode === 'add_memo') {
      setDraftMemoStroke([]);
    } else if (externalModeReq.mode === 'draw_line') {
      setDraftLineIds([]);
    } else if (externalModeReq.mode === 'draw_rect') {
      setRectDraftPts([]);
    } else if (externalModeReq.mode === 'parallel_line') {
      setPendingParallelLineId(null);
    }
    setInteractionMode(externalModeReq.mode);
  }, [externalModeReq]);

  const onInteractionModeChangeRef = useRef(onInteractionModeChange);
  onInteractionModeChangeRef.current = onInteractionModeChange;

  useEffect(() => {
    onInteractionModeChangeRef.current?.(interactionMode);
  }, [interactionMode]);
  const pointerMovedRef = useRef(false);
  const [selectedPtId, setSelectedPtId] = useState<string | null>(null);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [mapControlsCollapsed, setMapControlsCollapsed] = useState(true);
  const [menuActivityTick, setMenuActivityTick] = useState(0);
  const bumpMenuActivity = () => setMenuActivityTick((t) => t + 1);
  const [internalShowPointLabels, setInternalShowPointLabels] = useState(true);
  const showPointLabels = onTogglePointLabels ? showPointLabelsProp : internalShowPointLabels;
  const handleTogglePointLabels = () => {
    if (onTogglePointLabels) {
      onTogglePointLabels();
    } else {
      setInternalShowPointLabels((v) => !v);
    }
  };
  const [internalShowEdgeLengths, setInternalShowEdgeLengths] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(EDGE_LENGTHS_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const showEdgeLengths =
    showEdgeLengthsProp !== undefined ? showEdgeLengthsProp : internalShowEdgeLengths;
  const handleToggleEdgeLengths = () => {
    if (onToggleEdgeLengths) {
      onToggleEdgeLengths();
    } else {
      setInternalShowEdgeLengths((prev) => {
        const next = !prev;
        try {
          window.localStorage.setItem(EDGE_LENGTHS_STORAGE_KEY, next ? '1' : '0');
        } catch {
          // ignore storage errors
        }
        return next;
      });
    }
  };
  const [internalShowSavedAreas, setInternalShowSavedAreas] = useState(true);
  const showSavedAreas =
    showSavedAreasProp !== undefined ? showSavedAreasProp : internalShowSavedAreas;
  const handleToggleSavedAreas = () => {
    if (onToggleSavedAreas) {
      onToggleSavedAreas();
    } else {
      setInternalShowSavedAreas((v) => !v);
    }
  };
  const [showSavedAreasPanel, setShowSavedAreasPanel] = useState(false);
  const [showLayerPanel, setShowLayerPanel] = useState(false);
  const [avoidLabelOverlap, setAvoidLabelOverlap] = useState(true);
  const [compactLabelSize, setCompactLabelSize] = useState(false);
  const [highlightStakedOnly, setHighlightStakedOnly] = useState(initialHighlightStaked);
  useEffect(() => {
    setHighlightStakedOnly(initialHighlightStaked);
  }, [initialHighlightStaked]);
  const stakedPointCount = useMemo(
    () => (showStakedStatus ? points.reduce((n, p) => n + (p.staked ? 1 : 0), 0) : 0),
    [points, showStakedStatus]
  );
  const effectiveHighlightStakedOnly = showStakedStatus && highlightStakedOnly && stakedPointCount > 0;

  // Auto-minimize map menu after brief inactivity when drawer is closed
  useEffect(() => {
    if (mapControlsCollapsed || showLayerPanel) return;
    const timer = window.setTimeout(() => {
      setMapControlsCollapsed(true);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [mapControlsCollapsed, showLayerPanel, menuActivityTick]);

  // Smartphone orientation compass auto-rotation
  useEffect(() => {
    if (!autoRotateByHeading) return;
    headingSensorSeenAtRef.current = 0;
    absOrientationActiveRef.current = false;
    smoothedHeadingRef.current = null;
    let lastCommitAt = 0;

    const norm360 = (deg: number) => ((deg % 360) + 360) % 360;
    const shortDiff = (target: number, current: number) =>
      ((target - current + 540) % 360) - 180;

    const applyHeadingDeg = (rawCompass: number) => {
      if (pinchStateRef.current) return;
      const screenAngle =
        typeof window.screen?.orientation?.angle === 'number'
          ? window.screen.orientation.angle
          : typeof (window as unknown as {orientation?: number}).orientation === 'number'
          ? (window as unknown as {orientation: number}).orientation
          : 0;
      const compensated = norm360(rawCompass + screenAngle);
      const prev = smoothedHeadingRef.current;
      const smoothed =
        prev === null
          ? compensated
          : norm360(prev + shortDiff(compensated, prev) * 0.25);
      smoothedHeadingRef.current = smoothed;

      const targetRot = -smoothed;
      const now = Date.now();
      if (now - lastCommitAt < 85) return;
      if (Math.abs(shortDiff(targetRot, rotRef.current)) < 1.2) return;
      lastCommitAt = now;
      if (pendingViewRef.current) {
        pendingViewRef.current = {
          ...pendingViewRef.current,
          rotDeg: targetRot,
        };
      }
      rotRef.current = targetRot;
      setMapRotationDeg(targetRot);
    };

    const handleOrientation = (ev: DeviceOrientationEvent, isAbsoluteEvent: boolean) => {
      const evAny = ev as DeviceOrientationEvent & {
        webkitCompassHeading?: number;
      };
      let compassHeading: number | null = null;
      if (
        typeof evAny.webkitCompassHeading === 'number' &&
        Number.isFinite(evAny.webkitCompassHeading)
      ) {
        compassHeading = evAny.webkitCompassHeading;
      } else if (typeof ev.alpha === 'number' && Number.isFinite(ev.alpha)) {
        if (isAbsoluteEvent || ev.absolute === true) {
          absOrientationActiveRef.current = true;
          compassHeading = norm360(360 - ev.alpha);
        } else if (!absOrientationActiveRef.current) {
          compassHeading = norm360(360 - ev.alpha);
        }
      }
      if (compassHeading === null) return;
      headingSensorSeenAtRef.current = Date.now();
      applyHeadingDeg(compassHeading);
    };

    const onAbs = (e: Event) => handleOrientation(e as DeviceOrientationEvent, true);
    const onRel = (e: Event) => handleOrientation(e as DeviceOrientationEvent, false);
    window.addEventListener('deviceorientationabsolute', onAbs);
    window.addEventListener('deviceorientation', onRel);
    return () => {
      window.removeEventListener('deviceorientationabsolute', onAbs);
      window.removeEventListener('deviceorientation', onRel);
    };
  }, [autoRotateByHeading]);

  const handleSelectOrientMode = async (next: MapOrientMode) => {
    setShowOrientMenu(false);
    if (next === 'north') {
      setAutoRotateByHeading(false);
      setOrientMode('north');
      setMapRotationDeg(0);
      return;
    }
    if (next === 'ts_up' || next === 'mirror_up') {
      setAutoRotateByHeading(false);
      setOrientMode(next);
      onChangeStakeoutOrientMode?.(next === 'ts_up' ? 'instrument' : 'mirror');
      return;
    }
    if (next === 'compass') {
      if (autoRotateByHeading) {
        setAutoRotateByHeading(false);
        setOrientMode('north');
        setMapRotationDeg(0);
        return;
      }
      const devOrient = window.DeviceOrientationEvent as
        | (typeof DeviceOrientationEvent & {
            requestPermission?: () => Promise<'granted' | 'denied'>;
          })
        | undefined;
      if (devOrient && typeof devOrient.requestPermission === 'function') {
        try {
          const res = await devOrient.requestPermission();
          if (res !== 'granted') return;
          compassPermissionGrantedInSession = true;
        } catch {
          return;
        }
      }
      setOrientMode('compass');
      setAutoRotateByHeading(true);
    }
  };

  // Smartphone GPS live tracking state
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const [gpsFollow, setGpsFollow] = useState(true);
  const [gpsLocating, setGpsLocating] = useState(false);
  const [gpsWatchKey, setGpsWatchKey] = useState(0);
  const [gpsState, setGpsState] = useState<GpsLocationState | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const gpsWatchIdRef = useRef<number | null>(null);
  const gpsFirstCenterDoneRef = useRef(false);

  const onGpsPositionChangeRef = useRef(onGpsPositionChange);
  onGpsPositionChangeRef.current = onGpsPositionChange;

  useEffect(() => {
    if (!onGpsPositionChangeRef.current) return;
    if (gpsEnabled && gpsState && Number.isFinite(gpsState.x) && Number.isFinite(gpsState.y)) {
      onGpsPositionChangeRef.current({
        x: gpsState.x,
        y: gpsState.y,
        accuracyM: gpsState.accuracyM,
      });
    } else {
      onGpsPositionChangeRef.current(null);
    }
  }, [gpsEnabled, gpsState]);

  // GIS PMTiles rendering and feature inspection state
  const [pmtileRev, setPmtileRev] = useState(0);
  const [editingGisLayerId, setEditingGisLayerId] = useState<string | null>(null);
  const [editingGisLayerName, setEditingGisLayerName] = useState('');
  const [selectedGisFeat, setSelectedGisFeat] = useState<GisFeatureItem | null>(null);
  const [selectedGisVertexIdx, setSelectedGisVertexIdx] = useState<number | null>(null);
  const [gisPromoteName, setGisPromoteName] = useState('');
  const [gisPromoteZ, setGisPromoteZ] = useState('0.000');

  // Press-and-hold continuous zoom state
  const zoomHoldDelayRef = useRef<number | null>(null);
  const zoomHoldRafRef = useRef<number | null>(null);
  const zoomHoldLastTsRef = useRef<number>(0);

  const stopHoldZoom = () => {
    if (zoomHoldDelayRef.current !== null) {
      window.clearTimeout(zoomHoldDelayRef.current);
      zoomHoldDelayRef.current = null;
    }
    if (zoomHoldRafRef.current !== null) {
      window.cancelAnimationFrame(zoomHoldRafRef.current);
      zoomHoldRafRef.current = null;
    }
  };

  const startHoldZoom = (dir: 'in' | 'out') => {
    stopHoldZoom();
    const stepFactor = dir === 'in' ? 1.32 : 1 / 1.32;
    setPixelsPerMeter((p) => Math.max(MIN_MAP_PPM, Math.min(MAX_MAP_PPM, p * stepFactor)));
    zoomHoldDelayRef.current = window.setTimeout(() => {
      zoomHoldDelayRef.current = null;
      zoomHoldLastTsRef.current = performance.now();
      const tick = (now: number) => {
        const dt = Math.min(0.1, Math.max(0, (now - zoomHoldLastTsRef.current) / 1000));
        zoomHoldLastTsRef.current = now;
        const rate = dir === 'in' ? Math.pow(2.6, dt) : Math.pow(2.6, -dt);
        setPixelsPerMeter((p) => Math.max(MIN_MAP_PPM, Math.min(MAX_MAP_PPM, p * rate)));
        zoomHoldRafRef.current = window.requestAnimationFrame(tick);
      };
      zoomHoldRafRef.current = window.requestAnimationFrame(tick);
    }, 180);
  };

  useEffect(() => {
    window.addEventListener('blur', stopHoldZoom);
    return () => {
      window.removeEventListener('blur', stopHoldZoom);
      stopHoldZoom();
    };
  }, []);
  const [tapKnownPtDraft, setTapKnownPtDraft] = useState<{
    x: number;
    y: number;
    name: string;
    z: string;
    code: string;
    lat?: number;
    lon?: number;
  } | null>(null);

  const suggestNextKnownPointName = () => {
    const existing = new Set(points.map((p) => p.name));
    let n = 1;
    while (existing.has(`K${n}`)) n++;
    return `K${n}`;
  };

  // Offline background tile cache state
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [tileCacheTick, setTileCacheTick] = useState(0);
  const [offlineAutoCache, setOfflineAutoCache] = useState<boolean>(getAutoCacheEnabled);
  const [offlineRadiusM, setOfflineRadiusM] = useState<250 | 500 | 1000>(500);
  const [offlineStats, setOfflineStats] = useState<OfflineTileCacheStats>({
    count: 0,
    totalBytes: 0,
    byMap: {},
  });
  const [offlineDownloading, setOfflineDownloading] = useState(false);
  const [offlineProgress, setOfflineProgress] = useState<PrefetchProgress | null>(null);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);
  const offlineAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onCacheUpdated = () => setTileCacheTick((v) => v + 1);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener(OFFLINE_CACHE_EVENT, onCacheUpdated);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener(OFFLINE_CACHE_EVENT, onCacheUpdated);
      offlineAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!showLayerPanel) return;
    getOfflineTileCacheStats().then(setOfflineStats);
  }, [showLayerPanel, tileCacheTick]);

  // 2-point image-to-world alignment state
  const [alignActive, setAlignActive] = useState(false);
  const [alignPxClicks, setAlignPxClicks] = useState<Array<{px: number; py: number}>>([]);
  const [alignPt1Id, setAlignPt1Id] = useState<string>(points[0]?.id ?? '');
  const [alignPt2Id, setAlignPt2Id] = useState<string>(points[1]?.id ?? points[0]?.id ?? '');

  useEffect(() => {
    if (points.length === 0) return;
    if (!points.some((p) => p.id === alignPt1Id)) setAlignPt1Id(points[0].id);
    if (!points.some((p) => p.id === alignPt2Id)) setAlignPt2Id((points[1] ?? points[0]).id);
  }, [points, alignPt1Id, alignPt2Id]);

  const prevPtsCountRef = useRef(points.length);
  const prevFirstPtRef = useRef(points[0]?.id ?? '');

  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.max(200, Math.round(el.clientWidth));
      const h = Math.max(160, Math.round(el.clientHeight));
      wrapRectRef.current = el.getBoundingClientRect();
      setCanvasSize((prev) =>
        prev.width === w && prev.height === h ? prev : {width: w, height: h}
      );
      if (!hasMeasuredRef.current) {
        hasMeasuredRef.current = true;
        if (!hasPersistedViewportRef.current) {
          const fit = computeInitialFit(w, h);
          setCenter(fit.center);
          setPixelsPerMeter(fit.ppm);
          hasPersistedViewportRef.current = true;
        }
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-recenter when new coordinates (e.g., SIMA import) are loaded or focusSeq bumps
  useEffect(() => {
    const firstId = points[0]?.id ?? '';
    const changedCluster =
      points.length > 0 &&
      ((prevFirstPtRef.current !== '' && firstId !== prevFirstPtRef.current) ||
        (prevPtsCountRef.current === 0 && points.length > 0) ||
        points.length - prevPtsCountRef.current >= 5);
    prevPtsCountRef.current = points.length;
    prevFirstPtRef.current = firstId;

    const focusSeqBumped = focusSeq > lastHandledFocusSeq;
    if (focusSeqBumped) {
      lastHandledFocusSeq = focusSeq;
    }

    if (focusSeqBumped || changedCluster) {
      const fit = computeInitialFit();
      setCenter(fit.center);
      setPixelsPerMeter(fit.ppm);
      hasPersistedViewportRef.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSeq, points.length, points[0]?.id]);

  useEffect(() => {
    if (!focusRequest || focusRequest.seq === lastHandledFocusRequestSeq) return;
    lastHandledFocusRequestSeq = focusRequest.seq;
    hasPersistedViewportRef.current = true;
    if (focusRequest.mode === 'station') {
      centerOnStation();
      setSelectedPtId(null);
      return;
    }
    if (focusRequest.mode === 'point' && focusRequest.pointId) {
      const pt = points.find((p) => p.id === focusRequest.pointId);
      if (pt) {
        setCenter({cx: pt.y, cy: pt.x});
        setPixelsPerMeter((p) => Math.max(12, p));
        setSelectedPtId(pt.id);
        return;
      }
    }
    const el = canvasWrapRef.current;
    const fitW = el && el.clientWidth > 0 ? Math.max(200, Math.round(el.clientWidth)) : viewWidth;
    const fitH = el && el.clientHeight > 0 ? Math.max(160, Math.round(el.clientHeight)) : viewHeight;
    const fit = computePointsFit(fitW, fitH);
    setCenter(fit.center);
    setPixelsPerMeter(fit.ppm);
    if (focusRequest.mode === 'fit_visible') {
      setSelectedPtId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.seq, points]);

  const gpsFollowRef = useRef(gpsFollow);
  useEffect(() => {
    gpsFollowRef.current = gpsFollow;
  }, [gpsFollow]);

  // Continuous smartphone GPS geolocation watch
  useEffect(() => {
    if (!gpsEnabled) {
      if (gpsWatchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        gpsWatchIdRef.current = null;
      }
      gpsFirstCenterDoneRef.current = false;
      setGpsLocating(false);
      return;
    }

    if (!('geolocation' in navigator)) {
      setGpsLocating(false);
      setGpsError('この端末/ブラウザではGPS位置情報に対応していません');
      return;
    }

    let cancelled = false;
    let hasReceivedFix = false;
    setGpsLocating(true);
    setGpsError(null);

    const onGeoSuccess = (pos: GeolocationPosition) => {
      if (cancelled) return;
      hasReceivedFix = true;
      const pr = latLonToPlaneRect(pos.coords.latitude, pos.coords.longitude, zone);
      const next: GpsLocationState = {
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        alt: pos.coords.altitude,
        accuracyM: pos.coords.accuracy || 10,
        headingDeg:
          typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
            ? pos.coords.heading
            : null,
        speedMps:
          typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed)
            ? pos.coords.speed
            : null,
        x: Number(pr.x.toFixed(4)),
        y: Number(pr.y.toFixed(4)),
        timestamp: pos.timestamp || Date.now(),
        isSimulated: false,
      };
      setGpsState(next);
      setGpsLocating(false);
      setGpsError(null);
      if (gpsFollowRef.current || !gpsFirstCenterDoneRef.current) {
        const isFirstCenter = !gpsFirstCenterDoneRef.current;
        gpsFirstCenterDoneRef.current = true;
        setCenter({cx: next.y, cy: next.x});
        if (isFirstCenter) {
          setPixelsPerMeter((p) => (p < 1.5 || p > 18 ? 4.5 : p));
        }
      }
    };

    const onGeoErr = (err: GeolocationPositionError) => {
      if (cancelled) return;
      if (hasReceivedFix && err.code !== 1) return;
      setGpsLocating(false);
      if (err.code === 1) {
        setGpsError('位置情報の利用が拒否されました（端末・ブラウザ設定で許可してください）');
      } else if (err.code === 2) {
        setGpsError('GPS測位が取得できません（屋外や位置情報サービスONを確認してください）');
      } else {
        setGpsError('GPS測位がタイムアウトしました（再試行するか屋外でお試しください）');
      }
    };

    // Fast coarse/cached network fix first so map jumps immediately (<1s),
    // while high-accuracy GPS watch refines coordinates continuously.
    navigator.geolocation.getCurrentPosition(
      onGeoSuccess,
      () => {
        // Ignore coarse failure and let high-accuracy fix/watch report if needed
      },
      {
        enableHighAccuracy: false,
        maximumAge: 120000,
        timeout: 4500,
      }
    );

    navigator.geolocation.getCurrentPosition(onGeoSuccess, onGeoErr, {
      enableHighAccuracy: true,
      maximumAge: 5000,
      timeout: 10000,
    });

    const wid = navigator.geolocation.watchPosition(onGeoSuccess, onGeoErr, {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 15000,
    });
    gpsWatchIdRef.current = wid;

    return () => {
      cancelled = true;
      if ('geolocation' in navigator) {
        navigator.geolocation.clearWatch(wid);
      }
      gpsWatchIdRef.current = null;
    };
  }, [gpsEnabled, zone, gpsWatchKey]);

  const worldToScreen = (xNorth: number, yEast: number) => {
    const u = (yEast - center.cx) * pixelsPerMeter;
    const v = -(xNorth - center.cy) * pixelsPerMeter;
    if (mapRotationDeg === 0) {
      return {sx: viewWidth / 2 + u, sy: viewHeight / 2 + v};
    }
    const rad = (mapRotationDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return {
      sx: viewWidth / 2 + u * c - v * s,
      sy: viewHeight / 2 + u * s + v * c,
    };
  };

  const screenToWorld = (sx: number, sy: number) => {
    const dsx = sx - viewWidth / 2;
    const dsy = sy - viewHeight / 2;
    if (mapRotationDeg === 0) {
      return {
        x: center.cy - dsy / pixelsPerMeter,
        y: center.cx + dsx / pixelsPerMeter,
      };
    }
    const rad = (mapRotationDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const u = dsx * c + dsy * s;
    const v = -dsx * s + dsy * c;
    return {
      x: center.cy - v / pixelsPerMeter,
      y: center.cx + u / pixelsPerMeter,
    };
  };

  const fitBounds = (b: {minX: number; maxX: number; minY: number; maxY: number}) => {
    const spanX = Math.max(12, b.maxX - b.minX);
    const spanY = Math.max(12, b.maxY - b.minY);
    const ppm = Math.min((viewWidth * 0.72) / spanY, (viewHeight * 0.72) / spanX);
    setCenter({
      cx: (b.minY + b.maxY) / 2,
      cy: (b.minX + b.maxX) / 2,
    });
    setPixelsPerMeter(Math.max(0.001, Math.min(35, ppm)));
  };

  const fitGisLayer = (layer: GisLayer) => {
    if (layer.bounds) {
      fitBounds(layer.bounds);
    } else if (layer.pmtilesMeta) {
      const pr = latLonToPlaneRect(
        layer.pmtilesMeta.centerLat,
        layer.pmtilesMeta.centerLon,
        zone
      );
      setCenter({cx: pr.y, cy: pr.x});
      setPixelsPerMeter(Math.max(0.2, Math.min(8, 256 / Math.pow(2, Math.max(10, layer.pmtilesMeta.maxZoom - 8)))));
    }
  };

  const fitAll = () => {
    // Fit all registered points + visible GIS layers; include station only if within 2km of points
    const fitPts = [...points];
    for (const gl of gisLayers) {
      if (!gl.visible) continue;
      if (gl.bounds) {
        fitPts.push(
          {
            id: `_gl_min_${gl.id}`,
            name: '',
            x: gl.bounds.minX,
            y: gl.bounds.minY,
            z: 0,
            code: '',
            type: 'control',
            createdAt: '',
          },
          {
            id: `_gl_max_${gl.id}`,
            name: '',
            x: gl.bounds.maxX,
            y: gl.bounds.maxY,
            z: 0,
            code: '',
            type: 'control',
            createdAt: '',
          }
        );
      }
    }
    if (fitPts.length === 0) {
      if (!planeTableOnly && !gisKnownPointMode) {
        fitPts.push({
          id: '_st',
          name: station.stationName,
          x: station.stationX,
          y: station.stationY,
          z: station.stationZ,
          code: '',
          type: 'station',
          createdAt: '',
        });
      } else {
        fitPts.push({
          id: '_origin',
          name: '',
          x: 0,
          y: 0,
          z: 0,
          code: '',
          type: 'control',
          createdAt: '',
        });
      }
    } else if (!planeTableOnly && !gisKnownPointMode) {
      const avgX = fitPts.reduce((s, p) => s + p.x, 0) / fitPts.length;
      const avgY = fitPts.reduce((s, p) => s + p.y, 0) / fitPts.length;
      const stDist = Math.hypot(station.stationX - avgX, station.stationY - avgY);
      if (stDist < 2000) {
        fitPts.push({
          id: '_st',
          name: station.stationName,
          x: station.stationX,
          y: station.stationY,
          z: station.stationZ,
          code: '',
          type: 'station',
          createdAt: '',
        });
      }
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < fitPts.length; i++) {
      const p = fitPts[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    fitBounds({
      minX,
      maxX,
      minY,
      maxY,
    });
  };

  const jumpToPoint = (pt: SurveyPoint) => {
    setCenter({cx: pt.y, cy: pt.x});
    setPixelsPerMeter((p) => Math.max(12, p));
    setSelectedPtId(pt.id);
    onSelectPoint(pt);
  };

  const centerOnStation = () => {
    setCenter({cx: station.stationY, cy: station.stationX});
    setPixelsPerMeter((p) => Math.max(12, p));
  };

  const centerOnGps = () => {
    setGpsFollow(true);
    gpsFollowRef.current = true;
    if (!gpsState) {
      gpsFirstCenterDoneRef.current = false;
      if (!gpsEnabled) {
        setGpsEnabled(true);
      } else {
        setGpsWatchKey((k) => k + 1);
      }
      return;
    }
    setCenter({cx: gpsState.y, cy: gpsState.x});
    setPixelsPerMeter((p) => (p < 1.5 || p > 18 ? 4.5 : p));
    if (!gpsEnabled) {
      gpsFirstCenterDoneRef.current = false;
      setGpsEnabled(true);
    }
  };

  const handleToggleGps = () => {
    if (gpsEnabled) {
      setGpsEnabled(false);
      setGpsError(null);
      return;
    }
    setGpsFollow(true);
    gpsFollowRef.current = true;
    gpsFirstCenterDoneRef.current = false;
    if (gpsState) {
      setCenter({cx: gpsState.y, cy: gpsState.x});
      setPixelsPerMeter((p) => (p < 1.5 || p > 18 ? 4.5 : p));
    }
    setGpsEnabled(true);
  };

  const handleSimGpsFallback = () => {
    const targetX = gpsState?.x ?? (points[0]?.x ?? station.stationX + 4.2);
    const targetY = gpsState?.y ?? (points[0]?.y ?? station.stationY - 3.6);
    const geo = planeRectToLatLon(targetX, targetY, zone);
    const sim: GpsLocationState = {
      lat: geo.lat,
      lon: geo.lon,
      alt: station.stationZ,
      accuracyM: 3.5,
      headingDeg: 45,
      speedMps: 0,
      x: Number(targetX.toFixed(4)),
      y: Number(targetY.toFixed(4)),
      timestamp: Date.now(),
      isSimulated: true,
    };
    gpsFirstCenterDoneRef.current = true;
    setGpsState(sim);
    setGpsLocating(false);
    setGpsError(null);
    setCenter({cx: sim.y, cy: sim.x});
    setPixelsPerMeter((p) => (p < 1.5 || p > 18 ? 4.5 : p));
  };

  const openGisFeaturePopup = (feat: GisFeatureItem, vertexIdx: number | null = null) => {
    setSelectedPtId(null);
    setSelectedGisFeat(feat);
    setSelectedGisVertexIdx(vertexIdx);
    const chosenCoord =
      vertexIdx !== null && feat.coords[vertexIdx] ? feat.coords[vertexIdx] : feat.anchor;
    setGisPromoteName(
      vertexIdx !== null && feat.coords.length > 1
        ? `${feat.name}_V${vertexIdx + 1}`
        : feat.name
    );
    setGisPromoteZ(fmtHeight(chosenCoord.z ?? 0));
  };

  const handleOverlayFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onUpdateMapOverlay) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      onUpdateMapOverlay({
        imageDataUrl: reader.result,
        fileName: file.name,
        opacity: 0.45,
        centerX: center.cy,
        centerY: center.cx,
        metersPerPixel: 0.08,
        rotationRad: 0,
        visible: true,
      });
      setShowLayerPanel(true);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const refreshWrapRect = () => {
    const el = canvasWrapRef.current;
    if (el) {
      wrapRectRef.current = el.getBoundingClientRect();
    }
    return wrapRectRef.current;
  };

  const getSvgCoordsFrom = (
    clientX: number,
    clientY: number,
    refCx = centerRef.current.cx,
    refCy = centerRef.current.cy,
    refPpm = ppmRef.current
  ) => {
    void refCx;
    void refCy;
    void refPpm;
    const rect = wrapRectRef.current ?? refreshWrapRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return {sx: viewWidth / 2, sy: viewHeight / 2};
    }
    const sx = ((clientX - rect.left) / rect.width) * viewWidth;
    const sy = ((clientY - rect.top) / rect.height) * viewHeight;
    return {sx, sy};
  };

  const getSvgCoords = (clientX: number, clientY: number) =>
    getSvgCoordsFrom(clientX, clientY);

  const worldFromScreenView = (
    sx: number,
    sy: number,
    vCx: number,
    vCy: number,
    vPpm: number,
    vRotDeg = rotRef.current
  ) => {
    const dsx = sx - viewSizeRef.current.w / 2;
    const dsy = sy - viewSizeRef.current.h / 2;
    if (vRotDeg === 0) {
      return {
        x: vCy - dsy / vPpm,
        y: vCx + dsx / vPpm,
      };
    }
    const rad = (vRotDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const u = dsx * c + dsy * s;
    const v = -dsx * s + dsy * c;
    return {
      x: vCy - v / vPpm,
      y: vCx + u / vPpm,
    };
  };

  const writeGpuTransform = (
    el: HTMLDivElement,
    target: {cx: number; cy: number; ppm: number; rotDeg: number}
  ) => {
    const base = renderedViewRef.current;
    const {w, h} = viewSizeRef.current;
    const rect = wrapRectRef.current;
    const cssScaleX = rect && rect.width > 0 ? w / rect.width : 1;
    const cssScaleY = rect && rect.height > 0 ? h / rect.height : 1;
    const scale = target.ppm / base.ppm;
    const dRotDeg = target.rotDeg - base.rotDeg;
    const targetRad = (target.rotDeg * Math.PI) / 180;
    const du = (base.cx - target.cx) * target.ppm;
    const dv = -(base.cy - target.cy) * target.ppm;
    const c = Math.cos(targetRad);
    const s = Math.sin(targetRad);
    const txSvg = du * c - dv * s;
    const tySvg = du * s + dv * c;
    const txCss = txSvg / cssScaleX;
    const tyCss = tySvg / cssScaleY;
    el.style.transform =
      Math.abs(dRotDeg) > 1e-4
        ? `translate3d(${txCss}px, ${tyCss}px, 0) rotate(${dRotDeg}deg) scale(${scale})`
        : `translate3d(${txCss}px, ${tyCss}px, 0) scale(${scale})`;
  };

  const applyGpuViewTransform = (
    nextCx: number,
    nextCy: number,
    nextPpm: number,
    nextRotDeg = rotRef.current
  ) => {
    pendingViewRef.current = {cx: nextCx, cy: nextCy, ppm: nextPpm, rotDeg: nextRotDeg};
    if (gestureRafRef.current !== null) return;
    gestureRafRef.current = window.requestAnimationFrame(() => {
      gestureRafRef.current = null;
      const target = pendingViewRef.current;
      const el = svgTransformRef.current;
      if (!target || !el) return;
      writeGpuTransform(el, target);
    });
  };

  const commitPendingGestureView = () => {
    const hadPendingRaf = gestureRafRef.current !== null;
    if (gestureRafRef.current !== null) {
      window.cancelAnimationFrame(gestureRafRef.current);
      gestureRafRef.current = null;
    }
    const target = pendingViewRef.current;
    if (!target) {
      if (svgTransformRef.current) {
        svgTransformRef.current.style.transform = '';
      }
      return;
    }
    const changed =
      Math.abs(target.cx - centerRef.current.cx) > 1e-6 ||
      Math.abs(target.cy - centerRef.current.cy) > 1e-6 ||
      Math.abs(target.ppm - ppmRef.current) > 1e-6 ||
      Math.abs(target.rotDeg - rotRef.current) > 1e-4;
    if (changed) {
      if (hadPendingRaf && svgTransformRef.current) {
        writeGpuTransform(svgTransformRef.current, target);
      }
      pendingViewRef.current = null;
      centerRef.current = {cx: target.cx, cy: target.cy};
      ppmRef.current = target.ppm;
      rotRef.current = target.rotDeg;
      setCenter({cx: target.cx, cy: target.cy});
      setPixelsPerMeter(target.ppm);
      setMapRotationDeg(target.rotDeg);
    } else {
      pendingViewRef.current = null;
      if (svgTransformRef.current) {
        svgTransformRef.current.style.transform = '';
      }
    }
  };

  useLayoutEffect(() => {
    renderedViewRef.current = {
      cx: center.cx,
      cy: center.cy,
      ppm: pixelsPerMeter,
      rotDeg: mapRotationDeg,
    };
    const el = svgTransformRef.current;
    if (!el) return;
    if (pendingViewRef.current) {
      writeGpuTransform(el, pendingViewRef.current);
    } else {
      el.style.transform = '';
    }
  }, [center, pixelsPerMeter, mapRotationDeg]);

  useEffect(() => {
    const clearStalePointers = () => {
      if (activePointersRef.current.size === 0 && !pendingViewRef.current) return;
      activePointersRef.current.clear();
      pinchPointerIdsRef.current = null;
      pinchStateRef.current = null;
      panDragRef.current = null;
      wasMultiTouchRef.current = false;
      commitPendingGestureView();
    };
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') clearStalePointers();
    };
    const svgEl = svgRef.current;
    const preventNativePinch = (ev: TouchEvent) => {
      if (ev.touches.length >= 2) {
        ev.preventDefault();
      }
    };
    if (svgEl) {
      svgEl.addEventListener('touchstart', preventNativePinch, {passive: false});
      svgEl.addEventListener('touchmove', preventNativePinch, {passive: false});
    }
    window.addEventListener('blur', clearStalePointers);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      if (svgEl) {
        svgEl.removeEventListener('touchstart', preventNativePinch);
        svgEl.removeEventListener('touchmove', preventNativePinch);
      }
      window.removeEventListener('blur', clearStalePointers);
      document.removeEventListener('visibilitychange', onVisChange);
      if (gestureRafRef.current !== null) {
        window.cancelAnimationFrame(gestureRafRef.current);
        gestureRafRef.current = null;
      }
      if (memoRafRef.current !== null) {
        window.cancelAnimationFrame(memoRafRef.current);
        memoRafRef.current = null;
      }
    };
  }, []);

  const pickHandledAtRef = useRef<number>(0);

  const shouldIgnoreNodeClick = () =>
    wasMultiTouchRef.current || Date.now() - pinchEndedAtRef.current < 180;

  const initPinchFromActivePointers = (svgEl: SVGSVGElement | null) => {
    const entries = Array.from(activePointersRef.current.entries());
    if (entries.length < 2) return;
    const [id0, p0] = entries[0];
    const [id1, p1] = entries[1];
    pinchPointerIdsRef.current = [id0, id1];
    if (svgEl) {
      try {
        svgEl.setPointerCapture(id0);
      } catch {
        // ignore if primary pointer cannot be captured
      }
      try {
        svgEl.setPointerCapture(id1);
      } catch {
        // ignore
      }
    }
    const curView = pendingViewRef.current ?? {
      cx: centerRef.current.cx,
      cy: centerRef.current.cy,
      ppm: ppmRef.current,
      rotDeg: rotRef.current,
    };
    refreshWrapRect();
    const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const midClientX = (p0.x + p1.x) / 2;
    const midClientY = (p0.y + p1.y) / 2;
    const {sx, sy} = getSvgCoords(midClientX, midClientY);
    pinchStateRef.current = {
      dist: Math.max(8, dist),
      ppm: curView.ppm,
      rotDeg: curView.rotDeg,
      worldMid: worldFromScreenView(sx, sy, curView.cx, curView.cy, curView.ppm, curView.rotDeg),
    };
    isDrawingMemoRef.current = false;
    draftMemoStrokeRef.current = [];
    setDraftMemoStroke([]);
    panDragRef.current = null;
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    refreshWrapRect();
    if (!mapControlsCollapsed && !showLayerPanel) {
      setMapControlsCollapsed(true);
    }
    if (showOrientMenu) {
      setShowOrientMenu(false);
    }

    if (alignActive && mapOverlay && onUpdateMapOverlay) {
      const {sx, sy} = getSvgCoords(e.clientX, e.clientY);
      const oScr = worldToScreen(mapOverlay.centerX, mapOverlay.centerY);
      const vx = sx - oScr.sx;
      const vy = sy - oScr.sy;
      const totRot = -mapOverlay.rotationRad - (rotRef.current * Math.PI) / 180;
      const c = Math.cos(totRot);
      const s = Math.sin(totRot);
      const scale = Math.max(1e-6, mapOverlay.metersPerPixel * pixelsPerMeter);
      const px = (vx * c - vy * s) / scale;
      const py = (vx * s + vy * c) / scale;
      const next = [...alignPxClicks, {px, py}];
      if (next.length < 2) {
        setAlignPxClicks(next);
      } else {
        const pt1 = points.find((p) => p.id === alignPt1Id);
        const pt2 = points.find((p) => p.id === alignPt2Id);
        if (pt1 && pt2 && pt1.id !== pt2.id) {
          const dPx = next[1].px - next[0].px;
          const dPy = next[1].py - next[0].py;
          const lenU = Math.hypot(dPx, dPy);
          const dE = pt2.y - pt1.y;
          const dNegN = -(pt2.x - pt1.x);
          const lenW = Math.hypot(dE, dNegN);
          if (lenU > 2 && lenW > 0.05) {
            const newMpp = Math.max(0.002, Math.min(2.0, lenW / lenU));
            let newRot = Math.atan2(dNegN, dE) - Math.atan2(dPy, dPx);
            while (newRot > Math.PI) newRot -= 2 * Math.PI;
            while (newRot < -Math.PI) newRot += 2 * Math.PI;
            const cr = Math.cos(newRot);
            const sr = Math.sin(newRot);
            const offE = newMpp * (next[0].px * cr - next[0].py * sr);
            const offNegN = newMpp * (next[0].px * sr + next[0].py * cr);
            onUpdateMapOverlay({
              ...mapOverlay,
              centerY: pt1.y - offE,
              centerX: pt1.x + offNegN,
              metersPerPixel: newMpp,
              rotationRad: newRot,
              visible: true,
            });
          }
        }
        setAlignPxClicks([]);
        setAlignActive(false);
      }
      return;
    }

    if (e.pointerType === 'mouse' && activePointersRef.current.size > 0 && !activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.clear();
    }

    // ALWAYS record every finger first so 2-finger pinch never gets blocked when touching points or GIS layers
    activePointersRef.current.set(e.pointerId, {x: e.clientX, y: e.clientY});

    if (activePointersRef.current.size === 1) {
      wasMultiTouchRef.current = false;
    }

    if (activePointersRef.current.size >= 2) {
      wasMultiTouchRef.current = true;
      initPinchFromActivePointers(svgRef.current);
      return;
    }

    const target = e.target as HTMLElement;
    const startedOnNode = Boolean(target.closest('[data-point-node="true"]'));

    if (cadDrawerOpen) {
      setCadDrawerOpen(false);
    }

    if (!startedOnNode && interactionMode === 'move_prism' && isSimulator && !planeTableOnly) {
      const {sx, sy} = getSvgCoords(e.clientX, e.clientY);
      const w = screenToWorld(sx, sy);
      onMoveSimPrism(Number(w.x.toFixed(3)), Number(w.y.toFixed(3)));
      return;
    }

    if (!startedOnNode && interactionMode === 'add_memo' && onAddMemo) {
      try {
        (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
      } catch {
        // ignore pointer capture failure
      }
      const {sx, sy} = getSvgCoords(e.clientX, e.clientY);
      const w = screenToWorld(sx, sy);
      const calc = getActiveCalc();
      const firstPt = [
        {
          x: calc.coordMode === 'round' ? applyRule(w.x, calc.coord, calc) : Number(w.x.toFixed(4)),
          y: calc.coordMode === 'round' ? applyRule(w.y, calc.coord, calc) : Number(w.y.toFixed(4)),
        },
      ];
      isDrawingMemoRef.current = true;
      draftMemoStrokeRef.current = firstPt;
      setDraftMemoStroke(firstPt);
      return;
    }

    // Delay pointer capture until drag threshold when starting on a node so clean taps still trigger onClick
    if (!startedOnNode) {
      try {
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    pointerMovedRef.current = false;
    const curView = pendingViewRef.current ?? {
      cx: centerRef.current.cx,
      cy: centerRef.current.cy,
      ppm: ppmRef.current,
      rotDeg: rotRef.current,
    };
    panDragRef.current = {
      pointerId: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      cx: curView.cx,
      cy: curView.cy,
      ppm: curView.ppm,
      rotDeg: curView.rotDeg,
      startedOnNode,
      moved: false,
    };
  };

  const handleRectVertexPick = (picked: {x: number; y: number; name?: string}) => {
    if (!onAddCadPolyline) return;
    if (rectDraftPts.length === 0) {
      setRectDraftPts([picked]);
      return;
    }
    if (rectMethod === '2pt') {
      const p1 = rectDraftPts[0];
      const p2 = picked;
      if (Math.hypot(p2.x - p1.x, p2.y - p1.y) < 0.05) return;
      onAddCadPolyline(
        [
          {x: p1.x, y: p1.y},
          {x: p1.x, y: p2.y},
          {x: p2.x, y: p2.y},
          {x: p2.x, y: p1.y},
        ],
        `矩形_${lines.length + 1}`,
        draftLineStyle,
        true,
        effectiveLineColor ?? undefined
      );
      setRectDraftPts([]);
      setInteractionMode('pan');
      return;
    }

    // 3-point oriented rectangle
    if (rectDraftPts.length === 1) {
      const p1 = rectDraftPts[0];
      if (Math.hypot(picked.x - p1.x, picked.y - p1.y) < 0.05) return;
      setRectDraftPts([p1, picked]);
      return;
    }

    const p1 = rectDraftPts[0];
    const p2 = rectDraftPts[1];
    const p3 = picked;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.05) {
      setRectDraftPts([]);
      return;
    }
    const nx = -dy / len;
    const ny = dx / len;
    const widthSigned = (p3.x - p1.x) * nx + (p3.y - p1.y) * ny;
    if (Math.abs(widthSigned) < 0.05) return;

    const c1 = {x: p1.x, y: p1.y};
    const c2 = {x: p2.x, y: p2.y};
    const calc = getActiveCalc();
    const c3 = {
      x: calc.coordMode === 'round' ? applyRule(p2.x + widthSigned * nx, calc.coord, calc) : Number((p2.x + widthSigned * nx).toFixed(4)),
      y: calc.coordMode === 'round' ? applyRule(p2.y + widthSigned * ny, calc.coord, calc) : Number((p2.y + widthSigned * ny).toFixed(4)),
    };
    const c4 = {
      x: calc.coordMode === 'round' ? applyRule(p1.x + widthSigned * nx, calc.coord, calc) : Number((p1.x + widthSigned * nx).toFixed(4)),
      y: calc.coordMode === 'round' ? applyRule(p1.y + widthSigned * ny, calc.coord, calc) : Number((p1.y + widthSigned * ny).toFixed(4)),
    };
    onAddCadPolyline(
      [c1, c2, c3, c4],
      `矩形_${lines.length + 1}`,
      draftLineStyle,
      true,
      effectiveLineColor ?? undefined
    );
    setRectDraftPts([]);
    setInteractionMode('pan');
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, {x: e.clientX, y: e.clientY});
    }

    if (activePointersRef.current.size >= 2) {
      if (!pinchStateRef.current) {
        wasMultiTouchRef.current = true;
        initPinchFromActivePointers(svgRef.current);
      }
      if (pinchStateRef.current) {
        isDrawingMemoRef.current = false;
        const pair = pinchPointerIdsRef.current;
        const p0 =
          (pair ? activePointersRef.current.get(pair[0]) : undefined) ??
          Array.from(activePointersRef.current.values())[0];
        const p1 =
          (pair ? activePointersRef.current.get(pair[1]) : undefined) ??
          Array.from(activePointersRef.current.values())[1];
        if (!p0 || !p1) return;
        const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        const scale = dist / pinchStateRef.current.dist;
        const newPpm = Math.max(MIN_MAP_PPM, Math.min(MAX_MAP_PPM, pinchStateRef.current.ppm * scale));

        // Lock orientation during two-finger pinch zoom (no twist rotation)
        const nextRotDeg = pinchStateRef.current.rotDeg;

        const midClientX = (p0.x + p1.x) / 2;
        const midClientY = (p0.y + p1.y) / 2;
        const {sx, sy} = getSvgCoords(midClientX, midClientY);
        const wm = pinchStateRef.current.worldMid;
        const dsx = sx - viewSizeRef.current.w / 2;
        const dsy = sy - viewSizeRef.current.h / 2;
        const nextRad = (nextRotDeg * Math.PI) / 180;
        const c = Math.cos(nextRad);
        const s = Math.sin(nextRad);
        const u = dsx * c + dsy * s;
        const v = -dsx * s + dsy * c;
        const nextCx = wm.y - u / newPpm;
        const nextCy = wm.x + v / newPpm;
        applyGpuViewTransform(nextCx, nextCy, newPpm, nextRotDeg);

        // Re-baseline only on extreme continuous zoom so background tiles & crisp SVG refresh smoothly
        const relScale = newPpm / renderedViewRef.current.ppm;
        if (relScale > 2.3 || relScale < 0.43) {
          commitPendingGestureView();
        }
        return;
      }
    }

    if (interactionMode === 'add_memo' && isDrawingMemoRef.current) {
      const {sx, sy} = getSvgCoords(e.clientX, e.clientY);
      const w = screenToWorld(sx, sy);
      const prev = draftMemoStrokeRef.current;
      const calc = getActiveCalc();
      const newPt = {
        x: calc.coordMode === 'round' ? applyRule(w.x, calc.coord, calc) : Number(w.x.toFixed(4)),
        y: calc.coordMode === 'round' ? applyRule(w.y, calc.coord, calc) : Number(w.y.toFixed(4)),
      };
      if (prev.length === 0) {
        draftMemoStrokeRef.current = [newPt];
        setDraftMemoStroke([newPt]);
      } else {
        const last = prev[prev.length - 1];
        const lastScr = worldToScreen(last.x, last.y);
        if (Math.hypot(sx - lastScr.sx, sy - lastScr.sy) >= 2.5) {
          const next = [...prev, newPt];
          draftMemoStrokeRef.current = next;
          if (memoRafRef.current === null) {
            memoRafRef.current = window.requestAnimationFrame(() => {
              memoRafRef.current = null;
              setDraftMemoStroke(draftMemoStrokeRef.current);
            });
          }
        }
      }
      return;
    }

    if (interactionMode === 'move_prism' && isSimulator && e.buttons === 1) {
      const {sx, sy} = getSvgCoords(e.clientX, e.clientY);
      const w = screenToWorld(sx, sy);
      onMoveSimPrism(Number(w.x.toFixed(3)), Number(w.y.toFixed(3)));
      return;
    }

    const pan = panDragRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;
    const rect = wrapRectRef.current ?? refreshWrapRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const scaleX = viewWidth / rect.width;
    const scaleY = viewHeight / rect.height;
    const dxScreen = (e.clientX - pan.clientX) * scaleX;
    const dyScreen = (e.clientY - pan.clientY) * scaleY;
    const movedDist = Math.hypot(dxScreen, dyScreen);

    if (!pan.moved) {
      const isPickActive =
        Boolean(
          mapLayerActionsRef.current.onPickPointOnMap ||
            mapLayerActionsRef.current.onPickLocationOnMap
        ) &&
        interactionMode === 'pan' &&
        !alignActive;
      const threshold = pan.startedOnNode ? 14 : isPickActive ? 10 : 3;
      if (movedDist <= threshold) return;
      pan.moved = true;
      pointerMovedRef.current = true;
      if (pan.startedOnNode) {
        try {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
      if (gpsFollowRef.current) {
        setGpsFollow(false);
      }
    }

    const panRad = (pan.rotDeg * Math.PI) / 180;
    const cosP = Math.cos(panRad);
    const sinP = Math.sin(panRad);
    const du = dxScreen * cosP + dyScreen * sinP;
    const dv = -dxScreen * sinP + dyScreen * cosP;
    const nextCx = pan.cx - du / pan.ppm;
    const nextCy = pan.cy + dv / pan.ppm;
    applyGpuViewTransform(nextCx, nextCy, pan.ppm, pan.rotDeg);

    const txPx = (renderedViewRef.current.cx - nextCx) * pan.ppm;
    const tyPx = -(renderedViewRef.current.cy - nextCy) * pan.ppm;
    if (Math.hypot(txPx, tyPx) > Math.max(viewSizeRef.current.w, viewSizeRef.current.h) * 0.65) {
      commitPendingGestureView();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (isDrawingMemoRef.current && interactionMode === 'add_memo' && onAddMemo) {
      isDrawingMemoRef.current = false;
      const stroke = draftMemoStrokeRef.current;
      if (stroke.length >= 2) {
        onAddMemo({
          x: stroke[0].x,
          y: stroke[0].y,
          text: '',
          strokes: [stroke],
          color: effectiveLineColor || '#334155',
        });
      }
      draftMemoStrokeRef.current = [];
      setDraftMemoStroke([]);
    }
    const hadPinch = pinchStateRef.current !== null;
    if (activePointersRef.current.size < 2) {
      if (hadPinch) {
        pinchEndedAtRef.current = Date.now();
        commitPendingGestureView();
      }
      pinchStateRef.current = null;
      pinchPointerIdsRef.current = null;
      // If one finger remains after pinch, smoothly re-anchor single-finger pan to it
      if (hadPinch && activePointersRef.current.size === 1) {
        const [remId, remPt] = Array.from(activePointersRef.current.entries())[0];
        const curView = pendingViewRef.current ?? {
          cx: centerRef.current.cx,
          cy: centerRef.current.cy,
          ppm: ppmRef.current,
          rotDeg: rotRef.current,
        };
        panDragRef.current = {
          pointerId: remId,
          clientX: remPt.x,
          clientY: remPt.y,
          cx: curView.cx,
          cy: curView.cy,
          ppm: curView.ppm,
          rotDeg: curView.rotDeg,
          startedOnNode: false,
          moved: true,
        };
        return;
      }
    }
    if (activePointersRef.current.size === 0) {
      commitPendingGestureView();
      const pan = panDragRef.current;
      const isCleanTapAny =
        e.type !== 'pointercancel' &&
        Boolean(pan) &&
        !pointerMovedRef.current &&
        !hadPinch &&
        !wasMultiTouchRef.current;
      const isCleanSingleTap = isCleanTapAny && !pan?.startedOnNode;

      if (isCleanTapAny && interactionMode === 'pan' && !alignActive) {
        const acts = mapLayerActionsRef.current;
        if (acts.onPickPointOnMap || acts.onPickLocationOnMap) {
          const {sx, sy} = getSvgCoords(e.clientX, e.clientY);
          if (acts.onPickPointOnMap) {
            let bestPt: SurveyPoint | null = null;
            let bestDist = 28;
            for (const p of points) {
              const ps = worldToScreen(p.x, p.y);
              const d = Math.hypot(ps.sx - sx, ps.sy - sy);
              if (d <= bestDist) {
                bestDist = d;
                bestPt = p;
              }
            }
            if (bestPt) {
              pickHandledAtRef.current = Date.now();
              acts.onPickPointOnMap(bestPt);
              wasMultiTouchRef.current = false;
              panDragRef.current = null;
              return;
            }
          }
          if (isCleanSingleTap && acts.onPickLocationOnMap) {
            const w = screenToWorld(sx, sy);
            acts.onPickLocationOnMap({x: w.x, y: w.y});
            wasMultiTouchRef.current = false;
            panDragRef.current = null;
            return;
          }
        }
        if (isCleanSingleTap) {
          if (selectedPtId) setSelectedPtId(null);
          if (selectedLineId) setSelectedLineId(null);
          if (selectedGisFeat) {
            setSelectedGisFeat(null);
            setSelectedGisVertexIdx(null);
          }
          acts.onMapEmptyTap?.();
        }
      }

      if (isCleanSingleTap) {
        if (interactionMode === 'add_point' && onAddPointFromMap) {
          const {sx, sy} = getSvgCoords(e.clientX, e.clientY);
          const w = screenToWorld(sx, sy);
          const calc = getActiveCalc();
          onAddPointFromMap({
            x: calc.coordMode === 'round' ? applyRule(w.x, calc.coord, calc) : Number(w.x.toFixed(4)),
            y: calc.coordMode === 'round' ? applyRule(w.y, calc.coord, calc) : Number(w.y.toFixed(4)),
          });
          setInteractionMode('pan');
        } else if (interactionMode === 'add_known_point' && gisKnownPointMode) {
          const {sx, sy} = getSvgCoords(e.clientX, e.clientY);
          const w = screenToWorld(sx, sy);
          const calc = getActiveCalc();
          const xVal = calc.coordMode === 'round' ? applyRule(w.x, calc.coord, calc) : Number(w.x.toFixed(3));
          const yVal = calc.coordMode === 'round' ? applyRule(w.y, calc.coord, calc) : Number(w.y.toFixed(3));
          const geo = planeRectToLatLon(xVal, yVal, zone);
          setSelectedPtId(null);
          setSelectedGisFeat(null);
          setTapKnownPtDraft({
            x: xVal,
            y: yVal,
            name: suggestNextKnownPointName(),
            z: fmtHeight(0),
            code: '既知点',
            lat: Number.isFinite(geo.lat) ? geo.lat : undefined,
            lon: Number.isFinite(geo.lon) ? geo.lon : undefined,
          });
        } else if (interactionMode === 'place_structure' && onPlaceStructure) {
          const {sx, sy} = getSvgCoords(e.clientX, e.clientY);
          const w = screenToWorld(sx, sy);
          const calc = getActiveCalc();
          onPlaceStructure({
            kind: structureKindDraft,
            x: calc.coordMode === 'round' ? applyRule(w.x, calc.coord, calc) : Number(w.x.toFixed(4)),
            y: calc.coordMode === 'round' ? applyRule(w.y, calc.coord, calc) : Number(w.y.toFixed(4)),
            topZ: planeTableOnly ? 0 : station.stationZ,
          });
          setInteractionMode('pan');
        } else if (interactionMode === 'draw_rect' && onAddCadPolyline) {
          const {sx, sy} = getSvgCoords(e.clientX, e.clientY);
          const w = screenToWorld(sx, sy);
          const calc = getActiveCalc();
          handleRectVertexPick({
            x: calc.coordMode === 'round' ? applyRule(w.x, calc.coord, calc) : Number(w.x.toFixed(4)),
            y: calc.coordMode === 'round' ? applyRule(w.y, calc.coord, calc) : Number(w.y.toFixed(4)),
          });
        }
      }
      wasMultiTouchRef.current = false;
      panDragRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    refreshWrapRect();
    const factor = e.deltaY < 0 ? 1.18 : 0.85;
    const curView = pendingViewRef.current ?? {
      cx: centerRef.current.cx,
      cy: centerRef.current.cy,
      ppm: ppmRef.current,
      rotDeg: rotRef.current,
    };
    const nextPpm = Math.max(MIN_MAP_PPM, Math.min(MAX_MAP_PPM, curView.ppm * factor));
    if (Math.abs(nextPpm - curView.ppm) < 1e-6) return;
    if (gestureRafRef.current !== null) {
      window.cancelAnimationFrame(gestureRafRef.current);
      gestureRafRef.current = null;
    }
    pendingViewRef.current = null;
    const {sx, sy} = getSvgCoords(e.clientX, e.clientY);
    const wm = worldFromScreenView(sx, sy, curView.cx, curView.cy, curView.ppm, curView.rotDeg);
    const dsx = sx - viewSizeRef.current.w / 2;
    const dsy = sy - viewSizeRef.current.h / 2;
    const rad = (curView.rotDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const u = dsx * c + dsy * s;
    const v = -dsx * s + dsy * c;
    const nextCx = wm.y - u / nextPpm;
    const nextCy = wm.x + v / nextPpm;
    centerRef.current = {cx: nextCx, cy: nextCy};
    ppmRef.current = nextPpm;
    setCenter({cx: nextCx, cy: nextCy});
    setPixelsPerMeter(nextPpm);
  };

  // Compute Web Mercator background tiles aligned to JGD2011 Plane Rectangular zone
  const mapOption =
    BACKGROUND_MAP_OPTIONS.find((m) => m.id === backgroundMap) ?? BACKGROUND_MAP_OPTIONS[0];

  const isMapRotated = Math.abs(mapRotationDeg) > 0.05;

  const backgroundTiles = useMemo(() => {
    if (backgroundMap === 'grid') return [];

    const centerGeo = planeRectToLatLon(center.cy, center.cx, zone);
    if (!Number.isFinite(centerGeo.lat) || !Number.isFinite(centerGeo.lon)) return [];

    const idealZoomFloat = Math.log2(
      156543.03392 * Math.cos((centerGeo.lat * Math.PI) / 180) * pixelsPerMeter
    );
    let zoom = Math.max(5, Math.min(mapOption.maxZoom, Math.round(idealZoomFloat)));

    const halfDiag = isMapRotated ? Math.hypot(viewWidth, viewHeight) / 2 : 0;
    const effHalfW = isMapRotated ? halfDiag : viewWidth / 2;
    const effHalfH = isMapRotated ? halfDiag : viewHeight / 2;
    const swWorld = {
      x: center.cy - effHalfH / pixelsPerMeter,
      y: center.cx - effHalfW / pixelsPerMeter,
    };
    const neWorld = {
      x: center.cy + effHalfH / pixelsPerMeter,
      y: center.cx + effHalfW / pixelsPerMeter,
    };
    const nwGeo = planeRectToLatLon(neWorld.x, swWorld.y, zone);
    const seGeo = planeRectToLatLon(swWorld.x, neWorld.y, zone);

    // Ensure at most 25 tiles per render
    while (zoom > 5) {
      const tNW = latLonToTile(nwGeo.lat, nwGeo.lon, zoom);
      const tSE = latLonToTile(seGeo.lat, seGeo.lon, zoom);
      const count = (Math.abs(tSE.tx - tNW.tx) + 1) * (Math.abs(tSE.ty - tNW.ty) + 1);
      if (count <= 25) break;
      zoom--;
    }

    const tNW = latLonToTile(nwGeo.lat, nwGeo.lon, zoom);
    const tSE = latLonToTile(seGeo.lat, seGeo.lon, zoom);
    const nTiles = Math.pow(2, zoom);

    const minTx = Math.max(0, Math.min(tNW.tx, tSE.tx) - 1);
    const maxTx = Math.min(nTiles - 1, Math.max(tNW.tx, tSE.tx) + 1);
    const minTy = Math.max(0, Math.min(tNW.ty, tSE.ty) - 1);
    const maxTy = Math.min(nTiles - 1, Math.max(tNW.ty, tSE.ty) + 1);

    const tiles: Array<{
      key: string;
      url: string;
      transform: string;
      bleedX: number;
      bleedY: number;
    }> = [];

    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        const url = buildBgTileUrl(backgroundMap, zoom, tx, ty);
        if (!url) continue;
        const geoNW = tileToLatLon(tx, ty, zoom);
        const geoNE = tileToLatLon(tx + 1, ty, zoom);
        const geoSW = tileToLatLon(tx, ty + 1, zoom);
        const prNW = latLonToPlaneRect(geoNW.lat, geoNW.lon, zone);
        const prNE = latLonToPlaneRect(geoNE.lat, geoNE.lon, zone);
        const prSW = latLonToPlaneRect(geoSW.lat, geoSW.lon, zone);
        const sNW = {
          sx: viewWidth / 2 + (prNW.y - center.cx) * pixelsPerMeter,
          sy: viewHeight / 2 - (prNW.x - center.cy) * pixelsPerMeter,
        };
        const sNE = {
          sx: viewWidth / 2 + (prNE.y - center.cx) * pixelsPerMeter,
          sy: viewHeight / 2 - (prNE.x - center.cy) * pixelsPerMeter,
        };
        const sSW = {
          sx: viewWidth / 2 + (prSW.y - center.cx) * pixelsPerMeter,
          sy: viewHeight / 2 - (prSW.x - center.cy) * pixelsPerMeter,
        };
        const a = (sNE.sx - sNW.sx) / 256;
        const b = (sNE.sy - sNW.sy) / 256;
        const c = (sSW.sx - sNW.sx) / 256;
        const d = (sSW.sy - sNW.sy) / 256;
        const tileWpx = Math.hypot(sNE.sx - sNW.sx, sNE.sy - sNW.sy);
        const tileHpx = Math.hypot(sSW.sx - sNW.sx, sSW.sy - sNW.sy);
        const bleedX = tileWpx > 0 ? Math.min(2, (0.75 / tileWpx) * 256) : 0;
        const bleedY = tileHpx > 0 ? Math.min(2, (0.75 / tileHpx) * 256) : 0;
        tiles.push({
          key: `${backgroundMap}_${zoom}_${tx}_${ty}`,
          url,
          transform: `matrix(${a},${b},${c},${d},${sNW.sx},${sNW.sy})`,
          bleedX,
          bleedY,
        });
      }
    }
    return tiles;
  }, [backgroundMap, mapOption.maxZoom, center, pixelsPerMeter, zone, viewWidth, viewHeight, isMapRotated]);

  // Resolve visible background tiles via IndexedDB offline cache (+ auto-save while online)
  useEffect(() => {
    if (backgroundTiles.length === 0) return;
    let cancelled = false;
    const uncached = backgroundTiles.filter((t) => !getSyncCachedTileSrc(t.key));
    if (uncached.length === 0) return;

    Promise.all(
      uncached.map((t) => resolveMapTileSrc(t.key, t.url))
    ).then((results) => {
      if (!cancelled && results.some(Boolean)) {
        setTileCacheTick((v) => v + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [backgroundTiles, isOnline]);

  const gridStep = useMemo(
    () => (backgroundMap === 'grid' ? niceGridStep(85 / pixelsPerMeter) : 0),
    [backgroundMap, pixelsPerMeter]
  );

  const gridLines = useMemo(() => {
    if (backgroundMap !== 'grid' || gridStep <= 0) {
      return {xLines: [] as number[], yLines: [] as number[]};
    }
    const halfDiag = isMapRotated ? Math.hypot(viewWidth, viewHeight) / 2 : 0;
    const effHalfW = isMapRotated ? halfDiag : viewWidth / 2;
    const effHalfH = isMapRotated ? halfDiag : viewHeight / 2;
    const minWorldX = center.cy - effHalfH / pixelsPerMeter;
    const maxWorldX = center.cy + effHalfH / pixelsPerMeter;
    const minWorldY = center.cx - effHalfW / pixelsPerMeter;
    const maxWorldY = center.cx + effHalfW / pixelsPerMeter;
    const xStart = Math.floor(minWorldX / gridStep) * gridStep;
    const xEnd = Math.ceil(maxWorldX / gridStep) * gridStep;
    const yStart = Math.floor(minWorldY / gridStep) * gridStep;
    const yEnd = Math.ceil(maxWorldY / gridStep) * gridStep;

    const xLines: number[] = [];
    for (let x = xStart; x <= xEnd && xLines.length < 56; x += gridStep) xLines.push(x);
    const yLines: number[] = [];
    for (let y = yStart; y <= yEnd && yLines.length < 56; y += gridStep) yLines.push(y);
    return {xLines, yLines};
  }, [backgroundMap, center, pixelsPerMeter, gridStep, viewWidth, viewHeight, isMapRotated]);

  const pointMap = useMemo(() => {
    const map = new Map<string, SurveyPoint>();
    points.forEach((p) => map.set(p.id, p));
    return map;
  }, [points]);

  const photoCountMaps = useMemo(() => {
    const byId = new Map<string, number>();
    const byName = new Map<string, number>();
    for (const ph of photos) {
      if (ph.pointId) byId.set(ph.pointId, (byId.get(ph.pointId) ?? 0) + 1);
      if (ph.pointName) byName.set(ph.pointName, (byName.get(ph.pointName) ?? 0) + 1);
    }
    return {byId, byName};
  }, [photos]);

  const activeOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    draftLineIds.forEach((id, idx) => {
      if (!map.has(id)) map.set(id, idx + 1);
    });
    cadActivePointIds.forEach((id, idx) => {
      if (!map.has(id)) map.set(id, idx + 1);
    });
    return map;
  }, [draftLineIds, cadActivePointIds]);

  const worldViewBounds = useMemo(() => {
    const padX = 80 / Math.max(1e-6, pixelsPerMeter);
    const padY = 80 / Math.max(1e-6, pixelsPerMeter);
    const halfDiag = isMapRotated ? Math.hypot(viewWidth, viewHeight) / 2 : 0;
    const effHalfW = isMapRotated ? halfDiag : viewWidth / 2;
    const effHalfH = isMapRotated ? halfDiag : viewHeight / 2;
    return {
      minX: center.cy - effHalfH / pixelsPerMeter - padX,
      maxX: center.cy + effHalfH / pixelsPerMeter + padX,
      minY: center.cx - effHalfW / pixelsPerMeter - padY,
      maxY: center.cx + effHalfW / pixelsPerMeter + padY,
    };
  }, [center.cx, center.cy, pixelsPerMeter, viewWidth, viewHeight, isMapRotated]);

  const stationScreen = worldToScreen(station.stationX, station.stationY);
  const bsScreen =
    station.backsightX !== undefined && station.backsightY !== undefined
      ? worldToScreen(station.backsightX, station.backsightY)
      : null;

  const f1Ha =
    telemetry.face === 1 ? telemetry.haRad : normalizeRad(telemetry.haRad - Math.PI);
  const liveAz = normalizeRad(f1Ha + station.backsightZeroOffsetRad);
  const rayDist = Math.max(8, telemetry.hd || 25);
  const rayEndWorld = {
    x: station.stationX + rayDist * Math.cos(liveAz),
    y: station.stationY + rayDist * Math.sin(liveAz),
  };
  const rayEndScreen = worldToScreen(rayEndWorld.x, rayEndWorld.y);
  const prismScreen = worldToScreen(simPrism.x, simPrism.y);
  const stakeTargetPt = stakeoutTargetId ? pointMap.get(stakeoutTargetId) ?? null : null;
  const stakeTargetScreen = stakeTargetPt
    ? worldToScreen(stakeTargetPt.x, stakeTargetPt.y)
    : null;
  const curPrismWorld =
    telemetry.hd > 0.01
      ? {
          x: station.stationX + telemetry.hd * Math.cos(liveAz),
          y: station.stationY + telemetry.hd * Math.sin(liveAz),
        }
      : stakeTargetPt && (telemetry.prismLocked || telemetry.trackingMode !== 'MANUAL')
      ? (() => {
          const targetHd = Math.max(
            0.5,
            Math.hypot(stakeTargetPt.x - station.stationX, stakeTargetPt.y - station.stationY)
          );
          return {
            x: station.stationX + targetHd * Math.cos(liveAz),
            y: station.stationY + targetHd * Math.sin(liveAz),
          };
        })()
      : isSimulator
      ? simPrism
      : null;
  const curPrismScreen = curPrismWorld ? worldToScreen(curPrismWorld.x, curPrismWorld.y) : null;
  const gpsScreen = gpsEnabled && gpsState ? worldToScreen(gpsState.x, gpsState.y) : null;

  const targetOrientAzRad =
    stakeTargetPt &&
    Math.hypot(stakeTargetPt.x - station.stationX, stakeTargetPt.y - station.stationY) > 0.01
      ? Math.atan2(stakeTargetPt.y - station.stationY, stakeTargetPt.x - station.stationX)
      : liveAz;

  useEffect(() => {
    if (orientMode !== 'ts_up' && orientMode !== 'mirror_up') return;
    if (pinchStateRef.current) return;
    const deg = (targetOrientAzRad * 180) / Math.PI;
    const targetRot = normalizeSignedDeg(orientMode === 'ts_up' ? -deg : -(deg + 180));
    setMapRotationDeg((prev) =>
      Math.abs(normalizeSignedDeg(prev - targetRot)) < 0.2 ? prev : targetRot
    );
  }, [orientMode, targetOrientAzRad]);

  // Hide GIS layers when visible map span exceeds configured gisMaxDisplaySpanM (0 = always show)
  const hasVisibleGisLayers = useMemo(() => gisLayers.some((g) => g.visible), [gisLayers]);
  const currentViewSpanM =
    Math.max(viewWidth, viewHeight) / Math.max(1e-6, pixelsPerMeter);
  const isGisSuppressedByZoom =
    gisMaxDisplaySpanM > 0 && currentViewSpanM > gisMaxDisplaySpanM;

  // PMTiles visible tile calculation & async raster/vector tile fetching
  const activePmtilesLayers = useMemo(
    () => gisLayers.filter((l) => l.visible && l.kind === 'pmtiles' && l.pmtilesMeta),
    [gisLayers]
  );

  const pmtilesRenderData = useMemo(() => {
    void pmtileRev;
    if (activePmtilesLayers.length === 0 || isGisSuppressedByZoom) {
      return {
        rasterTiles: [] as Array<{
          key: string;
          layerId: string;
          url: string;
          transform: string;
          bleedX: number;
          bleedY: number;
          opacity: number;
        }>,
        vectorFeatures: [] as Array<{layer: GisLayer; feature: GisFeatureItem}>,
        pendingTasks: [] as Array<() => Promise<unknown>>,
      };
    }

    const centerGeo = planeRectToLatLon(center.cy, center.cx, zone);
    if (!Number.isFinite(centerGeo.lat) || !Number.isFinite(centerGeo.lon)) {
      return {rasterTiles: [], vectorFeatures: [], pendingTasks: []};
    }

    const idealZoomFloat = Math.log2(
      156543.03392 * Math.cos((centerGeo.lat * Math.PI) / 180) * pixelsPerMeter
    );

    const halfDiag = isMapRotated ? Math.hypot(viewWidth, viewHeight) / 2 : 0;
    const effHalfW = isMapRotated ? halfDiag : viewWidth / 2;
    const effHalfH = isMapRotated ? halfDiag : viewHeight / 2;
    const swWorld = {
      x: center.cy - effHalfH / pixelsPerMeter,
      y: center.cx - effHalfW / pixelsPerMeter,
    };
    const neWorld = {
      x: center.cy + effHalfH / pixelsPerMeter,
      y: center.cx + effHalfW / pixelsPerMeter,
    };
    const nwGeo = planeRectToLatLon(neWorld.x, swWorld.y, zone);
    const seGeo = planeRectToLatLon(swWorld.x, neWorld.y, zone);

    const rasterTiles: Array<{
      key: string;
      layerId: string;
      url: string;
      transform: string;
      bleedX: number;
      bleedY: number;
      opacity: number;
    }> = [];
    const vectorFeatures: Array<{layer: GisLayer; feature: GisFeatureItem}> = [];
    const pendingTasks: Array<() => Promise<unknown>> = [];
    const seenVectorIds = new Set<string>();

    for (const layer of activePmtilesLayers) {
      const meta = layer.pmtilesMeta!;
      let z = Math.max(meta.minZoom, Math.min(meta.maxZoom, Math.round(idealZoomFloat)));
      while (z > meta.minZoom) {
        const tNW = latLonToTile(nwGeo.lat, nwGeo.lon, z);
        const tSE = latLonToTile(seGeo.lat, seGeo.lon, z);
        const count = (Math.abs(tSE.tx - tNW.tx) + 1) * (Math.abs(tSE.ty - tNW.ty) + 1);
        if (count <= 20) break;
        z--;
      }

      const tNW = latLonToTile(nwGeo.lat, nwGeo.lon, z);
      const tSE = latLonToTile(seGeo.lat, seGeo.lon, z);
      const nTiles = Math.pow(2, z);
      const minTx = Math.max(0, Math.min(tNW.tx, tSE.tx));
      const maxTx = Math.min(nTiles - 1, Math.max(tNW.tx, tSE.tx));
      const minTy = Math.max(0, Math.min(tNW.ty, tSE.ty));
      const maxTy = Math.min(nTiles - 1, Math.max(tNW.ty, tSE.ty));

      for (let tx = minTx; tx <= maxTx; tx++) {
        for (let ty = minTy; ty <= maxTy; ty++) {
          if (meta.tileType === 'mvt') {
            const cached = getCachedVectorTileFeatures(layer.id, z, tx, ty, zone);
            if (cached !== undefined) {
              for (const f of cached) {
                if (!seenVectorIds.has(f.id)) {
                  seenVectorIds.add(f.id);
                  vectorFeatures.push({layer, feature: f});
                }
              }
            } else {
              pendingTasks.push(() => fetchPmtilesVectorTile(layer, z, tx, ty, zone));
            }
          } else {
            const cachedUrl = getCachedRasterTileUrl(layer.id, z, tx, ty);
            if (cachedUrl !== undefined) {
              if (cachedUrl) {
                const geoNW = tileToLatLon(tx, ty, z);
                const geoNE = tileToLatLon(tx + 1, ty, z);
                const geoSW = tileToLatLon(tx, ty + 1, z);
                const prNW = latLonToPlaneRect(geoNW.lat, geoNW.lon, zone);
                const prNE = latLonToPlaneRect(geoNE.lat, geoNE.lon, zone);
                const prSW = latLonToPlaneRect(geoSW.lat, geoSW.lon, zone);
                const sNW = {
                  sx: viewWidth / 2 + (prNW.y - center.cx) * pixelsPerMeter,
                  sy: viewHeight / 2 - (prNW.x - center.cy) * pixelsPerMeter,
                };
                const sNE = {
                  sx: viewWidth / 2 + (prNE.y - center.cx) * pixelsPerMeter,
                  sy: viewHeight / 2 - (prNE.x - center.cy) * pixelsPerMeter,
                };
                const sSW = {
                  sx: viewWidth / 2 + (prSW.y - center.cx) * pixelsPerMeter,
                  sy: viewHeight / 2 - (prSW.x - center.cy) * pixelsPerMeter,
                };
                const a = (sNE.sx - sNW.sx) / 256;
                const b = (sNE.sy - sNW.sy) / 256;
                const c = (sSW.sx - sNW.sx) / 256;
                const d = (sSW.sy - sNW.sy) / 256;
                const tileWpx = Math.hypot(sNE.sx - sNW.sx, sNE.sy - sNW.sy);
                const tileHpx = Math.hypot(sSW.sx - sNW.sx, sSW.sy - sNW.sy);
                const bleedX = tileWpx > 0 ? Math.min(1.5, (0.35 / tileWpx) * 256) : 0;
                const bleedY = tileHpx > 0 ? Math.min(1.5, (0.35 / tileHpx) * 256) : 0;
                rasterTiles.push({
                  key: `pm_${layer.id}_${z}_${tx}_${ty}`,
                  layerId: layer.id,
                  url: cachedUrl,
                  transform: `matrix(${a},${b},${c},${d},${sNW.sx},${sNW.sy})`,
                  bleedX,
                  bleedY,
                  opacity: layer.opacity,
                });
              }
            } else {
              pendingTasks.push(() => fetchPmtilesRasterTile(layer, z, tx, ty));
            }
          }
        }
      }
    }

    return {rasterTiles, vectorFeatures, pendingTasks};
  }, [
    activePmtilesLayers,
    isGisSuppressedByZoom,
    center,
    pixelsPerMeter,
    zone,
    viewWidth,
    viewHeight,
    isMapRotated,
    pmtileRev,
  ]);

  useEffect(() => {
    if (pmtilesRenderData.pendingTasks.length === 0) return;
    let cancelled = false;
    Promise.all(pmtilesRenderData.pendingTasks.map((fn) => fn())).then(() => {
      if (!cancelled) {
        setPmtileRev((r) => r + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pmtilesRenderData.pendingTasks]);

  const selectedPt = points.find((p) => p.id === selectedPtId) ?? null;

  // Unified CAD Label Collision Avoidance & Smart Multi-Quadrant Placement
  const resolvedLines = useMemo(() => {
    const out: Array<{
      line: SurveyLine;
      worldVerts: Array<{x: number; y: number}>;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
    }> = [];
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      let worldVerts: Array<{x: number; y: number}> = [];
      if (line.pointIds.length > 0) {
        for (let i = 0; i < line.pointIds.length; i++) {
          const p = pointMap.get(line.pointIds[i]);
          if (p) worldVerts.push({x: p.x, y: p.y});
        }
      }
      if (worldVerts.length < 2 && line.coords && line.coords.length >= 2) {
        worldVerts = line.coords;
      }
      if (worldVerts.length < 2) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < worldVerts.length; i++) {
        const v = worldVerts[i];
        if (v.x < minX) minX = v.x;
        if (v.x > maxX) maxX = v.x;
        if (v.y < minY) minY = v.y;
        if (v.y > maxY) maxY = v.y;
      }
      out.push({line, worldVerts, minX, maxX, minY, maxY});
    }
    return out;
  }, [lines, pointMap]);

  const cadLabelLayout = useMemo(() => {
    const rotRad = (mapRotationDeg * Math.PI) / 180;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);
    const toScr = (xNorth: number, yEast: number) => {
      const u = (yEast - center.cx) * pixelsPerMeter;
      const v = -(xNorth - center.cy) * pixelsPerMeter;
      if (mapRotationDeg === 0) {
        return {sx: viewWidth / 2 + u, sy: viewHeight / 2 + v};
      }
      return {
        sx: viewWidth / 2 + u * cosR - v * sinR,
        sy: viewHeight / 2 + u * sinR + v * cosR,
      };
    };

    const items: CadLabelCandidateInput[] = [];
    const markerObstacles: CadObstacleRect[] = [];
    const lineObstacles: CadObstacleSegment[] = [];
    const extraObstacles: CadObstacleRect[] = [];
    const MAX_LINE_OBSTACLES = 1200;
    const MAX_MARKER_OBSTACLES = 1600;
    const MAX_LABEL_CANDIDATES = 600;

    const pushSegmentObstacle = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      halfWidth = 1.6
    ) => {
      if (lineObstacles.length >= MAX_LINE_OBSTACLES) return;
      const minX = x1 < x2 ? x1 : x2;
      const maxX = x1 > x2 ? x1 : x2;
      const minY = y1 < y2 ? y1 : y2;
      const maxY = y1 > y2 ? y1 : y2;
      if (maxX < -40 || minX > viewWidth + 40 || maxY < -40 || minY > viewHeight + 40) {
        return;
      }
      lineObstacles.push({x1, y1, x2, y2, halfWidth});
    };

    // 1. Survey points + marker obstacles (spatial grid cull for dense datasets)
    const cullPoints = points.length > 500;
    const ptOccGrid = cullPoints ? new Set<number>() : null;
    for (const pt of points) {
      const {sx, sy} = toScr(pt.x, pt.y);
      if (sx < -60 || sx > viewWidth + 60 || sy < -60 || sy > viewHeight + 60) {
        continue;
      }
      const isHighlightedSt = pt.id === highlightStationId;
      const isHighlightedBs = pt.id === highlightBacksightId;
      const isHighlightedRes = highlightResectionIds?.includes(pt.id) ?? false;
      const isStation = !hideStation && (isHighlightedSt || pt.name === station.stationName);
      const isStakeoutTarget = pt.id === stakeoutTargetId;
      const isSelected = pt.id === selectedPtId;
      const activeOrderNum = activeOrderMap.get(pt.id) ?? 0;
      const isLastObserved =
        !isStation &&
        (lastObservedName
          ? pt.name === lastObservedName
          : observations[0]?.targetName === pt.name);
      const ptPhotoCount =
        (photoCountMaps.byId.get(pt.id) ?? 0) ||
        (photoCountMaps.byName.get(pt.name) ?? 0);

      const isPriorityPt =
        isSelected ||
        isStakeoutTarget ||
        isHighlightedSt ||
        isHighlightedBs ||
        isHighlightedRes ||
        isStation ||
        isLastObserved ||
        activeOrderNum > 0 ||
        ptPhotoCount > 0 ||
        (showStakedStatus && Boolean(pt.staked)) ||
        Boolean(pickedPointBadges?.[pt.id]);
      if (ptOccGrid && !isPriorityPt) {
        const gKey = Math.floor(sx / 6) * 4096 + Math.floor(sy / 6);
        if (ptOccGrid.has(gKey)) continue;
        ptOccGrid.add(gKey);
      }

      const markerR =
        isHighlightedSt || isHighlightedBs
          ? 11.5
          : isStakeoutTarget
          ? 11.5
          : activeOrderNum > 0
          ? 10.5
          : isLastObserved
          ? 9
          : isStation
          ? 7.5
          : 4.5;

      if (isPriorityPt || markerObstacles.length < MAX_MARKER_OBSTACLES) {
        markerObstacles.push({
          x1: sx - markerR - 1.5,
          y1: sy - markerR - 1.5,
          x2: sx + markerR + 1.5,
          y2: sy + markerR + 1.5,
        });
      }
      if (activeOrderNum > 0) {
        markerObstacles.push({
          x1: sx - 19,
          y1: sy - 20,
          x2: sx - 3,
          y2: sy - 4,
        });
      }
      if (ptPhotoCount > 0) {
        markerObstacles.push({
          x1: sx - 19,
          y1: sy + 5,
          x2: sx - 3,
          y2: sy + 21,
        });
      }
      const pickedBadge = pickedPointBadges?.[pt.id];
      if (pickedBadge && pickedBadge.label) {
        const bw = Math.max(20, Math.ceil(estimateCadTextWidth(pickedBadge.label, 11)) + 4);
        markerObstacles.push({
          x1: sx - bw / 2 - 2,
          y1: sy - 22,
          x2: sx + bw / 2 + 2,
          y2: sy - 8,
        });
      }

      if (showPointLabels || isHighlightedSt || isHighlightedBs) {
        const badgeText = isHighlightedSt ? '器械点' : isHighlightedBs ? '後視点' : undefined;
        const priority =
          isSelected || isStakeoutTarget || isHighlightedSt || isHighlightedBs
            ? 100
            : isStation || isLastObserved || activeOrderNum > 0
            ? 85
            : showStakedStatus && pt.staked
            ? 75
            : pt.type === 'control' || pt.type === 'backsight' || isHighlightedRes
            ? 70
            : 50;
        const alwaysShow =
          isSelected ||
          isStakeoutTarget ||
          isHighlightedSt ||
          isHighlightedBs ||
          isStation ||
          isLastObserved ||
          (effectiveHighlightStakedOnly && Boolean(pt.staked));
        if (effectiveHighlightStakedOnly && !pt.staked && !alwaysShow) continue;
        const baseSize = compactLabelSize ? 12 : 14;
        const fontSize =
          isLastObserved || isStation || isStakeoutTarget || isSelected
            ? baseSize + 1.5
            : baseSize;
        const fontWeight = 700;
        const overrideColor = pointColorOverrides?.[pt.id];
        const isPicked = Boolean(pickedBadge);
        const fill = isSelected || isPicked
          ? pickedBadge?.color || '#2563EB'
          : showStakedStatus && pt.staked
          ? '#047857'
          : isStakeoutTarget
          ? '#C2410C'
          : overrideColor
          ? overrideColor
          : isStation || isLastObserved
          ? '#92400E'
          : '#0F172A';

        const labelText = !showPointLabels
          ? ''
          : pointLabelMode === 'elevation'
          ? hasPointElevation(pt)
            ? fmtHeight(pt.z)
            : ''
          : pt.name;

        if (!labelText && !badgeText) continue;
        if (!alwaysShow && items.length >= MAX_LABEL_CANDIDATES) continue;
        items.push({
          id: `pt_${pt.id}`,
          kind: 'point',
          text: labelText,
          badgeText,
          sx,
          sy,
          markerRadius: markerR,
          priority,
          alwaysShow,
          fontSize,
          fontWeight,
          fill:
            pointLabelMode === 'elevation' &&
            !isStation &&
            !isStakeoutTarget &&
            !overrideColor &&
            !isSelected &&
            !isPicked
              ? '#065F46'
              : fill,
          badgeFill: isHighlightedBs ? '#047857' : '#92400E',
          badgeBg: isHighlightedBs ? '#D1FAE5' : '#FEF08A',
        });
      }
    }

    // 2. Structures + obstacles
    for (const st of structures) {
      const {sx, sy} = toScr(st.x, st.y);
      if (sx < -70 || sx > viewWidth + 70 || sy < -70 || sy > viewHeight + 70) {
        continue;
      }
      markerObstacles.push({
        x1: sx - 12,
        y1: sy - 10,
        x2: sx + 12,
        y2: sy + 10,
      });
      if (showPointLabels) {
        const shortBadge =
          st.kind === 'gutter_u'
            ? 'U側溝'
            : st.kind === 'gutter_l'
            ? 'L側溝'
            : st.kind === 'catch_basin'
            ? '溜桝'
            : st.kind === 'cb'
            ? 'CB'
            : '人孔';
        items.push({
          id: `st_${st.id}`,
          kind: 'structure',
          text: st.label || shortBadge,
          sx,
          sy,
          markerRadius: 11,
          priority: 60,
          fontSize: compactLabelSize ? 11.5 : 13,
          fontWeight: 700,
          fill: interactionMode === 'delete_item' ? '#B91C1C' : '#92400E',
        });
      }
    }

    // 3. GIS point features + obstacles (hidden in wide-area view)
    if (!isGisSuppressedByZoom) {
      for (const gl of gisLayers) {
      if (!gl.visible || gl.features.length === 0) continue;
      for (const feat of gl.features) {
        if (feat.geometryType !== 'Point') continue;
        const {sx, sy} = toScr(feat.anchor.x, feat.anchor.y);
        if (sx < -40 || sx > viewWidth + 40 || sy < -40 || sy > viewHeight + 40) {
          continue;
        }
        const isSelGis = selectedGisFeat?.id === feat.id;
        if (isSelGis || markerObstacles.length < MAX_MARKER_OBSTACLES) {
          markerObstacles.push({
            x1: sx - 7,
            y1: sy - 7,
            x2: sx + 7,
            y2: sy + 7,
          });
        }
        const showGisLabel =
          showPointLabels && (pixelsPerMeter >= 0.4 || gl.features.length <= 60);
        if (showGisLabel && (isSelGis || items.length < MAX_LABEL_CANDIDATES)) {
          items.push({
            id: `gis_${feat.id}`,
            kind: 'gis',
            text: feat.name,
            sx,
            sy,
            markerRadius: 7,
            priority: isSelGis ? 95 : 30,
            alwaysShow: isSelGis,
            fontSize: compactLabelSize ? 11 : 12.5,
            fontWeight: 600,
            fill: gl.color,
          });
        }
      }
      }
    }

    // 4. Text memo boxes as obstacles
    for (const memo of memos) {
      if ((memo.strokes && memo.strokes.length > 0) || !memo.text.trim()) continue;
      const ms = toScr(memo.x, memo.y);
      if (ms.sx < -80 || ms.sx > viewWidth + 80 || ms.sy < -60 || ms.sy > viewHeight + 60) {
        continue;
      }
      const boxW = Math.min(170, Math.max(54, memo.text.length * 10 + 18));
      extraObstacles.push({
        x1: ms.sx - boxW / 2 - 2,
        y1: ms.sy - 24,
        x2: ms.sx + boxW / 2 + 2,
        y2: ms.sy + 4,
        softPenalty: 35,
      });
    }

    // 5. CAD polylines, preview lines, draft lines, station-backsight line & GIS vector lines
    for (let li = 0; li < resolvedLines.length; li++) {
      if (lineObstacles.length >= MAX_LINE_OBSTACLES) break;
      const rl = resolvedLines[li];
      if (
        rl.maxX < worldViewBounds.minX ||
        rl.minX > worldViewBounds.maxX ||
        rl.maxY < worldViewBounds.minY ||
        rl.minY > worldViewBounds.maxY
      ) {
        continue;
      }
      const {worldVerts} = rl;
      for (let i = 0; i < worldVerts.length - 1; i++) {
        if (lineObstacles.length >= MAX_LINE_OBSTACLES) break;
        const a = toScr(worldVerts[i].x, worldVerts[i].y);
        const b = toScr(worldVerts[i + 1].x, worldVerts[i + 1].y);
        pushSegmentObstacle(a.sx, a.sy, b.sx, b.sy, 1.8);
      }
    }
    if (previewLineSegments && previewLineSegments.length > 0) {
      for (const seg of previewLineSegments) {
        if (seg.skipObstacle) continue;
        const a = toScr(seg.from.x, seg.from.y);
        const b = toScr(seg.to.x, seg.to.y);
        pushSegmentObstacle(a.sx, a.sy, b.sx, b.sy, 2.0);
      }
    }
    if (draftLineIds.length >= 2) {
      const pts = draftLineIds
        .map((id) => pointMap.get(id))
        .filter((p): p is SurveyPoint => !!p);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = toScr(pts[i].x, pts[i].y);
        const b = toScr(pts[i + 1].x, pts[i + 1].y);
        pushSegmentObstacle(a.sx, a.sy, b.sx, b.sy, 2.0);
      }
    }
    if (cadActivePointIds.length >= 2) {
      const pts = cadActivePointIds
        .map((id) => pointMap.get(id))
        .filter((p): p is SurveyPoint => !!p);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = toScr(pts[i].x, pts[i].y);
        const b = toScr(pts[i + 1].x, pts[i + 1].y);
        pushSegmentObstacle(a.sx, a.sy, b.sx, b.sy, 2.0);
      }
    }
    if (!planeTableOnly && !gisKnownPointMode && !hideStation) {
      const stScr = toScr(station.stationX, station.stationY);
      markerObstacles.push({
        x1: stScr.sx - 11.5,
        y1: stScr.sy - 11.5,
        x2: stScr.sx + 11.5,
        y2: stScr.sy + 11.5,
      });
      if (station.backsightX !== undefined && station.backsightY !== undefined) {
        const bsScr = toScr(station.backsightX, station.backsightY);
        pushSegmentObstacle(stScr.sx, stScr.sy, bsScr.sx, bsScr.sy, 1.5);
      }
    }
    if (highlightStationId && highlightBacksightId) {
      const hSt = pointMap.get(highlightStationId);
      const hBs = pointMap.get(highlightBacksightId);
      if (hSt && hBs && hSt.id !== hBs.id) {
        const p1 = toScr(hSt.x, hSt.y);
        const p2 = toScr(hBs.x, hBs.y);
        pushSegmentObstacle(p1.sx, p1.sy, p2.sx, p2.sy, 2.0);
      }
    }
    if (!isGisSuppressedByZoom && lineObstacles.length < MAX_LINE_OBSTACLES) {
      for (const gl of gisLayers) {
        if (!gl.visible || gl.features.length === 0) continue;
        if (lineObstacles.length >= MAX_LINE_OBSTACLES) break;
        for (const feat of gl.features) {
          if (lineObstacles.length >= MAX_LINE_OBSTACLES) break;
          if (feat.geometryType !== 'LineString' && feat.geometryType !== 'Polygon') continue;
          const coords = feat.coords;
          for (let i = 0; i < coords.length - 1; i++) {
            if (lineObstacles.length >= MAX_LINE_OBSTACLES) break;
            const a = toScr(coords[i].x, coords[i].y);
            const b = toScr(coords[i + 1].x, coords[i + 1].y);
            pushSegmentObstacle(a.sx, a.sy, b.sx, b.sy, 1.4);
          }
          if (feat.geometryType === 'Polygon' && coords.length >= 3 && lineObstacles.length < MAX_LINE_OBSTACLES) {
            const a = toScr(coords[coords.length - 1].x, coords[coords.length - 1].y);
            const b = toScr(coords[0].x, coords[0].y);
            pushSegmentObstacle(a.sx, a.sy, b.sx, b.sy, 1.4);
          }
        }
      }
    }

    // 6. Simulator prism & floating UI HUD soft avoidance zones
    if (isSimulator) {
      const ps = toScr(simPrism.x, simPrism.y);
      markerObstacles.push({
        x1: ps.sx - 14,
        y1: ps.sy - 14,
        x2: ps.sx + 14,
        y2: ps.sy + 14,
      });
    }
    extraObstacles.push(
      {x1: Math.max(0, viewWidth - 44), y1: 4, x2: viewWidth - 4, y2: 44, softPenalty: 30},
      {
        x1: Math.max(0, viewWidth - 92),
        y1: Math.max(0, viewHeight - 135),
        x2: viewWidth,
        y2: viewHeight,
        softPenalty: 20,
      },
      {x1: 0, y1: Math.max(0, viewHeight - 30), x2: viewWidth, y2: viewHeight, softPenalty: 35}
    );
    if (cadPalette && !hideFloatingCadButton) {
      extraObstacles.push({x1: 4, y1: 4, x2: 58, y2: 60, softPenalty: 25});
    }

    return computeCadLabelLayout({
      items,
      viewWidth,
      viewHeight,
      markerObstacles,
      lineObstacles,
      extraObstacles,
      avoidOverlap: avoidLabelOverlap,
    });
  }, [
    points,
    pointMap,
    resolvedLines,
    worldViewBounds,
    previewLineSegments,
    structures,
    gisLayers,
    memos,
    viewWidth,
    viewHeight,
    center.cx,
    center.cy,
    pixelsPerMeter,
    mapRotationDeg,
    highlightStationId,
    highlightBacksightId,
    highlightResectionIds,
    pickedPointBadges,
    pointColorOverrides,
    planeTableOnly,
    gisKnownPointMode,
    station.stationName,
    station.stationX,
    station.stationY,
    station.backsightX,
    station.backsightY,
    stakeoutTargetId,
    selectedPtId,
    draftLineIds,
    cadActivePointIds,
    activeOrderMap,
    lastObservedName,
    observations,
    photoCountMaps,
    showPointLabels,
    pointLabelMode,
    compactLabelSize,
    interactionMode,
    selectedGisFeat?.id,
    isSimulator,
    simPrism.x,
    simPrism.y,
    cadPalette,
    hideFloatingCadButton,
    avoidLabelOverlap,
    showStakedStatus,
    hideStation,
    effectiveHighlightStakedOnly,
    isGisSuppressedByZoom,
  ]);

  const lineStroke = (style: LineStyleType, customColor?: string, isCad = false) => {
    const baseW = isCad ? 0.9 : style === 'boundary' ? 2.4 : 2.0;
    switch (style) {
      case 'boundary':
        return {stroke: customColor || '#DC2626', width: baseW, dash: undefined};
      case 'center':
        return {stroke: customColor || '#00529B', width: baseW, dash: '8 4 2 4'};
      case 'road':
        return {stroke: customColor || '#475569', width: baseW, dash: undefined};
      case 'structure':
        return {stroke: customColor || '#D97706', width: baseW, dash: undefined};
    }
  };

  const triggerTurnToPoint = (pt: SurveyPoint) => {
    if (!onTurnToPoint) return;
    const {azimuthRad, hd} = calcAzimuthAndDist(
      station.stationX,
      station.stationY,
      station.stationZ,
      pt.x,
      pt.y,
      pt.z
    );
    if (slewTimerRef.current) {
      window.clearTimeout(slewTimerRef.current);
    }
    if (hd < 0.001) {
      setSlewFeedback(`${pt.name} は現在器械点と同じ位置です`);
    } else {
      onTurnToPoint(pt);
      const targetHa = normalizeRad(azimuthRad - station.backsightZeroOffsetRad);
      setSlewFeedback(
        `TS旋回 → ${pt.name} (HA ${formatDMS(targetHa)} / HD ${fmtDist(hd)}m)`
      );
    }
    slewTimerRef.current = window.setTimeout(() => setSlewFeedback(null), 3200);
  };

  // Keep latest callbacks in ref so memoized SVG layers never re-diff on telemetry ticks
  const mapLayerActionsRef = useRef({
    onSelectPoint,
    onDeleteLine,
    onUpdateLine,
    onDeleteMemo,
    onDeleteStructure,
    onOpenStructure,
    onOpenCameraForPoint,
    onUnlinkPointPhotos,
    onTurnToPoint,
    onPickPointOnMap,
    onPickLocationOnMap,
    onMapEmptyTap,
    onAddCadPolyline,
    onCadTapPoint,
    onPlaceStructure,
    openGisFeaturePopup,
    triggerTurnToPoint,
    handleRectVertexPick,
    shouldIgnoreNodeClick,
    getPickHandledAt: () => pickHandledAtRef.current,
    effectiveLineColor,
    structureKindDraft,
  });
  mapLayerActionsRef.current = {
    onSelectPoint,
    onDeleteLine,
    onUpdateLine,
    onDeleteMemo,
    onDeleteStructure,
    onOpenStructure,
    onOpenCameraForPoint,
    onUnlinkPointPhotos,
    onTurnToPoint,
    onPickPointOnMap,
    onPickLocationOnMap,
    onMapEmptyTap,
    onAddCadPolyline,
    onCadTapPoint,
    onPlaceStructure,
    openGisFeaturePopup,
    triggerTurnToPoint,
    handleRectVertexPick,
    shouldIgnoreNodeClick,
    getPickHandledAt: () => pickHandledAtRef.current,
    effectiveLineColor,
    structureKindDraft,
  };

  const isPhoto = backgroundMap === 'gsi_photo';

  const memoTilesAndGridLayer = useMemo(() => {
    const toScr = (xNorth: number, yEast: number) => ({
      sx: viewWidth / 2 + (yEast - center.cx) * pixelsPerMeter,
      sy: viewHeight / 2 - (xNorth - center.cy) * pixelsPerMeter,
    });
    const ovScr = mapOverlay ? toScr(mapOverlay.centerX, mapOverlay.centerY) : null;
    const ovW = mapOverlay ? 600 * mapOverlay.metersPerPixel * pixelsPerMeter : 0;
    const ovH = mapOverlay ? 450 * mapOverlay.metersPerPixel * pixelsPerMeter : 0;
    const gridPad =
      mapRotationDeg !== 0
        ? Math.ceil((Math.hypot(viewWidth, viewHeight) - Math.min(viewWidth, viewHeight)) / 2) + 20
        : 0;

    return (
      <g
        transform={
          mapRotationDeg !== 0
            ? `rotate(${mapRotationDeg} ${viewWidth / 2} ${viewHeight / 2})`
            : undefined
        }
      >
        {backgroundTiles.length > 0 && (
          <g data-tile-rev={tileCacheTick} opacity={isPhoto ? 0.9 : 0.85}>
            {backgroundTiles.map((tile) => {
              const resolvedHref =
                getSyncCachedTileSrc(tile.key) ?? (isOnline ? tile.url : null);
              if (!resolvedHref) return null;
              return (
                <image
                  key={tile.key}
                  href={resolvedHref}
                  x={-tile.bleedX}
                  y={-tile.bleedY}
                  width={256 + tile.bleedX * 2}
                  height={256 + tile.bleedY * 2}
                  transform={tile.transform}
                  preserveAspectRatio="none"
                />
              );
            })}
          </g>
        )}

        {pmtilesRenderData.rasterTiles.length > 0 && (() => {
          const grouped = new Map<
            string,
            {opacity: number; tiles: typeof pmtilesRenderData.rasterTiles}
          >();
          for (const tile of pmtilesRenderData.rasterTiles) {
            const existing = grouped.get(tile.layerId);
            if (existing) {
              existing.tiles.push(tile);
            } else {
              grouped.set(tile.layerId, {opacity: tile.opacity, tiles: [tile]});
            }
          }
          return Array.from(grouped.entries()).map(([layerId, group]) => (
            <g key={`pm_grp_${layerId}`} opacity={group.opacity}>
              {group.tiles.map((tile) => (
                <image
                  key={tile.key}
                  href={tile.url}
                  x={-tile.bleedX}
                  y={-tile.bleedY}
                  width={256 + tile.bleedX * 2}
                  height={256 + tile.bleedY * 2}
                  transform={tile.transform}
                  preserveAspectRatio="none"
                />
              ))}
            </g>
          ));
        })()}

        {mapOverlay && mapOverlay.visible && ovScr && (
          <image
            href={mapOverlay.imageDataUrl}
            x={ovScr.sx - ovW / 2}
            y={ovScr.sy - ovH / 2}
            width={ovW}
            height={ovH}
            opacity={mapOverlay.opacity}
            transform={`rotate(${(mapOverlay.rotationRad * 180) / Math.PI} ${
              ovScr.sx
            } ${ovScr.sy})`}
            preserveAspectRatio="xMidYMid slice"
          />
        )}

        {backgroundMap === 'grid' &&
          (gridLines.xLines.length > 0 || gridLines.yLines.length > 0) && (
            <path
              d={
                gridLines.xLines
                  .map((x) => {
                    const {sy} = toScr(x, center.cx);
                    return `M${-gridPad},${sy}H${viewWidth + gridPad}`;
                  })
                  .join('') +
                gridLines.yLines
                  .map((y) => {
                    const {sx} = toScr(center.cy, y);
                    return `M${sx},${-gridPad}V${viewHeight + gridPad}`;
                  })
                  .join('')
              }
              fill="none"
              stroke="#E2E8F0"
              strokeWidth="1"
            />
          )}
      </g>
    );
  }, [
    backgroundTiles,
    tileCacheTick,
    isOnline,
    isPhoto,
    pmtilesRenderData.rasterTiles,
    mapOverlay,
    backgroundMap,
    gridLines,
    center.cx,
    center.cy,
    pixelsPerMeter,
    mapRotationDeg,
    viewWidth,
    viewHeight,
  ]);

  const hasLineSelectActions = Boolean(onUpdateLine || onDeleteLine);
  const isPickModeActive =
    Boolean(onPickPointOnMap || onPickLocationOnMap) &&
    interactionMode === 'pan' &&
    !alignActive;
  const memoCadLinesLayer = useMemo(() => {
    const rotRad = (mapRotationDeg * Math.PI) / 180;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);
    const toScr = (xNorth: number, yEast: number) => {
      const u = (yEast - center.cx) * pixelsPerMeter;
      const v = -(xNorth - center.cy) * pixelsPerMeter;
      if (mapRotationDeg === 0) {
        return {sx: viewWidth / 2 + u, sy: viewHeight / 2 + v};
      }
      return {
        sx: viewWidth / 2 + u * cosR - v * sinR,
        sy: viewHeight / 2 + u * sinR + v * cosR,
      };
    };
    const selectable =
      !isPickModeActive &&
      (interactionMode === 'delete_item' ||
        interactionMode === 'parallel_line' ||
        (interactionMode === 'pan' && hasLineSelectActions));

    const heavyLines = resolvedLines.length > 2500;
    return (
      <>
        {resolvedLines.map(({line, worldVerts, minX, maxX, minY, maxY}) => {
          if (
            maxX < worldViewBounds.minX ||
            minX > worldViewBounds.maxX ||
            maxY < worldViewBounds.minY ||
            minY > worldViewBounds.maxY
          ) {
            return null;
          }

          let coordsStr = '';
          let lastSx = NaN;
          let lastSy = NaN;
          const lastIdx = worldVerts.length - 1;
          for (let i = 0; i < worldVerts.length; i++) {
            const s = toScr(worldVerts[i].x, worldVerts[i].y);
            if (i > 0 && i < lastIdx && Math.abs(s.sx - lastSx) < 1 && Math.abs(s.sy - lastSy) < 1) {
              continue;
            }
            lastSx = s.sx;
            lastSy = s.sy;
            coordsStr += coordsStr ? ` ${s.sx.toFixed(1)},${s.sy.toFixed(1)}` : `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
          }
          const isCad = isCadDrawingLine(line);
          const st = lineStroke(line.style, line.color, isCad);
          const isLineHighlighted =
            pendingParallelLineId === line.id || selectedLineId === line.id;
          return (
            <g key={line.id}>
              <polyline
                points={coordsStr}
                fill="none"
                stroke={isLineHighlighted ? '#CA8A04' : st.stroke}
                strokeWidth={isLineHighlighted ? st.width + 1.6 : st.width}
                strokeDasharray={st.dash}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {selectable && (!heavyLines || isLineHighlighted) && (
                <polyline
                  points={coordsStr}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={18}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    const acts = mapLayerActionsRef.current;
                    if (acts.shouldIgnoreNodeClick()) return;
                    if (interactionMode === 'delete_item') {
                      acts.onDeleteLine?.(line.id);
                    } else if (interactionMode === 'parallel_line') {
                      setPendingParallelLineId(line.id);
                      setPendingParallelColor(acts.effectiveLineColor ?? line.color ?? null);
                    } else if (interactionMode === 'pan') {
                      setSelectedPtId(null);
                      setSelectedGisFeat(null);
                      setSelectedLineId(line.id);
                    }
                  }}
                />
              )}
            </g>
          );
        })}
      </>
    );
  }, [
    resolvedLines,
    worldViewBounds,
    viewWidth,
    viewHeight,
    center.cx,
    center.cy,
    pixelsPerMeter,
    mapRotationDeg,
    pendingParallelLineId,
    selectedLineId,
    interactionMode,
    hasLineSelectActions,
    isPickModeActive,
  ]);

  const resolvedSavedAreas = useMemo(() => {
    if (!savedAreas || savedAreas.length === 0) return [];
    const out: Array<{
      area: SavedAreaRecord;
      worldVerts: Array<{x: number; y: number}>;
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
      centroidX: number;
      centroidY: number;
      fill: string;
      stroke: string;
    }> = [];
    const palette = [
      {fill: 'rgba(16, 185, 129, 0.16)', stroke: '#059669'},
      {fill: 'rgba(14, 165, 233, 0.16)', stroke: '#0284C7'},
      {fill: 'rgba(245, 158, 11, 0.18)', stroke: '#D97706'},
      {fill: 'rgba(168, 85, 247, 0.15)', stroke: '#7C3AED'},
    ];
    for (let i = 0; i < savedAreas.length; i++) {
      const area = savedAreas[i];
      let verts: Array<{x: number; y: number}> = [];
      if (area.pointIds && area.pointIds.length >= 3) {
        const mapped = area.pointIds
          .map((pid) => pointMap.get(pid))
          .filter((p): p is SurveyPoint => Boolean(p))
          .map((p) => ({x: p.x, y: p.y}));
        if (mapped.length >= 3) {
          verts = mapped;
        }
      }
      if (verts.length < 3 && area.coords && area.coords.length >= 3) {
        verts = area.coords;
      }
      if (verts.length < 3) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let sumX = 0;
      let sumY = 0;
      for (const v of verts) {
        if (v.x < minX) minX = v.x;
        if (v.x > maxX) maxX = v.x;
        if (v.y < minY) minY = v.y;
        if (v.y > maxY) maxY = v.y;
        sumX += v.x;
        sumY += v.y;
      }
      const pal = palette[i % palette.length];
      out.push({
        area,
        worldVerts: verts,
        minX,
        maxX,
        minY,
        maxY,
        centroidX: sumX / verts.length,
        centroidY: sumY / verts.length,
        fill: area.color ? `${area.color}28` : pal.fill,
        stroke: area.color || pal.stroke,
      });
    }
    return out;
  }, [savedAreas, pointMap]);

  const memoSavedAreasFillLayer = useMemo(() => {
    if (!showSavedAreas || resolvedSavedAreas.length === 0) return null;
    const rotRad = (mapRotationDeg * Math.PI) / 180;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);
    const toScr = (xNorth: number, yEast: number) => {
      const u = (yEast - center.cx) * pixelsPerMeter;
      const v = -(xNorth - center.cy) * pixelsPerMeter;
      if (mapRotationDeg === 0) {
        return {sx: viewWidth / 2 + u, sy: viewHeight / 2 + v};
      }
      return {
        sx: viewWidth / 2 + u * cosR - v * sinR,
        sy: viewHeight / 2 + u * sinR + v * cosR,
      };
    };
    return (
      <g pointerEvents="none">
        {resolvedSavedAreas.map(({area, worldVerts, minX, maxX, minY, maxY, fill, stroke}) => {
          if (
            maxX < worldViewBounds.minX ||
            minX > worldViewBounds.maxX ||
            maxY < worldViewBounds.minY ||
            minY > worldViewBounds.maxY
          ) {
            return null;
          }
          const ptsStr = worldVerts
            .map((v) => {
              const s = toScr(v.x, v.y);
              return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
            })
            .join(' ');
          return (
            <polygon
              key={`area_fill_${area.id}`}
              points={ptsStr}
              fill={fill}
              stroke={stroke}
              strokeWidth={1.8}
              strokeDasharray="6 4"
              strokeLinejoin="round"
            />
          );
        })}
      </g>
    );
  }, [
    showSavedAreas,
    resolvedSavedAreas,
    worldViewBounds,
    viewWidth,
    viewHeight,
    center.cx,
    center.cy,
    pixelsPerMeter,
    mapRotationDeg,
  ]);

  const memoSavedAreasLabelLayer = useMemo(() => {
    if (!showSavedAreas || resolvedSavedAreas.length === 0) return null;
    const rotRad = (mapRotationDeg * Math.PI) / 180;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);
    const toScr = (xNorth: number, yEast: number) => {
      const u = (yEast - center.cx) * pixelsPerMeter;
      const v = -(xNorth - center.cy) * pixelsPerMeter;
      if (mapRotationDeg === 0) {
        return {sx: viewWidth / 2 + u, sy: viewHeight / 2 + v};
      }
      return {
        sx: viewWidth / 2 + u * cosR - v * sinR,
        sy: viewHeight / 2 + u * sinR + v * cosR,
      };
    };
    return (
      <g pointerEvents="none">
        {resolvedSavedAreas.map(({area, centroidX, centroidY, stroke}) => {
          const c = toScr(centroidX, centroidY);
          if (c.sx < -80 || c.sx > viewWidth + 80 || c.sy < -60 || c.sy > viewHeight + 60) {
            return null;
          }
          const line1 = area.name || '求積区域';
          const line2 = `${fmtArea(area.areaM2)}m² (${area.tsubo.toFixed(1)}坪)`;
          const boxW = Math.max(92, Math.max(line1.length * 10, line2.length * 6.8) + 16);
          return (
            <g key={`area_lbl_${area.id}`} transform={`translate(${c.sx.toFixed(1)}, ${c.sy.toFixed(1)})`}>
              <rect
                x={-boxW / 2}
                y={-18}
                width={boxW}
                height={34}
                rx={6}
                fill="rgba(255,255,255,0.92)"
                stroke={stroke}
                strokeWidth={1.3}
              />
              <text
                x={0}
                y={-4}
                textAnchor="middle"
                fontSize={10}
                fontWeight={800}
                fill={stroke}
              >
                {line1}
              </text>
              <text
                x={0}
                y={10}
                textAnchor="middle"
                fontSize={10}
                fontWeight={800}
                fill="#0F172A"
              >
                {line2}
              </text>
            </g>
          );
        })}
      </g>
    );
  }, [
    showSavedAreas,
    resolvedSavedAreas,
    viewWidth,
    viewHeight,
    center.cx,
    center.cy,
    pixelsPerMeter,
    mapRotationDeg,
  ]);

  const memoEdgeLengthsLayer = useMemo(() => {
    if (!showEdgeLengths || resolvedLines.length === 0) return null;
    const rotRad = (mapRotationDeg * Math.PI) / 180;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);
    const toScr = (xNorth: number, yEast: number) => {
      const u = (yEast - center.cx) * pixelsPerMeter;
      const v = -(xNorth - center.cy) * pixelsPerMeter;
      if (mapRotationDeg === 0) {
        return {sx: viewWidth / 2 + u, sy: viewHeight / 2 + v};
      }
      return {
        sx: viewWidth / 2 + u * cosR - v * sinR,
        sy: viewHeight / 2 + u * sinR + v * cosR,
      };
    };
    const labels: React.ReactNode[] = [];
    const MAX_LABELS = 300;
    outer: for (let li = 0; li < resolvedLines.length; li++) {
      const {line, worldVerts, minX, maxX, minY, maxY} = resolvedLines[li];
      if (
        maxX < worldViewBounds.minX ||
        minX > worldViewBounds.maxX ||
        maxY < worldViewBounds.minY ||
        minY > worldViewBounds.maxY
      ) {
        continue;
      }
      for (let i = 0; i < worldVerts.length - 1; i++) {
        const p1 = worldVerts[i];
        const p2 = worldVerts[i + 1];
        const lenM = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (!Number.isFinite(lenM) || lenM < 0.005) continue;
        const s1 = toScr(p1.x, p1.y);
        const s2 = toScr(p2.x, p2.y);
        const dx = s2.sx - s1.sx;
        const dy = s2.sy - s1.sy;
        const pxLen = Math.hypot(dx, dy);
        if (pxLen < 28) continue;
        const mx = (s1.sx + s2.sx) / 2;
        const my = (s1.sy + s2.sy) / 2;
        if (mx < -40 || mx > viewWidth + 40 || my < -24 || my > viewHeight + 24) continue;
        let angleRad = Math.atan2(dy, dx);
        if (angleRad > Math.PI / 2) angleRad -= Math.PI;
        else if (angleRad <= -Math.PI / 2) angleRad += Math.PI;
        const angleDeg = (angleRad * 180) / Math.PI;
        labels.push(
          <text
            key={`edge_${line.id}_${i}`}
            x={0}
            y={-3}
            textAnchor="middle"
            fontSize={compactLabelSize ? 9.5 : 10.5}
            fontWeight={800}
            fill="#0F172A"
            stroke="#FFFFFF"
            strokeWidth={3.2}
            strokeLinejoin="round"
            paintOrder="stroke"
            transform={`translate(${mx.toFixed(1)}, ${my.toFixed(1)}) rotate(${angleDeg.toFixed(1)})`}
            className="font-mono tabular-nums"
          >
            {`${fmtDist(lenM)}m`}
          </text>
        );
        if (labels.length >= MAX_LABELS) break outer;
      }
    }
    if (labels.length === 0) return null;
    return <g pointerEvents="none">{labels}</g>;
  }, [
    showEdgeLengths,
    resolvedLines,
    worldViewBounds,
    viewWidth,
    viewHeight,
    center.cx,
    center.cy,
    pixelsPerMeter,
    mapRotationDeg,
    compactLabelSize,
  ]);

  const focusSavedArea = (area: SavedAreaRecord) => {
    const resolved = resolvedSavedAreas.find((item) => item.area.id === area.id);
    if (!resolved) return;
    const spanX = Math.max(8, resolved.maxX - resolved.minX);
    const spanY = Math.max(8, resolved.maxY - resolved.minY);
    const ppm = Math.min((viewWidth * 0.65) / spanY, (viewHeight * 0.65) / spanX);
    setCenter({
      cx: (resolved.minY + resolved.maxY) / 2,
      cy: (resolved.minX + resolved.maxX) / 2,
    });
    setPixelsPerMeter(Math.max(MIN_MAP_PPM, Math.min(80, ppm)));
    hasPersistedViewportRef.current = true;
    setShowSavedAreasPanel(false);
  };

  const memoGisVectorsLayer = useMemo(() => {
    if (isGisSuppressedByZoom) return null;
    const rotRad = (mapRotationDeg * Math.PI) / 180;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);
    const toScr = (xNorth: number, yEast: number) => {
      const u = (yEast - center.cx) * pixelsPerMeter;
      const v = -(xNorth - center.cy) * pixelsPerMeter;
      if (mapRotationDeg === 0) {
        return {sx: viewWidth / 2 + u, sy: viewHeight / 2 + v};
      }
      return {
        sx: viewWidth / 2 + u * cosR - v * sinR,
        sy: viewHeight / 2 + u * sinR + v * cosR,
      };
    };

    const buildCulledPtsAttr = (coords: Array<{x: number; y: number}>) => {
      let str = '';
      let lastSx = NaN;
      let lastSy = NaN;
      const lastIdx = coords.length - 1;
      for (let i = 0; i < coords.length; i++) {
        const s = toScr(coords[i].x, coords[i].y);
        if (i > 0 && i < lastIdx && Math.abs(s.sx - lastSx) < 1 && Math.abs(s.sy - lastSy) < 1) {
          continue;
        }
        lastSx = s.sx;
        lastSy = s.sy;
        str += str ? ` ${s.sx.toFixed(1)},${s.sy.toFixed(1)}` : `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
      }
      return str;
    };

    return (
      <g pointerEvents={isPickModeActive ? 'none' : undefined}>
        {gisLayers.map((gl) => {
          if (!gl.visible || gl.features.length === 0) return null;
          const gisPtGrid = gl.features.length > 400 ? new Set<number>() : null;
          return (
            <g key={`gis_vec_${gl.id}`} opacity={gl.opacity}>
              {gl.features.map((feat) => {
                const isSelectedGis = selectedGisFeat?.id === feat.id;
                if (feat.geometryType === 'Polygon') {
                  let fMinX = Infinity,
                    fMaxX = -Infinity,
                    fMinY = Infinity,
                    fMaxY = -Infinity;
                  for (const c of feat.coords) {
                    if (c.x < fMinX) fMinX = c.x;
                    if (c.x > fMaxX) fMaxX = c.x;
                    if (c.y < fMinY) fMinY = c.y;
                    if (c.y > fMaxY) fMaxY = c.y;
                  }
                  if (
                    fMaxX < worldViewBounds.minX ||
                    fMinX > worldViewBounds.maxX ||
                    fMaxY < worldViewBounds.minY ||
                    fMinY > worldViewBounds.maxY
                  ) {
                    return null;
                  }
                  const ptsAttr = buildCulledPtsAttr(feat.coords);
                  return (
                    <polygon
                      key={feat.id}
                      data-point-node="true"
                      points={ptsAttr}
                      fill={gl.color}
                      fillOpacity={isSelectedGis ? 0.34 : 0.16}
                      stroke={isSelectedGis ? '#CA8A04' : gl.color}
                      strokeWidth={isSelectedGis ? 2.8 : 1.8}
                      className="cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        const acts = mapLayerActionsRef.current;
                        if (acts.shouldIgnoreNodeClick()) return;
                        acts.openGisFeaturePopup(feat, null);
                      }}
                    />
                  );
                }
                if (feat.geometryType === 'LineString') {
                  let fMinX = Infinity,
                    fMaxX = -Infinity,
                    fMinY = Infinity,
                    fMaxY = -Infinity;
                  for (const c of feat.coords) {
                    if (c.x < fMinX) fMinX = c.x;
                    if (c.x > fMaxX) fMaxX = c.x;
                    if (c.y < fMinY) fMinY = c.y;
                    if (c.y > fMaxY) fMaxY = c.y;
                  }
                  if (
                    fMaxX < worldViewBounds.minX ||
                    fMinX > worldViewBounds.maxX ||
                    fMaxY < worldViewBounds.minY ||
                    fMinY > worldViewBounds.maxY
                  ) {
                    return null;
                  }
                  const ptsAttr = buildCulledPtsAttr(feat.coords);
                  return (
                    <g key={feat.id}>
                      <polyline
                        points={ptsAttr}
                        fill="none"
                        stroke={isSelectedGis ? '#CA8A04' : gl.color}
                        strokeWidth={isSelectedGis ? 3.2 : 2.1}
                        strokeDasharray="6 3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        pointerEvents="none"
                      />
                      <polyline
                        data-point-node="true"
                        points={ptsAttr}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={16}
                        className="cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation();
                          const acts = mapLayerActionsRef.current;
                          if (acts.shouldIgnoreNodeClick()) return;
                          acts.openGisFeaturePopup(feat, null);
                        }}
                      />
                    </g>
                  );
                }
                const s = toScr(feat.anchor.x, feat.anchor.y);
                if (
                  s.sx < -40 ||
                  s.sx > viewWidth + 40 ||
                  s.sy < -40 ||
                  s.sy > viewHeight + 40
                ) {
                  return null;
                }
                if (gisPtGrid && !isSelectedGis) {
                  const gKey = Math.floor(s.sx / 5) * 4096 + Math.floor(s.sy / 5);
                  if (gisPtGrid.has(gKey)) return null;
                  gisPtGrid.add(gKey);
                }
                return (
                  <g
                    key={feat.id}
                    data-point-node="true"
                    transform={`translate(${s.sx}, ${s.sy})`}
                    className="cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      const acts = mapLayerActionsRef.current;
                      if (acts.shouldIgnoreNodeClick()) return;
                      acts.openGisFeaturePopup(feat, null);
                    }}
                  >
                    <circle r="18" fill="transparent" />
                    {isSelectedGis && (
                      <circle
                        r="12"
                        fill="#FACC15"
                        fillOpacity="0.28"
                        stroke="#CA8A04"
                        strokeWidth="2.4"
                      />
                    )}
                    <polygon
                      points="0,-6.5 6.5,0 0,6.5 -6.5,0"
                      fill={gl.color}
                      stroke="#FFFFFF"
                      strokeWidth="1.8"
                    />
                  </g>
                );
              })}
            </g>
          );
        })}

        {pmtilesRenderData.vectorFeatures.length > 0 && (
          <g>
            {pmtilesRenderData.vectorFeatures.map(({layer, feature}) => {
              const isSelectedGis = selectedGisFeat?.id === feature.id;
              if (feature.geometryType === 'Polygon') {
                let fMinX = Infinity,
                  fMaxX = -Infinity,
                  fMinY = Infinity,
                  fMaxY = -Infinity;
                for (const c of feature.coords) {
                  if (c.x < fMinX) fMinX = c.x;
                  if (c.x > fMaxX) fMaxX = c.x;
                  if (c.y < fMinY) fMinY = c.y;
                  if (c.y > fMaxY) fMaxY = c.y;
                }
                if (
                  fMaxX < worldViewBounds.minX ||
                  fMinX > worldViewBounds.maxX ||
                  fMaxY < worldViewBounds.minY ||
                  fMinY > worldViewBounds.maxY
                ) {
                  return null;
                }
                const ptsAttr = feature.coords
                  .map((c) => {
                    const s = toScr(c.x, c.y);
                    return `${s.sx},${s.sy}`;
                  })
                  .join(' ');
                return (
                  <polygon
                    key={feature.id}
                    data-point-node="true"
                    points={ptsAttr}
                    fill={layer.color}
                    fillOpacity={isSelectedGis ? 0.35 * layer.opacity : 0.14 * layer.opacity}
                    stroke={isSelectedGis ? '#CA8A04' : layer.color}
                    strokeOpacity={layer.opacity}
                    strokeWidth={isSelectedGis ? 2.5 : 1.5}
                    className="cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      const acts = mapLayerActionsRef.current;
                      if (acts.shouldIgnoreNodeClick()) return;
                      acts.openGisFeaturePopup(feature, null);
                    }}
                  />
                );
              }
              if (feature.geometryType === 'LineString') {
                let fMinX = Infinity,
                  fMaxX = -Infinity,
                  fMinY = Infinity,
                  fMaxY = -Infinity;
                for (const c of feature.coords) {
                  if (c.x < fMinX) fMinX = c.x;
                  if (c.x > fMaxX) fMaxX = c.x;
                  if (c.y < fMinY) fMinY = c.y;
                  if (c.y > fMaxY) fMaxY = c.y;
                }
                if (
                  fMaxX < worldViewBounds.minX ||
                  fMinX > worldViewBounds.maxX ||
                  fMaxY < worldViewBounds.minY ||
                  fMinY > worldViewBounds.maxY
                ) {
                  return null;
                }
                const ptsAttr = feature.coords
                  .map((c) => {
                    const s = toScr(c.x, c.y);
                    return `${s.sx},${s.sy}`;
                  })
                  .join(' ');
                return (
                  <g key={feature.id}>
                    <polyline
                      points={ptsAttr}
                      fill="none"
                      stroke={isSelectedGis ? '#CA8A04' : layer.color}
                      strokeOpacity={layer.opacity}
                      strokeWidth={isSelectedGis ? 3 : 1.8}
                      pointerEvents="none"
                    />
                    <polyline
                      data-point-node="true"
                      points={ptsAttr}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                      className="cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        const acts = mapLayerActionsRef.current;
                        if (acts.shouldIgnoreNodeClick()) return;
                        acts.openGisFeaturePopup(feature, null);
                      }}
                    />
                  </g>
                );
              }
              const s = toScr(feature.anchor.x, feature.anchor.y);
              if (
                s.sx < -30 ||
                s.sx > viewWidth + 30 ||
                s.sy < -30 ||
                s.sy > viewHeight + 30
              ) {
                return null;
              }
              return (
                <g
                  key={feature.id}
                  data-point-node="true"
                  transform={`translate(${s.sx}, ${s.sy})`}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    const acts = mapLayerActionsRef.current;
                    if (acts.shouldIgnoreNodeClick()) return;
                    acts.openGisFeaturePopup(feature, null);
                  }}
                >
                  <circle r="15" fill="transparent" />
                  <polygon
                    points="0,-5.5 5.5,0 0,5.5 -5.5,0"
                    fill={layer.color}
                    fillOpacity={layer.opacity}
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                  />
                </g>
              );
            })}
          </g>
        )}

        {selectedGisFeat && selectedGisFeat.coords.length > 1 && (
          <g>
            {selectedGisFeat.coords.slice(0, 40).map((c, idx) => {
              const vs = toScr(c.x, c.y);
              const active = selectedGisVertexIdx === idx;
              return (
                <g
                  key={`gis_v_${idx}`}
                  data-point-node="true"
                  transform={`translate(${vs.sx}, ${vs.sy})`}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    const acts = mapLayerActionsRef.current;
                    if (acts.shouldIgnoreNodeClick()) return;
                    acts.openGisFeaturePopup(selectedGisFeat, idx);
                  }}
                >
                  <circle r="14" fill="transparent" />
                  <circle
                    r={active ? 6.5 : 4.5}
                    fill={active ? '#FACC15' : '#FFFFFF'}
                    stroke={active ? '#92400E' : '#0284C7'}
                    strokeWidth="2.2"
                  />
                </g>
              );
            })}
          </g>
        )}
      </g>
    );
  }, [
    isGisSuppressedByZoom,
    gisLayers,
    pmtilesRenderData.vectorFeatures,
    selectedGisFeat,
    selectedGisVertexIdx,
    worldViewBounds,
    viewWidth,
    viewHeight,
    center.cx,
    center.cy,
    pixelsPerMeter,
    mapRotationDeg,
    isPickModeActive,
  ]);

  const memoStructuresPointsAndMemosLayer = useMemo(() => {
    const rotRad = (mapRotationDeg * Math.PI) / 180;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);
    const toScr = (xNorth: number, yEast: number) => {
      const u = (yEast - center.cx) * pixelsPerMeter;
      const v = -(xNorth - center.cy) * pixelsPerMeter;
      if (mapRotationDeg === 0) {
        return {sx: viewWidth / 2 + u, sy: viewHeight / 2 + v};
      }
      return {
        sx: viewWidth / 2 + u * cosR - v * sinR,
        sy: viewHeight / 2 + u * sinR + v * cosR,
      };
    };
    const isDeleteMode = interactionMode === 'delete_item';
    const disablePtrInMemo = interactionMode === 'add_memo' ? 'none' : undefined;
    const disablePtrNonPoint =
      interactionMode === 'add_memo' || isPickModeActive ? 'none' : undefined;

    return (
      <>
        {structures.map((st) => {
          const ss = toScr(st.x, st.y);
          if (
            ss.sx < -70 ||
            ss.sx > viewWidth + 70 ||
            ss.sy < -70 ||
            ss.sy > viewHeight + 70
          ) {
            return null;
          }
          const strokeColor = isDeleteMode ? '#DC2626' : '#B45309';
          const fillColor = isDeleteMode ? '#FEE2E2' : '#FEF3C7';
          return (
            <g
              key={st.id}
              data-point-node="true"
              transform={`translate(${ss.sx}, ${ss.sy})`}
              pointerEvents={disablePtrNonPoint}
              className="cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                const acts = mapLayerActionsRef.current;
                if (acts.shouldIgnoreNodeClick()) return;
                if (isDeleteMode && acts.onDeleteStructure) {
                  acts.onDeleteStructure(st.id);
                } else {
                  acts.onOpenStructure?.(st);
                }
              }}
            >
              <circle r="18" fill="transparent" />
              {st.kind === 'manhole' ? (
                <g>
                  <circle r="9" fill={fillColor} stroke={strokeColor} strokeWidth="2.2" />
                  <path d="M-5 0 H5 M0 -5 V5" stroke={strokeColor} strokeWidth="1.5" />
                </g>
              ) : st.kind === 'catch_basin' ? (
                <g>
                  <rect
                    x="-9"
                    y="-9"
                    width="18"
                    height="18"
                    rx="2"
                    fill={fillColor}
                    stroke={strokeColor}
                    strokeWidth="2.2"
                  />
                  <path
                    d="M-5 -5 L5 5 M5 -5 L-5 5"
                    stroke={strokeColor}
                    strokeWidth="1.3"
                  />
                </g>
              ) : st.kind === 'cb' ? (
                <g>
                  <rect
                    x="-11"
                    y="-7"
                    width="22"
                    height="14"
                    rx="1.5"
                    fill={fillColor}
                    stroke={strokeColor}
                    strokeWidth="2.1"
                  />
                  <path
                    d="M-11 0 H11 M-3 -7 V0 M4 0 V7"
                    stroke={strokeColor}
                    strokeWidth="1.4"
                  />
                </g>
              ) : st.kind === 'gutter_l' ? (
                <g>
                  <rect
                    x="-11"
                    y="-7"
                    width="22"
                    height="14"
                    rx="2"
                    fill={fillColor}
                    stroke={strokeColor}
                    strokeWidth="2"
                  />
                  <path
                    d="M-7 -4 V4 H7"
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth="2.4"
                    strokeLinecap="square"
                  />
                </g>
              ) : (
                <g>
                  <rect
                    x="-11"
                    y="-7"
                    width="22"
                    height="14"
                    rx="2"
                    fill={fillColor}
                    stroke={strokeColor}
                    strokeWidth="2"
                  />
                  <path
                    d="M-6 -4 V3 H6 V-4"
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth="2.2"
                  />
                </g>
              )}
            </g>
          );
        })}

        {(() => {
          const cullDensePts = points.length > 500;
          const ptCellSet = cullDensePts ? new Set<number>() : null;
          let regularDrawn = 0;
          return points.map((pt) => {
            const {sx, sy} = toScr(pt.x, pt.y);
            if (sx < -60 || sx > viewWidth + 60 || sy < -60 || sy > viewHeight + 60) {
              return null;
            }
            const isHighlightedSt = pt.id === highlightStationId;
            const isHighlightedBs = pt.id === highlightBacksightId;
            const isHighlightedRes = highlightResectionIds?.includes(pt.id) ?? false;
            const isStation =
              !planeTableOnly &&
              !gisKnownPointMode &&
              !hideStation &&
              (isHighlightedSt || pt.name === station.stationName);
            const isStakeoutTarget = pt.id === stakeoutTargetId;
            const isSelected = pt.id === selectedPtId;
            const activeOrderNum = activeOrderMap.get(pt.id) ?? 0;
            const isInDraft = activeOrderNum > 0;
            const isLastObserved =
              !isStation &&
              (lastObservedName
                ? pt.name === lastObservedName
                : observations[0]?.targetName === pt.name);
            const ptPhotoCount =
              (photoCountMaps.byId.get(pt.id) ?? 0) ||
              (photoCountMaps.byName.get(pt.name) ?? 0);
            const isPriorityRender =
              isSelected ||
              isStakeoutTarget ||
              isHighlightedSt ||
              isHighlightedBs ||
              isHighlightedRes ||
              isStation ||
              isLastObserved ||
              isInDraft ||
              ptPhotoCount > 0 ||
              pt.type === 'control' ||
              pt.type === 'backsight' ||
              pt.type === 'stakeout' ||
              (showStakedStatus && Boolean(pt.staked));
            if (ptCellSet && !isPriorityRender) {
              if (regularDrawn >= 1200) return null;
              const gKey = Math.floor(sx / 5) * 4096 + Math.floor(sy / 5);
              if (ptCellSet.has(gKey)) return null;
              ptCellSet.add(gKey);
              regularDrawn++;
            }

            return (
            <g
              key={pt.id}
              data-point-node="true"
              transform={`translate(${sx}, ${sy})`}
              opacity={
                effectiveHighlightStakedOnly &&
                !pt.staked &&
                !isSelected &&
                !isStakeoutTarget &&
                !isStation
                  ? 0.25
                  : 1
              }
              pointerEvents={disablePtrInMemo}
              className="cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                const acts = mapLayerActionsRef.current;
                if (acts.shouldIgnoreNodeClick()) return;
                if (interactionMode === 'place_structure' && acts.onPlaceStructure) {
                  acts.onPlaceStructure({
                    kind: acts.structureKindDraft,
                    x: pt.x,
                    y: pt.y,
                    topZ: pt.z,
                    pointId: pt.id,
                    pointName: pt.name,
                  });
                  setInteractionMode('pan');
                  return;
                }
                if (interactionMode === 'link_photo') {
                  setSelectedPtId(pt.id);
                  acts.onOpenCameraForPoint?.(pt);
                  return;
                }
                if (isDeleteMode && ptPhotoCount > 0 && acts.onUnlinkPointPhotos) {
                  acts.onUnlinkPointPhotos(pt);
                  return;
                }
                if (interactionMode === 'draw_line') {
                  setDraftLineIds((prev) =>
                    prev[prev.length - 1] === pt.id ? prev : [...prev, pt.id]
                  );
                  return;
                }
                if (interactionMode === 'draw_rect' && acts.onAddCadPolyline) {
                  acts.handleRectVertexPick({x: pt.x, y: pt.y, name: pt.name});
                  return;
                }
                if (interactionMode === 'turn_ts' && acts.onTurnToPoint && !planeTableOnly) {
                  setSelectedPtId(pt.id);
                  acts.triggerTurnToPoint(pt);
                  return;
                }
                if (
                  cadObsMode &&
                  cadObsMode !== 'point' &&
                  acts.onCadTapPoint &&
                  interactionMode === 'pan'
                ) {
                  acts.onCadTapPoint(pt);
                  return;
                }
                if (acts.onPickPointOnMap && interactionMode === 'pan') {
                  if (Date.now() - acts.getPickHandledAt() < 350) return;
                  acts.onPickPointOnMap(pt);
                  return;
                }
                setSelectedLineId(null);
                setSelectedPtId(pt.id);
                acts.onSelectPoint(pt);
              }}
            >
              <circle r="18" fill="transparent" />
              {isHighlightedSt && (
                <circle r="11.5" fill="#FACC15" fillOpacity="0.24" stroke="#CA8A04" strokeWidth="2.2" />
              )}
              {isHighlightedBs && (
                <circle r="11" fill="#059669" fillOpacity="0.18" stroke="#059669" strokeWidth="2.2" />
              )}
              {isHighlightedRes && !isHighlightedSt && !isHighlightedBs && (
                <circle r="10" fill="#D97706" fillOpacity="0.18" stroke="#D97706" strokeWidth="2" />
              )}
              {isStakeoutTarget && (
                <circle r="11" fill="none" stroke="#EA580C" strokeWidth="2.2" />
              )}
              {isLastObserved && !isSelected && !isInDraft && !pickedPointBadges?.[pt.id] && (
                <circle
                  r="8"
                  fill="#FACC15"
                  fillOpacity="0.22"
                  stroke="#CA8A04"
                  strokeWidth="1.6"
                />
              )}
              {isInDraft && !isHighlightedSt && !isHighlightedBs && (
                <circle r="10" fill="#FACC15" fillOpacity="0.24" stroke="#CA8A04" strokeWidth="2.2" />
              )}
              {showStakedStatus && pt.staked && !isSelected && !isHighlightedSt && !isHighlightedBs && (
                <circle
                  r={effectiveHighlightStakedOnly ? 10 : 7.8}
                  fill="#10B981"
                  fillOpacity={effectiveHighlightStakedOnly ? 0.26 : 0.14}
                  stroke="#059669"
                  strokeWidth={effectiveHighlightStakedOnly ? 2 : 1.2}
                />
              )}

              {(() => {
                const pickedColor = pickedPointBadges?.[pt.id]?.color;
                const isPickedOrSelected = isSelected || Boolean(pickedPointBadges?.[pt.id]);
                const overrideColor = isPickedOrSelected
                  ? pickedColor || '#2563EB'
                  : pointColorOverrides?.[pt.id];
                if (isStation) {
                  return (
                    <polygon
                      points="0,-7 6.2,4.8 -6.2,4.8"
                      fill={overrideColor || '#EAB308'}
                      stroke={overrideColor ? '#FFFFFF' : '#0F172A'}
                      strokeWidth="1.3"
                    />
                  );
                }
                if (pt.type === 'control' || pt.type === 'backsight') {
                  return (
                    <polygon
                      points="0,-6 5.2,4.2 -5.2,4.2"
                      fill={overrideColor || '#B45309'}
                      stroke="#FFFFFF"
                      strokeWidth="1.2"
                    />
                  );
                }
                if (showStakedStatus && pt.staked) {
                  return (
                    <g>
                      <circle
                        r="5.2"
                        fill={isPickedOrSelected ? overrideColor : '#059669'}
                        stroke="#FFFFFF"
                        strokeWidth="1.4"
                      />
                      <path
                        d="M-2.1 0.1 L-0.4 1.9 L2.5 -1.5"
                        fill="none"
                        stroke="#FFFFFF"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                      />
                    </g>
                  );
                }
                if (pt.type === 'stakeout') {
                  return (
                    <g>
                      <circle
                        r="5"
                        fill="#FFFFFF"
                        stroke={isPickedOrSelected ? overrideColor : '#EA580C'}
                        strokeWidth="1.8"
                      />
                      <circle r="1.9" fill={isPickedOrSelected ? overrideColor : '#EA580C'} />
                    </g>
                  );
                }
                return (
                  <circle
                    r={overrideColor || isLastObserved ? '4.2' : '3.4'}
                    fill={overrideColor || (isLastObserved ? '#B45309' : '#0F172A')}
                    stroke="#FFFFFF"
                    strokeWidth="1.3"
                  />
                );
              })()}

              {activeOrderNum > 0 && (
                <g transform="translate(-8, -9)">
                  <circle r="6" fill="#FACC15" stroke="#0F172A" strokeWidth="1.3" />
                  <text
                    x="0"
                    y="2.7"
                    textAnchor="middle"
                    fontSize="8"
                    fontWeight="900"
                    fill="#0F172A"
                  >
                    {activeOrderNum}
                  </text>
                </g>
              )}

              {pickedPointBadges?.[pt.id] && Boolean(pickedPointBadges[pt.id].label) && (() => {
                const badge = pickedPointBadges[pt.id];
                return (
                  <text
                    x="0"
                    y="-9.5"
                    textAnchor="middle"
                    pointerEvents="none"
                    fontSize="10.5"
                    fontWeight="800"
                    fill={badge.color || '#2563EB'}
                    fontFamily='"JetBrains Mono", "Plus Jakarta Sans", "Noto Sans JP", sans-serif'
                  >
                    {badge.label}
                  </text>
                );
              })()}

              {ptPhotoCount > 0 && (
                <g transform="translate(-8, 9.5)">
                  <circle r="5.5" fill="#059669" stroke="#FFFFFF" strokeWidth="1.2" />
                  <rect x="-3" y="-1.9" width="6" height="4" rx="0.8" fill="#FFFFFF" />
                  <circle cx="0" cy="0.1" r="1.1" fill="#059669" />
                </g>
              )}
            </g>
          );
          });
        })()}

        {memos.map((memo) => {
          if (memo.strokes && memo.strokes.length > 0) {
            let mMinX = Infinity,
              mMaxX = -Infinity,
              mMinY = Infinity,
              mMaxY = -Infinity;
            for (const st of memo.strokes) {
              for (const p of st) {
                if (p.x < mMinX) mMinX = p.x;
                if (p.x > mMaxX) mMaxX = p.x;
                if (p.y < mMinY) mMinY = p.y;
                if (p.y > mMaxY) mMaxY = p.y;
              }
            }
            if (
              mMaxX < worldViewBounds.minX ||
              mMinX > worldViewBounds.maxX ||
              mMaxY < worldViewBounds.minY ||
              mMinY > worldViewBounds.maxY
            ) {
              return null;
            }
            const strokeColor = isDeleteMode ? '#DC2626' : memo.color ?? '#334155';
            return (
              <g
                key={memo.id}
                data-point-node="true"
                pointerEvents={disablePtrNonPoint}
                className={isDeleteMode ? 'cursor-pointer' : undefined}
                onClick={(e) => {
                  const acts = mapLayerActionsRef.current;
                  if (acts.shouldIgnoreNodeClick()) {
                    e.stopPropagation();
                    return;
                  }
                  if (isDeleteMode && acts.onDeleteMemo) {
                    e.stopPropagation();
                    acts.onDeleteMemo(memo.id);
                  }
                }}
              >
                {memo.strokes.map((st, idx) => {
                  const ptsAttr = st
                    .map((p) => {
                      const s = toScr(p.x, p.y);
                      return `${s.sx},${s.sy}`;
                    })
                    .join(' ');
                  return (
                    <g key={idx}>
                      <polyline
                        points={ptsAttr}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={isDeleteMode ? '3.2' : '2.4'}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      {isDeleteMode && (
                        <polyline
                          points={ptsAttr}
                          fill="none"
                          stroke="transparent"
                          strokeWidth={22}
                        />
                      )}
                    </g>
                  );
                })}
              </g>
            );
          }

          if (!memo.text.trim()) return null;
          const ms = toScr(memo.x, memo.y);
          if (
            ms.sx < -80 ||
            ms.sx > viewWidth + 80 ||
            ms.sy < -60 ||
            ms.sy > viewHeight + 60
          ) {
            return null;
          }
          const memoText = memo.text.slice(0, 14);
          const boxW = Math.min(200, Math.max(64, Math.ceil(estimateCadTextWidth(memoText, 12.5)) + 20));
          return (
            <g
              key={memo.id}
              data-point-node="true"
              transform={`translate(${ms.sx}, ${ms.sy})`}
              pointerEvents={disablePtrNonPoint}
              className={isDeleteMode ? 'cursor-pointer' : undefined}
              onClick={(e) => {
                const acts = mapLayerActionsRef.current;
                if (acts.shouldIgnoreNodeClick()) {
                  e.stopPropagation();
                  return;
                }
                if (isDeleteMode && acts.onDeleteMemo) {
                  e.stopPropagation();
                  acts.onDeleteMemo(memo.id);
                }
              }}
            >
              <g filter={`url(#${labelShadowId})`}>
                <rect
                  x={-boxW / 2}
                  y={-26}
                  width={boxW}
                  height="24"
                  rx="6"
                  fill="#FFFBEB"
                  stroke={isDeleteMode ? '#DC2626' : '#D97706'}
                  strokeWidth="1.3"
                />
                <text
                  x="0"
                  y="-9.8"
                  textAnchor="middle"
                  fontSize="12.5"
                  fontWeight="700"
                  fill="#78350F"
                  fontFamily='"Plus Jakarta Sans", "Noto Sans JP", sans-serif'
                >
                  {memoText}
                </text>
              </g>
              <circle r="3.2" fill="#D97706" stroke="#FFFFFF" strokeWidth="1.3" />
            </g>
          );
        })}
      </>
    );
  }, [
    structures,
    points,
    memos,
    worldViewBounds,
    viewWidth,
    viewHeight,
    center.cx,
    center.cy,
    pixelsPerMeter,
    mapRotationDeg,
    interactionMode,
    highlightStationId,
    highlightBacksightId,
    highlightResectionIds,
    planeTableOnly,
    gisKnownPointMode,
    station.stationName,
    stakeoutTargetId,
    selectedPtId,
    activeOrderMap,
    lastObservedName,
    observations,
    photoCountMaps,
    pickedPointBadges,
    pointColorOverrides,
    cadObsMode,
    isPickModeActive,
    showStakedStatus,
    hideStation,
    effectiveHighlightStakedOnly,
  ]);

  const memoCadLabelsLayer = useMemo(() => {
    if (cadLabelLayout.placed.length === 0) return null;
    const labelFontFamily =
      '"JetBrains Mono", "Plus Jakarta Sans", "Noto Sans JP", sans-serif';
    return (
      <g pointerEvents="none">
        {cadLabelLayout.placed.map((lbl) => {
          if (lbl.badgeText) {
            const badgeFontSize = Math.max(10.5, lbl.fontSize - 2.5);
            const badgeW = estimateCadTextWidth(lbl.badgeText, badgeFontSize) + 10;
            return (
              <g key={`lbl_${lbl.id}`}>
                <rect
                  x={lbl.boxX + 1.5}
                  y={lbl.boxY + 1.5}
                  width={badgeW}
                  height={lbl.boxH - 3}
                  rx="4"
                  fill={lbl.badgeBg ?? '#FEF08A'}
                />
                <text
                  x={lbl.boxX + 1.5 + badgeW / 2}
                  y={lbl.boxY + lbl.boxH / 2 + badgeFontSize * 0.35}
                  textAnchor="middle"
                  fontSize={badgeFontSize}
                  fontWeight="700"
                  fontFamily='"Plus Jakarta Sans", "Noto Sans JP", sans-serif'
                  fill={lbl.badgeFill ?? '#92400E'}
                >
                  {lbl.badgeText}
                </text>
                {lbl.text && (
                  <text
                    x={lbl.boxX + 1.5 + badgeW + 5}
                    y={lbl.boxY + lbl.boxH / 2 + lbl.fontSize * 0.35}
                    textAnchor="start"
                    fontSize={lbl.fontSize}
                    fontWeight={lbl.fontWeight}
                    fontFamily={labelFontFamily}
                    fill={lbl.fill}
                  >
                    {lbl.text}
                  </text>
                )}
              </g>
            );
          }

          if (lbl.kind === 'point' || lbl.kind === 'gis') {
            return (
              <text
                key={`lbl_${lbl.id}`}
                x={lbl.boxX + lbl.boxW / 2}
                y={lbl.boxY + lbl.boxH / 2 + lbl.fontSize * 0.35}
                textAnchor="middle"
                fontSize={lbl.fontSize}
                fontWeight={lbl.fontWeight}
                fontFamily={
                  lbl.kind === 'gis'
                    ? '"Plus Jakarta Sans", "Noto Sans JP", sans-serif'
                    : labelFontFamily
                }
                letterSpacing="0.01em"
                fill={lbl.fill}
              >
                {lbl.text}
              </text>
            );
          }

          return (
            <g key={`lbl_${lbl.id}`} filter={`url(#${labelShadowId})`}>
              <rect
                x={lbl.boxX}
                y={lbl.boxY}
                width={lbl.boxW}
                height={lbl.boxH}
                rx="5.5"
                fill={isPhoto ? 'rgba(255,255,255,0.96)' : 'rgba(255,251,235,0.96)'}
                stroke="rgba(217,119,6,0.45)"
                strokeWidth="1"
              />
              <text
                x={lbl.boxX + lbl.boxW / 2}
                y={lbl.boxY + lbl.boxH / 2 + lbl.fontSize * 0.35}
                textAnchor="middle"
                fontSize={lbl.fontSize}
                fontWeight={lbl.fontWeight}
                fontFamily='"Plus Jakarta Sans", "Noto Sans JP", sans-serif'
                letterSpacing="0.01em"
                fill={lbl.fill}
              >
                {lbl.text}
              </text>
            </g>
          );
        })}
      </g>
    );
  }, [cadLabelLayout, isPhoto, labelShadowId]);

  const renderLineColorPicker = (
    currentColor: string | null,
    onPick: (c: string | null) => void,
    compact = false,
    lineStyle: LineStyleType = 'boundary'
  ) => {
    const stdColor = lineStroke(lineStyle).stroke;
    return (
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="結線カラー選択">
        <button
          type="button"
          onClick={() => onPick(null)}
          className={`h-6 px-1.5 rounded-md border text-[10px] font-bold whitespace-nowrap inline-flex items-center gap-1 ${
            currentColor === null
              ? 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950 ring-1 ring-[#CA8A04]'
              : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100'
          }`}
          title="線種の標準色を使用"
        >
          <span
            className="w-2.5 h-2.5 rounded-full border border-white/80 shrink-0"
            style={{backgroundColor: stdColor}}
          />
          <span>標準</span>
        </button>
        {LINE_COLOR_PRESETS.map((preset) => {
          const selected = currentColor === preset.hex;
          return (
            <button
              key={preset.hex}
              type="button"
              onClick={() => onPick(preset.hex)}
              aria-label={`線色: ${preset.label}`}
              title={preset.label}
              style={{backgroundColor: preset.hex}}
              className={`${compact ? 'w-5 h-5' : 'w-6 h-6'} rounded-md ${preset.swatchClass} border ${
                selected
                  ? 'border-slate-950 ring-2 ring-slate-900 ring-offset-1'
                  : 'border-white/80 opacity-85 hover:opacity-100'
              }`}
            />
          );
        })}
      </div>
    );
  };

  const commitDraftLine = (closePolygon = false) => {
    if (draftLineIds.length >= 2) {
      const styleNames: Record<LineStyleType, string> = {
        boundary: '境界線',
        road: '道路線',
        center: '中心線',
        structure: '構造物',
      };
      const pointIds =
        closePolygon && draftLineIds.length >= 3 && draftLineIds[draftLineIds.length - 1] !== draftLineIds[0]
          ? [...draftLineIds, draftLineIds[0]]
          : draftLineIds;
      onAddLine?.({
        name: `${styleNames[draftLineStyle]}_${lines.length + 1}`,
        style: draftLineStyle,
        color: effectiveLineColor ?? undefined,
        pointIds,
      });
    }
    setDraftLineIds([]);
    setInteractionMode('pan');
  };

  const selectedPtObs = useMemo(() => {
    if (!selectedPt || observations.length === 0) return null;
    return observations.find((o) => o.targetName === selectedPt.name) ?? null;
  }, [selectedPt, observations]);

  const effectiveExpanded = isExpanded || internalExpanded;
  const handleExpandToggle = () => {
    if (onToggleExpand) {
      onToggleExpand();
    } else {
      setInternalExpanded((v) => !v);
    }
  };

  return (
    <div
      className={`relative flex flex-col border border-slate-300 bg-white overflow-hidden ${
        effectiveExpanded
          ? 'fixed inset-0 z-50 rounded-none'
          : `rounded-lg ${className}`
      }`}
    >
      {/* SVG Canvas (constant size; top menu & GIS drawer float inside so minimizing never shifts layout) */}
      <div
        ref={canvasWrapRef}
        style={{contain: 'layout style paint'}}
        className="relative flex-1 min-h-[180px] bg-[#F6F5F0] touch-none select-none overflow-hidden"
      >
        {/* Consolidated Minimizable Top Map Menu + Layer Drawer */}
        <div className="absolute top-0 left-0 right-0 z-30 pointer-events-none flex flex-col">
          <div className="relative z-30 pointer-events-auto touch-auto select-text">
            {!hideMapHeaderBar && (mapControlsCollapsed ? (
              <div className="flex items-center justify-between gap-1.5 px-2 py-1 border-b border-amber-200 bg-[#F6F5F0]/95 shadow-sm">
                <div className="min-w-0 flex items-center gap-1.5 text-[11px] font-bold text-slate-700 truncate">
                  {planeTableCollapsedSlot}
                  <span className="truncate">{mapOption.label}</span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-mono tabular-nums shrink-0">{points.length}点</span>
                  {gpsEnabled && (
                    <>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="text-sky-700 font-extrabold shrink-0">GPS中</span>
                    </>
                  )}
                  {!planeTableCollapsedSlot && interactionMode !== 'pan' && (
                    <>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <button
                        type="button"
                        onClick={() => setInteractionMode('pan')}
                        className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-extrabold shrink-0"
                        title="移動モードへ戻る"
                      >
                        {interactionMode === 'add_known_point'
                          ? 'GISから座標登録 ×'
                          : interactionMode === 'turn_ts'
                          ? 'TS旋回 ×'
                          : '操作解除 ×'}
                      </button>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setMapControlsCollapsed(false)}
                  aria-label="図面メニューを開く"
                  className="h-6 px-2 rounded-md bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[10.5px] font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                  <span>メニュー</span>
                </button>
              </div>
            ) : (
              <div
                onClickCapture={bumpMenuActivity}
                onChangeCapture={bumpMenuActivity}
                className="px-2 py-1 border-b border-amber-200 bg-[#F6F5F0]/95 shadow-sm space-y-1"
              >
                {planeTableToolbarSlot}
                <div className="flex flex-wrap items-center gap-1">
                  {!hideTopToolbar && gisKnownPointMode && onPromoteGisFeature && (
                    <button
                      type="button"
                      onClick={() =>
                        setInteractionMode((m) =>
                          m === 'add_known_point' ? 'pan' : 'add_known_point'
                        )
                      }
                      className={`h-7 px-2 rounded-md border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        interactionMode === 'add_known_point'
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 shadow-xs'
                          : 'bg-white border-amber-300 text-slate-800 hover:bg-[#FEF9C3]'
                      }`}
                    >
                      <LocateFixed className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                      <span>GISから座標登録</span>
                    </button>
                  )}

                  {!hideTopToolbar &&
                    !gisKnownPointMode &&
                    (onTurnToPoint || (!compactToolbar && (showLineDrawTool || isSimulator))) && (
                      <div className="flex items-center gap-1 shrink-0">
                        {onTurnToPoint && (
                          <button
                            type="button"
                            onClick={() =>
                              setInteractionMode((m) => (m === 'turn_ts' ? 'pan' : 'turn_ts'))
                            }
                            className={`h-7 px-2 rounded-md border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap ${
                              interactionMode === 'turn_ts'
                                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 shadow-xs'
                                : 'bg-white border-amber-300 text-slate-700 hover:bg-amber-50'
                            }`}
                          >
                            <IconCadTsSlew className="w-3.5 h-3.5 shrink-0" />
                            <span>TS旋回</span>
                          </button>
                        )}

                        {!compactToolbar && showLineDrawTool && (
                          <button
                            type="button"
                            onClick={() => {
                              if (interactionMode === 'draw_line') {
                                setDraftLineIds([]);
                                setInteractionMode('pan');
                              } else {
                                setInteractionMode('draw_line');
                                setDraftLineIds([]);
                              }
                            }}
                            className={`h-7 px-2 rounded-md border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap ${
                              interactionMode === 'draw_line'
                                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                : 'bg-white border-amber-300 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <GitCommitHorizontal className="w-3.5 h-3.5 shrink-0" />
                            <span>結線</span>
                          </button>
                        )}

                        {!compactToolbar && isSimulator && (
                          <button
                            type="button"
                            onClick={() =>
                              setInteractionMode((m) => (m === 'move_prism' ? 'pan' : 'move_prism'))
                            }
                            className={`h-7 px-2 rounded-md border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap ${
                              interactionMode === 'move_prism'
                                ? 'bg-amber-600 border-amber-700 text-white'
                                : 'bg-white border-amber-300 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <LocateFixed className="w-3.5 h-3.5 shrink-0" />
                            <span>プリズム</span>
                          </button>
                        )}
                      </div>
                    )}

                  {/* View Navigation (Fit All / Station / Labels) */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={fitAll}
                      title="全体表示"
                      className="h-7 px-1.5 rounded-md border border-amber-300 bg-white hover:bg-[#FEF9C3] text-[11px] font-bold text-slate-800 flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <IconFitAllColor className="w-3.5 h-3.5 shrink-0" />
                      <span>全体</span>
                    </button>
                    {!planeTableOnly && !gisKnownPointMode && !hideStation && (
                      <button
                        type="button"
                        onClick={centerOnStation}
                        title="現在の器械点へズーム"
                        className="h-7 px-1.5 rounded-md border border-amber-300 bg-white hover:bg-[#FEF9C3] text-[11px] font-bold text-slate-800 flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <IconCenterStationColor className="w-3.5 h-3.5 shrink-0" />
                        <span>器械点</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleTogglePointLabels}
                      title={showPointLabels ? '点名を非表示にする' : '点名を表示する'}
                      aria-label="点名表示切替"
                      aria-pressed={showPointLabels}
                      className={`h-7 px-1.5 rounded-md border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        showPointLabels
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-white border-amber-300 text-slate-600 hover:bg-[#FEF9C3]'
                      }`}
                    >
                      {showPointLabels ? (
                        <Eye className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      )}
                      <span>点名</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleEdgeLengths}
                      title={showEdgeLengths ? '辺長表示をオフ' : '辺長を表示'}
                      aria-label="辺長表示切替"
                      aria-pressed={showEdgeLengths}
                      className={`h-7 px-1.5 rounded-md border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        showEdgeLengths
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-white border-amber-300 text-slate-600 hover:bg-[#FEF9C3]'
                      }`}
                    >
                      <Ruler className="w-3.5 h-3.5 shrink-0" />
                      <span>辺長</span>
                    </button>
                    {savedAreas.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={handleToggleSavedAreas}
                          title={showSavedAreas ? '面積表示をオフ' : '面積を表示'}
                          aria-label="面積表示切替"
                          aria-pressed={showSavedAreas}
                          className={`h-7 px-1.5 rounded-md border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 ${
                            showSavedAreas
                              ? 'bg-emerald-500 border-emerald-700 text-white'
                              : 'bg-white border-amber-300 text-slate-600 hover:bg-[#FEF9C3]'
                          }`}
                        >
                          <svg
                            viewBox="0 0 16 16"
                            className="w-3.5 h-3.5 shrink-0"
                            fill="currentColor"
                            fillOpacity="0.28"
                            stroke="currentColor"
                            strokeWidth="1.6"
                          >
                            <polygon points="8,2 14,6 12,13 4,13 2,6" />
                          </svg>
                          <span>面積</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowSavedAreasPanel((v) => !v)}
                          title="保存済み面積の一覧"
                          className={`h-7 px-1.5 rounded-md border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 ${
                            showSavedAreasPanel
                              ? 'bg-slate-900 border-slate-950 text-[#FEF08A]'
                              : 'bg-white border-emerald-300 text-emerald-800 hover:bg-emerald-50'
                          }`}
                        >
                          <span>{savedAreas.length}件</span>
                        </button>
                      </>
                    )}
                  </div>

                  {/* Background Map Selector */}
                  {onChangeBackgroundMap && (
                    <select
                      aria-label="背景地図の種類"
                      value={backgroundMap}
                      onChange={(e) => onChangeBackgroundMap(e.target.value as BackgroundMapType)}
                      className="h-7 px-1.5 rounded-md border border-slate-300 bg-white text-[11px] font-bold text-slate-800 max-w-[122px] shrink-0"
                    >
                      {BACKGROUND_MAP_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  )}

                  {/* Quick Jump to Point */}
                  {!hideTopToolbar && points.length > 0 && (
                    <select
                      aria-label="座標点へジャンプ"
                      value=""
                      onChange={(e) => {
                        const pt = points.find((p) => p.id === e.target.value);
                        if (pt) jumpToPoint(pt);
                      }}
                      className="h-7 max-w-[92px] px-1.5 rounded-md border border-slate-300 bg-white text-[11px] font-bold text-slate-700 shrink-0"
                    >
                      <option value="">座標へ…</option>
                      {points.slice(0, 100).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  )}

                  {onOpenPointVisibility && (!hideTopToolbar || planeTableOnly) && (
                    <button
                      type="button"
                      onClick={onOpenPointVisibility}
                      title="図面・一覧に表示する座標点（接頭辞指定など）を選択"
                      className={`h-7 px-1.5 rounded-md border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        hiddenPointCount > 0
                          ? 'bg-amber-100 border-[#CA8A04] text-[#92400E]'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {hiddenPointCount > 0 ? (
                        <EyeOff className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Eye className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        表示点 {points.length}
                        {typeof totalPointCount === 'number' && totalPointCount !== points.length
                          ? `/${totalPointCount}`
                          : ''}
                      </span>
                    </button>
                  )}

                  {onToggleHideDxfLines && dxfLineCount > 0 && (!hideTopToolbar || planeTableOnly) && (
                    <button
                      type="button"
                      onClick={onToggleHideDxfLines}
                      aria-label="DXF図面表示切替"
                      aria-pressed={!hideDxfLines}
                      title={hideDxfLines ? 'DXF図面の線を表示する' : 'DXF図面の線を非表示にする'}
                      className={`h-7 px-1.5 rounded-md border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        hideDxfLines
                          ? 'bg-amber-100 border-[#CA8A04] text-[#92400E]'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {hideDxfLines ? (
                        <EyeOff className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Eye className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>DXF</span>
                    </button>
                  )}

                  {showStakedStatus && stakedPointCount > 0 && (!hideTopToolbar || planeTableOnly) && (
                    <button
                      type="button"
                      onClick={() => setHighlightStakedOnly((v) => !v)}
                      aria-label="測設済みの点を強調表示"
                      aria-pressed={effectiveHighlightStakedOnly}
                      title={
                        effectiveHighlightStakedOnly
                          ? '全点の通常表示に戻す'
                          : '測設済みの点を平面図で強調表示する'
                      }
                      className={`h-7 px-1.5 rounded-md border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        effectiveHighlightStakedOnly
                          ? 'bg-emerald-600 border-emerald-700 text-white'
                          : 'bg-white border-emerald-400 text-emerald-700 hover:bg-emerald-50'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>済 {stakedPointCount}</span>
                    </button>
                  )}

                  {showLayerTools && (!hideTopToolbar || planeTableOnly) && (
                    <button
                      type="button"
                      onClick={() => setShowLayerPanel((v) => !v)}
                      className={`h-7 px-1.5 rounded-md border text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        showLayerPanel || mapOverlay?.visible || gisLayers.some((g) => g.visible)
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {gisKnownPointMode ? 'レイヤ表示' : 'レイヤ/図面'}
                        {gisLayers.length > 0
                          ? `(${gisLayers.filter((g) => g.visible).length}/${gisLayers.length})`
                          : ''}
                      </span>
                    </button>
                  )}

                  {showLayerTools && !gisKnownPointMode && onOpenCamera && (!hideTopToolbar || planeTableOnly) && (
                    <button
                      type="button"
                      onClick={onOpenCamera}
                      className="h-7 px-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <Camera className="w-3.5 h-3.5 shrink-0" />
                      <span>カメラ</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setMapControlsCollapsed(true);
                      setShowLayerPanel(false);
                    }}
                    aria-label="図面メニューを最小化"
                    title="図面メニューを最小化"
                    className="ml-auto h-7 px-2 rounded-md border border-amber-300 bg-white hover:bg-amber-50 text-slate-700 text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                    <span>最小化</span>
                  </button>
                </div>
              </div>
            ))}

            {/* LAYERS & GIS Overlay Drawer */}
            {showLayerTools && showLayerPanel && (
              <div className="absolute top-full left-0 right-0 z-40 px-3 py-2 bg-amber-50/98 border-b border-amber-200 text-xs space-y-2.5 max-h-[46vh] overflow-y-auto shadow-xl">
          <div className="flex items-center justify-between gap-2 pb-1 border-b border-amber-200">
            <span className="text-[11px] font-extrabold text-[#92400E] flex items-center gap-1">
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>レイヤ表示・背景キャッシュ・図面重ね合わせ</span>
            </span>
            <button
              type="button"
              onClick={() => setShowLayerPanel(false)}
              className="h-6 px-2 rounded-md bg-white border border-amber-300 text-slate-700 text-[10.5px] font-bold flex items-center gap-1 shrink-0"
            >
              <X className="w-3 h-3" />
              <span>閉じる</span>
            </button>
          </div>
          <input
            ref={overlayFileRef}
            type="file"
            accept="image/*"
            onChange={handleOverlayFile}
            className="hidden"
          />

          {/* DXF / CAD Drawing Visibility Section */}
          {(dxfLineCount > 0 || importBatches.some((b) => b.format === 'DXF' || b.format === 'DWG')) && (
            <div className="rounded-xl bg-white border border-indigo-200 p-2.5 space-y-2 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 font-extrabold text-indigo-900">
                  <Ruler className="w-3.5 h-3.5 shrink-0" />
                  <span>DXF/CAD図面 表示設定 ({dxfLineCount}本)</span>
                </div>
                {onToggleHideDxfLines && (
                  <button
                    type="button"
                    onClick={onToggleHideDxfLines}
                    className={`h-6 px-2 rounded border text-[10.5px] font-extrabold flex items-center gap-1 ${
                      hideDxfLines
                        ? 'bg-amber-100 border-[#CA8A04] text-[#92400E]'
                        : 'bg-slate-50 hover:bg-slate-100 border-slate-300 text-slate-700'
                    }`}
                  >
                    {hideDxfLines ? (
                      <EyeOff className="w-3 h-3 shrink-0" />
                    ) : (
                      <Eye className="w-3 h-3 shrink-0" />
                    )}
                    <span>{hideDxfLines ? 'DXFを再表示' : 'DXFを全非表示'}</span>
                  </button>
                )}
              </div>
              {onToggleImportBatchVisibility &&
                importBatches.some((b) => b.format === 'DXF' || b.format === 'DWG') && (
                  <div className="divide-y divide-slate-100 border-t border-slate-100 pt-1">
                    {importBatches
                      .filter((b) => b.format === 'DXF' || b.format === 'DWG')
                      .map((b) => {
                        const isBatchHidden = hiddenImportBatchIds.includes(b.id) || hideDxfLines;
                        return (
                          <div
                            key={b.id}
                            className="py-1 flex items-center justify-between gap-2 text-[11px]"
                          >
                            <span
                              className={`font-bold truncate ${
                                isBatchHidden ? 'text-slate-400 line-through' : 'text-slate-800'
                              }`}
                            >
                              {b.fileName}
                            </span>
                            <button
                              type="button"
                              disabled={hideDxfLines}
                              onClick={() => onToggleImportBatchVisibility(b.id)}
                              className={`h-6 px-2 rounded border text-[10.5px] font-bold flex items-center gap-1 shrink-0 disabled:opacity-50 ${
                                hiddenImportBatchIds.includes(b.id)
                                  ? 'bg-amber-50 border-amber-300 text-[#92400E]'
                                  : 'bg-white border-slate-300 text-slate-700'
                              }`}
                            >
                              {hiddenImportBatchIds.includes(b.id) ? (
                                <EyeOff className="w-3 h-3" />
                              ) : (
                                <Eye className="w-3 h-3" />
                              )}
                              <span>{hiddenImportBatchIds.includes(b.id) ? '非表示' : '表示'}</span>
                            </button>
                          </div>
                        );
                      })}
                  </div>
                )}
            </div>
          )}

          {/* GIS Layers Visibility Section (Import/Delete stays in Settings) */}
          <div className="rounded-xl bg-white border border-amber-300 p-2.5 space-y-2 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 font-extrabold text-[#92400E]">
                <Layers className="w-4 h-4 shrink-0" />
                <span>
                  GISレイヤ 表示設定
                  {gisLayers.length > 0
                    ? ` (表示 ${gisLayers.filter((g) => g.visible).length}/${gisLayers.length})`
                    : ''}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {gisLayers.length > 1 && onUpdateGisLayer && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        for (const gl of gisLayers) {
                          if (!gl.visible) onUpdateGisLayer(gl.id, {visible: true});
                        }
                      }}
                      className="h-6 px-2 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[10.5px] font-bold text-slate-700"
                    >
                      全表示
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        for (const gl of gisLayers) {
                          if (gl.visible) onUpdateGisLayer(gl.id, {visible: false});
                        }
                      }}
                      className="h-6 px-2 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[10.5px] font-bold text-slate-700"
                    >
                      全非表示
                    </button>
                  </>
                )}
                {onOpenSettingsGis && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowLayerPanel(false);
                      onOpenSettingsGis();
                    }}
                    className="h-6 px-2 rounded border border-[#CA8A04] bg-[#FEF9C3] hover:bg-[#FEF08A] text-[10.5px] font-extrabold text-[#92400E]"
                  >
                    設定で取込 →
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[10.5px]">
              <div className="flex items-center gap-1.5 font-bold text-slate-700">
                <span>表示範囲の上限:</span>
                <span className="font-mono text-[10px] text-slate-500">
                  (現在 約{formatGisSpanShort(currentViewSpanM)})
                </span>
              </div>
              {onChangeGisMaxDisplaySpanM ? (
                <select
                  aria-label="GISレイヤ表示範囲"
                  value={gisMaxDisplaySpanM}
                  onChange={(e) => onChangeGisMaxDisplaySpanM(Number(e.target.value))}
                  className="h-7 px-2 rounded border border-slate-300 bg-white font-bold text-slate-800 text-[10.5px]"
                >
                  {GIS_DISPLAY_SPAN_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="font-mono font-bold text-slate-800">
                  {gisMaxDisplaySpanM <= 0
                    ? '常時表示'
                    : `${formatGisSpanShort(gisMaxDisplaySpanM)}以下`}
                </span>
              )}
            </div>

            {gisLayers.length === 0 ? (
              <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50/50 px-2.5 py-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-600">
                  GISレイヤはありません（GISの取込は「設定・接続 → GISデータ」で行います）
                </span>
                {onOpenSettingsGis && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowLayerPanel(false);
                      onOpenSettingsGis();
                    }}
                    className="h-7 px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold shrink-0"
                  >
                    設定画面を開く →
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                {hasVisibleGisLayers && isGisSuppressedByZoom && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[10.5px] font-bold text-[#92400E]">
                    表示範囲上限（{formatGisSpanShort(gisMaxDisplaySpanM)}）を超えているため非表示です（現在 約{formatGisSpanShort(currentViewSpanM)} · 拡大すると表示）
                  </div>
                )}
                {gisLayers.map((gl) => (
                  <div
                    key={gl.id}
                    className={`rounded-lg border px-2.5 py-2 space-y-1.5 ${
                      gl.visible
                        ? 'border-slate-200 bg-slate-50'
                        : 'border-slate-200 bg-slate-100/70 opacity-75'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span
                          className="w-3 h-3 rounded-full shrink-0 border border-white shadow-2xs"
                          style={{backgroundColor: gl.color}}
                        />
                        <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 text-[10px] font-mono font-bold uppercase shrink-0">
                          {gl.kind === 'pmtiles'
                            ? `PMTiles(${gl.pmtilesMeta?.tileType === 'mvt' ? 'MVT' : 'IMG'})`
                            : gl.kind}
                        </span>
                        {editingGisLayerId === gl.id && onUpdateGisLayer ? (
                          <form
                            className="flex items-center gap-1 flex-1 min-w-0"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const nextName = editingGisLayerName.trim();
                              if (nextName) {
                                onUpdateGisLayer(gl.id, {name: nextName});
                              }
                              setEditingGisLayerId(null);
                            }}
                          >
                            <input
                              type="text"
                              value={editingGisLayerName}
                              onChange={(e) => setEditingGisLayerName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  setEditingGisLayerId(null);
                                }
                              }}
                              autoFocus
                              aria-label="GISレイヤ名"
                              className="h-6 px-1.5 rounded border border-amber-400 bg-white text-[11px] font-bold text-slate-900 min-w-[90px] flex-1"
                            />
                            <button
                              type="submit"
                              aria-label="レイヤ名を保存"
                              className="h-6 w-6 rounded bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center shrink-0"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingGisLayerId(null)}
                              aria-label="キャンセル"
                              className="h-6 w-6 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 flex items-center justify-center shrink-0"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </form>
                        ) : (
                          <>
                            <span className="font-extrabold text-slate-900 truncate">{gl.name}</span>
                            {onUpdateGisLayer && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingGisLayerId(gl.id);
                                  setEditingGisLayerName(gl.name);
                                }}
                                aria-label={`${gl.name}のレイヤ名を変更`}
                                title="レイヤ名を変更"
                                className="h-6 w-6 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900 flex items-center justify-center shrink-0"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                            )}
                          </>
                        )}
                        {gl.features.length > 0 && editingGisLayerId !== gl.id && (
                          <span className="text-[10px] text-slate-500 font-mono shrink-0">
                            ({gl.features.length}地物)
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateGisLayer?.(gl.id, {visible: !gl.visible})
                          }
                          className={`h-7 px-2.5 rounded border text-[10.5px] font-bold flex items-center gap-1 ${
                            gl.visible
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                              : 'bg-white border-slate-300 text-slate-500'
                          }`}
                        >
                          {gl.visible ? (
                            <Eye className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                          )}
                          <span>{gl.visible ? '表示中' : '非表示'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => fitGisLayer(gl)}
                          className="h-7 px-2 rounded border border-slate-300 bg-white hover:bg-slate-50 text-[10.5px] font-bold text-slate-700"
                        >
                          全体
                        </button>
                      </div>
                    </div>
                    {gl.visible && onUpdateGisLayer && (
                      <div className="flex items-center gap-2 text-[10px] text-slate-600">
                        <span className="shrink-0 font-bold">
                          透過度 {Math.round(gl.opacity * 100)}%
                        </span>
                        <input
                          type="range"
                          min={0.15}
                          max={1}
                          step={0.05}
                          value={gl.opacity}
                          onChange={(e) =>
                            onUpdateGisLayer(gl.id, {
                              opacity: parseFloat(e.target.value),
                            })
                          }
                          className="flex-1"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Offline Background Map Cache Section */}
          <div className="rounded-xl bg-white border border-amber-300 p-2.5 space-y-2 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-extrabold text-[#92400E]">
                <Download className="w-4 h-4 shrink-0" />
                <span>オフライン背景地図キャッシュ</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                    isOnline
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-amber-200 text-amber-900'
                  }`}
                >
                  {isOnline ? 'オンライン' : 'オフライン'}
                </span>
              </div>
              <span className="font-mono text-[10.5px] font-bold text-slate-600">
                保存済 {offlineStats.count}枚 ({formatBytesCompact(offlineStats.totalBytes)})
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <label className="flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={offlineAutoCache}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setOfflineAutoCache(next);
                    setAutoCacheEnabled(next);
                  }}
                  className="w-3.5 h-3.5 accent-[#CA8A04]"
                />
                <span>閲覧中タイルを自動保存</span>
              </label>

              <div className="flex items-center gap-1">
                {([250, 500, 1000] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    disabled={offlineDownloading}
                    onClick={() => setOfflineRadiusM(r)}
                    className={`px-2 py-0.5 rounded border text-[10.5px] font-bold ${
                      offlineRadiusM === r
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-300 text-slate-700'
                    }`}
                  >
                    {r >= 1000 ? '1km' : `${r}m`}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {backgroundMap === 'grid' ? (
                <div className="text-[11px] text-slate-500 font-bold">
                  ※ 現在「グリッド白紙」が選択されています。保存する背景地図（地理院/OSM）を選択してください。
                </div>
              ) : !offlineDownloading ? (
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={async () => {
                    const geo = planeRectToLatLon(center.cy, center.cx, zone);
                    const maxZ = MAX_TILE_ZOOM_BY_TYPE[backgroundMap] ?? 18;
                    const minZ = Math.max(10, maxZ - 4);
                    const est = estimatePrefetchTiles({
                      mapType: backgroundMap,
                      centerLat: geo.lat,
                      centerLon: geo.lon,
                      radiusMeters: offlineRadiusM,
                      minZoom: minZ,
                      maxZoom: maxZ,
                    });
                    if (est.length === 0) return;
                    const ctrl = new AbortController();
                    offlineAbortRef.current = ctrl;
                    setOfflineDownloading(true);
                    setOfflineNotice(null);
                    setOfflineProgress({
                      done: 0,
                      total: est.length,
                      downloaded: 0,
                      skipped: 0,
                      failed: 0,
                    });
                    const res = await prefetchTileArea({
                      mapType: backgroundMap,
                      centerLat: geo.lat,
                      centerLon: geo.lon,
                      radiusMeters: offlineRadiusM,
                      minZoom: minZ,
                      maxZoom: maxZ,
                      signal: ctrl.signal,
                      onProgress: (p) => setOfflineProgress(p),
                    });
                    setOfflineDownloading(false);
                    offlineAbortRef.current = null;
                    setTileCacheTick((t) => t + 1);
                    const stats = await getOfflineTileCacheStats();
                    setOfflineStats(stats);
                    setOfflineNotice(
                      ctrl.signal.aborted
                        ? `中断しました (新規保存 ${res.downloaded}枚)`
                        : `「${mapOption.label}」周辺(${offlineRadiusM >= 1000 ? '1km' : `${offlineRadiusM}m`})を保存: 新規 ${res.downloaded}枚 / 既存 ${res.skipped}枚`
                    );
                  }}
                  className="flex-1 min-h-[34px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-45 border border-[#CA8A04] text-slate-950 font-extrabold flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    この周辺({offlineRadiusM >= 1000 ? '1km' : `${offlineRadiusM}m`})をオフライン保存
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => offlineAbortRef.current?.abort()}
                  className="flex-1 min-h-[34px] px-2.5 rounded-lg bg-red-600 text-white font-bold flex items-center justify-center gap-1"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>
                    保存中断 ({offlineProgress?.done ?? 0}/{offlineProgress?.total ?? 0})
                  </span>
                </button>
              )}

              {offlineStats.count > 0 && !offlineDownloading && (
                <button
                  type="button"
                  onClick={async () => {
                    await clearOfflineTileCache();
                    const stats = await getOfflineTileCacheStats();
                    setOfflineStats(stats);
                    setTileCacheTick((t) => t + 1);
                    setOfflineNotice('オフライン地図キャッシュを削除しました');
                  }}
                  className="min-h-[34px] px-2.5 rounded-lg bg-white hover:bg-red-50 border border-slate-300 text-red-600 font-bold"
                >
                  消去
                </button>
              )}
            </div>

            {offlineDownloading && offlineProgress && offlineProgress.total > 0 && (
              <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-[#CA8A04] transition-all"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((offlineProgress.done / offlineProgress.total) * 100)
                    )}%`,
                  }}
                />
              </div>
            )}

            {offlineNotice && (
              <div className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-[10.5px] font-bold text-emerald-800">
                {offlineNotice}
              </div>
            )}
          </div>



          {/* Raster Image Blueprint Overlay Section */}
          {onUpdateMapOverlay && (
          <div className="space-y-2 pt-1 border-t border-amber-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-[#92400E]">
              図面・航空写真画像重ね合わせ ({mapOverlay ? mapOverlay.fileName : '未設定'})
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => overlayFileRef.current?.click()}
                className="min-h-[34px] px-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold flex items-center gap-1"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>画像読込</span>
              </button>
              {mapOverlay && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateMapOverlay({...mapOverlay, visible: !mapOverlay.visible})
                    }
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-bold flex items-center gap-1 whitespace-nowrap"
                  >
                    {mapOverlay.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    <span>{mapOverlay.visible ? '表示中' : '非表示'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAlignPxClicks([]);
                      setAlignActive((v) => !v);
                    }}
                    disabled={points.length < 2}
                    className={`min-h-[34px] px-2.5 rounded-lg border font-bold flex items-center gap-1 whitespace-nowrap ${
                      alignActive
                        ? 'bg-amber-600 border-amber-700 text-white'
                        : 'bg-white border-amber-300 text-amber-800 disabled:opacity-40'
                    }`}
                  >
                    <Ruler className="w-3.5 h-3.5" />
                    <span>{alignActive ? '2点合わせ中' : '2点合わせ'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAlignActive(false);
                      onUpdateMapOverlay(null);
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg border border-red-300 bg-white text-red-700 font-bold flex items-center gap-1 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>解除</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {mapOverlay && (
            <div className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600">
                    透過度 ({Math.round(mapOverlay.opacity * 100)}%)
                  </label>
                  <input
                    type="range"
                    min={0.1}
                    max={0.95}
                    step={0.05}
                    value={mapOverlay.opacity}
                    onChange={(e) =>
                      onUpdateMapOverlay({...mapOverlay, opacity: parseFloat(e.target.value)})
                    }
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600">
                    縮尺 ({mapOverlay.metersPerPixel.toFixed(3)} m/px)
                  </label>
                  <input
                    type="range"
                    min={0.01}
                    max={0.5}
                    step={0.005}
                    value={mapOverlay.metersPerPixel}
                    onChange={(e) =>
                      onUpdateMapOverlay({
                        ...mapOverlay,
                        metersPerPixel: parseFloat(e.target.value),
                      })
                    }
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600">
                    回転 ({Math.round((mapOverlay.rotationRad * 180) / Math.PI)}°)
                  </label>
                  <input
                    type="range"
                    min={-Math.PI}
                    max={Math.PI}
                    step={0.01}
                    value={mapOverlay.rotationRad}
                    onChange={(e) =>
                      onUpdateMapOverlay({
                        ...mapOverlay,
                        rotationRad: parseFloat(e.target.value),
                      })
                    }
                    className="w-full"
                  />
                </div>
              </div>

              {/* XY Nudge controls */}
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="font-bold text-slate-600">位置微調整:</span>
                {(
                  [
                    {label: '↑北+1m', dx: 1, dy: 0},
                    {label: '↓南-1m', dx: -1, dy: 0},
                    {label: '←西-1m', dx: 0, dy: -1},
                    {label: '→東+1m', dx: 0, dy: 1},
                    {label: '北+0.2', dx: 0.2, dy: 0},
                    {label: '東+0.2', dx: 0, dy: 0.2},
                  ] as const
                ).map((n) => (
                  <button
                    key={n.label}
                    type="button"
                    onClick={() =>
                      onUpdateMapOverlay({
                        ...mapOverlay,
                        centerX: mapOverlay.centerX + n.dx,
                        centerY: mapOverlay.centerY + n.dy,
                      })
                    }
                    className="px-1.5 py-0.5 rounded bg-white border border-slate-300 font-bold text-slate-700 hover:bg-amber-50"
                  >
                    {n.label}
                  </button>
                ))}
              </div>

              {/* 2-point Alignment Guide */}
              {alignActive && (
                <div className="p-2 rounded bg-amber-50 border border-amber-300 space-y-1.5">
                  <div className="font-bold text-amber-900">
                    図面2点合わせ ({alignPxClicks.length}/2点クリック済み — 地図上の図面位置を順にクリック)
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="flex items-center gap-1">
                      <span className="font-bold text-slate-600 shrink-0">1点目:</span>
                      <select
                        value={alignPt1Id}
                        onChange={(e) => setAlignPt1Id(e.target.value)}
                        className="w-full h-7 px-1 rounded border border-slate-300 bg-white font-bold"
                      >
                        {points.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-center gap-1">
                      <span className="font-bold text-slate-600 shrink-0">2点目:</span>
                      <select
                        value={alignPt2Id}
                        onChange={(e) => setAlignPt2Id(e.target.value)}
                        className="w-full h-7 px-1 rounded border border-slate-300 bg-white font-bold"
                      >
                        {points.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}
          </div>
          )}

          {/* Existing CAD Lines Management */}
          {lines.length > 0 && onDeleteLine && (
            <div className="pt-1.5 border-t border-slate-300 flex flex-wrap items-center gap-1">
              <span className="text-[10px] font-bold text-slate-600 mr-1">結線 ({lines.length}):</span>
              {lines.map((ln) => (
                <span
                  key={ln.id}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-semibold"
                >
                  <span>{ln.name}</span>
                  <button
                    type="button"
                    onClick={() => onDeleteLine(ln.id)}
                    aria-label={`${ln.name}を削除`}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
              </div>
            )}
          </div>

          {/* Sub-header floating strips row (always sits cleanly below the header whether expanded or minimized) */}
          <div className="relative z-20 px-2 pt-1.5 flex flex-col gap-1.5 pointer-events-none">
            {/* FIELD-POCKET Floating Left [≡] Expandable 3x3 CAD Tool Grid Menu */}
            {!gisKnownPointMode && cadPalette && !hideFloatingCadButton && (
              <div className="absolute left-2 top-1.5 z-30 flex flex-col items-start gap-1.5 pointer-events-auto">
                <button
                  type="button"
                  onClick={() => setCadDrawerOpen((v) => !v)}
                  aria-label="CADツールメニュー"
                  className="w-11 h-11 rounded-2xl bg-white/95 border-2 border-[#EAB308] text-slate-900 shadow-lg flex items-center justify-center hover:bg-[#FEF9C3]"
                >
                  {cadDrawerOpen ? <X className="w-5 h-5" /> : <IconViewMenu className="w-6 h-6" />}
                </button>

                {cadDrawerOpen && (
                  <div className="bg-white/95 text-slate-900 border-2 border-[#EAB308] rounded-2xl p-2 shadow-2xl grid grid-cols-3 gap-1.5 w-[248px]">
                    {/* Row 1: 線 | 点 | 矩形 */}
                    <button
                      type="button"
                      onClick={() => {
                        if (onSelectCadObsMode) {
                          onSelectCadObsMode('line');
                        } else {
                          setInteractionMode('draw_line');
                          setDraftLineIds([]);
                        }
                        setCadDrawerOpen(false);
                      }}
                      className={`min-h-[58px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors ${
                        cadObsMode === 'line' || interactionMode === 'draw_line'
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold shadow-xs'
                          : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                      }`}
                    >
                      <IconCadLine className="w-6 h-6" />
                      <span>線</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (onSelectCadObsMode) {
                          onSelectCadObsMode('point');
                        } else if (onAddPointFromMap) {
                          setInteractionMode('add_point');
                        }
                        setCadDrawerOpen(false);
                      }}
                      className={`min-h-[58px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors ${
                        cadObsMode === 'point' || interactionMode === 'add_point'
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold shadow-xs'
                          : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                      }`}
                    >
                      <IconCadPoint className="w-6 h-6" />
                      <span>点</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (onSelectCadObsMode) {
                          onSelectCadObsMode('rect');
                        } else if (onAddCadPolyline) {
                          setRectDraftPts([]);
                          setInteractionMode('draw_rect');
                        }
                        setCadDrawerOpen(false);
                      }}
                      className={`min-h-[58px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors ${
                        cadObsMode === 'rect' || interactionMode === 'draw_rect'
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold shadow-xs'
                          : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                      }`}
                    >
                      <IconCadRect className="w-6 h-6" />
                      <span>矩形</span>
                    </button>

                    {/* Row 2: 平行 | 削除 | メモ */}
                    <button
                      type="button"
                      onClick={() => {
                        if (onSelectCadObsMode) {
                          onSelectCadObsMode('parallel');
                        } else if (onAddCadPolyline) {
                          setPendingParallelLineId(null);
                          setInteractionMode('parallel_line');
                        }
                        setCadDrawerOpen(false);
                      }}
                      className={`min-h-[58px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors ${
                        cadObsMode === 'parallel' || interactionMode === 'parallel_line'
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold shadow-xs'
                          : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                      }`}
                    >
                      <IconCadParallel className="w-6 h-6" />
                      <span>平行</span>
                    </button>

                    <button
                      type="button"
                      disabled={!onDeleteLine && !onDeleteMemo && !onUnlinkPointPhotos && !onDeleteStructure}
                      onClick={() => {
                        setInteractionMode('delete_item');
                        setCadDrawerOpen(false);
                      }}
                      className={`min-h-[58px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
                        interactionMode === 'delete_item'
                          ? 'bg-red-600 border-red-600 text-white shadow-xs'
                          : 'bg-slate-50 border-slate-200 hover:bg-red-50 text-slate-800'
                      }`}
                    >
                      <IconCadDelete className="w-6 h-6" />
                      <span>削除</span>
                    </button>

                    <button
                      type="button"
                      disabled={!onAddMemo}
                      onClick={() => {
                        if (interactionMode === 'add_memo') {
                          setDraftMemoStroke([]);
                          setInteractionMode('pan');
                        } else {
                          if (cadObsMode && onClearCadObsMode) {
                            onClearCadObsMode();
                          }
                          setInteractionMode('add_memo');
                        }
                        setCadDrawerOpen(false);
                      }}
                      className={`min-h-[58px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
                        interactionMode === 'add_memo'
                          ? 'bg-amber-600 border-amber-600 text-white shadow-xs'
                          : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                      }`}
                    >
                      <IconCadMemo className="w-6 h-6" />
                      <span>メモ</span>
                    </button>

                    {/* Row 3: リンク | TS旋回 | 構造物(側溝・桝) */}
                    <button
                      type="button"
                      disabled={!onOpenCameraForPoint && !onOpenCamera}
                      onClick={() => {
                        setCadDrawerOpen(false);
                        if (onOpenCameraForPoint) {
                          setInteractionMode('link_photo');
                        } else {
                          onOpenCamera?.();
                        }
                      }}
                      className={`min-h-[58px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
                        interactionMode === 'link_photo'
                          ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                          : 'bg-slate-50 border-slate-200 hover:bg-emerald-50 text-slate-800'
                      }`}
                    >
                      <IconCadPhotoLink className="w-6 h-6" />
                      <span>リンク</span>
                    </button>

                    {!planeTableOnly && onTurnToPoint && (
                      <button
                        type="button"
                        onClick={() => {
                          setInteractionMode('turn_ts');
                          setCadDrawerOpen(false);
                        }}
                        className={`min-h-[58px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors ${
                          interactionMode === 'turn_ts'
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold shadow-xs'
                            : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                        }`}
                      >
                        <IconCadTsSlew className="w-6 h-6" />
                        <span>TS旋回</span>
                      </button>
                    )}

                    {onPlaceStructure && (
                      <button
                        type="button"
                        onClick={() => {
                          if (cadObsMode && onClearCadObsMode) {
                            onClearCadObsMode();
                          }
                          setInteractionMode('place_structure');
                          setCadDrawerOpen(false);
                        }}
                        className={`min-h-[58px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors ${
                          interactionMode === 'place_structure'
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold shadow-xs'
                            : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                        }`}
                      >
                        <IconCadStructure className="w-6 h-6" />
                        <span>構造物</span>
                      </button>
                    )}

                    {!planeTableOnly && onMoveStation && (() => {
                      const isReady = station.isOriented && station.setupConfirmed !== false;
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            setCadDrawerOpen(false);
                            onMoveStation();
                          }}
                          className="col-span-3 min-h-[42px] px-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-amber-50 text-slate-800 text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors"
                        >
                          {isReady ? (
                            <IconMoveStationIllust className="w-5 h-5 shrink-0" />
                          ) : (
                            <IconStationSetupIllust className="w-5 h-5 shrink-0" />
                          )}
                          <span>{isReady ? '器械点移動' : '器械設置'}</span>
                        </button>
                      );
                    })()}

                    {(onChangeBackgroundMap || onTogglePointLabels) && (
                      <div className="col-span-3 pt-1.5 mt-0.5 border-t border-slate-200 space-y-1.5">
                        {onChangeBackgroundMap && (
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[10.5px] font-bold text-slate-500 shrink-0">
                              背景地図
                            </span>
                            <select
                              aria-label="背景地図を選択"
                              value={backgroundMap}
                              onChange={(e) =>
                                onChangeBackgroundMap(e.target.value as BackgroundMapType)
                              }
                              className="flex-1 min-w-0 h-7 px-1.5 rounded-md border border-slate-300 bg-slate-50 text-[11px] font-bold text-slate-800"
                            >
                              {BACKGROUND_MAP_OPTIONS.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        {onTogglePointLabels && (
                          <button
                            type="button"
                            onClick={onTogglePointLabels}
                            className="w-full h-7 px-2 rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-slate-800 flex items-center justify-between"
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
                        )}
                        {showPointLabels && (
                          <div className="grid grid-cols-2 gap-1">
                            <button
                              type="button"
                              onClick={() => setAvoidLabelOverlap((v) => !v)}
                              className={`h-7 px-2 rounded-md border text-[10.5px] font-bold flex items-center justify-center ${
                                avoidLabelOverlap
                                  ? 'bg-[#FEF9C3] border-[#EAB308] text-[#92400E]'
                                  : 'bg-slate-50 border-slate-300 text-slate-600'
                              }`}
                            >
                              {avoidLabelOverlap ? '重なり回避: ON' : '重なり回避: OFF'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setCompactLabelSize((v) => !v)}
                              className={`h-7 px-2 rounded-md border text-[10.5px] font-bold flex items-center justify-center ${
                                compactLabelSize
                                  ? 'bg-[#FEF9C3] border-[#EAB308] text-[#92400E]'
                                  : 'bg-slate-50 border-slate-300 text-slate-700'
                              }`}
                            >
                              {compactLabelSize ? '文字サイズ: 小' : '文字サイズ: 標準'}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {!isOnline && backgroundMap !== 'grid' && (
              <div className="self-end px-2 py-0.5 rounded-lg bg-amber-100/95 border border-amber-400 text-amber-950 text-[10.5px] font-extrabold flex items-center gap-1 shadow-sm pointer-events-none">
                <WifiOff className="w-3 h-3 text-amber-700 shrink-0" />
                <span>オフライン (保存済地図を表示)</span>
              </div>
            )}

            <div
              className={`relative z-10 flex flex-col gap-1.5 ${
                !gisKnownPointMode && cadPalette && !hideFloatingCadButton ? 'pl-13 pr-2' : ''
              }`}
            >
              {pickModeLabel && (
                <div className="self-start max-w-full px-3 py-1.5 rounded-xl bg-slate-900/90 text-[#FEF08A] border border-[#EAB308] shadow-lg text-[11px] font-extrabold pointer-events-none truncate">
                  {pickModeLabel}
                </div>
              )}

              {/* Floating Draw Line Toolbar */}
              {interactionMode === 'draw_line' && (
                <div className="pointer-events-auto px-2.5 py-1.5 rounded-xl bg-amber-50/95 border border-amber-300 shadow-lg flex flex-wrap items-center justify-between gap-1.5 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      value={draftLineStyle}
                      onChange={(e) => setDraftLineStyle(e.target.value as LineStyleType)}
                      className="h-8 px-2 rounded border border-amber-300 bg-white text-xs font-semibold"
                    >
                      <option value="boundary">境界線 (実線)</option>
                      <option value="road">道路線 (実線)</option>
                      <option value="center">中心線 (一点鎖線)</option>
                      <option value="structure">構造物 (実線)</option>
                    </select>
                    {renderLineColorPicker(effectiveLineColor, setEffectiveLineColor, true, draftLineStyle)}
                    <span className="text-amber-900 font-medium">点を順にタップ ({draftLineIds.length}点)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {draftLineIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setDraftLineIds((prev) => prev.slice(0, -1))}
                        className="min-h-[30px] px-2 rounded border border-slate-300 bg-white text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Undo2 className="w-3 h-3" />
                        <span>1点戻す</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setDraftLineIds([]);
                        setInteractionMode('pan');
                      }}
                      className="min-h-[30px] px-2.5 rounded border border-slate-300 bg-white text-[11px] font-semibold"
                    >
                      取消
                    </button>
                    {draftLineIds.length >= 3 && (
                      <button
                        type="button"
                        onClick={() => commitDraftLine(true)}
                        className="min-h-[30px] px-2.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>閉合確定</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={draftLineIds.length < 2}
                      onClick={() => commitDraftLine(false)}
                      className="min-h-[30px] px-2.5 rounded bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] disabled:opacity-40 text-slate-950 text-[11px] font-extrabold flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>確定</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Floating Draw Rectangle Toolbar */}
              {interactionMode === 'draw_rect' && (
                <div className="pointer-events-auto px-2.5 py-1.5 rounded-xl bg-amber-50/95 border border-amber-300 shadow-lg flex flex-wrap items-center justify-between gap-1.5 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      value={draftLineStyle}
                      onChange={(e) => setDraftLineStyle(e.target.value as LineStyleType)}
                      className="h-8 px-2 rounded border border-amber-300 bg-white text-xs font-semibold"
                    >
                      <option value="structure">構造物 (実線)</option>
                      <option value="boundary">境界線 (実線)</option>
                      <option value="road">道路線 (実線)</option>
                      <option value="center">中心線 (一点鎖線)</option>
                    </select>
                    {renderLineColorPicker(effectiveLineColor, setEffectiveLineColor, true, draftLineStyle)}
                    <div className="inline-flex rounded-lg border border-amber-300 bg-white p-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setRectMethod('2pt');
                          setRectDraftPts([]);
                        }}
                        className={`px-2 py-1 rounded-md text-[11px] font-extrabold ${
                          rectMethod === '2pt'
                            ? 'bg-[#FACC15] text-slate-950'
                            : 'text-slate-600 hover:bg-amber-50'
                        }`}
                      >
                        2点矩形
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRectMethod('3pt');
                          setRectDraftPts([]);
                        }}
                        className={`px-2 py-1 rounded-md text-[11px] font-extrabold ${
                          rectMethod === '3pt'
                            ? 'bg-[#FACC15] text-slate-950'
                            : 'text-slate-600 hover:bg-amber-50'
                        }`}
                      >
                        3点矩形
                      </button>
                    </div>
                    <span className="text-amber-950 font-bold text-[11px]">
                      {rectMethod === '2pt'
                        ? rectDraftPts.length === 0
                          ? '1/2点目: 角をタップ'
                          : '2/2点目: 対角をタップ'
                        : rectDraftPts.length === 0
                        ? '1/3点目: 始点(角)をタップ'
                        : rectDraftPts.length === 1
                        ? '2/3点目: 基準辺の終点をタップ'
                        : '3/3点目: 幅方向をタップ'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {rectDraftPts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setRectDraftPts((prev) => prev.slice(0, -1))}
                        className="min-h-[30px] px-2 rounded border border-slate-300 bg-white text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Undo2 className="w-3 h-3" />
                        <span>1点戻す</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setRectDraftPts([]);
                        setInteractionMode('pan');
                      }}
                      className="min-h-[30px] px-2.5 rounded border border-slate-300 bg-white text-[11px] font-semibold"
                    >
                      取消
                    </button>
                  </div>
                </div>
              )}

              {/* Active Structure Placement Chip */}
              {interactionMode === 'place_structure' && (
                <div className="flex flex-wrap items-center gap-1.5 pointer-events-none">
                  <select
                    aria-label="構造物種別"
                    value={structureKindDraft}
                    onChange={(e) => setStructureKindDraft(e.target.value as CadStructureKind)}
                    className="pointer-events-auto h-10 px-2.5 rounded-xl bg-white/95 text-slate-900 border border-slate-300 shadow-lg text-xs font-extrabold"
                  >
                    <option value="gutter_u">U型側溝</option>
                    <option value="gutter_l">L型側溝</option>
                    <option value="catch_basin">溜桝</option>
                    <option value="manhole">人孔・桝</option>
                    <option value="cb">CB (ブロック)</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setInteractionMode('pan')}
                    className="pointer-events-auto h-10 px-3 rounded-xl bg-white/95 hover:bg-slate-100 text-slate-800 border border-slate-300 shadow-lg flex items-center gap-1.5 text-xs font-bold whitespace-nowrap"
                  >
                    <span>点/図面をタップ設置</span>
                    <span className="w-5 h-5 rounded-md bg-slate-200 text-slate-700 flex items-center justify-center">
                      <X className="w-3.5 h-3.5" />
                    </span>
                  </button>
                </div>
              )}

              {/* Active Handwritten Memo Chip */}
              {interactionMode === 'add_memo' && (
                <div className="flex flex-wrap items-center gap-1.5 pointer-events-none">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      isDrawingMemoRef.current = false;
                      setDraftMemoStroke([]);
                      setInteractionMode('pan');
                    }}
                    aria-label="メモを閉じる"
                    className="pointer-events-auto h-10 px-3 rounded-xl bg-white/95 hover:bg-slate-100 text-slate-900 border border-slate-300 shadow-lg flex items-center gap-1.5 text-xs font-extrabold whitespace-nowrap"
                  >
                    <span>メモ</span>
                    <span className="w-5 h-5 rounded-md bg-slate-200 text-slate-700 flex items-center justify-center">
                      <X className="w-3.5 h-3.5" />
                    </span>
                  </button>
                  {onDeleteMemo && memos.some((m) => m.strokes && m.strokes.length > 0) && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const handwritten = memos.filter((m) => m.strokes && m.strokes.length > 0);
                        const lastMemo = handwritten[handwritten.length - 1];
                        if (lastMemo) onDeleteMemo(lastMemo.id);
                      }}
                      className="pointer-events-auto h-10 px-3 rounded-xl bg-white/95 hover:bg-amber-50 text-amber-800 border border-amber-300 shadow-lg flex items-center gap-1 text-xs font-bold whitespace-nowrap"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>1画戻す</span>
                    </button>
                  )}
                  <span className="hidden sm:inline-flex items-center h-9 px-2.5 rounded-lg bg-slate-900/75 text-white text-[10.5px] font-bold">
                    画面をなぞって手書き (×で終了)
                  </span>
                </div>
              )}

              {/* Active CAD Electronic Plane Table Chips */}
              {cadObsMode && interactionMode === 'pan' && (
                <div className="flex flex-wrap items-center gap-1.5 pointer-events-none">
                  <div className="pointer-events-auto h-10 px-3 rounded-xl bg-white/95 text-slate-900 border border-slate-300 shadow-lg flex items-center gap-1.5 text-xs font-extrabold whitespace-nowrap max-w-[165px]">
                    <span className="truncate">{cadObsModeLabel ?? cadObsMode}</span>
                    {onClearCadObsMode && (
                      <button
                        type="button"
                        onClick={onClearCadObsMode}
                        aria-label="モード解除"
                        className="w-5 h-5 rounded-md bg-slate-200 hover:bg-slate-300 text-slate-700 flex items-center justify-center shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {cadObsMode === 'line' && onChangeCadLineStyle && (
                    <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 bg-white/95 px-2 py-1 rounded-xl border border-slate-300 shadow-lg">
                      <select
                        aria-label="線種"
                        value={cadLineStyle}
                        onChange={(e) => onChangeCadLineStyle(e.target.value as LineStyleType)}
                        className="h-8 px-2 rounded-lg bg-slate-50 text-slate-800 border border-slate-300 text-xs font-bold"
                      >
                        <option value="boundary">境界(実)</option>
                        <option value="road">道路(実)</option>
                        <option value="center">中心(破)</option>
                        <option value="structure">構造(実)</option>
                      </select>
                      {onChangeCadLineColor &&
                        renderLineColorPicker(cadLineColorProp ?? null, onChangeCadLineColor, true, cadLineStyle)}
                    </div>
                  )}
                  {cadObsMode === 'line' && onUndoCadLineVertex && cadActivePointIds.length > 0 && (
                    <button
                      type="button"
                      onClick={onUndoCadLineVertex}
                      className="pointer-events-auto h-10 px-3 rounded-xl bg-white/95 hover:bg-slate-100 text-slate-800 border border-slate-300 shadow-lg text-xs font-bold flex items-center gap-1 whitespace-nowrap"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>戻す</span>
                    </button>
                  )}
                  {cadObsMode === 'line' && onCloseCadLinePolygon && cadActivePointIds.length >= 3 && (
                    <button
                      type="button"
                      onClick={onCloseCadLinePolygon}
                      className="pointer-events-auto h-10 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-400 shadow-lg text-xs font-bold whitespace-nowrap"
                    >
                      閉合
                    </button>
                  )}
                  {(cadObsMode === 'line' || cadObsMode === 'parallel') && onClearCadObsMode && (
                    <button
                      type="button"
                      onClick={onClearCadObsMode}
                      className="pointer-events-auto h-10 px-3.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-slate-950 border border-[#CA8A04] shadow-lg text-xs font-extrabold whitespace-nowrap shrink-0"
                    >
                      OK
                    </button>
                  )}
                </div>
              )}

              {/* Active CAD / TS Slew Mode Hint Pill */}
              {interactionMode !== 'pan' &&
                interactionMode !== 'draw_line' &&
                interactionMode !== 'draw_rect' &&
                interactionMode !== 'add_memo' &&
                interactionMode !== 'place_structure' && (
                  <div className="flex justify-start sm:justify-center pointer-events-none">
                    <div className="pointer-events-auto h-10 px-3 rounded-xl bg-white/95 text-slate-900 border border-slate-300 shadow-lg flex items-center gap-2 text-xs font-bold whitespace-nowrap max-w-full">
                      <span className="truncate">
                        {interactionMode === 'turn_ts'
                          ? '点をタップしてTS旋回'
                          : interactionMode === 'move_prism'
                          ? 'タップでDEMOプリズム移動'
                          : interactionMode === 'add_point'
                          ? '図面をタップして点作成'
                          : interactionMode === 'add_known_point'
                          ? 'GISから座標登録: 地図・GISをタップ'
                          : interactionMode === 'parallel_line'
                          ? '基準となる結線をタップ'
                          : interactionMode === 'delete_item'
                          ? '削除する線・メモ・構造物・リンクをタップ'
                          : 'リンク: 撮影する点をタップ'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setRectDraftPts([]);
                          setPendingParallelLineId(null);
                          setInteractionMode('pan');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-200 text-slate-800 text-[11px] hover:bg-slate-300 shrink-0"
                      >
                        終了
                      </button>
                    </div>
                  </div>
                )}

              {/* TS Slew Feedback Toast */}
              {slewFeedback && (
                <div className="self-center px-3 py-1 rounded-full bg-[#FEF08A]/95 text-slate-950 border border-[#CA8A04] shadow-lg text-[11px] font-mono font-bold whitespace-nowrap pointer-events-none">
                  {slewFeedback}
                </div>
              )}
            </div>
          </div>
        </div>

        <div
          ref={svgTransformRef}
          className="relative z-10 w-full h-full touch-none"
          style={{transformOrigin: '50% 50%', willChange: 'transform', touchAction: 'none'}}
        >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${viewWidth} ${viewHeight}`}
          preserveAspectRatio="none"
          style={{touchAction: 'none'}}
          className={`w-full h-full block touch-none ${
            alignActive || interactionMode === 'move_prism' || interactionMode === 'add_memo'
              ? 'cursor-crosshair'
              : 'cursor-grab active:cursor-grabbing'
          }`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
        >
          <defs>
            <filter id={labelShadowId} x="-15%" y="-20%" width="130%" height="150%">
              <feDropShadow
                dx="0"
                dy="1.2"
                stdDeviation="1.4"
                floodColor="#0F172A"
                floodOpacity="0.16"
              />
            </filter>
          </defs>
          {/* Memoized Map Tiles, PMTiles Raster, Blueprint Underlay, Grid Lines & CAD Polylines */}
          {memoTilesAndGridLayer}
          {memoSavedAreasFillLayer}
          {memoCadLinesLayer}
          {memoEdgeLengthsLayer}
          {memoSavedAreasLabelLayer}

          {rectDraftPts.length > 0 && (
            <g pointerEvents="none">
              {rectDraftPts.length >= 2 && (() => {
                const s1 = worldToScreen(rectDraftPts[0].x, rectDraftPts[0].y);
                const s2 = worldToScreen(rectDraftPts[1].x, rectDraftPts[1].y);
                const edgeLen = Math.hypot(
                  rectDraftPts[1].x - rectDraftPts[0].x,
                  rectDraftPts[1].y - rectDraftPts[0].y
                );
                const mx = (s1.sx + s2.sx) / 2;
                const my = (s1.sy + s2.sy) / 2;
                const dx = s2.sx - s1.sx;
                const dy = s2.sy - s1.sy;
                const lenPx = Math.hypot(dx, dy);
                let angleRad = lenPx > 0.5 ? Math.atan2(dy, dx) : 0;
                if (angleRad >= Math.PI / 2) angleRad -= Math.PI;
                else if (angleRad < -Math.PI / 2) angleRad += Math.PI;
                const angleDeg = (angleRad * 180) / Math.PI;
                const upX = Math.sin(angleRad);
                const upY = -Math.cos(angleRad);
                const edgeText = `基準辺 ${fmtDist(edgeLen)}m`;
                return (
                  <g>
                    <line
                      x1={s1.sx}
                      y1={s1.sy}
                      x2={s2.sx}
                      y2={s2.sy}
                      stroke={effectiveLineColor || '#CA8A04'}
                      strokeWidth="2.8"
                      strokeDasharray="6 3"
                    />
                    <g transform={`translate(${mx + upX * 13}, ${my + upY * 13}) rotate(${angleDeg})`}>
                      <text
                        x="0"
                        y="5"
                        textAnchor="middle"
                        fontSize="14.5"
                        fontWeight="700"
                        fontFamily='"JetBrains Mono", "Plus Jakarta Sans", "Noto Sans JP", sans-serif'
                        fill="#0F172A"
                        stroke="rgba(255,255,255,0.96)"
                        strokeWidth="4.2"
                        strokeLinejoin="round"
                        paintOrder="stroke"
                      >
                        {edgeText}
                      </text>
                    </g>
                  </g>
                );
              })()}
              {rectDraftPts.map((rp, idx) => {
                const s = worldToScreen(rp.x, rp.y);
                const ptTag = idx === 0 ? '矩形 1点目' : '矩形 2点目';
                const tagW = Math.ceil(estimateCadTextWidth(ptTag, 12)) + 14;
                return (
                  <g key={`rect_pt_${idx}`}>
                    <circle cx={s.sx} cy={s.sy} r="7.5" fill="#FACC15" stroke="#0F172A" strokeWidth="2" />
                    <text
                      x={s.sx}
                      y={s.sy + 3.5}
                      textAnchor="middle"
                      fontSize="10.5"
                      fontWeight="700"
                      fontFamily='"JetBrains Mono", sans-serif'
                      fill="#0F172A"
                    >
                      {idx + 1}
                    </text>
                    <g transform={`translate(${s.sx + 10}, ${s.sy - 18})`} filter={`url(#${labelShadowId})`}>
                      <rect
                        x="0"
                        y="-10"
                        width={tagW}
                        height="21"
                        rx="5"
                        fill="rgba(255,255,255,0.96)"
                        stroke="rgba(202,138,4,0.45)"
                        strokeWidth="1"
                      />
                      <text
                        x={tagW / 2}
                        y="4.5"
                        textAnchor="middle"
                        fontSize="12"
                        fontWeight="700"
                        fontFamily='"Plus Jakarta Sans", "Noto Sans JP", sans-serif'
                        fill="#92400E"
                      >
                        {ptTag}
                      </text>
                    </g>
                  </g>
                );
              })}
            </g>
          )}

          {draftLineIds.length >= 2 && (
            <polyline
              points={draftLineIds
                .map((id) => pointMap.get(id))
                .filter((p): p is SurveyPoint => !!p)
                .map((p) => {
                  const s = worldToScreen(p.x, p.y);
                  return `${s.sx},${s.sy}`;
                })
                .join(' ')}
              fill="none"
              stroke={effectiveLineColor || '#CA8A04'}
              strokeWidth="2.8"
              strokeDasharray="5 3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {cadActivePointIds.length >= 2 && (
            <polyline
              points={cadActivePointIds
                .map((id) => pointMap.get(id))
                .filter((p): p is SurveyPoint => !!p)
                .map((p) => {
                  const s = worldToScreen(p.x, p.y);
                  return `${s.sx},${s.sy}`;
                })
                .join(' ')}
              fill="none"
              stroke={effectiveLineColor || '#CA8A04'}
              strokeWidth="2.6"
              strokeDasharray="5 3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {!planeTableOnly && !gisKnownPointMode && !hideStation && bsScreen && (
            <line
              x1={stationScreen.sx}
              y1={stationScreen.sy}
              x2={bsScreen.sx}
              y2={bsScreen.sy}
              stroke="#CA8A04"
              strokeWidth="1.5"
              strokeDasharray="5 4"
              strokeOpacity="0.65"
            />
          )}

          {highlightStationId && highlightBacksightId && (() => {
            const hSt = pointMap.get(highlightStationId);
            const hBs = pointMap.get(highlightBacksightId);
            if (!hSt || !hBs || hSt.id === hBs.id) return null;
            const p1 = worldToScreen(hSt.x, hSt.y);
            const p2 = worldToScreen(hBs.x, hBs.y);
            return (
              <line
                x1={p1.sx}
                y1={p1.sy}
                x2={p2.sx}
                y2={p2.sy}
                stroke="#059669"
                strokeWidth="2.4"
                strokeDasharray="6 3"
              />
            );
          })()}

          {previewLineSegments && previewLineSegments.length > 0 && (
            <g pointerEvents="none">
              {previewLineSegments.map((seg, idx) => {
                const a = worldToScreen(seg.from.x, seg.from.y);
                const b = worldToScreen(seg.to.x, seg.to.y);
                const segColor = seg.color || '#0284C7';
                return (
                  <line
                    key={`pseg_line_${idx}`}
                    x1={a.sx}
                    y1={a.sy}
                    x2={b.sx}
                    y2={b.sy}
                    stroke={segColor}
                    strokeWidth={seg.strokeWidth ?? 2.6}
                    strokeOpacity={seg.opacity ?? 1}
                    strokeDasharray={seg.dashed ? '6 4' : undefined}
                    strokeLinecap="round"
                  />
                );
              })}
            </g>
          )}

          {/* Memoized GIS Vector Layers & PMTiles MVT Vectors */}
          {memoGisVectorsLayer}

          {!planeTableOnly && !gisKnownPointMode && !hideStation && !hideSightAndPrismVectors && (
            <line
              x1={stationScreen.sx}
              y1={stationScreen.sy}
              x2={rayEndScreen.sx}
              y2={rayEndScreen.sy}
              stroke={telemetry.laserPointer ? '#DC2626' : '#D97706'}
              strokeWidth={telemetry.prismLocked ? '2.8' : '2.0'}
              strokeDasharray={telemetry.prismLocked ? undefined : '5 3'}
            />
          )}

          {gpsEnabled && gpsScreen && gpsState && (
            <g transform={`translate(${gpsScreen.sx}, ${gpsScreen.sy})`} pointerEvents="none">
              <circle
                r={Math.max(12, Math.min(240, gpsState.accuracyM * pixelsPerMeter))}
                fill="#0284C7"
                fillOpacity="0.14"
                stroke="#0284C7"
                strokeOpacity="0.45"
                strokeWidth="1.4"
                strokeDasharray="4 3"
              />
              {gpsState.headingDeg !== null && (
                <polygon
                  points="0,-20 6,-6 -6,-6"
                  fill="#0284C7"
                  fillOpacity="0.7"
                  transform={`rotate(${gpsState.headingDeg + mapRotationDeg})`}
                />
              )}
              <circle r="11" fill="#0284C7" fillOpacity="0.24" />
              <circle r="6" fill="#0284C7" stroke="#FFFFFF" strokeWidth="2.2" />
            </g>
          )}

          {/* Stakeout Target Radar Rings & Vector Path */}
          {stakeTargetPt && stakeTargetScreen && (
            <g pointerEvents="none">
              {[1, 3, 5].map((rMeters) => {
                const rPx = rMeters * pixelsPerMeter;
                if (rPx < 14 || rPx > 600) return null;
                return (
                  <g key={`so_ring_${rMeters}`}>
                    <circle
                      cx={stakeTargetScreen.sx}
                      cy={stakeTargetScreen.sy}
                      r={rPx}
                      fill="none"
                      stroke="#EA580C"
                      strokeOpacity="0.32"
                      strokeWidth="1.3"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={stakeTargetScreen.sx + 5}
                      y={stakeTargetScreen.sy - rPx + 13}
                      fontSize="11.5"
                      fontWeight="700"
                      fontFamily='"JetBrains Mono", sans-serif'
                      fill="#C2410C"
                      paintOrder="stroke"
                      stroke="rgba(255,255,255,0.92)"
                      strokeWidth="3"
                    >
                      {rMeters}m
                    </text>
                  </g>
                );
              })}

              {!hideSightAndPrismVectors && curPrismWorld && curPrismScreen && (() => {
                const remDist = Math.hypot(
                  stakeTargetPt.x - curPrismWorld.x,
                  stakeTargetPt.y - curPrismWorld.y
                );
                const dxPx = stakeTargetScreen.sx - curPrismScreen.sx;
                const dyPx = stakeTargetScreen.sy - curPrismScreen.sy;
                const pxLen = Math.hypot(dxPx, dyPx);
                const near = remDist <= 0.03;
                const midSx = (curPrismScreen.sx + stakeTargetScreen.sx) / 2;
                const midSy = (curPrismScreen.sy + stakeTargetScreen.sy) / 2;
                const arrowAngle = (Math.atan2(dyPx, dxPx) * 180) / Math.PI;
                const arrowX =
                  pxLen > 20
                    ? stakeTargetScreen.sx - (dxPx / pxLen) * 11
                    : stakeTargetScreen.sx;
                const arrowY =
                  pxLen > 20
                    ? stakeTargetScreen.sy - (dyPx / pxLen) * 11
                    : stakeTargetScreen.sy;
                const remLabel =
                  remDist >= 1
                    ? `残 ${fmtDist(remDist)}m`
                    : `残 ${Math.round(remDist * 1000)}mm`;
                let remAngleRad = pxLen > 0.5 ? Math.atan2(dyPx, dxPx) : 0;
                if (remAngleRad >= Math.PI / 2) remAngleRad -= Math.PI;
                else if (remAngleRad < -Math.PI / 2) remAngleRad += Math.PI;
                const remAngleDeg = (remAngleRad * 180) / Math.PI;
                const remUpX = Math.sin(remAngleRad);
                const remUpY = -Math.cos(remAngleRad);
                return (
                  <g>
                    <line
                      x1={curPrismScreen.sx}
                      y1={curPrismScreen.sy}
                      x2={stakeTargetScreen.sx}
                      y2={stakeTargetScreen.sy}
                      stroke={near ? '#059669' : '#DC2626'}
                      strokeWidth="2.8"
                      strokeDasharray="6 4"
                    />
                    {pxLen > 20 && (
                      <polygon
                        points="0,0 -12,-5 -12,5"
                        fill={near ? '#059669' : '#DC2626'}
                        transform={`translate(${arrowX}, ${arrowY}) rotate(${arrowAngle})`}
                      />
                    )}
                    {!hideStakeoutRemainingLabel && pxLen > 42 && (
                      <g
                        transform={`translate(${midSx + remUpX * 13}, ${midSy + remUpY * 13}) rotate(${remAngleDeg})`}
                      >
                        <text
                          x="0"
                          y="4.8"
                          textAnchor="middle"
                          fontSize="14.5"
                          fontWeight="700"
                          fontFamily='"JetBrains Mono", "Plus Jakarta Sans", "Noto Sans JP", sans-serif'
                          fill={near ? '#047857' : '#B91C1C'}
                          stroke="rgba(255,255,255,0.96)"
                          strokeWidth="4.2"
                          strokeLinejoin="round"
                          paintOrder="stroke"
                        >
                          {remLabel}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })()}
            </g>
          )}

          {!planeTableOnly && !gisKnownPointMode && isSimulator && (
            <g transform={`translate(${prismScreen.sx}, ${prismScreen.sy})`}>
              <circle
                r="13"
                fill="none"
                stroke="#EA580C"
                strokeWidth="2"
                strokeDasharray="3 2"
              />
              <circle r="4.5" fill="#EA580C" />
            </g>
          )}

          {/* Memoized Structures, Survey Points & Memos */}
          {memoStructuresPointsAndMemosLayer}

          {/* Live Freehand Handwritten Memo Stroke */}
          {draftMemoStroke.length >= 2 && (
            <polyline
              points={draftMemoStroke
                .map((p) => {
                  const s = worldToScreen(p.x, p.y);
                  return `${s.sx},${s.sy}`;
                })
                .join(' ')}
              fill="none"
              stroke={effectiveLineColor || '#1E293B'}
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              pointerEvents="none"
            />
          )}

          {/* Unified Top CAD Labels Layer (Memoized Collision-Free Placement) */}
          {memoCadLabelsLayer}

          {/* Borderless, Line-Angled, Collision-Free Edge Length Labels */}
          {previewLineSegments && previewLineSegments.some((s) => Boolean(s.label)) && (() => {
            interface Obb {
              cx: number;
              cy: number;
              hw: number;
              hh: number;
              ux: number;
              uy: number;
              vx: number;
              vy: number;
            }
            const makeAxisObb = (x: number, y: number, w: number, h: number): Obb => ({
              cx: x + w / 2,
              cy: y + h / 2,
              hw: w / 2,
              hh: h / 2,
              ux: 1,
              uy: 0,
              vx: 0,
              vy: 1,
            });
            const makeRotObb = (
              cx: number,
              cy: number,
              hw: number,
              hh: number,
              tx: number,
              ty: number
            ): Obb => ({
              cx,
              cy,
              hw,
              hh,
              ux: tx,
              uy: ty,
              vx: -ty,
              vy: tx,
            });

            // 2D SAT oriented bounding box overlap score (0 when separated on any axis)
            const obbOverlap = (a: Obb, b: Obb): number => {
              const ddx = b.cx - a.cx;
              const ddy = b.cy - a.cy;
              let minPen = Infinity;

              const rB1 =
                b.hw * Math.abs(b.ux * a.ux + b.uy * a.uy) +
                b.hh * Math.abs(b.vx * a.ux + b.vy * a.uy);
              const pen1 = a.hw + rB1 - Math.abs(ddx * a.ux + ddy * a.uy);
              if (pen1 <= 0) return 0;
              if (pen1 < minPen) minPen = pen1;

              const rB2 =
                b.hw * Math.abs(b.ux * a.vx + b.uy * a.vy) +
                b.hh * Math.abs(b.vx * a.vx + b.vy * a.vy);
              const pen2 = a.hh + rB2 - Math.abs(ddx * a.vx + ddy * a.vy);
              if (pen2 <= 0) return 0;
              if (pen2 < minPen) minPen = pen2;

              const rA3 =
                a.hw * Math.abs(a.ux * b.ux + a.uy * b.uy) +
                a.hh * Math.abs(a.vx * b.ux + a.vy * b.uy);
              const pen3 = rA3 + b.hw - Math.abs(ddx * b.ux + ddy * b.uy);
              if (pen3 <= 0) return 0;
              if (pen3 < minPen) minPen = pen3;

              const rA4 =
                a.hw * Math.abs(a.ux * b.vx + a.uy * b.vy) +
                a.hh * Math.abs(a.vx * b.vx + a.vy * b.vy);
              const pen4 = rA4 + b.hh - Math.abs(ddx * b.vx + ddy * b.vy);
              if (pen4 <= 0) return 0;
              if (pen4 < minPen) minPen = pen4;

              return minPen * Math.min(a.hw, a.hh, b.hw, b.hh);
            };

            const pointToSegDist = (
              px: number,
              py: number,
              ax: number,
              ay: number,
              bx: number,
              by: number
            ) => {
              const sdx = bx - ax;
              const sdy = by - ay;
              const lenSq = sdx * sdx + sdy * sdy;
              if (lenSq < 1e-4) return Math.hypot(px - ax, py - ay);
              const t = Math.max(0, Math.min(1, ((px - ax) * sdx + (py - ay) * sdy) / lenSq));
              return Math.hypot(px - (ax + sdx * t), py - (ay + sdy * t));
            };

            // Obstacles: all placed point/structure/GIS labels + visible point markers + endpoints
            const occupiedObbs: Obb[] = cadLabelLayout.placed.map((lbl) =>
              makeAxisObb(lbl.boxX - 3, lbl.boxY - 3, lbl.boxW + 6, lbl.boxH + 6)
            );
            const addCircleObstacle = (sx: number, sy: number, r: number) => {
              occupiedObbs.push(makeAxisObb(sx - r, sy - r, r * 2, r * 2));
            };
            for (const pt of points) {
              const s = worldToScreen(pt.x, pt.y);
              if (s.sx < -40 || s.sx > viewWidth + 40 || s.sy < -40 || s.sy > viewHeight + 40) {
                continue;
              }
              addCircleObstacle(s.sx, s.sy, 10);
            }
            if (!planeTableOnly && !gisKnownPointMode && !hideStation) {
              addCircleObstacle(stationScreen.sx, stationScreen.sy, 14);
            }
            if (stakeTargetScreen) {
              addCircleObstacle(stakeTargetScreen.sx, stakeTargetScreen.sy, 14);
            }
            if (curPrismScreen) {
              addCircleObstacle(curPrismScreen.sx, curPrismScreen.sy, 14);
            }
            const segScreens = previewLineSegments.map((seg) => {
              const a = worldToScreen(seg.from.x, seg.from.y);
              const b = worldToScreen(seg.to.x, seg.to.y);
              addCircleObstacle(a.sx, a.sy, 13);
              addCircleObstacle(b.sx, b.sy, 13);
              return {seg, a, b};
            });

            const valueFontSize = 15.5;
            const prefixFontSize = 11.5;
            const labelH = 18;
            const splitEdgeLabel = (raw: string): {prefix: string | null; value: string} => {
              const trimmed = raw.trim();
              const spIdx = trimmed.indexOf(' ');
              if (spIdx > 0) {
                const head = trimmed.slice(0, spIdx);
                const tail = trimmed.slice(spIdx + 1).trim();
                if (tail && !/^[0-9.+-]/.test(head)) {
                  return {prefix: head, value: tail};
                }
              }
              return {prefix: null, value: trimmed};
            };
            const placedEdges: Array<{
              key: string;
              prefix: string | null;
              value: string;
              prefixW: number;
              valueW: number;
              totalW: number;
              color: string;
              cx: number;
              cy: number;
              angleDeg: number;
            }> = [];

            segScreens.forEach(({seg, a, b}, idx) => {
              if (!seg.label) return;
              const segColor = seg.color || '#0284C7';
              const dx = b.sx - a.sx;
              const dy = b.sy - a.sy;
              const lenPx = Math.hypot(dx, dy);
              const mx = (a.sx + b.sx) / 2;
              const my = (a.sy + b.sy) / 2;

              // Upright line angle in [-90°, +90°) following JIS CAD convention
              let angleRad = lenPx > 0.5 ? Math.atan2(dy, dx) : 0;
              if (angleRad >= Math.PI / 2) angleRad -= Math.PI;
              else if (angleRad < -Math.PI / 2) angleRad += Math.PI;
              const angleDeg = (angleRad * 180) / Math.PI;
              const tx = Math.cos(angleRad);
              const ty = Math.sin(angleRad);
              // Visual "above" unit normal (local -Y in rotated frame)
              const upX = ty;
              const upY = -tx;

              const parsed = splitEdgeLabel(seg.label);
              const prefixW = parsed.prefix
                ? Math.ceil(estimateCadTextWidth(parsed.prefix, prefixFontSize))
                : 0;
              const valueW = Math.ceil(estimateCadTextWidth(parsed.value, valueFontSize));
              const gapW = parsed.prefix ? 4.5 : 0;
              const totalW = parsed.prefix ? prefixW + gapW + valueW : valueW;
              const hw = totalW / 2 + 3;
              const hh = labelH / 2 + 1;

              interface Cand {
                cx: number;
                cy: number;
                prefCost: number;
              }
              const candidates: Cand[] = [];
              if (lenPx >= 56) {
                const tSteps =
                  lenPx >= 150
                    ? [0.5, 0.38, 0.62, 0.28, 0.72, 0.18, 0.82]
                    : [0.5, 0.35, 0.65, 0.22, 0.78];
                // Strictly above (>0) or below (<0) the line — never centered on top of the line
                const perpSteps = [13, -13, 25, -25, 38, -38, 52, -52];
                for (const pOff of perpSteps) {
                  for (const t of tSteps) {
                    const ax = a.sx + dx * t;
                    const ay = a.sy + dy * t;
                    const cx = ax + upX * pOff;
                    const cy = ay + upY * pOff;
                    candidates.push({
                      cx,
                      cy,
                      prefCost:
                        Math.abs(t - 0.5) * 34 +
                        (Math.abs(pOff) - 13) * 1.9 +
                        (pOff < 0 ? 0.8 : 0),
                    });
                  }
                }
              } else {
                const perpSteps = [14, -14, 28, -28, 42, -42, 56, -56];
                const tangSteps = [0, -24, 24, -48, 48];
                for (const pOff of perpSteps) {
                  for (const tOff of tangSteps) {
                    candidates.push({
                      cx: mx + upX * pOff + tx * tOff,
                      cy: my + upY * pOff + ty * tOff,
                      prefCost:
                        (Math.abs(pOff) - 14) * 1.8 +
                        Math.abs(tOff) * 0.65 +
                        (pOff < 0 ? 0.8 : 0),
                    });
                  }
                }
              }

              const extX = hw * Math.abs(tx) + hh * Math.abs(ty);
              const extY = hw * Math.abs(ty) + hh * Math.abs(tx);
              let bestCand = candidates[0];
              let bestScore = Infinity;

              for (const c of candidates) {
                const candObb = makeRotObb(c.cx, c.cy, hw, hh, tx, ty);
                let overlap = 0;
                for (const obs of occupiedObbs) {
                  overlap += obbOverlap(candObb, obs);
                  if (overlap * 12000 >= bestScore) break;
                }
                const outLeft = Math.max(0, 6 - (c.cx - extX));
                const outTop = Math.max(0, 6 - (c.cy - extY));
                const outRight = Math.max(0, c.cx + extX - (viewWidth - 6));
                const outBot = Math.max(0, c.cy + extY - (viewHeight - 24));
                const outPenalty = (outLeft + outTop + outRight + outBot) * 900;

                // Softly avoid crossing other preview segments (pushes corner labels outward)
                let otherLinePenalty = 0;
                for (let j = 0; j < segScreens.length; j++) {
                  if (j === idx) continue;
                  const o = segScreens[j];
                  const dOther = pointToSegDist(c.cx, c.cy, o.a.sx, o.a.sy, o.b.sx, o.b.sy);
                  if (dOther < hh + 4) {
                    otherLinePenalty += (hh + 4 - dOther) * 35;
                  }
                }

                const score = overlap * 12000 + outPenalty + otherLinePenalty + c.prefCost;
                if (score < bestScore) {
                  bestScore = score;
                  bestCand = c;
                  if (overlap === 0 && outPenalty === 0 && otherLinePenalty === 0 && c.prefCost < 1) {
                    break;
                  }
                }
              }

              occupiedObbs.push(makeRotObb(bestCand.cx, bestCand.cy, hw + 4, hh + 4, tx, ty));
              placedEdges.push({
                key: `pseg_edge_${idx}`,
                prefix: parsed.prefix,
                value: parsed.value,
                prefixW,
                valueW,
                totalW,
                color: segColor,
                cx: bestCand.cx,
                cy: bestCand.cy,
                angleDeg,
              });
            });

            return (
              <g pointerEvents="none">
                {placedEdges.map((b) => {
                  const startX = -b.totalW / 2;
                  return (
                    <g
                      key={b.key}
                      transform={`translate(${b.cx}, ${b.cy}) rotate(${b.angleDeg})`}
                    >
                      {b.prefix ? (
                        <>
                          <text
                            x={startX}
                            y={prefixFontSize * 0.34}
                            textAnchor="start"
                            fontSize={prefixFontSize}
                            fontWeight="700"
                            fontFamily='"Plus Jakarta Sans", "Noto Sans JP", sans-serif'
                            fill={b.color}
                            stroke="rgba(255,255,255,0.96)"
                            strokeWidth="4"
                            strokeLinejoin="round"
                            paintOrder="stroke"
                          >
                            {b.prefix}
                          </text>
                          <text
                            x={startX + b.prefixW + 4.5}
                            y={valueFontSize * 0.34}
                            textAnchor="start"
                            fontSize={valueFontSize}
                            fontWeight="700"
                            letterSpacing="-0.015em"
                            fontFamily='"JetBrains Mono", "Plus Jakarta Sans", sans-serif'
                            fill="#0F172A"
                            stroke="rgba(255,255,255,0.96)"
                            strokeWidth="4.4"
                            strokeLinejoin="round"
                            paintOrder="stroke"
                          >
                            {b.value}
                          </text>
                        </>
                      ) : (
                        <text
                          x="0"
                          y={valueFontSize * 0.34}
                          textAnchor="middle"
                          fontSize={valueFontSize}
                          fontWeight="700"
                          letterSpacing="-0.015em"
                          fontFamily='"JetBrains Mono", "Plus Jakarta Sans", sans-serif'
                          fill="#0F172A"
                          stroke="rgba(255,255,255,0.96)"
                          strokeWidth="4.4"
                          strokeLinejoin="round"
                          paintOrder="stroke"
                        >
                          {b.value}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            );
          })()}

          {previewPoint && (() => {
            const ps = worldToScreen(previewPoint.x, previewPoint.y);
            const lw = Math.max(58, Math.ceil(estimateCadTextWidth(previewPoint.label, 12.5)) + 16);
            return (
              <g transform={`translate(${ps.sx}, ${ps.sy})`} pointerEvents="none">
                <circle r="13" fill="#0EA5E9" fillOpacity="0.22" stroke="#0284C7" strokeWidth="2.2" strokeDasharray="3 2" />
                <path d="M-8 0 H8 M0 -8 V8" stroke="#0284C7" strokeWidth="2" strokeLinecap="round" />
                <circle r="3.5" fill="#FACC15" stroke="#0F172A" strokeWidth="1.4" />
                <g filter={`url(#${labelShadowId})`}>
                  <rect x={-lw / 2} y="-34" width={lw} height="22" rx="5.5" fill="#0F172A" fillOpacity="0.95" stroke="#38BDF8" strokeWidth="1.2" />
                  <text
                    x="0"
                    y="-19"
                    textAnchor="middle"
                    fontSize="12.5"
                    fontWeight="700"
                    fontFamily='"JetBrains Mono", "Plus Jakarta Sans", "Noto Sans JP", sans-serif'
                    fill="#FEF08A"
                  >
                    {previewPoint.label}
                  </text>
                </g>
              </g>
            );
          })()}

          {viewWidth >= 340 && (
            <>
              <rect
                x={viewWidth - 134}
                y={viewHeight - 22}
                width="128"
                height="16"
                rx="3"
                fill="rgba(255,255,255,0.86)"
              />
              <text
                x={viewWidth - 70}
                y={viewHeight - 10}
                textAnchor="middle"
                fontSize="9"
                fill="#475569"
              >
                {mapOption.attribution}
              </text>
            </>
          )}
        </svg>
        </div>

        {/* Smartphone GPS Live Readout & Quick Actions Bar */}
        {gpsEnabled && (
          <div className="absolute left-2 right-22 z-20 flex flex-col gap-1 pointer-events-none bottom-7">
            {gpsLocating && !gpsState && !gpsError && (
              <div className="pointer-events-auto self-start rounded-xl bg-sky-700/95 text-white px-3 py-1.5 shadow-lg text-[11px] font-bold flex flex-wrap items-center gap-2">
                <Navigation className="w-3.5 h-3.5 animate-pulse" />
                <span>GPS現在地を取得中...</span>
                {isSimulator && (
                  <button
                    type="button"
                    onClick={handleSimGpsFallback}
                    className="px-2 py-0.5 rounded bg-white text-sky-800 text-[10px] font-extrabold"
                  >
                    DEMO現在地を表示
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setGpsEnabled(false);
                    setGpsError(null);
                  }}
                  className="px-2 py-0.5 rounded bg-sky-900 hover:bg-sky-950 text-white text-[10px] font-extrabold"
                >
                  中止
                </button>
              </div>
            )}
            {gpsError && (
              <div className="pointer-events-auto self-start rounded-xl bg-red-600/95 text-white px-3 py-1.5 shadow-lg text-[11px] font-bold flex flex-wrap items-center gap-2">
                <span>{gpsError}</span>
                <button
                  type="button"
                  onClick={() => setGpsWatchKey((k) => k + 1)}
                  className="px-2 py-0.5 rounded bg-white/20 hover:bg-white/30 text-white text-[10px] font-extrabold border border-white/40"
                >
                  再試行
                </button>
                {isSimulator && (
                  <button
                    type="button"
                    onClick={handleSimGpsFallback}
                    className="px-2 py-0.5 rounded bg-white text-red-700 text-[10px] font-extrabold"
                  >
                    DEMO現在地を表示
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setGpsEnabled(false);
                    setGpsError(null);
                  }}
                  className="px-2 py-0.5 rounded bg-red-900/90 hover:bg-red-950 text-white text-[10px] font-extrabold flex items-center gap-0.5"
                >
                  <X className="w-3 h-3" />
                  <span>消す</span>
                </button>
              </div>
            )}
            {gpsState && (
              <div className="pointer-events-auto self-start max-w-full rounded-xl bg-white/95 border border-sky-300 px-2.5 py-1.5 shadow-lg flex flex-wrap items-center gap-1.5 text-[10.5px]">
                <span className="inline-flex items-center gap-1 font-extrabold text-sky-800">
                  <Navigation className="w-3.5 h-3.5 text-sky-600" />
                  <span>{gpsState.isSimulated ? 'DEMO GPS' : 'GPS測位中'}</span>
                </span>
                <span className="font-mono text-slate-700 tabular-nums">
                  {gpsState.lat.toFixed(6)}, {gpsState.lon.toFixed(6)} (±{Math.round(gpsState.accuracyM)}m)
                </span>
                <span className="font-mono text-slate-500 tabular-nums">
                  X {fmtCoord(gpsState.x)} / Y {fmtCoord(gpsState.y)}
                </span>
                <button
                  type="button"
                  onClick={centerOnGps}
                  className="px-2 py-0.5 rounded-md bg-sky-600 text-white font-bold"
                >
                  現在地へ
                </button>
                <button
                  type="button"
                  onClick={() => setGpsFollow((v) => !v)}
                  className={`px-2 py-0.5 rounded-md border font-bold ${
                    gpsFollow
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                      : 'bg-slate-100 border-slate-300 text-slate-700'
                  }`}
                >
                  {gpsFollow ? '追従ON' : '追従OFF'}
                </button>
                {onRegisterGpsPoint && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const label = `GPS_${new Date().toLocaleTimeString('ja-JP', {
                          hour12: false,
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`;
                        const calc = getActiveCalc();
                        const rawAlt = gpsState.alt ?? (planeTableOnly ? 0 : station.stationZ);
                        onRegisterGpsPoint(
                          {
                            name: label,
                            x: gpsState.x,
                            y: gpsState.y,
                            z: calc.coordMode === 'round' ? applyRule(rawAlt, calc.height, calc) : Number(rawAlt.toFixed(3)),
                            code: 'GPS現在地',
                            type: 'control',
                            note: `WGS84 ${gpsState.lat.toFixed(6)}, ${gpsState.lon.toFixed(6)} (±${Math.round(gpsState.accuracyM)}m)`,
                          },
                          'register'
                        );
                      }}
                      className="px-2 py-0.5 rounded-md bg-white border border-slate-300 text-slate-800 font-bold"
                    >
                      既知点登録
                    </button>
                    {!planeTableOnly && !gisKnownPointMode && (
                      <button
                        type="button"
                        onClick={() => {
                          const calc = getActiveCalc();
                          const rawAlt = gpsState.alt ?? station.stationZ;
                          onRegisterGpsPoint(
                            {
                              name: 'GPS現在地',
                              x: gpsState.x,
                              y: gpsState.y,
                              z: calc.coordMode === 'round' ? applyRule(rawAlt, calc.height, calc) : Number(rawAlt.toFixed(3)),
                              code: 'GPS器械点',
                              type: 'control',
                              note: `WGS84 ${gpsState.lat.toFixed(6)}, ${gpsState.lon.toFixed(6)}`,
                            },
                            'station'
                          );
                        }}
                        className="px-2 py-0.5 rounded-md bg-[#FACC15] border border-[#CA8A04] text-slate-950 font-extrabold"
                      >
                        現在地を器械点
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setGpsEnabled(false);
                    setGpsError(null);
                  }}
                  aria-label="GPS表示を消す"
                  className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-950 text-white font-extrabold flex items-center gap-0.5"
                >
                  <X className="w-3 h-3" />
                  <span>GPS消す</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Stakeout Target Distance Readout Badge (Bottom Right above attribution) */}
        {!hideStakeoutRemainingLabel && stakeTargetPt && curPrismWorld && (
          <div className="absolute right-2 z-20 px-2.5 py-1 rounded-lg bg-white/95 text-slate-900 border border-slate-300 text-xs font-mono font-extrabold shadow pointer-events-none bottom-7">
            距離 {fmtDist(Math.hypot(stakeTargetPt.x - curPrismWorld.x, stakeTargetPt.y - curPrismWorld.y))}m
          </div>
        )}

        {/* Persistent Bottom-Right Icon-Only Orientation Switcher, Zoom In/Out & Current Location Controls */}
        <div
          className={`absolute right-2 z-20 flex flex-col items-end gap-1 ${
            !hideStakeoutRemainingLabel && stakeTargetPt && curPrismWorld ? 'bottom-15' : 'bottom-7'
          }`}
        >
          <div className="relative flex items-center justify-end">
            {showOrientMenu && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="mr-1.5 px-1 py-1 rounded-xl bg-white/95 border border-amber-300 shadow-xl flex items-center gap-1"
              >
                {/* 北上 */}
                <button
                  type="button"
                  onClick={() => handleSelectOrientMode('north')}
                  aria-label="北上"
                  title="北上 (0°)"
                  className={`w-8 h-8 flex items-center justify-center rounded-lg border shrink-0 ${
                    orientMode === 'north'
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                      : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-[#FEF9C3]'
                  }`}
                >
                  <svg viewBox="0 0 20 20" className="w-4 h-4" aria-hidden="true">
                    <polygon points="10,2 14,10 10,8 6,10" fill="#DC2626" />
                    <text x="10" y="18" textAnchor="middle" fontSize="7.5" fontWeight="900" fill="currentColor">
                      N
                    </text>
                  </svg>
                </button>

                {/* TS側 (Station -> Target up) */}
                {(Boolean(stakeTargetPt) || !planeTableOnly) && (
                  <button
                    type="button"
                    onClick={() => handleSelectOrientMode('ts_up')}
                    aria-label="TS側 (TSから測点方向を上)"
                    title="TS側 (TS→測点方向が上)"
                    className={`w-8 h-8 flex items-center justify-center rounded-lg border shrink-0 ${
                      orientMode === 'ts_up'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-[#FEF9C3]'
                    }`}
                  >
                    <svg viewBox="0 0 20 20" className="w-4 h-4" aria-hidden="true">
                      <path d="M10 2 L13.5 6.5 H11.3 V11 H8.7 V6.5 H6.5 Z" fill="#B45309" />
                      <polygon points="10,12.5 5.5,18.5 14.5,18.5" fill="#FACC15" stroke="#78350F" strokeWidth="1.2" />
                    </svg>
                  </button>
                )}

                {/* ミラー側 (Target -> Station up) */}
                {(Boolean(stakeTargetPt) || !planeTableOnly) && (
                  <button
                    type="button"
                    onClick={() => handleSelectOrientMode('mirror_up')}
                    aria-label="ミラー側 (ミラーからTS方向を上)"
                    title="ミラー側 (測点→TS方向が上)"
                    className={`w-8 h-8 flex items-center justify-center rounded-lg border shrink-0 ${
                      orientMode === 'mirror_up'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-[#FEF9C3]'
                    }`}
                  >
                    <svg viewBox="0 0 20 20" className="w-4 h-4" aria-hidden="true">
                      <path d="M10 2 L13.5 6.5 H11.3 V10.5 H8.7 V6.5 H6.5 Z" fill="#0369A1" />
                      <circle cx="10" cy="15" r="3.4" fill="#38BDF8" stroke="#0F172A" strokeWidth="1.2" />
                      <circle cx="10" cy="15" r="1.2" fill="#0F172A" />
                    </svg>
                  </button>
                )}

                {/* スマホ方位連動 */}
                <button
                  type="button"
                  onClick={() => handleSelectOrientMode('compass')}
                  aria-label="スマホ方位連動"
                  title="スマホ方位に連動"
                  className={`w-8 h-8 flex items-center justify-center rounded-lg border shrink-0 ${
                    orientMode === 'compass'
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                      : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-[#FEF9C3]'
                  }`}
                >
                  <Compass className="w-4 h-4 shrink-0" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowOrientMenu((v) => !v)}
              aria-expanded={showOrientMenu}
              aria-label="図面の回転・方位切替"
              title="図面の回転・方位切替"
              className={`w-8 h-8 flex items-center justify-center rounded-lg border shadow-md shrink-0 ${
                orientMode !== 'north' || showOrientMenu
                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                  : 'bg-white/95 border-amber-300 text-slate-900 hover:bg-[#FEF9C3]'
              }`}
            >
              {orientMode === 'ts_up' ? (
                <svg viewBox="0 0 20 20" className="w-4 h-4" aria-hidden="true">
                  <path d="M10 2 L13.5 6.5 H11.3 V11 H8.7 V6.5 H6.5 Z" fill="#B45309" />
                  <polygon points="10,12.5 5.5,18.5 14.5,18.5" fill="#FDE047" stroke="#78350F" strokeWidth="1.2" />
                </svg>
              ) : orientMode === 'mirror_up' ? (
                <svg viewBox="0 0 20 20" className="w-4 h-4" aria-hidden="true">
                  <path d="M10 2 L13.5 6.5 H11.3 V10.5 H8.7 V6.5 H6.5 Z" fill="#0369A1" />
                  <circle cx="10" cy="15" r="3.4" fill="#38BDF8" stroke="#0F172A" strokeWidth="1.2" />
                  <circle cx="10" cy="15" r="1.2" fill="#0F172A" />
                </svg>
              ) : orientMode === 'compass' ? (
                <Compass className="w-4 h-4 shrink-0" />
              ) : (
                <svg viewBox="0 0 20 20" className="w-4 h-4" aria-hidden="true">
                  <g transform={mapRotationDeg !== 0 ? `rotate(${mapRotationDeg} 10 10)` : undefined}>
                    <polygon points="10,2 14,10 10,8 6,10" fill="#DC2626" />
                    <text x="10" y="18" textAnchor="middle" fontSize="7.5" fontWeight="900" fill="currentColor">
                      N
                    </text>
                  </g>
                </svg>
              )}
            </button>
          </div>
          <button
            type="button"
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              e.stopPropagation();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              startHoldZoom('in');
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              stopHoldZoom();
            }}
            onPointerCancel={stopHoldZoom}
            onPointerLeave={stopHoldZoom}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setPixelsPerMeter((p) => Math.min(MAX_MAP_PPM, p * 1.4));
              }
            }}
            aria-label="拡大（長押しで連続拡大）"
            title="拡大（長押しで連続拡大）"
            className="w-8 h-8 flex items-center justify-center rounded-lg border border-amber-300 bg-white/95 text-slate-900 shadow-md hover:bg-[#FEF9C3] active:bg-[#FEF08A] touch-none select-none shrink-0"
          >
            <IconZoomInColor className="w-4 h-4 pointer-events-none" />
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              e.stopPropagation();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              startHoldZoom('out');
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              stopHoldZoom();
            }}
            onPointerCancel={stopHoldZoom}
            onPointerLeave={stopHoldZoom}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setPixelsPerMeter((p) => Math.max(MIN_MAP_PPM, p * 0.72));
              }
            }}
            aria-label="縮小（長押しで連続縮小）"
            title="縮小（長押しで連続縮小）"
            className="w-8 h-8 flex items-center justify-center rounded-lg border border-amber-300 bg-white/95 text-slate-900 shadow-md hover:bg-[#FEF9C3] active:bg-[#FEF08A] touch-none select-none shrink-0"
          >
            <IconZoomOutColor className="w-4 h-4 pointer-events-none" />
          </button>
          <button
            type="button"
            onClick={handleToggleGps}
            aria-label={gpsEnabled ? 'GPS現在地表示を消す' : 'スマホGPSの現在地へ移動'}
            title={gpsEnabled ? 'GPS現在地表示を消す' : 'スマホGPSの現在地へ移動'}
            className={`w-8 h-8 rounded-lg border shadow-md flex items-center justify-center shrink-0 ${
              gpsEnabled
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                : 'bg-white/95 border-amber-300 text-slate-900 hover:bg-[#FEF9C3]'
            }`}
          >
            <IconGpsPinColor className="w-4 h-4 shrink-0" />
          </button>
        </div>

        {effectiveExpanded && quickAction && (!selectedPt || hidePointPopup) && (
          <div className="absolute left-3 right-3 z-20 flex justify-center pointer-events-none bottom-7">
            <button
              type="button"
              disabled={quickAction.disabled}
              onClick={quickAction.onClick}
              className="pointer-events-auto min-h-[48px] px-6 rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] active:bg-[#CA8A04] disabled:opacity-60 text-slate-950 text-sm font-extrabold flex items-center justify-center gap-2 shadow-xl border-2 border-[#CA8A04]"
            >
              <IconMeasureCrosshair className="w-6 h-6 shrink-0" />
              <span>{quickAction.label}</span>
            </button>
          </div>
        )}

        {/* Inline React Dialog: Parallel Offset Line */}
        {pendingParallelLineId && onAddCadPolyline && (
          <div className="absolute inset-0 z-30 bg-slate-900/40 flex items-center justify-center p-4">
            <div className="w-full max-w-xs rounded-xl bg-white text-slate-900 border border-slate-200 p-3.5 space-y-2.5 shadow-2xl text-xs">
              <div className="font-bold text-sm">平行線オフセット</div>
              <div>
                <label className="block text-slate-600 font-bold mb-1">オフセット距離 (m)</label>
                <input
                  type="number"
                  step="0.1"
                  value={pendingParallelOffset}
                  onChange={(e) => setPendingParallelOffset(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono font-bold text-right"
                />
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setPendingParallelSide('left')}
                  className={`min-h-[36px] rounded-lg font-bold border ${
                    pendingParallelSide === 'left'
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  左側へ
                </button>
                <button
                  type="button"
                  onClick={() => setPendingParallelSide('right')}
                  className={`min-h-[36px] rounded-lg font-bold border ${
                    pendingParallelSide === 'right'
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  右側へ
                </button>
              </div>
              <div>
                <div className="text-slate-600 font-bold mb-1">結線の色</div>
                {renderLineColorPicker(
                  pendingParallelColor,
                  setPendingParallelColor,
                  true,
                  lines.find((l) => l.id === pendingParallelLineId)?.style ?? 'boundary'
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPendingParallelLineId(null);
                    setInteractionMode('pan');
                  }}
                  className="min-h-[38px] rounded-lg bg-slate-100 border border-slate-300 text-slate-700 font-bold"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const srcLine = lines.find((l) => l.id === pendingParallelLineId);
                    const dist = parseFloat(pendingParallelOffset) || 1;
                    const signed = pendingParallelSide === 'right' ? dist : -dist;
                    if (srcLine) {
                      const ptVerts = srcLine.pointIds
                        .map((id) => pointMap.get(id))
                        .filter((p): p is SurveyPoint => !!p)
                        .map((p) => ({x: p.x, y: p.y}));
                      const rawPts =
                        ptVerts.length >= 2
                          ? ptVerts
                          : srcLine.coords && srcLine.coords.length >= 2
                          ? srcLine.coords
                          : [];
                      const isClosed =
                        rawPts.length >= 4 &&
                        Math.hypot(
                          rawPts[0].x - rawPts[rawPts.length - 1].x,
                          rawPts[0].y - rawPts[rawPts.length - 1].y
                        ) < 1e-4;
                      const pts = isClosed ? rawPts.slice(0, -1) : rawPts;
                      if (pts.length >= 2) {
                        const segNorms: Array<{nx: number; ny: number}> = [];
                        const segCount = isClosed ? pts.length : pts.length - 1;
                        for (let i = 0; i < segCount; i++) {
                          const a = pts[i];
                          const b = pts[(i + 1) % pts.length];
                          const dx = b.x - a.x;
                          const dy = b.y - a.y;
                          const len = Math.max(1e-6, Math.hypot(dx, dy));
                          segNorms.push({nx: -dy / len, ny: dx / len});
                        }
                        const calc = getActiveCalc();
                        const outCoords = pts.map((p, idx) => {
                          let nx = 0;
                          let ny = 0;
                          let scale = 1;
                          if (!isClosed && idx === 0) {
                            nx = segNorms[0].nx;
                            ny = segNorms[0].ny;
                          } else if (!isClosed && idx === pts.length - 1) {
                            nx = segNorms[segNorms.length - 1].nx;
                            ny = segNorms[segNorms.length - 1].ny;
                          } else {
                            const prevNorm = segNorms[(idx - 1 + segNorms.length) % segNorms.length];
                            const nextNorm = segNorms[idx % segNorms.length];
                            const bx = prevNorm.nx + nextNorm.nx;
                            const by = prevNorm.ny + nextNorm.ny;
                            const bLen = Math.hypot(bx, by);
                            if (bLen > 1e-4) {
                              nx = bx / bLen;
                              ny = by / bLen;
                              const dot = nx * prevNorm.nx + ny * prevNorm.ny;
                              scale = Math.min(2.5, Math.max(0.5, 1 / Math.max(0.35, dot)));
                            } else {
                              nx = prevNorm.nx;
                              ny = prevNorm.ny;
                            }
                          }
                          return {
                            x: calc.coordMode === 'round' ? applyRule(p.x + signed * scale * nx, calc.coord, calc) : Number((p.x + signed * scale * nx).toFixed(4)),
                            y: calc.coordMode === 'round' ? applyRule(p.y + signed * scale * ny, calc.coord, calc) : Number((p.y + signed * scale * ny).toFixed(4)),
                          };
                        });
                        onAddCadPolyline(
                          outCoords,
                          `${srcLine.name}_平行`,
                          srcLine.style,
                          isClosed,
                          pendingParallelColor ?? undefined
                        );
                      }
                    }
                    setPendingParallelLineId(null);
                    setInteractionMode('pan');
                  }}
                  className="min-h-[38px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                >
                  作成
                </button>
              </div>
            </div>
          </div>
        )}

        {selectedPt && !hidePointPopup && (() => {
          const fromSt = calcAzimuthAndDist(
            station.stationX,
            station.stationY,
            station.stationZ,
            selectedPt.x,
            selectedPt.y,
            selectedPt.z
          );
          const targetHa = normalizeRad(fromSt.azimuthRad - station.backsightZeroOffsetRad);
          return (
            <div className="absolute bottom-2 left-2 right-2 sm:right-auto sm:min-w-[320px] sm:max-w-[500px] max-h-[calc(100%-16px)] rounded-2xl bg-white/95 border-2 border-[#EAB308] px-2.5 py-2 sm:px-3 sm:py-2.5 shadow-xl flex flex-col gap-1.5 z-20 overflow-hidden">
              <div className="flex items-start justify-between gap-2 shrink-0">
                <div className="min-w-0 space-y-0.5 flex-1">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-extrabold text-slate-900">
                    <span className="font-mono">{selectedPt.name}</span>
                    <span className="text-[11px] font-semibold text-slate-500">{selectedPt.code}</span>
                    {showStakedStatus && selectedPt.staked && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-300 text-emerald-700 text-[10px] font-sans font-extrabold">
                        {typeof selectedPt.stakedDeltaMm === 'number'
                          ? `測設済 ${selectedPt.stakedDeltaMm}mm`
                          : '測設済'}
                      </span>
                    )}
                    {!planeTableOnly && !gisKnownPointMode && fromSt.hd >= 0.001 && (
                      <span className="text-[10.5px] font-mono font-bold text-[#92400E]">
                        · HD {fmtDist(fromSt.hd)}m / HA {formatDMS(targetHa)}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 truncate tabular-nums">
                    X {fmtCoord(selectedPt.x)} · Y {fmtCoord(selectedPt.y)}
                    {showElevation && hasPointElevation(selectedPt) && (
                      <> · Z {fmtHeight(selectedPt.z)}</>
                    )}
                  </div>
                  {!planeTableOnly && !gisKnownPointMode && selectedPtObs && (
                    <div className="text-[10.5px] font-mono text-amber-900 bg-[#FEF9C3] border border-amber-300 rounded-lg px-2 py-0.5 truncate tabular-nums">
                      観測: HA {formatDMS(normalizeRad(selectedPtObs.haRad))} · VA{' '}
                      {formatDMS(normalizeRad(selectedPtObs.vaRad))} · SD {fmtDist(selectedPtObs.sd)}m
                      {selectedPtObs.twoFaceCheck
                        ? ` · 較差${selectedPtObs.twoFaceCheck.dHzSec}″`
                        : ''}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPtId(null)}
                  aria-label="閉じる"
                  className="min-h-[32px] px-2 rounded-lg border border-slate-300 bg-[#F6F5F0] hover:bg-slate-200 text-slate-700 text-[11px] font-bold flex items-center gap-1 shrink-0 whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>閉じる</span>
                </button>
              </div>
              <div className="overflow-y-auto overscroll-contain min-h-0 flex flex-wrap items-center gap-1.5 pt-0.5">
                {showStakedStatus && onTogglePointStaked && (
                  <button
                    type="button"
                    onClick={() => onTogglePointStaked(selectedPt, !selectedPt.staked)}
                    className={`min-h-[36px] sm:min-h-[40px] px-2 sm:px-2.5 rounded-xl border text-[11.5px] sm:text-xs font-extrabold flex items-center gap-1 whitespace-nowrap ${
                      selectedPt.staked
                        ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-700 text-white'
                        : 'bg-white hover:bg-emerald-50 border-emerald-400 text-emerald-700'
                    }`}
                  >
                    <Check className="w-4 h-4 shrink-0" />
                    <span>{selectedPt.staked ? '測設済を解除' : '測設済にする'}</span>
                  </button>
                )}
                {onOpenCameraForPoint && (
                  <button
                    type="button"
                    onClick={() => onOpenCameraForPoint(selectedPt)}
                    className="min-h-[36px] sm:min-h-[40px] px-2 sm:px-2.5 rounded-xl bg-white hover:bg-emerald-50 border border-emerald-400 text-slate-900 text-[11.5px] sm:text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <IconCadPhotoLink className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                    <span>
                      写真
                      {photos.filter(
                        (ph) => ph.pointId === selectedPt.id || ph.pointName === selectedPt.name
                      ).length > 0
                        ? `(${
                            photos.filter(
                              (ph) =>
                                ph.pointId === selectedPt.id || ph.pointName === selectedPt.name
                            ).length
                          })`
                        : ''}
                    </span>
                  </button>
                )}
                {!planeTableOnly && !gisKnownPointMode && onTurnToPoint && fromSt.hd >= 0.001 && (
                  <button
                    type="button"
                    onClick={() => triggerTurnToPoint(selectedPt)}
                    className="min-h-[36px] sm:min-h-[40px] px-2 sm:px-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[11.5px] sm:text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <IconCadTsSlew className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                    <span>TS旋回</span>
                  </button>
                )}
                {!gisKnownPointMode && (onStartLineFromPoint || showLineDrawTool) && (
                  <button
                    type="button"
                    onClick={() => {
                      const pt = selectedPt;
                      setSelectedPtId(null);
                      if (onStartLineFromPoint) {
                        onStartLineFromPoint(pt);
                      } else {
                        setInteractionMode('draw_line');
                        setDraftLineIds([pt.id]);
                      }
                    }}
                    className="min-h-[36px] sm:min-h-[40px] px-2 sm:px-2.5 rounded-xl bg-white hover:bg-sky-50 border border-sky-300 text-slate-900 text-[11.5px] sm:text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <IconCadLine className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                    <span>ここから線</span>
                  </button>
                )}
                {!gisKnownPointMode && onPlaceStructure && (
                  <button
                    type="button"
                    onClick={() => {
                      const pt = selectedPt;
                      setSelectedPtId(null);
                      onPlaceStructure({
                        kind: structureKindDraft,
                        x: pt.x,
                        y: pt.y,
                        topZ: pt.z,
                        pointId: pt.id,
                        pointName: pt.name,
                      });
                    }}
                    className="min-h-[36px] sm:min-h-[40px] px-2 sm:px-2.5 rounded-xl bg-white hover:bg-amber-50 border border-[#CA8A04] text-slate-900 text-[11.5px] sm:text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <IconCadStructure className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                    <span>構造物</span>
                  </button>
                )}
                {!planeTableOnly && !gisKnownPointMode && onMoveStationToPoint && (
                  <button
                    type="button"
                    onClick={() => onMoveStationToPoint(selectedPt)}
                    className="min-h-[36px] sm:min-h-[40px] px-2 sm:px-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[11.5px] sm:text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <IconMoveStationIllust className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                    <span>ここへ器械移動</span>
                  </button>
                )}
                {!planeTableOnly && !gisKnownPointMode && onSetAsStationPoint && (
                  <button
                    type="button"
                    onClick={() => onSetAsStationPoint(selectedPt)}
                    className="min-h-[36px] sm:min-h-[40px] px-2 sm:px-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[11.5px] sm:text-xs font-extrabold whitespace-nowrap"
                  >
                    器械点へ
                  </button>
                )}
                {!planeTableOnly && !gisKnownPointMode && onSetAsBacksightPoint && (
                  <button
                    type="button"
                    onClick={() => onSetAsBacksightPoint(selectedPt)}
                    className="min-h-[36px] sm:min-h-[40px] px-2 sm:px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11.5px] sm:text-xs font-bold whitespace-nowrap"
                  >
                    後視点へ
                  </button>
                )}
                {!planeTableOnly && !gisKnownPointMode && isSimulator && (
                  <button
                    type="button"
                    onClick={() => onMoveSimPrism(selectedPt.x, selectedPt.y)}
                    className="min-h-[36px] sm:min-h-[40px] px-2 sm:px-2.5 rounded-xl bg-[#FEF9C3] hover:bg-[#FEF08A] border border-[#CA8A04] text-slate-950 text-[11.5px] sm:text-xs font-extrabold flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                  >
                    <IconDemoMovePrism className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                    <span>プリズム移動</span>
                  </button>
                )}
              </div>
            </div>
          );
        })()}

        {/* Saved Areas Quick List Overlay */}
        {showSavedAreasPanel && savedAreas.length > 0 && (
          <div className="absolute top-12 right-2 z-30 w-64 max-w-[85vw] max-h-[55vh] rounded-xl bg-white/95 border-2 border-emerald-600 shadow-xl overflow-hidden flex flex-col text-xs">
            <div className="px-2.5 py-1.5 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-extrabold text-emerald-950 text-[11.5px]">
                  保存済み面積 ({savedAreas.length}件)
                </div>
                <div className="text-[10.5px] font-mono font-bold text-emerald-800 tabular-nums">
                  合計 {fmtArea(savedAreas.reduce((s, a) => s + a.areaM2, 0))} m² (
                  {savedAreas.reduce((s, a) => s + a.tsubo, 0).toFixed(1)}坪)
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSavedAreasPanel(false)}
                className="h-6 px-1.5 rounded border border-emerald-300 bg-white text-slate-700"
                aria-label="面積一覧を閉じる"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="overflow-y-auto divide-y divide-slate-200">
              {savedAreas.map((area) => (
                <button
                  key={area.id}
                  type="button"
                  onClick={() => focusSavedArea(area)}
                  className="w-full text-left px-2.5 py-2 hover:bg-emerald-50 transition-colors"
                >
                  <div className="font-extrabold text-slate-900 truncate">{area.name}</div>
                  <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono text-slate-700 tabular-nums mt-0.5">
                    <span className="font-bold text-emerald-800">
                      {fmtArea(area.areaM2)} m² / {area.tsubo.toFixed(1)}坪
                    </span>
                    <span className="text-slate-500">周長 {fmtDist(area.perimeter)}m</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Selected CAD Line Inspector & Color Editor Popup */}
        {selectedLineId && !selectedPt && !selectedGisFeat && (() => {
          const selLine = lines.find((l) => l.id === selectedLineId);
          if (!selLine) return null;
          return (
            <div className="absolute bottom-2 left-2 right-2 sm:right-auto sm:min-w-[320px] sm:max-w-[460px] rounded-2xl bg-white/95 border-2 border-[#EAB308] px-3 py-2.5 shadow-xl space-y-2 z-20 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-3.5 h-3.5 rounded-full border border-slate-400 shrink-0"
                    style={{
                      backgroundColor: lineStroke(selLine.style, selLine.color).stroke,
                    }}
                  />
                  <span className="font-extrabold text-slate-900 truncate">{selLine.name}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedLineId(null)}
                  className="min-h-[28px] px-2 rounded-lg border border-slate-300 bg-[#F6F5F0] text-slate-700 text-[11px] font-bold flex items-center gap-1 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>閉じる</span>
                </button>
              </div>
              {onUpdateLine && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-600">線種:</span>
                    <select
                      aria-label="結線種別を変更"
                      value={selLine.style}
                      onChange={(e) =>
                        onUpdateLine(selLine.id, {style: e.target.value as LineStyleType})
                      }
                      className="h-8 px-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-900"
                    >
                      <option value="boundary">境界線 (実線)</option>
                      <option value="road">道路線 (実線)</option>
                      <option value="center">中心線 (一点鎖線)</option>
                      <option value="structure">構造物 (実線)</option>
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-600">線色:</span>
                    {renderLineColorPicker(
                      selLine.color ?? null,
                      (c) => onUpdateLine(selLine.id, {color: c ?? undefined}),
                      false,
                      selLine.style
                    )}
                  </div>
                </div>
              )}
              <div className="flex items-center justify-end gap-1.5 pt-0.5">
                {onUpdateLine && effectiveLineColor && selLine.color !== effectiveLineColor && (
                  <button
                    type="button"
                    onClick={() => onUpdateLine(selLine.id, {color: effectiveLineColor})}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-[11px]"
                  >
                    選択中の色を適用
                  </button>
                )}
                {onDeleteLine && (
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteLine(selLine.id);
                      setSelectedLineId(null);
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-300 text-red-700 font-bold text-[11px] flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>削除</span>
                  </button>
                )}
              </div>
            </div>
          );
        })()}

        {/* GIS Feature Inspector & Known/Station/Backsight Promotion Popup */}
        {selectedGisFeat && (() => {
          const chosenCoord =
            selectedGisVertexIdx !== null && selectedGisFeat.coords[selectedGisVertexIdx]
              ? selectedGisFeat.coords[selectedGisVertexIdx]
              : selectedGisFeat.anchor;
          const attrEntries = Object.entries(selectedGisFeat.properties)
            .filter(([k, v]) => k !== '_layer' && v !== null && v !== '')
            .slice(0, 6);

          const buildPromoted = (): Omit<SurveyPoint, 'id' | 'createdAt'> =>
            gisFeatureToSurveyPoint(selectedGisFeat, {
              customName: gisPromoteName,
              customZ: parseFloat(gisPromoteZ),
              vertexIndex: selectedGisVertexIdx,
              pointType: 'control',
            });

          return (
            <div className="absolute bottom-2 left-2 right-2 sm:right-auto sm:max-w-[460px] rounded-xl bg-white/95 border-2 border-[#CA8A04] px-3 py-2.5 shadow-xl space-y-2 z-30 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-[#FEF08A] text-[#92400E] text-[10px] font-extrabold shrink-0">
                    GIS {selectedGisFeat.geometryType === 'Point' ? '点' : selectedGisFeat.geometryType === 'LineString' ? '線' : '面'}
                  </span>
                  <span className="font-extrabold text-slate-900 truncate">
                    {selectedGisFeat.name}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedGisFeat(null);
                    setSelectedGisVertexIdx(null);
                  }}
                  aria-label="閉じる"
                  className="p-1 text-slate-500 hover:text-slate-900 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Vertex Selector for Lines / Polygons */}
              {selectedGisFeat.coords.length > 1 && (
                <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={() => openGisFeaturePopup(selectedGisFeat, null)}
                    className={`px-2 py-1 rounded text-[10.5px] font-bold whitespace-nowrap border ${
                      selectedGisVertexIdx === null
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                        : 'bg-slate-50 border-slate-300 text-slate-700'
                    }`}
                  >
                    代表点
                  </button>
                  {selectedGisFeat.coords.slice(0, 20).map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => openGisFeaturePopup(selectedGisFeat, idx)}
                      className={`px-2 py-1 rounded text-[10.5px] font-bold whitespace-nowrap border ${
                        selectedGisVertexIdx === idx
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                          : 'bg-slate-50 border-slate-300 text-slate-700'
                      }`}
                    >
                      頂点{idx + 1}
                    </button>
                  ))}
                </div>
              )}

              {/* Coordinates + Editable Point Name & Z */}
              <div className="grid grid-cols-2 gap-1.5">
                <label className="block">
                  <span className="text-[10px] font-bold text-slate-500">登録点名</span>
                  <input
                    type="text"
                    value={gisPromoteName}
                    onChange={(e) => setGisPromoteName(e.target.value)}
                    className="w-full h-8 px-2 rounded border border-slate-300 bg-slate-50 font-mono font-bold text-slate-900"
                  />
                </label>
                {showElevation && (
                  <label className="block">
                    <span className="text-[10px] font-bold text-slate-500">標高 Z (m)</span>
                    <input
                      type="number"
                      step="0.001"
                      value={gisPromoteZ}
                      onChange={(e) => setGisPromoteZ(e.target.value)}
                      className="w-full h-8 px-2 rounded border border-slate-300 bg-slate-50 font-mono font-bold text-slate-900 text-right"
                    />
                  </label>
                )}
              </div>

              <div className="font-mono text-[10.5px] text-slate-600 tabular-nums bg-slate-50 rounded px-2 py-1 border border-slate-200">
                第{zone}系: X {fmtCoord(chosenCoord.x)} · Y {fmtCoord(chosenCoord.y)}
                {chosenCoord.lat !== undefined && chosenCoord.lon !== undefined && (
                  <span className="ml-2 text-slate-400">
                    ({chosenCoord.lat.toFixed(5)}, {chosenCoord.lon.toFixed(5)})
                  </span>
                )}
              </div>

              {attrEntries.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {attrEntries.map(([k, v]) => (
                    <span
                      key={k}
                      className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] text-slate-700"
                    >
                      {k}: <strong>{String(v)}</strong>
                    </span>
                  ))}
                </div>
              )}

              {/* Actions: Promote to Known Point / Station / Backsight */}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {onPromoteGisFeature && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onPromoteGisFeature(buildPromoted(), 'register');
                        setSelectedGisFeat(null);
                      }}
                      className="min-h-[36px] px-2.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-bold whitespace-nowrap"
                    >
                      既知点に登録
                    </button>
                    {!planeTableOnly && !gisKnownPointMode && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onPromoteGisFeature(buildPromoted(), 'station');
                            setSelectedGisFeat(null);
                          }}
                          className="min-h-[36px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold whitespace-nowrap"
                        >
                          器械点にする
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onPromoteGisFeature(buildPromoted(), 'backsight');
                            setSelectedGisFeat(null);
                          }}
                          className="min-h-[36px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold whitespace-nowrap"
                        >
                          後視点にする
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })()}

        {/* Map-Tap Known Point Registration Popup */}
        {gisKnownPointMode && tapKnownPtDraft && onPromoteGisFeature && (
          <div className="absolute bottom-2 left-2 right-2 sm:right-auto sm:max-w-[440px] rounded-xl bg-white/95 border-2 border-[#CA8A04] px-3 py-2.5 shadow-xl space-y-2 z-30 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-extrabold text-slate-900">
                <span className="px-1.5 py-0.5 rounded bg-[#FEF08A] text-[#92400E] text-[10px] font-extrabold">
                  既知点登録
                </span>
                <span>地図タップ座標を既知点に登録</span>
              </div>
              <button
                type="button"
                onClick={() => setTapKnownPtDraft(null)}
                aria-label="閉じる"
                className="p-1 text-slate-500 hover:text-slate-900 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className={`grid ${showElevation ? 'grid-cols-3' : 'grid-cols-2'} gap-1.5`}>
              <label className="block">
                <span className="text-[10px] font-bold text-slate-500">点名</span>
                <input
                  type="text"
                  value={tapKnownPtDraft.name}
                  onChange={(e) =>
                    setTapKnownPtDraft((prev) => (prev ? {...prev, name: e.target.value} : prev))
                  }
                  className="w-full h-8 px-2 rounded border border-slate-300 bg-slate-50 font-mono font-bold text-slate-900"
                />
              </label>
              {showElevation && (
                <label className="block">
                  <span className="text-[10px] font-bold text-slate-500">標高 Z (m)</span>
                  <input
                    type="number"
                    step="0.001"
                    value={tapKnownPtDraft.z}
                    onChange={(e) =>
                      setTapKnownPtDraft((prev) => (prev ? {...prev, z: e.target.value} : prev))
                    }
                    className="w-full h-8 px-2 rounded border border-slate-300 bg-slate-50 font-mono font-bold text-slate-900 text-right"
                  />
                </label>
              )}
              <label className="block">
                <span className="text-[10px] font-bold text-slate-500">符号</span>
                <input
                  type="text"
                  value={tapKnownPtDraft.code}
                  onChange={(e) =>
                    setTapKnownPtDraft((prev) => (prev ? {...prev, code: e.target.value} : prev))
                  }
                  className="w-full h-8 px-2 rounded border border-slate-300 bg-slate-50 font-bold text-slate-900"
                />
              </label>
            </div>

            <div className="font-mono text-[10.5px] text-slate-600 tabular-nums bg-slate-50 rounded px-2 py-1 border border-slate-200">
              第{zone}系: X {fmtCoord(tapKnownPtDraft.x)} · Y {fmtCoord(tapKnownPtDraft.y)}
              {tapKnownPtDraft.lat !== undefined && tapKnownPtDraft.lon !== undefined && (
                <span className="ml-2 text-slate-400">
                  ({tapKnownPtDraft.lat.toFixed(5)}, {tapKnownPtDraft.lon.toFixed(5)})
                </span>
              )}
            </div>

            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => setTapKnownPtDraft(null)}
                className="min-h-[36px] px-3 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 font-bold"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={!tapKnownPtDraft.name.trim()}
                onClick={() => {
                  const zNum = parseFloat(tapKnownPtDraft.z);
                  const cleanName = tapKnownPtDraft.name.trim();
                  const calc = getActiveCalc();
                  onPromoteGisFeature(
                    {
                      name: cleanName,
                      x: tapKnownPtDraft.x,
                      y: tapKnownPtDraft.y,
                      z: Number.isFinite(zNum)
                        ? calc.coordMode === 'round'
                          ? applyRule(zNum, calc.height, calc)
                          : Number(zNum.toFixed(3))
                        : 0,
                      code: tapKnownPtDraft.code.trim() || '既知点',
                      type: 'control',
                      note:
                        tapKnownPtDraft.lat !== undefined && tapKnownPtDraft.lon !== undefined
                          ? `WGS84 ${tapKnownPtDraft.lat.toFixed(6)}, ${tapKnownPtDraft.lon.toFixed(6)}`
                          : undefined,
                    },
                    'register'
                  );
                  setTapKnownPtDraft(null);
                }}
                className="min-h-[36px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] disabled:opacity-50 text-slate-950 font-extrabold"
              >
                既知点に登録
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
