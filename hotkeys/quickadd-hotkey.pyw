# Global hotkeys for Pomegranate (Windows), working even when the app is minimised, closed or
# behind other windows:
#   Ctrl+Space  a small "Add a task" box where the mouse is, kept fully on that screen
#               (Ctrl+Space again or Esc hides it)
#   Ctrl+0      a small timer at the top middle of the main screen (only Ctrl+0 hides it). It
#               shows the session running in the app, or lets you start one.
# While a session runs only its digits show, small, drawn by this script (Pill); pointing at them
# brings the whole timer window, which grows a little, smoothly (hover_loop). The Add a task
# window doesn't animate.
# Both stay on top of every window until then: while one is meant to be up it can't be
# minimised or hidden behind other windows (it's put back within a second).
# Neither has a title bar or buttons (Chrome's blank strip where the title bar was sits above
# the top of the screen), both have rounded corners, neither can be resized,
# maximised, moved or closed with the mouse, and neither shows on the taskbar or in Alt+Tab.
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
gdi32 = ctypes.WinDLL('gdi32')
gdi32.CreateRoundRectRgn.restype = wintypes.HANDLE
kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)

# the two windows: title (set by index.html), and the size of the page inside them, in
# 100%-scale pixels (the window adds Chrome's frame: about 7 on each side, 29 on top)
WINDOWS = {
    'add':   {'title': 'Add a task · Pomegranate', 'popup': 'add',   'size': (300, 66), 'corner': 'cursor'},
    'timer': {'title': 'Timer · Pomegranate',      'popup': 'timer', 'size': (222, 76), 'corner': 'top'},
    # while a session runs, just the digits are shown, drawn here (Pill), not by Chrome
}
POPUP_TITLES = tuple(w['title'] for w in WINDOWS.values())
GAP = 16

MOD_CONTROL, MOD_NOREPEAT = 0x0002, 0x4000
VK_SPACE, VK_0, VK_NUMPAD0 = 0x20, 0x30, 0x60
WM_HOTKEY, WM_TIMER = 0x0312, 0x0113
SW_HIDE, SW_SHOWNOACTIVATE, SW_SHOW, SW_SHOWMINNOACTIVE = 0, 4, 5, 7
HOTKEYS = {1: ('add', VK_SPACE), 2: ('timer', VK_0), 3: ('timer', VK_NUMPAD0)}
HWND_TOPMOST = wintypes.HWND(-1)
SWP_NOSIZE, SWP_NOMOVE, SWP_NOACTIVATE, SWP_ASYNCWINDOWPOS = 0x0001, 0x0002, 0x0010, 0x4000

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
    'GetWindowRgnBox': [wintypes.HWND, ctypes.c_void_p],
    'SetWindowRgn': [wintypes.HWND, wintypes.HANDLE, wintypes.BOOL],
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
# pythonw has nowhere to show an error, so they go here (kept short)
LOG = os.path.join(os.environ.get('LOCALAPPDATA', HERE), 'Pomegranate', 'quickadd-hotkey.log')


def log_error(where):
    import traceback
    try:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        if os.path.exists(LOG) and os.path.getsize(LOG) > 200_000:
            os.replace(LOG, LOG + '.old')
        with open(LOG, 'a', encoding='utf-8') as f:
            f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {where}\n{traceback.format_exc()}\n")
    except Exception:
        pass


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
    """Above every other window. Only ever the timer or the task box: checked by title right
    here, so no other window can be put on top by mistake."""
    if kind_of_title(title_of(hwnd)):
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


def page_rect(hwnd):
    """Where Chrome draws the page (below its title bar), in screen pixels, or None while the
    window is hidden or still loading."""
    found = []

    def check(child, _):
        if class_of(child) == 'Chrome_RenderWidgetHostHWND' and user32.IsWindowVisible(child):
            r = RECT()
            user32.GetWindowRect(child, ctypes.byref(r))
            found.append(r)
            return False
        return True

    user32.EnumChildWindows(hwnd, EnumProc(check), 0)
    return found[0] if found else None


def margins(hwnd, scale):
    """Space between the window's edges and its page: left, top (the title bar), right, bottom."""
    pr = page_rect(hwnd)
    if not pr:   # not drawn yet: Chrome's usual frame
        return round(7 * scale), round(29 * scale), round(7 * scale), round(7 * scale)
    wr = RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(wr))
    # the right and bottom edges are as wide as the left one; measuring them would read the
    # page's old size for a moment after a resize and set off another one
    side = pr.left - wr.left
    return side, pr.top - wr.top, side, side


def page_size(kind, scale, hwnd=None):
    """The page's size in screen pixels; with hwnd, as it is right now: shrunk to the timer's
    digits during a session, and grown while the mouse is over it (hover_loop)."""
    width, height = WINDOWS[kind]['size']
    if hwnd:
        f = grow_factor(hwnd)
        width, height = width * f, height * f
        if 'mini' in WINDOWS[kind]:
            m = ease(shrunk.get(hwnd, 0.0))
            mw, mh = WINDOWS[kind]['mini']
            width, height = width + (mw - width) * m, height + (mh - height) * m
    return round(width * scale), round(height * scale)


# ------------------------------------------------------------------ grow on hover
GROW = 0.06        # how much bigger the timer gets while the mouse is over it
GROW_SECS = 0.2    # how long growing (or shrinking back) takes
ANIMATED = ('timer',)
grow = {}          # window -> 0 (its own size) .. 1 (fully grown)
shrunk = {}        # timer window -> 0 (full) .. 1 (digits only)
known = {}         # kind -> its window, kept up to date by check_windows / show_window


def ease(t):
    return t * t * (3 - 2 * t)   # starts and ends gently


def grow_factor(hwnd):
    return 1 + GROW * ease(grow.get(hwnd, 0.0))


def wants_mini(hwnd, kind):
    return 'mini' in WINDOWS[kind] and title_of(hwnd).endswith('(mini)')


def grow_shift(hwnd, kind, scale):
    """A window centred along the top grows (or shrinks) on both sides, so it moves by half."""
    if WINDOWS[kind]['corner'] != 'top':
        return 0
    return (page_size(kind, scale, hwnd)[0] - page_size(kind, scale)[0]) // 2


def resize_grown(hwnd, kind):
    goal = anchors.get(hwnd)
    if not goal or not page_rect(hwnd):
        return
    scale = window_scale(hwnd)
    ml, mt, mr, mb = margins(hwnd, 1)
    w, h = page_size(kind, scale, hwnd)
    user32.SetWindowPos(hwnd, None, goal[0] - grow_shift(hwnd, kind, scale), goal[1], w + ml + mr, h + mt + mb,
                        SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS)
    cut(hwnd, ml, mt, w, h)


def hover_loop():
    """About 100 times a second: grow the timer while the mouse is over it, and shrink it to
    its digits during a session when it isn't. The page lays itself out for the window's size
    as it changes (main.js), so all of it grows."""
    last = time.monotonic()
    pt = wintypes.POINT()
    wr = RECT()
    while True:
        time.sleep(0.01)
        now = time.monotonic()
        dt, last = now - last, now
        if now < launch['until']:
            continue
        user32.GetCursorPos(ctypes.byref(pt))
        for kind, hwnd in list(known.items()):
            if kind not in ANIMATED or not hwnd:
                continue
            if not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
                grow[hwnd] = 0.0   # shown again at its resting size
                shrunk[hwnd] = 1.0 if wants_mini(hwnd, kind) else 0.0
                continue
            if now < moving.get(hwnd, 0):
                continue
            user32.GetWindowRect(hwnd, ctypes.byref(wr))
            over = wr.left <= pt.x < wr.right and wr.top <= pt.y < wr.bottom
            step = dt / GROW_SECS
            changed = False
            for store, target in ((grow, 1.0 if over else 0.0),
                                  (shrunk, 1.0 if wants_mini(hwnd, kind) and not over else 0.0)):
                v = store.get(hwnd, 0.0)
                if v != target:
                    store[hwnd] = min(target, v + step) if target > v else max(target, v - step)
                    changed = True
            if not changed:
                continue
            try:
                resize_grown(hwnd, kind)
            except Exception:
                pass


def window_scale(hwnd):
    try:
        return (user32.GetDpiForWindow(hwnd) or 96) / 96
    except Exception:
        return monitor_scale(user32.MonitorFromWindow(hwnd, 2))


def place(hwnd, monitor, kind):
    """The timer at the top middle of that screen; the task box centred on the mouse, moved
    in from the edges so all of it is on the screen."""
    info = MONITORINFO()
    info.cbSize = ctypes.sizeof(MONITORINFO)
    user32.GetMonitorInfoW(monitor, ctypes.byref(info))
    work = info.rcWork
    scale = monitor_scale(monitor)
    pw, ph = page_size(kind, scale)
    ml, mt, mr, mb = margins(hwnd, scale)
    w, h = pw + ml + mr, ph + mt + mb
    if WINDOWS[kind]['corner'] == 'cursor':
        # Chrome's strip where the title bar was shows here (the page pads to match it)
        pt = wintypes.POINT()
        user32.GetCursorPos(ctypes.byref(pt))
        x = max(work.left, min(pt.x - w // 2, work.right - w))
        y = max(work.top, min(pt.y - h // 2, work.bottom - h))
        anchors[hwnd] = (x, y)
        user32.SetWindowPos(hwnd, None, x, y, w, h, 0x0014)   # SWP_NOZORDER | SWP_NOACTIVATE
        return
    if WINDOWS[kind]['corner'] == 'topleft':
        x = work.left + round(GAP * scale)
    else:
        x = work.left + (work.right - work.left - w) // 2
    # Chrome still draws a strip where its title bar was, and it can't be cut off: Chrome
    # draws through DirectComposition, which ignores the window's cut (cut()). So the window
    # hangs from the top of the screen with that strip above the edge, leaving a sliver as
    # thin as the side edges: an even frame all round, with no bar.
    y = work.top - mt + ml
    # ...unless another screen is right above (a monitor above the laptop): the strip, and the
    # window growing on hover, would show on that screen. Then it stays all on this one.
    if screen_above(info.rcMonitor, x, x + w, mt - ml + round(GROW * h)):
        y = work.top
    anchors[hwnd] = (x, y)   # where it goes at its full size
    pw, ph = page_size(kind, scale, hwnd)   # the timer may be shrunk to its digits
    x -= grow_shift(hwnd, kind, scale)
    w, h = pw + ml + mr, ph + mt + mb
    user32.SetWindowPos(hwnd, None, x, y, w, h, 0x0014)   # SWP_NOZORDER | SWP_NOACTIVATE
    # Going to a screen with different scaling makes Chrome resize the window, which can shift
    # it; fit() puts it back where it belongs (anchors).


anchors = {}   # window -> where its top-left corner belongs, in screen pixels
user32.MonitorFromRect.argtypes = [ctypes.c_void_p, wintypes.DWORD]
user32.MonitorFromRect.restype = H


def screen_above(mon, left, right, height):
    """Is there another screen in the band this tall just above this screen, from left to right?"""
    band = RECT(left, mon.top - max(1, height), right, mon.top)
    return bool(user32.MonitorFromRect(ctypes.byref(band), 0))   # MONITOR_DEFAULTTONULL


# ------------------------------------------------------------------ no title bar, fixed size
GWL_STYLE, GWL_EXSTYLE, WS_CAPTION, WS_EX_LAYERED, LWA_ALPHA = -16, -20, 0x00C00000, 0x00080000, 0x2
WS_THICKFRAME, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_SYSMENU = 0x00040000, 0x00010000, 0x00020000, 0x00080000
SWP_NOZORDER, SWP_FRAMECHANGED, SW_RESTORE = 0x0004, 0x0020, 9
FRAME_STYLES = WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MAXIMIZEBOX | WS_MINIMIZEBOX
dwmapi = ctypes.WinDLL('dwmapi')


def lock_size(hwnd):
    """No title bar, close / minimise / maximise buttons or resize border, so nothing to drag,
    resize or close with. It takes three things to make the title bar disappear (each one
    alone left part of it, like the red close button):
      - these window styles off,
      - Windows told not to draw the window's frame (it drew the buttons regardless),
      - the window cut down to its page (cut()), which hides Chrome's own title and icon.
    What's left above the page is a blank strip in the page's colour (see shortcuts.js).
    Windows 11 is asked for rounded corners."""
    style = user32.GetWindowLongW(hwnd, GWL_STYLE)
    if style & FRAME_STYLES:
        user32.SetWindowLongW(hwnd, GWL_STYLE, style & ~FRAME_STYLES)
        user32.SetWindowPos(hwnd, None, 0, 0, 0, 0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED)
    if hwnd not in framed:
        framed.add(hwnd)
        try:
            off = ctypes.c_int(1)    # DWMNCRP_DISABLED
            dwmapi.DwmSetWindowAttribute(hwnd, 2, ctypes.byref(off), 4)     # DWMWA_NCRENDERING_POLICY
            round_ = ctypes.c_int(2)   # DWMWCP_ROUND
            dwmapi.DwmSetWindowAttribute(hwnd, 33, ctypes.byref(round_), 4)  # DWMWA_WINDOW_CORNER_PREFERENCE
        except Exception:
            pass   # Windows 10: square corners


framed = set()
regions = {}   # window -> the page area its cut was made for


def cut(hwnd, left, top, w, h):
    """Cut the window down to its page (left, top: where the page starts in the window)."""
    shape = (left, top, w, h)
    box = RECT()
    if regions.get(hwnd) != shape or not user32.GetWindowRgnBox(hwnd, ctypes.byref(box)):
        r = round(16 * window_scale(hwnd))
        user32.SetWindowRgn(hwnd, gdi32.CreateRoundRectRgn(left, top, left + w + 1, top + h + 1, r, r), True)
        regions[hwnd] = shape


WS_EX_TOOLWINDOW, WS_EX_APPWINDOW = 0x00000080, 0x00040000
moving = {}   # window -> until when it's being moved (Win+Shift+arrow) or just was: leave its size alone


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



def fit(hwnd, kind):
    """Keep the window its own size (so its page is the size in WINDOWS) and where it belongs.
    The size is for the window's own scale (Chrome's): it changes on a screen with different
    scaling."""
    if not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
        return False
    if time.monotonic() < moving.get(hwnd, 0):
        return False
    if user32.IsZoomed(hwnd):
        user32.ShowWindow(hwnd, SW_RESTORE)
    lock_size(hwnd)
    if not page_rect(hwnd):
        return False
    ml, mt, mr, mb = margins(hwnd, 1)
    scale = window_scale(hwnd)
    w, h = page_size(kind, scale, hwnd)   # grown while the mouse is over it (hover_loop)
    shift = grow_shift(hwnd, kind, scale)
    wr = RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(wr))
    want_w, want_h = w + ml + mr, h + mt + mb
    if abs(wr.right - wr.left - want_w) > 2 or abs(wr.bottom - wr.top - want_h) > 2:   # rounding is fine
        user32.SetWindowPos(hwnd, None, wr.left, wr.top, want_w, want_h, SWP_NOZORDER | SWP_NOACTIVATE)
    goal = anchors.get(hwnd)
    if not goal:
        anchors[hwnd] = (wr.left + shift, wr.top)
    elif abs(wr.left - (goal[0] - shift)) > 1 or abs(wr.top - goal[1]) > 1:
        user32.SetWindowPos(hwnd, None, goal[0] - shift, goal[1], 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)
    cut(hwnd, ml, mt, w, h)
    return True


def show_fitted(hwnd, kind, show):
    """Show it with no title bar, then size it exactly once Chrome has drawn its page. Before
    Chrome reports where the page is, it's cut with a guess that errs on cutting a little more
    off the top, so the title never shows."""
    lock_size(hwnd)
    if hwnd not in regions:
        scale = max(window_scale(hwnd), monitor_scale(user32.MonitorFromWindow(hwnd, 2)))
        ml, mt, _, _ = margins(hwnd, scale)
        w, h = page_size(kind, window_scale(hwnd))
        cut(hwnd, ml, mt + round(3 * scale), w, h)
        regions.pop(hwnd, None)   # fit() makes the exact one
    show()

    def wait():
        for _ in range(40):   # up to 1 s
            if fit(hwnd, kind):
                break
            time.sleep(0.025)
        threading.Timer(0.4, fit, args=(hwnd, kind)).start()   # once more, after it settles
    threading.Thread(target=wait, daemon=True).start()


def main_monitor():
    return user32.MonitorFromPoint(wintypes.POINT(0, 0), 1)   # MONITOR_DEFAULTTOPRIMARY


def mouse_monitor():
    pt = wintypes.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    return user32.MonitorFromPoint(pt, 2)   # MONITOR_DEFAULTTONEAREST


# ------------------------------------------------------------------ window events
# - While a new window is starting: Chrome shows it at its usual size before we can move it,
#   so each new Chrome window is made see-through the moment it appears, until it's ours and
#   in place (or hidden).
# - The page asks to be hidden by adding " (hide)" to its title (after adding a task, or Esc).
# - The timer asks for the app to be opened by adding " (open)" (Start with no app window open),
#   (Older pages may still send " (drag)": ignored, the timer stays put.)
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
        anchors.pop(hwnd, None)   # where it was dropped is its place now (fit learns it)
        if kind_of_title(title_of(hwnd)) == 'add':   # the task box isn't meant to move: put it back
            place(hwnd, user32.MonitorFromWindow(hwnd, 2), 'add')
        return
    if event == EVENT_OBJECT_LOCATIONCHANGE:   # moved or resized: keep its size
        kind = kind_of_title(title_of(hwnd))
        if kind and time.monotonic() > launch['until']:
            fit(hwnd, kind)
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
    known[kind] = hwnd
    grow[hwnd] = 0.0
    shrunk[hwnd] = 1.0 if wants_mini(hwnd, kind) else 0.0
    keep_on_top(hwnd)
    if kind == 'timer':
        show_fitted(hwnd, kind, lambda: user32.ShowWindow(hwnd, SW_SHOWNOACTIVATE))   # keyboard stays where it is
    else:
        show_fitted(hwnd, kind, lambda: bring_forward(hwnd))   # ready to type in


def launch_window(cfg, kind, show):
    """Open a window and wait for it (run on a thread)."""
    with opening:
        if find_window(kind):
            return
        monitor = mouse_monitor() if kind == 'add' else main_monitor()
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


# ------------------------------------------------------------------ the small timer (drawn here)
# During a session the Chrome timer window is hidden and this draws just its digits: a lot
# smaller than Chrome lets a window be (about 175 of its pixels wide at the least). Pointing at
# the digits swaps them for the Chrome window, with its phase, bar and buttons; moving off it
# swaps back. The page puts the session in its title, " (mini d FOCUS <phaseEnd> ...)"
# (minitimer.js sessionTag), and this counts down from that itself: a hidden page only runs
# about once a minute, but it still hears of every change (pause, exit) as it's saved.
gdiplus = ctypes.WinDLL('gdiplus')
VP = ctypes.c_void_p
F = ctypes.c_float
for fn, args in {
    'GdiplusStartup': [VP, VP, VP],
    'GdipCreateBitmapFromScan0': [ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, VP, VP],
    'GdipGetImageGraphicsContext': [VP, VP],
    'GdipSetSmoothingMode': [VP, ctypes.c_int],
    'GdipGraphicsClear': [VP, ctypes.c_uint32],
    'GdipCreateSolidFill': [ctypes.c_uint32, VP],
    'GdipDeleteBrush': [VP],
    'GdipCreatePen1': [ctypes.c_uint32, F, ctypes.c_int, VP],
    'GdipDeletePen': [VP],
    'GdipCreatePath': [ctypes.c_int, VP],
    'GdipAddPathArc': [VP, F, F, F, F, F, F],
    'GdipClosePathFigure': [VP],
    'GdipFillPath': [VP, VP, VP],
    'GdipDrawPath': [VP, VP, VP],
    'GdipDeletePath': [VP],
    'GdipFillPolygon': [VP, VP, VP, ctypes.c_int, ctypes.c_int],
    'GdipDeleteGraphics': [VP],
    'GdipDisposeImage': [VP],
}.items():
    getattr(gdiplus, fn).argtypes = args
gdi32.CreateCompatibleDC.argtypes = [H]
gdi32.CreateCompatibleDC.restype = H
gdi32.CreateDIBSection.argtypes = [H, VP, wintypes.UINT, VP, H, wintypes.DWORD]
gdi32.CreateDIBSection.restype = H
gdi32.SelectObject.argtypes = [H, H]
gdi32.SelectObject.restype = H
gdi32.DeleteObject.argtypes = [H]
gdi32.DeleteDC.argtypes = [H]
user32.GetDC.argtypes = [wintypes.HWND]
user32.GetDC.restype = H
user32.ReleaseDC.argtypes = [wintypes.HWND, H]
user32.UpdateLayeredWindow.argtypes = [wintypes.HWND, H, VP, VP, H, VP, wintypes.DWORD, VP, wintypes.DWORD]
user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.DefWindowProcW.restype = ctypes.c_ssize_t
user32.CreateWindowExW.argtypes = [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD, ctypes.c_int,
                                   ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.HWND, H, H, VP]
user32.CreateWindowExW.restype = wintypes.HWND
kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
kernel32.GetModuleHandleW.restype = H

WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)


class WNDCLASSW(ctypes.Structure):
    _fields_ = [('style', wintypes.UINT), ('lpfnWndProc', WNDPROC), ('cbClsExtra', ctypes.c_int),
                ('cbWndExtra', ctypes.c_int), ('hInstance', H), ('hIcon', H), ('hCursor', H),
                ('hbrBackground', H), ('lpszMenuName', wintypes.LPCWSTR), ('lpszClassName', wintypes.LPCWSTR)]


class GdiplusStartupInput(ctypes.Structure):
    _fields_ = [('GdiplusVersion', ctypes.c_uint32), ('DebugEventCallback', VP),
                ('SuppressBackgroundThread', wintypes.BOOL), ('SuppressExternalCodecs', wintypes.BOOL)]


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [('biSize', wintypes.DWORD), ('biWidth', wintypes.LONG), ('biHeight', wintypes.LONG),
                ('biPlanes', wintypes.WORD), ('biBitCount', wintypes.WORD), ('biCompression', wintypes.DWORD),
                ('biSizeImage', wintypes.DWORD), ('biXPelsPerMeter', wintypes.LONG), ('biYPelsPerMeter', wintypes.LONG),
                ('biClrUsed', wintypes.DWORD), ('biClrImportant', wintypes.DWORD)]


class BLENDFUNCTION(ctypes.Structure):
    _fields_ = [('BlendOp', ctypes.c_ubyte), ('BlendFlags', ctypes.c_ubyte),
                ('SourceConstantAlpha', ctypes.c_ubyte), ('AlphaFormat', ctypes.c_ubyte)]


class SIZE(ctypes.Structure):
    _fields_ = [('cx', wintypes.LONG), ('cy', wintypes.LONG)]


class POINTF(ctypes.Structure):
    _fields_ = [('X', F), ('Y', F)]


# The page's alarm-clock digits (app.js SEG, segClockSvg), in its units: a digit is 30 x 54
SEG_W, SEG_H, SEG_T, SEG_GAP, SEG_COLON = 30, 54, 5.5, 7, 12
DIGITS = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg']


def _segments():
    h, g, W, Hh = SEG_T / 2, 1.2, SEG_W, SEG_H

    def hor(cy, x1, x2):
        return [(x1, cy), (x1 + h, cy - h), (x2 - h, cy - h), (x2, cy), (x2 - h, cy + h), (x1 + h, cy + h)]

    def ver(cx, y1, y2):
        return [(cx, y1), (cx + h, y1 + h), (cx + h, y2 - h), (cx, y2), (cx - h, y2 - h), (cx - h, y1 + h)]
    return {'a': hor(h, h + g, W - h - g), 'g': hor(Hh / 2, h + g, W - h - g), 'd': hor(Hh - h, h + g, W - h - g),
            'f': ver(h, h + g, Hh / 2 - g), 'b': ver(W - h, h + g, Hh / 2 - g),
            'e': ver(h, Hh / 2 + g, Hh - h - g), 'c': ver(W - h, Hh / 2 + g, Hh - h - g)}


SEGMENTS = _segments()
SLANT = 0.10510423526567646   # tan(6°): the page's skewX(-6)

# in 100%-scale pixels. It hangs from the top of the screen like the full timer: square top
# corners against the edge, rounded bottom ones.
PILL_H, PILL_DIGIT_H, PILL_PAD, PILL_RADIUS = 52, 29, 19, 14
PILL_SECS = 0.22         # how long it takes to grow into the full timer (or shrink back)
PILL_GROW_DIGITS = 0.3   # the digits get this much bigger on the way
COLOURS = {   # style.css: --bg, --border, --text
    True: (0x1e211f, 0x333734, 0xe8e6e1),
    False: (0xfafaf7, 0xe3e0d8, 0x1b1b19),
}


def argb(rgb, alpha):
    return (round(alpha * 255) << 24) | rgb


def session_of(title):
    """The session the timer page put in its title, or None."""
    head = WINDOWS['timer']['title'] + ' (mini '
    if not title.startswith(head) or not title.endswith(')'):
        return None
    parts = title[len(head):-1].split()
    if len(parts) != 10:
        return None
    try:
        nums = [int(x) for x in parts[2:]]
    except ValueError:
        return None
    s = dict(zip(('phaseEnd', 'pausedLeft', 'screenEnd', 'focus', 'brk', 'cycle', 'cycles', 'auto'), nums))
    s.update(st=parts[1], dark=parts[0] == 'd', auto=bool(s['auto']))
    return s


def project(s, now):
    """Where the session is now (minitimer.js project()); None once it has finished."""
    s = dict(s)
    for _ in range(50):
        st = s['st']
        if st == 'GETREADY' and now >= s['phaseEnd']:
            s['st'] = 'FOCUS'; s['phaseEnd'] += s['focus'] * 60000
        elif st == 'FOCUS' and now >= s['phaseEnd']:
            if not s['auto'] and s['cycle'] >= s['cycles']:
                return None
            s['st'] = 'REST'; s['phaseEnd'] += 2000 + s['brk'] * 60000
        elif st == 'FOCUS_DONE' and now >= s['screenEnd']:
            s['st'] = 'REST'; s['phaseEnd'] = s['screenEnd'] + s['brk'] * 60000
        elif st == 'REST' and now >= s['phaseEnd']:
            if s['auto']:
                s['st'] = 'CONTINUE'; return s
            s['st'] = 'GETREADY'; s['cycle'] += 1; s['phaseEnd'] += 1500 + 6000
        elif st == 'CHECKPOINT' and now >= s['screenEnd']:
            if s['auto']:
                s['st'] = 'CONTINUE'; return s
            s['st'] = 'GETREADY'; s['cycle'] += 1; s['phaseEnd'] = s['screenEnd'] + 6000
        else:
            return s
    return s


def clock_of(s, now):
    """What the digits show ("24:58", or "5" while getting ready), or None when it's not one."""
    p = project(s, now)
    if not p or p['st'] == 'CONTINUE':
        return None
    st = p['st']
    if st == 'PAUSED':
        secs = -(-p['pausedLeft'] // 1000)
    elif st == 'GETREADY':
        secs = max(0, (p['phaseEnd'] - now) // 1000)
    elif st in ('FOCUS', 'REST'):
        secs = max(0, -((now - p['phaseEnd']) // 1000))
    else:
        secs = 0
    return str(secs) if st == 'GETREADY' else f'{secs // 60:02d}:{secs % 60:02d}'


class Pill:
    """The digits window: never takes the keyboard, not on the taskbar, above everything."""
    def __init__(self):
        self.hwnd = None
        self.active = False   # standing in for the Chrome timer (hidden meanwhile)
        self.drawn = None     # what's on it now: (text, dark, paused, scale, t)
        self.rect = (0, 0, 0, 0)
        # growing into the full timer (pointed at) or shrinking back from it: 0 its own size,
        # 1 the full timer's (big). The full timer takes over at 1, and hands back at 1.
        self.t = 0.0
        self.big = None
        self.last = time.monotonic()
        self.hide_at = 0.0    # hide it then: the full timer just took over and has had time to draw
        self.ontop = 0.0      # when it was last put back on top

    def create(self):
        token = ctypes.c_size_t()
        start = GdiplusStartupInput(1, None, False, False)
        gdiplus.GdiplusStartup(ctypes.byref(token), ctypes.byref(start), None)
        self.proc = WNDPROC(self.wndproc)   # kept so it isn't garbage collected
        inst = kernel32.GetModuleHandleW(None)
        wc = WNDCLASSW(lpfnWndProc=self.proc, hInstance=inst, lpszClassName='PomegranateSmallTimer')
        user32.RegisterClassW(ctypes.byref(wc))
        ex = 0x00000008 | WS_EX_TOOLWINDOW | WS_EX_LAYERED | 0x08000000   # TOPMOST, NOACTIVATE
        self.hwnd = user32.CreateWindowExW(ex, 'PomegranateSmallTimer', 'Pomegranate timer', 0x80000000,   # WS_POPUP
                                           0, 0, 1, 1, None, None, inst, None)

    @staticmethod
    def wndproc(hwnd, msg, wp, lp):
        if msg == 0x0021:   # WM_MOUSEACTIVATE: a click doesn't take the keyboard
            return 3        # MA_NOACTIVATE
        return user32.DefWindowProcW(hwnd, msg, wp, lp)

    def over(self, pt):
        l, t, r, b = self.rect
        return user32.IsWindowVisible(self.hwnd) and l <= pt.x < r and t <= pt.y < b

    def hide(self):
        if self.hwnd and user32.IsWindowVisible(self.hwnd):
            user32.ShowWindow(self.hwnd, SW_HIDE)

    def show(self, text, dark, paused):
        monitor = main_monitor()
        scale = monitor_scale(monitor)
        if self.drawn != (text, dark, paused, scale, self.t):
            self.draw(text, dark, paused, scale, monitor)
        if not user32.IsWindowVisible(self.hwnd):
            user32.ShowWindow(self.hwnd, SW_SHOWNOACTIVATE)
            user32.SetWindowPos(self.hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)

    def draw(self, text, dark, paused, scale, monitor):
        e = ease(self.t) if self.big else 0.0
        k = PILL_DIGIT_H * scale / SEG_H * (1 + PILL_GROW_DIGITS * e)
        units = sum(SEG_COLON if ch == ':' else SEG_W + SEG_GAP for ch in text) - SEG_GAP
        digits_w = (units + SEG_H * SLANT) * k
        w = round(digits_w + 2 * PILL_PAD * scale)
        h = round(PILL_H * scale)
        info = MONITORINFO()
        info.cbSize = ctypes.sizeof(MONITORINFO)
        user32.GetMonitorInfoW(monitor, ctypes.byref(info))
        work = info.rcWork
        x = work.left + (work.right - work.left - w) // 2
        y = work.top
        if e:   # part way to the full timer's box
            bl, bt, br, bb = self.big
            x, y = round(x + (bl - x) * e), round(y + (bt - y) * e)
            w, h = round(w + (br - bl - w) * e), round(h + (bb - bt - h) * e)
        self.rect = (x, y, x + w, y + h)

        bmi = BITMAPINFOHEADER(biSize=ctypes.sizeof(BITMAPINFOHEADER), biWidth=w, biHeight=-h, biPlanes=1, biBitCount=32)
        bits = VP()
        screen = user32.GetDC(None)
        mem = gdi32.CreateCompatibleDC(screen)
        dib = gdi32.CreateDIBSection(mem, ctypes.byref(bmi), 0, ctypes.byref(bits), None, 0)
        old = gdi32.SelectObject(mem, dib)
        bmp, g = VP(), VP()
        gdiplus.GdipCreateBitmapFromScan0(w, h, w * 4, 0xE200B, bits, ctypes.byref(bmp))   # 32bpp PARGB
        gdiplus.GdipGetImageGraphicsContext(bmp, ctypes.byref(g))
        gdiplus.GdipSetSmoothingMode(g, 4)   # anti-aliased
        gdiplus.GdipGraphicsClear(g, 0)

        bg, border, ink = COLOURS[dark]
        r = PILL_RADIUS * scale * 2
        path = VP()
        gdiplus.GdipCreatePath(0, ctypes.byref(path))
        x0, y0, x1, y1 = 0.5, -r, w - 1.5, h - 1.5   # top corners (and top edge) above the window: cut off
        gdiplus.GdipAddPathArc(path, x0, y0, r, r, 180, 90)
        gdiplus.GdipAddPathArc(path, x1 - r, y0, r, r, 270, 90)
        gdiplus.GdipAddPathArc(path, x1 - r, y1 - r, r, r, 0, 90)
        gdiplus.GdipAddPathArc(path, x0, y1 - r, r, r, 90, 90)
        gdiplus.GdipClosePathFigure(path)
        brush, pen = VP(), VP()
        gdiplus.GdipCreateSolidFill(argb(bg, 1), ctypes.byref(brush))
        gdiplus.GdipFillPath(g, brush, path)
        gdiplus.GdipDeleteBrush(brush)
        gdiplus.GdipCreatePen1(argb(border, 1), max(1.0, scale), 0, ctypes.byref(pen))
        gdiplus.GdipDrawPath(g, pen, path)
        gdiplus.GdipDeletePen(pen)
        gdiplus.GdipDeletePath(path)

        on_brush, off_brush = VP(), VP()
        strength = 0.55 if paused else 1.0
        gdiplus.GdipCreateSolidFill(argb(ink, strength), ctypes.byref(on_brush))
        gdiplus.GdipCreateSolidFill(argb(ink, 0.07 * strength), ctypes.byref(off_brush))
        ox, oy = (w - digits_w) / 2, (h - SEG_H * k) / 2

        def fill(points, dx, brush_):
            arr = (POINTF * len(points))(*[POINTF(ox + (dx + px + SEG_H * SLANT - SLANT * py) * k, oy + py * k)
                                           for px, py in points])
            gdiplus.GdipFillPolygon(g, brush_, arr, len(points), 0)

        pos = 0
        for ch in text:
            if ch == ':':
                cx, t2 = pos + SEG_COLON / 2 - SEG_GAP / 2, SEG_T / 2
                for cy in (SEG_H * .3, SEG_H * .7):
                    fill([(cx - t2, cy - t2), (cx + t2, cy - t2), (cx + t2, cy + t2), (cx - t2, cy + t2)], 0, on_brush)
                pos += SEG_COLON
                continue
            lit = DIGITS[int(ch)] if ch.isdigit() else ''
            for name, pts in SEGMENTS.items():
                fill(pts, pos, on_brush if name in lit else off_brush)
            pos += SEG_W + SEG_GAP
        gdiplus.GdipDeleteBrush(on_brush)
        gdiplus.GdipDeleteBrush(off_brush)
        gdiplus.GdipDeleteGraphics(g)
        gdiplus.GdipDisposeImage(bmp)

        blend = BLENDFUNCTION(0, 0, 255, 1)   # AC_SRC_OVER, per-pixel alpha
        where, size, origin = wintypes.POINT(x, y), SIZE(w, h), wintypes.POINT(0, 0)
        user32.UpdateLayeredWindow(self.hwnd, screen, ctypes.byref(where), ctypes.byref(size), mem,
                                   ctypes.byref(origin), 0, ctypes.byref(blend), 2)   # ULW_ALPHA
        gdi32.SelectObject(mem, old)
        gdi32.DeleteObject(dib)
        gdi32.DeleteDC(mem)
        user32.ReleaseDC(None, screen)
        self.drawn = (text, dark, paused, scale, self.t)


pill = Pill()


def pill_tick():
    """About 60 times a second: the digits while a session runs, the Chrome timer while the
    mouse is on it (or between sessions). Pointing at the digits grows them smoothly into the
    full timer's box before it takes over; leaving the full timer shrinks them back from it."""
    now = time.monotonic()
    dt, pill.last = min(0.1, now - pill.last), now
    hwnd = known.get('timer')
    s = session_of(title_of(hwnd)) if hwnd and up['timer'] else None
    text = clock_of(s, int(time.time() * 1000)) if s else None
    if not text:   # no session (or "Keep going?", which needs its buttons): the Chrome timer
        pill.hide()
        pill.t, pill.hide_at = 0.0, 0.0
        if pill.active:
            pill.active = False
            if up['timer'] and hwnd and not user32.IsWindowVisible(hwnd):
                ask_main(WM_SHOW_FULL)
        return
    paused = project(s, int(time.time() * 1000))['st'] == 'PAUSED'
    pt = wintypes.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    if not pill.active:
        if pill.hide_at and now >= pill.hide_at:
            pill.hide()
            pill.hide_at = 0.0
        if not user32.IsWindowVisible(hwnd):
            return
        wr = RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(wr))
        if wr.left <= pt.x < wr.right and wr.top <= pt.y < wr.bottom:
            return   # the mouse is on the full timer: leave it up
        # off it: the digits, first at the full timer's size, then shrinking back
        pill.big = (wr.left, max(wr.top, pill_work_top()), wr.right, wr.bottom)
        pill.t, pill.active, pill.hide_at = 1.0, True, 0.0
        pill.show(text, s['dark'], paused)   # up first, so nothing shows through in between
        ask_main(WM_HIDE_FULL)
        return
    goal = 1.0 if pill.over(pt) else 0.0
    if goal and pill.t == 0.0:   # just pointed at: where the full timer will be (it's kept there, hidden)
        wr = RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(wr))
        pill.big = (wr.left, max(wr.top, pill_work_top()), wr.right, wr.bottom)
    step = dt / PILL_SECS
    pill.t = min(goal, pill.t + step) if goal > pill.t else max(goal, pill.t - step)
    pill.show(text, s['dark'], paused)
    if goal and pill.t >= 1.0:   # grown to its box: the full timer takes over, on top
        pill.active = False
        ask_main(WM_SHOW_FULL)
        pill.hide_at = now + 0.3
    if now - pill.ontop > 1 and user32.IsWindowVisible(pill.hwnd):   # above windows opened since
        pill.ontop = now
        user32.SetWindowPos(pill.hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)


# The digits window runs on a thread of its own, so it always answers Windows. Moving and showing
# Chrome's windows waits on Chrome, which can stall for seconds (waking from sleep, say): on the
# same thread the digits looked frozen and Windows closed the whole helper. So this thread only
# asks the main thread (which has no windows of its own) to show or hide the full timer.
WM_SHOW_FULL, WM_HIDE_FULL = 0x8001, 0x8002   # WM_APP + 1, + 2
main_thread = {'id': 0}


def ask_main(message):
    user32.PostThreadMessageW(main_thread['id'], message, 0, 0)


def on_ask(message):
    """On the main thread: the full timer back (pointed at, or the session ended) or hidden."""
    hwnd = known.get('timer')
    if not hwnd:
        return
    if message == WM_SHOW_FULL:
        place(hwnd, main_monitor(), 'timer')
        show_window(hwnd, 'timer')
    else:
        user32.ShowWindow(hwnd, SW_HIDE)
        grow[hwnd] = 0.0
        place(hwnd, main_monitor(), 'timer')   # back to its resting size, ready to come back


def pill_thread():
    pill.create()
    user32.SetTimer(None, 0, 15, None)   # pill_tick
    msg = wintypes.MSG()
    while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
        if msg.message == WM_TIMER and not msg.hWnd:
            try:
                pill_tick()
            except Exception:
                log_error('small timer')
        user32.DispatchMessageW(ctypes.byref(msg))


def pill_work_top():
    info = MONITORINFO()
    info.cbSize = ctypes.sizeof(MONITORINFO)
    user32.GetMonitorInfoW(main_monitor(), ctypes.byref(info))
    return info.rcWork.top


# ------------------------------------------------------------------ the hotkeys
def on_hotkey(cfg, kind):
    hwnd = find_window(kind)
    if not hwnd:
        open_window(cfg, kind, show=True)
    elif (user32.IsWindowVisible(hwnd) and not user32.IsIconic(hwnd)) or (kind == 'timer' and pill.active):
        up[kind] = False
        user32.ShowWindow(hwnd, SW_HIDE)   # pressed again: hide it
        if kind == 'timer':
            pill.active = False   # its thread hides the digits (up is off)
    elif kind == 'timer' and session_of(title_of(hwnd)):
        up[kind] = True   # a session is running: straight to its digits (pill_tick)
        known[kind] = hwnd
        pill.t, pill.hide_at = 0.0, 0.0
        pill.active = True
    else:
        # the task box on the screen the mouse is on; the timer on the main screen
        place(hwnd, mouse_monitor() if kind == 'add' else main_monitor(), kind)
        show_window(hwnd, kind)


def check_windows():
    """Every second: keep both windows at their size, and while one is meant to be up, undo
    minimising, Show desktop (Win+D) or anything else that hid it, and keep it on top."""
    for kind in WINDOWS:
        hwnd = find_window(kind)
        known[kind] = hwnd
        if not hwnd:   # closed with its X: it reopens on the next press
            up[kind] = False
            continue
        lock_size(hwnd)
        hide_from_taskbar(hwnd)
        fit(hwnd, kind)
        if kind == 'timer' and pill.active:   # hidden on purpose: its digits are up instead
            continue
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
    threading.Thread(target=hover_loop, daemon=True).start()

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
        hwnd = find_window(kind)
        if not hwnd:
            open_window(cfg, kind, show=False)
        elif user32.IsWindowVisible(hwnd):   # still up from before a restart: put it in its place
            known[kind] = hwnd
            up[kind] = True
            place(hwnd, mouse_monitor() if kind == 'add' else main_monitor(), kind)
        elif kind == 'timer' and session_of(title_of(hwnd)):   # its digits were up (Pill): again
            known[kind] = hwnd
            up[kind] = True
            pill.active = True

    main_thread['id'] = kernel32.GetCurrentThreadId()
    threading.Thread(target=pill_thread, daemon=True).start()
    user32.SetTimer(None, 0, 1000, None)   # check_windows
    msg = wintypes.MSG()
    while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
        try:
            if msg.message == WM_HOTKEY and msg.wParam in HOTKEYS:
                on_hotkey(cfg, HOTKEYS[msg.wParam][0])
            elif msg.message in (WM_SHOW_FULL, WM_HIDE_FULL):
                on_ask(msg.message)
            elif msg.message == WM_TIMER and not msg.hWnd:
                check_windows()
        except Exception:
            log_error('main')   # a window closing midway, say: carry on
        user32.DispatchMessageW(ctypes.byref(msg))
    for hid in HOTKEYS:
        user32.UnregisterHotKey(None, hid)


if __name__ == '__main__':
    main()
