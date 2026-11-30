# Global hotkeys for Pomegranate (Windows), working even when the app is minimised, closed or
# behind other windows:
#   Ctrl+Space  a small "Add a task" window at the top centre of the screen
#   Ctrl+0      a small timer, top right. It shows the session running in the app, or lets
#               you start one. Drag it by its title bar; it stays where you put it.
# Both stay on top of every window until you press their hotkey again or Esc: while one is
# meant to be up it can't be minimised or hidden behind other windows (it's put back within
# a second).
# Neither window can be resized or maximised (it snaps back to its own size), and neither
# shows on the taskbar or in Alt+Tab.
#
# Each window is opened once, hidden, when this starts, and after that only shown and hidden,
# so it appears instantly. (Opening a fresh Chrome window each time flashed it at Chrome's
# usual big size first: Chrome can't remember the small size for a site name with dots.)
#
# It runs in the background with no window (pythonw). install-hotkeys.ps1 sets it up to
# start when you sign in and writes quickadd-hotkey.json next to this file:
#   { "browser": "C:\\...\\chrome.exe", "profile": "Default", "url": "https://.../?popup=add" }
# The window is the app's own ./?popup=add page in a browser app window (same browser
# profile as the installed app, so it sees the same tasks and hands new ones to the open
# app window, see shortcuts.js). The timer is ./?popup=timer (minitimer.js); with no app
# window open, its Start asks this to open the app, minimised, to run the session.
#
# Run it with --test (or --test-timer) to show a window once without registering the hotkeys.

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

# the two windows: title (set by index.html), size in 100%-scale pixels (title bar included)
WINDOWS = {
    'add':   {'title': 'Add a task · Pomegranate', 'popup': 'add',   'size': (600, 220), 'corner': 'top'},
    'timer': {'title': 'Timer · Pomegranate',      'popup': 'timer', 'size': (340, 170), 'corner': 'topright'},
}
POPUP_TITLES = tuple(w['title'] for w in WINDOWS.values())
GAP = 16

MOD_CONTROL, MOD_NOREPEAT = 0x0002, 0x4000
VK_SPACE, VK_0, VK_NUMPAD0 = 0x20, 0x30, 0x60
WM_HOTKEY, WM_TIMER = 0x0312, 0x0113
SW_HIDE, SW_SHOWNOACTIVATE, SW_SHOW, SW_SHOWMINNOACTIVE = 0, 4, 5, 7
HOTKEYS = {1: ('add', VK_SPACE), 2: ('timer', VK_0), 3: ('timer', VK_NUMPAD0)}
HWND_TOPMOST = wintypes.HWND(-1)
SWP_NOSIZE, SWP_NOMOVE, SWP_NOACTIVATE = 0x0001, 0x0002, 0x0010

H = wintypes.HANDLE
user32.MonitorFromPoint.argtypes = [wintypes.POINT, wintypes.DWORD]
user32.MonitorFromPoint.restype = H
user32.GetMonitorInfoW.argtypes = [H, ctypes.c_void_p]
user32.GetForegroundWindow.restype = wintypes.HWND
user32.GetParent.restype = wintypes.HWND
user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
user32.MonitorFromWindow.restype = H
for fn, args in {
    'ShowWindow': [wintypes.HWND, ctypes.c_int],
    'BringWindowToTop': [wintypes.HWND],
    'SetForegroundWindow': [wintypes.HWND],
    'IsWindowVisible': [wintypes.HWND],
    'IsIconic': [wintypes.HWND],
    'IsZoomed': [wintypes.HWND],
    'GetDpiForWindow': [wintypes.HWND],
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
    cfg['base'] = cfg['url'].split('?')[0]   # the app's address (the file has ./?popup=add)
    return cfg


def popup_url(cfg, kind):
    return f"{cfg['base']}?popup={WINDOWS[kind]['popup']}&keep=1"   # keep: the page hides instead of closing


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


def chrome_windows():
    found = []

    def check(hwnd, _):
        if class_of(hwnd) == 'Chrome_WidgetWin_1' and not user32.GetParent(hwnd):
            found.append(hwnd)
        return True

    user32.EnumWindows(EnumProc(check), 0)
    return found


def find_window(kind):
    """The Add a task or timer window, shown or hidden."""
    title = WINDOWS[kind]['title']
    return next((h for h in chrome_windows() if title_of(h).startswith(title)), None)


def kind_of_title(title):
    return next((k for k, w in WINDOWS.items() if title.startswith(w['title'])), None)


def keep_on_top(hwnd):
    user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)


def bring_forward(hwnd):
    user32.ShowWindow(hwnd, 9 if user32.IsIconic(hwnd) else SW_SHOW)   # SW_RESTORE if minimised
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


def monitor_scale(monitor):
    dpi_x, dpi_y = ctypes.c_uint(96), ctypes.c_uint(96)
    try:
        ctypes.windll.shcore.GetDpiForMonitor(ctypes.c_void_p(monitor), 0, ctypes.byref(dpi_x), ctypes.byref(dpi_y))
    except Exception:
        pass
    return dpi_x.value / 96


def window_size(monitor, kind):
    """The window's fixed size in real pixels on that screen."""
    scale = monitor_scale(monitor)
    width, height = WINDOWS[kind]['size']
    return round(width * scale), round(height * scale)


def place(hwnd, monitor, kind):
    """Top centre (or top right) of the screen the mouse is on."""
    info = MONITORINFO()
    info.cbSize = ctypes.sizeof(MONITORINFO)
    user32.GetMonitorInfoW(monitor, ctypes.byref(info))
    work = info.rcWork
    scale = monitor_scale(monitor)
    w, h = window_size(monitor, kind)
    if WINDOWS[kind]['corner'] == 'topright':
        x = work.right - w - round(GAP * scale)
    else:
        x = work.left + (work.right - work.left - w) // 2
    y = work.top + round(GAP * scale)
    user32.SetWindowPos(hwnd, None, x, y, w, h, 0x0014)   # SWP_NOZORDER | SWP_NOACTIVATE


# ------------------------------------------------------------------ fixed size
GWL_STYLE, GWL_EXSTYLE, WS_CAPTION, WS_EX_LAYERED, LWA_ALPHA = -16, -20, 0x00C00000, 0x00080000, 0x2
WS_THICKFRAME, WS_MAXIMIZEBOX, SWP_NOZORDER, SWP_FRAMECHANGED, SW_RESTORE = 0x00040000, 0x00010000, 0x0004, 0x0020, 9


def lock_size(hwnd):
    """No resize border or maximise button (Chrome may still offer them, so hold_size backs this up)."""
    style = user32.GetWindowLongW(hwnd, GWL_STYLE)
    if style & (WS_THICKFRAME | WS_MAXIMIZEBOX):
        user32.SetWindowLongW(hwnd, GWL_STYLE, style & ~(WS_THICKFRAME | WS_MAXIMIZEBOX))
        user32.SetWindowPos(hwnd, None, 0, 0, 0, 0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED)


WS_EX_TOOLWINDOW, WS_EX_APPWINDOW = 0x00000080, 0x00040000


def hide_from_taskbar(hwnd):
    """A tool window: no taskbar button and not in Alt+Tab. The taskbar only notices the
    change when the window is shown, so a showing window is hidden and shown again."""
    ex = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
    want = (ex | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW
    if ex == want or hwnd in launch['hidden']:   # still starting: set_visible would undo it
        return
    shown = user32.IsWindowVisible(hwnd)
    if shown:
        user32.ShowWindow(hwnd, SW_HIDE)
    user32.SetWindowLongW(hwnd, GWL_EXSTYLE, want)
    if shown:
        user32.ShowWindow(hwnd, SW_SHOWNOACTIVATE)


moving = {}   # window -> until when it's being dragged (or just was): leave its size alone


def hold_size(hwnd, kind):
    """Undo a resize or maximise: back to the window's own size, where it is now.
    The size is for the window's own scale (Chrome's), not the screen under it: while a window
    is dragged between screens with different scales (150% and 100%), Windows and Chrome
    rescale it, and correcting that mid-drag made the two fight and the window jump about."""
    if not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
        return
    if time.monotonic() < moving.get(hwnd, 0):
        return
    if user32.IsZoomed(hwnd):
        user32.ShowWindow(hwnd, SW_RESTORE)
    r = RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    try:
        scale = user32.GetDpiForWindow(hwnd) / 96 or 1
    except Exception:
        scale = monitor_scale(user32.MonitorFromWindow(hwnd, 2))
    width, height = WINDOWS[kind]['size']
    w, h = round(width * scale), round(height * scale)
    if abs(r.right - r.left - w) > 2 or abs(r.bottom - r.top - h) > 2:   # rounding is fine
        user32.SetWindowPos(hwnd, None, r.left, r.top, w, h, SWP_NOZORDER | SWP_NOACTIVATE)


def mouse_monitor():
    pt = wintypes.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    return user32.MonitorFromPoint(pt, 2)   # MONITOR_DEFAULTTONEAREST


# ------------------------------------------------------------------ window events
# - While a new window is starting: Chrome shows it at its usual size before we can move it,
#   so each new Chrome window is made see-through the moment it appears, until it's ours and
#   in place (or hidden).
# - The page asks to be hidden by adding " (hide)" to its title (after adding a task, or Esc).
# - The timer asks for the app to be opened by adding " (open)" (Start with no app window open).
WinEventProc = ctypes.WINFUNCTYPE(None, wintypes.HANDLE, wintypes.DWORD, wintypes.HWND,
                                  wintypes.LONG, wintypes.LONG, wintypes.DWORD, wintypes.DWORD)
user32.SetWinEventHook.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.HMODULE, WinEventProc,
                                   wintypes.DWORD, wintypes.DWORD, wintypes.DWORD]
user32.SetWinEventHook.restype = wintypes.HANDLE
EVENT_OBJECT_CREATE, EVENT_OBJECT_SHOW, EVENT_OBJECT_NAMECHANGE = 0x8000, 0x8002, 0x800C
EVENT_OBJECT_LOCATIONCHANGE = 0x800B
EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND = 0x000A, 0x000B
launch = {'until': 0.0, 'monitor': None, 'kind': 'add', 'hidden': {}}
up = {kind: False for kind in WINDOWS}   # meant to be showing, so put it back if it goes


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
        title = title_of(hwnd)
        kind = kind_of_title(title)
        if kind and title == WINDOWS[kind]['title'] + ' (hide)' and user32.IsWindowVisible(hwnd):
            up[kind] = False
            user32.ShowWindow(hwnd, SW_HIDE)
        elif kind == 'timer' and title == WINDOWS[kind]['title'] + ' (open)':
            open_app()
        return
    if event == EVENT_SYSTEM_MOVESIZESTART:
        moving[hwnd] = float('inf')
        return
    if event == EVENT_SYSTEM_MOVESIZEEND:   # let Chrome finish rescaling for the new screen first
        moving[hwnd] = time.monotonic() + 0.8
        return
    if event == EVENT_OBJECT_LOCATIONCHANGE:   # moved or resized: keep its size
        kind = kind_of_title(title_of(hwnd))
        if kind and time.monotonic() > launch['until']:
            hold_size(hwnd, kind)
        return
    if time.monotonic() > launch['until'] or user32.GetParent(hwnd):
        return
    if user32.GetWindowLongW(hwnd, GWL_STYLE) & WS_CAPTION:   # menus and tooltips have no title bar
        set_invisible(hwnd)
        place(hwnd, launch['monitor'], launch['kind'])


win_event_proc = WinEventProc(on_win_event)   # kept so it isn't garbage collected


def watch_windows():
    # WINEVENT_OUTOFCONTEXT (0): the events come to this thread's message loop
    user32.SetWinEventHook(EVENT_OBJECT_CREATE, EVENT_OBJECT_SHOW, None, win_event_proc, 0, 0, 0)
    user32.SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_NAMECHANGE, None, win_event_proc, 0, 0, 0)
    user32.SetWinEventHook(EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND, None, win_event_proc, 0, 0, 0)


# ------------------------------------------------------------------ opening windows
CONFIG_CACHE = {}
opening = threading.Lock()   # one window opening at a time (they share the launch state)


def show_window(hwnd, kind):
    up[kind] = True
    keep_on_top(hwnd)
    if kind == 'timer':
        user32.ShowWindow(hwnd, SW_SHOWNOACTIVATE)   # without taking the keyboard from you
    else:
        bring_forward(hwnd)   # ready to type in


def launch_window(cfg, kind, show):
    """Open a window and wait for it (run on a thread)."""
    with opening:
        if find_window(kind):
            return
        monitor = mouse_monitor()
        launch.update(until=time.monotonic() + 10, monitor=monitor, kind=kind)
        subprocess.Popen([cfg['browser'], f"--profile-directory={cfg['profile']}", f"--app={popup_url(cfg, kind)}"],
                         creationflags=0x08000000)   # CREATE_NO_WINDOW
        for _ in range(200):   # up to 10 s for the page to load
            hwnd = find_window(kind)
            if hwnd:
                lock_size(hwnd)
                place(hwnd, monitor, kind)
                time.sleep(0.15)   # let the page draw at its new size
                if kind == 'timer':
                    keep_on_top(hwnd)
                if not show:
                    user32.ShowWindow(hwnd, SW_HIDE)
                set_visible(hwnd)
                hide_from_taskbar(hwnd)
                if show:
                    show_window(hwnd, kind)
                break
            time.sleep(0.05)
        launch['until'] = 0
        for h in list(launch['hidden']):   # windows that turned out not to be ours
            set_visible(h)


def open_window(cfg, kind, show):
    threading.Thread(target=launch_window, args=(cfg, kind, show), daemon=True).start()


def app_windows():
    """Pomegranate app windows (not the two small ones)."""
    return {h for h in chrome_windows()
            if 'Pomegranate' in title_of(h) and not title_of(h).startswith(POPUP_TITLES)}


def open_app():
    """The timer's Start was pressed with no app window open: open the app, minimised."""
    if time.monotonic() - CONFIG_CACHE.get('opened', -99) < 10:   # the title can change twice
        return
    CONFIG_CACHE['opened'] = time.monotonic()
    cfg = CONFIG_CACHE['cfg']
    before = app_windows()
    subprocess.Popen([cfg['browser'], f"--profile-directory={cfg['profile']}", f"--app={cfg['base']}"],
                     creationflags=0x08000000)

    def wait():
        for _ in range(300):   # up to 15 s
            new = app_windows() - before
            if new:
                for h in new:
                    user32.ShowWindow(h, SW_SHOWMINNOACTIVE)
                return
            time.sleep(0.05)
    threading.Thread(target=wait, daemon=True).start()


# ------------------------------------------------------------------ the hotkeys
def on_hotkey(cfg, kind):
    hwnd = find_window(kind)
    if not hwnd:
        open_window(cfg, kind, show=True)
    elif user32.IsWindowVisible(hwnd) and not user32.IsIconic(hwnd):
        up[kind] = False
        user32.ShowWindow(hwnd, SW_HIDE)   # pressed again: hide it
    else:
        if kind == 'add' or not user32.MonitorFromWindow(hwnd, 0):   # add: where the mouse is;
            place(hwnd, mouse_monitor(), kind)                          # timer: only if off-screen
        show_window(hwnd, kind)


def check_windows():
    """Every second: keep both windows at their size, and while one is meant to be up, undo
    minimising, Show desktop (Win+D) or anything else that hid it, and keep it on top."""
    for kind in WINDOWS:
        hwnd = find_window(kind)
        if not hwnd:   # closed with its X: it reopens on the next press
            up[kind] = False
            continue
        lock_size(hwnd)
        hide_from_taskbar(hwnd)
        hold_size(hwnd, kind)
        if up[kind]:
            if not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, SW_SHOWNOACTIVATE)
            keep_on_top(hwnd)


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
    CONFIG_CACHE['cfg'] = cfg
    watch_windows()

    if '--test' in sys.argv or '--test-timer' in sys.argv:
        on_hotkey(cfg, 'timer' if '--test-timer' in sys.argv else 'add')
        pump(8)
        return

    # one copy at a time
    kernel32.CreateMutexW(None, False, 'Local\\PomegranateQuickAddHotkey')
    if ctypes.get_last_error() == 183:   # ERROR_ALREADY_EXISTS
        return

    taken = []
    for hid, (kind, vk) in HOTKEYS.items():
        if not user32.RegisterHotKey(None, hid, MOD_CONTROL | MOD_NOREPEAT, vk) and vk != VK_NUMPAD0:
            taken.append('Ctrl+Space' if kind == 'add' else 'Ctrl+0')
    if taken:
        message(f"{' and '.join(taken)} is already used by another program, so that Pomegranate hotkey is off.")
        if len(taken) == 2:
            return

    for kind in WINDOWS:   # ready and hidden, so the first press is instant
        if not find_window(kind):
            open_window(cfg, kind, show=False)

    user32.SetTimer(None, 0, 1000, None)   # check_windows once a second
    msg = wintypes.MSG()
    while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
        if msg.message == WM_HOTKEY and msg.wParam in HOTKEYS:
            on_hotkey(cfg, HOTKEYS[msg.wParam][0])
        elif msg.message == WM_TIMER:
            check_windows()
        user32.DispatchMessageW(ctypes.byref(msg))
    for hid in HOTKEYS:
        user32.UnregisterHotKey(None, hid)


if __name__ == '__main__':
    main()
