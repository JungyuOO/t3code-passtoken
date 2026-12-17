import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { attachTimelineViewport } from "./timelineViewport";

describe("attachTimelineViewport", () => {
  it("skips scroll measurements until a mouse selection needs them", async () => {
    await using screen = await render(
      <div data-testid="timeline" style={{ height: 300, width: 400, overflowY: "auto" }}>
        <p data-testid="message" style={{ marginTop: 400, height: 900 }}>
          Select this message
        </p>
      </div>,
      // This listener test only mounts a scroller.
      { router: false },
    );
    const timeline = screen.getByTestId("timeline").element() as HTMLElement;
    const message = screen.getByTestId("message").element();
    const viewport = attachTimelineViewport(timeline);
    using _viewport = { [Symbol.dispose]: viewport.dispose };
    using topReads = vi.spyOn(timeline, "scrollTop", "get");
    using heightReads = vi.spyOn(timeline, "scrollHeight", "get");
    const navigations: unknown[] = [];
    viewport.subscribe((navigation) => navigations.push(navigation));

    timeline.dispatchEvent(new WheelEvent("wheel", { deltaY: 450 }));
    timeline.scrollTop = 450;
    timeline.dispatchEvent(new Event("scroll"));
    expect(navigations).toEqual([{ source: "wheel", direction: "down" }]);
    expect(topReads).not.toHaveBeenCalled();
    expect(heightReads).not.toHaveBeenCalled();

    message.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        pointerType: "mouse",
        isPrimary: true,
      }),
    );
    const selection = timeline.ownerDocument.getSelection()!;
    using _selection = { [Symbol.dispose]: () => selection.removeAllRanges() };
    const text = message.firstChild!;
    selection.setBaseAndExtent(text, 0, text, 6);
    timeline.scrollTop = 350;
    timeline.dispatchEvent(new Event("scroll"));

    expect(navigations).toEqual([
      { source: "wheel", direction: "down" },
      { source: "pointer", onScrollbar: false },
      { source: "scroll" },
    ]);
    expect(topReads).toHaveBeenCalledTimes(2);
    expect(heightReads).toHaveBeenCalledTimes(2);
  });

  it("reports a scrollbar press but not a click on the scroller's empty padding", async () => {
    await using screen = await render(
      <div
        data-testid="timeline"
        style={{ height: 300, width: 400, overflowY: "auto", padding: "0 42px" }}
      >
        <div style={{ height: 1200 }} />
      </div>,
      { router: false },
    );
    const timeline = screen.getByTestId("timeline").element() as HTMLElement;
    const viewport = attachTimelineViewport(timeline);
    const navigations: unknown[] = [];
    viewport.subscribe((navigation) => navigations.push(navigation));

    await userEvent.click(screen.getByTestId("timeline"), { position: { x: 10, y: 150 } });
    await userEvent.click(screen.getByTestId("timeline"), {
      position: { x: timeline.offsetWidth - 2, y: 150 },
    });

    expect(navigations).toEqual([
      { source: "pointer", onScrollbar: false },
      { source: "pointer", onScrollbar: true },
    ]);
    viewport.dispose();
  });

  it("reports Shift+Space as upward key navigation without firing on space-activated controls", async () => {
    await using screen = await render(
      <div data-testid="timeline" style={{ height: 300, width: 400, overflowY: "auto" }}>
        <div style={{ height: 900 }} />
        <a href="https://example.com" data-testid="link">
          Example
        </a>
        <button type="button" data-testid="button">
          Action
        </button>
      </div>,
      { router: false },
    );
    const timeline = screen.getByTestId("timeline").element() as HTMLElement;
    const link = screen.getByTestId("link").element() as HTMLAnchorElement;
    const button = screen.getByTestId("button").element() as HTMLButtonElement;
    const viewport = attachTimelineViewport(timeline);
    const navigations: unknown[] = [];
    viewport.subscribe((navigation) => navigations.push(navigation));

    timeline.scrollTop = timeline.scrollHeight;
    link.focus();
    await userEvent.keyboard("{Shift>} {/Shift}");
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{Shift>}{ArrowUp}{/Shift}");
    await userEvent.keyboard("{Control>}{Shift>} {/Shift}{/Control}");

    button.focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{Shift>} {/Shift}");

    expect(navigations).toEqual([
      { source: "key", key: " ", direction: "up" },
      { source: "key", key: " ", direction: "down" },
    ]);
    viewport.dispose();
  });
});
