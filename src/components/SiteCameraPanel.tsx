import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Camera,
  CheckSquare,
  ChevronLeft,
  Download,
  FolderOutput,
  Link2,
  MapPin,
  Pencil,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {JobPhoto, SurveyJob, SurveyPoint} from '../types/survey';
import {TrimbleS5Driver} from '../services/trimbleS5Driver';
import {exportSinglePhoto} from '../utils/photoExport';
import {BatchPhotoExportModal} from './BatchPhotoExportModal';
import {PhotoEditorModal} from './PhotoEditorModal';
import {ZoomablePhotoPreview} from './ZoomablePhotoPreview';

interface SiteCameraPanelProps {
  activeJob: SurveyJob;
  preselectedPoint?: SurveyPoint | null;
  autoOpenCapture?: boolean;
  backLabel?: string;
  photoOrientation?: 'landscape' | 'portrait';
  onAddPhoto: (photo: JobPhoto) => void;
  onUpdatePhoto?: (photo: JobPhoto) => void;
  onDeletePhotos: (photoIds: string[]) => void;
  onBackToMap: () => void;
}

function resizeDataUrl(
  srcUrl: string,
  maxDim: number,
  jpegQuality = 0.86
): Promise<{dataUrl: string; sizeKb: number}> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', {alpha: false});
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'medium';
        ctx.drawImage(img, 0, 0, w, h);
        const out = canvas.toDataURL('image/jpeg', jpegQuality);
        const bytes = Math.round((out.length * 3) / 4);
        resolve({dataUrl: out, sizeKb: Math.max(1, Math.round(bytes / 1024))});
      } else {
        resolve({dataUrl: srcUrl, sizeKb: 42});
      }
    };
    img.onerror = () => {
      resolve({dataUrl: srcUrl, sizeKb: 42});
    };
    img.src = srcUrl;
  });
}

export const SiteCameraPanel: React.FC<SiteCameraPanelProps> = ({
  activeJob,
  preselectedPoint = null,
  autoOpenCapture = false,
  backLabel = 'マップ',
  photoOrientation = 'landscape',
  onAddPhoto,
  onUpdatePhoto,
  onDeletePhotos,
  onBackToMap,
}) => {
  const isLandscapePref = photoOrientation !== 'portrait';
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [quality, setQuality] = useState<'standard' | 'light'>('standard');
  const [targetPointId, setTargetPointId] = useState<string>(preselectedPoint?.id ?? '');
  const [filterLinkedOnly, setFilterLinkedOnly] = useState<boolean>(false);
  const [batchExportOpen, setBatchExportOpen] = useState(false);
  const [previewPhoto, setPreviewPhoto] = useState<JobPhoto | null>(null);
  const [previewFullscreen, setPreviewFullscreen] = useState(false);
  const [previewLandscapeLocked, setPreviewLandscapeLocked] = useState(false);
  const [editingPhoto, setEditingPhoto] = useState<JobPhoto | null>(null);
  const [liveCameraOpen, setLiveCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [streamResolution, setStreamResolution] = useState<string>('');
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [switchFreezeUrl, setSwitchFreezeUrl] = useState<string | null>(null);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [capturingPhoto, setCapturingPhoto] = useState(false);
  const [noticeText, setNoticeText] = useState<string | null>(null);
  const [isLandscapeViewport, setIsLandscapeViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= window.innerHeight : true
  );

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const onAddPhotoRef = useRef(onAddPhoto);
  onAddPhotoRef.current = onAddPhoto;
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = (text: string) => {
    setNoticeText(text);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNoticeText(null);
    }, 3500);
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const updateOrientation = () => {
      setIsLandscapeViewport(window.innerWidth >= window.innerHeight);
    };
    updateOrientation();
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);
    return () => {
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
    };
  }, []);

  useEffect(() => {
    if (preselectedPoint) {
      setTargetPointId(preselectedPoint.id);
      if (autoOpenCapture) {
        setLiveCameraOpen(true);
      }
    }
  }, [preselectedPoint, autoOpenCapture]);

  const requestLandscapeNow = () => {
    if (!isLandscapePref) return;
    TrimbleS5Driver.getAndroidBridge()?.setCameraLandscapeMode?.(true);
    try {
      const ori = window.screen?.orientation as
        | (ScreenOrientation & {lock?: (o: string) => Promise<void>})
        | undefined;
      ori?.lock?.('landscape')?.catch(() => {});
    } catch {
      // ignore unsupported browser orientation lock
    }
  };

  const openLiveCamera = () => {
    requestLandscapeNow();
    setLiveCameraOpen(true);
  };

  const enterFullscreenPreview = () => {
    requestLandscapeNow();
    setPreviewFullscreen(true);
    setPreviewLandscapeLocked(true);
  };

  const closePreview = () => {
    setPreviewFullscreen(false);
    setPreviewLandscapeLocked(false);
    setPreviewPhoto(null);
  };

  const landscapeActive =
    isLandscapePref &&
    (liveCameraOpen ||
      (Boolean(previewPhoto) && (previewFullscreen || previewLandscapeLocked)) ||
      Boolean(editingPhoto));

  // Switch Android to landscape mode when landscape photo orientation is active and camera, fullscreen preview, or editor is open
  useEffect(() => {
    const bridge = TrimbleS5Driver.getAndroidBridge();
    if (landscapeActive) {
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
  }, [landscapeActive]);

  useEffect(() => {
    return () => {
      const bridge = TrimbleS5Driver.getAndroidBridge();
      bridge?.setCameraLandscapeMode?.(false);
      try {
        window.screen?.orientation?.unlock?.();
      } catch {
        // ignore
      }
    };
  }, []);

  // Handle Android hardware Back button while a camera/preview/export overlay is open.
  // Note: when editingPhoto is open, PhotoEditorModal handles s5-android-back in capture phase to undo step-by-step.
  // When fullscreen preview is locked to landscape, only the explicit Close button should exit & unlock landscape.
  useEffect(() => {
    const handleBack = (e: Event) => {
      if (editingPhoto) {
        return;
      }
      if (batchExportOpen) {
        e.preventDefault();
        setBatchExportOpen(false);
      } else if (previewPhoto) {
        e.preventDefault();
        if (previewFullscreen || previewLandscapeLocked) {
          return;
        }
        setPreviewPhoto(null);
      } else if (liveCameraOpen) {
        e.preventDefault();
        setLiveCameraOpen(false);
      }
    };
    window.addEventListener('s5-android-back', handleBack);
    return () => window.removeEventListener('s5-android-back', handleBack);
  }, [
    batchExportOpen,
    editingPhoto,
    liveCameraOpen,
    previewFullscreen,
    previewLandscapeLocked,
    previewPhoto,
  ]);

  useEffect(() => {
    if (!previewPhoto) {
      setPreviewFullscreen(false);
      setPreviewLandscapeLocked(false);
    }
  }, [previewPhoto]);

  const targetPoint = useMemo(
    () => activeJob.points.find((p) => p.id === targetPointId) ?? null,
    [activeJob.points, targetPointId]
  );

  const visiblePhotos = useMemo(() => {
    if (!filterLinkedOnly || !targetPoint) return activeJob.photos;
    return activeJob.photos.filter(
      (ph) => ph.pointId === targetPoint.id || ph.pointName === targetPoint.name
    );
  }, [activeJob.photos, filterLinkedOnly, targetPoint]);

  const stopLiveStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (!liveCameraOpen) {
      stopLiveStream();
      setStreamResolution('');
      setVideoReady(false);
      setSwitchingCamera(false);
      setSwitchFreezeUrl(null);
      return;
    }
    let cancelled = false;
    setCameraError(null);
    setVideoReady(false);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('カメラAPI非対応のブラウザです。下のファイル選択から写真を追加してください。');
      setSwitchingCamera(false);
      return;
    }

    // Stop previous track cleanly before opening new hardware session
    stopLiveStream();

    const openFastStream = async (): Promise<MediaStream> => {
      const targetW = quality === 'light' ? 1280 : 1920;
      const targetH = quality === 'light' ? 720 : 1080;
      const primary: MediaTrackConstraints = {
        facingMode: {ideal: facingMode},
        width: {ideal: targetW},
        height: {ideal: targetH},
      };
      try {
        return await navigator.mediaDevices.getUserMedia({video: primary, audio: false});
      } catch {
        return await navigator.mediaDevices.getUserMedia({
          video: {facingMode},
          audio: false,
        });
      }
    };

    openFastStream()
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        if (track) {
          const s = track.getSettings?.();
          if (s?.width && s?.height) {
            setStreamResolution(`${s.width}×${s.height}`);
          }
          try {
            const caps = track.getCapabilities?.() as
              | (MediaTrackCapabilities & {focusMode?: string[]})
              | undefined;
            if (caps?.focusMode?.includes('continuous')) {
              void track.applyConstraints({
                advanced: [{focusMode: 'continuous'} as unknown as MediaTrackConstraintSet],
              });
            }
          } catch {
            // ignore unsupported advanced constraints
          }
        }
        const v = videoRef.current;
        if (v) {
          v.srcObject = stream;
          void v.play().catch(() => {});
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSwitchingCamera(false);
          setSwitchFreezeUrl(null);
          setCameraError('カメラへのアクセスが拒否されたか未接続です。端末カメラ/画像選択をご利用ください。');
        }
      });

    return () => {
      cancelled = true;
      stopLiveStream();
    };
  }, [liveCameraOpen, facingMode, quality]);

  const handleToggleCameraFacing = () => {
    if (switchingCamera) return;
    const v = videoRef.current;
    if (v && v.videoWidth > 0 && v.videoHeight > 0) {
      try {
        const fw = 320;
        const fh = Math.max(180, Math.round((fw * v.videoHeight) / v.videoWidth));
        const c = document.createElement('canvas');
        c.width = fw;
        c.height = fh;
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.drawImage(v, 0, 0, fw, fh);
          setSwitchFreezeUrl(c.toDataURL('image/jpeg', 0.55));
        }
      } catch {
        // ignore freeze snapshot error
      }
    }
    setSwitchingCamera(true);
    setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'));
  };

  const buildPhotoName = (stamp: string) =>
    targetPoint ? `${targetPoint.name}_${stamp}.jpg` : `SITE_${stamp}.jpg`;

  // Instant direct video frame grab (<10ms) with off-main-thread JPEG encoding
  const handleCaptureLiveFrame = () => {
    if (capturingPhoto || switchingCamera) return;
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    setCapturingPhoto(true);
    setShutterFlash(true);
    try {
      navigator.vibrate?.(18);
    } catch {
      // ignore
    }

    const vw = video.videoWidth;
    const vh = video.videoHeight;

    let sx = 0;
    let sy = 0;
    let sw = vw;
    let sh = vh;
    if (isLandscapePref) {
      // Guarantee horizontal landscape framing (4:3) when browser stayed portrait
      if (vh > vw) {
        sw = vw;
        sh = Math.max(1, Math.round((vw * 3) / 4));
        sx = 0;
        sy = Math.max(0, Math.round((vh - sh) / 2));
      }
    } else {
      // Guarantee vertical portrait framing (3:4)
      if (vw > vh) {
        sh = vh;
        sw = Math.max(1, Math.round((vh * 3) / 4));
        sx = Math.max(0, Math.round((vw - sw) / 2));
        sy = 0;
      }
    }

    const maxDim = quality === 'standard' ? 1920 : 1280;
    const jpegQ = quality === 'standard' ? 0.84 : 0.78;
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const outW = Math.max(1, Math.round(sw * scale));
    const outH = Math.max(1, Math.round(sh * scale));

    const canvas = captureCanvasRef.current ?? document.createElement('canvas');
    captureCanvasRef.current = canvas;
    if (canvas.width !== outW) canvas.width = outW;
    if (canvas.height !== outH) canvas.height = outH;
    const ctx = canvas.getContext('2d', {alpha: false});
    if (!ctx) {
      setShutterFlash(false);
      setCapturingPhoto(false);
      return;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);

    const now = new Date();
    const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const photoName = buildPhotoName(stamp);
    const photoId = `ph_${Date.now()}`;
    const snapPointId = targetPoint?.id;
    const snapPointName = targetPoint?.name;
    const snapQuality = quality;
    const snapCreatedAt = now.toLocaleString('ja-JP', {hour12: false});

    const finalizeSave = (dataUrl: string, sizeKb: number) => {
      onAddPhotoRef.current({
        id: photoId,
        name: photoName,
        dataUrl,
        pointId: snapPointId,
        pointName: snapPointName,
        sizeKb,
        quality: snapQuality,
        createdAt: snapCreatedAt,
      });
      showNotice('写真を撮影して保存しました');
    };

    // Encode JPEG asynchronously off the main thread when supported
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            const fallbackUrl = canvas.toDataURL('image/jpeg', jpegQ);
            const fallbackKb = Math.max(10, Math.round((fallbackUrl.length * 3) / 4 / 1024));
            finalizeSave(fallbackUrl, fallbackKb);
            return;
          }
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string') {
              finalizeSave(reader.result, Math.max(1, Math.round(blob.size / 1024)));
            }
          };
          reader.readAsDataURL(blob);
        },
        'image/jpeg',
        jpegQ
      );
    } else {
      const outDataUrl = canvas.toDataURL('image/jpeg', jpegQ);
      const outSizeKb = Math.max(10, Math.round((outDataUrl.length * 3) / 4 / 1024));
      finalizeSave(outDataUrl, outSizeKb);
    }

    // Close camera immediately after short shutter flash while JPEG finishes saving
    window.setTimeout(() => {
      setShutterFlash(false);
      setCapturingPhoto(false);
      setLiveCameraOpen(false);
    }, 55);
  };

  const handleDownloadSinglePhoto = async (ph: JobPhoto) => {
    try {
      const res = await exportSinglePhoto(ph, activeJob.name);
      if (res.ok) {
        showNotice(`${ph.name} を保存しました`);
      } else if (!res.cancelled && res.error) {
        showNotice(res.error);
      }
    } catch {
      showNotice('写真の保存に失敗しました');
    }
  };

  const handleCaptureFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      const maxDim = quality === 'standard' ? 1920 : 1280;
      const jpegQ = quality === 'standard' ? 0.86 : 0.80;
      const resized = await resizeDataUrl(reader.result, maxDim, jpegQ);
      const now = new Date();
      const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
      onAddPhoto({
        id: `ph_${Date.now()}`,
        name: buildPhotoName(stamp),
        dataUrl: resized.dataUrl,
        pointId: targetPoint?.id,
        pointName: targetPoint?.name,
        sizeKb: resized.sizeKb,
        quality,
        createdAt: now.toLocaleString('ja-JP', {hour12: false}),
      });
      showNotice('写真を追加しました');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const exportTargetPhotos = useMemo(() => {
    if (selectedIds.length > 0) {
      return visiblePhotos.filter((ph) => selectedIds.includes(ph.id));
    }
    return visiblePhotos;
  }, [selectedIds, visiblePhotos]);

  const activePreviewPhoto = useMemo(() => {
    if (!previewPhoto) return null;
    return activeJob.photos.find((p) => p.id === previewPhoto.id) ?? previewPhoto;
  }, [activeJob.photos, previewPhoto]);

  const activePreviewIndex = useMemo(() => {
    if (!activePreviewPhoto) return -1;
    return visiblePhotos.findIndex((p) => p.id === activePreviewPhoto.id);
  }, [activePreviewPhoto, visiblePhotos]);

  return (
    <div className="h-full flex flex-col justify-between bg-[#F8FAFC] text-slate-900">
      {/* Header */}
      <div className="bg-white border-b border-slate-200 text-slate-900 px-3 py-2 flex items-center justify-between shrink-0 min-h-[44px]">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBackToMap}
            className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold flex items-center gap-0.5 shrink-0"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{backLabel}</span>
          </button>
          <span className="text-sm sm:text-base font-bold truncate">現場カメラ・リンク写真</span>
        </div>
        <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
          {visiblePhotos.length}/{activeJob.photos.length}枚
        </span>
      </div>

      {noticeText && (
        <div className="bg-emerald-50 border-b border-emerald-200 px-3 py-1.5 text-[11px] font-bold text-emerald-900 shrink-0">
          {noticeText}
        </div>
      )}

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleCaptureFile}
        className="hidden"
      />

      {/* Point Selection & Quality Toolbar */}
      <div className="bg-white border-b border-slate-300 px-3 py-2 space-y-2 shrink-0 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
            <MapPin className="w-4 h-4 text-[#B45309] shrink-0" />
            <span className="font-bold text-slate-600 shrink-0">撮影・リンク点:</span>
            <select
              aria-label="紐づける点を選択"
              value={targetPointId}
              onChange={(e) => {
                setTargetPointId(e.target.value);
                if (!e.target.value) setFilterLinkedOnly(false);
              }}
              className="flex-1 min-w-0 h-9 px-2 rounded-lg border border-slate-300 bg-amber-50/70 font-mono font-bold text-[#92400E]"
            >
              <option value="">指定なし (現場全体)</option>
              {activeJob.points.map((pt) => (
                <option key={pt.id} value={pt.id}>
                  {pt.name} {pt.code ? `(${pt.code})` : ''}
                </option>
              ))}
            </select>
          </div>

          {targetPoint && (
            <button
              type="button"
              onClick={() => setFilterLinkedOnly((v) => !v)}
              className={`min-h-[34px] px-2.5 rounded-lg border font-bold whitespace-nowrap ${
                filterLinkedOnly
                  ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                  : 'bg-slate-50 border-slate-300 text-slate-700'
              }`}
            >
              {filterLinkedOnly ? `${targetPoint.name}のみ表示中` : '選択点で絞込'}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-600">画質:</span>
            <select
              value={quality}
              onChange={(e) => setQuality(e.target.value as 'standard' | 'light')}
              className="h-9 px-2 rounded-lg border border-slate-300 bg-slate-50 font-bold"
            >
              <option value="standard">高画質 (1920px)</option>
              <option value="light">軽量 (1280px)</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedIds(visiblePhotos.map((p) => p.id))}
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-slate-50 font-bold"
            >
              全選択
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-slate-50 font-bold"
            >
              解除
            </button>
          </div>
        </div>
      </div>

      {/* Album Grid */}
      <div className="flex-1 overflow-y-auto p-3">
        {visiblePhotos.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-3 text-slate-500">
            <Camera className="w-12 h-12 text-slate-300" />
            <div className="text-xs font-bold">
              {targetPoint
                ? `測点「${targetPoint.name}」に紐づく写真はまだありません`
                : '現場写真はまだ撮影されていません'}
            </div>
            <p className="text-[11px] max-w-xs">
              上の「撮影・リンク点」で測点を選んで下の「撮影」から写真を撮ると、図面ピンとして自動紐づけされます。
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {visiblePhotos.map((ph) => {
              const checked = selectedIds.includes(ph.id);
              return (
                <div
                  key={ph.id}
                  className={`rounded-lg overflow-hidden bg-white border-2 ${
                    checked ? 'border-[#CA8A04]' : 'border-slate-300'
                  } shadow-sm`}
                >
                  <div className={`relative ${isLandscapePref ? 'aspect-[4/3]' : 'aspect-[3/4]'} bg-slate-200`}>
                    <img
                      src={ph.dataUrl}
                      alt={ph.name}
                      onClick={() => setPreviewPhoto(ph)}
                      className="w-full h-full object-cover cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() => toggleSelect(ph.id)}
                      className="absolute top-1.5 left-1.5 w-7 h-7 rounded bg-black/60 text-white flex items-center justify-center"
                    >
                      {checked ? (
                        <CheckSquare className="w-4 h-4 text-[#FACC15]" />
                      ) : (
                        <Square className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  <div className="px-2 py-1.5 text-[10px] font-mono text-slate-700 space-y-0.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-bold truncate">{ph.name}</span>
                      <button
                        type="button"
                        onClick={() => void handleDownloadSinglePhoto(ph)}
                        aria-label={`${ph.name}を保存`}
                        className="text-slate-500 hover:text-[#B45309] shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex justify-between text-slate-500 gap-1">
                      <span className="truncate font-sans font-bold text-[#92400E]">
                        {ph.pointName ? `点 ${ph.pointName}` : `${ph.sizeKb} KB`}
                      </span>
                      <span className="shrink-0">
                        {ph.pointName ? `${ph.sizeKb}KB` : ph.createdAt.split(' ')[1] || ''}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Action Bar: 削除 / 外部保存 / 撮影 */}
      <div className="p-2.5 bg-white border-t border-slate-300 grid grid-cols-3 gap-2 shrink-0 text-xs font-bold">
        <button
          type="button"
          disabled={selectedIds.length === 0}
          onClick={() => {
            onDeletePhotos(selectedIds);
            setSelectedIds([]);
          }}
          className="min-h-[46px] rounded-lg border border-red-300 bg-red-50 disabled:opacity-40 text-red-700 flex items-center justify-center gap-1"
        >
          <Trash2 className="w-4 h-4" />
          <span>削除{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}</span>
        </button>
        <button
          type="button"
          disabled={exportTargetPhotos.length === 0}
          onClick={() => setBatchExportOpen(true)}
          className="min-h-[46px] rounded-lg border border-slate-300 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-900 flex items-center justify-center gap-1 whitespace-nowrap px-1"
        >
          <FolderOutput className="w-4 h-4 shrink-0" />
          <span className="truncate">
            {selectedIds.length > 0
              ? `外部保存 (${selectedIds.length})`
              : `一括保存 (${visiblePhotos.length})`}
          </span>
        </button>
        <button
          type="button"
          onClick={openLiveCamera}
          className="min-h-[46px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold flex items-center justify-center gap-1 whitespace-nowrap px-1"
        >
          <Camera className="w-4 h-4 shrink-0" />
          <span className="truncate">{targetPoint ? `撮影 (${targetPoint.name})` : '撮影'}</span>
        </button>
      </div>

      {/* Full-Screen Landscape WebRTC Live Camera Viewfinder */}
      {liveCameraOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="現場カメラ全画面撮影"
          className="fixed inset-0 z-[100] bg-black text-white flex w-screen h-[100dvh] overflow-hidden select-none"
        >
          {/* Shutter Flash Feedback */}
          {shutterFlash && (
            <div className="pointer-events-none absolute inset-0 z-40 bg-white/80 transition-opacity duration-75" />
          )}

          {/* Top-Left HUD Info */}
          <div className="pointer-events-none absolute top-0 left-0 z-20 pt-safe pl-4 pr-24 py-3 bg-gradient-to-b from-black/75 via-black/35 to-transparent">
            <div className="flex items-center gap-2">
              <span className="text-sm font-extrabold truncate">
                {targetPoint ? `測点撮影: ${targetPoint.name}` : '現場カメラ撮影'}
              </span>
              {streamResolution && (
                <span className="px-1.5 py-0.5 rounded bg-black/60 border border-white/20 font-mono text-[10px] text-emerald-300 shrink-0">
                  {streamResolution}
                </span>
              )}
              <span className="px-1.5 py-0.5 rounded bg-black/60 border border-white/20 text-[10px] text-amber-300 shrink-0">
                {facingMode === 'environment' ? '背面' : '前面'}
              </span>
            </div>
            {targetPoint && (
              <div className="text-[11px] font-mono text-amber-300 truncate">
                X {targetPoint.x.toFixed(3)} · Y {targetPoint.y.toFixed(3)}
              </div>
            )}
          </div>

          {/* Live Video Stage */}
          <div className="flex-1 min-w-0 min-h-0 relative bg-black flex items-center justify-center overflow-hidden">
            {cameraError ? (
              <div className="p-6 text-center space-y-4 text-xs sm:text-sm text-slate-200 max-w-sm">
                <p>{cameraError}</p>
                <button
                  type="button"
                  onClick={() => {
                    setLiveCameraOpen(false);
                    cameraInputRef.current?.click();
                  }}
                  className="min-h-[46px] px-5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold inline-flex items-center gap-2"
                >
                  <Upload className="w-4 h-4" />
                  <span>端末カメラ / 画像選択を開く</span>
                </button>
              </div>
            ) : (
              <div
                className={
                  isLandscapePref
                    ? isLandscapeViewport
                      ? 'relative w-full h-full flex items-center justify-center'
                      : 'relative w-full aspect-[4/3] max-h-[72dvh] flex items-center justify-center border-y border-white/25 overflow-hidden'
                    : 'relative h-full max-h-[78dvh] aspect-[3/4] max-w-full flex items-center justify-center border-x border-white/25 overflow-hidden mx-auto'
                }
              >
                {switchFreezeUrl && (switchingCamera || !videoReady) && (
                  <img
                    src={switchFreezeUrl}
                    alt=""
                    className="absolute inset-0 w-full h-full object-cover blur-sm scale-105 opacity-75 pointer-events-none"
                  />
                )}
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  onLoadedMetadata={() => {
                    const v = videoRef.current;
                    if (v?.videoWidth && v?.videoHeight) {
                      setStreamResolution(`${v.videoWidth}×${v.videoHeight}`);
                    }
                  }}
                  onLoadedData={() => {
                    const v = videoRef.current;
                    if (v?.videoWidth && v?.videoHeight) {
                      setVideoReady(true);
                      setSwitchingCamera(false);
                      setSwitchFreezeUrl(null);
                    }
                  }}
                  onCanPlay={() => {
                    const v = videoRef.current;
                    if (v?.videoWidth && v?.videoHeight) {
                      setVideoReady(true);
                      setSwitchingCamera(false);
                      setSwitchFreezeUrl(null);
                    }
                  }}
                  onPlaying={() => {
                    setVideoReady(true);
                    setSwitchingCamera(false);
                    setSwitchFreezeUrl(null);
                  }}
                  className={`w-full h-full object-cover transition-opacity duration-75 ${
                    videoReady ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                {(!isLandscapeViewport || !isLandscapePref) && (
                  <div className="pointer-events-none absolute top-2 right-2 px-2 py-0.5 rounded bg-black/65 border border-white/20 text-[10px] font-bold text-amber-300">
                    {isLandscapePref ? '横向き (4:3) で保存' : '縦向き (3:4) で保存'}
                  </div>
                )}
                {switchingCamera && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="px-3.5 py-2 rounded-full bg-black/75 border border-white/25 text-xs font-bold flex items-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin text-[#FACC15]" />
                      <span>カメラ切替中...</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Controls: Right-hand vertical rail in landscape (normal camera feel), bottom bar in portrait fallback */}
          {isLandscapeViewport ? (
            <div className="w-24 sm:w-28 shrink-0 h-full bg-black/85 border-l border-white/15 px-2 py-4 flex flex-col items-center justify-between gap-3 z-20">
              <button
                type="button"
                onClick={() => setLiveCameraOpen(false)}
                aria-label="カメラを閉じる"
                className="w-11 h-11 rounded-xl bg-white/10 hover:bg-white/20 border border-white/25 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>

              <button
                type="button"
                disabled={!!cameraError || capturingPhoto || switchingCamera || !videoReady}
                onClick={handleCaptureLiveFrame}
                aria-label="シャッター撮影"
                className="w-16 h-16 sm:w-18 sm:h-18 rounded-full bg-[#FACC15] hover:bg-[#EAB308] active:scale-95 border-4 border-white/90 disabled:opacity-40 text-slate-950 font-extrabold flex items-center justify-center shadow-2xl transition-transform"
              >
                <Camera className="w-7 h-7" />
              </button>

              <div className="flex flex-col items-center gap-2 w-full">
                <button
                  type="button"
                  disabled={switchingCamera}
                  onClick={handleToggleCameraFacing}
                  className="w-full min-h-[40px] px-1.5 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-50 border border-white/25 text-[11px] font-bold flex flex-col items-center justify-center gap-0.5"
                >
                  <RefreshCw className={`w-4 h-4 ${switchingCamera ? 'animate-spin' : ''}`} />
                  <span>切替</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLiveCameraOpen(false);
                    cameraInputRef.current?.click();
                  }}
                  className="w-full min-h-[36px] px-1.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-[10px] font-bold flex items-center justify-center gap-1"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>選択</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="absolute top-2 right-3 z-20 pt-safe flex items-center gap-2">
                <button
                  type="button"
                  disabled={switchingCamera}
                  onClick={handleToggleCameraFacing}
                  className="min-h-[38px] px-3 rounded-xl bg-black/65 hover:bg-black/85 disabled:opacity-50 border border-white/25 text-xs font-bold flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-4 h-4 ${switchingCamera ? 'animate-spin' : ''}`} />
                  <span>カメラ切替</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLiveCameraOpen(false)}
                  aria-label="カメラを閉じる"
                  className="min-w-[38px] min-h-[38px] rounded-xl bg-black/65 hover:bg-black/85 border border-white/25 flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="absolute bottom-0 inset-x-0 z-20 pb-safe bg-gradient-to-t from-black/85 via-black/55 to-transparent px-4 py-4 flex items-center justify-between gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setLiveCameraOpen(false);
                    cameraInputRef.current?.click();
                  }}
                  className="min-h-[46px] px-3.5 rounded-xl bg-black/65 hover:bg-black/85 border border-white/25 text-white font-bold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" />
                  <span>端末カメラ/選択</span>
                </button>
                <button
                  type="button"
                  disabled={!!cameraError || capturingPhoto || switchingCamera || !videoReady}
                  onClick={handleCaptureLiveFrame}
                  className="flex-1 max-w-xs min-h-[54px] rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] active:scale-[0.98] border-2 border-[#CA8A04] disabled:opacity-40 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 shadow-xl whitespace-nowrap"
                >
                  <Camera className="w-5 h-5" />
                  <span>{capturingPhoto ? '保存中...' : 'シャッター撮影'}</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Batch External Export Modal */}
      <BatchPhotoExportModal
        isOpen={batchExportOpen}
        photos={exportTargetPhotos}
        jobName={activeJob.name}
        onClose={() => setBatchExportOpen(false)}
        onCompleted={(msg) => showNotice(msg)}
      />

      {/* Zoomable Photo Preview & Link Edit Modal */}
      {activePreviewPhoto && (
        <div
          onClick={() => {
            if (previewFullscreen || previewLandscapeLocked) {
              return;
            }
            closePreview();
          }}
          className={`fixed inset-0 z-50 bg-black flex flex-col items-center justify-center ${
            previewFullscreen ? 'p-0' : 'bg-black/95 p-1.5 sm:p-3'
          }`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={
              previewFullscreen
                ? 'relative w-full h-full flex flex-col'
                : 'w-full max-w-2xl [@media(orientation:landscape)_and_(max-height:600px)]:max-w-none [@media(orientation:landscape)_and_(max-height:600px)]:h-full flex flex-col [@media(orientation:landscape)_and_(max-height:600px)]:flex-row gap-1.5 sm:gap-2 max-h-[96dvh] [@media(orientation:landscape)_and_(max-height:600px)]:max-h-full'
            }
          >
            {/* Top Bar (Portrait / Tall screens; hidden in fullscreen) */}
            {!previewFullscreen && (
              <div className="flex [@media(orientation:landscape)_and_(max-height:600px)]:hidden items-center justify-between gap-2 text-white text-xs shrink-0 px-1">
                <div className="flex items-center gap-2 min-w-0">
                  {visiblePhotos.length > 1 && activePreviewIndex >= 0 && (
                    <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono font-bold shrink-0">
                      {activePreviewIndex + 1} / {visiblePhotos.length}
                    </span>
                  )}
                  <span className="font-mono font-bold truncate">{activePreviewPhoto.name}</span>
                </div>
                <button
                  type="button"
                  onClick={closePreview}
                  aria-label="プレビューを閉じる"
                  className="h-8 w-8 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 flex items-center justify-center shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Pinch-Zoom & Pan Image Stage (Tap photo to toggle fullscreen) */}
            <div
              className={
                previewFullscreen
                  ? 'relative w-full h-full flex-1 min-w-0 min-h-0'
                  : 'w-full [@media(orientation:landscape)_and_(max-height:600px)]:flex-1 [@media(orientation:landscape)_and_(max-height:600px)]:min-w-0 [@media(orientation:landscape)_and_(max-height:600px)]:h-full'
              }
            >
              <ZoomablePhotoPreview
                src={activePreviewPhoto.dataUrl}
                alt={activePreviewPhoto.name}
                photoKey={activePreviewPhoto.id}
                fullscreen={previewFullscreen}
                onPhotoTap={() => {
                  if (!previewFullscreen) {
                    enterFullscreenPreview();
                  }
                }}
                stageClassName={
                  isLandscapePref
                    ? 'aspect-[4/3] max-h-[58dvh] sm:h-[68dvh] sm:aspect-auto [@media(orientation:landscape)_and_(max-height:600px)]:h-full [@media(orientation:landscape)_and_(max-height:600px)]:aspect-auto'
                    : 'aspect-[3/4] max-w-[340px] sm:max-w-none mx-auto max-h-[58dvh] sm:h-[68dvh] sm:aspect-auto [@media(orientation:landscape)_and_(max-height:600px)]:h-full [@media(orientation:landscape)_and_(max-height:600px)]:aspect-auto'
                }
                hasPrevNext={visiblePhotos.length > 1 && activePreviewIndex >= 0}
                onPrev={() => {
                  if (visiblePhotos.length <= 1 || activePreviewIndex < 0) return;
                  const prevIdx = (activePreviewIndex - 1 + visiblePhotos.length) % visiblePhotos.length;
                  setPreviewPhoto(visiblePhotos[prevIdx]);
                }}
                onNext={() => {
                  if (visiblePhotos.length <= 1 || activePreviewIndex < 0) return;
                  const nextIdx = (activePreviewIndex + 1) % visiblePhotos.length;
                  setPreviewPhoto(visiblePhotos[nextIdx]);
                }}
              />
              {previewFullscreen && (
                <button
                  type="button"
                  onClick={closePreview}
                  aria-label="閉じる"
                  className="absolute top-2.5 right-2.5 z-30 h-9 px-3 rounded-lg bg-black/75 hover:bg-black/90 border border-white/30 text-white text-xs font-extrabold flex items-center gap-1"
                >
                  <X className="w-4 h-4" />
                  <span>閉じる</span>
                </button>
              )}
            </div>

            {/* Compact Info & Actions (Hidden in fullscreen) */}
            {!previewFullscreen && (
              <div className="w-full [@media(orientation:landscape)_and_(max-height:600px)]:w-44 [@media(orientation:landscape)_and_(max-height:600px)]:h-full [@media(orientation:landscape)_and_(max-height:600px)]:overflow-y-auto [@media(orientation:landscape)_and_(max-height:600px)]:flex [@media(orientation:landscape)_and_(max-height:600px)]:flex-col [@media(orientation:landscape)_and_(max-height:600px)]:justify-between bg-slate-900/95 border border-slate-700 rounded-xl p-1.5 sm:p-2 space-y-1.5 text-white text-[11px] shrink-0">
                <div className="space-y-1.5">
                  <div className="hidden [@media(orientation:landscape)_and_(max-height:600px)]:flex items-center justify-between gap-1 pb-1 border-b border-slate-700/80">
                    <div className="flex items-center gap-1 min-w-0">
                      {visiblePhotos.length > 1 && activePreviewIndex >= 0 && (
                        <span className="px-1 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono font-bold text-[9.5px] shrink-0">
                          {activePreviewIndex + 1}/{visiblePhotos.length}
                        </span>
                      )}
                      <span className="font-mono font-bold text-[10.5px] text-amber-300 truncate">プレビュー</span>
                    </div>
                    <button
                      type="button"
                      onClick={closePreview}
                      aria-label="プレビューを閉じる"
                      className="h-6 w-6 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 flex items-center justify-center shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 font-mono text-[10.5px]">
                    <span className="font-bold truncate">{activePreviewPhoto.name}</span>
                    <span className="text-slate-400 shrink-0">{activePreviewPhoto.sizeKb}KB</span>
                  </div>

                  {onUpdatePhoto && (
                    <div className="flex items-center [@media(orientation:landscape)_and_(max-height:600px)]:flex-col [@media(orientation:landscape)_and_(max-height:600px)]:items-stretch gap-1">
                      <div className="flex items-center gap-1 shrink-0">
                        <Link2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span className="text-slate-300 font-bold text-[10.5px]">リンク点</span>
                      </div>
                      <select
                        value={activePreviewPhoto.pointId ?? ''}
                        onChange={(e) => {
                          const pt = activeJob.points.find((p) => p.id === e.target.value);
                          const updated: JobPhoto = {
                            ...activePreviewPhoto,
                            pointId: pt?.id,
                            pointName: pt?.name,
                          };
                          onUpdatePhoto(updated);
                          setPreviewPhoto(updated);
                        }}
                        className="flex-1 h-7 px-1.5 rounded bg-slate-800 border border-slate-600 text-white font-mono text-[11px]"
                      >
                        <option value="">リンクなし</option>
                        {activeJob.points.map((pt) => (
                          <option key={pt.id} value={pt.id}>
                            {pt.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-3 [@media(orientation:landscape)_and_(max-height:600px)]:grid-cols-1 gap-1.5 font-sans pt-0.5">
                  {onUpdatePhoto && (
                    <button
                      type="button"
                      onClick={() => setEditingPhoto(activePreviewPhoto)}
                      className="min-h-[32px] rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-[11px] flex items-center justify-center gap-1"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>編集</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDownloadSinglePhoto(activePreviewPhoto)}
                    className="min-h-[32px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] flex items-center justify-center gap-1"
                  >
                    <Download className="w-3 h-3" />
                    <span>保存</span>
                  </button>
                  <button
                    type="button"
                    onClick={closePreview}
                    className="min-h-[32px] rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-bold text-[11px]"
                  >
                    閉じる
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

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
    </div>
  );
};
