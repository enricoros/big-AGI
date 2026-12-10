import * as React from 'react';

import { styled } from '@mui/joy';

import type { TextEditorHandle, TextEditorMode, TextEditorProps } from '~/modules/editor/editor.types';
import { TextEditor, TextEditorModeSwitch } from '~/modules/editor/TextEditor';

import { type ContentScaling, lineHeightChatTextMd } from '~/common/app.theme';
import type { DMessageFragmentId } from '~/common/stores/chat/chat.fragments';
import { Is } from '~/common/util/pwaUtils';
import { ShortcutKey, useGlobalShortcuts } from '~/common/components/shortcuts/useGlobalShortcuts';
import { useUIPreferencesStore } from '~/common/stores/store-ui';


// configuration

/**
 * Note: this will disable the global 'shift+enter' shortcut (and the status message) for this component as well.
 * - #760. Edit Mode not respecting Enter to Send
 * - #770. inconsistent return / shift + return
 * - #771. PR which was not merged (overly complex regex)
 * set to 'undefined' to follow the user preference
 * set to 'true' to force 'enter' to be a newline, which is best for mobile devices where 'shift+enter' is not possible
 */
const FORCE_ENTER_IS_NEWLINE = !Is.Desktop ? true : undefined;


/**
 * The edit box: a soft warning field around the text editor, which draws no box. Colors, outline, focus ring, padding
 * and a minimum height of 2.5 lines, per content scaling. The font size here sizes the label and the minimum height;
 * the text takes the editor's own, from contentScaling.
 */
const EditorBox = styled('div')({
  boxSizing: 'border-box',
  width: 'calc(100% + 2 * var(--Blocks-gutter, 0px))', // edge to edge ('agi-blocks-bleed'): the gutters of its host included
  minWidth: 0,
  minHeight: `calc(2.5em * ${lineHeightChatTextMd} + 0.5rem)`,
  cursor: 'text',
  borderRadius: 'var(--joy-radius-sm)',
  backgroundColor: 'var(--joy-palette-warning-softBg)',
  color: 'var(--joy-palette-warning-softColor)',
  boxShadow: 'inset 1px 0px 3px -2px var(--joy-palette-warning-softColor)',
  outline: '1px solid var(--joy-palette-warning-solidBg)',
  fontFamily: 'var(--joy-fontFamily-body)',
  fontSize: 'var(--joy-fontSize-sm)',
  '--TextEditor-paddingBlock': '0.25rem',
  '--TextEditor-paddingInline': '0.5rem',
  '&[data-scaling="md"]': {
    fontSize: 'var(--joy-fontSize-md)',
    '--TextEditor-paddingInline': '0.75rem',
  },
  // scaling note: in Chat, this can go xs/sm/md, while in Beam, this is xs/xs/sm
  '&[data-scaling="xs"]': {
    fontSize: 'var(--joy-fontSize-xs)',
    minHeight: 'calc(2.5em * var(--joy-lineHeight-md) + 0.5rem)',
    '--TextEditor-paddingInline': '6px',
    boxShadow: 'none', // too small to show this
  },
  '&:focus-within': {
    boxShadow: 'inset 0 0 0 var(--joy-focus-thickness) var(--joy-palette-warning-500)',
  },
  '&[data-scaling="xs"]:focus-within': {
    boxShadow: 'inset 0 0 0 1px var(--joy-palette-warning-500)',
  },
  '&[data-square-top]': {
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
  },
});

const EditorLabel = styled('small')({
  display: 'block',
  padding: '0.25rem',
  color: 'var(--joy-palette-text-icon)',
  cursor: 'initial',
});

/**
 * The mode switch: at the end of the text, and at the bottom of the view while the text runs below it. Only the switch
 * takes the pointer and covers what is under it, so the text beside it stays in reach.
 */
const EditorModeBar = styled('div')({
  position: 'sticky',
  bottom: 0,
  display: 'flex',
  justifyContent: 'flex-end',
  paddingInline: 'var(--TextEditor-paddingInline)',
  paddingBlockEnd: 'var(--TextEditor-paddingBlock)',
  cursor: 'initial',
  pointerEvents: 'none',
  '& > *': {
    pointerEvents: 'auto',
    backgroundColor: 'var(--joy-palette-warning-softBg)',
  },
});


/**
 * The editor of a text part of a message and of the text of an attachment: the text editor in the edit box, with the
 * Enter and Escape rules of message editing. The edited text is held by the caller.
 */
export function BlockEdit_TextFragment(props: {
  // current value
  initialText: string,
  inputLabel?: string,
  fragmentId: DMessageFragmentId,
  enableRestart?: boolean,

  // visual
  contentScaling: ContentScaling,
  editorLanguage: TextEditorProps['language'], // Markdown or plain text, as the part is shown when not editing
  squareTopBorder?: boolean,
  placeholder?: string,
  focusSeq?: number, // focuses the text whenever this changes (a new value per request)

  // edited value
  controlled?: boolean, // if true, the editor will assume enter is new line, and not emit onSubmit
  editedText?: string,
  setEditedText: (fragmentId: DMessageFragmentId, value: string, applyNow: boolean) => void,
  onSubmit: (withControl: boolean) => void,
  onEscapePressed: () => void,
}) {

  // state
  const [isFocused, setIsFocused] = React.useState(false);
  const [editorMode, setEditorMode] = React.useState<TextEditorMode>('source');
  const editorRef = React.useRef<TextEditorHandle>(null);

  // [effect] focus on request (an already mounted editor, e.g. the empty block '+ Text' points at again)
  const { focusSeq } = props;
  React.useEffect(() => {
    if (focusSeq !== undefined)
      editorRef.current?.focus();
  }, [focusSeq]);

  // external
  // NOTE: we disabled `useUIPreferencesStore(state => state.enterIsNewline)` on 2024-06-19, as it's
  //       not a good pattern for this kind of editing and we have buttons to take care of Save/Cancel
  //
  // NOTE2: as per #https://github.com/enricoros/big-AGI/issues/760, this is a UX break of behavior.
  //        adding a configuration option to quickly
  const isControlled = !!props.controlled;
  const enterIsNewline = useUIPreferencesStore(state => isControlled ? true : FORCE_ENTER_IS_NEWLINE !== undefined ? FORCE_ENTER_IS_NEWLINE : state.enterIsNewline);

  // derived state
  const { fragmentId, setEditedText, onSubmit, onEscapePressed } = props;

  // handlers

  const handleTextChange = React.useCallback((text: string) => {
    setEditedText(fragmentId, text, false);
  }, [fragmentId, setEditedText]);

  const handleEnter = React.useCallback(({ shift, ctrl }: { shift: boolean, ctrl: boolean }): boolean => {
    if (enterIsNewline ? shift : !shift) {
      if (!isControlled && (!ctrl || props.enableRestart))
        onSubmit(ctrl);
      return true;
    }
    return ctrl; // [Beam] eat up pure Ctrl+Enter, to not restart beams
  }, [enterIsNewline, isControlled, onSubmit, props.enableRestart]);

  const handleEscape = React.useCallback(() => {
    onEscapePressed();
    return true; // not the global shortcut too, e.g. closing beam after this
  }, [onEscapePressed]);

  const handleFocusText = React.useCallback(() => editorRef.current?.focus(), []);

  const handleBoxClick = React.useCallback((event: React.MouseEvent) => {
    // a click on the box itself is under the last line of the text (beside the mode switch): the text goes on there
    if (event.target === event.currentTarget)
      editorRef.current?.focus('end');
  }, []);

  // shortcuts
  const isEdited = props.editedText !== undefined;
  useGlobalShortcuts('TextFragmentEditor', React.useMemo(() => (isControlled || !isFocused) ? [] : [
    ...(!FORCE_ENTER_IS_NEWLINE ? [] : [{ key: ShortcutKey.Enter, shift: true, description: 'Save', disabled: !isEdited && props.enableRestart !== true, level: 3, action: () => onSubmit(false) }]),
    ...props.enableRestart ? [{ key: ShortcutKey.Enter, ctrl: true, shift: true, description: 'Save & Retry', disabled: !isEdited, level: 3, action: () => onSubmit(true) }] : [],
    { key: ShortcutKey.Esc, description: 'Cancel', level: 3, action: onEscapePressed },
  ], [isControlled, isEdited, isFocused, onEscapePressed, onSubmit, props.enableRestart]));


  return (
    <EditorBox
      data-scaling={props.contentScaling}
      data-square-top={props.squareTopBorder || undefined}
      onClick={handleBoxClick}
      onFocus={isControlled ? undefined : () => setIsFocused(true)}
      onBlur={isControlled ? undefined : () => setIsFocused(false)}
      className='block-edit-text-fragment agi-blocks-bleed'
    >
      {!!props.inputLabel && <EditorLabel>{props.inputLabel}</EditorLabel>}
      <TextEditor
        ref={editorRef}
        value={(!isControlled && props.editedText !== undefined) /* if Controlled, ignore any edited text overlay */
          ? props.editedText /* self-text */
          : props.initialText /* DMessageTextPart text */
        }
        onChange={handleTextChange}
        language={props.editorLanguage}
        mode={editorMode}
        layout='inline'
        contentScaling={props.contentScaling}
        autoFocus
        placeholder={props.placeholder ?? 'Edit the message...'}
        ariaLabel={props.inputLabel ?? 'Text'}
        onEnter={handleEnter}
        onEscape={handleEscape}
        enterKeyHint={enterIsNewline ? 'enter' : 'done'}
      />
      {props.editorLanguage === 'markdown' && (
        <EditorModeBar>
          <TextEditorModeSwitch mode={editorMode} onModeChange={setEditorMode} focusText={handleFocusText} />
        </EditorModeBar>
      )}
    </EditorBox>
  );
}
