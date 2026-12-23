import React, {useEffect, useMemo, useState} from 'react';
import {NumericInput} from './NumericInput';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  List as ListIcon,
  LocateFixed,
  Map as MapIcon,
  Plus,
  RotateCcw,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import {
  BackgroundMapType,
  CrossSectionSample,
  ElevationUnificationConfig,
  ElevationUnificationManualObs,
  ElevationUnificationManualStation,
  MapOverlayConfig,
  S5Telemetry,
  SequentialMergeMethod,
  StationMergePair,
  StationMergeStep,
  SurveyJob,
  SurveyPoint,
} from '../types/survey';
import {
  buildUnifiedPointsForExport,
  buildUnifiedPointsFromSequential,
  computeElevationUnification,
  computeSequentialMerge,
  DuplicatePairStatus,
  DuplicatePointPair,
  exportSequentialAlignedObsCSV,
  exportSequentialMergeHistoryCSV,
  exportSequentialRawObsCSV,
  exportSequentialStationCorrectionsCSV,
  exportUnificationCorrectedObsCSV,
  exportUnificationDuplicatePairsCSV,
  exportUnificationRawObsCSV,
  exportUnificationResultSummaryCSV,
  exportUnificationStationCorrectionsCSV,
  findDuplicateCandidatesForStep,
  formatSignedMeters,
  normalizeElevationUnificationConfig,
  previewSequentialMergeStep,
  SEQUENTIAL_METHOD_LABELS,
  STATION_COLOR_PALETTE,
} from '../utils/elevationUnification';
import {ExportMetaOptions, exportToCSV, exportToSIMA, triggerFileDownload} from '../utils/simaExchange';
import {fmtHeight} from '../utils/rounding';
import {BACKGROUND_MAP_OPTIONS, SurveyPlanMap} from './SurveyPlanMap';

type PanelTab = 'align' | 'review' | 'export';
type AlignViewMode = 'map' | 'list';

interface ElevationUnificationPanelProps {
  job: SurveyJob;
  extraCurrentSamples?: CrossSectionSample[];
  config?: ElevationUnificationConfig;
  backgroundMap?: BackgroundMapType;
  onChangeBackgroundMap?: (bg: BackgroundMapType) => void;
  mapOverlay?: MapOverlayConfig | null;
  exportMeta?: ExportMetaOptions;
  onChangeConfig: (next: ElevationUnificationConfig) => void;
  onClose: () => void;
}

const DUMMY_TELEMETRY: S5Telemetry = {
  haRad: 0,
  vaRad: Math.PI / 2,
  sd: 0,
  hd: 0,
  vd: 0,
  tiltXSec: 0,
  tiltYSec: 0,
  batteryPct: 100,
  tempC: 20,
  pressureHpa: 1013.2,
  ppm: 0,
  prismLocked: false,
  edmMode: 'STD',
  trackingMode: 'MANUAL',
  face: 1,
  laserPointer: false,
  tracklight: false,
  laserPlummet: false,
  isMeasuring: false,
  isSearching: false,
  isSlewing: false,
};

const NETWORK_STATUS_LABELS: Record<DuplicatePairStatus, string> = {
  auto_confirmed: '自動確定',
  xy_candidate: 'XY候補',
  name_mismatch_warning: '座標差警告',
  ambiguous_candidate: '複数候補',
};

export const ElevationUnificationPanel: React.FC<ElevationUnificationPanelProps> = ({
  job,
  extraCurrentSamples,
  config: externalConfig,
  backgroundMap: propBackgroundMap,
  onChangeBackgroundMap,
  mapOverlay = null,
  exportMeta,
  onChangeConfig,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<PanelTab>('align');
  const [alignViewMode, setAlignViewMode] = useState<AlignViewMode>('map');
  const [localBackgroundMap, setLocalBackgroundMap] = useState<BackgroundMapType>(
    propBackgroundMap ?? 'gsi_pale'
  );
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [showNetworkAdvanced, setShowNetworkAdvanced] = useState(false);

  const [selectedTargetStationKey, setSelectedTargetStationKey] = useState<string>('');
  const [draftRefObsId, setDraftRefObsId] = useState<string | null>(null);
  const [draftTargetObsId, setDraftTargetObsId] = useState<string | null>(null);
  const [draftPairs, setDraftPairs] = useState<StationMergePair[]>([]);
  const [draftMethodOverride, setDraftMethodOverride] = useState<SequentialMergeMethod | null>(
    null
  );
  const [expandedStepIds, setExpandedStepIds] = useState<string[]>([]);
  const [nearbyPickObsIds, setNearbyPickObsIds] = useState<string[]>([]);
  const [resultStationFilter, setResultStationFilter] = useState<string>('all');
  const [resultErrorOnly, setResultErrorOnly] = useState(false);
  const [hiddenStationKeys, setHiddenStationKeys] = useState<string[]>([]);
  const [notice, setNotice] = useState<{text: string; tone: 'ok' | 'warn'} | null>(null);
  const [mapFitSeq, setMapFitSeq] = useState<number>(1);
  const [sheetExpanded, setSheetExpanded] = useState(false);

  // Strictly 2-way toggle: 点名 | 高さ (no 両方)
  const [mapLabelMode, setMapLabelMode] = useState<'name' | 'elevation'>('name');
  const [showRadialLines, setShowRadialLines] = useState<boolean>(true);
  // Focus map on aligned group + current target station when 3+ stations exist
  const [focusActiveOnly, setFocusActiveOnly] = useState<boolean>(true);

  const initialConfig = externalConfig ?? job.elevationUnification;
  const [kbmStepActive, setKbmStepActive] = useState<boolean>(
    () => (initialConfig?.mergeSteps?.length ?? 0) === 0
  );
  const [pendingKbmKey, setPendingKbmKey] = useState<string | null>(
    () => initialConfig?.settings?.baseStationKey ?? null
  );
  const [pendingKbmType, setPendingKbmType] = useState<'obs' | 'station'>(
    () => initialConfig?.settings?.kbmTargetType ?? 'obs'
  );
  const [pendingKbmObsId, setPendingKbmObsId] = useState<string | null>(
    () => initialConfig?.settings?.kbmObsId ?? null
  );
  const [pendingKbmZInput, setPendingKbmZInput] = useState<string>(() =>
    typeof initialConfig?.settings?.kbmBenchmarkZ === 'number' &&
    Number.isFinite(initialConfig.settings.kbmBenchmarkZ)
      ? initialConfig.settings.kbmBenchmarkZ.toFixed(3)
      : ''
  );
  const [undoStack, setUndoStack] = useState<ElevationUnificationConfig[]>([]);

  // Manual station / obs entry
  const [showAddStation, setShowAddStation] = useState(false);
  const [newStName, setNewStName] = useState('T2');
  const [newStZ, setNewStZ] = useState('10.000');
  const [newStHi, setNewStHi] = useState('1.500');
  const [showAddObs, setShowAddObs] = useState(false);
  const [obsStKey, setObsStKey] = useState('');
  const [obsPtName, setObsPtName] = useState('');
  const [obsX, setObsX] = useState('0.000');
  const [obsY, setObsY] = useState('0.000');
  const [obsZ, setObsZ] = useState('10.000');
  const [obsHt, setObsHt] = useState('1.500');

  const effectiveBackgroundMap = propBackgroundMap ?? localBackgroundMap;
  const handleChangeBackgroundMap = (next: BackgroundMapType) => {
    setLocalBackgroundMap(next);
    onChangeBackgroundMap?.(next);
  };

  const config = useMemo(
    () => normalizeElevationUnificationConfig(externalConfig ?? job.elevationUnification),
    [externalConfig, job.elevationUnification]
  );

  const seq = useMemo(
    () => computeSequentialMerge(job, config, extraCurrentSamples),
    [job, config, extraCurrentSamples]
  );

  const networkResult = useMemo(
    () =>
      showNetworkAdvanced
        ? computeElevationUnification(job, config, extraCurrentSamples)
        : null,
    [showNetworkAdvanced, job, config, extraCurrentSamples]
  );

  const unalignedStations = useMemo(
    () => seq.stations.filter((s) => !s.isAligned),
    [seq.stations]
  );
  const alignedStations = useMemo(
    () => seq.stations.filter((s) => s.isAligned),
    [seq.stations]
  );

  useEffect(() => {
    setHiddenStationKeys([]);
    setUndoStack([]);
    setDraftPairs([]);
    setDraftRefObsId(null);
    setDraftTargetObsId(null);
    setNearbyPickObsIds([]);
    const hasSteps = (job.elevationUnification?.mergeSteps?.length ?? 0) > 0;
    setKbmStepActive(!hasSteps);
    setPendingKbmKey(job.elevationUnification?.settings?.baseStationKey ?? null);
    setPendingKbmType(job.elevationUnification?.settings?.kbmTargetType ?? 'obs');
    setPendingKbmObsId(job.elevationUnification?.settings?.kbmObsId ?? null);
    const bz = job.elevationUnification?.settings?.kbmBenchmarkZ;
    setPendingKbmZInput(
      typeof bz === 'number' && Number.isFinite(bz) ? bz.toFixed(3) : ''
    );
  }, [job.id]);

  const hiddenStationKeySet = useMemo(
    () => new Set(hiddenStationKeys),
    [hiddenStationKeys]
  );

  useEffect(() => {
    if (hiddenStationKeys.length === 0) return;
    const valid = new Set(seq.stations.map((s) => s.key));
    const filtered = hiddenStationKeys.filter((k) => valid.has(k));
    if (filtered.length !== hiddenStationKeys.length) {
      setHiddenStationKeys(filtered);
    }
  }, [seq.stations, hiddenStationKeys]);

  const toggleStationVisibility = (stationKey: string) => {
    setHiddenStationKeys((prev) =>
      prev.includes(stationKey)
        ? prev.filter((k) => k !== stationKey)
        : [...prev, stationKey]
    );
    setNearbyPickObsIds([]);
  };

  const targetStation = useMemo(
    () => unalignedStations.find((s) => s.key === selectedTargetStationKey) ?? null,
    [unalignedStations, selectedTargetStationKey]
  );

  const isFocusFilterEffective =
    focusActiveOnly &&
    !kbmStepActive &&
    Boolean(targetStation) &&
    seq.stations.length >= 3 &&
    unalignedStations.length >= 2;

  const isStationVisible = (stationKey: string, isAligned: boolean) => {
    if (hiddenStationKeySet.has(stationKey)) return false;
    if (isFocusFilterEffective && !isAligned && stationKey !== targetStation?.key) {
      return false;
    }
    return true;
  };

  const visibleObservations = useMemo(
    () =>
      seq.correctedObservations.filter((o) =>
        isStationVisible(o.stationKey, o.isAligned)
      ),
    [seq.correctedObservations, hiddenStationKeySet, isFocusFilterEffective, targetStation?.key]
  );

  const stationCoordsByKey = useMemo(() => {
    const out = new Map<string, {x: number; y: number; z: number; isTrueCoord: boolean}>();
    const obsBySt = new Map<string, Array<{x: number; y: number}>>();
    for (const o of seq.correctedObservations) {
      const arr = obsBySt.get(o.stationKey) ?? [];
      arr.push({x: o.x, y: o.y});
      obsBySt.set(o.stationKey, arr);
    }
    for (const s of seq.stations) {
      const z = s.isAligned && s.correctedStationZ !== null ? s.correctedStationZ : s.stationZ;
      if (
        typeof s.stationX === 'number' &&
        Number.isFinite(s.stationX) &&
        typeof s.stationY === 'number' &&
        Number.isFinite(s.stationY)
      ) {
        out.set(s.key, {x: s.stationX, y: s.stationY, z, isTrueCoord: true});
      } else {
        const list = obsBySt.get(s.key);
        if (list && list.length > 0) {
          out.set(s.key, {
            x: list.reduce((a, b) => a + b.x, 0) / list.length,
            y: list.reduce((a, b) => a + b.y, 0) / list.length,
            z,
            isTrueCoord: false,
          });
        }
      }
    }
    return out;
  }, [seq.stations, seq.correctedObservations]);

  const effectivePendingKbmKey =
    pendingKbmKey || seq.baseStationKey || seq.stations[0]?.key || '';

  useEffect(() => {
    if (unalignedStations.length === 0) {
      if (selectedTargetStationKey) setSelectedTargetStationKey('');
      return;
    }
    const stillValid = unalignedStations.some((s) => s.key === selectedTargetStationKey);
    if (!stillValid) {
      setSelectedTargetStationKey(unalignedStations[0].key);
      setDraftPairs([]);
      setDraftMethodOverride(null);
      setDraftRefObsId(null);
      setDraftTargetObsId(null);
      setNearbyPickObsIds([]);
    }
  }, [unalignedStations, selectedTargetStationKey]);

  // targetStation is derived above visibleObservations so focusActiveOnly can reference it

  const flashNotice = (text: string, tone: 'ok' | 'warn' = 'ok') => {
    setNotice({text, tone});
    window.setTimeout(() => {
      setNotice((cur) => (cur?.text === text ? null : cur));
    }, 2600);
  };

  const commitConfig = (next: ElevationUnificationConfig, recordUndo = false) => {
    if (recordUndo) {
      setUndoStack((prev) => [...prev.slice(-14), config]);
    }
    onChangeConfig({
      ...next,
      lastCalculatedAt: new Date().toISOString(),
    });
  };

  const updateSettings = (patch: Partial<ElevationUnificationConfig['settings']>) => {
    commitConfig({
      ...config,
      settings: {...config.settings, ...patch},
    });
  };

  const obsById = useMemo(() => {
    const map = new Map<string, (typeof seq.correctedObservations)[number]>();
    for (const o of seq.correctedObservations) map.set(o.id, o);
    return map;
  }, [seq.correctedObservations]);

  const effectiveDraftMethod: SequentialMergeMethod =
    draftMethodOverride ?? config.settings.sequentialMethod ?? 'mean';

  const draftPreview = useMemo(() => {
    if (!targetStation) return null;
    return previewSequentialMergeStep(seq, targetStation.key, draftPairs, effectiveDraftMethod);
  }, [seq, targetStation, draftPairs, effectiveDraftMethod]);

  const tryCommitDraftSelection = (refId: string | null, targetId: string | null) => {
    if (!refId || !targetId || !targetStation) return;
    const refObs = obsById.get(refId);
    const targetObs = obsById.get(targetId);
    if (!refObs || !targetObs) return;
    if (!refObs.isAligned || targetObs.stationKey !== targetStation.key) return;

    if (draftPairs.some((p) => p.refObsId === refId && p.targetObsId === targetId)) {
      flashNotice('同じ組み合わせは追加済みです', 'warn');
      setDraftRefObsId(null);
      setDraftTargetObsId(null);
      return;
    }

    const newPair: StationMergePair = {
      id: `pair_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      refObsId: refObs.id,
      refStationKey: refObs.stationKey,
      refStationName: refObs.stationName,
      refPointName: refObs.pointName,
      targetObsId: targetObs.id,
      targetStationKey: targetObs.stationKey,
      targetStationName: targetObs.stationName,
      targetPointName: targetObs.pointName,
    };
    setDraftPairs((prev) => [...prev, newPair]);
    setDraftRefObsId(null);
    setDraftTargetObsId(null);
    setNearbyPickObsIds([]);
    flashNotice(`${refObs.pointName} ⇄ ${targetObs.pointName} を追加`);
  };

  const handleConfirmKbm = () => {
    const parsedZ = pendingKbmZInput.trim() === '' ? undefined : parseFloat(pendingKbmZInput);
    const validBenchmarkZ =
      typeof parsedZ === 'number' && Number.isFinite(parsedZ) ? parsedZ : undefined;

    if (pendingKbmZInput.trim() !== '' && validBenchmarkZ === undefined) {
      flashNotice('既知高Zは数値で入力してください', 'warn');
      return;
    }

    const chosenObs =
      pendingKbmType === 'obs' && pendingKbmObsId
        ? obsById.get(pendingKbmObsId) ?? null
        : null;
    const chosenStationKey = chosenObs
      ? chosenObs.stationKey
      : effectivePendingKbmKey;
    const chosenStation = seq.stations.find((s) => s.key === chosenStationKey);
    if (!chosenStation) return;

    const nextTargetType: 'obs' | 'station' = chosenObs ? 'obs' : 'station';
    const nextObsId = chosenObs ? chosenObs.id : undefined;
    const nextPointName = chosenObs ? chosenObs.pointName : chosenStation.name;

    const isStationChanging = seq.baseStationKey !== chosenStation.key;
    const isMetaChanging =
      config.settings.kbmTargetType !== nextTargetType ||
      config.settings.kbmObsId !== nextObsId ||
      config.settings.kbmBenchmarkZ !== validBenchmarkZ;
    const hasSteps = (config.mergeSteps?.length ?? 0) > 0;

    if (isStationChanging || isMetaChanging) {
      commitConfig(
        {
          ...config,
          mergeSteps: isStationChanging && hasSteps ? [] : config.mergeSteps ?? [],
          settings: {
            ...config.settings,
            baseStationKey: chosenStation.key,
            kbmTargetType: nextTargetType,
            kbmObsId: nextObsId,
            kbmPointName: nextPointName,
            kbmBenchmarkZ: validBenchmarkZ,
          },
        },
        true
      );
      if (isStationChanging) {
        setDraftPairs([]);
        setDraftRefObsId(null);
        setDraftTargetObsId(null);
        setNearbyPickObsIds([]);
        const nextUnaligned = seq.stations.find((s) => s.key !== chosenStation.key);
        if (nextUnaligned) setSelectedTargetStationKey(nextUnaligned.key);
      }
    }

    setPendingKbmKey(chosenStation.key);
    setPendingKbmType(nextTargetType);
    setPendingKbmObsId(nextObsId ?? null);
    setKbmStepActive(false);
    setActiveTab('align');

    const kbmLabel = chosenObs
      ? `器械点${chosenObs.stationName} ${chosenObs.pointName}`
      : `器械点${chosenStation.name}`;
    const zSuffix = validBenchmarkZ !== undefined ? ` (Z ${fmtHeight(validBenchmarkZ)}m)` : '';
    flashNotice(
      isStationChanging && hasSteps
        ? `KBMを ${kbmLabel}${zSuffix} に変更しました（「戻す」で復元できます）`
        : `KBMを ${kbmLabel}${zSuffix} に設定しました`,
      isStationChanging && hasSteps ? 'warn' : 'ok'
    );
  };

  const handleOpenKbmStep = () => {
    setPendingKbmKey(seq.baseStationKey ?? seq.stations[0]?.key ?? null);
    setPendingKbmType(seq.kbmObsId ? 'obs' : config.settings.kbmTargetType ?? 'obs');
    setPendingKbmObsId(seq.kbmObsId ?? null);
    setPendingKbmZInput(
      seq.kbmBenchmarkZ !== null ? seq.kbmBenchmarkZ.toFixed(3) : ''
    );
    setKbmStepActive(true);
    setDraftRefObsId(null);
    setDraftTargetObsId(null);
    setNearbyPickObsIds([]);
    setActiveTab('align');
    setAlignViewMode('map');
  };

  const handleSelectObs = (obsId: string) => {
    const obs = obsById.get(obsId);
    if (!obs) return;
    setNearbyPickObsIds([]);
    if (kbmStepActive) {
      setPendingKbmType('obs');
      setPendingKbmObsId(obs.id);
      setPendingKbmKey(obs.stationKey);
      flashNotice(`KBM候補: 器械点${obs.stationName} ${obs.pointName}`);
      return;
    }
    if (!targetStation) {
      flashNotice('全器械点が揃っています。「一覧」から調整できます', 'warn');
      return;
    }
    if (obs.isAligned) {
      const nextRef = draftRefObsId === obs.id ? null : obs.id;
      setDraftRefObsId(nextRef);
      if (nextRef && draftTargetObsId) {
        tryCommitDraftSelection(nextRef, draftTargetObsId);
      }
      return;
    }
    if (obs.stationKey === targetStation.key) {
      const nextTarget = draftTargetObsId === obs.id ? null : obs.id;
      setDraftTargetObsId(nextTarget);
      if (draftRefObsId && nextTarget) {
        tryCommitDraftSelection(draftRefObsId, nextTarget);
      }
      return;
    }
    setSelectedTargetStationKey(obs.stationKey);
    setDraftPairs([]);
    setDraftRefObsId(null);
    setDraftTargetObsId(obs.id);
    flashNotice(`相手側を ${obs.stationName} に切替`);
  };

  const mapTapOverlapTolM = useMemo(() => {
    if (seq.correctedObservations.length <= 1) return 0.5;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const o of seq.correctedObservations) {
      if (o.x < minX) minX = o.x;
      if (o.x > maxX) maxX = o.x;
      if (o.y < minY) minY = o.y;
      if (o.y > maxY) maxY = o.y;
    }
    const span = Math.max(maxX - minX, maxY - minY, 1);
    return Math.max(0.2, Math.min(2.0, span * 0.035));
  }, [seq.correctedObservations]);

  const handleMapPointTap = (pointId: string) => {
    if (pointId.startsWith('st_node::')) {
      const stKey = pointId.slice('st_node::'.length);
      const st = seq.stations.find((s) => s.key === stKey);
      if (!st) return;
      setNearbyPickObsIds([]);
      if (kbmStepActive) {
        setPendingKbmType('station');
        setPendingKbmObsId(null);
        setPendingKbmKey(st.key);
        flashNotice(`KBM候補: 器械点${st.name}`);
      } else if (!st.isAligned && targetStation?.key !== st.key) {
        setSelectedTargetStationKey(st.key);
        setDraftPairs([]);
        setDraftRefObsId(null);
        setDraftTargetObsId(null);
        flashNotice(`相手側を ${st.name} に切替`);
      }
      return;
    }
    const tapped = obsById.get(pointId);
    if (!tapped) return;
    if (kbmStepActive) {
      const nearbyKbm = visibleObservations
        .filter((o) => Math.hypot(o.x - tapped.x, o.y - tapped.y) <= mapTapOverlapTolM)
        .sort((a, b) => {
          const dA = Math.hypot(a.x - tapped.x, a.y - tapped.y);
          const dB = Math.hypot(b.x - tapped.x, b.y - tapped.y);
          if (Math.abs(dA - dB) > 1e-4) return dA - dB;
          return a.pointName.localeCompare(b.pointName, 'ja');
        });
      if (nearbyKbm.length >= 2) {
        setNearbyPickObsIds(nearbyKbm.map((o) => o.id));
        return;
      }
      setPendingKbmType('obs');
      setPendingKbmObsId(tapped.id);
      setPendingKbmKey(tapped.stationKey);
      flashNotice(`KBM候補: 器械点${tapped.stationName} ${tapped.pointName}`);
      return;
    }
    const nearby = visibleObservations
      .filter((o) => Math.hypot(o.x - tapped.x, o.y - tapped.y) <= mapTapOverlapTolM)
      .sort((a, b) => {
        const rank = (o: (typeof visibleObservations)[number]) => {
          if (o.isAligned) return 0;
          if (targetStation && o.stationKey === targetStation.key) return 1;
          return 2;
        };
        const rDiff = rank(a) - rank(b);
        if (rDiff !== 0) return rDiff;
        const dA = Math.hypot(a.x - tapped.x, a.y - tapped.y);
        const dB = Math.hypot(b.x - tapped.x, b.y - tapped.y);
        if (Math.abs(dA - dB) > 1e-4) return dA - dB;
        return a.pointName.localeCompare(b.pointName, 'ja');
      });

    if (nearby.length >= 2) {
      setNearbyPickObsIds(nearby.map((o) => o.id));
      return;
    }
    handleSelectObs(pointId);
  };

  const handleAutoSuggestPairs = () => {
    if (!targetStation) return;
    const cands = findDuplicateCandidatesForStep(
      seq,
      targetStation.key,
      config.settings.xyToleranceM
    );
    if (cands.length === 0) {
      flashNotice('近い同一点が見つかりませんでした。図面から直接タップしてください', 'warn');
      return;
    }
    const existingKeys = new Set(draftPairs.map((p) => `${p.refObsId}__${p.targetObsId}`));
    const added = cands.filter(
      (c) => !existingKeys.has(`${c.refObsId}__${c.targetObsId}`)
    );
    if (added.length === 0) {
      flashNotice('提案できるペアは既に追加済みです', 'warn');
      return;
    }
    setDraftPairs((prev) => [...prev, ...added]);
    flashNotice(`${added.length}組の候補を追加しました`);
  };

  const handleCommitMergeStep = () => {
    if (!targetStation || !draftPreview || !draftPreview.ok) return;
    const step: StationMergeStep = {
      id: `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      targetStationKey: targetStation.key,
      targetStationName: targetStation.name,
      pairs: draftPairs,
      method: effectiveDraftMethod,
      createdAt: new Date().toISOString(),
    };
    const nextName = targetStation.name;
    const nextDelta = draftPreview.deltaZM;
    commitConfig(
      {
        ...config,
        workflowMode: 'sequential',
        mergeSteps: [...(config.mergeSteps ?? []), step],
      },
      true
    );
    setDraftPairs([]);
    setDraftMethodOverride(null);
    setDraftRefObsId(null);
    setDraftTargetObsId(null);
    setNearbyPickObsIds([]);
    setSheetExpanded(false);
    flashNotice(
      draftPreview.hasErrorWarning
        ? `${nextName} を揃えました（${formatSignedMeters(nextDelta)} · 要確認あり）`
        : `${nextName} を揃えました（${formatSignedMeters(nextDelta)}）`,
      draftPreview.hasErrorWarning ? 'warn' : 'ok'
    );
  };

  const handleExcludeWorstDraftPair = () => {
    if (!draftPreview) return;
    const active = draftPreview.pairs.filter((p) => !p.excluded && p.valid && p.residualM !== null);
    if (active.length <= 1) {
      flashNotice('最低1組は残す必要があります', 'warn');
      return;
    }
    const worst = [...active].sort(
      (a, b) => Math.abs(b.residualM ?? 0) - Math.abs(a.residualM ?? 0)
    )[0];
    if (!worst) return;
    setDraftPairs((prev) => prev.map((x) => (x.id === worst.id ? {...x, excluded: true} : x)));
    flashNotice(`${worst.refPointName}⇄${worst.targetPointName} を除外しました`);
  };

  const handleUpdateCommittedStepMethod = (stepId: string, method: SequentialMergeMethod) => {
    const existing = config.mergeSteps ?? [];
    commitConfig(
      {
        ...config,
        mergeSteps: existing.map((s) => (s.id === stepId ? {...s, method} : s)),
      },
      true
    );
    flashNotice(`計算方式を「${SEQUENTIAL_METHOD_LABELS[method]}」に変更`);
  };

  const handleToggleCommittedPairExcluded = (stepId: string, pairId: string) => {
    const existing = config.mergeSteps ?? [];
    const targetStep = existing.find((s) => s.id === stepId);
    const targetPair = targetStep?.pairs.find((p) => p.id === pairId);
    if (!targetStep || !targetPair) return;
    if (!targetPair.excluded) {
      const remainingActive = targetStep.pairs.filter((p) => !p.excluded && p.id !== pairId);
      if (remainingActive.length === 0) {
        flashNotice('最低1組は必要です（全解除は「やり直す」を押してください）', 'warn');
        return;
      }
    }
    commitConfig(
      {
        ...config,
        mergeSteps: existing.map((s) =>
          s.id === stepId
            ? {
                ...s,
                pairs: s.pairs.map((p) => (p.id === pairId ? {...p, excluded: !p.excluded} : p)),
              }
            : s
        ),
      },
      true
    );
  };

  const handleSetCommittedPairWeight = (stepId: string, pairId: string, weight: number) => {
    const existing = config.mergeSteps ?? [];
    commitConfig(
      {
        ...config,
        mergeSteps: existing.map((s) =>
          s.id === stepId
            ? {
                ...s,
                pairs: s.pairs.map((p) => (p.id === pairId ? {...p, weight} : p)),
              }
            : s
        ),
      },
      true
    );
  };

  const handleExcludeWorstCommittedPair = (stepId: string) => {
    const resolved = seq.mergeStepsResolved.find((s) => s.id === stepId);
    if (!resolved) return;
    const active = resolved.pairs.filter((p) => !p.excluded && p.valid && p.residualM !== null);
    if (active.length <= 1) {
      flashNotice('最低1組は残す必要があります', 'warn');
      return;
    }
    const worst = [...active].sort(
      (a, b) => Math.abs(b.residualM ?? 0) - Math.abs(a.residualM ?? 0)
    )[0];
    if (!worst) return;
    handleToggleCommittedPairExcluded(stepId, worst.id);
    flashNotice(`ズレ最大の組（${worst.refPointName}⇄${worst.targetPointName}）を外しました`);
  };

  const handleToggleNetworkPair = (pair: DuplicatePointPair) => {
    const adopted = new Set(config.adoptedPairKeys);
    const excluded = new Set(config.excludedPairKeys);
    if (pair.active) {
      excluded.add(pair.pairKey);
      adopted.delete(pair.pairKey);
    } else {
      excluded.delete(pair.pairKey);
      if (!pair.defaultActive) adopted.add(pair.pairKey);
    }
    commitConfig({
      ...config,
      adoptedPairKeys: Array.from(adopted),
      excludedPairKeys: Array.from(excluded),
    });
  };

  const handleUndoStepAndDownstream = (stepId: string) => {
    const existing = config.mergeSteps ?? [];
    const idx = existing.findIndex((s) => s.id === stepId);
    if (idx < 0) return;
    const removed = existing[idx];
    commitConfig(
      {
        ...config,
        mergeSteps: existing.slice(0, idx),
      },
      true
    );
    setSelectedTargetStationKey(removed.targetStationKey);
    setDraftPairs(removed.pairs);
    setDraftMethodOverride(removed.method ?? null);
    setDraftRefObsId(null);
    setDraftTargetObsId(null);
    setNearbyPickObsIds([]);
    setKbmStepActive(false);
    setActiveTab('align');
    flashNotice(`${removed.targetStationName} をやり直し状態に戻しました`);
  };

  const canSmartUndo =
    Boolean(draftTargetObsId) ||
    Boolean(draftRefObsId) ||
    draftPairs.length > 0 ||
    undoStack.length > 0 ||
    (config.mergeSteps?.length ?? 0) > 0;

  const handleSmartUndo = () => {
    if (draftTargetObsId) {
      setDraftTargetObsId(null);
      flashNotice('相手側の選択を取り消しました');
      return;
    }
    if (draftRefObsId) {
      setDraftRefObsId(null);
      flashNotice('基準側の選択を取り消しました');
      return;
    }
    if (draftPairs.length > 0) {
      const removed = draftPairs[draftPairs.length - 1];
      setDraftPairs((prev) => prev.slice(0, -1));
      flashNotice(`${removed.refPointName}⇄${removed.targetPointName} を取り消しました`);
      return;
    }
    if (undoStack.length > 0) {
      const prevCfg = undoStack[undoStack.length - 1];
      setUndoStack((prev) => prev.slice(0, -1));
      onChangeConfig({
        ...prevCfg,
        lastCalculatedAt: new Date().toISOString(),
      });
      setPendingKbmKey(prevCfg.settings.baseStationKey ?? null);
      setPendingKbmType(prevCfg.settings.kbmTargetType ?? 'obs');
      setPendingKbmObsId(prevCfg.settings.kbmObsId ?? null);
      const bz = prevCfg.settings.kbmBenchmarkZ;
      setPendingKbmZInput(
        typeof bz === 'number' && Number.isFinite(bz) ? bz.toFixed(3) : ''
      );
      setKbmStepActive(false);
      flashNotice('直前の変更を元に戻しました');
      return;
    }
    const last = (config.mergeSteps ?? [])[(config.mergeSteps?.length ?? 0) - 1];
    if (last) {
      handleUndoStepAndDownstream(last.id);
    }
  };

  const toggleStepExpanded = (stepId: string) => {
    setExpandedStepIds((prev) =>
      prev.includes(stepId) ? prev.filter((id) => id !== stepId) : [...prev, stepId]
    );
  };

  const errorIndex = useMemo(() => {
    const heightErrorPairs: Array<{
      id: string;
      label: string;
      valueLabel: string;
      detail: string;
      stepId?: string;
    }> = [];
    const xyErrorPairs: Array<{
      id: string;
      label: string;
      valueLabel: string;
      detail: string;
      stepId?: string;
    }> = [];
    const obsFlags = new Map<string, {heightErr: boolean; xyErr: boolean}>();
    const markObs = (id: string | undefined, kind: 'z' | 'xy') => {
      if (!id) return;
      const cur = obsFlags.get(id) ?? {heightErr: false, xyErr: false};
      if (kind === 'z') cur.heightErr = true;
      if (kind === 'xy') cur.xyErr = true;
      obsFlags.set(id, cur);
    };

    for (const st of seq.mergeStepsResolved) {
      for (const p of st.pairs) {
        if (p.excluded) continue;
        if (p.isOutlierCandidate && p.residualM !== null) {
          heightErrorPairs.push({
            id: `hz_${p.id}`,
            label: `${p.refStationName}:${p.refPointName} ⇄ ${p.targetStationName}:${p.targetPointName}`,
            valueLabel: formatSignedMeters(p.residualM),
            detail: p.outlierReason || '残差超過',
            stepId: st.id,
          });
          markObs(p.refObsId, 'z');
          markObs(p.targetObsId, 'z');
        }
        if (p.isXyWarning && p.horizontalDistM !== null) {
          xyErrorPairs.push({
            id: `xy_${p.id}`,
            label: `${p.refStationName}:${p.refPointName} ⇄ ${p.targetStationName}:${p.targetPointName}`,
            valueLabel: `ΔXY ${p.horizontalDistM.toFixed(3)}m`,
            detail: `許容 ${config.settings.xyToleranceM.toFixed(3)}m 超過`,
            stepId: st.id,
          });
          markObs(p.refObsId, 'xy');
          markObs(p.targetObsId, 'xy');
        }
      }
    }

    for (const ce of seq.closureErrors) {
      heightErrorPairs.push({
        id: `cl_${ce.pairKey}`,
        label: `${ce.stationAName}:${ce.pointNameA} ⇄ ${ce.stationBName}:${ce.pointNameB}`,
        valueLabel: formatSignedMeters(ce.residualM),
        detail: '閉合差',
      });
      if (ce.horizontalDistM > config.settings.xyToleranceM) {
        xyErrorPairs.push({
          id: `clxy_${ce.pairKey}`,
          label: `${ce.stationAName}:${ce.pointNameA} ⇄ ${ce.stationBName}:${ce.pointNameB}`,
          valueLabel: `ΔXY ${ce.horizontalDistM.toFixed(3)}m`,
          detail: '閉合点の水平差超過',
        });
      }
      const [idA, idB] = ce.pairKey.split('__');
      markObs(idA, 'z');
      markObs(idB, 'z');
      if (ce.horizontalDistM > config.settings.xyToleranceM) {
        markObs(idA, 'xy');
        markObs(idB, 'xy');
      }
    }

    return {
      heightErrorPairs,
      xyErrorPairs,
      obsFlags,
      totalCount: heightErrorPairs.length + xyErrorPairs.length,
    };
  }, [seq.mergeStepsResolved, seq.closureErrors, config.settings.xyToleranceM]);

  const mapPoints = useMemo<SurveyPoint[]>(() => {
    const showStationPrefix =
      mapLabelMode === 'name' && seq.stations.length >= 2 && !kbmStepActive;
    const obsPts: SurveyPoint[] = visibleObservations.map((o) => ({
      id: o.id,
      name: showStationPrefix ? `${o.stationName}:${o.pointName}` : o.pointName,
      x: o.x,
      y: o.y,
      z: o.isAligned && o.correctedZ !== null ? o.correctedZ : o.observedZ,
      code: o.stationName,
      type: 'measured',
      createdAt: o.observedAt || '',
      stationSessionId: o.stationKey,
      stationName: o.stationName,
    }));
    const stationPts: SurveyPoint[] = [];
    for (const s of seq.stations) {
      if (!isStationVisible(s.key, s.isAligned)) continue;
      const coord = stationCoordsByKey.get(s.key);
      if (!coord) continue;
      stationPts.push({
        id: `st_node::${s.key}`,
        name: s.name,
        x: coord.x,
        y: coord.y,
        z: coord.z,
        code: s.isBase ? 'KBM' : '器械点',
        type: 'station',
        createdAt: s.setupAt || '',
        stationSessionId: s.key,
        stationName: s.name,
      });
    }
    return [...stationPts, ...obsPts];
  }, [
    visibleObservations,
    seq.stations,
    hiddenStationKeySet,
    isFocusFilterEffective,
    targetStation?.key,
    stationCoordsByKey,
    mapLabelMode,
    kbmStepActive,
  ]);

  useEffect(() => {
    if (alignViewMode !== 'map' || activeTab !== 'align') return;
    if (seq.correctedObservations.length === 0) return;
    const raf = window.requestAnimationFrame(() => {
      setMapFitSeq((n) => n + 1);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [job.id, alignViewMode, activeTab, seq.correctedObservations.length]);

  const mapFocusRequest = useMemo(
    () => ({seq: mapFitSeq, mode: 'fit_visible' as const}),
    [mapFitSeq]
  );

  const mapPointColorOverrides = useMemo<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const o of seq.correctedObservations) {
      if (kbmStepActive && pendingKbmType === 'obs' && o.id === pendingKbmObsId) {
        out[o.id] = '#0F172A';
      } else {
        out[o.id] = o.stationColor;
      }
    }
    for (const s of seq.stations) {
      out[`st_node::${s.key}`] =
        kbmStepActive && pendingKbmType === 'station' && s.key === effectivePendingKbmKey
          ? '#0F172A'
          : kbmStepActive
          ? s.rawColor
          : s.color;
    }
    return out;
  }, [
    seq.correctedObservations,
    seq.stations,
    kbmStepActive,
    pendingKbmType,
    pendingKbmObsId,
    effectivePendingKbmKey,
  ]);

  const mapPickedBadges = useMemo<Record<string, {label: string; color?: string}>>(() => {
    const out: Record<string, {label: string; color?: string}> = {};
    if (kbmStepActive) {
      if (pendingKbmType === 'obs' && pendingKbmObsId) {
        out[pendingKbmObsId] = {label: 'KBM選択中', color: '#0F172A'};
      } else if (pendingKbmType === 'station' && effectivePendingKbmKey) {
        out[`st_node::${effectivePendingKbmKey}`] = {label: 'KBM選択中', color: '#0F172A'};
      }
      return out;
    }

    if (seq.kbmTargetType === 'obs' && seq.kbmObsId) {
      out[seq.kbmObsId] = {label: 'KBM', color: seq.unifiedColor};
    } else {
      for (const s of seq.stations) {
        if (s.isBase) {
          out[`st_node::${s.key}`] = {label: 'KBM', color: seq.unifiedColor};
        }
      }
    }

    for (const [obsId, flag] of errorIndex.obsFlags.entries()) {
      if (flag.heightErr) {
        out[obsId] = {label: 'Z誤差', color: '#DC2626'};
      } else if (flag.xyErr) {
        out[obsId] = {label: 'XY誤差', color: '#D97706'};
      }
    }
    for (const p of draftPairs) {
      if (p.excluded) continue;
      out[p.refObsId] = {label: '基準', color: seq.unifiedColor};
      out[p.targetObsId] = {label: '相手', color: targetStation?.rawColor || '#EA580C'};
    }
    if (draftRefObsId) {
      out[draftRefObsId] = {label: '基準①', color: seq.unifiedColor};
    }
    if (draftTargetObsId) {
      out[draftTargetObsId] = {label: '相手②', color: targetStation?.rawColor || '#EA580C'};
    }
    return out;
  }, [
    seq.stations,
    seq.unifiedColor,
    seq.kbmTargetType,
    seq.kbmObsId,
    kbmStepActive,
    pendingKbmType,
    pendingKbmObsId,
    effectivePendingKbmKey,
    errorIndex.obsFlags,
    draftPairs,
    draftRefObsId,
    draftTargetObsId,
    targetStation,
  ]);

  const mapPreviewSegments = useMemo(() => {
    const segs: Array<{
      from: {x: number; y: number};
      to: {x: number; y: number};
      dashed?: boolean;
      color?: string;
      label?: string;
      strokeWidth?: number;
      opacity?: number;
      skipObstacle?: boolean;
    }> = [];

    if (showRadialLines) {
      for (const o of visibleObservations) {
        const stCoord = stationCoordsByKey.get(o.stationKey);
        if (!stCoord) continue;
        if (Math.hypot(o.x - stCoord.x, o.y - stCoord.y) < 0.01) continue;
        segs.push({
          from: {x: stCoord.x, y: stCoord.y},
          to: {x: o.x, y: o.y},
          dashed: false,
          color: kbmStepActive ? o.stationRawColor : o.stationColor,
          strokeWidth: 1.2,
          opacity: 0.4,
          skipObstacle: true,
        });
      }
    }

    for (const step of seq.mergeStepsResolved) {
      for (const p of step.pairs) {
        if (p.excluded || !p.refObs || !p.targetObs) continue;
        const refAligned = obsById.get(p.refObs.id)?.isAligned ?? true;
        const targetAligned = obsById.get(p.targetObs.id)?.isAligned ?? true;
        if (
          !isStationVisible(p.refObs.stationKey, refAligned) ||
          !isStationVisible(p.targetObs.stationKey, targetAligned)
        ) {
          continue;
        }
        segs.push({
          from: {x: p.refObs.x, y: p.refObs.y},
          to: {x: p.targetObs.x, y: p.targetObs.y},
          dashed: p.isOutlierCandidate || p.isXyWarning,
          color: p.isOutlierCandidate
            ? '#DC2626'
            : p.isXyWarning
            ? '#D97706'
            : seq.unifiedColor,
          strokeWidth: p.isOutlierCandidate || p.isXyWarning ? 2.8 : 2.1,
          opacity: 0.92,
        });
      }
    }

    if (!kbmStepActive) {
      const resolvedDraftMap = new Map(
        (draftPreview?.pairs ?? []).map((p) => [p.id, p])
      );
      for (const p of draftPairs) {
        if (p.excluded) continue;
        const r = obsById.get(p.refObsId);
        const t = obsById.get(p.targetObsId);
        if (!r || !t) continue;
        if (
          !isStationVisible(r.stationKey, r.isAligned) ||
          !isStationVisible(t.stationKey, t.isAligned)
        ) {
          continue;
        }
        const rp = resolvedDraftMap.get(p.id);
        segs.push({
          from: {x: r.x, y: r.y},
          to: {x: t.x, y: t.y},
          dashed: true,
          color: rp?.isOutlierCandidate
            ? '#DC2626'
            : rp?.isXyWarning
            ? '#D97706'
            : targetStation?.rawColor || '#EA580C',
          strokeWidth: 2.8,
          label: `${r.pointName}⇄${t.pointName}`,
        });
      }
    }
    return segs;
  }, [
    showRadialLines,
    visibleObservations,
    stationCoordsByKey,
    kbmStepActive,
    seq.mergeStepsResolved,
    seq.unifiedColor,
    draftPairs,
    draftPreview,
    obsById,
    targetStation,
    hiddenStationKeySet,
    isFocusFilterEffective,
  ]);

  const handleExportAlignedSIMA = () => {
    const unifiedPts = buildUnifiedPointsFromSequential(job, seq);
    const content = exportToSIMA({...job, points: unifiedPts}, {includeLines: true});
    triggerFileDownload(`${job.name}_高さ統一後.sim`, content, 'text/plain;charset=utf-8');
    flashNotice('統一後のSIMAを保存しました');
  };

  const handleExportAlignedCSV = () => {
    const unifiedPts = buildUnifiedPointsFromSequential(job, seq);
    const content = exportToCSV({...job, points: unifiedPts}, exportMeta);
    triggerFileDownload(`${job.name}_高さ統一後_座標.csv`, content, 'text/csv;charset=utf-8');
    flashNotice('統一後の座標CSVを保存しました');
  };

  const handleAddManualStation = () => {
    const name = newStName.trim();
    const z = parseFloat(newStZ);
    const hi = parseFloat(newStHi);
    if (!name || Number.isNaN(z) || Number.isNaN(hi)) return;
    const ms: ElevationUnificationManualStation = {
      key: `man_st_${Date.now()}`,
      name,
      stationZ: z,
      hi,
    };
    commitConfig({...config, manualStations: [...(config.manualStations ?? []), ms]});
    setShowAddStation(false);
    setNewStName(`T${seq.stations.length + 2}`);
    flashNotice(`器械点「${name}」を追加`);
  };

  const handleAddManualObs = () => {
    const stKey = obsStKey || seq.stations[0]?.key || '';
    const st = seq.stations.find((s) => s.key === stKey);
    const ptName = obsPtName.trim();
    const x = parseFloat(obsX);
    const y = parseFloat(obsY);
    const z = parseFloat(obsZ);
    const ht = parseFloat(obsHt) || 0;
    if (!st || !ptName || Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z)) return;
    const mo: ElevationUnificationManualObs = {
      id: `mo_${Date.now()}`,
      stationKey: st.key,
      stationName: st.name,
      pointName: ptName,
      x,
      y,
      observedZ: z,
      stationZ: st.stationZ,
      hi: st.hi,
      ht,
      sd: 0,
      vaRad: Math.PI / 2,
      observedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
    };
    commitConfig({
      ...config,
      manualObservations: [...(config.manualObservations ?? []), mo],
    });
    setShowAddObs(false);
    setObsPtName('');
    flashNotice(`「${ptName}」(${st.name}) を追加`);
  };

  const alignedObsList = useMemo(
    () => visibleObservations.filter((o) => o.isAligned),
    [visibleObservations]
  );
  const targetObsList = useMemo(
    () =>
      targetStation
        ? visibleObservations.filter((o) => o.stationKey === targetStation.key)
        : [],
    [visibleObservations, targetStation]
  );
  const filteredResultObs = useMemo(() => {
    return seq.correctedObservations.filter((o) => {
      if (resultStationFilter !== 'all' && o.stationKey !== resultStationFilter) {
        return false;
      }
      if (resultErrorOnly) {
        const flag = errorIndex.obsFlags.get(o.id);
        return Boolean(flag && (flag.heightErr || flag.xyErr));
      }
      return true;
    });
  }, [seq.correctedObservations, resultStationFilter, resultErrorOnly, errorIndex.obsFlags]);

  const alignedNamesLabel = alignedStations.map((s) => s.name).join('・') || '基準';
  const draftRefObs = draftRefObsId ? obsById.get(draftRefObsId) ?? null : null;
  const draftTargetObs = draftTargetObsId ? obsById.get(draftTargetObsId) ?? null : null;
  const lastStep = seq.mergeStepsResolved[seq.mergeStepsResolved.length - 1] ?? null;
  const nearbyPickObs = useMemo(
    () =>
      nearbyPickObsIds
        .map((id) => obsById.get(id))
        .filter((o): o is (typeof seq.correctedObservations)[number] => Boolean(o)),
    [nearbyPickObsIds, obsById]
  );

  const selectedPendingKbmStation =
    seq.stations.find((s) => s.key === effectivePendingKbmKey) ?? null;
  const selectedPendingKbmObs =
    pendingKbmType === 'obs' && pendingKbmObsId
      ? obsById.get(pendingKbmObsId) ?? null
      : null;

  const stepPromptText = kbmStepActive
    ? 'KBMにする点をタップ'
    : !targetStation
    ? seq.stations.length <= 1
      ? '器械点が1点のみです'
      : errorIndex.totalCount > 0
      ? `全器械点を結合済み · 要確認 ${errorIndex.totalCount}件`
      : `全${seq.stations.length}器械点の高さ基準が揃いました`
    : draftRefObs && !draftTargetObs
    ? `${targetStation.name} の同じ点をタップ`
    : draftTargetObs && !draftRefObs
    ? `${alignedNamesLabel} の基準点をタップ`
    : `${alignedNamesLabel} のダブり点をタップ`;

  const stepPromptBadge = kbmStepActive
    ? '1. KBM'
    : !targetStation
    ? '完了'
    : draftRefObs && !draftTargetObs
    ? '3. 相手側'
    : draftTargetObs && !draftRefObs
    ? '2. 基準側'
    : '2. 基準側';

  const renderObsRow = (
    o: (typeof seq.correctedObservations)[number],
    role: 'ref' | 'target'
  ) => {
    const isSel = role === 'ref' ? draftRefObsId === o.id : draftTargetObsId === o.id;
    const isPaired = draftPairs.some(
      (p) => !p.excluded && (p.refObsId === o.id || p.targetObsId === o.id)
    );
    const accent = role === 'ref' ? seq.unifiedColor : targetStation?.rawColor || '#EA580C';
    return (
      <button
        key={o.id}
        type="button"
        onClick={() => handleSelectObs(o.id)}
        className={`w-full min-h-[48px] px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
          isSel ? 'bg-amber-100' : isPaired ? 'bg-sky-50/70' : 'hover:bg-slate-50'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{backgroundColor: accent}}
          />
          <div className="min-w-0">
            <div className="font-mono font-bold text-sm text-slate-900 truncate">
              {o.pointName}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              {o.stationName}
              {isSel ? ' · 選択中' : isPaired ? ' · 追加済' : ''}
            </div>
          </div>
        </div>
        <div className="text-right font-mono tabular-nums shrink-0 text-sm font-bold text-slate-900">
          {fmtHeight(o.isAligned && o.correctedZ !== null ? o.correctedZ : o.observedZ)}
        </div>
      </button>
    );
  };

  // Shared Action Deck content (used as bottom sheet on mobile, right panel on lg desktop)
  const renderActionDeck = () => {
    if (kbmStepActive) {
      const activeKbmStation =
        seq.stations.find((s) => s.key === effectivePendingKbmKey) ??
        seq.stations[0] ??
        null;
      const stationObsList = activeKbmStation
        ? seq.correctedObservations.filter((o) => o.stationKey === activeKbmStation.key)
        : seq.correctedObservations;
      const targetStationKeyForCheck = selectedPendingKbmObs
        ? selectedPendingKbmObs.stationKey
        : effectivePendingKbmKey;
      const willResetSteps =
        (config.mergeSteps?.length ?? 0) > 0 &&
        targetStationKeyForCheck !== seq.baseStationKey;
      const canConfirmKbm =
        pendingKbmType === 'obs'
          ? Boolean(selectedPendingKbmObs)
          : Boolean(selectedPendingKbmStation);
      const confirmLabel =
        pendingKbmType === 'obs'
          ? selectedPendingKbmObs
            ? `${selectedPendingKbmObs.pointName} をKBMに決定`
            : '図面か下の点を選択'
          : selectedPendingKbmStation
          ? `${selectedPendingKbmStation.name} をKBMに決定`
          : '点を選択';

      return (
        <div className="space-y-2 lg:space-y-3">
          {/* Header row: 器械点 selector (replaces 観測点|基準点 toggle) + optional 既知Z */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {activeKbmStation && (
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{backgroundColor: activeKbmStation.rawColor}}
                />
              )}
              <span className="text-xs font-bold text-slate-700 whitespace-nowrap shrink-0">
                器械点
              </span>
              {seq.stations.length >= 2 && activeKbmStation ? (
                <select
                  aria-label="器械点を選択"
                  value={activeKbmStation.key}
                  onChange={(e) => {
                    const nextKey = e.target.value;
                    setPendingKbmKey(nextKey);
                    const nextObs = seq.correctedObservations.find(
                      (o) => o.stationKey === nextKey
                    );
                    if (nextObs) {
                      setPendingKbmType('obs');
                      setPendingKbmObsId(nextObs.id);
                    } else {
                      setPendingKbmType('station');
                      setPendingKbmObsId(null);
                    }
                  }}
                  className="h-8 px-2 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold text-slate-950"
                >
                  {seq.stations.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="font-mono text-sm font-bold text-slate-950 truncate">
                  {activeKbmStation?.name ?? '—'}
                </span>
              )}
            </div>

            <label className="flex items-center gap-1 text-[11px] font-bold text-slate-600 shrink-0">
              <span>既知Z</span>
              <input
                type="number"
                step="0.001"
                inputMode="decimal"
                value={pendingKbmZInput}
                onChange={(e) => setPendingKbmZInput(e.target.value)}
                placeholder="任意"
                className="w-20 h-8 px-2 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold text-slate-950 text-right tabular-nums"
              />
            </label>
          </div>

          {/* Mobile: compact horizontal unified point strip (station + observations, pure point names) */}
          <div className="flex lg:hidden items-center gap-1.5 overflow-x-auto pb-0.5">
            {activeKbmStation && (
              <button
                type="button"
                onClick={() => {
                  setPendingKbmType('station');
                  setPendingKbmObsId(null);
                  setPendingKbmKey(activeKbmStation.key);
                }}
                className={`min-h-[38px] px-3 rounded-xl border text-xs font-mono font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                  pendingKbmType === 'station' && activeKbmStation.key === effectivePendingKbmKey
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-300 text-slate-900'
                }`}
              >
                <span className="text-[10px]">▲</span>
                <span>{activeKbmStation.name}</span>
              </button>
            )}
            {stationObsList.map((o) => {
              const selected = pendingKbmType === 'obs' && o.id === pendingKbmObsId;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => {
                    setPendingKbmType('obs');
                    setPendingKbmObsId(o.id);
                    setPendingKbmKey(o.stationKey);
                  }}
                  className={`min-h-[38px] px-3 rounded-xl border text-xs font-mono font-bold inline-flex items-center whitespace-nowrap shrink-0 transition-colors ${
                    selected
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-300 text-slate-900'
                  }`}
                >
                  {o.pointName}
                </button>
              );
            })}
            {!activeKbmStation && (
              <div className="py-2 text-xs text-slate-500">
                点データがありません（「出力」から手動追加可）
              </div>
            )}
          </div>

          {/* Desktop: unified scrollable list (station + observations, pure point names) */}
          <div className="hidden lg:block divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white overflow-hidden max-h-[340px] overflow-y-auto">
            {activeKbmStation && (
              <button
                type="button"
                onClick={() => {
                  setPendingKbmType('station');
                  setPendingKbmObsId(null);
                  setPendingKbmKey(activeKbmStation.key);
                }}
                className={`w-full min-h-[48px] px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                  pendingKbmType === 'station' && activeKbmStation.key === effectivePendingKbmKey
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-900 hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-mono text-sm font-bold truncate">
                    ▲ {activeKbmStation.name}
                  </div>
                  <div
                    className={`text-[11px] tabular-nums ${
                      pendingKbmType === 'station' && activeKbmStation.key === effectivePendingKbmKey
                        ? 'text-slate-300'
                        : 'text-slate-500'
                    }`}
                  >
                    Z {fmtHeight(activeKbmStation.stationZ)}m
                  </div>
                </div>
                {pendingKbmType === 'station' && activeKbmStation.key === effectivePendingKbmKey && (
                  <Check className="w-5 h-5 text-[#FACC15] shrink-0" />
                )}
              </button>
            )}
            {stationObsList.map((o) => {
              const selected = pendingKbmType === 'obs' && o.id === pendingKbmObsId;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => {
                    setPendingKbmType('obs');
                    setPendingKbmObsId(o.id);
                    setPendingKbmKey(o.stationKey);
                  }}
                  className={`w-full min-h-[48px] px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                    selected
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-mono text-sm font-bold truncate">{o.pointName}</div>
                    <div
                      className={`text-[11px] tabular-nums ${
                        selected ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      Z {fmtHeight(o.observedZ)}m
                    </div>
                  </div>
                  {selected && <Check className="w-5 h-5 text-[#FACC15] shrink-0" />}
                </button>
              );
            })}
            {!activeKbmStation && (
              <div className="p-4 text-center text-xs text-slate-500">
                点データがありません
              </div>
            )}
          </div>

          {willResetSteps && (
            <div className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-1.5 text-[11px] text-amber-950 font-medium">
              基準器械点が変わるため現在の結合を解除します（「戻す」で復元可）
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!canConfirmKbm}
              onClick={handleConfirmKbm}
              className="flex-1 min-h-[46px] lg:min-h-[48px] px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] disabled:bg-slate-200 disabled:text-slate-500 border border-[#CA8A04] disabled:border-slate-300 text-slate-950 text-sm font-bold flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform"
            >
              <span className="truncate">{confirmLabel}</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
            {(config.mergeSteps?.length ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => setKbmStepActive(false)}
                className="min-h-[46px] lg:min-h-[48px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-xs font-bold shrink-0"
              >
                戻る
              </button>
            )}
          </div>
        </div>
      );
    }

    if (!targetStation) {
      return (
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                {seq.stations.length <= 1 ? (
                  <span>器械点が1点のみです</span>
                ) : errorIndex.totalCount > 0 ? (
                  <>
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>要確認：誤差 {errorIndex.totalCount}件</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>全{seq.stations.length}器械点の高さが揃いました</span>
                  </>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                KBM:{' '}
                {seq.kbmTargetType === 'obs' && seq.kbmPointName
                  ? `${seq.baseStationName || ''}:${seq.kbmPointName}`
                  : seq.stations.find((s) => s.isBase)?.name || '—'}
                {seq.kbmBenchmarkZ !== null ? ` (Z ${fmtHeight(seq.kbmBenchmarkZ)}m)` : ''}
                {' · 元の観測データは変更されていません'}
              </p>
            </div>
            {seq.stations.length >= 2 && (
              <button
                type="button"
                onClick={handleOpenKbmStep}
                className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 shrink-0 whitespace-nowrap"
              >
                KBM変更
              </button>
            )}
          </div>

          {seq.stations.length >= 2 && (
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('review')}
                className={`min-h-[48px] px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1 whitespace-nowrap ${
                  errorIndex.totalCount > 0
                    ? 'bg-amber-100 hover:bg-amber-200 border-amber-500 text-amber-950'
                    : 'bg-slate-900 hover:bg-slate-800 border-slate-900 text-white'
                }`}
              >
                <ListIcon className="w-4 h-4 shrink-0" />
                <span>一覧・誤差</span>
              </button>
              <button
                type="button"
                onClick={handleExportAlignedSIMA}
                className="min-h-[48px] px-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-bold flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>SIMA出力</span>
              </button>
              <button
                type="button"
                onClick={handleExportAlignedCSV}
                className="min-h-[48px] px-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>CSV出力</span>
              </button>
            </div>
          )}
        </div>
      );
    }

    // Active pairing step
    const activePairCount = draftPreview?.activePairCount ?? 0;
    const hasDraftPairs = Boolean(draftPreview && draftPreview.pairs.length > 0);
    const hasActiveSlot = Boolean(draftRefObs || draftTargetObs);

    return (
      <div className="space-y-2 lg:space-y-2.5">
        {/* Row 1: Compact station flow strip + Auto-Suggest */}
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1 overflow-x-auto min-w-0">
            <button
              type="button"
              onClick={handleOpenKbmStep}
              title="タップしてKBMを変更"
              className="min-h-[34px] px-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-slate-800 whitespace-nowrap shrink-0 flex items-center gap-1"
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{backgroundColor: seq.unifiedColor}}
              />
              <span className="max-w-[96px] truncate">{alignedNamesLabel}</span>
            </button>
            <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {unalignedStations.length >= 2 ? (
              <select
                aria-label="揃える器械点"
                value={targetStation.key}
                onChange={(e) => {
                  setSelectedTargetStationKey(e.target.value);
                  setDraftPairs([]);
                  setDraftRefObsId(null);
                  setDraftTargetObsId(null);
                  setNearbyPickObsIds([]);
                }}
                className="h-[34px] px-2 rounded-lg text-white font-mono text-xs font-bold shrink-0 border-0 cursor-pointer"
                style={{backgroundColor: targetStation.rawColor}}
              >
                {unalignedStations.map((s) => (
                  <option key={s.key} value={s.key} className="bg-white text-slate-900">
                    {s.name} ({s.obsCount}点)
                  </option>
                ))}
              </select>
            ) : (
              <span
                className="h-[34px] px-2.5 rounded-lg text-white font-mono text-xs font-bold inline-flex items-center shrink-0"
                style={{backgroundColor: targetStation.rawColor}}
              >
                {targetStation.name}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleAutoSuggestPairs}
            className="min-h-[34px] px-2.5 rounded-lg bg-[#FEF9C3] hover:bg-[#FEF08A] border border-[#CA8A04] text-[#92400E] text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>自動提案</span>
          </button>
        </div>

        {/* Active 2-slot picker: compact single-line on mobile when idle, full card on desktop or when selecting */}
        <div
          className={`grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 ${
            !hasActiveSlot && hasDraftPairs ? 'hidden lg:grid' : ''
          }`}
        >
          <div
            className={`min-h-[36px] lg:min-h-[44px] px-2.5 py-1 lg:py-1.5 rounded-xl border text-left transition-colors flex lg:flex-col items-center lg:items-start justify-between gap-1 ${
              draftRefObs
                ? 'border-blue-600 bg-blue-50'
                : 'border-dashed border-slate-300 bg-slate-50'
            }`}
          >
            <div className="text-[10px] font-medium text-slate-500 shrink-0">基準</div>
            <div className="font-mono text-xs font-bold text-slate-900 truncate tabular-nums">
              {draftRefObs ? draftRefObs.pointName : '未選択'}
            </div>
          </div>

          <span className="text-slate-400 text-xs font-bold">⇄</span>

          <div
            className={`min-h-[36px] lg:min-h-[44px] px-2.5 py-1 lg:py-1.5 rounded-xl border text-left transition-colors flex lg:flex-col items-center lg:items-start justify-between gap-1 ${
              draftTargetObs
                ? 'border-orange-500 bg-orange-50'
                : 'border-dashed border-slate-300 bg-slate-50'
            }`}
          >
            <div className="text-[10px] font-medium text-slate-500 shrink-0 truncate max-w-[60px]">
              {targetStation.name}
            </div>
            <div className="font-mono text-xs font-bold text-slate-900 truncate tabular-nums">
              {draftTargetObs ? draftTargetObs.pointName : '未選択'}
            </div>
          </div>
        </div>

        {/* Draft pairs & error bar */}
        {draftPreview && draftPreview.pairs.length > 0 && (
          <div className="space-y-1.5 lg:space-y-2">
            {/* Compact 1-line summary bar (tap to expand on mobile) */}
            <div className="flex items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() => setSheetExpanded((v) => !v)}
                className="lg:pointer-events-none flex items-center gap-1.5 text-slate-800 font-bold tabular-nums min-w-0"
              >
                <span>{activePairCount}組</span>
                {draftPreview.spreadM !== null && activePairCount >= 2 && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span
                      className={
                        draftPreview.hasErrorWarning
                          ? 'text-red-700 font-bold'
                          : 'text-emerald-700 font-bold'
                      }
                    >
                      差幅 {Math.round(draftPreview.spreadM * 1000)}mm
                    </span>
                  </>
                )}
                <span className="lg:hidden inline-flex items-center gap-0.5 text-[11px] text-slate-500 font-medium ml-0.5">
                  詳細
                  {sheetExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronUp className="w-3.5 h-3.5" />
                  )}
                </span>
              </button>

              {draftPreview.pairs.length >= 2 && (
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 shrink-0">
                  {(['mean', 'median', 'huber'] as SequentialMergeMethod[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setDraftMethodOverride(m)}
                      className={`h-7 px-2 rounded-md text-[11px] font-bold whitespace-nowrap transition-colors ${
                        effectiveDraftMethod === m
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {m === 'huber' ? '低減' : SEQUENTIAL_METHOD_LABELS[m]}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 1-line error quick-fix right above CTA */}
            {draftPreview.hasErrorWarning && (
              <div className="rounded-xl bg-amber-50 border border-amber-400 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 text-amber-950 font-bold min-w-0 tabular-nums">
                  <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                  <span className="truncate">
                    {draftPreview.outlierCount > 0
                      ? `ズレ ±${Math.round((draftPreview.maxAbsResidualM ?? 0) * 1000)}mm`
                      : `ΔXYズレ ${draftPreview.xyWarningCount}組`}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {draftPreview.outlierCount > 0 && effectiveDraftMethod !== 'median' && (
                    <button
                      type="button"
                      onClick={() => setDraftMethodOverride('median')}
                      className="min-h-[28px] px-2 rounded-lg bg-white border border-amber-400 text-amber-950 text-[11px] font-bold whitespace-nowrap"
                    >
                      中央値
                    </button>
                  )}
                  {draftPreview.outlierCount > 0 && activePairCount >= 2 && (
                    <button
                      type="button"
                      onClick={handleExcludeWorstDraftPair}
                      className="min-h-[28px] px-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold whitespace-nowrap"
                    >
                      最大を外す
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Pair list: collapsed by default on mobile to keep map huge; always visible on lg desktop */}
            <div
              className={`${
                sheetExpanded ? 'block' : 'hidden lg:block'
              } rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-y-auto max-h-[210px] lg:max-h-[300px]`}
            >
              {draftPreview.pairs.map((p) => (
                <div
                  key={p.id}
                  className={`px-2.5 py-2 flex items-center justify-between gap-2 text-xs ${
                    p.excluded
                      ? 'bg-slate-50 text-slate-400'
                      : p.isOutlierCandidate
                      ? 'bg-red-50/70 text-slate-900'
                      : p.isXyWarning
                      ? 'bg-amber-50/70 text-slate-900'
                      : 'bg-white text-slate-900'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setDraftPairs((prev) =>
                        prev.map((x) => (x.id === p.id ? {...x, excluded: !x.excluded} : x))
                      )
                    }
                    className={`min-h-[30px] px-2 rounded-lg border text-[11px] font-bold shrink-0 ${
                      p.excluded
                        ? 'bg-white border-slate-300 text-slate-500'
                        : 'bg-emerald-600 border-emerald-700 text-white'
                    }`}
                  >
                    {p.excluded ? '外す' : '使う'}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`font-mono font-bold truncate ${
                        p.excluded ? 'line-through' : ''
                      }`}
                    >
                      {p.refPointName} ⇄ {p.targetPointName}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 flex items-center gap-1.5 flex-wrap">
                      <span>{formatSignedMeters(p.diffM)}</span>
                      {!p.excluded && p.residualM !== null && activePairCount >= 2 && (
                        <span
                          className={
                            p.isOutlierCandidate ? 'text-red-700 font-bold' : ''
                          }
                        >
                          残差 {formatSignedMeters(p.residualM)}
                        </span>
                      )}
                      {!p.excluded && p.isXyWarning && p.horizontalDistM !== null && (
                        <span className="text-amber-700 font-bold">
                          ΔXY {p.horizontalDistM.toFixed(3)}m
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftPairs((prev) => prev.filter((x) => x.id !== p.id))
                    }
                    aria-label="このペアを削除"
                    className="w-8 h-8 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-600 flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Single bold primary action */}
        <button
          type="button"
          disabled={!draftPreview || !draftPreview.ok}
          onClick={handleCommitMergeStep}
          className={`w-full min-h-[46px] lg:min-h-[48px] px-4 rounded-xl border text-slate-950 text-sm font-bold flex items-center justify-center gap-1.5 transition-transform active:scale-[0.99] disabled:bg-slate-200 disabled:border-slate-300 disabled:text-slate-500 ${
            draftPreview && draftPreview.hasErrorWarning
              ? 'bg-amber-300 hover:bg-amber-400 border-amber-500'
              : 'bg-[#FACC15] hover:bg-[#EAB308] border-[#CA8A04]'
          }`}
        >
          {draftPreview && draftPreview.hasErrorWarning ? (
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span className="truncate tabular-nums">
            {draftPreview && draftPreview.ok
              ? `${targetStation.name} を揃える（${formatSignedMeters(draftPreview.deltaZM)}）`
              : '図面からダブり点を選ぶか「自動提案」'}
          </span>
        </button>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* Single clean 48px header */}
      <header className="h-12 px-2 bg-white border-b border-slate-200 flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onClose}
          aria-label="戻る"
          className="h-10 px-2.5 rounded-xl hover:bg-slate-100 text-slate-800 text-xs font-bold flex items-center gap-1 shrink-0 whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="hidden sm:inline">戻る</span>
        </button>

        <div className="flex-1 min-w-0 grid grid-cols-3 gap-1 bg-slate-100 p-0.5 rounded-xl">
          {(
            [
              {
                id: 'align',
                label: unalignedStations.length > 0 ? `揃える(${unalignedStations.length})` : '揃える',
              },
              {
                id: 'review',
                label: errorIndex.totalCount > 0 ? `一覧(${errorIndex.totalCount})` : '一覧',
              },
              {id: 'export', label: '出力'},
            ] as Array<{id: PanelTab; label: string}>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`h-8 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                activeTab === t.id
                  ? 'bg-white text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={!canSmartUndo}
          onClick={handleSmartUndo}
          className="h-10 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-35 text-slate-800 text-xs font-bold flex items-center gap-1 shrink-0 whitespace-nowrap"
        >
          <Undo2 className="w-4 h-4" />
          <span className="hidden sm:inline">戻す</span>
        </button>
      </header>

      {/* Brief floating notice */}
      {notice && (
        <div className="pointer-events-none fixed top-14 inset-x-3 z-[60] flex justify-center">
          <div
            className={`px-3.5 py-2 rounded-xl border shadow-md text-xs font-bold flex items-center gap-1.5 ${
              notice.tone === 'warn'
                ? 'bg-amber-50 border-amber-400 text-amber-950'
                : 'bg-slate-900 border-slate-900 text-white'
            }`}
          >
            {notice.tone === 'warn' ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
            )}
            <span>{notice.text}</span>
          </div>
        </div>
      )}

      {/* ==================== TAB 1: ALIGN (MAP-FIRST STUDIO) ==================== */}
      {activeTab === 'align' && (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          {/* Primary Map / List Area */}
          <div className="flex-1 min-h-0 relative flex flex-col bg-white">
            {alignViewMode === 'map' ? (
              <>
                <SurveyPlanMap
                  points={mapPoints}
                  lines={job.lines ?? []}
                  station={job.station}
                  telemetry={DUMMY_TELEMETRY}
                  simPrism={{
                    x: job.station.stationX,
                    y: job.station.stationY,
                    z: job.station.stationZ,
                  }}
                  stakeoutTargetId={null}
                  isSimulator={false}
                  zone={job.zone}
                  backgroundMap={effectiveBackgroundMap}
                  onChangeBackgroundMap={handleChangeBackgroundMap}
                  mapOverlay={mapOverlay ?? job.mapOverlay ?? null}
                  focusRequest={mapFocusRequest}
                  hideTopToolbar={true}
                  hideMapHeaderBar={true}
                  hideFloatingCadButton={true}
                  hidePointPopup={true}
                  planeTableOnly={true}
                  gisKnownPointMode={true}
                  showPointLabels={true}
                  showElevation={mapLabelMode === 'elevation'}
                  pointLabelMode={mapLabelMode}
                  pointColorOverrides={mapPointColorOverrides}
                  pickedPointBadges={mapPickedBadges}
                  previewLineSegments={mapPreviewSegments}
                  onPickPointOnMap={(pt) => handleMapPointTap(pt.id)}
                  onSelectPoint={(pt) => handleMapPointTap(pt.id)}
                  onMoveSimPrism={() => {}}
                  className="h-full w-full border-0 rounded-none"
                />

                {/* Top overlay: single clean step instruction + compact controls */}
                <div className="pointer-events-none absolute top-2 left-2 right-2 z-20 flex flex-wrap items-start justify-between gap-2">
                  <div className="pointer-events-auto max-w-full rounded-xl bg-white/95 backdrop-blur-sm border border-slate-300 shadow-sm px-3 py-1.5 flex items-center gap-2 text-xs">
                    <span className="font-bold text-slate-950 whitespace-nowrap">
                      {stepPromptBadge}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="font-medium text-slate-700 truncate">
                      {stepPromptText}
                    </span>
                  </div>

                  <div className="pointer-events-auto flex items-center gap-1 ml-auto">
                    {/* 2-way toggle: 点名 | 高さ */}
                    <div
                      role="group"
                      aria-label="ラベル表示切替"
                      className="inline-flex rounded-lg bg-white/95 backdrop-blur-sm border border-slate-300 p-0.5 shadow-sm"
                    >
                      <button
                        type="button"
                        aria-pressed={mapLabelMode === 'name'}
                        onClick={() => setMapLabelMode('name')}
                        className={`h-8 px-2.5 rounded-md text-[11px] font-bold whitespace-nowrap transition-colors ${
                          mapLabelMode === 'name'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        点名
                      </button>
                      <button
                        type="button"
                        aria-pressed={mapLabelMode === 'elevation'}
                        onClick={() => setMapLabelMode('elevation')}
                        className={`h-8 px-2.5 rounded-md text-[11px] font-bold whitespace-nowrap transition-colors ${
                          mapLabelMode === 'elevation'
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        高さ
                      </button>
                    </div>

                    <button
                      type="button"
                      aria-pressed={showRadialLines}
                      onClick={() => setShowRadialLines((v) => !v)}
                      title="放射線の表示切替"
                      className={`h-9 px-2 rounded-lg border text-[11px] font-bold shadow-sm whitespace-nowrap transition-colors ${
                        showRadialLines
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white/95 border-slate-300 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      放射線
                    </button>

                    {!kbmStepActive && Boolean(targetStation) && seq.stations.length >= 3 && unalignedStations.length >= 2 && (
                      <button
                        type="button"
                        aria-pressed={focusActiveOnly}
                        onClick={() => setFocusActiveOnly((v) => !v)}
                        title="比較する基準と対象器械点だけ表示"
                        className={`h-9 px-2 rounded-lg border text-[11px] font-bold shadow-sm whitespace-nowrap transition-colors ${
                          focusActiveOnly
                            ? 'bg-blue-600 border-blue-700 text-white'
                            : 'bg-white/95 border-slate-300 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {focusActiveOnly ? '対象のみ' : '全点'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setAlignViewMode('list')}
                      className="h-9 px-2 rounded-lg bg-white/95 hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-bold shadow-sm flex items-center gap-1 whitespace-nowrap"
                    >
                      <ListIcon className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">一覧で選ぶ</span>
                    </button>
                  </div>
                </div>

                {/* Bottom-right light utility buttons (fit + bg map) */}
                <div className="pointer-events-none absolute bottom-2 right-2 z-20 flex items-center gap-1.5">
                  <select
                    aria-label="背景地図"
                    value={effectiveBackgroundMap}
                    onChange={(e) => handleChangeBackgroundMap(e.target.value as BackgroundMapType)}
                    className="pointer-events-auto h-9 px-2 rounded-lg border border-slate-300 bg-white/95 text-[11px] font-bold text-slate-800 shadow-sm max-w-[116px]"
                  >
                    {BACKGROUND_MAP_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  {mapPoints.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMapFitSeq((n) => n + 1)}
                      aria-label="全体を画面に収める"
                      className="pointer-events-auto h-9 w-9 rounded-lg bg-white/95 hover:bg-slate-100 border border-slate-300 text-slate-800 shadow-sm flex items-center justify-center"
                    >
                      <LocateFixed className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Bottom-left station visibility chips (compact, only when >=2 stations) */}
                {seq.stations.length >= 2 && (
                  <div className="pointer-events-none absolute bottom-2 left-2 right-[170px] z-20 flex items-center gap-1 overflow-x-auto">
                    {seq.stations.map((s) => {
                      const isHiddenByFocus =
                        isFocusFilterEffective && !s.isAligned && s.key !== targetStation?.key;
                      const isHidden = hiddenStationKeySet.has(s.key) || isHiddenByFocus;
                      return (
                        <button
                          key={s.key}
                          type="button"
                          onClick={() => {
                            if (isHiddenByFocus) {
                              setFocusActiveOnly(false);
                              return;
                            }
                            toggleStationVisibility(s.key);
                          }}
                          className={`pointer-events-auto h-8 px-2 rounded-lg border text-[11px] font-mono font-bold inline-flex items-center gap-1 shadow-sm whitespace-nowrap shrink-0 transition-opacity ${
                            isHidden
                              ? 'bg-white/80 border-slate-300 text-slate-400 line-through opacity-75'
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

                {mapPoints.length === 0 && (
                  <div className="absolute inset-0 z-20 flex items-center justify-center p-4 pointer-events-none">
                    <div className="pointer-events-auto max-w-sm w-full rounded-2xl bg-white/95 border border-slate-300 shadow-lg p-5 text-center space-y-2.5">
                      <div className="text-sm font-bold text-slate-900">
                        {seq.correctedObservations.length > 0
                          ? 'すべての器械点が非表示です'
                          : '表示できる観測点がありません'}
                      </div>
                      <p className="text-xs text-slate-600">
                        {seq.correctedObservations.length > 0
                          ? '左下の器械点ボタンで表示を戻してください。'
                          : '放射横断観測で測るか、「出力」から手動追加できます。'}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          if (seq.correctedObservations.length > 0) {
                            setHiddenStationKeys([]);
                          } else {
                            setActiveTab('export');
                            setShowAdvancedSettings(true);
                          }
                        }}
                        className="min-h-[44px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                      >
                        {seq.correctedObservations.length > 0 ? 'すべて表示' : '手動で追加'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Overlapping-point picker popover */}
                {nearbyPickObs.length >= 2 && (
                  <div className="absolute inset-x-3 bottom-12 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:min-w-[300px] sm:max-w-[380px] z-30 rounded-2xl bg-white border border-slate-300 shadow-xl overflow-hidden">
                    <div className="px-3 py-2 bg-slate-900 text-white flex items-center justify-between gap-2">
                      <span className="text-xs font-bold">
                        重なっている点を選択（{nearbyPickObs.length}件）
                      </span>
                      <button
                        type="button"
                        onClick={() => setNearbyPickObsIds([])}
                        aria-label="閉じる"
                        className="p-1 rounded-lg hover:bg-white/20"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="max-h-[220px] overflow-y-auto divide-y divide-slate-100">
                      {nearbyPickObs.map((o) => {
                        const isRef = o.isAligned;
                        const isTarget =
                          Boolean(targetStation) && o.stationKey === targetStation?.key;
                        return (
                          <button
                            key={o.id}
                            type="button"
                            onClick={() => handleSelectObs(o.id)}
                            className="w-full min-h-[48px] px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-50"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{backgroundColor: o.stationColor}}
                              />
                              <div className="min-w-0">
                                <div className="font-mono text-xs font-bold text-slate-950 truncate">
                                  {o.pointName} · {o.stationName}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {kbmStepActive
                                    ? 'KBM候補'
                                    : isRef
                                    ? '基準側'
                                    : isTarget
                                    ? '相手側'
                                    : '他器械点'}
                                </div>
                              </div>
                            </div>
                            <span className="font-mono text-xs font-bold text-slate-900 tabular-nums shrink-0">
                              {fmtHeight(
                                o.isAligned && o.correctedZ !== null
                                  ? o.correctedZ
                                  : o.observedZ
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            ) : (
              /* Clean 2-column list view for dense sites */
              <div className="flex-1 min-h-0 flex flex-col">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
                  <span className="text-xs font-bold text-slate-800">
                    左右から同じ点を1つずつ選ぶ
                  </span>
                  <button
                    type="button"
                    onClick={() => setAlignViewMode('map')}
                    className="h-8 px-2.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold flex items-center gap-1"
                  >
                    <MapIcon className="w-3.5 h-3.5" />
                    <span>図面に戻す</span>
                  </button>
                </div>
                <div className="flex-1 min-h-0 grid grid-cols-2 divide-x divide-slate-200">
                  <div className="min-h-0 flex flex-col">
                    <div
                      className="px-3 py-1.5 text-xs font-bold text-white flex items-center justify-between shrink-0"
                      style={{backgroundColor: seq.unifiedColor}}
                    >
                      <span className="truncate">基準側（{alignedNamesLabel}）</span>
                      <span className="font-mono tabular-nums">{alignedObsList.length}</span>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
                      {alignedObsList.map((o) => renderObsRow(o, 'ref'))}
                    </div>
                  </div>
                  <div className="min-h-0 flex flex-col">
                    <div
                      className="px-3 py-1.5 text-xs font-bold text-white flex items-center justify-between shrink-0"
                      style={{backgroundColor: targetStation?.rawColor || '#64748B'}}
                    >
                      <span className="truncate">
                        相手側（{targetStation?.name ?? 'なし'}）
                      </span>
                      <span className="font-mono tabular-nums">{targetObsList.length}</span>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
                      {targetObsList.map((o) => renderObsRow(o, 'target'))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Action Deck: compact bottom sheet on mobile, right column on desktop */}
          <aside className="bg-white border-t lg:border-t-0 lg:border-l border-slate-200 p-2.5 lg:p-3.5 lg:w-[370px] lg:shrink-0 lg:overflow-y-auto pb-safe shrink-0 shadow-[0_-4px_16px_rgba(15,23,42,0.06)] lg:shadow-none">
            {renderActionDeck()}
          </aside>
        </div>
      )}

      {/* ==================== TAB 2: REVIEW & ERROR AUDIT ==================== */}
      {activeTab === 'review' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 lg:p-5">
          <div className="max-w-5xl mx-auto space-y-4">
            {/* Summary Verdict */}
            {seq.stations.length >= 2 && (
              <div
                className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
                  errorIndex.totalCount > 0
                    ? 'bg-amber-50 border-amber-400 text-amber-950'
                    : seq.mergedStepCount > 0
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                    : 'bg-white border-slate-200 text-slate-900'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {errorIndex.totalCount > 0 ? (
                    <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="text-sm font-bold">
                      {errorIndex.totalCount > 0
                        ? `要確認：高さ誤差 ${errorIndex.heightErrorPairs.length}件 · 位置誤差 ${errorIndex.xyErrorPairs.length}件`
                        : seq.mergedStepCount > 0
                        ? '高さ誤差・位置誤差ともに許容範囲内です'
                        : 'まだ結合されていません'}
                    </div>
                    <div className="text-xs opacity-80 mt-0.5 tabular-nums">
                      許容差：高さ ±{Math.round(config.settings.outlierThresholdM * 1000)}mm · 水平 ΔXY {config.settings.xyToleranceM.toFixed(3)}m
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {errorIndex.totalCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setResultErrorOnly((v) => !v)}
                      className={`min-h-[38px] px-3 rounded-xl border text-xs font-bold whitespace-nowrap ${
                        resultErrorOnly
                          ? 'bg-red-600 border-red-700 text-white'
                          : 'bg-white border-amber-400 text-amber-950'
                      }`}
                    >
                      {resultErrorOnly ? '全点を表示' : '誤差だけ表示'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleOpenKbmStep}
                    className="min-h-[38px] px-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-bold whitespace-nowrap"
                  >
                    KBM変更
                  </button>
                </div>
              </div>
            )}

            {/* Error breakdown list */}
            {errorIndex.totalCount > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
                {[...errorIndex.heightErrorPairs.map((x) => ({...x, kind: 'Z' as const})), ...errorIndex.xyErrorPairs.map((x) => ({...x, kind: 'XY' as const}))].map(
                  (item) => (
                    <div
                      key={item.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-slate-900 truncate">
                          {item.label}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {item.kind === 'Z' ? '高さ誤差' : '位置誤差'} · {item.detail}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-mono font-bold tabular-nums ${
                            item.kind === 'Z' ? 'text-red-700' : 'text-amber-700'
                          }`}
                        >
                          {item.valueLabel}
                        </span>
                        {item.stepId && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedStepIds((prev) =>
                                prev.includes(item.stepId!) ? prev : [...prev, item.stepId!]
                              )
                            }
                            className="min-h-[32px] px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800"
                          >
                            調整
                          </button>
                        )}
                      </div>
                    </div>
                  )
                )}
              </div>
            )}

            {/* Station summary cards */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-500">器械点ごとの補正状況</div>
              {seq.stations.map((s) => {
                const step = seq.mergeStepsResolved.find((st) => st.targetStationKey === s.key);
                const isExpanded = step ? expandedStepIds.includes(step.id) : false;
                return (
                  <div
                    key={s.key}
                    className={`rounded-2xl bg-white border overflow-hidden ${
                      step?.hasErrorWarning ? 'border-amber-400' : 'border-slate-200'
                    }`}
                  >
                    <div className="p-3.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                          <span
                            className="w-3 h-3 rounded-full shrink-0"
                            style={{backgroundColor: s.color}}
                          />
                          <span className="font-mono">{s.name}</span>
                          <span className="text-xs font-medium text-slate-500">
                            {s.isBase ? 'KBM基準' : s.isAligned ? '揃い済' : '未結合'} · {s.obsCount}点
                          </span>
                        </div>
                        <div className="text-xs font-mono tabular-nums text-slate-600 mt-1">
                          補正 {formatSignedMeters(s.correctionM)}
                          {step && step.activePairCount >= 2 && step.rmsM !== null
                            ? ` · ${SEQUENTIAL_METHOD_LABELS[step.method]} · RMS ${step.rmsM.toFixed(4)}m`
                            : ''}
                          {step?.hasErrorWarning
                            ? ` · 要確認 ${step.outlierCount > 0 ? `±${Math.round((step.maxAbsResidualM ?? 0) * 1000)}mm` : 'ΔXY'}`
                            : ''}
                        </div>
                      </div>

                      {step ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => toggleStepExpanded(step.id)}
                            className="min-h-[38px] px-3 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 flex items-center gap-1"
                          >
                            <span>調整</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleUndoStepAndDownstream(step.id)}
                            className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 hover:border-red-300 hover:bg-red-50 text-xs font-bold text-slate-600 hover:text-red-700"
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        </div>
                      ) : !s.isAligned ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTargetStationKey(s.key);
                            setActiveTab('align');
                          }}
                          className="min-h-[38px] px-3.5 rounded-xl bg-[#FACC15] border border-[#CA8A04] text-slate-950 text-xs font-bold shrink-0"
                        >
                          揃える
                        </button>
                      ) : null}
                    </div>

                    {step && isExpanded && (
                      <div className="border-t border-slate-200 bg-slate-50 p-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="inline-flex rounded-lg bg-slate-200/80 p-0.5">
                            {(['mean', 'median', 'huber'] as SequentialMergeMethod[]).map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => handleUpdateCommittedStepMethod(step.id, m)}
                                className={`h-8 px-3 rounded-md text-xs font-bold ${
                                  step.method === m
                                    ? 'bg-white text-slate-900 shadow-sm'
                                    : 'text-slate-600'
                                }`}
                              >
                                {m === 'huber' ? '自動低減' : SEQUENTIAL_METHOD_LABELS[m]}
                              </button>
                            ))}
                          </div>
                          {step.outlierCount > 0 && step.activePairCount >= 2 && (
                            <button
                              type="button"
                              onClick={() => handleExcludeWorstCommittedPair(step.id)}
                              className="min-h-[34px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold"
                            >
                              最大ズレを外す
                            </button>
                          )}
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                          {step.pairs.map((p) => (
                            <div
                              key={p.id}
                              className={`px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                                p.excluded
                                  ? 'bg-slate-50 text-slate-400'
                                  : p.isOutlierCandidate
                                  ? 'bg-red-50/70'
                                  : p.isXyWarning
                                  ? 'bg-amber-50/70'
                                  : ''
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => handleToggleCommittedPairExcluded(step.id, p.id)}
                                className={`min-h-[30px] px-2 rounded-lg border text-[11px] font-bold shrink-0 ${
                                  p.excluded
                                    ? 'bg-white border-slate-300 text-slate-500'
                                    : 'bg-emerald-600 border-emerald-700 text-white'
                                }`}
                              >
                                {p.excluded ? '外す' : '使う'}
                              </button>
                              <div className="min-w-0 flex-1">
                                <div className={`font-mono font-bold truncate ${p.excluded ? 'line-through' : ''}`}>
                                  {p.refStationName}:{p.refPointName} ⇄ {p.targetPointName}
                                </div>
                                <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                                  高低差 {formatSignedMeters(p.diffM)}
                                  {p.residualM !== null ? ` · 残差 ${formatSignedMeters(p.residualM)}` : ''}
                                  {p.horizontalDistM !== null && p.isXyWarning
                                    ? ` · ΔXY ${p.horizontalDistM.toFixed(3)}m`
                                    : ''}
                                </div>
                              </div>
                              <select
                                aria-label="重み"
                                value={String(p.baseWeight)}
                                onChange={(e) =>
                                  handleSetCommittedPairWeight(
                                    step.id,
                                    p.id,
                                    parseFloat(e.target.value) || 1
                                  )
                                }
                                className="h-8 px-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold shrink-0"
                              >
                                <option value="0.5">×0.5</option>
                                <option value="1">×1</option>
                                <option value="2">×2</option>
                              </select>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Elevation Comparison Table */}
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold text-slate-900">
                  高さ一覧（{filteredResultObs.length}点）
                </span>
                <select
                  aria-label="器械点で絞り込み"
                  value={resultStationFilter}
                  onChange={(e) => setResultStationFilter(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold"
                >
                  <option value="all">すべての器械点</option>
                  {seq.stations.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="overflow-x-auto max-h-[420px]">
                <table className="w-full text-xs font-mono tabular-nums">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-sans sticky top-0">
                    <tr>
                      <th className="px-3 py-2 text-left font-bold">器械点</th>
                      <th className="px-3 py-2 text-left font-bold">点名</th>
                      <th className="px-3 py-2 text-right font-bold">元Z</th>
                      <th className="px-3 py-2 text-right font-bold">補正</th>
                      <th className="px-3 py-2 text-right font-bold">統一後Z</th>
                      <th className="px-3 py-2 text-center font-bold">状態</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredResultObs.map((o) => {
                      const flag = errorIndex.obsFlags.get(o.id);
                      const rowCls = flag?.heightErr
                        ? 'bg-red-50/70'
                        : flag?.xyErr
                        ? 'bg-amber-50/70'
                        : '';
                      return (
                        <tr key={o.id} className={rowCls}>
                          <td className="px-3 py-2 whitespace-nowrap font-bold text-slate-700">
                            {o.stationName}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-bold text-slate-950">
                            {o.pointName}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-500">
                            {fmtHeight(o.observedZ)}
                          </td>
                          <td className="px-3 py-2 text-right text-blue-700">
                            {o.appliedCorrectionM !== null
                              ? formatSignedMeters(o.appliedCorrectionM)
                              : '—'}
                          </td>
                          <td className="px-3 py-2 text-right font-bold text-slate-950">
                            {o.correctedZ !== null ? fmtHeight(o.correctedZ) : '未結合'}
                          </td>
                          <td className="px-3 py-2 text-center font-sans whitespace-nowrap">
                            {flag?.heightErr ? (
                              <span className="text-red-700 font-bold">Z誤差</span>
                            ) : flag?.xyErr ? (
                              <span className="text-amber-700 font-bold">XY誤差</span>
                            ) : (
                              <span className="text-slate-400">正常</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredResultObs.length === 0 && (
                      <tr>
                        <td
                          colSpan={6}
                          className="px-3 py-6 text-center text-xs font-sans text-slate-400"
                        >
                          該当する観測点はありません
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: EXPORT & SETTINGS ==================== */}
      {activeTab === 'export' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 lg:p-5">
          <div className="max-w-3xl mx-auto space-y-4">
            <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
              <div>
                <div className="text-sm font-bold text-slate-900">統一後データを保存</div>
                <p className="text-xs text-slate-500 mt-0.5">
                  別ファイルとして出力します。元の観測データは一切変更されません。
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={!seq.canExportAligned}
                  onClick={handleExportAlignedSIMA}
                  className="min-h-[48px] px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-40 border border-[#CA8A04] text-slate-950 text-sm font-bold flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>統一後 SIMA</span>
                </button>
                <button
                  type="button"
                  disabled={!seq.canExportAligned}
                  onClick={handleExportAlignedCSV}
                  className="min-h-[48px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-bold flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>統一後 座標CSV</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    triggerFileDownload(
                      `${job.name}_高さ統一後_観測一覧.csv`,
                      exportSequentialAlignedObsCSV(seq),
                      'text/csv;charset=utf-8'
                    );
                    flashNotice('統一後の観測一覧CSVを保存しました');
                  }}
                  className="min-h-[40px] px-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 text-xs font-bold"
                >
                  観測一覧CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerFileDownload(
                      `${job.name}_器械点補正量.csv`,
                      exportSequentialStationCorrectionsCSV(seq),
                      'text/csv;charset=utf-8'
                    );
                    flashNotice('器械点補正量CSVを保存しました');
                  }}
                  className="min-h-[40px] px-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 text-xs font-bold"
                >
                  補正量CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerFileDownload(
                      `${job.name}_結合履歴・残差.csv`,
                      exportSequentialMergeHistoryCSV(seq),
                      'text/csv;charset=utf-8'
                    );
                    flashNotice('結合履歴CSVを保存しました');
                  }}
                  className="min-h-[40px] px-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 text-xs font-bold"
                >
                  結合履歴CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerFileDownload(
                      `${job.name}_元観測データ.csv`,
                      exportSequentialRawObsCSV(seq),
                      'text/csv;charset=utf-8'
                    );
                    flashNotice('元観測CSVを保存しました');
                  }}
                  className="min-h-[40px] px-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 text-xs font-bold"
                >
                  元データCSV
                </button>
              </div>
            </div>

            {/* Settings & manual entry */}
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvancedSettings((v) => !v)}
                className="w-full min-h-[48px] px-4 flex items-center justify-between text-xs font-bold text-slate-800"
              >
                <span>許容差設定・色変更・手動データ追加</span>
                {showAdvancedSettings ? (
                  <ChevronUp className="w-4 h-4 text-slate-500" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-500" />
                )}
              </button>
              {showAdvancedSettings && (
                <div className="px-4 pb-4 pt-2 border-t border-slate-200 space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <label className="space-y-1">
                      <span className="font-bold text-slate-600 block">自動候補 XY許容 (m)</span>
                      <NumericInput
                        min={0.001}
                        max={10}
                        allowNegative={false}
                        value={config.settings.xyToleranceM}
                        onCommit={(v) => updateSettings({xyToleranceM: v})}
                        className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white font-mono font-bold"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold text-slate-600 block">高さ誤差しきい値 (m)</span>
                      <NumericInput
                        min={0.001}
                        max={5}
                        allowNegative={false}
                        value={config.settings.outlierThresholdM}
                        onCommit={(v) => updateSettings({outlierThresholdM: v})}
                        className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white font-mono font-bold"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold text-slate-600 block">既定の計算方式</span>
                      <select
                        value={config.settings.sequentialMethod ?? 'mean'}
                        onChange={(e) =>
                          updateSettings({
                            sequentialMethod: e.target.value as SequentialMergeMethod,
                          })
                        }
                        className="w-full h-10 px-2.5 rounded-xl border border-slate-300 bg-white font-bold"
                      >
                        <option value="mean">平均</option>
                        <option value="median">中央値</option>
                        <option value="huber">自動低減 (Huber)</option>
                      </select>
                    </label>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-slate-500 font-medium">許容差プリセット:</span>
                    {[0.005, 0.01, 0.015, 0.03, 0.05].map((tol) => (
                      <button
                        key={tol}
                        type="button"
                        onClick={() => updateSettings({outlierThresholdM: tol})}
                        className={`h-8 px-2.5 rounded-lg border font-mono font-bold ${
                          Math.abs(config.settings.outlierThresholdM - tol) < 0.0005
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-300 text-slate-700'
                        }`}
                      >
                        ±{Math.round(tol * 1000)}mm
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {seq.stations.map((s) => (
                      <div
                        key={s.key}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 font-mono font-bold"
                      >
                        <span>{s.name}</span>
                        {STATION_COLOR_PALETTE.slice(0, 6).map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            aria-label={`${s.name}の色`}
                            onClick={() =>
                              commitConfig({
                                ...config,
                                stationColors: {
                                  ...(config.stationColors ?? {}),
                                  [s.key]: hex,
                                },
                              })
                            }
                            className={`w-4 h-4 rounded-full border ${
                              s.rawColor === hex ? 'border-slate-900 scale-110' : 'border-white'
                            }`}
                            style={{backgroundColor: hex}}
                          />
                        ))}
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap pt-1">
                    <button
                      type="button"
                      onClick={() => setShowAddStation((v) => !v)}
                      className="min-h-[38px] px-3 rounded-xl bg-slate-100 border border-slate-300 text-slate-800 font-bold flex items-center gap-1"
                    >
                      <Plus className="w-4 h-4" />
                      <span>器械点追加</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setObsStKey(seq.stations[seq.stations.length - 1]?.key || '');
                        setShowAddObs((v) => !v);
                      }}
                      className="min-h-[38px] px-3 rounded-xl bg-slate-100 border border-slate-300 text-slate-800 font-bold flex items-center gap-1"
                    >
                      <Plus className="w-4 h-4" />
                      <span>観測点追加</span>
                    </button>
                    {(config.mergeSteps?.length ?? 0) > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          commitConfig({...config, mergeSteps: []}, true);
                          setDraftPairs([]);
                          flashNotice('全結合を解除しました（「戻す」で復元可）');
                        }}
                        className="min-h-[38px] px-3 rounded-xl bg-red-50 border border-red-200 text-red-700 font-bold ml-auto"
                      >
                        全結合を解除
                      </button>
                    )}
                  </div>

                  {showAddStation && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          value={newStName}
                          onChange={(e) => setNewStName(e.target.value)}
                          placeholder="器械点名"
                          className="h-9 px-2 rounded-lg border border-slate-300 bg-white font-mono"
                        />
                        <input
                          value={newStZ}
                          onChange={(e) => setNewStZ(e.target.value)}
                          placeholder="標高Z"
                          className="h-9 px-2 rounded-lg border border-slate-300 bg-white font-mono"
                        />
                        <input
                          value={newStHi}
                          onChange={(e) => setNewStHi(e.target.value)}
                          placeholder="HI"
                          className="h-9 px-2 rounded-lg border border-slate-300 bg-white font-mono"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleAddManualStation}
                        className="h-9 px-4 rounded-lg bg-slate-900 text-white font-bold"
                      >
                        追加
                      </button>
                    </div>
                  )}

                  {showAddObs && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                      <div className="grid grid-cols-3 gap-2">
                        <select
                          value={obsStKey}
                          onChange={(e) => setObsStKey(e.target.value)}
                          className="h-9 px-2 rounded-lg border border-slate-300 bg-white font-mono"
                        >
                          {seq.stations.map((s) => (
                            <option key={s.key} value={s.key}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                        <input
                          value={obsPtName}
                          onChange={(e) => setObsPtName(e.target.value)}
                          placeholder="点名"
                          className="h-9 px-2 rounded-lg border border-slate-300 bg-white font-mono"
                        />
                        <input
                          value={obsX}
                          onChange={(e) => setObsX(e.target.value)}
                          placeholder="X"
                          className="h-9 px-2 rounded-lg border border-slate-300 bg-white font-mono"
                        />
                        <input
                          value={obsY}
                          onChange={(e) => setObsY(e.target.value)}
                          placeholder="Y"
                          className="h-9 px-2 rounded-lg border border-slate-300 bg-white font-mono"
                        />
                        <input
                          value={obsZ}
                          onChange={(e) => setObsZ(e.target.value)}
                          placeholder="Z"
                          className="h-9 px-2 rounded-lg border border-slate-300 bg-white font-mono"
                        />
                        <input
                          value={obsHt}
                          onChange={(e) => setObsHt(e.target.value)}
                          placeholder="HT"
                          className="h-9 px-2 rounded-lg border border-slate-300 bg-white font-mono"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleAddManualObs}
                        className="h-9 px-4 rounded-lg bg-slate-900 text-white font-bold"
                      >
                        追加
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Optional Network Least-Squares Adjustment */}
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => setShowNetworkAdvanced((v) => !v)}
                className="w-full min-h-[48px] px-4 flex items-center justify-between text-xs font-bold text-slate-600"
              >
                <span>詳細：一括調整（最小二乗法・Huber）</span>
                {showNetworkAdvanced ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>
              {showNetworkAdvanced && networkResult && (
                <div className="px-4 pb-4 pt-3 border-t border-slate-200 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                      <button
                        type="button"
                        onClick={() => updateSettings({estimationMethod: 'ols'})}
                        className={`h-8 px-3 rounded-md text-xs font-bold ${
                          config.settings.estimationMethod === 'ols'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600'
                        }`}
                      >
                        最小二乗法
                      </button>
                      <button
                        type="button"
                        onClick={() => updateSettings({estimationMethod: 'huber'})}
                        className={`h-8 px-3 rounded-md text-xs font-bold ${
                          config.settings.estimationMethod === 'huber'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600'
                        }`}
                      >
                        Huber低減
                      </button>
                    </div>
                    <div className="font-mono text-slate-700 tabular-nums">
                      共通点 {networkResult.usedPairCount}組 · RMS{' '}
                      {networkResult.activePass.rmsM !== null
                        ? `${networkResult.activePass.rmsM.toFixed(4)}m`
                        : '—'}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={!networkResult.canApplyCorrection}
                      onClick={() => {
                        const pts = buildUnifiedPointsForExport(job, networkResult);
                        triggerFileDownload(
                          `${job.name}_一括調整後.sim`,
                          exportToSIMA({...job, points: pts}, {includeLines: true}),
                          'text/plain;charset=utf-8'
                        );
                      }}
                      className="h-9 px-3 rounded-lg bg-[#FACC15] border border-[#CA8A04] text-slate-950 font-bold disabled:opacity-45"
                    >
                      一括調整SIMA
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerFileDownload(
                          `${job.name}_一括調整_残差.csv`,
                          exportUnificationResultSummaryCSV(networkResult),
                          'text/csv;charset=utf-8'
                        )
                      }
                      className="h-9 px-3 rounded-lg bg-slate-100 border border-slate-200 font-bold"
                    >
                      残差CSV
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerFileDownload(
                          `${job.name}_一括調整_補正量.csv`,
                          exportUnificationStationCorrectionsCSV(networkResult),
                          'text/csv;charset=utf-8'
                        )
                      }
                      className="h-9 px-3 rounded-lg bg-slate-100 border border-slate-200 font-bold"
                    >
                      補正量CSV
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerFileDownload(
                          `${job.name}_一括調整_観測.csv`,
                          exportUnificationCorrectedObsCSV(networkResult),
                          'text/csv;charset=utf-8'
                        )
                      }
                      className="h-9 px-3 rounded-lg bg-slate-100 border border-slate-200 font-bold"
                    >
                      観測CSV
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerFileDownload(
                          `${job.name}_一括調整_共通点.csv`,
                          exportUnificationDuplicatePairsCSV(networkResult),
                          'text/csv;charset=utf-8'
                        )
                      }
                      className="h-9 px-3 rounded-lg bg-slate-100 border border-slate-200 font-bold"
                    >
                      共通点CSV
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerFileDownload(
                          `${job.name}_一括調整_生.csv`,
                          exportUnificationRawObsCSV(networkResult),
                          'text/csv;charset=utf-8'
                        )
                      }
                      className="h-9 px-3 rounded-lg bg-slate-100 border border-slate-200 font-bold"
                    >
                      生CSV
                    </button>
                  </div>

                  <div className="max-h-[220px] overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                    {networkResult.duplicatePairs.map((p) => (
                      <div
                        key={p.pairKey}
                        className={`px-3 py-2 flex items-center justify-between gap-2 ${
                          !p.active
                            ? 'bg-slate-50 text-slate-400'
                            : p.isOutlierCandidate
                            ? 'bg-red-50/70'
                            : 'bg-white'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => handleToggleNetworkPair(p)}
                            className={`h-7 px-2 rounded-lg border text-[11px] font-bold shrink-0 ${
                              p.active
                                ? 'bg-emerald-600 border-emerald-700 text-white'
                                : 'bg-white border-slate-300 text-slate-500'
                            }`}
                          >
                            {p.active ? '使う' : '外す'}
                          </button>
                          <div className="min-w-0">
                            <div className={`font-mono font-bold truncate ${!p.active ? 'line-through' : ''}`}>
                              {p.stationAName}:{p.pointNameA} ⇄ {p.stationBName}:{p.pointNameB}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {NETWORK_STATUS_LABELS[p.status]}
                              {p.isOutlierCandidate && p.active ? ' · 誤差大' : ''}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`font-mono tabular-nums shrink-0 ${
                            p.isOutlierCandidate && p.active ? 'text-red-700 font-bold' : 'text-slate-600'
                          }`}
                        >
                          {formatSignedMeters(p.residualM, 4)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
