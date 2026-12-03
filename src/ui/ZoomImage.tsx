/** Zoom (wheel / pinch / buttons) and pan (drag) for a single image. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconButton } from './components';

export function ZoomImage({ src, alt, className = '' }: { src?: string; alt: string; className?: string }) {
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const pinch = useRef<{ d: number; s: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const reset = useCallback(() => { setScale(1); setPos({ x: 0, y: 0 }); }, []);
  useEffect(reset, [src, reset]);

  const zoom = (f: number) => setScale((s) => {
    const n = Math.min(8, Math.max(1, s * f));
    if (n === 1) setPos({ x: 0, y: 0 });
    return n;
  });

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  return (
    <div className={`relative select-none overflow-hidden bg-black ${className}`}>
      <div
        ref={box}
        className="flex h-full w-full touch-none items-center justify-center"
        style={{ cursor: scale > 1 ? (drag.current ? 'grabbing' : 'grab') : 'zoom-in' }}
        onDoubleClick={() => (scale > 1 ? reset() : setScale(2.5))}
        onPointerDown={(e) => {
          (e.target as Element).setPointerCapture?.(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
        }}
        onPointerMove={(e) => {
          if (!drag.current || scale === 1 || pinch.current) return;
          setPos({ x: drag.current.px + (e.clientX - drag.current.x) / scale, y: drag.current.py + (e.clientY - drag.current.y) / scale });
        }}
        onPointerUp={() => { drag.current = null; }}
        onTouchMove={(e) => {
          if (e.touches.length !== 2) return;
          const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
          if (!pinch.current) pinch.current = { d, s: scale };
          else setScale(Math.min(8, Math.max(1, (pinch.current.s * d) / pinch.current.d)));
        }}
        onTouchEnd={() => { pinch.current = null; }}
      >
        {src ? (
          <img src={src} alt={alt} draggable={false} className="max-h-full max-w-full object-contain transition-transform duration-75"
            style={{ transform: `scale(${scale}) translate(${pos.x}px, ${pos.y}px)` }} />
        ) : (
          <span className="text-sm text-muted">Loading image…</span>
        )}
      </div>
      <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-md bg-black/60 px-1 backdrop-blur">
        <IconButton icon="zoomOut" label="Zoom out" onClick={() => zoom(1 / 1.5)} disabled={scale <= 1} />
        <span className="w-12 text-center text-xs tabular-nums text-muted">{Math.round(scale * 100)}%</span>
        <IconButton icon="zoomIn" label="Zoom in" onClick={() => zoom(1.5)} disabled={scale >= 8} />
        <IconButton icon="expand" label="Fit" onClick={reset} />
      </div>
    </div>
  );
}
