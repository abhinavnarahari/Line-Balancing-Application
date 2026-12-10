import { AlertTriangle, RotateCw } from "lucide-react";

interface LoadErrorPanelProps {
  /** What failed to load, e.g. "sizes". */
  what: string;
  message: string;
  onRetry: () => void;
}

/**
 * Shown instead of an empty list when the data could not be loaded, so a failed load is never mistaken
 * for "nothing exists yet" (which would invite duplicate data entry).
 */
export function LoadErrorPanel({ what, message, onRetry }: LoadErrorPanelProps) {
  return (
    <div role="alert" className="m-4 p-5 bg-rose-50 border border-rose-200 rounded-2xl flex flex-col sm:flex-row sm:items-center gap-4">
      <AlertTriangle className="w-6 h-6 text-rose-600 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-bold text-rose-900">The {what} could not be loaded</p>
        <p className="text-xs text-rose-800 mt-0.5">{message}. Retry before adding or importing records, so nothing is entered twice.</p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="h-9 px-4 inline-flex items-center gap-1.5 rounded-xl bg-white border border-rose-300 text-xs font-bold text-rose-800 hover:bg-rose-100 cursor-pointer shrink-0"
      >
        <RotateCw className="w-3.5 h-3.5" /> Retry
      </button>
    </div>
  );
}
