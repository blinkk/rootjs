import {
  IconAlertTriangle,
  IconArrowsLeftRight,
  IconChevronDown,
  IconChevronUp,
  IconCircleCheck,
  IconHelpCircle,
  IconLink,
  IconLinkOff,
  IconRefresh,
} from '@tabler/icons-preact';
import {useCallback, useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {
  SNAPSHOTS_DOCS_URL,
  SNAPSHOT_VIEWPORT_DIMENSIONS,
  type SnapshotViewport,
} from '../../../../../shared/snapshots.js';
import {Button} from '../../../../primitives/Button/Button.js';
import {IconButton} from '../../../../primitives/IconButton/IconButton.js';
import {SegmentedControl} from '../../../../primitives/SegmentedControl/SegmentedControl.js';
import {Select} from '../../../../primitives/Select/Select.js';
import {Spinner} from '../../../../primitives/Spinner/Spinner.js';
import {Tooltip} from '../../../../primitives/Tooltip/Tooltip.js';
import {cn} from '../../../../utils/classes.js';
import {buildVersionPreviewUrl, splitDocId} from '../../snapshots-utils.js';
import {
  computeVisualDiff,
  type VisualDiffRegion,
  type VisualDiffRegionKind,
  type VisualDiffResult,
} from '../../visual-diff.js';

export type VisualDiffMode = 'side-by-side' | 'swipe' | 'highlights' | 'live';

export interface VisualDiffViewerProps {
  /** Additional classes for the root container. */
  className?: string;
  /** Left (before) document version target. */
  left: {docId: string; versionId: string | 'draft' | 'published'};
  /** Right (after) document version target. */
  right: {docId: string; versionId: string | 'draft' | 'published'};
  /** Enabled locales for the doc; shows a locale picker when more than one. */
  locales?: string[];
  /** Labels for the left/right panes, defaulting to `docId@versionId`. */
  leftLabel?: string;
  rightLabel?: string;
  /** When true (e.g. on multi-doc ReleasePage), waits for user click before loading iframes. */
  deferLoad?: boolean;
}

const MODE_OPTIONS: Array<{value: VisualDiffMode; label: string}> = [
  {value: 'side-by-side', label: 'Side by side'},
  {value: 'swipe', label: 'Swipe'},
  {value: 'highlights', label: 'Highlights'},
  {value: 'live', label: 'Live'},
];

const VIEWPORT_OPTIONS: Array<{value: SnapshotViewport; label: string}> = [
  {value: 'desktop', label: 'Desktop'},
  {value: 'tablet', label: 'Tablet'},
  {value: 'mobile', label: 'Mobile'},
];

const HELP_TOOLTIP_LABEL =
  'Requires preview routes to honor ?preview=true, mode=published, and version=<id> (built into createRoute). Click for docs.';

const SCROLL_VIEWPORT_STYLE = {maxHeight: '75vh'} as const;

function formatRegionKindLabel(kind: VisualDiffRegionKind): string {
  if (kind === 'added') {
    return 'Added';
  }
  if (kind === 'removed') {
    return 'Removed';
  }
  return 'Modified';
}

interface ScaledLiveIframeProps {
  url: string;
  title: string;
  viewportWidth: number;
  viewportHeight: number;
  iframeRef: {current: HTMLIFrameElement | null};
  onIframeLoad: () => void;
}

/**
 * Renders a live preview `<iframe>` at its true device resolution
 * (`viewportWidth x viewportHeight` CSS pixels) and scales it down with CSS
 * `transform: scale(...)` to fit the available column width, matching the doc
 * editor's device preview behavior.
 */
function ScaledLiveIframe(props: ScaledLiveIframeProps) {
  const {url, title, viewportWidth, viewportHeight, iframeRef, onIframeLoad} =
    props;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [availableWidth, setAvailableWidth] = useState<number>(0);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) {
      return;
    }
    const updateWidth = () => {
      const next = el.clientWidth;
      if (next > 0) {
        setAvailableWidth(next);
      }
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      updateWidth();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);

  const scale =
    availableWidth > 0 ? Math.min(1, availableWidth / viewportWidth) : 1;
  const scaledWidth = Math.max(1, Math.round(viewportWidth * scale));
  const scaledHeight = Math.max(1, Math.round(viewportHeight * scale));

  return (
    <div
      ref={hostRef}
      className="VisualDiffViewer__liveScaleHost flex w-full justify-center"
    >
      <div
        className="VisualDiffViewer__liveScaleWrap relative overflow-hidden rounded-sm border border-border bg-surface shadow-xs"
        style={{
          width: `${scaledWidth}px`,
          height: `${scaledHeight}px`,
        }}
      >
        <iframe
          ref={iframeRef}
          src={url}
          title={title}
          onLoad={onIframeLoad}
          className="VisualDiffViewer__iframe block border-0 bg-surface"
          style={{
            width: `${viewportWidth}px`,
            height: `${viewportHeight}px`,
            maxWidth: 'none',
            transform: `scale(${scale})`,
            transformOrigin: '0 0',
          }}
        />
      </div>
    </div>
  );
}

/**
 * Compares two document preview versions visually using rasterized screenshots
 * (side-by-side, swipe slider, shift-tolerant module highlights) or true-scale
 * live iframes.
 */
export function VisualDiffViewer(props: VisualDiffViewerProps) {
  const [mode, setMode] = useState<VisualDiffMode>('side-by-side');
  const [viewport, setViewport] = useState<SnapshotViewport>('desktop');
  const [selectedLocale, setSelectedLocale] = useState<string>('');
  const [sliderPos, setSliderPos] = useState<number>(50);
  const [syncScroll, setSyncScroll] = useState<boolean>(true);
  const [activeRegionIndex, setActiveRegionIndex] = useState<number>(0);
  const [hasLoaded, setHasLoaded] = useState<boolean>(!props.deferLoad);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VisualDiffResult | null>(null);

  const resultRef = useRef<VisualDiffResult | null>(null);
  const captureSeqRef = useRef(0);
  const capturedKeyRef = useRef<string>('');

  // Side-by-side image scroll sync refs.
  const leftPaneScrollRef = useRef<HTMLDivElement | null>(null);
  const rightPaneScrollRef = useRef<HTMLDivElement | null>(null);
  const paneSyncLockRef = useRef<'left' | 'right' | null>(null);
  const paneScrollOffsetRef = useRef<number>(0);

  // Live iframe scroll sync refs.
  const leftLiveIframeRef = useRef<HTMLIFrameElement | null>(null);
  const rightLiveIframeRef = useRef<HTMLIFrameElement | null>(null);
  const liveSyncLockRef = useRef<'left' | 'right' | null>(null);
  const liveScrollOffsetRef = useRef<number>(0);
  const syncScrollRef = useRef<boolean>(syncScroll);
  syncScrollRef.current = syncScroll;
  const liveCleanupRef = useRef<{left?: () => void; right?: () => void}>({});

  // Highlights view region jump refs.
  const highlightsScrollRef = useRef<HTMLDivElement | null>(null);
  const regionElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());

  const leftLabel =
    props.leftLabel || `${props.left.docId}@${props.left.versionId}`;
  const rightLabel =
    props.rightLabel || `${props.right.docId}@${props.right.versionId}`;

  const defaultLocale =
    typeof window !== 'undefined'
      ? window.__ROOT_CTX?.rootConfig?.i18n?.defaultLocale || ''
      : '';

  const localeOptions = useMemo(() => {
    const locales = props.locales || [];
    if (locales.length <= 1) {
      return [];
    }
    return [
      {
        value: '',
        label: defaultLocale ? `Default (${defaultLocale})` : 'Default',
      },
      ...locales.map((locale) => ({value: locale, label: locale})),
    ];
  }, [props.locales, defaultLocale]);

  const effectiveLocale =
    props.locales && props.locales.includes(selectedLocale)
      ? selectedLocale
      : '';

  const leftUrl = useMemo(() => {
    const {collectionId, slug} = splitDocId(props.left.docId);
    if (!collectionId || !slug) {
      return '';
    }
    return buildVersionPreviewUrl({
      collectionId,
      slug,
      versionId: props.left.versionId,
      locale: effectiveLocale || undefined,
    });
  }, [props.left.docId, props.left.versionId, effectiveLocale]);

  const rightUrl = useMemo(() => {
    const {collectionId, slug} = splitDocId(props.right.docId);
    if (!collectionId || !slug) {
      return '';
    }
    return buildVersionPreviewUrl({
      collectionId,
      slug,
      versionId: props.right.versionId,
      locale: effectiveLocale || undefined,
    });
  }, [props.right.docId, props.right.versionId, effectiveLocale]);

  const captureKey = useMemo(
    () => (leftUrl && rightUrl ? `${leftUrl}\0${rightUrl}\0${viewport}` : ''),
    [leftUrl, rightUrl, viewport]
  );

  const disposeResult = useCallback(() => {
    if (resultRef.current) {
      resultRef.current.dispose();
      resultRef.current = null;
    }
  }, []);

  const runCapture = useCallback(
    async (options?: {forceRefresh?: boolean}) => {
      if (!leftUrl || !rightUrl) {
        disposeResult();
        capturedKeyRef.current = '';
        setResult(null);
        setError('Preview URL is not configured for this document.');
        setLoading(false);
        return;
      }
      const seq = ++captureSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const next = await computeVisualDiff({
          leftUrl,
          rightUrl,
          viewport,
          forceRefresh: options?.forceRefresh,
        });
        if (seq !== captureSeqRef.current) {
          next.dispose();
          return;
        }
        disposeResult();
        resultRef.current = next;
        capturedKeyRef.current = `${leftUrl}\0${rightUrl}\0${viewport}`;
        paneScrollOffsetRef.current = 0;
        setActiveRegionIndex(0);
        setResult(next);
      } catch (err) {
        if (seq !== captureSeqRef.current) {
          return;
        }
        capturedKeyRef.current = '';
        setError(
          err instanceof Error ? err.message : 'Failed to capture visual diff.'
        );
      } finally {
        if (seq === captureSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [leftUrl, rightUrl, viewport, disposeResult]
  );

  useEffect(() => {
    if (!props.deferLoad) {
      setHasLoaded(true);
    }
  }, [props.deferLoad]);

  // Only capture when `(leftUrl, rightUrl, viewport)` has not yet been loaded
  // for this viewer; switching between Side-by-side / Swipe / Highlights / Live
  // reuses the already-captured result without reloading previews.
  useEffect(() => {
    if (!hasLoaded || mode === 'live') {
      return;
    }
    if (
      captureKey &&
      capturedKeyRef.current === captureKey &&
      resultRef.current
    ) {
      return;
    }
    void runCapture();
  }, [hasLoaded, mode, captureKey, runCapture]);

  useEffect(() => {
    return () => {
      captureSeqRef.current += 1;
      liveCleanupRef.current.left?.();
      liveCleanupRef.current.right?.();
      disposeResult();
    };
  }, [disposeResult]);

  const handleToggleSyncScroll = useCallback(() => {
    setSyncScroll((prev) => {
      const next = !prev;
      if (next) {
        // Preserve any manual vertical alignment offset the user set while unlocked.
        if (leftPaneScrollRef.current && rightPaneScrollRef.current) {
          paneScrollOffsetRef.current =
            rightPaneScrollRef.current.scrollTop -
            leftPaneScrollRef.current.scrollTop;
        }
        try {
          const leftWin = leftLiveIframeRef.current?.contentWindow;
          const rightWin = rightLiveIframeRef.current?.contentWindow;
          if (leftWin && rightWin) {
            liveScrollOffsetRef.current =
              (rightWin.scrollY || 0) - (leftWin.scrollY || 0);
          }
        } catch {
          liveScrollOffsetRef.current = 0;
        }
      }
      return next;
    });
  }, []);

  const handleSideBySideScroll = useCallback((side: 'left' | 'right') => {
    if (!syncScrollRef.current) {
      return;
    }
    if (paneSyncLockRef.current && paneSyncLockRef.current !== side) {
      return;
    }
    const source =
      side === 'left' ? leftPaneScrollRef.current : rightPaneScrollRef.current;
    const target =
      side === 'left' ? rightPaneScrollRef.current : leftPaneScrollRef.current;
    if (!source || !target) {
      return;
    }
    paneSyncLockRef.current = side;
    const targetTop =
      side === 'left'
        ? source.scrollTop + paneScrollOffsetRef.current
        : source.scrollTop - paneScrollOffsetRef.current;
    target.scrollTop = Math.max(0, targetTop);
    target.scrollLeft = source.scrollLeft;
    window.requestAnimationFrame(() => {
      if (paneSyncLockRef.current === side) {
        paneSyncLockRef.current = null;
      }
    });
  }, []);

  const bindLiveIframeScroll = useCallback((side: 'left' | 'right') => {
    liveCleanupRef.current[side]?.();
    liveCleanupRef.current[side] = undefined;

    const iframe =
      side === 'left' ? leftLiveIframeRef.current : rightLiveIframeRef.current;
    if (!iframe) {
      return;
    }
    try {
      const sourceWin = iframe.contentWindow;
      if (!sourceWin) {
        return;
      }
      // Accessing `location.href` verifies same-origin access before binding.
      void sourceWin.location.href;

      const onScroll = () => {
        if (!syncScrollRef.current) {
          return;
        }
        if (liveSyncLockRef.current && liveSyncLockRef.current !== side) {
          return;
        }
        const otherIframe =
          side === 'left'
            ? rightLiveIframeRef.current
            : leftLiveIframeRef.current;
        try {
          const targetWin = otherIframe?.contentWindow;
          if (!targetWin) {
            return;
          }
          liveSyncLockRef.current = side;
          const nextY =
            side === 'left'
              ? (sourceWin.scrollY || 0) + liveScrollOffsetRef.current
              : (sourceWin.scrollY || 0) - liveScrollOffsetRef.current;
          targetWin.scrollTo(sourceWin.scrollX || 0, Math.max(0, nextY));
          window.requestAnimationFrame(() => {
            if (liveSyncLockRef.current === side) {
              liveSyncLockRef.current = null;
            }
          });
        } catch {
          liveSyncLockRef.current = null;
        }
      };

      sourceWin.addEventListener('scroll', onScroll, {passive: true});
      liveCleanupRef.current[side] = () => {
        try {
          sourceWin.removeEventListener('scroll', onScroll);
        } catch {
          // Frame already navigated or unmounted.
        }
      };
    } catch {
      // Cross-origin custom preview URL; skip scroll listener binding.
    }
  }, []);

  const jumpToRegion = useCallback(
    (index: number) => {
      const regions = result?.regions || [];
      if (regions.length === 0) {
        return;
      }
      const wrapped =
        ((index % regions.length) + regions.length) % regions.length;
      setActiveRegionIndex(wrapped);
      const targetRegion = regions[wrapped];
      const el = regionElsRef.current.get(targetRegion.id);
      if (el) {
        el.scrollIntoView({behavior: 'smooth', block: 'center'});
      }
    },
    [result]
  );

  const vp = SNAPSHOT_VIEWPORT_DIMENSIONS[viewport];
  const regions: VisualDiffRegion[] = result?.regions || [];
  const safeActiveRegionIndex =
    regions.length > 0 ? Math.min(activeRegionIndex, regions.length - 1) : 0;
  const activeRegion = regions[safeActiveRegionIndex] || null;
  const showSyncScrollToggle = mode === 'side-by-side' || mode === 'live';

  const showPreviewModeWarning =
    !loading &&
    result &&
    !result.previewModeSupported &&
    Boolean(leftUrl && rightUrl && leftUrl !== rightUrl);

  return (
    <div
      className={cn('VisualDiffViewer flex flex-col gap-3', props.className)}
    >
      <div className="VisualDiffViewer__toolbar flex flex-wrap items-center justify-between gap-2">
        <div className="VisualDiffViewer__toolbarLeft flex flex-wrap items-center gap-2">
          <SegmentedControl
            aria-label="Visual diff view mode"
            size="xs"
            value={mode}
            onValueChange={(val) => setMode(val as VisualDiffMode)}
            data={MODE_OPTIONS}
          />
          <SegmentedControl
            aria-label="Preview viewport"
            size="xs"
            value={viewport}
            onValueChange={(val) => setViewport(val as SnapshotViewport)}
            data={VIEWPORT_OPTIONS}
          />
          {localeOptions.length > 0 && (
            <Select
              aria-label="Preview locale"
              size="xs"
              data={localeOptions}
              value={effectiveLocale}
              onValueChange={(val) => setSelectedLocale(val ?? '')}
              className="VisualDiffViewer__localeSelect"
            />
          )}
        </div>
        <div className="VisualDiffViewer__toolbarRight flex items-center gap-1.5">
          {showSyncScrollToggle && (
            <Tooltip
              label={
                syncScroll
                  ? 'Sync scroll enabled (click to scroll panes independently)'
                  : 'Sync scroll unlocked (click to lock pane scrolling together)'
              }
              placement="left"
            >
              <IconButton
                label={
                  syncScroll
                    ? 'Unlock synchronized scrolling'
                    : 'Enable synchronized scrolling'
                }
                aria-pressed={syncScroll}
                size="xs"
                variant={syncScroll ? 'blue-light' : 'default'}
                onClick={handleToggleSyncScroll}
                className="VisualDiffViewer__syncScroll"
              >
                {syncScroll ? <IconLink /> : <IconLinkOff />}
              </IconButton>
            </Tooltip>
          )}
          {mode !== 'live' && (
            <IconButton
              label="Re-capture visual diff"
              size="xs"
              variant="default"
              disabled={loading || !hasLoaded}
              onClick={() => void runCapture({forceRefresh: true})}
              className="VisualDiffViewer__refresh"
            >
              <IconRefresh />
            </IconButton>
          )}
          <Tooltip label={HELP_TOOLTIP_LABEL} placement="left">
            <a
              href={SNAPSHOTS_DOCS_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="Visual snapshots documentation"
              className="VisualDiffViewer__help inline-flex size-control-xs items-center justify-center rounded-sm text-muted transition-colors hover:bg-surface-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              <IconHelpCircle className="size-4" aria-hidden="true" />
            </a>
          </Tooltip>
        </div>
      </div>

      {showPreviewModeWarning && (
        <div
          role="status"
          className="VisualDiffViewer__warning flex flex-wrap items-center gap-2 rounded-sm border border-warning-line bg-warning-soft px-3 py-2 text-sm text-fg"
        >
          <IconAlertTriangle
            className="size-4 shrink-0 text-warning"
            aria-hidden="true"
          />
          <span className="VisualDiffViewer__warningText min-w-0 flex-1">
            Custom preview route detected: make sure your route handler supports{' '}
            <code className="font-mono text-xs">?mode=published</code> and{' '}
            <code className="font-mono text-xs">?version=&lt;id&gt;</code> (or
            uses <code className="font-mono text-xs">createRoute</code>),
            otherwise both sides may render the current draft.
          </span>
          <a
            href={SNAPSHOTS_DOCS_URL}
            target="_blank"
            rel="noreferrer"
            className="VisualDiffViewer__warningLink shrink-0 font-medium text-link underline"
          >
            Learn more
          </a>
        </div>
      )}

      {!hasLoaded && mode !== 'live' ? (
        <div className="VisualDiffViewer__deferred flex flex-col items-center justify-center gap-3 rounded-md border border-border bg-surface-hover px-4 py-10 text-center">
          <div className="VisualDiffViewer__deferredText text-sm text-muted">
            Visual diff is deferred to avoid loading multiple previews at once (
            {vp.width}×{vp.height}).
          </div>
          <Button
            variant="default"
            size="sm"
            onClick={() => setHasLoaded(true)}
          >
            Load visual diff
          </Button>
        </div>
      ) : mode === 'live' ? (
        <div className="VisualDiffViewer__live grid grid-cols-1 gap-4 md:grid-cols-2">
          {[
            {
              key: 'left' as const,
              label: leftLabel,
              url: leftUrl,
              ref: leftLiveIframeRef,
            },
            {
              key: 'right' as const,
              label: rightLabel,
              url: rightUrl,
              ref: rightLiveIframeRef,
            },
          ].map((pane) => (
            <div
              key={pane.key}
              className="VisualDiffViewer__pane flex flex-col overflow-hidden rounded-md border border-border bg-surface"
            >
              <div className="VisualDiffViewer__paneHeader flex items-center justify-between gap-2 border-b border-border bg-surface-hover px-3 py-1.5 text-xs font-medium text-muted">
                <span className="truncate">{pane.label}</span>
                <span className="shrink-0">
                  {vp.width}×{vp.height}
                </span>
              </div>
              <div className="VisualDiffViewer__liveBody flex justify-center overflow-auto bg-surface-hover p-3">
                {pane.url ? (
                  <ScaledLiveIframe
                    url={pane.url}
                    title={`Live preview: ${pane.label}`}
                    viewportWidth={vp.width}
                    viewportHeight={vp.height}
                    iframeRef={pane.ref}
                    onIframeLoad={() => bindLiveIframeScroll(pane.key)}
                  />
                ) : (
                  <div className="py-8 text-sm text-muted">
                    No preview URL configured.
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : loading ? (
        <div className="VisualDiffViewer__loading flex flex-col items-center justify-center gap-2 rounded-md border border-border bg-surface-hover px-4 py-12 text-sm text-muted">
          <Spinner size="md" label={null} />
          <span>Capturing {viewport} previews…</span>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="VisualDiffViewer__error flex flex-col items-center justify-center gap-3 rounded-md border border-danger-line bg-danger-soft px-4 py-8 text-center text-sm text-fg"
        >
          <div className="flex items-center gap-2 font-medium text-danger">
            <IconAlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            <span>Failed to capture visual diff</span>
          </div>
          <p className="m-0 max-w-md text-muted">{error}</p>
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              variant="default"
              onClick={() => void runCapture({forceRefresh: true})}
            >
              Retry
            </Button>
            <Button size="xs" variant="subtle" onClick={() => setMode('live')}>
              Open live previews
            </Button>
          </div>
        </div>
      ) : result ? (
        <div className="VisualDiffViewer__canvasArea">
          {mode === 'side-by-side' && (
            <div className="VisualDiffViewer__sideBySide grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="VisualDiffViewer__pane flex flex-col overflow-hidden rounded-md border border-border bg-surface">
                <div className="VisualDiffViewer__paneHeader flex items-center justify-between gap-2 border-b border-border bg-surface-hover px-3 py-1.5 text-xs font-medium text-muted">
                  <span className="truncate">{leftLabel}</span>
                  <span className="shrink-0">
                    {result.width}×{result.beforeHeight}
                  </span>
                </div>
                <div
                  ref={leftPaneScrollRef}
                  onScroll={() => handleSideBySideScroll('left')}
                  style={SCROLL_VIEWPORT_STYLE}
                  className="VisualDiffViewer__paneBody overflow-auto bg-surface-hover p-2"
                >
                  <img
                    src={result.beforeUrl}
                    alt={`Before snapshot: ${leftLabel}`}
                    className="VisualDiffViewer__img block h-auto w-full rounded-sm border border-border bg-surface"
                  />
                </div>
              </div>
              <div className="VisualDiffViewer__pane flex flex-col overflow-hidden rounded-md border border-border bg-surface">
                <div className="VisualDiffViewer__paneHeader flex items-center justify-between gap-2 border-b border-border bg-surface-hover px-3 py-1.5 text-xs font-medium text-muted">
                  <span className="truncate">{rightLabel}</span>
                  <span className="shrink-0">
                    {result.width}×{result.afterHeight}
                  </span>
                </div>
                <div
                  ref={rightPaneScrollRef}
                  onScroll={() => handleSideBySideScroll('right')}
                  style={SCROLL_VIEWPORT_STYLE}
                  className="VisualDiffViewer__paneBody overflow-auto bg-surface-hover p-2"
                >
                  <img
                    src={result.afterUrl}
                    alt={`After snapshot: ${rightLabel}`}
                    className="VisualDiffViewer__img block h-auto w-full rounded-sm border border-border bg-surface"
                  />
                </div>
              </div>
            </div>
          )}

          {mode === 'swipe' && (
            <div className="VisualDiffViewer__swipe overflow-hidden rounded-md border border-border bg-surface">
              <div className="VisualDiffViewer__paneHeader flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-hover px-3 py-1.5 text-xs font-medium text-muted">
                <span className="truncate">
                  Before: <strong className="text-fg">{leftLabel}</strong>
                </span>
                <span className="shrink-0 font-mono">{sliderPos}%</span>
                <span className="truncate">
                  After: <strong className="text-fg">{rightLabel}</strong>
                </span>
              </div>
              <div
                style={SCROLL_VIEWPORT_STYLE}
                className="VisualDiffViewer__swipeScroll overflow-auto bg-surface-hover p-2"
              >
                <div className="VisualDiffViewer__swipeViewport relative mx-auto max-w-5xl select-none overflow-hidden rounded-sm border border-border bg-surface">
                  <img
                    src={result.afterUrl}
                    alt={`After snapshot: ${rightLabel}`}
                    className="VisualDiffViewer__swipeAfter block h-auto w-full"
                  />
                  <img
                    src={result.beforeUrl}
                    alt={`Before snapshot: ${leftLabel}`}
                    className="VisualDiffViewer__swipeBefore pointer-events-none absolute inset-0 block h-full w-full"
                    style={{clipPath: `inset(0 ${100 - sliderPos}% 0 0)`}}
                  />
                  <div
                    aria-hidden="true"
                    className="VisualDiffViewer__swipeDivider pointer-events-none absolute inset-y-0 w-0.5 bg-primary shadow-sm"
                    style={{left: `${sliderPos}%`}}
                  >
                    <div className="VisualDiffViewer__swipeHandle sticky top-8 flex size-7 -translate-x-1/2 items-center justify-center rounded-full border border-border-strong bg-surface text-fg shadow-md">
                      <IconArrowsLeftRight className="size-3.5" />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={sliderPos}
                    aria-label="Comparison slider"
                    onInput={(e) => setSliderPos(Number(e.currentTarget.value))}
                    className="VisualDiffViewer__swipeInput absolute inset-0 m-0 size-full cursor-ew-resize opacity-0"
                  />
                </div>
              </div>
            </div>
          )}

          {mode === 'highlights' && (
            <div className="VisualDiffViewer__highlights overflow-hidden rounded-md border border-border bg-surface">
              <div className="VisualDiffViewer__paneHeader flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-hover px-3 py-1.5 text-xs font-medium text-muted">
                <div className="flex min-w-0 items-center gap-2">
                  {regions.length > 0 ? (
                    <span className="VisualDiffViewer__diffBadge inline-flex shrink-0 items-center gap-1 rounded-full border border-warning-line bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning">
                      {regions.length === 1
                        ? '1 section changed'
                        : `${regions.length} sections changed`}
                    </span>
                  ) : (
                    <span className="VisualDiffViewer__diffBadge inline-flex shrink-0 items-center gap-1 rounded-full bg-chip px-2 py-0.5 text-xs font-semibold text-fg">
                      <IconCircleCheck className="size-3.5 text-success" />
                      No visual changes detected
                    </span>
                  )}
                  {activeRegion && (
                    <span className="VisualDiffViewer__activeRegionLabel truncate text-xs text-fg">
                      {safeActiveRegionIndex + 1}/{regions.length}:{' '}
                      <strong>{activeRegion.label}</strong> (
                      {formatRegionKindLabel(activeRegion.kind)})
                    </span>
                  )}
                </div>

                {regions.length > 0 && (
                  <div className="VisualDiffViewer__regionNav flex shrink-0 items-center gap-1">
                    <IconButton
                      label="Previous changed section"
                      size="xs"
                      variant="default"
                      disabled={regions.length <= 1}
                      onClick={() => jumpToRegion(safeActiveRegionIndex - 1)}
                    >
                      <IconChevronUp />
                    </IconButton>
                    <IconButton
                      label="Next changed section"
                      size="xs"
                      variant="default"
                      disabled={regions.length <= 1}
                      onClick={() => jumpToRegion(safeActiveRegionIndex + 1)}
                    >
                      <IconChevronDown />
                    </IconButton>
                  </div>
                )}
              </div>

              <div
                ref={highlightsScrollRef}
                style={SCROLL_VIEWPORT_STYLE}
                className="VisualDiffViewer__highlightsBody overflow-auto bg-surface-hover p-3"
              >
                <div className="VisualDiffViewer__highlightsStage relative mx-auto max-w-5xl overflow-hidden rounded-sm border border-border bg-surface">
                  <img
                    src={result.afterUrl}
                    alt={`Highlighted changes on: ${rightLabel}`}
                    className="VisualDiffViewer__img block h-auto w-full"
                  />
                  {regions.map((region, idx) => {
                    const isSelected = idx === safeActiveRegionIndex;
                    const leftPct = (region.box.x / result.width) * 100;
                    const topPct = (region.box.y / result.maxHeight) * 100;
                    const widthPct = (region.box.width / result.width) * 100;
                    const heightPct =
                      (region.box.height / result.maxHeight) * 100;
                    const moduleArea = Math.max(
                      1,
                      region.box.width * region.box.height
                    );

                    return (
                      <button
                        key={region.id}
                        type="button"
                        ref={(el) => {
                          if (el) {
                            regionElsRef.current.set(region.id, el);
                          } else {
                            regionElsRef.current.delete(region.id);
                          }
                        }}
                        aria-label={`Changed section ${idx + 1}: ${region.label} (${formatRegionKindLabel(region.kind)})`}
                        aria-current={isSelected ? 'true' : undefined}
                        onClick={() => setActiveRegionIndex(idx)}
                        style={{
                          left: `${leftPct}%`,
                          top: `${topPct}%`,
                          width: `${widthPct}%`,
                          height: `${heightPct}%`,
                        }}
                        className={cn(
                          'VisualDiffViewer__regionOverlay absolute block cursor-pointer appearance-none rounded-sm border-2 bg-transparent p-0 text-left transition-shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                          region.kind === 'added' &&
                            'border-success bg-success-soft/15',
                          region.kind === 'removed' &&
                            'border-dashed border-danger bg-danger-soft/45',
                          region.kind === 'modified' &&
                            'border-warning bg-warning-soft/10',
                          isSelected && 'ring-2 ring-focus'
                        )}
                      >
                        <span
                          className={cn(
                            'VisualDiffViewer__regionBadge pointer-events-none absolute top-1 left-1 inline-flex max-w-full items-center gap-1 truncate rounded-sm px-1.5 py-0.5 font-sans text-2xs font-semibold text-on-status shadow-xs',
                            region.kind === 'added' && 'bg-success',
                            region.kind === 'removed' && 'bg-danger',
                            region.kind === 'modified' && 'bg-warning'
                          )}
                        >
                          <span>#{idx + 1}</span>
                          <span className="truncate">{region.label}</span>
                          <span>· {formatRegionKindLabel(region.kind)}</span>
                        </span>

                        {region.hotspots.map((spot, spotIdx) => {
                          const spotArea = spot.width * spot.height;
                          // Only draw inner hotspot boxes when they pinpoint a
                          // sub-element significantly smaller than the module.
                          if (spotArea >= moduleArea * 0.65) {
                            return null;
                          }
                          const relLeft =
                            ((spot.x - region.box.x) /
                              Math.max(1, region.box.width)) *
                            100;
                          const relTop =
                            ((spot.y - region.box.y) /
                              Math.max(1, region.box.height)) *
                            100;
                          const relWidth =
                            (spot.width / Math.max(1, region.box.width)) * 100;
                          const relHeight =
                            (spot.height / Math.max(1, region.box.height)) *
                            100;
                          return (
                            <span
                              key={spotIdx}
                              aria-hidden="true"
                              style={{
                                left: `${Math.max(0, relLeft)}%`,
                                top: `${Math.max(0, relTop)}%`,
                                width: `${Math.min(100, relWidth)}%`,
                                height: `${Math.min(100, relHeight)}%`,
                              }}
                              className="VisualDiffViewer__hotspot pointer-events-none absolute block rounded-sm border border-dashed border-warning bg-warning-soft/25"
                            />
                          );
                        })}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
