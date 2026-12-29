import { useApp } from "../hooks/useApp";

export default function ConfirmDialog() {
  const { confirmState, closeConfirm } = useApp();
  if (!confirmState) return null;

  return (
    <div
      className="modal-backdrop"
      onClick={() => closeConfirm(false)}
      role="presentation"
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && closeConfirm(false)}
        tabIndex={-1}
      >
        <h3 id="confirm-title" className="modal-title">{confirmState.title}</h3>
        {confirmState.message && <p className="sub-title">{confirmState.message}</p>}
        <div className="modal-actions">
          <button className="btn btn-secondary" onClick={() => closeConfirm(false)}>
            {confirmState.cancelLabel}
          </button>
          <button
            className={`btn ${confirmState.danger ? "btn-secondary" : "btn-accent"}`}
            style={confirmState.danger ? { color: "#f0a4a4" } : undefined}
            onClick={() => closeConfirm(true)}
          >
            {confirmState.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
