export default function RangeSlider({
  value = 0,
  max = 100,
  onChange,
  className = "",
  disabled = false,
  label,
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;

  return (
    <div className={`range-wrap ${className}`}>
      <div className="range-fill" style={{ width: `${pct}%` }} />
      <input
        className="range-input accent-range"
        type="range"
        min={0}
        max={max || 1}
        step={1}
        value={Math.min(value, max || 1)}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}
