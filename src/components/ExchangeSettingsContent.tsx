import React, {useEffect, useMemo, useState} from 'react';
import {NumericInput} from './NumericInput';
import {
  AlertTriangle,
  Database,
  Download,
  FileOutput,
  FolderCog,
  FolderOpen,
  Globe,
  HardDrive,
  HelpCircle,
  Layers,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  CadDwgVersion,
  CadExchangeSettings,
  ExportSettings,
  ImportSettings,
  PointType,
} from '../types/survey';
import {
  DEFAULT_CAD_EXCHANGE_SETTINGS,
  normalizeCadExchangeSettings,
} from '../utils/cadExchange';
import {
  buildFinalFilename,
  clearSavedExportDirectory,
  DEFAULT_EXPORT_SETTINGS,
  getExportCapabilities,
  getSavedExportDirectoryInfo,
  normalizeExportSettings,
  pickExportDirectory,
  sanitizeFilenameSegment,
} from '../utils/exportManager';

export type ExchangeSettingsTab = 'export' | 'import' | 'cad' | 'gis';

interface ExchangeSettingsContentProps {
  jobName?: string;
  importSettings: ImportSettings;
  onUpdateImportSettings: (patch: Partial<ImportSettings>) => void;
  exportSettings?: ExportSettings;
  onUpdateExportSettings: (patch: Partial<ExportSettings>) => void;
  cadSettings?: CadExchangeSettings;
  onUpdateCadSettings: (patch: Partial<CadExchangeSettings>) => void;
  activeTab: ExchangeSettingsTab;
  onChangeTab: (tab: ExchangeSettingsTab) => void;
  gisLayerCount?: number;
  onOpenGisSettings?: () => void;
  showExportTab?: boolean;
  showGisTab?: boolean;
  singlePanelExportOnly?: boolean;
  onClose?: () => void;
  closeLabel?: string;
  onSavedDirChange?: (info: {configured: boolean; name: string}) => void;
  lastSyncedAt?: number;
  dirNeedsPermission?: boolean;
  onOpenStorageSetup?: () => void;
  onReloadWorkspaceFromDir?: () => void;
  onSyncWorkspaceNow?: () => void;
  onExportFullWorkspace?: () => void;
  onRestoreWorkspaceFile?: (file: File) => void;
}

const EXPORT_MODE_OPTIONS: Array<{
  mode: ExportSettings['mode'];
  title: string;
  shortDesc: string;
  detail: string;
}> = [
  {
    mode: 'directory',
    title: '指定フォルダへ直接',
    shortDesc: '設定フォルダへ即保存',
    detail: '指定した共通フォルダ（Googleドライブ / 端末フォルダ / SDカード等）へ毎回直接書き出します。',
  },
  {
    mode: 'ask',
    title: '毎回保存先を指定',
    shortDesc: '別名保存ダイアログ',
    detail: '出力のたびにOSの保存ダイアログを開き、保存先フォルダやファイル名をその都度指定できます。',
  },
  {
    mode: 'download',
    title: '標準ダウンロード',
    shortDesc: '既定フォルダへ保存',
    detail: 'ブラウザのダウンロードフォルダ（Android版は保存ダイアログ）へ即座に書き出します。',
  },
  {
    mode: 'share',
    title: '共有メニュー',
    shortDesc: 'LINE / Drive / メール',
    detail: '端末の共有シートを開き、クラウドストレージや他アプリへ直接送信します。',
  },
];

export const ExchangeSettingsContent: React.FC<ExchangeSettingsContentProps> = ({
  jobName = '現場データ',
  importSettings,
  onUpdateImportSettings,
  exportSettings: rawExportSettings,
  onUpdateExportSettings,
  cadSettings: rawCadSettings,
  onUpdateCadSettings,
  activeTab,
  onChangeTab,
  gisLayerCount = 0,
  onOpenGisSettings,
  showExportTab = true,
  showGisTab = true,
  singlePanelExportOnly = false,
  onClose,
  closeLabel = '閉じる',
  onSavedDirChange,
  lastSyncedAt,
  dirNeedsPermission = false,
  onOpenStorageSetup,
  onReloadWorkspaceFromDir,
  onSyncWorkspaceNow,
  onExportFullWorkspace,
  onRestoreWorkspaceFile,
}) => {
  const restoreInputRef = React.useRef<HTMLInputElement | null>(null);
  const exportSettings = useMemo(
    () => normalizeExportSettings(rawExportSettings ?? DEFAULT_EXPORT_SETTINGS),
    [rawExportSettings]
  );
  const cadSettings = useMemo(
    () => normalizeCadExchangeSettings(rawCadSettings ?? DEFAULT_CAD_EXCHANGE_SETTINGS),
    [rawCadSettings]
  );

  const capabilities = useMemo(() => getExportCapabilities(), []);
  const [dirError, setDirError] = useState<string | null>(null);
  const [savedDirInfo, setSavedDirInfo] = useState<{configured: boolean; name: string}>({
    configured: false,
    name: exportSettings.directoryName || '',
  });

  useEffect(() => {
    let cancelled = false;
    void getSavedExportDirectoryInfo().then((info) => {
      if (cancelled) return;
      setSavedDirInfo(info);
      onSavedDirChange?.(info);
      if (info.configured && info.name && info.name !== exportSettings.directoryName) {
        onUpdateExportSettings({directoryName: info.name});
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePickDirectory = async () => {
    setDirError(null);
    const picked = await pickExportDirectory();
    if (picked.cancelled) return;
    if (!picked.ok) {
      setDirError(picked.error || 'フォルダを選択できませんでした');
      return;
    }
    const dirName = picked.name || '選択フォルダ';
    const nextInfo = {configured: true, name: dirName};
    setSavedDirInfo(nextInfo);
    onSavedDirChange?.(nextInfo);
    onUpdateExportSettings({mode: 'directory', directoryName: dirName});
  };

  const handleClearDirectory = async () => {
    await clearSavedExportDirectory();
    const nextInfo = {configured: false, name: ''};
    setSavedDirInfo(nextInfo);
    onSavedDirChange?.(nextInfo);
    setDirError(null);
    onUpdateExportSettings({
      directoryName: '',
      mode: exportSettings.mode === 'directory' ? 'download' : exportSettings.mode,
    });
  };

  const exampleSub =
    exportSettings.organizeByJobSubfolder && sanitizeFilenameSegment(jobName)
      ? `${sanitizeFilenameSegment(jobName)}/`
      : '';
  const exampleFile = `${exampleSub}${buildFinalFilename(
    `${jobName}.dxf`,
    exportSettings.filenamePrefix
  )}`;

  const effectiveTab: ExchangeSettingsTab = singlePanelExportOnly
    ? 'export'
    : !showExportTab && activeTab === 'export'
    ? 'import'
    : activeTab;

  const visibleTabCount =
    (showExportTab ? 1 : 0) + 2 + (showGisTab && onOpenGisSettings ? 1 : 0);
  const tabCols =
    visibleTabCount === 4
      ? 'grid-cols-4'
      : visibleTabCount === 3
      ? 'grid-cols-3'
      : 'grid-cols-2';

  const hasStorageCallbacks = Boolean(
    onOpenStorageSetup ||
      onSyncWorkspaceNow ||
      onReloadWorkspaceFromDir ||
      onExportFullWorkspace ||
      onRestoreWorkspaceFile
  );

  const selectedExportOption =
    EXPORT_MODE_OPTIONS.find((opt) => opt.mode === exportSettings.mode) ??
    EXPORT_MODE_OPTIONS[0];

  const syncTimeLabel = lastSyncedAt
    ? (() => {
        const d = new Date(lastSyncedAt);
        return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(
          2,
          '0'
        )}:${String(d.getMinutes()).padStart(2, '0')}`;
      })()
    : null;

  return (
    <div className="flex flex-col min-h-0 flex-1">
      {!singlePanelExportOnly && (
        <div
          className={`grid ${tabCols} border-b border-slate-200 bg-slate-50 shrink-0 text-[11px] sm:text-xs font-extrabold`}
        >
          {showExportTab && (
            <button
              type="button"
              onClick={() => onChangeTab('export')}
              className={`py-2.5 border-b-2 transition-colors flex items-center justify-center gap-1 ${
                effectiveTab === 'export'
                  ? 'bg-white border-[#CA8A04] text-slate-950'
                  : 'border-transparent text-slate-500'
              }`}
            >
              <FolderCog className="w-3.5 h-3.5 shrink-0" />
              <span>保存・出力先</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onChangeTab('import')}
            className={`py-2.5 border-b-2 transition-colors flex items-center justify-center gap-1 ${
              effectiveTab === 'import'
                ? 'bg-white border-[#CA8A04] text-slate-950'
                : 'border-transparent text-slate-500'
            }`}
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span>座標取込</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('cad')}
            className={`py-2.5 border-b-2 transition-colors flex items-center justify-center gap-1 ${
              effectiveTab === 'cad'
                ? 'bg-white border-[#CA8A04] text-slate-950'
                : 'border-transparent text-slate-500'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>CAD設定</span>
          </button>
          {showGisTab && onOpenGisSettings && (
            <button
              type="button"
              onClick={() => onChangeTab('gis')}
              className={`py-2.5 border-b-2 transition-colors flex items-center justify-center gap-1 ${
                effectiveTab === 'gis'
                  ? 'bg-white border-[#CA8A04] text-slate-950'
                  : 'border-transparent text-slate-500'
              }`}
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span>GIS{gisLayerCount > 0 ? `(${gisLayerCount})` : ''}</span>
            </button>
          )}
        </div>
      )}

      {effectiveTab === 'export' ? (
        <div className="p-3 sm:p-3.5 space-y-3 text-xs overflow-y-auto bg-[#F8FAFC]">
          {/* 1. 共通保存フォルダ・自動保存 */}
          <section className="rounded-xl bg-[#FEFCE8] border border-amber-300 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-extrabold text-slate-900">
                <Database className="w-4 h-4 text-[#B45309] shrink-0" />
                <span>1. 共通保存フォルダ・自動保存</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                  savedDirInfo.configured
                    ? dirNeedsPermission
                      ? 'bg-amber-200 border-amber-500 text-amber-950'
                      : 'bg-emerald-100 border-emerald-400 text-emerald-900'
                    : 'bg-white border-slate-300 text-slate-600'
                }`}
              >
                {savedDirInfo.configured
                  ? dirNeedsPermission
                    ? '要再許可'
                    : '自動保存 ON'
                  : '未設定'}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-white/90 border border-amber-200">
              <div className="min-w-0">
                <div className="text-[10px] font-bold text-slate-500">現在の保存先フォルダ</div>
                <div className="font-mono font-extrabold text-[11px] text-slate-900 truncate">
                  {savedDirInfo.configured
                    ? savedDirInfo.name
                    : '端末内ストレージ（フォルダ未指定）'}
                </div>
              </div>
              {syncTimeLabel && (
                <div className="text-right shrink-0">
                  <div className="text-[10px] font-bold text-slate-500">最終同期</div>
                  <div className="font-mono text-[10px] font-bold text-slate-700">
                    {syncTimeLabel}
                  </div>
                </div>
              )}
            </div>

            {dirNeedsPermission && (
              <div className="p-2 rounded-lg bg-amber-100 border border-amber-400 flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-amber-950 leading-snug">
                  フォルダへのアクセス再許可が必要です
                </span>
                {onReloadWorkspaceFromDir && (
                  <button
                    type="button"
                    onClick={onReloadWorkspaceFromDir}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] shrink-0"
                  >
                    再許可して同期
                  </button>
                )}
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handlePickDirectory()}
                className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] flex items-center justify-center gap-1.5"
              >
                <FolderOpen className="w-4 h-4 shrink-0" />
                <span>
                  {savedDirInfo.configured ? '保存フォルダを変更' : '保存フォルダを選択'}
                </span>
              </button>
              {savedDirInfo.configured && (
                <button
                  type="button"
                  onClick={() => void handleClearDirectory()}
                  className="min-h-[40px] px-2.5 rounded-lg bg-white hover:bg-red-50 border border-slate-300 text-red-700 font-bold text-[11px] flex items-center gap-1 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>解除</span>
                </button>
              )}
              {onOpenStorageSetup && (
                <button
                  type="button"
                  onClick={onOpenStorageSetup}
                  title="保存先・引継ぎガイドを開く"
                  className="min-h-[40px] px-2.5 rounded-lg bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 font-bold text-[11px] flex items-center gap-1 shrink-0"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>案内</span>
                </button>
              )}
            </div>

            {dirError && (
              <div className="p-2 rounded-lg bg-amber-100 border border-amber-300 text-[11px] font-bold text-amber-950">
                {dirError}
              </div>
            )}

            {hasStorageCallbacks && (
              <div className="pt-2 border-t border-amber-200/90 space-y-1.5">
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept=".json,.s5ws.json,.s5job.json"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f && onRestoreWorkspaceFile) {
                      onRestoreWorkspaceFile(f);
                    }
                  }}
                  className="hidden"
                />
                <div className="text-[10px] font-bold text-slate-600">
                  同期・端末引継ぎ操作（取込データ・全現場・設定をまとめて保存/復元）
                </div>
                {savedDirInfo.configured && (onReloadWorkspaceFromDir || onSyncWorkspaceNow) && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {onReloadWorkspaceFromDir && (
                      <button
                        type="button"
                        onClick={onReloadWorkspaceFromDir}
                        className="min-h-[38px] px-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-bold text-[11px] flex items-center justify-center gap-1"
                      >
                        <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                        <span>フォルダから読込</span>
                      </button>
                    )}
                    {onSyncWorkspaceNow && (
                      <button
                        type="button"
                        onClick={onSyncWorkspaceNow}
                        className="min-h-[38px] px-2 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-400 text-emerald-900 font-bold text-[11px] flex items-center justify-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5 shrink-0" />
                        <span>今すぐフォルダ保存</span>
                      </button>
                    )}
                  </div>
                )}
                {(onExportFullWorkspace || onRestoreWorkspaceFile) && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {onExportFullWorkspace && (
                      <button
                        type="button"
                        onClick={onExportFullWorkspace}
                        className="min-h-[38px] px-2 rounded-lg bg-[#1E293B] hover:bg-[#0F172A] text-white font-bold text-[11px] flex items-center justify-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5 shrink-0" />
                        <span>引継ぎ保存 (.s5ws)</span>
                      </button>
                    )}
                    {onRestoreWorkspaceFile && (
                      <button
                        type="button"
                        onClick={() => restoreInputRef.current?.click()}
                        className="min-h-[38px] px-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-900 font-bold text-[11px] flex items-center justify-center gap-1"
                      >
                        <Upload className="w-3.5 h-3.5 shrink-0" />
                        <span>ファイルから復元</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 2. ファイル出力方法 */}
          <section className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-extrabold text-slate-900">
                <FileOutput className="w-4 h-4 text-[#B45309] shrink-0" />
                <span>2. ファイル出力方法</span>
              </div>
              <span className="text-[10px] font-bold text-slate-500">
                SIMA / CSV / DXF / DWG / 写真
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {EXPORT_MODE_OPTIONS.map((opt) => {
                const selected = exportSettings.mode === opt.mode;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    onClick={() => onUpdateExportSettings({mode: opt.mode})}
                    className={`min-h-[54px] px-2.5 py-2 rounded-lg border-2 text-left transition-colors ${
                      selected
                        ? 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <div className="font-extrabold text-[11px] leading-tight">{opt.title}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5 leading-tight">
                      {opt.shortDesc}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 leading-relaxed">
              {selectedExportOption.detail}
              {exportSettings.mode === 'directory' && !savedDirInfo.configured && (
                <div className="mt-1 font-bold text-amber-800">
                  ※ 上の「1. 共通保存フォルダ」で出力先フォルダを選択してください。
                </div>
              )}
              {exportSettings.mode === 'directory' && !capabilities.supportsDirectoryPicker && (
                <div className="mt-1 font-bold text-amber-700">
                  ※ この環境ではフォルダ選択API非対応のため、保存時は標準ダウンロードになります。
                </div>
              )}
            </div>
          </section>

          {/* 3. 出力ファイル名・フォルダ分け */}
          <section className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
            <div className="flex items-center gap-1.5 font-extrabold text-slate-900">
              <HardDrive className="w-4 h-4 text-[#B45309] shrink-0" />
              <span>3. 出力ファイル名・フォルダ整理</span>
            </div>

            <label className="flex items-center justify-between gap-2 min-h-[36px] font-bold text-slate-800 cursor-pointer">
              <span>現場名サブフォルダを作成して出力</span>
              <input
                type="checkbox"
                checked={exportSettings.organizeByJobSubfolder}
                onChange={(e) =>
                  onUpdateExportSettings({organizeByJobSubfolder: e.target.checked})
                }
                className="w-5 h-5 accent-[#CA8A04]"
              />
            </label>

            <div>
              <label className="block font-bold text-slate-600 mb-1">
                出力ファイル名の先頭文字（任意・日付や工事番号等）
              </label>
              <input
                type="text"
                placeholder="例: 2026_R8_"
                value={exportSettings.filenamePrefix || ''}
                onChange={(e) => onUpdateExportSettings({filenamePrefix: e.target.value})}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-xs bg-white"
              />
            </div>

            <div className="px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px]">
              <span className="font-bold text-slate-500">出力例: </span>
              <span className="font-mono font-bold text-slate-900 break-all">
                {exampleFile}
              </span>
            </div>
          </section>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[46px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-sm"
            >
              {closeLabel}
            </button>
          )}
        </div>
      ) : effectiveTab === 'import' ? (
        <div className="p-3 sm:p-3.5 space-y-3 text-xs overflow-y-auto bg-[#F8FAFC]">
          {/* 1. ファイル形式・座標軸の読込 */}
          <section className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
            <div className="font-extrabold text-slate-900">1. CSV・座標軸の読込設定</div>

            <div>
              <label className="block font-bold text-slate-600 mb-1">座標軸の並び順</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateImportSettings({coordOrder: 'XY'})}
                  className={`min-h-[42px] rounded-lg border font-bold ${
                    importSettings.coordOrder === 'XY'
                      ? 'bg-[#FACC15] text-slate-950 border-[#CA8A04] font-extrabold'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  X (北) → Y (東)
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateImportSettings({coordOrder: 'YX'})}
                  className={`min-h-[42px] rounded-lg border font-bold ${
                    importSettings.coordOrder === 'YX'
                      ? 'bg-[#FACC15] text-slate-950 border-[#CA8A04] font-extrabold'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  Y (東) → X (北)
                </button>
              </div>
            </div>

            <label className="flex items-center justify-between min-h-[38px] pt-1 border-t border-slate-100 font-bold text-slate-800 cursor-pointer">
              <span>CSV 1行目ヘッダを強制スキップ</span>
              <input
                type="checkbox"
                checked={importSettings.skipHeader}
                onChange={(e) => onUpdateImportSettings({skipHeader: e.target.checked})}
                className="w-5 h-5 accent-[#CA8A04]"
              />
            </label>
          </section>

          {/* 2. 取込時の点登録ルール */}
          <section className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
            <div className="font-extrabold text-slate-900">2. 点データの登録ルール</div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-bold text-slate-600 mb-1">取込時の点種別</label>
                <select
                  value={importSettings.defaultPointType}
                  onChange={(e) =>
                    onUpdateImportSettings({defaultPointType: e.target.value as PointType})
                  }
                  className="w-full h-10 px-2.5 rounded-lg border border-slate-300 font-bold bg-white"
                >
                  <option value="control">基準点</option>
                  <option value="stakeout">測設点</option>
                  <option value="measured">観測点</option>
                  <option value="cross_section">横断点</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1">座標縮尺倍率</label>
                <NumericInput
                  allowNegative={false}
                  fallback={1.0}
                  value={importSettings.scaleFactor}
                  onCommit={(next) =>
                    onUpdateImportSettings({
                      scaleFactor: next,
                    })
                  }
                  className="w-full h-10 px-2.5 rounded-lg border border-slate-300 font-mono tabular-nums font-bold bg-white"
                />
              </div>
            </div>

            <div className="pt-1 border-t border-slate-100 space-y-1.5">
              <label className="flex items-center justify-between min-h-[38px] font-bold text-slate-800 cursor-pointer">
                <span>既存点をクリアして入替</span>
                <input
                  type="checkbox"
                  checked={importSettings.replaceExisting}
                  onChange={(e) =>
                    onUpdateImportSettings({replaceExisting: e.target.checked})
                  }
                  className="w-5 h-5 accent-[#CA8A04]"
                />
              </label>
              {importSettings.replaceExisting && (
                <div className="p-2 rounded-lg bg-amber-50 border border-amber-300 text-[11px] font-bold text-amber-900 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>取込時に現在の現場データ内の既存点が削除・置換されます。</span>
                </div>
              )}
            </div>
          </section>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[46px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-sm"
            >
              {closeLabel}
            </button>
          )}
        </div>
      ) : effectiveTab === 'cad' ? (
        <div className="p-3 sm:p-3.5 space-y-3 text-xs overflow-y-auto bg-[#F8FAFC]">
          {/* 1. 基本フォーマット・座標軸 */}
          <section className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
            <div className="font-extrabold text-slate-900">1. 基本フォーマット・座標軸</div>

            <div>
              <label className="block font-bold text-slate-600 mb-1">
                CAD座標軸マッピング（数学XY ↔ 測量XY）
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateCadSettings({axisOrder: 'ENU_CAD'})}
                  className={`min-h-[42px] px-2 rounded-lg border font-bold ${
                    cadSettings.axisOrder === 'ENU_CAD'
                      ? 'bg-[#FACC15] text-slate-950 border-[#CA8A04] font-extrabold'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  標準CAD (X=東Y / Y=北X)
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateCadSettings({axisOrder: 'NE_SURVEY'})}
                  className={`min-h-[42px] px-2 rounded-lg border font-bold ${
                    cadSettings.axisOrder === 'NE_SURVEY'
                      ? 'bg-[#FACC15] text-slate-950 border-[#CA8A04] font-extrabold'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  そのまま (X=北X / Y=東Y)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-bold text-slate-600 mb-1">DXF文字コード</label>
                <select
                  value={cadSettings.dxfEncoding}
                  onChange={(e) =>
                    onUpdateCadSettings({
                      dxfEncoding: e.target.value === 'sjis' ? 'sjis' : 'utf8',
                    })
                  }
                  className="w-full h-10 px-2 rounded-lg border border-slate-300 font-bold bg-white"
                >
                  <option value="utf8">UTF-8 (AutoCAD標準)</option>
                  <option value="sjis">Shift-JIS (Jw_cad互換)</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1">DWG出力バージョン</label>
                <select
                  value={cadSettings.dwgVersion}
                  onChange={(e) =>
                    onUpdateCadSettings({
                      dwgVersion: e.target.value as CadDwgVersion,
                    })
                  }
                  className="w-full h-10 px-2 rounded-lg border border-slate-300 font-bold bg-white"
                >
                  <option value="AC1024">AutoCAD 2010 (推奨)</option>
                  <option value="AC1021">AutoCAD 2007</option>
                  <option value="AC1032">AutoCAD 2018</option>
                </select>
              </div>
            </div>
          </section>

          {/* 2. 書き出し（DXF / DWG出力）設定 */}
          <section className="rounded-xl bg-white border border-slate-200 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="font-extrabold text-slate-900">2. 書き出し（出力）設定</div>
              <span className="text-[10px] font-bold text-slate-500">DXF / DWG共通</span>
            </div>

            <div className="flex items-center justify-between gap-3 py-1 border-b border-slate-100">
              <label className="font-bold text-slate-700">出力文字高さ (m)</label>
              <NumericInput
                min={0.05}
                max={10}
                allowNegative={false}
                fallback={0.35}
                value={cadSettings.textHeightM}
                onCommit={(next) =>
                  onUpdateCadSettings({
                    textHeightM: next,
                  })
                }
                className="w-24 h-9 px-2.5 rounded-lg border border-slate-300 font-mono tabular-nums font-bold text-right bg-white"
              />
            </div>

            <div className="space-y-1">
              <label className="flex items-center justify-between min-h-[34px] font-bold text-slate-800 cursor-pointer">
                <span>点名ラベルを出力</span>
                <input
                  type="checkbox"
                  checked={cadSettings.includeLabels}
                  onChange={(e) => onUpdateCadSettings({includeLabels: e.target.checked})}
                  className="w-4 h-4 accent-[#CA8A04]"
                />
              </label>
              <label className="flex items-center justify-between min-h-[34px] font-bold text-slate-800 cursor-pointer">
                <span>標高Z・コード文字を出力</span>
                <input
                  type="checkbox"
                  checked={cadSettings.includeElevations}
                  onChange={(e) =>
                    onUpdateCadSettings({includeElevations: e.target.checked})
                  }
                  className="w-4 h-4 accent-[#CA8A04]"
                />
              </label>
              <label className="flex items-center justify-between min-h-[34px] font-bold text-slate-800 cursor-pointer">
                <span>結線 (LWPOLYLINE) を出力</span>
                <input
                  type="checkbox"
                  checked={cadSettings.includeLines}
                  onChange={(e) => onUpdateCadSettings({includeLines: e.target.checked})}
                  className="w-4 h-4 accent-[#CA8A04]"
                />
              </label>
              <label className="flex items-center justify-between min-h-[34px] font-bold text-slate-800 cursor-pointer">
                <span>メモ・構造物・縦横断を出力</span>
                <input
                  type="checkbox"
                  checked={cadSettings.includeMemosAndStructures}
                  onChange={(e) =>
                    onUpdateCadSettings({includeMemosAndStructures: e.target.checked})
                  }
                  className="w-4 h-4 accent-[#CA8A04]"
                />
              </label>
            </div>
          </section>

          {/* 3. 読み込み（DXF / DWG取込）設定 */}
          <section className="rounded-xl bg-white border border-slate-200 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="font-extrabold text-slate-900">3. 読み込み（取込）設定</div>
              <span className="text-[10px] font-bold text-slate-500">DWG用（DXFは線のみ取込）</span>
            </div>

            <div className="flex items-center justify-between gap-3 py-1 border-b border-slate-100">
              <label className="font-bold text-slate-700">点名文字の認識半径 (m)</label>
              <NumericInput
                min={0}
                max={20}
                allowNegative={false}
                fallback={1.5}
                value={cadSettings.textSnapRadiusM}
                onCommit={(next) =>
                  onUpdateCadSettings({
                    textSnapRadiusM: next,
                  })
                }
                className="w-24 h-9 px-2.5 rounded-lg border border-slate-300 font-mono tabular-nums font-bold text-right bg-white"
              />
            </div>

            <div className="space-y-1">
              <label className="flex items-center justify-between min-h-[34px] font-bold text-slate-800 cursor-pointer">
                <span>線・ポリラインを結線/頂点として取込</span>
                <input
                  type="checkbox"
                  checked={cadSettings.importLines}
                  onChange={(e) => onUpdateCadSettings({importLines: e.target.checked})}
                  className="w-4 h-4 accent-[#CA8A04]"
                />
              </label>
              <label className="flex items-center justify-between min-h-[34px] font-bold text-slate-800 cursor-pointer">
                <span>円中心を測点として抽出</span>
                <input
                  type="checkbox"
                  checked={cadSettings.importCircleCenters}
                  onChange={(e) =>
                    onUpdateCadSettings({importCircleCenters: e.target.checked})
                  }
                  className="w-4 h-4 accent-[#CA8A04]"
                />
              </label>
              <label className="flex items-center justify-between min-h-[34px] font-bold text-slate-800 cursor-pointer">
                <span>近接TEXT/MTEXTを点名・Z値へ紐付け</span>
                <input
                  type="checkbox"
                  checked={cadSettings.associateNearbyText}
                  onChange={(e) =>
                    onUpdateCadSettings({associateNearbyText: e.target.checked})
                  }
                  className="w-4 h-4 accent-[#CA8A04]"
                />
              </label>
              <label className="flex items-center justify-between min-h-[34px] font-bold text-slate-800 cursor-pointer">
                <span>未紐付けTEXTをCADメモへ取込</span>
                <input
                  type="checkbox"
                  checked={cadSettings.importMemos}
                  onChange={(e) => onUpdateCadSettings({importMemos: e.target.checked})}
                  className="w-4 h-4 accent-[#CA8A04]"
                />
              </label>
            </div>
          </section>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[46px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-sm"
            >
              {closeLabel}
            </button>
          )}
        </div>
      ) : (
        <div className="p-4 space-y-3 text-xs overflow-y-auto">
          <div className="p-3 rounded-xl bg-[#FEFCE8] border border-amber-300 space-y-1.5">
            <div className="flex items-center gap-1.5 font-extrabold text-[#92400E]">
              <Globe className="w-4 h-4 shrink-0" />
              <span>GISデータ取込・レイヤ管理 (GeoJSON / GIS-CSV / PMTiles)</span>
            </div>
            <p className="text-[11px] text-slate-700 leading-relaxed">
              GISデータの読込、CSV座標形式（緯度経度/平面直角XY）の変換設定、レイヤ透過度・表示切替、基準点への一括登録はメインの「設定・接続」画面の「GISデータ」タブで行います。
            </p>
            {gisLayerCount > 0 && (
              <div className="text-[11px] font-bold text-slate-800 pt-0.5">
                現在この現場に <span className="font-mono">{gisLayerCount}</span> 件のGISレイヤが登録されています。
              </div>
            )}
          </div>

          {onOpenGisSettings && (
            <button
              type="button"
              onClick={onOpenGisSettings}
              className="w-full min-h-[46px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-sm flex items-center justify-center gap-1.5"
            >
              <Globe className="w-4 h-4" />
              <span>設定・接続 (GISデータ取込) を開く →</span>
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs"
            >
              {closeLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
