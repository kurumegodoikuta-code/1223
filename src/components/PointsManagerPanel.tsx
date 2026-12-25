import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Download,
  Eye,
  EyeOff,
  FolderOutput,
  Image as ImageIcon,
  Info,
  Link2,
  Map as MapIcon,
  MoreHorizontal,
  Pencil,
  Plus,
  Route,
  Search,
  Sliders,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  BOUNDARY_MARKER_PRESETS,
  ImportSettings,
  JobPhoto,
  LINE_COLOR_PRESETS,
  LineStyleType,
  PointType,
  RawObservation,
  SurveyJob,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {PhotoEditorModal} from './PhotoEditorModal';
import {ConfirmDialog} from './ConfirmDialog';
import {ZoomablePhotoPreview} from './ZoomablePhotoPreview';
import {BatchPhotoExportModal} from './BatchPhotoExportModal';
import {TrimbleS5Driver} from '../services/trimbleS5Driver';
import {exportSinglePhoto} from '../utils/photoExport';
import {planeRectToLatLon} from '../utils/japanGeo';
import {calcAzimuthAndDist, calcPolygonArea, formatDMS} from '../utils/surveyMath';
import {
  buildStationGroups,
  formatStationChipLabel,
  RetroactiveStationEditParams,
} from '../utils/stationGroups';
import {StationRetroactiveEditModal} from './StationRetroactiveEditModal';
import {matchPointPrefixStrict} from '../utils/pointVisibility';
import {fmtArea, fmtCoord, fmtDist, fmtHeight} from '../utils/rounding';
import {ImportBatchesCard} from './ImportBatchesCard';
import {getOffsetMethodLabel, OffsetDetailBody} from './OffsetDetailViewer';

interface PointsManagerPanelProps {
  job: SurveyJob;
  coordDecimals: 3 | 4;
  boundaryMarkerPresets?: string[];
  photoOrientation?: 'landscape' | 'portrait';
  zone?: number;
  tempC?: number;
  pressureHpa?: number;
  importSettings?: ImportSettings;
  onUpdateImportSettings?: (patch: Partial<ImportSettings>) => void;
  onAddPoint: (pt: {
    name: string;
    x: number;
    y: number;
    z: number;
    code: string;
    type: PointType;
  }) => void;
  onUpdatePoint?: (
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
  ) => void;
  onDeletePoint: (id: string) => void;
  onBulkDeletePoints?: (ids: string[]) => void;
  onBulkChangePointType?: (ids: string[], type: PointType) => void;
  onDuplicatePoint?: (pt: SurveyPoint) => void;
  onDeleteObservation?: (obsId: string) => void;
  onUpdateObservation?: (
    obsId: string,
    patch: {targetName: string; code: string; boundaryMarker?: string}
  ) => void;
  onSetAsStation?: (pt: SurveyPoint) => void;
  onSetAsBacksight?: (pt: SurveyPoint) => void;
  onOpenStationSetup?: () => void;
  onOpenMap?: (pointId?: string) => void;
  onOpenExchange?: () => void;
  onOpenCamera?: () => void;
  onOpenCameraForPoint?: (pt: SurveyPoint) => void;
  onImportData?: (result: {
    points: SurveyPoint[];
    lines: SurveyLine[];
    observations?: RawObservation[];
    replaceExisting: boolean;
    source?: 'apa' | 'sima' | 'csv';
    sourceFile?: File;
  }) => void;
  onRestoreJobBackup?: (job: SurveyJob) => void;
  onDeleteImportBatch?: (batchId: string) => void;
  onToggleImportBatchVisibility?: (batchId: string) => void;
  onOpenSettingsGis?: () => void;
  onAddLine?: (line: Omit<SurveyLine, 'id'>) => void;
  onUpdateLine?: (lineId: string, patch: Partial<Omit<SurveyLine, 'id'>>) => void;
  onDeleteLine?: (lineId: string) => void;
  onDeleteRound?: (roundId: string) => void;
  onDeleteCrossSection?: (secId: string) => void;
  onDeleteInspection?: (inspId: string) => void;
  onDeleteTie?: (tieId: string) => void;
  onDeleteStructure?: (id: string) => void;
  onDeleteMemo?: (id: string) => void;
  onUpdatePhoto?: (photo: JobPhoto) => void;
  onDeletePhoto?: (photoId: string) => void;
  onEditStationGroup?: (params: RetroactiveStationEditParams) => void;
  hiddenPointIds?: string[];
  onUpdateHiddenPointIds?: (ids: string[]) => void;
  onOpenPointVisibility?: () => void;
  focusPointsSeq?: number;
  pointColorOverrides?: Record<string, string>;
  pointAlignedMetaById?: Record<
    string,
    {
      rawZ: number;
      deltaZ: number;
      alignedZ: number;
      isAligned: boolean;
      isBase: boolean;
      color: string;
      stationName?: string;
    }
  >;
}

type DataCategory = 'points' | 'lines' | 'obs' | 'special' | 'cross' | 'insp' | 'cad' | 'photos';
type SortMode = 'order' | 'name' | 'z_asc' | 'type';

export const PointsManagerPanel: React.FC<PointsManagerPanelProps> = ({
  job,
  coordDecimals,
  boundaryMarkerPresets,
  photoOrientation = 'landscape',
  zone,
  onAddPoint,
  onUpdatePoint,
  onDeletePoint,
  onDuplicatePoint,
  onDeleteObservation,
  onUpdateObservation,
  onSetAsStation,
  onSetAsBacksight,
  onOpenMap,
  onOpenCamera,
  onOpenCameraForPoint,
  onAddLine,
  onUpdateLine,
  onDeleteLine,
  onDeleteRound,
  onDeleteCrossSection,
  onDeleteInspection,
  onDeleteTie,
  onDeleteStructure,
  onDeleteMemo,
  onUpdatePhoto,
  onDeletePhoto,
  onEditStationGroup,
  hiddenPointIds = [],
  onUpdateHiddenPointIds,
  onOpenPointVisibility,
  onOpenSettingsGis,
  focusPointsSeq,
  pointColorOverrides,
  pointAlignedMetaById,
  onDeleteImportBatch,
  onToggleImportBatchVisibility,
}) => {
  const isLandscapePref = photoOrientation !== 'portrait';
  const activeBoundaryMarkerPresets =
    boundaryMarkerPresets && boundaryMarkerPresets.length > 0
      ? boundaryMarkerPresets
      : [...BOUNDARY_MARKER_PRESETS];
  const activeZone = zone ?? job.zone ?? 2;
  const [category, setCategory] = useState<DataCategory>('points');
  const [obsSubMode, setObsSubMode] = useState<'single' | 'rounds' | 'resection'>('single');
  const [crossSubMode, setCrossSubMode] = useState<'sections' | 'obs'>('sections');
  const [pointSourceFilter, setPointSourceFilter] = useState<'all' | 'regular' | 'cross'>('all');
  const [crossStationFilterKey, setCrossStationFilterKey] = useState<string>('all');

  useEffect(() => {
    if (!focusPointsSeq) return;
    setCategory('points');
    setVisibilityFilter('all');
  }, [focusPointsSeq]);

  // Coordinates filtering, sorting & minimize toggles
  const [showPointTools, setShowPointTools] = useState(false);
  const [expandedPointId, setExpandedPointId] = useState<string | null>(null);
  const [showObsTools, setShowObsTools] = useState(false);
  const [collapsedObsStationKeys, setCollapsedObsStationKeys] = useState<string[]>([]);
  const [filterType, setFilterType] = useState<'all' | PointType>('all');
  const [visibilityFilter, setVisibilityFilter] = useState<'visible' | 'hidden' | 'all'>('all');
  const [prefixFilter, setPrefixFilter] = useState<string>('');
  const [stationFilterKey, setStationFilterKey] = useState<string>('all');
  const [obsGroupByStation, setObsGroupByStation] = useState<boolean>(true);
  const [searchText, setSearchText] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('order');
  const [hideHashPoints, setHideHashPoints] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('s5_points_hide_hash_v1') === '1';
    } catch {
      return false;
    }
  });
  const handleToggleHideHashPoints = () => {
    setHideHashPoints((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('s5_points_hide_hash_v1', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Add / Edit / Detail Point state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newX, setNewX] = useState('');
  const [newY, setNewY] = useState('');
  const [newZ, setNewZ] = useState('0.000');
  const [newCode, setNewCode] = useState('境界');
  const [newType, setNewType] = useState<PointType>('stakeout');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editX, setEditX] = useState('');
  const [editY, setEditY] = useState('');
  const [editZ, setEditZ] = useState('');
  const [editCode, setEditCode] = useState('');
  const [editBoundaryMarker, setEditBoundaryMarker] = useState('');
  const [editType, setEditType] = useState<PointType>('stakeout');

  const [detailPoint, setDetailPoint] = useState<SurveyPoint | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    description: string;
    onConfirm: () => void;
  } | null>(null);

  // Line / Route creation & 測点確認 modal
  const [showAddLine, setShowAddLine] = useState(false);
  const [newLineName, setNewLineName] = useState('');
  const [newLineStyle, setNewLineStyle] = useState<LineStyleType>('boundary');
  const [newLineColor, setNewLineColor] = useState<string | null>(null);
  const [newLinePtIds, setNewLinePtIds] = useState<string[]>([]);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [editLineName, setEditLineName] = useState('');
  const [editLineStyle, setEditLineStyle] = useState<LineStyleType>('boundary');
  const [editLineColor, setEditLineColor] = useState<string | null>(null);
  const [inspectLine, setInspectLine] = useState<SurveyLine | null>(null);

  // Observation editing / Round / CrossSection expansion
  const [editingObsId, setEditingObsId] = useState<string | null>(null);
  const [editObsName, setEditObsName] = useState('');
  const [editObsCode, setEditObsCode] = useState('');
  const [editObsBoundaryMarker, setEditObsBoundaryMarker] = useState('');
  const [expandedRoundId, setExpandedRoundId] = useState<string | null>(null);
  const [editingStationGroupKey, setEditingStationGroupKey] = useState<string | null>(null);
  const [expandedCrossId, setExpandedCrossId] = useState<string | null>(null);

  // Photo preview & editor state
  const [previewPhoto, setPreviewPhoto] = useState<JobPhoto | null>(null);
  const [previewFullscreen, setPreviewFullscreen] = useState(false);
  const [editingPhoto, setEditingPhoto] = useState<JobPhoto | null>(null);
  const [photoBatchExportOpen, setPhotoBatchExportOpen] = useState(false);

  useEffect(() => {
    if (!previewPhoto) {
      setPreviewFullscreen(false);
    }
  }, [previewPhoto]);

  const photoLandscapeActive =
    isLandscapePref && ((Boolean(previewPhoto) && previewFullscreen) || Boolean(editingPhoto));
  useEffect(() => {
    const bridge = TrimbleS5Driver.getAndroidBridge();
    if (photoLandscapeActive) {
      bridge?.setCameraLandscapeMode?.(true);
      try {
        const ori = window.screen?.orientation as
          | (ScreenOrientation & {lock?: (o: string) => Promise<void>})
          | undefined;
        ori?.lock?.('landscape')?.catch(() => {});
      } catch {
        // ignore unsupported browser orientation lock
      }
    } else {
      bridge?.setCameraLandscapeMode?.(false);
      try {
        window.screen?.orientation?.unlock?.();
      } catch {
        // ignore
      }
    }
    return () => {
      bridge?.setCameraLandscapeMode?.(false);
      try {
        window.screen?.orientation?.unlock?.();
      } catch {
        // ignore
      }
    };
  }, [photoLandscapeActive]);

  // Notice banner
  const [notice, setNotice] = useState<{text: string; kind?: 'ok' | 'warn'; showMapLink?: boolean} | null>(
    null
  );

  useEffect(() => {
    const handleBack = (e: Event) => {
      if (editingPhoto) {
        // PhotoEditorModal handles s5-android-back in capture phase to undo step-by-step
        return;
      } else if (photoBatchExportOpen) {
        e.preventDefault();
        setPhotoBatchExportOpen(false);
      } else if (previewPhoto) {
        e.preventDefault();
        if (previewFullscreen) {
          setPreviewFullscreen(false);
        } else {
          setPreviewPhoto(null);
        }
      } else if (detailPoint) {
        e.preventDefault();
        setDetailPoint(null);
      } else if (inspectLine) {
        e.preventDefault();
        setInspectLine(null);
      } else if (showAddLine) {
        e.preventDefault();
        setShowAddLine(false);
      } else if (showAddForm) {
        e.preventDefault();
        setShowAddForm(false);
      } else if (editingId) {
        e.preventDefault();
        setEditingId(null);
      }
    };
    window.addEventListener('s5-android-back', handleBack);
    return () => window.removeEventListener('s5-android-back', handleBack);
  }, [
    editingPhoto,
    photoBatchExportOpen,
    previewFullscreen,
    previewPhoto,
    detailPoint,
    inspectLine,
    showAddLine,
    showAddForm,
    editingId,
  ]);

  const rounds = job.rounds ?? [];
  const crossSections = job.crossSections ?? [];
  const structures = job.structures ?? [];
  const memos = job.memos ?? [];
  const resectionObs = job.station.resectionObs ?? [];

  const showNotice = (text: string, kind: 'ok' | 'warn' = 'ok', showMapLink = false) => {
    setNotice({text, kind, showMapLink});
  };

  const typeLabel = (t: PointType) => {
    switch (t) {
      case 'station':
        return '器械点';
      case 'backsight':
        return '後視点';
      case 'control':
        return '基準点';
      case 'stakeout':
        return '測設点';
      case 'measured':
        return '観測点';
      case 'cross_section':
        return '横断点';
    }
  };

  const lineStyleLabel = (s: LineStyleType) => {
    switch (s) {
      case 'boundary':
        return '境界';
      case 'road':
        return '道路端';
      case 'center':
        return '中心線';
      case 'structure':
        return '構造物';
    }
  };

  const pointById = useMemo(() => new Map(job.points.map((p) => [p.id, p])), [job.points]);

  const hiddenIdSet = useMemo(() => new Set(hiddenPointIds), [hiddenPointIds]);
  const visiblePointList = useMemo(
    () => job.points.filter((p) => !hiddenIdSet.has(p.id)),
    [job.points, hiddenIdSet]
  );
  const hiddenCount = job.points.length - visiblePointList.length;

  const togglePointVisibility = (pointId: string) => {
    if (!onUpdateHiddenPointIds) return;
    const next = new Set(hiddenIdSet);
    if (next.has(pointId)) {
      next.delete(pointId);
    } else {
      next.add(pointId);
    }
    onUpdateHiddenPointIds(Array.from(next));
  };

  const setBatchVisibility = (ids: string[], visible: boolean) => {
    if (!onUpdateHiddenPointIds || ids.length === 0) return;
    const next = new Set(hiddenIdSet);
    for (const id of ids) {
      if (visible) next.delete(id);
      else next.add(id);
    }
    onUpdateHiddenPointIds(Array.from(next));
    showNotice(
      `${ids.length}点を図面・一覧で「${visible ? '表示' : '非表示'}」に変更しました`
    );
  };

  const {
    crossObsIdSet,
    crossPointIdSet,
    regularObservations,
    crossSectionObservations,
    regularPoints,
    crossSectionPoints,
  } = useMemo(() => {
    const csSamplePtIds = new Set<string>();
    const unlinkedSamples: Array<{name: string; x: number; y: number}> = [];
    for (const rec of crossSections) {
      for (const s of rec.samples ?? []) {
        if (s.pointId) {
          csSamplePtIds.add(s.pointId);
        } else if (s.pointName && Number.isFinite(s.x) && Number.isFinite(s.y)) {
          unlinkedSamples.push({name: s.pointName, x: s.x, y: s.y});
        }
      }
    }

    const csObsIds = new Set<string>();
    const csPtIds = new Set<string>(csSamplePtIds);
    const regObs: RawObservation[] = [];
    const csObs: RawObservation[] = [];

    for (const obs of job.observations) {
      const isCross =
        obs.source === 'cross_section' || (obs.pointId ? csSamplePtIds.has(obs.pointId) : false);
      if (isCross) {
        csObsIds.add(obs.id);
        if (obs.pointId) csPtIds.add(obs.pointId);
        csObs.push(obs);
      } else {
        regObs.push(obs);
      }
    }

    const regPts: SurveyPoint[] = [];
    const csPts: SurveyPoint[] = [];
    for (const p of job.points) {
      const isCross =
        p.type === 'cross_section' ||
        p.source === 'cross_section' ||
        csPtIds.has(p.id) ||
        (p.type === 'measured' &&
          unlinkedSamples.some(
            (s) => s.name === p.name && Math.hypot(p.x - s.x, p.y - s.y) < 0.005
          ));
      if (isCross) {
        csPtIds.add(p.id);
        csPts.push(p);
      } else {
        regPts.push(p);
      }
    }

    return {
      crossObsIdSet: csObsIds,
      crossPointIdSet: csPtIds,
      regularObservations: regObs,
      crossSectionObservations: csObs,
      regularPoints: regPts,
      crossSectionPoints: csPts,
    };
  }, [crossSections, job.observations, job.points]);

  const effectivePointSourceFilter: 'all' | 'regular' | 'cross' =
    crossSectionPoints.length === 0 ? 'all' : pointSourceFilter;

  const stationGroups = useMemo(
    () =>
      buildStationGroups({
        station: job.station,
        stationHistory: job.stationHistory,
        observations: job.observations,
        rounds,
        crossSections,
        points: job.points,
      }),
    [job.station, job.stationHistory, job.observations, rounds, crossSections, job.points]
  );

  const regularStationGroups = useMemo(
    () =>
      stationGroups.map((g) => ({
        ...g,
        observations: g.observations.filter((o) => !crossObsIdSet.has(o.id)),
      })),
    [stationGroups, crossObsIdSet]
  );

  const crossStationGroups = useMemo(
    () =>
      stationGroups
        .map((g) => ({
          ...g,
          observations: g.observations.filter((o) => crossObsIdSet.has(o.id)),
        }))
        .filter((g) => g.observations.length > 0),
    [stationGroups, crossObsIdSet]
  );

  const pointStationGroups = useMemo(
    () => stationGroups.filter((g) => g.points.length > 0),
    [stationGroups]
  );

  const obsStationGroups = useMemo(
    () => regularStationGroups.filter((g) => g.observations.length + g.rounds.length > 0),
    [regularStationGroups]
  );

  const pointTypeCounts = useMemo(() => {
    const counts: Record<PointType, number> = {
      control: 0,
      station: 0,
      backsight: 0,
      stakeout: 0,
      measured: 0,
      cross_section: 0,
    };
    for (const p of job.points) {
      const effType: PointType = crossPointIdSet.has(p.id) ? 'cross_section' : p.type;
      counts[effType] = (counts[effType] ?? 0) + 1;
    }
    return counts;
  }, [job.points, crossPointIdSet]);

  const effectiveFilterType: 'all' | PointType =
    filterType !== 'all' && (pointTypeCounts[filterType] ?? 0) === 0 ? 'all' : filterType;

  const effectiveVisibilityFilter: 'visible' | 'hidden' | 'all' =
    hiddenCount === 0 ? 'all' : visibilityFilter;

  const specialObservations = useMemo(
    () => job.observations.filter((o) => Boolean(o.offsetDetail)),
    [job.observations]
  );

  const visibleCategoryTabs = useMemo(() => {
    const linesCount = job.lines.length + (job.alignmentRoute ? 1 : 0);
    const obsTotalCount = regularObservations.length + rounds.length + resectionObs.length;
    const inspTotalCount = job.inspections.length + job.tieHistory.length;
    const cadTotalCount = structures.length + memos.length;
    const hasCross = crossSections.length > 0 || crossSectionObservations.length > 0;
    const crossBadge =
      crossSections.length > 0 && crossSectionObservations.length > 0
        ? `${crossSections.length}断面·${crossSectionObservations.length}点`
        : crossSections.length > 0
        ? `${crossSections.length}断面`
        : `${crossSectionObservations.length}点`;
    const tabs: Array<{id: DataCategory; label: string}> = [
      {
        id: 'points',
        label:
          hiddenCount > 0
            ? `座標 (${visiblePointList.length}/${job.points.length})`
            : job.points.length > 0
            ? `座標 (${job.points.length})`
            : '座標',
      },
    ];
    if (linesCount > 0) tabs.push({id: 'lines', label: `路線・画地 (${linesCount})`});
    if (obsTotalCount > 0) tabs.push({id: 'obs', label: `観測野帳 (${obsTotalCount})`});
    if (specialObservations.length > 0) {
      tabs.push({id: 'special', label: `特殊観測 (${specialObservations.length})`});
    }
    if (hasCross) tabs.push({id: 'cross', label: `縦横断 (${crossBadge})`});
    if (inspTotalCount > 0) tabs.push({id: 'insp', label: `検測・辺長 (${inspTotalCount})`});
    if (cadTotalCount > 0) tabs.push({id: 'cad', label: `図面・構造物 (${cadTotalCount})`});
    if (job.photos.length > 0) tabs.push({id: 'photos', label: `写真 (${job.photos.length})`});
    return tabs;
  }, [
    hiddenCount,
    visiblePointList.length,
    job.points.length,
    job.lines.length,
    job.alignmentRoute,
    regularObservations.length,
    specialObservations.length,
    rounds.length,
    resectionObs.length,
    crossSections.length,
    crossSectionObservations.length,
    job.inspections.length,
    job.tieHistory.length,
    structures.length,
    memos.length,
    job.photos.length,
  ]);

  const effectiveCategory: DataCategory = visibleCategoryTabs.some((t) => t.id === category)
    ? category
    : 'points';

  const visibleObsSubModes = useMemo(() => {
    const modes: Array<{id: 'single' | 'rounds' | 'resection'; label: string}> = [];
    if (regularObservations.length > 0) {
      modes.push({id: 'single', label: `単回/放射 (${regularObservations.length})`});
    }
    if (rounds.length > 0) {
      modes.push({id: 'rounds', label: `対回野帳 (${rounds.length})`});
    }
    if (resectionObs.length > 0) {
      modes.push({id: 'resection', label: `後方交会 (${resectionObs.length})`});
    }
    return modes;
  }, [regularObservations.length, rounds.length, resectionObs.length]);

  const effectiveObsSubMode: 'single' | 'rounds' | 'resection' = visibleObsSubModes.some(
    (m) => m.id === obsSubMode
  )
    ? obsSubMode
    : visibleObsSubModes[0]?.id ?? 'single';

  const visibleCrossSubModes = useMemo(() => {
    const modes: Array<{id: 'sections' | 'obs'; label: string}> = [];
    if (crossSections.length > 0) {
      modes.push({id: 'sections', label: `断面 (${crossSections.length})`});
    }
    if (crossSectionObservations.length > 0) {
      modes.push({id: 'obs', label: `観測データ (${crossSectionObservations.length})`});
    }
    return modes;
  }, [crossSections.length, crossSectionObservations.length]);

  const effectiveCrossSubMode: 'sections' | 'obs' = visibleCrossSubModes.some(
    (m) => m.id === crossSubMode
  )
    ? crossSubMode
    : visibleCrossSubModes[0]?.id ?? 'sections';

  const activeCrossStationFilterKey = useMemo(() => {
    if (crossStationFilterKey === 'all') return 'all';
    return crossStationGroups.some((g) => g.key === crossStationFilterKey)
      ? crossStationFilterKey
      : 'all';
  }, [crossStationFilterKey, crossStationGroups]);

  const toggleObsStationCollapse = (key: string) => {
    setCollapsedObsStationKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const activeStationFilterKey = useMemo(() => {
    if (stationFilterKey === 'all') return 'all';
    return stationGroups.some((g) => g.key === stationFilterKey) ? stationFilterKey : 'all';
  }, [stationFilterKey, stationGroups]);

  const activeStationPointIds = useMemo(() => {
    if (activeStationFilterKey === 'all') return null;
    const grp = stationGroups.find((g) => g.key === activeStationFilterKey);
    return new Set(grp?.points.map((p) => p.id) ?? []);
  }, [activeStationFilterKey, stationGroups]);

  const hashPointCount = useMemo(
    () => job.points.filter((pt) => pt.name.includes('#') || pt.name.includes('＃')).length,
    [job.points]
  );

  const activeFilterCount = useMemo(() => {
    let cnt = 0;
    if (sortMode !== 'order') cnt++;
    if (effectivePointSourceFilter !== 'all') cnt++;
    if (effectiveFilterType !== 'all') cnt++;
    if (activeStationFilterKey !== 'all') cnt++;
    if (prefixFilter.trim()) cnt++;
    if (effectiveVisibilityFilter !== 'all') cnt++;
    if (hideHashPoints) cnt++;
    return cnt;
  }, [
    sortMode,
    effectivePointSourceFilter,
    effectiveFilterType,
    activeStationFilterKey,
    prefixFilter,
    effectiveVisibilityFilter,
    hideHashPoints,
  ]);

  const filteredPoints = useMemo(() => {
    const base = job.points.filter((pt) => {
      if (effectivePointSourceFilter === 'regular' && crossPointIdSet.has(pt.id)) return false;
      if (effectivePointSourceFilter === 'cross' && !crossPointIdSet.has(pt.id)) return false;
      if (hideHashPoints && (pt.name.includes('#') || pt.name.includes('＃'))) return false;
      if (effectiveVisibilityFilter === 'visible' && hiddenIdSet.has(pt.id)) return false;
      if (effectiveVisibilityFilter === 'hidden' && !hiddenIdSet.has(pt.id)) return false;
      const effType: PointType = crossPointIdSet.has(pt.id) ? 'cross_section' : pt.type;
      if (effectiveFilterType !== 'all' && effType !== effectiveFilterType) return false;
      if (activeStationPointIds && !activeStationPointIds.has(pt.id)) return false;
      if (prefixFilter.trim() && !matchPointPrefixStrict(pt.name, prefixFilter)) return false;
      if (searchText.trim()) {
        const q = searchText.toLowerCase();
        return (
          pt.name.toLowerCase().includes(q) ||
          pt.code.toLowerCase().includes(q) ||
          (pt.boundaryMarker || '').toLowerCase().includes(q) ||
          (pt.note || '').toLowerCase().includes(q) ||
          (pt.stationName || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
    if (sortMode === 'order') return base;
    const copy = [...base];
    if (sortMode === 'name') {
      copy.sort((a, b) => a.name.localeCompare(b.name, 'ja', {numeric: true}));
    } else if (sortMode === 'z_asc') {
      copy.sort((a, b) => a.z - b.z);
    } else if (sortMode === 'type') {
      copy.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name, 'ja'));
    }
    return copy;
  }, [
    job.points,
    effectivePointSourceFilter,
    crossPointIdSet,
    hideHashPoints,
    effectiveVisibilityFilter,
    hiddenIdSet,
    effectiveFilterType,
    activeStationPointIds,
    prefixFilter,
    searchText,
    sortMode,
  ]);

  const [visiblePointLimit, setVisiblePointLimit] = useState(150);
  useEffect(() => {
    setVisiblePointLimit(150);
  }, [
    effectivePointSourceFilter,
    hideHashPoints,
    effectiveVisibilityFilter,
    effectiveFilterType,
    activeStationFilterKey,
    prefixFilter,
    searchText,
    sortMode,
  ]);

  const handleToggleAllFilteredVisibility = () => {
    const fIds = filteredPoints.map((p) => p.id);
    if (fIds.length === 0) return;
    const allVisible = fIds.every((id) => !hiddenIdSet.has(id));
    setBatchVisibility(fIds, !allVisible);
  };

  const handleCreatePoint = (e: React.FormEvent) => {
    e.preventDefault();
    const x = parseFloat(newX);
    const y = parseFloat(newY);
    const z = parseFloat(newZ) || 0;
    if (!newName.trim() || Number.isNaN(x) || Number.isNaN(y)) return;
    onAddPoint({
      name: newName.trim(),
      x,
      y,
      z,
      code: newCode.trim() || '手入力',
      type: newType,
    });
    showNotice(`座標点「${newName.trim()}」を登録しました`);
    setNewName('');
    setNewX('');
    setNewY('');
    setNewZ('0.000');
    setShowAddForm(false);
  };

  const handleDuplicate = (pt: SurveyPoint) => {
    if (onDuplicatePoint) {
      onDuplicatePoint(pt);
      showNotice(`${pt.name} を複写しました`);
      return;
    }
    onAddPoint({
      name: `${pt.name}_copy`,
      x: pt.x,
      y: pt.y,
      z: pt.z,
      code: pt.code,
      type: pt.type,
    });
    showNotice(`${pt.name}_copy を作成しました`);
  };

  // Route / Line 測点確認 calculation
  const inspectLineStats = useMemo(() => {
    if (!inspectLine) return null;
    const resolvedPts: SurveyPoint[] =
      inspectLine.pointIds.length >= 2
        ? inspectLine.pointIds
            .map((id) => pointById.get(id))
            .filter((p): p is SurveyPoint => !!p)
        : (inspectLine.coords ?? []).map((c, i) => ({
            id: `${inspectLine.id}_v_${i}`,
            name: `頂点${i + 1}`,
            x: c.x,
            y: c.y,
            z: 0,
            code: 'CAD作図',
            type: 'measured',
            createdAt: '',
          }));
    const pts = resolvedPts;
    let cumDist = 0;
    const rows = pts.map((pt, idx) => {
      let legDist = 0;
      let azRad: number | null = null;
      if (idx > 0) {
        const prev = pts[idx - 1];
        const res = calcAzimuthAndDist(prev.x, prev.y, prev.z, pt.x, pt.y, pt.z);
        legDist = res.hd;
        azRad = res.azimuthRad;
        cumDist += legDist;
      }
      return {pt, legDist, cumDist, azRad};
    });
    const area = pts.length >= 3 ? calcPolygonArea(pts) : null;
    return {pts, rows, totalLength: cumDist, area};
  }, [inspectLine, pointById]);

  const handleCreateLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddLine || newLinePtIds.length < 2) return;
    const name = newLineName.trim() || `路線_${job.lines.length + 1}`;
    onAddLine({
      name,
      style: newLineStyle,
      color: newLineColor ?? undefined,
      pointIds: newLinePtIds,
    });
    setNewLineName('');
    setNewLineColor(null);
    setNewLinePtIds([]);
    setShowAddLine(false);
    showNotice(`結線「${name}」(${newLinePtIds.length}点) を登録しました`);
  };

  return (
    <div className="h-full flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* Compact Top Header */}
      <div className="bg-white border-b border-slate-200 px-3 py-1.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-extrabold text-slate-900 shrink-0">データ管理</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => onOpenPointVisibility?.()}
              className="text-[10px] px-2 py-1 rounded bg-amber-100 hover:bg-amber-200 border border-[#CA8A04] text-[#92400E] font-extrabold shrink-0 flex items-center gap-1"
            >
              <EyeOff className="w-3 h-3" />
              <span>除外 {hiddenCount}点</span>
            </button>
          )}
          {onOpenMap && (
            <button
              type="button"
              onClick={() => onOpenMap()}
              title="現在表示中の座標点を図面で確認"
              className="text-[10.5px] px-2 py-1 rounded bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold shrink-0 flex items-center gap-1"
            >
              <MapIcon className="w-3 h-3" />
              <span>図面で確認</span>
            </button>
          )}
        </div>
      </div>

      {/* Content Body + Floating Notice Overlay */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
        {notice && (
          <div
            className={`absolute top-2 left-2.5 right-2.5 z-30 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs font-bold shadow-lg ${
              notice.kind === 'warn'
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-emerald-50 border-emerald-300 text-emerald-800'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {notice.kind === 'warn' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              )}
              <span className="break-words">{notice.text}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
              {notice.showMapLink && onOpenPointVisibility && (
                <button
                  type="button"
                  onClick={onOpenPointVisibility}
                  className="min-h-[30px] px-2.5 rounded bg-white border border-[#CA8A04] text-[#92400E] text-[11px] font-extrabold flex items-center gap-1"
                >
                  <Eye className="w-3 h-3" />
                  <span>表示点を選択</span>
                </button>
              )}
              {notice.showMapLink && onOpenMap && (
                <button
                  type="button"
                  onClick={() => onOpenMap()}
                  className="min-h-[30px] px-2.5 rounded bg-[#FACC15] border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold flex items-center gap-1"
                >
                  <MapIcon className="w-3 h-3" />
                  <span>図面で確認</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="通知を閉じる"
                className="p-0.5 text-slate-500 hover:text-slate-900"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

      {/* ==================== データ管理 ==================== */}
      <>
          {/* Category Tabs (only non-zero categories; hidden if only 座標 exists) */}
          {visibleCategoryTabs.length > 1 && (
            <div className="bg-slate-100 border-b border-slate-200 px-2 py-1 flex items-center gap-1.5 overflow-x-auto shrink-0">
              {visibleCategoryTabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setCategory(t.id)}
                  className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-bold whitespace-nowrap border ${
                    effectiveCategory === t.id
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-1.5 sm:p-2 space-y-1 sm:space-y-2 text-xs">
            {/* ---------- 座標タブ ---------- */}
            {effectiveCategory === 'points' && (
              <>
                {/* Compact 1-Row Primary Toolbar */}
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                      placeholder="点名・コード検索"
                      className="w-full h-8 pl-8 pr-6 rounded-lg border border-slate-300 bg-white text-slate-900 text-xs placeholder:text-slate-400"
                    />
                    {searchText && (
                      <button
                        type="button"
                        onClick={() => setSearchText('')}
                        aria-label="検索をクリア"
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddForm((v) => !v)}
                    className={`h-8 px-2.5 rounded-lg border font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0 ${
                      showAddForm
                        ? 'bg-amber-200 border-[#CA8A04] text-slate-950'
                        : 'bg-[#FACC15] hover:bg-[#EAB308] border-[#CA8A04] text-slate-950'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>登録</span>
                  </button>
                  {(hashPointCount > 0 || hideHashPoints) && (
                    <button
                      type="button"
                      aria-pressed={hideHashPoints}
                      onClick={handleToggleHideHashPoints}
                      title="点名に # / ＃ が付く点を非表示"
                      className={`h-8 px-2 rounded-lg border font-extrabold text-[11px] flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        hideHashPoints
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
                      }`}
                    >
                      {hideHashPoints ? (
                        <EyeOff className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Eye className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                      )}
                      <span>#非表示</span>
                      {hashPointCount > 0 && (
                        <span
                          className={`text-[10px] font-mono ${
                            hideHashPoints ? 'text-amber-300' : 'text-slate-400'
                          }`}
                        >
                          ({hashPointCount})
                        </span>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowPointTools((v) => !v)}
                    aria-expanded={showPointTools}
                    className={`h-8 px-2.5 rounded-lg border font-bold flex items-center gap-1 whitespace-nowrap shrink-0 ${
                      showPointTools || activeFilterCount > 0
                        ? 'bg-amber-50 border-[#CA8A04] text-[#92400E]'
                        : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
                    }`}
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    <span>絞込</span>
                    {activeFilterCount > 0 && (
                      <span className="px-1 rounded bg-[#FACC15] text-slate-950 text-[10px] font-extrabold leading-tight">
                        {activeFilterCount}
                      </span>
                    )}
                    {showPointTools ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {/* Source split: すべて | 観測・既知点 | 縦横断 (only shown when cross-section points exist) */}
                {crossSectionPoints.length > 0 && (
                  <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    {(
                      [
                        {id: 'all', label: `すべて (${job.points.length})`},
                        {id: 'regular', label: `観測・既知点 (${regularPoints.length})`},
                        {id: 'cross', label: `縦横断 (${crossSectionPoints.length})`},
                      ] as const
                    ).map((sf) => (
                      <button
                        key={sf.id}
                        type="button"
                        onClick={() => setPointSourceFilter(sf.id)}
                        className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-bold whitespace-nowrap border shrink-0 transition-colors ${
                          effectivePointSourceFilter === sf.id
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {sf.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Collapsible / Minimizable Filter & Tools Drawer */}
                {showPointTools && (
                  <div className="bg-white rounded-lg border border-slate-300 p-2 space-y-2 shadow-2xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="flex items-center gap-1">
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <select
                          aria-label="並び順"
                          value={sortMode}
                          onChange={(e) => setSortMode(e.target.value as SortMode)}
                          className="h-8 px-2 rounded-lg border border-slate-300 bg-slate-50 text-slate-800 text-[11px] font-bold"
                        >
                          <option value="order">登録順</option>
                          <option value="name">点名順</option>
                          <option value="type">種別順</option>
                        </select>
                      </div>
                      {onUpdateHiddenPointIds && (
                        <button
                          type="button"
                          onClick={handleToggleAllFilteredVisibility}
                          className="h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-700 text-[11px] font-bold flex items-center gap-1 whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5 text-[#CA8A04]" />
                          <span>
                            {filteredPoints.length > 0 &&
                            filteredPoints.every((p) => !hiddenIdSet.has(p.id))
                              ? '全非表示'
                              : '全表示'}
                          </span>
                        </button>
                      )}
                      {onOpenPointVisibility && (
                        <button
                          type="button"
                          onClick={onOpenPointVisibility}
                          className={`h-8 px-2.5 rounded-lg border font-extrabold text-[11px] flex items-center gap-1 whitespace-nowrap ${
                            hiddenCount > 0
                              ? 'bg-amber-100 hover:bg-amber-200 border-[#CA8A04] text-[#92400E]'
                              : 'bg-slate-50 hover:bg-slate-100 border-slate-300 text-slate-800'
                          }`}
                        >
                          {hiddenCount > 0 ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5 text-[#B45309]" />
                          )}
                          <span>表示点選択</span>
                        </button>
                      )}
                      {onOpenMap && (
                        <button
                          type="button"
                          onClick={() => onOpenMap()}
                          className="h-8 px-2.5 rounded-lg bg-[#FEF9C3] hover:bg-amber-200 border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap"
                        >
                          <MapIcon className="w-3.5 h-3.5 text-[#92400E]" />
                          <span>表示点を図面で確認</span>
                        </button>
                      )}
                      <button
                        type="button"
                        aria-pressed={hideHashPoints}
                        onClick={handleToggleHideHashPoints}
                        className={`h-8 px-2.5 rounded-lg border text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap ${
                          hideHashPoints
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-slate-50 hover:bg-slate-100 border-slate-300 text-slate-800'
                        }`}
                      >
                        {hideHashPoints ? (
                          <EyeOff className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Eye className="w-3.5 h-3.5 shrink-0 text-slate-600" />
                        )}
                        <span>#付き点を非表示 ({hashPointCount})</span>
                      </button>
                    </div>

                    {/* Visibility Strip (only shown when hidden points exist) */}
                    {hiddenCount > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="flex items-center gap-1 bg-slate-200/70 p-0.5 rounded-lg border border-slate-300">
                          {(
                            [
                              {id: 'visible', label: `表示中 (${visiblePointList.length})`},
                              {id: 'hidden', label: `非表示 (${hiddenCount})`},
                              {id: 'all', label: `すべて (${job.points.length})`},
                            ] as const
                          ).map((vf) => (
                            <button
                              key={vf.id}
                              type="button"
                              onClick={() => setVisibilityFilter(vf.id)}
                              className={`min-h-[26px] px-2 rounded-md border text-[10.5px] font-bold whitespace-nowrap ${
                                effectiveVisibilityFilter === vf.id
                                  ? 'bg-white text-slate-950 shadow-2xs border-slate-300'
                                  : 'border-transparent text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {vf.label}
                            </button>
                          ))}
                        </div>
                        {onUpdateHiddenPointIds && (
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateHiddenPointIds([]);
                              setVisibilityFilter('all');
                              showNotice('すべての座標点を表示に戻しました');
                            }}
                            className="min-h-[26px] px-2 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[#92400E] text-[10.5px] font-extrabold whitespace-nowrap"
                          >
                            すべて表示に戻す
                          </button>
                        )}
                      </div>
                    )}

                    {/* Strict Prefix Filter */}
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10.5px] font-extrabold text-slate-600 shrink-0">
                        接頭辞:
                      </span>
                      <input
                        type="text"
                        value={prefixFilter}
                        onChange={(e) => setPrefixFilter(e.target.value)}
                        placeholder="例: G / GT (G≠GT)"
                        className="flex-1 min-w-0 h-8 px-2 rounded-lg border border-slate-300 bg-slate-50 font-mono text-[11px] font-bold text-slate-900 placeholder:text-slate-400"
                      />
                      {prefixFilter && (
                        <button
                          type="button"
                          onClick={() => setPrefixFilter('')}
                          aria-label="接頭辞絞込を解除"
                          className="h-8 px-1.5 rounded-lg border border-slate-300 bg-white text-slate-500 hover:text-slate-900"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Point Type Filter Chips (hide 0-count types; hide row if <2 types exist) */}
                    {(() => {
                      const activeTypes = (
                        [
                          {id: 'control', label: '基準点'},
                          {id: 'station', label: '器械点'},
                          {id: 'backsight', label: '後視点'},
                          {id: 'stakeout', label: '測設点'},
                          {id: 'measured', label: '観測点'},
                          {id: 'cross_section', label: '横断点'},
                        ] as const
                      ).filter((f) => pointTypeCounts[f.id] > 0);
                      if (activeTypes.length < 2) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setFilterType('all')}
                            className={`min-h-[28px] px-2 rounded-md text-[10.5px] font-bold whitespace-nowrap border ${
                              effectiveFilterType === 'all'
                                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                : 'bg-slate-50 border-slate-200 text-slate-700'
                            }`}
                          >
                            すべて
                          </button>
                          {activeTypes.map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setFilterType(f.id)}
                              className={`min-h-[28px] px-2 rounded-md text-[10.5px] font-bold whitespace-nowrap border ${
                                effectiveFilterType === f.id
                                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                  : 'bg-slate-50 border-slate-200 text-slate-700'
                              }`}
                            >
                              {f.label} ({pointTypeCounts[f.id]})
                            </button>
                          ))}
                        </div>
                      );
                    })()}

                    {/* Station Filter Chips (only stations with >0 points) */}
                    {pointStationGroups.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[10.5px] font-extrabold text-slate-600 shrink-0">
                          器械点別:
                        </span>
                        <button
                          type="button"
                          onClick={() => setStationFilterKey('all')}
                          className={`min-h-[26px] px-2 rounded-md text-[10.5px] font-bold whitespace-nowrap border ${
                            activeStationFilterKey === 'all'
                              ? 'bg-amber-100 border-[#CA8A04] text-slate-950'
                              : 'bg-slate-50 border-slate-200 text-slate-700'
                          }`}
                        >
                          全器械点
                        </button>
                        {pointStationGroups.map((g) => (
                          <button
                            key={g.key}
                            type="button"
                            onClick={() => setStationFilterKey(g.key)}
                            className={`min-h-[26px] px-2 rounded-md text-[10.5px] font-bold whitespace-nowrap border flex items-center gap-1 ${
                              activeStationFilterKey === g.key
                                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                : 'bg-slate-50 border-slate-200 text-slate-700'
                            }`}
                          >
                            <span className="font-mono">{formatStationChipLabel(g)}</span>
                            <span className="text-[9.5px] opacity-80">({g.points.length})</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Add Point Form */}
                {showAddForm && (
                  <form
                    onSubmit={handleCreatePoint}
                    className="bg-white rounded-lg border border-slate-200 p-3 space-y-2.5 shadow-sm"
                  >
                    <div className="font-bold text-slate-800">新規座標登録</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        placeholder="点名"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        className="h-10 px-3 rounded border border-slate-300 bg-slate-50 text-slate-900 font-mono font-bold text-sm"
                      />
                      <select
                        value={newType}
                        onChange={(e) => setNewType(e.target.value as PointType)}
                        className="h-10 px-2.5 rounded border border-slate-300 bg-slate-50 text-slate-900 font-bold text-sm"
                      >
                        <option value="stakeout">測設点</option>
                        <option value="control">基準点</option>
                        <option value="measured">観測点</option>
                        <option value="cross_section">横断点</option>
                      </select>
                      <input
                        type="number"
                        step="0.0001"
                        required
                        placeholder="X (北)"
                        value={newX}
                        onChange={(e) => setNewX(e.target.value)}
                        className="h-10 px-3 rounded border border-slate-300 bg-slate-50 text-slate-900 font-mono tabular-nums text-sm"
                      />
                      <input
                        type="number"
                        step="0.0001"
                        required
                        placeholder="Y (東)"
                        value={newY}
                        onChange={(e) => setNewY(e.target.value)}
                        className="h-10 px-3 rounded border border-slate-300 bg-slate-50 text-slate-900 font-mono tabular-nums text-sm"
                      />
                      <input
                        type="number"
                        step="0.001"
                        placeholder="Z (標高)"
                        value={newZ}
                        onChange={(e) => setNewZ(e.target.value)}
                        className="h-10 px-3 rounded border border-slate-300 bg-slate-50 text-slate-900 font-mono tabular-nums text-sm"
                      />
                      <input
                        type="text"
                        placeholder="コード"
                        value={newCode}
                        onChange={(e) => setNewCode(e.target.value)}
                        className="h-10 px-3 rounded border border-slate-300 bg-slate-50 text-slate-900 text-sm"
                      />
                    </div>
                    <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAddForm(false)}
                        className="min-h-[40px] px-4 rounded-lg bg-slate-100 border border-slate-300 text-slate-700 font-bold"
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        className="min-h-[40px] px-5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                      >
                        登録
                      </button>
                    </div>
                  </form>
                )}

                {/* Import Batches (collapsible batch delete) */}
                {onDeleteImportBatch && (job.importBatches?.length ?? 0) > 0 && (
                  <ImportBatchesCard
                    job={job}
                    onDeleteImportBatch={onDeleteImportBatch}
                    hiddenBatchIds={job.hiddenImportBatchIds}
                    onToggleBatchVisibility={onToggleImportBatchVisibility}
                    defaultCollapsed
                    onDeletedNotice={(batch, counts) => {
                      showNotice(
                        counts.total === 0
                          ? `「${batch.fileName}」の取込履歴を削除しました`
                          : `「${batch.fileName}」の取込データをまとめて削除しました`
                      );
                    }}
                  />
                )}

                {/* Visible Points Strip */}
                {job.points.length > 0 && (onOpenPointVisibility || hiddenCount > 0) && (
                  <div
                    className={`rounded-lg border px-2 py-1 sm:py-1.5 shadow-2xs ${
                      hiddenCount > 0
                        ? 'border-amber-300 bg-amber-50/90 space-y-0.5 sm:space-y-1'
                        : 'border-slate-200 bg-white flex items-center justify-between gap-1.5'
                    }`}
                  >
                    <span
                      className={`text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap ${
                        hiddenCount > 0 ? 'text-[#92400E]' : 'text-slate-700'
                      }`}
                    >
                      {hiddenCount > 0 ? (
                        <EyeOff className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Eye className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      )}
                      <span>
                        図面表示 {visiblePointList.length}/{job.points.length}点
                        {hiddenCount > 0 ? ` (非表示 ${hiddenCount}点)` : ''}
                      </span>
                    </span>
                    <div
                      className={
                        hiddenCount > 0
                          ? 'flex flex-col sm:flex-row sm:items-center gap-1 w-full'
                          : 'flex items-center gap-1 shrink-0'
                      }
                    >
                      {hiddenCount > 0 && (
                        <div className="grid grid-cols-3 gap-0.5 bg-white/90 p-0.5 rounded-md border border-amber-300 w-full sm:w-auto sm:flex-1">
                          {(
                            [
                              {id: 'all', label: `すべて(${job.points.length})`},
                              {id: 'visible', label: `表示(${visiblePointList.length})`},
                              {id: 'hidden', label: `非表示(${hiddenCount})`},
                            ] as const
                          ).map((vf) => (
                            <button
                              key={vf.id}
                              type="button"
                              onClick={() => setVisibilityFilter(vf.id)}
                              className={`min-w-0 min-h-[28px] px-1 rounded text-[10px] font-bold whitespace-nowrap truncate ${
                                effectiveVisibilityFilter === vf.id
                                  ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {vf.label}
                            </button>
                          ))}
                        </div>
                      )}
                      {(onOpenPointVisibility || (hiddenCount > 0 && onUpdateHiddenPointIds)) && (
                        <div
                          className={
                            hiddenCount > 0
                              ? 'flex items-center gap-1 w-full sm:w-auto sm:shrink-0'
                              : 'flex items-center gap-1 shrink-0'
                          }
                        >
                          {onOpenPointVisibility && (
                            <button
                              type="button"
                              onClick={onOpenPointVisibility}
                              className={`${
                                hiddenCount > 0 ? 'flex-1 sm:flex-none justify-center' : ''
                              } min-w-0 min-h-[28px] px-2 rounded-md bg-white hover:bg-amber-50 border border-[#CA8A04] text-[#92400E] text-[10px] font-extrabold flex items-center gap-1 whitespace-nowrap`}
                            >
                              <Eye className="w-3 h-3 shrink-0" />
                              <span>表示点を選択</span>
                            </button>
                          )}
                          {hiddenCount > 0 && onUpdateHiddenPointIds && (
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateHiddenPointIds([]);
                                setVisibilityFilter('all');
                                showNotice('非表示にしていたすべての座標点を表示に戻しました');
                              }}
                              className="flex-1 sm:flex-none min-w-0 min-h-[28px] px-2 rounded-md bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[10px] font-bold flex items-center justify-center whitespace-nowrap"
                            >
                              すべて再表示
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Points List */}
                <div className="bg-white rounded-lg border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-sm">
                  {filteredPoints.length === 0 ? (
                    <div className="p-6 text-center text-slate-500">該当する座標点はありません</div>
                  ) : (
                    filteredPoints.slice(0, visiblePointLimit).map((pt) =>
                      editingId === pt.id ? (
                        <div key={pt.id} className="p-3 bg-amber-50/70 space-y-2.5">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              placeholder="点名"
                              className="h-10 px-2.5 rounded border border-slate-300 bg-white text-slate-900 font-mono font-bold text-sm"
                            />
                            <select
                              value={editType}
                              onChange={(e) => setEditType(e.target.value as PointType)}
                              className="h-10 px-2.5 rounded border border-slate-300 bg-white text-slate-900 font-bold text-sm"
                            >
                              <option value="station">器械点</option>
                              <option value="backsight">後視点</option>
                              <option value="control">基準点</option>
                              <option value="stakeout">測設点</option>
                              <option value="measured">観測点</option>
                              <option value="cross_section">横断点</option>
                            </select>
                            <input
                              type="number"
                              step="0.0001"
                              value={editX}
                              onChange={(e) => setEditX(e.target.value)}
                              placeholder="X"
                              className="h-10 px-2.5 rounded border border-slate-300 bg-white text-slate-900 font-mono tabular-nums text-sm"
                            />
                            <input
                              type="number"
                              step="0.0001"
                              value={editY}
                              onChange={(e) => setEditY(e.target.value)}
                              placeholder="Y"
                              className="h-10 px-2.5 rounded border border-slate-300 bg-white text-slate-900 font-mono tabular-nums text-sm"
                            />
                            <input
                              type="number"
                              step="0.001"
                              value={editZ}
                              onChange={(e) => setEditZ(e.target.value)}
                              placeholder="Z"
                              className="h-10 px-2.5 rounded border border-slate-300 bg-white text-slate-900 font-mono tabular-nums text-sm"
                            />
                            <input
                              type="text"
                              value={editCode}
                              onChange={(e) => setEditCode(e.target.value)}
                              placeholder="コード"
                              className="h-10 px-2.5 rounded border border-slate-300 bg-white text-slate-900 text-sm"
                            />
                            <select
                              aria-label="境界標の種類"
                              value={editBoundaryMarker}
                              onChange={(e) => setEditBoundaryMarker(e.target.value)}
                              className={`h-10 px-2 rounded border text-sm font-bold ${
                                editBoundaryMarker
                                  ? 'bg-[#FEF9C3] border-[#CA8A04] text-[#92400E]'
                                  : 'bg-white border-slate-300 text-slate-700'
                              }`}
                            >
                              <option value="">境界標: 未指定</option>
                              {activeBoundaryMarkerPresets.map((m) => (
                                <option key={m} value={m}>
                                  {m}
                                </option>
                              ))}
                              {editBoundaryMarker &&
                                !activeBoundaryMarkerPresets.includes(editBoundaryMarker) && (
                                  <option value={editBoundaryMarker}>{editBoundaryMarker}</option>
                                )}
                            </select>
                          </div>
                          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="min-h-[38px] px-4 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const x = parseFloat(editX);
                                const y = parseFloat(editY);
                                const z = parseFloat(editZ) || 0;
                                if (!editName.trim() || Number.isNaN(x) || Number.isNaN(y)) return;
                                onUpdatePoint?.(pt.id, {
                                  name: editName.trim(),
                                  x,
                                  y,
                                  z,
                                  code: editCode.trim(),
                                  boundaryMarker: editBoundaryMarker.trim() || undefined,
                                  type: editType,
                                });
                                setEditingId(null);
                                showNotice(`${editName.trim()} を更新しました`);
                              }}
                              className="min-h-[38px] px-4 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                            >
                              更新
                            </button>
                          </div>
                        </div>
                      ) : (
                        (() => {
                          const isRowExpanded = expandedPointId === pt.id;
                          const photoCnt = job.photos.filter(
                            (ph) => ph.pointId === pt.id || ph.pointName === pt.name
                          ).length;
                          return (
                            <div
                              key={pt.id}
                              className={`px-1.5 sm:px-2.5 py-1 sm:py-1.5 space-y-1 ${
                                hiddenIdSet.has(pt.id) ? 'bg-slate-100/80 opacity-75' : ''
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5 sm:gap-2">
                                <div className="flex items-center sm:items-start gap-1.5 sm:gap-2 min-w-0 flex-1">
                                  <input
                                    type="checkbox"
                                    checked={!hiddenIdSet.has(pt.id)}
                                    onChange={() => togglePointVisibility(pt.id)}
                                    disabled={!onUpdateHiddenPointIds}
                                    aria-label={`${pt.name}を${hiddenIdSet.has(pt.id) ? '表示' : '非表示'}にする`}
                                    className="w-3.5 h-3.5 sm:w-4 sm:h-4 sm:mt-0.5 accent-[#CA8A04] shrink-0 cursor-pointer"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1 sm:gap-1.5 font-bold flex-nowrap sm:flex-wrap overflow-hidden">
                                      <span className="font-mono text-[11.5px] sm:text-[13px] text-slate-900 shrink-0 leading-tight">
                                        {pt.name}
                                      </span>
                                      {hiddenIdSet.has(pt.id) && (
                                        <span className="text-[8.5px] sm:text-[9.5px] px-1 py-0 rounded bg-slate-200 text-slate-700 border border-slate-300 font-extrabold shrink-0 leading-tight">
                                          非表示
                                        </span>
                                      )}
                                      <span
                                        className={`text-[9px] sm:text-[10px] px-1 sm:px-1.5 py-0 rounded border font-bold shrink-0 leading-tight ${
                                          crossPointIdSet.has(pt.id) || pt.type === 'cross_section'
                                            ? 'bg-orange-50 text-orange-800 border-orange-300'
                                            : 'bg-slate-100 text-slate-700 border-slate-200'
                                        }`}
                                      >
                                        {typeLabel(
                                          crossPointIdSet.has(pt.id) ? 'cross_section' : pt.type
                                        )}
                                      </span>
                                      {pt.code && (
                                        <span className="text-[9.5px] sm:text-[10.5px] font-normal text-slate-500 truncate min-w-0 leading-tight">
                                          {pt.code}
                                        </span>
                                      )}
                                      {pt.boundaryMarker && (
                                        <span className="px-1 py-0 rounded bg-amber-50 border border-amber-300 text-[#92400E] text-[9px] sm:text-[10px] font-sans font-bold shrink-0 leading-tight whitespace-nowrap">
                                          {pt.boundaryMarker}
                                        </span>
                                      )}
                                      {pt.stationName && (() => {
                                        const stColor = pointColorOverrides?.[pt.id];
                                        return (
                                          <span
                                            className={`text-[8.5px] sm:text-[9.5px] font-mono font-bold px-1 py-0 rounded border shrink-0 leading-tight inline-flex items-center gap-0.5 ${
                                              stColor
                                                ? 'text-white border-transparent'
                                                : 'text-sky-900 bg-sky-50 border-sky-200'
                                            }`}
                                            style={stColor ? {backgroundColor: stColor} : undefined}
                                          >
                                            @{pt.stationName}
                                          </span>
                                        );
                                      })()}
                                    </div>
                                    <div className="font-mono text-[9.5px] sm:text-[10.5px] text-slate-600 tabular-nums leading-tight sm:mt-0.5 truncate">
                                      X {fmtCoord(pt.x)} · Y {fmtCoord(pt.y)}
                                      {(() => {
                                        const meta = pointAlignedMetaById?.[pt.id];
                                        if (!meta || !meta.isAligned || meta.isBase) return null;
                                        return (
                                          <span className="ml-1.5 font-extrabold text-blue-700">
                                            統一Z {fmtHeight(meta.alignedZ)}
                                          </span>
                                        );
                                      })()}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {hiddenIdSet.has(pt.id) && onUpdateHiddenPointIds ? (
                                    <button
                                      type="button"
                                      onClick={() => togglePointVisibility(pt.id)}
                                      className="h-6 sm:h-7 px-1.5 sm:px-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[9.5px] sm:text-[10.5px] font-extrabold flex items-center gap-0.5 whitespace-nowrap"
                                    >
                                      <Eye className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                                      <span>再表示</span>
                                    </button>
                                  ) : (
                                    onOpenMap && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenMap(pt.id)}
                                        className="h-6 sm:h-7 px-1.5 sm:px-2 rounded bg-sky-50 hover:bg-sky-100 border border-sky-300 text-sky-900 text-[9.5px] sm:text-[10.5px] font-extrabold flex items-center gap-0.5 whitespace-nowrap"
                                      >
                                        <MapIcon className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                                        <span>図面</span>
                                      </button>
                                    )
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedPointId((prev) => (prev === pt.id ? null : pt.id))
                                    }
                                    aria-expanded={isRowExpanded}
                                    aria-label={`${pt.name}の操作を開く`}
                                    className={`h-6 w-6 sm:h-7 sm:w-7 rounded border flex items-center justify-center shrink-0 ${
                                      isRowExpanded
                                        ? 'bg-amber-100 border-[#CA8A04] text-slate-950'
                                        : 'bg-slate-100 border-slate-200 text-slate-600 hover:text-slate-900'
                                    }`}
                                  >
                                    {isRowExpanded ? (
                                      <ChevronUp className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                                    ) : (
                                      <MoreHorizontal className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                                    )}
                                  </button>
                                </div>
                              </div>

                              {isRowExpanded && (
                                <div className="flex flex-nowrap items-center gap-1 pt-0.5 overflow-x-auto">
                                  <button
                                    type="button"
                                    onClick={() => setDetailPoint(pt)}
                                    className="h-7 flex-1 min-w-fit px-1.5 sm:px-2 rounded bg-slate-100 border border-slate-200 text-slate-700 text-[10px] sm:text-[10.5px] font-bold flex items-center justify-center gap-0.5 sm:gap-1 whitespace-nowrap shrink-0"
                                  >
                                    <Info className="w-3 h-3 shrink-0" />
                                    <span>詳細</span>
                                  </button>
                                  {onUpdateHiddenPointIds && (
                                    <button
                                      type="button"
                                      onClick={() => togglePointVisibility(pt.id)}
                                      className={`h-7 flex-1 min-w-fit px-1.5 sm:px-2 rounded border text-[10px] sm:text-[10.5px] font-bold flex items-center justify-center gap-0.5 sm:gap-1 whitespace-nowrap shrink-0 ${
                                        hiddenIdSet.has(pt.id)
                                          ? 'bg-slate-200 border-slate-300 text-slate-700'
                                          : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                      }`}
                                    >
                                      {hiddenIdSet.has(pt.id) ? (
                                        <EyeOff className="w-3 h-3 shrink-0" />
                                      ) : (
                                        <Eye className="w-3 h-3 shrink-0" />
                                      )}
                                      <span>{hiddenIdSet.has(pt.id) ? '表示' : '非表示'}</span>
                                    </button>
                                  )}
                                  {onOpenCameraForPoint && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenCameraForPoint(pt)}
                                      className="h-7 flex-1 min-w-fit px-1.5 sm:px-2 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] sm:text-[10.5px] font-bold flex items-center justify-center gap-0.5 sm:gap-1 whitespace-nowrap shrink-0"
                                    >
                                      <Camera className="w-3 h-3 shrink-0" />
                                      <span>{photoCnt > 0 ? `写真(${photoCnt})` : '写真'}</span>
                                    </button>
                                  )}
                                  {onSetAsStation && (
                                    <button
                                      type="button"
                                      onClick={() => onSetAsStation(pt)}
                                      className="h-7 flex-1 min-w-fit px-1.5 sm:px-2 rounded bg-amber-50 border border-amber-300 text-[#92400E] text-[10px] sm:text-[10.5px] font-bold flex items-center justify-center whitespace-nowrap shrink-0"
                                    >
                                      器械点
                                    </button>
                                  )}
                                  {onUpdatePoint && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingId(pt.id);
                                        setEditName(pt.name);
                                        setEditX(String(pt.x));
                                        setEditY(String(pt.y));
                                        setEditZ(String(pt.z));
                                        setEditCode(pt.code);
                                        setEditBoundaryMarker(pt.boundaryMarker ?? '');
                                        setEditType(
                                          crossPointIdSet.has(pt.id) ? 'cross_section' : pt.type
                                        );
                                      }}
                                      className="h-7 flex-1 min-w-fit px-1.5 sm:px-2 rounded bg-slate-100 border border-slate-200 text-slate-700 text-[10px] sm:text-[10.5px] font-bold flex items-center justify-center gap-0.5 sm:gap-1 whitespace-nowrap shrink-0"
                                    >
                                      <Pencil className="w-3 h-3 shrink-0" />
                                      <span>編集</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPendingConfirm({
                                        title: `測点「${pt.name}」を削除しますか？`,
                                        description: '登録されている座標点から削除されます。',
                                        onConfirm: () => {
                                          onDeletePoint(pt.id);
                                          setPendingConfirm(null);
                                        },
                                      })
                                    }
                                    className="h-7 flex-1 min-w-fit px-1.5 sm:px-2 rounded bg-red-50 border border-red-200 text-red-700 text-[10px] sm:text-[10.5px] font-bold flex items-center justify-center gap-0.5 sm:gap-1 whitespace-nowrap shrink-0"
                                  >
                                    <Trash2 className="w-3 h-3 shrink-0" />
                                    <span>削除</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })()
                      )
                    )
                  )}
                  {filteredPoints.length > visiblePointLimit && (
                    <button
                      type="button"
                      onClick={() => setVisiblePointLimit((n) => n + 200)}
                      className="w-full min-h-[44px] bg-slate-50 hover:bg-slate-100 text-xs font-extrabold text-slate-700"
                    >
                      さらに表示 (残り {filteredPoints.length - visiblePointLimit} 点)
                    </button>
                  )}
                </div>
              </>
            )}

            {/* ---------- 路線・画地タブ (FIELD-POCKET 測点確認) ---------- */}
            {effectiveCategory === 'lines' && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-bold text-slate-600">
                    結線・画地・中心線の確認（「測点確認」で単距離・追加距離・面積を確認）
                  </div>
                  {onAddLine && (
                    <button
                      type="button"
                      onClick={() => setShowAddLine((v) => !v)}
                      className="min-h-[36px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold flex items-center gap-1"
                    >
                      <Plus className="w-4 h-4" />
                      <span>結線作成</span>
                    </button>
                  )}
                </div>

                {onDeleteImportBatch && (job.importBatches?.length ?? 0) > 0 && (
                  <ImportBatchesCard
                    job={job}
                    onDeleteImportBatch={onDeleteImportBatch}
                    hiddenBatchIds={job.hiddenImportBatchIds}
                    onToggleBatchVisibility={onToggleImportBatchVisibility}
                    defaultCollapsed
                    onDeletedNotice={(batch, counts) => {
                      showNotice(
                        counts.total === 0
                          ? `「${batch.fileName}」の取込履歴を削除しました`
                          : `「${batch.fileName}」の取込データをまとめて削除しました`
                      );
                    }}
                  />
                )}

                {showAddLine && onAddLine && (
                  <form
                    onSubmit={handleCreateLine}
                    className="bg-white rounded-lg border border-slate-300 p-3 space-y-2.5 shadow-sm"
                  >
                    <div className="font-bold text-slate-900">新規 結線・路線作成</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        placeholder="路線 / 画地名 (例: 画地A)"
                        value={newLineName}
                        onChange={(e) => setNewLineName(e.target.value)}
                        className="h-9 px-2.5 rounded border border-slate-300 bg-slate-50 text-xs font-bold"
                      />
                      <select
                        value={newLineStyle}
                        onChange={(e) => setNewLineStyle(e.target.value as LineStyleType)}
                        className="h-9 px-2.5 rounded border border-slate-300 bg-slate-50 text-xs font-bold"
                      >
                        <option value="boundary">境界</option>
                        <option value="center">中心線</option>
                        <option value="road">道路端</option>
                        <option value="structure">構造物</option>
                      </select>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-bold text-slate-600">線の色:</span>
                      <button
                        type="button"
                        onClick={() => setNewLineColor(null)}
                        className={`h-6 px-1.5 rounded-md border text-[10px] font-bold inline-flex items-center gap-1 ${
                          newLineColor === null
                            ? 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950 ring-1 ring-[#CA8A04]'
                            : 'bg-white border-slate-300 text-slate-600'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-white/80 shrink-0"
                          style={{
                            backgroundColor:
                              newLineStyle === 'boundary'
                                ? '#DC2626'
                                : newLineStyle === 'center'
                                ? '#00529B'
                                : newLineStyle === 'road'
                                ? '#475569'
                                : '#D97706',
                          }}
                        />
                        <span>標準</span>
                      </button>
                      {LINE_COLOR_PRESETS.map((preset) => {
                        const active = newLineColor === preset.hex;
                        return (
                          <button
                            key={preset.hex}
                            type="button"
                            onClick={() => setNewLineColor(preset.hex)}
                            aria-label={`線色: ${preset.label}`}
                            style={{backgroundColor: preset.hex}}
                            className={`w-5 h-5 rounded-md ${preset.swatchClass} border ${
                              active ? 'border-slate-950 ring-2 ring-slate-900 scale-110' : 'border-white/80 opacity-85'
                            }`}
                          />
                        );
                      })}
                    </div>
                    <div className="text-[11px] font-bold text-slate-600">
                      結線する点を順番にタップ ({newLinePtIds.length}点選択中)
                    </div>
                    <div className="max-h-36 overflow-y-auto flex flex-wrap gap-1.5 p-2 rounded bg-slate-50 border border-slate-200">
                      {job.points.map((p) => {
                        const orderIdx = newLinePtIds.indexOf(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() =>
                              setNewLinePtIds((prev) =>
                                prev.includes(p.id)
                                  ? prev.filter((id) => id !== p.id)
                                  : [...prev, p.id]
                              )
                            }
                            className={`px-2 py-1 rounded text-[11px] font-mono font-bold border ${
                              orderIdx >= 0
                                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                                : 'bg-white border-slate-300 text-slate-700'
                            }`}
                          >
                            {orderIdx >= 0 ? `${orderIdx + 1}. ` : ''}
                            {p.name}
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddLine(false);
                          setNewLinePtIds([]);
                        }}
                        className="min-h-[36px] px-3 rounded-lg bg-slate-100 border border-slate-300 font-bold"
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        disabled={newLinePtIds.length < 2}
                        className="min-h-[36px] px-4 rounded-lg bg-[#FACC15] border border-[#CA8A04] text-slate-950 font-extrabold disabled:opacity-50"
                      >
                        登録 ({newLinePtIds.length}点)
                      </button>
                    </div>
                  </form>
                )}

                {job.alignmentRoute && (
                  <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-extrabold text-amber-950 flex items-center gap-1.5">
                        <Route className="w-4 h-4 text-[#B45309]" />
                        <span>線形ルート: {job.alignmentRoute.name}</span>
                      </div>
                      <div className="text-[11px] font-mono text-amber-900 mt-0.5">
                        測点間隔 {job.alignmentRoute.intervalM}m · 構成点{' '}
                        {job.alignmentRoute.pointIds.length}点
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setInspectLine({
                          id: 'align_preview',
                          name: job.alignmentRoute!.name,
                          style: 'center',
                          pointIds: job.alignmentRoute!.pointIds,
                        })
                      }
                      className="min-h-[34px] px-2.5 rounded bg-[#FACC15] border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold"
                    >
                      測点確認
                    </button>
                  </div>
                )}

                <div className="bg-white rounded-lg border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-sm">
                  {job.lines.length === 0 ? (
                    <div className="px-3 py-5 text-center text-[11px] sm:text-xs text-slate-500 whitespace-nowrap truncate">
                      結線データはまだありません（結線作成・SIMA取込可）
                    </div>
                  ) : (
                    job.lines.map((ln) => {
                      const pts: SurveyPoint[] =
                        ln.pointIds.length >= 2
                          ? ln.pointIds
                              .map((id) => pointById.get(id))
                              .filter((p): p is SurveyPoint => !!p)
                          : (ln.coords ?? []).map((c, i) => ({
                              id: `${ln.id}_v_${i}`,
                              name: `頂点${i + 1}`,
                              x: c.x,
                              y: c.y,
                              z: 0,
                              code: 'CAD作図',
                              type: 'measured',
                              createdAt: '',
                            }));
                      let lengthM = 0;
                      for (let i = 1; i < pts.length; i++) {
                        lengthM += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
                      }
                      const areaInfo = pts.length >= 3 ? calcPolygonArea(pts) : null;

                      if (editingLineId === ln.id) {
                        return (
                          <div key={ln.id} className="p-3 bg-amber-50/70 space-y-2">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="text"
                                value={editLineName}
                                onChange={(e) => setEditLineName(e.target.value)}
                                className="h-9 px-2.5 rounded border border-slate-300 bg-white font-bold"
                              />
                              <select
                                value={editLineStyle}
                                onChange={(e) => setEditLineStyle(e.target.value as LineStyleType)}
                                className="h-9 px-2.5 rounded border border-slate-300 bg-white font-bold"
                              >
                                <option value="boundary">境界</option>
                                <option value="center">中心線</option>
                                <option value="road">道路端</option>
                                <option value="structure">構造物</option>
                              </select>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] font-bold text-slate-600">線の色:</span>
                              <button
                                type="button"
                                onClick={() => setEditLineColor(null)}
                                className={`h-6 px-1.5 rounded-md border text-[10px] font-bold inline-flex items-center gap-1 ${
                                  editLineColor === null
                                    ? 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950 ring-1 ring-[#CA8A04]'
                                    : 'bg-white border-slate-300 text-slate-600'
                                }`}
                              >
                                <span
                                  className="w-2.5 h-2.5 rounded-full border border-white/80 shrink-0"
                                  style={{
                                    backgroundColor:
                                      editLineStyle === 'boundary'
                                        ? '#DC2626'
                                        : editLineStyle === 'center'
                                        ? '#00529B'
                                        : editLineStyle === 'road'
                                        ? '#475569'
                                        : '#D97706',
                                  }}
                                />
                                <span>標準</span>
                              </button>
                              {LINE_COLOR_PRESETS.map((preset) => {
                                const active = editLineColor === preset.hex;
                                return (
                                  <button
                                    key={preset.hex}
                                    type="button"
                                    onClick={() => setEditLineColor(preset.hex)}
                                    aria-label={`線色: ${preset.label}`}
                                    style={{backgroundColor: preset.hex}}
                                    className={`w-5 h-5 rounded-md ${preset.swatchClass} border ${
                                      active ? 'border-slate-950 ring-2 ring-slate-900 scale-110' : 'border-white/80 opacity-85'
                                    }`}
                                  />
                                );
                              })}
                            </div>
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingLineId(null)}
                                className="min-h-[34px] px-3 rounded bg-white border border-slate-300 font-bold"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateLine?.(ln.id, {
                                    name: editLineName.trim() || ln.name,
                                    style: editLineStyle,
                                    color: editLineColor ?? undefined,
                                  });
                                  setEditingLineId(null);
                                }}
                                className="min-h-[34px] px-3 rounded bg-[#FACC15] border border-[#CA8A04] font-extrabold"
                              >
                                保存
                              </button>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={ln.id}
                          className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 font-bold text-slate-900">
                              <svg width="10" height="10" className="shrink-0" aria-hidden="true">
                                <circle
                                  cx="5"
                                  cy="5"
                                  r="4.5"
                                  fill={
                                    ln.color ||
                                    (ln.style === 'boundary'
                                      ? '#DC2626'
                                      : ln.style === 'center'
                                      ? '#00529B'
                                      : ln.style === 'road'
                                      ? '#475569'
                                      : '#D97706')
                                  }
                                />
                              </svg>
                              <span>{ln.name}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-600">
                                {lineStyleLabel(ln.style)}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-600 font-mono mt-0.5">
                              構成点 {pts.length}点 · 延長 {fmtDist(lengthM)}m
                              {areaInfo ? ` · 面積 ${fmtArea(areaInfo.areaM2)}㎡` : ''}
                            </div>
                            <div className="text-[10.5px] text-slate-400 font-mono truncate">
                              {pts.map((p) => p.name).join(' → ')}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setInspectLine(ln)}
                              className="min-h-[34px] px-2.5 rounded bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold flex items-center gap-1"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>測点確認</span>
                            </button>
                            {onUpdateLine && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingLineId(ln.id);
                                  setEditLineName(ln.name);
                                  setEditLineStyle(ln.style);
                                  setEditLineColor(ln.color ?? null);
                                }}
                                aria-label={`${ln.name}を編集`}
                                className="min-h-[34px] min-w-[34px] rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {onDeleteLine && (
                              <button
                                type="button"
                                onClick={() => onDeleteLine(ln.id)}
                                aria-label={`${ln.name}を削除`}
                                className="min-h-[34px] min-w-[34px] rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* ---------- 観測野帳タブ ---------- */}
            {effectiveCategory === 'obs' && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1">
                    {visibleObsSubModes.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setObsSubMode(m.id)}
                        className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-bold border ${
                          effectiveObsSubMode === m.id
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                            : 'bg-white border-slate-300 text-slate-700'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Collapsible Station Filter Bar (only when stations have observations) */}
                {obsStationGroups.length > 0 && (
                  <div className="bg-white rounded-lg border border-amber-200 overflow-hidden shadow-2xs">
                    <button
                      type="button"
                      onClick={() => setShowObsTools((v) => !v)}
                      className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-amber-50/50"
                    >
                      <span className="text-[11px] font-extrabold text-slate-800 flex items-center gap-1 min-w-0 truncate">
                        <Compass className="w-3.5 h-3.5 text-[#CA8A04] shrink-0" />
                        <span className="truncate">
                          器械点別表示 ({obsStationGroups.length}設置)
                        </span>
                        {activeStationFilterKey !== 'all' && (
                          <span className="px-1.5 py-0.2 rounded bg-amber-100 border border-amber-300 text-[10px] font-mono text-amber-950 shrink-0">
                            絞込中
                          </span>
                        )}
                      </span>
                      {showObsTools ? (
                        <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                      )}
                    </button>

                    {showObsTools && (
                      <div className="px-2.5 pb-2.5 pt-1 border-t border-amber-100 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1 overflow-x-auto pb-0.5 flex-1">
                            <button
                              type="button"
                              onClick={() => setStationFilterKey('all')}
                              className={`min-h-[28px] px-2 rounded-md text-[10.5px] font-bold whitespace-nowrap border shrink-0 ${
                                activeStationFilterKey === 'all'
                                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                                  : 'bg-slate-50 border-slate-200 text-slate-700'
                              }`}
                            >
                              全器械点 ({effectiveObsSubMode === 'rounds' ? rounds.length : regularObservations.length})
                            </button>
                            {obsStationGroups
                              .filter((g) => (effectiveObsSubMode === 'rounds' ? g.rounds.length : g.observations.length) > 0)
                              .map((g) => {
                                const count =
                                  effectiveObsSubMode === 'rounds'
                                    ? g.rounds.length
                                    : g.observations.length;
                                return (
                                  <button
                                    key={g.key}
                                    type="button"
                                    onClick={() => setStationFilterKey(g.key)}
                                    className={`min-h-[28px] px-2 rounded-md text-[10.5px] font-bold whitespace-nowrap border flex items-center gap-1 shrink-0 ${
                                      activeStationFilterKey === g.key
                                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                                        : 'bg-slate-50 border-slate-200 text-slate-700'
                                    }`}
                                  >
                                    {g.isCurrent && (
                                      <span className="px-1 rounded bg-emerald-600 text-white text-[9px] font-extrabold leading-tight">
                                        現
                                      </span>
                                    )}
                                    <span className="font-mono">{formatStationChipLabel(g)}</span>
                                    <span className="text-[10px] opacity-80">({count})</span>
                                  </button>
                                );
                              })}
                          </div>
                          {effectiveObsSubMode === 'single' && (
                            <button
                              type="button"
                              onClick={() => setObsGroupByStation((v) => !v)}
                              className={`min-h-[28px] px-2 rounded-md text-[10.5px] font-bold border shrink-0 ${
                                obsGroupByStation
                                  ? 'bg-amber-100 border-[#CA8A04] text-slate-950 font-extrabold'
                                  : 'bg-slate-50 border-slate-300 text-slate-700'
                              }`}
                            >
                              {obsGroupByStation ? '器械点別 ON' : '一覧表示'}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {effectiveObsSubMode === 'single' && (() => {
                  const renderObsRow = (o: RawObservation, showStationTag = false) =>
                    editingObsId === o.id ? (
                      <div key={o.id} className="p-2.5 bg-amber-50/70 space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={editObsName}
                            onChange={(e) => setEditObsName(e.target.value)}
                            placeholder="測点名"
                            className="h-9 px-2.5 rounded border border-slate-300 bg-white font-mono font-bold text-xs"
                          />
                          <input
                            type="text"
                            value={editObsCode}
                            onChange={(e) => setEditObsCode(e.target.value)}
                            placeholder="コード"
                            className="h-9 px-2.5 rounded border border-slate-300 bg-white text-xs"
                          />
                          <select
                            aria-label="境界標の種類"
                            value={editObsBoundaryMarker}
                            onChange={(e) => setEditObsBoundaryMarker(e.target.value)}
                            className={`col-span-2 h-9 px-2 rounded border text-xs font-bold ${
                              editObsBoundaryMarker
                                ? 'bg-[#FEF9C3] border-[#CA8A04] text-[#92400E]'
                                : 'bg-white border-slate-300 text-slate-700'
                            }`}
                          >
                            <option value="">境界標: 未指定</option>
                            {activeBoundaryMarkerPresets.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                            {editObsBoundaryMarker &&
                              !activeBoundaryMarkerPresets.includes(editObsBoundaryMarker) && (
                                <option value={editObsBoundaryMarker}>{editObsBoundaryMarker}</option>
                              )}
                          </select>
                        </div>
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingObsId(null)}
                            className="h-8 px-3 rounded bg-white border border-slate-300 font-bold text-[11px]"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateObservation?.(o.id, {
                                targetName: editObsName.trim() || o.targetName,
                                code: editObsCode.trim(),
                                boundaryMarker: editObsBoundaryMarker.trim() || undefined,
                              });
                              setEditingObsId(null);
                            }}
                            className="h-8 px-3 rounded bg-[#FACC15] border border-[#CA8A04] font-extrabold text-[11px]"
                          >
                            更新
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        key={o.id}
                        className="p-2 flex items-start justify-between gap-2 font-mono text-[11px]"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-900">
                            <span>
                              {o.targetName} [F{o.face} / {o.code || '観測'}]
                            </span>
                            {o.boundaryMarker && (
                              <span className="px-1.5 py-0.2 rounded bg-amber-50 border border-amber-300 text-[#92400E] text-[9.5px] font-sans font-bold">
                                {o.boundaryMarker}
                              </span>
                            )}
                            {showStationTag && o.stationName && (
                              <span className="px-1.5 py-0.2 rounded bg-sky-50 border border-sky-200 text-sky-900 text-[9.5px] font-bold">
                                器械:{o.stationName}
                                {o.backsightName ? `→${o.backsightName}` : ''}
                              </span>
                            )}
                            <span className="text-slate-400">{o.timestamp}</span>
                          </div>
                          <div className="text-slate-600">
                            HA {formatDMS(o.haRad)} · VA {formatDMS(o.vaRad)} · SD{' '}
                            {fmtDist(o.sd)}m · HT {o.htUnset ? '設定なし' : `${fmtHeight(o.ht)}m`}
                          </div>
                          <div className="text-[#B45309]">
                            HD {fmtDist(o.hd)}m · X {fmtCoord(o.x)} · Y{' '}
                            {fmtCoord(o.y)}
                          </div>
                          {o.offsetDetail && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCategory('special');
                              }}
                              className="mt-1 min-h-[26px] px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[10px] font-sans font-extrabold text-[#92400E] inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <span>特殊観測 · {getOffsetMethodLabel(o.offsetDetail.method)} (元座標)</span>
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {onUpdateObservation && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingObsId(o.id);
                                setEditObsName(o.targetName);
                                setEditObsCode(o.code);
                                setEditObsBoundaryMarker(o.boundaryMarker ?? '');
                              }}
                              aria-label="観測点を編集"
                              className="min-h-[28px] min-w-[28px] rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {onDeleteObservation && (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingConfirm({
                                  title: `観測データ「${o.targetName}」を削除しますか？`,
                                  description: 'この観測レコードが観測簿から削除されます。',
                                  onConfirm: () => {
                                    onDeleteObservation(o.id);
                                    setPendingConfirm(null);
                                  },
                                })
                              }
                              aria-label="観測データを削除"
                              className="min-h-[28px] min-w-[28px] rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );

                  const targetGroups =
                    activeStationFilterKey === 'all'
                      ? obsGroupByStation
                        ? regularStationGroups.filter((g) => g.observations.length > 0)
                        : []
                      : regularStationGroups.filter(
                          (g) => g.key === activeStationFilterKey && g.observations.length > 0
                        );

                  if (activeStationFilterKey !== 'all' || obsGroupByStation) {
                    return (
                      <div className="space-y-2">
                        {targetGroups.map((grp) => {
                          const isCollapsed = collapsedObsStationKeys.includes(grp.key);
                          return (
                            <div
                              key={grp.key}
                              className="bg-white rounded-lg border border-slate-300 overflow-hidden shadow-sm"
                            >
                              <div className="px-2.5 py-1.5 bg-[#FEFCE8] border-b border-amber-200 flex flex-wrap items-center justify-between gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => toggleObsStationCollapse(grp.key)}
                                  className="min-w-0 flex-1 text-left"
                                >
                                  <div className="flex items-center gap-1.5 font-extrabold text-slate-950 text-xs">
                                    {isCollapsed ? (
                                      <ChevronDown className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                                    ) : (
                                      <ChevronUp className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                                    )}
                                    <span className="font-mono">器械点: {grp.stationName}</span>
                                    {grp.isCurrent && (
                                      <span className="px-1.5 py-0.2 rounded bg-emerald-100 border border-emerald-300 text-emerald-900 text-[9.5px] font-extrabold">
                                        現
                                      </span>
                                    )}
                                    {grp.setupAt && (
                                      <span className="font-mono text-[10px] text-slate-500 font-semibold">
                                        {grp.setupAt}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-600 mt-0.5 pl-5 truncate">
                                    後視点: {grp.backsightName || '未設定'}
                                    {grp.stationSetup
                                      ? ` · HI ${
                                          grp.stationSetup.hiUnset
                                            ? '設定なし'
                                            : `${fmtHeight(grp.stationSetup.hi)}m`
                                        } · X ${fmtCoord(grp.stationSetup.stationX)} Y ${fmtCoord(grp.stationSetup.stationY)}`
                                      : ''}
                                  </div>
                                </button>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {onEditStationGroup && grp.key !== 'unassigned' && (
                                    <button
                                      type="button"
                                      onClick={() => setEditingStationGroupKey(grp.key)}
                                      className="min-h-[26px] px-2 rounded bg-white hover:bg-amber-100 border border-[#CA8A04] text-[#92400E] text-[10px] font-extrabold flex items-center gap-1 whitespace-nowrap"
                                    >
                                      <Pencil className="w-3 h-3 shrink-0" />
                                      <span>器械・後視変更</span>
                                    </button>
                                  )}
                                  <span className="px-1.5 py-0.5 rounded bg-white border border-amber-300 font-mono text-[10.5px] font-extrabold text-amber-900 shrink-0">
                                    {grp.observations.length}件
                                  </span>
                                </div>
                              </div>
                              {!isCollapsed && (
                                <div className="divide-y divide-slate-200">
                                  {grp.observations.map((o) => renderObsRow(o, false))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  }

                  return (
                    <div className="bg-white rounded-lg border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-sm">
                      {regularObservations.length === 0 ? (
                        <div className="px-3 py-5 text-center text-[11px] sm:text-xs text-slate-500">
                          通常観測データなし
                        </div>
                      ) : (
                        regularObservations.map((o) => renderObsRow(o, true))
                      )}
                    </div>
                  );
                })()}

                {effectiveObsSubMode === 'rounds' && (() => {
                  const visibleRounds =
                    activeStationFilterKey === 'all'
                      ? rounds
                      : stationGroups.find((g) => g.key === activeStationFilterKey)?.rounds ?? [];
                  return (
                  <div className="bg-white rounded-lg border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-sm">
                    {visibleRounds.length === 0 ? (
                      <div className="px-3 py-5 text-center text-[11px] sm:text-xs text-slate-500 whitespace-nowrap truncate">
                        {activeStationFilterKey === 'all'
                          ? '対回観測データなし（「電子野帳」で記録）'
                          : 'この器械点での対回観測データはありません'}
                      </div>
                    ) : (
                      visibleRounds.map((r) => {
                        const expanded = expandedRoundId === r.id;
                        return (
                          <div key={r.id} className="p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setExpandedRoundId(expanded ? null : r.id)}
                                className="text-left min-w-0 flex-1"
                              >
                                <div className="font-bold text-slate-900">
                                  器械: {r.stationName}
                                  {r.backsightName ? ` (後視: ${r.backsightName})` : ''} · {r.grade} ({r.roundCount}対回)
                                </div>
                                <div className="text-[11px] font-mono text-[#92400E]">
                                  視準方向: {r.entries.length}件 · {r.createdAt.slice(0, 16)}
                                </div>
                              </button>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setExpandedRoundId(expanded ? null : r.id)}
                                  className="h-8 px-2.5 rounded bg-slate-100 border border-slate-300 text-[11px] font-bold"
                                >
                                  {expanded ? '閉じる' : '詳細'}
                                </button>
                                {onDeleteRound && (
                                  <button
                                    type="button"
                                    onClick={() => onDeleteRound(r.id)}
                                    aria-label="対回記録を削除"
                                    className="h-8 w-8 rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                            {expanded && (
                              <div className="overflow-x-auto border border-slate-200 rounded">
                                <table className="w-full text-[10.5px] font-mono">
                                  <thead className="bg-slate-50 text-slate-600">
                                    <tr>
                                      <th className="px-2 py-1 text-left">方向(対回)</th>
                                      <th className="px-2 py-1 text-right">平均水平角</th>
                                      <th className="px-2 py-1 text-right">平均斜距離</th>
                                      <th className="px-2 py-1 text-right">較差(秒/mm)</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {r.entries.map((en, i) => (
                                      <tr key={`${r.id}_${i}`}>
                                        <td className="px-2 py-1 font-bold">
                                          {en.targetName} (R{en.roundNumber})
                                        </td>
                                        <td className="px-2 py-1 text-right">
                                          {formatDMS(en.meanHaRad)}
                                        </td>
                                        <td className="px-2 py-1 text-right">
                                          {fmtDist(en.meanSd)}m
                                        </td>
                                        <td className="px-2 py-1 text-right">
                                          {en.dHzSec.toFixed(1)}″ / {en.dHdMm.toFixed(1)}mm
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                  );
                })()}

                {effectiveObsSubMode === 'resection' && (
                  <div className="bg-white rounded-lg border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-sm">
                    {resectionObs.length === 0 ? (
                      <div className="p-6 text-center text-slate-500">
                        後方交会の視準履歴はありません。
                      </div>
                    ) : (
                      resectionObs.map((ro) => (
                        <div key={ro.id} className="p-2.5 font-mono text-[11px] space-y-0.5">
                          <div className="font-bold text-slate-900">
                            視準点: {ro.pointName} (HT {ro.htUnset ? '設定なし' : `${fmtHeight(ro.ht)}m`})
                          </div>
                          <div className="text-slate-600">
                            HA {formatDMS(ro.haRad)} · VA {formatDMS(ro.vaRad)} · SD{' '}
                            {fmtDist(ro.sd)}m
                          </div>
                          <div className="text-slate-500">
                            既知座標 X {fmtCoord(ro.x)} · Y {fmtCoord(ro.y)}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            {/* ---------- 縦横断タブ ---------- */}
            {/* ---------- 特殊観測タブ (オフセット元座標) ---------- */}
            {effectiveCategory === 'special' && (
              <div className="space-y-2">
                <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-300 flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-extrabold text-[#92400E]">
                    特殊観測・オフセット元座標 ({specialObservations.length}件)
                  </span>
                  <span className="text-[10px] text-slate-600 font-bold">
                    元点座標を別一覧で表示
                  </span>
                </div>
                {specialObservations.length === 0 ? (
                  <div className="bg-white rounded-lg border border-slate-200 px-3 py-6 text-center text-slate-500">
                    特殊観測データはありません
                  </div>
                ) : (
                  <div className="space-y-2">
                    {specialObservations.map((o) => (
                      <div
                        key={`sp_${o.id}`}
                        className="bg-white rounded-lg border border-amber-300 p-2.5 shadow-2xs space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-0.5 font-mono text-[11px]">
                            <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-950">
                              <span className="text-xs font-extrabold">{o.targetName}</span>
                              {o.offsetDetail && (
                                <span className="px-1.5 py-0.5 rounded bg-[#FEF9C3] border border-[#CA8A04] text-[#92400E] text-[10px] font-sans font-extrabold">
                                  {getOffsetMethodLabel(o.offsetDetail.method)}
                                </span>
                              )}
                              {o.code && (
                                <span className="font-sans text-[10.5px] font-semibold text-slate-600">
                                  {o.code}
                                </span>
                              )}
                              {o.stationName && (
                                <span className="px-1.5 py-0.2 rounded bg-sky-50 border border-sky-200 text-sky-900 text-[9.5px] font-bold">
                                  器械:{o.stationName}
                                </span>
                              )}
                              <span className="text-[10px] text-slate-400">{o.timestamp}</span>
                            </div>
                            <div className="text-[#B45309] font-bold tabular-nums">
                              記録座標: X {fmtCoord(o.x)} · Y {fmtCoord(o.y)} · Z {fmtHeight(o.z)}
                            </div>
                            <div className="text-slate-500 text-[10px] tabular-nums">
                              HD {fmtDist(o.hd)}m · SD {fmtDist(o.sd)}m · HA {formatDMS(o.haRad)} · VA{' '}
                              {formatDMS(o.vaRad)}
                            </div>
                          </div>
                          {onDeleteObservation && (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingConfirm({
                                  title: `特殊観測「${o.targetName}」を削除しますか？`,
                                  description: 'この観測レコードが観測簿から削除されます。',
                                  onConfirm: () => {
                                    onDeleteObservation(o.id);
                                    setPendingConfirm(null);
                                  },
                                })
                              }
                              aria-label="観測データを削除"
                              className="min-h-[28px] min-w-[28px] rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 hover:text-red-600 shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        {o.offsetDetail && <OffsetDetailBody detail={o.offsetDetail} />}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {effectiveCategory === 'cross' && (
              <div className="space-y-2">
                {visibleCrossSubModes.length > 1 && (
                  <div className="flex items-center gap-1">
                    {visibleCrossSubModes.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setCrossSubMode(m.id)}
                        className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-bold border ${
                          effectiveCrossSubMode === m.id
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                            : 'bg-white border-slate-300 text-slate-700'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                )}

                {effectiveCrossSubMode === 'sections' && (
                  <div className="bg-white rounded-lg border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-sm">
                    {crossSections.length === 0 ? (
                      <div className="px-3 py-5 text-center text-[11px] sm:text-xs text-slate-500 whitespace-nowrap truncate">
                        保存された断面データなし
                      </div>
                    ) : (
                      crossSections.map((cs) => {
                        const expanded = expandedCrossId === cs.id;
                        return (
                          <div key={cs.id} className="p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setExpandedCrossId(expanded ? null : cs.id)}
                                className="text-left flex-1 min-w-0"
                              >
                                <div className="font-bold text-slate-900">
                                  {cs.stationLabel} (追加距離 {fmtDist(cs.chainageM)}m)
                                </div>
                                <div className="text-[11px] font-mono text-slate-500">
                                  モード: {cs.mode} · 地形点 {cs.samples.length}点
                                </div>
                              </button>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setExpandedCrossId(expanded ? null : cs.id)}
                                  className="h-8 px-2.5 rounded bg-slate-100 border border-slate-300 text-[11px] font-bold"
                                >
                                  {expanded ? '閉じる' : '展開'}
                                </button>
                                {onDeleteCrossSection && (
                                  <button
                                    type="button"
                                    onClick={() => onDeleteCrossSection(cs.id)}
                                    aria-label="断面を削除"
                                    className="h-8 w-8 rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                            {expanded && (
                              <div className="overflow-x-auto border border-slate-200 rounded">
                                <table className="w-full text-[10.5px] font-mono">
                                  <thead className="bg-slate-50 text-slate-600">
                                    <tr>
                                      <th className="px-2 py-1 text-left">点名</th>
                                      <th className="px-2 py-1 text-left">種別</th>
                                      <th className="px-2 py-1 text-right">離れ(m)</th>
                                      <th className="px-2 py-1 text-right">標高Z</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {[...cs.samples]
                                      .sort((a, b) => a.offsetM - b.offsetM)
                                      .map((s) => (
                                        <tr key={s.id}>
                                          <td className="px-2 py-1 font-bold">{s.pointName}</td>
                                          <td className="px-2 py-1">{s.kind || '-'}</td>
                                          <td className="px-2 py-1 text-right">
                                            {s.offsetM >= 0 ? `+${fmtDist(s.offsetM)}` : fmtDist(s.offsetM)}
                                          </td>
                                          <td className="px-2 py-1 text-right font-bold">
                                            {fmtHeight(s.elevationZ)}
                                          </td>
                                        </tr>
                                      ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {effectiveCrossSubMode === 'obs' && (() => {
                  const visibleCrossObs =
                    activeCrossStationFilterKey === 'all'
                      ? crossSectionObservations
                      : crossStationGroups.find((g) => g.key === activeCrossStationFilterKey)
                          ?.observations ?? [];
                  return (
                    <div className="space-y-2">
                      {crossStationGroups.length >= 2 && (
                        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                          <button
                            type="button"
                            onClick={() => setCrossStationFilterKey('all')}
                            className={`min-h-[28px] px-2 rounded-md text-[10.5px] font-bold whitespace-nowrap border shrink-0 ${
                              activeCrossStationFilterKey === 'all'
                                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            全器械点 ({crossSectionObservations.length})
                          </button>
                          {crossStationGroups.map((g) => (
                            <button
                              key={g.key}
                              type="button"
                              onClick={() => setCrossStationFilterKey(g.key)}
                              className={`min-h-[28px] px-2 rounded-md text-[10.5px] font-bold whitespace-nowrap border flex items-center gap-1 shrink-0 ${
                                activeCrossStationFilterKey === g.key
                                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                                  : 'bg-white border-slate-200 text-slate-700'
                              }`}
                            >
                              <span className="font-mono">{formatStationChipLabel(g)}</span>
                              <span className="text-[10px] opacity-80">
                                ({g.observations.length})
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="bg-white rounded-lg border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-sm">
                        {visibleCrossObs.length === 0 ? (
                          <div className="px-3 py-5 text-center text-[11px] sm:text-xs text-slate-500">
                            縦横断の観測データなし
                          </div>
                        ) : (
                          visibleCrossObs.map((o) =>
                            editingObsId === o.id ? (
                              <div key={o.id} className="p-2.5 bg-amber-50/70 space-y-2">
                                <div className="grid grid-cols-2 gap-2">
                                  <input
                                    type="text"
                                    value={editObsName}
                                    onChange={(e) => setEditObsName(e.target.value)}
                                    placeholder="測点名"
                                    className="h-9 px-2.5 rounded border border-slate-300 bg-white font-mono font-bold text-xs"
                                  />
                                  <input
                                    type="text"
                                    value={editObsCode}
                                    onChange={(e) => setEditObsCode(e.target.value)}
                                    placeholder="コード"
                                    className="h-9 px-2.5 rounded border border-slate-300 bg-white text-xs"
                                  />
                                </div>
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingObsId(null)}
                                    className="h-8 px-3 rounded bg-white border border-slate-300 font-bold text-[11px]"
                                  >
                                    取消
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onUpdateObservation?.(o.id, {
                                        targetName: editObsName.trim() || o.targetName,
                                        code: editObsCode.trim(),
                                      });
                                      setEditingObsId(null);
                                    }}
                                    className="h-8 px-3 rounded bg-[#FACC15] border border-[#CA8A04] font-extrabold text-[11px]"
                                  >
                                    更新
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div
                                key={o.id}
                                className="p-2 flex items-start justify-between gap-2 font-mono text-[11px]"
                              >
                                <div className="space-y-0.5 min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-900">
                                    <span>
                                      {o.targetName} [F{o.face} / {o.code || '縦横断'}]
                                    </span>
                                    {o.boundaryMarker && (
                                      <span className="px-1.5 py-0.2 rounded bg-amber-50 border border-amber-300 text-[#92400E] text-[9.5px] font-sans font-bold">
                                        {o.boundaryMarker}
                                      </span>
                                    )}
                                    {o.stationName && (
                                      <span className="px-1.5 py-0.2 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 text-[9.5px] font-bold">
                                        器械:{o.stationName}
                                      </span>
                                    )}
                                    <span className="text-slate-400">{o.timestamp}</span>
                                  </div>
                                  <div className="text-slate-600">
                                    HA {formatDMS(o.haRad)} · VA {formatDMS(o.vaRad)} · SD{' '}
                                    {fmtDist(o.sd)}m · HT {o.htUnset ? '設定なし' : `${fmtHeight(o.ht)}m`}
                                  </div>
                                  <div className="text-emerald-700 font-bold">
                                    HD {fmtDist(o.hd)}m · X {fmtCoord(o.x)} · Y {fmtCoord(o.y)} · Z{' '}
                                    {fmtHeight(o.z)}
                                  </div>
                                  {o.offsetDetail && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setCategory('special');
                                      }}
                                      className="mt-1 min-h-[26px] px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[10px] font-sans font-extrabold text-[#92400E] inline-flex items-center gap-1 whitespace-nowrap"
                                    >
                                      <span>特殊観測 · {getOffsetMethodLabel(o.offsetDetail.method)} (元座標)</span>
                                    </button>
                                  )}
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {onUpdateObservation && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingObsId(o.id);
                                        setEditObsName(o.targetName);
                                        setEditObsCode(o.code);
                                        setEditObsBoundaryMarker(o.boundaryMarker ?? '');
                                      }}
                                      aria-label="観測点を編集"
                                      className="min-h-[28px] min-w-[28px] rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {onDeleteObservation && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPendingConfirm({
                                          title: `観測データ「${o.targetName}」を削除しますか？`,
                                          description: 'この観測レコードが観測簿から削除されます。',
                                          onConfirm: () => {
                                            onDeleteObservation(o.id);
                                            setPendingConfirm(null);
                                          },
                                        })
                                      }
                                      aria-label="観測データを削除"
                                      className="min-h-[28px] min-w-[28px] rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 hover:text-red-600"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            )
                          )
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* ---------- 検測・辺長タブ ---------- */}
            {effectiveCategory === 'insp' && (
              <div className="space-y-2.5">
                {job.inspections.length > 0 && (
                  <div className="bg-white rounded-lg border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-sm">
                    <div className="px-3 py-2 bg-slate-50 font-bold text-slate-700">
                      検測履歴 ({job.inspections.length}件)
                    </div>
                    {job.inspections.map((r) => (
                      <div key={r.id} className="p-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">
                            {r.pointAName} - {r.pointBName}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500">
                            設計 {fmtDist(r.coordDist)}m / 実測 {fmtDist(r.measuredDist)}m
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`font-mono font-bold px-2 py-0.5 rounded ${
                              r.passed
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-red-50 text-red-700 border border-red-200'
                            }`}
                          >
                            {r.diffMm >= 0 ? '+' : ''}
                            {r.diffMm.toFixed(1)} mm
                          </span>
                          {onDeleteInspection && (
                            <button
                              type="button"
                              onClick={() => onDeleteInspection(r.id)}
                              aria-label="検測を削除"
                              className="h-8 w-8 rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {job.tieHistory.length > 0 && (
                  <div className="bg-white rounded-lg border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-sm">
                    <div className="px-3 py-2 bg-slate-50 font-bold text-slate-700">
                      放射・対辺計算履歴 ({job.tieHistory.length}件)
                    </div>
                    {job.tieHistory.map((t) => (
                      <div key={t.id} className="p-2.5 flex items-center justify-between gap-2">
                        <div className="font-mono text-[11px]">
                          <div className="font-bold text-slate-900 text-xs">
                            {t.fromName} → {t.toName}
                          </div>
                          <div className="text-slate-600">
                            HD {fmtDist(t.hd)}m · SD {fmtDist(t.sd)}m
                          </div>
                        </div>
                        {onDeleteTie && (
                          <button
                            type="button"
                            onClick={() => onDeleteTie(t.id)}
                            aria-label="対辺履歴を削除"
                            className="h-8 w-8 rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ---------- 図面・構造物タブ ---------- */}
            {effectiveCategory === 'cad' && (
              <div className="space-y-3">
                {onOpenSettingsGis && (
                  <div className="bg-amber-50/80 rounded-lg border border-amber-200 px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-700 font-bold">
                      GISデータ(GeoJSON / GIS-CSV / PMTiles)は「設定・接続」で管理します
                    </span>
                    <button
                      type="button"
                      onClick={onOpenSettingsGis}
                      className="shrink-0 h-7 px-2.5 rounded bg-[#FACC15] border border-[#CA8A04] text-slate-950 font-extrabold"
                    >
                      設定・接続(GIS) →
                    </button>
                  </div>
                )}

                <div className="bg-white rounded-lg border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-sm">
                  <div className="px-3 py-2 bg-slate-50 font-bold text-slate-700">
                    構造物断面 / CADメモ ({structures.length + memos.length}件)
                  </div>
                  {structures.length === 0 && memos.length === 0 ? (
                    <div className="p-4 text-center text-slate-500">
                      登録された構造物断面・CADメモはありません
                    </div>
                  ) : (
                    <>
                      {structures.map((st) => (
                        <div key={st.id} className="p-2.5 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-900">
                              [構造物] {st.label} ({st.pointName || '-'})
                            </div>
                            <div className="text-[11px] font-mono text-slate-500">
                              W {st.widthMm}mm × H {st.depthMm}mm · 天端Z {fmtHeight(st.topZ)}
                            </div>
                          </div>
                          {onDeleteStructure && (
                            <button
                              type="button"
                              onClick={() => onDeleteStructure(st.id)}
                              className="h-8 w-8 rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                      {memos.map((m) => (
                        <div key={m.id} className="p-2.5 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-900">
                              [メモ] {m.text || '(手描きスケッチ)'}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500">
                              X {fmtCoord(m.x)} · Y {fmtCoord(m.y)}
                            </div>
                          </div>
                          {onDeleteMemo && (
                            <button
                              type="button"
                              onClick={() => onDeleteMemo(m.id)}
                              className="h-8 w-8 rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </div>
            )}

            {/* ---------- 写真タブ ---------- */}
            {effectiveCategory === 'photos' && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-600">
                    現場写真一覧 ({job.photos.length}枚)
                  </span>
                  <div className="flex items-center gap-1.5">
                    {job.photos.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setPhotoBatchExportOpen(true)}
                        className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-900 font-bold flex items-center gap-1"
                      >
                        <FolderOutput className="w-3.5 h-3.5" />
                        <span>一括外部保存</span>
                      </button>
                    )}
                    {onOpenCamera && (
                      <button
                        type="button"
                        onClick={onOpenCamera}
                        className="min-h-[34px] px-3 rounded-lg bg-[#FACC15] border border-[#CA8A04] text-slate-950 font-extrabold flex items-center gap-1"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>カメラ起動</span>
                      </button>
                    )}
                  </div>
                </div>
                {job.photos.length === 0 ? (
                  <div className="bg-white rounded-lg border border-slate-200 p-6 text-center text-slate-500">
                    保存された写真はありません
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {job.photos.map((ph) => (
                      <div
                        key={ph.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setPreviewPhoto(ph);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setPreviewPhoto(ph);
                          }
                        }}
                        className="group bg-white rounded-lg border border-slate-200 hover:border-[#CA8A04] overflow-hidden shadow-xs flex flex-col cursor-pointer transition-colors text-left"
                      >
                        <div className="relative h-36 bg-slate-100 flex items-center justify-center overflow-hidden">
                          {ph.dataUrl ? (
                            <img
                              src={ph.dataUrl}
                              alt={ph.name}
                              className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
                            />
                          ) : (
                            <ImageIcon className="w-8 h-8 text-slate-400" />
                          )}
                          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-slate-900/70 text-white text-[10px] font-bold flex items-center gap-1 opacity-90 group-hover:opacity-100">
                            <ZoomIn className="w-3 h-3" />
                            <span>プレビュー</span>
                          </span>
                        </div>
                        <div className="p-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">{ph.name}</div>
                            <div className="text-[11px] text-slate-500 font-mono truncate">
                              {ph.pointName ? `測点: ${ph.pointName} · ` : ''}
                              {ph.sizeKb}KB
                            </div>
                          </div>
                          {onDeletePhoto && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeletePhoto(ph.id);
                              }}
                              aria-label={`${ph.name}を削除`}
                              className="h-8 w-8 rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600 shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </>

      {/* ==================== MODAL: 座標詳細 (FIELD-POCKET 詳細画面) ==================== */}
      {detailPoint && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-xl bg-white shadow-2xl overflow-hidden border border-slate-200 pb-safe">
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex items-center justify-between">
              <div>
                <span className="font-mono text-base font-extrabold text-slate-900">
                  {detailPoint.name}
                </span>
                <span className="ml-2 text-xs font-bold text-slate-500">
                  {typeLabel(
                    crossPointIdSet.has(detailPoint.id) ? 'cross_section' : detailPoint.type
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDetailPoint(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              {(() => {
                const ll = planeRectToLatLon(detailPoint.x, detailPoint.y, activeZone);
                const photoCnt = job.photos.filter(
                  (ph) => ph.pointId === detailPoint.id || ph.pointName === detailPoint.name
                ).length;
                const obsCnt = job.observations.filter(
                  (o) => o.pointId === detailPoint.id || o.targetName === detailPoint.name
                ).length;
                return (
                  <>
                    <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 font-mono space-y-1">
                      <div className="flex justify-between">
                        <span className="text-slate-500">X (北)</span>
                        <span className="font-bold text-slate-900">
                          {fmtCoord(detailPoint.x)} m
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Y (東)</span>
                        <span className="font-bold text-slate-900">
                          {fmtCoord(detailPoint.y)} m
                        </span>
                      </div>
                      <div className="flex justify-between pt-1 border-t border-slate-200 text-[11px]">
                        <span className="text-slate-500">経緯度 (第{activeZone}系)</span>
                        <span className="text-slate-700">
                          {ll.lat.toFixed(6)}°, {ll.lon.toFixed(6)}°
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[11px] bg-white border border-slate-200 rounded-lg p-2.5">
                      <div>
                        <span className="text-slate-400">コード:</span>{' '}
                        <span className="font-bold">{detailPoint.code || '-'}</span>
                      </div>
                      <div>
                        <span className="text-slate-400">境界標:</span>{' '}
                        <span className="font-bold text-[#92400E]">
                          {detailPoint.boundaryMarker || '-'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400">写真/観測:</span>{' '}
                        <span className="font-bold">
                          {photoCnt}枚 / {obsCnt}件
                        </span>
                      </div>
                      {detailPoint.note && (
                        <div className="col-span-2 text-slate-600">
                          <span className="text-slate-400">備考:</span> {detailPoint.note}
                        </div>
                      )}
                    </div>
                    {(() => {
                      const matchedOffsetObs = job.observations.find(
                        (o) =>
                          (o.pointId === detailPoint.id || o.targetName === detailPoint.name) &&
                          o.offsetDetail
                      );
                      return matchedOffsetObs?.offsetDetail ? (
                        <OffsetDetailBody detail={matchedOffsetObs.offsetDetail} />
                      ) : null;
                    })()}
                  </>
                );
              })()}

              <div className="grid grid-cols-2 gap-2">
                {onSetAsStation && (
                  <button
                    type="button"
                    onClick={() => {
                      const pt = detailPoint;
                      setDetailPoint(null);
                      onSetAsStation(pt);
                    }}
                    className="min-h-[40px] rounded-lg bg-amber-50 border border-amber-300 text-amber-950 font-bold"
                  >
                    器械点に設定
                  </button>
                )}
                {onSetAsBacksight && (
                  <button
                    type="button"
                    onClick={() => {
                      onSetAsBacksight(detailPoint);
                      setDetailPoint(null);
                      showNotice(`${detailPoint.name} を後視点に設定しました`);
                    }}
                    className="min-h-[40px] rounded-lg bg-amber-50 border border-amber-300 text-amber-950 font-bold"
                  >
                    後視点に設定
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    handleDuplicate(detailPoint);
                    setDetailPoint(null);
                  }}
                  className="min-h-[40px] rounded-lg bg-slate-100 border border-slate-300 text-slate-800 font-bold"
                >
                  点を複写
                </button>
                {onOpenMap && (
                  <button
                    type="button"
                    onClick={() => {
                      const id = detailPoint.id;
                      if (hiddenIdSet.has(id) && onUpdateHiddenPointIds) {
                        onUpdateHiddenPointIds(hiddenPointIds.filter((hid) => hid !== id));
                      }
                      setDetailPoint(null);
                      onOpenMap(id);
                    }}
                    className="min-h-[40px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold flex items-center justify-center gap-1"
                  >
                    <MapIcon className="w-4 h-4" />
                    <span>
                      {hiddenIdSet.has(detailPoint.id) ? '表示して図面で確認' : '図面で確認'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: 測点確認 (Route/Polyline Station Table) ==================== */}
      {inspectLine && inspectLineStats && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-t-3xl sm:rounded-xl bg-white shadow-2xl overflow-hidden border border-slate-200 pb-safe">
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex items-center justify-between shrink-0">
              <div>
                <div className="text-sm font-extrabold text-slate-900">
                  測点確認: {inspectLine.name}
                </div>
                <div className="text-[11px] font-mono text-slate-600">
                  総延長 {fmtDist(inspectLineStats.totalLength)}m
                  {inspectLineStats.area
                    ? ` · 面積 ${fmtArea(inspectLineStats.area.areaM2)}㎡ (${inspectLineStats.area.tsubo.toFixed(2)}坪) · 外周 ${fmtDist(inspectLineStats.area.perimeter)}m`
                    : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectLine(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-3">
              <table className="w-full text-[11px] font-mono border border-slate-200">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="px-2 py-1.5 text-left">測点</th>
                    <th className="px-2 py-1.5 text-right">単距離</th>
                    <th className="px-2 py-1.5 text-right">追加距離</th>
                    <th className="px-2 py-1.5 text-right">方向角</th>
                    <th className="px-2 py-1.5 text-right">X</th>
                    <th className="px-2 py-1.5 text-right">Y</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {inspectLineStats.rows.map((r, i) => (
                    <tr key={`${r.pt.id}_${i}`} className="hover:bg-slate-50">
                      <td className="px-2 py-1.5 font-bold text-slate-900">{r.pt.name}</td>
                      <td className="px-2 py-1.5 text-right">
                        {i === 0 ? '-' : `${fmtDist(r.legDist)}m`}
                      </td>
                      <td className="px-2 py-1.5 text-right font-bold text-[#92400E]">
                        {fmtDist(r.cumDist)}m
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {r.azRad !== null ? formatDMS(r.azRad) : '-'}
                      </td>
                      <td className="px-2 py-1.5 text-right">{fmtCoord(r.pt.x)}</td>
                      <td className="px-2 py-1.5 text-right">{fmtCoord(r.pt.y)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {editingStationGroupKey && onEditStationGroup && (() => {
        const targetGrp = stationGroups.find((g) => g.key === editingStationGroupKey);
        if (!targetGrp) return null;
        return (
          <StationRetroactiveEditModal
            group={targetGrp}
            points={job.points}
            coordDecimals={coordDecimals}
            onApply={(params) => {
              onEditStationGroup(params);
              setEditingStationGroupKey(null);
            }}
            onClose={() => setEditingStationGroupKey(null)}
          />
        );
      })()}

      {/* Photo Preview Modal */}
      {previewPhoto && (() => {
        const currentPhoto = job.photos.find((p) => p.id === previewPhoto.id) ?? previewPhoto;
        const currentIndex = job.photos.findIndex((p) => p.id === currentPhoto.id);
        const totalPhotos = job.photos.length;

        const goPrev = () => {
          if (totalPhotos <= 1 || currentIndex < 0) return;
          const prevIdx = (currentIndex - 1 + totalPhotos) % totalPhotos;
          setPreviewPhoto(job.photos[prevIdx]);
        };
        const goNext = () => {
          if (totalPhotos <= 1 || currentIndex < 0) return;
          const nextIdx = (currentIndex + 1) % totalPhotos;
          setPreviewPhoto(job.photos[nextIdx]);
        };
        const downloadPreviewPhoto = async () => {
          if (!currentPhoto.dataUrl) return;
          try {
            const res = await exportSinglePhoto(currentPhoto, job.name);
            if (res.ok) {
              setNotice({text: `${currentPhoto.name} を保存しました`, kind: 'ok'});
            } else if (!res.cancelled && res.error) {
              setNotice({text: res.error, kind: 'warn'});
            }
          } catch {
            setNotice({text: '写真の保存に失敗しました', kind: 'warn'});
          }
        };

        return (
          <div
            onClick={() => {
              if (previewFullscreen) {
                setPreviewFullscreen(false);
              } else {
                setPreviewPhoto(null);
              }
            }}
            className={`fixed inset-0 z-50 bg-black flex flex-col items-center justify-center ${
              previewFullscreen ? 'p-0' : 'bg-black/95 p-2 sm:p-4'
            }`}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={
                previewFullscreen
                  ? 'relative w-full h-full flex flex-col'
                  : 'w-full max-w-2xl [@media(orientation:landscape)_and_(max-height:600px)]:max-w-none [@media(orientation:landscape)_and_(max-height:600px)]:h-full flex flex-col [@media(orientation:landscape)_and_(max-height:600px)]:flex-row gap-2 sm:gap-2.5 max-h-[95dvh] [@media(orientation:landscape)_and_(max-height:600px)]:max-h-full'
              }
            >
              {/* Top Toolbar (Portrait / Tall screens; hidden in fullscreen) */}
              {!previewFullscreen && (
                <div className="flex [@media(orientation:landscape)_and_(max-height:600px)]:hidden items-center justify-between gap-2 text-white text-xs px-1 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    {totalPhotos > 1 && currentIndex >= 0 && (
                      <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono font-bold shrink-0">
                        {currentIndex + 1} / {totalPhotos}
                      </span>
                    )}
                    <span className="font-mono font-bold truncate">{currentPhoto.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewPhoto(null)}
                    aria-label="プレビューを閉じる"
                    className="h-8 w-8 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Pinch-Zoom & Pan Image Stage */}
              <div
                className={
                  previewFullscreen
                    ? 'relative w-full h-full flex-1 min-w-0 min-h-0'
                    : 'w-full [@media(orientation:landscape)_and_(max-height:600px)]:flex-1 [@media(orientation:landscape)_and_(max-height:600px)]:min-w-0 [@media(orientation:landscape)_and_(max-height:600px)]:h-full'
                }
              >
                <ZoomablePhotoPreview
                  src={currentPhoto.dataUrl}
                  alt={currentPhoto.name}
                  photoKey={currentPhoto.id}
                  fullscreen={previewFullscreen}
                  onPhotoTap={() => setPreviewFullscreen((v) => !v)}
                  stageClassName={
                    isLandscapePref
                      ? 'aspect-[4/3] max-h-[54dvh] sm:h-[58dvh] sm:aspect-auto [@media(orientation:landscape)_and_(max-height:600px)]:h-full [@media(orientation:landscape)_and_(max-height:600px)]:aspect-auto'
                      : 'aspect-[3/4] max-w-[340px] sm:max-w-none mx-auto max-h-[54dvh] sm:h-[58dvh] sm:aspect-auto [@media(orientation:landscape)_and_(max-height:600px)]:h-full [@media(orientation:landscape)_and_(max-height:600px)]:aspect-auto'
                  }
                  hasPrevNext={totalPhotos > 1 && currentIndex >= 0}
                  onPrev={goPrev}
                  onNext={goNext}
                />
                {previewFullscreen && (
                  <button
                    type="button"
                    onClick={() => setPreviewFullscreen(false)}
                    aria-label="全画面を解除"
                    className="absolute top-2.5 right-2.5 z-30 h-9 px-2.5 rounded-lg bg-black/70 hover:bg-black/90 border border-white/25 text-white text-xs font-bold flex items-center gap-1"
                  >
                    <X className="w-4 h-4" />
                    <span>戻る</span>
                  </button>
                )}
              </div>

              {/* Info & Actions (Bottom in portrait, Right rail in mobile landscape; hidden in fullscreen) */}
              {!previewFullscreen && (
              <div className="w-full [@media(orientation:landscape)_and_(max-height:600px)]:w-60 [@media(orientation:landscape)_and_(max-height:600px)]:h-full [@media(orientation:landscape)_and_(max-height:600px)]:overflow-y-auto [@media(orientation:landscape)_and_(max-height:600px)]:flex [@media(orientation:landscape)_and_(max-height:600px)]:flex-col [@media(orientation:landscape)_and_(max-height:600px)]:justify-between bg-slate-900/95 border border-slate-700 rounded-xl p-2.5 sm:p-3 space-y-2.5 text-white text-xs shrink-0">
                <div className="space-y-2">
                  <div className="hidden [@media(orientation:landscape)_and_(max-height:600px)]:flex items-center justify-between gap-2 pb-1.5 border-b border-slate-700/80">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {totalPhotos > 1 && currentIndex >= 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono font-bold text-[10px] shrink-0">
                          {currentIndex + 1}/{totalPhotos}
                        </span>
                      )}
                      <span className="font-mono font-bold text-[11px] text-amber-300 truncate">写真プレビュー</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPreviewPhoto(null)}
                      aria-label="プレビューを閉じる"
                      className="h-7 w-7 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 flex items-center justify-center shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                    <span className="font-bold truncate">{currentPhoto.name}</span>
                    <span className="text-slate-400 shrink-0">
                      {currentPhoto.createdAt ? `${currentPhoto.createdAt} · ` : ''}
                      {currentPhoto.sizeKb} KB
                    </span>
                  </div>

                  {onUpdatePhoto ? (
                    <div className="flex items-center [@media(orientation:landscape)_and_(max-height:600px)]:flex-col [@media(orientation:landscape)_and_(max-height:600px)]:items-stretch gap-1.5 sm:gap-2">
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Link2 className="w-4 h-4 text-amber-400 shrink-0" />
                        <span className="text-slate-300 font-bold">リンク点:</span>
                      </div>
                      <select
                        value={currentPhoto.pointId ?? ''}
                        onChange={(e) => {
                          const pt = job.points.find((p) => p.id === e.target.value);
                          const updated: JobPhoto = {
                            ...currentPhoto,
                            pointId: pt?.id,
                            pointName: pt?.name,
                          };
                          onUpdatePhoto(updated);
                          setPreviewPhoto(updated);
                        }}
                        className="flex-1 h-8 px-2 rounded bg-slate-800 border border-slate-600 text-white font-mono text-xs"
                      >
                        <option value="">リンクなし</option>
                        {job.points.map((pt) => (
                          <option key={pt.id} value={pt.id}>
                            {pt.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : currentPhoto.pointName ? (
                    <div className="text-[11px] text-amber-300 font-mono">
                      測点リンク: {currentPhoto.pointName}
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap [@media(orientation:landscape)_and_(max-height:600px)]:grid [@media(orientation:landscape)_and_(max-height:600px)]:grid-cols-2 items-center gap-2 font-sans pt-1">
                  {onUpdatePhoto && currentPhoto.dataUrl && (
                    <button
                      type="button"
                      onClick={() => setEditingPhoto(currentPhoto)}
                      className="flex-1 min-w-[72px] min-h-[38px] rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold flex items-center justify-center gap-1"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>編集</span>
                    </button>
                  )}
                  {currentPhoto.dataUrl && (
                    <button
                      type="button"
                      onClick={() => void downloadPreviewPhoto()}
                      className="flex-1 min-w-[72px] min-h-[38px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold flex items-center justify-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>保存</span>
                    </button>
                  )}
                  {onDeletePhoto && (
                    <button
                      type="button"
                      onClick={() => {
                        const nextCandidate =
                          totalPhotos > 1
                            ? job.photos[
                                currentIndex + 1 < totalPhotos
                                  ? currentIndex + 1
                                  : Math.max(0, currentIndex - 1)
                              ]
                            : null;
                        onDeletePhoto(currentPhoto.id);
                        setPreviewPhoto(nextCandidate);
                      }}
                      className="min-h-[38px] px-3 rounded-lg bg-red-600/90 hover:bg-red-500 text-white font-bold flex items-center justify-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>削除</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewPhoto(null)}
                    className="flex-1 min-w-[72px] min-h-[38px] rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-bold"
                  >
                    閉じる
                  </button>
                </div>
              </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Photo Annotation Editor Modal */}
      {editingPhoto && onUpdatePhoto && (
        <PhotoEditorModal
          photo={editingPhoto}
          onSave={(updatedDataUrl, sizeKb) => {
            const updated: JobPhoto = {
              ...editingPhoto,
              dataUrl: updatedDataUrl,
              sizeKb,
            };
            onUpdatePhoto(updated);
            setPreviewPhoto(updated);
            setEditingPhoto(null);
          }}
          onClose={() => setEditingPhoto(null)}
        />
      )}

      {/* Batch External Export Modal */}
      <BatchPhotoExportModal
        isOpen={photoBatchExportOpen}
        photos={job.photos}
        jobName={job.name}
        onClose={() => setPhotoBatchExportOpen(false)}
        onCompleted={(msg) => setNotice({text: msg, kind: 'ok'})}
      />

      <ConfirmDialog
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title ?? ''}
        description={pendingConfirm?.description}
        onConfirm={() => pendingConfirm?.onConfirm()}
        onCancel={() => setPendingConfirm(null)}
      />
      </div>
    </div>
  );
};
