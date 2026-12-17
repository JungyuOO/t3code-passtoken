import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { preserveReadingPosition } from "./preserveReadingPosition";

describe("preserveReadingPosition", () => {
  it("captures a new reader line after scrolling, without probing for a wheel inside nested content", async () => {
    const scroller = document.createElement("div");
    scroller.style.cssText =
      "position: relative; width: 600px; height: 300px; overflow: auto; overflow-anchor: none; font: 16px/20px serif;";
    scroller.innerHTML =
      '<div style="position: absolute; left: 0; width: 80px; height: 40px; overflow: auto"><div style="height: 120px">Nested content</div></div>' +
      Array.from({ length: 30 }, (_, index) =>
        index === 12 || index === 20
          ? "<p data-marker>Marker line.</p>"
          : `<p>${"Filler words that wrap across several lines. ".repeat(8)}</p>`,
      ).join("");
    document.body.append(scroller);
    using _scroller = { [Symbol.dispose]: () => scroller.remove() };
    const stop = preserveReadingPosition(scroller);
    using _position = { [Symbol.dispose]: stop };
    const nested = scroller.firstElementChild!;
    const markers = scroller.querySelectorAll("[data-marker]");
    const markerTop = (index: number) =>
      markers[index]!.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const goTo = (index: number) => {
      scroller.scrollTop += markerTop(index) - 24;
      scroller.dispatchEvent(new Event("scroll"));
    };

    goTo(0);
    {
      using caret = vi.spyOn(document, "caretPositionFromPoint");
      const frame: { callback?: FrameRequestCallback } = {};
      using _frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((scheduled) => {
        frame.callback = scheduled;
        return 1;
      });
      nested.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 40 }));
      frame.callback?.(0);
      expect(caret).not.toHaveBeenCalled();
    }

    goTo(1);
    const before = markerTop(1);
    scroller.style.width = "300px";
    await vi.waitFor(() => expect(Math.abs(markerTop(1) - before)).toBeLessThan(2));
  });

  it("keeps the reader's line through a resize that lands before the first layout report", async () => {
    const scroller = document.createElement("div");
    scroller.style.cssText =
      "width: 600px; height: 300px; overflow-y: auto; font: 16px/20px serif;";
    // The marker fits one line at both widths, so whichever caret the probe picks shares its top.
    scroller.innerHTML = Array.from({ length: 30 }, (_, index) =>
      index === 15
        ? "<p>Marker line.</p>"
        : `<p>${"Filler words that wrap across several lines. ".repeat(8)}</p>`,
    ).join("");
    document.body.append(scroller);
    onTestFinished(() => scroller.remove());
    const markerText = [...scroller.querySelectorAll("p")][15]!.firstChild!;
    const markerTop = () => {
      const range = document.createRange();
      range.setStart(markerText, 0);
      range.collapse(true);
      return range.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    };

    const stop = preserveReadingPosition(scroller);
    onTestFinished(stop);
    scroller.scrollTop += markerTop() - 24;
    scroller.dispatchEvent(new Event("scroll"));
    const before = markerTop();
    scroller.style.width = "300px";

    await vi.waitFor(() => expect(Math.abs(markerTop() - before)).toBeLessThan(2));
  });
});
