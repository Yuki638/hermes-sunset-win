# Hermes Sunset

A fast, lightweight AI chat & Windows Computer Use app with a pixel-art sunset meadow — rebuilt in **native Rust + Tauri v2** (~13 MB, ~40 MB RAM). It connects to free AI models through **FreeLLMAPI**.

![Hermes Sunset](frontend/assets/sunset-meadow.jpg)

---

## Step 1: Get the app

1. Click this link: **[Download Hermes Sunset](../../releases/latest)**
2. Click **`Hermes.Sunset-2.0.0-win-x64-nsis.exe`**. It downloads.
3. Open your **Downloads** folder and **double-click** that file.
4. A blue box says "Windows protected your PC"? Click **`More info`** → **`Run anyway`**.
5. Click **Next** until it finishes. Any missing runtime dependency (**Microsoft Edge WebView2**) is installed automatically. The app opens.

Next time: just click **Hermes Sunset** on your Desktop or Start Menu.

> Don't want to install? Download **`Hermes.Sunset-2.0.0-win-portable.exe`** instead and double-click it. It runs immediately and even auto-installs WebView2 if your PC doesn't have it yet.

---

## Step 2: Connect the AI (one click)

1. In the app, click **Setup** (⚙) on the left.
2. Find **Backend Preset** and pick **FreeLLMAPI (Local)**.
3. **Wait.** Little messages at the bottom tell you what is happening.
   The app installs FreeLLMAPI for you (if you don't have it), turns it on, and fills in the key automatically. You type nothing.
4. You see **"FreeLLMAPI connected"**. Done!

You only do this **one time**. Later, if FreeLLMAPI is off or its key changes, the app fixes it by itself.

> Upgrading from v1.x (Electron)? Your existing chats, memories, skills, and settings in `%APPDATA%\Hermes Sunset` carry over automatically.

---

## Step 3: Give FreeLLMAPI one free key (one time)

FreeLLMAPI needs at least one free key from an AI provider. Without it, the AI can't answer.

1. Open your browser and go to **http://127.0.0.1:31415** (or click the FreeLLMAPI icon near the clock → **Open Dashboard**)
2. Click **Keys**.
3. Get a free key from one of these (make a free account, copy the key):
   - Groq: https://console.groq.com/keys
   - Google Gemini: https://aistudio.google.com/apikey
4. Paste it in FreeLLMAPI and save.

Now go back to Hermes Sunset and say hi. 🎉

---

## What's New in v2.0 (Rust Rewrite)

- **Ultra-lightweight**: ~13 MB binary and ~40 MB RAM instead of Electron's ~100 MB installer and ~250+ MB RAM.
- **Auto-installed dependencies**: NSIS installer, portable `.exe`, and `install.bat` automatically check and install WebView2 Runtime (and Rust / MSVC Build Tools when building from source), while Settings installs FreeLLMAPI in one click.
- **Native Win32 Computer Use**: Ultra-fast GDI `BitBlt` screen capture, window management, mouse/keyboard input, clipboard, file tools, and PowerShell execution written directly in Rust.
- **No more cut-off replies**: Direct native Rust SSE streaming (`reqwest`) with zero CORS limits, automatic continuation when a provider cuts off mid-stream, and one-click `Continue` / `Retry` buttons.

---

## Something broke?

| You see | Do this |
|---|---|
| Blue box "Windows protected your PC" | Click **More info** → **Run anyway** |
| "Could not install FreeLLMAPI" | Open the **Microsoft Store**, search **FreeLLMAPI**, click **Get**. Then pick **FreeLLMAPI (Local)** in Setup again. |
| "FreeLLMAPI did not start" | Click Start, type **FreeLLMAPI**, open it. Then pick **FreeLLMAPI (Local)** in Setup again. |
| "key was not found" | Click the FreeLLMAPI icon near the clock → **Copy Key** → paste it in Setup → **API Key** → **Save**. |
| The AI answers with an error | You skipped **Step 3**. Add a free key in FreeLLMAPI. |
| Remove the app | Windows **Settings → Apps → Installed apps** → **Hermes Sunset** → **Uninstall** |

---

## Other AI options (optional)

In **Setup → Backend Preset** you can also pick **Hermes Agent**, **OpenRouter**, **OpenAI**, or **Ollama Local**, and enter their base URL and key yourself.

---

## For Developers (Auto-Installing `install.bat` & Manual Build)

Double-click **`install.bat`** (or run it in PowerShell) to automatically install any missing dependencies (**WebView2 Runtime**, **Rust**, and **Visual Studio C++ Build Tools**), compile the Rust release binary, install Hermes Sunset with Desktop & Start Menu shortcuts, and launch it.

### `install.bat` Flags

```powershell
.\install.bat               # Auto-install dependencies, build in Rust, install & launch
.\install.bat --prebuilt    # Fastest: auto-install WebView2 & download latest GitHub Release installer
.\install.bat --nsis        # Build the full Windows NSIS setup installer into dist\ and install silently
.\install.bat --wizard      # Build the NSIS setup installer and show the interactive installer wizard
.\install.bat --portable    # Build a standalone portable .exe into dist\
.\install.bat --no-launch   # Install onto Windows without opening the app afterwards
.\install.bat --dev         # Auto-install dependencies and launch in Rust dev mode (cargo run)
```

### Manual Commands (If Rust + MSVC Build Tools Are Already Installed)

```powershell
git clone https://github.com/Yuki638/hermes-sunset-win.git
cd hermes-sunset-win

# Run in development
cd src-tauri
cargo run

# Build standalone release binary
cargo build --release

# Build Windows NSIS Setup Installer (requires Node.js or cargo-tauri)
cd ..
npx @tauri-apps/cli@2 build --bundles nsis
```
