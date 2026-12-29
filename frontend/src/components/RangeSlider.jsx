export default function RangeSlider({
  value = 0,
  max = 100,
  onChange,
  variant = "accent",
  className = "",
  disabled = false,
  label,
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;

  return (
    <div className={`range-wrap ${className}`}>
      <div
        className={`range-fill${variant === "volume" ? " volume-fill" : ""}`}
        style={{ width: `${pct}%` }}
      />
      <input
        className={`range-input ${variant === "volume" ? "volume-range" : "accent-range"}`}
        type="range"
        min={0}
        max={max || 1}
        step={variant === "volume" ? 0.01 : 1}
        value={variant === "volume" ? value : Math.min(value, max || 1)}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}
