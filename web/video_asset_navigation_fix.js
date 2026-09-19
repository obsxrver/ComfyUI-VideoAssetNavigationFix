const { app } = window.comfyAPI.app;

const EXTENSION_NAME = "VideoAssetNavigationFix";
const VERSION = "2.4.1";
const GALLERY_SELECTOR = [
  ".p-galleria",
  "[data-pc-name='galleria']",
  "[role='dialog'][aria-modal='true'][data-mask]",
].join(", ");
const PRIMEVUE_NAVIGATOR_SELECTOR =
  ".p-galleria-prev-button, .p-galleria-next-button";
const CHEVRON_SELECTOR =
  "[class*='lucide--chevron-left'], [class*='lucide--chevron-right']";
const STYLE_ID = "video-asset-navigation-fix-styles";

/**
 * Return the gallery video whose URL changed, if the mutation belongs to the
 * fullscreen Assets preview. ComfyUI's ResultVideo component keeps the same
 * <video> element while changing its nested <source>. Browsers do not reload a
 * media element automatically when only a child source URL changes.
 */
export function getGalleryVideoForSourceTarget(target) {
  if (!(target instanceof Element) || !target.closest(GALLERY_SELECTOR)) {
    return null;
  }

  if (target instanceof HTMLVideoElement) {
    return target;
  }

  if (target instanceof HTMLSourceElement) {
    const video = target.parentElement;
    return video instanceof HTMLVideoElement ? video : null;
  }

  return null;
}

function installNavigatorStyles() {
  if (document.getElementById(STYLE_ID)) return;

  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .p-galleria-fullscreen .p-galleria-prev-button,
    .p-galleria-fullscreen .p-galleria-next-button {
      z-index: 3 !important;
      pointer-events: auto !important;
    }
  `;
  document.head.appendChild(style);
}

function getVisibleGalleryVideo() {
  const gallery = getVisibleGallery();
  if (gallery) {
    const video = gallery.querySelector("video");
    if (video instanceof HTMLVideoElement && video.isConnected) return video;
  }
  return null;
}

function getVisibleGallery() {
  const galleries = document.querySelectorAll(GALLERY_SELECTOR);
  for (const gallery of galleries) {
    if (gallery.isConnected) return gallery;
  }
  return null;
}

function getGalleryMediaUrl(gallery) {
  const source = gallery?.querySelector(
    "video source[src], audio source[src], video[src], audio[src], img[src]",
  );
  return source?.getAttribute("src") || null;
}

function getGalleryNavigator(gallery, direction) {
  const primeVueSelector =
    direction === 1
      ? ".p-galleria-next-button"
      : ".p-galleria-prev-button";
  const chevronSelector =
    direction === 1
      ? "[class*='lucide--chevron-right']"
      : "[class*='lucide--chevron-left']";
  return (
    gallery?.querySelector(primeVueSelector) ||
    gallery?.querySelector(chevronSelector)?.closest("button") ||
    null
  );
}

function nextAnimationFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

/**
 * Find the Assets sidebar component behind the teleported lightbox. The
 * frontend keeps the ID used to preserve the active item in this setup state.
 */
function getAssetsGalleryState(gallery) {
  let instance = gallery?.__vueParentComponent;
  while (instance) {
    const state = instance.setupState;
    if (
      state &&
      "currentGalleryAssetId" in state &&
      "galleryActiveIndex" in state &&
      "previewableVisibleAssets" in state
    ) {
      return state;
    }
    instance = instance.parent;
  }
  return null;
}

/**
 * Keep ComfyUI's stable asset ID aligned with the index changed by lightbox
 * navigation. Otherwise a generated-assets refresh restores the asset that
 * originally opened the lightbox.
 */
export function syncAssetsGallerySelection(gallery) {
  const state = getAssetsGalleryState(gallery);
  if (!state) return false;

  const index = state.galleryActiveIndex;
  const assets = state.previewableVisibleAssets;
  const assetId = Array.isArray(assets) ? assets[index]?.id : null;
  if (typeof assetId !== "string") return false;

  state.currentGalleryAssetId = assetId;
  return true;
}

function isGalleryNavigatorClick(target) {
  if (!(target instanceof Element)) return false;

  const button = target.closest("button");
  if (!button || !button.closest(GALLERY_SELECTOR)) return false;

  return (
    button.matches(PRIMEVUE_NAVIGATOR_SELECTOR) ||
    button.querySelector(CHEVRON_SELECTOR) !== null
  );
}

app.registerExtension({
  name: EXTENSION_NAME,

  setup() {
    installNavigatorStyles();

    const pendingVideos = new WeakSet();
    let trackedGallery = null;
    let rememberedMediaUrl = null;
    let navigationVersion = 0;
    let userNavigationPending = false;
    let galleryCheckPending = false;
    let restoreInProgress = false;
    const reloadVideo = (video, reason) => {
      if (!video || pendingVideos.has(video)) return;

      pendingVideos.add(video);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          pendingVideos.delete(video);
          if (!video.isConnected) return;

          video.autoplay = true;
          video.loop = true;
          video.load();
          const playPromise = video.play();
          if (playPromise) {
            playPromise.catch((error) => {
              // Navigation is normally a user gesture, so playback with audio
              // succeeds. Some browsers still enforce muted autoplay after
              // the asynchronous source update.
              if (error?.name === "NotAllowedError" && !video.muted) {
                video.muted = true;
                video.play().catch((mutedError) => {
                  if (mutedError?.name !== "AbortError") {
                    console.warn(
                      `[${EXTENSION_NAME}] Could not autoplay gallery video.`,
                      mutedError,
                    );
                  }
                });
              } else if (error?.name !== "AbortError") {
                console.warn(
                  `[${EXTENSION_NAME}] Could not autoplay gallery video.`,
                  error,
                );
              }
            });
          }
          console.info(
            `[${EXTENSION_NAME}] Reloaded gallery video after ${reason}.`,
            {
              source: video.querySelector("source")?.getAttribute("src"),
              currentSource: video.currentSrc,
            },
          );
        });
      });
    };

    const reloadVisibleVideo = (reason) => {
      // The capture-phase keyboard listener runs before MediaLightbox updates
      // its active index. Wait through Vue's queued render before looking up
      // the video; looking it up in the first microtask can retain the old,
      // disconnected element when keyed ResultVideo components are remounted.
      queueMicrotask(() => {
        requestAnimationFrame(() => {
          reloadVideo(getVisibleGalleryVideo(), reason);
        });
      });
    };

    const syncGallerySelection = () => {
      // Keyboard handling runs in capture phase, so defer until ComfyUI has
      // applied the navigation event and updated the active index.
      queueMicrotask(() => {
        requestAnimationFrame(() => {
          syncAssetsGallerySelection(getVisibleGallery());
        });
      });
    };

    const rememberUserNavigation = () => {
      const version = ++navigationVersion;
      userNavigationPending = true;
      queueMicrotask(() => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (version !== navigationVersion) return;

            const gallery = getVisibleGallery();
            const mediaUrl = getGalleryMediaUrl(gallery);
            trackedGallery = gallery;
            if (mediaUrl) rememberedMediaUrl = mediaUrl;
            userNavigationPending = false;
          });
        });
      });
    };

    const restoreRememberedMedia = async (gallery, targetUrl) => {
      if (restoreInProgress) return;

      restoreInProgress = true;
      const visitedUrls = new Set();
      const maximumSteps = 250;

      for (let step = 0; step < maximumSteps; step += 1) {
        const currentUrl = getGalleryMediaUrl(gallery);
        if (currentUrl === targetUrl) {
          restoreInProgress = false;
          syncAssetsGallerySelection(gallery);
          return;
        }
        if (!currentUrl || visitedUrls.has(currentUrl)) break;

        visitedUrls.add(currentUrl);
        const nextButton = getGalleryNavigator(gallery, 1);
        if (!(nextButton instanceof HTMLElement)) break;

        nextButton.click();
        await nextAnimationFrame();
        await nextAnimationFrame();

        const currentGallery = getVisibleGallery();
        if (!currentGallery || currentGallery !== gallery) break;
      }

      const currentUrl = getGalleryMediaUrl(gallery);
      if (currentUrl) rememberedMediaUrl = currentUrl;
      restoreInProgress = false;
    };

    const checkGallerySelection = () => {
      if (galleryCheckPending) return;

      galleryCheckPending = true;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          galleryCheckPending = false;
          const gallery = getVisibleGallery();

          if (!gallery) {
            trackedGallery = null;
            rememberedMediaUrl = null;
            return;
          }

          const mediaUrl = getGalleryMediaUrl(gallery);
          if (gallery !== trackedGallery) {
            trackedGallery = gallery;
            rememberedMediaUrl = mediaUrl;
            return;
          }

          if (
            !mediaUrl ||
            !rememberedMediaUrl ||
            mediaUrl === rememberedMediaUrl ||
            userNavigationPending ||
            restoreInProgress
          ) {
            return;
          }

          void restoreRememberedMedia(gallery, rememberedMediaUrl);
        });
      });
    };

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const video = getGalleryVideoForSourceTarget(mutation.target);
        reloadVideo(video, "source change");
      }
      checkGallerySelection();
    });

    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["src"],
      childList: true,
      subtree: true,
    });

    document.addEventListener("click", (event) => {
      if (isGalleryNavigatorClick(event.target)) {
        reloadVisibleVideo("navigator click");
        syncGallerySelection();
        if (!restoreInProgress) rememberUserNavigation();
      }
    });

    // Capture is required for the newer MediaLightbox, which stops keydown
    // propagation at the dialog element.
    window.addEventListener(
      "keydown",
      (event) => {
        if (
          (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
          getVisibleGallery()
        ) {
          reloadVisibleVideo(`${event.key} key`);
          syncGallerySelection();
          if (!restoreInProgress) rememberUserNavigation();
        }
      },
      true,
    );

    console.info(`[${EXTENSION_NAME}] Loaded v${VERSION}.`);
  },
});
