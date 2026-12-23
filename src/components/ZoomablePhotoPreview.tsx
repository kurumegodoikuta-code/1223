import React, {useEffect, useRef, useState} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

interface ZoomablePhotoPreviewProps {
  src?: string;
  alt: string;
  photoKey: string;
  hasPrevNext?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  stageClassName?: string;
  onPhotoTap?: () => void;
  fullscreen?: boolean;
}

export const ZoomablePhotoPreview: React.FC<ZoomablePhotoPreviewProps> = ({
  src,
  alt,
  photoKey,
  hasPrevNext = false,
  onPrev,
  onNext,
  stageClassName = 'h-[52dvh] sm:h-[58dvh]',
  onPhotoTap,
  fullscreen = false,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{x: number; y: number}>({x: 0, y: 0});

  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const pointersRef = useRef<Map<number, {x: number; y: number}>>(new Map());
  const pinchRef = useRef<{
    dist: number;
    zoom: number;
    u: number;
    v: number;
    cx: number;
    cy: number;
  } | null>(null);
  const panDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    moved: boolean;
  } | null>(null);
  const lastTapRef = useRef<{at: number; x: number; y: number}>({at: 0, x: 0, y: 0});
  const singleTapTimerRef = useRef<number | null>(null);
  const onPhotoTapRef = useRef(onPhotoTap);
  onPhotoTapRef.current = onPhotoTap;

  useEffect(() => {
    setZoom(1);
    setPan({x: 0, y: 0});
    pointersRef.current.clear();
    pinchRef.current = null;
    panDragRef.current = null;
    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
  }, [photoKey]);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
    };
  }, []);

  const clampPan = (px: number, py: number, targetZoom: number) => {
    if (targetZoom <= 1.01) return {x: 0, y: 0};
    const stageRect = stageRef.current?.getBoundingClientRect();
    const imgRect = imgRef.current?.getBoundingClientRect();
    const baseW = imgRect ? imgRect.width / zoom : stageRect?.width ?? 320;
    const baseH = imgRect ? imgRect.height / zoom : stageRect?.height ?? 240;
    const stageW = stageRect?.width ?? baseW;
    const stageH = stageRect?.height ?? baseH;
    const maxX = Math.max(40, (baseW * targetZoom - stageW) / 2 + 48);
    const maxY = Math.max(40, (baseH * targetZoom - stageH) / 2 + 48);
    return {
      x: Math.max(-maxX, Math.min(maxX, px)),
      y: Math.max(-maxY, Math.min(maxY, py)),
    };
  };

  const applyButtonZoom = (nextZoomRaw: number) => {
    const nextZoom = Math.max(1, Math.min(6, Number(nextZoomRaw.toFixed(2))));
    if (nextZoom <= 1.02) {
      setZoom(1);
      setPan({x: 0, y: 0});
      return;
    }
    const factor = nextZoom / zoom;
    setZoom(nextZoom);
    setPan((prev) => clampPan(prev.x * factor, prev.y * factor, nextZoom));
  };

  const startPinch = () => {
    const pts = Array.from(pointersRef.current.values());
    if (pts.length < 2 || !stageRef.current) return;
    const [p0, p1] = pts;
    const rect = stageRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const midX = (p0.x + p1.x) / 2;
    const midY = (p0.y + p1.y) / 2;
    pinchRef.current = {
      dist: Math.max(8, Math.hypot(p1.x - p0.x, p1.y - p0.y)),
      zoom,
      u: (midX - cx - pan.x) / zoom,
      v: (midY - cy - pan.y) / zoom,
      cx,
      cy,
    };
    panDragRef.current = null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.set(e.pointerId, {x: e.clientX, y: e.clientY});
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (pointersRef.current.size >= 2) {
      startPinch();
      return;
    }

    panDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, {x: e.clientX, y: e.clientY});
    }

    if (pointersRef.current.size >= 2) {
      if (!pinchRef.current) startPinch();
      const pinch = pinchRef.current;
      const pts = Array.from(pointersRef.current.values());
      if (!pinch || pts.length < 2) return;
      const [p0, p1] = pts;
      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const nextZoom = Math.max(1, Math.min(6, pinch.zoom * (dist / pinch.dist)));
      if (nextZoom <= 1.02) {
        setZoom(1);
        setPan({x: 0, y: 0});
        return;
      }
      const midX = (p0.x + p1.x) / 2;
      const midY = (p0.y + p1.y) / 2;
      setZoom(nextZoom);
      setPan(
        clampPan(midX - pinch.cx - pinch.u * nextZoom, midY - pinch.cy - pinch.v * nextZoom, nextZoom)
      );
      return;
    }

    const drag = panDragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 5) {
        drag.moved = true;
      }
      if (drag.moved && zoom > 1.02) {
        setPan(clampPan(drag.origPanX + dx, drag.origPanY + dy, zoom));
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }

    const drag = panDragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      const wasTap = !drag.moved && e.type !== 'pointercancel';
      panDragRef.current = null;

      if (wasTap && src && stageRef.current) {
        if (onPhotoTapRef.current && !fullscreen) {
          if (singleTapTimerRef.current !== null) {
            window.clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = null;
          }
          lastTapRef.current = {at: 0, x: 0, y: 0};
          onPhotoTapRef.current();
          return;
        }
        const now = Date.now();
        const prevTap = lastTapRef.current;
        if (
          now - prevTap.at < 300 &&
          Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 36
        ) {
          if (singleTapTimerRef.current !== null) {
            window.clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = null;
          }
          lastTapRef.current = {at: 0, x: 0, y: 0};
          if (zoom > 1.05) {
            setZoom(1);
            setPan({x: 0, y: 0});
          } else {
            const rect = stageRef.current.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            const targetZoom = 2.5;
            const u = (e.clientX - cx - pan.x) / zoom;
            const v = (e.clientY - cy - pan.y) / zoom;
            setZoom(targetZoom);
            setPan(
              clampPan(e.clientX - cx - u * targetZoom, e.clientY - cy - v * targetZoom, targetZoom)
            );
          }
        } else {
          lastTapRef.current = {at: now, x: e.clientX, y: e.clientY};
          if (onPhotoTapRef.current) {
            if (singleTapTimerRef.current !== null) {
              window.clearTimeout(singleTapTimerRef.current);
            }
            singleTapTimerRef.current = window.setTimeout(() => {
              singleTapTimerRef.current = null;
              onPhotoTapRef.current?.();
            }, 230);
          }
        }
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!src) return;
    e.preventDefault();
    const rect = stageRef.current?.getBoundingClientRect();
    const nextZoom = Math.max(1, Math.min(6, zoom * (e.deltaY < 0 ? 1.2 : 0.83)));
    if (nextZoom <= 1.02) {
      setZoom(1);
      setPan({x: 0, y: 0});
      return;
    }
    if (rect) {
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const u = (e.clientX - cx - pan.x) / zoom;
      const v = (e.clientY - cy - pan.y) / zoom;
      setZoom(nextZoom);
      setPan(
        clampPan(e.clientX - cx - u * nextZoom, e.clientY - cy - v * nextZoom, nextZoom)
      );
    } else {
      applyButtonZoom(nextZoom);
    }
  };

  return (
    <div
      ref={stageRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      className={`relative w-full ${fullscreen ? 'h-full rounded-none border-0 bg-black' : `${stageClassName} rounded-xl bg-slate-950 border border-slate-800`} overflow-hidden flex items-center justify-center touch-none select-none`}
    >
      {src ? (
        <div
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transformOrigin: 'center center',
            willChange: 'transform',
          }}
          className="w-full h-full flex items-center justify-center"
        >
          <img
            ref={imgRef}
            src={src}
            alt={alt}
            draggable={false}
            className="max-w-full max-h-full object-contain select-none pointer-events-none"
          />
        </div>
      ) : (
        <div className="py-12 flex flex-col items-center gap-2 text-slate-400">
          <ImageIcon className="w-10 h-10" />
          <span className="text-xs">画像データがありません</span>
        </div>
      )}

      {/* Prev / Next Navigation when unzoomed */}
      {hasPrevNext && zoom <= 1.05 && (
        <>
          {onPrev && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onPrev();
              }}
              aria-label="前の写真"
              className="absolute left-2 top-1/2 -translate-y-1/2 z-20 h-9 w-9 rounded-full bg-black/65 hover:bg-black/85 text-white border border-white/20 flex items-center justify-center"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          {onNext && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onNext();
              }}
              aria-label="次の写真"
              className="absolute right-2 top-1/2 -translate-y-1/2 z-20 h-9 w-9 rounded-full bg-black/65 hover:bg-black/85 text-white border border-white/20 flex items-center justify-center"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
        </>
      )}

      {/* Zoom Controls */}
      {src && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute right-2 bottom-2 z-20 flex items-center gap-1 rounded-xl bg-slate-900/90 border border-slate-700 p-1 shadow-xl"
        >
          <button
            type="button"
            disabled={zoom <= 1.02}
            onClick={() => applyButtonZoom(zoom / 1.35)}
            aria-label="写真を縮小"
            className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white flex items-center justify-center"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({x: 0, y: 0});
            }}
            title="100%へリセット"
            className="h-8 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-mono font-bold text-amber-300 flex items-center gap-1"
          >
            {zoom > 1.02 && <RotateCcw className="w-3 h-3" />}
            <span>{Math.round(zoom * 100)}%</span>
          </button>
          <button
            type="button"
            disabled={zoom >= 6}
            onClick={() => applyButtonZoom(zoom * 1.35)}
            aria-label="写真を拡大"
            className="w-8 h-8 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-40 text-slate-950 flex items-center justify-center"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Hint badge */}
      {src && zoom <= 1.02 && (
        <div className="pointer-events-none absolute left-2 bottom-2 z-10 px-2 py-0.5 rounded bg-black/60 text-[10px] text-slate-300">
          {onPhotoTap
            ? fullscreen
              ? '写真タップで戻る · ピンチ/ダブルタップで拡大'
              : '写真タップで全画面 · ピンチ/ダブルタップで拡大'
            : '2本指ピンチ / ダブルタップで拡大'}
        </div>
      )}
    </div>
  );
};
