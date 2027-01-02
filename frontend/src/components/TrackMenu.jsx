import { useEffect, useRef, useState } from "react";
import { MoreVertical } from "lucide-react";
import useOverlayBack from "../hooks/useOverlayBack";

export default function TrackMenu({ items, label = "More options" }) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef(null);
  useOverlayBack(open, setOpen);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e) => {
      if (!anchorRef.current?.contains(e.target)) setOpen(false);
    };
    const onKeyDown = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="menu-anchor" ref={anchorRef}>
      <button
        className="btn-icon"
        aria-label={label}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <MoreVertical size={18} />
      </button>
      {open && (
        <div className="popover-menu" role="menu" onClick={(e) => e.stopPropagation()}>
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                role="menuitem"
                className={item.danger ? "danger" : undefined}
                onClick={() => {
                  setOpen(false);
                  item.onClick?.();
                }}
              >
                {Icon && <Icon size={16} />}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
