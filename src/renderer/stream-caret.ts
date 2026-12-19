/** The streaming caret inside the Markdown tree: one node appended to the last text of the last block, so the caret sits right after the last word, not on a line of its own. */

/** The element `Markdown` renders for the caret; it is mapped to the design system's `StreamingCaret` in `components`. */
export const STREAM_CARET_ELEMENT = 'stream-caret';

export interface CaretNode {
  type: string;
  value?: string;
  children?: CaretNode[];
  data?: { hName?: string };
}

/** Blocks that hold inline text: the caret goes at the end of their children. */
const TEXT_BLOCKS = new Set(['paragraph', 'heading', 'tableCell']);
/** Containers: the caret goes into their last child. */
const CONTAINERS = new Set(['root', 'list', 'listItem', 'blockquote', 'table', 'tableRow']);

const caretNode = (): CaretNode => ({ type: 'text', value: '', data: { hName: STREAM_CARET_ELEMENT } });

function place(node: CaretNode): boolean {
  if (TEXT_BLOCKS.has(node.type)) {
    (node.children ??= []).push(caretNode());
    return true;
  }
  if (CONTAINERS.has(node.type) && node.children && node.children.length > 0) return place(node.children[node.children.length - 1]);
  return false;
}

/** A remark plugin: appends the caret to the last text block of the document. A last block with no inline text (a fenced code block, a rule) gets a paragraph of its own holding the caret. */
export function remarkStreamCaret() {
  return (tree: CaretNode) => {
    if (place(tree)) return;
    (tree.children ??= []).push({ type: 'paragraph', children: [caretNode()] });
  };
}
