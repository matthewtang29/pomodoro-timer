# Global Ctrl+Space for Pomegranate (Windows): opens a small "Add a task" window at the top
# centre of the screen, even when the app is minimised, closed or behind other windows.
# Press Ctrl+Space again (or Esc) to close it.
#
# It runs in the background with no window (pythonw). install-hotkeys.ps1 sets it up to
# start when you sign in and writes quickadd-hotkey.json next to this file:
#   { "browser": "C:\\...\\chrome.exe", "profile": "Default", "url": "https://.../?popup=add" }
# The window is the app's own ./?popup=add page in a browser app window (same browser
# profile as the installed app, so it sees the same tasks and hands new ones to the open
# app window, see shortcuts.js).
#
# Run it with --test to open the window once without registering the hotkey.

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
WM_HOTKEY, WM_CLOSE = 0x0312, 0x0010
SW_RESTORE = 9
HOTKEY_ID = 1

H = wintypes.HANDLE
user32.MonitorFromPoint.argtypes = [wintypes.POINT, wintypes.DWORD]
user32.MonitorFromPoint.restype = H
user32.GetMonitorInfoW.argtypes = [H, ctypes.c_void_p]
user32.GetForegroundWindow.restype = wintypes.HWND
for fn, args in {
    'ShowWindow': [wintypes.HWND, ctypes.c_int],
    'BringWindowToTop': [wintypes.HWND],
    'SetForegroundWindow': [wintypes.HWND],
    'IsWindowVisible': [wintypes.HWND],
    'GetWindowTextLengthW': [wintypes.HWND],
    'GetWindowTextW': [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int],
    'GetWindowThreadProcessId': [wintypes.HWND, ctypes.c_void_p],
    'SetWindowPos': [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT],
    'PostMessageW': [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM],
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
        return cfg
    except Exception:
        message("Couldn't read quickadd-hotkey.json. Run hotkeys\\install-hotkeys.ps1 again.")
        sys.exit(1)


# ------------------------------------------------------------------ finding the window
EnumProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


def find_window():
    found = []

    def check(hwnd, _):
        if user32.IsWindowVisible(hwnd):
            n = user32.GetWindowTextLengthW(hwnd)
            if n:
                buf = ctypes.create_unicode_buffer(n + 1)
                user32.GetWindowTextW(hwnd, buf, n + 1)
                if buf.value.startswith(TITLE):
                    found.append(hwnd)
                    return False
        return True

    user32.EnumWindows(EnumProc(check), 0)
    return found[0] if found else None


def bring_forward(hwnd):
    user32.ShowWindow(hwnd, SW_RESTORE)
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
    """Top centre of the screen the mouse was on when the hotkey was pressed."""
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
    user32.SetWindowPos(hwnd, None, x, y, w, h, 0x0004)   # SWP_NOZORDER


def mouse_monitor():
    pt = wintypes.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    return user32.MonitorFromPoint(pt, 2)   # MONITOR_DEFAULTTONEAREST


# ------------------------------------------------------------------ the hotkey
def open_window(cfg):
    monitor = mouse_monitor()
    subprocess.Popen([cfg['browser'], f"--profile-directory={cfg['profile']}", f"--app={cfg['url']}"],
                     creationflags=0x08000000)   # CREATE_NO_WINDOW

    def wait_and_place():
        for _ in range(100):   # up to 10 s for the browser to show it
            hwnd = find_window()
            if hwnd:
                place(hwnd, monitor)
                bring_forward(hwnd)
                return
            time.sleep(0.1)
    threading.Thread(target=wait_and_place, daemon=True).start()


def on_hotkey(cfg):
    hwnd = find_window()
    if not hwnd:
        open_window(cfg)
    elif user32.GetForegroundWindow() == hwnd:
        user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)   # pressed again: close it
    else:
        place(hwnd, mouse_monitor())
        bring_forward(hwnd)


def main():
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)   # real pixels, so sizes match the screen
    except Exception:
        pass
    cfg = load_config()

    if '--test' in sys.argv:
        open_window(cfg)
        time.sleep(11)
        return

    # one copy at a time
    kernel32.CreateMutexW(None, False, 'Local\\PomegranateQuickAddHotkey')
    if ctypes.get_last_error() == 183:   # ERROR_ALREADY_EXISTS
        return

    if not user32.RegisterHotKey(None, HOTKEY_ID, MOD_CONTROL | MOD_NOREPEAT, VK_SPACE):
        message('Ctrl+Space is already used by another program, so the Pomegranate hotkey is off.')
        return

    msg = wintypes.MSG()
    while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
        if msg.message == WM_HOTKEY and msg.wParam == HOTKEY_ID:
            on_hotkey(cfg)
    user32.UnregisterHotKey(None, HOTKEY_ID)


if __name__ == '__main__':
    main()
