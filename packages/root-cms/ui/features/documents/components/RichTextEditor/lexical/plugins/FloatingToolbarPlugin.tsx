import {$isCodeHighlightNode} from '@lexical/code';
import {$isLinkNode, TOGGLE_LINK_COMMAND} from '@lexical/link';
import {$isListNode, ListNode} from '@lexical/list';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
import {
  $findMatchingParent,
  $getNearestNodeOfType,
  mergeRegister,
} from '@lexical/utils';
import {
  IconBold,
  IconClearFormatting,
  IconCode,
  IconItalic,
  IconLink,
  IconList,
  IconListNumbers,
  IconStrikethrough,
  IconSubscript,
  IconSuperscript,
  IconUnderline,
} from '@tabler/icons-preact';
import {
  $getSelection,
  $isParagraphNode,
  $isRangeSelection,
  $isRootOrShadowRoot,
  $isTextNode,
  COMMAND_PRIORITY_LOW,
  FORMAT_TEXT_COMMAND,
  getDOMSelection,
  LexicalEditor,
  SELECTION_CHANGE_COMMAND,
} from 'lexical';
import {createPortal} from 'preact/compat';
import {Dispatch, useCallback, useEffect, useRef, useState} from 'preact/hooks';
import {getDOMRangeRect, getSelectedNode} from '../utils/selection.js';
import {SHORTCUTS} from '../utils/shortcuts.js';
import {
  clearFormatting,
  formatBulletList,
  formatNumberedList,
} from '../utils/toolbar.js';
import {ToolbarActionIcon} from './ToolbarPlugin.js';

const VERTICAL_GAP = 12;
const HORIZONTAL_OFFSET = 5;

/**
 * Floating toolbar buttons are borderless and black, and get a border while
 * their format is active.
 */
const FLOATING_ICON_CLASSES = 'text-strong aria-pressed:border-input-border';

interface FloatingToolbarProps {
  editor: LexicalEditor;
  anchorElem: HTMLElement;
  variant?: 'document' | 'comment';
  blockType: string;
  isBold: boolean;
  isCode: boolean;
  isItalic: boolean;
  isLink: boolean;
  isStrikethrough: boolean;
  isSubscript: boolean;
  isSuperscript: boolean;
  isUnderline: boolean;
  setIsLinkEditMode: Dispatch<boolean>;
}

function FloatingToolbar(props: FloatingToolbarProps) {
  const {
    editor,
    anchorElem,
    variant,
    blockType,
    isLink,
    isBold,
    isCode,
    isItalic,
    isUnderline,
    isStrikethrough,
    isSubscript,
    isSuperscript,
    setIsLinkEditMode,
  } = props;
  const isCommentVariant = variant === 'comment';
  const popupCharStylesEditorRef = useRef<HTMLDivElement | null>(null);

  const insertLink = useCallback(() => {
    if (!isLink) {
      setIsLinkEditMode(true);
      editor.dispatchCommand(TOGGLE_LINK_COMMAND, '');
    } else {
      setIsLinkEditMode(false);
      editor.dispatchCommand(TOGGLE_LINK_COMMAND, null);
    }
  }, [editor, isLink, setIsLinkEditMode]);

  function mouseMoveListener(e: MouseEvent) {
    if (
      popupCharStylesEditorRef?.current &&
      (e.buttons === 1 || e.buttons === 3)
    ) {
      if (popupCharStylesEditorRef.current.style.pointerEvents !== 'none') {
        const x = e.clientX;
        const y = e.clientY;
        const elementUnderMouse = document.elementFromPoint(x, y);

        if (!popupCharStylesEditorRef.current.contains(elementUnderMouse)) {
          // Mouse is not over the target element => not a normal click, but probably a drag
          popupCharStylesEditorRef.current.style.pointerEvents = 'none';
        }
      }
    }
  }

  function mouseUpListener() {
    if (popupCharStylesEditorRef?.current) {
      if (popupCharStylesEditorRef.current.style.pointerEvents !== 'auto') {
        popupCharStylesEditorRef.current.style.pointerEvents = 'auto';
      }
    }
  }

  useEffect(() => {
    if (popupCharStylesEditorRef?.current) {
      document.addEventListener('mousemove', mouseMoveListener);
      document.addEventListener('mouseup', mouseUpListener);

      return () => {
        document.removeEventListener('mousemove', mouseMoveListener);
        document.removeEventListener('mouseup', mouseUpListener);
      };
    }
    return undefined;
  }, [popupCharStylesEditorRef]);

  const $updateTextFormatFloatingToolbar = useCallback(() => {
    const selection = $getSelection();

    const popupCharStylesEditorElem = popupCharStylesEditorRef.current;
    const nativeSelection = getDOMSelection(editor._window);

    if (popupCharStylesEditorElem === null) {
      return;
    }

    const rootElement = editor.getRootElement();
    if (
      selection !== null &&
      nativeSelection !== null &&
      !nativeSelection.isCollapsed &&
      rootElement !== null &&
      rootElement.contains(nativeSelection.anchorNode)
    ) {
      const rangeRect = getDOMRangeRect(nativeSelection, rootElement);

      setFloatingElemPosition(
        rangeRect,
        popupCharStylesEditorElem,
        anchorElem,
        isLink
      );
    }
  }, [editor, anchorElem, isLink]);

  useEffect(() => {
    const scrollerElem = anchorElem.parentElement;

    const update = () => {
      editor.getEditorState().read(
        () => {
          $updateTextFormatFloatingToolbar();
        },
        {editor}
      );
    };

    window.addEventListener('resize', update);
    if (scrollerElem) {
      scrollerElem.addEventListener('scroll', update);
    }

    return () => {
      window.removeEventListener('resize', update);
      if (scrollerElem) {
        scrollerElem.removeEventListener('scroll', update);
      }
    };
  }, [editor, $updateTextFormatFloatingToolbar, anchorElem]);

  useEffect(() => {
    editor.getEditorState().read(
      () => {
        $updateTextFormatFloatingToolbar();
      },
      {editor}
    );
    return mergeRegister(
      editor.registerUpdateListener(({editorState}) => {
        editorState.read(
          () => {
            $updateTextFormatFloatingToolbar();
          },
          {editor}
        );
      }),

      editor.registerCommand(
        SELECTION_CHANGE_COMMAND,
        () => {
          $updateTextFormatFloatingToolbar();
          return false;
        },
        COMMAND_PRIORITY_LOW
      )
    );
  }, [editor, $updateTextFormatFloatingToolbar]);

  return (
    <div
      ref={popupCharStylesEditorRef}
      className="LexicalEditor__floatingToolbar absolute left-0 top-0 z-10 flex max-w-full flex-wrap gap-0.5 rounded-lg border border-solid border-surface-active bg-surface-raised p-1 align-middle opacity-0 shadow-md transition-opacity duration-500 will-change-transform"
    >
      {editor.isEditable() && (
        <>
          <ToolbarActionIcon
            variant="subtle"
            className={FLOATING_ICON_CLASSES}
            tooltip={`Bold (${SHORTCUTS.BOLD})`}
            active={isBold}
            onClick={() => {
              editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'bold');
            }}
          >
            <IconBold />
          </ToolbarActionIcon>
          <ToolbarActionIcon
            variant="subtle"
            className={FLOATING_ICON_CLASSES}
            tooltip={`Italic (${SHORTCUTS.ITALIC})`}
            active={isItalic}
            onClick={() => {
              editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'italic');
            }}
          >
            <IconItalic />
          </ToolbarActionIcon>
          <ToolbarActionIcon
            variant="subtle"
            className={FLOATING_ICON_CLASSES}
            tooltip={`Underline (${SHORTCUTS.UNDERLINE})`}
            active={isUnderline}
            onClick={() => {
              editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'underline');
            }}
          >
            <IconUnderline />
          </ToolbarActionIcon>
          <ToolbarActionIcon
            variant="subtle"
            className={FLOATING_ICON_CLASSES}
            tooltip={`Strikethrough (${SHORTCUTS.STRIKETHROUGH})`}
            active={isStrikethrough}
            onClick={() => {
              editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'strikethrough');
            }}
          >
            <IconStrikethrough />
          </ToolbarActionIcon>
          {isCommentVariant ? (
            <>
              <ToolbarActionIcon
                variant="subtle"
                className={FLOATING_ICON_CLASSES}
                tooltip={`Bullet list (${SHORTCUTS.BULLET_LIST})`}
                active={blockType === 'bullet'}
                onClick={() => {
                  formatBulletList(editor, blockType);
                }}
              >
                <IconList />
              </ToolbarActionIcon>
              <ToolbarActionIcon
                variant="subtle"
                className={FLOATING_ICON_CLASSES}
                tooltip={`Numbered list (${SHORTCUTS.NUMBERED_LIST})`}
                active={blockType === 'number'}
                onClick={() => {
                  formatNumberedList(editor, blockType);
                }}
              >
                <IconListNumbers />
              </ToolbarActionIcon>
            </>
          ) : (
            <>
              <ToolbarActionIcon
                variant="subtle"
                className={FLOATING_ICON_CLASSES}
                tooltip={`Superscript (${SHORTCUTS.SUPERSCRIPT})`}
                active={isSuperscript}
                onClick={() => {
                  editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'superscript');
                }}
              >
                <IconSuperscript />
              </ToolbarActionIcon>
              <ToolbarActionIcon
                variant="subtle"
                className={FLOATING_ICON_CLASSES}
                tooltip={`Subscript (${SHORTCUTS.SUBSCRIPT})`}
                active={isSubscript}
                onClick={() => {
                  editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'subscript');
                }}
              >
                <IconSubscript />
              </ToolbarActionIcon>
            </>
          )}
          <ToolbarActionIcon
            variant="subtle"
            className={FLOATING_ICON_CLASSES}
            tooltip="Code"
            active={isCode}
            onClick={() => {
              editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'code');
            }}
          >
            <IconCode />
          </ToolbarActionIcon>
          <ToolbarActionIcon
            variant="subtle"
            className={FLOATING_ICON_CLASSES}
            tooltip={`Insert link (${SHORTCUTS.INSERT_LINK})`}
            active={isLink}
            onClick={insertLink}
          >
            <IconLink />
          </ToolbarActionIcon>
          <ToolbarActionIcon
            variant="subtle"
            className={FLOATING_ICON_CLASSES}
            tooltip={`Clear formatting (${SHORTCUTS.CLEAR_FORMATTING})`}
            onClick={() => {
              clearFormatting(editor);
            }}
          >
            <IconClearFormatting />
          </ToolbarActionIcon>
        </>
      )}
    </div>
  );
}

function useFloatingTextFormatToolbar(
  editor: LexicalEditor,
  anchorElem: HTMLElement,
  setIsLinkEditMode: Dispatch<boolean>,
  variant?: 'document' | 'comment'
) {
  const [isText, setIsText] = useState(false);
  const [blockType, setBlockType] = useState('paragraph');
  const [isLink, setIsLink] = useState(false);
  const [isBold, setIsBold] = useState(false);
  const [isCode, setIsCode] = useState(false);
  const [isItalic, setIsItalic] = useState(false);
  const [isStrikethrough, setIsStrikethrough] = useState(false);
  const [isSubscript, setIsSubscript] = useState(false);
  const [isUnderline, setIsUnderline] = useState(false);
  const [isSuperscript, setIsSuperscript] = useState(false);

  const updatePopup = useCallback(() => {
    editor.getEditorState().read(
      () => {
        // Should not pop up the floating toolbar when using IME input.
        if (editor.isComposing()) {
          return;
        }
        const selection = $getSelection();
        const nativeSelection = getDOMSelection(editor._window);
        const rootElement = editor.getRootElement();

        if (
          nativeSelection !== null &&
          (!$isRangeSelection(selection) ||
            rootElement === null ||
            !rootElement.contains(nativeSelection.anchorNode))
        ) {
          setIsText(false);
          return;
        }

        if (!$isRangeSelection(selection)) {
          return;
        }

        const node = getSelectedNode(selection);

        // Update block type for list toggles in comment editors.
        const anchorNode = selection.anchor.getNode();
        let topElement =
          anchorNode.getKey() === 'root'
            ? anchorNode
            : $findMatchingParent(anchorNode, (e) => {
                const p = e.getParent();
                return p !== null && $isRootOrShadowRoot(p);
              });
        if (topElement === null) {
          topElement = anchorNode.getTopLevelElementOrThrow();
        }
        if ($isListNode(topElement)) {
          const parentList = $getNearestNodeOfType<ListNode>(
            anchorNode,
            ListNode
          );
          setBlockType(
            parentList ? parentList.getListType() : topElement.getListType()
          );
        } else {
          setBlockType(topElement.getType());
        }

        // Update text format.
        setIsBold(selection.hasFormat('bold'));
        setIsCode(selection.hasFormat('code'));
        setIsItalic(selection.hasFormat('italic'));
        setIsUnderline(selection.hasFormat('underline'));
        setIsStrikethrough(selection.hasFormat('strikethrough'));
        setIsSubscript(selection.hasFormat('subscript'));
        setIsSuperscript(selection.hasFormat('superscript'));

        // Update links.
        const parent = node.getParent();
        if ($isLinkNode(parent) || $isLinkNode(node)) {
          setIsLink(true);
        } else {
          setIsLink(false);
        }

        if (
          !$isCodeHighlightNode(selection.anchor.getNode()) &&
          selection.getTextContent() !== ''
        ) {
          setIsText($isTextNode(node) || $isParagraphNode(node));
        } else {
          setIsText(false);
        }

        const rawTextContent = selection.getTextContent().replace(/\n/g, '');
        if (!selection.isCollapsed() && rawTextContent === '') {
          setIsText(false);
          return;
        }
      },
      {editor}
    );
  }, [editor]);

  useEffect(() => {
    document.addEventListener('selectionchange', updatePopup);
    return () => {
      document.removeEventListener('selectionchange', updatePopup);
    };
  }, [updatePopup]);

  useEffect(() => {
    return mergeRegister(
      editor.registerUpdateListener(() => {
        updatePopup();
      }),
      editor.registerRootListener(() => {
        if (editor.getRootElement() === null) {
          setIsText(false);
        }
      })
    );
  }, [editor, updatePopup]);

  if (!isText) {
    return null;
  }

  return createPortal(
    <FloatingToolbar
      editor={editor}
      anchorElem={anchorElem}
      variant={variant}
      blockType={blockType}
      isLink={isLink}
      isBold={isBold}
      isCode={isCode}
      isItalic={isItalic}
      isStrikethrough={isStrikethrough}
      isSubscript={isSubscript}
      isSuperscript={isSuperscript}
      isUnderline={isUnderline}
      setIsLinkEditMode={setIsLinkEditMode}
    />,
    anchorElem
  );
}

interface FloatingToolbarPluginProps {
  anchorElem?: HTMLElement;
  variant?: 'document' | 'comment';
  setIsLinkEditMode: Dispatch<boolean>;
}

export function FloatingToolbarPlugin(props: FloatingToolbarPluginProps) {
  const {anchorElem = document.body, variant, setIsLinkEditMode} = props;
  const [editor] = useLexicalComposerContext();
  return useFloatingTextFormatToolbar(
    editor,
    anchorElem,
    setIsLinkEditMode,
    variant
  );
}

export function setFloatingElemPosition(
  targetRect: DOMRect | null,
  floatingElem: HTMLElement,
  anchorElem: HTMLElement,
  isLink: boolean = false,
  verticalGap: number = VERTICAL_GAP,
  horizontalOffset: number = HORIZONTAL_OFFSET
): void {
  const scrollerElem = anchorElem.parentElement;

  if (targetRect === null || !scrollerElem) {
    floatingElem.style.opacity = '0';
    floatingElem.style.transform = 'translate(-10000px, -10000px)';
    return;
  }

  const floatingElemRect = floatingElem.getBoundingClientRect();
  const anchorElementRect = anchorElem.getBoundingClientRect();
  const editorScrollerRect = scrollerElem.getBoundingClientRect();

  let top = targetRect.top - floatingElemRect.height - verticalGap;
  let left = targetRect.left - horizontalOffset;

  // Check if text is end-aligned
  const selection = window.getSelection();
  if (selection && selection.rangeCount > 0) {
    const range = selection.getRangeAt(0);
    const textNode = range.startContainer;
    if (textNode.nodeType === Node.ELEMENT_NODE || textNode.parentElement) {
      const textElement =
        textNode.nodeType === Node.ELEMENT_NODE
          ? (textNode as Element)
          : (textNode.parentElement as Element);
      const textAlign = window.getComputedStyle(textElement).textAlign;

      if (textAlign === 'right' || textAlign === 'end') {
        // For end-aligned text, position the toolbar relative to the text end
        left = targetRect.right - floatingElemRect.width + horizontalOffset;
      }
    }
  }

  if (top < editorScrollerRect.top) {
    // adjusted height for link element if the element is at top
    top +=
      floatingElemRect.height +
      targetRect.height +
      verticalGap * (isLink ? 9 : 2);
  }

  if (left + floatingElemRect.width > editorScrollerRect.right) {
    left = editorScrollerRect.right - floatingElemRect.width - horizontalOffset;
  }

  if (left < editorScrollerRect.left) {
    left = editorScrollerRect.left + horizontalOffset;
  }

  top -= anchorElementRect.top;
  left -= anchorElementRect.left;

  floatingElem.style.opacity = '1';
  floatingElem.style.transform = `translate(${left}px, ${top}px)`;
}
