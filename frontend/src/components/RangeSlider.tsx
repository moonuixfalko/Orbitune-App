import type { CSSProperties, InputHTMLAttributes } from 'react';
import { useEffect, useRef } from 'react';

interface RangeSliderProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  id: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  onValueChange: (next: number) => void;
  fillColor?: string;
  valueText?: string;
}

export function RangeSlider({
  id,
  min,
  max,
  step = 0.01,
  value,
  onValueChange,
  fillColor = '#9c5c14',
  valueText,
  className = '',
  style,
  ...rest
}: RangeSliderProps) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty('--attr-min', String(min));
    el.style.setProperty('--attr-max', String(max));
    el.style.setProperty('--control-value', String(value));
  }, [min, max, value]);

  const mergedStyle: CSSProperties = {
    ...style,
    ['--slider-fill-color' as string]: fillColor,
  };

  return (
    <input
      ref={ref}
      id={id}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      aria-valuetext={valueText}
      onChange={(e) => onValueChange(parseFloat(e.target.value))}
      className={`orbitune-slider ${className}`}
      style={mergedStyle}
      {...rest}
    />
  );
}
