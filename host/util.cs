// כלי עזר של האפליקציה: קובץ רישום, סוגי קבצים, קישורי otzaria-forum://, ו-DPI לפי צג.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

namespace OtzariaForum
{
    // רישום קטן לדיווח תקלות: log.txt, וכשהוא גדל מדי הוא עובר ל-log.old.txt. לא נרשמים תוכן הודעות ולא פרמטרים של כתובות.
    static class Log
    {
        const long MaxBytes = 256 * 1024;
        static readonly object sync = new object();
        static string dir;

        public static string FilePath { get { return dir == null ? null : Path.Combine(dir, "log.txt"); } }

        public static void Init(string dataDir) { dir = dataDir; }

        public static void Write(string text)
        {
            if (dir == null) return;
            try
            {
                lock (sync)
                {
                    Directory.CreateDirectory(dir);
                    var fi = new FileInfo(FilePath);
                    if (fi.Exists && fi.Length > MaxBytes)
                    {
                        string old = Path.Combine(dir, "log.old.txt");
                        if (File.Exists(old)) File.Delete(old);
                        File.Move(FilePath, old);
                    }
                    File.AppendAllText(FilePath, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " [" + AppInfo.Version + "] " + text + "\r\n", Encoding.UTF8);
                }
            }
            catch (Exception) { }
        }

        public static void Error(string where, Exception ex) { Write(where + ": " + (ex == null ? "?" : ex.ToString())); }
    }

    static class FileKinds
    {
        // קבצי הרצה, סקריפטים וקבצים שפתיחתם יכולה להריץ קוד: אזהרה לפני ההורדה
        const string Dangerous = @"\.(exe|msi|msix|msixbundle|appx|appxbundle|appinstaller|application|appref-ms|bat|cmd|com|ps1|psm1|psd1|vbs|vbe|js|jse|wsf|wsh|hta|jar|reg|scr|pif|cpl|lnk|url|apk|deb|appimage|dmg|iso|img|vhd|vhdx|msp|mst|scf|inf|chm|msc|gadget|dll|sys|xll|docm|dotm|xlsm|xlam|pptm|py|sh|settingcontent-ms|library-ms)$";
        // רק סוגים אלה נפתחים מתוך התוכנה. כל השאר (כולל סוג לא מוכר) רק מוצג בתיקייה
        const string Openable = @"\.(pdf|docx?|xlsx?|pptx?|odt|ods|rtf|txt|csv|json|xml|epub|mp3|m4a|wav|mp4|png|jpe?g|gif|webp|bmp|zip|rar|7z|tar|gz|db|sqlite)$";

        static string Norm(string name) { return (name ?? "").TrimEnd('.', ' '); }
        public static bool IsDangerous(string name) { return Regex.IsMatch(Norm(name), Dangerous, RegexOptions.IgnoreCase); }
        public static bool IsOpenable(string name) { return Regex.IsMatch(Norm(name), Openable, RegexOptions.IgnoreCase); }
    }

    // otzaria-forum://topic/123/slug פותח את הנתיב המתאים בתוך התוכנה. הקלט מגיע מכל אתר בדפדפן, ולכן נבדק בקפדנות.
    static class DeepLink
    {
        public const string Scheme = "otzaria-forum:";

        public static string Parse(string url)
        {
            if (url == null || url.Length > 2000 || !url.StartsWith(Scheme, StringComparison.OrdinalIgnoreCase)) return null;
            string p = url.Substring(Scheme.Length).TrimStart('/').TrimEnd('/');
            if (p.StartsWith("forum/", StringComparison.OrdinalIgnoreCase)) p = p.Substring(6);
            if (p.Length == 0 || p.Equals("forum", StringComparison.OrdinalIgnoreCase)) return "/";
            if (!Regex.IsMatch(p, @"^(topic|post|category|user|uid|chats|groups|tags|recent|unread|popular|top|notifications|search)(/(?:[A-Za-z0-9_\-.\u05D0-\u05EA]|%[0-9A-Fa-f]{2})+)*\z", RegexOptions.CultureInvariant)) return null;
            string decoded;
            try { decoded = Uri.UnescapeDataString(p); } catch (Exception) { return null; }
            foreach (char c in decoded) if (char.IsControl(c) || c == '\\' || c == '?' || c == '#') return null;
            foreach (string part in decoded.Split('/')) if (part == "." || part == "..") return null;
            return "/" + p;
        }
    }

    static class Dpi
    {
        [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr hwnd);

        // קנה המידה של הצג שבו החלון נמצא (Windows 10 1607 ומעלה); בגרסאות ישנות: של המערכת
        public static float Scale(Control c)
        {
            try { if (c.IsHandleCreated) { uint d = GetDpiForWindow(c.Handle); if (d > 0) return d / 96f; } } catch (Exception) { }
            try { using (var g = c.CreateGraphics()) { return g.DpiX / 96f; } } catch (Exception) { return 1f; }
        }
    }
}
