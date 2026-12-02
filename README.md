# Hand Sign Video Controller

Control any HTML5 video in the browser with custom two-hand signs, seen through
your webcam. All camera processing runs locally — nothing is sent anywhere.

A Chromium extension (Manifest V3) for Chrome, Brave, Vivaldi, and Edge.

## Features

- **Custom two-hand signs:** the dominant hand holds a pose to pick a mode; the
  other hand's movement sets the value (scrub, volume, hold-for-speed).
- **Fully custom signs:** you record every sign yourself (wake, lock, and each
  action). No neural network — nearest-neighbor matching on normalized
  landmarks.
- **Actions:** play/pause, mute/unmute, fullscreen, next/previous, seek by
  adjustable step, volume, playback-rate up/down, hold-for-speed, and scrub.
- **Target tab:** controls the tab playing audio, falling back to the active tab.
- **Feedback:** on-screen toasts and an optional camera preview with landmarks.
- **Private by design:** camera and model run locally; no network requests,
  no analytics, no remote code.

## Install

1. Download the latest `hand-sign-video-controller.zip` from the releases page
   (or run `npm run package` to build it yourself).
2. Unzip the archive into a folder.
3. Open Chrome (or Brave/Vivaldi/Edge) and go to `chrome://extensions`.
4. Enable **Developer mode** (toggle in the top-right).
5. Click **Load unpacked** and select the `dist/` folder from the archive.
6. The extension icon appears in the toolbar. Click it to open the popup.

## First-time setup

1. Click the extension icon → **Open settings** (or open the options page).
2. Grant camera permission (the extension opens a camera-permission page;
   Chrome remembers the grant so you're not asked again after restart).
3. Record your **wake sign** and **lock sign**.
4. Record one sign per action you want to use (play/pause, seek, volume, …).
5. Assign each sign to an action in the **Sign manager**.
6. Enable control from the popup or with the keyboard shortcut
   (`Alt+Shift+H`, remappable at `chrome://extensions/shortcuts`).

## How it works

- **Wake → Lock → Active:** With control enabled, the extension starts in
  `LOCKED` (camera on, waiting). Show your **wake sign** to enter `ACTIVE`.
  Show your **lock sign** (or wait the idle timeout, default 5 s) to return to
  `LOCKED`. While `LOCKED`, all signs except wake are ignored.
- **Two hands:** your dominant hand (default right) selects the mode by holding
  a sign; your other hand drives continuous values:
  - **Scrub:** hold the scrub sign, move the other hand left/right to seek.
  - **Volume:** hold the volume sign, move the other hand up/down.
  - **Hold-for-speed:** hold a speed sign; video plays at that rate while held,
    then restores on release.
- **Discrete actions** (play/pause, mute, fullscreen, next/prev, seek, speed
  up/down) trigger once after holding the sign ~0.5 s, with a 1 s cooldown.

## Settings

All values are adjustable and applied live (no reload needed):

- Dominant hand (left/right)
- Hold time, cooldown, idle timeout
- Seek step (5/10/30 s)
- Scrub & volume sensitivity
- Feedback level (full / minimal) and camera preview on/off
- Manual-toggle keyboard shortcut

## Known limitations

- **Entering fullscreen from a gesture** is limited by Chrome: extensions can't
  synthesize a trusted user gesture. The extension exits fullscreen freely, but
  entering fullscreen relies on the site's own fullscreen button where
  available. Fullscreen entry is a documented v1 limitation.
- **Next/previous** works on YouTube first; other sites show a
  "Not supported on this site" toast.
- **Videos in cross-origin iframes** can't be reached (same-origin iframes and
  shadow DOM are supported).
- Firefox and Safari are out of scope (Manifest V3 only).

## Performance (spec 8.1)

Tracking is paused automatically when the browser window loses focus or when no
tab has a video, keeping idle CPU low. Documented budget:

- Idle CPU: ≤ 10 % of one core
- Tracking CPU: ≤ 25 % of one core
- Extra RSS: ≤ 150 MB
- RSS growth over 30 min: ≤ 5 %

## Error handling & recovery (spec 8.2)

Camera / model failures surface a clear message in the popup and settings, with
recovery guidance:

| Error | Cause | Recovery |
|---|---|---|
| Camera denied | Permission not granted | Open the camera-permission page, grant access, re-enable control |
| Camera busy | Camera in use by another app | Close the other app, retry |
| No camera found | No webcam connected | Connect a webcam, refresh the page |
| Model load failed | MediaPipe bundle missing | Reinstall the extension |
| Offscreen crash | Tracker document failed | Reload the extension from chrome://extensions |

Errors are recoverable where possible; control returns to `OFF` and the camera
stops so you can fix the issue and re-enable.

## Privacy

- All camera processing runs **locally** in an offscreen document.
- The MediaPipe model and WASM are **bundled** in the extension; no network
  access is needed for tracking.
- The extension makes **no network requests** and sends no data anywhere.
- Data (settings, signs, mappings) is stored in `chrome.storage.local` only.

### Permissions

| Permission | Why it's needed |
|---|---|
| `storage` | Save settings, signs, and action mappings locally |
| `offscreen` | Run the webcam + MediaPipe tracker in a hidden document |
| `commands` | Keyboard shortcut (Alt+Shift+H) to toggle control |
| `tabs` | Find the audible/active tab to control |
| `<all_urls>` host permission | Inject the content script into any page with a video |
| `camera` (optional) | One-time camera grant via the permission page |

## Develop

```bash
cd browser-extension
npm install        # install dependencies
npm run dev        # rebuild on file changes (load dist/ unpacked)
npm run build      # production build to dist/
npm test           # Vitest unit tests
npm run lint       # ESLint
npm run typecheck  # TypeScript strict
npm run package    # build + zip for distribution
```

Unit tests live in `tests/` and cover landmark normalization, kNN matching,
temporal smoothing, the control state machine, and video-control math.

## Credits

Hand tracking uses [MediaPipe Hand Landmarker](https://mediapipe.dev/)
(Apache 2.0), bundled locally.
