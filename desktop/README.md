# Desktop application

This directory contains the React/Vite app, Tauri host, workers, and desktop
build scripts. Root pnpm scripts are the user-facing entrypoints and delegate
desktop development/build commands here.

Selecting AI shows `src/features/chat/AIWorkspace` inside the main window, in
Tauri and in browser mode alike.

Start the independent CLI with `lumina serve-http` on the same machine.
Use the port and session token from its terminal to connect the desktop client
to `127.0.0.1`. The CLI checks the request Origin and bearer token. The token
belongs to the current service process. Closing the desktop ends the client
session while the CLI continues running.

Public desktop settings live in [configs/](configs/). The CLI owns its backend
settings, saves provider credentials in the OS keyring, and manages its workers.
