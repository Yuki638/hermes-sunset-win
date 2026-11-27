# Hermes Sunset — Windows Edition

A standalone Windows desktop UI for **Hermes Agent** styled around a cozy pixel-art twilight sunset meadow aesthetic — deep twilight purples, magenta dusk clouds, warm sunset gold accents, frosted glass panels, and drifting ambient fireflies.

![Hermes Sunset Backdrop](renderer/assets/sunset-meadow.jpg)

---

## How to Install (Pick Either Option — No Coding Needed)

### Option 1: Fastest Way (Prebuilt `.exe`)

1. Click **[Releases](../../releases/latest)** on the right side of this page.
2. Download one of the files:
   - **`Hermes Sunset-1.0.0-win-x64-nsis.exe`** — Normal Windows installer (adds a Desktop & Start Menu icon).
   - **`Hermes Sunset-1.0.0-win-portable.exe`** — Portable app (no install, just double-click to open).
3. Double-click the file you downloaded.
4. If Windows shows a blue **"Windows protected your PC"** popup, click **`More info`** → **`Run anyway`**. *(This happens on free indie apps that don't pay for a Microsoft signing certificate.)*

---

### Option 2: Install From This Repo With 1 Script (No Node.js or npm Needed!)

You do **not** need to install Node.js, npm, Git, or anything else beforehand. Follow these exact steps:

1. Scroll to the top of this page, click the green **`<> Code`** button, and click **`Download ZIP`**.
2. Open your **Downloads** folder, right-click **`hermes-sunset-win-main.zip`**, and click **`Extract All...`** → **`Extract`**.
   > **Important:** Make sure you extract the `.zip` first — don't run files directly inside the `.zip` folder!
3. Open the extracted **`hermes-sunset-win-main`** folder.
4. Find **`install.bat`** *(if file extensions are hidden on your PC, it's just called **`install`** with a gear icon / type "Windows Batch File")* and **double-click it**.
   - **Using a terminal instead?** Open PowerShell or Command Prompt, `cd` into the extracted folder, and run:
     ```powershell
     .\install.bat
     ```
   - If Windows shows **"Windows protected your PC"**, click **`More info`** → **`Run anyway`**.
5. **Wait 1–3 minutes** while the terminal window handles everything automatically:
   - Downloads **Node.js & npm** automatically if your PC doesn't have them (no admin rights needed).
   - Downloads all required packages and Electron automatically.
   - Builds **Hermes Sunset**, installs it onto your Windows PC, creates **Desktop** & **Start Menu** shortcuts, and launches the app!
6. **That's it!** Next time you want to use it, just open **Hermes Sunset** from your **Desktop** or **Start Menu**. You don't need to run `install.bat` again.

---

## Quick Troubleshooting

- **"Windows protected your PC" blue popup?** Click **`More info`** → **`Run anyway`**.
- **Antivirus blocked something or download stopped halfway?** Just double-click **`install.bat`** again — it automatically detects incomplete downloads and repairs them.
- **How do I uninstall it?** Open Windows **Settings → Apps → Installed apps**, search **`Hermes Sunset`**, and click **Uninstall**.

---

## Features

- **Pixel-Art Sunset Meadow UI**: Full-bleed crisp pixel-art backdrop with customizable dim/blur sliders and animated ambient twilight fireflies.
- **Native Windows Frameless Chrome**: Custom drag bar with Windows Minimize, Maximize/Restore, and Close controls.
- **Works With Multiple Backends**:
  - **Hermes Agent** (`http://127.0.0.1:9119` or remote URL)
  - **OpenRouter / OpenAI-Compatible APIs** (bring your own API key & model)
  - **Ollama Local** (`http://127.0.0.1:11434/v1` — 100% free & local)
  - **Built-in Preview Mode** so you can explore the interface immediately before connecting an API key.
- **Streaming Chat & Markdown**: Real-time SSE token streaming, syntax-styled code blocks with one-click copy, conversation history, Markdown export, and reusable **Skills & Prompt Presets**.

---

## For Developers (Optional Flags & Manual Build)

### Extra `install.bat` Flags

```powershell
.\install.bat --wizard      # Show the installer GUI instead of silent install
.\install.bat --no-launch   # Install onto Windows without opening the app afterwards
.\install.bat --dev         # Install dependencies and launch in dev mode (npm run dev)
.\install.bat --portable    # Build a standalone portable .exe into dist/
```

### Manual Commands (If Node.js Is Already Installed)

```powershell
git clone https://github.com/Yuki638/hermes-sunset-win.git
cd hermes-sunset-win
npm install
npm run dev        # Run in development (alias for npm start)
npm run dist:win   # Build Setup .exe + Portable .exe into dist/
```
