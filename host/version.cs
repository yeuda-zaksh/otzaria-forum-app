// מקור יחיד לגרסת התוכנה: משותף לאפליקציה ולמתקין. כדי לצאת בגרסה חדשה מעלים כאן את המספר
// ומפרסמים ב-GitHub Release עם תגית v<מספר> וקובץ OtzariaForum-Setup.exe.
using System;
using System.IO;
using System.Reflection;
using Microsoft.Win32;

// פרטי גרסה בתוך הקבצים (מופיעים ב"מאפיינים" ← "פרטים"). קובץ בלי פרטים כאלה נחשד יותר באנטי-וירוס.
[assembly: AssemblyTitle("Otzaria Forum")]
[assembly: AssemblyDescription("Otzaria Forum desktop app")]
[assembly: AssemblyCompany("Otzaria Forum")]
[assembly: AssemblyProduct("Otzaria Forum")]
[assembly: AssemblyCopyright("Otzaria Forum")]
[assembly: AssemblyVersion(OtzariaForum.AppInfo.Version + ".0")]
[assembly: AssemblyFileVersion(OtzariaForum.AppInfo.Version + ".0")]

namespace OtzariaForum
{
    public static class AppInfo
    {
        public const string Version = "0.5.0";
        public const string Repo = "yeuda-zaksh/otzaria-forum-app";
    }

    // רישום הקישורים otzaria-forum:// למשתמש הנוכחי (המתקין רושם ומסיר)
    public static class UrlProtocol
    {
        const string Key = @"Software\Classes\otzaria-forum";

        public static void Register(string exePath)
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Key))
                {
                    k.SetValue("", "URL:Otzaria Forum");
                    k.SetValue("URL Protocol", "");
                    using (RegistryKey i = k.CreateSubKey("DefaultIcon")) i.SetValue("", "\"" + exePath + "\",0");
                    using (RegistryKey c = k.CreateSubKey(@"shell\open\command")) c.SetValue("", "\"" + exePath + "\" --url \"%1\"");
                }
            }
            catch (Exception) { }
        }

        public static void Unregister()
        {
            try { Registry.CurrentUser.DeleteSubKeyTree(Key, false); } catch (Exception) { }
        }
    }

    // הפעלה עם Windows: קיצור דרך בתיקיית Startup של המשתמש (בלי הרשאות מנהל), והאפליקציה נפתחת ישר למגש (--background).
    // בעבר נעשה שימוש בערך תחת HKCU\...\Run. הוא עדיין מזוהה (תאימות לאחור) ומוסר כשמשנים את ההגדרה או מעדכנים.
    public static class Autostart
    {
        const string LegacyRunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        const string LegacyRunName = "OtzariaForum";
        static string LinkPath { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "OtzariaForum.lnk"); } }

        public static bool Enabled()
        {
            try { if (File.Exists(LinkPath)) return true; } catch (Exception) { }
            try { using (RegistryKey k = Registry.CurrentUser.OpenSubKey(LegacyRunKey)) { return k != null && k.GetValue(LegacyRunName) != null; } }
            catch (Exception) { return false; }
        }

        public static void Set(bool on, string exePath)
        {
            RemoveLegacy();
            try
            {
                if (!on) { if (File.Exists(LinkPath)) File.Delete(LinkPath); return; }
                string dir = Path.GetDirectoryName(LinkPath);
                if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
                Type t = Type.GetTypeFromProgID("WScript.Shell");
                object sh = Activator.CreateInstance(t);
                object sc = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, sh, new object[] { LinkPath });
                Type st = sc.GetType();
                st.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { exePath });
                st.InvokeMember("Arguments", BindingFlags.SetProperty, null, sc, new object[] { "--background" });
                st.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { Path.GetDirectoryName(exePath) });
                st.InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { exePath + ",0" });
                st.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { "Otzaria Forum" });
                st.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
            }
            catch (Exception) { }
        }

        static void RemoveLegacy()
        {
            try { using (RegistryKey k = Registry.CurrentUser.OpenSubKey(LegacyRunKey, true)) { if (k != null) k.DeleteValue(LegacyRunName, false); } }
            catch (Exception) { }
        }
    }
}
