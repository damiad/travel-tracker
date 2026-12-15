import { useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  Copy,
  FileArchive,
  FolderOpen,
  ImagePlus,
  Loader2,
  ShieldCheck,
  Smartphone,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type { ProcessingProgress } from '../types';

interface DropZoneProps {
  onFilesSelected: (files: File[]) => void;
  onTextImported: (text: string) => void;
  onCancelProcessing: () => void;
  progress: ProcessingProgress;
}

interface DirectoryHandleLike {
  values: () => AsyncIterable<FileHandleLike | DirectoryHandleLike>;
  kind: 'directory';
}

interface FileHandleLike {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
}

const IMAGE_EXT_RE = /\.(jpe?g|heic|heif|png|webp|tiff?)$/i;

async function collectFilesFromDirectory(
  dir: DirectoryHandleLike,
  out: File[] = [],
  depth = 0,
): Promise<File[]> {
  if (depth > 8) return out;
  for await (const entry of dir.values()) {
    if (entry.kind === 'file') {
      if (IMAGE_EXT_RE.test(entry.name)) {
        try {
          out.push(await entry.getFile());
        } catch {
          // Skip unreadable files
        }
      }
    } else if (entry.kind === 'directory') {
      await collectFilesFromDirectory(entry, out, depth + 1);
    }
  }
  return out;
}

export function DropZone({
  onFilesSelected,
  onTextImported,
  onCancelProcessing,
  progress,
}: DropZoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [isReadingDir, setIsReadingDir] = useState(false);
  const [showTimelineGuide, setShowTimelineGuide] = useState(false);
  const [showGallerySync, setShowGallerySync] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [copiedSyncUrl, setCopiedSyncUrl] = useState(false);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const syncBaseUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'https://damiad.github.io/travel-tracker/#import=';
    return `${window.location.origin}${window.location.pathname}#import=`;
  }, []);

  const handleCopySyncUrl = async () => {
    try {
      await navigator.clipboard.writeText(syncBaseUrl);
      setCopiedSyncUrl(true);
      window.setTimeout(() => setCopiedSyncUrl(false), 2000);
    } catch {
      // Ignore
    }
  };

  const supportsDesktopFolder = useMemo(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    if (isMobile) return false;
    const input = document.createElement('input');
    return 'showDirectoryPicker' in window || 'webkitdirectory' in input;
  }, []);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    onFilesSelected(Array.from(fileList));
  };

  const handleFolderClick = async () => {
    const picker = (
      window as unknown as { showDirectoryPicker?: () => Promise<DirectoryHandleLike> }
    ).showDirectoryPicker;

    if (typeof picker === 'function') {
      try {
        const dirHandle = await picker();
        setIsReadingDir(true);
        const files = await collectFilesFromDirectory(dirHandle);
        setIsReadingDir(false);
        if (files.length > 0) {
          onFilesSelected(files);
        }
      } catch (err) {
        setIsReadingDir(false);
        // User pressed Cancel / Back — do nothing
        if (err instanceof Error && err.name === 'AbortError') return;
      }
      return;
    }

    folderInputRef.current?.click();
  };

  const handlePasteClipboard = async () => {
    setPasteError(null);
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setPasteError('Clipboard is empty. Paste into the box below instead.');
        return;
      }
      onTextImported(text);
    } catch {
      setPasteError('Browser blocked direct clipboard read — paste into the box below.');
    }
  };

  const handlePasteSubmit = () => {
    setPasteError(null);
    if (!pasteText.trim()) {
      setPasteError('Paste lines or JSON from your Apple Shortcut first.');
      return;
    }
    onTextImported(pasteText);
    setPasteText('');
  };

  const pct =
    progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0;
  const busy = progress.isProcessing || isReadingDir;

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
            Upload Google Maps Timeline (.json), Visited Map (.zip), or photos
          </div>
          <p className="text-xs text-slate-400">
            Upload <code className="text-slate-200">location-history.json</code> /{' '}
            <code className="text-slate-200">Timeline.json</code> from Google Maps for{' '}
            <strong className="text-slate-200">every repeat visit in exact order</strong> — or
            upload a Visited Map <code className="text-slate-200">.zip</code> or photos.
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
            onClick={() => zipInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 shadow-sm transition hover:bg-sky-400 disabled:opacity-50 cursor-pointer"
          >
            <FileArchive className="h-3.5 w-3.5" />
            Upload Timeline (.json) / ZIP
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => setShowTimelineGuide((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
          >
            <Smartphone className="h-3.5 w-3.5 text-emerald-400" />
            iPhone Timeline Export
            {showTimelineGuide ? (
              <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            )}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            Select Photos
          </button>

          {supportsDesktopFolder && (
            <button
              type="button"
              disabled={busy}
              onClick={handleFolderClick}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Select Folder
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => setShowGallerySync((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
          >
            <Smartphone className="h-3.5 w-3.5 text-sky-400" />
            Shortcut Sync
            {showGallerySync ? (
              <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            )}
          </button>
        </div>
      </div>

      {/* Collapsible Google Maps Timeline iPhone export guide */}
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
              to <strong>Files</strong>, then tap <strong>Upload Timeline (.json) / ZIP</strong>{' '}
              above.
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

      {/* Collapsible Full iPhone Gallery Sync (1-Tap Apple Shortcut + Auto-Open URL) */}
      {showGallerySync && (
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3 text-xs">
          <div className="space-y-1">
            <div className="font-semibold text-slate-100">
              1-Tap iPhone Sync (Set up once, tap 1 icon anytime)
            </div>
            <p className="text-slate-400 leading-relaxed">
              Create this 4-step Apple Shortcut once and add it to your Home Screen. When you tap
              it, it reads all your photos&apos; GPS &amp; dates automatically and opens this page
              with your full map &amp; cities loaded — no selecting picture-by-picture, nothing
              sent to any server.
            </p>
          </div>

          <ol className="list-decimal list-inside space-y-1.5 text-slate-300">
            <li>
              Open Apple <strong>Shortcuts</strong> → tap <strong>+</strong> → add{' '}
              <strong>Find Photos</strong> (optional: filter by Date Taken, e.g. last 2 years).
            </li>
            <li>
              Add <strong>Repeat with Each</strong> photo → inside it add <strong>Text</strong>:{' '}
              <code className="rounded bg-slate-800 px-1.5 py-0.5 text-sky-300">
                Repeat Item (Latitude),Repeat Item (Longitude),Repeat Item (Date Taken → ISO 8601)
              </code>
            </li>
            <li>
              After the loop, add <strong>Combine Text</strong> (Custom separator:{' '}
              <code className="rounded bg-slate-800 px-1 text-sky-300">;</code>) →{' '}
              <strong>URL Encode</strong>.
            </li>
            <li>
              Add <strong>Open URLs</strong> with:{' '}
              <code className="rounded bg-slate-800 px-1.5 py-0.5 text-sky-300 break-all">
                {syncBaseUrl}
              </code>
              followed by <strong>URL Encoded Text</strong>.
            </li>
          </ol>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleCopySyncUrl}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 cursor-pointer"
            >
              {copiedSyncUrl ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedSyncUrl ? 'Copied Sync URL!' : 'Copy Sync URL'}
            </button>
            <button
              type="button"
              onClick={handlePasteClipboard}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 cursor-pointer"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              Paste from Clipboard
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={2}
              placeholder="Or paste here: 48.8566, 2.3522, 2025-06-12"
              className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={handlePasteSubmit}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 cursor-pointer shrink-0"
            >
              Load Data
            </button>
          </div>

          {pasteError && <p className="text-rose-400">{pasteError}</p>}
        </div>
      )}

      {/* Use sr-only instead of hidden so mobile Safari fires change events reliably */}
      <input
        ref={zipInputRef}
        type="file"
        multiple
        accept=".json,.zip,.csv,application/json,application/zip,application/x-zip-compressed,text/csv"
        className="sr-only"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,.heic,.heif"
        className="sr-only"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        // @ts-expect-error webkitdirectory is supported by desktop browsers
        webkitdirectory=""
        directory=""
        className="sr-only"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {isReadingDir && (
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
          Reading folder contents…
        </div>
      )}

      {progress.isProcessing && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
              Scanning EXIF metadata… ({progress.processed} / {progress.total})
            </span>
            <div className="flex items-center gap-3">
              <span>
                {progress.withGps} with GPS · {pct}%
              </span>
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
