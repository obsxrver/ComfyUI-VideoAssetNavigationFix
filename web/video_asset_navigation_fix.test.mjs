import assert from "node:assert/strict";
import test from "node:test";

class FakeElement {
  constructor(kind) {
    this.kind = kind;
    this.isConnected = true;
  }
}

class FakeHTMLElement extends FakeElement {}
class FakeHTMLVideoElement extends FakeHTMLElement {}
class FakeHTMLSourceElement extends FakeHTMLElement {}

globalThis.Element = FakeElement;
globalThis.HTMLElement = FakeHTMLElement;
globalThis.HTMLVideoElement = FakeHTMLVideoElement;
globalThis.HTMLSourceElement = FakeHTMLSourceElement;
globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);

test("reloads after keyboard navigation and restores after refresh", async () => {
  let extension;
  let observerCallback;
  let mediaUrls = ["original.png", "navigated.png"];
  let activeIndex = 0;

  const documentListeners = new Map();
  const windowListeners = new Map();
  const media = {
    getAttribute: () => mediaUrls[activeIndex],
  };
  const createVideo = (name) => {
    const video = new FakeHTMLVideoElement(name);
    video.loadCount = 0;
    video.playCount = 0;
    video.load = () => {
      video.loadCount += 1;
    };
    video.play = () => {
      video.playCount += 1;
      return Promise.resolve();
    };
    video.querySelector = () => media;
    return video;
  };
  let visibleVideo = createVideo("original-video");

  const gallery = new FakeHTMLElement("gallery");
  const nextButton = new FakeHTMLElement("next-button");
  gallery.closest = () => gallery;
  gallery.querySelector = (selector) => {
    if (selector === "video") return visibleVideo;
    if (selector === ".p-galleria-next-button") return nextButton;
    if (selector.includes("source[src]")) return media;
    return null;
  };
  nextButton.closest = (selector) =>
    selector === "button" ? nextButton : gallery;
  nextButton.matches = (selector) => selector.includes("next-button");
  nextButton.querySelector = () => null;
  nextButton.click = () => {
    activeIndex = (activeIndex + 1) % mediaUrls.length;
    documentListeners.get("click")?.({ target: nextButton });
    observerCallback([{ target: gallery }]);
  };

  globalThis.document = {
    body: {},
    head: { appendChild() {} },
    getElementById: () => null,
    createElement: () => ({}),
    querySelectorAll: () => [gallery],
    addEventListener: (name, listener) =>
      documentListeners.set(name, listener),
  };
  globalThis.MutationObserver = class {
    constructor(callback) {
      observerCallback = callback;
    }

    observe() {}
  };
  globalThis.window = {
    comfyAPI: {
      app: {
        app: {
          registerExtension(value) {
            extension = value;
          },
        },
      },
    },
    addEventListener: (name, listener) => windowListeners.set(name, listener),
  };

  await import(`./video_asset_navigation_fix.js?test=${Date.now()}`);
  extension.setup();

  observerCallback([{ target: gallery }]);
  await settle();

  const originalVideo = visibleVideo;
  const navigatedVideo = createVideo("navigated-video");
  windowListeners.get("keydown")({ key: "ArrowRight" });
  // MediaLightbox receives the same key event after the extension's window
  // capture listener. Vue then replaces the keyed ResultVideo in a microtask.
  queueMicrotask(() => {
    activeIndex = 1;
    originalVideo.isConnected = false;
    visibleVideo = navigatedVideo;
    observerCallback([{ target: gallery }]);
  });
  await settle();

  assert.equal(originalVideo.loadCount, 0);
  assert.equal(navigatedVideo.loadCount, 1);
  assert.equal(navigatedVideo.playCount, 1);
  assert.equal(navigatedVideo.autoplay, true);
  assert.equal(navigatedVideo.loop, true);

  mediaUrls = ["new.png", "original.png", "navigated.png"];
  activeIndex = 1;
  observerCallback([{ target: gallery }]);
  await settle();

  assert.equal(mediaUrls[activeIndex], "navigated.png");
});

function settle() {
  return new Promise((resolve) => setTimeout(resolve, 50));
}
