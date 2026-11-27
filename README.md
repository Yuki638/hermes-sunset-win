# Hermes Sunset — Windows Edition

A standalone Windows desktop UI for **Hermes Agent** styled around a cozy pixel-art twilight sunset meadow aesthetic — deep twilight purples, magenta dusk clouds, warm sunset gold accents, frosted glass panels, and drifting ambient fireflies.

![Hermes Sunset Backdrop](renderer/assets/sunset-meadow.jpg)

## Download for Windows

1. Go to the **[Releases](../../releases/latest)** page on this repository.
2. Download either:
   - **`Hermes Sunset-1.0.0-win-portable.exe`** — Portable version (just double-click to run, no install needed).
   - **`Hermes Sunset-1.0.0-win-x64-nsis.exe`** — Full Windows installer with Desktop & Start Menu shortcuts.
3. *(If Windows SmartScreen shows a warning on an unsigned community build, click **More info → Run anyway**.)*

## Features

- **Pixel-Art Sunset Meadow UI**: Full-bleed crisp pixel-art backdrop with customizable dim/blur sliders and animated ambient twilight fireflies.
- **Native Windows Frameless Chrome**: Custom drag bar with Windows Minimize, Maximize/Restore, and Close controls.
- **Works With Multiple Backends**:
  - **Hermes Agent** (`http://127.0.0.1:9119` or remote URL)
  - **OpenRouter / OpenAI-Compatible APIs** (bring your own API key & model)
  - **Ollama Local** (`http://127.0.0.1:11434/v1` — 100% free & local)
  - **Built-in Preview Mode** so you can explore the interface immediately before connecting an API key.
- **Streaming Chat & Markdown**: Real-time SSE token streaming, syntax-styled code blocks with one-click copy, conversation history, Markdown export, and reusable **Skills & Prompt Presets**.

## One-Script Install (No Node.js or npm Required)

Download or clone this repository, extract it, open a terminal in the folder (or double-click `install.bat`), and run **one command**:

```powershell
.\install.bat
```

That single script automatically:
1. Installs **Node.js LTS & npm** if they aren't installed on your PC (via `winget`, or a local portable download into `.tools\node` with no admin rights required).
2. Downloads all npm dependencies and verifies/repairs the Electron runtime.
3. Builds the Windows installer and installs **Hermes Sunset** directly onto your system (with Start Menu & Desktop shortcuts) and launches it.

Optional flags:
- `.\install.bat --wizard` — show the interactive installer window instead of silent install
- `.\install.bat --no-launch` — install onto Windows without auto-launching at the end
- `.\install.bat --dev` — install dependencies and launch in development mode (`npm run dev`)
- `.\install.bat --portable` — build a standalone portable `.exe` into `dist/`

## Manual Build on Windows (With Node.js Already Installed)

```powershell
git clone https://github.com/Yuki638/hermes-sunset-win.git
cd hermes-sunset-win
npm install
npm run dev        # Run in development (alias for npm start)
npm run dist:win   # Build Setup .exe + Portable .exe into dist/
```
