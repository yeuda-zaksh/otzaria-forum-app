// עדכון התוכנה מ-GitHub Releases: בדיקה, אימות SHA-256, עדכון ממשק בלבד (עם חזרה לאחור אם הוא שבור) ועדכון מלא.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace OtzariaForum
{
    partial class MainForm
    {
        const string UiZipName = "OtzariaForum-UI.zip", SetupName = "OtzariaForum-Setup.exe", SumsName = "SHA256SUMS.txt";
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

        /* ---------------- פרטי הגרסה האחרונה ואימות ---------------- */
        class Asset { public string Url, Digest; }
        class Release
        {
            public Version Latest;
            public Dictionary<string, Asset> Assets = new Dictionary<string, Asset>(StringComparer.OrdinalIgnoreCase);
            public Asset Get(string name) { Asset a; return Assets.TryGetValue(name, out a) ? a : null; }
        }

        static Release FetchRelease()
        {
            try
            {
                string json;
                using (WebClient wc = NewClient()) json = wc.DownloadString(ApiUrl);
                var js = new JavaScriptSerializer(); js.MaxJsonLength = 8 * 1024 * 1024;
                var root = js.DeserializeObject(json) as Dictionary<string, object>;
                if (root == null) return null;
                object tag, assets;
                if (!root.TryGetValue("tag_name", out tag) || !root.TryGetValue("assets", out assets)) return null;
                var r = new Release();
                if (!Version.TryParse(Convert.ToString(tag).TrimStart('v'), out r.Latest)) return null;
                foreach (object o in (object[])assets)
                {
                    var d = o as Dictionary<string, object>;
                    if (d == null) continue;
                    object name, url, digest;
                    if (!d.TryGetValue("name", out name) || !d.TryGetValue("browser_download_url", out url)) continue;
                    d.TryGetValue("digest", out digest);
                    var a = new Asset { Url = Convert.ToString(url), Digest = digest as string };
                    if (a.Url.StartsWith(ReleasePrefix, StringComparison.OrdinalIgnoreCase)) r.Assets[Convert.ToString(name)] = a; // מורידים רק מהמאגר שלנו
                }
                return r;
            }
            catch (Exception ex) { Log.Write("בדיקת עדכון נכשלה: " + ex.Message); return null; }
        }

        // אימות הקובץ שהורד מול ה-digest של GitHub ו/או SHA256SUMS. יש חתימה ולא מתאימה (או לא ניתן לקרוא אותה): נדחה.
        // בגרסאות ישנות שאין בהן חתימה כלל, העדכון ממשיך לעבוד כמקודם.
        static bool Verify(Release rel, string name, byte[] sha)
        {
            string actual = BitConverter.ToString(sha).Replace("-", "").ToLowerInvariant();
            Asset a = rel.Get(name), sumsAsset = rel.Get(SumsName);
            bool checkedAny = false;
            if (a != null && a.Digest != null && a.Digest.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase))
            {
                if (!string.Equals(a.Digest.Substring(7).Trim(), actual, StringComparison.OrdinalIgnoreCase)) { Log.Write("אי התאמה ב-digest של " + name); return false; }
                checkedAny = true;
            }
            if (sumsAsset != null)
            {
                string expected = null;
                try
                {
                    using (WebClient wc = NewClient())
                    {
                        Match m = Regex.Match(wc.DownloadString(sumsAsset.Url), @"^([0-9a-fA-F]{64})[ \t]+\*?" + Regex.Escape(name) + @"[ \t]*\r?$", RegexOptions.Multiline);
                        if (m.Success) expected = m.Groups[1].Value;
                    }
                }
                catch (Exception ex) { Log.Write("לא ניתן להוריד את " + SumsName + ": " + ex.Message); }
                if (expected != null)
                {
                    if (!string.Equals(expected, actual, StringComparison.OrdinalIgnoreCase)) { Log.Write("אי התאמה ב-" + SumsName + " של " + name); return false; }
                    checkedAny = true;
                }
                else if (!checkedAny) { Log.Write("אין אפשרות לאמת את " + name); return false; }
            }
            if (!checkedAny) Log.Write("אין חתימת SHA-256 בגרסה הזו עבור " + name);
            return true;
        }

        /* ---------------- בדיקת עדכון ---------------- */
        enum Check { Periodic, Startup, Manual }

        DateTime lastUpdateCheck = DateTime.MinValue;
        System.Windows.Forms.Timer updateTimer;
        string askedVersion, notifiedVersion;
        DateTime askedAt, notifiedAt;
        readonly SemaphoreSlim updateLock = new SemaphoreSlim(1, 1);
        bool prompting;

        void StartUpdateTimer()
        {
            if (selftest != null || updateTimer != null) return;
            updateTimer = new System.Windows.Forms.Timer(); updateTimer.Interval = 5 * 60 * 1000; // בדיקה ראשונה אחרי 5 דקות (בהפעלה עם Windows אין בדיקה מיידית)
            updateTimer.Tick += delegate { updateTimer.Interval = 3 * 60 * 60 * 1000; var ignored = CheckForUpdateAsync(Check.Periodic); };
            updateTimer.Start();
        }

        // בדיקה תקופתית: הממשק מתעדכן בשקט; עדכון מלא מוצע לכל היותר פעם ביום לכל גרסה, וכשהחלון מוסתר נשלחת התראה במקום לקפוץ עם חלון.
        // בדיקה ידנית (upd:check): תמיד משיבה לממשק. בשבת אין הצעות ואין התראות.
        async Task CheckForUpdateAsync(Check kind)
        {
            bool manual = kind == Check.Manual;
            if (prompting) return;
            if (kind == Check.Periodic && ((DateTime.UtcNow - lastUpdateCheck).TotalMinutes < 30 || updateLock.CurrentCount == 0)) return;
            if (manual && shabbat) { PostToPage("upd:checkerr"); return; }
            await updateLock.WaitAsync();
            try
            {
                lastUpdateCheck = DateTime.UtcNow;
                if (kind == Check.Startup)
                {
                    await Task.Delay(4000); // לא מפריעים לטעינה הראשונית
                    for (int i = 0; i < 20 && !uiReady; i++) await Task.Delay(500); // שהממשק יספיק לדווח אם שבת
                }
                Release rel = await Task.Run(() => FetchRelease());
                Version current;
                if (rel == null || !Version.TryParse(AppInfo.Version, out current)) { if (manual) PostToPage("upd:checkerr"); return; }
                Version latest = rel.Latest, shown = EffectiveVersion();
                if (latest <= shown || IsBadUi(latest.ToString())) { if (manual) PostToPage("upd:none"); return; }
                // עדכון ממשק בלבד: קובץ קטן שמחליף את תיקיית הממשק בלי להתקין ובלי לסגור (כל עוד אינו דורש גרסת מעטפת חדשה יותר)
                if (manual) uiSkipVersion = null;
                if (rel.Get(UiZipName) != null && uiSkipVersion != latest.ToString())
                {
                    if (await TryUiUpdateAsync(rel, current)) { if (manual) PostToPage("upd:none"); return; }
                }
                Asset setup = rel.Get(SetupName);
                if (setup == null || latest <= current) { if (manual) PostToPage("upd:none"); return; }
                string newVer = latest.ToString();
                if (shabbat) { updatePending = true; return; }
                if (kind == Check.Periodic)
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
                prompting = true;
                if (!await AskUpdateAsync(latest, current)) return;
                await DownloadAndInstallAsync(rel);
            }
            catch (Exception ex) { Log.Error("עדכון", ex); if (manual) PostToPage("upd:checkerr"); }
            finally { prompting = false; updateLock.Release(); }
        }

        Version EffectiveVersion()
        {
            Version v; Version.TryParse(AppInfo.Version, out v);
            Version ui = ActiveUiVersion();
            return ui != null && (v == null || ui > v) ? ui : v;
        }

        /* ---------------- עדכון ממשק בלי להחליף את ה-exe ---------------- */
        // הממשק המעודכן נשמר ב-%LOCALAPPDATA%\Otzaria Forum\ui\<גרסה>, והקובץ current.txt מצביע עליו.
        // משתמשים בו רק אם הגרסה שלו חדשה מגרסת ה-exe והוא לא דורש מעטפת חדשה יותר (minHost ב-ui.json).
        string UiRoot { get { return Path.Combine(userDir, "ui"); } }
        string BundledDir { get { return Path.Combine(baseDir, "app"); } }
        string BadUiFile { get { return Path.Combine(UiRoot, "bad.txt"); } }
        bool UsingDownloadedUi { get { return !string.Equals(appDir, BundledDir, StringComparison.OrdinalIgnoreCase); } }

        bool IsBadUi(string ver)
        {
            try { return File.Exists(BadUiFile) && Array.IndexOf(File.ReadAllLines(BadUiFile), ver) >= 0; }
            catch (Exception) { return false; }
        }

        static bool ReadUiMeta(string json, out Version v, out Version minHost)
        {
            v = null; minHost = null;
            Match mv = Regex.Match(json, "\"version\"\\s*:\\s*\"([0-9][0-9.]*)\""), mm = Regex.Match(json, "\"minHost\"\\s*:\\s*\"([0-9][0-9.]*)\"");
            return mv.Success && mm.Success && Version.TryParse(mv.Groups[1].Value, out v) && Version.TryParse(mm.Groups[1].Value, out minHost);
        }

        string ChooseAppDir()
        {
            string def = BundledDir;
            try
            {
                string ptr = Path.Combine(UiRoot, "current.txt");
                if (!File.Exists(ptr)) return def;
                string name = File.ReadAllText(ptr).Trim();
                if (!Regex.IsMatch(name, "^[0-9][0-9.]*$") || IsBadUi(name)) return def;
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
                if (!UsingDownloadedUi) return null;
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

        // ממשק שהורד ולא שלח 'ready' בתוך זמן סביר: חוזרים לממשק שבא עם התוכנה ולא מורידים אותו שוב
        System.Windows.Forms.Timer readyTimer;
        void WatchUiReady()
        {
            if (uiReady || !UsingDownloadedUi || selftest != null) return;
            if (readyTimer == null) { readyTimer = new System.Windows.Forms.Timer(); readyTimer.Interval = 20000; readyTimer.Tick += delegate { RollbackUi(); }; }
            readyTimer.Stop(); readyTimer.Start();
        }
        void StopUiWatch() { if (readyTimer != null) readyTimer.Stop(); }

        void RollbackUi()
        {
            StopUiWatch();
            if (uiReady || !UsingDownloadedUi) return;
            string ver = Path.GetFileName(appDir);
            Log.Write("הממשק בגרסה " + ver + " לא נטען, חוזרים לממשק שבא עם התוכנה");
            try { File.AppendAllText(BadUiFile, ver + "\r\n"); File.Delete(Path.Combine(UiRoot, "current.txt")); } catch (Exception ex) { Log.Error("rollback", ex); }
            appDir = BundledDir;
            GoHome();
        }

        // גרסת ממשק שהורדה ונדחתה (למשל דורשת מעטפת חדשה): לא מורידים אותה שוב בכל בדיקה תקופתית באותה הפעלה
        string uiSkipVersion;
        async Task<bool> TryUiUpdateAsync(Release rel, Version exe)
        {
            try
            {
                Version latest = rel.Latest;
                string url = rel.Get(UiZipName).Url;
                byte[] zip = await Task.Run(() =>
                {
                    try
                    {
                        byte[] data;
                        using (WebClient wc = NewClient()) data = wc.DownloadData(url);
                        using (var sha = SHA256.Create()) return Verify(rel, UiZipName, sha.ComputeHash(data)) ? data : null;
                    }
                    catch (Exception ex) { Log.Write("הורדת הממשק נכשלה: " + ex.Message); return null; }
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
                    catch (Exception ex) { Log.Error("פריסת הממשק", ex); return false; }
                });
                if (!ok) { uiSkipVersion = ver; try { if (Directory.Exists(tmp)) Directory.Delete(tmp, true); } catch (Exception) { } return false; }
                appDir = dir;
                CleanOldUi(ver);
                // חלון מוסתר: טוענים מחדש מיד. חלון פתוח: לא קוטעים את המשתמש, מודיעים לו (או שייטען בפעם הבאה)
                if (!Visible) { try { web.CoreWebView2.Reload(); } catch (Exception) { uiStale = true; } }
                else if (WindowState == FormWindowState.Minimized || shabbat) uiStale = true;
                else PostToPage("uiupdated");
                return true;
            }
            catch (Exception ex) { Log.Error("עדכון ממשק", ex); return false; }
        }

        /* ---------------- חלון "עדכון זמין" בעיצוב התוכנה ---------------- */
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
            if (shabbat) return false;
            DialogResult r = MessageBox.Show(
                "יצאה גרסה חדשה של פורום אוצריא: " + latest + " (הגרסה שלך: " + current + ").\r\n\r\nלעדכן עכשיו? האפליקציה תיסגר ותיפתח מחדש בגרסה החדשה.",
                "עדכון זמין", MessageBoxButtons.YesNo, MessageBoxIcon.Information, MessageBoxDefaultButton.Button1,
                MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
            return r == DialogResult.Yes;
        }

        void UpdateFailed(string msg)
        {
            Log.Write("העדכון נכשל: " + msg);
            if (updUi) { PostToPage("upd:err:" + (msg ?? "").Replace("\r", " ").Replace("\n", " ")); return; }
            if (MessageBox.Show("הורדת העדכון נכשלה:\r\n" + msg + "\r\n\r\nלפתוח את דף ההורדה בדפדפן?", "פורום אוצריא",
                MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button1,
                MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign) == DialogResult.Yes)
                OpenExternal("https://github.com/" + AppInfo.Repo + "/releases/latest");
        }

        async Task DownloadAndInstallAsync(Release rel)
        {
            string title = Text;
            string dir = Path.Combine(Path.GetTempPath(), "OtzariaForum-Update");
            string file = Path.Combine(dir, SetupName);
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
                    await wc.DownloadFileTaskAsync(new Uri(rel.Get(SetupName).Url), file);
                }
                if (new FileInfo(file).Length < 100 * 1024) throw new IOException("הקובץ שהורד אינו תקין");
                bool ok = await Task.Run(() =>
                {
                    using (var sha = SHA256.Create()) using (var fs = File.OpenRead(file)) return Verify(rel, SetupName, sha.ComputeHash(fs));
                });
                if (!ok)
                {
                    try { File.Delete(file); } catch (Exception) { }
                    throw new IOException("לא ניתן לאמת את הקובץ שהורד (SHA-256)");
                }
            }
            catch (Exception ex)
            {
                UseWaitCursor = false; Text = title;
                UpdateFailed(ex.Message);
                return;
            }
            UseWaitCursor = false;
            if (!ConfirmLosingDownloads("להתקין את העדכון עכשיו?"))
            {
                Text = title;
                if (updUi) PostToPage("upd:err:העדכון נדחה עד לסיום ההורדות");
                askedVersion = null; updatePending = true;
                return;
            }
            try
            {
                PostToPage("upd:install");
                var psi = new ProcessStartInfo(file, "/update");
                psi.UseShellExecute = true;
                psi.WorkingDirectory = dir; // לא תיקיית ההתקנה: אחרת אי אפשר להחליף אותה
                Process.Start(psi);
            }
            catch (Exception ex)
            {
                Text = title;
                UpdateFailed("לא ניתן להפעיל את העדכון: " + ex.Message);
                return;
            }
            downloadsConfirmed = true;
            Quit(); // ההתקנה השקטה תתקין ותפתח את האפליקציה מחדש
        }
    }
}
