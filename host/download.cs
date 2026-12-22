// הורדת קבצים בתוך התוכנה. ההורדה רצה בדפדפן פנימי נסתר שחולק את ההתחברות עם החלון הראשי,
// וההתקדמות מוצגת בחלון של הממשק עצמו (הודעות dl: אל app.js). רק אם מתקבל דף במקום קובץ
// (בדיקת סינון, חסימה, תצוגת PDF) החלון הנסתר מוצג: בלי מסגרת של Windows, בצבעי הממשק.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace OtzariaForum
{
    class DownloadForm : Form
    {
        const string FileTypes = @"\.(zip|rar|7z|tar|gz|exe|msi|msix|apk|iso|pdf|docx?|xlsx?|pptx?|odt|rtf|txt|csv|json|xml|db|sqlite|epub|mp3|m4a|wav|mp4|dll|bat|ps1|patch|dmg|appimage|deb)$";

        // האם הקישור מוביל לקובץ: קובץ שהועלה לפורום, או כתובת שמסתיימת בסיומת של קובץ
        public static bool IsFileLink(string url)
        {
            Uri u;
            if (!Uri.TryCreate(url ?? "", UriKind.Absolute, out u) || (u.Scheme != "http" && u.Scheme != "https")) return false;
            string host = u.Host.ToLowerInvariant(), path = u.AbsolutePath;
            if ((host == "otzaria.org" || host == "www.otzaria.org") && path.StartsWith("/forum/assets/uploads/files/", StringComparison.OrdinalIgnoreCase)) return true;
            if (host == "github.com" && path.IndexOf("/blob/", StringComparison.OrdinalIgnoreCase) >= 0) return false; // דף תצוגה, לא הקובץ עצמו
            return Regex.IsMatch(path, FileTypes, RegexOptions.IgnoreCase);
        }

        // צבעי הפס העליון לפי ערכת הצבעים של הממשק (הממשק שולח אותם כשמתחילה הורדה)
        public static Color BarColor = Color.FromArgb(246, 233, 220), InkColor = Color.FromArgb(58, 38, 16);

        static int lastId;
        static readonly Dictionary<int, DownloadForm> active = new Dictionary<int, DownloadForm>();
        static readonly Dictionary<int, string> saved = new Dictionary<int, string>(); // קבצים שירדו, ל"פתח" ו"הצג בתיקייה"

        public static void Start(CoreWebView2Environment env, string url, Form main, Action<string> post, Func<bool> canShowDialog)
        {
            var f = new DownloadForm(env, url, main, post, canShowDialog);
            active[f.id] = f;
            f.Send("start", -1, "");
            f.Show();
        }

        // פקודות מהממשק: dl:cancel:N, dl:open:N, dl:folder:N, dl:theme:#bar,#ink
        public static void Command(string msg)
        {
            string[] p = msg.Split(':');
            if (p.Length < 3) return;
            if (p[1] == "theme")
            {
                string[] c = p[2].Split(',');
                if (c.Length == 2) { BarColor = ColorTranslator.FromHtml(c[0]); InkColor = ColorTranslator.FromHtml(c[1]); }
                return;
            }
            int n; if (!int.TryParse(p[2], out n)) return;
            DownloadForm f; string file;
            if (p[1] == "cancel") { if (active.TryGetValue(n, out f)) f.Close(); }
            else if (!saved.TryGetValue(n, out file)) return;
            else if (p[1] == "open") Run(file, null);
            else if (p[1] == "folder") ShowInFolder(file);
        }

        static void ShowInFolder(string file) { Run("explorer.exe", "/select,\"" + file + "\""); }

        static void Run(string exe, string args)
        {
            try
            {
                var psi = new ProcessStartInfo(exe);
                if (args != null) psi.Arguments = args;
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception) { }
        }

        [DllImport("user32.dll")] static extern bool ReleaseCapture();
        [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        readonly int id;
        readonly CoreWebView2Environment env;
        readonly string url;
        readonly Form main;
        readonly Action<string> post;
        readonly Func<bool> canShowDialog;
        WebView2 web;
        Panel bar;
        Label title;
        Button x;
        CoreWebView2DownloadOperation op;
        string file, name;
        bool finished, pageShown;

        DownloadForm(CoreWebView2Environment env, string url, Form main, Action<string> post, Func<bool> canShowDialog)
        {
            this.env = env;
            this.url = url;
            this.main = main;
            this.post = post;
            this.canShowDialog = canShowDialog;
            id = ++lastId;
            try { name = Path.GetFileName(Uri.UnescapeDataString(new Uri(url).AbsolutePath)); } catch (Exception) { }
            if (string.IsNullOrEmpty(name)) name = "קובץ";

            // עד שמתברר אם צריך להציג דף, החלון נמצא מחוץ למסך
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(-32000, -32000);
            Size = new Size(900, 700);
            Padding = new Padding(1);
            RightToLeft = RightToLeft.Yes;
            Font = new Font("Segoe UI", 10f, FontStyle.Bold);

            web = new WebView2(); web.Dock = DockStyle.Fill;
            bar = new Panel(); bar.Dock = DockStyle.Top; bar.Height = 44;
            title = new Label(); title.Dock = DockStyle.Fill; title.TextAlign = ContentAlignment.MiddleLeft; title.Padding = new Padding(12, 0, 12, 0);
            title.Text = "הורדה"; title.AutoEllipsis = true;
            title.MouseDown += delegate (object s, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left) { ReleaseCapture(); SendMessage(Handle, 0xA1 /* WM_NCLBUTTONDOWN */, (IntPtr)2 /* HTCAPTION */, IntPtr.Zero); }
            };
            x = new Button(); x.Text = "✕"; x.Dock = DockStyle.Left; x.Width = 46; x.FlatStyle = FlatStyle.Flat; x.FlatAppearance.BorderSize = 0; x.TabStop = false;
            x.Click += delegate { Close(); };
            bar.Controls.Add(title); bar.Controls.Add(x);
            Controls.Add(web); Controls.Add(bar);

            Load += async delegate { await InitAsync(); };
            FormClosing += delegate
            {
                if (op != null && !finished) { finished = true; try { op.Cancel(); } catch (Exception) { } }
            };
            FormClosed += delegate { active.Remove(id); web.Dispose(); };
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        void Send(string state, int percent, string size)
        {
            post("dl:" + id + "|" + state + "|" + percent + "|" + size + "|" + name);
        }

        async Task InitAsync()
        {
            try
            {
                await web.EnsureCoreWebView2Async(env);
                CoreWebView2 core = web.CoreWebView2;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.DownloadStarting += OnDownloadStarting;
                core.NewWindowRequested += delegate (object s, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; core.Navigate(e.Uri); };
                core.NavigationCompleted += async delegate
                {
                    // מעבר להורדה מסתיים גם הוא כ"ניווט", לכן ממתינים רגע לפני שמציגים דף
                    await Task.Delay(800);
                    if (op == null) ShowPage();
                };
                core.Navigate(url);
            }
            catch (Exception)
            {
                if (IsDisposed) return;
                Send("fail", -1, "");
                Close();
            }
        }

        void ShowPage()
        {
            if (IsDisposed || pageShown) return;
            pageShown = true;
            Send("page", -1, "");
            BackColor = bar.BackColor = title.BackColor = x.BackColor = BarColor;
            title.ForeColor = x.ForeColor = InkColor;
            float scale; using (Graphics g = CreateGraphics()) { scale = g.DpiX / 96f; }
            Rectangle wa = Screen.FromControl(main).WorkingArea;
            Size = new Size(Math.Min((int)(900 * scale), wa.Width - 40), Math.Min((int)(700 * scale), wa.Height - 40));
            Location = new Point(wa.Left + (wa.Width - Width) / 2, wa.Top + (wa.Height - Height) / 2);
            Owner = main;
            Activate();
        }

        void OnDownloadStarting(object sender, CoreWebView2DownloadStartingEventArgs e)
        {
            e.Handled = true; // בלי חלונית ההורדות של הדפדפן: ההתקדמות מוצגת בממשק
            if (op != null) { e.Cancel = true; return; }
            op = e.DownloadOperation;
            file = e.ResultFilePath; // תיקיית ההורדות, עם שם שלא דורס קובץ קיים
            name = Path.GetFileName(file);
            if (pageShown) { Owner = null; Location = new Point(-32000, -32000); Send("start", -1, ""); }
            UpdateProgress();
            op.BytesReceivedChanged += delegate { UpdateProgress(); };
            op.StateChanged += delegate { UpdateState(); };
        }

        // בידוד כיווניות: בלעדיו "12.8 MB" מתערבב בתוך משפט בעברית
        static string Ltr(long bytes) { return "\u2066" + (bytes / 1048576.0).ToString("0.0") + " MB\u2069"; }

        void UpdateProgress()
        {
            if (IsDisposed || finished) return;
            long got = Convert.ToInt64((object)op.BytesReceived), total = Convert.ToInt64((object)op.TotalBytesToReceive ?? 0L);
            string size = Ltr(got);
            int percent = -1;
            if (total > 0)
            {
                percent = (int)Math.Max(0, Math.Min(100, got * 100 / total));
                size += " מתוך " + Ltr(total);
            }
            Send("run", percent, size);
        }

        void UpdateState()
        {
            if (IsDisposed || finished || op.State == CoreWebView2DownloadState.InProgress) return;
            finished = true;
            if (op.State == CoreWebView2DownloadState.Completed)
            {
                saved[id] = file;
                Send("done", 100, "");
                if (!canShowDialog()) ShowInFolder(file); // בדף ההגדרות של הפורום אין את חלון הממשק
            }
            else Send("fail", -1, "");
            BeginInvoke(new MethodInvoker(Close));
        }
    }
}
