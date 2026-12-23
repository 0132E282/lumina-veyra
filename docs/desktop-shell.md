# Lumina Veyra AI Video desktop shell

This is the first runnable UI slice for AI video projects. Project text,
settings and reference images are stored locally in the webview's IndexedDB.
No generation provider is connected, so AI chat, storyboard generation and
video generation remain disabled. TikTok is shown only as a vertical-format
target; publishing is not implemented.

## Run the UI in a browser

```sh
npm install
npm run dev
```

## Run the desktop shell

```sh
npm install
npm run desktop
```

The Tauri development command requires the Rust toolchain and native build
dependencies for the host OS. `npm run build` checks TypeScript and builds the
frontend assets. OpenCut editing and export are not wired into this shell yet.
