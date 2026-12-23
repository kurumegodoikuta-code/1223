import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Map as MapIcon,
  Settings,
  Share2,
  Table2,
  Thermometer,
  Upload,
  X,
} from 'lucide-react';
import {
  IconCoordAdd,
  IconFileApaIn,
  IconFileApaOut,
  IconFileCsvIn,
  IconFileCsvOut,
  IconFileDwgIn,
  IconFileDwgOut,
  IconFileDxfIn,
  IconFileDxfOut,
  IconFileSimaIn,
  IconFileSimaOut,
  IconObsCsvOut,
} from './SokurimoIcons';
import {
  BackgroundMapType,
  CadExchangeSettings,
  CadMemo,
  ElevationUnificationConfig,
  ExportDestinationMode,
  ExportSettings,
  ImportSettings,
  PointType,
  RawObservation,
  SurveyJob,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {
  buildUnifiedPointsFromSequential,
  computeSequentialMerge,
  exportSequentialMergeHistoryCSV,
  exportSequentialStationCorrectionsCSV,
  formatSignedMeters,
} from '../utils/elevationUnification';
import {ElevationUnificationPanel} from './ElevationUnificationPanel';
import {
  exportObservationsToCSV,
  exportToAPA,
  exportToCSV,
  exportToSIMA,
  getApaObservationCount,
  parseAPAFull,
  parseCSV,
  parseSIMAFull,
  readSurveyTextFile,
} from '../utils/simaExchange';
import {
  DEFAULT_CAD_EXCHANGE_SETTINGS,
  exportToDWG,
  exportToDXF,
  normalizeCadExchangeSettings,
  parseCadFile,
} from '../utils/cadExchange';
import {
  DEFAULT_EXPORT_SETTINGS,
  exportSurveyFile,
  formatExportDestinationLabel,
  getExportCapabilities,
  getSavedExportDirectoryInfo,
  normalizeExportSettings,
} from '../utils/exportManager';
import {
  buildStationGroups,
  formatStationChipLabel,
  getCombinedPointIdsForStationGroups,
} from '../utils/stationGroups';
import {ExchangeSettingsContent, ExchangeSettingsTab} from './ExchangeSettingsContent';
import {WorkspaceSnapshotV1} from '../utils/workspaceStorage';
import {calcPPM} from '../utils/surveyMath';
import {ImportBatchesCard} from './ImportBatchesCard';

const WEATHER_OPTIONS = ['', '晴', '曇', '小雨', '雨', '雪', '霧'] as const;

function toLocalIsoDateString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function resolveInitialObsDate(job: SurveyJob): string {
  const raw = (job.obsDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const created = new Date(job.createdAt);
  if (!Number.isNaN(created.getTime())) return toLocalIsoDateString(created);
  return toLocalIsoDateString(new Date());
}

interface DataExchangePanelProps {
  job: SurveyJob;
  importSettings: ImportSettings;
  onUpdateImportSettings: (patch: Partial<ImportSettings>) => void;
  exportSettings?: ExportSettings;
  onUpdateExportSettings?: (patch: Partial<ExportSettings>) => void;
  cadSettings?: CadExchangeSettings;
  onUpdateCadSettings?: (patch: Partial<CadExchangeSettings>) => void;
  onAddPoint: (pt: Omit<SurveyPoint, 'id' | 'createdAt'>) => void;
  onImportData: (result: {
    points: SurveyPoint[];
    lines: SurveyLine[];
    observations?: RawObservation[];
    memos?: CadMemo[];
    replaceExisting: boolean;
    source?: ImportKind;
    sourceFile?: File;
  }) => void;
  onRestoreJobBackup?: (job: SurveyJob) => void;
  onOpenSettingsGis?: () => void;
  gisLayerCount?: number;
  onOpenBrowse: () => void;
  onOpenMap: () => void;
  hiddenPointCount?: number;
  onOpenPointVisibility?: () => void;
  onOpenStorageSetup?: () => void;
  onExportFullWorkspace?: () => void;
  onRestoreFullWorkspace?: (snapshot: WorkspaceSnapshotV1) => void;
  onReloadWorkspaceFromDir?: () => void;
  onSyncWorkspaceNow?: () => void;
  onRestoreWorkspaceFile?: (file: File) => void;
  workspaceLastSyncedAt?: number;
  workspaceNeedsPermission?: boolean;
  onStorageDirChanged?: (info: {configured: boolean; name: string}) => void;
  onChangeElevationUnification?: (config: ElevationUnificationConfig) => void;
  backgroundMap?: BackgroundMapType;
  onChangeBackgroundMap?: (bg: BackgroundMapType) => void;
  tempC?: number;
  pressureHpa?: number;
  onUpdateExportMeta?: (patch: {
    obsDate?: string;
    weather?: string;
    tempC?: number;
    pressureHpa?: number;
  }) => void;
  onDeleteImportBatch?: (batchId: string) => void;
  onToggleImportBatchVisibility?: (batchId: string) => void;
}

type ImportKind = 'apa' | 'sima' | 'csv' | 'dxf' | 'dwg';

export const DataExchangePanel: React.FC<DataExchangePanelProps> = ({
  job,
  importSettings,
  onUpdateImportSettings,
  exportSettings: propExportSettings,
  onUpdateExportSettings,
  cadSettings: propCadSettings,
  onUpdateCadSettings,
  onAddPoint,
  onImportData,
  onRestoreJobBackup,
  onOpenSettingsGis,
  gisLayerCount = 0,
  onOpenBrowse,
  onOpenMap,
  hiddenPointCount = 0,
  onOpenPointVisibility,
  onOpenStorageSetup,
  onExportFullWorkspace,
  onRestoreFullWorkspace,
  onReloadWorkspaceFromDir,
  onSyncWorkspaceNow,
  onRestoreWorkspaceFile,
  workspaceLastSyncedAt,
  workspaceNeedsPermission = false,
  onStorageDirChanged,
  onChangeElevationUnification,
  backgroundMap,
  onChangeBackgroundMap,
  tempC: propTempC,
  pressureHpa: propPressureHpa,
  onUpdateExportMeta,
  onDeleteImportBatch,
  onToggleImportBatchVisibility,
}) => {
  const [showUnificationModal, setShowUnificationModal] = useState(false);
  const [localUnificationConfig, setLocalUnificationConfig] = useState<
    ElevationUnificationConfig | undefined
  >(undefined);
  const [localExportSettings, setLocalExportSettings] = useState<ExportSettings>(
    DEFAULT_EXPORT_SETTINGS
  );
  const [localCadSettings, setLocalCadSettings] = useState<CadExchangeSettings>(
    DEFAULT_CAD_EXCHANGE_SETTINGS
  );

  const exportSettings = useMemo(
    () => normalizeExportSettings(propExportSettings ?? localExportSettings),
    [propExportSettings, localExportSettings]
  );
  const cadSettings = useMemo(
    () => normalizeCadExchangeSettings(propCadSettings ?? localCadSettings),
    [propCadSettings, localCadSettings]
  );

  const updateExportSettings = (patch: Partial<ExportSettings>) => {
    if (onUpdateExportSettings) {
      onUpdateExportSettings(patch);
    } else {
      setLocalExportSettings((prev) => ({...prev, ...patch}));
    }
  };

  const updateCadSettings = (patch: Partial<CadExchangeSettings>) => {
    if (onUpdateCadSettings) {
      onUpdateCadSettings(patch);
    } else {
      setLocalCadSettings((prev) => ({...prev, ...patch}));
    }
  };

  const [notice, setNotice] = useState<{
    text: string;
    showMapLink?: boolean;
    tone?: 'ok' | 'warn';
  } | null>(null);
  const [modal, setModal] = useState<'register' | 'settings' | null>(null);
  const [settingsTab, setSettingsTab] = useState<ExchangeSettingsTab>('export');
  const [importKind, setImportKind] = useState<ImportKind>('sima');
  const [savedDirInfo, setSavedDirInfo] = useState<{configured: boolean; name: string}>({
    configured: false,
    name: exportSettings.directoryName || '',
  });
  const [exportPreview, setExportPreview] = useState<{
    filename: string;
    data: string | Uint8Array;
    previewText: string;
    mime: string;
    isBinary?: boolean;
    isObsFormat?: boolean;
    obsCount?: number;
    destinationLabel?: string;
  } | null>(null);
  const [copiedPreview, setCopiedPreview] = useState(false);

  // Manual 座標登録 form
  const [ptName, setPtName] = useState('');
  const [ptX, setPtX] = useState('');
  const [ptY, setPtY] = useState('');
  const [ptZ, setPtZ] = useState('0.000');
  const [ptCode, setPtCode] = useState('基準点');
  const [ptType, setPtType] = useState<PointType>('stakeout');

  // Export metadata (observation date / weather / atmosphere)
  const [obsDate, setObsDate] = useState<string>(() => resolveInitialObsDate(job));
  const [weather, setWeather] = useState<string>(() => job.weather ?? '');
  const [tempText, setTempText] = useState<string>(() => (propTempC ?? 20.0).toFixed(1));
  const [pressureText, setPressureText] = useState<string>(() =>
    (propPressureHpa ?? 1013.2).toFixed(1)
  );

  useEffect(() => {
    setObsDate(resolveInitialObsDate(job));
    setWeather(job.weather ?? '');
  }, [job.id, job.obsDate, job.weather, job.createdAt]);

  useEffect(() => {
    if (typeof propTempC === 'number' && Number.isFinite(propTempC)) {
      const cur = parseFloat(tempText);
      if (!Number.isFinite(cur) || Math.abs(cur - propTempC) > 1e-6) {
        setTempText(propTempC.toFixed(1));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propTempC]);

  useEffect(() => {
    if (typeof propPressureHpa === 'number' && Number.isFinite(propPressureHpa)) {
      const cur = parseFloat(pressureText);
      if (!Number.isFinite(cur) || Math.abs(cur - propPressureHpa) > 1e-6) {
        setPressureText(propPressureHpa.toFixed(1));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propPressureHpa]);

  const effectiveTempC = useMemo(() => {
    const parsed = parseFloat(tempText);
    return Number.isFinite(parsed) ? parsed : propTempC ?? 20.0;
  }, [tempText, propTempC]);

  const effectivePressureHpa = useMemo(() => {
    const parsed = parseFloat(pressureText);
    return Number.isFinite(parsed) ? parsed : propPressureHpa ?? 1013.2;
  }, [pressureText, propPressureHpa]);

  const effectivePpm = useMemo(
    () => calcPPM(effectiveTempC, effectivePressureHpa),
    [effectiveTempC, effectivePressureHpa]
  );

  const exportMeta = useMemo(
    () => ({
      obsDate: obsDate || undefined,
      weather: weather || undefined,
      tempC: effectiveTempC,
      pressureHpa: effectivePressureHpa,
      ppm: effectivePpm,
    }),
    [obsDate, weather, effectiveTempC, effectivePressureHpa, effectivePpm]
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const capabilities = useMemo(() => getExportCapabilities(), []);
  const totalObsCount = getApaObservationCount(job);

  const stationGroups = useMemo(
    () =>
      buildStationGroups({
        station: job.station,
        stationHistory: job.stationHistory,
        observations: job.observations,
        rounds: job.rounds,
        crossSections: job.crossSections,
        points: job.points,
      }),
    [job.station, job.stationHistory, job.observations, job.rounds, job.crossSections, job.points]
  );

  const [excludedStationKeys, setExcludedStationKeys] = useState<string[]>([]);
  const selectedStationKeys = useMemo(
    () =>
      stationGroups
        .filter((g) => !excludedStationKeys.includes(g.key))
        .map((g) => g.key),
    [stationGroups, excludedStationKeys]
  );
  const isPartialStationSelection =
    stationGroups.length > 0 && selectedStationKeys.length < stationGroups.length;
  const combinedObsCount = useMemo(
    () =>
      getApaObservationCount(
        job,
        isPartialStationSelection ? selectedStationKeys : undefined
      ),
    [job, isPartialStationSelection, selectedStationKeys]
  );

  const seqMergeResult = useMemo(
    () =>
      computeSequentialMerge(
        job,
        localUnificationConfig ?? job.elevationUnification
      ),
    [job, localUnificationConfig]
  );

  const toggleCombineStationKey = (key: string) => {
    setExcludedStationKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  useEffect(() => {
    let cancelled = false;
    void getSavedExportDirectoryInfo().then((info) => {
      if (cancelled) return;
      setSavedDirInfo(info);
      if (info.configured && info.name && info.name !== exportSettings.directoryName) {
        updateExportSettings({directoryName: info.name});
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const showNotice = (text: string, showMapLink = false, tone: 'ok' | 'warn' = 'ok') => {
    setNotice({text, showMapLink, tone});
  };

  const runExport = async (params: {
    filename: string;
    data: string | Uint8Array;
    previewText?: string;
    mime?: string;
    isBinary?: boolean;
    isObsFormat?: boolean;
    summaryPrefix: string;
    overrideMode?: ExportDestinationMode;
  }) => {
    const mime = params.mime || 'text/plain;charset=utf-8';
    const res = await exportSurveyFile({
      filename: params.filename,
      data: params.data,
      mime,
      exportSettings,
      jobName: job.name,
      overrideMode: params.overrideMode,
      fallbackOnError: params.overrideMode === undefined,
    });

    setCopiedPreview(false);
    setExportPreview({
      filename: params.filename,
      data: params.data,
      previewText:
        params.previewText ?? (typeof params.data === 'string' ? params.data : ''),
      mime,
      isBinary: params.isBinary,
      isObsFormat: params.isObsFormat,
      obsCount: params.isObsFormat ? totalObsCount : undefined,
      destinationLabel: res.ok ? res.destinationLabel : undefined,
    });

    if (res.cancelled) {
      showNotice('ファイル保存をキャンセルしました', false, 'warn');
      return;
    }
    if (!res.ok) {
      showNotice(res.error || 'ファイルの出力に失敗しました', false, 'warn');
      return;
    }
    showNotice(`${params.summaryPrefix}（出力先: ${res.destinationLabel}）`);
  };

  const triggerImport = (kind: ImportKind) => {
    setImportKind(kind);
    if (fileInputRef.current) {
      fileInputRef.current.accept =
        kind === 'apa'
          ? '.apa,.txt'
          : kind === 'sima'
          ? '.sim,.sima,.txt'
          : kind === 'csv'
          ? '.csv,.txt'
          : kind === 'dxf'
          ? '.dxf,.DXF'
          : '.dwg,.DWG';
      fileInputRef.current.click();
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      if (importKind === 'dxf' || importKind === 'dwg') {
        const res = await parseCadFile(file, importSettings, cadSettings);
        if (res.points.length > 0 || res.lines.length > 0 || res.memos.length > 0) {
          onImportData({
            points: res.points,
            lines: res.lines,
            memos: res.memos.length > 0 ? res.memos : undefined,
            replaceExisting: importSettings.replaceExisting,
            source: importKind,
            sourceFile: file,
          });
          const extra: string[] = [];
          if (res.lines.length > 0) extra.push(`線 ${res.lines.length}本`);
          if (res.memos.length > 0) extra.push(`メモ ${res.memos.length}件`);
          if (res.layerNames.length > 0) extra.push(`${res.layerNames.length}レイヤー`);
          const fmtLabel = `${res.format}${res.dwgVersion ? ` ${res.dwgVersion}` : ''}`;
          if (res.points.length === 0 && res.memos.length === 0 && res.lines.length > 0) {
            showNotice(
              `${file.name} (${fmtLabel}) から ${extra.join(' / ')} を取り込みました（点・文字なし）`,
              true
            );
          } else {
            const extraMsg = extra.length > 0 ? ` / ${extra.join(' / ')}` : '';
            showNotice(
              `${file.name} (${fmtLabel}) から ${res.points.length}点${extraMsg}を取り込みました`,
              true
            );
          }
        } else {
          showNotice(
            importKind === 'dxf'
              ? `${file.name} (DXF) から線データが見つかりませんでした。CAD座標軸設定を確認してください。`
              : `${file.name} (${res.format}) から座標・図形データが見つかりませんでした。CAD座標軸設定を確認してください。`,
            false,
            'warn'
          );
        }
        return;
      }

      const text = await readSurveyTextFile(file);
      let pts: SurveyPoint[] = [];
      let lns: SurveyLine[] = [];
      let obs: RawObservation[] = [];

      if (importKind === 'apa') {
        const res = parseAPAFull(text, importSettings);
        pts = res.points;
        obs = res.observations;
      } else if (importKind === 'sima') {
        const res = parseSIMAFull(text, importSettings);
        pts = res.points;
        lns = res.lines;
      } else {
        pts = parseCSV(text, importSettings);
      }

      if (pts.length > 0 || obs.length > 0) {
        onImportData({
          points: pts,
          lines: lns,
          observations: obs.length > 0 ? obs : undefined,
          replaceExisting: importSettings.replaceExisting,
          source: importKind,
          sourceFile: file,
        });
        const extra: string[] = [];
        if (lns.length > 0) extra.push(`区画・結線 ${lns.length}本`);
        else if (importKind === 'sima') extra.push('区画なし・点のみ');
        if (obs.length > 0) extra.push(`観測 ${obs.length}件`);
        const extraMsg = extra.length > 0 ? ` / ${extra.join(' / ')}` : '';
        showNotice(
          `${file.name} (${importKind.toUpperCase()}) から ${pts.length}点${extraMsg}を取り込みました`,
          true
        );
      } else {
        showNotice('有効な座標データが見つかりませんでした。取込設定を確認してください', false, 'warn');
      }
    } catch (err) {
      showNotice(
        `ファイルの読込に失敗しました: ${(err as Error)?.message || '形式エラー'}`,
        false,
        'warn'
      );
    }
  };

  const handleRegisterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const x = parseFloat(ptX);
    const y = parseFloat(ptY);
    const z = parseFloat(ptZ) || 0;
    if (!ptName.trim() || Number.isNaN(x) || Number.isNaN(y)) return;
    onAddPoint({
      name: ptName.trim(),
      x,
      y,
      z,
      code: ptCode.trim() || '手入力',
      type: ptType,
    });
    showNotice(`${ptName.trim()} を登録しました`, true);
    setPtName('');
    setPtX('');
    setPtY('');
    setPtZ('0.000');
    setModal(null);
  };

  const effectiveDestLabel = formatExportDestinationLabel(
    exportSettings,
    savedDirInfo.configured ? savedDirInfo.name : exportSettings.directoryName
  );

  const tiles: Array<{
    label: string;
    sub: string;
    icon: React.ReactNode;
    onClick: () => void;
  }> = [
    {
      label: 'APA出力',
      sub:
        stationGroups.length > 1
          ? `結合${selectedStationKeys.length}設置 / 観測${combinedObsCount}`
          : `座標${job.points.length} / 観測${combinedObsCount}`,
      icon: <IconFileApaOut className="w-11 h-11 sm:w-12 sm:h-12" />,
      onClick: () => {
        const keys = isPartialStationSelection ? selectedStationKeys : undefined;
        const ptIds = keys ? getCombinedPointIdsForStationGroups(job, keys) : undefined;
        const content = exportToAPA(job, {
          pointIds: ptIds,
          stationGroupKeys: keys,
          ...exportMeta,
        });
        const ptCount = ptIds ? ptIds.length : job.points.length;
        const suffix = keys ? `_結合${keys.length}点` : '';
        void runExport({
          filename: `${job.name}${suffix}.apa`,
          data: content,
          mime: 'text/plain;charset=utf-8',
          isObsFormat: true,
          summaryPrefix: `${job.name}${suffix}.apa を出力しました（座標 ${ptCount}点 / 観測 ${combinedObsCount}件）`,
        });
      },
    },
    {
      label: 'SIMA出力',
      sub: '.sim 書出',
      icon: <IconFileSimaOut className="w-11 h-11 sm:w-12 sm:h-12" />,
      onClick: () => {
        const content = exportToSIMA(job, {includeLines: true});
        void runExport({
          filename: `${job.name}.sim`,
          data: content,
          mime: 'text/plain;charset=utf-8',
          summaryPrefix:
            job.lines.length > 0
              ? `${job.name}.sim を出力しました（座標 ${job.points.length}点 / 区画・結線 ${job.lines.length}本）`
              : `${job.name}.sim を出力しました（座標 ${job.points.length}点）`,
        });
      },
    },
    {
      label: 'CSV出力',
      sub: '座標CSV',
      icon: <IconFileCsvOut className="w-11 h-11 sm:w-12 sm:h-12" />,
      onClick: () => {
        const content = exportToCSV(job, exportMeta);
        void runExport({
          filename: `${job.name}.csv`,
          data: content,
          mime: 'text/csv;charset=utf-8',
          summaryPrefix: `${job.name}.csv を出力しました（座標 ${job.points.length}点）`,
        });
      },
    },
    {
      label: 'DXF出力',
      sub: `.dxf (${cadSettings.dxfEncoding === 'sjis' ? 'SJIS' : 'UTF8'})`,
      icon: <IconFileDxfOut className="w-11 h-11 sm:w-12 sm:h-12" />,
      onClick: () => {
        try {
          const out = exportToDXF(job, cadSettings);
          void runExport({
            filename: `${job.name}.dxf`,
            data: out.bytes,
            previewText: out.text,
            mime: 'application/dxf',
            summaryPrefix: `${job.name}.dxf を出力しました（${out.stats.pointCount}点 / 結線${out.stats.lineCount}本）`,
          });
        } catch (err) {
          showNotice(`DXF出力エラー: ${(err as Error)?.message || '失敗'}`, false, 'warn');
        }
      },
    },
    {
      label: 'DWG出力',
      sub: `.dwg (${cadSettings.dwgVersion})`,
      icon: <IconFileDwgOut className="w-11 h-11 sm:w-12 sm:h-12" />,
      onClick: () => {
        try {
          const out = exportToDWG(job, cadSettings);
          void runExport({
            filename: `${job.name}.dwg`,
            data: out.bytes,
            previewText: out.summaryText,
            mime: 'application/acad',
            isBinary: true,
            summaryPrefix: `${job.name}.dwg (${out.version}) を出力しました（${out.stats.pointCount}点 / 結線${out.stats.lineCount}本）`,
          });
        } catch (err) {
          showNotice(`DWG出力エラー: ${(err as Error)?.message || '失敗'}`, false, 'warn');
        }
      },
    },
    {
      label: '観測CSV出力',
      sub:
        stationGroups.length > 1
          ? `結合${selectedStationKeys.length}設置 · ${combinedObsCount}件`
          : `生データ ${combinedObsCount}件`,
      icon: <IconObsCsvOut className="w-11 h-11 sm:w-12 sm:h-12" />,
      onClick: () => {
        const keys = isPartialStationSelection ? selectedStationKeys : undefined;
        const suffix = keys ? `_結合${keys.length}点` : '';
        const content = exportObservationsToCSV(job, {
          stationGroupKeys: keys,
          ...exportMeta,
        });
        void runExport({
          filename: `${job.name}${suffix}_obs.csv`,
          data: content,
          mime: 'text/csv;charset=utf-8',
          isObsFormat: true,
          summaryPrefix: `観測生データCSVを出力しました (${combinedObsCount}件)`,
        });
      },
    },
    {
      label: 'APA入力',
      sub: '.apa 読込',
      icon: <IconFileApaIn className="w-11 h-11 sm:w-12 sm:h-12" />,
      onClick: () => triggerImport('apa'),
    },
    {
      label: 'SIMA入力',
      sub: '.sim 読込',
      icon: <IconFileSimaIn className="w-11 h-11 sm:w-12 sm:h-12" />,
      onClick: () => triggerImport('sima'),
    },
    {
      label: 'CSV入力',
      sub: '.csv 読込',
      icon: <IconFileCsvIn className="w-11 h-11 sm:w-12 sm:h-12" />,
      onClick: () => triggerImport('csv'),
    },
    {
      label: 'DXF入力',
      sub: '.dxf 読込',
      icon: <IconFileDxfIn className="w-11 h-11 sm:w-12 sm:h-12" />,
      onClick: () => triggerImport('dxf'),
    },
    {
      label: 'DWG入力',
      sub: '.dwg 読込',
      icon: <IconFileDwgIn className="w-11 h-11 sm:w-12 sm:h-12" />,
      onClick: () => triggerImport('dwg'),
    },
    {
      label: '座標登録',
      sub: '手入力追加',
      icon: <IconCoordAdd className="w-11 h-11 sm:w-12 sm:h-12" />,
      onClick: () => setModal('register'),
    },
  ];

  return (
    <div className="h-full flex flex-col justify-between bg-[#F8FAFC] text-slate-900">
      <div className="bg-white border-b border-slate-200 text-slate-900 px-3 py-2 flex items-center justify-between gap-2 shrink-0 min-h-[48px]">
        <div className="min-w-0">
          <div className="text-sm font-bold truncate">
            データ入出力 (SIMA / APA / CSV / DXF / DWG)
          </div>
          <div className="text-[10px] font-mono tabular-nums text-slate-500 truncate">
            座標 {job.points.length}点 · 結線 {job.lines.length}本
          </div>
        </div>
        <button
          type="button"
          onClick={() => setModal('settings')}
          className="min-h-[36px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1.5 shrink-0 whitespace-nowrap shadow-xs"
        >
          <Settings className="w-4 h-4" />
          <span>設定</span>
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        onChange={handleFileChange}
        className="hidden"
      />

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {/* Compact current settings summary strip */}
        <div className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <FolderOpen className="w-3.5 h-3.5 text-[#CA8A04] shrink-0" />
            <span className="font-bold text-slate-500 shrink-0">保存・出力先:</span>
            <span className="font-extrabold text-slate-900 truncate">{effectiveDestLabel}</span>
            {exportSettings.organizeByJobSubfolder && (
              <span className="text-[10px] font-bold text-[#92400E] shrink-0">
                (現場フォルダ)
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-[10px] font-bold text-slate-500 shrink-0">
            {onOpenStorageSetup && (
              <button
                type="button"
                onClick={onOpenStorageSetup}
                className="px-2 py-0.5 rounded bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[#92400E] font-extrabold flex items-center gap-1"
              >
                <Database className="w-3 h-3" />
                <span>{workspaceNeedsPermission ? '再許可' : '保存先設定'}</span>
              </button>
            )}
            <span>
              取込:{importSettings.coordOrder}
              {importSettings.replaceExisting ? '・上書' : ''}
            </span>
            <span>·</span>
            <span>
              CAD:{cadSettings.dxfEncoding === 'sjis' ? 'SJIS' : 'UTF8'}/{cadSettings.dwgVersion}
            </span>
          </div>
        </div>

        {/* Observation Date / Weather / Atmosphere metadata for APA & CSV exports */}
        <div className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-2 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
              <Calendar className="w-3.5 h-3.5 text-[#CA8A04] shrink-0" />
              <span>観測日時・気象条件（APA / CSV出力用）</span>
            </div>
            <div className="flex items-center gap-1 text-[10.5px] font-mono tabular-nums font-bold text-slate-600">
              <Thermometer className="w-3 h-3 text-slate-400 shrink-0" />
              <span>PPM: {effectivePpm >= 0 ? `+${effectivePpm.toFixed(1)}` : effectivePpm.toFixed(1)}</span>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <label className="flex flex-col gap-0.5 text-[10px] font-bold text-slate-600">
              <span>観測日</span>
              <input
                type="date"
                value={obsDate}
                onChange={(e) => {
                  const next = e.target.value;
                  setObsDate(next);
                  onUpdateExportMeta?.({obsDate: next});
                }}
                className="min-h-[34px] px-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EAB308]"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] font-bold text-slate-600">
              <span>天候</span>
              <select
                value={weather}
                onChange={(e) => {
                  const next = e.target.value;
                  setWeather(next);
                  onUpdateExportMeta?.({weather: next});
                }}
                className="min-h-[34px] px-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EAB308]"
              >
                {WEATHER_OPTIONS.map((w) => (
                  <option key={w || 'none'} value={w}>
                    {w || '未指定'}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] font-bold text-slate-600">
              <span>気温 (℃)</span>
              <input
                type="number"
                step="0.1"
                value={tempText}
                onChange={(e) => {
                  const next = e.target.value;
                  setTempText(next);
                  const val = parseFloat(next);
                  if (Number.isFinite(val)) {
                    onUpdateExportMeta?.({tempC: val, pressureHpa: effectivePressureHpa});
                  }
                }}
                onBlur={() => {
                  const val = parseFloat(tempText);
                  if (Number.isFinite(val)) setTempText(val.toFixed(1));
                  else setTempText((propTempC ?? 20.0).toFixed(1));
                }}
                className="min-h-[34px] px-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EAB308]"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] font-bold text-slate-600">
              <span>気圧 (hPa)</span>
              <input
                type="number"
                step="0.1"
                value={pressureText}
                onChange={(e) => {
                  const next = e.target.value;
                  setPressureText(next);
                  const val = parseFloat(next);
                  if (Number.isFinite(val)) {
                    onUpdateExportMeta?.({tempC: effectiveTempC, pressureHpa: val});
                  }
                }}
                onBlur={() => {
                  const val = parseFloat(pressureText);
                  if (Number.isFinite(val)) setPressureText(val.toFixed(1));
                  else setPressureText((propPressureHpa ?? 1013.2).toFixed(1));
                }}
                className="min-h-[34px] px-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EAB308]"
              />
            </label>
          </div>
        </div>

        {/* Multi-Station Observation Combine Export Strip */}
        {(stationGroups.length >= 2 || totalObsCount > 0) && (
          <div className="rounded-xl bg-white border border-amber-300 p-2.5 space-y-2 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                <Compass className="w-4 h-4 text-[#CA8A04] shrink-0" />
                <span>
                  器械点ごとの観測データ結合出力 ({selectedStationKeys.length}/
                  {stationGroups.length}設置 · 観測 {combinedObsCount}件)
                </span>
              </div>
              {excludedStationKeys.length > 0 && (
                <button
                  type="button"
                  onClick={() => setExcludedStationKeys([])}
                  className="text-[11px] font-bold text-[#92400E] underline"
                >
                  全器械点を選択
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {stationGroups.map((g) => {
                const checked = !excludedStationKeys.includes(g.key);
                return (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => toggleCombineStationKey(g.key)}
                    className={`min-h-[28px] px-2 py-0.5 rounded-lg border text-[11px] font-bold flex items-center gap-1 ${
                      checked
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                        : 'bg-slate-50 border-slate-200 text-slate-400 line-through'
                    }`}
                  >
                    <Check
                      className={`w-3 h-3 ${checked ? 'text-emerald-600' : 'opacity-25'}`}
                    />
                    {g.isCurrent && (
                      <span className="px-1 rounded bg-emerald-600 text-white text-[9px] font-extrabold">
                        現
                      </span>
                    )}
                    <span className="font-mono">{formatStationChipLabel(g)}</span>
                    <span className="text-[10px] opacity-80">
                      ({g.observations.length + g.rounds.length})
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={selectedStationKeys.length === 0}
                onClick={() => {
                  const keys = selectedStationKeys;
                  const isAll = keys.length === stationGroups.length;
                  const ptIds = isAll
                    ? undefined
                    : getCombinedPointIdsForStationGroups(job, keys);
                  const content = exportToAPA(job, {
                    pointIds: ptIds,
                    stationGroupKeys: keys,
                    ...exportMeta,
                  });
                  const suffix = isAll ? '_結合' : `_結合${keys.length}点`;
                  void runExport({
                    filename: `${job.name}${suffix}.apa`,
                    data: content,
                    mime: 'text/plain;charset=utf-8',
                    isObsFormat: true,
                    summaryPrefix: `器械点結合APAを出力しました（${keys.length}器械点 · 観測 ${combinedObsCount}件）`,
                  });
                }}
                className="min-h-[34px] px-2 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-45 border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>結合APA</span>
              </button>
              <button
                type="button"
                disabled={selectedStationKeys.length === 0}
                onClick={() => {
                  const keys = selectedStationKeys;
                  const isAll = keys.length === stationGroups.length;
                  const content = exportObservationsToCSV(job, {
                    stationGroupKeys: keys,
                    ...exportMeta,
                  });
                  const suffix = isAll ? '_結合' : `_結合${keys.length}点`;
                  void runExport({
                    filename: `${job.name}${suffix}_obs.csv`,
                    data: content,
                    mime: 'text/csv;charset=utf-8',
                    isObsFormat: true,
                    summaryPrefix: `器械点結合観測CSVを出力しました（${keys.length}器械点 · ${combinedObsCount}件）`,
                  });
                }}
                className="min-h-[34px] px-2 rounded-lg bg-[#047857] hover:bg-[#065F46] disabled:opacity-45 text-white text-[11px] font-bold flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>結合CSV</span>
              </button>
              <button
                type="button"
                disabled={selectedStationKeys.length === 0}
                onClick={() => {
                  const keys = selectedStationKeys;
                  const isAll = keys.length === stationGroups.length;
                  const ptIds = isAll
                    ? undefined
                    : getCombinedPointIdsForStationGroups(job, keys);
                  const content = exportToSIMA(job, {pointIds: ptIds, includeLines: true});
                  const ptCnt = ptIds ? ptIds.length : job.points.length;
                  const suffix = isAll ? '_結合' : `_結合${keys.length}点`;
                  void runExport({
                    filename: `${job.name}${suffix}.sim`,
                    data: content,
                    mime: 'text/plain;charset=utf-8',
                    summaryPrefix: `器械点結合SIMAを出力しました（${keys.length}器械点 · ${ptCnt}点）`,
                  });
                }}
                className="min-h-[34px] px-2 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-45 border border-slate-300 text-slate-900 text-[11px] font-bold flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>結合SIMA</span>
              </button>
            </div>
          </div>
        )}

        {/* Multi-station Sequential Elevation Unification Export Strip */}
        {(seqMergeResult.stations.length >= 2 ||
          seqMergeResult.mergedStepCount > 0 ||
          (job.elevationUnification?.manualStations?.length ?? 0) > 0) && (
          <div className="rounded-xl bg-[#FEFCE8] border border-[#EAB308] p-2.5 space-y-2 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-[#92400E]">
                高さ基準統一（元データ未変更・別出力）
              </div>
              <button
                type="button"
                onClick={() => setShowUnificationModal(true)}
                className="min-h-[28px] px-2.5 rounded-lg bg-white hover:bg-amber-50 border border-[#CA8A04] text-[#92400E] text-[10.5px] font-extrabold"
              >
                結合画面を開く
              </button>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap text-[10.5px] font-bold">
              {seqMergeResult.stations.map((s) => (
                <span
                  key={s.key}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{backgroundColor: s.color}}
                  />
                  <span>{s.name}</span>
                  <span className="text-[9.5px] text-slate-600 font-sans">
                    {s.isBase
                      ? '基準'
                      : s.isAligned
                      ? formatSignedMeters(s.correctionM)
                      : '未結合'}
                  </span>
                </span>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={!seqMergeResult.canExportAligned}
                onClick={() => {
                  const unifiedPts = buildUnifiedPointsFromSequential(job, seqMergeResult);
                  const content = exportToSIMA(
                    {...job, points: unifiedPts},
                    {includeLines: true}
                  );
                  void runExport({
                    filename: `${job.name}_高さ統一後.sim`,
                    data: content,
                    mime: 'text/plain;charset=utf-8',
                    summaryPrefix: `高さ統一後のSIMAを別出力しました（結合 ${seqMergeResult.mergedStepCount}件）`,
                  });
                }}
                className="min-h-[34px] px-2 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-45 border border-[#CA8A04] text-slate-950 text-[10.5px] font-extrabold flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>統一後SIMA</span>
              </button>
              <button
                type="button"
                disabled={!seqMergeResult.canExportAligned}
                onClick={() => {
                  const unifiedPts = buildUnifiedPointsFromSequential(job, seqMergeResult);
                  const content = exportToCSV({...job, points: unifiedPts}, exportMeta);
                  void runExport({
                    filename: `${job.name}_高さ統一後.csv`,
                    data: content,
                    mime: 'text/csv;charset=utf-8',
                    summaryPrefix: `高さ統一後の座標CSVを別出力しました（結合 ${seqMergeResult.mergedStepCount}件）`,
                  });
                }}
                className="min-h-[34px] px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-[10.5px] font-bold flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>統一後CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const content =
                    seqMergeResult.mergedStepCount > 0
                      ? exportSequentialMergeHistoryCSV(seqMergeResult)
                      : exportSequentialStationCorrectionsCSV(seqMergeResult);
                  void runExport({
                    filename: `${job.name}_${
                      seqMergeResult.mergedStepCount > 0 ? '結合履歴・残差' : '器械点補正量'
                    }.csv`,
                    data: content,
                    mime: 'text/csv;charset=utf-8',
                    summaryPrefix: '器械点ごとの高さ補正・結合履歴CSVを出力しました',
                  });
                }}
                className="min-h-[34px] px-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-[10.5px] font-bold flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>結合履歴CSV</span>
              </button>
            </div>
          </div>
        )}

        {/* 12 I/O Tiles (4 rows x 3 cols) */}
        <div className="grid grid-cols-3 gap-2">
          {tiles.map((t) => (
            <button
              key={t.label}
              type="button"
              onClick={t.onClick}
              className="min-h-[96px] flex flex-col items-center justify-center gap-1 p-2 rounded-2xl bg-white hover:bg-[#FEFCE8] border-2 border-slate-200 hover:border-[#CA8A04] shadow-sm active:scale-95 transition-all"
            >
              <div className="flex items-center justify-center">{t.icon}</div>
              <div className="text-center">
                <div className="text-xs font-extrabold text-slate-900 whitespace-nowrap">
                  {t.label}
                </div>
                <div className="text-[10px] text-slate-500 whitespace-nowrap">{t.sub}</div>
              </div>
            </button>
          ))}
        </div>

        {notice && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-lg border text-xs font-bold ${
              notice.tone === 'warn'
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-emerald-50 border-emerald-300 text-emerald-800'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {notice.tone === 'warn' ? (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span className="break-all">{notice.text}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {notice.showMapLink && onOpenPointVisibility && (
                <button
                  type="button"
                  onClick={onOpenPointVisibility}
                  className="min-h-[36px] px-3 rounded-lg bg-white hover:bg-amber-50 border border-[#CA8A04] text-[#92400E] text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                >
                  {hiddenPointCount > 0 ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                  <span>表示点を選択 (接頭辞等)</span>
                </button>
              )}
              {notice.showMapLink && (
                <button
                  type="button"
                  onClick={onOpenMap}
                  className="min-h-[36px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  <span>現場マップで表示 →</span>
                </button>
              )}
            </div>
          </div>
        )}

        {onDeleteImportBatch && (job.importBatches?.length ?? 0) > 0 && (
          <ImportBatchesCard
            job={job}
            onDeleteImportBatch={onDeleteImportBatch}
            hiddenBatchIds={job.hiddenImportBatchIds}
            onToggleBatchVisibility={onToggleImportBatchVisibility}
            onDeletedNotice={(batch, counts) => {
              showNotice(
                counts.total === 0
                  ? `「${batch.fileName}」の取込履歴を削除しました`
                  : `「${batch.fileName}」の取込データをまとめて削除しました`
              );
            }}
          />
        )}

        {onOpenPointVisibility && job.points.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs">
            <div className="text-slate-700 font-bold">
              図面・一覧の表示点:{' '}
              <span className="font-mono font-extrabold text-slate-950">
                {Math.max(0, job.points.length - hiddenPointCount)} / {job.points.length}点
              </span>
              {hiddenPointCount > 0 && (
                <span className="ml-1.5 text-[#92400E] font-extrabold">
                  ({hiddenPointCount}点 非表示中)
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onOpenPointVisibility}
              className="min-h-[32px] px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[#92400E] text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>表示する点・接頭辞を選択</span>
            </button>
          </div>
        )}

        {exportPreview && (
          <div className="bg-white rounded-xl border border-slate-300 p-3 space-y-2 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-extrabold text-slate-900 truncate">
                  {exportPreview.isBinary ? 'バイナリ出力情報' : '出力内容プレビュー'}:{' '}
                  {exportPreview.filename}
                </div>
                {exportPreview.destinationLabel && (
                  <div className="text-[10px] text-slate-500 truncate">
                    保存先: {exportPreview.destinationLabel}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(exportPreview.previewText);
                      setCopiedPreview(true);
                    } catch {
                      setCopiedPreview(false);
                    }
                  }}
                  className="min-h-[32px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[11px] font-bold text-slate-800 flex items-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedPreview ? 'コピー済' : 'コピー'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void runExport({
                      filename: exportPreview.filename,
                      data: exportPreview.data,
                      previewText: exportPreview.previewText,
                      mime: exportPreview.mime,
                      isBinary: exportPreview.isBinary,
                      isObsFormat: exportPreview.isObsFormat,
                      summaryPrefix: `${exportPreview.filename} を保存しました`,
                      overrideMode: 'ask',
                    })
                  }
                  className="min-h-[32px] px-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-bold flex items-center gap-1"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>別場所へ保存</span>
                </button>
                {capabilities.supportsWebShare && (
                  <button
                    type="button"
                    onClick={() =>
                      void runExport({
                        filename: exportPreview.filename,
                        data: exportPreview.data,
                        previewText: exportPreview.previewText,
                        mime: exportPreview.mime,
                        isBinary: exportPreview.isBinary,
                        isObsFormat: exportPreview.isObsFormat,
                        summaryPrefix: `${exportPreview.filename} を共有しました`,
                        overrideMode: 'share',
                      })
                    }
                    className="min-h-[32px] px-2.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-300 text-sky-900 text-[11px] font-bold flex items-center gap-1"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>共有</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void runExport({
                      filename: exportPreview.filename,
                      data: exportPreview.data,
                      previewText: exportPreview.previewText,
                      mime: exportPreview.mime,
                      isBinary: exportPreview.isBinary,
                      isObsFormat: exportPreview.isObsFormat,
                      summaryPrefix: `${exportPreview.filename} を再保存しました`,
                    })
                  }
                  className="min-h-[32px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>再保存</span>
                </button>
                <button
                  type="button"
                  onClick={() => setExportPreview(null)}
                  aria-label="プレビューを閉じる"
                  className="p-1 text-slate-500 hover:text-slate-900"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {exportPreview.isObsFormat && exportPreview.obsCount === 0 && (
              <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-[11px] text-amber-900 font-bold">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  観測生データが 0件 のため、APAの観測レコード(F)は 0件 です（座標マスター Gレコード {job.points.length}点のみ出力）。「現況観測」「電子野帳」「縦横断観測」で観測すると Fレコードも出力されます。
                </span>
              </div>
            )}

            <textarea
              readOnly
              value={exportPreview.previewText}
              rows={7}
              className="w-full p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 leading-relaxed resize-y"
            />
          </div>
        )}

      </div>

      <div className="p-2.5 bg-white border-t border-slate-300 grid grid-cols-2 gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenBrowse}
          className="min-h-[48px] rounded-lg bg-[#E2E5E9] hover:bg-[#D1D5DB] text-slate-900 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 whitespace-nowrap"
        >
          <Table2 className="w-4 h-4" />
          <span>データ閲覧 ({job.points.length}点)</span>
        </button>
        <button
          type="button"
          onClick={onOpenMap}
          className="min-h-[48px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 whitespace-nowrap"
        >
          <MapIcon className="w-4 h-4" />
          <span>現場マップへ</span>
        </button>
      </div>

      {/* Modal: 座標登録 */}
      {modal === 'register' && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleRegisterSubmit}
            className="w-full max-w-sm rounded-t-3xl sm:rounded-xl bg-white shadow-2xl overflow-hidden border border-slate-200 pb-safe"
          >
            <div className="bg-slate-50 border-b border-slate-200 text-slate-900 px-4 py-3 flex items-center justify-between">
              <span className="text-sm font-bold">新規座標登録</span>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  placeholder="点名 (例: P201)"
                  value={ptName}
                  onChange={(e) => setPtName(e.target.value)}
                  className="h-11 px-3 rounded-lg border border-slate-300 font-mono font-bold text-sm"
                />
                <select
                  value={ptType}
                  onChange={(e) => setPtType(e.target.value as PointType)}
                  className="h-11 px-2.5 rounded-lg border border-slate-300 font-bold text-sm"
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
                  placeholder="X (北 m)"
                  value={ptX}
                  onChange={(e) => setPtX(e.target.value)}
                  className="h-11 px-3 rounded-lg border border-slate-300 font-mono tabular-nums text-sm"
                />
                <input
                  type="number"
                  step="0.0001"
                  required
                  placeholder="Y (東 m)"
                  value={ptY}
                  onChange={(e) => setPtY(e.target.value)}
                  className="h-11 px-3 rounded-lg border border-slate-300 font-mono tabular-nums text-sm"
                />
                <input
                  type="number"
                  step="0.001"
                  placeholder="Z (標高 m)"
                  value={ptZ}
                  onChange={(e) => setPtZ(e.target.value)}
                  className="h-11 px-3 rounded-lg border border-slate-300 font-mono tabular-nums text-sm"
                />
                <input
                  type="text"
                  placeholder="コード"
                  value={ptCode}
                  onChange={(e) => setPtCode(e.target.value)}
                  className="h-11 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="min-h-[46px] rounded-lg border border-slate-300 font-bold text-sm"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="min-h-[46px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-sm"
                >
                  登録
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Modal: データ入出力設定 (統合) */}
      {modal === 'settings' && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-xl bg-white shadow-2xl overflow-hidden border border-slate-200 pb-safe max-h-[90vh] flex flex-col">
            <div className="bg-slate-50 border-b border-slate-200 text-slate-900 px-4 py-3 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-[#CA8A04]" />
                <span className="text-sm font-bold">データ入出力設定</span>
              </div>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <ExchangeSettingsContent
              jobName={job.name}
              importSettings={importSettings}
              onUpdateImportSettings={onUpdateImportSettings}
              exportSettings={exportSettings}
              onUpdateExportSettings={updateExportSettings}
              cadSettings={cadSettings}
              onUpdateCadSettings={updateCadSettings}
              activeTab={settingsTab}
              onChangeTab={setSettingsTab}
              gisLayerCount={gisLayerCount}
              onOpenGisSettings={
                onOpenSettingsGis
                  ? () => {
                      setModal(null);
                      onOpenSettingsGis();
                    }
                  : undefined
              }
              showGisTab={Boolean(onOpenSettingsGis)}
              onClose={() => setModal(null)}
              closeLabel="閉じる"
              onSavedDirChange={(info) => {
                setSavedDirInfo(info);
                onStorageDirChanged?.(info);
              }}
              lastSyncedAt={workspaceLastSyncedAt}
              dirNeedsPermission={workspaceNeedsPermission}
              onOpenStorageSetup={
                onOpenStorageSetup
                  ? () => {
                      setModal(null);
                      onOpenStorageSetup();
                    }
                  : undefined
              }
              onReloadWorkspaceFromDir={onReloadWorkspaceFromDir}
              onSyncWorkspaceNow={onSyncWorkspaceNow}
              onExportFullWorkspace={onExportFullWorkspace}
              onRestoreWorkspaceFile={onRestoreWorkspaceFile}
            />
          </div>
        </div>
      )}

      {showUnificationModal && (
        <ElevationUnificationPanel
          job={job}
          config={localUnificationConfig ?? job.elevationUnification}
          backgroundMap={backgroundMap}
          onChangeBackgroundMap={onChangeBackgroundMap}
          mapOverlay={job.mapOverlay ?? null}
          exportMeta={exportMeta}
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
