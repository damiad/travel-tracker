import { useRef, useState } from 'react';
import { FolderOpen, ImagePlus, ShieldCheck, Loader2 } from 'lucide-react';
import type { ProcessingProgress } from '../types';

interface DropZoneProps {
  onFilesSelected: (files: File[]) => void;
  progress: ProcessingProgress;
}

export function DropZone({ onFilesSelected, progress }: DropZoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    onFilesSelected(Array.from(fileList));
  };

  const pct =
    progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0;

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
      className={`rounded-2xl border-2 border-dashed p-5 transition-colors ${
        isDragging
          ? 'border-sky-400 bg-sky-500/10'
          : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
      }`}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <ImagePlus className="h-4 w-4 text-sky-400" />
            Add your iPhone or camera photos
          </div>
          <p className="text-xs text-slate-400">
            Select photos directly from your iPhone, or drop an exported folder (JPEG, HEIC, PNG).
            We read only GPS &amp; date metadata and snap each stop to the nearest major city.
          </p>
          <div className="inline-flex items-center gap-1.5 pt-1 text-[11px] text-emerald-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            100% private — processed locally in your browser, nothing is uploaded
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={progress.isProcessing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 shadow-sm transition hover:bg-sky-400 disabled:opacity-50 cursor-pointer"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            Select Photos
          </button>
          <button
            type="button"
            disabled={progress.isProcessing}
            onClick={() => folderInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Select Folder
          </button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,.heic,.heif"
        className="hidden"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        // @ts-expect-error webkitdirectory is supported by modern browsers
        webkitdirectory=""
        directory=""
        className="hidden"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {progress.isProcessing && (
        <div className="mt-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
              Scanning EXIF metadata… ({progress.processed} / {progress.total})
            </span>
            <span>
              {progress.withGps} with GPS · {pct}%
            </span>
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
