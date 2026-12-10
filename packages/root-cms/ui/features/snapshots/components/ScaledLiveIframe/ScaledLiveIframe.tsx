import {useEffect, useRef, useState} from 'preact/hooks';
import {cn} from '../../../../utils/classes.js';

export interface ScaledLiveIframeProps {
  /** Preview URL to load inside the iframe. */
  url: string;
  /** Accessible title for the iframe. */
  title: string;
  /** Target CSS viewport width in pixels (e.g. 1440, 768, 430). */
  viewportWidth: number;
  /** Target CSS viewport height in pixels (e.g. 800, 1024, 932). */
  viewportHeight: number;
  /** Optional ref forwarded to the underlying `<iframe>` element. */
  iframeRef?: {current: HTMLIFrameElement | null};
  /** Optional load callback invoked when the iframe finishes loading. */
  onIframeLoad?: () => void;
  /** Additional classes for the outer host element. */
  className?: string;
}

/**
 * Renders a live preview `<iframe>` at its true device resolution
 * (`viewportWidth x viewportHeight` CSS pixels) and scales it down with CSS
 * `transform: scale(...)` to fit the available container width.
 */
export function ScaledLiveIframe(props: ScaledLiveIframeProps) {
  const {
    url,
    title,
    viewportWidth,
    viewportHeight,
    iframeRef,
    onIframeLoad,
    className,
  } = props;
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
      className={cn('ScaledLiveIframe flex w-full justify-center', className)}
    >
      <div
        className="ScaledLiveIframe__wrap relative overflow-hidden rounded-sm border border-border bg-surface shadow-xs"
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
          className="ScaledLiveIframe__iframe block border-0 bg-surface"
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
