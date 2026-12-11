import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LazyVideo } from "@/components/app/LazyVideo";

let intersect: (isIntersecting: boolean) => void;
const disconnect = vi.fn();

beforeEach(() => {
  disconnect.mockReset();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (isIntersecting) => cb([{ isIntersecting }]);
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as never;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const props = {
  src: "/clip.mp4",
  poster: "/poster.jpg",
  label: "Showroom",
};

describe("LazyVideo", () => {
  it("shows only the poster until the video nears the viewport", () => {
    const { container } = render(<LazyVideo {...props} />);
    const video = container.querySelector("video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBeNull();
    expect(video.getAttribute("poster")).toBe("/poster.jpg");
    expect(video.getAttribute("preload")).toBe("none");
  });

  it("loads and plays once it intersects, then stops observing", () => {
    const { container } = render(<LazyVideo {...props} />);
    const video = container.querySelector("video") as HTMLVideoElement;
    intersect(true);
    expect(video.getAttribute("src")).toBe("/clip.mp4");
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalled();
  });

  it("never loads the video for visitors who prefer reduced motion", () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never;
    const { container } = render(<LazyVideo {...props} />);
    expect(container.querySelector("video")?.getAttribute("src")).toBeNull();
  });
});
