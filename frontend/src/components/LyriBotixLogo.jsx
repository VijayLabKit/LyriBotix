import { useState } from "react";

export function LyriBotixLogo({ size = "md", showSub = false, onClick }) {
  const iconSize = size === "lg" ? 48 : size === "sm" ? 32 : 36;
  const sizeClass = size === "lg" ? "lg" : size === "sm" ? "sm" : "md";
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <div
      className={`logo${onClick ? " clickable" : ""}`}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => (e.key === "Enter" || e.key === " ") && onClick() : undefined}
    >
      {!imageFailed && (
        <img
          className={`logo-mark ${sizeClass}`}
          src="/logo-mark.png"
          alt=""
          width={iconSize}
          height={iconSize}
          onError={() => setImageFailed(true)}
        />
      )}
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
