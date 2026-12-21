// פורום אוצריא - אפליקציית שולחן עבודה (WebView2)
// טוענת את ממשק האפליקציה מהדיסק תחת https://otzaria.org/forum/__app/ ואת כל השאר (API, תמונות, גופנים) מהפורום החי,
// כך שההתחברות והעוגיות פועלות על אותו origin. מקמפלים עם C# 5.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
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

        public MainForm(string selftestOut)
        {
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
