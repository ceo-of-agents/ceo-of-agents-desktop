// Copy buttons in the chat.
import { tokens } from '@ceo-of-agents/design-system/tokens';

/** How long the button shows its confirmation before it goes back to the copy icon: the same time as Copy on a message (the design system's undo duration). */
export const COPIED_MS = parseFloat(tokens.motion.duration.undo.value);

/** The code of a rendered block: its text without the single newline the Markdown parser leaves at the end. */
export function codeBlockText(text: string): string {
  return text.replace(/\r?\n$/, '');
}

/** Writes plain text to the clipboard; true when it worked, false when the write was refused or there is no clipboard. */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
