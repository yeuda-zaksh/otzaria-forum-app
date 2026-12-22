// הורדת קבצים בתוך התוכנה: חלון קטן עם דפדפן פנימי שחולק את ההתחברות עם החלון הראשי.
// אם הקישור מוביל לקובץ מוצגת התקדמות ההורדה; אם מתקבל דף (בדיקת סינון, חסימה, תצוגת PDF) הוא מוצג בחלון.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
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

        readonly CoreWebView2Environment env;
        readonly string url;
        WebView2 web;
        Panel panel;
        Label label;
        ProgressBar bar;
        Button openBtn, folderBtn, closeBtn;
        CoreWebView2DownloadOperation op;
        string file;
        bool downloading, finished, pageShown;

        public DownloadForm(CoreWebView2Environment env, string url, Icon icon)
        {
            this.env = env;
            this.url = url;
            Text = "הורדה - פורום אוצריא";
            if (icon != null) Icon = icon;
            RightToLeft = RightToLeft.Yes;
            RightToLeftLayout = true;
            float scale; using (Graphics g = CreateGraphics()) { scale = g.DpiX / 96f; }
            Font = new Font("Segoe UI", 10f);
            BackColor = Color.FromArgb(248, 241, 234);
            ClientSize = new Size((int)(460 * scale), (int)(150 * scale));
            StartPosition = FormStartPosition.CenterScreen;

            panel = new Panel(); panel.Dock = DockStyle.Fill; panel.Padding = new Padding((int)(16 * scale));
            label = new Label(); label.Dock = DockStyle.Top; label.Height = (int)(52 * scale); label.AutoEllipsis = true; label.Text = "מתחיל בהורדה…";
            bar = new ProgressBar(); bar.Dock = DockStyle.Top; bar.Height = (int)(18 * scale); bar.Style = ProgressBarStyle.Marquee;
            FlowLayoutPanel buttons = new FlowLayoutPanel(); buttons.Dock = DockStyle.Bottom; buttons.Height = (int)(38 * scale);
            openBtn = MakeButton("פתח את הקובץ", buttons); openBtn.Visible = false;
            folderBtn = MakeButton("הצג בתיקייה", buttons); folderBtn.Visible = false;
            closeBtn = MakeButton("ביטול", buttons);
            openBtn.Click += delegate { Run(file, null); };
            folderBtn.Click += delegate { Run("explorer.exe", "/select,\"" + file + "\""); };
            closeBtn.Click += delegate { Close(); };
            // סדר ההוספה קובע את סדר העגינה: האחרון שנוסף נמצא למעלה
            panel.Controls.Add(bar); panel.Controls.Add(label); panel.Controls.Add(buttons);

            web = new WebView2(); web.Dock = DockStyle.Fill; web.DefaultBackgroundColor = BackColor; web.Visible = false;
            Controls.Add(panel); Controls.Add(web);

            Load += async delegate { await InitAsync(); };
            FormClosing += delegate (object s, FormClosingEventArgs e)
            {
                if (!downloading || finished) return;
                if (e.CloseReason == CloseReason.UserClosing && MessageBox.Show(this, "ההורדה עדיין לא הסתיימה. לבטל אותה?", "הורדה",
                    MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2,
                    MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign) != DialogResult.Yes) { e.Cancel = true; return; }
                if (!finished) { try { op.Cancel(); } catch (Exception) { } }
            };
            FormClosed += delegate { web.Dispose(); };
        }

        static Button MakeButton(string text, Control parent)
        {
            Button b = new Button(); b.Text = text; b.AutoSize = true; b.FlatStyle = FlatStyle.System;
            parent.Controls.Add(b);
            return b;
        }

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
                    if (!downloading) ShowPage();
                };
                core.Navigate(url);
            }
            catch (Exception ex)
            {
                if (IsDisposed) return;
                bar.Visible = false;
                label.Text = "ההורדה נכשלה: " + ex.Message;
                closeBtn.Text = "סגירה";
            }
        }

        void ShowPage()
        {
            if (IsDisposed || pageShown) return;
            pageShown = true;
            float scale; using (Graphics g = CreateGraphics()) { scale = g.DpiX / 96f; }
            Rectangle wa = Screen.FromControl(this).WorkingArea;
            Size = new Size(Math.Min((int)(900 * scale), wa.Width - 40), Math.Min((int)(700 * scale), wa.Height - 40));
            Location = new Point(wa.Left + (wa.Width - Width) / 2, wa.Top + (wa.Height - Height) / 2);
            panel.Visible = false;
            web.Visible = true;
        }

        void OnDownloadStarting(object sender, CoreWebView2DownloadStartingEventArgs e)
        {
            e.Handled = true; // בלי חלונית ההורדות של הדפדפן: ההתקדמות מוצגת כאן
            if (downloading && !finished) { e.Cancel = true; return; }
            op = e.DownloadOperation;
            file = e.ResultFilePath; // תיקיית ההורדות, עם שם שלא דורס קובץ קיים
            downloading = true; finished = false;
            if (pageShown)
            {
                pageShown = false;
                float scale; using (Graphics g = CreateGraphics()) { scale = g.DpiX / 96f; }
                ClientSize = new Size((int)(460 * scale), (int)(150 * scale));
            }
            web.Visible = false; panel.Visible = true;
            openBtn.Visible = false; folderBtn.Visible = false; closeBtn.Text = "ביטול";
            bar.Visible = true;
            UpdateProgress();
            op.BytesReceivedChanged += delegate { UpdateProgress(); };
            op.StateChanged += delegate { UpdateState(); };
        }

        void UpdateProgress()
        {
            if (IsDisposed || finished) return;
            long got = Convert.ToInt64((object)op.BytesReceived), total = Convert.ToInt64((object)op.TotalBytesToReceive ?? 0L);
            string size = (got / 1048576.0).ToString("0.0") + " MB";
            if (total > 0)
            {
                bar.Style = ProgressBarStyle.Continuous;
                bar.Value = (int)Math.Max(0, Math.Min(100, got * 100 / total));
                size += " מתוך " + (total / 1048576.0).ToString("0.0") + " MB";
            }
            else bar.Style = ProgressBarStyle.Marquee;
            label.Text = Path.GetFileName(file) + "\n" + size;
        }

        void UpdateState()
        {
            if (IsDisposed || op.State == CoreWebView2DownloadState.InProgress) return;
            finished = true;
            bar.Visible = false;
            closeBtn.Text = "סגירה";
            if (op.State == CoreWebView2DownloadState.Completed)
            {
                label.Text = Path.GetFileName(file) + "\nההורדה הסתיימה. הקובץ נשמר בתיקיית ההורדות.";
                openBtn.Visible = true; folderBtn.Visible = true;
            }
            else label.Text = Path.GetFileName(file) + "\nההורדה נכשלה.";
        }
    }
}
