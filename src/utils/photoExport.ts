import {JobPhoto} from '../types/survey';
import {TrimbleS5Driver} from '../services/trimbleS5Driver';
import {
  exportSurveyFile,
  getExportCapabilities,
  getSavedExportDirectoryInfo,
  pickExportDirectory,
  sanitizeFilenameSegment,
  uint8ArrayToBase64,
} from './exportManager';
import {createZipArchive} from './zipBuilder';

export function dataUrlToUint8Array(dataUrl: string): {
  bytes: Uint8Array;
  mime: string;
  base64: string;
} {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('画像データの形式が不正です');
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+)/i);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';

  if (/;base64/i.test(header)) {
    const bin = atob(body);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return {bytes, mime, base64: body};
  }
  const decoded = decodeURIComponent(body);
  const bytes = new TextEncoder().encode(decoded);
  return {bytes, mime, base64: uint8ArrayToBase64(bytes)};
}

function ensureJpgName(raw: string, fallbackIdx: number): string {
  const clean = sanitizeFilenameSegment(raw) || `photo_${fallbackIdx + 1}.jpg`;
  return /\.(jpe?g|png|webp)$/i.test(clean) ? clean : `${clean}.jpg`;
}

export async function exportSinglePhoto(photo: JobPhoto, jobName: string) {
  const {bytes, mime} = dataUrlToUint8Array(photo.dataUrl);
  const filename = ensureJpgName(photo.name, 0);
  return exportSurveyFile({
    filename,
    data: bytes,
    mime,
    jobName,
  });
}

export type BatchPhotoExportMethod = 'zip' | 'directory' | 'pictures' | 'share';

export interface BatchPhotoExportResult {
  ok: boolean;
  cancelled?: boolean;
  message: string;
}

export async function exportPhotosBatch(params: {
  photos: JobPhoto[];
  jobName: string;
  method: BatchPhotoExportMethod;
  onProgress?: (done: number, total: number) => void;
}): Promise<BatchPhotoExportResult> {
  const {photos, jobName, method, onProgress} = params;
  const validPhotos = photos.filter((p) => Boolean(p.dataUrl));
  if (validPhotos.length === 0) {
    return {ok: false, message: '保存できる写真がありません'};
  }

  const safeJobName = sanitizeFilenameSegment(jobName) || '現場写真';
  const bridge = TrimbleS5Driver.getAndroidBridge();
  const isAndroidNative = TrimbleS5Driver.isAndroidNative();

  if (method === 'zip') {
    const entries = validPhotos.map((ph, idx) => {
      onProgress?.(idx + 1, validPhotos.length);
      const {bytes} = dataUrlToUint8Array(ph.dataUrl);
      return {
        name: ensureJpgName(ph.name, idx),
        data: bytes,
      };
    });
    const zipBytes = createZipArchive(entries);
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
    const zipName = `${safeJobName}_写真_${validPhotos.length}枚_${stamp}.zip`;
    const res = await exportSurveyFile({
      filename: zipName,
      data: zipBytes,
      mime: 'application/zip',
      jobName: safeJobName,
      overrideMode: isAndroidNative ? 'ask' : 'download',
    });
    if (res.cancelled) {
      return {ok: false, cancelled: true, message: '保存をキャンセルしました'};
    }
    return {
      ok: res.ok,
      message: res.ok
        ? `${validPhotos.length}枚をZIPファイル (${res.destinationLabel}) に保存しました`
        : res.error || 'ZIP保存に失敗しました',
    };
  }

  if (method === 'pictures') {
    if (!isAndroidNative || !bridge?.savePhotosToPicturesJson) {
      return {
        ok: false,
        message: '端末アルバム保存はAndroidアプリ版で利用できます',
      };
    }
    const payload = validPhotos.map((ph, idx) => {
      onProgress?.(idx + 1, validPhotos.length);
      const {base64} = dataUrlToUint8Array(ph.dataUrl);
      return {
        name: ensureJpgName(ph.name, idx),
        base64,
      };
    });
    try {
      const raw = bridge.savePhotosToPicturesJson(JSON.stringify(payload), safeJobName);
      const parsed = JSON.parse(raw) as {
        ok?: boolean;
        savedCount?: number;
        pathLabel?: string;
        error?: string;
      };
      if (parsed.ok) {
        return {
          ok: true,
          message: `${parsed.savedCount ?? validPhotos.length}枚の写真を「${parsed.pathLabel || 'Pictures/S5FieldSurvey'}」に保存しました`,
        };
      }
      return {
        ok: false,
        message: parsed.error || 'アルバムへの保存に失敗しました',
      };
    } catch (e) {
      return {
        ok: false,
        message: (e as Error)?.message || 'アルバム保存に失敗しました',
      };
    }
  }

  if (method === 'directory') {
    const caps = getExportCapabilities();
    if (!caps.supportsDirectoryPicker) {
      return {
        ok: false,
        message: 'このブラウザ環境ではフォルダ指定保存に対応していません。ZIP保存をご利用ください。',
      };
    }
    let dirInfo = await getSavedExportDirectoryInfo();
    if (!dirInfo.configured) {
      const picked = await pickExportDirectory();
      if (picked.cancelled) {
        return {ok: false, cancelled: true, message: 'フォルダ選択をキャンセルしました'};
      }
      if (!picked.ok) {
        return {ok: false, message: picked.error || 'フォルダを選択できませんでした'};
      }
      dirInfo = await getSavedExportDirectoryInfo();
    }

    let saved = 0;
    let firstDest = '';
    for (let i = 0; i < validPhotos.length; i++) {
      const ph = validPhotos[i];
      onProgress?.(i + 1, validPhotos.length);
      const {bytes, mime} = dataUrlToUint8Array(ph.dataUrl);
      const res = await exportSurveyFile({
        filename: ensureJpgName(ph.name, i),
        data: bytes,
        mime,
        jobName: safeJobName,
        overrideMode: 'directory',
        fallbackOnError: false,
      });
      if (!res.ok) {
        return {
          ok: false,
          message: res.error || `${i + 1}枚目の保存に失敗しました (${saved}枚保存済み)`,
        };
      }
      if (!firstDest) firstDest = res.destinationLabel;
      saved++;
    }
    return {
      ok: true,
      message: `${saved}枚の写真をフォルダ「${dirInfo.name || firstDest}」に保存しました`,
    };
  }

  // method === 'share'
  if (isAndroidNative && bridge?.shareMultipleFilesJson) {
    const payload = validPhotos.map((ph, idx) => {
      onProgress?.(idx + 1, validPhotos.length);
      const {base64, mime} = dataUrlToUint8Array(ph.dataUrl);
      return {
        name: ensureJpgName(ph.name, idx),
        mime,
        base64,
      };
    });
    try {
      const raw = bridge.shareMultipleFilesJson(
        JSON.stringify(payload),
        `${safeJobName} 現場写真 (${validPhotos.length}枚)`
      );
      const parsed = JSON.parse(raw) as {ok?: boolean; error?: string};
      if (parsed.ok) {
        return {
          ok: true,
          message: `${validPhotos.length}枚の共有メニューを開きました`,
        };
      }
      return {
        ok: false,
        message: parsed.error || '共有メニューを開けませんでした',
      };
    } catch (e) {
      return {
        ok: false,
        message: (e as Error)?.message || '共有に失敗しました',
      };
    }
  }

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof File !== 'undefined'
  ) {
    try {
      const files = validPhotos.map((ph, idx) => {
        onProgress?.(idx + 1, validPhotos.length);
        const {bytes, mime} = dataUrlToUint8Array(ph.dataUrl);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        return new File([copy.buffer], ensureJpgName(ph.name, idx), {type: mime});
      });
      if (!navigator.canShare || navigator.canShare({files})) {
        await navigator.share({
          files,
          title: `${safeJobName} 現場写真 (${files.length}枚)`,
        });
        return {
          ok: true,
          message: `${files.length}枚の写真を共有しました`,
        };
      }
    } catch (err) {
      if ((err as {name?: string})?.name === 'AbortError') {
        return {ok: false, cancelled: true, message: '共有をキャンセルしました'};
      }
    }
  }

  return {
    ok: false,
    message: '複数ファイルの直接共有非対応環境です。ZIP保存をご利用ください。',
  };
}
