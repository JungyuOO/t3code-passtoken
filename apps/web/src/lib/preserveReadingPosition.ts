import { observeResize } from "./observeResize";

const SCROLL_INTENT_MS = 100;

function nodeEdgeRect(node: Node, scroller: HTMLElement, atEnd: boolean): DOMRect | null {
  if (node instanceof Element) return node !== scroller ? node.getBoundingClientRect() : null;
  if (!(node instanceof Text) || node.data.length === 0) return null;
  const edge = document.createRange();
  edge.setStart(node, atEnd ? node.data.length : 0);
  edge.collapse(true);
  return edge.getBoundingClientRect();
}

/** Chromium returns an all-zero rect for collapsed carets on element nodes (blank lines, next to chips). */
function collapsedRangeRect(range: Range, scroller: HTMLElement): DOMRect | null {
  const rect = range.getBoundingClientRect();
  if (rect.height > 0) return rect;
  const { startContainer: el, startOffset: i } = range;
  if (!(el instanceof Element)) return null;
  for (const [start, step] of [
    [i, 1],
    [i - 1, -1],
  ] as const) {
    for (let idx = start; idx >= 0 && idx < el.childNodes.length; idx += step) {
      const node = el.childNodes[idx];
      const box = node ? nodeEdgeRect(node, scroller, step < 0) : null;
      if (box && box.height > 0) return box;
    }
  }
  const box = el !== scroller ? el.getBoundingClientRect() : null;
  return box && box.height > 0 ? box : null;
}

/** Native anchoring keeps a paragraph's start fixed, losing the visible line in a long paragraph. */
export function preserveReadingPosition(
  scroller: HTMLElement,
  enabled: () => boolean = () => true,
): () => void {
  // Seeded by the observer's first report or an earlier scroll, never read here: that would force
  // a layout mid-commit. A resize before either is not corrected.
  let width: number | null = null;
  let anchor: { range: Range; top: number; container: Node } | null = null;
  let frame: number | null = null;
  let scrollIntentAt: number | null = null;

  const canCapture = () => {
    if (enabled()) return true;
    anchor = null;
    return false;
  };
  const captureAtWidth = (currentWidth: number) => {
    width ??= currentWidth;
    if (currentWidth !== width) return;
    anchor = null;
    if (scroller.scrollTop === 0) return;
    const box = scroller.getBoundingClientRect();
    const selection =
      scroller.isContentEditable && document.activeElement === scroller
        ? document.getSelection()
        : null;
    if (selection?.isCollapsed && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0).cloneRange();
      const rect = collapsedRangeRect(range, scroller);
      if (
        rect &&
        scroller.contains(range.startContainer) &&
        rect.top >= box.top &&
        rect.bottom <= box.bottom
      ) {
        anchor = { range, top: rect.top - box.top, container: range.startContainer };
        return;
      }
    }
    // A point near the top captures text rather than the paragraph's bounding box.
    const x = box.left + box.width / 2;
    // The first point can land in paragraph spacing. Look only within the first few lines.
    for (let inset = Math.min(24, box.height / 2); inset < Math.min(64, box.height); inset += 8) {
      const y = box.top + inset;
      const position = document.caretPositionFromPoint?.(x, y);
      const fallback = position ? null : document.caretRangeFromPoint?.(x, y);
      // Inside an <input> or <textarea> the caret node is the element and the offset indexes its value.
      const node = position?.offsetNode ?? fallback?.startContainer;
      if (!node || node.nodeType !== Node.TEXT_NODE || !scroller.contains(node)) continue;
      const range = document.createRange();
      range.setStart(node, position?.offset ?? fallback?.startOffset ?? 0);
      range.collapse(true);
      const top = range.getBoundingClientRect().top - box.top;
      if (top >= 0 && top < scroller.clientHeight) {
        anchor = { range, top, container: node };
        break;
      }
    }
  };
  const capture = (event?: Event) => {
    const sinceIntent =
      event?.type === "scroll" && scrollIntentAt !== null
        ? event.timeStamp - scrollIntentAt
        : Infinity;
    if (event?.type === "scroll") scrollIntentAt = null;
    if (!canCapture()) return;
    const userScrolled = sinceIntent >= 0 && sinceIntent <= SCROLL_INTENT_MS;
    if (frame !== null) {
      if (!userScrolled) return;
      cancelAnimationFrame(frame);
      frame = null;
    }
    const currentWidth = scroller.clientWidth;
    // A scroll may reach us before the observer reports a resize from the same frame.
    if (userScrolled) width = currentWidth;
    captureAtWidth(currentWidth);
  };
  const restore = () => {
    // Replacing an anchored node relocates a live Range onto its parent element.
    if (
      !canCapture() ||
      !anchor ||
      anchor.range.startContainer !== anchor.container ||
      !scroller.contains(anchor.container)
    )
      return;
    const rect = collapsedRangeRect(anchor.range, scroller);
    if (!rect) return;
    const delta = rect.top - scroller.getBoundingClientRect().top - anchor.top;
    if (Math.abs(delta) > 0.5) scroller.scrollTop += delta;
  };
  const stop = observeResize(scroller, () => {
    const nextWidth = scroller.clientWidth;
    if (!canCapture()) {
      width = nextWidth;
      return;
    }
    if (width === null) width = nextWidth;
    if (nextWidth === width) {
      if (frame === null) captureAtWidth(nextWidth);
      return;
    }
    width = nextWidth;
    restore();
    if (frame !== null) cancelAnimationFrame(frame);
    // Virtualized rows can finish measuring in the next frame. Keep the same text anchor then.
    frame = requestAnimationFrame(() => {
      restore();
      frame = null;
      capture();
    });
  });
  scroller.addEventListener("scroll", capture, { passive: true });
  scroller.addEventListener("input", capture);
  const captureSelection = () => {
    if (document.activeElement === scroller) capture();
  };
  if (scroller.isContentEditable) document.addEventListener("selectionchange", captureSelection);
  const interrupt = (event: WheelEvent | TouchEvent) => {
    scrollIntentAt = event.timeStamp;
    if (frame === null) return;
    cancelAnimationFrame(frame);
    anchor = null;
    // Scrolling wins over a pending resize correction; the next frame captures the reader's new place.
    frame = requestAnimationFrame(() => {
      frame = null;
      if (!canCapture()) return;
      const currentWidth = scroller.clientWidth;
      width = currentWidth;
      captureAtWidth(currentWidth);
    });
  };
  scroller.addEventListener("wheel", interrupt, { passive: true });
  scroller.addEventListener("touchmove", interrupt, { passive: true });
  return () => {
    stop();
    if (frame !== null) cancelAnimationFrame(frame);
    scroller.removeEventListener("scroll", capture);
    scroller.removeEventListener("input", capture);
    document.removeEventListener("selectionchange", captureSelection);
    scroller.removeEventListener("wheel", interrupt);
    scroller.removeEventListener("touchmove", interrupt);
  };
}
