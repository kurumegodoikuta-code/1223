import React, {useMemo, useState} from 'react';
import {CheckCircle2, FolderKanban, LocateFixed, Pencil, Plus, Trash2, X} from 'lucide-react';
import {SurveyJob} from '../types/survey';
import {JAPAN_JGD_ZONES} from '../utils/surveyMath';
import {calcCombinedScaleFactor, latLonToPlaneRect} from '../utils/japanGeo';
import {IconFolderAdd, IconStationSetupIllust} from './SokurimoIcons';

interface JobsManagerPanelProps {
  jobs: SurveyJob[];
  activeJobId: string;
  onSelectJob: (jobId: string) => void;
  onCreateJob: (name: string, zone: number, scaleFactor?: number) => void;
  onDeleteJob: (jobId: string) => void;
  onUpdateJobMeta: (
    jobId: string,
    patch: {name?: string; zone?: number; scaleFactor?: number}
  ) => void;
  onOpenStationSetup: () => void;
  onAddSampleJob?: () => void;
}

export const JobsManagerPanel: React.FC<JobsManagerPanelProps> = ({
  jobs,
  activeJobId,
  onSelectJob,
  onCreateJob,
  onDeleteJob,
  onUpdateJobMeta,
  onOpenStationSetup,
  onAddSampleJob,
}) => {
  const [mode, setMode] = useState<'list' | 'create'>('list');
  const [newName, setNewName] = useState('');
  const [newZone, setNewZone] = useState(2);
  const [sfMode, setSfMode] = useState<'manual' | 'auto'>('manual');
  const [newScaleFactor, setNewScaleFactor] = useState('1.0');
  const [autoRefX, setAutoRefX] = useState('0');
  const [autoRefY, setAutoRefY] = useState('0');
  const [autoRefH, setAutoRefH] = useState('0');
  const [gpsStatusMsg, setGpsStatusMsg] = useState<string | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);

  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editZone, setEditZone] = useState(2);
  const [editScaleFactor, setEditScaleFactor] = useState('1.0');
  const [editElevH, setEditElevH] = useState('0');

  const editingJob = editingJobId ? jobs.find((j) => j.id === editingJobId) ?? null : null;

  const autoCalcResult = useMemo(() => {
    const x = parseFloat(autoRefX);
    const y = parseFloat(autoRefY);
    const h = parseFloat(autoRefH);
    return calcCombinedScaleFactor(
      Number.isFinite(x) ? x : 0,
      Number.isFinite(y) ? y : 0,
      newZone,
      Number.isFinite(h) ? h : 0
    );
  }, [autoRefX, autoRefY, autoRefH, newZone]);

  const handleFetchGpsForAuto = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatusMsg('この端末・ブラウザではGPS位置取得を利用できません');
      return;
    }
    setGpsBusy(true);
    setGpsStatusMsg('GPSから現在地を取得しています...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsBusy(false);
        const {latitude, longitude, altitude} = pos.coords;
        const pr = latLonToPlaneRect(latitude, longitude, newZone);
        const hVal = typeof altitude === 'number' && Number.isFinite(altitude) ? altitude : 0;
        setAutoRefX(pr.x.toFixed(1));
        setAutoRefY(pr.y.toFixed(1));
        if (typeof altitude === 'number' && Number.isFinite(altitude)) {
          setAutoRefH(hVal.toFixed(1));
        }
        const res = calcCombinedScaleFactor(pr.x, pr.y, newZone, hVal);
        setGpsStatusMsg(
          `GPS取得完了 (X ${pr.x.toFixed(0)}m, Y ${pr.y.toFixed(0)}m${
            typeof altitude === 'number' ? `, 標高 ${hVal.toFixed(1)}m` : ''
          }) → 現場係数 ${res.combinedFactor.toFixed(6)}`
        );
      },
      (err) => {
        setGpsBusy(false);
        setGpsStatusMsg(`GPS取得失敗: ${err.message || '許可または測位状態を確認してください'}`);
      },
      {enableHighAccuracy: true, timeout: 10000, maximumAge: 30000}
    );
  };

  const openEditModal = (job: SurveyJob) => {
    setEditingJobId(job.id);
    setEditName(job.name);
    setEditZone(job.zone);
    setEditScaleFactor(String(job.scaleFactor ?? 1.0));
    setEditElevH(String(Number.isFinite(job.station?.stationZ) ? job.station.stationZ : 0));
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingJob) return;
    const trimmed = editName.trim();
    const sf = parseFloat(editScaleFactor);
    onUpdateJobMeta(editingJob.id, {
      name: trimmed || editingJob.name,
      zone: editZone,
      scaleFactor: Number.isFinite(sf) && sf > 0 ? sf : 1.0,
    });
    setEditingJobId(null);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const sf = sfMode === 'auto' ? autoCalcResult.combinedFactor : parseFloat(newScaleFactor);
    onCreateJob(
      newName.trim(),
      newZone,
      Number.isFinite(sf) && sf > 0 ? sf : 1.0
    );
    setNewName('');
    setNewScaleFactor('1.0');
    setGpsStatusMsg(null);
  };

  return (
    <div className="h-full flex flex-col bg-[#F8FAFC] text-slate-900">
      <div className="bg-white border-b border-slate-200 px-3 py-2 flex items-center justify-between shrink-0 min-h-[44px]">
        <span className="text-sm font-bold text-slate-900">現場管理</span>
        <button
          type="button"
          onClick={onOpenStationSetup}
          className="min-h-[36px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1.5"
        >
          <IconStationSetupIllust className="w-5 h-5 shrink-0" />
          <span>器械設置</span>
        </button>
      </div>

      {/* Mode Switcher: 現場リスト / 新規現場 */}
      <div className="bg-white border-b border-slate-200 px-3 py-1.5 grid grid-cols-2 gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setMode('list')}
          className={`min-h-[38px] rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 border transition-colors ${
            mode === 'list'
              ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 shadow-2xs'
              : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <FolderKanban className="w-4 h-4 shrink-0" />
          <span>現場リスト ({jobs.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setMode('create')}
          className={`min-h-[38px] rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 border transition-colors ${
            mode === 'create'
              ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 shadow-2xs'
              : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>新規現場</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 text-xs">
        {mode === 'list' ? (
          <>
          <div className="bg-white rounded-lg border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-sm">
            {jobs.map((j) => {
              const isActive = j.id === activeJobId;
              return (
                <div
                  key={j.id}
                  className={`p-3 flex items-center justify-between gap-2 ${
                    isActive ? 'bg-[#FEF9C3]/80' : 'bg-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectJob(j.id)}
                    className="flex-1 text-left min-w-0 min-h-[44px] flex flex-col justify-center"
                  >
                    <div className="flex items-center gap-1.5 font-extrabold text-sm text-slate-900">
                      {isActive && <CheckCircle2 className="w-4 h-4 text-[#B45309] shrink-0" />}
                      <span className="truncate">{j.name}</span>
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                      第{j.zone}系 · 縮尺 {j.scaleFactor} · 座標 {j.points.length}点 · 観測{' '}
                      {j.observations.length}件 · 写真 {j.photos.length}枚
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditModal(j)}
                      aria-label={`${j.name}の設定を変更`}
                      className="min-h-[38px] px-2.5 rounded-lg bg-slate-100 hover:bg-amber-100 border border-slate-300 text-slate-800 text-[11px] font-bold flex items-center gap-1 shrink-0"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>変更</span>
                    </button>
                    {jobs.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteJob(j.id)}
                        aria-label={`${j.name}を削除`}
                        className="min-w-[38px] min-h-[38px] flex items-center justify-center text-slate-400 hover:text-red-600 shrink-0 rounded-lg"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {onAddSampleJob && !jobs.some((j) => j.name.includes('高さ揃えサンプル')) && (
            <button
              type="button"
              onClick={onAddSampleJob}
              className="mt-2.5 w-full min-h-[40px] px-3 rounded-lg bg-[#FEFCE8] hover:bg-[#FEF08A] border border-[#CA8A04] text-[#92400E] text-xs font-extrabold flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>高さ揃えサンプル現場 (T1・T2・T3) を追加</span>
            </button>
          )}
          </>
        ) : (
          <form
            onSubmit={handleCreate}
            className="bg-white rounded-lg border border-slate-200 p-3.5 space-y-3 shadow-sm"
          >
            <div className="font-bold text-slate-800 flex items-center gap-2 text-sm">
              <IconFolderAdd className="w-6 h-6 shrink-0" />
              <span>新規現場を作成</span>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">現場名</label>
              <input
                type="text"
                placeholder="現場名 (例: R8号線 境界確定)"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                autoFocus
                className="w-full h-10 px-3 rounded border border-slate-300 bg-slate-50 text-slate-900 font-semibold text-sm sm:text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                座標系 (1〜19系)
              </label>
              <select
                value={newZone}
                onChange={(e) => setNewZone(Number(e.target.value))}
                className="w-full h-10 px-2.5 rounded border border-slate-300 bg-slate-50 text-slate-900 font-bold text-sm sm:text-xs"
              >
                {JAPAN_JGD_ZONES.map((z) => (
                  <option key={z.zone} value={z.zone}>
                    {z.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Scale Factor Mode Choice: 手動入力 / 自動計算 */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-slate-800">
                  現場の縮尺係数
                </span>
                <span className="text-[10.5px] font-mono font-bold text-[#92400E] tabular-nums">
                  設定値:{' '}
                  {sfMode === 'auto'
                    ? autoCalcResult.combinedFactor.toFixed(6)
                    : newScaleFactor || '1.0'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setSfMode('manual')}
                  className={`min-h-[38px] px-2 rounded-lg border text-xs font-extrabold transition-colors ${
                    sfMode === 'manual'
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 shadow-2xs'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-amber-50'
                  }`}
                >
                  係数を手動入力
                </button>
                <button
                  type="button"
                  onClick={() => setSfMode('auto')}
                  className={`min-h-[38px] px-2 rounded-lg border text-xs font-extrabold transition-colors ${
                    sfMode === 'auto'
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 shadow-2xs'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-amber-50'
                  }`}
                >
                  現場係数を自動計算
                </button>
              </div>

              {sfMode === 'manual' ? (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.000001"
                      value={newScaleFactor}
                      onChange={(e) => setNewScaleFactor(e.target.value)}
                      aria-label="縮尺係数"
                      className="flex-1 h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono tabular-nums font-bold text-sm sm:text-xs text-right"
                    />
                    <button
                      type="button"
                      onClick={() => setNewScaleFactor('1.0')}
                      className="h-10 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-mono font-bold text-[11px] text-slate-700"
                    >
                      1.0
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewScaleFactor('0.9999')}
                      className="h-10 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-mono font-bold text-[11px] text-slate-700"
                    >
                      0.9999
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={gpsBusy}
                      onClick={handleFetchGpsForAuto}
                      className="flex-1 min-h-[36px] px-2.5 rounded-lg bg-[#FEF9C3] hover:bg-[#FEF08A] border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <LocateFixed className="w-3.5 h-3.5 shrink-0" />
                      <span>{gpsBusy ? 'GPS取得中...' : 'GPS現在地から自動計算'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAutoRefX('0');
                        setAutoRefY('0');
                        setGpsStatusMsg(null);
                      }}
                      className="min-h-[36px] px-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold text-[11px]"
                    >
                      系原点 (X=0,Y=0)
                    </button>
                  </div>

                  {gpsStatusMsg && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-[10.5px] font-bold">
                      {gpsStatusMsg}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        代表 X (m)
                      </label>
                      <input
                        type="number"
                        step="1"
                        value={autoRefX}
                        onChange={(e) => setAutoRefX(e.target.value)}
                        className="w-full h-9 px-2 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold text-right"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        代表 Y (m)
                      </label>
                      <input
                        type="number"
                        step="1"
                        value={autoRefY}
                        onChange={(e) => setAutoRefY(e.target.value)}
                        className="w-full h-9 px-2 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold text-right"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                        平均標高 H (m)
                      </label>
                      <input
                        type="number"
                        step="1"
                        value={autoRefH}
                        onChange={(e) => setAutoRefH(e.target.value)}
                        className="w-full h-9 px-2 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold text-right"
                      />
                    </div>
                  </div>

                  <div className="rounded-lg bg-[#FEFCE8] border border-amber-300 px-2.5 py-2 space-y-1 font-mono text-[11px] tabular-nums">
                    <div className="flex items-center justify-between text-slate-600">
                      <span className="font-sans font-bold">投影縮尺係数 (m)</span>
                      <span>{autoCalcResult.projectionFactor.toFixed(6)}</span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600">
                      <span className="font-sans font-bold">標高補正係数 (k)</span>
                      <span>{autoCalcResult.elevationFactor.toFixed(6)}</span>
                    </div>
                    <div className="flex items-center justify-between pt-1 border-t border-amber-200 text-slate-950 font-extrabold text-xs">
                      <span className="font-sans">自動計算された縮尺係数</span>
                      <span className="text-[#92400E] text-sm">
                        {autoCalcResult.combinedFactor.toFixed(6)}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={!newName.trim()}
              className="w-full min-h-[44px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-50 border border-[#CA8A04] text-slate-950 font-extrabold text-sm flex items-center justify-center gap-1"
            >
              <Plus className="w-4 h-4" />
              <span>新規作成して開く</span>
            </button>
          </form>
        )}
      </div>

      {/* Job Metadata Edit Modal */}
      {editingJob && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setEditingJobId(null)}
        >
          <form
            onSubmit={handleSaveEdit}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white border border-slate-200 text-slate-900 overflow-hidden pb-safe shadow-2xl"
          >
            <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="font-bold text-sm text-slate-900">現場情報の変更</span>
              <button
                type="button"
                onClick={() => setEditingJobId(null)}
                aria-label="閉じる"
                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">現場名</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-10 px-3 rounded border border-slate-300 bg-slate-50 text-slate-900 font-bold text-sm sm:text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  座標系 (1〜19系)
                </label>
                <select
                  value={editZone}
                  onChange={(e) => setEditZone(Number(e.target.value))}
                  className="w-full h-10 px-2.5 rounded border border-slate-300 bg-slate-50 text-slate-900 font-bold text-sm sm:text-xs"
                >
                  {JAPAN_JGD_ZONES.map((z) => (
                    <option key={z.zone} value={z.zone}>
                      {z.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-bold text-slate-600">縮尺係数</label>
                  <button
                    type="button"
                    onClick={() => {
                      const refPt = editingJob.points[0];
                      const rx = editingJob.station.isOriented
                        ? editingJob.station.stationX
                        : refPt?.x ?? 0;
                      const ry = editingJob.station.isOriented
                        ? editingJob.station.stationY
                        : refPt?.y ?? 0;
                      const h = parseFloat(editElevH);
                      const autoSf = calcCombinedScaleFactor(
                        rx,
                        ry,
                        editZone,
                        Number.isFinite(h) ? h : 0
                      ).combinedFactor;
                      setEditScaleFactor(String(autoSf));
                    }}
                    className="text-[11px] font-bold text-[#B45309] hover:underline"
                  >
                    位置・標高から自動算出
                  </button>
                </div>
                <div className="grid grid-cols-[1fr_92px] gap-1.5">
                  <input
                    type="number"
                    step="0.000001"
                    value={editScaleFactor}
                    onChange={(e) => setEditScaleFactor(e.target.value)}
                    className="w-full h-10 px-2.5 rounded border border-slate-300 bg-slate-50 text-slate-900 font-mono tabular-nums font-bold text-sm sm:text-xs"
                  />
                  <div className="flex items-center gap-1 px-2 rounded border border-slate-300 bg-slate-50 h-10">
                    <span className="text-[10px] font-bold text-slate-500 shrink-0">H</span>
                    <input
                      type="number"
                      step="1"
                      value={editElevH}
                      onChange={(e) => setEditElevH(e.target.value)}
                      aria-label="標高 H (m)"
                      className="w-full min-w-0 bg-transparent font-mono font-bold text-xs text-right focus:outline-none"
                    />
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingJobId(null)}
                  className="min-h-[44px] rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={!editName.trim()}
                  className="min-h-[44px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-50 border border-[#CA8A04] text-slate-950 font-extrabold"
                >
                  保存
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

