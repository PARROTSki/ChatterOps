/*
  The scripts the foreground helpers run (src/main/monitor/foreground.ts), kept here as text and written to the app
  data folder's helpers/ at each start. Plain ASCII on purpose: Windows PowerShell 5.1 reads a script without a BOM in
  the system's code page.
*/

/**
 * Windows: one long-running hidden PowerShell (Windows PowerShell 5.1 syntax; the C# inside is C# 5, what its
 * Add-Type compiles). It reads a line (a request number) and writes one JSON line back:
 * {"id":<n>,"fg":{"app","exe","title","id","x","y","w","h"} or null}. {"ready":true} once started, {"fatal":"..."}
 * when it can't run. Bounds are physical pixels (the process is made DPI-aware). Every character past ASCII is written
 * as \uXXXX, so the output's encoding never matters.
 */
export const WINDOWS_SCRIPT = String.raw`# ChatterOps: tells the program which window is in front (Windows). Started hidden and kept running: for each line it
# reads it writes one JSON line back. ChatterOps writes this file at each start, so changes here don't last.
$ErrorActionPreference = 'Stop'
# No progress records: with its output redirected, PowerShell would write them to the error stream.
$ProgressPreference = 'SilentlyContinue'
$utf8 = New-Object -TypeName System.Text.UTF8Encoding -ArgumentList $false
try { [Console]::OutputEncoding = $utf8 } catch { }
try { [Console]::InputEncoding = $utf8 } catch { }
$reader = New-Object -TypeName System.IO.StreamReader -ArgumentList @([Console]::OpenStandardInput(), $utf8)
$writer = New-Object -TypeName System.IO.StreamWriter -ArgumentList @([Console]::OpenStandardOutput(), $utf8)
$writer.AutoFlush = $true
try {
  Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class ChatterOpsForeground
{
    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextLengthW(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextW(IntPtr hWnd, StringBuilder text, int maxCount);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool EnumChildWindows(IntPtr parent, EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hWnd, int attribute, out RECT value, int size);
    [DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(uint access, [MarshalAs(UnmanagedType.Bool)] bool inherit, uint processId);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder name, ref uint size);
    [DllImport("kernel32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool CloseHandle(IntPtr handle);

    private const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
    private const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

    private class AppInfo { public string Name; public string Exe; }

    private static readonly Dictionary<uint, AppInfo> apps = new Dictionary<uint, AppInfo>();
    private static DateTime appsSince = DateTime.UtcNow;
    private static uint hostPid;
    private static uint innerPid;
    private static readonly EnumWindowsProc findInner = FindInner;
    private static bool threadDpi = true;

    // Physical pixels everywhere: per-monitor aware (Windows 10 1703 and later), else system aware.
    public static void Init()
    {
        try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (Exception) { }
        try { SetProcessDPIAware(); } catch (Exception) { }
    }

    // The process may have had its awareness fixed already (its manifest): the thread's own is set as well
    // (Windows 10 1607 and later), so GetWindowRect also answers physical pixels on every monitor.
    private static void ThreadDpi()
    {
        if (!threadDpi) return;
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { threadDpi = false; }
    }

    // One answer: {"id":<the number on the line>,"fg":{...} or null}. Never throws.
    public static string Answer(string line)
    {
        long id = 0;
        int digits = 0;
        if (line != null)
        {
            foreach (char c in line)
            {
                if (c >= '0' && c <= '9' && digits < 15) { id = id * 10 + (c - '0'); digits++; }
            }
        }
        string fg;
        try { fg = Read(); } catch (Exception) { fg = "null"; }
        return "{\"id\":" + id.ToString() + ",\"fg\":" + fg + "}";
    }

    private static string Read()
    {
        ThreadDpi();
        IntPtr hwnd = GetForegroundWindow();
        if (hwnd == IntPtr.Zero) return "null";
        uint pid = 0;
        GetWindowThreadProcessId(hwnd, out pid);
        AppInfo app = AppOf(pid);
        // A Store app's window belongs to ApplicationFrameHost; the app itself owns a child window.
        if (app != null && string.Equals(app.Exe, "ApplicationFrameHost", StringComparison.OrdinalIgnoreCase))
        {
            uint inner = InnerProcess(hwnd, pid);
            if (inner != 0)
            {
                AppInfo innerApp = AppOf(inner);
                if (innerApp != null) app = innerApp;
            }
        }
        StringBuilder sb = new StringBuilder(256);
        sb.Append('{');
        sb.Append("\"app\":"); Str(sb, app == null ? null : app.Name);
        sb.Append(",\"exe\":"); Str(sb, app == null ? null : app.Exe);
        sb.Append(",\"title\":"); Str(sb, TitleOf(hwnd));
        sb.Append(",\"id\":"); Str(sb, hwnd.ToInt64().ToString());
        RECT r = new RECT();
        bool haveRect = false;
        if (!IsIconic(hwnd))
        {
            try { haveRect = DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) == 0; }
            catch (Exception) { haveRect = false; }
            if (!haveRect) haveRect = GetWindowRect(hwnd, out r);
        }
        if (haveRect && r.Right > r.Left && r.Bottom > r.Top)
        {
            sb.Append(",\"x\":").Append(r.Left.ToString());
            sb.Append(",\"y\":").Append(r.Top.ToString());
            sb.Append(",\"w\":").Append((r.Right - r.Left).ToString());
            sb.Append(",\"h\":").Append((r.Bottom - r.Top).ToString());
        }
        sb.Append('}');
        return sb.ToString();
    }

    private static string TitleOf(IntPtr hwnd)
    {
        int length = GetWindowTextLengthW(hwnd);
        if (length <= 0) return "";
        if (length > 2000) length = 2000;
        StringBuilder text = new StringBuilder(length + 1);
        GetWindowTextW(hwnd, text, text.Capacity);
        return text.ToString();
    }

    private static AppInfo AppOf(uint pid)
    {
        if (pid == 0) return null;
        if (apps.Count > 500 || (DateTime.UtcNow - appsSince).TotalMinutes > 10)
        {
            apps.Clear();
            appsSince = DateTime.UtcNow;
        }
        AppInfo info;
        if (apps.TryGetValue(pid, out info)) return info;
        info = new AppInfo();
        string path = ImagePath(pid);
        if (path != null)
        {
            try { info.Exe = Path.GetFileNameWithoutExtension(path); } catch (Exception) { }
            try
            {
                string description = FileVersionInfo.GetVersionInfo(path).FileDescription;
                if (description != null && description.Trim().Length > 1) info.Name = description.Trim();
            }
            catch (Exception) { }
        }
        if (info.Exe == null)
        {
            try { using (Process p = Process.GetProcessById((int)pid)) { info.Exe = p.ProcessName; } } catch (Exception) { }
        }
        if (info.Name == null) info.Name = info.Exe;
        apps[pid] = info;
        return info;
    }

    // The program's file, also for apps running as administrator (MainModule can't read those).
    private static string ImagePath(uint pid)
    {
        IntPtr handle = IntPtr.Zero;
        try
        {
            handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
            if (handle == IntPtr.Zero) return null;
            StringBuilder name = new StringBuilder(1024);
            uint size = (uint)name.Capacity;
            if (QueryFullProcessImageNameW(handle, 0, name, ref size)) return name.ToString();
        }
        catch (Exception) { }
        finally { if (handle != IntPtr.Zero) CloseHandle(handle); }
        try { using (Process p = Process.GetProcessById((int)pid)) { return p.MainModule.FileName; } } catch (Exception) { }
        return null;
    }

    private static bool FindInner(IntPtr child, IntPtr lParam)
    {
        uint pid = 0;
        GetWindowThreadProcessId(child, out pid);
        if (pid != 0 && pid != hostPid) { innerPid = pid; return false; }
        return true;
    }

    private static uint InnerProcess(IntPtr hwnd, uint host)
    {
        hostPid = host;
        innerPid = 0;
        try { EnumChildWindows(hwnd, findInner, IntPtr.Zero); } catch (Exception) { }
        return innerPid;
    }

    // JSON text, every character past ASCII written as \uXXXX (so the output's encoding never matters).
    private static void Str(StringBuilder sb, string s)
    {
        if (s == null) { sb.Append("null"); return; }
        sb.Append('"');
        foreach (char c in s)
        {
            if (c == '"') sb.Append("\\\"");
            else if (c == '\\') sb.Append("\\\\");
            else if (c < 0x20 || c > 0x7e) sb.Append("\\u").Append(((int)c).ToString("x4"));
            else sb.Append(c);
        }
        sb.Append('"');
    }
}
'@
  [ChatterOpsForeground]::Init()
} catch {
  $message = ($_.Exception.Message -replace '[\\"]', ' ') -replace '[^\x20-\x7e]', ' '
  $writer.WriteLine('{"fatal":"' + $message + '"}')
  exit 2
}
$writer.WriteLine('{"ready":true}')
while ($true) {
  $line = $reader.ReadLine()
  if ($null -eq $line) { break }
  $writer.WriteLine([ChatterOpsForeground]::Answer($line))
}
`;

/**
 * macOS: run as `osascript -l JavaScript foreground.js` for each sample. NSWorkspace gives the app in front;
 * CGWindowListCopyWindowInfo gives its front window (the first layer-0 window of that process): its title (only with
 * Screen Recording allowed), its number and its bounds in points. Prints one JSON line; the app is still answered when
 * the window part fails.
 */
export const MAC_SCRIPT = String.raw`// ChatterOps: tells the program which app and window are in front (macOS).
// Run as: osascript -l JavaScript foreground.js. ChatterOps writes this file at each start.
ObjC.import('AppKit');
try {
  ObjC.import('CoreGraphics');
} catch (e) {
  // Answered below without the window part.
}
if (typeof $.CGWindowListCopyWindowInfo !== 'function') {
  // Older systems bridge the window list through Quartz.
  try {
    ObjC.import('Quartz');
  } catch (e) {
    // Answered below without the window part.
  }
}

function text(value) {
  try {
    if (value === undefined || value === null) return null;
    var s = ObjC.unwrap(value);
    return typeof s === 'string' ? s : null;
  } catch (e) {
    return null;
  }
}

function ascii(json) {
  return json.replace(/[^\x00-\x7e]/g, function (c) {
    return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4);
  });
}

function run() {
  var out = { app: null, exe: null, title: null, id: null, x: null, y: null, w: null, h: null };
  var pid = null;
  try {
    var front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
    out.app = text(front.localizedName);
    out.exe = text(front.bundleIdentifier);
    pid = Number(front.processIdentifier);
    if (!isFinite(pid) || pid <= 0) pid = null;
  } catch (e) {
    pid = null;
  }
  if (pid !== null) {
    try {
      // 1 | 16: on-screen windows only, without the desktop's own.
      var list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0)));
      for (var i = 0; list && i < list.length; i++) {
        var w = list[i];
        if (!w || Number(w.kCGWindowOwnerPID) !== pid || Number(w.kCGWindowLayer) !== 0) continue;
        if (typeof w.kCGWindowName === 'string') out.title = w.kCGWindowName;
        if (w.kCGWindowNumber !== undefined) out.id = String(w.kCGWindowNumber);
        var b = w.kCGWindowBounds;
        if (b) {
          out.x = Number(b.X);
          out.y = Number(b.Y);
          out.w = Number(b.Width);
          out.h = Number(b.Height);
        }
        break;
      }
    } catch (e) {
      // The app alone is still worth sending.
    }
  }
  return ascii(JSON.stringify(out));
}
`;
