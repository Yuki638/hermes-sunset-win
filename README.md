# Hermes Sunset

A chat app for Windows with a pretty sunset meadow. It talks to free AI models through **FreeLLMAPI**.

![Hermes Sunset](renderer/assets/sunset-meadow.jpg)

---

## Step 1: Get the app

1. On this page, click the green **`<> Code`** button.
2. Click **`Download ZIP`**.
3. Go to your **Downloads** folder.
4. **Right-click** `hermes-sunset-win-main.zip` → click **`Extract All...`** → click **`Extract`**.
5. A new folder opens. **Double-click** `install` (the file named `install.bat`).
6. A blue box says "Windows protected your PC"? Click **`More info`** → **`Run anyway`**.
7. A black window opens. **Do nothing. Wait 1 to 3 minutes.**
8. The app opens by itself. Done!

Next time: just click **Hermes Sunset** on your Desktop.

> Use this way, not the old file on the Releases page. That old file does not have FreeLLMAPI.

---

## Step 2: Connect the AI (one click)

1. In the app, click **Settings** on the left.
2. Find **Backend Preset**. Pick **FreeLLMAPI (Local)**.
3. **Wait.** Little messages at the bottom tell you what is happening.
   The app installs FreeLLMAPI for you (if you don't have it), turns it on, and fills in the key. You type nothing.
4. You see **"FreeLLMAPI connected"**. Good!

You only do this **one time**. Later, if FreeLLMAPI is off or its key changes, the app fixes it by itself.

---

## Step 3: Give FreeLLMAPI one free key (one time)

FreeLLMAPI needs at least one free key from an AI company. Without it, the AI can't answer.

1. Open your browser and go to **http://localhost:3001**
2. Click **Keys**.
3. Get a free key from one of these (make a free account, copy the key):
   - Groq: https://console.groq.com/keys
   - Google Gemini: https://aistudio.google.com/apikey
4. Paste it in FreeLLMAPI and save.

Now go back to Hermes Sunset and say hi. 🎉

---

## Something broke?

| You see | Do this |
|---|---|
| Blue box "Windows protected your PC" | Click **More info** → **Run anyway** |
| The black install window stopped | Double-click `install` again. It fixes itself. |
| "Could not install FreeLLMAPI" | Open the **Microsoft Store**, search **FreeLLMAPI**, click **Get**. Then pick FreeLLMAPI (Local) in Settings again. |
| "FreeLLMAPI did not start" | Click Start, type **FreeLLMAPI**, open it. Then pick FreeLLMAPI (Local) in Settings again. |
| "key was not found" | Click the FreeLLMAPI icon near the clock → **Copy Key** → paste it in Settings → **API Key** → **Save**. |
| The AI answers with an error | You skipped **Step 3**. Add a free key. |
| Remove the app | Windows **Settings → Apps → Installed apps** → **Hermes Sunset** → **Uninstall** |

---

## Other AI options (not needed)

In **Settings → Backend Preset** you can also pick Hermes Agent, OpenRouter, OpenAI or Ollama, and type their address and key yourself.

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
