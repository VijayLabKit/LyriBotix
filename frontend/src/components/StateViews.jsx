import { AlertCircle, Inbox } from "lucide-react";

export function SkeletonRows({ count = 5 }) {
  return (
    <div aria-label="Loading" role="status">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="skeleton skeleton-row" />
      ))}
    </div>
  );
}

export function SkeletonTiles({ count = 6 }) {
  return (
    <div className="compact-scroll" aria-label="Loading" role="status">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="skeleton skeleton-tile" />
      ))}
    </div>
  );
}

export function EmptyState({ title = "Nothing here yet", message }) {
  return (
    <div className="empty-state">
      <Inbox size={28} color="var(--text-secondary)" />
      <div className="row-title">{title}</div>
      {message && <div className="sub-title">{message}</div>}
    </div>
  );
}

export function ErrorState({ message = "Something went wrong.", onRetry }) {
  return (
    <div className="error-state">
      <AlertCircle size={28} />
      <div className="row-title">{message}</div>
      {onRetry && (
        <button className="btn btn-secondary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
