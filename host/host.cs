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
        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            string selftest = null;
            bool background = false; // --background: הפעלה עם Windows, ישר למגש המערכת בלי לפתוח חלון
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--selftest" && i < args.Length - 1) selftest = args[i + 1];
                if (args[i] == "--background") background = true;
            }
            string suffix = selftest == null ? "v1" : "selftest";
            bool created, evCreated;
            var mutex = new Mutex(true, "OtzariaForumApp_" + suffix, out created);
            // אירוע שמודיע למופע שכבר רץ (אולי מוסתר במגש) להציג את החלון
            var showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, "OtzariaForumApp_show_" + suffix, out evCreated);
            if (!created) { try { showEvent.Set(); } catch (Exception) { } return; } // כבר רץ: מציגים את החלון הקיים
            Application.Run(new MainForm(selftest, background && selftest == null, showEvent));
            GC.KeepAlive(mutex);
            GC.KeepAlive(showEvent);
        }
    }

    class MainForm : Form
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
                }
            }
            catch (Exception) { }
        }

        void SaveSettings()
        {
            try
            {
                Directory.CreateDirectory(userDir);
                File.WriteAllText(SettingsFile, "notify=" + (optNotify ? "1" : "0") + "\r\ntray=" + (optTray ? "1" : "0") + "\r\ntraytip=" + (trayTipShown ? "1" : "0") + "\r\n");
            }
            catch (Exception) { }
        }

        void InitTray()
        {
            tray = new NotifyIcon();
            try { tray.Icon = new Icon(Icon.ExtractAssociatedIcon(Application.ExecutablePath), SystemInformation.SmallIconSize); } catch (Exception) { tray.Icon = Icon ?? SystemIcons.Application; }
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
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(miQuit);
            menu.Opening += delegate { SyncMenu(); };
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
            if (tray == null || (!optNotify && !force)) return;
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
                if (!string.IsNullOrEmpty(path)) PostToPage("go:" + path);
            }
            catch (Exception) { }
        }

        void ShowFromTray()
        {
            try
            {
                SetMemoryLow(false);
                if (updatePending) { updatePending = false; var ignored = CheckForUpdateAsync(); }
                else { var ignored2 = CheckForUpdateAsync(true); }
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
            if (!trayTipShown && tray != null)
            {
                trayTipShown = true; SaveSettings();
                ShowToast("פורום אוצריא ממשיך לפעול ברקע", "ההתראות ימשיכו להגיע. לפתיחה לחץ על הסמל במגש, ולסגירה מלאה בחר \"יציאה\" בתפריט שלו.", "", true);
            }
        }

        void Quit() { quitting = true; Close(); }

        /* ---------------- מסגרת החלון כחלק מהממשק ---------------- */
        // החלון ללא מסגרת מערכת: סרגל הכותרת וכפתורי החלון (מימין לשמאל: סגירה, הגדלה, מזעור) מצוירים בממשק עצמו בצד שמאל.
        // הממשק שולח הודעות (גרירה, שינוי גודל, כפתורים) והחלון מבצע אותן.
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

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero) { m.Result = IntPtr.Zero; return; } // כל החלון הוא אזור הלקוח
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
        }

        static Icon MakeBadgeIcon(int n, int size)
        {
            string s = n > 99 ? "99+" : n.ToString();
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
                    float scale = 1f; using (Graphics g = CreateGraphics()) { scale = g.DpiX / 96f; }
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
            UpdateMaxBounds();
        }

        // כשמגדילים, החלון תופס רק את שטח העבודה (לא מכסה את שורת המשימות)
        void UpdateMaxBounds()
        {
            try
            {
                Screen sc = Screen.FromHandle(Handle);
                Rectangle wa = sc.WorkingArea, b = sc.Bounds;
                MaximizedBounds = new Rectangle(wa.X - b.X, wa.Y - b.Y, wa.Width, wa.Height);
            }
            catch (Exception) { }
        }

        protected override void OnLocationChanged(EventArgs e) { base.OnLocationChanged(e); if (WindowState == FormWindowState.Normal) UpdateMaxBounds(); }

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
                if (msg == "home") { inSettings = false; inAuth = false; web.CoreWebView2.Navigate(Entry); return; }
                if (msg == "ready") { SendWindowState(); SendConfig(); SendForeground(); }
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

        public MainForm(string selftestOut, bool startInBackground, EventWaitHandle showEvt)
        {
            FormBorderStyle = FormBorderStyle.None;
            selftest = selftestOut;
            background = startInBackground; startedHidden = startInBackground;
            showEvent = showEvt;
            baseDir = AppDomain.CurrentDomain.BaseDirectory;
            userDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Otzaria Forum");
            appDir = ChooseAppDir();
            Text = "פורום אוצריא";
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { } // הסמל מוטמע ב-exe (בלי קובץ icon.ico נפרד)
            BackColor = Color.FromArgb(248, 241, 234);
            MinimumSize = new Size(520, 600);
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            float scale = 1f; using (Graphics g = CreateGraphics()) { scale = g.DpiX / 96f; }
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
                    try { if (IsHandleCreated) BeginInvoke(new MethodInvoker(ShowFromTray)); } catch (Exception) { }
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

            web = new WebView2();
            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = BackColor;
            Controls.Add(web);

            KeyPreview = true;
            KeyDown += delegate (object s, KeyEventArgs e)
            {
                // יציאה ממסך ההתחברות של Google בחזרה לפורום
                if (e.KeyCode == Keys.Escape && (inAuth || inSettings) && web.CoreWebView2 != null) { inAuth = false; inSettings = false; web.CoreWebView2.Navigate(Entry); }
            };
            Load += async delegate { await InitAsync(); };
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
                SaveWindowBounds();
                if (tray != null) { tray.Visible = false; tray.Dispose(); tray = null; }
            };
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
            core.NavigationStarting += OnNavigationStarting;
            core.WebMessageReceived += OnWebMessage;
            core.NavigationCompleted += async delegate
            {
                try
                {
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
            // בהפעלה שקטה ברקע לא קופצים חלונות: בדיקת העדכון נדחית עד שהמשתמש פותח את החלון
            if (selftest == null) { if (startedHidden) updatePending = true; else { var ignored = CheckForUpdateAsync(); } StartUpdateTimer(); }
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

        /* ---------------- עדכון התוכנה ---------------- */
        // בכל הפעלה בודקים ב-GitHub Releases אם יצאה גרסה חדשה, ומציעים לעדכן. שגיאות רשת מתעלמים מהן בשקט.
        static string ApiUrl { get { return "https://api.github.com/repos/" + AppInfo.Repo + "/releases/latest"; } }
        static string ReleasePrefix { get { return "https://github.com/" + AppInfo.Repo + "/releases/download/"; } }

        static WebClient NewClient()
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | ServicePointManager.SecurityProtocol; // TLS 1.2
            var wc = new WebClient();
            wc.Encoding = Encoding.UTF8;
            wc.Headers[HttpRequestHeader.UserAgent] = "OtzariaForum/" + AppInfo.Version;
            return wc;
        }

        // periodic: בדיקה חוזרת בזמן שהתוכנה רצה (זמן קצר אחרי ההפעלה, אחת לכמה שעות ובכל חזרה מהמגש). הממשק מתעדכן בשקט;
        // עדכון מלא מוצע לכל היותר פעם ביום לכל גרסה, וכשהחלון מוסתר נשלחת התראה במקום לקפוץ עם חלון
        DateTime lastUpdateCheck = DateTime.MinValue;
        System.Windows.Forms.Timer updateTimer;
        string askedVersion, notifiedVersion;
        DateTime askedAt, notifiedAt;
        void StartUpdateTimer()
        {
            if (selftest != null || updateTimer != null) return;
            updateTimer = new System.Windows.Forms.Timer(); updateTimer.Interval = 5 * 60 * 1000; // בדיקה ראשונה אחרי 5 דקות (בהפעלה עם Windows אין בדיקה מיידית)
            updateTimer.Tick += delegate { updateTimer.Interval = 3 * 60 * 60 * 1000; var ignored = CheckForUpdateAsync(true); };
            updateTimer.Start();
        }
        async Task CheckForUpdateAsync(bool periodic = false)
        {
            try
            {
                if (periodic && (DateTime.UtcNow - lastUpdateCheck).TotalMinutes < 30) return;
                lastUpdateCheck = DateTime.UtcNow;
                await Task.Delay(periodic ? 100 : 4000); // לא מפריעים לטעינה הראשונית
                string json = await Task.Run(() =>
                {
                    try { using (WebClient wc = NewClient()) { return wc.DownloadString(ApiUrl); } }
                    catch (Exception) { return null; }
                });
                if (json == null) return;
                Match tag = Regex.Match(json, "\"tag_name\"\\s*:\\s*\"v?([0-9][0-9.]*)\"");
                Match asset = Regex.Match(json, "\"browser_download_url\"\\s*:\\s*\"([^\"]+OtzariaForum-Setup\\.exe)\"");
                Match uiAsset = Regex.Match(json, "\"browser_download_url\"\\s*:\\s*\"([^\"]+OtzariaForum-UI\\.zip)\"");
                Version latest, current;
                if (!tag.Success || !Version.TryParse(tag.Groups[1].Value, out latest) || !Version.TryParse(AppInfo.Version, out current)) return;
                Version shown = current, ui = ActiveUiVersion();
                if (ui != null && ui > shown) shown = ui;
                if (latest <= shown) return;
                // עדכון ממשק בלבד: קובץ קטן שמחליף את תיקיית הממשק בלי להתקין ובלי לסגור (כל עוד אינו דורש גרסת מעטפת חדשה יותר)
                if (uiAsset.Success && uiSkipVersion != latest.ToString() && uiAsset.Groups[1].Value.StartsWith(ReleasePrefix, StringComparison.OrdinalIgnoreCase))
                {
                    if (await TryUiUpdateAsync(uiAsset.Groups[1].Value, latest, current)) return;
                }
                if (!asset.Success || latest <= current) return;
                string url = asset.Groups[1].Value;
                if (!url.StartsWith(ReleasePrefix, StringComparison.OrdinalIgnoreCase)) return; // מורידים רק מהמאגר שלנו
                string newVer = latest.ToString();
                if (periodic)
                {
                    if (newVer == askedVersion && (DateTime.UtcNow - askedAt).TotalHours < 24) return; // כבר הוצע היום
                    if (!Visible || WindowState == FormWindowState.Minimized)
                    {
                        updatePending = true; // העדכון יוצע כשהמשתמש יפתח את התוכנה (גם בלחיצה על ההתראה)
                        if (newVer != notifiedVersion || (DateTime.UtcNow - notifiedAt).TotalHours >= 24)
                        {
                            notifiedVersion = newVer; notifiedAt = DateTime.UtcNow;
                            ShowToast("יצאה גרסה חדשה", "גרסה " + newVer + " של פורום אוצריא מוכנה להתקנה. לחץ כאן לעדכון.", "", false);
                        }
                        return;
                    }
                }
                askedVersion = newVer; askedAt = DateTime.UtcNow;
                if (!await AskUpdateAsync(latest, current)) return;
                await DownloadAndInstallAsync(url);
            }
            catch (Exception) { }
        }

        // ---- עדכון ממשק בלי להחליף את ה-exe ----
        // הממשק המעודכן נשמר ב-%LOCALAPPDATA%\Otzaria Forum\ui\<גרסה>, והקובץ current.txt מצביע עליו.
        // משתמשים בו רק אם הגרסה שלו חדשה מגרסת ה-exe והוא לא דורש מעטפת חדשה יותר (minHost ב-ui.json).
        string UiRoot { get { return Path.Combine(userDir, "ui"); } }
        static bool ReadUiMeta(string json, out Version v, out Version minHost)
        {
            v = null; minHost = null;
            Match mv = Regex.Match(json, "\"version\"\\s*:\\s*\"([0-9][0-9.]*)\""), mm = Regex.Match(json, "\"minHost\"\\s*:\\s*\"([0-9][0-9.]*)\"");
            return mv.Success && mm.Success && Version.TryParse(mv.Groups[1].Value, out v) && Version.TryParse(mm.Groups[1].Value, out minHost);
        }
        string ChooseAppDir()
        {
            string def = Path.Combine(baseDir, "app");
            try
            {
                string ptr = Path.Combine(UiRoot, "current.txt");
                if (!File.Exists(ptr)) return def;
                string name = File.ReadAllText(ptr).Trim();
                if (!Regex.IsMatch(name, "^[0-9][0-9.]*$")) return def;
                string dir = Path.Combine(UiRoot, name), meta = Path.Combine(dir, "ui.json");
                Version v, min, exe;
                if (File.Exists(meta) && File.Exists(Path.Combine(dir, "index.html")) && ReadUiMeta(File.ReadAllText(meta, Encoding.UTF8), out v, out min)
                    && Version.TryParse(AppInfo.Version, out exe) && v > exe && min <= exe)
                {
                    CleanOldUi(name);
                    return dir;
                }
            }
            catch (Exception) { }
            return def;
        }
        Version ActiveUiVersion()
        {
            try
            {
                if (Path.GetFullPath(appDir).TrimEnd('\\') == Path.GetFullPath(Path.Combine(baseDir, "app")).TrimEnd('\\')) return null;
                Version v, min;
                return ReadUiMeta(File.ReadAllText(Path.Combine(appDir, "ui.json"), Encoding.UTF8), out v, out min) ? v : null;
            }
            catch (Exception) { return null; }
        }
        void CleanOldUi(string keep)
        {
            try { foreach (string d in Directory.GetDirectories(UiRoot)) if (!string.Equals(Path.GetFileName(d), keep, StringComparison.OrdinalIgnoreCase)) { try { Directory.Delete(d, true); } catch (Exception) { } } }
            catch (Exception) { }
        }
        // גרסת ממשק שהורדה ונדחתה (למשל דורשת מעטפת חדשה): לא מורידים אותה שוב בכל בדיקה תקופתית באותה הפעלה
        string uiSkipVersion;
        async Task<bool> TryUiUpdateAsync(string url, Version latest, Version exe)
        {
            try
            {
                byte[] zip = await Task.Run(() =>
                {
                    try { using (WebClient wc = NewClient()) { return wc.DownloadData(url); } } catch (Exception) { return null; }
                });
                if (zip == null || zip.Length < 1024 || zip.Length > 8 * 1024 * 1024) return false;
                string ver = latest.ToString(), dir = Path.Combine(UiRoot, ver), tmp = Path.Combine(UiRoot, "tmp-" + ver);
                bool ok = await Task.Run(() =>
                {
                    try
                    {
                        if (Directory.Exists(tmp)) Directory.Delete(tmp, true);
                        Directory.CreateDirectory(tmp);
                        using (ZipArchive za = new ZipArchive(new MemoryStream(zip), ZipArchiveMode.Read))
                        {
                            ZipArchiveEntry me = za.GetEntry("ui.json");
                            if (me == null) return false;
                            Version v, min;
                            string meta; using (StreamReader sr = new StreamReader(me.Open(), Encoding.UTF8)) { meta = sr.ReadToEnd(); }
                            if (!ReadUiMeta(meta, out v, out min) || v != latest || min > exe) return false; // דורש מעטפת חדשה: צריך עדכון מלא
                            foreach (ZipArchiveEntry en in za.Entries)
                            {
                                if (en.Length == 0 || en.FullName.IndexOfAny(new char[] { '/', '\\', ':' }) >= 0) continue; // קבצים שטוחים בלבד
                                string ext = Path.GetExtension(en.Name).ToLowerInvariant();
                                if (ext != ".html" && ext != ".js" && ext != ".css" && ext != ".json" && ext != ".svg" && ext != ".png") continue;
                                if (en.Length > 4 * 1024 * 1024) return false;
                                en.ExtractToFile(Path.Combine(tmp, en.Name), true);
                            }
                        }
                        foreach (string must in new string[] { "index.html", "app.js", "app.css", "ui.json" }) if (!File.Exists(Path.Combine(tmp, must))) return false;
                        if (Directory.Exists(dir)) Directory.Delete(dir, true);
                        Directory.Move(tmp, dir);
                        File.WriteAllText(Path.Combine(UiRoot, "current.txt"), ver);
                        return true;
                    }
                    catch (Exception) { return false; }
                });
                if (!ok) { uiSkipVersion = ver; try { if (Directory.Exists(tmp)) Directory.Delete(tmp, true); } catch (Exception) { } return false; }
                appDir = dir;
                CleanOldUi(ver);
                // חלון מוסתר: טוענים מחדש מיד. חלון פתוח: לא קוטעים את המשתמש, מודיעים לו (או שייטען בפעם הבאה)
                if (!Visible) { try { web.CoreWebView2.Reload(); } catch (Exception) { uiStale = true; } }
                else if (WindowState == FormWindowState.Minimized) uiStale = true;
                else PostToPage("uiupdated");
                return true;
            }
            catch (Exception) { return false; }
        }

        // ---- חלון "עדכון זמין" בעיצוב התוכנה ----
        // המארח שולח לממשק upd:ask:<חדשה>|<נוכחית>, הממשק מציג חלון ומשיב upd:ack (הוצג) ואז upd:yes או upd:no.
        // אם הממשק לא אישר תוך 3 שניות (למשל לא נטען), נופלים לחלון Windows רגיל.
        TaskCompletionSource<bool> updAck;
        TaskCompletionSource<string> updAnswer;
        bool updUi;
        async Task<bool> AskUpdateAsync(Version latest, Version current)
        {
            updUi = false;
            updAck = new TaskCompletionSource<bool>(); updAnswer = new TaskCompletionSource<string>();
            PostToPage("upd:ask:" + latest + "|" + current);
            Task first = await Task.WhenAny(updAck.Task, Task.Delay(3000));
            if (first == updAck.Task) { updUi = true; return (await updAnswer.Task) == "yes"; }
            DialogResult r = MessageBox.Show(
                "יצאה גרסה חדשה של פורום אוצריא: " + latest + " (הגרסה שלך: " + current + ").\r\n\r\nלעדכן עכשיו? האפליקציה תיסגר ותיפתח מחדש בגרסה החדשה.",
                "עדכון זמין", MessageBoxButtons.YesNo, MessageBoxIcon.Information, MessageBoxDefaultButton.Button1,
                MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
            return r == DialogResult.Yes;
        }
        void UpdateFailed(string msg)
        {
            if (updUi) { PostToPage("upd:err:" + (msg ?? "").Replace("\r", " ").Replace("\n", " ")); return; }
            if (MessageBox.Show("הורדת העדכון נכשלה:\r\n" + msg + "\r\n\r\nלפתוח את דף ההורדה בדפדפן?", "פורום אוצריא",
                MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button1,
                MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign) == DialogResult.Yes)
                OpenExternal("https://github.com/" + AppInfo.Repo + "/releases/latest");
        }

        async Task DownloadAndInstallAsync(string url)
        {
            string title = Text;
            string dir = Path.Combine(Path.GetTempPath(), "OtzariaForum-Update");
            string file = Path.Combine(dir, "OtzariaForum-Setup.exe");
            try
            {
                Directory.CreateDirectory(dir);
                if (!updUi) { Text = "מוריד עדכון..."; UseWaitCursor = true; }
                int lastPct = -1;
                using (WebClient wc = NewClient())
                {
                    wc.DownloadProgressChanged += delegate (object s2, DownloadProgressChangedEventArgs e2)
                    {
                        if (updUi && e2.ProgressPercentage != lastPct) { lastPct = e2.ProgressPercentage; PostToPage("upd:prog:" + lastPct); }
                    };
                    await wc.DownloadFileTaskAsync(new Uri(url), file);
                }
                if (new FileInfo(file).Length < 100 * 1024) throw new IOException("הקובץ שהורד אינו תקין");
            }
            catch (Exception ex)
            {
                UseWaitCursor = false; Text = title;
                UpdateFailed(ex.Message);
                return;
            }
            UseWaitCursor = false;
            try
            {
                PostToPage("upd:install");
                var psi = new ProcessStartInfo(file, "/update");
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception ex)
            {
                Text = title;
                UpdateFailed("לא ניתן להפעיל את העדכון: " + ex.Message);
                return;
            }
            Quit(); // ההתקנה השקטה תתקין ותפתח את האפליקציה מחדש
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

        // הורדת קובץ בחלון של התוכנה. BeginInvoke: אסור ליצור דפדפן פנימי מתוך אירוע של הדפדפן
        void DownloadInApp(string url)
        {
            BeginInvoke(new MethodInvoker(delegate { DownloadForm.Start(env, url, this, PostToPage, delegate { return !inSettings; }); }));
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
