use base64::Engine as _;
use image::codecs::jpeg::JpegEncoder;
use image::{imageops::FilterType, RgbImage};
use serde_json::{json, Value};
use std::io::Cursor;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct CaptureMeta {
    pub screen_width: i32,
    pub screen_height: i32,
    pub image_width: u32,
    pub image_height: u32,
    pub scale_x: f64,
    pub scale_y: f64,
}

static LAST_CAPTURE: LazyLock<Mutex<CaptureMeta>> = LazyLock::new(|| {
    Mutex::new(CaptureMeta {
        screen_width: 1920,
        screen_height: 1080,
        image_width: 1280,
        image_height: 720,
        scale_x: 1.5,
        scale_y: 1.5,
    })
});

pub fn get_primary_screen_size() -> (i32, i32) {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN};
        let w = GetSystemMetrics(SM_CXSCREEN).max(1);
        let h = GetSystemMetrics(SM_CYSCREEN).max(1);
        (w, h)
    }
    #[cfg(not(windows))]
    {
        (1920, 1080)
    }
}

/// Ultra-fast native Win32 GDI BitBlt screen capture + JPEG encoding (<20ms vs Electron desktopCapturer).
pub fn capture_screen(max_width: u32) -> Value {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Graphics::Gdi::{
            BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
            GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
            DIB_RGB_COLORS, SRCCOPY,
        };

        let (sw, sh) = get_primary_screen_size();
        let mut bgra = vec![0u8; (sw as usize) * (sh as usize) * 4];

        unsafe {
            let hdc_screen = GetDC(std::ptr::null_mut());
            if hdc_screen.is_null() {
                return json!({ "ok": false, "error": "GetDC(NULL) failed" });
            }
            let hdc_mem = CreateCompatibleDC(hdc_screen);
            let hbm = CreateCompatibleBitmap(hdc_screen, sw, sh);
            let old = SelectObject(hdc_mem, hbm);

            let ok_blt = BitBlt(hdc_mem, 0, 0, sw, sh, hdc_screen, 0, 0, SRCCOPY);

            let mut bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: sw,
                    biHeight: -sh, // top-down DIB
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB,
                    biSizeImage: 0,
                    biXPelsPerMeter: 0,
                    biYPelsPerMeter: 0,
                    biClrUsed: 0,
                    biClrImportant: 0,
                },
                bmiColors: [std::mem::zeroed(); 1],
            };

            let lines = if ok_blt != 0 {
                GetDIBits(
                    hdc_mem,
                    hbm,
                    0,
                    sh as u32,
                    bgra.as_mut_ptr() as *mut _,
                    &mut bmi,
                    DIB_RGB_COLORS,
                )
            } else {
                0
            };

            SelectObject(hdc_mem, old);
            DeleteObject(hbm);
            DeleteDC(hdc_mem);
            ReleaseDC(std::ptr::null_mut(), hdc_screen);

            if lines == 0 {
                return json!({ "ok": false, "error": "GDI BitBlt/GetDIBits screen capture failed" });
            }
        }

        // Convert BGRA -> RGB
        let mut rgb = Vec::with_capacity((sw as usize) * (sh as usize) * 3);
        for px in bgra.chunks_exact(4) {
            rgb.push(px[2]);
            rgb.push(px[1]);
            rgb.push(px[0]);
        }

        let Some(img) = RgbImage::from_raw(sw as u32, sh as u32, rgb) else {
            return json!({ "ok": false, "error": "Failed to build RGB image" });
        };

        let target_w = (sw as u32).min(max_width.max(320));
        let target_h = (((sh as f64 / sw as f64) * target_w as f64).round() as u32).max(1);

        let resized = if target_w < sw as u32 {
            image::imageops::resize(&img, target_w, target_h, FilterType::Triangle)
        } else {
            img
        };

        let mut jpg_bytes = Vec::new();
        {
            let mut cursor = Cursor::new(&mut jpg_bytes);
            let mut enc = JpegEncoder::new_with_quality(&mut cursor, 82);
            if let Err(e) = enc.encode_image(&resized) {
                return json!({ "ok": false, "error": format!("JPEG encode failed: {e}") });
            }
        }

        let b64 = base64::engine::general_purpose::STANDARD.encode(&jpg_bytes);
        let data_url = format!("data:image/jpeg;base64,{b64}");

        let shot_dir = std::env::temp_dir().join("hermes-sunset-shots");
        let _ = std::fs::create_dir_all(&shot_dir);
        let file_path = shot_dir.join(format!("screen-{}.jpg", crate::storage::now_ms()));
        let _ = std::fs::write(&file_path, &jpg_bytes);

        let w = resized.width();
        let h = resized.height();
        if let Ok(mut meta) = LAST_CAPTURE.lock() {
            *meta = CaptureMeta {
                screen_width: sw,
                screen_height: sh,
                image_width: w,
                image_height: h,
                scale_x: sw as f64 / w as f64,
                scale_y: sh as f64 / h as f64,
            };
        }

        json!({
            "ok": true,
            "path": file_path.to_string_lossy(),
            "dataUrl": data_url,
            "width": w,
            "height": h,
            "screenWidth": sw,
            "screenHeight": sh,
        })
    }
    #[cfg(not(windows))]
    {
        let _ = max_width;
        json!({ "ok": false, "error": "Screen capture is Windows-only" })
    }
}

/// Native Win32 EnumWindows (<2ms, zero PowerShell spawning).
pub fn list_windows() -> Value {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM, RECT};
        use windows_sys::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetForegroundWindow, GetWindowRect, GetWindowTextW,
            GetWindowThreadProcessId, IsWindowVisible,
        };

        struct State {
            fg: HWND,
            items: Vec<Value>,
        }

        unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let state = &mut *(lparam as *mut State);
            if state.items.len() >= 40 {
                return 0;
            }
            if IsWindowVisible(hwnd) == 0 {
                return 1;
            }
            let mut buf = [0u16; 256];
            let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            if len <= 0 {
                return 1;
            }
            let title = String::from_utf16_lossy(&buf[..len as usize])
                .trim()
                .to_string();
            if title.is_empty() {
                return 1;
            }
            let mut rect: RECT = std::mem::zeroed();
            if GetWindowRect(hwnd, &mut rect) == 0 {
                return 1;
            }
            let w = rect.right - rect.left;
            let h = rect.bottom - rect.top;
            if w <= 40 || h <= 20 {
                return 1;
            }
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);

            let mut pname = String::new();
            let proc_handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if !proc_handle.is_null() {
                let mut pbuf = [0u16; 512];
                let mut plen = pbuf.len() as u32;
                if QueryFullProcessImageNameW(proc_handle, 0, pbuf.as_mut_ptr(), &mut plen) != 0 {
                    let full = String::from_utf16_lossy(&pbuf[..plen as usize]);
                    if let Some(stem) = std::path::Path::new(&full).file_stem() {
                        pname = stem.to_string_lossy().to_string();
                    }
                }
                CloseHandle(proc_handle);
            }

            state.items.push(json!({
                "title": title,
                "process": pname,
                "pid": pid,
                "active": hwnd == state.fg,
                "x": rect.left,
                "y": rect.top,
                "width": w,
                "height": h,
            }));
            1
        }

        let mut state = State {
            fg: unsafe { GetForegroundWindow() },
            items: Vec::new(),
        };
        unsafe {
            EnumWindows(Some(enum_proc), &mut state as *mut State as LPARAM);
        }
        let count = state.items.len();
        json!({ "ok": true, "count": count, "windows": state.items })
    }
    #[cfg(not(windows))]
    {
        json!({ "ok": false, "error": "Windows only", "windows": [] })
    }
}

/// Native Win32 window focus (<2ms).
pub fn focus_window(title: &str, pid: u32) -> Value {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM};
        use windows_sys::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
            SetForegroundWindow, ShowWindow, SW_RESTORE,
        };

        struct Search {
            want_pid: u32,
            want_title: String,
            found: Option<(HWND, String, String)>,
        }

        unsafe extern "system" fn find_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let s = &mut *(lparam as *mut Search);
            if IsWindowVisible(hwnd) == 0 {
                return 1;
            }
            let mut buf = [0u16; 256];
            let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            if len <= 0 {
                return 1;
            }
            let wtitle = String::from_utf16_lossy(&buf[..len as usize])
                .trim()
                .to_string();
            if wtitle.is_empty() {
                return 1;
            }
            let mut wpid: u32 = 0;
            GetWindowThreadProcessId(hwnd, &mut wpid);

            let mut pname = String::new();
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, wpid);
            if !h.is_null() {
                let mut pbuf = [0u16; 512];
                let mut plen = pbuf.len() as u32;
                if QueryFullProcessImageNameW(h, 0, pbuf.as_mut_ptr(), &mut plen) != 0 {
                    let full = String::from_utf16_lossy(&pbuf[..plen as usize]);
                    if let Some(stem) = std::path::Path::new(&full).file_stem() {
                        pname = stem.to_string_lossy().to_string();
                    }
                }
                CloseHandle(h);
            }

            let pid_ok = s.want_pid > 0 && wpid == s.want_pid;
            let title_ok = !s.want_title.is_empty()
                && (wtitle.to_lowercase().contains(&s.want_title)
                    || pname.to_lowercase().contains(&s.want_title));

            if pid_ok || title_ok {
                s.found = Some((hwnd, pname, wtitle));
                return 0;
            }
            1
        }

        let mut search = Search {
            want_pid: pid,
            want_title: title.trim().to_lowercase(),
            found: None,
        };
        unsafe {
            EnumWindows(Some(find_proc), &mut search as *mut Search as LPARAM);
        }
        if let Some((hwnd, pname, wtitle)) = search.found {
            unsafe {
                ShowWindow(hwnd, SW_RESTORE);
                SetForegroundWindow(hwnd);
            }
            json!({ "ok": true, "message": format!("Focused: {pname} - {wtitle}") })
        } else {
            json!({ "ok": false, "error": "Window not found" })
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (title, pid);
        json!({ "ok": false, "error": "Windows only" })
    }
}

fn map_coordinates(x: f64, y: f64, coord_space: &str) -> (i32, i32) {
    if coord_space == "screen" {
        return (x.round() as i32, y.round() as i32);
    }
    let (sx, sy) = LAST_CAPTURE
        .lock()
        .map(|m| (m.scale_x, m.scale_y))
        .unwrap_or((1.0, 1.0));
    ((x * sx).round() as i32, (y * sy).round() as i32)
}

/// Native Win32 SendInput mouse control (<5ms).
pub fn mouse_action(
    action: &str,
    x: f64,
    y: f64,
    x2: f64,
    y2: f64,
    button: &str,
    delta: f64,
    coord_space: &str,
) -> Value {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
            MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTDOWN,
            MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL, MOUSEINPUT,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::SetCursorPos;

        let (px, py) = map_coordinates(x, y, coord_space);
        let (px2, py2) = map_coordinates(x2, y2, coord_space);
        let btn = button.to_lowercase();

        let send_mouse = |flags: u32, data: i32| unsafe {
            let input = INPUT {
                r#type: INPUT_MOUSE,
                Anonymous: INPUT_0 {
                    mi: MOUSEINPUT {
                        dx: 0,
                        dy: 0,
                        mouseData: data as u32,
                        dwFlags: flags,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            };
            SendInput(1, &input, std::mem::size_of::<INPUT>() as i32);
        };

        unsafe {
            SetCursorPos(px, py);
        }
        std::thread::sleep(Duration::from_millis(25));

        match action {
            "move" => {}
            "scroll" => {
                let scroll_amt = (delta * 120.0).round() as i32;
                send_mouse(MOUSEEVENTF_WHEEL, scroll_amt);
            }
            "drag" => {
                send_mouse(MOUSEEVENTF_LEFTDOWN, 0);
                std::thread::sleep(Duration::from_millis(45));
                unsafe {
                    SetCursorPos(px2, py2);
                }
                std::thread::sleep(Duration::from_millis(60));
                send_mouse(MOUSEEVENTF_LEFTUP, 0);
            }
            _ => {
                let (down, up) = match btn.as_str() {
                    "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
                    "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
                    _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
                };
                send_mouse(down, 0);
                std::thread::sleep(Duration::from_millis(20));
                send_mouse(up, 0);
                if btn == "double" || action == "double_click" {
                    std::thread::sleep(Duration::from_millis(50));
                    send_mouse(down, 0);
                    std::thread::sleep(Duration::from_millis(20));
                    send_mouse(up, 0);
                }
            }
        }

        json!({ "ok": true, "message": format!("Mouse {action} ({btn}) at ({px}, {py})") })
    }
    #[cfg(not(windows))]
    {
        let _ = (action, x, y, x2, y2, button, delta, coord_space);
        json!({ "ok": false, "error": "Windows only" })
    }
}

/// Native Win32 SendInput keyboard typing & hotkeys (<5ms).
pub fn keyboard_type(text: &str, hotkey: &str, press_enter: bool) -> Value {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
            KEYEVENTF_UNICODE, VK_BACK, VK_CONTROL, VK_DELETE, VK_DOWN, VK_END, VK_ESCAPE, VK_F1,
            VK_HOME, VK_LEFT, VK_LWIN, VK_MENU, VK_NEXT, VK_PRIOR, VK_RETURN, VK_RIGHT, VK_SHIFT,
            VK_SPACE, VK_TAB, VK_UP,
        };

        let send_vk = |vk: u16, up: bool| unsafe {
            let input = INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: vk,
                        wScan: 0,
                        dwFlags: if up { KEYEVENTF_KEYUP } else { 0 },
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            };
            SendInput(1, &input, std::mem::size_of::<INPUT>() as i32);
        };

        let send_unicode = |ch: u16| unsafe {
            let inputs = [
                INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: 0,
                            wScan: ch,
                            dwFlags: KEYEVENTF_UNICODE,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                },
                INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: 0,
                            wScan: ch,
                            dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                },
            ];
            SendInput(2, inputs.as_ptr(), std::mem::size_of::<INPUT>() as i32);
        };

        if !hotkey.trim().is_empty() {
            let parts: Vec<String> = hotkey
                .to_lowercase()
                .split('+')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
            let mut mods = Vec::new();
            let mut main_vk: Option<u16> = None;

            for p in &parts {
                match p.as_str() {
                    "ctrl" | "control" => mods.push(VK_CONTROL),
                    "alt" => mods.push(VK_MENU),
                    "shift" => mods.push(VK_SHIFT),
                    "win" | "meta" | "super" => mods.push(VK_LWIN),
                    "enter" | "return" => main_vk = Some(VK_RETURN),
                    "tab" => main_vk = Some(VK_TAB),
                    "esc" | "escape" => main_vk = Some(VK_ESCAPE),
                    "backspace" => main_vk = Some(VK_BACK),
                    "delete" | "del" => main_vk = Some(VK_DELETE),
                    "up" => main_vk = Some(VK_UP),
                    "down" => main_vk = Some(VK_DOWN),
                    "left" => main_vk = Some(VK_LEFT),
                    "right" => main_vk = Some(VK_RIGHT),
                    "home" => main_vk = Some(VK_HOME),
                    "end" => main_vk = Some(VK_END),
                    "pgup" | "pageup" => main_vk = Some(VK_PRIOR),
                    "pgdn" | "pagedown" => main_vk = Some(VK_NEXT),
                    "space" => main_vk = Some(VK_SPACE),
                    other => {
                        if let Some(num) = other.strip_prefix('f').and_then(|n| n.parse::<u16>().ok()) {
                            if (1..=24).contains(&num) {
                                main_vk = Some(VK_F1 + num - 1);
                            }
                        } else if other.len() == 1 {
                            let c = other.chars().next().unwrap().to_ascii_uppercase();
                            if c.is_ascii_alphanumeric() {
                                main_vk = Some(c as u16);
                            }
                        }
                    }
                }
            }

            for &m in &mods {
                send_vk(m, false);
            }
            if let Some(vk) = main_vk {
                send_vk(vk, false);
                std::thread::sleep(Duration::from_millis(15));
                send_vk(vk, true);
            }
            for &m in mods.iter().rev() {
                send_vk(m, true);
            }
        } else {
            for ch in text.encode_utf16() {
                if ch == b'\n' as u16 {
                    send_vk(VK_RETURN, false);
                    send_vk(VK_RETURN, true);
                } else {
                    send_unicode(ch);
                }
            }
            if press_enter {
                send_vk(VK_RETURN, false);
                send_vk(VK_RETURN, true);
            }
        }

        json!({ "ok": true, "message": "Sent keyboard input" })
    }
    #[cfg(not(windows))]
    {
        let _ = (text, hotkey, press_enter);
        json!({ "ok": false, "error": "Windows only" })
    }
}

pub fn clipboard_read() -> Value {
    match arboard::Clipboard::new().and_then(|mut c| c.get_text()) {
        Ok(text) => json!({ "ok": true, "text": crate::tools::truncate_str(&text, 8000) }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

pub fn clipboard_write(text: &str) -> Value {
    match arboard::Clipboard::new().and_then(|mut c| c.set_text(text.to_string())) {
        Ok(_) => json!({ "ok": true, "message": "Copied to clipboard" }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

pub fn open_terminal(work_dir: &str) -> Value {
    let cwd = if !work_dir.is_empty() && PathBuf::from(work_dir).exists() {
        work_dir.to_string()
    } else {
        dirs::home_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .to_string_lossy()
            .to_string()
    };

    if Command::new("wt.exe").args(["-d", &cwd]).spawn().is_ok() {
        return json!({ "ok": true, "cwd": cwd });
    }
    let escaped = cwd.replace('\'', "''");
    if Command::new("powershell.exe")
        .args(["-NoExit", "-Command", &format!("Set-Location -LiteralPath '{escaped}'")])
        .spawn()
        .is_ok()
    {
        return json!({ "ok": true, "cwd": cwd });
    }
    json!({ "ok": false, "error": "Could not launch terminal" })
}

pub fn open_path_or_url(target: &str) -> Result<(), String> {
    let t = target.trim();
    if t.is_empty() {
        return Err("Empty target".to_string());
    }
    #[cfg(windows)]
    {
        let mut cmd = Command::new("cmd.exe");
        cmd.args(["/C", "start", "", t]).creation_flags(CREATE_NO_WINDOW);
        cmd.spawn().map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("Unsupported OS".to_string())
    }
}

pub fn open_app_or_target(target: &str, args: &str, work_dir: &str) -> Value {
    let t = target.trim();
    if t.is_empty() {
        return json!({ "ok": false, "error": "Missing target" });
    }
    if t.starts_with("http://") || t.starts_with("https://") {
        return match open_path_or_url(t) {
            Ok(_) => json!({ "ok": true, "message": format!("Opened URL: {t}") }),
            Err(e) => json!({ "ok": false, "error": e }),
        };
    }

    let safe_t = t.replace('\'', "''");
    let safe_a = args.replace('\'', "''");
    let script = if safe_a.is_empty() {
        format!("Start-Process -FilePath '{safe_t}'")
    } else {
        format!("Start-Process -FilePath '{safe_t}' -ArgumentList '{safe_a}'")
    };

    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", &script]);
    if !work_dir.is_empty() && PathBuf::from(work_dir).exists() {
        cmd.current_dir(work_dir);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.output() {
        Ok(o) if o.status.success() => json!({ "ok": true, "message": format!("Launched: {t}") }),
        Ok(o) => json!({ "ok": false, "error": String::from_utf8_lossy(&o.stderr).trim().to_string() }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}
