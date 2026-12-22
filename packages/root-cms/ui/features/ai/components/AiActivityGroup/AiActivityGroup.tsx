/**
 * Unified collapsible activity group for AI chat turns.
 *
 * Groups consecutive intermediate `reasoning`, `tool-*`, `dynamic-tool`, and
 * `step-start` parts into one compact Antigravity-style row instead of
 * alternating between separate "Thinking" boxes and tool badges:
 * - While streaming, displays a single zero-layout-shift live focus line
 *   (spinner + current active step or latest thought snippet + step count /
 *   elapsed timer).
 * - Once complete, settles into a single quiet disclosure line (`> Thought ·
 *   Listed Docs, Read Docs/cms`) that expands an indented chronological
 *   timeline of thoughts and tool calls on click.
 */
import {
  IconAlertCircle,
  IconCheck,
  IconChevronRight,
  IconPlayerStop,
} from '@tabler/icons-preact';
import {useState} from 'preact/hooks';
import {Markdown} from '../../../../components/Markdown/Markdown.js';
import {Spinner} from '../../../../primitives/Spinner/Spinner.js';
import {cn} from '../../../../utils/classes.js';
import {
  prettyToolActiveLabel,
  prettyToolDoneLabel,
} from '../RootAIChat/toolLabels.js';

/** Segment produced when partitioning an assistant message's `parts` array. */
export type AssistantMessageSegment =
  {kind: 'activity'; parts: any[]} | {kind: 'part'; part: any; index: number};

/** Options controlling how `segmentAssistantParts` partitions a message. */
export interface SegmentAssistantPartsOptions {
  /**
   * Predicate returning true when a tool part must render outside the activity
   * group (e.g. a write tool awaiting explicit user approval).
   */
  shouldHoistToolPart?: (part: any) => boolean;
  /**
   * Predicate returning true when a `text` part has visible user-facing prose.
   * Empty or hidden text parts (such as an in-flight fenced JSON block stripped
   * by `AiEditModal`) do not split or prematurely close an active group.
   */
  hasVisibleText?: (text: string) => boolean;
}

/** Extracts the tool name from an AI SDK UI message part, or `null` if not a tool. */
export function getActivityToolName(part: any): string | null {
  if (!part || typeof part !== 'object') {
    return null;
  }
  if (typeof part.type === 'string' && part.type.startsWith('tool-')) {
    return part.type.slice('tool-'.length);
  }
  if (part.type === 'dynamic-tool') {
    return part.toolName || 'tool';
  }
  return null;
}

/** Extracts a concise single-line preview of the latest streamed reasoning line. */
export function extractLatestReasoningSnippet(
  text: string | undefined
): string {
  if (!text) {
    return '';
  }
  const lines = text
    .split('\n')
    .map((line) =>
      line
        .replace(/^[#>*\-\d.\s`]+/, '')
        .replace(/[*_`]+/g, '')
        .trim()
    )
    .filter(Boolean);
  return lines[lines.length - 1] || '';
}

/** Extracts a soft tool error when a tool returned `{created/updated/...: false, error}`. */
export function extractActivityToolSoftError(output: unknown): string | null {
  if (!output || typeof output !== 'object') {
    return null;
  }
  const rec = output as Record<string, unknown>;
  const failed =
    rec.ok === false ||
    rec.success === false ||
    rec.created === false ||
    rec.updated === false ||
    rec.duplicated === false ||
    rec.added === false ||
    rec.found === false ||
    rec.saved === false;
  return failed && typeof rec.error === 'string' && rec.error.trim()
    ? rec.error.trim()
    : null;
}

/**
 * Partitions an assistant message's `parts` into unified `activity` runs
 * (consecutive reasoning + non-hoisted tool calls) and standalone content parts.
 */
export function segmentAssistantParts(
  parts: any[],
  options?: SegmentAssistantPartsOptions
): AssistantMessageSegment[] {
  const segments: AssistantMessageSegment[] = [];
  let buffer: any[] = [];

  const flush = () => {
    if (buffer.length > 0) {
      segments.push({kind: 'activity', parts: buffer});
      buffer = [];
    }
  };

  const checkVisibleText =
    options?.hasVisibleText || ((text: string) => Boolean(text.trim()));

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part || typeof part !== 'object') {
      continue;
    }
    if (part.type === 'step-start') {
      buffer.push(part);
      continue;
    }
    if (part.type === 'reasoning') {
      buffer.push(part);
      continue;
    }
    const toolName = getActivityToolName(part);
    if (toolName) {
      if (options?.shouldHoistToolPart?.(part)) {
        flush();
        segments.push({kind: 'part', part, index: i});
      } else {
        buffer.push(part);
      }
      continue;
    }
    if (part.type === 'text') {
      const rawText = typeof part.text === 'string' ? part.text : '';
      if (!rawText || !checkVisibleText(rawText)) {
        continue;
      }
      flush();
      segments.push({kind: 'part', part, index: i});
      continue;
    }
    flush();
    segments.push({kind: 'part', part, index: i});
  }

  flush();
  return segments;
}

interface TimelineReasoningEntry {
  kind: 'reasoning';
  text: string;
  streaming: boolean;
}

interface TimelineToolEntry {
  kind: 'tool';
  part: any;
  toolName: string;
  state: string;
}

type TimelineEntry = TimelineReasoningEntry | TimelineToolEntry;

/** Normalizes raw activity parts into merged chronological timeline entries. */
function buildTimelineEntries(
  parts: any[],
  isActive: boolean
): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  for (const part of parts) {
    if (!part || part.type === 'step-start') {
      continue;
    }
    if (part.type === 'reasoning') {
      const text = typeof part.text === 'string' ? part.text.trim() : '';
      const streaming = isActive && part.state === 'streaming';
      if (!text && !streaming) {
        continue;
      }
      const prev = entries[entries.length - 1];
      if (prev && prev.kind === 'reasoning') {
        prev.text = [prev.text, text].filter(Boolean).join('\n\n');
        prev.streaming = prev.streaming || streaming;
      } else {
        entries.push({kind: 'reasoning', text, streaming});
      }
      continue;
    }
    const toolName = getActivityToolName(part);
    if (toolName) {
      entries.push({
        kind: 'tool',
        part,
        toolName,
        state: part.state || '',
      });
    }
  }
  return entries;
}

/** Props for `AiActivityGroup`. */
export interface AiActivityGroupProps {
  /** Consecutive reasoning, tool, and step-start parts belonging to this run. */
  parts: any[];
  /** Whether this group is currently streaming / executing mid-turn. */
  isActive: boolean;
  /** Fallback live status label (e.g. `Thinking…`, `Summarizing changes…`, or a retry countdown). */
  phaseLabel?: string;
  /** When true, `phaseLabel` takes precedence over tool/reasoning labels (e.g. rate-limit retry countdown). */
  overrideWithPhaseLabel?: boolean;
  /** Optional formatted elapsed timer (`8s`, `1m 12s`) shown on the right while active. */
  elapsed?: string;
  /** Visual density: `md` (`24px` header) for modals/pages, `sm` (`20px` header) for compact cards. */
  size?: 'sm' | 'md';
  /** Whether clicking a tool row inside the expanded timeline reveals its raw Input/Output JSON. */
  inspectableTools?: boolean;
  /** Optional custom formatter for an in-flight tool label. */
  formatToolActiveLabel?: (toolName: string, input: any, part: any) => string;
  /** Optional custom formatter for a completed tool label. */
  formatToolDoneLabel?: (
    toolName: string,
    input: any,
    output: any,
    part: any
  ) => string;
  className?: string;
}

/**
 * Renders an Antigravity-style single-line live focus & collapsible step summary.
 */
export function AiActivityGroup(props: AiActivityGroupProps) {
  const {
    parts,
    isActive,
    phaseLabel,
    overrideWithPhaseLabel = false,
    elapsed,
    size = 'md',
    inspectableTools = false,
    className,
  } = props;
  const [open, setOpen] = useState(false);

  const getActiveLabel =
    props.formatToolActiveLabel ||
    ((toolName: string, input: any) => prettyToolActiveLabel(toolName, input));
  const getDoneLabel =
    props.formatToolDoneLabel ||
    ((toolName: string, input: any) => prettyToolDoneLabel(toolName, input));

  const entries = buildTimelineEntries(parts, isActive);
  const hasExpandableDetails = entries.some(
    (entry) =>
      entry.kind === 'tool' ||
      (entry.kind === 'reasoning' && Boolean(entry.text))
  );

  // Nothing to display if settled with zero meaningful reasoning or tool entries.
  if (!isActive && !hasExpandableDetails) {
    return null;
  }

  const toolEntries = entries.filter(
    (e): e is TimelineToolEntry => e.kind === 'tool'
  );
  const hasReasoning = entries.some(
    (e) => e.kind === 'reasoning' && Boolean(e.text)
  );

  let completedToolCount = 0;
  let errorToolCount = 0;
  let inFlightTool: TimelineToolEntry | null = null;
  let stoppedTool: TimelineToolEntry | null = null;
  const completedLabels: string[] = [];

  for (const tool of toolEntries) {
    const isUnresolved =
      tool.state === 'input-streaming' || tool.state === 'input-available';
    if (isUnresolved) {
      if (isActive) {
        inFlightTool = tool;
      } else {
        stoppedTool = tool;
      }
      continue;
    }
    const softError = extractActivityToolSoftError(tool.part.output);
    if (tool.state === 'output-error' || softError) {
      errorToolCount += 1;
      continue;
    }
    if (tool.state === 'output-available') {
      completedToolCount += 1;
      const doneLabel = getDoneLabel(
        tool.toolName,
        tool.part.input,
        tool.part.output,
        tool.part
      );
      if (
        doneLabel &&
        completedLabels[completedLabels.length - 1] !== doneLabel
      ) {
        completedLabels.push(doneLabel);
      }
    }
  }

  // Determine the latest streaming reasoning entry if no tool is currently running.
  const tailEntry = entries[entries.length - 1];
  const activeReasoning =
    isActive && tailEntry?.kind === 'reasoning' && tailEntry.streaming
      ? tailEntry
      : null;

  // Build the single-line header label + optional muted snippet.
  let primaryLabel: string;
  let secondarySnippet = '';

  if (isActive) {
    if (overrideWithPhaseLabel && phaseLabel) {
      primaryLabel = phaseLabel;
    } else if (inFlightTool) {
      primaryLabel = getActiveLabel(
        inFlightTool.toolName,
        inFlightTool.part.input,
        inFlightTool.part
      );
    } else if (activeReasoning) {
      primaryLabel = 'Thinking…';
      if (!open) {
        secondarySnippet = extractLatestReasoningSnippet(activeReasoning.text);
      }
    } else {
      primaryLabel = phaseLabel || 'Thinking…';
    }
  } else if (stoppedTool) {
    const cleanStopped = getActiveLabel(
      stoppedTool.toolName,
      stoppedTool.part.input,
      stoppedTool.part
    ).replace(/…$/, '');
    primaryLabel = `Stopped · ${cleanStopped}`;
  } else if (errorToolCount > 0 && completedLabels.length === 0) {
    primaryLabel =
      errorToolCount === 1 ? '1 step failed' : `${errorToolCount} steps failed`;
  } else if (completedLabels.length > 0) {
    const summaryChain = completedLabels.join(', ');
    primaryLabel = hasReasoning ? `Thought · ${summaryChain}` : summaryChain;
  } else {
    primaryLabel = 'Thought';
  }

  const totalStepCount = toolEntries.length;
  const showStepCount = isActive
    ? completedToolCount >= 1
    : totalStepCount >= 2;
  const stepCountNum = isActive ? completedToolCount : totalStepCount;
  const stepCountLabel = showStepCount
    ? `${stepCountNum} ${stepCountNum === 1 ? 'step' : 'steps'}`
    : '';

  const isSmall = size === 'sm';
  const isExpanded = open && hasExpandableDetails;

  return (
    <div
      className={cn(
        'AiActivityGroup',
        `AiActivityGroup--size-${size}`,
        isSmall ? 'text-xs' : 'text-sm',
        className
      )}
    >
      <button
        type="button"
        disabled={!hasExpandableDetails}
        aria-expanded={hasExpandableDetails ? isExpanded : undefined}
        onClick={() => {
          if (hasExpandableDetails) {
            setOpen((prev) => !prev);
          }
        }}
        className={cn(
          'AiActivityGroup__header group/activity flex w-full cursor-pointer appearance-none items-center justify-between gap-2 rounded-sm border-0 bg-transparent px-1 text-left font-sans leading-none text-muted transition-colors hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:outline-none ring-focus disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-muted',
          isSmall ? 'h-5 text-xs' : 'h-6 text-sm'
        )}
      >
        <span
          className="AiActivityGroup__headerMain flex min-w-0 items-center gap-1.5"
          role={isActive ? 'status' : undefined}
          aria-live={isActive ? 'polite' : undefined}
        >
          <span className="AiActivityGroup__icon flex size-3.5 shrink-0 items-center justify-center">
            {isActive ? (
              <Spinner size="sm" label={null} className="text-info" />
            ) : errorToolCount > 0 ? (
              <IconAlertCircle
                size={14}
                className="size-3.5 text-danger"
                aria-hidden="true"
              />
            ) : stoppedTool ? (
              <IconPlayerStop
                size={12}
                className="size-3 text-muted"
                aria-hidden="true"
              />
            ) : (
              <IconChevronRight
                size={14}
                className="size-3.5 shrink-0 text-muted transition-transform group-aria-expanded/activity:rotate-90"
                aria-hidden="true"
              />
            )}
          </span>
          <span className="AiActivityGroup__label min-w-0 truncate leading-snug">
            <span className={cn(isActive && 'font-medium text-fg')}>
              {primaryLabel}
            </span>
            {secondarySnippet && (
              <span className="AiActivityGroup__snippet font-normal text-muted">
                {' '}
                · {secondarySnippet}
              </span>
            )}
          </span>
        </span>

        <span className="AiActivityGroup__meta flex shrink-0 items-center gap-1.5 text-xs leading-none text-muted">
          {stepCountLabel && (
            <span className="AiActivityGroup__stepCount tabular-nums">
              {stepCountLabel}
            </span>
          )}
          {stepCountLabel && elapsed && <span aria-hidden="true">·</span>}
          {elapsed && (
            <span className="AiActivityGroup__elapsed font-mono tabular-nums">
              {elapsed}
            </span>
          )}
          {(isActive || stoppedTool || errorToolCount > 0) &&
            hasExpandableDetails && (
              <IconChevronRight
                size={13}
                className={cn(
                  'size-3 shrink-0 text-muted transition-transform',
                  isExpanded && 'rotate-90'
                )}
                aria-hidden="true"
              />
            )}
        </span>
      </button>

      {isExpanded && (
        <div className="AiActivityGroup__timeline mt-1 ml-1.5 flex flex-col gap-1.5 border-l border-border py-0.5 pl-3">
          {entries.map((entry, idx) =>
            entry.kind === 'reasoning' ? (
              <div
                key={`reasoning-${idx}`}
                className="AiActivityGroup__thought text-xs leading-relaxed text-muted wrap-break-word"
              >
                {entry.text ? <Markdown code={entry.text} /> : 'Thinking…'}
              </div>
            ) : (
              <TimelineToolRow
                key={entry.part.toolCallId || `tool-${idx}`}
                entry={entry}
                isActive={isActive}
                inspectable={inspectableTools}
                getActiveLabel={getActiveLabel}
                getDoneLabel={getDoneLabel}
              />
            )
          )}
        </div>
      )}
    </div>
  );
}

const TOOL_JSON_DETAILS_CLASSES =
  'group/details rounded-md border border-border bg-surface px-2.5 py-1.5';
const TOOL_JSON_SUMMARY_CLASSES =
  'flex cursor-pointer list-none items-center gap-1 text-xs font-semibold text-fg';
const TOOL_JSON_PRE_CLASSES =
  'mt-1.5 mb-0 max-h-52 overflow-auto whitespace-pre-wrap font-mono text-xs text-muted wrap-break-word';

function TimelineToolRow(props: {
  entry: TimelineToolEntry;
  isActive: boolean;
  inspectable: boolean;
  getActiveLabel: (toolName: string, input: any, part: any) => string;
  getDoneLabel: (
    toolName: string,
    input: any,
    output: any,
    part: any
  ) => string;
}) {
  const {entry, isActive, inspectable, getActiveLabel, getDoneLabel} = props;
  const {part, toolName, state} = entry;
  const [detailsOpen, setDetailsOpen] = useState(false);

  const isUnresolved =
    state === 'input-streaming' || state === 'input-available';
  const isRunning = isUnresolved && isActive;
  const isStopped = isUnresolved && !isActive;
  const softError = extractActivityToolSoftError(part.output);
  const errorText =
    (typeof part.errorText === 'string' && part.errorText.trim()) ||
    softError ||
    '';
  const isError = state === 'output-error' || Boolean(errorText);

  const label = isRunning
    ? getActiveLabel(toolName, part.input, part)
    : isStopped
      ? `Stopped · ${getActiveLabel(toolName, part.input, part).replace(/…$/, '')}`
      : getDoneLabel(toolName, part.input, part.output, part);

  const canInspect =
    inspectable &&
    (part.input !== undefined ||
      part.output !== undefined ||
      Boolean(errorText));

  const rowContent = (
    <>
      <span className="AiActivityGroup__toolIcon flex size-3.5 shrink-0 items-center justify-center">
        {isRunning ? (
          <Spinner size="sm" label={null} className="text-info" />
        ) : isStopped ? (
          <IconPlayerStop
            size={12}
            className="size-3 text-muted"
            aria-hidden="true"
          />
        ) : isError ? (
          <IconAlertCircle
            size={13}
            className="size-3.5 text-danger"
            aria-hidden="true"
          />
        ) : (
          <IconCheck
            size={13}
            className="size-3.5 text-success"
            aria-hidden="true"
          />
        )}
      </span>
      <span
        className={cn(
          'AiActivityGroup__toolLabel min-w-0 truncate leading-snug',
          isError ? 'text-danger' : 'text-muted'
        )}
      >
        {label}
      </span>
      {canInspect && (
        <IconChevronRight
          size={12}
          className={cn(
            'size-3 shrink-0 text-muted transition-transform',
            detailsOpen && 'rotate-90'
          )}
          aria-hidden="true"
        />
      )}
    </>
  );

  return (
    <div className="AiActivityGroup__tool flex flex-col gap-1 text-xs">
      {canInspect ? (
        <button
          type="button"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((prev) => !prev)}
          className="AiActivityGroup__toolButton flex min-h-5 w-full cursor-pointer appearance-none items-center gap-1.5 rounded-sm border-0 bg-transparent px-1 text-left font-sans text-xs text-muted transition-colors hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:outline-none ring-focus"
        >
          {rowContent}
        </button>
      ) : (
        <div className="AiActivityGroup__toolRow flex min-h-5 items-center gap-1.5">
          {rowContent}
        </div>
      )}

      {!canInspect && errorText && (
        <div className="AiActivityGroup__toolError rounded-md border border-danger-line bg-danger-soft px-2 py-1 text-xs text-danger wrap-break-word">
          {errorText}
        </div>
      )}

      {canInspect && detailsOpen && (
        <div className="AiActivityGroup__toolDetails flex flex-col gap-1.5 pt-0.5 pb-1 pl-5">
          <div className="font-mono text-xs text-muted">{toolName}</div>
          {part.input !== undefined && (
            <details className={TOOL_JSON_DETAILS_CLASSES}>
              <summary className={TOOL_JSON_SUMMARY_CLASSES}>
                <IconChevronRight
                  size={12}
                  className="size-3 shrink-0 transition-transform group-open/details:rotate-90"
                  aria-hidden="true"
                />
                <span>Input</span>
              </summary>
              <pre className={TOOL_JSON_PRE_CLASSES}>
                {JSON.stringify(part.input, null, 2)}
              </pre>
            </details>
          )}
          {part.output !== undefined && (
            <details className={TOOL_JSON_DETAILS_CLASSES}>
              <summary className={TOOL_JSON_SUMMARY_CLASSES}>
                <IconChevronRight
                  size={12}
                  className="size-3 shrink-0 transition-transform group-open/details:rotate-90"
                  aria-hidden="true"
                />
                <span>Output</span>
              </summary>
              <pre className={TOOL_JSON_PRE_CLASSES}>
                {JSON.stringify(part.output, null, 2)}
              </pre>
            </details>
          )}
          {errorText && (
            <div className="font-mono text-xs text-danger wrap-anywhere">
              {errorText}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
