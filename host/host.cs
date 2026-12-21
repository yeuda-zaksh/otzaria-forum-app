// פורום אוצריא - אפליקציית שולחן עבודה (WebView2)
// טוענת את ממשק האפליקציה מהדיסק תחת https://otzaria.org/forum/__app/ ואת כל השאר (API, תמונות, גופנים) מהפורום החי,
// כך שההתחברות והעוגיות פועלות על אותו origin. מקמפלים עם C# 5.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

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
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (args[i] == "--selftest") selftest = args[i + 1];
            }
            bool created;
            var mutex = new System.Threading.Mutex(true, selftest == null ? "OtzariaForumApp_v1" : "OtzariaForumApp_selftest", out created);
            if (!created) return; // כבר רץ
            Application.Run(new MainForm(selftest));
            GC.KeepAlive(mutex);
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

        /* ---------------- מסגרת החלון כחלק מהממשק ---------------- */
        // החלון ללא מסגרת מערכת: סרגל הכותרת וכפתורי החלון (מימין לשמאל: סגירה, הגדלה, מזעור) מצוירים בממשק עצמו בצד שמאל.
        // הממשק שולח הודעות (גרירה, שינוי גודל, כפתורים) והחלון מבצע אותן.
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
            base.WndProc(ref m);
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
        }

        void SendWindowState()
        {
            try { if (web != null && web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsString(WindowState == FormWindowState.Maximized ? "max" : "normal"); } catch (Exception) { }
        }

        void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                if (e.Source == null || !e.Source.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase)) return; // רק מהממשק שלנו
                string msg = e.TryGetWebMessageAsString();
                if (msg == "ready") SendWindowState();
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

        public MainForm(string selftestOut)
        {
            FormBorderStyle = FormBorderStyle.None;
            selftest = selftestOut;
            baseDir = AppDomain.CurrentDomain.BaseDirectory;
            appDir = Path.Combine(baseDir, "app");
            userDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Otzaria Forum");
            Text = "פורום אוצריא";
            try { Icon = new Icon(Path.Combine(baseDir, "icon.ico")); } catch (Exception) { }
            BackColor = Color.FromArgb(248, 241, 234);
            MinimumSize = new Size(520, 600);
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            float scale = 1f; using (Graphics g = CreateGraphics()) { scale = g.DpiX / 96f; }
            Size = new Size(Math.Min((int)(1240 * scale), wa.Width - 40), Math.Min((int)(820 * scale), wa.Height - 40));
            StartPosition = FormStartPosition.CenterScreen;
            LoadWindowBounds();

            web = new WebView2();
            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = BackColor;
            Controls.Add(web);

            KeyPreview = true;
            KeyDown += delegate (object s, KeyEventArgs e)
            {
                // יציאה ממסך ההתחברות של Google בחזרה לפורום
                if (e.KeyCode == Keys.Escape && inAuth && web.CoreWebView2 != null) { inAuth = false; web.CoreWebView2.Navigate(Entry); }
            };
            Load += async delegate { await InitAsync(); };
            FormClosing += delegate { SaveWindowBounds(); };
        }

        async Task InitAsync()
        {
            try
            {
                Directory.CreateDirectory(Path.Combine(userDir, "WebView2"));
                env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(userDir, "WebView2"), null);
                await web.EnsureCoreWebView2Async(env);
            }
            catch (Exception ex)
            {
                var r = MessageBox.Show(
                    "לא ניתן להפעיל את רכיב WebView2 הדרוש לאפליקציה.\r\nאפשר להתקין אותו בחינם מאתר מיקרוסופט.\r\n\r\nלפתוח את דף ההורדה?\r\n\r\n" + ex.Message,
                    "פורום אוצריא", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button1,
                    MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
                if (r == DialogResult.Yes) OpenExternal(WebView2Download);
                Close();
                return;
            }

            CoreWebView2 core = web.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.AddWebResourceRequestedFilter(Prefix + "*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += OnResource;
            core.NavigationStarting += OnNavigationStarting;
            core.WebMessageReceived += OnWebMessage;
            core.NewWindowRequested += delegate (object s, CoreWebView2NewWindowRequestedEventArgs e)
            {
                e.Handled = true;
                OpenExternal(e.Uri);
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
            core.Navigate(Entry);
            if (selftest == null) { var ignored = CheckForUpdateAsync(); }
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

        async Task CheckForUpdateAsync()
        {
            try
            {
                await Task.Delay(4000); // לא מפריעים לטעינה הראשונית
                string json = await Task.Run(() =>
                {
                    try { using (WebClient wc = NewClient()) { return wc.DownloadString(ApiUrl); } }
                    catch (Exception) { return null; }
                });
                if (json == null) return;
                Match tag = Regex.Match(json, "\"tag_name\"\\s*:\\s*\"v?([0-9][0-9.]*)\"");
                Match asset = Regex.Match(json, "\"browser_download_url\"\\s*:\\s*\"([^\"]+OtzariaForum-Setup\\.exe)\"");
                if (!tag.Success || !asset.Success) return;
                Version latest, current;
                if (!Version.TryParse(tag.Groups[1].Value, out latest) || !Version.TryParse(AppInfo.Version, out current) || latest <= current) return;
                string url = asset.Groups[1].Value;
                if (!url.StartsWith(ReleasePrefix, StringComparison.OrdinalIgnoreCase)) return; // מורידים רק מהמאגר שלנו
                DialogResult r = MessageBox.Show(
                    "יצאה גרסה חדשה של פורום אוצריא: " + latest + " (הגרסה שלך: " + current + ").\r\n\r\nלעדכן עכשיו? האפליקציה תיסגר ותיפתח מחדש.",
                    "עדכון זמין", MessageBoxButtons.YesNo, MessageBoxIcon.Information, MessageBoxDefaultButton.Button1,
                    MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
                if (r != DialogResult.Yes) return;
                await DownloadAndInstallAsync(url);
            }
            catch (Exception) { }
        }

        async Task DownloadAndInstallAsync(string url)
        {
            string title = Text;
            string dir = Path.Combine(Path.GetTempPath(), "OtzariaForum-Update");
            string file = Path.Combine(dir, "OtzariaForum-Setup.exe");
            try
            {
                Directory.CreateDirectory(dir);
                Text = "מוריד עדכון...";
                UseWaitCursor = true;
                await Task.Run(() => { using (WebClient wc = NewClient()) { wc.DownloadFile(url, file); } });
                if (new FileInfo(file).Length < 100 * 1024) throw new IOException("הקובץ שהורד אינו תקין");
            }
            catch (Exception ex)
            {
                UseWaitCursor = false; Text = title;
                if (MessageBox.Show("הורדת העדכון נכשלה:\r\n" + ex.Message + "\r\n\r\nלפתוח את דף ההורדה בדפדפן?", "פורום אוצריא",
                    MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button1,
                    MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign) == DialogResult.Yes)
                    OpenExternal("https://github.com/" + AppInfo.Repo + "/releases/latest");
                return;
            }
            UseWaitCursor = false;
            try
            {
                var psi = new ProcessStartInfo(file, "/update");
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception ex)
            {
                Text = title;
                MessageBox.Show("לא ניתן להפעיל את העדכון:\r\n" + ex.Message, "פורום אוצריא", MessageBoxButtons.OK, MessageBoxIcon.Error,
                    MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
                return;
            }
            Close(); // ההתקנה השקטה תתקין ותפתח את האפליקציה מחדש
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
            if (u.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase)) { inAuth = false; return; }
            if (u.StartsWith("about:", StringComparison.OrdinalIgnoreCase) || u.StartsWith("blob:", StringComparison.OrdinalIgnoreCase) || u.StartsWith("data:", StringComparison.OrdinalIgnoreCase)) return;
            Uri uri;
            if (Uri.TryCreate(u, UriKind.Absolute, out uri))
            {
                string host = uri.Host.ToLowerInvariant();
                bool otz = host == "otzaria.org" || host == "www.otzaria.org";
                string path = uri.AbsolutePath;
                if (otz && path.StartsWith("/forum/auth/", StringComparison.OrdinalIgnoreCase)) { inAuth = true; return; }
                if (inAuth && IsGoogleHost(host)) return;
                if (inAuth && otz && path.StartsWith("/forum", StringComparison.OrdinalIgnoreCase))
                {
                    // סיום ההתחברות: חוזרים לממשק של האפליקציה (העוגיה כבר נשמרה)
                    e.Cancel = true; inAuth = false;
                    web.CoreWebView2.Navigate(Entry);
                    return;
                }
            }
            e.Cancel = true;
            OpenExternal(u);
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
