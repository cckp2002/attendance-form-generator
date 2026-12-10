import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

export interface PadHandle {
  clear(): void;
  isEmpty(): boolean;
  /** 서명이 있는 부분만 잘라 투명 배경 PNG로 내보낸다 */
  toPng(): string | null;
}

export const SignaturePad = forwardRef<PadHandle, { label: string; onChange?: (empty: boolean) => void }>(function SignaturePad({ label, onChange }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);
  const emptyRef = useRef(true);

  const ctx = () => canvas.current!.getContext('2d')!;

  useEffect(() => {
    const c = canvas.current!;
    c.width = 900;
    c.height = 360;
    const g = ctx();
    g.lineWidth = 6;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = '#0b1f5c';
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 900, y: ((e.clientY - r.top) / r.height) * 360 };
  };
  const mark = (v: boolean) => {
    emptyRef.current = v;
    setEmpty(v);
    onChange?.(v);
  };

  useImperativeHandle(ref, () => ({
    clear() {
      ctx().clearRect(0, 0, 900, 360);
      mark(true);
    },
    isEmpty: () => emptyRef.current,
    toPng() {
      if (emptyRef.current) return null;
      const g = ctx();
      const { data } = g.getImageData(0, 0, 900, 360);
      let x0 = 900, y0 = 360, x1 = 0, y1 = 0;
      for (let y = 0; y < 360; y++) for (let x = 0; x < 900; x++) if (data[(y * 900 + x) * 4 + 3] > 0) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      const pad = 8;
      x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(899, x1 + pad); y1 = Math.min(359, y1 + pad);
      const out = document.createElement('canvas');
      out.width = x1 - x0 + 1;
      out.height = y1 - y0 + 1;
      out.getContext('2d')!.drawImage(canvas.current!, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
      return out.toDataURL('image/png');
    },
  }));

  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b>{label}</b>
        <button type="button" className="btn sm" onClick={() => { ctx().clearRect(0, 0, 900, 360); mark(true); }} disabled={empty}>지우고 다시 쓰기</button>
      </div>
      <canvas
        ref={canvas}
        aria-label={`${label} 서명 칸`}
        style={{ width: '100%', aspectRatio: '900 / 360', background: '#fff', border: '2px dashed #9fb3c8', borderRadius: 10, touchAction: 'none', cursor: 'crosshair', marginTop: 6 }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; last.current = pos(e); const g = ctx(); g.beginPath(); g.arc(last.current.x, last.current.y, 3, 0, 7); g.fillStyle = '#0b1f5c'; g.fill(); mark(false); }}
        onPointerMove={(e) => {
          if (!drawing.current || !last.current) return;
          const p = pos(e);
          const g = ctx();
          g.beginPath(); g.moveTo(last.current.x, last.current.y); g.lineTo(p.x, p.y); g.stroke();
          last.current = p;
        }}
        onPointerUp={() => { drawing.current = false; last.current = null; }}
        onPointerCancel={() => { drawing.current = false; last.current = null; }}
      />
      {empty && <div className="muted small">손가락이나 마우스로 위 칸에 서명하세요.</div>}
    </div>
  );
});
