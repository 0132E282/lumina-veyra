# Desktop application

This directory contains the React/Vite app, Tauri host, workers, and desktop
build scripts. Root pnpm scripts are the user-facing entrypoints and delegate
desktop development/build commands here.

Selecting AI shows `src/features/chat/AIWorkspace` inside the main window, in
Tauri and in browser mode alike.

The desktop currently auto-starts bundled `lumina serve-http` for AI provider,
model, chat, login, key management, MCP, system/resource, project/state, and
Google/OpenAI image/video generation, and Remotion rendering operations. The service binds only
to `127.0.0.1`, uses a fresh bearer token and checks the webview Origin. The
parent Tauri process receives the one-time readiness record through the sidecar
stdout pipe. The CLI owns those backend modules and stores credentials in the
OS keyring. Other backend command families are still being migrated from Tauri.
