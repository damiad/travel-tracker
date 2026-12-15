import { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FileArchive,
  Loader2,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import type { ProcessingProgress } from '../types';

interface DropZoneProps {
  onFilesSelected: (files: File[]) => void;
  onTextImported?: (text: string) => void;
  onCancelProcessing: () => void;
  progress: ProcessingProgress;
}

export function DropZone({
  onFilesSelected,
  onCancelProcessing,
  progress,
}: DropZoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [showTimelineGuide, setShowTimelineGuide] = useState(false);
  const timelineInputRef = useRef<HTMLInputElement | null>(null);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    onFilesSelected(Array.from(fileList));
  };

  const pct =
    progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0;
  const busy = progress.isProcessing;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        handleFiles(e.dataTransfer.files);
      }}
      className={`rounded-2xl border-2 border-dashed p-5 transition-colors space-y-4 ${
        isDragging
          ? 'border-sky-400 bg-sky-500/10'
          : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
      }`}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <FileArchive className="h-4 w-4 text-sky-400" />
            Upload Google Maps Timeline (.json)
          </div>
          <p className="text-xs text-slate-400">
            Upload <code className="text-slate-200">location-history.json</code> or{' '}
            <code className="text-slate-200">Timeline.json</code> from Google Maps for{' '}
            <strong className="text-slate-200">every repeat visit in exact chronological order</strong>.
          </p>
          <div className="inline-flex items-center gap-1.5 pt-1 text-[11px] text-emerald-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            100% private — processed locally in your browser, nothing is uploaded
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={() => timelineInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-xs font-semibold text-slate-950 shadow-sm transition hover:bg-sky-400 disabled:opacity-50 cursor-pointer"
          >
            <FileArchive className="h-3.5 w-3.5" />
            Upload Google Timeline
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => setShowTimelineGuide((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
          >
            <Smartphone className="h-3.5 w-3.5 text-emerald-400" />
            iPhone Export Guide
            {showTimelineGuide ? (
              <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            )}
          </button>
        </div>
      </div>

      {showTimelineGuide && (
        <div className="rounded-xl border border-emerald-500/25 bg-slate-950/70 p-4 space-y-2.5 text-xs">
          <div className="font-semibold text-slate-100">
            Export Google Maps Timeline on iPhone (takes ~10 seconds)
          </div>
          <ol className="list-decimal list-inside space-y-1.5 text-slate-300">
            <li>
              Open <strong>Google Maps</strong> on your iPhone → tap your{' '}
              <strong>profile picture</strong> (top right) → <strong>Your Timeline</strong>.
            </li>
            <li>
              Tap <strong>⋯</strong> (top right) → <strong>Location &amp; privacy settings</strong>.
            </li>
            <li>
              Scroll down and tap <strong>Export Timeline data</strong> → save{' '}
              <code className="rounded bg-slate-800 px-1.5 py-0.5 text-emerald-300">
                location-history.json
              </code>{' '}
              to <strong>Files</strong>, then tap <strong>Upload Google Timeline</strong> above.
            </li>
          </ol>
          <p className="text-[11px] text-slate-400">
            Supports iPhone <code className="text-slate-300">location-history.json</code>, Android{' '}
            <code className="text-slate-300">Timeline.json</code>, and Google Takeout{' '}
            <code className="text-slate-300">Records.json</code> / Semantic Location History{' '}
            <code className="text-slate-300">.json</code> or <code className="text-slate-300">.zip</code>.
          </p>
        </div>
      )}

      <input
        ref={timelineInputRef}
        type="file"
        accept=".json,.zip,application/json,application/zip"
        multiple
        className="hidden"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {progress.isProcessing && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
              Processing timeline… ({progress.processed} / {progress.total})
            </span>
            <div className="flex items-center gap-3">
              <span>{pct}%</span>
              <button
                type="button"
                onClick={onCancelProcessing}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
              >
                <X className="h-3 w-3" />
                Cancel
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-sky-400 transition-all duration-150"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
