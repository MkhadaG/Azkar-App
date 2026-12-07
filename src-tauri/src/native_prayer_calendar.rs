use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{Mutex, OnceLock};

use tauri::AppHandle;

use super::NativeTaskbarPrayerEntry;

#[derive(Clone, Default)]
struct CalendarData {
    timeline: Vec<NativeTaskbarPrayerEntry>,
    today_entries: Vec<NativeTaskbarPrayerEntry>,
    location_name: String,
    date_label: String,
    is_arabic: bool,
    app_theme: String,
}

static DATA: OnceLock<Mutex<CalendarData>> = OnceLock::new();
static WINDOW: AtomicIsize = AtomicIsize::new(0);
static OPEN: AtomicBool = AtomicBool::new(false);
static CLASS_REGISTERED: OnceLock<bool> = OnceLock::new();

const WINDOW_CLASS: &str = "AzkarNativePrayerCalendar";
const TIMER_ID: usize = 71;
const WIDTH: i32 = 356;
const HEIGHT: i32 = 424;

fn data() -> &'static Mutex<CalendarData> {
    DATA.get_or_init(|| Mutex::new(CalendarData {
        app_theme: "dark".to_string(),
        ..CalendarData::default()
    }))
}

pub(super) fn update(
    timeline: Vec<NativeTaskbarPrayerEntry>,
    today_entries: Vec<NativeTaskbarPrayerEntry>,
    location_name: String,
    date_label: String,
    is_arabic: bool,
    app_theme: String,
) {
    {
        let mut current = data().lock().unwrap_or_else(|error| error.into_inner());
        current.timeline = timeline;
        current.today_entries = today_entries;
        current.location_name = location_name;
        current.date_label = date_label;
        current.is_arabic = is_arabic;
        current.app_theme = if app_theme == "light" { "light".into() } else { "dark".into() };
    }
    invalidate();
}

pub(super) fn set_theme(theme: String) {
    data().lock().unwrap_or_else(|error| error.into_inner()).app_theme =
        if theme == "light" { "light".into() } else { "dark".into() };
    invalidate();
}

pub(super) fn hwnd() -> isize {
    WINDOW.load(Ordering::Acquire)
}

pub(super) fn is_open() -> bool {
    OPEN.load(Ordering::Acquire)
}

#[cfg(target_os = "windows")]
pub(super) fn is_visible() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::IsWindowVisible;
    let value = hwnd();
    value != 0 && unsafe { IsWindowVisible(value as _) } != 0
}

#[cfg(not(target_os = "windows"))]
pub(super) fn is_visible() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn invalidate() {
    use windows_sys::Win32::Graphics::Gdi::InvalidateRect;
    let value = hwnd();
    if value != 0 {
        unsafe { InvalidateRect(value as _, std::ptr::null(), 0); }
    }
}

#[cfg(not(target_os = "windows"))]
fn invalidate() {}

#[cfg(target_os = "windows")]
fn ensure_window() -> Result<windows_sys::Win32::Foundation::HWND, String> {
    use windows_sys::Win32::Graphics::Gdi::{CreateRoundRectRgn, DeleteObject, SetWindowRgn};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, IsWindow, RegisterClassW, SetTimer, WNDCLASSW,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
    };

    let existing = hwnd() as windows_sys::Win32::Foundation::HWND;
    if !existing.is_null() && unsafe { IsWindow(existing) } != 0 {
        return Ok(existing);
    }

    let registered = CLASS_REGISTERED.get_or_init(|| unsafe {
        let class_name: Vec<u16> = WINDOW_CLASS.encode_utf16().chain(std::iter::once(0)).collect();
        let instance = GetModuleHandleW(std::ptr::null());
        let mut class: WNDCLASSW = std::mem::zeroed();
        class.lpfnWndProc = Some(prayer_calendar_wndproc);
        class.hInstance = instance;
        class.lpszClassName = class_name.as_ptr();
        RegisterClassW(&class) != 0
    });
    if !*registered {
        return Err("Windows could not register Azkar's native prayer popup.".to_string());
    }

    let class_name: Vec<u16> = WINDOW_CLASS.encode_utf16().chain(std::iter::once(0)).collect();
    let title: Vec<u16> = "Azkar prayer times".encode_utf16().chain(std::iter::once(0)).collect();
    let instance = unsafe { GetModuleHandleW(std::ptr::null()) };
    let window = unsafe {
        CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE,
            class_name.as_ptr(),
            title.as_ptr(),
            WS_POPUP,
            0,
            0,
            WIDTH,
            HEIGHT,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            instance,
            std::ptr::null(),
        )
    };
    if window.is_null() {
        return Err("Windows could not create Azkar's native prayer popup.".to_string());
    }

    let dpi = unsafe { windows_sys::Win32::UI::HiDpi::GetDpiForWindow(window) }.max(96);
    let scale = dpi as f64 / 96.0;
    let width = (WIDTH as f64 * scale).round() as i32;
    let height = (HEIGHT as f64 * scale).round() as i32;
    let region = unsafe {
        CreateRoundRectRgn(
            0, 0, width + 1, height + 1,
            (24.0 * scale).round() as i32,
            (24.0 * scale).round() as i32,
        )
    };
    if !region.is_null() && unsafe { SetWindowRgn(window, region, 1) } == 0 {
        unsafe { DeleteObject(region); }
    }
    unsafe { SetTimer(window, TIMER_ID, 1_000, None); }

    WINDOW.store(window as isize, Ordering::Release);
    Ok(window)
}

#[cfg(target_os = "windows")]
pub(super) fn open(app: AppHandle, theme: String) -> Result<(), String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOOWNERZORDER, SWP_SHOWWINDOW,
    };

    if OPEN.swap(true, Ordering::AcqRel) {
        return Ok(());
    }

    set_theme(theme);
    let (x, y) = super::prayer_calendar_position(&app);
    let scale = app.primary_monitor().ok().flatten()
        .map(|monitor| monitor.scale_factor())
        .unwrap_or(1.0)
        .max(1.0);
    let x = (x * scale).round() as i32;
    let y = (y * scale).round() as i32;
    let app_for_ui = app.clone();

    let scheduled = app.run_on_main_thread(move || {
        // A hover may end while this callback waits in the UI queue. Do not
        // flash the popup open after the pointer has already left the taskbar item.
        if !OPEN.load(Ordering::Acquire)
            || !super::cursor_is_over_taskbar_widget(&app_for_ui)
        {
            OPEN.store(false, Ordering::Release);
            return;
        }

        match ensure_window() {
            Ok(window) => {
                let dpi = unsafe { windows_sys::Win32::UI::HiDpi::GetDpiForWindow(window) }.max(96);
                let scale = dpi as f64 / 96.0;
                let width = (WIDTH as f64 * scale).round() as i32;
                let height = (HEIGHT as f64 * scale).round() as i32;
                unsafe {
                    SetWindowPos(
                        window,
                        HWND_TOPMOST,
                        x,
                        y,
                        width,
                        height,
                        SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW,
                    );
                }
                invalidate();
            }
            Err(error) => {
                OPEN.store(false, Ordering::Release);
                eprintln!("{error}");
            }
        }
        let _ = app_for_ui;
    });

    if let Err(error) = scheduled {
        OPEN.store(false, Ordering::Release);
        return Err(format!("Could not show Azkar's native prayer popup: {error}"));
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub(super) fn open(_app: AppHandle, _theme: String) -> Result<(), String> {
    Err("The native prayer popup is currently supported on Windows only.".to_string())
}

#[cfg(target_os = "windows")]
pub(super) fn close(app: AppHandle) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};

    OPEN.store(false, Ordering::Release);
    let _ = app.run_on_main_thread(|| {
        let value = hwnd();
        if value != 0 {
            unsafe { ShowWindow(value as _, SW_HIDE); }
        }
    });
}

#[cfg(not(target_os = "windows"))]
pub(super) fn close(_app: AppHandle) {
    OPEN.store(false, Ordering::Release);
}

pub(super) fn toggle(app: AppHandle, theme: String) -> Result<(), String> {
    if is_open() {
        close(app);
        Ok(())
    } else {
        open(app, theme)
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn prayer_calendar_wndproc(
    hwnd: windows_sys::Win32::Foundation::HWND,
    message: u32,
    wparam: windows_sys::Win32::Foundation::WPARAM,
    lparam: windows_sys::Win32::Foundation::LPARAM,
) -> windows_sys::Win32::Foundation::LRESULT {
    use windows_sys::Win32::Graphics::Gdi::InvalidateRect;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DefWindowProcW, KillTimer, ShowWindow, MA_NOACTIVATE,
        SW_HIDE, WM_CLOSE, WM_DESTROY, WM_ERASEBKGND, WM_MOUSEACTIVATE, WM_PAINT, WM_TIMER,
    };

    match message {
        WM_MOUSEACTIVATE => MA_NOACTIVATE as isize,
        WM_PAINT => {
            paint(hwnd);
            0
        }
        WM_ERASEBKGND => 1,
        WM_TIMER if wparam == TIMER_ID => {
            InvalidateRect(hwnd, std::ptr::null(), 0);
            0
        }
        WM_CLOSE => {
            OPEN.store(false, Ordering::Release);
            ShowWindow(hwnd, SW_HIDE);
            0
        }
        WM_DESTROY => {
            KillTimer(hwnd, TIMER_ID);
            OPEN.store(false, Ordering::Release);
            WINDOW.store(0, Ordering::Release);
            0
        }
        _ => DefWindowProcW(hwnd, message, wparam, lparam),
    }
}

#[cfg(target_os = "windows")]
fn paint(hwnd: windows_sys::Win32::Foundation::HWND) {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Gdi::{
        BeginPaint, BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject,
        EndPaint, SelectObject, PAINTSTRUCT, HGDIOBJ,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::GetClientRect;

    unsafe {
        let mut paint: PAINTSTRUCT = std::mem::zeroed();
        let target = BeginPaint(hwnd, &mut paint);
        if target.is_null() {
            EndPaint(hwnd, &paint);
            return;
        }

        let mut client: RECT = std::mem::zeroed();
        GetClientRect(hwnd, &mut client);
        let width = client.right - client.left;
        let height = client.bottom - client.top;
        let memory = CreateCompatibleDC(target);
        let bitmap = if !memory.is_null() { CreateCompatibleBitmap(target, width.max(1), height.max(1)) } else { std::ptr::null_mut() };

        if memory.is_null() || bitmap.is_null() {
            if !memory.is_null() {
                DeleteDC(memory);
            }
            if !bitmap.is_null() {
                DeleteObject(bitmap as HGDIOBJ);
            }
            draw_calendar_content(target, hwnd, width, height);
        } else {
            let old_bitmap = SelectObject(memory, bitmap as HGDIOBJ);
            draw_calendar_content(memory, hwnd, width, height);
            BitBlt(target, 0, 0, width, height, memory, 0, 0, 0x00CC0020);
            SelectObject(memory, old_bitmap);
            DeleteObject(bitmap as HGDIOBJ);
            DeleteDC(memory);
        }

        EndPaint(hwnd, &paint);
    }
}

#[cfg(target_os = "windows")]
fn draw_calendar_content(
    hdc: windows_sys::Win32::Graphics::Gdi::HDC,
    hwnd: windows_sys::Win32::Foundation::HWND,
    width: i32,
    height: i32,
) {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Gdi::{CreateSolidBrush, DeleteObject, FillRect};

    let current = data().lock().unwrap_or_else(|error| error.into_inner()).clone();
    let dpi = unsafe { windows_sys::Win32::UI::HiDpi::GetDpiForWindow(hwnd) }.max(96);
    let scale = dpi as f64 / 96.0;
    let px = |value: f64| (value * scale).round() as i32;
    let rtl = current.is_arabic;

    let (background, card, border, text, muted, accent, row_active, progress_track) =
        if current.app_theme == "light" {
            (0x00F7F4ED, 0x00FFFEFB, 0x00DED6C7, 0x00352D23, 0x007B705F, 0x008C744D, 0x00F0E7D7, 0x00E8E1D4)
        } else {
            (0x001B1E26, 0x00262B35, 0x003B424E, 0x00F2F4F7, 0x0099A2AF, 0x00C7D7ED, 0x00343D4A, 0x003A414C)
        };

    let background_brush = unsafe { CreateSolidBrush(background) };
    if !background_brush.is_null() {
        let rect = RECT { left: 0, top: 0, right: width, bottom: height };
        unsafe { FillRect(hdc, &rect, background_brush); DeleteObject(background_brush as _); }
    }

    let draw_with_direction = |value: &str, x: f64, y: f64, w: f64, h: f64, size: f64, weight: i32, color: u32, right: bool, text_rtl: bool| {
        super::draw_native_taskbar_text(
            hdc,
            value,
            RECT {
                left: px(x),
                top: px(y),
                right: px(x + w),
                bottom: px(y + h),
            },
            px(size).max(1),
            weight,
            color,
            right,
            text_rtl,
        );
    };
    let draw = |value: &str, x: f64, y: f64, w: f64, h: f64, size: f64, weight: i32, color: u32, right: bool| {
        draw_with_direction(value, x, y, w, h, size, weight, color, right, rtl);
    };
    let draw_ltr = |value: &str, x: f64, y: f64, w: f64, h: f64, size: f64, weight: i32, color: u32, right: bool| {
        draw_with_direction(value, x, y, w, h, size, weight, color, right, false);
    };

    let rounded = |x: f64, y: f64, w: f64, h: f64, fill: u32, stroke: u32, radius: f64| {
        use windows_sys::Win32::Graphics::Gdi::{CreatePen, RoundRect, SelectObject, HGDIOBJ};
        let brush = unsafe { CreateSolidBrush(fill) };
        let pen = unsafe { CreatePen(0, px(1.0).max(1), stroke) };
        if brush.is_null() || pen.is_null() {
            if !brush.is_null() { unsafe { DeleteObject(brush as HGDIOBJ); } }
            if !pen.is_null() { unsafe { DeleteObject(pen as HGDIOBJ); } }
            return;
        }
        unsafe {
            let old_brush = SelectObject(hdc, brush as HGDIOBJ);
            let old_pen = SelectObject(hdc, pen as HGDIOBJ);
            RoundRect(
                hdc,
                px(x), px(y), px(x + w), px(y + h),
                px(radius), px(radius),
            );
            SelectObject(hdc, old_brush);
            SelectObject(hdc, old_pen);
            DeleteObject(brush as HGDIOBJ);
            DeleteObject(pen as HGDIOBJ);
        }
    };

    rounded(13.0, 79.0, 330.0, 148.0, card, border, 15.0);
    rounded(13.0, 237.0, 330.0, 151.0, card, border, 15.0);

    draw(
        if rtl { "مواقيت الصلاة" } else { "PRAYER TIMES" },
        22.0, 12.0, 312.0, 18.0, 9.0, 700, muted, rtl,
    );
    draw(
        if current.date_label.is_empty() {
            if rtl { "مواقيت اليوم" } else { "Today's prayers" }
        } else {
            current.date_label.as_str()
        },
        22.0, 29.0, 312.0, 27.0, 18.0, 650, text, rtl,
    );
    draw(
        if current.location_name.is_empty() {
            if rtl { "اختر الموقع" } else { "Set location" }
        } else {
            current.location_name.as_str()
        },
        22.0, 54.0, 312.0, 18.0, 10.0, 500, muted, rtl,
    );

    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;
    let next = current.timeline.iter()
        .filter(|entry| entry.at_ms > now_ms)
        .min_by_key(|entry| entry.at_ms);
    let previous = current.timeline.iter()
        .filter(|entry| entry.at_ms <= now_ms)
        .max_by_key(|entry| entry.at_ms);
    let (next_name, next_time, countdown, progress) = if let Some(entry) = next {
        let remaining = (entry.at_ms - now_ms).max(0) as u64 / 1_000;
        let hours = remaining / 3_600;
        let minutes = (remaining % 3_600) / 60;
        let seconds = remaining % 60;
        let elapsed = previous.map(|before| (now_ms - before.at_ms).max(0) as f64).unwrap_or(0.0);
        let interval = previous.map(|before| (entry.at_ms - before.at_ms).max(1) as f64).unwrap_or(1.0);
        (
            entry.label.as_str(),
            entry.time.as_str(),
            format!("{hours:02}:{minutes:02}:{seconds:02}"),
            (elapsed / interval).clamp(0.0, 1.0),
        )
    } else {
        (
            if rtl { "غير متاح" } else { "Unavailable" },
            "--:--",
            "--:--:--".to_string(),
            0.0,
        )
    };

    draw(
        if rtl { "الصلاة القادمة" } else { "UP NEXT" },
        25.0, 91.0, 306.0, 17.0, 9.0, 700, muted, rtl,
    );
    if rtl {
        draw(next_name, 25.0, 112.0, 186.0, 36.0, 23.0, 650, text, true);
        draw_ltr(next_time, 218.0, 113.0, 105.0, 30.0, 15.0, 600, text, false);
    } else {
        draw(next_name, 25.0, 112.0, 190.0, 36.0, 23.0, 650, text, false);
        draw_ltr(next_time, 220.0, 113.0, 103.0, 30.0, 15.0, 600, text, true);
    }
    draw(
        if rtl { "الوقت المتبقي" } else { "TIME REMAINING" },
        25.0, 159.0, 306.0, 17.0, 9.0, 650, muted, rtl,
    );
    draw_ltr(&countdown, 25.0, 176.0, 306.0, 28.0, 19.0, 700, text, rtl);

    rounded(25.0, 210.0, 306.0, 5.0, progress_track, progress_track, 5.0);
    if progress > 0.0 {
        rounded(25.0, 210.0, 306.0 * progress, 5.0, accent, accent, 5.0);
    }

    draw(
        if rtl { "مواقيت اليوم" } else { "TODAY'S SCHEDULE" },
        25.0, 247.0, 306.0, 20.0, 12.0, 650, text, rtl,
    );
    draw(
        if rtl { "حسب موقعك" } else { "LOCAL TIME" },
        25.0, 249.0, 306.0, 16.0, 8.0, 650, muted, !rtl,
    );

    if current.today_entries.is_empty() {
        draw(
            if rtl { "أضف موقعك لحساب المواقيت" } else { "Set your location to see prayer times" },
            25.0, 302.0, 306.0, 26.0, 11.0, 500, muted, rtl,
        );
    } else {
        for (index, entry) in current.today_entries.iter().take(5).enumerate() {
            let y = 273.0 + index as f64 * 22.0;
            let is_next = next.map(|candidate| candidate.key == entry.key && candidate.at_ms == entry.at_ms).unwrap_or(false);
            if is_next {
                rounded(22.0, y, 312.0, 21.0, row_active, row_active, 7.0);
            }
            if rtl {
                draw(&entry.label, 31.0, y + 1.0, 177.0, 19.0, 11.0, 550, text, true);
                draw_ltr(&entry.time, 218.0, y + 1.0, 104.0, 19.0, 11.0, 600, text, false);
            } else {
                draw(&entry.label, 31.0, y + 1.0, 177.0, 19.0, 11.0, 550, text, false);
                draw_ltr(&entry.time, 218.0, y + 1.0, 104.0, 19.0, 11.0, 600, text, true);
            }
        }
    }

    draw(
        if rtl { "أوقات الصلاة حسب موقعك وطريقة الحساب المحددة" } else { "Calculated for your location and selected method" },
        18.0, 399.0, 320.0, 17.0, 8.0, 500, muted, rtl,
    );
}

#[cfg(not(target_os = "windows"))]
pub(super) fn update(
    _timeline: Vec<NativeTaskbarPrayerEntry>,
    _today_entries: Vec<NativeTaskbarPrayerEntry>,
    _location_name: String,
    _date_label: String,
    _is_arabic: bool,
    _app_theme: String,
) {}

#[cfg(not(target_os = "windows"))]
pub(super) fn set_theme(_theme: String) {}

#[cfg(not(target_os = "windows"))]
pub(super) fn hwnd() -> isize { 0 }
