// פורום אוצריא - אפליקציית שולחן עבודה (WebView2)
// טוענת את ממשק האפליקציה מהדיסק תחת https://otzaria.org/forum/__app/ ואת כל השאר (API, תמונות, גופנים) מהפורום החי,
// כך שההתחברות והעוגיות פועלות על אותו origin. מקמפלים עם C# 5.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace OtzariaForum
{
    static class Program
    {
        [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int processId);

        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            string selftest = null, link = null;
            bool background = false; // --background: הפעלה עם Windows, ישר למגש המערכת בלי לפתוח חלון
            // הפעלה מקישור otzaria-forum:// : לוקחים רק את הקישור ומתעלמים מכל ארגומנט אחר (הקלט מגיע מאתרים)
            if (args.Length > 0 && (args[0] == "--url" || args[0].StartsWith(DeepLink.Scheme, StringComparison.OrdinalIgnoreCase)))
                link = DeepLink.Parse(args[0] == "--url" ? (args.Length > 1 ? args[1] : null) : args[0]);
            else for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--selftest" && i < args.Length - 1) selftest = Path.GetFullPath(args[i + 1]);
                if (args[i] == "--background") background = true;
            }
            // לא מחזיקים את תיקיית ההתקנה כתיקייה נוכחית (גם לא בתהליכים שנפתח): אחרת העדכון לא יכול להחליף אותה
            try { Directory.SetCurrentDirectory(Path.GetTempPath()); } catch (Exception) { }
            string dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Otzaria Forum");
            Log.Init(dataDir);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += delegate (object s, ThreadExceptionEventArgs e) { Log.Error("שגיאה לא מטופלת", e.Exception); };
            AppDomain.CurrentDomain.UnhandledException += delegate (object s, UnhandledExceptionEventArgs e) { Log.Error("קריסה", e.ExceptionObject as Exception); };
            TaskScheduler.UnobservedTaskException += delegate (object s, UnobservedTaskExceptionEventArgs e) { Log.Error("משימת רקע", e.Exception); e.SetObserved(); };

            string suffix = selftest == null ? "v1" : "selftest";
            bool created, evCreated;
            var mutex = new Mutex(true, "OtzariaForumApp_" + suffix, out created);
            // אירוע שמודיע למופע שכבר רץ (אולי מוסתר במגש) להציג את החלון
            var showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, "OtzariaForumApp_show_" + suffix, out evCreated);
            if (!created) // כבר רץ: מציגים את החלון הקיים (ומעבירים אליו את הקישור)
            {
                if (background) return;
                try
                {
                    if (link != null) { Directory.CreateDirectory(dataDir); File.WriteAllText(Path.Combine(dataDir, "link.txt"), DeepLink.Scheme + "/" + link); }
                    AllowSetForegroundWindow(-1);
                    showEvent.Set();
                }
                catch (Exception ex) { Log.Error("העברה למופע הקיים", ex); }
                return;
            }
            var form = new MainForm(selftest, background && selftest == null, showEvent);
            if (link != null) form.Go(link);
            Application.Run(form);
            GC.KeepAlive(mutex);
            GC.KeepAlive(showEvent);
        }
    }

    partial class MainForm : Form
    {
        const string Entry = "https://otzaria.org/forum/__app/index.html";
        const string Prefix = "https://otzaria.org/forum/__app/";
        const string WebView2Download = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";

        WebView2 web;
        CoreWebView2Environment env;
        string baseDir, appDir, userDir, selftest;
        bool selftestStarted;
        bool inAuth; // בתהליך התחברות עם Google
        bool inSettings; // בדף הגדרות החשבון של הפורום (בתוך החלון)

        // פס עליון בדף ההגדרות: חזרה לאפליקציה, גרירת החלון וכפתורי חלון (בדף הפורום אין לנו את סרגל הכותרת של הממשק)
        const string SettingsBarJs = @"(function(){if(document.getElementById('otzbar'))return;var b=document.createElement('div');b.id='otzbar';b.dir='rtl';
b.style.cssText='position:fixed;top:0;left:0;right:0;height:44px;z-index:2147483647;display:flex;align-items:center;gap:8px;padding:0 10px;background:#f6e9dc;color:#3a2610;font:600 14px Segoe UI,Arial;border-bottom:1px solid #d9c3a8';
function btn(t,m,w){var x=document.createElement('button');x.textContent=t;x.style.cssText='border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;padding:6px 12px;border-radius:8px;'+(w||'');x.onmouseenter=function(){x.style.background='rgba(0,0,0,.08)'};x.onmouseleave=function(){x.style.background='transparent'};x.onclick=function(){chrome.webview.postMessage(m)};return x}
var back=btn('→ חזרה לפורום אוצריא','home','background:#805610;color:#fff');b.appendChild(back);
var t=document.createElement('span');t.textContent='הגדרות חשבון';t.style.cssText='flex:1;padding:0 10px;opacity:.8';t.onmousedown=function(e){if(e.button===0)chrome.webview.postMessage('drag')};b.appendChild(t);
b.appendChild(btn('—','min'));b.appendChild(btn('☐','max'));b.appendChild(btn('✕','close'));
document.documentElement.style.paddingTop='44px';document.body.appendChild(b);})();";

        /* ---------------- מגש מערכת, התראות והפעלה עם Windows ---------------- */
        // האפליקציה יכולה להמשיך לרוץ ברקע (סמל במגש) ולהציג התראות Windows על התראות והודעות חדשות.
        // הממשק מזהה אירועים חדשים ושולח "notify:כותרת\u001fתוכן\u001fנתיב"; לחיצה על ההתראה פותחת את החלון ומנווטת לנתיב.
        NotifyIcon tray;
        ToolStripMenuItem miNotify, miAutostart, miTray;
        bool optNotify = true, optTray = true, trayTipShown;
        bool uiStale; bool quitting, background, startMaximized, startedHidden, updatePending;
        Rectangle intendedBounds;
        string pendingPath = "";
        EventWaitHandle showEvent;

        // בשבת ובחג (הממשק שולח shabbat:1) אין התראות, בועיות או הצעות עדכון. נשמר בקובץ כדי שיחול גם מרגע ההפעלה הבאה;
        // ערך ישן מ-80 שעות (יותר משלושה ימים של שבת וחג רצופים) אינו תקף עוד
        bool shabbat;
        long shabbatSince;

        public static bool AutostartEnabled() { return Autostart.Enabled(); }

        static void SetAutostart(bool on) { Autostart.Set(on, Application.ExecutablePath); }

        string SettingsFile { get { return Path.Combine(userDir, "settings.txt"); } }

        void LoadSettings()
        {
            try
            {
                if (!File.Exists(SettingsFile)) return;
                foreach (string line in File.ReadAllLines(SettingsFile))
                {
                    int i = line.IndexOf('=');
                    if (i <= 0) continue;
                    string k = line.Substring(0, i).Trim(), v = line.Substring(i + 1).Trim();
                    if (k == "notify") optNotify = v != "0";
                    else if (k == "tray") optTray = v != "0";
                    else if (k == "traytip") trayTipShown = v == "1";
                    else if (k == "shabbat" && long.TryParse(v, out shabbatSince))
                        shabbat = shabbatSince > 0 && (DateTime.UtcNow.Ticks - shabbatSince) < TimeSpan.FromHours(80).Ticks;
                }
            }
            catch (Exception) { }
        }

        void SaveSettings()
        {
            try
            {
                Directory.CreateDirectory(userDir);
                File.WriteAllText(SettingsFile, "notify=" + (optNotify ? "1" : "0") + "\r\ntray=" + (optTray ? "1" : "0") + "\r\ntraytip=" + (trayTipShown ? "1" : "0") + "\r\nshabbat=" + (shabbat ? shabbatSince : 0) + "\r\n");
            }
            catch (Exception) { }
        }

        void SetShabbat(bool on)
        {
            if (on == shabbat) return;
            shabbat = on;
            shabbatSince = on ? DateTime.UtcNow.Ticks : 0;
            SaveSettings();
            if (!on && updatePending && Visible && WindowState != FormWindowState.Minimized) { updatePending = false; var ignored = CheckForUpdateAsync(Check.Startup); }
        }

        Icon trayBase, trayBadge;
        ToolStripMenuItem miRecent;

        void InitTray()
        {
            tray = new NotifyIcon();
            try { tray.Icon = new Icon(Icon.ExtractAssociatedIcon(Application.ExecutablePath), SystemInformation.SmallIconSize); } catch (Exception) { tray.Icon = Icon ?? SystemIcons.Application; }
            trayBase = tray.Icon;
            tray.Text = "פורום אוצריא";
            ContextMenuStrip menu = new ContextMenuStrip();
            menu.RightToLeft = RightToLeft.Yes;
            ToolStripMenuItem miOpen = new ToolStripMenuItem("פתח את פורום אוצריא");
            miOpen.Font = new Font(miOpen.Font, FontStyle.Bold);
            miOpen.Click += delegate { ShowFromTray(); };
            miNotify = new ToolStripMenuItem("התראות Windows"); miNotify.CheckOnClick = true;
            miNotify.Click += delegate { SetOption("notify", miNotify.Checked); };
            miAutostart = new ToolStripMenuItem("הפעל עם Windows"); miAutostart.CheckOnClick = true;
            miAutostart.Click += delegate { SetOption("autostart", miAutostart.Checked); };
            miTray = new ToolStripMenuItem("סגירת החלון ממשיכה ברקע"); miTray.CheckOnClick = true;
            miTray.Click += delegate { SetOption("tray", miTray.Checked); };
            ToolStripMenuItem miQuit = new ToolStripMenuItem("יציאה");
            miQuit.Click += delegate { Quit(); };
            menu.Items.Add(miOpen);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(miNotify); menu.Items.Add(miAutostart); menu.Items.Add(miTray);
            miRecent = new ToolStripMenuItem("הורדות אחרונות");
            ToolStripMenuItem miLog = new ToolStripMenuItem("פתח את קובץ הרישום (לדיווח תקלות)");
            miLog.Click += delegate { OpenLog(); };
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(miRecent); menu.Items.Add(miLog);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(miQuit);
            menu.Opening += delegate { SyncMenu(); FillRecent(); };
            FillRecent();
            tray.ContextMenuStrip = menu;
            tray.MouseClick += delegate (object s, MouseEventArgs e) { if (e.Button == MouseButtons.Left) ShowFromTray(); };
            tray.BalloonTipClicked += delegate
            {
                string p = pendingPath; pendingPath = "";
                OpenNotification(p);
            };
            SyncMenu();
            tray.Visible = true;
        }

        void SyncMenu()
        {
            if (miNotify == null) return;
            miNotify.Checked = optNotify; miAutostart.Checked = AutostartEnabled(); miTray.Checked = optTray;
        }

        void FillRecent()
        {
            try
            {
                while (miRecent.DropDownItems.Count > 0) miRecent.DropDownItems[0].Dispose();
                foreach (string f in Downloads.Recent())
                {
                    string file = f;
                    var mi = new ToolStripMenuItem("\u2066" + Path.GetFileName(file).Replace("&", "&&") + "\u2069");
                    mi.ToolTipText = FileKinds.IsOpenable(file) ? "פתיחת הקובץ" : "הצגה בתיקייה";
                    mi.Click += delegate { Downloads.Open(file); };
                    miRecent.DropDownItems.Add(mi);
                }
                miRecent.Enabled = miRecent.DropDownItems.Count > 0;
            }
            catch (Exception ex) { Log.Error("הורדות אחרונות", ex); }
        }

        static void OpenLog()
        {
            try
            {
                Log.Write("קובץ הרישום נפתח");
                Process.Start(new ProcessStartInfo("notepad.exe", "\"" + Log.FilePath + "\"") { UseShellExecute = true });
            }
            catch (Exception) { }
        }

        void SetOption(string key, bool on)
        {
            if (key == "notify") optNotify = on;
            else if (key == "tray") optTray = on;
            else if (key == "autostart") SetAutostart(on);
            else return;
            SaveSettings(); SyncMenu(); SendConfig();
        }

        void PostToPage(string s)
        {
            try { if (web != null && web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsString(s); } catch (Exception) { }
        }

        void SendConfig() { PostToPage("cfg:" + (optNotify ? "1" : "0") + "," + (AutostartEnabled() ? "1" : "0") + "," + (optTray ? "1" : "0")); }

        static string Clip(string s, int n)
        {
            s = (s ?? "").Replace("\r", "").Trim(); // ירידות השורה נשמרות: בהתראה מוצגות כשורות נפרדות
            return s.Length > n ? s.Substring(0, n - 1) + "…" : s;
        }

        // התראת Windows. אם אי אפשר להציג התראה רגילה, חוזרים לבועית המגש. force: בדיקה מהגדרות, גם כשההתראות כבויות
        void ShowToast(string title, string body, string path, bool force)
        {
            if (tray == null || shabbat || (!optNotify && !force)) return;
            title = Clip(title, 60); body = Clip(body, 240);
            if (title.Length == 0) title = "פורום אוצריא";
            if (body.Length == 0) body = title;
            string target = path ?? "";
            if (Toasts.Show(title, body, userDir, delegate { OpenNotification(target); })) return;
            pendingPath = target;
            try { tray.ShowBalloonTip(8000, title, body, ToolTipIcon.None); } catch (Exception) { }
        }

        // לחיצה על התראה: פותחים את החלון ומנווטים לנתיב שלה. עלול להיקרא מתהליכון של Windows
        void OpenNotification(string path)
        {
            try
            {
                if (InvokeRequired) { BeginInvoke(new MethodInvoker(delegate { OpenNotification(path); })); return; }
                ShowFromTray();
                if (!string.IsNullOrEmpty(path)) Go(path);
            }
            catch (Exception) { }
        }

        // ניווט בתוך הממשק. אם הוא עדיין לא מוכן (הפעלה, דף הגדרות, התחברות) הנתיב ממתין ל-ready
        string pendingGo;
        public void Go(string path)
        {
            bool onUi = false;
            try { onUi = web != null && web.CoreWebView2 != null && (web.CoreWebView2.Source ?? "").StartsWith(Prefix, StringComparison.OrdinalIgnoreCase); } catch (Exception) { }
            if (onUi && uiReady) { PostToPage("go:" + path); return; }
            pendingGo = path;
            if (!onUi && web != null && web.CoreWebView2 != null) GoHome();
        }

        // קישור שהגיע ממופע שני של התוכנה (נבדק שוב כאן)
        void TakeForwardedLink()
        {
            try
            {
                string f = Path.Combine(userDir, "link.txt");
                if (!File.Exists(f)) return;
                bool fresh = (DateTime.UtcNow - File.GetLastWriteTimeUtc(f)).TotalSeconds < 60;
                string path = DeepLink.Parse(File.ReadAllText(f).Trim());
                File.Delete(f);
                if (fresh && path != null) Go(path);
            }
            catch (Exception) { }
        }

        void GoHome()
        {
            try { inSettings = false; inAuth = false; UpdateAuthBar(); web.CoreWebView2.Navigate(Entry); }
            catch (Exception ex) { Log.Error("חזרה לדף הבית", ex); }
        }

        void ShowFromTray()
        {
            try
            {
                SetMemoryLow(false);
                if (updatePending && !shabbat) { updatePending = false; var ignored = CheckForUpdateAsync(Check.Startup); }
                else { var ignored2 = CheckForUpdateAsync(Check.Periodic); }
                if (uiStale) { uiStale = false; try { web.CoreWebView2.Reload(); } catch (Exception) { } }
                if (!Visible) Show();
                if (WindowState == FormWindowState.Minimized) WindowState = lastState == FormWindowState.Maximized ? FormWindowState.Maximized : FormWindowState.Normal;
                TopMost = true; TopMost = false; // מביא לחזית גם כשההפעלה הגיעה מתהליך אחר
                Activate();
                if (badgeCount > 0) ApplyBadge();
            }
            catch (Exception) { }
        }

        // כשהחלון מוסתר מורידים את צריכת הזיכרון של הדפדפן הפנימי; כשהוא חוזר, חוזרים לרגיל
        bool wantLow;
        void SetMemoryLow(bool low)
        {
            wantLow = low;
            if (low) { try { GC.Collect(); SetProcessWorkingSetSize(Process.GetCurrentProcess().Handle, (IntPtr)(-1), (IntPtr)(-1)); } catch (Exception) { } }
            try { if (web != null && web.CoreWebView2 != null) web.CoreWebView2.MemoryUsageTargetLevel = low ? CoreWebView2MemoryUsageTargetLevel.Low : CoreWebView2MemoryUsageTargetLevel.Normal; } catch (Exception) { }
        }

        void HideToTray()
        {
            Hide();
            SetMemoryLow(true);
            if (!trayTipShown && tray != null && !shabbat)
            {
                trayTipShown = true; SaveSettings();
                ShowToast("פורום אוצריא ממשיך לפעול ברקע", "ההתראות ימשיכו להגיע. לפתיחה לחץ על הסמל במגש, ולסגירה מלאה בחר \"יציאה\" בתפריט שלו.", "", true);
            }
        }

        void Quit() { quitting = true; Close(); }

        /* ---------------- מסגרת החלון כחלק מהממשק ---------------- */
        // החלון ללא מסגרת מערכת: סרגל הכותרת וכפתורי החלון (מימין לשמאל: סגירה, הגדלה, מזעור) מצוירים בממשק עצמו בצד שמאל.
        // הממשק שולח הודעות (גרירה, שינוי גודל, כפתורים) והחלון מבצע אותן.
        [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
        [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int cbSize; public RECT rcMonitor, rcWork; public int dwFlags; }
        [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hWnd);
        [DllImport("user32.dll")] static extern IntPtr MonitorFromRect(ref RECT r, int flags);
        [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
        [DllImport("kernel32.dll")] static extern bool SetProcessWorkingSetSize(IntPtr proc, IntPtr min, IntPtr max);
        [DllImport("user32.dll")] static extern bool ReleaseCapture();
        [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
        [DllImport("dwmapi.dll")] static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref Margins m);
        [StructLayout(LayoutKind.Sequential)] struct Margins { public int Left, Right, Top, Bottom; }
        const int WM_SYSCOMMAND = 0x0112, WM_NCCALCSIZE = 0x0083, SC_MOVE = 0xF010, SC_SIZE = 0xF000;

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.Style |= 0x00040000 | 0x00020000 | 0x00010000 | 0x00080000; // WS_THICKFRAME | MINIMIZEBOX | MAXIMIZEBOX | SYSMENU (שינוי גודל, הצמדה ותפריט שורת המשימות)
                return cp;
            }
        }

        [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hWnd, int flags);
        [StructLayout(LayoutKind.Sequential)] struct MINMAXINFO { public Point ptReserved, ptMaxSize, ptMaxPosition, ptMinTrackSize, ptMaxTrackSize; }

        static bool MaximizedArea(IntPtr monitor, out RECT screen, out RECT work)
        {
            var mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            bool ok = GetMonitorInfo(monitor, ref mi);
            screen = mi.rcMonitor; work = mi.rcWork;
            // שורת משימות שמוסתרת אוטומטית: משאירים פיקסל בתחתית כדי שאפשר יהיה להעלות אותה
            if (ok && work.Top == screen.Top && work.Bottom == screen.Bottom && work.Left == screen.Left && work.Right == screen.Right) work.Bottom -= 1;
            return ok;
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero)
            {
                // כל החלון הוא אזור הלקוח. מוגדל: מצמצמים לשטח העבודה של הצג שבו החלון
                if (IsZoomed(m.HWnd))
                {
                    RECT r = (RECT)Marshal.PtrToStructure(m.LParam, typeof(RECT));
                    RECT screen, work;
                    if (MaximizedArea(MonitorFromRect(ref r, 2 /* MONITOR_DEFAULTTONEAREST */), out screen, out work)) Marshal.StructureToPtr(work, m.LParam, false);
                }
                m.Result = IntPtr.Zero; return;
            }
            if (m.Msg == 0x0024 /* WM_GETMINMAXINFO */)
            {
                // גם מלבן החלון עצמו חייב להיות שטח העבודה: אחרת החלון המוגדל יושב על שורת המשימות ומגש המערכת
                base.WndProc(ref m);
                RECT screen, work;
                if (MaximizedArea(MonitorFromWindow(m.HWnd, 2), out screen, out work))
                {
                    var mm = (MINMAXINFO)Marshal.PtrToStructure(m.LParam, typeof(MINMAXINFO));
                    mm.ptMaxPosition = new Point(work.Left - screen.Left, work.Top - screen.Top);
                    mm.ptMaxSize = new Point(work.Right - work.Left, work.Bottom - work.Top);
                    Marshal.StructureToPtr(mm, m.LParam, false);
                }
                return;
            }
            if (m.Msg == 0x02E0 /* WM_DPICHANGED */ && WindowState == FormWindowState.Normal)
            {
                RECT r = (RECT)Marshal.PtrToStructure(m.LParam, typeof(RECT));
                Bounds = Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
                ApplyBadge();
                m.Result = IntPtr.Zero; return;
            }
            if (taskbarCreatedMsg != 0 && m.Msg == taskbarCreatedMsg) { taskbarReady = false; ApplyBadge(); } // כפתור שורת המשימות נוצר מחדש (למשל אחרי הצגה מהמגש): מציירים שוב את התג
            base.WndProc(ref m);
        }

        /* ---------------- תג מספר ההתראות על כפתור שורת המשימות ---------------- */
        [ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090"), ClassInterface(ClassInterfaceType.None)] class TaskbarListCom { }
        [ComImport, Guid("ea1afb91-9e28-4b86-90e9-9e9f8a5eefaf"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface ITaskbarList3
        {
            [PreserveSig] int HrInit();
            [PreserveSig] int AddTab(IntPtr hwnd);
            [PreserveSig] int DeleteTab(IntPtr hwnd);
            [PreserveSig] int ActivateTab(IntPtr hwnd);
            [PreserveSig] int SetActiveAlt(IntPtr hwnd);
            [PreserveSig] int MarkFullscreenWindow(IntPtr hwnd, [MarshalAs(UnmanagedType.Bool)] bool fFullscreen);
            [PreserveSig] int SetProgressValue(IntPtr hwnd, ulong ullCompleted, ulong ullTotal);
            [PreserveSig] int SetProgressState(IntPtr hwnd, int tbpFlags);
            [PreserveSig] int RegisterTab(IntPtr hwndTab, IntPtr hwndMDI);
            [PreserveSig] int UnregisterTab(IntPtr hwndTab);
            [PreserveSig] int SetTabOrder(IntPtr hwndTab, IntPtr hwndInsertBefore);
            [PreserveSig] int SetTabActive(IntPtr hwndTab, IntPtr hwndMDI, uint dwReserved);
            [PreserveSig] int ThumbBarAddButtons(IntPtr hwnd, uint cButtons, IntPtr pButton);
            [PreserveSig] int ThumbBarUpdateButtons(IntPtr hwnd, uint cButtons, IntPtr pButton);
            [PreserveSig] int ThumbBarSetImageList(IntPtr hwnd, IntPtr himl);
            [PreserveSig] int SetOverlayIcon(IntPtr hwnd, IntPtr hIcon, [MarshalAs(UnmanagedType.LPWStr)] string pszDescription);
        }
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessage(string name);
        readonly uint taskbarCreatedMsg = RegisterWindowMessage("TaskbarButtonCreated");
        ITaskbarList3 taskbar;
        bool taskbarReady;
        Icon badgeIcon;
        int badgeCount;

        void SetBadge(int n)
        {
            if (n < 0) n = 0;
            if (n == badgeCount) return;
            badgeCount = n;
            ApplyBadge();
            if (tray != null) tray.Text = n > 0 ? "פורום אוצריא (" + n + " חדשות)" : "פורום אוצריא";
            ApplyTrayBadge();
        }

        // מספר ההתראות גם על הסמל במגש (כשהחלון מוסתר אין כפתור בשורת המשימות)
        void ApplyTrayBadge()
        {
            if (tray == null || trayBase == null) return;
            try
            {
                Icon old = trayBadge;
                trayBadge = null;
                if (badgeCount > 0)
                {
                    Size sz = SystemInformation.SmallIconSize;
                    using (Bitmap bmp = new Bitmap(sz.Width, sz.Height))
                    {
                        using (Graphics g = Graphics.FromImage(bmp))
                        {
                            g.DrawIcon(trayBase, new Rectangle(0, 0, sz.Width, sz.Height));
                            int d = (int)Math.Round(sz.Width * 0.72);
                            using (Icon badge = MakeBadgeIcon(badgeCount, d)) g.DrawIcon(badge, new Rectangle(sz.Width - d, sz.Height - d, d, d));
                        }
                        IntPtr h = bmp.GetHicon();
                        try { using (Icon tmp = Icon.FromHandle(h)) trayBadge = (Icon)tmp.Clone(); } finally { DestroyIcon(h); }
                    }
                }
                tray.Icon = trayBadge ?? trayBase;
                if (old != null) old.Dispose();
            }
            catch (Exception ex) { Log.Error("תג במגש", ex); }
        }

        static Icon MakeBadgeIcon(int n, int size)
        {
            string s = n > 9 && size < 14 ? "9+" : n > 99 ? "99+" : n.ToString();
            using (Bitmap bmp = new Bitmap(size, size))
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                g.Clear(Color.Transparent);
                using (Brush red = new SolidBrush(Color.FromArgb(214, 40, 40))) g.FillEllipse(red, 0, 0, size - 1, size - 1);
                float fs = s.Length == 1 ? size * 0.62f : s.Length == 2 ? size * 0.50f : size * 0.38f;
                using (Font f = new Font("Segoe UI", fs, FontStyle.Bold, GraphicsUnit.Pixel))
                using (StringFormat sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                    g.DrawString(s, f, Brushes.White, new RectangleF(0, 0, size, size + 1), sf);
                IntPtr h = bmp.GetHicon();
                try { using (Icon tmp = Icon.FromHandle(h)) return (Icon)tmp.Clone(); } finally { DestroyIcon(h); }
            }
        }
        [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr h);

        void ApplyBadge()
        {
            try
            {
                if (!IsHandleCreated || selftest != null) return;
                if (taskbar == null) taskbar = (ITaskbarList3)new TaskbarListCom();
                if (!taskbarReady) { taskbar.HrInit(); taskbarReady = true; }
                Icon old = badgeIcon;
                if (badgeCount > 0)
                {
                    float scale = Dpi.Scale(this);
                    badgeIcon = MakeBadgeIcon(badgeCount, (int)Math.Round(16 * scale));
                    taskbar.SetOverlayIcon(Handle, badgeIcon.Handle, badgeCount + " התראות חדשות");
                }
                else { badgeIcon = null; taskbar.SetOverlayIcon(Handle, IntPtr.Zero, ""); }
                if (old != null) old.Dispose();
            }
            catch (Exception) { }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try { Margins mg = new Margins(); mg.Left = 1; mg.Right = 1; mg.Top = 1; mg.Bottom = 1; DwmExtendFrameIntoClientArea(Handle, ref mg); } catch (Exception) { } // צל וזוויות מעוגלות
        }

        FormWindowState lastState = FormWindowState.Normal;
        protected override void OnSizeChanged(EventArgs e)
        {
            base.OnSizeChanged(e);
            if (WindowState != lastState && WindowState != FormWindowState.Minimized) { lastState = WindowState; SendWindowState(); }
            if (selftest == null) { bool min = WindowState == FormWindowState.Minimized; if (min != wantLow && Visible) SetMemoryLow(min); } // מזעור = זיכרון נמוך
        }

        // מדווח לממשק אם החלון בחזית. כשלא (ממוזער, מוסתר או מאחורי תוכנה אחרת) הממשק שולח התראות Windows
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        void SendForeground() { PostToPage(Visible && WindowState != FormWindowState.Minimized && GetForegroundWindow() == Handle ? "fg:1" : "fg:0"); }
        // הבדיקה נדחית לסוף תור ההודעות: בזמן האירוע עצמו Windows עדיין לא תמיד העביר את החזית
        void QueueForeground() { try { if (IsHandleCreated) BeginInvoke(new MethodInvoker(SendForeground)); } catch (Exception) { } }
        protected override void OnActivated(EventArgs e) { base.OnActivated(e); QueueForeground(); }
        protected override void OnDeactivate(EventArgs e) { base.OnDeactivate(e); QueueForeground(); }

        void SendWindowState()
        {
            try { if (web != null && web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsString(WindowState == FormWindowState.Maximized ? "max" : "normal"); } catch (Exception) { }
        }

        void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                string src = e.Source ?? "";
                bool ours = src.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase);
                // דף ההגדרות של הפורום (מחוץ לממשק שלנו) רשאי לשלוח רק פקודות חלון ו"חזרה": לצורך הפס העליון שמוזרק אליו
                bool forum = inSettings && (src.StartsWith("https://otzaria.org/forum/", StringComparison.OrdinalIgnoreCase));
                if (!ours && !forum) return;
                string msg = e.TryGetWebMessageAsString();
                if (forum && !ours && msg != "home" && msg != "min" && msg != "max" && msg != "close" && msg != "drag") return;
                if (msg == "home") { GoHome(); return; }
                if (msg == "ready") { OnUiReady(); }
                else if (msg == "shabbat:1" || msg == "shabbat:0") SetShabbat(msg == "shabbat:1");
                else if (msg == "upd:check") { var ignored = CheckForUpdateAsync(Check.Manual); }
                else if (msg != null && msg.StartsWith("notify:"))
                {
                    string[] p = msg.Substring(7).Split('\u001f');
                    ShowToast(p[0], p.Length > 1 ? p[1] : "", p.Length > 2 ? p[2] : "", false);
                }
                else if (msg == "upd:ack") { if (updAck != null) updAck.TrySetResult(true); }
                else if (msg == "upd:yes" || msg == "upd:no") { if (updAnswer != null) updAnswer.TrySetResult(msg == "upd:yes" ? "yes" : "no"); }
                else if (msg == "notifytest") ShowToast("פורום אוצריא", "כך תיראה התראה על הודעה או תגובה חדשה", "", true);
                else if (msg != null && msg.StartsWith("badge:")) { int bn; if (int.TryParse(msg.Substring(6), out bn)) SetBadge(bn); }
                else if (msg != null && msg.StartsWith("set:"))
                {
                    string[] p = msg.Substring(4).Split(':');
                    if (p.Length == 2) SetOption(p[0], p[1] == "1");
                }
                else if (msg != null && msg.StartsWith("dl:")) DownloadForm.Command(msg);
                else if (msg == "min") WindowState = FormWindowState.Minimized;
                else if (msg == "max") WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
                else if (msg == "close") Close();
                else if (msg == "drag") { ReleaseCapture(); SendMessage(Handle, WM_SYSCOMMAND, (IntPtr)(SC_MOVE + 2), IntPtr.Zero); }
                else if (msg != null && msg.StartsWith("resize:"))
                {
                    int dir; // 1 שמאל, 2 ימין, 3 למעלה, 4 למעלה-שמאל, 5 למעלה-ימין, 6 למטה, 7 למטה-שמאל, 8 למטה-ימין
                    if (WindowState == FormWindowState.Normal && int.TryParse(msg.Substring(7), out dir) && dir >= 1 && dir <= 8)
                    { ReleaseCapture(); SendMessage(Handle, WM_SYSCOMMAND, (IntPtr)(SC_SIZE + dir), IntPtr.Zero); }
                }
            }
            catch (Exception) { }
        }

        bool uiReady;
        void OnUiReady()
        {
            uiReady = true;
            StopUiWatch();
            // הדף נטען מחדש בזמן שחלון העדכון היה פתוח: התשובה כבר לא תגיע
            if (updUi && updAnswer != null) updAnswer.TrySetResult("no");
            SendWindowState(); SendConfig(); SendForeground();
            PostToPage("ver:" + EffectiveVersion());
            TakeForwardedLink();
            if (pendingGo != null) { PostToPage("go:" + pendingGo); pendingGo = null; }
        }

        /* ---------------- פס עליון במסך ההתחברות ---------------- */
        // בדפי Google אין את סרגל הכותרת של הממשק, ולכן פס של Windows: חזרה לפורום, גרירה וכפתורי חלון
        Panel authBar;
        void UpdateAuthBar()
        {
            bool show = inAuth && !inSettings;
            if (authBar == null)
            {
                if (!show) return;
                float k = Dpi.Scale(this);
                authBar = new Panel(); authBar.Dock = DockStyle.Top; authBar.Height = (int)(40 * k);
                authBar.BackColor = DownloadForm.BarColor; authBar.ForeColor = DownloadForm.InkColor;
                var caption = new Label(); caption.Dock = DockStyle.Fill; caption.Text = "התחברות (Esc לחזרה)"; caption.RightToLeft = RightToLeft.Yes;
                caption.TextAlign = ContentAlignment.MiddleLeft; caption.Padding = new Padding(12, 0, 12, 0);
                caption.MouseDown += delegate (object s, MouseEventArgs e) { if (e.Button == MouseButtons.Left) { ReleaseCapture(); SendMessage(Handle, WM_SYSCOMMAND, (IntPtr)(SC_MOVE + 2), IntPtr.Zero); } };
                authBar.Controls.Add(caption);
                authBar.Controls.Add(BarButton("→ חזרה לפורום", (int)(150 * k), DockStyle.Right, delegate { GoHome(); }));
                authBar.Controls.Add(BarButton("—", (int)(46 * k), DockStyle.Left, delegate { WindowState = FormWindowState.Minimized; }));
                authBar.Controls.Add(BarButton("☐", (int)(46 * k), DockStyle.Left, delegate { WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized; }));
                authBar.Controls.Add(BarButton("✕", (int)(46 * k), DockStyle.Left, delegate { Close(); }));
                Controls.Add(authBar);
                if (web != null) web.BringToFront(); // רכיב ה-Fill מעוגן אחרון
            }
            if (show) { authBar.BackColor = DownloadForm.BarColor; authBar.ForeColor = DownloadForm.InkColor; }
            authBar.Visible = show;
        }

        static Button BarButton(string text, int width, DockStyle dock, EventHandler click)
        {
            var b = new Button(); b.Text = text; b.Width = width; b.Dock = dock; b.FlatStyle = FlatStyle.Flat; b.FlatAppearance.BorderSize = 0; b.TabStop = false;
            b.Click += click;
            return b;
        }

        void OnEscape(object sender, KeyEventArgs e)
        {
            // יציאה ממסך ההתחברות של Google (או מדף ההגדרות) בחזרה לפורום
            if (e.KeyCode == Keys.Escape && (inAuth || inSettings) && web.CoreWebView2 != null) { e.Handled = true; BeginInvoke(new MethodInvoker(GoHome)); }
        }

        // בהפעלה עם Windows החלון נטען מחוץ למסך בלי לקחת את המיקוד מהתוכנה שהמשתמש עובד בה
        protected override bool ShowWithoutActivation { get { return background; } }

        /* ---------------- הורדות פעילות ---------------- */
        bool downloadsConfirmed;
        int mainDownloads; // הורדות של החלון הראשי (קובץ ייצוא)

        bool ConfirmLosingDownloads(string question)
        {
            int n = DownloadForm.ActiveCount + mainDownloads;
            if (n == 0 || selftest != null) return true;
            return MessageBox.Show("יש הורדה שעדיין לא הסתיימה" + (n > 1 ? " (" + n + " הורדות)" : "") + ", והיא תבוטל.\r\n\r\n" + question,
                "פורום אוצריא", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2,
                MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign) == DialogResult.Yes;
        }

        public MainForm(string selftestOut, bool startInBackground, EventWaitHandle showEvt)
        {
            FormBorderStyle = FormBorderStyle.None;
            selftest = selftestOut;
            background = startInBackground; startedHidden = startInBackground;
            showEvent = showEvt;
            baseDir = AppDomain.CurrentDomain.BaseDirectory;
            userDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Otzaria Forum");
            appDir = ChooseAppDir();
            Downloads.Init(userDir);
            Text = "פורום אוצריא";
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { } // הסמל מוטמע ב-exe (בלי קובץ icon.ico נפרד)
            BackColor = Color.FromArgb(248, 241, 234);
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            float scale = Dpi.Scale(this);
            MinimumSize = new Size(Math.Min((int)(520 * scale), wa.Width), Math.Min((int)(600 * scale), wa.Height));
            Size = new Size(Math.Min((int)(1240 * scale), wa.Width - 40), Math.Min((int)(820 * scale), wa.Height - 40));
            StartPosition = FormStartPosition.CenterScreen;
            LoadWindowBounds();
            LoadSettings();
            if (selftest == null) InitTray();
            if (showEvent != null && selftest == null)
            {
                // מופע שני של התוכנה (או לחיצה על קיצור הדרך) מציג את החלון הקיים
                ThreadPool.RegisterWaitForSingleObject(showEvent, delegate (object st, bool timedOut)
                {
                    try { if (IsHandleCreated) BeginInvoke(new MethodInvoker(delegate { ShowFromTray(); TakeForwardedLink(); })); } catch (Exception) { }
                }, null, -1, false);
            }
            if (background)
            {
                // הפעלה עם Windows: החלון נפתח רגע מחוץ למסך כדי שהממשק ייטען, ואז מוסתר ישר למגש
                startMaximized = WindowState == FormWindowState.Maximized;
                if (startMaximized) WindowState = FormWindowState.Normal;
                intendedBounds = Bounds;
                StartPosition = FormStartPosition.Manual;
                Location = new Point(-32000, -32000);
                Shown += delegate
                {
                    if (!background) return;
                    background = false;
                    Hide();
                    SetMemoryLow(true);
                    Bounds = intendedBounds;
                    if (startMaximized) { WindowState = FormWindowState.Maximized; lastState = FormWindowState.Maximized; }
                };
            }

            CreateWebView();
            KeyPreview = true;
            KeyDown += OnEscape;
            Load += async delegate
            {
                await InitAsync();
                if (selftest != null || IsDisposed) return;
                // בהפעלה שקטה ברקע לא קופצים חלונות: בדיקת העדכון נדחית עד שהמשתמש פותח את החלון
                StartUpdateTimer();
                if (startedHidden) updatePending = true; else await CheckForUpdateAsync(Check.Startup);
            };
            FormClosing += delegate (object s, FormClosingEventArgs e)
            {
                // סגירת החלון על ידי המשתמש רק מסתירה למגש, כדי שההתראות ימשיכו להגיע. יציאה מלאה: "יציאה" בתפריט המגש
                if (!quitting && optTray && tray != null && e.CloseReason == CloseReason.UserClosing)
                {
                    e.Cancel = true;
                    SaveWindowBounds();
                    HideToTray();
                    return;
                }
                if (e.CloseReason == CloseReason.UserClosing && !downloadsConfirmed && !ConfirmLosingDownloads("לצאת מהתוכנה בכל זאת?"))
                {
                    e.Cancel = true; quitting = false;
                    return;
                }
                SaveWindowBounds();
                if (tray != null) { tray.Visible = false; tray.Dispose(); tray = null; }
            };
        }

        void CreateWebView()
        {
            web = new WebView2();
            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = BackColor;
            web.KeyDown += OnEscape;
            Controls.Add(web);
            web.BringToFront();
        }

        /* ---------------- התאוששות מקריסה של הדפדפן הפנימי ---------------- */
        DateTime failWindow;
        int failCount;

        void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            CoreWebView2ProcessFailedKind kind = e.ProcessFailedKind;
            Log.Write("תהליך WebView2 נכשל: " + kind);
            bool browser = kind == CoreWebView2ProcessFailedKind.BrowserProcessExited;
            if (!browser && kind != CoreWebView2ProcessFailedKind.RenderProcessExited && kind != CoreWebView2ProcessFailedKind.RenderProcessUnresponsive) return; // השאר מתאוששים לבד
            if ((DateTime.UtcNow - failWindow).TotalMinutes > 2) { failWindow = DateTime.UtcNow; failCount = 0; }
            failCount++;
            if (kind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive && failCount < 3) return; // ייתכן שהוא רק עסוק
            if (failCount > 5) { Log.Write("יותר מדי כשלים, מפסיקים לנסות"); return; }
            // אסור להחליף את הרכיב מתוך האירוע שלו
            BeginInvoke(new MethodInvoker(async delegate
            {
                try
                {
                    uiReady = false;
                    if (!browser) { GoHome(); return; }
                    DownloadForm.CloseAll();
                    mainDownloads = 0;
                    Controls.Remove(web); web.Dispose();
                    CreateWebView();
                    await InitAsync();
                }
                catch (Exception ex) { Log.Error("התאוששות", ex); }
            }));
        }

        // הורדה שמתחילה בחלון הראשי (קובץ ייצוא): קובץ הרצה מאושר עם אזהרה ורק מוצג בתיקייה
        void OnMainDownload(object sender, CoreWebView2DownloadStartingEventArgs e)
        {
            CoreWebView2DownloadOperation op = e.DownloadOperation;
            string file = e.ResultFilePath;
            Action track = delegate
            {
                mainDownloads++;
                op.StateChanged += delegate
                {
                    if (op.State == CoreWebView2DownloadState.InProgress) return;
                    if (mainDownloads > 0) mainDownloads--;
                    if (op.State != CoreWebView2DownloadState.Completed) return;
                    Downloads.Add(file);
                    if (FileKinds.IsDangerous(file)) Downloads.ShowInFolder(file);
                };
            };
            if (!FileKinds.IsDangerous(file)) { track(); return; }
            e.Handled = true;
            CoreWebView2Deferral deferral = e.GetDeferral();
            BeginInvoke(new MethodInvoker(delegate
            {
                try
                {
                    string host = ""; try { host = new Uri(op.Uri).Host; } catch (Exception) { }
                    if (Downloads.Confirm(this, Path.GetFileName(file), host)) track(); else e.Cancel = true;
                }
                finally { deferral.Complete(); }
            }));
        }

        async Task InitAsync()
        {
            try
            {
                Directory.CreateDirectory(Path.Combine(userDir, "WebView2"));
                // דגלים חסכוניים: בלי רכיבים שלא נחוצים לאפליקציה (תרגום, מדיה, עדכוני רכיבים ורשת רקע) ותהליך עיבוד אחד
                var opts = new CoreWebView2EnvironmentOptions("--disable-features=Translate,OptimizationHints,MediaRouter,AutofillServerCommunication --disable-background-networking --disable-component-update --no-pings --disable-breakpad --renderer-process-limit=1");
                env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(userDir, "WebView2"), opts);
                await web.EnsureCoreWebView2Async(env);
            }
            catch (Exception ex)
            {
                Log.Error("הפעלת WebView2", ex);
                var r = MessageBox.Show(
                    "לא ניתן להפעיל את רכיב WebView2 הדרוש לאפליקציה.\r\nאפשר להתקין אותו בחינם מאתר מיקרוסופט.\r\n\r\nלפתוח את דף ההורדה?\r\n\r\n" + ex.Message,
                    "פורום אוצריא", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button1,
                    MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
                if (r == DialogResult.Yes) OpenExternal(WebView2Download);
                Quit();
                return;
            }

            CoreWebView2 core = web.CoreWebView2;
            if (wantLow) SetMemoryLow(true);
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.AddWebResourceRequestedFilter(Prefix + "*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += OnResource;
            core.NavigationStarting += delegate (object s, CoreWebView2NavigationStartingEventArgs e) { OnNavigationStarting(s, e); UpdateAuthBar(); };
            core.ContentLoading += delegate { uiReady = false; StopUiWatch(); }; // מסמך חדש: ממתינים שוב ל-ready
            core.ProcessFailed += OnProcessFailed;
            core.DownloadStarting += OnMainDownload;
            core.WebMessageReceived += OnWebMessage;
            core.NavigationCompleted += async delegate (object s, CoreWebView2NavigationCompletedEventArgs e)
            {
                try
                {
                    if (e.IsSuccess && (core.Source ?? "").StartsWith(Prefix, StringComparison.OrdinalIgnoreCase)) WatchUiReady();
                    string cur = core.Source ?? "";
                    if (inSettings && !cur.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase)) await core.ExecuteScriptAsync(SettingsBarJs);
                }
                catch (Exception) { }
            };
            core.NewWindowRequested += delegate (object s, CoreWebView2NewWindowRequestedEventArgs e)
            {
                e.Handled = true;
                if (DownloadForm.IsFileLink(e.Uri)) DownloadInApp(e.Uri);
                else OpenExternal(e.Uri);
            };
            core.DocumentTitleChanged += delegate
            {
                string t = core.DocumentTitle;
                if (!string.IsNullOrEmpty(t) && !t.StartsWith("http")) Text = t;
            };
            if (selftest != null)
            {
                core.NavigationCompleted += delegate
                {
                    if (selftestStarted) return;
                    selftestStarted = true;
                    RunSelfTest();
                };
            }
            await BlockServiceWorkerAsync(core);
            core.Navigate(Entry);
        }

        // הפורום רושם Service Worker על /forum/ (למשל כשנפתח דף ההגדרות המלא). הוא מושך את הדפים ישר מהשרת ועוקף את
        // OnResource, ואז במקום הממשק של התוכנה מוצג האתר. לכן חוסמים רישום חדש, ומוחקים רישום קיים (העוגיות וההתחברות נשארות)
        static async Task BlockServiceWorkerAsync(CoreWebView2 core)
        {
            try
            {
                await core.AddScriptToExecuteOnDocumentCreatedAsync("if(navigator.serviceWorker)navigator.serviceWorker.register=function(){return new Promise(function(){})};");
                await core.CallDevToolsProtocolMethodAsync("Network.enable", "{}");
                await core.CallDevToolsProtocolMethodAsync("Network.setBypassServiceWorker", "{\"bypass\":true}");
                await core.CallDevToolsProtocolMethodAsync("Storage.clearDataForOrigin", "{\"origin\":\"https://otzaria.org\",\"storageTypes\":\"service_workers,cache_storage\"}");
            }
            catch (Exception) { }
        }

        // מגיש את קבצי הממשק מהתיקייה app ליד ה-exe
        void OnResource(object sender, CoreWebView2WebResourceRequestedEventArgs e)
        {
            try
            {
                string uri = e.Request.Uri;
                if (!uri.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase)) return;
                string rel = uri.Substring(Prefix.Length);
                int q = rel.IndexOfAny(new char[] { '?', '#' });
                if (q >= 0) rel = rel.Substring(0, q);
                rel = Uri.UnescapeDataString(rel);
                if (rel.Length == 0) rel = "index.html";
                string root = Path.GetFullPath(appDir) + Path.DirectorySeparatorChar;
                string full = Path.GetFullPath(Path.Combine(appDir, rel.Replace('/', Path.DirectorySeparatorChar)));
                if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !File.Exists(full))
                {
                    e.Response = env.CreateWebResourceResponse(new MemoryStream(), 404, "Not Found", "Content-Type: text/plain");
                    return;
                }
                string ext = Path.GetExtension(full).ToLowerInvariant();
                string mime = ext == ".html" ? "text/html; charset=utf-8"
                    : ext == ".js" ? "application/javascript; charset=utf-8"
                    : ext == ".css" ? "text/css; charset=utf-8"
                    : ext == ".svg" ? "image/svg+xml"
                    : ext == ".png" ? "image/png"
                    : ext == ".json" ? "application/json; charset=utf-8"
                    : "application/octet-stream";
                byte[] data = File.ReadAllBytes(full);
                e.Response = env.CreateWebResourceResponse(new MemoryStream(data), 200, "OK",
                    "Content-Type: " + mime + "\r\nCache-Control: no-store");
            }
            catch (Exception) { }
        }

        // כל ניווט מחוץ לממשק האפליקציה נפתח בדפדפן ברירת המחדל
        static bool IsGoogleHost(string host)
        {
            return host == "google.com" || host.EndsWith(".google.com") || host.EndsWith(".google.co.il")
                || host.EndsWith(".gstatic.com") || host.EndsWith(".googleusercontent.com") || host.EndsWith(".youtube.com");
        }

        // ניווט מחוץ לממשק האפליקציה נפתח בדפדפן ברירת המחדל, למעט תהליך ההתחברות עם Google שנשאר בתוך החלון
        void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            string u = e.Uri ?? "";
            if (u.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase)) { inAuth = false; inSettings = false; return; }
            if (u.StartsWith("about:", StringComparison.OrdinalIgnoreCase) || u.StartsWith("blob:", StringComparison.OrdinalIgnoreCase) || u.StartsWith("data:", StringComparison.OrdinalIgnoreCase)) return;
            Uri uri;
            if (Uri.TryCreate(u, UriKind.Absolute, out uri))
            {
                string host = uri.Host.ToLowerInvariant();
                bool otz = host == "otzaria.org" || host == "www.otzaria.org";
                string path = uri.AbsolutePath;
                if (otz && path.StartsWith("/forum/auth/", StringComparison.OrdinalIgnoreCase)) { inAuth = true; return; }
                // קובץ ייצוא של המידע: מורידים בתוך החלון, כי בדפדפן החיצוני אין התחברות
                if (otz && Regex.IsMatch(path, "^/forum/api/v3/users/[0-9]+/exports/", RegexOptions.IgnoreCase)) return;
                // הגדרות החשבון נפתחות בתוך החלון (עם ההתחברות הקיימת); פס עליון מוזרק אליהן ומחזיר לאפליקציה
                if (otz && Regex.IsMatch(path, "^/forum/user/[^/]+/(settings|edit)", RegexOptions.IgnoreCase)) { inSettings = true; return; }
                if (inSettings && otz && path.StartsWith("/forum", StringComparison.OrdinalIgnoreCase)) return; // ניווט בתוך דפי ההגדרות (שמירה, לשוניות)
                if (inAuth && IsGoogleHost(host)) return;
                if (inAuth && otz && path.StartsWith("/forum", StringComparison.OrdinalIgnoreCase))
                {
                    // סיום ההתחברות: חוזרים לממשק של האפליקציה (העוגיה כבר נשמרה)
                    e.Cancel = true; inAuth = false;
                    bool finishReg = path.StartsWith("/forum/register/complete", StringComparison.OrdinalIgnoreCase); // הרשמה חדשה עם Google
                    web.CoreWebView2.Navigate(finishReg ? Entry.Split('#')[0] + "#/register/complete" : Entry);
                    return;
                }
            }
            e.Cancel = true;
            if (DownloadForm.IsFileLink(u)) DownloadInApp(u);
            else OpenExternal(u);
        }

        bool confirmingDownload;
        // הורדת קובץ בחלון של התוכנה. BeginInvoke: אסור ליצור דפדפן פנימי מתוך אירוע של הדפדפן
        void DownloadInApp(string url)
        {
            BeginInvoke(new MethodInvoker(delegate
            {
                if (confirmingDownload) return; // דף שמבקש הרבה הורדות לא יערום חלונות
                string name = "קובץ", host = "";
                try { Uri u = new Uri(url); host = u.Host; name = Path.GetFileName(Uri.UnescapeDataString(u.AbsolutePath)); } catch (Exception) { }
                confirmingDownload = true;
                bool yes;
                try { yes = Downloads.Confirm(this, name, host); } finally { confirmingDownload = false; }
                if (yes) DownloadForm.Start(env, url, this, PostToPage, delegate { return !inSettings; }, FileKinds.IsDangerous(name));
            }));
        }

        static void OpenExternal(string uri)
        {
            try
            {
                if (string.IsNullOrEmpty(uri)) return;
                if (!(uri.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || uri.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || uri.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase))) return;
                var psi = new ProcessStartInfo(uri);
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception) { }
        }

        // בדיקה עצמית: --selftest out.txt  (שומר מצב הדף ולכידת מסך, ויוצא)
        async void RunSelfTest()
        {
            try
            {
                await Task.Delay(7000);
                string js = "document.title + ' | rows=' + document.querySelectorAll('.trow').length + ' | cats=' + document.querySelectorAll('.ccard').length + ' | side=' + document.getElementById('side').scrollTop + '/' + document.getElementById('side').scrollHeight + '/' + document.getElementById('side').clientHeight + ' vw=' + innerWidth + 'x' + innerHeight + ' dpr=' + devicePixelRatio + ' | err=' + (document.querySelector('.empty h3') ? document.querySelector('.empty h3').textContent : 'none')";
                string res = await web.CoreWebView2.ExecuteScriptAsync(js);
                File.WriteAllText(selftest, res);
                using (FileStream fs = File.Create(selftest + ".png"))
                {
                    await web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, fs);
                }
            }
            catch (Exception ex)
            {
                try { File.WriteAllText(selftest, "ERROR: " + ex.Message); } catch (Exception) { }
            }
            Close();
        }

        string BoundsFile { get { return Path.Combine(userDir, "window.txt"); } }

        void SaveWindowBounds()
        {
            try
            {
                Directory.CreateDirectory(userDir);
                Rectangle b = WindowState == FormWindowState.Normal ? Bounds : this.RestoreBounds;
                File.WriteAllText(BoundsFile, b.X + "," + b.Y + "," + b.Width + "," + b.Height + "," + (WindowState == FormWindowState.Maximized ? "1" : "0"));
            }
            catch (Exception) { }
        }

        void LoadWindowBounds()
        {
            try
            {
                if (selftest != null || !File.Exists(BoundsFile)) return;
                string[] p = File.ReadAllText(BoundsFile).Split(',');
                if (p.Length < 5) return;
                var r = new Rectangle(int.Parse(p[0]), int.Parse(p[1]), int.Parse(p[2]), int.Parse(p[3]));
                bool visible = false;
                foreach (Screen s in Screen.AllScreens)
                {
                    if (s.WorkingArea.IntersectsWith(r)) { visible = true; break; }
                }
                if (!visible || r.Width < 520 || r.Height < 600) return;
                StartPosition = FormStartPosition.Manual;
                Bounds = r;
                if (p[4] == "1") WindowState = FormWindowState.Maximized;
            }
            catch (Exception) { }
        }
    }
}
