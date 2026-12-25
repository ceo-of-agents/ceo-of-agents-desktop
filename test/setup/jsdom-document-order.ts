// jsdom 29 (through @asamuzakjp/dom-selector 7.1.1) can return Element.querySelectorAll matches of a selector
// list grouped by selector instead of in document order, as the DOM standard requires. Components that walk their
// own controls (Tab order in a panel) then misbehave under test. This puts the matches back in document order.
if (typeof Element !== 'undefined') {
  const original = Element.prototype.querySelectorAll;
  Element.prototype.querySelectorAll = function (this: Element, selectors: string) {
    const found = original.call(this, selectors);
    if (!selectors.includes(',')) return found;
    const sorted = Array.from(found).sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    return Object.assign(sorted, { item: (i: number) => sorted[i] ?? null });
  } as typeof original;
}
