import React, {useEffect, useState} from 'react';
import {
  CheckCircle2,
  FolderOpen,
  FileArchive,
  Image as ImageIcon,
  Share2,
  X,
} from 'lucide-react';
import {JobPhoto} from '../types/survey';
import {TrimbleS5Driver} from '../services/trimbleS5Driver';
import {
  getExportCapabilities,
  getSavedExportDirectoryInfo,
  pickExportDirectory,
} from '../utils/exportManager';
import {BatchPhotoExportMethod, exportPhotosBatch} from '../utils/photoExport';

interface BatchPhotoExportModalProps {
  isOpen: boolean;
  photos: JobPhoto[];
  jobName: string;
  onClose: () => void;
  onCompleted?: (message: string) => void;
}

export const BatchPhotoExportModal: React.FC<BatchPhotoExportModalProps> = ({
  isOpen,
  photos,
  jobName,
  onClose,
  onCompleted,
}) => {
  const [busyMethod, setBusyMethod] = useState<BatchPhotoExportMethod | null>(null);
  const [progress, setProgress] = useState<{done: number; total: number} | null>(null);
  const [resultMsg, setResultMsg] = useState<{ok: boolean; text: string} | null>(null);
  const [dirName, setDirName] = useState<string>('');

  const isAndroidNative = TrimbleS5Driver.isAndroidNative();
  const caps = getExportCapabilities();

  useEffect(() => {
    if (!isOpen) {
      setBusyMethod(null);
      setProgress(null);
      setResultMsg(null);
      return;
    }
    void getSavedExportDirectoryInfo().then((info) => {
      setDirName(info.configured ? info.name : '');
    });
  }, [isOpen]);

  if (!isOpen) return null;

  const runExport = async (method: BatchPhotoExportMethod) => {
    if (busyMethod) return;
    setBusyMethod(method);
    setResultMsg(null);
    setProgress({done: 0, total: photos.length});
    try {
      const res = await exportPhotosBatch({
        photos,
        jobName,
        method,
        onProgress: (done, total) => setProgress({done, total}),
      });
      if (res.cancelled) {
        setResultMsg(null);
        return;
      }
      setResultMsg({ok: res.ok, text: res.message});
      if (res.ok) {
        onCompleted?.(res.message);
        const info = await getSavedExportDirectoryInfo();
        setDirName(info.configured ? info.name : '');
      }
    } finally {
      setBusyMethod(null);
      setProgress(null);
    }
  };

  const handleChangeDir = async () => {
    const picked = await pickExportDirectory();
    if (picked.ok && picked.name) {
      setDirName(picked.name);
      setResultMsg({ok: true, text: `保存先フォルダを「${picked.name}」に変更しました`});
    } else if (picked.error) {
      setResultMsg({ok: false, text: picked.error});
    }
  };

  return (
    <div
      onClick={() => {
        if (!busyMethod) onClose();
      }}
      className="fixed inset-0 z-[75] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-t-3xl sm:rounded-2xl bg-white text-slate-900 shadow-2xl overflow-hidden border border-slate-200 pb-safe"
      >
        <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-2">
          <div>
            <div className="text-sm font-extrabold text-slate-950">
              写真をまとめて外部保存 ({photos.length}枚)
            </div>
            <div className="text-[11px] text-slate-500 truncate max-w-[260px]">
              現場: {jobName}
            </div>
          </div>
          <button
            type="button"
            disabled={!!busyMethod}
            onClick={onClose}
            aria-label="閉じる"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-3.5 space-y-2.5 text-xs">
          {isAndroidNative && (
            <button
              type="button"
              disabled={!!busyMethod}
              onClick={() => void runExport('pictures')}
              className="w-full min-h-[54px] px-3.5 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-left flex items-center gap-3 disabled:opacity-50"
            >
              <ImageIcon className="w-5 h-5 shrink-0" />
              <div className="min-w-0">
                <div className="font-extrabold">端末アルバム (Pictures) に保存</div>
                <div className="text-[10.5px] font-medium text-slate-800 truncate">
                  Pictures/S5FieldSurvey/{jobName} にJPG保存
                </div>
              </div>
            </button>
          )}

          {caps.supportsDirectoryPicker && (
            <div className="space-y-1">
              <div className="flex items-stretch gap-1.5">
                <button
                  type="button"
                  disabled={!!busyMethod}
                  onClick={() => void runExport('directory')}
                  className="flex-1 min-h-[54px] px-3.5 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-slate-950 text-left flex items-center gap-3 disabled:opacity-50"
                >
                  <FolderOpen className="w-5 h-5 text-[#B45309] shrink-0" />
                  <div className="min-w-0">
                    <div className="font-extrabold">指定フォルダへJPGまとめて保存</div>
                    <div className="text-[10.5px] text-slate-600 truncate">
                      {dirName ? `保存先: ${dirName}` : '保存先フォルダを選択して保存'}
                    </div>
                  </div>
                </button>
                {dirName && (
                  <button
                    type="button"
                    disabled={!!busyMethod}
                    onClick={() => void handleChangeDir()}
                    className="px-2.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-slate-700 shrink-0"
                  >
                    変更
                  </button>
                )}
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={!!busyMethod}
            onClick={() => void runExport('zip')}
            className="w-full min-h-[54px] px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-950 text-left flex items-center gap-3 disabled:opacity-50"
          >
            <FileArchive className="w-5 h-5 text-slate-700 shrink-0" />
            <div className="min-w-0">
              <div className="font-extrabold">ZIPファイルでまとめて保存 (.zip)</div>
              <div className="text-[10.5px] text-slate-600">
                全{photos.length}枚のJPGを1つのZIPにまとめて出力
              </div>
            </div>
          </button>

          {caps.supportsWebShare && (
            <button
              type="button"
              disabled={!!busyMethod}
              onClick={() => void runExport('share')}
              className="w-full min-h-[54px] px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-950 text-left flex items-center gap-3 disabled:opacity-50"
            >
              <Share2 className="w-5 h-5 text-sky-600 shrink-0" />
              <div className="min-w-0">
                <div className="font-extrabold">他アプリへまとめて共有</div>
                <div className="text-[10.5px] text-slate-600">
                  Googleドライブ・LINE・メール等へ一括送信
                </div>
              </div>
            </button>
          )}

          {progress && (
            <div className="rounded-xl bg-slate-100 border border-slate-200 px-3 py-2 text-[11px] font-bold text-slate-700">
              保存処理中... ({progress.done} / {progress.total}枚)
            </div>
          )}

          {resultMsg && (
            <div
              className={`rounded-xl border px-3 py-2.5 text-[11.5px] font-bold flex items-start gap-2 ${
                resultMsg.ok
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-red-50 border-red-300 text-red-800'
              }`}
            >
              {resultMsg.ok && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />}
              <span>{resultMsg.text}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
