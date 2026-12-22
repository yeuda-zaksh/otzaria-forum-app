// התראות Windows רגילות (Toast). בועית המגש הישנה (ShowBalloonTip) לא מוצגת בחלק מהמחשבים.
// הרישום ב-HKCU נמחק בהסרה (setup.cs).
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Security;
using Microsoft.Win32;
using Windows.Data.Xml.Dom;
using Windows.UI.Notifications;

namespace OtzariaForum
{
    public static class Toasts
    {
        const string Id = "OtzariaForum.App";
        const string RegPath = @"Software\Classes\AppUserModelId\" + Id;

        // ההתראות האחרונות נשמרות כדי שאירוע הלחיצה (גם ממרכז ההתראות) לא ייאסף על ידי ה-GC
        static readonly Queue<ToastNotification> recent = new Queue<ToastNotification>();

        // מציג התראה. false = לא ניתן להציג (התראות חסומות או שגיאה), והקורא יכול לחזור לבועית המגש.
        // clicked נקרא מתהליכון של Windows, לא מתהליכון הממשק.
        public static bool Show(string title, string body, string dataDir, Action clicked)
        {
            try
            {
                Register(dataDir);
                XmlDocument xml = new XmlDocument();
                xml.LoadXml("<toast><visual><binding template=\"ToastGeneric\"><text>" + SecurityElement.Escape(Clean(title)) +
                    "</text><text>" + SecurityElement.Escape(Clean(body)) + "</text></binding></visual></toast>");
                ToastNotifier notifier = ToastNotificationManager.CreateToastNotifier(Id);
                ToastNotification toast = new ToastNotification(xml);
                toast.Activated += delegate { clicked(); };
                // התראות חסומות ב-Windows: Show לא זורק שגיאה, לכן בודקים. לפני ההתראה הראשונה הבדיקה עצמה עלולה להיכשל
                try
                {
                    NotificationSetting setting = notifier.Setting;
                    if (setting != NotificationSetting.Enabled) { Log.Write("התראות Windows חסומות: " + setting); return false; }
                }
                catch (Exception) { }
                notifier.Show(toast);
                recent.Enqueue(toast);
                while (recent.Count > 20) recent.Dequeue();
                return true;
            }
            catch (Exception ex) { Log.Write("התראה נכשלה: " + ex.Message); return false; }
        }

        // תווים שאינם חוקיים ב-XML (תווי בקרה או חצי אימוג'י שנחתך) היו מפילים את כל ההתראה
        static string Clean(string s)
        {
            System.Text.StringBuilder b = new System.Text.StringBuilder(s.Length);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (char.IsHighSurrogate(c) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1])) { b.Append(c).Append(s[++i]); }
                else if (!char.IsSurrogate(c) && c < 0xFFFE && (c >= 0x20 || c == '\n')) b.Append(c);
            }
            return b.ToString();
        }

        // רישום השם והסמל שיופיעו בהתראה (למשתמש הנוכחי, בלי הרשאות מנהל)
        static void Register(string dataDir)
        {
            string png = Path.Combine(dataDir, "toast.png");
            if (!File.Exists(png))
            {
                Directory.CreateDirectory(dataDir);
                using (Icon icon = Icon.ExtractAssociatedIcon(System.Windows.Forms.Application.ExecutablePath))
                using (Bitmap bmp = icon.ToBitmap()) bmp.Save(png, ImageFormat.Png);
            }
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(RegPath))
            {
                k.SetValue("DisplayName", "פורום אוצריא");
                k.SetValue("IconUri", png);
            }
        }
    }
}
