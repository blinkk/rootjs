import {useChat} from '@ai-sdk/react';
import {
  IconAlertCircle,
  IconArrowUp,
  IconCheck,
  IconChevronDown,
  IconMessagePlus,
  IconPaperclip,
  IconPlayerStop,
  IconRobot,
  IconX,
} from '@tabler/icons-preact';
import type {UIMessage} from 'ai';
import type {ComponentChildren} from 'preact';
import {useCallback, useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {isTransientAiError} from '../../../../../shared/ai/errors.js';
import type {
  SerializedAiSkill,
  SerializedAiSkillSummary,
} from '../../../../../shared/ai/extensions.js';
import {testClientModelExpired} from '../../../../../shared/ai/models.js';
import {
  createPrototypeAiTools,
  prettyPrototypeToolDoneLabel,
  prettyPrototypeToolLabel,
  PROTOTYPE_AI_SKILLS,
} from '../../../../../shared/ai/prototype-tools.js';
import {
  type AiRateLimitRetryState,
  formatRateLimitRetryLabel,
} from '../../../../../shared/ai/rate-limit.js';
import type {
  PrototypeAnnotation,
  PrototypeBlock,
  PrototypeBoard,
  PrototypeBoardBundle,
  PrototypeComponentSpec,
  PrototypeFrame,
  PrototypeProjectContext,
} from '../../../../../shared/prototypes.js';
import {Markdown} from '../../../../components/Markdown/Markdown.js';
import {useMediaQuery} from '../../../../hooks/useMediaQuery.js';
import {uploadFileToGCS} from '../../../../integrations/gcs.js';
import {Button} from '../../../../primitives/Button/Button.js';
import {Dialog} from '../../../../primitives/Dialog/Dialog.js';
import {IconButton} from '../../../../primitives/IconButton/IconButton.js';
import {Menu, MenuItem} from '../../../../primitives/Menu/Menu.js';
import {Spinner} from '../../../../primitives/Spinner/Spinner.js';
import {cn} from '../../../../utils/classes.js';
import {showErrorNotification} from '../../../../utils/notifications.js';
import {ChatErrorNotice} from '../../../ai/components/ChatErrorNotice/ChatErrorNotice.js';
import {
  type ClientTurnConfig,
  createClientChatTransport,
} from '../../../ai/components/RootAIChat/clientChatTransport.js';
import {createReadOnlyClientCmsTools} from '../../../ai/components/RootAIChat/clientCmsTools.js';
import {
  clearCachedPrototypeAiSession,
  readCachedPrototypeAiSession,
  readPrototypeAiUiState,
  writeCachedPrototypeAiSession,
  writePrototypeAiUiState,
} from '../../prototype-session.js';
import {
  apiClearPrototypeAiChat,
  apiGetPrototypeAiChat,
  apiGetPrototypeContext,
  apiPreparePrototypeAiTurn,
  apiSavePrototypeAiChat,
  apiSavePrototypeAnnotation,
  apiSavePrototypeComponent,
  apiSavePrototypeFrame,
  apiUpdatePrototypeBoard,
  type PrototypePromptAttachment,
} from '../../prototypes-client.js';

/** Props for the floating Root AI prototyping assistant card. */
export interface PrototypeAiCardProps {
  /** Hydrated prototype board state. */
  bundle: PrototypeBoardBundle;
  /** Hides the card visually while keeping an active stream mounted. */
  hidden?: boolean;
  /** Active page id on the board. */
  activePageId: string;
  /** Currently selected frame id, if any. */
  selectedFrameId: string | null;
  /** Currently selected block key within `selectedFrameId`, if any. */
  selectedBlockKey: string | null;
  /** Optional external prompt queued from another UI control (e.g. Comments or New Prototype). */
  queuedPrompt?: {
    id: string | number;
    text: string;
    attachments?: PrototypePromptAttachment[];
  } | null;
  /** Monotonic key incremented to focus the prompt textarea on demand. */
  focusKey?: number;
  /** Invoked once `queuedPrompt` has been dispatched into the chat session. */
  onQueuedPromptHandled?: () => void;
  /** Invoked to clear a single context selection chip (`frame` or `block`). */
  onClearContext?: (kind: 'frame' | 'block') => void;
  /** Invoked when AI updates board metadata (such as custom thumbnail). */
  onBoardMutated?: (board: PrototypeBoard) => void;
  /** Invoked when AI creates/updates a frame so optimistic UI & selection stay in sync. */
  onFrameMutated?: (frame: PrototypeFrame) => void;
  /** Invoked when AI adds a note or section label to the canvas. */
  onAnnotationMutated?: (annotation: PrototypeAnnotation) => void;
  /** Invoked when AI proposes/updates a component spec. */
  onComponentMutated?: (spec: PrototypeComponentSpec) => void;
  /** Invoked when an AI turn finishes so the board can refresh. */
  onTurnFinished?: () => void;
  /**
   * Invoked when the board's linked chat changes: with the chat id once the
   * first turn links one, or with an empty string when a new chat is started.
   */
  onChatLinked?: (chatId: string) => void;
  /** Invoked when the AI streaming/running state changes. */
  onStreamingChange?: (streaming: boolean) => void;
  /** Invoked when the user closes the floating Root AI card. */
  onClose: () => void;
}

interface ModelInfo {
  id: string;
  label: string;
  description?: string;
  provider: string;
  capabilities: {
    tools: boolean;
    reasoning: boolean;
    attachments: boolean;
  };
}

interface AiConfigResponse {
  enabled: boolean;
  defaultModel?: string;
  models?: ModelInfo[];
  skills?: SerializedAiSkillSummary[];
}

interface ImageAttachment {
  url: string;
  filename: string;
  mediaType: string;
}

const SELECTED_MODEL_STORAGE_KEY = 'root-cms.ai.selectedModel';

const STARTER_PROMPTS: ReadonlyArray<string> = [
  '/explore-variants Explore 2 distinct layout directions for this page',
  '/propose-component Propose a comparison block matching our brand tokens',
  '/address-comments Address open comments on this frame',
];

function readStoredSelectedModel(models: ModelInfo[]): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const value = window.localStorage.getItem(SELECTED_MODEL_STORAGE_KEY);
    if (value && models.some((model) => model.id === value)) {
      return value;
    }
  } catch (err) {
    console.error('failed to read AI model preference', err);
  }
  return null;
}

function persistSelectedModel(modelId: string) {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, modelId);
  } catch (err) {
    console.error('failed to save AI model preference', err);
  }
}

function generateChatId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `proto-${crypto.randomUUID()}`;
  }
  return `proto-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function guessImageMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/png';
}

/** Merges built-in prototyping skills with any additional server/project skills. */
function mergeSkills(
  serverSkills: SerializedAiSkill[] | undefined
): SerializedAiSkill[] {
  const byName = new Map<string, SerializedAiSkill>();
  for (const skill of PROTOTYPE_AI_SKILLS) {
    byName.set(skill.name, skill);
  }
  for (const skill of serverSkills || []) {
    if (!byName.has(skill.name)) {
      byName.set(skill.name, skill);
    }
  }
  return Array.from(byName.values());
}

/** Merges built-in prototyping skill summaries with project skill summaries for autocomplete. */
function mergeSkillSummaries(
  serverSummaries: SerializedAiSkillSummary[] | undefined
): SerializedAiSkillSummary[] {
  const byName = new Map<string, SerializedAiSkillSummary>();
  for (const skill of PROTOTYPE_AI_SKILLS) {
    byName.set(skill.name, {
      name: skill.name,
      description: skill.description,
    });
  }
  for (const skill of serverSummaries || []) {
    if (!byName.has(skill.name)) {
      byName.set(skill.name, skill);
    }
  }
  return Array.from(byName.values());
}

/**
 * Floating right-hand Root AI card for prototyping boards (`/cms/prototypes/:boardId`).
 * Renders as a floating panel on `md+` screens and inside a native `<Dialog>`
 * bottom sheet on narrow mobile viewports (`<768px`).
 */
export function PrototypeAiCard(props: PrototypeAiCardProps) {
  const isDesktop = useMediaQuery('(width >= 48rem)');
  const [config, setConfig] = useState<AiConfigResponse | null>(() => {
    const ctxAi =
      typeof window !== 'undefined' ? window.__ROOT_CTX?.ai : undefined;
    if (ctxAi && Array.isArray(ctxAi.models) && ctxAi.models.length > 0) {
      return {
        enabled: true,
        defaultModel: ctxAi.defaultModel,
        models: ctxAi.models,
        skills: [],
      };
    }
    return null;
  });
  const [configError, setConfigError] = useState('');
  const [initialMessages, setInitialMessages] = useState<UIMessage[] | null>(
    null
  );
  const [selectedModelId, setSelectedModelId] = useState(() => {
    const ctxAi =
      typeof window !== 'undefined' ? window.__ROOT_CTX?.ai : undefined;
    const models = ctxAi?.models || [];
    if (models.length === 0) {
      return '';
    }
    return (
      readStoredSelectedModel(models) ||
      ctxAi?.defaultModel ||
      models[0]?.id ||
      ''
    );
  });

  // Load AI model configuration once on mount.
  useEffect(() => {
    let active = true;
    fetch('/cms/api/ai.config', {credentials: 'include'})
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`ai.config returned ${res.status}`);
        }
        const data = (await res.json()) as AiConfigResponse;
        if (!active) {
          return;
        }
        setConfig(data);
        const models = data.models || [];
        setSelectedModelId((current) => {
          if (current && models.some((m) => m.id === current)) {
            return current;
          }
          return (
            readStoredSelectedModel(models) ||
            data.defaultModel ||
            models[0]?.id ||
            ''
          );
        });
      })
      .catch((err) => {
        if (active) {
          setConfigError(String(err));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const boardId = props.bundle.board.id;
  const [initialChatId, setInitialChatId] = useState(
    () => readCachedPrototypeAiSession(boardId)?.chatId || ''
  );
  // Incremented by "New chat" to start a fresh session.
  const [sessionNonce, setSessionNonce] = useState(0);
  const [streaming, setStreaming] = useState(false);
  // Suppresses unmount saves on the outgoing session when "New chat" is clicked.
  const sessionClearedRef = useRef(false);

  // Load persisted per-user chat history for this board on mount.
  useEffect(() => {
    let active = true;
    const cached = readCachedPrototypeAiSession(boardId);
    setInitialMessages(null);
    apiGetPrototypeAiChat(boardId)
      .then(({session: serverSession}) => {
        if (!active) {
          return;
        }
        const chosen =
          cached &&
          (!serverSession || cached.updatedAt > serverSession.updatedAt)
            ? cached
            : serverSession;
        if (chosen) {
          writeCachedPrototypeAiSession(boardId, chosen);
          setInitialChatId(chosen.chatId || '');
          setInitialMessages((chosen.messages as UIMessage[]) || []);
          if (chosen.modelId) {
            setSelectedModelId((prev) => prev || chosen.modelId || '');
          }
          props.onChatLinked?.(chosen.chatId || '');
        } else {
          setInitialChatId('');
          setInitialMessages([]);
        }
      })
      .catch((err) => {
        console.error('failed to load prototype AI chat history', err);
        if (!active) {
          return;
        }
        if (cached) {
          setInitialChatId(cached.chatId || '');
          setInitialMessages((cached.messages as UIMessage[]) || []);
          if (cached.modelId) {
            setSelectedModelId((prev) => prev || cached.modelId || '');
          }
        } else {
          setInitialMessages([]);
        }
      });
    return () => {
      active = false;
    };
  }, [boardId]);

  const models = config?.models || [];
  const selectedModel =
    models.find((m) => m.id === selectedModelId) || models[0];
  const isEnabled = Boolean(config?.enabled) && models.length > 0;
  const skills = useMemo(
    () => mergeSkillSummaries(config?.skills),
    [config?.skills]
  );

  // Release any queued creation prompt when chat models are not configured so
  // the empty-board loading skeleton does not remain active indefinitely.
  useEffect(() => {
    if ((config || configError) && !isEnabled && props.queuedPrompt) {
      props.onQueuedPromptHandled?.();
    }
  }, [
    config,
    configError,
    isEnabled,
    props.queuedPrompt,
    props.onQueuedPromptHandled,
  ]);

  const selectedFrame = useMemo(
    () =>
      props.selectedFrameId
        ? props.bundle.frames.find((f) => f.id === props.selectedFrameId) ||
          null
        : null,
    [props.bundle.frames, props.selectedFrameId]
  );

  const selectedBlock = useMemo<PrototypeBlock | null>(() => {
    if (!selectedFrame || !props.selectedBlockKey) {
      return null;
    }
    const entry = selectedFrame.blocks?.[props.selectedBlockKey];
    if (entry && !Array.isArray(entry) && typeof entry === 'object') {
      return entry as PrototypeBlock;
    }
    return null;
  }, [selectedFrame, props.selectedBlockKey]);

  const subtitle = selectedFrame
    ? `Editing ${selectedFrame.title}`
    : `Editing ${props.bundle.board.title}`;

  // Starts an empty conversation, clearing the user's persisted session for
  // this board so returning to the page starts fresh until a new message is sent.
  const handleNewChat = async () => {
    sessionClearedRef.current = true;
    clearCachedPrototypeAiSession(boardId);
    writePrototypeAiUiState(boardId, {draftText: ''});
    try {
      await apiClearPrototypeAiChat(boardId);
    } catch (err) {
      sessionClearedRef.current = false;
      showErrorNotification(err, {title: 'Failed to start a new chat'});
      return;
    }
    props.onChatLinked?.('');
    setInitialChatId('');
    setInitialMessages([]);
    setSessionNonce((nonce) => nonce + 1);
  };

  const sessionProps: PrototypeAiCardProps = {
    ...props,
    onStreamingChange: (value) => {
      setStreaming(value);
      props.onStreamingChange?.(value);
    },
  };

  const handleSelectModel = (modelId: string) => {
    setSelectedModelId(modelId);
    persistSelectedModel(modelId);
  };

  const cardBody = (
    <>
      <div className="PrototypeAiCard__header flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3.5 py-2.5">
        <div className="PrototypeAiCard__heading min-w-0 flex-1">
          <div className="PrototypeAiCard__title flex items-center gap-1.5 text-sm font-semibold leading-tight text-strong">
            <IconRobot size={15} className="shrink-0" aria-hidden="true" />
            <span>Root AI</span>
          </div>
          <div
            className="PrototypeAiCard__subtitle mt-0.5 truncate text-xs text-muted"
            title={subtitle}
          >
            {subtitle}
          </div>
        </div>
        <div className="PrototypeAiCard__headerActions flex shrink-0 items-center gap-1">
          <IconButton
            size="xs"
            label="New chat"
            tooltip={isDesktop}
            disabled={streaming || !isEnabled}
            onClick={handleNewChat}
          >
            <IconMessagePlus />
          </IconButton>
          <IconButton
            size="xs"
            label="Close Root AI"
            tooltip={isDesktop}
            onClick={props.onClose}
          >
            <IconX />
          </IconButton>
        </div>
      </div>

      {(!config && !configError) || initialMessages === null ? (
        <div className="PrototypeAiCard__loading flex min-h-40 flex-1 items-center justify-center text-muted">
          <Spinner size="md" />
        </div>
      ) : !isEnabled ? (
        <NotConfiguredNotice error={configError} />
      ) : (
        <PrototypeAiChatSession
          key={`${boardId}:${sessionNonce}`}
          props={sessionProps}
          initialChatId={initialChatId}
          initialMessages={initialMessages}
          sessionClearedRef={sessionClearedRef}
          models={models}
          selectedModel={selectedModel}
          onSelectModel={handleSelectModel}
          selectedFrame={selectedFrame}
          selectedBlock={selectedBlock}
          skills={skills}
        />
      )}
    </>
  );

  if (!isDesktop) {
    return (
      <Dialog
        open={!props.hidden}
        onClose={props.onClose}
        withCloseButton={false}
        size="full"
        aria-label="Root AI"
        className="PrototypeAiCard__dialog"
        classNames={{
          panel: 'h-full overflow-hidden',
          body: 'flex min-h-0 flex-1 flex-col overflow-hidden p-0 pt-0',
        }}
      >
        <div className="PrototypeAiCard PrototypeAiCard--mobile flex min-h-0 flex-1 flex-col bg-surface">
          {cardBody}
        </div>
      </Dialog>
    );
  }

  return (
    <aside
      aria-label="Root AI"
      aria-hidden={props.hidden ? 'true' : undefined}
      className={cn(
        'PrototypeAiCard absolute top-14 right-3 bottom-3 z-20 flex w-92 max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-lg',
        props.hidden && 'hidden'
      )}
    >
      {cardBody}
    </aside>
  );
}

function NotConfiguredNotice(props: {error?: string}) {
  return (
    <div className="PrototypeAiCard__notEnabled flex flex-1 flex-col items-center justify-center gap-2.5 px-6 py-8 text-center">
      <div className="flex size-10 items-center justify-center rounded-full border border-border bg-page text-muted">
        <IconRobot size={20} />
      </div>
      <div className="text-sm font-semibold text-strong">
        Root AI is not configured
      </div>
      <p className="m-0 text-xs leading-normal text-muted">
        Add an{' '}
        <code className="rounded-sm bg-surface-subtle px-1 font-mono">
          ai.models
        </code>{' '}
        entry to{' '}
        <code className="rounded-sm bg-surface-subtle px-1 font-mono">
          cmsPlugin()
        </code>{' '}
        in{' '}
        <code className="rounded-sm bg-surface-subtle px-1 font-mono">
          root.config.ts
        </code>
        .
      </p>
      {props.error && (
        <pre className="mt-1 max-w-full overflow-auto rounded-md border border-danger-line bg-danger-soft px-2.5 py-1.5 font-mono text-xs text-danger">
          {props.error}
        </pre>
      )}
    </div>
  );
}

interface PrototypeAiChatSessionProps {
  props: PrototypeAiCardProps;
  initialChatId: string;
  initialMessages: UIMessage[];
  sessionClearedRef: {current: boolean};
  models: ModelInfo[];
  selectedModel?: ModelInfo;
  onSelectModel: (modelId: string) => void;
  selectedFrame: PrototypeFrame | null;
  selectedBlock: PrototypeBlock | null;
  skills: SerializedAiSkillSummary[];
}

function PrototypeAiChatSession({
  props,
  initialChatId,
  initialMessages,
  sessionClearedRef,
  models,
  selectedModel,
  onSelectModel,
  selectedFrame,
  selectedBlock,
  skills,
}: PrototypeAiChatSessionProps) {
  const [chatId] = useState(() => initialChatId || generateChatId());
  const sessionCreatedAtRef = useRef<number>(Date.now());
  const linkedChatIdRef = useRef<string>(initialChatId);
  const propsRef = useRef(props);
  propsRef.current = props;
  const selectedModelRef = useRef(selectedModel);
  selectedModelRef.current = selectedModel;

  // Reset `sessionClearedRef` when a fresh session mounts.
  useEffect(() => {
    sessionClearedRef.current = false;
  }, [sessionClearedRef]);

  // Keep a mutable live view of frames and components so multi-step tool calls
  // within a single turn always see mutations from previous steps immediately
  // without being overwritten by intermediate chat-stream re-renders.
  const liveFramesRef = useRef<PrototypeFrame[]>(props.bundle.frames);
  useEffect(() => {
    const incomingById = new Map<string, PrototypeFrame>();
    for (const frame of props.bundle.frames) {
      incomingById.set(frame.id, frame);
    }
    for (const prev of liveFramesRef.current) {
      const incoming = incomingById.get(prev.id);
      if (incoming && (prev.updatedAt || 0) > (incoming.updatedAt || 0)) {
        incomingById.set(prev.id, prev);
      }
    }
    liveFramesRef.current = Array.from(incomingById.values());
  }, [props.bundle.frames]);

  const liveComponentsRef = useRef<Record<string, PrototypeComponentSpec>>(
    props.bundle.components
  );
  useEffect(() => {
    const next: Record<string, PrototypeComponentSpec> = {
      ...props.bundle.components,
    };
    for (const [name, prev] of Object.entries(liveComponentsRef.current)) {
      const incoming = next[name];
      if (incoming && (prev.updatedAt || 0) > (incoming.updatedAt || 0)) {
        next[name] = prev;
      }
    }
    liveComponentsRef.current = next;
  }, [props.bundle.components]);

  const liveAnnotationsRef = useRef<PrototypeAnnotation[]>(
    props.bundle.annotations || []
  );
  useEffect(() => {
    const incomingById = new Map<string, PrototypeAnnotation>();
    for (const annotation of props.bundle.annotations || []) {
      incomingById.set(annotation.id, annotation);
    }
    for (const prev of liveAnnotationsRef.current) {
      const incoming = incomingById.get(prev.id);
      if (incoming && (prev.updatedAt || 0) > (incoming.updatedAt || 0)) {
        incomingById.set(prev.id, prev);
      }
    }
    liveAnnotationsRef.current = Array.from(incomingById.values());
  }, [props.bundle.annotations]);

  const projectContextCacheRef = useRef<PrototypeProjectContext | null>(null);
  const turnConfigCacheRef = useRef<{
    key: string;
    config: ClientTurnConfig;
  } | null>(null);
  const handledQueuedPromptIdRef = useRef<string | number | null>(null);
  const needsServerSaveRef = useRef(false);
  const lastCacheWriteAtRef = useRef(0);
  const [retryState, setRetryState] = useState<AiRateLimitRetryState | null>(
    null
  );

  const persistSession = useCallback(
    async (
      messagesToSave: UIMessage[],
      options?: {keepalive?: boolean}
    ): Promise<void> => {
      if (sessionClearedRef.current || messagesToSave.length === 0) {
        return;
      }
      const currentProps = propsRef.current;
      const boardId = currentProps.bundle.board.id;
      const modelId = selectedModelRef.current?.id;
      const now = Date.now();

      writeCachedPrototypeAiSession(boardId, {
        chatId,
        ...(modelId ? {modelId} : {}),
        messages: messagesToSave,
        createdAt: sessionCreatedAtRef.current,
        updatedAt: now,
      });

      if (!linkedChatIdRef.current) {
        linkedChatIdRef.current = chatId;
        currentProps.onChatLinked?.(chatId);
      }

      needsServerSaveRef.current = false;
      try {
        await apiSavePrototypeAiChat(
          {
            boardId,
            chatId,
            modelId,
            messages: messagesToSave,
          },
          options
        );
      } catch (err) {
        needsServerSaveRef.current = true;
        console.error('failed to persist prototype AI chat', err);
      }
    },
    [chatId, sessionClearedRef]
  );

  const handleTurnFinish = useCallback(() => {
    // Refresh the board so it reflects everything the AI changed this turn;
    // chat persistence runs once `isStreaming` settles to false with final ids.
    propsRef.current.onTurnFinished?.();
  }, []);

  const transport = useMemo(
    () =>
      createClientChatTransport({
        loadTurnConfig: async (abortSignal): Promise<ClientTurnConfig> => {
          const currentProps = propsRef.current;
          const boardId = currentProps.bundle.board.id;
          const modelId = selectedModelRef.current?.id || '';
          const frameSignature = liveFramesRef.current
            .map((f) => `${f.id}:${f.updatedAt || 0}`)
            .join(',');
          const cacheKey = [
            boardId,
            modelId,
            currentProps.selectedFrameId || '',
            currentProps.selectedBlockKey || '',
            frameSignature,
          ].join('|');
          const cached = turnConfigCacheRef.current;
          if (
            cached &&
            cached.key === cacheKey &&
            !testClientModelExpired(cached.config.model)
          ) {
            return cached.config;
          }
          const config = await apiPreparePrototypeAiTurn(
            {
              boardId,
              modelId: modelId || undefined,
              selectedFrameId: currentProps.selectedFrameId,
              selectedBlockKey: currentProps.selectedBlockKey,
            },
            {signal: abortSignal}
          );
          const merged: ClientTurnConfig = {
            ...config,
            skills: mergeSkills(config.skills),
          };
          turnConfigCacheRef.current = {key: cacheKey, config: merged};
          return merged;
        },
        buildTools: (model) => {
          if (!model.capabilities.tools) {
            return {};
          }
          return {
            ...createReadOnlyClientCmsTools({stripLocalizedMetadata: true}),
            ...createPrototypeAiTools({
              getState: () => {
                const currentProps = propsRef.current;
                return {
                  board: currentProps.bundle.board,
                  activePageId: currentProps.activePageId,
                  selectedFrameId: currentProps.selectedFrameId,
                  selectedBlockKey: currentProps.selectedBlockKey,
                  frames: liveFramesRef.current,
                  components: liveComponentsRef.current,
                  comments: currentProps.bundle.comments,
                  annotations: liveAnnotationsRef.current,
                };
              },
              getProjectContext: async (options) => {
                if (!options?.componentNames?.length) {
                  if (projectContextCacheRef.current) {
                    return projectContextCacheRef.current;
                  }
                  const ctx = await apiGetPrototypeContext();
                  projectContextCacheRef.current = ctx;
                  return ctx;
                }
                return apiGetPrototypeContext(options);
              },
              saveFrame: async (frame) => {
                const currentProps = propsRef.current;
                const saved = await apiSavePrototypeFrame({
                  boardId: currentProps.bundle.board.id,
                  frame,
                });
                const existingIdx = liveFramesRef.current.findIndex(
                  (f) => f.id === saved.id
                );
                if (existingIdx >= 0) {
                  const next = [...liveFramesRef.current];
                  next[existingIdx] = saved;
                  liveFramesRef.current = next;
                } else {
                  liveFramesRef.current = [...liveFramesRef.current, saved];
                }
                currentProps.onFrameMutated?.(saved);
                return saved;
              },
              saveAnnotation: async (annotation) => {
                const currentProps = propsRef.current;
                const saved = await apiSavePrototypeAnnotation({
                  boardId: currentProps.bundle.board.id,
                  annotation,
                });
                const existingIdx = liveAnnotationsRef.current.findIndex(
                  (item) => item.id === saved.id
                );
                if (existingIdx >= 0) {
                  const next = [...liveAnnotationsRef.current];
                  next[existingIdx] = saved;
                  liveAnnotationsRef.current = next;
                } else {
                  liveAnnotationsRef.current = [
                    ...liveAnnotationsRef.current,
                    saved,
                  ];
                }
                currentProps.onAnnotationMutated?.(saved);
                return saved;
              },
              updateBoard: async (patch) => {
                const currentProps = propsRef.current;
                const updated = await apiUpdatePrototypeBoard({
                  boardId: currentProps.bundle.board.id,
                  ...patch,
                });
                currentProps.onBoardMutated?.(updated);
                return updated;
              },
              saveComponent: async (spec) => {
                const currentProps = propsRef.current;
                const saved = await apiSavePrototypeComponent({
                  boardId: currentProps.bundle.board.id,
                  spec,
                });
                liveComponentsRef.current = {
                  ...liveComponentsRef.current,
                  [saved.name]: saved,
                };
                currentProps.onComponentMutated?.(saved);
                return saved;
              },
            }),
          };
        },
        onFinish: handleTurnFinish,
        onRetryStatus: setRetryState,
      }),
    [handleTurnFinish]
  );

  const {messages, sendMessage, regenerate, clearError, status, error, stop} =
    useChat({
      id: chatId,
      messages: initialMessages,
      transport,
    });

  const isStreaming = status === 'streaming' || status === 'submitted';
  const messagesRef = useRef<UIMessage[]>(messages);
  messagesRef.current = messages;
  const initialMessageCountRef = useRef(initialMessages.length);
  const wasStreamingRef = useRef(false);

  // Write-through cache whenever messages update (throttled while streaming so
  // large HTML tool deltas do not block the main thread), and persist to the
  // server right away when a new user prompt is submitted.
  useEffect(() => {
    if (sessionClearedRef.current || messages.length === 0) {
      return;
    }
    if (
      messages === initialMessages &&
      messages.length === initialMessageCountRef.current
    ) {
      return;
    }
    const last = messages[messages.length - 1];
    if (last?.role === 'user') {
      void persistSession(messages);
      return;
    }
    if (isStreaming) {
      needsServerSaveRef.current = true;
    }
    const now = Date.now();
    if (!isStreaming || now - lastCacheWriteAtRef.current >= 500) {
      lastCacheWriteAtRef.current = now;
      const boardId = propsRef.current.bundle.board.id;
      const modelId = selectedModelRef.current?.id;
      writeCachedPrototypeAiSession(boardId, {
        chatId,
        ...(modelId ? {modelId} : {}),
        messages,
        createdAt: sessionCreatedAtRef.current,
        updatedAt: now,
      });
    }
  }, [
    messages,
    initialMessages,
    isStreaming,
    chatId,
    persistSession,
    sessionClearedRef,
  ]);

  // Save partial/stopped turns when streaming ends without `onFinish` (e.g.
  // user clicked Stop or the stream errored).
  useEffect(() => {
    propsRef.current.onStreamingChange?.(isStreaming);
    if (!isStreaming) {
      setRetryState(null);
    }
    if (wasStreamingRef.current && !isStreaming) {
      if (needsServerSaveRef.current && messagesRef.current.length > 0) {
        void persistSession(messagesRef.current);
      }
    }
    wasStreamingRef.current = isStreaming;
  }, [isStreaming, persistSession]);

  // Closing the card or leaving the page stops any response in progress and
  // flushes any unsaved conversation state with `keepalive`.
  const stopRef = useRef(stop);
  stopRef.current = stop;
  const persistSessionRef = useRef(persistSession);
  persistSessionRef.current = persistSession;
  useEffect(() => {
    return () => {
      stopRef.current();
      propsRef.current.onStreamingChange?.(false);
      if (
        !sessionClearedRef.current &&
        needsServerSaveRef.current &&
        messagesRef.current.length > 0
      ) {
        void persistSessionRef.current(messagesRef.current, {keepalive: true});
      }
    };
  }, [sessionClearedRef]);

  const send = useCallback(
    (text: string, attachments: ImageAttachment[] = []) => {
      const trimmed = text.trim();
      if (!trimmed && attachments.length === 0) {
        return;
      }
      sendMessage({
        text: trimmed,
        files: attachments.map((attachment) => ({
          type: 'file',
          mediaType: attachment.mediaType,
          url: attachment.url,
          filename: attachment.filename,
        })),
      });
    },
    [sendMessage]
  );

  // Auto-submit external prompts queued from Comments or New Prototype modal.
  useEffect(() => {
    const queued = props.queuedPrompt;
    if (!queued || !selectedModel || isStreaming) {
      return;
    }
    if (handledQueuedPromptIdRef.current === queued.id) {
      return;
    }
    const text = queued.text.trim();
    const attachments = queued.attachments || [];
    if (!text && attachments.length === 0) {
      return;
    }
    handledQueuedPromptIdRef.current = queued.id;
    send(text, attachments);
    propsRef.current.onQueuedPromptHandled?.();
  }, [
    props.queuedPrompt?.id,
    props.queuedPrompt?.text,
    props.queuedPrompt?.attachments,
    selectedModel?.id,
    isStreaming,
    send,
  ]);

  const fallbackModel = useMemo(
    () =>
      error && isTransientAiError(error)
        ? models.find((m) => m.id !== selectedModel?.id)
        : undefined,
    [error, models, selectedModel?.id]
  );

  const handleRetryWithFallback = useCallback(() => {
    if (!fallbackModel) {
      return;
    }
    selectedModelRef.current = fallbackModel;
    turnConfigCacheRef.current = null;
    onSelectModel(fallbackModel.id);
    clearError();
    void regenerate();
  }, [fallbackModel, onSelectModel, clearError, regenerate]);

  return (
    <>
      <ConversationStream
        messages={messages}
        status={status}
        isStreaming={isStreaming}
        retryState={retryState}
        frames={props.bundle.frames}
        modelLabel={selectedModel?.label}
        onSelectStarterPrompt={(prompt) => send(prompt)}
      />

      {error && (
        <ChatErrorNotice
          className="PrototypeAiCard__error mx-3 mb-2 shrink-0 px-3 py-2 text-xs"
          error={error}
          busy={isStreaming}
          fallbackModelLabel={fallbackModel?.label}
          onRetryWithFallback={
            fallbackModel ? handleRetryWithFallback : undefined
          }
          onRetry={() => regenerate()}
          onDismiss={clearError}
        />
      )}

      <ComposerFooter
        boardId={props.bundle.board.id}
        disabled={!selectedModel}
        canAttach={Boolean(selectedModel?.capabilities.attachments)}
        isStreaming={isStreaming}
        focusKey={props.focusKey}
        models={models}
        selectedModel={selectedModel}
        onSelectModel={onSelectModel}
        skills={skills}
        selectedFrame={selectedFrame}
        selectedBlock={selectedBlock}
        onClearContext={props.onClearContext}
        onSend={send}
        onStop={stop}
      />
    </>
  );
}

/** Tracks elapsed whole seconds while `active` is true, resetting on `resetKey`. */
function useElapsedSeconds(
  active: boolean,
  resetKey?: string | number
): number {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!active) {
      setElapsed(0);
      return;
    }
    const startedAt = Date.now();
    setElapsed(0);
    const id = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [active, resetKey]);
  return elapsed;
}

/** Formats elapsed seconds compactly (`4s`, `1m 12s`). */
function formatElapsedSeconds(seconds: number): string {
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

/** Tool names that mutate board frames, components, annotations, or metadata. */
const MUTATION_TOOL_NAMES = new Set([
  'frame_create',
  'frame_duplicate',
  'frame_edit',
  'component_save_spec',
  'annotation_add',
  'board_set_thumbnail',
]);

/** Extracts the tool name from an AI SDK UI message part, or `null` if not a tool. */
function getToolPartName(part: any): string | null {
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
function extractLatestReasoningSnippet(text: string | undefined): string {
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

/** Extracts a soft tool error message when a tool returned `{ok/created/updated: false, error}`. */
function extractToolSoftError(output: unknown): string | null {
  if (!output || typeof output !== 'object') {
    return null;
  }
  const rec = output as Record<string, unknown>;
  const failed =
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
 * Derives the live bottom phase label when the model is between visible stream
 * deltas (pre-flight prepare, 0-byte extended thinking, or inter-step planning).
 */
function deriveStreamingPhaseLabel(options: {
  status: string;
  lastMessage: UIMessage | undefined;
  phaseElapsed: number;
  modelLabel?: string;
}): string {
  const {status, lastMessage, phaseElapsed, modelLabel} = options;
  if (status === 'submitted') {
    if (phaseElapsed < 3) {
      return 'Preparing board context…';
    }
    return modelLabel ? `Connecting to ${modelLabel}…` : 'Connecting to model…';
  }

  const parts =
    lastMessage?.role === 'assistant' ? (lastMessage.parts as any[]) || [] : [];
  let completedTools = 0;
  let hasCompletedMutation = false;
  for (const part of parts) {
    const toolName = getToolPartName(part);
    if (toolName && part.state === 'output-available') {
      completedTools += 1;
      if (MUTATION_TOOL_NAMES.has(toolName)) {
        hasCompletedMutation = true;
      }
    }
  }

  if (hasCompletedMutation) {
    return phaseElapsed < 6
      ? 'Summarizing changes…'
      : 'Finishing design updates…';
  }
  if (completedTools > 0) {
    return phaseElapsed < 6
      ? 'Planning frame updates…'
      : 'Drafting layout & markup…';
  }
  if (phaseElapsed < 4) {
    return 'Thinking…';
  }
  if (phaseElapsed < 10) {
    return 'Analyzing board & components…';
  }
  return 'Planning design changes…';
}

interface ConversationStreamProps {
  messages: UIMessage[];
  status: string;
  isStreaming: boolean;
  retryState: AiRateLimitRetryState | null;
  frames: PrototypeFrame[];
  modelLabel?: string;
  onSelectStarterPrompt: (prompt: string) => void;
}

function ConversationStream(props: ConversationStreamProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [props.messages, props.isStreaming]);

  const lastMessage = props.messages[props.messages.length - 1];
  const lastParts =
    lastMessage?.role === 'assistant' ? (lastMessage.parts as any[]) || [] : [];

  // Only inspect parts in the CURRENT step (after the latest `step-start`) so
  // Step 1 preamble text or completed tools never suppress Step 2+ status rows.
  let lastStepStartIdx = -1;
  for (let i = lastParts.length - 1; i >= 0; i--) {
    if (lastParts[i]?.type === 'step-start') {
      lastStepStartIdx = i;
      break;
    }
  }
  const currentStepParts = lastParts.slice(lastStepStartIdx + 1);
  const tailPart = currentStepParts[currentStepParts.length - 1];

  const hasActiveStepIndicator =
    lastMessage?.role === 'assistant' &&
    (currentStepParts.some((part: any) => {
      if (part.type === 'reasoning' && part.state === 'streaming') {
        return true;
      }
      const toolName = getToolPartName(part);
      return (
        Boolean(toolName) &&
        (part.state === 'input-streaming' || part.state === 'input-available')
      );
    }) ||
      (tailPart?.type === 'text' && Boolean(tailPart.text?.trim())));

  const isWaitingOnRetry = props.isStreaming && props.retryState !== null;
  const showPhaseFooter =
    props.isStreaming && (isWaitingOnRetry || !hasActiveStepIndicator);
  const phaseResetKey = `${props.status}:${lastMessage?.id || 'pending'}:${lastStepStartIdx}:${lastParts.length}`;
  const phaseElapsed = useElapsedSeconds(showPhaseFooter, phaseResetKey);
  const turnElapsed = useElapsedSeconds(
    props.isStreaming,
    props.messages.length > 0 ? props.messages[0]?.id : 'empty'
  );
  // Ticks once per second while a rate-limit retry countdown is active.
  useElapsedSeconds(
    isWaitingOnRetry,
    props.retryState
      ? `${props.retryState.attempt}:${props.retryState.delayMs}`
      : 'idle'
  );

  if (props.messages.length === 0) {
    return (
      <div
        ref={scrollRef}
        className="PrototypeAiCard__stream PrototypeAiCard__stream--empty flex min-h-0 flex-1 flex-col justify-center gap-3 overflow-y-auto px-4 py-6"
      >
        <div className="flex flex-col items-center gap-1.5 text-center">
          <div className="flex size-9 items-center justify-center rounded-full border border-border bg-page text-strong">
            <IconRobot size={18} />
          </div>
          <div className="text-sm font-semibold text-strong">
            Design with Root AI
          </div>
          <p className="m-0 max-w-72 text-xs leading-relaxed text-muted">
            Generate side-by-side layout variants, refine selected blocks, or
            address open comments using your site components and brand tokens.
          </p>
        </div>
        <div className="PrototypeAiCard__starters flex flex-col gap-1.5">
          {STARTER_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className="PrototypeAiCard__starter cursor-pointer appearance-none rounded-md border border-border bg-page px-2.5 py-2 text-left font-sans text-xs text-fg transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              onClick={() => props.onSelectStarterPrompt(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const phaseLabel =
    isWaitingOnRetry && props.retryState
      ? formatRateLimitRetryLabel(props.retryState)
      : showPhaseFooter
        ? deriveStreamingPhaseLabel({
            status: props.status,
            lastMessage,
            phaseElapsed,
            modelLabel: props.modelLabel,
          })
        : '';

  const phaseFooterNode = showPhaseFooter ? (
    <StatusStepRow
      className="PrototypeAiCard__toolStatus"
      live
      icon={
        <span
          className={cn(
            'PrototypeAiCard__toolDot size-1.5 animate-pulse rounded-full',
            isWaitingOnRetry ? 'bg-warning' : 'bg-info'
          )}
          aria-hidden="true"
        />
      }
      label={phaseLabel}
      elapsed={
        !isWaitingOnRetry && turnElapsed >= 2
          ? formatElapsedSeconds(turnElapsed)
          : undefined
      }
    />
  ) : null;

  return (
    <div
      ref={scrollRef}
      className="PrototypeAiCard__stream flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-3"
    >
      {props.messages.map((message, index) => {
        const isLast = index === props.messages.length - 1;
        const isActiveAssistant = isLast && message.role === 'assistant';
        return (
          <MessageBubble
            key={message.id || index}
            message={message}
            isStreaming={props.isStreaming && isActiveAssistant}
            frames={props.frames}
            trailingStatus={isActiveAssistant ? phaseFooterNode : null}
          />
        );
      })}
      {phaseFooterNode && lastMessage?.role !== 'assistant' && (
        <div className="PrototypeAiCard__assistantRow flex flex-col gap-1.5">
          {phaseFooterNode}
        </div>
      )}
    </div>
  );
}

/**
 * Fixed-geometry single-line step row (`20px` tall, `14x14` leading icon slot)
 * shared by active phase/tool indicators, completed checkmarks, and stopped
 * steps so state transitions never cause vertical or horizontal layout shift.
 */
function StatusStepRow(props: {
  className: string;
  icon: ComponentChildren;
  label: string;
  elapsed?: string;
  live?: boolean;
}) {
  return (
    <div
      className={cn(
        props.className,
        'flex h-5 items-center justify-between gap-2 text-xs leading-none text-muted'
      )}
      role={props.live ? 'status' : undefined}
      aria-live={props.live ? 'polite' : undefined}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="PrototypeAiCard__stepIcon flex size-3.5 shrink-0 items-center justify-center">
          {props.icon}
        </span>
        <span className="truncate leading-snug">{props.label}</span>
      </div>
      {props.elapsed && (
        <span className="PrototypeAiCard__elapsed shrink-0 font-mono text-xs leading-none tabular-nums text-muted">
          {props.elapsed}
        </span>
      )}
    </div>
  );
}

function MessageBubble(props: {
  message: UIMessage;
  isStreaming: boolean;
  frames: PrototypeFrame[];
  trailingStatus?: ComponentChildren;
}) {
  const {message, isStreaming, frames, trailingStatus} = props;
  const parts = (message.parts || []) as any[];

  if (message.role === 'user') {
    const fileParts = parts.filter((part) => part.type === 'file');
    const textParts = parts
      .filter((part) => part.type === 'text' && part.text)
      .map((part) => part.text as string);

    return (
      <div className="PrototypeAiCard__userRow flex justify-end">
        <div className="PrototypeAiCard__userBubble ml-8 flex flex-col gap-2 rounded-lg bg-surface-subtle px-3 py-2 text-sm leading-snug text-fg wrap-break-word">
          {fileParts.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {fileParts.map((part, i) =>
                part.mediaType?.startsWith('image/') ? (
                  <img
                    key={i}
                    src={part.url}
                    alt={part.filename || 'Attached image'}
                    className="block max-h-36 max-w-full rounded-md border border-border object-cover"
                  />
                ) : (
                  <a
                    key={i}
                    href={part.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 text-xs font-medium text-fg no-underline hover:bg-surface-hover"
                  >
                    <IconPaperclip
                      size={12}
                      className="shrink-0 text-muted"
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {part.filename || 'Attached file'}
                    </span>
                  </a>
                )
              )}
            </div>
          )}
          {textParts.length > 0 && (
            <div className="whitespace-pre-wrap">{textParts.join('\n\n')}</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="PrototypeAiCard__assistantRow flex flex-col gap-1.5">
      {parts.map((part, index) => (
        <AssistantPart
          key={part.toolCallId || index}
          part={part}
          isStreaming={isStreaming}
          frames={frames}
        />
      ))}
      {trailingStatus}
    </div>
  );
}

function AssistantPart(props: {
  part: any;
  isStreaming: boolean;
  frames: PrototypeFrame[];
}) {
  const {part, isStreaming, frames} = props;
  const [reasoningOpen, setReasoningOpen] = useState(false);

  const toolName = getToolPartName(part);
  const toolState: string = toolName ? part.state || '' : '';
  const isToolInFlight =
    Boolean(toolName) &&
    isStreaming &&
    (toolState === 'input-streaming' || toolState === 'input-available');
  const isReasoningStreaming =
    part.type === 'reasoning' && isStreaming && part.state === 'streaming';
  const partElapsed = useElapsedSeconds(
    isToolInFlight || isReasoningStreaming,
    part.toolCallId || part.type
  );

  if (part.type === 'text' && part.text) {
    return (
      <div className="PrototypeAiCard__assistantText min-w-0 text-sm leading-relaxed text-fg wrap-break-word">
        <Markdown code={part.text} />
      </div>
    );
  }

  if (part.type === 'reasoning') {
    const hasText = Boolean(part.text && String(part.text).trim());
    if (!hasText && !isReasoningStreaming) {
      return null;
    }
    const snippet = isReasoningStreaming
      ? extractLatestReasoningSnippet(part.text)
      : '';

    return (
      <div className="PrototypeAiCard__reasoning rounded-md border border-border bg-page text-xs">
        <button
          type="button"
          disabled={!hasText}
          className="flex h-7 w-full cursor-pointer appearance-none items-center justify-between gap-1.5 border-0 bg-transparent px-2.5 text-left font-sans text-xs font-medium leading-none text-muted focus-visible:outline-2 focus-visible:outline-focus disabled:cursor-default"
          aria-expanded={hasText ? reasoningOpen : false}
          onClick={() => {
            if (hasText) {
              setReasoningOpen((open) => !open);
            }
          }}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <IconChevronDown
              size={12}
              className={cn(
                'size-3 shrink-0 transition-transform',
                (!reasoningOpen || !hasText) && '-rotate-90',
                !hasText && 'opacity-40'
              )}
            />
            {isReasoningStreaming && (
              <span
                className="PrototypeAiCard__toolDot size-1.5 shrink-0 animate-pulse rounded-full bg-info"
                aria-hidden="true"
              />
            )}
            <span className="shrink-0">
              {isReasoningStreaming ? 'Thinking…' : 'Thought'}
            </span>
            {!reasoningOpen && snippet && (
              <span className="truncate font-normal leading-snug text-muted">
                · {snippet}
              </span>
            )}
          </span>
          {isReasoningStreaming && partElapsed >= 2 && (
            <span className="PrototypeAiCard__elapsed shrink-0 font-mono text-xs leading-none tabular-nums text-muted">
              {formatElapsedSeconds(partElapsed)}
            </span>
          )}
        </button>
        {hasText && reasoningOpen && (
          <div className="px-2.5 pb-2 text-muted wrap-break-word">
            <Markdown code={part.text} />
          </div>
        )}
      </div>
    );
  }

  if (toolName) {
    if (toolState === 'input-streaming' || toolState === 'input-available') {
      if (!isStreaming) {
        const stoppedLabel = prettyPrototypeToolLabel(toolName, part.input, {
          frames,
        }).replace(/…$/, '');
        return (
          <StatusStepRow
            className="PrototypeAiCard__toolStopped"
            icon={
              <IconPlayerStop
                size={12}
                className="size-3 text-muted"
                aria-hidden="true"
              />
            }
            label={`Stopped · ${stoppedLabel}`}
          />
        );
      }
      return (
        <StatusStepRow
          className="PrototypeAiCard__toolStatus"
          live
          icon={
            <span
              className="PrototypeAiCard__toolDot size-1.5 animate-pulse rounded-full bg-info"
              aria-hidden="true"
            />
          }
          label={prettyPrototypeToolLabel(toolName, part.input, {
            state: toolState,
            frames,
          })}
          elapsed={
            partElapsed >= 2 ? formatElapsedSeconds(partElapsed) : undefined
          }
        />
      );
    }

    if (toolState === 'output-available') {
      const softError = extractToolSoftError(part.output);
      if (softError) {
        return (
          <div className="PrototypeAiCard__toolError flex items-start gap-1.5 rounded-md border border-danger-line bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
            <IconAlertCircle
              size={13}
              className="mt-0.5 size-3.5 shrink-0"
              aria-hidden="true"
            />
            <span className="min-w-0 wrap-break-word">{softError}</span>
          </div>
        );
      }
      return (
        <StatusStepRow
          className="PrototypeAiCard__toolDone"
          icon={
            <IconCheck
              size={14}
              className="size-3.5 text-success"
              aria-hidden="true"
            />
          }
          label={prettyPrototypeToolDoneLabel(
            toolName,
            part.input,
            part.output,
            {
              frames,
            }
          )}
        />
      );
    }

    if (toolState === 'output-error' && part.errorText) {
      return (
        <div className="PrototypeAiCard__toolError rounded-md border border-danger-line bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
          {part.errorText}
        </div>
      );
    }
  }

  return null;
}

interface ComposerFooterProps {
  boardId: string;
  disabled: boolean;
  canAttach: boolean;
  isStreaming: boolean;
  focusKey?: number;
  models: ModelInfo[];
  selectedModel?: ModelInfo;
  onSelectModel: (modelId: string) => void;
  skills: SerializedAiSkillSummary[];
  selectedFrame: PrototypeFrame | null;
  selectedBlock: PrototypeBlock | null;
  onClearContext?: (kind: 'frame' | 'block') => void;
  onSend: (text: string, attachments: ImageAttachment[]) => void;
  onStop: () => void;
}

function ComposerFooter(props: ComposerFooterProps) {
  const [text, setText] = useState(
    () => readPrototypeAiUiState(props.boardId)?.draftText || ''
  );
  const [skillIndex, setSkillIndex] = useState(0);
  const [skillMenuDismissed, setSkillMenuDismissed] = useState(false);
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!props.focusKey || props.disabled) {
      return;
    }
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  }, [props.focusKey, props.disabled]);

  useEffect(() => {
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) {
        return;
      }
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
    });
  }, [text]);

  const skillQuery = text.match(/^\/([a-zA-Z0-9_-]*)$/)?.[1];
  const skillMatches =
    skillQuery !== undefined && !skillMenuDismissed
      ? props.skills.filter((skill) =>
          skill.name.toLowerCase().startsWith(skillQuery.toLowerCase())
        )
      : [];
  const activeSkillIndex = Math.min(skillIndex, skillMatches.length - 1);

  const updateText = (value: string) => {
    setText(value);
    writePrototypeAiUiState(props.boardId, {draftText: value});
    setSkillIndex(0);
    setSkillMenuDismissed(false);
  };

  const selectSkill = (skillName: string) => {
    updateText(`/${skillName} `);
    setSkillMenuDismissed(true);
    textareaRef.current?.focus();
  };

  const submit = () => {
    if (props.disabled || props.isStreaming || uploading) {
      return;
    }
    if (!text.trim() && attachments.length === 0) {
      return;
    }
    props.onSend(text, attachments);
    setText('');
    writePrototypeAiUiState(props.boardId, {draftText: ''});
    setAttachments([]);
    if (fileRef.current) {
      fileRef.current.value = '';
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (skillMatches.length > 0) {
      const count = skillMatches.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        setSkillIndex((activeSkillIndex + step + count) % count);
        return;
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        e.preventDefault();
        selectSkill(skillMatches[activeSkillIndex].name);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSkillMenuDismissed(true);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const uploadImage = async (file: File) => {
    setUploading(true);
    try {
      const mediaType = file.type || guessImageMimeType(file.name);
      const data: any = await uploadFileToGCS(file, {disableGci: true});
      setAttachments((prev) => [
        ...prev,
        {
          url: data.src,
          filename: data.filename || file.name,
          mediaType,
        },
      ]);
    } catch (err) {
      showErrorNotification(err, {title: 'Attachment upload failed'});
    } finally {
      setUploading(false);
      if (fileRef.current) {
        fileRef.current.value = '';
      }
    }
  };

  const handleFileChange = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files || []);
    files.forEach(uploadImage);
  };

  const blockChipLabel = props.selectedBlock
    ? props.selectedBlock.proposed
      ? `Proposed · ${props.selectedBlock.label}`
      : props.selectedBlock.label
    : null;

  const hasContextChips = Boolean(blockChipLabel || props.selectedFrame);

  return (
    <div className="PrototypeAiCard__composer relative shrink-0 border-t border-border bg-surface px-3 pt-2.5 pb-3">
      {skillMatches.length > 0 && (
        <div
          className="PrototypeAiCard__skillMenu absolute inset-x-3 bottom-full z-(--cms-z-dropdown) mb-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-surface-raised p-1 shadow-md"
          role="listbox"
          aria-label="AI skills"
        >
          {skillMatches.map((skill, index) => (
            <button
              key={skill.name}
              type="button"
              role="option"
              aria-selected={index === activeSkillIndex}
              className="PrototypeAiCard__skillOption flex w-full cursor-pointer appearance-none flex-col gap-0.5 rounded-md border-0 bg-transparent px-2.5 py-1.5 text-left font-sans text-fg aria-selected:bg-surface-active"
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setSkillIndex(index)}
              onClick={() => selectSkill(skill.name)}
            >
              <span className="text-sm font-medium text-strong">
                /{skill.name}
              </span>
              {skill.description && (
                <span className="text-xs leading-snug text-muted">
                  {skill.description}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {hasContextChips && (
        <div className="PrototypeAiCard__context mb-2 flex flex-wrap items-center gap-1.5">
          <span className="PrototypeAiCard__contextLabel shrink-0 text-xs font-medium text-muted">
            Context
          </span>
          {blockChipLabel && (
            <span
              className={cn(
                'PrototypeAiCard__contextChip inline-flex max-w-full items-center gap-1 rounded-sm border px-1.5 py-0.5 text-xs font-medium',
                props.selectedBlock?.proposed
                  ? 'border-violet/30 bg-violet-soft text-violet-strong'
                  : 'border-border bg-chip text-fg'
              )}
            >
              <span className="truncate">{blockChipLabel}</span>
              {props.onClearContext && (
                <button
                  type="button"
                  aria-label={`Remove ${blockChipLabel} from context`}
                  className="inline-flex size-3.5 shrink-0 cursor-pointer appearance-none items-center justify-center rounded-sm border-0 bg-transparent p-0 text-current opacity-70 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-focus"
                  onClick={() => props.onClearContext?.('block')}
                >
                  <IconX size={11} />
                </button>
              )}
            </span>
          )}
          {props.selectedFrame && (
            <span className="PrototypeAiCard__contextChip inline-flex max-w-full items-center gap-1 rounded-sm border border-border bg-chip px-1.5 py-0.5 text-xs font-medium text-fg">
              <span className="truncate">{props.selectedFrame.title}</span>
              {props.onClearContext && (
                <button
                  type="button"
                  aria-label={`Remove ${props.selectedFrame.title} from context`}
                  className="inline-flex size-3.5 shrink-0 cursor-pointer appearance-none items-center justify-center rounded-sm border-0 bg-transparent p-0 text-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-focus"
                  onClick={() => props.onClearContext?.('frame')}
                >
                  <IconX size={11} />
                </button>
              )}
            </span>
          )}
        </div>
      )}

      {attachments.length > 0 && (
        <div className="PrototypeAiCard__attachments mb-2 flex flex-wrap gap-1.5">
          {attachments.map((attachment, i) => (
            <div
              key={`${attachment.url}-${i}`}
              className="PrototypeAiCard__attachment relative size-14 overflow-hidden rounded-md border border-border bg-surface-hover"
            >
              <img
                src={attachment.url}
                alt={attachment.filename}
                className="size-full object-cover"
              />
              <button
                type="button"
                aria-label={`Remove ${attachment.filename}`}
                className="absolute top-0.5 right-0.5 flex size-4 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-overlay p-0 text-inverse"
                onClick={() =>
                  setAttachments((prev) => prev.filter((_, idx) => idx !== i))
                }
              >
                <IconX size={10} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="PrototypeAiCard__inputBox rounded-lg border border-input-border bg-surface p-2 transition-shadow focus-within:border-border-strong focus-within:shadow-xs">
        <textarea
          ref={textareaRef}
          aria-label="Prompt Root AI"
          className="PrototypeAiCard__textarea block max-h-36 w-full resize-none appearance-none border-0 bg-transparent p-0 font-sans text-sm leading-snug text-input-fg outline-none placeholder:text-input-placeholder"
          placeholder="Describe a change, or type / for skills"
          rows={2}
          value={text}
          disabled={props.disabled}
          onKeyDown={handleKeyDown}
          onChange={(e) => updateText((e.target as HTMLTextAreaElement).value)}
          onPaste={(e) => {
            if (!props.canAttach) {
              return;
            }
            const items = e.clipboardData?.items || [];
            for (const item of items) {
              if (item.kind === 'file' && item.type.startsWith('image/')) {
                const file = item.getAsFile();
                if (file) {
                  uploadImage(file);
                }
              }
            }
          }}
        />

        <div className="PrototypeAiCard__composerBar mt-2 flex items-center justify-between gap-2">
          <div className="PrototypeAiCard__quickActions flex min-w-0 flex-1 items-center gap-1">
            {props.canAttach && (
              <>
                <IconButton
                  size="xs"
                  label="Attach wireframe or screenshot"
                  disabled={props.disabled || uploading}
                  onClick={() => fileRef.current?.click()}
                >
                  {uploading ? <Spinner size="sm" /> : <IconPaperclip />}
                </IconButton>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  aria-hidden="true"
                  tabIndex={-1}
                  onChange={handleFileChange}
                />
              </>
            )}
            {props.models.length > 0 && (
              <Menu
                label="Select AI model"
                placement="top-start"
                trigger={
                  <Button
                    type="button"
                    variant="subtle"
                    size="xs"
                    className="PrototypeAiCard__modelPicker min-w-0 max-w-44 text-xs font-medium text-muted"
                    iconRight={<IconChevronDown />}
                  >
                    <span className="truncate">
                      {props.selectedModel?.label || 'Select model'}
                    </span>
                  </Button>
                }
              >
                {props.models.map((model) => (
                  <MenuItem
                    key={model.id}
                    hint={
                      model.id === props.selectedModel?.id ? (
                        <IconCheck />
                      ) : undefined
                    }
                    onClick={() => props.onSelectModel(model.id)}
                  >
                    <div className="PrototypeAiCard__modelOption flex min-w-44 flex-col gap-0.5">
                      <div className="text-sm font-medium text-fg">
                        {model.label}
                      </div>
                      {model.description && (
                        <div className="text-xs text-muted">
                          {model.description}
                        </div>
                      )}
                    </div>
                  </MenuItem>
                ))}
              </Menu>
            )}
          </div>

          {props.isStreaming ? (
            <IconButton
              className="PrototypeAiCard__stopButton shrink-0"
              variant="subtle"
              size="xs"
              label="Stop generating"
              onClick={props.onStop}
            >
              <IconPlayerStop />
            </IconButton>
          ) : (
            <IconButton
              className="PrototypeAiCard__sendButton shrink-0"
              variant="primary"
              size="xs"
              label="Send prompt"
              disabled={
                props.disabled ||
                uploading ||
                (!text.trim() && attachments.length === 0)
              }
              onClick={submit}
            >
              <IconArrowUp />
            </IconButton>
          )}
        </div>
      </div>
    </div>
  );
}
