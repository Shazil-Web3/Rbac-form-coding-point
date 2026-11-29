import { toastAlert } from '../../utils/alerts';
import { getSelectionLockSummary } from './LockedText';
import type { Editor as TTEditor } from '@tiptap/core';

/** What the lock commands report back through the editor's heading storage. */
interface LockResult {
  lock: boolean;
  denied: boolean;
  partial: boolean;
  none?: boolean;
}

/**
 * The lock button's action (toolbar and the selection pill): locks the selected headings/text, or unlocks
 * them when they are all locked already, with the old editor's rules and messages.
 */
export const toggleSelectionLock = (editor: TTEditor) => {
  const summary = getSelectionLockSummary(editor);
  if (!summary.anything) {
    toastAlert('Select some text (or place the cursor in a heading) to lock it.', 'info');
    return;
  }
  const mode = summary.mode;
  editor.storage.heading.lastResult = null;
  editor.storage.heading.textResult = null;
  const headingDone = editor.commands.toggleHeadingLock(mode);
  const textDone = editor.commands.toggleTextLock(mode);
  editor.commands.focus();
  // read through one variable: the commands above fill the two results in, but TypeScript still thinks they are null here
  const headingStorage: { lastResult: LockResult | null; textResult: LockResult | null } = editor.storage.heading;
  const results = [headingStorage.lastResult, headingStorage.textResult].filter((r): r is LockResult => Boolean(r && !r.none));
  if (!headingDone && !textDone) {
    toastAlert(mode === 'lock' ? 'Reviewers can only lock their own text.' : 'Reviewers can only unlock their own text.', 'warning');
  } else if (results.some((r) => r.partial || r.denied)) {
    toastAlert(mode === 'lock'
      ? 'Only your own text was locked. Other text was not locked.'
      : "Unlocked your text. Other users' locked text remains locked.", 'info');
  }
};

export default toggleSelectionLock;
