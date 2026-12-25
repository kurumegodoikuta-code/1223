import React, {useState} from 'react';
import {ChevronDown, ChevronUp} from 'lucide-react';
import {OffsetDetail} from '../types/survey';
import {fmtCoord, fmtDist, fmtHeight} from '../utils/rounding';
import {formatDMS, normalizeRad} from '../utils/surveyMath';

export function getOffsetMethodLabel(method: OffsetDetail['method']): string {
  switch (method) {
    case 'two_pt_offset':
      return '2点オフセット';
    case 'three_pt_offset':
      return '3点オフセット';
    case 'split':
      return '距離方向個別';
    case 'pole':
      return 'ポール';
    case 'offset':
    default:
      return 'オフセット';
  }
}

export const OffsetDetailBody: React.FC<{
  detail: OffsetDetail;
  showElevation?: boolean;
}> = ({detail, showElevation = true}) => {
  const originText =
    detail.originMode === 'from_p3'
      ? 'P3から延長'
      : detail.originMode === 'from_p2'
      ? 'P2から延長'
      : detail.originMode === 'from_p1'
      ? 'P1から距離'
      : undefined;
  const heightText =
    detail.heightMode === '3d_line'
      ? '3D直線'
      : detail.heightMode === 'p3_z'
      ? '2D(P3標高)'
      : detail.heightMode === 'p2_z'
      ? '2D(P2標高)'
      : undefined;

  return (
    <div className="mt-1.5 rounded-lg bg-amber-50/75 border border-amber-200 px-2.5 py-2 space-y-1.5 text-[10.5px] font-sans">
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-amber-200/80 pb-1">
        <span className="font-extrabold text-[#92400E]">
          {getOffsetMethodLabel(detail.method)} 元観測データ
        </span>
        <span className="font-mono font-bold text-slate-700 tabular-nums">
          {[originText, heightText].filter(Boolean).join(' · ')}
        </span>
      </div>

      <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-slate-700 tabular-nums">
        {detail.dirLabel && (
          <span>
            方向: <strong className="text-slate-950">{detail.dirLabel}</strong>
          </span>
        )}
        {detail.distM !== undefined && (
          <span>
            距離:{' '}
            <strong className="text-slate-950">
              {detail.distM >= 0 ? '+' : ''}
              {fmtDist(detail.distM)}m
            </strong>
          </span>
        )}
        {detail.sideM !== undefined && Math.abs(detail.sideM) > 1e-6 && (
          <span>
            横:{' '}
            <strong className="text-slate-950">
              {detail.sideM >= 0 ? '+' : ''}
              {fmtDist(detail.sideM)}m
            </strong>
          </span>
        )}
        {detail.vertM !== undefined && (
          <span>
            縦:{' '}
            <strong className="text-slate-950">
              {detail.vertM >= 0 ? '+' : ''}
              {fmtDist(detail.vertM)}m
            </strong>
          </span>
        )}
        {detail.horizM !== undefined && (
          <span>
            横:{' '}
            <strong className="text-slate-950">
              {detail.horizM >= 0 ? '+' : ''}
              {fmtDist(detail.horizM)}m
            </strong>
          </span>
        )}
        {detail.spanHdM !== undefined && (
          <span>
            基準HD: <strong className="text-slate-950">{fmtDist(detail.spanHdM)}m</strong>
          </span>
        )}
        {detail.spanSdM !== undefined && (
          <span>
            基準SD: <strong className="text-slate-950">{fmtDist(detail.spanSdM)}m</strong>
          </span>
        )}
        {detail.slopeDeg !== undefined && Number.isFinite(detail.slopeDeg) && (
          <span>
            勾配: <strong className="text-slate-950">{detail.slopeDeg.toFixed(1)}°</strong>
          </span>
        )}
        {detail.maxResidualMm !== undefined && (
          <span
            className={
              detail.maxResidualMm <= 5
                ? 'text-emerald-700 font-bold'
                : detail.maxResidualMm <= 15
                ? 'text-amber-700 font-bold'
                : 'text-red-700 font-bold'
            }
          >
            最大残差 {detail.maxResidualMm.toFixed(1)}mm
            {detail.rmseResidualMm !== undefined
              ? ` · RMSE ${detail.rmseResidualMm.toFixed(1)}mm`
              : ''}
          </span>
        )}
      </div>

      {detail.sources.length > 0 && (
        <div className="space-y-1">
          {detail.sources.map((src, idx) => (
            <div
              key={`${src.label}_${idx}`}
              className="rounded bg-white border border-amber-200/80 px-2 py-1 font-mono text-[10px] text-slate-800 space-y-0.5 tabular-nums"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-sans font-extrabold text-slate-950">
                  {src.label}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {src.sd !== undefined && (
                    <span className="text-slate-600">SD {fmtDist(src.sd)}m</span>
                  )}
                  {src.residualMm !== undefined && (
                    <span
                      className={
                        src.residualMm <= 5
                          ? 'text-emerald-700 font-bold'
                          : src.residualMm <= 15
                          ? 'text-amber-700 font-bold'
                          : 'text-red-700 font-bold'
                      }
                    >
                      残差 {src.residualMm.toFixed(1)}mm
                    </span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-slate-900 font-semibold">
                <span>X {fmtCoord(src.x)}</span>
                <span>Y {fmtCoord(src.y)}</span>
                {showElevation && <span>Z {fmtHeight(src.z)}</span>}
              </div>
              {(src.haRad !== undefined || src.vaRad !== undefined) && (
                <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-slate-500">
                  {src.haRad !== undefined && (
                    <span>HA {formatDMS(normalizeRad(src.haRad))}</span>
                  )}
                  {src.vaRad !== undefined && (
                    <span>VA {formatDMS(normalizeRad(src.vaRad))}</span>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const OffsetDetailToggle: React.FC<{
  detail?: OffsetDetail;
  showElevation?: boolean;
  defaultOpen?: boolean;
}> = ({detail, showElevation = true, defaultOpen = false}) => {
  const [open, setOpen] = useState(defaultOpen);
  if (!detail) return null;
  const srcCount = detail.sources.length;
  return (
    <div className="mt-1">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="min-h-[28px] px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[10px] font-sans font-extrabold text-[#92400E] inline-flex items-center gap-1 whitespace-nowrap"
      >
        <span>
          {getOffsetMethodLabel(detail.method)}
          {srcCount > 0 ? ` · 元点(${srcCount})` : ' · 詳細'}
        </span>
        {open ? (
          <ChevronUp className="w-3 h-3 shrink-0" />
        ) : (
          <ChevronDown className="w-3 h-3 shrink-0" />
        )}
      </button>
      {open && <OffsetDetailBody detail={detail} showElevation={showElevation} />}
    </div>
  );
};
