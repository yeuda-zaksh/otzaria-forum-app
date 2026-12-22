// תוכנית התקנה והסרה של "פורום אוצריא". קובץ אחד: מכיל את האפליקציה (payload.zip) כמשאב מוטמע.
// התקנה לכל משתמש בנפרד (ללא הרשאות מנהל), ורישום ב"אפליקציות מותקנות".
// דגלים:  /S התקנה שקטה   /uninstall הסרה   /uninstall /S הסרה שקטה   /noautostart (עם /S) בלי הפעלה עם Windows
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

namespace OtzariaSetup
{
    static class Core
    {
        public const string AppName = "פורום אוצריא";
        public const string ExeName = "OtzariaForum.exe";
        public const string Version = OtzariaForum.AppInfo.Version;
        public static bool HasDesktopLink { get { return File.Exists(DesktopLink); } }
        public static bool HasStartLink { get { return File.Exists(StartMenuLink); } }
        // בחירת המשתמש בהתקנה (קיצור בשולחן העבודה / בתפריט התחלה) נשמרת, כדי שעדכון ישחזר קיצור שנמחק, ויכבד מי שוויתר עליו במכוון.
        // אם אין קובץ בחירה (התקנה ישנה): משחזרים את שניהם.
        static string ChoicesFile { get { return Path.Combine(InstallDir, "shortcuts.txt"); } }
        public static void LoadShortcutChoices(out bool desktop, out bool start)
        {
            desktop = true; start = true;
            try
            {
                foreach (string line in File.ReadAllLines(ChoicesFile))
                {
                    if (line.StartsWith("desktop=")) desktop = line.Substring(8).Trim() != "0";
                    else if (line.StartsWith("start=")) start = line.Substring(6).Trim() != "0";
                }
            }
            catch (Exception) { }
        }
        static void SaveShortcutChoices(bool desktop, bool start)
        {
            try { File.WriteAllText(ChoicesFile, "desktop=" + (desktop ? "1" : "0") + "\r\nstart=" + (start ? "1" : "0") + "\r\n"); } catch (Exception) { }
        }
        const string RegPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\OtzariaForum";
        const string WebView2Guid = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";

        public static string LocalAppData { get { return Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData); } }
        public static string InstallDir { get { return Path.Combine(LocalAppData, @"Programs\Otzaria Forum"); } }
        public static string UserDataDir { get { return Path.Combine(LocalAppData, "Otzaria Forum"); } }
        static string StartMenuLink { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppName + ".lnk"); } }
        static string DesktopLink { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppName + ".lnk"); } }
        public static string InstalledExe { get { return Path.Combine(InstallDir, ExeName); } }

        // הפעלה עם Windows: קיצור דרך בתיקיית Startup של המשתמש (הלוגיקה משותפת עם האפליקציה, ב-version.cs). נפתחת ישר למגש (--background)
        public static bool AutostartOn() { return OtzariaForum.Autostart.Enabled(); }
        public static void SetAutostart(bool on) { OtzariaForum.Autostart.Set(on, InstalledExe); }

        public static bool AppRunning() { return Process.GetProcessesByName("OtzariaForum").Length > 0; }

        public static void KillApp()
        {
            foreach (Process p in Process.GetProcessesByName("OtzariaForum"))
            {
                try { p.Kill(); p.WaitForExit(4000); } catch (Exception) { }
            }
        }

        public static bool WebView2Present()
        {
            string[] paths = new string[] {
                @"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\" + WebView2Guid,
                @"SOFTWARE\Microsoft\EdgeUpdate\Clients\" + WebView2Guid };
            foreach (string p in paths)
            {
                foreach (RegistryKey root in new RegistryKey[] { Registry.LocalMachine, Registry.CurrentUser })
                {
                    try
                    {
                        using (RegistryKey k = root.OpenSubKey(p))
                        {
                            if (k == null) continue;
                            string v = k.GetValue("pv") as string;
                            if (!string.IsNullOrEmpty(v) && v != "0.0.0.0") return true;
                        }
                    }
                    catch (Exception) { }
                }
            }
            return false;
        }

        static void MakeLink(string lnk, string target, string icon, string desc)
        {
            Type t = Type.GetTypeFromProgID("WScript.Shell");
            object sh = Activator.CreateInstance(t);
            object sc = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, sh, new object[] { lnk });
            Type st = sc.GetType();
            st.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { target });
            st.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { Path.GetDirectoryName(target) });
            st.InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { icon + ",0" });
            st.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { desc });
            st.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
        }

        static string StagingDir { get { return InstallDir + ".new"; } }
        static string BackupDir { get { return InstallDir + ".old"; } }

        static void DeleteTree(string dir)
        {
            try { if (Directory.Exists(dir)) Directory.Delete(dir, true); } catch (Exception) { }
        }

        public static void Install(bool desktop, bool startMenu, bool autostart, Action<int, string> progress)
        {
            string dir = InstallDir, staging = StagingDir;
            progress(5, "מכין את ההתקנה...");
            DeleteTree(staging);
            DeleteTree(BackupDir);
            Directory.CreateDirectory(staging);

            // פורסים קודם לתיקייה זמנית: אם משהו נכשל, ההתקנה הקיימת נשארת כמו שהיא
            Assembly asm = Assembly.GetExecutingAssembly();
            try
            {
                using (Stream rs = asm.GetManifestResourceStream("payload.zip"))
                {
                    if (rs == null) throw new InvalidOperationException("קובץ ההתקנה פגום (חסר payload).");
                    using (MemoryStream ms = new MemoryStream())
                    {
                        rs.CopyTo(ms);
                        ms.Position = 0;
                        using (ZipArchive zip = new ZipArchive(ms, ZipArchiveMode.Read))
                        {
                            string root = Path.GetFullPath(staging) + Path.DirectorySeparatorChar;
                            int total = zip.Entries.Count, i = 0;
                            foreach (ZipArchiveEntry e in zip.Entries)
                            {
                                i++;
                                string name = e.FullName.Replace('/', Path.DirectorySeparatorChar);
                                if (name.EndsWith(Path.DirectorySeparatorChar.ToString())) continue;
                                string target = Path.GetFullPath(Path.Combine(staging, name));
                                if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase)) continue; // הגנה מפני נתיבים זדוניים
                                Directory.CreateDirectory(Path.GetDirectoryName(target));
                                e.ExtractToFile(target, true);
                                progress(10 + 70 * i / Math.Max(total, 1), "מעתיק קבצים...");
                            }
                        }
                    }
                }
                if (!File.Exists(Path.Combine(staging, ExeName))) throw new InvalidOperationException("קובץ ההתקנה פגום (חסרה התוכנה).");
                File.Copy(asm.Location, Path.Combine(staging, "uninstall.exe"), true);
                Swap(staging, dir);
            }
            finally { DeleteTree(staging); }
            DeleteTree(BackupDir);

            // uninstall.exe כבר הוחלף יחד עם שאר הקבצים. העתקה נוספת הייתה נכשלת כשמריצים את ההתקנה מתוך uninstall.exe עצמו
            progress(85, "יוצר קיצורי דרך...");
            string exe = InstalledExe;
            string icon = exe; // הסמל מוטמע ב-exe
            if (startMenu) { try { MakeLink(StartMenuLink, exe, icon, AppName); } catch (Exception) { } }
            if (desktop) { try { MakeLink(DesktopLink, exe, icon, AppName); } catch (Exception) { } }
            SaveShortcutChoices(desktop, startMenu);
            SetAutostart(autostart);
            OtzariaForum.UrlProtocol.Register(exe);

            progress(92, "רושם את האפליקציה במערכת...");
            long bytes = 0;
            foreach (string f in Directory.GetFiles(dir, "*", SearchOption.AllDirectories)) bytes += new FileInfo(f).Length;
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(RegPath))
            {
                string un = Path.Combine(dir, "uninstall.exe");
                k.SetValue("DisplayName", AppName);
                k.SetValue("DisplayVersion", Version);
                k.SetValue("Publisher", "פורום אוצריא");
                k.SetValue("DisplayIcon", icon);
                k.SetValue("InstallLocation", dir);
                k.SetValue("UninstallString", "\"" + un + "\" /uninstall");
                k.SetValue("QuietUninstallString", "\"" + un + "\" /uninstall /S");
                k.SetValue("EstimatedSize", (int)(bytes / 1024), RegistryValueKind.DWord);
                k.SetValue("NoModify", 1, RegistryValueKind.DWord);
                k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
            progress(100, "ההתקנה הושלמה");
        }

        // מחליפים את ההתקנה הישנה בחדשה. קודם החלפת תיקייה שלמה; אם היא תפוסה, קובץ-קובץ עם שחזור בכישלון
        static void Swap(string staging, string dir)
        {
            string backup = BackupDir;
            if (!Directory.Exists(dir)) { Directory.Move(staging, dir); return; }
            for (int attempt = 0; attempt < 5; attempt++)
            {
                try { Directory.Move(dir, backup); }
                catch (Exception) { System.Threading.Thread.Sleep(400); continue; }
                try { Directory.Move(staging, dir); return; }
                catch (Exception) { Directory.Move(backup, dir); throw; }
            }
            var replaced = new System.Collections.Generic.List<string>();
            var added = new System.Collections.Generic.List<string>();
            try
            {
                foreach (string source in Directory.GetFiles(staging, "*", SearchOption.AllDirectories))
                {
                    string rel = source.Substring(staging.Length + 1);
                    string target = Path.Combine(dir, rel), old = Path.Combine(backup, rel);
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    if (File.Exists(target))
                    {
                        Directory.CreateDirectory(Path.GetDirectoryName(old));
                        File.Move(target, old);
                        replaced.Add(rel);
                    }
                    else added.Add(rel);
                    File.Move(source, target);
                }
            }
            catch (Exception)
            {
                foreach (string rel in added) { try { File.Delete(Path.Combine(dir, rel)); } catch (Exception) { } }
                foreach (string rel in replaced)
                {
                    try { string target = Path.Combine(dir, rel); if (File.Exists(target)) File.Delete(target); File.Move(Path.Combine(backup, rel), target); }
                    catch (Exception) { }
                }
                throw;
            }
        }

        // תהליכי WebView2 ממשיכים להחזיק את קבצי העוגיות רגע אחרי סגירת התוכנה: מנסים שוב. false = נשארו נתונים
        static bool DeleteUserData()
        {
            for (int attempt = 0; attempt < 20; attempt++)
            {
                try { if (Directory.Exists(UserDataDir)) Directory.Delete(UserDataDir, true); return true; }
                catch (Exception) { System.Threading.Thread.Sleep(500); }
            }
            return false;
        }

        public static bool UserDataLeft;

        public static void Uninstall()
        {
            KillApp();
            try { File.Delete(StartMenuLink); } catch (Exception) { }
            try { File.Delete(DesktopLink); } catch (Exception) { }
            SetAutostart(false);
            OtzariaForum.UrlProtocol.Unregister();
            try { Registry.CurrentUser.DeleteSubKeyTree(RegPath, false); } catch (Exception) { }
            try { Registry.CurrentUser.DeleteSubKeyTree(@"Software\Classes\AppUserModelId\OtzariaForum.App", false); } catch (Exception) { } // רישום ההתראות (toast.cs)
            UserDataLeft = !DeleteUserData();
            DeleteTree(StagingDir);
            DeleteTree(BackupDir);
            // מוחקים את כל תיקיית ההתקנה חוץ מהקובץ שרץ כעת (uninstall.exe): אי אפשר למחוק קובץ שרץ, ובכוונה לא מפעילים תהליך חיצוני
            // (cmd/ping) כדי למחוק אותו. הוא נשאר בתיקייה קטנה, ונדרס בהתקנה הבאה.
            try
            {
                string self = Path.GetFullPath(Assembly.GetExecutingAssembly().Location);
                string dir = InstallDir;
                if (Directory.Exists(dir))
                {
                    foreach (string f in Directory.GetFiles(dir, "*", SearchOption.AllDirectories))
                    {
                        if (string.Equals(Path.GetFullPath(f), self, StringComparison.OrdinalIgnoreCase)) continue;
                        try { File.SetAttributes(f, FileAttributes.Normal); File.Delete(f); } catch (Exception) { }
                    }
                    string[] subs = Directory.GetDirectories(dir, "*", SearchOption.AllDirectories);
                    Array.Sort(subs, delegate (string a, string b) { return b.Length.CompareTo(a.Length); }); // הפנימיות קודם
                    foreach (string d in subs)
                    {
                        try { Directory.Delete(d, false); } catch (Exception) { }
                    }
                }
            }
            catch (Exception) { }
        }

        public static DialogResult Ask(string text, MessageBoxButtons b, MessageBoxIcon i)
        {
            return MessageBox.Show(text, AppName, b, i, MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
        }
    }

    class SetupForm : Form
    {
        static readonly Color Bg = Color.FromArgb(248, 241, 234);
        static readonly Color Bar = Color.FromArgb(246, 233, 220);
        static readonly Color Ink = Color.FromArgb(58, 38, 16);
        static readonly Color Ink2 = Color.FromArgb(102, 77, 51);
        static readonly Color Pri = Color.FromArgb(128, 86, 16);
        static readonly Color Sec = Color.FromArgb(251, 222, 188);

        CheckBox cbDesktop, cbStart, cbAutostart, cbLaunch;
        ProgressBar bar;
        Label status, body, pathLabel, warn, title;
        TextBox pathBox;
        Button btnMain, btnCancel;
        Label closeX;

        [DllImport("user32.dll")] static extern bool ReleaseCapture();
        [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);
        void DragStart(object sender, MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Left) return;
            ReleaseCapture();
            SendMessage(Handle, 0xA1, 2, 0); // WM_NCLBUTTONDOWN + HTCAPTION: גרירת החלון
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            using (Pen p = new Pen(Color.FromArgb(214, 196, 174))) { e.Graphics.DrawRectangle(p, 0, 0, Width - 1, Height - 1); }
        }
        bool done;

        public SetupForm() : this(false) { }

        // auto: עדכון מתוך האפליקציה. החלון מוצג (כותרת והתקדמות) אבל ההתקנה רצה לבד, בלי שום לחיצה, ובסיום האפליקציה נפתחת מחדש
        public SetupForm(bool auto)
        {
            AutoScaleDimensions = new SizeF(96f, 96f);
            AutoScaleMode = AutoScaleMode.Dpi; // התוכנה מודעת DPI: בלי זה הגופן גדל בתצוגה מוגדלת והמילים נחתכות בתוך תוויות בגודל קבוע
            Text = "התקנת " + Core.AppName;
            ClientSize = new Size(560, 424);
            FormBorderStyle = FormBorderStyle.None; // בלי מסגרת Windows: כותרת משלנו שאפשר לגרור, ומסגרת דקה בצבע התוכנה
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Bg;
            ForeColor = Ink;
            Font = new Font("Segoe UI", 10f);
            RightToLeft = RightToLeft.Yes;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }

            Panel head = new Panel();
            head.SetBounds(0, 0, 560, 96);
            head.BackColor = Bar;
            Controls.Add(head);
            head.MouseDown += DragStart;

            PictureBox pic = new PictureBox();
            pic.SetBounds(560 - 22 - 60, 18, 60, 60);
            pic.SizeMode = PictureBoxSizeMode.Zoom;
            try { pic.Image = Icon.ExtractAssociatedIcon(Application.ExecutablePath).ToBitmap(); } catch (Exception) { }
            head.Controls.Add(pic);

            title = Mk("התקנת " + Core.AppName, 20, 18, 560 - 20 - 22 - 60 - 12, 38, new Font("Segoe UI Semibold", 18f), Ink);
            head.Controls.Add(title);
            Label sub = Mk("הקהילה של תוכנת אוצריא, בחלון משלה", 20, 56, 560 - 20 - 22 - 60 - 12, 24, Font, Ink2);
            head.Controls.Add(sub);
            foreach (Control c in head.Controls) c.MouseDown += DragStart; // גם גרירה מהטקסט והסמל
            closeX = new Label();
            closeX.SetBounds(0, 0, 44, 32);
            closeX.Text = "✕"; closeX.TextAlign = ContentAlignment.MiddleCenter; closeX.Font = new Font("Segoe UI", 11f);
            closeX.ForeColor = Ink2; closeX.BackColor = Color.Transparent; closeX.Cursor = Cursors.Hand; closeX.RightToLeft = RightToLeft.No;
            closeX.MouseEnter += delegate { closeX.BackColor = Color.FromArgb(232, 17, 35); closeX.ForeColor = Color.White; };
            closeX.MouseLeave += delegate { closeX.BackColor = Color.Transparent; closeX.ForeColor = Ink2; };
            closeX.Click += delegate { Close(); };
            head.Controls.Add(closeX);
            closeX.BringToFront();

            body = Mk("האפליקציה תותקן עבורך בלבד, ללא צורך בהרשאות מנהל. אפשר להסיר אותה בכל עת מהגדרות Windows ← אפליקציות.", 24, 112, 512, 48, Font, Ink2);
            Controls.Add(body);

            pathLabel = Mk("מיקום ההתקנה", 24, 158, 512, 26, new Font("Segoe UI Semibold", 10f), Ink);
            Controls.Add(pathLabel);
            pathBox = new TextBox();
            pathBox.SetBounds(24, 184, 512, 50);
            pathBox.ReadOnly = true;
            pathBox.Multiline = true; pathBox.WordWrap = true; pathBox.ScrollBars = ScrollBars.None; // נתיב ארוך עובר לשורה שנייה במקום להיחתך
            pathBox.Font = new Font("Segoe UI", 8.5f);
            pathBox.TabStop = false; // בלי סימון כחול של הנתיב בפתיחה
            pathBox.RightToLeft = RightToLeft.No; pathBox.TextAlign = HorizontalAlignment.Right; // הנתיב עצמו נשאר משמאל לימין, אבל צמוד לימין כמו שאר הטקסט
            pathBox.BackColor = Color.FromArgb(255, 252, 248);
            pathBox.Text = Core.InstallDir;
            Controls.Add(pathBox);

            cbDesktop = Cb("צור קיצור דרך בשולחן העבודה", 236);
            cbStart = Cb("צור קיצור דרך בתפריט התחלה", 264);
            cbAutostart = Cb("הפעל עם Windows ברקע, להתראות על הודעות", 292);
            Controls.Add(cbDesktop);
            Controls.Add(cbStart);
            Controls.Add(cbAutostart);

            warn = Mk("", 24, 330, 512, 40, Font, Color.FromArgb(140, 59, 31));
            Controls.Add(warn);
            if (!Core.WebView2Present())
                warn.Text = "שים לב: רכיב Microsoft WebView2 לא נמצא במחשב. הוא מותקן כברירת מחדל ב-Windows 11 וב-Windows 10 מעודכן. אם האפליקציה לא תיפתח, התקן אותו מאתר מיקרוסופט.";

            bar = new ProgressBar();
            bar.SetBounds(24, 332, 512, 14);
            bar.Visible = false;
            Controls.Add(bar);
            status = Mk("", 24, 352, 512, 24, Font, Ink2);
            Controls.Add(status);

            cbLaunch = Cb("הפעל את " + Core.AppName + " עכשיו", 236);
            cbLaunch.Checked = true;
            cbLaunch.Visible = false;
            Controls.Add(cbLaunch);

            btnMain = Btn("התקן", 560 - 24 - 140, 376, 140, true);
            btnCancel = Btn("ביטול", 560 - 24 - 140 - 12 - 110, 376, 110, false);
            Controls.Add(btnMain);
            Controls.Add(btnCancel);
            btnMain.Click += delegate { if (done) Finish(); else DoInstall(); };
            btnCancel.Click += delegate { Close(); };
            AcceptButton = btnMain;
            CancelButton = btnCancel; // Esc סוגר
            if (auto) { ConfigureAuto(); Shown += delegate { BeginInvoke(new MethodInvoker(RunAuto)); }; }
        }

        void ConfigureAuto()
        {
            Text = "עדכון " + Core.AppName;
            ClientSize = new Size(560, 252);
            closeX.Visible = false; // בעדכון אוטומטי אי אפשר לסגור באמצע
            title.Text = "מעדכן את " + Core.AppName;
            body.Text = "הגרסה החדשה מותקנת עכשיו, ואין צורך לעשות דבר.\r\nבעוד רגע החלון ייסגר והתוכנה תיפתח מחדש.";
            body.SetBounds(24, 112, 512, 56);
            pathLabel.Visible = false; pathBox.Visible = false;
            cbDesktop.Visible = false; cbStart.Visible = false; cbAutostart.Visible = false; cbLaunch.Visible = false;
            warn.Visible = false; btnMain.Visible = false; btnCancel.Visible = false;
            bool d, st; Core.LoadShortcutChoices(out d, out st);
            cbDesktop.Checked = d; cbStart.Checked = st; cbAutostart.Checked = Core.AutostartOn();
            bar.SetBounds(24, 184, 512, 14); bar.Visible = true;
            status.SetBounds(24, 208, 512, 24);
        }

        void RunAuto()
        {
            try
            {
                Core.KillApp();
                Core.Install(cbDesktop.Checked, cbStart.Checked, cbAutostart.Checked, delegate (int pct, string msg)
                {
                    bar.Value = Math.Max(0, Math.Min(100, pct));
                    status.Text = msg;
                    Application.DoEvents();
                });
                title.Text = "העדכון הושלם";
                status.Text = "פותח את " + Core.AppName + "…";
                bar.Value = 100;
                Application.DoEvents();
                System.Threading.Thread.Sleep(700);
            }
            catch (Exception ex)
            {
                Core.Ask("העדכון נכשל:\r\n" + ex.Message, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            try { Process.Start(new ProcessStartInfo(Core.InstalledExe) { UseShellExecute = true }); } catch (Exception) { }
            Close();
        }

        Label Mk(string text, int x, int y, int w, int h, Font f, Color c)
        {
            Label l = new Label();
            l.SetBounds(x, y, w, h);
            l.Text = text; l.Font = f; l.ForeColor = c;
            l.RightToLeft = RightToLeft.Yes;
            l.TextAlign = ContentAlignment.TopRight;
            l.BackColor = Color.Transparent;
            return l;
        }

        CheckBox Cb(string text, int y)
        {
            CheckBox c = new CheckBox();
            c.SetBounds(24, y, 512, 26);
            c.Text = text; c.Checked = true;
            c.RightToLeft = RightToLeft.Yes;
            c.ForeColor = Ink;
            return c;
        }

        Button Btn(string text, int x, int y, int w, bool primary)
        {
            Button b = new Button();
            b.SetBounds(x, y, w, 38);
            b.Text = text;
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderSize = 0;
            b.BackColor = primary ? Pri : Sec;
            b.ForeColor = primary ? Color.White : Color.FromArgb(86, 68, 42);
            b.Font = new Font("Segoe UI Semibold", 10f);
            b.Cursor = Cursors.Hand;
            return b;
        }

        void DoInstall()
        {
            if (Core.AppRunning())
            {
                if (Core.Ask("האפליקציה פועלת כרגע. לסגור אותה כדי להמשיך בהתקנה?", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
                Core.KillApp();
            }
            btnMain.Enabled = false; btnCancel.Enabled = false;
            cbDesktop.Enabled = false; cbStart.Enabled = false; cbAutostart.Enabled = false;
            warn.Visible = false;
            bar.Visible = true;
            try
            {
                Core.Install(cbDesktop.Checked, cbStart.Checked, cbAutostart.Checked, delegate (int pct, string msg)
                {
                    bar.Value = Math.Max(0, Math.Min(100, pct));
                    status.Text = msg;
                    Application.DoEvents();
                });
            }
            catch (Exception ex)
            {
                Core.Ask("ההתקנה נכשלה:\r\n" + ex.Message, MessageBoxButtons.OK, MessageBoxIcon.Error);
                btnMain.Enabled = true; btnCancel.Enabled = true;
                cbDesktop.Enabled = true; cbStart.Enabled = true; cbAutostart.Enabled = true;
                bar.Visible = false; status.Text = "";
                return;
            }
            done = true;
            title.Text = "ההתקנה הושלמה";
            body.Text = Core.AppName + " הותקנה בהצלחה, וניתן למצוא אותה בתפריט התחלה.";
            pathLabel.Visible = false; pathBox.Visible = false;
            cbDesktop.Visible = false; cbStart.Visible = false; cbAutostart.Visible = false;
            bar.Visible = false; status.Text = "";
            cbLaunch.Visible = true;
            btnMain.Text = "סיום"; btnMain.Enabled = true;
            btnCancel.Visible = false;
        }

        void Finish()
        {
            if (cbLaunch.Checked)
            {
                try { Process.Start(new ProcessStartInfo(Core.InstalledExe) { UseShellExecute = true }); } catch (Exception) { }
            }
            Close();
        }
    }

    static class Program
    {
        // המניפסט משותף עם התוכנה (PerMonitorV2), אבל חלון המתקין בגודל קבוע: מתאימים אותו ל-DPI של המערכת
        [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

        [STAThread]
        static int Main(string[] args)
        {
            try { SetThreadDpiAwarenessContext((IntPtr)(-2)); } catch (Exception) { } // Windows 10 1607 ומעלה
            try { Directory.SetCurrentDirectory(Path.GetTempPath()); } catch (Exception) { } // שלא נחזיק את תיקיית ההתקנה
            bool quiet = false, uninstall = false, update = false, noAutostart = false;
            foreach (string a in args)
            {
                string l = a.ToLowerInvariant();
                if (l == "/update") update = true; // עדכון מתוך האפליקציה: שקט, משחזר קיצורי דרך חסרים (לפי בחירת ההתקנה) ופותח מחדש
                if (l == "/s" || l == "/silent" || l == "/quiet") quiet = true;
                if (l == "/uninstall" || l == "/u") uninstall = true;
                if (l == "/noautostart") noAutostart = true;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            if (uninstall)
            {
                if (!quiet && Core.Ask("להסיר את " + Core.AppName + " מהמחשב?", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 1;
                try { Core.Uninstall(); }
                catch (Exception ex) { if (!quiet) Core.Ask("ההסרה נכשלה:\r\n" + ex.Message, MessageBoxButtons.OK, MessageBoxIcon.Error); return 2; }
                if (!quiet) Core.Ask(Core.AppName + " הוסרה מהמחשב." + (Core.UserDataLeft ? "\r\n\r\nחלק מנתוני ההתחברות היו תפוסים ולא נמחקו. אפשר למחוק ידנית את התיקייה:\r\n\u2066" + Core.UserDataDir + "\u2069" : ""), MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }

            if (update) { Application.Run(new SetupForm(true)); return 0; } // עדכון מתוך האפליקציה: חלון המתקין מוצג, אבל הכול אוטומטי

            if (quiet)
            {
                try
                {
                    Core.KillApp();
                    bool desk = true, start = true;
                    if (update) Core.LoadShortcutChoices(out desk, out start); // עדכון משחזר קיצור שנמחק, אלא אם המשתמש ויתר עליו בהתקנה
                    Core.Install(desk, start, update ? Core.AutostartOn() : !noAutostart, delegate (int p, string m) { });
                    if (update) { try { Process.Start(new ProcessStartInfo(Core.InstalledExe) { UseShellExecute = true }); } catch (Exception) { } }
                    return 0;
                }
                catch (Exception) { return 2; }
            }

            Application.Run(new SetupForm());
            return 0;
        }
    }
}
