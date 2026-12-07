/**
 * 可拖动滑块（进度条/音量条通用）：Pointer Events 实现拖动 + 点击跳转。
 */
import { useCallback, useRef, useState } from 'react';

interface SliderProps {
  /** 0-1 */
  value: number;
  onChange: (value01: number) => void;
  /** 拖动结束（用于 seek 提交）；不传则每帧提交 */
  onCommit?: (value01: number) => void;
  disabled?: boolean;
  ariaLabel: string;
  fillClassName?: string;
  trackClassName?: string;
}

export function Slider({ value, onChange, onCommit, disabled, ariaLabel, fillClassName, trackClassName }: SliderProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [dragValue, setDragValue] = useState(0);

  const valueFromEvent = useCallback(
    (clientX: number): number => {
      const el = ref.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0) return 0;
      return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    },
    [],
  );

  const displayValue = dragging ? dragValue : value;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    const v = valueFromEvent(e.clientX);
    setDragging(true);
    setDragValue(v);
    onChange(v);
    (e.target as Element).setPointerCapture?.(e.pointerId);

    const move = (ev: PointerEvent) => {
      const nv = valueFromEvent(ev.clientX);
      setDragValue(nv);
      onChange(nv);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setDragging(false);
      const nv = valueFromEvent(ev.clientX);
      onCommit?.(nv);
      onChange(nv);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return (
    <div
      ref={ref}
      className={trackClassName === 'volume' ? 'volume-slider' : 'seek-slider'}
      onPointerDown={handlePointerDown}
      role="slider"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(displayValue * 100)}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(e) => {
        if (disabled) return;
        const step = e.shiftKey ? 0.1 : 0.02;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          const nv = Math.min(1, value + step);
          onChange(nv);
          onCommit?.(nv);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          const nv = Math.max(0, value - step);
          onChange(nv);
          onCommit?.(nv);
        }
      }}
      style={disabled ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
    >
      <div className={trackClassName === 'volume' ? 'vol-track' : 'seek-track'}>
        <div
          className={fillClassName ?? (trackClassName === 'volume' ? 'vol-fill' : 'seek-fill')}
          style={{ width: `${displayValue * 100}%` }}
        />
      </div>
      {trackClassName !== 'volume' ? (
        <div className="seek-thumb" style={{ left: `${displayValue * 100}%` }} />
      ) : null}
    </div>
  );
}