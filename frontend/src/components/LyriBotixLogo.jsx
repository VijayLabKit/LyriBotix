export function LyriBotixLogo({ size = "md", showSub = false, onClick }) {
  const iconSize = size === "lg" ? 48 : size === "sm" ? 32 : 36;
  const sizeClass = size === "lg" ? "lg" : size === "sm" ? "sm" : "md";

  return (
    <div
      className={`logo${onClick ? " clickable" : ""}`}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => (e.key === "Enter" || e.key === " ") && onClick() : undefined}
    >
      <div className={`logo-mark ${sizeClass}`}>
        <svg
          width={Math.round(iconSize * 0.64)}
          height={Math.round(iconSize * 0.64)}
          viewBox="0 0 64 64"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <path
            d="M6 32C10 32 12 24 15 24C18 24 20 40 23 40C26 40 28 27 31 27C34 27 36 37 39 37C42 37 44 25 47 25C50 25 52 39 55 39C57 39 59 32 62 32"
            stroke="#FFFFFF"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.9"
          />
          <path
            d="M26 20C26 19.45 26.45 19 27 19L41 16.5C41.55 16.4 42 16.85 42 17.4V36.5C40.6 35.6 38.9 35 37 35C33.13 35 30 37.69 30 41C30 44.31 33.13 47 37 47C40.87 47 44 44.31 44 41V23.5L28 26.2V41.5C26.6 40.6 24.9 40 23 40C19.13 40 16 42.69 16 46C16 49.31 19.13 52 23 52C26.87 52 30 49.31 30 46V20H26Z"
            fill="#FFFFFF"
          />
        </svg>
      </div>
      <div>
        <div className={`wordmark logo-text ${sizeClass}`}>LYRIBOTIX</div>
        {showSub && (
          <div className="sub-title logo-sub">
            AI MUSIC &amp; MOOD INTELLIGENCE
          </div>
        )}
      </div>
    </div>
  );
}

export default LyriBotixLogo;
