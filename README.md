# ComfyUI Video Asset Navigation Fix

Frontend-only ComfyUI custom node that fixes lightbox navigation in the
**Assets** sidebar.

## What it fixes

ComfyUI 1.42.15 reuses the same HTML video element while changing its nested
source URL. Browsers do not automatically reload a video for that change, so
the gallery advances internally but continues to display the old video. This
extension detects the changed source and reloads the existing video element.

It also keeps the lightbox's current asset ID synchronized after left/right
navigation. Without that synchronization, generating a new asset while the
lightbox is open can jump back to the asset that originally opened it. A
DOM-level fallback restores the navigated-to asset on frontend builds that do
not expose the lightbox's Vue state.

The newly selected video starts playing automatically and loops continuously.
Playback keeps audio enabled when the browser permits it and falls back to
muted autoplay when the browser blocks unmuted playback.

It also ensures the gallery navigation buttons remain clickable above native
video controls.

## Installation

This folder is already in `ComfyUI/custom_nodes`. Restart ComfyUI, then perform
a hard refresh of the browser (`Ctrl+F5`). No new workflow node is added; the
fix loads automatically with the frontend.

## Removal

Delete this folder and restart ComfyUI. The extension does not modify ComfyUI
core files or saved workflows.
