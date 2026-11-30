# Global Ctrl+Space for Pomegranate (Windows): shows a small "Add a task" window at the top
# centre of the screen, even when the app is minimised, closed or behind other windows.
# Press Ctrl+Space again (or Esc) to hide it.
#
# The window is opened once, hidden, when this starts, and after that only shown and hidden,
# so it appears instantly. (Opening a fresh Chrome window each time flashed it at Chrome's
# usual big size first: Chrome can't remember the small size for a site name with dots.)
#
# It runs in the background with no window (pythonw). install-hotkeys.ps1 sets it up to
# start when you sign in and writes quickadd-hotkey.json next to this file:
#   { "browser": "C:\\...\\chrome.exe", "profile": "Default", "url": "https://.../?popup=add" }
# The window is the app's own ./?popup=add page in a browser app window (same browser
# profile as the installed app, so it sees the same tasks and hands new ones to the open
# app window, see shortcuts.js).
#
# Run it with --test to show the window once without registering the hotkey.

import ctypes
import json
import os
import subprocess
import sys
import threading
import time
from ctypes import wintypes

user32 = ctypes.WinDLL('user32', use_last_error=True)
kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)

TITLE = 'Add a task · Pomegranate'   # set by index.html for ./?popup=add
WIDTH, HEIGHT = 600, 220             # window size in 100%-scale pixels (title bar included)
TOP_GAP = 16

MOD_CONTROL, MOD_NOREPEAT = 0x0002, 0x4000
VK_SPACE = 0x20
WM_HOTKEY = 0x0312
SW_HIDE, SW_SHOW = 0, 5
HOTKEY_ID = 1

H = wintypes.HANDLE
user32.MonitorFromPoint.argtypes = [wintypes.POINT, wintypes.DWORD]
user32.MonitorFromPoint.restype = H
user32.GetMonitorInfoW.argtypes = [H, ctypes.c_void_p]
user32.GetForegroundWindow.restype = wintypes.HWND
user32.GetParent.restype = wintypes.HWND
for fn, args in {
    'ShowWindow': [wintypes.HWND, ctypes.c_int],
    'BringWindowToTop': [wintypes.HWND],
    'SetForegroundWindow': [wintypes.HWND],
    'IsWindowVisible': [wintypes.HWND],
    'GetWindowTextLengthW': [wintypes.HWND],
    'GetWindowTextW': [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int],
    'GetClassNameW': [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int],
    'GetWindowThreadProcessId': [wintypes.HWND, ctypes.c_void_p],
    'GetParent': [wintypes.HWND],
    'GetWindowLongW': [wintypes.HWND, ctypes.c_int],
    'SetWindowLongW': [wintypes.HWND, ctypes.c_int, wintypes.LONG],
    'SetLayeredWindowAttributes': [wintypes.HWND, wintypes.DWORD, wintypes.BYTE, wintypes.DWORD],
    'SetWindowPos': [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT],
}.items():
    getattr(user32, fn).argtypes = args

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG = os.path.join(HERE, 'quickadd-hotkey.json')


def message(text):
    user32.MessageBoxW(None, text, 'Pomegranate hotkey', 0x40)


def load_config():
    try:
        with open(CONFIG, encoding='utf-8-sig') as f:   # PowerShell 5.1 adds a BOM
            cfg = json.load(f)
        if not os.path.isfile(cfg['browser']):
            raise ValueError
    except Exception:
        message("Couldn't read quickadd-hotkey.json. Run hotkeys\\install-hotkeys.ps1 again.")
        sys.exit(1)
    cfg['url'] += ('&' if '?' in cfg['url'] else '?') + 'keep=1'   # the page hides instead of closing
    return cfg


# ------------------------------------------------------------------ finding the window
EnumProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


def class_of(hwnd):
    buf = ctypes.create_unicode_buffer(64)
    user32.GetClassNameW(hwnd, buf, 64)
    return buf.value


def title_of(hwnd):
    n = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(n + 1)
    user32.GetWindowTextW(hwnd, buf, n + 1)
    return buf.value


def find_window():
    """The Add a task window, shown or hidden."""
    found = []

    def check(hwnd, _):
        if class_of(hwnd) == 'Chrome_WidgetWin_1' and title_of(hwnd).startswith(TITLE):
            found.append(hwnd)
            return False
        return True

    user32.EnumWindows(EnumProc(check), 0)
    return found[0] if found else None


def bring_forward(hwnd):
    user32.ShowWindow(hwnd, SW_SHOW)
    # Windows only lets the app you're using take focus; borrow it from that app's thread
    fg = user32.GetForegroundWindow()
    me = kernel32.GetCurrentThreadId()
    other = user32.GetWindowThreadProcessId(fg, None) if fg else 0
    if other and other != me:
        user32.AttachThreadInput(me, other, True)
    user32.BringWindowToTop(hwnd)
    user32.SetForegroundWindow(hwnd)
    if other and other != me:
        user32.AttachThreadInput(me, other, False)


# ------------------------------------------------------------------ placing it
class RECT(ctypes.Structure):
    _fields_ = [('left', wintypes.LONG), ('top', wintypes.LONG), ('right', wintypes.LONG), ('bottom', wintypes.LONG)]


class MONITORINFO(ctypes.Structure):
    _fields_ = [('cbSize', wintypes.DWORD), ('rcMonitor', RECT), ('rcWork', RECT), ('dwFlags', wintypes.DWORD)]


def place(hwnd, monitor):
    """Top centre of the screen the mouse is on."""
    info = MONITORINFO()
    info.cbSize = ctypes.sizeof(MONITORINFO)
    user32.GetMonitorInfoW(monitor, ctypes.byref(info))
    work = info.rcWork
    dpi_x, dpi_y = ctypes.c_uint(96), ctypes.c_uint(96)
    try:
        ctypes.windll.shcore.GetDpiForMonitor(ctypes.c_void_p(monitor), 0, ctypes.byref(dpi_x), ctypes.byref(dpi_y))
    except Exception:
        pass
    scale = dpi_x.value / 96
    w, h = round(WIDTH * scale), round(HEIGHT * scale)
    x = work.left + (work.right - work.left - w) // 2
    y = work.top + round(TOP_GAP * scale)
    user32.SetWindowPos(hwnd, None, x, y, w, h, 0x0014)   # SWP_NOZORDER | SWP_NOACTIVATE


def mouse_monitor():
    pt = wintypes.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    return user32.MonitorFromPoint(pt, 2)   # MONITOR_DEFAULTTONEAREST


# ------------------------------------------------------------------ window events
# - While a new window is starting: Chrome shows it at its usual size before we can move it,
#   so each new Chrome window is made see-through the moment it appears, until it's ours and
#   in place (or hidden).
# - The page asks to be hidden by adding " (hide)" to its title (after adding a task, or Esc).
WinEventProc = ctypes.WINFUNCTYPE(None, wintypes.HANDLE, wintypes.DWORD, wintypes.HWND,
                                  wintypes.LONG, wintypes.LONG, wintypes.DWORD, wintypes.DWORD)
user32.SetWinEventHook.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.HMODULE, WinEventProc,
                                   wintypes.DWORD, wintypes.DWORD, wintypes.DWORD]
user32.SetWinEventHook.restype = wintypes.HANDLE
EVENT_OBJECT_CREATE, EVENT_OBJECT_SHOW, EVENT_OBJECT_NAMECHANGE = 0x8000, 0x8002, 0x800C
GWL_STYLE, GWL_EXSTYLE, WS_CAPTION, WS_EX_LAYERED, LWA_ALPHA = -16, -20, 0x00C00000, 0x00080000, 0x2
launch = {'until': 0.0, 'monitor': None, 'hidden': {}}


def set_invisible(hwnd):
    if hwnd in launch['hidden']:
        return
    ex = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
    launch['hidden'][hwnd] = ex
    user32.SetWindowLongW(hwnd, GWL_EXSTYLE, ex | WS_EX_LAYERED)
    user32.SetLayeredWindowAttributes(hwnd, 0, 0, LWA_ALPHA)


def set_visible(hwnd):
    ex = launch['hidden'].pop(hwnd, None)
    if ex is not None:
        user32.SetWindowLongW(hwnd, GWL_EXSTYLE, ex)


def on_win_event(hook, event, hwnd, id_object, id_child, thread, ms):
    if id_object != 0 or not hwnd or class_of(hwnd) != 'Chrome_WidgetWin_1':
        return
    if event == EVENT_OBJECT_NAMECHANGE:
        if title_of(hwnd) == TITLE + ' (hide)' and user32.IsWindowVisible(hwnd):
            user32.ShowWindow(hwnd, SW_HIDE)
        return
    if time.monotonic() > launch['until'] or user32.GetParent(hwnd):
        return
    if user32.GetWindowLongW(hwnd, GWL_STYLE) & WS_CAPTION:   # menus and tooltips have no title bar
        set_invisible(hwnd)
        place(hwnd, launch['monitor'])


win_event_proc = WinEventProc(on_win_event)   # kept so it isn't garbage collected


def watch_windows():
    # WINEVENT_OUTOFCONTEXT (0): the events come to this thread's message loop
    user32.SetWinEventHook(EVENT_OBJECT_CREATE, EVENT_OBJECT_SHOW, None, win_event_proc, 0, 0, 0)
    user32.SetWinEventHook(EVENT_OBJECT_NAMECHANGE, EVENT_OBJECT_NAMECHANGE, None, win_event_proc, 0, 0, 0)


# ------------------------------------------------------------------ the hotkey
def open_window(cfg, show):
    monitor = mouse_monitor()
    launch.update(until=time.monotonic() + 10, monitor=monitor)
    subprocess.Popen([cfg['browser'], f"--profile-directory={cfg['profile']}", f"--app={cfg['url']}"],
                     creationflags=0x08000000)   # CREATE_NO_WINDOW

    def wait():
        for _ in range(200):   # up to 10 s for the page to load
            hwnd = find_window()
            if hwnd:
                place(hwnd, monitor)
                time.sleep(0.15)   # let the page draw at its new size
                if not show:
                    user32.ShowWindow(hwnd, SW_HIDE)
                set_visible(hwnd)
                if show:
                    bring_forward(hwnd)
                break
            time.sleep(0.05)
        launch['until'] = 0
        for h in list(launch['hidden']):   # windows that turned out not to be ours
            set_visible(h)
    threading.Thread(target=wait, daemon=True).start()


def on_hotkey(cfg):
    hwnd = find_window()
    if not hwnd:
        open_window(cfg, show=True)
    elif user32.IsWindowVisible(hwnd) and user32.GetForegroundWindow() == hwnd:
        user32.ShowWindow(hwnd, SW_HIDE)   # pressed again: hide it
    else:
        place(hwnd, mouse_monitor())
        bring_forward(hwnd)


def pump(seconds):
    msg = wintypes.MSG()
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        while user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
            user32.DispatchMessageW(ctypes.byref(msg))
        time.sleep(0.005)


def main():
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)   # real pixels, so sizes match the screen
    except Exception:
        pass
    cfg = load_config()
    watch_windows()

    if '--test' in sys.argv:
        on_hotkey(cfg)
        pump(8)
        return

    # one copy at a time
    kernel32.CreateMutexW(None, False, 'Local\\PomegranateQuickAddHotkey')
    if ctypes.get_last_error() == 183:   # ERROR_ALREADY_EXISTS
        return

    if not user32.RegisterHotKey(None, HOTKEY_ID, MOD_CONTROL | MOD_NOREPEAT, VK_SPACE):
        message('Ctrl+Space is already used by another program, so the Pomegranate hotkey is off.')
        return

    if not find_window():
        open_window(cfg, show=False)   # ready and hidden, so the first Ctrl+Space is instant

    msg = wintypes.MSG()
    while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
        if msg.message == WM_HOTKEY and msg.wParam == HOTKEY_ID:
            on_hotkey(cfg)
        user32.DispatchMessageW(ctypes.byref(msg))
    user32.UnregisterHotKey(None, HOTKEY_ID)


if __name__ == '__main__':
    main()
