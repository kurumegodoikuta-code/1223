import React, {useMemo, useState} from 'react';
import {ChevronDown, ChevronUp, Eye, EyeOff, FolderArchive, Trash2} from 'lucide-react';
import {ImportBatch, SurveyJob} from '../types/survey';
import {ConfirmDialog} from './ConfirmDialog';

interface ImportBatchesCardProps {
  job: SurveyJob;
  onDeleteImportBatch: (batchId: string) => void;
  hiddenBatchIds?: string[];
  onToggleBatchVisibility?: (batchId: string) => void;
  defaultCollapsed?: boolean;
  onDeletedNotice?: (batch: ImportBatch, counts: BatchCounts) => void;
}

export interface BatchCounts {
  points: number;
  lines: number;
  observations: number;
  memos: number;
  total: number;
}

function formatBatchTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes()
  ).padStart(2, '0')}`;
}

function formatBadgeClass(format: string): string {
  switch (format.toUpperCase()) {
    case 'DXF':
      return 'bg-indigo-50 border-indigo-200 text-indigo-800';
    case 'DWG':
      return 'bg-violet-50 border-violet-200 text-violet-800';
    case 'SIMA':
      return 'bg-amber-50 border-amber-300 text-amber-900';
    case 'APA':
      return 'bg-emerald-50 border-emerald-200 text-emerald-800';
    case 'CSV':
      return 'bg-sky-50 border-sky-200 text-sky-800';
    default:
      return 'bg-slate-100 border-slate-200 text-slate-700';
  }
}

function summarizeCounts(c: BatchCounts): string {
  const parts: string[] = [];
  if (c.points > 0) parts.push(`点 ${c.points}`);
  if (c.lines > 0) parts.push(`線 ${c.lines}`);
  if (c.observations > 0) parts.push(`観測 ${c.observations}`);
  if (c.memos > 0) parts.push(`メモ ${c.memos}`);
  return parts.length > 0 ? parts.join(' / ') : '残 0件';
}

export const ImportBatchesCard: React.FC<ImportBatchesCardProps> = ({
  job,
  onDeleteImportBatch,
  hiddenBatchIds = [],
  onToggleBatchVisibility,
  defaultCollapsed = false,
  onDeletedNotice,
}) => {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [pendingDelete, setPendingDelete] = useState<{
    batch: ImportBatch;
    counts: BatchCounts;
  } | null>(null);

  const batches = job.importBatches ?? [];

  const liveCountsByBatchId = useMemo(() => {
    const map = new Map<string, BatchCounts>();
    const ensure = (id: string): BatchCounts => {
      let entry = map.get(id);
      if (!entry) {
        entry = {points: 0, lines: 0, observations: 0, memos: 0, total: 0};
        map.set(id, entry);
      }
      return entry;
    };
    for (const p of job.points) {
      if (p.importBatchId) {
        const e = ensure(p.importBatchId);
        e.points += 1;
        e.total += 1;
      }
    }
    for (const ln of job.lines) {
      if (ln.importBatchId) {
        const e = ensure(ln.importBatchId);
        e.lines += 1;
        e.total += 1;
      }
    }
    for (const obs of job.observations) {
      if (obs.importBatchId) {
        const e = ensure(obs.importBatchId);
        e.observations += 1;
        e.total += 1;
      }
    }
    for (const memo of job.memos ?? []) {
      if (memo.importBatchId) {
        const e = ensure(memo.importBatchId);
        e.memos += 1;
        e.total += 1;
      }
    }
    return map;
  }, [job.points, job.lines, job.observations, job.memos]);

  if (batches.length === 0) return null;

  return (
    <>
      <div className="rounded-xl bg-white border border-slate-200 overflow-hidden shadow-2xs">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left bg-slate-50/80 hover:bg-slate-100/80 transition-colors"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <FolderArchive className="w-3.5 h-3.5 text-[#CA8A04] shrink-0" />
            <span className="text-xs font-extrabold text-slate-900 truncate">
              取込履歴・まとめて削除 ({batches.length}件)
            </span>
          </div>
          {collapsed ? (
            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
          ) : (
            <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
          )}
        </button>

        {!collapsed && (
          <div className="divide-y divide-slate-100">
            {batches.map((batch) => {
              const counts = liveCountsByBatchId.get(batch.id) ?? {
                points: 0,
                lines: 0,
                observations: 0,
                memos: 0,
                total: 0,
              };
              const timeStr = formatBatchTime(batch.importedAt);
              const isHidden = hiddenBatchIds.includes(batch.id);
              return (
                <div
                  key={batch.id}
                  className={`px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                    isHidden ? 'opacity-65 bg-slate-50/70' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-extrabold shrink-0 ${formatBadgeClass(
                          batch.format
                        )}`}
                      >
                        {batch.format}
                      </span>
                      <span className="font-bold text-slate-900 truncate">
                        {batch.fileName}
                      </span>
                      {isHidden && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-[#92400E] text-[9.5px] font-extrabold shrink-0">
                          非表示
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] font-mono tabular-nums text-slate-500">
                      {timeStr && <span>{timeStr}</span>}
                      <span className={counts.total === 0 ? 'text-slate-400' : 'text-slate-700 font-bold'}>
                        {summarizeCounts(counts)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {onToggleBatchVisibility && counts.total > 0 && (
                      <button
                        type="button"
                        onClick={() => onToggleBatchVisibility(batch.id)}
                        title={isHidden ? '図面を表示する' : '図面を非表示にする'}
                        className={`min-h-[34px] px-2 rounded-lg border text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap ${
                          isHidden
                            ? 'bg-amber-100 hover:bg-amber-200 border-[#CA8A04] text-[#92400E]'
                            : 'bg-slate-50 hover:bg-slate-100 border-slate-300 text-slate-700'
                        }`}
                      >
                        {isHidden ? (
                          <EyeOff className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Eye className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{isHidden ? '表示' : '非表示'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPendingDelete({batch, counts})}
                      className="min-h-[34px] px-2.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{counts.total === 0 ? '履歴削除' : '削除'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={
          pendingDelete
            ? pendingDelete.counts.total === 0
              ? `「${pendingDelete.batch.fileName}」の履歴を削除しますか？`
              : `「${pendingDelete.batch.fileName}」の取込データを削除しますか？`
            : ''
        }
        description={
          pendingDelete
            ? pendingDelete.counts.total === 0
              ? 'この取込データに残っている要素はありません。履歴のみ削除します。'
              : `この取込で追加されたデータ（${summarizeCounts(
                  pendingDelete.counts
                )}）をまとめて削除します。他の取込データや手入力・観測データには影響しません。`
            : undefined
        }
        confirmLabel="まとめて削除"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDelete(null);
          onDeleteImportBatch(target.batch.id);
          onDeletedNotice?.(target.batch, target.counts);
        }}
      />
    </>
  );
};
