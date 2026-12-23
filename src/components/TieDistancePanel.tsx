import React, {useMemo, useState} from 'react';
import {AlertTriangle, CheckCircle2, Crosshair, RotateCcw, X} from 'lucide-react';
import {
  PrismPreset,
  S5Telemetry,
  SoundSettings,
  StationSetup,
  TieDistanceRecord,
} from '../types/survey';
import {
  calcAzimuthAndDist,
  calcPointFromPolar,
  formatDMS,
} from '../utils/surveyMath';
import {triggerOriginTieFeedback} from '../utils/soundEngine';
import {fmtCoord, fmtDist} from '../utils/rounding';
import {IconStationSetupIllust, IconTieTool} from './SokurimoIcons';

interface TieDistancePanelProps {
  station: StationSetup;
  telemetry: S5Telemetry;
  scaleFactor: number;
  selectedPrism: PrismPreset;
  ht: number;
  htUnset?: boolean;
  tieHistory: TieDistanceRecord[];
  soundSettings: SoundSettings;
  curvatureRefraction?: boolean;
  onMeasureSingle: () => Promise<S5Telemetry>;
  onCancelMeasure?: () => void;
  onSaveTieRecord: (rec: TieDistanceRecord) => void;
  onOpenStationSetup?: () => void;
}

interface CapturedPolarPt {
  name: string;
  x: number;
  y: number;
  z: number;
}

export const TieDistancePanel: React.FC<TieDistancePanelProps> = ({
  station,
  telemetry,
  scaleFactor,
  selectedPrism,
  ht,
  htUnset = false,
  tieHistory,
  soundSettings,
  curvatureRefraction = true,
  onMeasureSingle,
  onCancelMeasure,
  onSaveTieRecord,
  onOpenStationSetup,
}) => {
  const isStationReady = Boolean(station.isOriented && station.setupConfirmed !== false);
  const [mode, setMode] = useState<'two_pt' | 'from_station'>('two_pt');
  const [pt1, setPt1] = useState<CapturedPolarPt | null>(null);
  const [pt2, setPt2] = useState<CapturedPolarPt | null>(null);
  const [obsError, setObsError] = useState<string | null>(null);

  const capturePoint = async (slot: 1 | 2) => {
    setObsError(null);
    const meas = await onMeasureSingle();
    if (meas.lastMeasureError) {
      setObsError(
        meas.lastMeasureError.includes('中止')
          ? meas.lastMeasureError
          : `測距エラー: ${meas.lastMeasureError}`
      );
      return;
    }
    const useStationFrame = mode === 'from_station' || isStationReady;
    const coord = calcPointFromPolar({
      stationX: useStationFrame ? station.stationX : 0,
      stationY: useStationFrame ? station.stationY : 0,
      stationZ: useStationFrame ? station.stationZ : 0,
      hi: useStationFrame && !station.hiUnset ? station.hi : 0,
      ht: htUnset ? 0 : ht,
      haRad: meas.haRad,
      vaRad: meas.vaRad,
      sd: meas.sd,
      zeroOffsetRad: useStationFrame ? station.backsightZeroOffsetRad : 0,
      scaleFactor,
      prismConstMm: selectedPrism.constantMm,
      ppm: meas.ppm,
      face: meas.face,
      curvatureRefraction,
    });

    if (mode === 'from_station') {
      const targetPt: CapturedPolarPt = {
        name: '測点(P1)',
        x: coord.x,
        y: coord.y,
        z: coord.z,
      };
      setPt1({
        name: station.stationName,
        x: station.stationX,
        y: station.stationY,
        z: station.stationZ,
      });
      setPt2(targetPt);
      const res = calcAzimuthAndDist(
        station.stationX,
        station.stationY,
        station.stationZ,
        targetPt.x,
        targetPt.y,
        targetPt.z
      );
      const slopePct = res.hd > 0 ? (res.vd / res.hd) * 100 : 0;
      onSaveTieRecord({
        id: `tie_${Date.now()}`,
        fromName: station.stationName,
        toName: targetPt.name,
        hd: res.hd,
        sd: res.sd,
        dz: res.vd,
        azimuthRad: res.azimuthRad,
        slopePct,
        createdAt: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
      });
      triggerOriginTieFeedback(soundSettings, `水平距離 ${fmtDist(res.hd)} メートル`);
      return;
    }

    const captured: CapturedPolarPt = {
      name: slot === 1 ? '始点(P1)' : '終点(P2)',
      x: coord.x,
      y: coord.y,
      z: coord.z,
    };

    if (slot === 1) {
      setPt1(captured);
      setPt2(null);
      triggerOriginTieFeedback(soundSettings, '対辺始点を測定しました');
    } else {
      setPt2(captured);
      if (pt1) {
        const res = calcAzimuthAndDist(pt1.x, pt1.y, pt1.z, captured.x, captured.y, captured.z);
        const slopePct = res.hd > 0 ? (res.vd / res.hd) * 100 : 0;
        const record: TieDistanceRecord = {
          id: `tie_${Date.now()}`,
          fromName: pt1.name,
          toName: captured.name,
          hd: res.hd,
          sd: res.sd,
          dz: res.vd,
          azimuthRad: res.azimuthRad,
          slopePct,
          createdAt: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
        };
        onSaveTieRecord(record);
        triggerOriginTieFeedback(soundSettings, `水平距離 ${fmtDist(res.hd)} メートル`);
      }
    }
  };

  const result = useMemo(() => {
    if (!pt1 || !pt2) return null;
    const res = calcAzimuthAndDist(pt1.x, pt1.y, pt1.z, pt2.x, pt2.y, pt2.z);
    const slopePct = res.hd > 0 ? (res.vd / res.hd) * 100 : 0;
    return {...res, slopePct};
  }, [pt1, pt2]);

  return (
    <div className="h-full flex flex-col justify-between bg-[#F8FAFC] text-slate-900">
      {/* Mode Switcher & Reset */}
      <div className="bg-white border-b border-slate-200 px-2 py-1.5 flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200 min-w-0">
          <button
            type="button"
            onClick={() => {
              setMode('two_pt');
              setPt1(null);
              setPt2(null);
            }}
            className={`min-h-[32px] px-2 sm:px-2.5 rounded-md text-[11px] sm:text-xs font-extrabold flex items-center gap-1 whitespace-nowrap ${
              mode === 'two_pt' ? 'bg-[#FACC15] border border-[#CA8A04] text-slate-950 shadow-sm' : 'text-slate-600'
            }`}
          >
            <IconTieTool className="w-3.5 h-3.5 shrink-0" />
            <span>2点間 (対辺)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('from_station');
              setPt1(null);
              setPt2(null);
            }}
            className={`min-h-[32px] px-2 sm:px-2.5 rounded-md text-[11px] sm:text-xs font-extrabold flex items-center gap-1 whitespace-nowrap ${
              mode === 'from_station' ? 'bg-[#FACC15] border border-[#CA8A04] text-slate-950 shadow-sm' : 'text-slate-600'
            }`}
          >
            <IconStationSetupIllust className="w-3.5 h-3.5 shrink-0" />
            <span>器械点から</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setPt1(null);
            setPt2(null);
          }}
          className="min-h-[32px] px-2 sm:px-2.5 rounded-lg bg-slate-100 border border-slate-300 text-slate-700 text-[11px] sm:text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
          <span>リセット</span>
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {!isStationReady && mode === 'from_station' && (
          <div className="rounded-xl bg-amber-100 border-2 border-amber-400 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] sm:text-xs text-amber-950">
            <div className="flex items-center gap-1.5 font-extrabold min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="truncate">器械点未設定（観測前に器械設置してください）</span>
            </div>
            {onOpenStationSetup && (
              <button
                type="button"
                onClick={onOpenStationSetup}
                className="min-h-[28px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold shrink-0 whitespace-nowrap"
              >
                器械設置へ
              </button>
            )}
          </div>
        )}
        {!isStationReady && mode === 'two_pt' && (
          <div className="rounded-xl bg-sky-50 border border-sky-300 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-sky-950">
            <span className="font-bold truncate">
              器械点未設置でも2点間の水平・斜距離を測定できます（方向角は相対値）
            </span>
          </div>
        )}
        {obsError && (
          <div className="rounded-lg bg-red-50 border border-red-300 px-3 py-2 text-xs font-bold text-red-800">
            {obsError}
          </div>
        )}
        {/* Status Point Cards */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-1 shadow-sm">
            <div className="flex items-center justify-between text-xs font-bold text-slate-800">
              <span>{mode === 'from_station' ? '器械点' : '始点 (P1)'}</span>
              {(pt1 || mode === 'from_station') && (
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              )}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
              {mode === 'from_station'
                ? `${station.stationName} (${fmtCoord(station.stationX)}, ${fmtCoord(station.stationY)})`
                : pt1
                ? isStationReady
                  ? `X ${fmtCoord(pt1.x)} / Y ${fmtCoord(pt1.y)}`
                  : '観測済（相対座標）'
                : '未測定'}
            </div>
          </div>

          <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-1 shadow-sm">
            <div className="flex items-center justify-between text-xs font-bold text-slate-800">
              <span>{mode === 'from_station' ? '目標測点' : '終点 (P2)'}</span>
              {pt2 && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
              {pt2
                ? mode === 'from_station' || isStationReady
                  ? `X ${fmtCoord(pt2.x)} / Y ${fmtCoord(pt2.y)}`
                  : '観測済（相対座標）'
                : '未測定'}
            </div>
          </div>
        </div>

        {/* White Diagram Preview + Result Strip */}
        <div className="rounded-xl overflow-hidden border border-slate-200 bg-white text-slate-900 shadow-sm">
          <div className="h-[145px]">
            <svg viewBox="0 0 320 140" className="w-full h-full">
              <defs>
                <filter id="tieEdgeSh" x="-15%" y="-20%" width="130%" height="150%">
                  <feDropShadow dx="0" dy="1.2" stdDeviation="1.4" floodColor="#0F172A" floodOpacity="0.16" />
                </filter>
              </defs>
              <rect x="0" y="0" width="320" height="140" fill="#FFFFFF" />
              <line x1="65" y1="95" x2="255" y2="50" stroke="#CA8A04" strokeWidth="3" />
              <line x1="65" y1="95" x2="255" y2="95" stroke="#94A3B8" strokeWidth="1.5" strokeDasharray="4 4" />
              <line x1="255" y1="50" x2="255" y2="95" stroke="#EA580C" strokeWidth="1.5" strokeDasharray="4 4" />
              <circle cx="65" cy="95" r="7" fill="#CA8A04" />
              <text
                x="65"
                y="120"
                textAnchor="middle"
                fontSize="14"
                fontWeight="700"
                fontFamily='"JetBrains Mono", "Plus Jakarta Sans", "Noto Sans JP", sans-serif'
                fill="#0F172A"
              >
                {pt1 ? pt1.name : mode === 'from_station' ? station.stationName : 'P1'}
              </text>
              <circle cx="255" cy="50" r="7" fill="#EA580C" />
              <text
                x="255"
                y="32"
                textAnchor="middle"
                fontSize="14"
                fontWeight="700"
                fontFamily='"JetBrains Mono", "Plus Jakarta Sans", "Noto Sans JP", sans-serif'
                fill="#0F172A"
              >
                {pt2 ? pt2.name : 'P2'}
              </text>
              {result && (
                <g transform="translate(160, 114)" filter="url(#tieEdgeSh)">
                  <rect x="-72" y="-14" width="144" height="28" rx="6.5" fill="rgba(255,255,255,0.98)" stroke="rgba(15,23,42,0.16)" strokeWidth="1.1" />
                  <rect x="-69" y="-10" width="3.8" height="20" rx="1.9" fill="#CA8A04" />
                  <text
                    x="3"
                    y="5"
                    textAnchor="middle"
                    fontSize="15"
                    fontWeight="700"
                    fontFamily='"JetBrains Mono", "Plus Jakarta Sans", sans-serif'
                    fill="#0F172A"
                  >
                    HD {fmtDist(result.hd)}m
                  </text>
                </g>
              )}
            </svg>
          </div>
          <div className="bg-slate-50 text-slate-900 px-3 py-2 grid grid-cols-2 gap-2 text-center font-mono text-xs tabular-nums border-t border-slate-200">
            <div>
              <div className="font-sans text-[10px] text-slate-500">水平距離</div>
              <div className="font-extrabold text-sm text-[#B45309]">
                {result ? `${fmtDist(result.hd)}m` : '--'}
              </div>
            </div>
            <div>
              <div className="font-sans text-[10px] text-slate-500">斜距離</div>
              <div className="font-extrabold text-sm text-slate-900">
                {result ? `${fmtDist(result.sd)}m` : '--'}
              </div>
            </div>
          </div>
          {result && (
            <div className="bg-slate-100 text-slate-600 px-3 py-1 text-[11px] font-mono flex justify-between border-t border-slate-200">
              <span>
                {mode === 'two_pt' && !isStationReady ? '相対方向角' : '方向角'}:{' '}
                {formatDMS(result.azimuthRad)}
              </span>
              {mode === 'two_pt' && (
                <span>高低差: {result.vd >= 0 ? '+' : ''}{fmtDist(result.vd)}m</span>
              )}
            </div>
          )}
        </div>

        {/* History */}
        {tieHistory.length > 0 && (
          <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-1.5 shadow-sm">
            <div className="text-xs font-bold text-slate-700">辺長観測履歴</div>
            <div className="divide-y divide-slate-200 text-[11px] sm:text-xs font-mono">
              {tieHistory.slice(0, 8).map((r) => (
                <div key={r.id} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 truncate min-w-0">
                    {r.fromName}→{r.toName} · HD {fmtDist(r.hd)}m
                  </span>
                  <span className="text-slate-500 whitespace-nowrap shrink-0">{r.createdAt}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Action Bar */}
      <div className="bg-white border-t border-slate-200 px-2 py-1.5 flex gap-2 shrink-0">
        {telemetry.isMeasuring ? (
          <button
            type="button"
            onClick={() => onCancelMeasure?.()}
            className="w-full min-h-[46px] rounded-xl bg-red-600 hover:bg-red-700 border border-red-800 text-white text-sm font-extrabold flex items-center justify-center gap-1.5 whitespace-nowrap shadow-sm"
          >
            <X className="w-4 h-4 shrink-0" />
            <span>観測を中止</span>
          </button>
        ) : mode === 'from_station' ? (
          <button
            type="button"
            onClick={() => capturePoint(1)}
            className="w-full min-h-[46px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-sm font-extrabold flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Crosshair className="w-4 h-4 shrink-0" />
            <span>目標点を観測して算出</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => capturePoint(1)}
              className="flex-1 min-h-[46px] px-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Crosshair className="w-4 h-4 shrink-0" />
              <span>始点(P1) 観測</span>
            </button>
            <button
              type="button"
              disabled={!pt1}
              onClick={() => capturePoint(2)}
              className="flex-1 min-h-[46px] px-2 rounded-xl bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-45 text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Crosshair className="w-4 h-4 shrink-0" />
              <span>終点(P2) 観測</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
};
