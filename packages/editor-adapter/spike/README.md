# OpenCut native spike (TASK-015) — NOT RUN

Status: protocol only. No OpenCut source has been pinned, fetched, built or run; nothing
below has been measured. `compatibility.json` records every result as `not_run`.

## Required to execute (not available in this session)
- Pinned snapshots (commit SHA + license text) of OpenCut classic and rewrite, fetched from an approved source.
- Native Tauri WebView2 (Windows x64) and WKWebView (macOS Apple Silicon) runs; a browser pass does not count.
- Fixtures: 2 video clips, 1 image, Vietnamese text overlay, 1 audio track.

## Steps per candidate and platform
1. Record dependency/license/patch inventory.
2. Extract the editor without a Next.js server and mount it in the Tauri webview.
3. Import fixtures, edit, save, reopen, preview, export.
4. Record codec support, WASM load, font rendering (Vietnamese diacritics) and peak renderer memory.
5. Conclude adapter vs backend; fill `compatibility.json` with measured values only.
