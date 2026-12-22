/*
  פורום אוצריא - ממשק חדש
  אפליקציית אינטרנט עצמאית שמושכת נתונים מה-API של הפורום (NodeBB) ומציגה אותם בעיצוב אוצריא.
  רצה על אותו origin של הפורום (/forum/__app/), ולכן ההתחברות והעוגיות של הפורום פועלות כרגיל.
*/
(() => {
  'use strict';

  const BASE = '/forum';
  /* ---- מסגרת החלון של התוכנה (WebView2): כפתורי החלון בצד שמאל, בתוך הממשק ---- */
  const HOST = !!(window.chrome && window.chrome.webview) || /[?&]host=1\b/.test(location.search);
  // SCRIPT: כשהממשק רץ כסקריפט טמפרמונקי (userscript/wrapper.js), ההתראות והתג עוברים דרכו
  const SCRIPT = typeof OTZ_SCRIPT === 'object' && OTZ_SCRIPT ? OTZ_SCRIPT : null;
  const NOTIFIER = HOST || !!SCRIPT;
  const hostMsg = m => { if (SCRIPT) return SCRIPT.post(m); try { window.chrome.webview.postMessage(m); } catch (e) { /* בדפדפן רגיל אין חלון לשלוט בו */ } };
  if (HOST) document.documentElement.classList.add('host');
  const HCFG = { notify: true, autostart: false, tray: true }; // הגדרות התוכנה (מגיעות מהמארח)
  // בתוכנה document.hasFocus() נשאר לפעמים true גם כשהחלון ממוזער או מאחורי תוכנה אחרת, ולכן המארח מדווח אם החלון בחזית
  let hostFg = null;
  const inFront = () => hostFg === null ? document.hasFocus() : hostFg;
  const userActive = () => inFront() || !!(SCRIPT && SCRIPT.otherTabFocused());
  const WINBAR = HOST ? `<div class="winbar" id="winbar" aria-label="סרגל חלון"><div class="wctl">
      <button class="wbtn wclose" data-win="close" title="סגור" aria-label="סגור"><svg viewBox="0 0 10 10"><path d="M1 1l8 8M9 1 1 9"/></svg></button>
      <button class="wbtn wmax" data-win="max" title="הגדל / שחזר" aria-label="הגדל או שחזר"><svg class="i-max" viewBox="0 0 10 10"><rect x="1" y="1" width="8" height="8"/></svg><svg class="i-rest" viewBox="0 0 10 10"><path d="M3 3V1h6v6H7M1 3h6v6H1z"/></svg></button>
      <button class="wbtn wmin" data-win="min" title="מזער" aria-label="מזער"><svg viewBox="0 0 10 10"><path d="M1 5h8"/></svg></button>
    </div><button class="wbtn wback" data-act="back" title="חזרה" aria-label="חזרה לדף הקודם" disabled><svg viewBox="0 0 10 10"><path d="M1 5h8M5 1l4 4-4 4"/></svg></button></div>` : '';
  const API = BASE + '/api';
  const API3 = BASE + '/api/v3';
  const LOGO = BASE + '/assets/uploads/system/site-logo.png';
  const MAIN_SITE = 'https://otzaria.org/';
  const S = { me: null, csrf: '', cfg: {}, cats: [], unread: 0, chatUnread: 0 };

  /* ---------------- כלי עזר ---------------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  // טקסטים שהפורום מחזיר כמפתח תרגום גולמי ([[topic:post-is-deleted]]) ולא מתורגמים בשרת
  const PH = { 'topic:post-is-deleted': 'פוסט זה נמחק', 'topic:topic-is-deleted': 'נושא זה נמחק', 'topic:post_is_deleted': 'פוסט זה נמחק' };
  // תיקוני HTML שהפורום מחזיר: תמונות עם כתובת מוחלטת של otzaria.org הופכות ליחסיות (כדי שייטענו גם מ-origin אחר), ומפתחות תרגום גולמיים מוחלפים
  const fixHtml = h => String(h).replace(/(src|srcset)="https?:\/\/otzaria\.org\//g, '$1="/').replace(/\[\[([a-z-]+:[a-z_-]+)\]\]/g, (m, k) => PH[k] || m);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const _ta = document.createElement('textarea');
  const dec = s => { _ta.innerHTML = String(s ?? ''); return _ta.value; };
  const T = s => esc(dec(s));
  const enc = encodeURIComponent;
  const fmt = n => { n = Number(n) || 0; if (n >= 10000) return Math.round(n / 1000) + 'k'; if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k'; return String(n); };
  const strip = h => dec(String(h ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

  // נוסח ההתראה (מי, מה ובאיזה נושא). אם הפורום מחזיר מפתח תרגום גולמי ([[notifications:user-posted-to, שם, נושא]]),
  // ממלאים אותו מקובץ השפה של הפורום. טקסט שכבר מתורגם נשאר כמו שהוא
  const NKEY = /^\s*\[\[notifications:([\w.-]+)\s*(?:,([\s\S]*))?\]\]\s*$/;
  function fillNotif(raw, lang) {
    const m = NKEY.exec(String(raw ?? ''));
    if (!m) return strip(raw);
    const tpl = lang && lang[m[1]];
    const args = (m[2] === undefined ? [] : m[2].split(',')).map(a => a.trim().replace(/%2C/gi, ',').replace(/\[\[([a-z-]+:[a-z_-]+)\]\]/g, (x, k) => PH[k] || x));
    if (!tpl) return strip(args.join(' · '));
    return strip(tpl.replace(/<\/?strong[^>]*>/g, '').replace(/%(\d)/g, (x, i) => args[i - 1] ?? ''));
  }
  let nLang = null;
  function notifLang() {
    if (!nLang) nLang = fetch(BASE + '/assets/language/he/notifications.json').then(r => r.ok ? r.json() : Promise.reject()).catch(() => { nLang = null; return null; });
    return nLang;
  }

  function ago(ts) {
    const s = (Date.now() - ts) / 1000;
    if (s < 60) return 'עכשיו';
    const m = s / 60; if (m < 60) { const n = Math.floor(m); return n === 1 ? 'לפני דקה' : `לפני ${n} דקות`; }
    const h = m / 60; if (h < 24) { const n = Math.floor(h); return n === 1 ? 'לפני שעה' : n === 2 ? 'לפני שעתיים' : `לפני ${n} שעות`; }
    const d = h / 24; if (d < 30.4) { const n = Math.floor(d); return n === 1 ? 'אתמול' : n === 2 ? 'לפני יומיים' : `לפני ${n} ימים`; }
    const mo = d / 30.4; if (mo < 12) { const n = Math.floor(mo); return n === 1 ? 'לפני חודש' : n === 2 ? 'לפני חודשיים' : `לפני ${n} חודשים`; }
    const y = Math.floor(mo / 12); return y === 1 ? 'לפני שנה' : y === 2 ? 'לפני שנתיים' : `לפני ${y} שנים`;
  }
  // מספר באותיות עבריות (גימטריה), עם גרש או גרשיים: 11 → י״א, 5787 → ה׳תשפ״ז
  function gematria(n, thousands) {
    const U = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'], Tn = ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ'], H = ['', 'ק', 'ר', 'ש', 'ת'];
    let pre = '';
    if (thousands && n >= 1000) { pre = U[Math.floor(n / 1000) % 10] + '׳'; }
    n %= 1000;
    let s = '';
    while (n >= 400) { s += 'ת'; n -= 400; }
    if (n >= 100) { s += H[Math.floor(n / 100)]; n %= 100; }
    if (n === 15) s += 'טו'; else if (n === 16) s += 'טז'; else s += Tn[Math.floor(n / 10)] + U[n % 10];
    if (s.length === 1) return pre + s + '׳';
    return pre + s.slice(0, -1) + '״' + s.slice(-1);
  }
  // תאריך עברי באותיות בלבד: י״א בטבת ה׳תשפ״ז
  function hdate(ts) {
    try {
      const p = {}; new Intl.DateTimeFormat('he-u-ca-hebrew', { day: 'numeric', month: 'long', year: 'numeric' }).formatToParts(ts).forEach(x => { p[x.type] = x.value; });
      const day = parseInt(p.day, 10), year = parseInt(p.year, 10);
      if (!day || !year || !p.month) throw 0;
      return `${gematria(day)} ב${p.month} ${gematria(year, true)}`;
    } catch (e) { return new Date(ts).toLocaleDateString('he-IL'); }
  }
  function gdate(ts) { return hdate(ts) + ', ' + new Date(ts).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }); }

  const IC = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    msg: '<path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    up: '<path d="m18 15-6-6-6 6"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
    dots: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
    flag: '<path d="M4 22V4M4 4h13l-2 4 2 4H4"/>',
    download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>',
    undo: '<path d="M3 7v6h6M3 13a9 9 0 1 0 3-7"/>',
    pencil: '<path d="M12 20h9M16.500 3.500a2.120 2.120 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    next: '<path d="m9 18 6-6-6-6"/>',
    prev: '<path d="m15 18-6-6 6-6"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    reply: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v3"/>',
    bookmark: '<path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
    heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
    pin: '<path d="M12 17v5M9 3h6l-1 7 3 3v2H7v-2l3-3z"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    thumbup: '<path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.280a2 2 0 0 0 2-1.700l1.380-9a2 2 0 0 0-2-2.300zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/>',
    thumbdown: '<path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.720a2 2 0 0 0-2 1.700l-1.380 9a2 2 0 0 0 2 2.300zm7-13h2.670A2.310 2.310 0 0 1 22 4v7a2.310 2.310 0 0 1-2.330 2H17"/>',
    tick: '<path d="m5 12.5 4.500 4.500L19 7.500"/>',
    tick2: '<path d="m1.500 12.500 4.500 4.500L15 8M9 16l1 1L21 7.500"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M22 21a7 7 0 0 0-4-6.3"/>',
    book: '<path d="M2 4h7a3 3 0 0 1 3 3v14a2 2 0 0 0-2-2H2zM22 4h-7a3 3 0 0 0-3 3v14a2 2 0 0 1 2-2h8z"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    flame: '<path d="M12 22a7 7 0 0 0 7-7c0-4-3-6-4-10-3 2-6 5-6 9 0 1 .3 1.8 1 2.5-1.5-.3-2.5-1.5-2.5-3C5 15 5 22 12 22z"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 17h.01"/>',
    ext: '<path d="M14 4h6v6M10 14 20 4M20 14v6H4V4h6"/>',
    out: '<path d="M9 21H5V3h4M16 17l5-5-5-5M21 12H9"/>',
    home: '<path d="M3 11 12 3l9 8v10h-6v-6H9v6H3z"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    chat: '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.6 8.6 0 0 1-3.8-.9L3 21l1.9-5.2A8.4 8.4 0 0 1 4 11.5 8.5 8.5 0 0 1 12.5 3 8.4 8.4 0 0 1 21 11.5z"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
    strike: '<path d="M4 12h16M7.5 6.5C8.3 5.5 9.9 5 12 5c3 0 5 1.2 5 3M16.5 15.5c0 2-2 3.5-4.500 3.500-3 0-5-1.200-5-3"/>',
    heading: '<path d="M6 4v16M18 4v16M6 12h12"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-8 8"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    spoiler: '<path d="M3 3l18 18M10.600 6.100A9.600 9.600 0 0 1 12 6c6.500 0 10 6 10 6a17 17 0 0 1-3.200 3.700M6.400 7.600A17 17 0 0 0 2 12s3.500 6 10 6c1.500 0 2.800-.3 4-.8"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-5M12 8h.01"/>',
    palette: '<path d="M12 3a9 9 0 1 0 0 18c1.500 0 2-1 1.500-2.200-.5-1.200.3-2.300 1.600-2.300H17a4 4 0 0 0 4-4C21 6.500 17 3 12 3z"/><circle cx="7.500" cy="11" r="1"/><circle cx="10" cy="7.500" r="1"/><circle cx="15" cy="7.500" r="1"/>',
    align: '<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>',
    header: '<path d="M4 7V5h16v2M12 5v14M9 19h6"/>',
    filecode: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M10 13l-2 2 2 2M14 13l2 2-2 2"/>',
    poll: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
    expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
    smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>',
    clip: '<path d="m21 11-9 9a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8l8.5-8.5"/>',
    unread: '<circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="9"/>',
    send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
    bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
    italic: '<path d="M19 4h-9M14 20H5M15 4 9 20"/>',
    quote: '<path d="M3 21c3 0 7-1 7-8V5H4v6h4M14 21c3 0 7-1 7-8V5h-6v6h4"/>',
    code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>'
  };
  const ico = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n] || ''}</svg>`;

  /* ---------------- רשת ---------------- */
  const cache = new Map();
  // מקטעי "." ו-".." בנתיב היו מוציאים את הבקשה מה-API (למשל אל קובץ שהועלה לפורום), ותוכנו היה מוצג כדף
  const badPath = p => /(^|[\/\\])(\.|%2e){1,2}([\/\\]|$)/i.test(String(p).split(/[?#]/)[0].replace(/[\t\r\n]/g, ''));
  async function api(path, opt = {}) {
    if (badPath(path)) { const e = new Error('HTTP 404'); e.status = 404; throw e; }
    if (S.blocked) throw new Error('blocked');
    const hit = cache.get(path);
    if (!opt.fresh && hit && Date.now() - hit.t < 30000) return hit.d;
    let r;
    try { r = await fetch(API + path, { credentials: 'same-origin', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined }); }
    catch (e) { const saved = await offLoad(path); if (saved) return saved; throw e; } // רק כשל רשת, לא שגיאת שרת
    if (!r.ok) {
      // 401/403 כשאנחנו "מחוברים": ייתכן שהסשן פג. בודקים ברקע מול הפורום
      if ((r.status === 401 || r.status === 403) && S.me && Date.now() - sessAt > 10000) { sessAt = Date.now(); checkSession(); }
      const e = new Error('HTTP ' + r.status); e.status = r.status; throw e;
    }
    const d = await r.json();
    cache.delete(path); cache.set(path, { t: Date.now(), d });
    if (offAt) offBanner(false);
    offSave(path, d);
    while (cache.size > 24) cache.delete(cache.keys().next().value); // מטמון מוגבל: בלי זה כל דף שנטען נשאר בזיכרון
    return d;
  }
  async function write(method, path, body) {
    if (S.blocked) throw new Error('blocked');
    const r = await withCsrf(() => fetch(API3 + path, {
      method, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': S.csrf, Accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    }));
    let j = null; try { j = await r.json(); } catch (e) { /* ללא גוף */ }
    if (!r.ok) {
      const m = (j && j.status && j.status.message) || ('שגיאה ' + r.status);
      const e = new Error(m); e.status = r.status; throw e;
    }
    cache.clear();
    return j && j.response !== undefined ? j.response : j;
  }
  async function refreshConfig() {
    const r = await fetch(API + '/config', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    S.cfg = await r.json(); S.csrf = S.cfg.csrf_token || '';
    lsSet('otz-cfg', JSON.stringify(Object.assign({}, S.cfg, { csrf_token: '' })));
    return S.cfg;
  }
  // בדיקת הסשן מול הפורום. מחזיר את ההגדרות, או null אם אין חיבור (ואז לא משנים כלום)
  let sessP = null, sessAt = 0;
  function checkSession() {
    if (sessP) return sessP;
    sessP = refreshConfig().then(c => {
      if (S.me && c.loggedIn === false) sessionLost();
      else if (S.me && c.uid && c.uid !== S.me.uid) location.reload(); // משתמש אחר התחבר באותו דפדפן
      return c;
    }).catch(() => null).finally(() => { sessP = null; });
    return sessP;
  }
  // בקשה שנדחתה: ייתכן שאסימון ההגנה (CSRF) התיישן. טוענים אותו מחדש ומנסים פעם אחת נוספת
  async function withCsrf(send) {
    const r = await send();
    if (r.status !== 401 && r.status !== 403) return r;
    const old = S.csrf, wasIn = !!S.me, c = await checkSession();
    if (wasIn && c && c.loggedIn === false) { const e = new Error('פג תוקף ההתחברות. התחבר שוב.'); e.status = 401; throw e; }
    return c && S.csrf !== old ? send() : r;
  }
  function sessionLost() {
    if (!S.me) return;
    S.me = null; S.unread = 0; S.chatUnread = 0; S.unreadTopics = 0;
    cache.clear(); offClear(); sio.stop(); updateUserBox();
    loginDialog('פג תוקף ההתחברות. התחבר שוב כדי להמשיך. מה שכתבת נשמר.'); // לא מרנדרים מחדש, כדי לא לאבד טקסט
  }
  async function loadSession() {
    try { await refreshConfig(); } catch (e) { if (!S.cfg || !S.cfg.relative_path) { try { S.cfg = JSON.parse(lsGet('otz-cfg')) || {}; } catch (x) { /* */ } } } // בלי רשת: ההגדרות האחרונות
    const c = await api('/categories', { fresh: true });
    S.cats = c.categories || [];
    const wasIn = !!S.me;
    S.me = c.loggedIn ? c.loggedInUser : null;
    if (!wasIn) sio.stop(); // חיבור שנפתח כאורח אינו מקבל את אירועי החשבון
    if (S.me) {
      // נתונים מקומיים של חשבון אחר (טיוטות, הגדרות התראות) לא עוברים לחשבון הנוכחי
      try { const o = localStorage.getItem('otz-owner'); if (o && o !== String(S.me.uid)) clearLocalData(); localStorage.setItem('otz-owner', String(S.me.uid)); } catch (e) { /* */ }
      sio.start();
      setTimeout(() => pullNotifFromForum(false), 0); fetchNotifs().then(applyRead).catch(() => {});
    } else { sio.stop(); offClear(); } // אורח: לא משאירים עותקים של תוכן שנצפה כמשתמש
  }
  // אחרי פעולה שהצליחה: כשל ברענון הפרטים לא יוצג כאילו הפעולה נכשלה
  const refreshSession = async () => { try { await loadSession(); updateUserBox(); } catch (e) { /* יתעדכן בהמשך */ } };

  /* ---------------- רכיבים ---------------- */
  function avatar(u, size = 40) {
    u = u || {};
    const name = dec(u.displayname || u.username || '?');
    const st = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.44)}px`;
    if (u.picture) return `<img class="av" style="${st}" src="${esc(u.picture)}" alt="" loading="lazy">`;
    return `<span class="av av-t" style="${st};background:${esc(u['icon:bgColor'] || '#805610')}">${esc(u['icon:text'] || name.charAt(0) || '?')}</span>`;
  }
  const userHref = u => `#/user/${enc(u.userslug || '')}`;
  const topicHref = (t, page) => `#/topic/${t.tid}/${enc(String(t.slug || '').split('/')[1] || '')}${page > 1 ? '?page=' + page : ''}`;
  const catHref = c => `#/category/${c.cid}/${enc(String(c.slug || '').split('/')[1] || '')}`;

  function catChip(c) {
    if (!c) return '';
    const bg = c.bgColor || '#fbdebc', fg = c.color || '#56442a';
    return `<a class="chip chip-cat" href="${catHref(c)}" style="--cb:${esc(bg)};--cf:${esc(fg)}"><i></i>${T(c.name)}</a>`;
  }
  const tagChip = t => `<a class="chip chip-tag" href="#/tag/${enc(t.value)}">${T(t.value)}</a>`;
  function groups(u) {
    let g = [];
    try { g = JSON.parse(u.groupTitle || '[]'); } catch (e) { g = u.groupTitle ? [u.groupTitle] : []; }
    return (Array.isArray(g) ? g : []).filter(Boolean).map(x => `<span class="badge-g">${T(x)}</span>`).join('');
  }

  function topicRow(t) {
    const u = t.user || {};
    const flags = [
      t.pinned ? `<span class="flag" title="נעוץ">${ico('pin')}</span>` : '',
      t.locked ? `<span class="flag" title="נעול">${ico('lock')}</span>` : ''
    ].join('');
    const tags = (t.tags || []).slice(0, 4).map(tagChip).join('');
    const last = t.teaser && t.teaser.user ? t.teaser : null;
    return `<article class="trow ${S.me && t.unread ? 'is-unread' : ''}">
      <a class="trow-av" href="${userHref(u)}" title="${T(u.displayname || u.username)}">${avatar(u, 44)}</a>
      <div class="trow-main">
        <h3 class="trow-title"><a href="${topicHref(t)}" data-mainpid="${Number(t.mainPid) || ''}">${flags}${T(t.title)}</a></h3>
        <div class="trow-meta">${catChip(t.category)}${tags}</div>
        <div class="trow-sub">${T(u.displayname || u.username)} · ${ago(t.timestamp)}${last ? ` · תגובה אחרונה: ${T(last.user.displayname || last.user.username)}, ${ago(last.timestamp)}` : ''}</div>
      </div>
      <div class="trow-stats">
        ${t.thumbs && t.thumbs[0] ? `<img class="trow-thumb" src="${esc(t.thumbs[0].url)}" alt="" loading="lazy">` : ''}
        <span class="stat" title="תגובות">${ico('msg')}<b>${fmt(Math.max((t.postcount || 1) - 1, 0))}</b></span>
        <span class="stat" title="צפיות">${ico('eye')}<b>${fmt(t.viewcount)}</b></span>
        ${t.votes ? `<span class="stat" title="הצבעות">${ico('up')}<b>${fmt(t.votes)}</b></span>` : ''}
      </div>
    </article>`;
  }
  const topicList = ts => ts && ts.length ? `<div class="tlist">${ts.map(topicRow).join('')}</div>` : emptyState('אין כאן נושאים עדיין', 'כשיפורסמו נושאים הם יופיעו כאן.');
  const emptyState = (a, b) => `<div class="card empty"><h3>${a}</h3><p>${b || ''}</p></div>`;

  function pager(p, base) {
    if (!p || !p.pageCount || p.pageCount < 2) return '';
    const cur = p.currentPage, n = p.pageCount;
    const href = pg => `${base}${base.includes('?') ? '&' : '?'}page=${pg}`;
    const set = new Set([1, 2, cur - 1, cur, cur + 1, n - 1, n]);
    const nums = [...set].filter(x => x >= 1 && x <= n).sort((a, b) => a - b);
    let out = '', prev = 0;
    for (const x of nums) {
      if (prev && x - prev > 1) out += '<span class="pg-gap">…</span>';
      out += `<a class="pg ${x === cur ? 'on' : ''}" href="${href(x)}">${x}</a>`;
      prev = x;
    }
    return `<nav class="pager" aria-label="עימוד">
      ${cur > 1 ? `<a class="pg pg-nav" href="${href(cur - 1)}">${ico('next')}הקודם</a>` : ''}
      ${out}
      ${cur < n ? `<a class="pg pg-nav" href="${href(cur + 1)}">הבא${ico('prev')}</a>` : ''}
    </nav>`;
  }

  function pageHead(title, sub, extra = '') {
    return `<header class="phead"><div><h1 class="vilna">${title}</h1><div class="gold-rule"><i></i></div>${sub ? `<p class="lead">${sub}</p>` : ''}</div>${extra}</header>`;
  }
  const skeleton = () => `<div class="sk">${'<div class="sk-row"></div>'.repeat(6)}</div>`;
  function errorView(e) {
    const m = e && e.status === 404 ? 'הדף שחיפשת לא נמצא.' : e && (e.status === 401 || e.status === 403) ? 'כדי לראות את התוכן הזה צריך להתחבר.' : 'לא הצלחנו לטעון את התוכן. בדוק את החיבור לאינטרנט ונסה שוב.';
    return `<div class="card empty"><h3>משהו השתבש</h3><p>${m}</p><p>${e && (e.status === 401 || e.status === 403) && !S.me ? '<button class="btn btn-primary" data-act="login">התחברות</button>' : '<button class="btn btn-sec" data-act="reload">נסה שוב</button>'}</p></div>`;
  }

  /* ---------------- מעטפת ---------------- */
  const NAV = [
    ['#/', 'ראשי', 'home'], ['#/recent', 'אחרונים', 'clock'], ['#/unread', 'לא נקראו', 'unread'], ['#/popular', 'פופולרי', 'flame'],
    ['#/unsolved', 'לא נפתר', 'help'], ['#/categories', 'קטגוריות', 'grid'], ['#/tags', 'תגיות', 'tag'], ['#/users', 'משתמשים', 'users'], ['#/groups', 'קבוצות', 'users']
  ];
  function renderShell() {
    const cats = (S.cats || []).filter(c => !c.disabled);
    document.body.innerHTML = `
    <div class="app">
      <aside class="side" id="side" aria-label="תפריט צד">
        <div class="side-top">
          <a class="brand" href="#/"><img src="${LOGO}" alt=""><span class="vilna">פורום אוצריא</span></a>
          <div class="side-tools"><button class="iconbtn" id="themeBtn" title="מצב כהה / בהיר" aria-label="החלף מצב תצוגה"></button><a class="iconbtn" href="#/settings/look" title="צבע בסיס" aria-label="צבע בסיס">${ico('palette')}</a><button class="iconbtn" id="collapseBtn" data-act="collapse" title="צמצם / הרחב את הסרגל" aria-label="צמצם או הרחב את סרגל הצד">${ico('panel')}</button></div>
        </div>
        <form class="sbox" id="sbox" role="search"><button type="submit" aria-label="חפש" data-act="sexpand">${ico('search')}</button><input type="search" id="q" placeholder="חיפוש בפורום" aria-label="חיפוש"></form>
        <nav class="snav" id="mainnav" aria-label="ניווט ראשי">${NAV.map(n => `<a href="${n[0]}" data-nav="${n[0]}" title="${n[1]}"${n[0] === '#/unread' && !S.me ? ' hidden' : ''}>${ico(n[2])}<span>${n[1]}</span>${n[0] === '#/unread' ? '<em class="ncount" id="unreadCount" hidden></em>' : ''}</a>`).join('')}</nav>
        <div class="snav-h">קטגוריות</div>
        <nav class="scats" id="scats" aria-label="קטגוריות">${cats.map(c => `<a href="${catHref(c)}" data-cid="${c.cid}" title="${esc(dec(c.name))}"><i style="background:${esc(c.bgColor || '#e9b96a')}"></i><span>${T(c.name)}</span></a>`).join('')}</nav>
        <div class="side-foot">
          <a class="donate" href="#/page/Donations" title="תרום לאוצריא">${ico('heart')}<span>תרום לאוצריא</span></a>
          <div id="userbox"></div>
        </div>
      </aside>
      <div class="main">
        ${WINBAR}
        <div class="mbar"><button class="iconbtn" data-act="menu" aria-label="תפריט">${ico('list')}</button><a class="brand" href="#/"><img src="${LOGO}" alt=""><span class="vilna">פורום אוצריא</span></a></div>
        <main id="view" tabindex="-1"></main>
        <footer class="foot"><div class="foot-in">
          <span class="vilna foot-brand">פורום אוצריא</span>
          <nav><a href="${MAIN_SITE}" target="_blank" rel="noopener">אתר אוצריא</a><a href="${MAIN_SITE}library/" target="_blank" rel="noopener">ספריית אוצריא</a><a href="#/page/terms">חוקי הפורום</a><a href="#/glossary">מילון מונחים</a><a href="#/contact">צור קשר</a></nav>
        </div></footer>
      </div>
      <div class="side-scrim" data-act="menu"></div>
    </div>
    <div id="layer"></div><div id="layer2"></div><div id="toasts" aria-live="polite"></div>`;
    updateUserBox(); updateThemeBtn();
    $('#sbox').addEventListener('submit', e => { e.preventDefault(); const q = $('#q').value.trim(); if (q) { location.hash = '#/search?q=' + enc(q); } });
    $('#themeBtn').addEventListener('click', toggleTheme);
    if (window.__addGrips) window.__addGrips();
  }
  function updateUserBox() {
    const b = $('#userbox'); if (!b) return;
    updateUnreadNav(); refreshUnreadTopics();
    if (!S.me) { b.innerHTML = `<div class="ubtns guest"><button class="btn btn-primary" data-act="login" title="התחברות">${ico('user')}<span class="lbl">התחברות</span></button><a class="btn btn-sec" title="הרשמה" href="#/register">הרשמה</a>${HOST ? `<button type="button" class="iconbtn" data-act="hostset" title="הגדרות התוכנה" aria-label="הגדרות התוכנה">${ico('info')}</button>` : ''}</div>`; return; }
    b.innerHTML = `<div class="ubtns">
      <button class="uchip" data-act="umenu" aria-haspopup="true" title="${esc(dec(S.me.displayname || S.me.username))}">${avatar(S.me, 34)}<span>${T(S.me.displayname || S.me.username)}</span>${ico('down', 'sm')}</button>
      <a class="iconbtn" id="chatBtn" href="#/chats" title="הודעות" aria-label="הודעות">${ico('chat')}<span class="dot" id="chatDot" hidden></span></a>
      <button class="iconbtn" id="bell" data-act="notifs" title="התראות" aria-label="התראות">${ico('bell')}<span class="dot" id="bellDot" hidden></span></button>
    </div>`;
    updateBell(); updateChatDot(); refreshChatUnread();
  }
  function updateChatDot() { updateUnreadNav(); sendBadge(); const d = $('#chatDot'); if (d) { d.hidden = !S.chatUnread; d.textContent = S.chatUnread > 9 ? '9+' : S.chatUnread; } }
  function updateUnreadNav() {
    $$('[data-nav="#/unread"]').forEach(a => { a.hidden = !S.me; });
    const c = $('#unreadCount'); if (c) { c.hidden = !S.unreadTopics; c.textContent = S.unreadTopics > 99 ? '99+' : S.unreadTopics; }
  }
  async function refreshUnreadTopics() {
    if (!S.me) { S.unreadTopics = 0; updateUnreadNav(); return; }
    const was = S.unreadTopics;
    try { const n = await api('/unread/total', { fresh: true }); S.unreadTopics = typeof n === 'number' ? n : (+n || 0); } catch (e) { return; }
    updateUnreadNav();
    // המונה השתנה והמשתמש צופה ברשימת נושאים: מרעננים אותה שקט, כדי שההודעה החדשה תופיע בלי רענון ידני
    if (was != null && S.unreadTopics !== was && /^#\/(?:(?:recent|unread|popular|unsolved)(?:\?.*)?|category\/.*|)$/.test(location.hash || '#/') && !$('#layer .dialog') && !$('#pop')) route(true);
  }
  // תג על כפתור שורת המשימות: התראות + שיחות פרטיות שלא נקראו (נשלח למארח רק כשהמספר משתנה)
  let lastBadge = -1;
  function sendBadge() { if (!NOTIFIER) return; const n = S.me ? (S.unread || 0) + (S.chatUnread || 0) : 0; if (n !== lastBadge) { lastBadge = n; hostMsg('badge:' + n); } }
  function updateBell() { sendBadge(); const d = $('#bellDot'); if (d) { d.hidden = !S.unread; d.textContent = S.unread > 9 ? '9+' : S.unread; } }
  function setActiveNav() {
    const h = location.hash.split('?')[0] || '#/';
    $$('#mainnav a').forEach(a => {
      const t = a.getAttribute('data-nav');
      const on = t === '#/' ? (h === '#/' || h === '#' || h === '') : (h === t || h.startsWith(t + '/') || (t === '#/categories' && h === '#/categories') || (t === '#/tags' && h.startsWith('#/tag/')) || (t === '#/users' && h.startsWith('#/user/')) || (t === '#/chats' && h.startsWith('#/chat/')));
      a.classList.toggle('on', on);
    });
    const m = h.match(/^#\/category\/(\d+)/);
    $$('#scats a').forEach(a => a.classList.toggle('on', !!m && a.dataset.cid === m[1]));
    const s = $('#side'); if (s) s.classList.remove('open');
  }

  /* ---------------- ערכת נושא ---------------- */
  function applyTheme() {
    let t = null; try { t = localStorage.getItem('otz-theme'); } catch (e) { /* ללא אחסון */ }
    if (!t) t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = t;
    applyAccent(savedAccent());
  }
  // צבע בסיס: הגוונים של בורר הצבעים באוצריא. מהצבע שנבחר לוקחים רק גוון ורוויה (OKLCH), והבהירות נשארת של הערכה
  const ACCENTS = [['#f44336', 'אדום'], ['#e91e63', 'ורוד'], ['#9c27b0', 'סגול'], ['#673ab7', 'סגול עמוק'], ['#3f51b5', 'אינדיגו'], ['#2196f3', 'כחול'], ['#03a9f4', 'תכלת'], ['#00bcd4', 'ציאן'], ['#009688', 'טורקיז'], ['#4caf50', 'ירוק'], ['#8bc34a', 'ירוק בהיר'], ['#cddc39', 'ליים'], ['#ffeb3b', 'צהוב'], ['#ffc107', 'ענבר'], ['#ff9800', 'כתום'], ['#ff5722', 'כתום עמוק'], ['#795548', 'חום'], ['#9e9e9e', 'אפור'], ['#607d8b', 'אפור כחלחל']];
  function savedAccent() { try { return localStorage.getItem('otz-accent') || ''; } catch (e) { return ''; } }
  function applyAccent(hex) {
    const el = document.documentElement;
    if (!/^#[0-9a-f]{6}$/i.test(hex)) { delete el.dataset.accent; return; }
    const [r, g, b] = [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); });
    const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
    const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
    const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
    const A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, B = .0259040371 * l + .7827717662 * m - .808675766 * s;
    el.style.setProperty('--acc-h', (Math.atan2(B, A) * 180 / Math.PI + 360) % 360);
    el.style.setProperty('--acc-c', Math.min(1.5, Math.hypot(A, B) / .11).toFixed(2));
    el.dataset.accent = hex.toLowerCase();
  }
  function setAccent(hex) {
    try { if (hex) localStorage.setItem('otz-accent', hex); else localStorage.removeItem('otz-accent'); } catch (e) { /* ללא אחסון */ }
    applyAccent(hex);
    const cur = document.documentElement.dataset.accent || '';
    $$('.swatch[data-c]').forEach(x => { x.classList.toggle('on', x.dataset.c === cur); x.setAttribute('aria-pressed', x.dataset.c === cur); });
    const c = $('.swatch.custom'); if (c) c.classList.toggle('on', !!cur && !ACCENTS.some(a => a[0] === cur));
  }
  function lookPanel() {
    const cur = savedAccent().toLowerCase();
    const sw = (c, name, color) => `<button type="button" class="swatch ${c === cur ? 'on' : ''}" data-act="accent" data-c="${c}" style="--sw:${color}" title="${name}" aria-label="${name}" aria-pressed="${c === cur}"></button>`;
    return `<h3 class="vilna">צבע בסיס</h3><p class="muted">הצבע נשמר במחשב הזה, ומתאים גם למצב כהה.</p>
      <div class="swatches">${sw('', 'ברירת מחדל', '#805610')}${ACCENTS.map(a => sw(a[0], a[1], a[0])).join('')}
      <label class="swatch custom ${cur && !ACCENTS.some(a => a[0] === cur) ? 'on' : ''}" title="צבע אחר"><input type="color" class="accpick" value="${cur || '#805610'}" aria-label="צבע אחר"></label></div>${fontPanel()}`;
  }
  function applySide() { let v = null; try { v = localStorage.getItem('otz-side'); } catch (e) { /* */ } document.documentElement.dataset.side = v === 'mini' ? 'mini' : 'full'; }
  function toggleSide() { const v = document.documentElement.dataset.side === 'mini' ? 'full' : 'mini'; document.documentElement.dataset.side = v; try { localStorage.setItem('otz-side', v); } catch (e) { /* */ } }
  function toggleTheme() {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('otz-theme', t); } catch (e) { /* ללא אחסון */ }
    updateThemeBtn();
  }
  function updateThemeBtn() { const b = $('#themeBtn'); if (b) b.innerHTML = ico(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon'); }

  /* ---------------- הודעות, חלונות ותפריטים ---------------- */
  function toast(msg, kind = '') {
    if (!$('#toasts')) return; // מסך טעינה או שבת
    const el = document.createElement('div'); el.className = 'toast ' + kind; el.textContent = msg;
    $('#toasts').appendChild(el); setTimeout(() => el.classList.add('out'), 3800); setTimeout(() => el.remove(), 4300);
  }
  function modal(html, cls = '') {
    const over = !!$('#editForm'); // חלון שנפתח מתוך העריכה מוצג מעליה ולא מחליף אותה
    if (!over) closeModal();
    const l = $(over ? '#layer2' : '#layer');
    if (!l) return;
    l.innerHTML = `<div class="scrim" data-act="close"></div><div class="dialog ${cls}" role="dialog" aria-modal="true"><button class="iconbtn dclose" data-act="close" aria-label="סגור">${ico('x')}</button>${html}</div>`;
    const f = $('input,textarea,select', l); if (f) setTimeout(() => f.focus(), 30);
  }
  const closeModal = () => { const l2 = $('#layer2'), top = l2 && l2.firstChild ? l2 : $('#layer'); if (top) top.innerHTML = ''; if (S._upd === 'ask' && !$('#updBtns')) { S._upd = ''; hostMsg('upd:no'); } }; // סגירת חלון העדכון בלי לבחור = "אחר כך"
  // סגירה ביוזמת המשתמש: אם יש טקסט שלא נשמר, שואלים קודם
  function dismissModal() {
    if (!($('#layer2') && $('#layer2').firstChild)) {
      if ($$('#editForm textarea, #flagForm textarea').some(t => t.value !== t.defaultValue) && !confirm('לסגור בלי לשמור את מה שכתבת?')) return;
      const ef = $('#editForm'); if (ef) writeDraft(draftKey(ef), null);
    }
    closeModal();
  }
  // חלונית צפה: מיקום קבוע ביחס לחלון (fixed), כך שלעולם לא מאריכה את הדף ולא גוררת גלילה. גובהה מוגבל וגולל בפנים.
  // המיקום מחושב מחדש בכל פעם שהתוכן משתנה (למשל "טוען…" שמוחלף ברשימה ארוכה).
  function placePop(p, anchor) {
    const r = anchor.getBoundingClientRect(), w = p.offsetWidth, h = Math.min(p.offsetHeight, innerHeight - 16);
    const top = r.bottom + 8 + h > innerHeight ? r.top - h - 8 : r.bottom + 8; // מעל הכפתור אם אין מקום מתחתיו (למשל בתחתית סרגל הצד)
    p.style.top = Math.max(8, Math.min(top, innerHeight - h - 8)) + 'px';
    p.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px'; // מיושר לקצה הימני של הכפתור, בתוך גבולות המסך
  }
  function popover(anchor, html) {
    closePop();
    const p = document.createElement('div'); p.className = 'pop'; p.id = 'pop'; p.innerHTML = html;
    document.body.appendChild(p);
    placePop(p, anchor);
    new MutationObserver(() => placePop(p, anchor)).observe(p, { childList: true, subtree: true });
  }
  const closePop = () => { const p = $('#pop'); if (p) p.remove(); };

  function loginDialog(msg) {
    modal(`<h2 class="vilna">התחברות</h2><p class="muted">${msg || 'התחבר כדי להגיב, להצביע ולפתוח נושאים חדשים.'}</p>
      <form id="loginForm" class="form">
        <label>שם משתמש או אימייל<input name="username" autocomplete="username" required></label>
        <label>סיסמה<input name="password" type="password" autocomplete="current-password" required></label>
        <label class="check"><input type="checkbox" name="remember" checked> זכור אותי</label>
        <div class="err" id="loginErr" hidden></div>
        <button class="btn btn-primary btn-block" type="submit">התחברות</button>
        <div class="or"><span>או</span></div>
        <a class="btn btn-google btn-block" id="googleBtn" href="${BASE}/auth/google">${GOOGLE_SVG}המשך עם Google</a>
        <div class="fl"><a href="#/reset" data-act="close">שכחתי סיסמה</a><a href="#/register" data-act="close">אין לי חשבון, הרשמה</a></div>
      </form>`, 'dlg-sm');
    $('#loginForm').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target, btn = $('button[type=submit]', f), err = $('#loginErr');
      btn.disabled = true; err.hidden = true;
      try {
        await refreshConfig().catch(() => {}); // אסימון טרי; לא מנסים שוב אחרי כשל, כדי לא לספור פעמיים ניסיון סיסמה
        const r = await fetch(BASE + '/login', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'x-csrf-token': S.csrf, Accept: 'application/json' },
          body: JSON.stringify({ username: f.username.value.trim(), password: f.password.value, remember: f.remember.checked ? 'on' : '', _csrf: S.csrf, noscript: 'false' })
        });
        if (!r.ok) { let m = ''; try { m = await r.text(); } catch (x) { /* */ } throw new Error(/invalid|credentials|שגוי|login/i.test(m) || r.status === 403 ? 'שם המשתמש או הסיסמה שגויים.' : 'ההתחברות נכשלה. נסה שוב.'); }
        cache.clear(); await refreshSession(); closeModal(); toast('התחברת בהצלחה', 'ok'); route();
      } catch (x) { err.textContent = x.message; err.hidden = false; btn.disabled = false; }
    });
  }
  function clearLocalData() {
    try {
      Object.keys(localStorage).filter(k => k.startsWith('otz-draft:') || k === 'otz-chatseen' || k === 'otz-notif' || k === 'otz-owner').forEach(k => localStorage.removeItem(k));
    } catch (e) { /* */ }
    offClear();
    Object.assign(NCFG, { chat: 1, mention: 1, reply: 1, topic: 1, follow: 1, like: 0, other: 1, preview: 1 }); // הגדרות ההתראות שייכות לחשבון שהתנתק
  }
  async function logout() {
    let drafts = false; try { drafts = Object.keys(localStorage).some(k => k.startsWith('otz-draft:')); } catch (e) { /* */ }
    if (drafts && !confirm('יש טיוטות שלא נשלחו, והן יימחקו. להתנתק?')) return;
    try { await withCsrf(() => fetch(BASE + '/logout', { method: 'POST', credentials: 'same-origin', headers: { 'x-csrf-token': S.csrf, Accept: 'application/json' } })); } catch (e) { /* */ }
    sio.stop(); ROOMS.map = null;
    cache.clear(); S.me = null; S.unread = 0; S.chatUnread = 0; S.unreadTopics = 0;
    clearLocalData();
    await refreshSession(); updateUserBox(); toast('התנתקת'); route();
  }
  function needLogin(msg) { if (S.me) return false; loginDialog(msg); return true; }

  const notifHref = p => !p ? '#' : /^https?:/i.test(p) || p.startsWith(BASE + '/') ? p : BASE + (p[0] === '/' ? '' : '/') + p;
  // לחיצה על התראה מסמנת אותה כנקראה מיד. זוכרים מקומית (nid -> זמן) כדי שתשובה שכבר הייתה בדרך לא תחזיר את הנקודה האדומה
  const readHere = new Map();
  let notifList = [];
  function applyRead(list) {
    notifList = list.map(x => !x.read && readHere.get(String(x.nid)) >= (x.datetime || 0) ? Object.assign({}, x, { read: true }) : x);
    S.unread = notifList.filter(x => !x.read).length; updateBell(); sndCount('bell', S.unread);
    return notifList;
  }
  function markNotifsRead(match) {
    const hit = notifList.filter(x => !x.read && match(x));
    if (!hit.length) return;
    hit.forEach(x => {
      const nid = String(x.nid);
      readHere.set(nid, x.datetime || 0);
      write('PUT', `/notifications/${enc(x.nid)}/read`).catch(() => sio.emit('notifications.markRead', x.nid)).catch(() => readHere.delete(nid));
    });
    applyRead(notifList);
  }
  // אותו מקור כמו תפריט ההתראות באתר. /api/notifications מאחד את כל ההיסטוריה של כל שיחה ונושא להתראה אחת
  // ("122 הודעות חדשות"), ולכן משמש רק כגיבוי כשאין חיבור socket
  async function fetchNotifs() {
    try {
      const d = await sio.emit('notifications.get', null);
      return (d.unread || []).concat(d.read || []);
    } catch (e) { return (await api('/notifications', { fresh: true })).notifications || []; }
  }
  async function showNotifs(anchor) {
    popover(anchor, '<div class="pop-h">התראות</div><div class="pop-b muted">טוען…</div>');
    try {
      const list = applyRead(await fetchNotifs());
      const lang = list.some(n => NKEY.test(n.bodyShort || '')) ? await notifLang() : null;
      const body = list.length ? list.slice(0, 12).map(n => `<a class="pop-i ${n.read ? '' : 'new'}" data-nid="${esc(n.nid)}" href="${esc(notifHref(n.path))}"><span>${esc(fillNotif(n.bodyShort, lang))}</span><small>${n.datetimeISO ? ago(Date.parse(n.datetimeISO)) : ''}</small></a>`).join('') : '<div class="pop-b muted">אין התראות חדשות.</div>';
      const p = $('#pop'); if (p) p.innerHTML = `<div class="pop-h">התראות</div>${body}<a class="pop-i" href="#/notifications">לכל ההתראות</a>`;
    } catch (e) { const p = $('#pop'); if (p) p.innerHTML = '<div class="pop-h">התראות</div><div class="pop-b muted">לא ניתן לטעון התראות כרגע.</div>'; }
  }

  /* ---------------- נתב ---------------- */
  let navToken = 0;
  // silent: רענון של המסך הנוכחי במקום, בלי שלד טעינה ובלי לקפוץ לראש העמוד (לרשימות שמתעדכנות ברקע)
  // מספור צעדי ההיסטוריה, כדי לדעת אם יש לאן לחזור
  let histAt = -1;
  function trackHistory() {
    if (history.state && history.state.i != null) histAt = history.state.i;
    else history.replaceState({ i: ++histAt }, '');
    const b = $('.wback'); if (b) b.disabled = histAt < 1;
  }
  async function route(silent) {
    if (S.blocked) return;
    trackHistory();
    const token = ++navToken;
    if (!silent) closePop();
    clearInterval(chatTimer);
    const raw = location.hash || '#/';
    const [path, qs] = raw.slice(1).split('?');
    const q = new URLSearchParams(qs || '');
    const safeDec = s => { try { return decodeURIComponent(s); } catch (e) { return s; } }; // % שגוי בכתובת לא ישבור את הניווט
    const parts = path.split('/').filter(Boolean).map(safeDec);
    setActiveNav();
    const view = $('#view'); if (!view) return;
    // מעבר בין שיחות: מחליפים רק את חלון השיחה, בלי לטעון מחדש את כל העמוד
    const cm = raw.match(/^#\/chats?(?:\/(\d+))?\/?$/);
    if (S.me && cm && $('.chatapp') && await chatSwap(cm[1] || null, token)) return;
    if (token !== navToken) return;
    const keepY = silent ? scrollY : 0;
    if (silent) cache.clear(); // בלי זה היינו מקבלים את הרשימה השמורה מלפני רגע
    if (!silent) { view.innerHTML = skeleton(); scrollTo(0, 0); }
    try {
      const [a, b, c] = parts;
      let html, title = 'פורום אוצריא';
      if (!a) ({ html, title } = await vHome());
      else if (a === 'recent' || a === 'unread' || a === 'popular' || a === 'unsolved') ({ html, title } = await vFeed(a, +q.get('page') || 1, q));
      else if (a === 'categories') ({ html, title } = await vCategories());
      else if (a === 'category') ({ html, title } = await vCategory(b, c, +q.get('page') || 1, q.get('sort') || ''));
      else if (a === 'topic') ({ html, title } = await vTopic(b, c, q.has('page') ? (+q.get('page') || 1) : 0, q.get('sort') || ''));
      else if (a === 'tags') ({ html, title } = await vTags());
      else if (a === 'tag') ({ html, title } = await vTag(b, +q.get('page') || 1));
      else if (a === 'settings') ({ html, title } = await vSettings(b));
      else if (a === 'users') ({ html, title } = await vUsers(+q.get('page') || 1, q.get('q') || '', q.get('sort') || ''));
      else if (a === 'user') ({ html, title } = await vUser(b, q.get('tab') || 'posts', +q.get('page') || 1));
      else if (a === 'search') ({ html, title } = await vSearch(searchParams(q), +q.get('page') || 1));
      else if (a === 'chats') ({ html, title } = await vChats());
      else if (a === 'chat') ({ html, title } = await vChat(b));
      else if (a === 'new') ({ html, title } = await vNew(q.get('cid')));
      else if (a === 'register') ({ html, title } = await vRegister(b));
      else if (a === 'reset') ({ html, title } = await vReset(b));
      else if (a === 'confirm') ({ html, title } = await vConfirm(b));
      else if (a === 'contact') ({ html, title } = await vContact());
      else if (a === 'glossary') ({ html, title } = await vGlossary());
      else if (a === 'groups') ({ html, title } = await vGroups());
      else if (a === 'group') ({ html, title } = await vGroup(b, +q.get('page') || 1));
      else if (a === 'notifications') ({ html, title } = await vNotifications());
      else if (a === 'drafts') ({ html, title } = vDrafts());
      else if (a === 'queue') ({ html, title } = await vQueue());
      else if (a === 'flags') ({ html, title } = b ? await vFlag(b) : await vFlags(+q.get('page') || 1));
      else if (a === 'login') { ({ html, title } = await vHome()); if (!S.me) setTimeout(() => loginDialog(), 50); }
      else if (a === 'page') ({ html, title } = await vPage(parts.slice(1).join('/')));
      else ({ html, title } = { html: errorView({ status: 404 }), title: 'לא נמצא' });
      if (token !== navToken) return;
      // תמונות (אימוג'י ועוד) שהפורום מחזיר עם כתובת מוחלטת של otzaria.org: הופכים ליחסית כדי שייטענו גם מ-origin אחר
      view.innerHTML = fixHtml(html);
      fixDir(view);
      document.title = (title ? title + ' | ' : '') + 'פורום אוצריא';
      afterRender(a, b);
      if (silent) scrollTo(0, keepY);
    } catch (e) {
      if (token !== navToken) return;
      if (silent) return; // רענון שקט שנכשל: משאירים את מה שמוצג
      view.innerHTML = errorView(e);
      document.title = 'פורום אוצריא';
    }
  }

  /* ---------------- תצוגות ---------------- */
  async function vHome() {
    const [rec, users] = await Promise.all([api('/recent'), api('/users').catch(() => null)]);
    const cats = S.cats.filter(c => !c.disabled);
    const posts = cats.reduce((s, c) => s + (c.totalPostCount || 0), 0);
    const html = `
    <section class="hero"><div class="hero-in">
      <div class="hero-text">
        <h1 class="vilna">פורום אוצריא</h1>
        <div class="gold-rule"><i></i></div>
        <h2 class="hero-sub">הקהילה של תוכנת אוצריא</h2>
        <p class="lead">שאלות, עזרה, הצעות לשיפור ועדכוני גרסאות, במקום אחד. כאן מתעדכנים, שואלים ועוזרים לאלפי לומדים.</p>
        <div class="cta">
          <a class="btn btn-primary btn-lg" href="#/new">${ico('plus')}נושא חדש</a>
          <a class="btn btn-sec btn-lg" href="#/recent">${ico('clock')}הנושאים האחרונים</a>
          ${S.me ? `<a class="btn btn-sec btn-lg" href="#/unread">${ico('unread')}לא נקראו${S.unreadTopics ? ` (${fmt(S.unreadTopics)})` : ''}</a>` : ''}
        </div>
      </div>
      <div class="hero-art"><div class="glow"></div><img src="${LOGO}" alt="לוגו אוצריא"></div>
    </div></section>
    <div class="wrap">
      <div class="stats card">
        <div><b>${fmt(rec.topicCount || 0)}</b><span>נושאים</span></div>
        <div><b>${fmt(posts)}</b><span>הודעות</span></div>
        <div><b>${fmt(users ? users.userCount : 0)}</b><span>חברים</span></div>
        <div><b>${cats.length}</b><span>קטגוריות</span></div>
      </div>
      <section class="sec"><div class="sec-h"><h2>קטגוריות</h2><a class="more" href="#/categories">לכל הקטגוריות</a></div>
        <div class="cgrid">${cats.map(catCard).join('')}</div></section>
      <section class="sec"><div class="sec-h"><h2>נושאים אחרונים</h2><a class="more" href="#/recent">לכל הנושאים</a></div>
        ${topicList((rec.topics || []).slice(0, 10))}</section>
    </div>`;
    return { html, title: '' };
  }
  function catCard(c) {
    const kids = (c.children || []).filter(k => !k.disabled);
    const bg = c.bgColor || '#fbdebc', fg = c.color || '#56442a';
    return `<a class="ccard card" href="${catHref(c)}">
      <span class="ctile" style="background:${esc(bg)};color:${esc(fg)}">${esc(dec(c.name).charAt(0))}</span>
      <span class="cbody"><b>${T(c.name)}</b><span class="cdesc">${esc(strip(c.descriptionParsed || c.description).slice(0, 110))}</span>
        <span class="cmeta"><span>${fmt(c.totalTopicCount || c.topic_count || 0)} נושאים</span><span>${fmt(c.totalPostCount || c.post_count || 0)} הודעות</span></span>
        ${kids.length ? `<span class="ckids">${kids.slice(0, 3).map(k => `<i>${T(k.name)}</i>`).join('')}</span>` : ''}</span>
    </a>`;
  }

  const FEEDS = {
    recent: ['נושאים אחרונים', 'הנושאים שעודכנו לאחרונה'],
    unread: ['לא נקראו', 'נושאים עם תגובות חדשות שעוד לא קראת'],
    popular: ['פופולרי', 'הנושאים שהכי מדברים עליהם'],
    unsolved: ['לא נפתר', 'שאלות שעדיין מחכות לתשובה']
  };
  async function vFeed(kind, page, q) {
    const o = feedOpts(kind, q || new URLSearchParams());
    const d = await api(hashQ('/' + kind, { filter: o.filter, term: o.term, page: page > 1 ? page : '' }), { fresh: kind === 'unread' }); // "לא נקראו" תמיד טרי, אחרת נושאים שכבר נקראו חוזרים מהמטמון
    const [t, s] = FEEDS[kind];
    return { html: `<div class="wrap">${pageHead(t, s, (kind === 'unread' && S.me ? '<button type="button" class="btn btn-sec" data-act="tallread">סימון הכול כנקרא</button>' : '') + newBtn())}${tabsFeed(kind)}${feedBar(kind, o)}${topicList(d.topics)}${pager(d.pagination, hashQ('#/' + kind, o))}</div>`, title: t };
  }
  const tabsFeed = k => `<div class="tabs">${Object.keys(FEEDS).filter(x => x !== 'unread' || S.me).map(x => `<a class="${x === k ? 'on' : ''}" href="#/${x}">${FEEDS[x][0]}</a>`).join('')}</div>`;
  const newBtn = cid => `<a class="btn btn-primary" href="#/new${cid ? '?cid=' + cid : ''}">${ico('plus')}נושא חדש</a>`;

  async function vCategories() {
    const cats = S.cats.filter(c => !c.disabled);
    return { html: `<div class="wrap">${pageHead('קטגוריות', 'בחר נושא שמעניין אותך')}<div class="cgrid">${cats.map(catCard).join('')}</div></div>`, title: 'קטגוריות' };
  }
  // מעקב / ביטול מעקב, כמו באתר: נושא, משתמש, קטגוריה ותגית. קטגוריה: מצבי הפורום הם 4 = במעקב, 2 = לא במעקב
  const followInner = on => `${ico(on ? 'check' : 'bell')}<span>${on ? 'ביטול מעקב' : 'מעקב'}</span>`;
  const followBtn = (kind, id, on) => S.me ? `<button type="button" class="btn btn-sec" data-act="follow" data-kind="${kind}" data-id="${esc(id)}" data-on="${on ? 1 : ''}" aria-pressed="${!!on}">${followInner(on)}</button>` : '';
  async function doFollow(btn) {
    const { kind, id } = btn.dataset, on = !btn.dataset.on;
    btn.disabled = true;
    try {
      if (kind === 'category') await write('PUT', `/categories/${id}/watch`, { state: on ? 4 : 2 });
      else await write(on ? 'PUT' : 'DELETE', `/${kind}s/${enc(id)}/follow`);
      btn.dataset.on = on ? 1 : ''; btn.setAttribute('aria-pressed', on); btn.innerHTML = followInner(on);
      toast(on ? 'נוסף למעקב' : 'המעקב בוטל', 'ok');
    } catch (e) { toast(e.message, 'err'); }
    btn.disabled = false;
  }
  async function vCategory(cid, slug, page, sort) {
    sort = CAT_SORTS.some(x => x[0] === sort) ? sort : '';
    const d = await api(hashQ(`/category/${cid}${slug ? '/' + enc(slug) : ''}`, { sort, page: page > 1 ? page : '' }));
    const kids = (d.children || []).filter(k => !k.disabled);
    const bg = d.bgColor || '#fbdebc', fg = d.color || '#56442a';
    const html = `<div class="wrap">
      <nav class="crumbs"><a href="#/">ראשי</a><span>/</span><a href="#/categories">קטגוריות</a><span>/</span><b>${T(d.name)}</b></nav>
      <header class="phead cat-head"><span class="ctile big" style="background:${esc(bg)};color:${esc(fg)}">${esc(dec(d.name).charAt(0))}</span>
        <div><h1 class="vilna">${T(d.name)}</h1><div class="gold-rule"><i></i></div><p class="lead">${esc(strip(d.descriptionParsed || d.description))}</p></div>${catTools(d)}${newBtn(d.cid)}</header>
      ${kids.length ? `<div class="chips-row">${kids.map(k => `<a class="chip chip-cat" href="${catHref(k)}" style="--cb:${esc(k.bgColor || '#fbdebc')};--cf:${esc(k.color || '#56442a')}"><i></i>${T(k.name)}</a>`).join('')}</div>` : ''}
      <div class="listbar">${sortSel(CAT_SORTS, sort || d.sortOption, catHref(d))}</div>
      ${topicList(d.topics)}${pager(d.pagination, hashQ(catHref(d), { sort }))}</div>`;
    return { html, title: dec(d.name) };
  }

  // משתתפי הנושא (לתיוג עם @): נאספים מכל פוסט שמוצג. הראשון בהצעות הוא פותח הנושא
  function notePerson(u, idx) {
    if (!u || !u.uid) return;
    if (!S._ppl) S._ppl = new Map();
    const o = S._ppl.get(u.uid);
    if (!o) S._ppl.set(u.uid, Object.assign({}, u, { _last: idx })); else if (idx > o._last) o._last = idx;
  }
  // הפורום מחזיר את pollIds כמחרוזת JSON, למשל '["36"]'
  const pollIdsOf = p => {
    let v = p.pollIds;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { v = v.split(','); } }
    if (!v) v = (p.polls || []).map(x => x.pollId || (x.info || {}).pollId);
    return [].concat(v).map(Number).filter(Boolean);
  };
  function postCard(p, d) {
    const u = p.user || {};
    notePerson(u, p.index);
    const mine = S.me && p.uid === S.me.uid;
    return `<article class="post card ${p.index === 0 ? 'is-op' : ''}" id="p${p.pid}" data-pid="${p.pid}" data-idx="${p.index}">
      <header class="post-h">
        <a class="av-wrap" href="${userHref(u)}">${avatar(u, 48)}${statusDot(u)}</a>
        <div class="post-who"><a class="uname" href="${userHref(u)}">${T(u.displayname || u.username)}</a>${groups(u)}
          <span class="muted">${u.postcount ? fmt(u.postcount) + ' הודעות' : ''}</span></div>
        <div class="post-time" title="${gdate(p.timestamp)}"><a href="${BASE}/post/${p.pid}">${hdate(p.timestamp)} · ${ago(p.timestamp)}</a>${editedHtml(p)}</div>
      </header>
      ${replyToHtml(p)}
      <div class="prose">${p.content}</div>
      ${pollIdsOf(p).map(id => `<div class="poll" data-poll="${id}">טוען סקר…</div>`).join('')}
      ${sigHtml(p, d)}
      <footer class="post-f">
        <span class="vote" data-pid="${p.pid}">
          <button class="pact ${p.upvoted ? 'on' : ''}" data-act="vote" data-dir="up" data-pid="${p.pid}" title="לייק (בעד)" aria-label="לייק"${mine ? ' disabled' : ''}>${ico('thumbup')}</button>
          <button type="button" class="vnum" data-act="voters" data-pid="${p.pid}" title="מי הצביע?" aria-label="הצג מי הצביע"><b data-n="${Number(p.votes) || 0}">${fmt(p.votes)}</b></button>
          ${d['downvote:disabled'] || (d.privileges && d.privileges['posts:downvote'] === false) ? '' : `<button class="pact ${p.downvoted ? 'on down' : ''}" data-act="vote" data-dir="down" data-pid="${p.pid}" title="דיסלייק (נגד)" aria-label="דיסלייק"${mine ? ' disabled' : ''}>${ico('thumbdown')}</button>`}
        </span>
        ${repliesBtn(p)}
        <button class="pact" data-act="quote" data-pid="${p.pid}" data-user="${esc(dec(u.username))}" data-slug="${esc(u.userslug || '')}">${ico('reply')}<span>הגב</span></button>
        ${mine ? '' : `<button class="pact" data-act="chat" data-uid="${p.uid}" title="שלח הודעה פרטית">${ico('chat')}<span>הודעה</span></button>`}
        <button class="pact ${p.bookmarked ? 'on' : ''}" data-act="bookmark" data-pid="${p.pid}" title="שמור">${ico('bookmark')}</button>
        <button type="button" class="pact" data-act="postmenu" data-pid="${p.pid}" data-idx="${p.index}" data-edit="${p.display_edit_tools ? 1 : 0}" data-del="${p.display_delete_tools ? 1 : 0}" data-deleted="${p.deleted ? 1 : 0}" data-mine="${mine ? 1 : 0}" data-edited="${p.edited ? 1 : 0}" title="עוד פעולות" aria-label="עוד פעולות" aria-haspopup="true">${ico('dots')}</button>
      </footer>
    </article>${eventsHtml(p)}`;
  }
  async function vTopic(tid, slug, page, sort) {
    const explicit = page > 0; page = page || 1;
    sort = POST_SORTS.some(x => x[0] === sort) ? sort : '';
    const path = pg => hashQ(`/topic/${tid}${slug ? '/' + enc(slug) : ''}`, { sort, page: pg > 1 ? pg : '' });
    let d = await api(path(page));
    // במיון שאינו "מהישן לחדש" אין מקום קריאה ואין הוספה חיה בסוף
    const sorted = !!d.sortOption && d.sortOption !== 'oldest_to_newest';
    S._sigs = new Map();
    S._focusIdx = null; if (S._jump != null) { S._focusIdx = S._jump; S._jump = null; }
    // כמו בפורום: נפתח בפוסט הראשון שלא נקרא, ואם הכול נקרא, בפוסט האחרון
    if (!explicit && !sorted && S._focusIdx == null && S.me && d.bookmark) {
      const total = d.postcount || 0, per = S.cfg.postsPerPage || 20;
      const idx = Math.max(0, Math.min(d.bookmark < total ? d.bookmark : total - 1, total - 1));
      const pg = Math.floor(idx / per) + 1;
      if (pg > 1) {
        d = await api(path(pg));
        page = pg;
      }
      S._focusIdx = idx;
    }
    S._tp = { tid: d.tid, slug: String(d.slug || '').split('/')[1] || '', lo: (d.pagination && d.pagination.currentPage) || page, hi: (d.pagination && d.pagination.currentPage) || page, count: (d.pagination && d.pagination.pageCount) || 1, busy: false, sort, sorted };
    S._ppl = new Map(); S._opUid = d.uid; if (d.user) notePerson(d.user, -1);
    const base = `#/topic/${tid}/${enc(String(d.slug || '').split('/')[1] || '')}`;
    const canReply = S.me && d.privileges && d.privileges['topics:reply'];
    const html = `<div class="wrap narrow">
      <nav class="crumbs"><a href="#/">ראשי</a><span>/</span>${d.category ? `<a href="${catHref(d.category)}">${T(d.category.name)}</a><span>/</span>` : ''}<b>נושא</b></nav>
      <header class="thead card">
        <h1 class="vilna">${d.locked ? ico('lock', 'inl') : ''}${T(d.title)}</h1>
        <div class="trow-meta">${catChip(d.category)}${(d.tags || []).map(tagChip).join('')}</div>
        <div class="tstats"><span>${ico('msg')}${fmt(d.postcount)} הודעות</span><span>${ico('eye')}${fmt(d.viewcount)} צפיות</span><span>${ico('users')}${fmt(d.postercount)} משתתפים</span>
</div>
        ${thumbsHtml(d)}
        ${S.me ? `<div class="row">${followBtn('topic', d.tid, d.isFollowing)}<button type="button" class="btn btn-sec" data-act="tmenu" aria-haspopup="true">${ico('dots')}<span>כלי נושא</span></button></div>` : ''}
        <div class="listbar">${sortSel(POST_SORTS, sort || d.sortOption, base)}<button type="button" class="btn btn-sec" data-act="tsearch">${ico('search')}חיפוש בנושא</button></div>
      </header>
      <div class="tbar"><b class="vilna" title="${esc(dec(d.title))}">${T(d.title)}</b>${canReply ? `<button class="btn btn-primary" type="button" data-act="opencomp">${ico('reply')}תגובה</button>` : ''}</div>
      ${canReply ? composer(d) : ''}
      <div id="tTop" class="tsent"></div>
      <div class="posts">${(d.posts || []).map(p => postCard(p, d)).join('')}</div>
      <div id="tBot" class="tsent"></div>
      ${canReply ? quickReply(d) : replyGate(d)}
      <button type="button" class="tdown" id="tDown" data-act="tend" title="לסוף השרשור" aria-label="לסוף השרשור" hidden>${ico('down')}</button>
    </div>`;
    S._topic = d;
    return { html, title: dec(d.title) };
  }
  const replyGate = d => d.locked ? `<div class="card gate">הנושא נעול, אי אפשר להגיב בו.</div>` :
    `<div class="card gate"><p>${S.me ? 'אין לך הרשאה להגיב בנושא הזה.' : 'רוצה להצטרף לשיחה?'}</p>${S.me ? '' : '<button class="btn btn-primary" data-act="login">התחברות כדי להגיב</button>'}</div>`;
  /* ---------------- עורך פוסטים מלא ---------------- */
  // תחביר זהה לעורך של הפורום: ספויילר ||x||, בועת מידע °fa-info°(x), צבע %(#hex)[x], יישור |- -| |=  =|, כותרת טקסט #anchor(x)
  const ED_FMT = {
    bold: ['**', '**', 'טקסט מודגש'], italic: ['*', '*', 'טקסט נטוי'], strike: ['~~', '~~', 'קו חוצה'],
    link: ['[', '](כתובת קישור)', 'טקסט קישור'], image: ['![כיתוב בבעיות טעינה](', ')', 'כתובת תמונה'],
    quote: ['> ', '', 'ציטוט', 'line'], list: ['* ', '', 'פריט רשימה', 'line'],
    h1: ['# ', '', 'כותרת', 'line'], h2: ['## ', '', 'כותרת', 'line'], h3: ['### ', '', 'כותרת', 'line'],
    h4: ['#### ', '', 'כותרת', 'line'], h5: ['##### ', '', 'כותרת', 'line'], h6: ['###### ', '', 'כותרת', 'line'],
    left: ['|-', '', 'יישור לשמאל'], center: ['|-', '-|', 'מרכוז'], right: ['', '-|', 'יישור לימין'], justify: ['|=', '=|', 'רגיל'],
    textheader: ['#anchor(', ')', 'כותרת'], spoiler: ['||', '||', 'ספויילר'], bubble: ['°', '°(טקסט מידע)', 'fa-info']
  };
  function edTa(el) { const f = el.closest('form'); return f && f.querySelector('textarea'); }
  function applyFmt(ta, kind) {
    const s = ta.selectionStart, e = ta.selectionEnd, v = ta.value, sel = v.slice(s, e);
    let text, a = s, b = s;
    if (kind === 'code') { text = '```\n' + (sel || 'קוד') + '\n```'; }
    else if (kind === 'groupedcode') { text = '===group\n```java\n```\n```kotlin\n```\n==='; }
    else {
      const m = ED_FMT[kind]; if (!m) return;
      const mid = sel || m[2];
      text = m[0] + mid + m[1];
      a = s + m[0].length; b = a + mid.length;
      if (m[3] === 'line' && s > 0 && v[s - 1] !== '\n') { text = '\n' + text; a++; b++; }
    }
    ta.value = v.slice(0, s) + text + v.slice(e);
    if (kind === 'code') { a = s + 4; b = a + (sel || 'קוד').length; }
    if (kind === 'groupedcode') { a = b = s + text.length; }
    ta.focus(); ta.setSelectionRange(a, b);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const edBtn = (k, ic, t) => `<button type="button" class="tbb" data-fmt="${k}" title="${t}" aria-label="${t}">${ico(ic)}</button>`;
  const edAct = (a, ic, t) => `<button type="button" class="tbb" data-act="${a}" title="${t}" aria-label="${t}">${ico(ic)}</button>`;
  const edDrop = (ic, t, items) => `<span class="edwrap"><button type="button" class="tbb" data-act="drop" title="${t}" aria-label="${t}" aria-haspopup="true">${ico(ic)}</button><div class="eddrop" hidden>${items.map(i => `<button type="button" data-fmt="${i[0]}">${i[1]}</button>`).join('')}</div></span>`;
  function toolbar() {
    return `<div class="edtop"><div class="edrow"><div class="tb edbar">
      ${edBtn('bold', 'bold', 'מודגש (Ctrl+B)')}${edBtn('italic', 'italic', 'נטוי (Ctrl+I)')}${edBtn('strike', 'strike', 'קו חוצה')}
      ${edDrop('heading', 'כותרת', [['h1', 'כותרת 1'], ['h2', 'כותרת 2'], ['h3', 'כותרת 3'], ['h4', 'כותרת 4'], ['h5', 'כותרת 5'], ['h6', 'כותרת 6']])}
      ${edBtn('list', 'list', 'רשימה')}${edBtn('quote', 'quote', 'ציטוט')}${edBtn('code', 'code', 'קוד')}
      <i class="tsep"></i>
      ${edBtn('link', 'link', 'קישור')}${edBtn('image', 'image', 'קישור לתמונה')}${edAct('upimg', 'camera', 'העלאת תמונה')}${edAct('attach', 'clip', 'העלאת קובץ')}
      <i class="tsep"></i>
      ${edBtn('spoiler', 'spoiler', 'ספויילר')}${edBtn('bubble', 'info', 'בועת מידע')}${edAct('color', 'palette', 'צבע')}
      ${edDrop('align', 'יישור', [['left', 'יישור לשמאל'], ['center', 'מרכוז'], ['right', 'יישור לימין'], ['justify', 'יישור לשני הצדדים']])}
      ${edBtn('textheader', 'header', 'כותרת טקסט')}${edBtn('groupedcode', 'filecode', 'קוד מקובץ')}
      <i class="tsep"></i>
      ${edAct('emoji', 'smile', "אימוג'י")}${edAct('poll', 'poll', 'סקר')}
      ${edAct('zen', 'expand', 'מסך מלא')}
      <input type="file" class="edfile" data-kind="img" accept="image/*" multiple hidden><input type="file" class="edfile" multiple hidden><input type="color" class="edcolor" value="#c91313" hidden>
    </div>
    <div class="edextra"><button type="button" class="tbt on" data-act="preview">${ico('eye')}<span>הסתרת תצוגה מקדימה</span></button><button type="button" class="tbt" data-act="edhelp">${ico('help')}<span>עזרה</span></button></div></div>${emojiPanel()}</div>`;
  }
  S._spn = 0;
  const previewBox = () => '<div class="prose edprev" data-ph="התצוגה המקדימה תופיע כאן"></div>';

  // תצוגה מקדימה מקומית ומיידית (המרה משוערת של התחביר, ללא פנייה לשרת)
  function mdPreview(src) {
    // כל תגית שנוצרת מוחלפת בסימן מקום, כך שהחוקים הבאים רואים רק טקסט מקודד ואף פעם לא נכנסים לתוך תגית.
    // ערכי מאפיינים מנוקים מסימני מקום, כדי שתגית לא תיכנס לתוך מאפיין
    const blocks = [];
    const keep = html => '\u0002' + (blocks.push(html) - 1) + '\u0002';
    const plain = s => s.replace(/[\u0001\u0002]\d+[\u0001\u0002]/g, '');
    const wrap = (open, inner, close) => keep(open) + inner + keep(close);
    let t = String(src || '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
      .replace(/```([a-z0-9+#-]*)\n([\s\S]*?)```/gi, (m, l, c) => '\u0001' + (blocks.push('<pre><code>' + esc(c.replace(/\n$/, '')) + '</code></pre>') - 1) + '\u0001');
    t = esc(t);
    const safeUrl = u => /^(https?:|mailto:|\/|#)/i.test(u) || !/^[^/?#]*:/.test(u) ? u : '#';
    const inl = s => s
      .replace(/`([^`\n]+)`/g, (m, c) => keep('<code>' + plain(c) + '</code>'))
      .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, a, u) => keep('<img src="' + safeUrl(plain(u)) + '" alt="' + plain(a) + '">'))
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, a, u) => wrap('<a href="' + safeUrl(plain(u)) + '" target="_blank" rel="noopener">', a, '</a>'))
      .replace(/\*\*([^*\n]+)\*\*/g, (m, x) => wrap('<strong>', x, '</strong>'))
      .replace(/(^|[^*])\*([^*\n]+)\*/g, (m, p, x) => p + wrap('<em>', x, '</em>'))
      .replace(/~~([^~\n]+)~~/g, (m, x) => wrap('<s>', x, '</s>'))
      .replace(/%\((#[0-9a-fA-F]{3,8})\)\[([^\]\n]*)\]/g, (m, c, x) => wrap('<span style="color:' + c + '">', x, '</span>'))
      .replace(/°([^°\n]*)°\(([^)\n]*)\)/g, (m, a, b) => wrap('<span class="tip" title="' + plain(b) + '">', a === 'fa-info' ? '' : a, '<i class="fa fa-info-circle"></i></span>'))
      .replace(/\|\|([^|\n]+)\|\|/g, (m, x) => { const id = 'pvspoiler' + (++S._spn); return wrap('<button type="button" class="btn btn-primary extended-markdown-spoiler" data-bs-target="#' + id + '" aria-expanded="false">ספויילר <i class="fa fa-eye"></i></button><div class="collapse" id="' + id + '">', x, '</div>'); });
    const out = []; let list = null, para = [];
    const flushP = () => { if (para.length) { out.push('<p>' + para.map(inl).join('<br>') + '</p>'); para = []; } };
    const flushL = () => { if (list) { out.push('<' + list.t + '>' + list.i.map(x => '<li>' + inl(x) + '</li>').join('') + '</' + list.t + '>'); list = null; } };
    t.split('\n').forEach(line => {
      let m;
      if ((m = line.match(/^\u0001(\d+)\u0001$/))) { flushP(); flushL(); out.push(blocks[+m[1]]); return; }
      if ((m = line.match(/^(#{1,6})\s+(.*)$/))) { flushP(); flushL(); out.push('<h' + m[1].length + '>' + inl(m[2]) + '</h' + m[1].length + '>'); return; }
      if ((m = line.match(/^&gt;\s?(.*)$/))) { flushP(); flushL(); out.push('<blockquote>' + inl(m[1]) + '</blockquote>'); return; }
      if ((m = line.match(/^\s*[*-]\s+(.*)$/))) { flushP(); if (!list || list.t !== 'ul') { flushL(); list = { t: 'ul', i: [] }; } list.i.push(m[1]); return; }
      if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { flushP(); if (!list || list.t !== 'ol') { flushL(); list = { t: 'ol', i: [] }; } list.i.push(m[1]); return; }
      if (/^\s*-{3,}\s*$/.test(line)) { flushP(); flushL(); out.push('<hr>'); return; }
      if (!line.trim()) { flushP(); flushL(); return; }
      flushL();
      // יישור: |-טקסט (שמאל)  |-טקסט-| (מרכז)  טקסט-| (ימין)  |=טקסט=| (ישור)
      if ((m = line.match(/^\|=(.*)=\|$/))) { flushP(); out.push('<p style="text-align:justify">' + inl(m[1]) + '</p>'); return; }
      if ((m = line.match(/^\|-(.*)-\|$/))) { flushP(); out.push('<p style="text-align:center">' + inl(m[1]) + '</p>'); return; }
      if ((m = line.match(/^\|-(.*)$/))) { flushP(); out.push('<p style="text-align:left">' + inl(m[1]) + '</p>'); return; }
      if ((m = line.match(/^(.*)-\|$/))) { flushP(); out.push('<p style="text-align:right">' + inl(m[1]) + '</p>'); return; }
      para.push(line);
    });
    flushP(); flushL();
    return out.join('').replace(/[\u0001\u0002](\d+)[\u0001\u0002]/g, (m, i) => blocks[+i] || '') || '<p class="muted">אין מה להציג עדיין.</p>';
  }
  // שכבת הגנה נוספת: רק תגיות ומאפיינים שהתצוגה המקדימה יוצרת בעצמה נשארים ב-DOM
  const PV_TAGS = { P: ['style', 'class'], BR: [], PRE: [], CODE: [], STRONG: [], EM: [], S: [], IMG: ['src', 'alt'], A: ['href', 'target', 'rel'], SPAN: ['style', 'class', 'title'], I: ['class'], BUTTON: ['type', 'class', 'data-bs-target', 'aria-expanded'], DIV: ['class', 'id'], H1: [], H2: [], H3: [], H4: [], H5: [], H6: [], UL: [], OL: [], LI: [], BLOCKQUOTE: [], HR: [] };
  function sanitizePreview(html) {
    const t = document.createElement('template'); t.innerHTML = html;
    $$('*', t.content).forEach(el => {
      const ok = PV_TAGS[el.tagName];
      if (!ok) { el.remove(); return; }
      Array.from(el.attributes).forEach(a => { if (!ok.includes(a.name) || ((a.name === 'href' || a.name === 'src') && /^\s*(javascript|data|vbscript):/i.test(a.value))) el.removeAttribute(a.name); });
    });
    return t.content;
  }
  function refreshPreview(form) {
    const p = $('.edprev', form), ta = $('textarea', form);
    if (p && ta && !p.closest('.nosplit')) { p.replaceChildren(sanitizePreview(mdPreview(ta.value))); fixDir(p.parentNode); }
  }
  function edHelp() {
    const rows = [['מודגש', '**טקסט**'], ['נטוי', '*טקסט*'], ['קו חוצה', '~~טקסט~~'], ['כותרת', '## כותרת'], ['רשימה', '* פריט'], ['ציטוט', '> ציטוט'], ['קוד', '```  קוד  ```'], ['קישור', '[טקסט](כתובת)'], ['תמונה', '![כיתוב](כתובת)'], ['ספויילר', '||טקסט||'], ['בועת מידע', '°fa-info°(טקסט מידע)'], ['צבע', '%(#c91313)[טקסט]'], ['מרכוז', '|-טקסט-|'], ['יישור לשמאל', '|-טקסט'], ['יישור לימין', 'טקסט-|'], ['יישור לשני הצדדים', '|=טקסט=|'], ['כותרת טקסט', '#anchor(כותרת)']];
    modal(`<h2 class="vilna">עזרה בעיצוב</h2><p class="muted">התחביר זהה לעורך של הפורום.</p><table class="edhelp"><tbody>${rows.map(r => `<tr><td>${r[0]}</td><td dir="ltr"><code>${esc(r[1])}</code></td></tr>`).join('')}</tbody></table>`, 'dlg-sm');
  }
  // סקרים (תוסף הסקרים של הפורום): נשלחים בשדה polls יחד עם הפוסט
  function pollDialog(form) {
    const cur = (form._polls && form._polls[0]) || null;
    const opts = cur ? cur.options.map(o => o.title) : ['', ''];
    const row = v => `<div class="porow"><input name="opt" value="${esc(v)}" placeholder="אפשרות בחירה"><button type="button" class="iconbtn" data-act="poll-del" title="הסר אפשרות">${ico('x')}</button></div>`;
    modal(`<h2 class="vilna">סקר</h2>
      <form class="form" id="pollForm">
        <label>שם הסקר<input name="title" required value="${esc(cur ? cur.title : '')}" placeholder="הקלד נושא סקר"></label>
        <div class="pogrp"><b>אפשרויות בחירה</b><div id="poOpts">${opts.map(row).join('')}</div><button type="button" class="btn btn-sec" data-act="poll-add">${ico('plus')}הוסף אפשרות</button></div>
        <label>כמה פעמים כל משתמש יכול להצביע?<input name="max" type="number" min="1" value="${cur ? cur.maximumVotesPerUser : 1}"></label>
        <label class="check"><input type="checkbox" name="noupd" ${cur && cur.disallowVoteUpdate ? 'checked' : ''}> אל תאפשר למשתמשים לשנות את ההצבעה שלהם</label>
        <label class="check"><input type="checkbox" name="anon" ${cur && cur.allowAnonVoting ? 'checked' : ''}> הצבעה אנונימית</label>
        <label>סיום אוטומטי של הסקר (לא חובה)<input name="end" type="datetime-local"></label>
        <div class="err" id="poErr" hidden></div>
        <div class="row">${cur ? '<button type="button" class="btn btn-sec" data-act="poll-remove">הסר את הסקר</button>' : ''}<button class="btn btn-primary" type="submit">אישור</button></div>
      </form>`, 'dlg-sm');
    const pf = $('#pollForm');
    S._pollForm = form;
    pf._row = row;
    pf.addEventListener('submit', e => {
      e.preventDefault();
      const options = $$('input[name=opt]', pf).map(i => i.value.trim()).filter(Boolean);
      if (options.length < 2) { const er = $('#poErr'); er.textContent = 'צריך לפחות שתי אפשרויות בחירה.'; er.hidden = false; return; }
      const id = cur ? cur.pollId : Date.now();
      form._polls = [{ pollId: id, title: pf.title.value.trim(), options: options.map((t, i) => ({ id: Date.now() + i, title: t })), maximumVotesPerUser: Math.max(1, +pf.max.value || 1), disallowVoteUpdate: pf.noupd.checked ? 1 : 0, allowAnonVoting: pf.anon.checked ? 1 : 0, end: pf.end.value ? new Date(pf.end.value).getTime() : 0 }];
      updatePollBtn(form); closeModal(); toast('הסקר יפורסם יחד עם הפוסט');
    });
  }
  function updatePollBtn(form) {
    const b = $('[data-act=poll]', form); if (!b) return;
    const n = (form._polls || []).length; b.classList.toggle('on', n > 0); b.title = n ? 'סקר מצורף (לחץ לעריכה)' : 'סקר';
  }
  const pollsOf = f => (f._polls && f._polls.length) ? { polls: f._polls } : {};
  function composer(d) {
    return `<form class="card composer" id="replyForm" data-tid="${d.tid}" hidden>
      <div class="comp-h"><b class="comp-t">תגובה ל"${T(d.title)}"<span id="replyTo" class="muted"></span></b><span class="comp-acts"><button class="btn btn-text" type="button" data-act="closecomp">${ico('down')}הסתרה</button><button class="btn btn-text" type="button" data-act="cancelcomp">${ico('trash')}ביטול</button><button class="btn btn-primary" type="submit">${ico('check')}שליחה</button></span></div>
      ${toolbar()}
      <div class="edsplit">
      <textarea id="replyText" class="edta" rows="6" placeholder="כתוב כאן את תגובתך…" required></textarea>${previewBox()}</div>
    </form>`;
  }

  function quickReply(d) {
    return `<form class="card quick" id="quickForm" data-tid="${d.tid}">
      ${avatar(S.me, 36)}
      <textarea id="quickText" rows="1" placeholder="תגובה מהירה…" required></textarea>
      <button class="sendbtn" type="submit" title="שלח" aria-label="שלח">${ico('send')}</button>
    </form>`;
  }
  function openComposer(text) {
    const f = $('#replyForm'); if (!f) return null;
    f.hidden = false; const ta = $('#replyText'); if (text) { ta.value = text; saveDraft(f); } refreshPreview(f);
    const b = $('[data-act=opencomp]'); if (b) b.hidden = true;
    f.scrollIntoView({ behavior: 'smooth', block: 'start' }); setTimeout(() => ta.focus(), 250);
    return f;
  }
  async function vTags() {
    const d = await api('/tags');
    const tags = d.tags || [];
    const max = Math.max(1, ...tags.map(t => t.score));
    return { html: `<div class="wrap">${pageHead('תגיות', 'מצא נושאים לפי תחום עניין')}<div class="tagcloud">${tags.map(t => `<a class="tagbig" href="#/tag/${enc(t.value)}" style="--w:${(0.4 + 0.6 * t.score / max).toFixed(2)}">${ico('tag')}<span>${T(t.value)}</span><b>${fmt(t.score)}</b></a>`).join('')}</div></div>`, title: 'תגיות' };
  }
  async function vTag(tag, page) {
    const d = await api(`/tags/${enc(tag)}${page > 1 ? '?page=' + page : ''}`);
    return { html: `<div class="wrap"><nav class="crumbs"><a href="#/">ראשי</a><span>/</span><a href="#/tags">תגיות</a><span>/</span><b>${T(tag)}</b></nav>${pageHead('#' + T(tag), `${fmt(d.topic_count || (d.topics || []).length)} נושאים`, followBtn('tag', tag, d.isFollowing))}${topicList(d.topics)}${pager(d.pagination, '#/tag/' + enc(tag))}</div>`, title: '#' + dec(tag) };
  }
  // מיון וסינון משתמשים: חדשים בפורום, לפי מספר הודעות, לפי מוניטין, ומחוברים עכשיו. [מפתח בכתובת, תווית, section בפורום, sortBy בחיפוש]
  const USORTS = [['', 'חדשים בפורום', 'joindate', 'joindate'], ['posts', 'לפי מספר הודעות', 'sort-posts', 'postcount'], ['rep', 'לפי מוניטין', 'sort-reputation', 'reputation'], ['online', 'מחוברים עכשיו', 'online', 'lastonline']];
  const usortOf = k => USORTS.find(x => x[0] === k) || USORTS[0];
  const usersApi = (query, sort, page) => {
    const s = usortOf(sort), p = [];
    if (query) { p.push('query=' + enc(query), 'searchBy=username', 'sortBy=' + s[3]); if (s[0] === 'online') p.push('onlineOnly=true'); }
    else if (s[2] !== 'joindate') p.push('section=' + s[2]);
    if (page > 1) p.push('page=' + page);
    return '/users' + (p.length ? '?' + p.join('&') : '');
  };
  const usersHash = (query, sort, page) => '#/users' + [query ? 'q=' + enc(query) : '', sort ? 'sort=' + sort : '', page > 1 ? 'page=' + page : ''].filter(Boolean).map((x, i) => (i ? '&' : '?') + x).join('');
  const usersTabs = (query, sort) => `<div class="tabs usort" role="tablist" aria-label="מיון משתמשים">${USORTS.map(s => `<a role="tab" class="${s[0] === (sort || '') ? 'on' : ''}" data-usort="${s[0]}" href="${usersHash(query, s[0], 1)}">${s[1]}</a>`).join('')}</div>`;
  async function vUsers(page, query, sort) {
    query = (query || '').trim(); sort = usortOf(sort)[0];
    const d = await api(usersApi(query, sort, page));
    const form = `<form class="usearch" role="search" data-sort="${sort}"><span>${ico('search')}</span><input type="search" name="q" value="${esc(query)}" placeholder="חפש לפי שם משתמש" aria-label="חפש לפי שם משתמש" autocomplete="off"><button class="btn btn-primary" type="submit">חיפוש</button></form>`;
    return { html: `<div class="wrap">${pageHead('חברי הקהילה', '')}${form}<div id="utabs">${usersTabs(query, sort)}</div><div id="ures" data-sort="${sort}">${usersResults(d, query, sort)}</div></div>`, title: 'משתמשים' };
  }
  function usersResults(d, query, sort) {
    const total = query ? (d.matchCount != null ? d.matchCount : (d.users || []).length) : (sort === 'online' ? (d.users || []).length : d.userCount);
    const sub = query ? `${fmt(total)} תוצאות עבור "${T(query)}"` : `${fmt(total)} ${sort === 'online' ? 'מחוברים' : 'חברים'}`;
    const empty = (d.users || []).length ? '' : emptyState('לא נמצאו משתמשים', 'נסה שם אחר.');
    return `<p class="muted ucount">${sub}</p>${empty}<div class="ugrid">${(d.users || []).map(u => `<a class="ucard card" href="${userHref(u)}">${avatar(u, 56)}<b>${T(u.displayname || u.username)}</b><span class="muted">${fmt(u.postcount)} הודעות · ${fmt(u.reputation)} מוניטין</span><small class="muted">הצטרף ${hdate(u.joindate)}</small></a>`).join('')}</div>${pager(d.pagination, usersHash(query, sort, 1))}`;
  }
  // סינון מיידי בזמן הקלדה: מחליף רק את התוצאות, בלי לבנות מחדש את העמוד (כדי שהמקלדת תישאר בשדה)
  let usersTimer = null, usersSeq = 0;
  function liveUsers(input) {
    clearTimeout(usersTimer);
    usersTimer = setTimeout(async () => {
      const query = input.value.trim(), seq = ++usersSeq, box = $('#ures'), sort = (box && box.dataset.sort) || '';
      try {
        const d = await api(usersApi(query, sort, 1));
        if (seq !== usersSeq || !box || !document.body.contains(input)) return;
        box.innerHTML = usersResults(d, query, sort);
        const tb = $('#utabs'); if (tb) tb.innerHTML = usersTabs(query, sort);
        history.replaceState(history.state, '', usersHash(query, sort, 1));
      } catch (e) { /* נשאיר את התוצאות הקודמות */ }
    }, 180);
  }
  async function vUser(slug, tab, page) {
    const d = await api(`/user/${enc(slug)}`);
    if (!PTABS.some(x => x[0] === tab)) tab = 'posts';
    let list = '';
    try {
      list = await profileTab(slug, tab, page);
    } catch (e) { list = errorView(e); }
    const html = `<div class="wrap narrow">
      <section class="card prof">
        ${d['cover:url'] ? `<div class="cover" style="background-image:url('${esc(d['cover:url'])}')"></div>` : '<div class="cover plain"></div>'}${coverTools(d)}
        <div class="prof-in">${avatar(d, 96)}<div><h1 class="vilna">${T(d.displayname || d.username)}</h1><div class="prof-g">${groups(d)}</div>
          ${d.aboutme ? `<p class="lead">${esc(strip(d.aboutmeParsed || d.aboutme))}</p>` : ''}</div></div>
        ${S.me && d.uid === S.me.uid ? '' : `<div class="prof-act"><button class="btn btn-primary" data-act="chat" data-uid="${d.uid}">${ico('chat')}שלח הודעה</button> ${followBtn('user', d.uid, d.isFollowing)}${S.me ? ` <button class="btn btn-sec" data-act="block" data-uid="${d.uid}" data-on="${d.isBlocked ? 1 : ''}">${d.isBlocked ? 'ביטול חסימה' : 'חסימה'}</button> <button class="btn btn-sec" data-act="userflag" data-uid="${d.uid}">דיווח</button>` : ''}</div>`}
        <div class="stats in-card"><div><b>${fmt(d.postcount)}</b><span>הודעות</span></div><div><b>${fmt(d.topiccount)}</b><span>נושאים</span></div><div><b>${fmt(d.reputation)}</b><span>מוניטין</span></div><div><b>${hdate(d.joindate)}</b><span>הצטרף</span></div></div>
      </section>
      <div class="tabs">${PTABS.filter(t => !t[2] || (S.me && S.me.uid === d.uid)).map(t => `<a class="${tab === t[0] ? 'on' : ''}" href="#/user/${enc(slug)}${t[0] === 'posts' ? '' : '?tab=' + t[0]}">${t[1]}</a>`).join('')}</div>
      ${list}</div>`;
    return { html, title: dec(d.displayname || d.username) };
  }
  async function vSearch(o, page) {
    const q = o.q, active = !!(q || o.by);
    const head = pageHead('חיפוש', q ? `תוצאות עבור "${esc(q)}"` : 'מה תרצה לחפש?');
    const google = q ? `<a class="btn btn-sec" target="_blank" rel="noopener" href="https://www.google.com/search?q=${enc('site:otzaria.org/forum ' + q)}">${ico('ext')}חפש בגוגל בתוך הפורום</a>` : '';
    const title = q ? 'חיפוש: ' + q : 'חיפוש';
    if (!S.me) return { html: `<div class="wrap narrow">${head}<div class="card gate"><p>החיפוש הפנימי זמין למשתמשים רשומים.</p><div class="row"><button class="btn btn-primary" data-act="login">התחברות</button>${google}</div></div></div>`, title };
    const form = searchForm(o);
    if (!active) return { html: `<div class="wrap narrow">${head}${form}</div>`, title };
    try {
      const d = await api(searchApiPath(o, page));
      const posts = d.posts || [];
      const list = posts.length ? `<p class="muted ucount">${fmt(d.matchCount != null ? d.matchCount : posts.length)} תוצאות</p><div class="tlist">${posts.map(p => `<article class="trow"><a class="trow-av" href="${userHref(p.user || {})}">${avatar(p.user, 44)}</a><div class="trow-main"><h3 class="trow-title"><a href="${p.pid ? BASE + '/post/' + p.pid : p.topic ? topicHref(p.topic) : '#'}">${T(p.topic && p.topic.title)}</a></h3><div class="prose small" dir="auto">${p.content}</div><div class="trow-sub">${T(p.user && (p.user.displayname || p.user.username))} · ${ago(p.timestamp)}</div></div></article>`).join('')}</div>` : emptyState('לא נמצאו תוצאות', 'נסה מילות חיפוש אחרות.');
      return { html: `<div class="wrap">${head}${form}${list}${pager(d.pagination, hashQ('#/search', o))}</div>`, title };
    } catch (e) { return { html: `<div class="wrap narrow">${head}${form}${errorView(e)}</div>`, title }; }
  }
  // סוג הנושא (כמו בפורום): נשמר כקידומת בכותרת, "סוג | כותרת"
  const TOPIC_TYPES = ['באג', 'בירור', 'בעיה', 'בקשה', 'בקשת מידע', 'המלצה', 'עדכון', 'הסבר', 'הצעת ייעול', 'להורדה', 'מדריך', 'סקר', 'עזרה', 'שאלה', 'שיתוף'];
  const VERSION_CIDS = ['2', '6']; // בקטגוריות האלה הפורום דורש אישור שיש את הגרסה האחרונה של התוכנה
  const splitType = t => { t = String(t || ''); for (const k of TOPIC_TYPES) if (t.startsWith(k + ' | ')) return [k, t.slice(k.length + 3)]; return ['', t]; };
  const typeSelect = cur => `<label>סוג הנושא<select name="ttype" required><option value="">בחר סוג…</option>${TOPIC_TYPES.map(k => `<option${k === cur ? ' selected' : ''}>${k}</option>`).join('')}</select></label>`;
  async function vNew(cid) {
    if (!S.me) return { html: `<div class="wrap narrow">${pageHead('נושא חדש', '')}<div class="card gate"><p>כדי לפתוח נושא חדש צריך להתחבר.</p><button class="btn btn-primary" data-act="login">התחברות</button></div></div>`, title: 'נושא חדש' };
    const flat = [];
    (function walk(list, pre) { list.forEach(c => { if (!c.disabled && !c.isSection) flat.push([c.cid, pre + dec(c.name)]); walk(c.children || [], pre + '— '); }); })(S.cats, '');
    const html = `<div class="wrap narrow">${pageHead('נושא חדש', 'שתף שאלה, הצעה או עדכון עם הקהילה')}
      <form class="card composer form" id="newForm">
        <label>קטגוריה<select name="cid" required><option value="">בחר קטגוריה…</option>${flat.map(c => `<option value="${c[0]}" ${String(c[0]) === String(cid) ? 'selected' : ''}>${esc(c[1])}</option>`).join('')}</select></label>
        ${typeSelect('')}
        <label>כותרת<input name="title" maxlength="120" required placeholder="במה מדובר?"></label>
        <label class="check verchk"${VERSION_CIDS.includes(String(cid)) ? '' : ' hidden'}><input type="checkbox" name="ver"> חובה לסמן: יש לי את גרסת התוכנה האחרונה המעודכנת</label>
        <label>תגיות <small class="muted">(מופרדות בפסיק, לא חובה)</small><input name="tags" placeholder="למשל: הורדה, באג"></label>
        ${S.cfg.allowTopicsThumbnail ? '<div class="thumbrow"><label class="sfld"><span>תמונת נושא <small class="muted">(לא חובה)</small></span><input type="file" class="thumbfile" accept="image/*"></label><div class="thumbprev"></div></div>' : ''}
        ${toolbar()}
        <div class="edsplit">
        <textarea id="newText" class="edta" name="content" rows="12" placeholder="כתוב כאן את תוכן הנושא…" required></textarea>${previewBox()}</div>
        <div class="err" id="newErr" hidden></div>
        <div class="comp-f"><button class="btn btn-primary" type="submit">${ico('send')}פרסם נושא</button></div>
      </form></div>`;
    return { html, title: 'נושא חדש' };
  }

  /* ---------------- הגדרות חשבון ---------------- */
  // נתונים: GET /api/user/<slug>/settings (כולל שדות הפרופיל). שמירה: PUT /api/v3/users/<uid> (פרופיל), .../settings (העדפות והתראות), .../password.
  // שמירת העדפות שולחת את כל אובייקט ההגדרות הנוכחי עם השינויים, כמו שהפורום עצמו עושה (שדה חסר היה מתאפס).
  const STABS = [['profile', 'פרופיל'], ['account', 'חשבון וסיסמה'], ['notifs', 'התראות'], ['prefs', 'העדפות ופרטיות'], ['look', 'מראה']];
  const NOTIF_HE = {
    upvote: 'לייק על פוסט שלי', 'new-topic': 'נושא חדש ממשתמש שאני עוקב אחריו', 'new-topic-with-tag': 'נושא חדש בתגית שאני עוקב אחריה', 'new-topic-in-category': 'נושא חדש בקטגוריה שאני עוקב אחריה',
    'new-reply': 'תגובה חדשה בנושא שאני עוקב אחריו', 'post-edit': 'עריכת פוסט בנושא שאני עוקב אחריו', follow: 'עוקב חדש', 'new-chat': 'הודעה פרטית חדשה', 'new-group-chat': 'הודעה בצ\'אט קבוצתי',
    'new-public-chat': 'הודעה בצ\'אט ציבורי', 'group-invite': 'הזמנה לקבוצה', 'group-leave': 'עזיבת קבוצה', 'group-request-membership': 'בקשת הצטרפות לקבוצה', 'new-reward': 'פרס חדש', mention: 'אזכור (תיוג) שלי', reaction: 'תגובת אימוג\'י לפוסט שלי'
  };
  const NOTIF_MODES = [['none', 'ללא'], ['notification', 'התראה באתר'], ['email', 'מייל'], ['notificationemail', 'התראה ומייל']];
  const UPV_HE = { all: 'על כל לייק', first: 'על הלייק הראשון בלבד', everyTen: 'כל 10 לייקים', threshold: 'בספים (1, 5, 10, 25…)', logarithmic: 'בקצב לוגריתמי (1, 10, 100…)', disabled: 'בלי התראות על לייקים' };
  const DIGEST_HE = { off: 'כבוי', day: 'יומי', week: 'שבועי', biweek: 'פעם בשבועיים', month: 'חודשי' };
  const sOpts = (list, cur) => list.map(o => `<option value="${esc(o[0])}"${String(o[0]) === String(cur) ? ' selected' : ''}>${esc(o[1])}</option>`).join('');
  const sFld = (label, ctl, hint) => `<label class="sfld"><span>${label}</span>${ctl}${hint ? `<small class="muted">${hint}</small>` : ''}</label>`;
  const sChk = (name, label, on) => `<label class="check"><input type="checkbox" name="${name}"${on ? ' checked' : ''}> ${label}</label>`;
  const isoDay = v => {
    if (!v) return '';
    if (/^\d{4}-\d{2}-\d{2}/.test(v)) return String(v).slice(0, 10);
    const t = new Date(v); if (isNaN(t)) return '';
    return [t.getFullYear(), String(t.getMonth() + 1).padStart(2, '0'), String(t.getDate()).padStart(2, '0')].join('-');
  };
  async function vSettings(tab) {
    if (tab === 'look' && !S.me) return { html: narrow('מראה', '', card(lookPanel())), title: 'מראה' };
    if (!S.me) return { html: `<div class="wrap">${emptyState('נדרשת התחברות', 'התחבר כדי לערוך את הגדרות החשבון.')}</div>`, title: 'הגדרות' };
    tab = STABS.some(t => t[0] === tab) ? tab : 'profile';
    const d = await api(`/user/${enc(S.me.userslug)}/settings`, { fresh: true }); S._set = d;
    const s = d.settings || {};
    let body = '';
    if (tab === 'profile') {
      const bd = isoDay(d.birthday);
      body = `<div class="spic">${avatar(d, 84)}<div><b>תמונת פרופיל</b>
          ${d.allowProfileImageUploads ? `<div class="srow"><button type="button" class="btn btn-sec" data-act="picpick">החלפת תמונה</button><button type="button" class="btn btn-sec" data-act="picdefault">תמונת ברירת מחדל</button></div><input type="file" id="picFile" accept="${esc((d.allowedProfileImageExtensions || '.png,.jpg,.gif').replace(/\s/g, ''))}" hidden>
          <small class="muted">${esc(d.allowedProfileImageExtensions || '')}${d.maximumProfileImageSize ? ' · עד ' + fmt(d.maximumProfileImageSize) + 'KB' : ''}</small>` : '<small class="muted">העלאת תמונה לא מופעלת בפורום.</small>'}</div></div>
        <form class="form sform" data-sform="profile">
          ${sFld('שם משתמש', `<input name="username" value="${esc(dec(d.username))}"${d['username:disableEdit'] ? ' readonly' : ''} dir="auto">`, d['username:disableEdit'] ? 'שם המשתמש אינו ניתן לשינוי.' : '')}
          ${sFld('שם מלא', `<input name="fullname" value="${esc(dec(d.fullname || ''))}" maxlength="70" dir="auto">`)}
          ${sFld('תאריך לידה', `<input type="date" name="birthday" value="${bd}">`)}
          ${d.allowAboutMe === false ? '' : sFld('קצת עליי', `<textarea name="aboutme" rows="4" maxlength="${d.maximumAboutMeLength || 1000}" dir="auto">${esc(dec(d.aboutme || ''))}</textarea>`)}
          ${d.allowSignature === false || d.disableSignatures ? '' : sFld('חתימה', `<textarea name="signature" rows="3" maxlength="${d.maximumSignatureLength || 255}" dir="auto">${esc(dec(d.signature || ''))}</textarea>`, 'מוצגת מתחת לפוסטים שלך.')}
          <div class="err" id="sErr" hidden></div><div class="row"><button class="btn btn-primary" type="submit">שמירה</button></div>
        </form>`;
    } else if (tab === 'look') {
      body = lookPanel();
    } else if (tab === 'account') {
      body = `<form class="form sform" data-sform="account-info">
          ${sFld('אימייל', `<input value="${esc(d.email || '')}" readonly dir="ltr">`, d['email:disableEdit'] ? 'שינוי אימייל אינו זמין כאן. אפשר לפנות למנהלי הפורום.' : '')}
        </form>
        ${d.canChangePassword === false ? '<p class="muted">החלפת סיסמה אינה זמינה לחשבון הזה (למשל התחברות עם Google).</p>' : `<form class="form sform" data-sform="password" autocomplete="off">
          <h3 class="vilna">החלפת סיסמה</h3>
          ${sFld('הסיסמה הנוכחית', '<input type="password" name="cur" autocomplete="current-password" required>')}
          ${sFld('סיסמה חדשה', `<input type="password" name="pw" autocomplete="new-password" minlength="${S.cfg.minimumPasswordLength || 8}" required>`, `לפחות ${S.cfg.minimumPasswordLength || 8} תווים.`)}
          ${sFld('אימות הסיסמה החדשה', '<input type="password" name="pw2" autocomplete="new-password" required>')}
          <div class="err" id="sErr" hidden></div><div class="row"><button class="btn btn-primary" type="submit">החלפת סיסמה</button></div>
        </form>`}${await accountExtra(d)}`;
    } else if (tab === 'notifs') {
      const rows = (d.notificationSettings || []).map(n => { const k = String(n.name).replace(/^notificationType_/, ''); return sFld(NOTIF_HE[k] || esc(k), `<select name="${esc(n.name)}">${sOpts(NOTIF_MODES, s[n.name] || n.value)}</select>`); }).join('');
      body = `<form class="form sform" data-sform="settings">
          <p class="muted">לכל סוג אירוע אפשר לבחור: התראה באתר (מופיעה בפעמון ובהתראות Windows של התוכנה), מייל, שניהם או כלום.</p>
          <div class="sgrid">${rows}</div>
          ${sndSettings()}
          ${sFld('התראות על לייקים', `<select name="upvoteNotifFreq">${sOpts((d.upvoteNotifFreq || []).map(o => [o.name, UPV_HE[o.name] || o.name]), s.upvoteNotifFreq)}</select>`)}
          ${sFld('תקציר במייל', `<select name="dailyDigestFreq">${sOpts((d.dailyDigestFreqOptions || []).map(o => [o.value, DIGEST_HE[o.value] || o.value]), s.dailyDigestFreq)}</select>`)}
          ${sChk('hideReadNotifications', 'להסתיר התראות שנקראו', s.hideReadNotifications)}
          <div class="err" id="sErr" hidden></div><div class="row"><button class="btn btn-primary" type="submit">שמירה</button></div>
        </form>`;
    } else {
      body = `<form class="form sform" data-sform="settings">
          ${sFld('שפת הפורום', `<select name="userLang">${sOpts((d.languages || []).map(l => [l.code, l.name]), s.userLang)}</select>`)}
          <fieldset class="nset"><legend>פרטיות</legend>
            ${sChk('showemail', 'להציג את האימייל שלי לאחרים', s.showemail)}
            ${sChk('showfullname', 'להציג את השם המלא שלי לאחרים', s.showfullname)}
            ${sChk('disableIncomingChats', 'לחסום הודעות פרטיות נכנסות', s.disableIncomingChats)}
          </fieldset>
          ${chatLists(d, s)}
          ${morePrefs(s)}
          <fieldset class="nset"><legend>מעקב אוטומטי אחרי נושאים</legend>
            ${sChk('followTopicsOnCreate', 'לעקוב אחרי נושאים שפתחתי', s.followTopicsOnCreate)}
            ${sChk('followTopicsOnReply', 'לעקוב אחרי נושאים שהגבתי בהם', s.followTopicsOnReply)}
          </fieldset>
          <div class="err" id="sErr" hidden></div><div class="row"><button class="btn btn-primary" type="submit">שמירה</button></div>
        </form>`;
    }
    const tabs = `<div class="tabs">${STABS.map(t => `<a class="${t[0] === tab ? 'on' : ''}" href="#/settings/${t[0]}">${t[1]}</a>`).join('')}</div>`;
    const foot = `<p class="muted sfoot">${NOTIFIER ? `<a href="#" data-act="hostset">${HOST ? 'הגדרות התוכנה' : 'הגדרות'} (התראות Windows והשתקה)</a>` : ''}</p>`;
    return { html: `<div class="wrap narrow">${pageHead('הגדרות חשבון', T(S.me.displayname || S.me.username))}${tabs}<div class="card scard">${body}</div>${foot}</div>`, title: 'הגדרות חשבון' };
  }
  async function saveSettingsForm(f) {
    const kind = f.dataset.sform, err = $('#sErr', f), btn = $('button[type=submit]', f), d = S._set || {}, uid = S.me.uid;
    if (kind === 'account-info') return;
    const fail = m => { if (err) { err.textContent = m; err.hidden = false; } else toast(m, 'err'); };
    if (err) err.hidden = true;
    btn.disabled = true; let saved = null;
    try {
      if (kind === 'profile') {
        const body = { fullname: f.fullname.value.trim(), birthday: f.birthday.value };
        if (!f.username.readOnly && f.username.value.trim() !== dec(d.username)) body.username = f.username.value.trim();
        if (f.aboutme) body.aboutme = f.aboutme.value.trim();
        if (f.signature) body.signature = f.signature.value.trim();
        await write('PUT', `/users/${uid}`, body);
        await refreshSession();
      } else if (kind === 'password') {
        if (f.pw.value !== f.pw2.value) throw new Error('הסיסמאות החדשות אינן זהות.');
        await write('PUT', `/users/${uid}/password`, { currentPassword: f.cur.value, newPassword: f.pw.value });
        f.reset();
      } else if (kind === 'settings') {
        const merged = Object.assign({}, d.settings);
        $$('select, input[type=checkbox], input[type=number]', f).forEach(el => { if (!el.name) return; merged[el.name] = el.type === 'checkbox' ? el.checked : el.value; });
        $$('.upick[data-list]', f).forEach(box => { merged[box.dataset.list] = pickedUids(box).map(String); });
        // השרת דורש רשימות כמחרוזת JSON, ומתג כ-1/0 (true/false נקראים אצלו כ"כבוי"); רשימות המשתמשים המורחבות מגיעות לקריאה בלבד
        const payload = Object.assign({}, merged);
        Object.keys(payload).forEach(k => { const v = payload[k]; if (/Users$/.test(k)) delete payload[k]; else if (Array.isArray(v)) payload[k] = JSON.stringify(v); else if (typeof v === 'boolean') payload[k] = v ? 1 : 0; });
        await write('PUT', `/users/${uid}/settings`, { settings: payload }); saved = merged;
      }
      cache.clear(); toast('נשמר', 'ok');
      if (saved) S._set.settings = saved;
    } catch (x) { if (x.status === 401) reauth(); fail(x.message || 'השמירה נכשלה.'); }
    btn.disabled = false;
  }
  async function uploadPicture(file) {
    const d = S._set || {}; if (!file) return;
    if (d.maximumProfileImageSize && file.size > d.maximumProfileImageSize * 1024) { toast('התמונה גדולה מדי (עד ' + fmt(d.maximumProfileImageSize) + 'KB)', 'err'); return; }
    toast('מעלה תמונה…');
    try {
      const fd = new FormData(); fd.append('files[]', file, file.name);
      const url = `${BASE}/api/user/${enc(S.me.userslug)}/uploadpicture`;
      const r = await withCsrf(() => fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'x-csrf-token': S.csrf, Accept: 'application/json' }, body: fd }));
      let j = null; try { j = await r.json(); } catch (x) { /* */ }
      if (!r.ok) throw new Error((j && j.status && j.status.message) || 'העלאת התמונה נכשלה');
      const list = j && j.response !== undefined ? j.response : j, item = Array.isArray(list) ? list[0] : list;
      if (item && item.url) { try { await write('PUT', `/users/${S.me.uid}/picture`, { type: 'uploaded', url: item.url }); } catch (x) { /* ייתכן שהשרת כבר קבע אותה */ } }
      cache.clear(); await refreshSession(); toast('התמונה עודכנה', 'ok'); route(true);
    } catch (x) { toast(x.message || 'העלאת התמונה נכשלה', 'err'); }
  }
  async function defaultPicture() {
    try { await write('PUT', `/users/${S.me.uid}/picture`, { type: 'default' }); cache.clear(); await refreshSession(); toast('הוחזרה תמונת ברירת המחדל', 'ok'); route(true); }
    catch (x) { toast(x.message || 'הפעולה נכשלה', 'err'); }
  }

  /* ---------------- אחרי רינדור ---------------- */
  function afterRender(a, b) {
    if (a === 'topic' && S._toEnd) { S._toEnd = false; S._focusIdx = null; scrollTo({ top: 1e7, behavior: 'instant' }); setTimeout(() => scrollTo({ top: 1e7, behavior: 'instant' }), 500); }
    if (a === 'topic' && S._focusIdx != null) {
      const el = $(`.post[data-idx="${S._focusIdx}"]`); S._focusIdx = null;
      if (el) { el.scrollIntoView({ block: 'start', behavior: 'instant' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2400); }
    }
    if (a === 'topic') { loadPolls(); setTimeout(trackRead, 800); setTimeout(topicEdges, 400); tbarSync(); tdownSync(); }
    if (a === 'user') setTimeout(profileMore, 300);
    // הטיימרים של הצ'אט מוגדרים כאן (ולא בזמן הטעינה), כדי שניווט באמצע טעינה לא ישאיר טיימר יתום
    clearInterval(chatTimer);
    if (a === 'chats') chatTimer = setInterval(() => chatTick(null), 15000);
    if (a === 'chat') chatTimer = setInterval(() => chatTick(b), 10000);
    if (a === 'chat') {
      renderMsgs(false); initReceipts(b);
      const m = $('#msgs');
      // גלילה לראש השיחה טוענת אוטומטית הודעות ישנות יותר
      m.addEventListener('scroll', () => { if (m.scrollTop < 120) loadOlder(); }, { passive: true });
      const t = $('#chatText'); if (t && innerWidth > 820) t.focus();
    }
    if (a === 'chat' || a === 'chats') { const lb = $('#clistB .crow.on'); if (lb) lb.scrollIntoView({ block: 'nearest' }); }
    $$('button.extended-markdown-spoiler').forEach(b => { const n = Array.from(b.childNodes).find(x => x.nodeType === 3 && /Spoiler/i.test(x.textContent)); if (n) n.textContent = ' ספויילר '; });
    $$('.prose a[href]').forEach(l => {
      const h = l.getAttribute('href') || '';
      if (/^https?:\/\//i.test(h) && !h.includes(location.host) && !internalLink(h)) { l.target = '_blank'; l.rel = 'noopener noreferrer'; }
    });
    $$('[data-act=preview]').forEach(b => b.classList.add('on'));
    enhanceProse($('#view'));
    ['#replyForm', '#quickForm'].forEach(q => { const f = $(q); if (f) f.addEventListener('submit', submitReply); });
    const n = $('#newForm'); if (n) n.addEventListener('submit', submitNew);
    restoreDrafts();
  }
  /* ---- טיוטות: תגובה, נושא חדש, עריכה וצ'אט נשמרים במחשב עד שנשלחו ---- */
  function draftKey(f) {
    if (!f) return null;
    if (f.id === 'newForm') return 'otz-draft:new';
    if (f.id === 'replyForm') return 'otz-draft:replyText:' + f.dataset.tid;
    if (f.id === 'quickForm') return 'otz-draft:quickText:' + f.dataset.tid;
    if (f.id === 'chatForm') return 'otz-draft:chat:' + f.dataset.room;
    if (f.id === 'editForm') return 'otz-draft:edit:' + f.dataset.pid;
    return null;
  }
  function readDraft(k) {
    let v = null; try { v = localStorage.getItem(k); } catch (e) { /* */ }
    if (!v) return null;
    if (v[0] === '{') { try { const o = JSON.parse(v); if (o && o._d) return o; } catch (e) { /* טקסט רגיל */ } }
    return { content: v }; // טיוטה מגרסה קודמת
  }
  function writeDraft(k, o) { try { if (o) localStorage.setItem(k, JSON.stringify(Object.assign({ _d: 1 }, o))); else localStorage.removeItem(k); } catch (e) { /* */ } }
  function saveDraft(f) {
    const k = draftKey(f), ta = k && $('textarea', f); if (!ta) return;
    let o = null;
    if (f.id === 'newForm') {
      const title = f.title.value, tags = f.tags.value;
      if (ta.value.trim() || title.trim() || tags.trim()) o = { content: ta.value, title, tags, cid: f.cid.value, ttype: f.ttype.value, polls: f._polls || [] };
    } else if (f.id === 'editForm') {
      const title = f.querySelector('[name=title]'), ttype = f.querySelector('[name=ttype]');
      if (ta.value !== ta.defaultValue || (title && title.value !== title.defaultValue)) o = { content: ta.value, title: title ? title.value : '', ttype: ttype ? ttype.value : '' };
    } else if (ta.value.trim()) {
      o = { content: ta.value };
      if (f.dataset.toPid) { o.toPid = f.dataset.toPid; o.toUser = f.dataset.toUser || ''; }
    }
    writeDraft(k, o);
  }
  function restoreDrafts() {
    const nf = $('#newForm'), nd = nf && readDraft('otz-draft:new');
    if (nd && !$('textarea', nf).value && !nf.title.value) {
      $('textarea', nf).value = nd.content || ''; nf.title.value = nd.title || ''; nf.tags.value = nd.tags || '';
      if (nd.ttype) nf.ttype.value = nd.ttype;
      if (nd.cid && !nf.cid.value) nf.cid.value = nd.cid;
      nf.cid.dispatchEvent(new Event('change', { bubbles: true }));
      if (nd.polls && nd.polls.length) { nf._polls = nd.polls; updatePollBtn(nf); }
      refreshPreview(nf);
    }
    ['#replyText', '#quickText', '#chatText'].forEach(sel => {
      const ta = $(sel), f = ta && ta.form, k = f && draftKey(f), d = k && readDraft(k);
      if (!d || !d.content || ta.value) return;
      ta.value = d.content;
      if (sel === '#replyText') {
        if (d.toPid) { f.dataset.toPid = d.toPid; f.dataset.toUser = d.toUser || ''; const rt = $('#replyTo'); if (rt) rt.textContent = '· בתגובה ל-' + (d.toUser || ''); }
        f.hidden = false; refreshPreview(f); const b = $('[data-act=opencomp]'); if (b) b.hidden = true;
      } else if (sel === '#chatText') { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; }
    });
  }
  ['input', 'change'].forEach(ev => document.addEventListener(ev, e => { if (e.target.form) saveDraft(e.target.form); }));
  async function submitReply(e) {
    e.preventDefault();
    const f = e.target, ta = $('textarea', f), btn = $('button[type=submit]', f);
    const content = ta.value.trim(); if (!content) return;
    btn.disabled = true;
    try {
      const body = { content, ...pollsOf(f) }; if (f.dataset.toPid) body.toPid = +f.dataset.toPid;
      await write('POST', `/topics/${f.dataset.tid}`, body);
    } catch (x) { toast(x.message || 'לא הצלחנו לפרסם את התגובה', 'err'); btn.disabled = false; return; }
    toast('התגובה פורסמה', 'ok');
    writeDraft(draftKey(f), null);
    ta.value = '';
    if (f.id === 'replyForm') { delete f.dataset.toPid; delete f.dataset.toUser; const rt = $('#replyTo'); if (rt) rt.textContent = ''; f._polls = []; updatePollBtn(f); refreshPreview(f); f.hidden = true; f.classList.remove('zen'); const ob = $('[data-act=opencomp]'); if (ob) ob.hidden = false; }
    else ta.style.height = 'auto';
    btn.disabled = false;
    const tp = S._tp, d = S._topic;
    if (!tp || !d || String(tp.tid) !== f.dataset.tid) return;
    if (tp.sorted) { route(true); return; }
    try {
      if (tp.hi >= tp.count) {
        // אנחנו בסוף הנושא: מוסיפים את התגובה החדשה למסך בלי לטעון מחדש
        const nd = await api(topicPath(tp, tp.hi), { fresh: true }), cnt = (nd.pagination && nd.pagination.pageCount) || tp.count;
        addPosts(nd.posts, 'end', true);
        while (tp.hi < cnt) { const x = await api(topicPath(tp, tp.hi + 1), { fresh: true }); tp.hi++; addPosts(x.posts, 'end', true); }
        tp.count = cnt; topicStats(nd);
        const el = $$('.post[data-pid]').pop(); if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      S._jump = d.postcount || 0; // הפוסט החדש יהיה האחרון
      const per = S.cfg.postsPerPage || 20, lastPg = Math.max(1, Math.ceil(((d.postcount || 0) + 1) / per));
      const target = `#/topic/${d.tid}/${enc(String(d.slug || '').split('/')[1] || '')}?page=${lastPg}`;
      if (location.hash === target) route(); else location.hash = target;
    } catch (x) { /* התגובה פורסמה; הבדיקה התקופתית תציג אותה */ }
  }
  async function submitNew(e) {
    e.preventDefault();
    const f = e.target, btn = $('button[type=submit]', f), err = $('#newErr');
    btn.disabled = true; err.hidden = true;
    try {
      const tags = f.tags.value.split(/[,،]/).map(x => x.trim()).filter(Boolean);
      if (!f.ttype.value) throw new Error('אנא בחר סוג נושא.');
      if (VERSION_CIDS.includes(String(f.cid.value)) && !f.ver.checked) throw new Error('חובה לסמן "יש לי את גרסת התוכנה האחרונה המעודכנת" כדי לפתוח נושא בקטגוריה זו.');
      const r = await write('POST', '/topics', { cid: +f.cid.value, title: f.ttype.value + ' | ' + splitType(f.title.value.trim())[1], content: f.content.value, tags, ...pollsOf(f), ...thumbsOf(f) });
      const t = r && (r.topicData || r);
      toast('הנושא פורסם', 'ok');
      writeDraft('otz-draft:new', null);
      location.hash = t && t.tid ? `#/topic/${t.tid}/${enc(String(t.slug || '').split('/')[1] || '')}` : '#/recent';
    } catch (x) { err.textContent = x.message || 'לא הצלחנו לפרסם את הנושא.'; err.hidden = false; btn.disabled = false; }
  }
  function postMenu(el) {
    const d = el.dataset, pid = d.pid, item = (act, icon, label, extra) => `<button type="button" class="pop-i" data-act="${act}" data-pid="${pid}" data-idx="${d.idx}"${extra || ''}>${ico(icon)}${label}</button>`;
    popover(el, [
      d.edit === '1' ? item('postedit', 'pencil', 'עריכה') : '',
      d.del === '1' ? (d.deleted === '1' ? item('postrestore', 'undo', 'שחזור') : item('postdel', 'trash', 'מחיקה')) : '',
      d.mine === '1' || !S.me ? '' : item('postflag', 'flag', 'דיווח'),
      item('copylink', 'link', 'העתקת קישור'),
      d.edited === '1' ? item('posthist', 'clock', 'היסטוריית עריכות') : '',
      postTools(pid, d.idx)
    ].join(''));
  }
  async function deletePost(pid, idx, restore) {
    const tm = location.hash.match(/#\/topic\/(\d+)/), isOp = String(idx) === '0' && tm;
    const what = isOp ? 'הנושא כולו' : 'ההודעה';
    if (!restore && !confirm('למחוק את ' + what + '? אפשר יהיה לשחזר את המחיקה (על ידיך או על ידי מנהלי הפורום).')) return;
    try {
      await write(restore ? 'PUT' : 'DELETE', isOp ? `/topics/${tm[1]}/state` : `/posts/${pid}/state`);
      toast(restore ? 'שוחזר' : (isOp ? 'הנושא נמחק' : 'ההודעה נמחקה'), 'ok');
      if (isOp && !restore) location.hash = '#/recent'; else refreshPost(pid);
    } catch (x) { toast(x.message || 'הפעולה נכשלה', 'err'); }
  }
  // quiet: עדכון ביוזמת השרת. לא מרנדרים מחדש את כל העמוד
  async function refreshPost(pid, quiet) {
    const node = $('.post[data-pid="' + pid + '"]'), tp = S._tp, ctx = S._topic;
    if (!node || !tp || !ctx) return quiet ? undefined : route(true);
    try {
      const d = await api(topicPath(tp, Math.floor(+node.dataset.idx / (S.cfg.postsPerPage || 20)) + 1), { fresh: true });
      const p = (d.posts || []).find(x => String(x.pid) === String(pid));
      if (S._tp !== tp) return;
      if (!p) return quiet ? undefined : route(true);
      const holder = document.createElement('div'); holder.innerHTML = fixHtml(postCard(p, ctx));
      const next = holder.firstElementChild; node.replaceWith(next); decoratePosts([next]);
      if (+next.dataset.idx === 0) { // ייתכן שגם כותרת הנושא השתנתה
        const h = $('.thead h1'), b = $('.tbar b');
        if (h) h.innerHTML = (d.locked ? ico('lock', 'inl') : '') + T(d.title);
        if (b) b.innerHTML = T(d.title);
        document.title = dec(d.title) + ' | פורום אוצריא';
      }
    } catch (e) { if (!quiet) route(true); }
  }
  function flagPost(pid) {
    if (needLogin('התחבר כדי לדווח.')) return;
    modal(`<h2 class="vilna">דיווח על הודעה</h2><form class="form" id="flagForm" data-pid="${pid}"><label>מה הבעיה?<textarea name="reason" rows="4" maxlength="500" required dir="auto" placeholder="פרט בקצרה למה ההודעה צריכה בדיקה של הצוות"></textarea></label><div class="err" id="flagErr" hidden></div><div class="row"><button class="btn btn-primary" type="submit">שליחת דיווח</button><button class="btn" type="button" data-act="closemodal">ביטול</button></div></form>`, 'dlg-sm');
    setTimeout(() => { const t = $('#flagForm textarea'); if (t) t.focus(); }, 100);
  }
  async function submitFlag(f) {
    const btn = $('button[type=submit]', f), err = $('#flagErr'); btn.disabled = true; err.hidden = true;
    try { await write('POST', '/flags', { type: 'post', id: +f.dataset.pid, reason: f.reason.value.trim() }); closeModal(); toast('הדיווח נשלח לצוות', 'ok'); }
    catch (x) { err.textContent = x.message || 'שליחת הדיווח נכשלה.'; err.hidden = false; btn.disabled = false; }
  }
  async function editPost(pid, idx) {
    closePop();
    if (needLogin('התחבר כדי לערוך.')) return;
    const tm = location.hash.match(/#\/topic\/(\d+)/), isOp = String(idx) === '0';
    try {
      const rr = await fetch(`${API3}/posts/${pid}/raw`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!rr.ok) throw new Error('אין הרשאה לערוך את ההודעה, או שאי אפשר לטעון אותה כרגע');
      const raw = await rr.json();
      const content = typeof raw.response === 'string' ? raw.response : (raw.response && raw.response.content) || '';
      let td = null; if (isOp && tm) { try { td = await api(`/topic/${tm[1]}`, { fresh: true }); } catch (x) { /* */ } }
      const ty = td ? splitType(dec(td.titleRaw || td.title || '')) : ['', ''];
      modal(`<h2 class="vilna">עריכת הודעה</h2>
        <form class="form" id="editForm" data-pid="${pid}" data-op="${isOp && td ? 1 : 0}">
          ${isOp && td ? typeSelect(ty[0]) + `<label>כותרת<input name="title" maxlength="120" required value="${esc(ty[1])}"></label>` : ''}
          ${toolbar().replace(/<button[^>]*data-act="poll"[\s\S]*?<\/button>/, '')}
          <div class="edsplit"><textarea id="editText" class="edta" name="content" rows="10" dir="auto" required>${esc(content)}</textarea>${previewBox()}</div>
          <div class="err" id="editErr" hidden></div>
          <div class="row"><button class="btn btn-primary" type="submit">שמירה</button><button class="btn" type="button" data-act="closemodal">ביטול</button></div>
        </form>`, 'dlg-lg');
      const f = $('#editForm'); f._td = td;
      const dr = readDraft(draftKey(f));
      if (dr && (dr.content !== content || (dr.title && dr.title !== ty[1]))) {
        f.content.value = dr.content;
        const ti = f.querySelector('[name=title]'), tt = f.querySelector('[name=ttype]');
        if (ti && dr.title) ti.value = dr.title;
        if (tt && dr.ttype) tt.value = dr.ttype;
        toast('שוחזרה טיוטת העריכה שלא נשמרה');
      }
      refreshPreview(f); setTimeout(() => $('#editText').focus(), 100);
    } catch (x) { toast(x.message || 'לא הצלחנו לטעון את ההודעה לעריכה', 'err'); }
  }
  async function submitEdit(f) {
    const btn = $('button[type=submit]', f), err = $('#editErr'); btn.disabled = true; err.hidden = true;
    try {
      const body = { content: f.content.value };
      if (f.dataset.op === '1') {
        if (!f.ttype.value) throw new Error('אנא בחר סוג נושא.');
        body.title = f.ttype.value + ' | ' + splitType(f.title.value.trim())[1];
        if (f._td && f._td.tags) body.tags = f._td.tags.map(t => t.value);
      }
      await write('PUT', `/posts/${f.dataset.pid}`, body);
      writeDraft(draftKey(f), null);
      closeModal(); toast('ההודעה עודכנה', 'ok'); refreshPost(f.dataset.pid);
    } catch (x) { err.textContent = x.message || 'השמירה נכשלה.'; err.hidden = false; btn.disabled = false; }
  }
  async function doVote(btn) {
    if (needLogin('התחבר כדי להצביע.')) return;
    const pid = btn.dataset.pid, dir = btn.dataset.dir === 'down' ? -1 : 1, on = btn.classList.contains('on');
    const box = btn.closest('.vote'), up = $('[data-dir=up]', box), down = $('[data-dir=down]', box), cnt = $('b', box);
    const cur = up.classList.contains('on') ? 1 : (down && down.classList.contains('on') ? -1 : 0); // ההצבעה הקיימת שלי
    const next = on ? 0 : dir;
    box.classList.add('busy');
    try {
      await write(next === 0 ? 'DELETE' : 'PUT', `/posts/${pid}/vote`, next === 0 ? undefined : { delta: next });
      up.classList.toggle('on', next === 1);
      if (down) { down.classList.toggle('on', next === -1); down.classList.toggle('down', next === -1); }
      const n = (parseInt(cnt.dataset.n, 10) || 0) + (next - cur);
      cnt.dataset.n = n; cnt.textContent = fmt(n);
    } catch (x) { toast(x.message || 'ההצבעה נכשלה', 'err'); }
    box.classList.remove('busy');
  }
  async function doBookmark(btn) {
    if (needLogin('התחבר כדי לשמור פוסטים.')) return;
    const on = btn.classList.contains('on');
    try { await write(on ? 'DELETE' : 'PUT', `/posts/${btn.dataset.pid}/bookmark`); btn.classList.toggle('on', !on); toast(on ? 'הוסר מהשמורים' : 'נשמר'); }
    catch (x) { toast(x.message || 'הפעולה נכשלה', 'err'); }
  }


  /* ---------------- הודעות פרטיות (צ'אט) ---------------- */
  let chatTimer = 0;
  const GOOGLE_SVG = '<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
  // ה-API של NodeBB v3 עוטף את התשובה ב-{response}; את השיחות טוענים עמוד אחרי עמוד
  const unwrap = d => (d && d.response !== undefined ? d.response : d) || {};
  // רשימת השיחות נשמרת בזיכרון: רענון שוטף מביא רק את העמוד הראשון (השיחות הפעילות), וטעינה מלאה רק כשצריך
  const ROOMS = { map: null, uid: 0, at: 0 };
  async function roomsApi(full) {
    const per = 50, uid = S.me && S.me.uid;
    const get = async page => unwrap(await api('/v3/chats?perPage=' + per + '&page=' + page, { fresh: true })).rooms || [];
    if (!full && ROOMS.map && ROOMS.uid === uid && Date.now() - ROOMS.at < 900000) {
      const first = await get(1), m = new Map(first.map(r => [r.roomId, r]));
      if (first.length >= per) ROOMS.map.forEach((r, id) => { if (!m.has(id)) m.set(id, r); });
      ROOMS.map = m;
    } else {
      const all = new Map();
      for (let page = 1; page <= 40; page++) {
        const rooms = await get(page), before = all.size;
        rooms.forEach(r => all.set(r.roomId, r));
        if (rooms.length < per || all.size === before) break;
      }
      ROOMS.map = all; ROOMS.uid = uid; ROOMS.at = Date.now();
    }
    return { rooms: Array.from(ROOMS.map.values()) };
  }
  const roomApi = async id => unwrap(await api('/v3/chats/' + id, { fresh: true }));
  // שיחה שפתוחה כרגע על המסך לא נחשבת "לא נקראה" (היא נקראת ממש עכשיו)
  const openRoom = () => { const m = location.hash.match(/^#\/chat\/(\d+)/); return m && !document.hidden && userActive() ? m[1] : null; };
  const countUnreadRooms = rooms => { const o = openRoom(); return (rooms || []).filter(r => r.unread && String(r.roomId) !== o).length; };
  async function refreshChatUnread() {
    if (!S.me) return;
    try { const d = await roomsApi(); S.chatUnread = countUnreadRooms(d.rooms); updateChatDot(); sndCount('chat', S.chatUnread); notifyChats(d.rooms); } catch (e) { /* ללא צ'אט */ }
  }
  const roomTitle = r => {
    if (r.roomName) return T(r.roomName);
    const others = (r.users || []).filter(u => !S.me || u.uid !== S.me.uid);
    return T((others.length ? others : (r.users || [])).map(u => u.displayname || u.username).join(', ')) || 'שיחה';
  };
  const roomAvatar = r => { const o = (r.users || []).find(u => !S.me || u.uid !== S.me.uid) || (r.users || [])[0]; return avatar(o, 46); };
  const EMOJI = {
    'פרצופים': '😀 😃 😄 😁 😆 😅 😂 🤣 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤔 🤨 😐 😑 😶 🙄 😏 😌 😔 😪 😴 😷 🤒 🤕 🥳 😎 🤓 😕 😟 🙁 😮 😲 😳 🥺 😢 😭 😤 😠 😡 🤯 😱 😰 🤗 🫡',
    'ידיים ולבבות': '👍 👎 👌 ✌️ 🤞 🤝 🙏 👏 🙌 👋 💪 ☝️ 👆 👇 👉 👈 ✍️ ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💕 💖 ✨ ⭐ 🌟 🔥 💯 ✅ ❌ ❓ ❗ ⚠️',
    'שונות': '📚 📖 📜 📝 📎 📌 📁 💡 🔍 🔔 🕯️ 🕎 ✡️ 🍎 🍯 🍷 🍞 ☕ 🎉 🎁 🎶 🌹 🌳 ☀️ 🌙 ⏰ 📞 💻 📱 🚀 🏠 ➕ ➖ ➡️ ⬅️'
  };
  // הסט המלא של הפורום (תוסף האימוג'י), לפי קטגוריות. אם הטעינה נכשלת מוצגת הרשימה המקוצרת שלמעלה
  const EMOJI_CATS = [['people', 'אנשים ופרצופים', '😀'], ['nature', 'טבע', '🌳'], ['food', 'אוכל', '🍎'], ['activity', 'פעילות', '🎨'], ['travel', 'מקומות', '🚗'], ['objects', 'חפצים', '💡'], ['symbols', 'סמלים', '❤️'], ['flags', 'דגלים', '🏁'], ['custom', 'של הפורום', '⭐']];
  let emojiCats = null;
  async function emojiSections() {
    const [, cats] = await Promise.all([loadEmojiTable(), emojiCats || fetch(BASE + '/assets/plugins/nodebb-plugin-emoji/emoji/categories.json', { credentials: 'same-origin' }).then(r => r.json())]);
    emojiCats = cats;
    return EMOJI_CATS.map(c => ({ title: c[1], icon: c[2], list: (cats[c[0]] || []).map(n => [n, emojiTbl.byName[n]]).filter(x => x[1]) })).filter(x => x.list.length);
  }
  // ממלא חלון אימוג'ים. mid: בחירה כתגובה להודעה בצ'אט, אחרת הוספה לתיבת הכתיבה
  async function fillEmoji(box, mid) {
    if (box.dataset.full) return;
    box.dataset.full = '1';
    const attrs = ch => mid ? `data-act="react" data-mid="${esc(mid)}" data-char="${esc(ch)}"` : `data-emo="${esc(ch)}"`;
    box.innerHTML = '<div class="muted">טוען…</div>';
    try {
      const secs = await emojiSections();
      const btn = ([name, e]) => {
        const ins = e.character || ':' + name + ':';
        const keys = [name].concat(e.aliases || [], e.keywords || [], e.character || []).join(' ').toLowerCase();
        const a = mid ? attrs(ins) + ` data-name="${esc(name)}"` : attrs(ins);
        return `<button type="button" ${a} data-k="${esc(keys)}" title=":${esc(name)}:"><img loading="lazy" src="${BASE}/assets/plugins/nodebb-plugin-emoji/emoji/${esc(e.pack || 'apple')}/${esc(e.image)}" alt="${esc(ins)}" draggable="false"></button>`;
      };
      box.innerHTML = `<div class="etop"><input type="search" class="esearch" placeholder="חיפוש אימוג'י (באנגלית)" aria-label="חיפוש אימוג'י" dir="auto"><div class="etabs">${secs.map((s, i) => `<button type="button" data-ecat="${i}" title="${s.title}" aria-label="${s.title}">${s.icon}</button>`).join('')}</div></div>
        <div class="ebody">${secs.map((s, i) => `<section data-sec="${i}"><div class="eh">${s.title}</div><div class="eg">${s.list.map(btn).join('')}</div></section>`).join('')}<p class="muted enone" hidden>לא נמצא אימוג'י.</p></div>`;
    } catch (x) {
      delete box.dataset.full;
      box.innerHTML = Object.keys(EMOJI).map(k => `<div class="eh">${k}</div><div class="eg">${EMOJI[k].split(' ').map(x => `<button type="button" ${attrs(x)}>${x}</button>`).join('')}</div>`).join('');
    }
  }
  function filterEmoji(input) {
    const box = input.closest('.emoji-pan'), q = input.value.trim().toLowerCase().replace(/:/g, '');
    let any = false;
    $$('section', box).forEach(s => {
      let n = 0;
      $$('.eg button', s).forEach(b => { b.hidden = !!q && !b.dataset.k.includes(q); if (!b.hidden) n++; });
      s.hidden = !n; if (n) any = true;
    });
    $('.enone', box).hidden = any;
    $('.ebody', box).scrollTop = 0;
  }
  const needChat = () => ({ html: `<div class="wrap narrow">${pageHead('הודעות', '')}<div class="card gate"><p>כדי לשלוח ולקבל הודעות פרטיות צריך להתחבר.</p><button class="btn btn-primary" data-act="login">התחברות</button></div></div>`, title: 'הודעות' });
  // זיכרון מקומי של ההודעה האחרונה שנראתה בכל שיחה, לסימון "הודעות חדשות"
  const chatSeen = {
    get(id) { try { return (JSON.parse(localStorage.getItem('otz-chatseen')) || {})[id] || 0; } catch (e) { return 0; } },
    set(id, ts) { try { const o = JSON.parse(localStorage.getItem('otz-chatseen')) || {}; if ((o[id] || 0) < ts) { o[id] = ts; localStorage.setItem('otz-chatseen', JSON.stringify(o)); } } catch (e) { /* */ } }
  };
  const isMine = m => !!S.me && (m.fromuid === S.me.uid || m.self === 1 || m.self === true);
  const roomRows = (rooms, activeId) => rooms.map(r => {
    const t = r.teaser, on = String(r.roomId) === String(activeId);
    const un = r.unread ? '<span class="dot ldot">' + (typeof r.unread === 'number' ? (r.unread > 9 ? '9+' : r.unread) : '') + '</span>' : '';
    return `<a class="crow ${on ? 'on' : ''} ${r.unread ? 'is-unread' : ''}" href="#/chat/${r.roomId}" data-q="${esc(dec(strip(roomTitle(r))).toLowerCase())}">${roomAvatar(r)}
      <div class="crow-m"><b>${roomTitle(r)}</b><span>${t ? esc(strip(t.content || '').slice(0, 70)) : 'אין הודעות עדיין'}</span></div>
      <div class="crow-s">${t ? `<small>${ago(t.timestamp)}</small>` : ''}${un}</div></a>`;
  }).join('');
  function chatShell(rooms, activeId, pane) {
    S._rooms = rooms; S._activeRoom = activeId || null;
    return `<div class="chatapp ${activeId ? 'has-chat' : ''}">
      <aside class="clist" aria-label="רשימת שיחות">
        <div class="clist-h"><h2 class="vilna">הודעות</h2><span class="muted">${fmt(rooms.length)} שיחות</span></div>
        <div class="clist-acts"><button type="button" class="btn btn-sec" data-act="cnew">שיחה חדשה</button><button type="button" class="btn btn-sec" data-act="cpublic">חדרים ציבוריים</button></div>
        <form class="clist-s" onsubmit="return false"><span>${ico('search')}</span><input type="search" id="csearch" placeholder="חפש שיחה" aria-label="חפש שיחה"></form>
        <div class="clist-b" id="clistB">${roomRows(rooms, activeId) || '<p class="muted center pad">אין שיחות עדיין. כדי להתחיל שיחה, היכנס לפרופיל של משתמש ולחץ על "שלח הודעה".</p>'}</div>
      </aside>
      <section class="cpane">${pane}</section></div>`;
  }
  async function vChats() {
    if (!S.me) return needChat();
    const d = await roomsApi(true);
    S.chatUnread = countUnreadRooms(d.rooms); updateChatDot();
    S._chat = null;
    const pane = `<div class="cempty">${ico('chat')}<h3 class="vilna">הודעות פרטיות</h3><p class="muted">בחר שיחה מהרשימה כדי לקרוא ולכתוב.</p></div>`;
    return { html: chatShell(d.rooms || [], null, pane), title: 'הודעות' };
  }
  /* ---- תגובות באימוג'י להודעות (תוסף reactions של הפורום) ---- */
  const REACT_QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏', '👏', '🔥'];
  const noVs = s => String(s || '').replace(/\uFE0F/g, '');
  const emojiTbl = { byChar: null, byName: null, loading: null };
  function loadEmojiTable() {
    if (emojiTbl.loading) return emojiTbl.loading;
    emojiTbl.loading = fetch(BASE + '/assets/plugins/nodebb-plugin-emoji/emoji/table.json', { credentials: 'same-origin' })
      .then(r => r.json()).then(t => {
        emojiTbl.byChar = {}; emojiTbl.byName = t;
        Object.keys(t).forEach(k => { const c = noVs(t[k].character); if (c && !emojiTbl.byChar[c]) emojiTbl.byChar[c] = k; });
        if (S._chat) renderMsgs(true);
      }).catch(() => { emojiTbl.loading = null; });
    return emojiTbl.loading;
  }
  const reactName = ch => (emojiTbl.byChar && emojiTbl.byChar[noVs(ch)]) || null;
  const reactFace = r => {
    const e = emojiTbl.byName && emojiTbl.byName[r.reaction];
    if (e && e.image) return `<img class="remo" src="${BASE}/assets/plugins/nodebb-plugin-emoji/emoji/${esc(e.pack || 'apple')}/${esc(e.image)}" alt="${esc(e.character || r.reaction)}" draggable="false">`;
    // תמונה מוכנה מהפורום: כתובת מוחלטת של otzaria.org נחסמת מ-origin אחר (פיתוח), לכן הופכים אותה ליחסית
    return (r.reactionImage || esc(r.reaction)).replace(/https?:\/\/otzaria\.org/g, '');
  };
  const reactsHtml = m => {
    const list = (m.reactions || []).filter(r => r && r.reaction && +r.reactionCount > 0);
    if (!list.length) return '';
    return `<div class="reacts">${list.map(r => `<button type="button" class="react ${r.reacted ? 'reacted' : ''}" data-act="react" data-mid="${m.messageId}" data-name="${esc(r.reaction)}" title="${r.reacted ? 'הסר את התגובה שלי' : 'הגב באימוג\'י'}">${reactFace(r)}<b>${fmt(+r.reactionCount)}</b></button>`).join('')}<button type="button" class="react add" data-act="reactadd" data-mid="${m.messageId}" title="הוסף תגובה באימוג'י" aria-label="הוסף תגובה באימוג'י">${ico('smile')}</button></div>`;
  };
  const reactSig = m => (m.reactions || []).map(r => r.reaction + ':' + r.reactionCount + (r.reacted ? '*' : '')).join('|');
  function reactPicker(btn) {
    loadEmojiTable();
    popover(btn, `<div class="rpick" data-mid="${btn.dataset.mid}">${REACT_QUICK.map(x => `<button type="button" data-act="react" data-mid="${btn.dataset.mid}" data-char="${x}">${x}</button>`).join('')}<button type="button" data-reactmore="${btn.dataset.mid}" title="כל האימוג'ים" aria-label="כל האימוג'ים">➕</button></div>`);
    S._reactAnchor = btn;
  }
  async function toggleReact(el) {
    const c = S._chat, mid = el.dataset.mid, m = msgById(mid); if (!c || !m) return;
    if (el.dataset.char && !emojiTbl.byChar) await loadEmojiTable();
    const name = el.dataset.name || reactName(el.dataset.char);
    closePop();
    if (!name) { toast('האימוג\'י הזה לא נתמך בפורום', 'err'); return; }
    const list = m.reactions || (m.reactions = []);
    let r = list.find(x => x.reaction === name);
    const had = !!(r && r.reacted);
    const max = (S.cfg && S.cfg.maximumReactionsPerMessage) || 0;
    if (!had && !r && max > 0 && list.length >= max) { toast('אפשר עד ' + max + ' תגובות שונות להודעה', 'err'); return; }
    const snap = JSON.stringify(list);
    // עדכון מיידי במסך, ואז שליחה לפורום (חוזרים לאחור אם נכשל)
    if (had) { r.reacted = false; r.reactionCount = Math.max(0, +r.reactionCount - 1); if (!r.reactionCount) list.splice(list.indexOf(r), 1); }
    else if (r) { r.reacted = true; r.reactionCount = +r.reactionCount + 1; }
    else list.push({ mid: +mid, reaction: name, reactionCount: 1, reacted: true });
    renderMsgs(true);
    try { await sio.emit('plugins.reactions.' + (had ? 'removeMessageReaction' : 'addMessageReaction'), { mid: +mid, reaction: name }); }
    catch (x) { m.reactions = JSON.parse(snap); renderMsgs(true); toast(x.message || 'התגובה נכשלה', 'err'); }
  }
  const msgHtml = m => {
    const mine = S.me && (m.fromuid === S.me.uid || m.self === 1 || m.self === true);
    const u = m.fromUser || m.user || {};
    const addR = S.me && m.messageId ? `<span class="macts ract"><button type="button" data-act="reactadd" data-mid="${m.messageId}" title="הוסף תגובה באימוג'י" aria-label="הוסף תגובה באימוג'י">${ico('smile')}</button></span>` : '';
    const acts = addR + (S.me && m.messageId ? `<span class="macts"><button type="button" data-act="creply" data-mid="${m.messageId}" title="תגובה להודעה" aria-label="תגובה להודעה">${ico('undo')}</button></span>` : '') + (mine && m.messageId ? `<span class="macts"><button type="button" data-act="msgedit" data-mid="${m.messageId}" title="עריכה" aria-label="ערוך הודעה">${ico('pencil')}</button><button type="button" data-act="msgdel" data-mid="${m.messageId}" title="מחיקה" aria-label="מחק הודעה">${ico('trash')}</button></span>` : '');
    return `<div class="msg ${mine ? 'mine' : ''}" data-mid="${m.messageId || ''}">${mine ? '' : u.userslug ? avatar(u, 34).replace(' ', ` data-uc="${esc(u.userslug)}" `) : avatar(u, 34)}<div class="bub">${parentHtml(m)}<div class="prose" dir="auto">${(m.content || '').replace(/(src|href)="https?:\/\/otzaria\.org\//g, '$1="/')}</div><small>${m.edited ? '<i class="medited">נערכה</i>' : ''}${m.timestamp ? ago(m.timestamp) : ''}${mine && m.timestamp ? `<span class="rcpt sent" data-ts="${m.timestamp}">${ico('tick')}</span>` : ''}${acts}</small>${reactsHtml(m)}</div></div>`;
  };
  /* ---- עריכה ומחיקה של הודעות שלי ---- */
  const msgById = mid => S._chat && S._chat.msgs.find(m => String(m.messageId) === String(mid));
  function msgEdit(mid) {
    const c = S._chat, m = msgById(mid), row = $('.msg[data-mid="' + mid + '"]'); if (!c || !m || !row || c.editing) return;
    let raw = m.cleanedContent;
    if (raw == null) raw = new DOMParser().parseFromString(m.content || '', 'text/html').body.textContent || ''; // מסמך מנותק: שום דבר בתוכו לא רץ
    c.editing = String(mid);
    const bub = $('.bub', row); bub.dataset.old = bub.innerHTML;
    bub.innerHTML = `<textarea class="medit" dir="auto" rows="2"></textarea><div class="medbtns"><button type="button" class="btn btn-primary" data-act="msgsave" data-mid="${mid}">שמירה</button><button type="button" class="btn" data-act="msgcancel" data-mid="${mid}">ביטול</button></div>`;
    const ta = $('textarea', bub); ta.value = raw; ta.style.height = Math.min(220, ta.scrollHeight + 2) + 'px'; ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    ta.addEventListener('keydown', e => { if (e.key === 'Escape') msgCancel(mid); else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); msgSave(mid); } });
  }
  function msgCancel(mid) {
    const c = S._chat; if (c) c.editing = null;
    const bub = $('.msg[data-mid="' + mid + '"] .bub'); if (bub && bub.dataset.old != null) { bub.innerHTML = bub.dataset.old; delete bub.dataset.old; updateReceipts(); }
  }
  async function msgSave(mid) {
    const c = S._chat, row = $('.msg[data-mid="' + mid + '"]'); if (!c || !row) return;
    const ta = $("textarea", row), text = ta.value.trim();
    if (!text) { toast('אי אפשר לשמור הודעה ריקה. כדי להסיר אותה, מחק אותה.', 'err'); return; }
    const sv = $('[data-act=msgsave]', row); sv.disabled = true;
    try {
      await write('PUT', '/chats/' + c.id + '/messages/' + mid, { message: text });
    } catch (x) { toast(x.message || 'העריכה נכשלה', 'err'); sv.disabled = false; return; }
    c.editing = null; toast('ההודעה עודכנה');
    try { const d = await roomApi(c.id); if (S._chat === c) { mergeMsgs(d.messages || []); renderMsgs(true); } }
    catch (x) { pollChat(c.id); }
  }
  async function msgDelete(mid) {
    const c = S._chat; if (!c || c.editing) return;
    if (!confirm('למחוק את ההודעה? אי אפשר לשחזר אותה.')) return;
    try {
      await write('DELETE', '/chats/' + c.id + '/messages/' + mid);
      c.msgs = c.msgs.filter(m => String(m.messageId) !== String(mid)); c.total = Math.max(0, c.total - 1);
      renderMsgs(true); toast('ההודעה נמחקה');
    } catch (x) { toast(x.message || 'המחיקה נכשלה', 'err'); }
  }
  /* ---- אישורי קריאה (תוסף chatReadReceipts של הפורום): ✓ נשלח, ✓✓ נקרא ---- */
  async function loadReadState(id) {
    try {
      const r = await sio.emit('plugins.chatReadReceipts.getRoomReadState', { roomId: +id });
      const c = S._chat; if (!c || String(c.id) !== String(id) || !r) return;
      const by = {}; (r.users || []).forEach(u => { by[u.uid] = { ts: parseInt(u.timestamp, 10) || 0, name: u.username }; });
      c.rr = { by, count: r.participantCount || 0 };
      updateReceipts();
    } catch (e) { /* אין תוסף או אין חיבור: נשאר ✓ */ }
  }
  function receiptFor(ts) {
    const rr = S._chat && S._chat.rr; if (!rr) return null;
    const others = Object.keys(rr.by).filter(u => +u !== (S.me && S.me.uid)).map(u => rr.by[u]);
    const total = Math.max(others.length, (rr.count || 0) - 1), seen = others.filter(o => o.ts >= ts), names = seen.map(o => dec(o.name)).join(', ');
    if (total <= 1) return seen.length ? { cls: 'read', icon: 'tick2', title: 'נקרא' + (names ? ' על ידי ' + names : '') } : { cls: 'sent', icon: 'tick', title: 'נשלח' };
    if (!seen.length) return { cls: 'sent', icon: 'tick', title: 'נשלח' };
    if (seen.length >= total) return { cls: 'read', icon: 'tick2', title: 'נקרא על ידי כולם' };
    return { cls: 'partial', icon: 'eye', label: seen.length + '/' + total, title: 'נקרא על ידי ' + names };
  }
  function updateReceipts() {
    $$('#msgs .rcpt').forEach(el => {
      const r = receiptFor(+el.dataset.ts); if (!r) return;
      el.className = 'rcpt ' + r.cls; el.title = r.title; el.innerHTML = ico(r.icon) + (r.label ? '<i>' + r.label + '</i>' : '');
    });
  }
  // מדווח לפורום שראינו את השיחה (כמו שהפורום עצמו עושה כשהשיחה פתוחה ונראית)
  async function markSeen(id) {
    const c = S._chat; if (!c || String(c.id) !== String(id) || document.hidden || !userActive()) return;
    const last = c.msgs[c.msgs.length - 1]; if (!last || !last.messageId || (c.seenMid || 0) >= last.messageId) return;
    c.seenMid = last.messageId;
    try { await write('DELETE', `/chats/${id}/state`); } catch (e) { /* לא קריטי */ } // סימון השיחה כנקראה בשרת (ב-API של הפורום DELETE על state = נקראה, PUT = לא נקראה). אחרת היא נשארת "לא נקראה" בפורום עצמו
    try { await sio.emit('plugins.chatReadReceipts.markSeen', { roomId: +id, mid: last.messageId, timestamp: last.timestamp }); } catch (e) { /* לא קריטי */ }
    const rm = (S._rooms || []).find(r => String(r.roomId) === String(id)); if (rm && rm.unread) { rm.unread = 0; refreshChatUnread(); }
  }
  function initReceipts(id) { loadReadState(id); markSeen(id); }
  const emojiPanel = () => '<div class="emoji-pan" id="emojiPan" hidden></div>';
  async function vChat(id) {
    if (!S.me) return needChat();
    const wasUnread = (S._rooms || []).some(r => String(r.roomId) === String(id) && r.unread);
    const [d, rl] = await Promise.all([roomApi(id), roomsApi(true).catch(() => ({ rooms: [] }))]);
    const { pane, name } = chatPane(id, d, wasUnread);
    return { html: chatShell(rl.rooms || [], id, pane), title: 'שיחה עם ' + dec(strip(name)) };
  }
  // בונה את חלון השיחה בלבד (בלי רשימת השיחות), כדי שמעבר בין שיחות לא יטען מחדש את כל העמוד
  function chatPane(id, d, wasUnread) {
    loadEmojiTable();
    const msgs = d.messages || [];
    // איפה לשים את הקו "הודעות חדשות": לפני ההודעה הראשונה של האחר שלא נראתה
    let divTs = 0; const seen = chatSeen.get(id);
    if (seen) { const f = msgs.find(m => m.timestamp > seen && !isMine(m)); if (f) divTs = f.timestamp; }
    else if (wasUnread) { let i = msgs.length; while (i > 0 && !isMine(msgs[i - 1])) i--; if (msgs[i]) divTs = msgs[i].timestamp; }
    const name = roomTitle(d);
    const sub = d.groupChat || (d.users || []).length > 2 ? `${fmt(d.userCount || (d.users || []).length)} משתתפים` : '';
    const canReply = d.canReply !== false;
    const pane = `<div class="chatbox" data-room="${esc(id)}">
        <header class="chat-h"><a class="iconbtn backbtn" href="#/chats" aria-label="חזרה לשיחות">${ico('next')}</a>${roomAvatar(d)}<div><h2 class="vilna">${name}</h2>${sub ? `<small class="muted">${sub}</small>` : ''}${!sub && (d.users || []).some(u => S.me && u.uid !== S.me.uid && u.online && u.status !== 'offline') ? '<small class="muted"><i class="ondot"></i> מחובר</small>' : ''}</div>${chatTools(id)}</header>
        <div class="msgs" id="msgs"></div>
        <div class="typing muted" id="typing" aria-live="polite"></div>
        ${canReply ? `<form class="chat-f" id="chatForm" data-room="${esc(id)}">
          <div class="ctools">
            <button type="button" class="tbb" data-fmt="bold" title="מודגש" aria-label="מודגש">${ico('bold')}</button>
            <button type="button" class="tbb" data-fmt="italic" title="נטוי" aria-label="נטוי">${ico('italic')}</button>
            <button type="button" class="tbb" data-fmt="quote" title="ציטוט" aria-label="ציטוט">${ico('quote')}</button>
            <button type="button" class="tbb" data-fmt="code" title="קוד" aria-label="קוד">${ico('code')}</button>
            <button type="button" class="tbb" data-fmt="link" title="קישור" aria-label="קישור">${ico('link')}</button>
            <i class="tsep"></i>
            <button type="button" class="tbb" data-act="emoji" title="אימוג'י" aria-label="אימוג'י">${ico('smile')}</button>
            <input type="file" id="chatFile" multiple hidden>
          </div>
          <div class="replybar" id="replyBar" hidden><span dir="auto"></span><button type="button" class="iconbtn" data-act="creplyx" aria-label="ביטול התגובה">${ico('x')}</button></div>
          <div class="upl" id="chatUpl"></div>
          <div class="cin"><textarea id="chatText" rows="1" placeholder="כתוב הודעה…" aria-label="הודעה"></textarea><button type="button" class="tbb attachbtn" data-act="attach" title="צרף קובץ או תמונה" aria-label="צרף קובץ או תמונה">${ico('clip')}</button><button class="btn btn-primary sendbtn" type="submit" title="שלח" aria-label="שלח">${ico('send')}</button></div>
          ${emojiPanel()}
        </form>` : '<div class="card gate">אין אפשרות להשיב בשיחה הזו.</div>'}
      </div>`;
    S._chat = { id, msgs: msgs.slice(), total: d.messageCount || msgs.length, divTs, first: true };
    return { pane, name };
  }
  const chatEmptyPane = () => `<div class="cempty">${ico('chat')}<h3 class="vilna">הודעות פרטיות</h3><p class="muted">בחר שיחה מהרשימה כדי לקרוא ולכתוב.</p></div>`;
  // מעבר בין שיחות בתוך עמוד ההודעות: מחליף רק את החלון הימני. מחזיר false אם צריך רינדור מלא
  async function chatSwap(id, token) {
    const app = $('.chatapp'), pane = app && $('.cpane', app); if (!pane) return false;
    try {
      let html, title = 'הודעות';
      if (id) {
        const wasUnread = (S._rooms || []).some(r => String(r.roomId) === String(id) && r.unread);
        const d = await roomApi(id);
        if (token !== navToken) return true;
        const p = chatPane(id, d, wasUnread); html = p.pane; title = 'שיחה עם ' + dec(strip(p.name));
      } else { S._chat = null; html = chatEmptyPane(); }
      pane.innerHTML = html;
      app.classList.toggle('has-chat', !!id); S._activeRoom = id || null;
      $$('#clistB .crow').forEach(r => {
        const on = id && r.getAttribute('href') === '#/chat/' + id; r.classList.toggle('on', !!on);
        if (on) { r.classList.remove('is-unread'); const dt = $('.ldot', r); if (dt) dt.remove(); }
      });
      document.title = title + ' | פורום אוצריא';
      if (id) {
        renderMsgs(false); initReceipts(id);
        const m = $('#msgs'); m.addEventListener('scroll', () => { if (m.scrollTop < 120) loadOlder(); }, { passive: true });
        restoreDrafts();
        const t = $('#chatText'); if (t && innerWidth > 820) t.focus();
        chatTimer = setInterval(() => chatTick(id), 10000);
      } else chatTimer = setInterval(() => chatTick(null), 15000);
      refreshChatUnread();
      return true;
    } catch (e) { return false; }
  }
  function renderMsgs(keepScroll) {
    const el = $('#msgs'), c = S._chat; if (!el || !c) return;
    const prevH = el.scrollHeight, prevT = el.scrollTop;
    const more = c.total > c.msgs.length ? '<div class="older muted">טוען הודעות קודמות…</div>' : '';
    let placed = false;
    const body = c.msgs.map(m => { const dv = c.divTs && !placed && m.timestamp >= c.divTs && !isMine(m) ? (placed = true, '<div class="newdiv" id="newdiv"><span>הודעות חדשות</span></div>') : ''; return dv + msgHtml(m); }).join('');
    el.innerHTML = more + (body || '<p class="muted center">אין הודעות עדיין. כתוב משהו ראשון.</p>');
    const last = c.msgs[c.msgs.length - 1]; if (last) chatSeen.set(c.id, last.timestamp);
    const nd = $('#newdiv');
    if (keepScroll) el.scrollTop = prevT + (el.scrollHeight - prevH);
    else if (c.first && nd) el.scrollTop = Math.max(0, nd.offsetTop - el.offsetTop - 60);
    else el.scrollTop = el.scrollHeight;
    c.first = false;
    updateReceipts();
  }
  function mergeMsgs(list) {
    const c = S._chat, map = new Map(c.msgs.map(m => [m.messageId, m]));
    list.forEach(m => map.set(m.messageId, m));
    c.msgs = Array.from(map.values()).sort((a, b) => (a.timestamp - b.timestamp) || (a.messageId - b.messageId));
  }
  async function loadOlder() {
    const c = S._chat; if (!c || c.loading || c.total <= c.msgs.length) return;
    c.loading = true;
    try {
      const d = unwrap(await api('/v3/chats/' + c.id + '/messages?start=' + c.msgs.length, { fresh: true }));
      if (S._chat !== c) return;
      const before = c.msgs.length; mergeMsgs(d.messages || []);
      if (c.msgs.length === before) c.total = c.msgs.length;
      renderMsgs(true);
    } catch (x) { toast('לא ניתן לטעון הודעות קודמות', 'err'); }
    c.loading = false;
  }
  let chatPolledAt = 0;
  const chatTick = id => pollChat(id); // אירועי socket מביאים מיד; הבדיקה הקבועה מכסה גם מה שאין עליו אירוע
  async function pollChat(id) {
    if (!S.me || S.blocked || document.hidden || !(location.hash === '#/chats' || (id && location.hash.startsWith('#/chat/' + id)))) return;
    chatPolledAt = Date.now();
    try {
      const rl = await roomsApi();
      S.chatUnread = (rl.rooms || []).filter(r => r.unread && String(r.roomId) !== String(id)).length; updateChatDot();
      const lb = $('#clistB');
      if (lb) { const q = ($('#csearch') || {}).value || ''; const t = lb.scrollTop; S._rooms = rl.rooms || []; lb.innerHTML = roomRows(S._rooms, S._activeRoom); lb.scrollTop = t; filterRooms(q); }
      if (!id) return;
      const d = await roomApi(id); const c = S._chat; if (!c || c.id !== id || !$('#msgs')) return;
      const sig = m => m.messageId + '|' + (m.content || '') + '|' + (m.edited || 0) + '|' + reactSig(m);
      const n = c.msgs.length, had = new Set(c.msgs.map(m => m.messageId)), rs = c.msgs.map(sig).join('\n'), srv = d.messages || [];
      // הודעה שנמחקה אצל הצד השני: חסרה בתשובה אף שהיא בטווח הזמן שהשרת החזיר
      if (srv.length) { const ids = new Set(srv.map(m => m.messageId)), minTs = Math.min(...srv.map(m => m.timestamp)); c.msgs = c.msgs.filter(m => !m.messageId || ids.has(m.messageId) || m.timestamp < minTs || String(m.messageId) === c.editing); }
      mergeMsgs(srv);
      const fresh = c.msgs.filter(m => !had.has(m.messageId) && !isMine(m));
      if (fresh.length && !c.divTs) c.divTs = fresh[0].timestamp;
      // שיחה פתוחה בחלון שלא בחזית: מתריעים מכאן, כי טעינת השיחה מסמנת אותה כנקראה לפני שבדיקת ההתראות רואה אותה
      if (fresh.length && NOTIFIER && NOTIFY.c && nOn('chat') && !userActive()) {
        const l = fresh[fresh.length - 1], u = l.fromUser || l.user || {}, who = dec(u.displayname || u.username || '');
        NOTIFY.c.set(String(id), String(l.timestamp)); // שלא תישלח שוב מבדיקת ההתראות
        notifyQueue(NLABEL.chat + (who && NCFG.preview ? ' מאת ' + who : ''), NCFG.preview ? strip(l.content || '') : '', '/chats/' + id);
      }
      if (fresh.length) { beep('chat'); fresh.forEach(m => typing.names.delete(m.fromuid)); paintTyping(); }
      if (!c.editing) {
        if (c.msgs.length > n) { c.total = Math.max(c.total, c.msgs.length); renderMsgs(false); }
        else if (c.msgs.length < n) { c.total = Math.max(0, c.total - (n - c.msgs.length)); renderMsgs(true); }
        else if (rs !== c.msgs.map(sig).join('\n')) renderMsgs(true);
      }
      initReceipts(id);
    } catch (e) { /* ננסה שוב */ }
  }
  function filterRooms(q) {
    q = (q || '').trim().toLowerCase();
    $$('#clistB .crow').forEach(a => { a.hidden = !!q && !(a.dataset.q || '').includes(q); });
  }
  function insertText(ta, text) {
    const s0 = ta.selectionStart == null ? ta.value.length : ta.selectionStart, e0 = ta.selectionEnd == null ? s0 : ta.selectionEnd;
    ta.value = ta.value.slice(0, s0) + text + ta.value.slice(e0);
    ta.focus(); ta.setSelectionRange(s0 + text.length, s0 + text.length);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
  // העלאה עם התקדמות: XMLHttpRequest (ל-fetch אין אירוע התקדמות בהעלאה)
  function xhrUpload(url, fd, headers, onProg, reg) {
    return new Promise((res, rej) => {
      const x = new XMLHttpRequest(); x.open('POST', url); x.withCredentials = true;
      Object.keys(headers).forEach(k => x.setRequestHeader(k, headers[k]));
      x.upload.onprogress = e => { if (e.lengthComputable) onProg(e.loaded / e.total); };
      x.onload = () => res({ ok: x.status >= 200 && x.status < 300, status: x.status, text: x.responseText });
      x.onerror = () => rej(new Error('ההעלאה נכשלה, בדוק את החיבור'));
      x.onabort = () => rej(new Error('ההעלאה בוטלה'));
      reg(x); x.send(fd);
    });
  }
  async function uploadFiles(files, ta) {
    if (S.cfg && S.cfg.allowFileUploads === false) { toast('העלאת קבצים לא מופעלת בפורום', 'err'); return; }
    const form = ta && ta.closest('form'), box = form && $('.upl', form);
    for (const f of Array.from(files)) {
      const max = S.cfg && S.cfg.maximumFileSize; // בק"ב
      if (max && f.size > max * 1024) { toast('הקובץ "' + f.name + '" גדול מדי (עד ' + fmt(max) + 'KB)', 'err'); continue; }
      // שורת התקדמות מיידית (בצ'אט), כדי שיהיה ברור שההעלאה התחילה; בעורכים אחרים מוצגת הודעה קצרה
      let chip = null;
      if (box) { chip = document.createElement('div'); chip.className = 'upi'; chip.innerHTML = `<span class="upn">${esc(f.name)}</span><span class="upb"><i></i></span><span class="upp">0%</span><button type="button" class="iconbtn" data-act="upcancel" title="בטל" aria-label="בטל העלאה">${ico('x')}</button>`; box.appendChild(chip); }
      else toast('מעלה: ' + f.name);
      const prog = r => { if (!chip) return; $('.upb i', chip).style.width = Math.round(r * 100) + '%'; $('.upp', chip).textContent = (r >= 1 ? 'מעבד…' : Math.round(r * 100) + '%'); };
      try {
        const fd = new FormData(); fd.append('files[]', f, f.name);
        const r = await withCsrf(() => xhrUpload(BASE + '/api/post/upload', fd, { 'x-csrf-token': S.csrf, Accept: 'application/json' }, prog, x => { if (chip) chip._x = x; }));
        let j = null; try { j = JSON.parse(r.text); } catch (x) { /* */ }
        if (!r.ok) throw new Error((j && j.status && j.status.message) || (j && j.error) || 'ההעלאה נכשלה');
        let list = j && j.response !== undefined ? j.response : j;
        if (list && list.images) list = list.images;
        const item = Array.isArray(list) ? list[0] : list;
        if (!item || !item.url) throw new Error('ההעלאה נכשלה');
        const isImg = /^image\//.test(f.type);
        insertText(ta, (ta.value && !/\s$/.test(ta.value) ? ' ' : '') + (isImg ? '!' : '') + '[' + (item.name || f.name) + '](' + item.url + ')\n');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      } catch (x) { toast(x.message || 'ההעלאה נכשלה', 'err'); }
      if (chip) chip.remove();
    }
  }
  function closeEmoji() { $$('.emoji-pan').forEach(p => { p.hidden = true; }); }
  async function sendChat(form) {
    const ta = $('#chatText', form), text = ta.value.trim(), btn = $('button[type=submit]', form);
    if (!text) return;
    btn.disabled = true;
    try {
      const toMid = form.dataset.toMid;
      await write('POST', '/chats/' + form.dataset.room, Object.assign({ message: text }, toMid ? { toMid: +toMid } : {}));
      if (form.isConnected && form.dataset.toMid === toMid) PAGE_ACTS.creplyx();
      sendTyping(false);
    } catch (x) { toast(x.message || 'שליחת ההודעה נכשלה', 'err'); btn.disabled = false; ta.focus(); return; }
    if (ta.value.trim() === text) { ta.value = ''; ta.style.height = 'auto'; saveDraft(form); } // לא מוחקים מה שהוקלד בזמן השליחה
    btn.disabled = false; ta.focus();
    try {
      const d = await roomApi(form.dataset.room);
      if (S._chat && String(S._chat.id) === form.dataset.room) { mergeMsgs(d.messages || []); S._chat.total = Math.max(S._chat.total, S._chat.msgs.length); renderMsgs(false); }
    } catch (x) { /* ההודעה נשלחה; הבדיקה הבאה תציג אותה */ }
  }
  async function startChat(uid, btn) {
    if (needLogin('התחבר כדי לשלוח הודעה פרטית.')) return;
    uid = +uid; if (btn) btn.disabled = true;
    try {
      let room = null;
      try { const d = await roomsApi(); room = (d.rooms || []).find(r => { const o = (r.users || []).filter(u => !S.me || u.uid !== S.me.uid); return !r.groupChat && o.length === 1 && o[0].uid === uid; }); } catch (e) { /* ניצור חדשה */ }
      if (!room) { const r = await write('POST', '/chats', { uids: [uid] }); room = { roomId: r && (r.roomId || (r.room && r.room.roomId)) }; }
      if (!room.roomId) throw new Error('לא ניתן לפתוח שיחה עם המשתמש הזה.');
      location.hash = '#/chat/' + room.roomId;
    } catch (x) { toast(x.message || 'לא ניתן לפתוח שיחה', 'err'); }
    if (btn) btn.disabled = false;
  }



  /* ---------------- קישורים פנימיים של הפורום ---------------- */
  const FEED_PATHS = { '': '#/', recent: '#/recent', unread: '#/unread', popular: '#/popular', unsolved: '#/unsolved', users: '#/users', categories: '#/categories', tags: '#/tags', chats: '#/chats' };
  function topicRoute(path) {
    const m = path.match(/^\/topic\/(\d+)(?:\/([^/?#]*))?(?:\/(\d+))?/); if (!m) return null;
    const idx = m[3] ? +m[3] : 0, per = S.cfg.postsPerPage || 20;
    return { hash: `#/topic/${m[1]}/${m[2] || ''}${idx > per ? '?page=' + Math.ceil(idx / per) : ''}`, jump: idx > 0 ? idx - 1 : null };
  }
  // מחזיר {hash, jump} או {async: fn} או null אם הקישור אינו פנימי
  function internalLink(href) {
    if (!href || href[0] === '#') return null;
    let u; try { u = new URL(href, location.href); } catch (e) { return null; }
    if (!/^otzaria\.org$|^127\.0\.0\.1$|^localhost$/.test(u.hostname) && u.host !== location.host) return null;
    if (!u.pathname.startsWith(BASE + '/') && u.pathname !== BASE) return null;
    if (u.pathname.startsWith(BASE + '/__app')) return null;
    const raw = u.pathname.slice(BASE.length).replace(/\/+$/, '');
    let m;
    if (/^\/topic\//.test(raw)) return topicRoute(raw);
    if ((m = raw.match(/^\/post\/(\d+)/))) return { async: async () => { const path = await api(`/post/${m[1]}`, { fresh: true }); return topicRoute(String(path)); } };
    if ((m = raw.match(/^\/uid\/(\d+)/))) return { async: async () => { const d = await api(`/user/uid/${m[1]}`); return { hash: '#/user/' + enc(d.userslug) }; } };
    if ((m = raw.match(/^\/user\/[^/]+\/chats\/(\d+)/))) return { hash: '#/chat/' + m[1] };
    if (/^\/user\/[^/]+\/chats$/.test(raw)) return { hash: '#/chats' };
    if (raw === '/top') return { hash: '#/popular' };
    if (/^\/post-queue(\/|$)/.test(raw)) return { hash: '#/queue' };
    if (/^\/(admin|api|auth|assets|uploads|plugins|socket\.io)(\/|$)/.test(raw) || /\.(xml|json|webmanifest|js|css|png|jpe?g|gif|svg|ico|zip|pdf|exe|txt|rss)$/i.test(raw)) return null;
    if (/^\/user\/[^/]+\/(settings|edit)(\/|$)/.test(raw)) return { hash: '#/settings' };
    if ((m = raw.match(/^\/user\/([^/?#]+)(?:\/([a-z]+))?$/))) return { hash: '#/user/' + m[1] + (m[2] && m[2] !== 'posts' ? '?tab=' + m[2] : '') };
    if ((m = raw.match(/^\/groups(?:\/([^/]+))?$/))) return { hash: m[1] ? '#/group/' + m[1] : '#/groups' };
    if ((m = raw.match(/^\/(register(?:\/complete)?|reset(?:\/[^/]+)?|confirm\/[^/]+|contact|glossary|notifications|flags(?:\/\d+)?|login)$/))) return { hash: '#/' + m[1] };
    if (raw === '/search') return { hash: '#/search?q=' + enc(u.searchParams.get('term') || '') };
    if ((m = raw.match(/^\/category\/(\d+)(?:\/([^/?#]*))?/))) return { hash: `#/category/${m[1]}/${m[2] || ''}` };
    if ((m = raw.match(/^\/tags?\/([^/?#]+)/))) return { hash: '#/tag/' + m[1] };
    if ((m = raw.match(/^\/chats\/(\d+)/))) return { hash: '#/chat/' + m[1] };
    if ((m = raw.match(/^\/([a-z]+)$/)) && FEED_PATHS[m[1]]) return { hash: FEED_PATHS[m[1]] };
    if (raw === '') return { hash: '#/' };
    return { hash: '#/page' + raw };
  }
  async function goInternal(l) {
    try {
      let r = l.async ? await l.async() : l;
      if (!r) return false;
      if (r.jump != null) S._jump = r.jump;
      const same = location.hash === r.hash;
      if (same) route(); else location.hash = r.hash;
      return true;
    } catch (e) { toast('לא הצלחנו לפתוח את הקישור', 'err'); return true; }
  }

  /* ---------------- socket.io מינימלי (polling) ---------------- */
  // engine.io ב-long polling: בקשת GET אחת ממתינה תמיד, ושליחות (POST) חייבות לעבור אחת אחת
  const sio = (() => {
    let sid = null, ready = null, up = false, wanted = false, seq = 0, gen = 0, retry = 0, retryT = 0, abort = null, lastRx = 0, sending = false, outQ = [];
    const acks = new Map();
    const url = () => BASE + '/socket.io/?_csrf=' + enc(S.csrf) + '&EIO=4&transport=polling' + (sid ? '&sid=' + sid : '') + '&t=' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const limit = ms => { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); return { c, done: () => clearTimeout(t) }; };
    async function flush() {
      if (sending || !sid || !outQ.length) return;
      sending = true; const g = gen, body = outQ.splice(0).join('\x1e'), l = limit(20000);
      try {
        const r = await fetch(url(), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body, signal: l.c.signal });
        if (!r.ok) throw new Error('post');
      } catch (e) { if (g === gen) drop(); }
      l.done();
      if (g === gen) { sending = false; flush(); }
    }
    const push = p => { outQ.push(p); flush(); };
    function drop() {
      if (!ready && !sid) return;
      const was = up;
      gen++; sid = null; ready = null; up = false; sending = false; outQ = [];
      if (abort) abort.abort();
      acks.forEach(a => { clearTimeout(a.t); a.rej(new Error('נותק')); }); acks.clear();
      if (was) sockState(false);
      plan();
    }
    // חיבור מחדש בהמתנה הולכת וגדלה (עד 30 שניות)
    function plan() {
      if (!wanted || retryT) return;
      retryT = setTimeout(async () => {
        retryT = 0;
        if (!wanted || ready) return;
        if (retry > 1) await refreshConfig().catch(() => {}); // ייתכן שאסימון ההגנה התחלף
        connect().catch(() => {});
      }, Math.min(30000, 1000 * Math.pow(2, retry++)));
    }
    function onPacket(p) {
      if (!p) return;
      lastRx = Date.now();
      if (p === '2') { push('3'); return; }
      if (p.startsWith('40')) { up = true; retry = 0; sockState(true); return; }
      if (p === '1' || p.startsWith('41') || p.startsWith('44')) { drop(); return; }
      let m = p.match(/^43(\d+)([\s\S]*)$/);
      if (m) {
        const a = acks.get(+m[1]); if (!a) return; acks.delete(+m[1]); clearTimeout(a.t);
        let args = []; try { args = JSON.parse(m[2]); } catch (e) { /* */ }
        if (args[0]) a.rej(new Error(args[0].message || 'שגיאה')); else a.res(args[1]);
        return;
      }
      m = p.match(/^42\d*(\[[\s\S]*)$/);
      if (m) { try { const [ev, data] = JSON.parse(m[1]); sockEvent(String(ev), data); } catch (e) { /* */ } }
    }
    async function loop(g) {
      while (g === gen) {
        const l = limit(70000); abort = l.c; // השרת שולח ping כל 25 שניות; שתיקה ארוכה = חיבור מת
        try {
          const r = await fetch(url(), { credentials: 'same-origin', signal: l.c.signal });
          if (!r.ok) throw new Error('poll');
          const text = await r.text();
          if (g === gen) text.split('\x1e').forEach(onPacket);
        } catch (e) { if (g === gen) drop(); }
        l.done();
      }
    }
    function connect() {
      if (ready) return ready;
      if (S.blocked) return Promise.reject(new Error('blocked'));
      const g = gen;
      ready = (async () => {
        const l = limit(15000);
        let t; try { const r = await fetch(url(), { credentials: 'same-origin', signal: l.c.signal }); t = await r.text(); } finally { l.done(); }
        const id = JSON.parse(t.slice(t.indexOf('{'))).sid;
        if (!id) throw new Error('handshake');
        if (g !== gen) throw new Error('נותק');
        sid = id; lastRx = Date.now();
        push('40'); loop(g);
      })().catch(e => { if (g === gen) { ready = null; sid = null; plan(); } throw e; });
      return ready;
    }
    async function emit(ev, data) {
      await connect();
      return new Promise((res, rej) => {
        const id = ++seq;
        acks.set(id, { res, rej, t: setTimeout(() => { acks.delete(id); rej(new Error('timeout')); }, 12000) });
        push('42' + id + JSON.stringify([ev, data]));
      });
    }
    return {
      emit,
      start() { wanted = true; if (!ready) connect().catch(() => {}); },
      stop() { wanted = false; clearTimeout(retryT); retryT = 0; retry = 0; drop(); },
      // אחרי שינה או חזרת הרשת: לא ממתינים לסוף ההמתנה
      kick(force) {
        if (!wanted) return;
        if (ready && (force || Date.now() - lastRx > 45000)) drop();
        if (!ready) { clearTimeout(retryT); retryT = 0; retry = 0; connect().catch(() => {}); }
      },
      get up() { return up && Date.now() - lastRx < 50000; }
    };
  })();

  /* ---------------- עדכונים בזמן אמת ---------------- */
  // proven: כבר הגיע אירוע מהשרת, ולכן אפשר להאט את הבדיקות התקופתיות. עד אז (או כשאין חיבור) הקצב נשאר כמו קודם
  let proven = false, hadUp = false;
  const live = () => proven && sio.up;
  // מאחד אירועים צמודים לבקשה אחת, ואם הגיע אירוע תוך כדי טעינה טוען שוב בסופה
  function coalesce(fn) {
    let busy = false, again = false, t = 0;
    const run = async () => {
      if (busy) { again = true; return; }
      busy = true; try { await fn(); } catch (e) { /* הבדיקה התקופתית תשלים */ } busy = false;
      if (again) { again = false; run(); }
    };
    return (ms = 120) => { if (!t) t = setTimeout(() => { t = 0; if (!S.blocked) run(); }, ms); };
  }
  const pollChatNow = () => { const m = location.hash.match(/^#\/chat\/(\d+)/); return pollChat(m ? m[1] : null); };
  const rtBell = coalesce(() => refreshBell());
  const rtChats = coalesce(() => refreshChatUnread());
  const rtChatView = coalesce(pollChatNow);
  const rtTopic = coalesce(() => pollTopic());
  const rtUnread = coalesce(() => (document.hidden ? null : refreshUnreadTopics()));
  function sockEvent(ev, data) {
    if (ev === 'checkSession') { if (S.me && +data !== S.me.uid) checkSession(); return; }
    if (!ev.startsWith('event:') || !S.me || S.blocked) return;
    proven = true;
    data = data || {};
    if (/invalid_session|logout|banned/.test(ev)) { checkSession(); return; }
    if (/new_notification|notifications\./.test(ev)) { rtBell(); return; }
    if (/chat|reactions\.\w+MessageReaction/i.test(ev)) { // i: "unread.updateChatCount" הוא אירוע של הודעה חדשה
      if (/receive|updateChatCount|markedAsRead|mark$|roomRename|public/.test(ev)) rtChats();
      if (/typing/.test(ev)) showTyping(data); else rtChatView();
      return;
    }
    if (/unread/.test(ev)) { rtUnread(500); return; }
    const post = (data.posts && data.posts[0]) || data.post || {};
    if (ev === 'event:new_post' || ev === 'event:new_topic') rtUnread(1000);
    const tid = post.tid || (post.topic && post.topic.tid) || data.tid;
    if (S._tp && (!tid || String(tid) === String(S._tp.tid))) {
      if (/post_edited|post_deleted|post_restored/.test(ev)) { const pid = post.pid || data.pid; if (pid) refreshPost(pid, true); }
      rtTopic();
    }
  }
  // חדרים, כמו בפורום: בנושא פתוח ובשיחה פתוחה השרת שולח גם עריכות, לייקים והודעות
  const joined = { topic: '', chat: '' };
  function syncRoom() {
    if (!S.me || S.blocked || !sio.up) return;
    const t = location.hash.match(/^#\/topic\/(\d+)/), c = !document.hidden && location.hash.match(/^#\/chat\/(\d+)/);
    const topic = t ? 'topic_' + t[1] : '', chat = c ? c[1] : '';
    if (topic !== joined.topic) {
      joined.topic = topic;
      sio.emit(topic ? 'meta.rooms.enter' : 'meta.rooms.leaveCurrent', topic ? { enter: topic } : null).catch(() => {});
    }
    if (chat !== joined.chat) {
      if (joined.chat) sio.emit('modules.chats.leave', [+joined.chat]).catch(() => {});
      joined.chat = chat;
      if (chat) sio.emit('modules.chats.enter', [+chat]).catch(() => {});
    }
  }
  function sockState(on) {
    joined.topic = joined.chat = '';
    if (!on) { scheduleIdle(); return; }
    setTimeout(() => {
      syncRoom();
      if (hadUp) { badgeAt = 0; refreshBadges(true); rtTopic(); rtChatView(); } // משלימים את מה שהוחמץ בזמן הניתוק
      hadUp = true;
    }, 0);
  }
  /* ---------------- נושא בגלילה אחת (בלי עמודים) + עדכון חי ---------------- */
  const topicPath = (tp, pg) => hashQ(`/topic/${tp.tid}${tp.slug ? '/' + enc(tp.slug) : ''}`, { sort: tp.sort, page: pg > 1 ? pg : '' });
  // הפוסטים מוצגים מימין לשמאל; רק פסקה שכולה באנגלית מוצגת משמאל לימין
  function fixDir(root) {
    $$('.prose :is(p, li, h1, h2, h3, h4, h5, h6)', root).forEach(x => {
      const t = x.textContent;
      if (!/[\u0590-\u05ff]/.test(t) && /[A-Za-z]{2,}[^A-Za-z]+[A-Za-z]{2,}/.test(t)) x.dir = 'ltr';
    });
  }
  function decoratePosts(nodes) {
    setTimeout(loadPolls, 0);
    nodes.forEach(n => {
      fixDir(n);
      enhanceProse(n);
      $$('button.extended-markdown-spoiler', n).forEach(b => { const t = Array.from(b.childNodes).find(x => x.nodeType === 3 && /Spoiler/i.test(x.textContent)); if (t) t.textContent = ' ספויילר '; });
      $$('.prose a[href]', n).forEach(l => { const h = l.getAttribute('href') || ''; if (/^https?:\/\//i.test(h) && !h.includes(location.host) && !internalLink(h)) { l.target = '_blank'; l.rel = 'noopener noreferrer'; } });
    });
  }
  // מוסיף לדף פוסטים שעדיין לא מוצגים; mode: 'end' בסוף, 'start' בהתחלה (בלי להזיז את מה שהמשתמש רואה)
  function addPosts(posts, mode, flash) {
    const box = $('.posts'), ctx = S._topic; if (!box || !ctx) return [];
    const have = new Set($$('.post[data-pid]', box).map(x => String(x.dataset.pid)));
    const fresh = (posts || []).filter(p => !have.has(String(p.pid)));
    if (!fresh.length) return [];
    const holder = document.createElement('div'); holder.innerHTML = fixHtml(fresh.map(p => postCard(p, ctx)).join(''));
    const nodes = Array.from(holder.children);
    if (mode === 'start') {
      const anchor = box.firstElementChild, y = anchor ? anchor.getBoundingClientRect().top : 0; // שומרים את מקום הקריאה: מוסיפים מעל החלון ומחזירים את הגלילה
      const first = box.firstChild; nodes.forEach(n => box.insertBefore(n, first));
      if (anchor) scrollBy({ top: anchor.getBoundingClientRect().top - y, behavior: 'instant' });
    } else nodes.forEach(n => box.appendChild(n));
    if (flash) nodes.forEach(n => { n.classList.add('flash'); setTimeout(() => n.classList.remove('flash'), 2400); });
    decoratePosts(nodes);
    return fresh;
  }
  function topicStats(d) {
    const st = $('.tstats span'); if (st && d) st.innerHTML = `${ico('msg')}${fmt(d.postcount)} הודעות`;
    if (S._topic && d) S._topic.postcount = d.postcount;
  }
  async function loadTopicMore(dir) {
    const tp = S._tp, m = location.hash.match(/^#\/topic\/(\d+)/);
    if (!tp || tp.busy || !m || String(tp.tid) !== m[1]) return;
    const pg = dir === 'up' ? tp.lo - 1 : tp.hi + 1;
    if (pg < 1 || pg > tp.count) return;
    tp.busy = true;
    try {
      const d = await api(topicPath(tp, pg), { fresh: true });
      if (S._tp !== tp) return; // בינתיים עברנו לנושא אחר
      tp.count = (d.pagination && d.pagination.pageCount) || tp.count;
      if (dir === 'up') { tp.lo = pg; addPosts(d.posts, 'start'); } else { tp.hi = pg; addPosts(d.posts, 'end'); }
      topicStats(d);
    } catch (e) { /* ננסה שוב בגלילה הבאה */ }
    tp.busy = false;
    // אם עדיין רואים את קצה הרשימה, ממשיכים לטעון
    setTimeout(() => topicEdges(), 50);
  }
  function topicEdges(allowUp) {
    const tp = S._tp; if (!tp || !location.hash.startsWith('#/topic/')) return;
    const top = $('#tTop'), bot = $('#tBot'); if (!top || !bot) return;
    if (bot.getBoundingClientRect().top < innerHeight + 700) loadTopicMore('down');
    if (allowUp && tp.lo > 1 && top.getBoundingClientRect().bottom > -700) loadTopicMore('up');
  }
  // שם הנושא בסרגל הנעוץ מוצג רק אחרי שהכותרת הגדולה נגללה החוצה (כדי שלא יהיה כפול)
  function tbarSync() { const h = $('.thead'), b = $('.tbar'); if (h && b) b.classList.toggle('atop', h.getBoundingClientRect().bottom > (parseFloat(getComputedStyle(b).top) || 0)); }
  let lastY = 0;
  // חץ "לסוף השרשור": מופיע כשהסוף רחוק (או שעוד לא נטענו כל העמודים), ומדלג לשם בלחיצה אחת
  function tdownSync() {
    const b = $('#tDown'); if (!b) return;
    const tp = S._tp, far = document.documentElement.scrollHeight - (scrollY + innerHeight) > 600 || (tp && tp.hi < tp.count);
    b.hidden = !far;
  }
  function topicToEnd() {
    const tp = S._tp; if (!tp) return;
    if (tp.hi < tp.count) { S._toEnd = true; location.hash = hashQ(`#/topic/${tp.tid}/${enc(tp.slug)}`, { sort: tp.sort, page: tp.count }); }
    else scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
  }
  addEventListener('scroll', () => { tbarSync(); tdownSync(); const up = scrollY < lastY; lastY = scrollY; if (S._tp && location.hash.startsWith('#/topic/')) topicEdges(up || scrollY < 300); }, { passive: true });

  let topicPolling = false, topicPolledAt = 0;
  // בודק פוסטים חדשים בסוף הנושא. אם המשתמש כבר בסוף, מוסיפים אותם מיד; אחרת רק מעדכנים את המונה
  async function pollTopic() {
    const tp = S._tp, m = location.hash.match(/^#\/topic\/(\d+)/), box = $('.posts');
    if (S.blocked || document.hidden || topicPolling || !tp || tp.sorted || !m || !box || String(tp.tid) !== m[1] || !S._topic) return;
    topicPolling = true; topicPolledAt = Date.now();
    try {
      const atEnd = tp.hi >= tp.count;
      const d = await api(topicPath(tp, atEnd ? tp.hi : tp.count), { fresh: true });
      if (S._tp !== tp || $('.posts') !== box) return;
      const newCount = (d.pagination && d.pagination.pageCount) || tp.count;
      if (atEnd) {
        const fresh = addPosts(d.posts, 'end', true);
        if (fresh.length && fresh.some(p => !S.me || p.uid !== S.me.uid)) toast(fresh.length === 1 ? 'תגובה חדשה בנושא' : fresh.length + ' תגובות חדשות בנושא');
        // נוצר עמוד חדש אחרי העמוד האחרון שנטען
        let guard = 0;
        while (tp.hi < newCount && guard++ < 5) {
          const nd = await api(topicPath(tp, tp.hi + 1), { fresh: true });
          if (S._tp !== tp) return;
          tp.hi++; const f2 = addPosts(nd.posts, 'end', true);
          if (f2.length && f2.some(p => !S.me || p.uid !== S.me.uid)) toast('תגובה חדשה בנושא');
        }
      }
      tp.count = newCount;
      // לייקים של פוסטים שמוצגים
      (d.posts || []).forEach(p => {
        const b = $(`.post[data-pid="${p.pid}"] .vnum b`), vb = b && b.closest('.vote'), n = Number(p.votes) || 0;
        if (b && vb && !vb.classList.contains('busy') && (parseInt(b.dataset.n, 10) || 0) !== n) { b.dataset.n = n; b.textContent = fmt(n); }
      });
      topicStats(d);
    } catch (e) { /* ננסה שוב בסבב הבא */ } finally { topicPolling = false; }
  }
  setInterval(pollTopic, 8000); // תגובות מגיעות מיד באירוע; הבדיקה הקבועה מעדכנת גם לייקים
  S._bm = {};
  async function reportRead(tid, upto) {
    if (!S.me || !tid || upto <= (S._bm[tid] || 0)) return;
    S._bm[tid] = upto;
    try { await sio.emit('topics.bookmark', { tid: +tid, index: upto }); } catch (e) { /* לא קריטי */ }
  }
  function trackRead() {
    const d = S._topic; if (!S.me || !d || (S._tp && S._tp.sorted)) return;
    let best = 0;
    $$('.post[data-idx]').forEach(p => { const r = p.getBoundingClientRect(); if (r.top < innerHeight * 0.85) best = Math.max(best, +p.dataset.idx + 1); });
    if (best) reportRead(d.tid, best);
    // הגענו לפוסט האחרון של הנושא: מסמנים את כולו כנקרא בשרת, כדי שלא יישאר ב"לא נקראו"
    const tp = S._tp;
    if (best && d.postcount && best >= d.postcount && tp && tp.hi >= tp.count) markTopicRead(d.tid, d.postcount);
  }
  const markedRead = new Set();
  async function markTopicRead(tid, count) {
    const key = tid + ':' + count; if (markedRead.has(key)) return; markedRead.add(key);
    try { await sio.emit('topics.markAsRead', [+tid]); cache.clear(); refreshUnreadTopics(); } catch (e) { markedRead.delete(key); }
  }
  let trackT = 0;
  addEventListener('scroll', () => { if (!location.hash.startsWith('#/topic/')) return; clearTimeout(trackT); trackT = setTimeout(trackRead, 1200); }, { passive: true });

  /* ---------------- מסגרת החלון: גרירה, שינוי גודל וכפתורים ---------------- */
  if (HOST) {
    document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-win]'); if (b) hostMsg(b.dataset.win); });
    // גרירת החלון מסרגל הכותרת ומראש סרגל הצד; לחיצה כפולה מגדילה או משחזרת
    document.addEventListener('mousedown', e => {
      if (e.button !== 0 || !e.target.closest) return;
      const t = e.target.closest('.winbar, .side-top'); if (!t || e.target.closest('a, button, input, select, textarea')) return;
      hostMsg('drag');
    });
    document.addEventListener('dblclick', e => { if (e.target.closest && e.target.closest('.winbar') && !e.target.closest('button')) hostMsg('max'); });
    // ידיות שינוי גודל בקצוות ובפינות (החלון בלי מסגרת מערכת)
    const grips = [[1, 'left:0;top:8px;bottom:8px;width:4px;cursor:ew-resize'], [2, 'right:0;top:8px;bottom:8px;width:4px;cursor:ew-resize'],
      [3, 'top:0;left:8px;right:8px;height:4px;cursor:ns-resize'], [6, 'bottom:0;left:8px;right:8px;height:4px;cursor:ns-resize'],
      [4, 'top:0;left:0;width:8px;height:8px;cursor:nwse-resize'], [5, 'top:0;right:0;width:8px;height:8px;cursor:nesw-resize'],
      [7, 'bottom:0;left:0;width:8px;height:8px;cursor:nesw-resize'], [8, 'bottom:0;right:0;width:8px;height:8px;cursor:nwse-resize']];
    const addGrips = () => grips.forEach(g => { const d = document.createElement('div'); d.className = 'rgrip'; d.style.cssText = g[1]; d.addEventListener('mousedown', e => { if (e.button === 0) { e.preventDefault(); hostMsg('resize:' + g[0]); } }); document.body.appendChild(d); });
    // init() מחליף את כל תוכן ה-body, ולכן הידיות מתווספות מחדש אחרי כל בנייה של המעטפת (ראו renderShell)
    window.__addGrips = () => { if (!document.querySelector('.rgrip')) addGrips(); };
    try {
      window.chrome.webview.addEventListener('message', e => {
        const d = String(e.data || '');
        if (d === 'max' || d === 'normal') document.documentElement.classList.toggle('maxed', d === 'max');
        else if (d === 'fg:1' || d === 'fg:0') { hostFg = d === 'fg:1'; if (hostFg && !S.blocked) { resume(); if (S._chat) markSeen(S._chat.id); } }
        else if (S.blocked) return; // בשבת לא מציגים שום דבר מהמארח
        else if (d.startsWith('ver:')) S.ver = d.slice(4);
        else if (d === 'upd:none' || d === 'upd:checkerr') { const m = $('#verMsg'); if (m) m.textContent = d === 'upd:none' ? 'הבדיקה הסתיימה: אין גרסה חדשה להתקנה.' : 'לא ניתן לבדוק כרגע. נסה שוב מאוחר יותר.'; }
        else if (d.startsWith('cfg:')) { const a = d.slice(4).split(','); HCFG.notify = a[0] === '1'; HCFG.autostart = a[1] === '1'; HCFG.tray = a[2] === '1'; syncHostSettings(); }
        else if (d.startsWith('upd:ask:')) { const p = d.slice(8).split('|'); updateDialog(p[0], p[1] || ''); }
        else if (d.startsWith('upd:')) updateStatus(d);
        else if (d.startsWith('dl:')) downloadStatus(d);
        else if (d === 'uiupdated') { // הממשק עודכן ברקע: לא קוטעים, מציעים לרענן
          const el = document.createElement('div'); el.className = 'toast ok'; el.style.cursor = 'pointer'; el.textContent = 'עודכן הממשק. לחץ כאן לרענון, או שייטען בפעם הבאה שתפתח את התוכנה.';
          el.onclick = () => location.reload(); if (!$('#toasts')) return; $('#toasts').appendChild(el); setTimeout(() => el.remove(), 30000);
        }
        else if (d.startsWith('go:')) { // לחיצה על התראת Windows: פותחים את היעד בתוך האפליקציה
          markNotifsRead(x => x.path === d.slice(3));
          const p = d.slice(3), l = internalLink(p.startsWith(BASE) ? p : BASE + (p[0] === '/' ? '' : '/') + p);
          if (l) goInternal(l);
        }
      });
    } catch (e) { /* */ }
    hostMsg('ready');
  }

  /* ---------------- מי נתן לייק / דיסלייק ---------------- */
  async function showVoters(el) {
    if ($('#pop')) { closePop(); return; }
    popover(el, '<div class="pop-h">מי הצביע</div><div class="pop-b muted">טוען…</div>');
    try {
      const d = unwrap(await api(`/v3/posts/${el.dataset.pid}/voters`, { fresh: true }));
      // שמות בלבד, בשורה אחת מופרדת בפסיקים (עובד טוב גם עם הרבה מצביעים)
      const names = list => (list || []).map(u => T(u.displayname || u.username)).join(', ');
      const up = d.showUpvotes === false ? '' : names(d.upvoters), down = d.showDownvotes ? names(d.downvoters) : '';
      let body = '';
      if (up) body += `<div class="pop-b voters"><b>לייק:</b> ${up}</div>`;
      if (down) body += `<div class="pop-b voters"><b>דיסלייק:</b> ${down}</div>`;
      if (!body) body = `<div class="pop-b muted">${d.showUpvotes === false ? 'רשימת המצביעים לא מוצגת בפורום.' : 'אין הצבעות עדיין.'}</div>`;
      const p = $('#pop'); if (p) p.innerHTML = `<div class="pop-h">מי הצביע</div>${body}`;
    } catch (e) { const p = $('#pop'); if (p) p.innerHTML = '<div class="pop-h">מי הצביע</div><div class="pop-b muted">לא ניתן לטעון כרגע.</div>'; }
  }

  /* ---------------- תיוג משתמשים: השלמה אוטומטית אחרי @ (בעורך ובצ'אט) ---------------- */
  const MENTION_TA = 'textarea.edta, #chatText, #quickText';
  const mention = { ta: null, list: [], idx: 0, seq: 0, timer: null };
  function mentionClose() { const b = $('#mbox'); if (b) b.remove(); mention.list = []; mention.ta = null; clearTimeout(mention.timer); mention.seq++; }
  function mentionQuery(ta) {
    const pos = ta.selectionStart; if (pos == null || pos !== ta.selectionEnd) return null;
    const m = ta.value.slice(0, pos).match(/(^|[\s(])@([^\s@]{0,30})$/);
    return m ? { q: m[2], start: pos - m[2].length - 1, end: pos } : null;
  }
  function mentionRender() {
    let b = $('#mbox'); const ta = mention.ta; if (!ta) return;
    if (!mention.list.length) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('div'); b.id = 'mbox'; b.className = 'mbox'; b.setAttribute('role', 'listbox'); document.body.appendChild(b); }
    b.innerHTML = mention.list.map((u, i) => `<button type="button" role="option" class="mitem ${i === mention.idx ? 'on' : ''}" data-i="${i}">${avatar(u, 26)}<span><b>${T(u.displayname || u.username)}</b>${u.userslug && u.userslug !== u.username ? `<small dir="ltr">@${esc(u.userslug)}</small>` : ''}${u._op ? '<em class="optag">פותח הנושא</em>' : ''}</span></button>`).join('');
    const r = ta.getBoundingClientRect(), h = b.offsetHeight, w = Math.min(320, innerWidth - 16);
    b.style.width = w + 'px';
    b.style.left = Math.max(8, Math.min(r.left + r.width - w, innerWidth - w - 8)) + 'px';
    const up = r.top > h + 12;
    b.style.top = (up ? r.top - h - 6 : Math.min(r.bottom + 6, innerHeight - h - 8)) + 'px';
  }
  function mentionPick(i) {
    const ta = mention.ta, u = mention.list[i], mq = ta && mentionQuery(ta); if (!ta || !u || !mq) { mentionClose(); return; }
    const slug = u.userslug || u.username;
    ta.value = ta.value.slice(0, mq.start) + '@' + slug + ' ' + ta.value.slice(mq.end);
    const p = mq.start + slug.length + 2; ta.focus(); ta.setSelectionRange(p, p);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    mentionClose();
  }
  // משתתפי הנושא הפתוח, מסוננים לפי מה שהוקלד אחרי ה-@. פותח הנושא תמיד ראשון, ואחריו מי שכתב לאחרונה
  function topicPeople(q) {
    if (!S._ppl || !S.me || !/^#\/topic\//.test(location.hash)) return [];
    const ql = q.toLowerCase(), op = S._opUid;
    return Array.from(S._ppl.values()).filter(u => u.userslug && u.uid !== S.me.uid)
      .filter(u => !ql || String(u.username || '').toLowerCase().includes(ql) || dec(u.displayname || '').toLowerCase().includes(ql))
      .sort((a, b) => (b.uid === op) - (a.uid === op) || b._last - a._last)
      .map(u => Object.assign({}, u, { _op: u.uid === op }));
  }
  function mentionUpdate(ta) {
    const mq = mentionQuery(ta);
    if (!mq || !S.me) { mentionClose(); return; }
    const local = topicPeople(mq.q);
    if (!mq.q && !local.length) { mentionClose(); return; } // "@" לבד: מציעים רק משתתפי נושא
    mention.ta = ta; clearTimeout(mention.timer);
    mention.list = local.slice(0, 8); mention.idx = 0; mentionRender(); // מציגים מיד את משתתפי הנושא, בלי לחכות לרשת
    if (!mq.q) return;
    mention.timer = setTimeout(async () => {
      const seq = ++mention.seq;
      try {
        const d = await api('/users?query=' + enc(mq.q) + '&searchBy=username');
        if (seq !== mention.seq || mention.ta !== ta || !mentionQuery(ta)) return;
        const q = mq.q.toLowerCase(), have = new Set(local.map(u => u.uid));
        const rest = (d.users || []).filter(u => u.userslug && !have.has(u.uid) && (!S.me || u.uid !== S.me.uid)).sort((a, b) => {
          const pa = String(a.username).toLowerCase().startsWith(q) ? 0 : 1, pb = String(b.username).toLowerCase().startsWith(q) ? 0 : 1;
          return pa - pb || (b.postcount || 0) - (a.postcount || 0);
        });
        const keep = mention.list[mention.idx];
        mention.list = local.concat(rest).slice(0, 8);
        const ki = keep ? mention.list.findIndex(u => u.uid === keep.uid) : -1; mention.idx = ki >= 0 ? ki : 0; mentionRender();
      } catch (e) { /* נשארים עם משתתפי הנושא */ }
    }, 150);
  }
  document.addEventListener('input', e => { if (e.target.matches && e.target.matches(MENTION_TA)) mentionUpdate(e.target); });
  document.addEventListener('keydown', e => {
    if (!mention.list.length || e.target !== mention.ta) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); const n = mention.list.length; mention.idx = (mention.idx + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; mentionRender(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); mentionPick(mention.idx); }
    else if (e.key === 'Escape') { e.stopImmediatePropagation(); mentionClose(); }
  }, true);
  document.addEventListener('mousedown', e => { const it = e.target.closest && e.target.closest('#mbox .mitem'); if (it) { e.preventDefault(); mentionPick(+it.dataset.i); } else if (!e.target.closest || !e.target.closest(MENTION_TA)) mentionClose(); });
  document.addEventListener('focusout', e => { if (e.target === mention.ta) setTimeout(() => { if (document.activeElement !== mention.ta) mentionClose(); }, 150); });
  window.addEventListener('hashchange', mentionClose);

  /* ---------------- תצוגה מקדימה בריחוף על נושא או על קישור לפוסט ---------------- */
  // summary מחזיר את הפוסט מעוצב, בלי להעלות את מונה הצפיות ובלי לסמן את הנושא כנקרא
  const tprev = { link: null, box: null, show: 0, hide: 0, y: 0 };
  function tprevClose() { clearTimeout(tprev.show); clearTimeout(tprev.hide); if (tprev.box) tprev.box.remove(); tprev.box = tprev.link = null; }
  // לאיזה פוסט מקשר הקישור: כותרת נושא, או קישור לפוסט / לנושא בתוך תוכן של הודעה
  function tprevTarget(a) {
    if (a.dataset.mainpid) return { pid: a.dataset.mainpid };
    const href = a.getAttribute('href');
    if (!href || !a.closest('.prose') || !internalLink(href)) return null;
    const path = new URL(href, location.href).pathname.slice(BASE.length);
    let m = path.match(/^\/post\/(\d+)/);
    if (m) return { pid: m[1] };
    m = path.match(/^\/topic\/(\d+)(?:\/[^/]*)?(?:\/(\d+))?/);
    return m ? { tid: m[1], n: +m[2] || 1 } : null;
  }
  async function tprevPid(t) {
    if (t.pid) return t.pid;
    if (t.n > 1) return unwrap(await api(`/v3/posts/byIndex/${t.n - 1}?tid=${t.tid}`)).pid;
    return unwrap(await api('/v3/topics/' + t.tid)).mainPid;
  }
  async function tprevOpen(link) {
    const box = document.createElement('div'); box.className = 'tprev'; box.innerHTML = '<div class="muted">טוען…</div>';
    document.body.appendChild(box); tprev.box = box;
    // החלונית תמיד כולה מעל השורה שהעכבר עליה או כולה מתחתיה, כדי לא להסתיר את הקישור
    const place = () => {
      const rects = Array.from(link.getClientRects()); // קישור שנשבר לכמה שורות
      const r = rects.find(c => tprev.y >= c.top - 2 && tprev.y <= c.bottom + 2) || link.getBoundingClientRect();
      const max = Math.min(340, innerHeight * .6), under = innerHeight - r.bottom - 14, over = r.top - 14;
      const below = under >= max || under >= over; // לא תלוי בגובה התוכן, כדי שלא תקפוץ צד אחרי הטעינה
      box.style.maxHeight = Math.max(0, Math.min(max, below ? under : over)) + 'px';
      // מעל הקישור מעוגנים לפי התחתית, כך שתוכן שגדל (תמונות) לא יורד על הקישור
      box.style.top = below ? r.bottom + 6 + 'px' : 'auto';
      box.style.bottom = below ? 'auto' : innerHeight - r.top + 6 + 'px';
      box.style.left = Math.max(8, Math.min(r.right - box.offsetWidth, innerWidth - box.offsetWidth - 8)) + 'px';
    };
    place();
    try {
      const p = unwrap(await api('/v3/posts/' + await tprevPid(tprevTarget(link)) + '/summary'));
      if (tprev.box !== box) return;
      const u = p.user || {};
      box.innerHTML = fixHtml(`<div class="tprev-h">${avatar(u, 28)}<b>${T(u.displayname || u.username)}</b><span class="muted">${p.timestamp ? ago(p.timestamp) : ''}</span></div><div class="prose">${p.content || ''}</div>`);
      decoratePosts([box]);
    } catch (e) { if (tprev.box !== box) return; box.innerHTML = '<div class="muted">לא ניתן לטעון את ההודעה.</div>'; }
    place();
  }
  if (matchMedia('(hover: hover)').matches) { // במגע אין ריחוף
    document.addEventListener('mouseover', e => {
      if (!e.target.closest) return;
      if (tprev.box && tprev.box.contains(e.target)) { clearTimeout(tprev.hide); return; }
      const a = e.target.closest('a[href]');
      if (!a || !tprevTarget(a)) return;
      clearTimeout(tprev.hide);
      if (a === tprev.link) return;
      tprevClose(); tprev.link = a; tprev.y = e.clientY;
      tprev.show = setTimeout(() => { if (a.isConnected) tprevOpen(a); }, 450);
    });
    document.addEventListener('mouseout', e => {
      const from = tprev.box && tprev.box.contains(e.target) ? tprev.box : e.target.closest && e.target.closest('a[href]');
      if (!from || (from !== tprev.box && from !== tprev.link) || from.contains(e.relatedTarget)) return;
      clearTimeout(tprev.show); clearTimeout(tprev.hide);
      tprev.hide = setTimeout(tprevClose, 250); // זמן לעבור עם העכבר לתוך החלונית ולגלול בה
    });
    addEventListener('scroll', e => { if (e.target === document) tprevClose(); }, { passive: true, capture: true });
    addEventListener('hashchange', tprevClose);
    document.addEventListener('click', e => { if (!tprev.box || !tprev.box.contains(e.target) || e.target.closest('a[href]')) tprevClose(); });
  }

  /* ---------------- כרטיס משתמש בריחוף, כמו בפורום ---------------- */
  const ucard = { el: null, box: null, show: 0, hide: 0 };
  function ucardClose() { clearTimeout(ucard.show); clearTimeout(ucard.hide); if (ucard.box) ucard.box.remove(); ucard.box = ucard.el = null; }
  // קישור לעמוד של משתמש (לא ללשונית מסוימת), או תמונה שנושאת את שם המשתמש
  function ucardSlug(el) {
    if (el.closest('.tabs, .pop, .prof, .ucpop')) return '';
    if (el.dataset.uc) return el.dataset.uc;
    const m = (el.getAttribute('href') || '').match(/^(?:#|(?:https?:\/\/otzaria\.org)?\/forum)\/user\/([^/?#]+)\/?$/);
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
  }
  function ucardHtml(d) {
    const href = userHref(d), other = !S.me || S.me.uid !== d.uid;
    const tab = (t, label) => `<a href="${href}?tab=${t}">${label}</a>`;
    const about = strip(d.aboutmeParsed || d.aboutme || '');
    return `<div class="uc-cover"${d['cover:url'] ? ` style="background-image:url('${esc(d['cover:url'])}')"` : ''}></div>
      <a class="uc-av" href="${href}">${avatar(d, 64)}${statusDot(d)}</a>
      <a class="uc-name" href="${href}">${T(d.displayname || d.username)}</a>
      <div class="prof-g">${groups(d)}</div>
      ${about ? `<p class="uc-about" dir="auto">${esc(about)}</p>` : ''}
      <div class="uc-stats"><div><b>${fmt(d.reputation)}</b><span>מוניטין</span></div><div><b>${fmt(d.postcount)}</b><span>הודעות</span></div><div><b>${fmt(d.followerCount)}</b><span>עוקבים</span></div></div>
      <div class="uc-meta">${d.joindate ? `<span>הצטרף ${hdate(d.joindate)}</span>` : ''}${d.lastonline ? `<span>נראה לאחרונה ${ago(d.lastonline)}</span>` : ''}</div>
      ${S.me && other ? `<div class="uc-act"><button type="button" class="btn btn-primary" data-act="chat" data-uid="${d.uid}">${ico('chat')}שלח הודעה</button>${followBtn('user', d.uid, d.isFollowing)}</div>` : ''}
      <div class="uc-links">${tab('topics', 'נושאים')}${tab('posts', 'הודעות')}${tab('groups', 'קבוצות')}${tab('followers', 'עוקבים')}${tab('following', 'במעקב')}</div>`;
  }
  async function ucardOpen(el, slug) {
    const box = document.createElement('div'); box.className = 'ucpop'; box.innerHTML = '<div class="muted uc-wait">טוען…</div>';
    document.body.appendChild(box); ucard.box = box;
    const place = () => {
      const r = el.getBoundingClientRect(), h = box.offsetHeight, w = box.offsetWidth;
      const under = innerHeight - r.bottom - 14, over = r.top - 14, below = under >= 360 || under >= over;
      box.style.maxHeight = Math.max(0, below ? under : over) + 'px';
      box.style.top = below ? r.bottom + 6 + 'px' : 'auto';
      box.style.bottom = below ? 'auto' : innerHeight - r.top + 6 + 'px';
      box.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
    };
    place();
    try {
      const d = await api('/user/' + enc(slug));
      if (ucard.box !== box) return;
      box.innerHTML = fixHtml(ucardHtml(d));
    } catch (e) { if (ucard.box === box) box.innerHTML = '<div class="muted uc-wait">לא ניתן לטעון את פרטי המשתמש.</div>'; }
    place();
  }
  if (matchMedia('(hover: hover)').matches) {
    document.addEventListener('mouseover', e => {
      if (!e.target.closest || S.blocked) return;
      if (ucard.box && ucard.box.contains(e.target)) { clearTimeout(ucard.hide); return; }
      const el = e.target.closest('a[href], [data-uc]'), slug = el && ucardSlug(el);
      if (!slug) return;
      clearTimeout(ucard.hide);
      if (el === ucard.el) return;
      ucardClose(); ucard.el = el;
      // בלי בועית הדפדפן מעל הכרטיס
      if (el.title) { el.setAttribute('aria-label', el.title); el.removeAttribute('title'); }
      ucard.show = setTimeout(() => { if (el.isConnected) { tprevClose(); ucardOpen(el, slug); } }, 450);
    });
    document.addEventListener('mouseout', e => {
      const from = ucard.box && ucard.box.contains(e.target) ? ucard.box : ucard.el && ucard.el.contains(e.target) ? ucard.el : null;
      if (!from || from.contains(e.relatedTarget)) return;
      clearTimeout(ucard.show); clearTimeout(ucard.hide);
      ucard.hide = setTimeout(ucardClose, 300); // זמן לעבור עם העכבר לתוך הכרטיס
    });
    addEventListener('scroll', e => { if (e.target === document) ucardClose(); }, { passive: true, capture: true });
    addEventListener('hashchange', ucardClose);
    addEventListener('keydown', e => { if (e.key === 'Escape') ucardClose(); });
    // לחיצה על מעקב משאירה את הכרטיס פתוח; כל לחיצה אחרת סוגרת אותו
    document.addEventListener('click', e => { if (!ucard.box || !ucard.box.contains(e.target) || e.target.closest('a[href], [data-act="chat"]')) ucardClose(); }, true);
  }

  /* ---------------- עמודי האתר הנוספים: כל מה שבאתר, בעיצוב החדש ---------------- */
  const narrow = (title, sub, body) => `<div class="wrap narrow">${pageHead(title, sub)}${body}</div>`;
  const card = body => `<div class="card scard">${body}</div>`;
  const gate = (title, text) => ({ html: narrow(title, '', `<div class="card gate"><p>${text}</p><button class="btn btn-primary" data-act="login">התחברות</button></div>`), title });
  const inp = (label, name, type, extra = '') => sFld(label, `<input type="${type}" name="${name}" ${extra}>`);
  const formEnd = label => `<div class="err" hidden></div><div class="row"><button class="btn btn-primary" type="submit">${label}</button></div>`;
  const errText = async r => {
    const t = await r.text().catch(() => '');
    try { const j = JSON.parse(t); return (j.status && j.status.message) || j.error || j.message || t; } catch (e) { return t.length < 200 ? t : ''; }
  };
  // טפסים של הפורום שאינם ב-API v3 (הרשמה, צור קשר): נשלחים כטופס רגיל עם אסימון ההגנה
  async function postForm(path, data) {
    const r = await withCsrf(() => fetch(BASE + path, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'x-csrf-token': S.csrf, Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: new URLSearchParams(Object.assign({ _csrf: S.csrf }, data))
    }));
    if (!r.ok) throw new Error(fillNotif(await errText(r), await notifLang().catch(() => null)) || 'שגיאה ' + r.status);
    const t = await r.text();
    try { return JSON.parse(t); } catch (e) { return { url: r.url, html: t }; }
  }
  // הודעות שגיאה מהשרת מגיעות לפעמים כמפתח תרגום [[error:...]]
  const errMsg = async x => { const m = (x && x.message) || ''; return /\[\[/.test(m) ? fillNotif(m, await notifLang().catch(() => null)) : m; };

  /* ---- הרשמה, איפוס סיסמה, צור קשר ---- */
  async function vRegister(step) {
    if (step === 'complete') {
      const d = await api('/register/complete', { fresh: true }).catch(() => null); // אורח בלי הרשמה פתוחה מקבל מהפורום הפניה ולא נתונים
      if (!d || !(d.sections || []).length) return { html: narrow('השלמת ההרשמה', '', emptyState('אין הרשמה להשלמה', '<a href="#/">לדף הבית</a>')), title: 'השלמת ההרשמה' };
      const inputs = (d.sections || []).map(h => `<div class="prose">${h}</div>`).join('');
      return { html: narrow('השלמת ההרשמה', '', card(`<form class="form sform" data-pform="regdone">${inputs}${formEnd('המשך')}</form><button class="btn" type="button" data-act="regabort">ביטול ההרשמה</button>`)), title: 'השלמת ההרשמה' };
    }
    if (S.me) return { html: narrow('הרשמה', '', emptyState('כבר התחברת', 'אין צורך להירשם שוב.')), title: 'הרשמה' };
    const c = S.cfg, min = c.minimumPasswordLength || 6;
    const d = await api('/register', { fresh: true }).catch(() => ({}));
    return { html: narrow('הרשמה', 'יצירת חשבון בפורום אוצריא', card(`
      <a class="btn btn-google btn-block" href="${BASE}/auth/google">${GOOGLE_SVG}הרשמה עם Google</a><div class="or"><span>או</span></div>
      <form class="form sform" data-pform="register">
        ${inp('שם משתמש', 'username', 'text', `required autocomplete="username" minlength="${d.minimumUsernameLength || 2}" maxlength="${d.maximumUsernameLength || 16}" dir="auto"`)}
        ${inp('סיסמה', 'password', 'password', `required autocomplete="new-password" minlength="${d.minimumPasswordLength || min}"`)}
        ${inp('אימות סיסמה', 'password-confirm', 'password', 'required autocomplete="new-password"')}
        ${(d.regFormEntry || []).map(x => `<div class="prose">${x.html || ''}</div>`).join('')}
        <p class="muted">ההרשמה היא בהסכמה ל<a href="${BASE}/terms">חוקי הפורום</a>.</p>
        ${formEnd('הרשמה')}
      </form>`)), title: 'הרשמה' };
  }
  async function vReset(code) {
    const min = S.cfg.minimumPasswordLength || 6;
    const form = code ? `<form class="form sform" data-pform="resetcommit" data-code="${esc(code)}">${inp('סיסמה חדשה', 'pw', 'password', `required minlength="${min}" autocomplete="new-password"`)}${inp('אימות הסיסמה החדשה', 'pw2', 'password', 'required autocomplete="new-password"')}${formEnd('שמירת הסיסמה')}</form>`
      : `<form class="form sform" data-pform="resetsend"><p class="muted">הזן את כתובת האימייל של החשבון, ונשלח אליה קישור לאיפוס הסיסמה.</p>${inp('אימייל', 'email', 'email', 'required dir="ltr"')}${formEnd('שליחת קישור')}</form>`;
    return { html: narrow('איפוס סיסמה', '', card(form)), title: 'איפוס סיסמה' };
  }
  async function vConfirm(code) {
    let ok = true, text = 'כתובת האימייל אומתה.';
    try { const d = await api('/confirm/' + enc(code), { fresh: true }); if (d.error) { ok = false; text = typeof d.error === 'string' ? fillNotif(d.error, await notifLang().catch(() => null)) : 'הקישור כבר נוצל או שפג תוקפו. אם פתחת אותו מהמייל, ייתכן שהאימות כבר הושלם: אפשר לבדוק בהגדרות החשבון.'; } }
    catch (e) { ok = false; text = 'לא ניתן לאמת את הכתובת. ייתכן שהקישור פג.'; }
    if (!ok && S.me) {
      const me = await api('/user/' + enc(S.me.userslug), { fresh: true }).catch(() => ({}));
      if (me['email:confirmed']) { ok = true; text = 'כתובת האימייל שלך מאומתת.'; }
    }
    return { html: narrow(ok ? 'האימות הושלם' : 'האימות נכשל', '', `<div class="card gate"><p>${esc(text)}</p><a class="btn btn-primary" href="#/">לדף הבית</a></div>`), title: 'אימות אימייל' };
  }
  async function vContact() {
    const d = await api('/contact', { fresh: true });
    return { html: narrow('צור קשר', 'פנייה לצוות הפורום', card(`<form class="form sform" data-pform="contact">
        ${inp('שם מלא', 'fullName', 'text', 'required dir="auto"')}
        ${S.me ? '' : inp('שם משתמש (לא חובה)', 'username', 'text', 'dir="auto"')}
        ${inp('אימייל', 'email', 'email', 'required dir="ltr"')}
        ${sFld('תוכן הפנייה', '<textarea name="content" rows="6" required dir="auto"></textarea>')}
        ${d.requireTerms ? `<div class="prose small pre">${esc(d.termsText || '')}</div><label class="check"><input type="checkbox" name="terms" required> ${esc(d.termsLabel || 'קראתי ואני מאשר')}</label>` : ''}
        ${formEnd('שליחה')}</form>`)), title: 'צור קשר' };
  }

  /* ---- עמודי תוכן: חוקים, תרומות, מילון מונחים ועמודים שהמנהלים מוסיפים ---- */
  const widgetsHtml = d => ['header', 'content', 'sidebar', 'footer'].map(k => ((d.widgets || {})[k] || []).map(w => w.html || '').join('')).join('');
  const cleanHtml = h => {
    const box = document.createElement('template'); box.innerHTML = h;
    $$('script, style, nav', box.content).forEach(n => n.remove());
    return box.innerHTML;
  };
  async function vPage(path) {
    const d = await api('/' + path.split('/').map(enc).join('/'), { fresh: true });
    let body = d.content || '';
    if (d.template && d.template.name === 'terms') body = d.termsOfUse || d.tos || '';
    body = cleanHtml(body + widgetsHtml(d));
    const title = dec(d.title || '');
    if (!body.trim()) return { html: errorView({ status: 404 }), title: 'לא נמצא' };
    return { html: narrow(T(title.startsWith('[[') ? '' : title), '', card(`<div class="prose" dir="auto">${body}</div>`)), title };
  }
  async function vGlossary() {
    const d = await api('/glossary', { fresh: true });
    const list = (d.keywords || []).map(k => `<article class="trow" data-term="${esc(dec(k.name + ' ' + k.description).toLowerCase())}"><div class="trow-main"><h3 class="trow-title"><a href="#/search?q=${enc(dec(k.name))}">${T(k.name)}</a></h3><div>${T(k.description)}</div><div class="prose small" dir="auto">${k.info || ''}</div></div></article>`).join('');
    return { html: narrow('מילון מונחים', 'מונחים שנפוצים בפורום', `<input class="pfilter" type="search" placeholder="חיפוש מונח" aria-label="חיפוש מונח">${list ? `<div class="tlist">${list}</div>` : emptyState('אין מונחים', '')}`), title: 'מילון מונחים' };
  }

  /* ---- קבוצות ---- */
  async function vGroups() {
    const d = await api('/groups');
    const list = (d.groups || []).map(g => `<a class="ccard card" href="#/group/${enc(g.slug)}"><span class="ctile" style="background:${esc(g.labelColor || '#805610')};color:${esc(g.textColor || '#fff')}">${esc(dec(g.displayName || g.name).charAt(0))}</span><span class="cbody"><b>${T(g.displayName || g.name)}</b><span class="cdesc">${esc(strip(g.descriptionParsed || g.description || ''))}</span><span class="cmeta"><span>${fmt(g.memberCount)} חברים</span></span></span></a>`).join('');
    return { html: `<div class="wrap">${pageHead('קבוצות', '')}<div class="cgrid">${list}</div></div>`, title: 'קבוצות' };
  }
  const userGrid = users => users && users.length ? `<div class="tlist">${users.map(u => `<article class="trow"><a class="trow-av" href="${userHref(u)}">${avatar(u, 44)}</a><div class="trow-main"><h3 class="trow-title"><a href="${userHref(u)}">${T(u.displayname || u.username)}</a></h3></div></article>`).join('')}</div>` : emptyState('אין כאן משתמשים', '');
  async function vGroup(slug, page) {
    const d = await api('/groups/' + enc(slug), { fresh: true }), g = d.group || d;
    let members = g.members || [], more = '';
    if (page > 1 || g.memberCount > members.length) {
      try {
        const m = await api(`/groups/${enc(slug)}/members?page=${page}`, { fresh: true });
        members = m.users || members; more = pager(m.pagination, '#/group/' + enc(slug));
      } catch (e) { /* נשארים עם הרשימה הקצרה */ }
    }
    let btn = '';
    if (S.me && g.isMember) btn = g.disableLeave ? '' : `<button class="btn btn-sec" data-act="gleave" data-slug="${esc(g.slug)}">עזיבת הקבוצה</button>`;
    else if (S.me && g.isPending) btn = '<span class="muted">בקשת ההצטרפות ממתינה לאישור</span>';
    else if (S.me && !g.disableJoinRequests && !g.system) btn = `<button class="btn btn-primary" data-act="gjoin" data-slug="${esc(g.slug)}">${g.private ? 'בקשת הצטרפות' : 'הצטרפות'}</button>`;
    return { html: narrow(T(g.displayName || g.name), esc(strip(g.descriptionParsed || g.description || '')), `${btn ? `<div class="row">${btn}</div>` : ''}<div class="sec-h"><h2>חברים (${fmt(g.memberCount)})</h2></div>${userGrid(members)}${more}`), title: dec(g.displayName || g.name) };
  }

  /* ---- לשוניות הפרופיל ---- */
  const postList = posts => posts && posts.length ? `<div class="tlist">${posts.map(x => `<article class="trow"><div class="trow-main"><h3 class="trow-title"><a href="${BASE}/post/${x.pid}">${T(x.topic ? x.topic.title : '')}</a></h3><div class="prose small" dir="auto">${x.content}</div><div class="trow-sub">${ago(x.timestamp)}</div></div></article>`).join('')}</div>` : emptyState('אין כאן עדיין כלום', '');
  const PTABS = [['posts', 'הודעות'], ['topics', 'נושאים'], ['best', 'הנבחרות'], ['groups', 'קבוצות'], ['followers', 'עוקבים'], ['following', 'במעקב אחרי'], ['bookmarks', 'שמורים', 1], ['upvoted', 'לייקים שנתתי', 1], ['watched', 'נושאים במעקב', 1], ['controversial', 'שנויות במחלוקת'], ['ignored', 'נושאים בהתעלמות', 1], ['blocks', 'חסומים', 1]];
  // ברשימות הפרופיל הפורום מחזיר לרוב "עמוד 1 מתוך 1" גם כשיש המשך (אצלו זו גלילה אינסופית),
  // ולכן כשאין עימוד טוענים את העמודים הבאים בגלילה, עד שלא מגיע שום פריט חדש
  const rowKey = el => { const a = el.querySelector('.trow-title a') || el.querySelector('a[href]'), img = el.querySelector('img'); return (a && a.getAttribute('href')) || (img && img.getAttribute('src')) || el.textContent; };
  async function profileMore() {
    const m = $('#view .pmore');
    if (!m || m.dataset.busy || S.blocked || m.getBoundingClientRect().top > innerHeight + 700) return;
    m.dataset.busy = '1'; m.textContent = 'טוען…';
    const { slug, tab } = m.dataset, page = +m.dataset.page + 1;
    try {
      const holder = document.createElement('div'); holder.innerHTML = fixHtml(await profileTab(slug, tab, page));
      if (!m.isConnected) return;
      const list = m.previousElementSibling, next = holder.firstElementChild;
      const have = new Set(Array.from(list.children, rowKey));
      const fresh = next && next.className === list.className ? Array.from(next.children).filter(x => !have.has(rowKey(x))) : [];
      if (!fresh.length) { m.remove(); return; }
      fresh.forEach(x => list.appendChild(x)); decoratePosts(fresh);
      m.dataset.page = page; m.textContent = ''; delete m.dataset.busy;
      profileMore(); // אם סוף הרשימה עדיין על המסך, ממשיכים
    } catch (e) {
      if (m.isConnected) { m.textContent = 'לא ניתן לטעון את ההמשך כרגע.'; setTimeout(() => { delete m.dataset.busy; }, 5000); }
    }
  }
  addEventListener('scroll', () => { profileMore(); }, { passive: true });
  async function profileTab(slug, tab, page) {
    if (!PTABS.some(t => t[0] === tab)) tab = 'posts'; // הלשונית מגיעה מהכתובת ונכנסת לנתיב הבקשה
    const d = await api(`/user/${enc(slug)}/${tab}${page > 1 ? '?page=' + page : ''}`, { fresh: true });
    let more = pager(d.pagination, `#/user/${enc(slug)}?tab=${tab}`);
    if (!more && tab !== 'groups' && (d.posts || d.topics || d.users || d.uploads || []).length) more = `<div class="pmore muted center" data-slug="${esc(slug)}" data-tab="${tab}" data-page="${page || 1}"></div>`;
    if (tab === 'topics' || tab === 'watched' || tab === 'ignored') return topicList(d.topics) + more;
    if (tab === 'followers' || tab === 'following' || tab === 'blocks') return userGrid(d.users) + more;
    if (tab === 'groups') return (d.groups || []).length ? `<div class="chips-row">${d.groups.map(g => `<a class="chip chip-tag" href="#/group/${enc(g.slug)}">${T(g.displayName || g.name)}</a>`).join('')}</div>` : emptyState('לא חבר בקבוצות', '');
    if (tab === 'uploads') return uploadList(d.uploads) + more;
    return postList(d.posts) + more;
  }

  /* ---- התראות, סימון הכול כנקרא ---- */
  async function vNotifications() {
    if (!S.me) return gate('התראות', 'כדי לראות התראות צריך להתחבר.');
    const list = applyRead(await fetchNotifs());
    const lang = list.some(n => NKEY.test(n.bodyShort || '')) ? await notifLang() : null;
    const rows = list.map(n => `<a class="pop-i ${n.read ? '' : 'new'}" data-nid="${esc(n.nid)}" href="${esc(notifHref(n.path))}"><span>${esc(fillNotif(n.bodyShort, lang))}</span><small>${n.datetimeISO ? ago(Date.parse(n.datetimeISO)) : ''}</small></a>`).join('');
    return { html: narrow('התראות', '', `<div class="row"><button class="btn btn-sec" data-act="nallread">סימון הכול כנקרא</button><a class="btn btn-sec" href="#/settings/notifs">הגדרות התראות</a></div>${rows ? `<div class="card scard">${rows}</div>` : emptyState('אין התראות', '')}`), title: 'התראות' };
  }

  /* ---- דיווחים (לצוות) ---- */
  const FSTATE = { open: 'פתוח', wip: 'בטיפול', resolved: 'טופל', rejected: 'נדחה' };
  async function vFlags(page) {
    const d = await api('/flags' + (page > 1 ? '?page=' + page : ''), { fresh: true });
    const rows = (d.flags || []).map(f => `<article class="trow"><div class="trow-main"><h3 class="trow-title"><a href="#/flags/${f.flagId}">${f.type === 'post' ? 'דיווח על הודעה' : 'דיווח על משתמש'} #${f.flagId}</a></h3><div class="prose small">${esc(f.description || '')}</div><div class="trow-sub">${T(f.reports && f.reports[0] && f.reports[0].reporter ? f.reports[0].reporter.username : (f.reporter && f.reporter.username) || '')} · ${f.datetimeISO ? ago(Date.parse(f.datetimeISO)) : ''}</div></div><select class="fstate" data-flag="${f.flagId}">${sOpts(Object.entries(FSTATE), f.state)}</select></article>`).join('');
    return { html: narrow('דיווחים', '', (rows ? `<div class="tlist">${rows}</div>` : emptyState('אין דיווחים', '')) + pager(d.pagination, '#/flags')), title: 'דיווחים' };
  }

  /* ---- כלי נושא ---- */
  function topicMenu(el) {
    const d = S._topic || {}, p = d.privileges || {};
    const item = (op, label) => `<button type="button" class="pop-i" data-act="top" data-op="${op}">${label}</button>`;
    popover(el, [
      item('unread', 'סימון כלא נקרא'),
      item(d.isIgnoring ? 'unignore' : 'ignore', d.isIgnoring ? 'ביטול התעלמות' : 'התעלמות מהנושא'),
      p.view_thread_tools ? [item(d.locked ? 'unlock' : 'lock', d.locked ? 'פתיחת הנושא' : 'נעילת הנושא'), p.isAdminOrMod ? item(d.pinned ? 'unpin' : 'pin', d.pinned ? 'ביטול נעיצה' : 'נעיצה') + item('move', 'העברה לקטגוריה') : '', p.deletable ? item(d.deleted ? 'restore' : 'delete', d.deleted ? 'שחזור הנושא' : 'מחיקת הנושא') : '', p.purge ? item('purge', 'מחיקה לצמיתות') : '', p.isAdminOrMod ? '<button type="button" class="pop-i" data-act="mmerge">איחוד עם נושא אחר</button>' : ''].join('') : ''
    ].join(''));
  }
  const TOPIC_OPS = { unread: ['DELETE', 'read'], ignore: ['PUT', 'ignore'], unignore: ['DELETE', 'ignore'], lock: ['PUT', 'lock'], unlock: ['DELETE', 'lock'], pin: ['PUT', 'pin'], unpin: ['DELETE', 'pin'], delete: ['DELETE', 'state'], restore: ['PUT', 'state'], purge: ['DELETE', ''] };
  async function topicOp(el) {
    const d = S._topic, op = el.dataset.op; closePop(); if (!d) return;
    if (op === 'move') {
      const flat = [];
      (function walk(list, pre) { list.forEach(c => { if (!c.disabled && !c.isSection) flat.push([c.cid, pre + dec(c.name)]); walk(c.children || [], pre + '— '); }); })(S.cats, '');
      modal(`<h2 class="vilna">העברת הנושא</h2><form class="form" data-pform="move" data-tid="${d.tid}">${sFld('קטגוריה', `<select name="cid">${sOpts(flat, d.cid)}</select>`)}${formEnd('העברה')}</form>`, 'dlg-sm');
      return;
    }
    if ((op === 'delete' || op === 'purge') && !confirm(op === 'purge' ? 'למחוק את הנושא לצמיתות? אי אפשר לשחזר.' : 'למחוק את הנושא?')) return;
    const [m, tail] = TOPIC_OPS[op];
    try {
      await write(m, `/topics/${d.tid}${tail ? '/' + tail : ''}`);
      toast('בוצע', 'ok');
      if (op === 'purge' || op === 'unread') location.hash = '#/recent'; else route(true);
    } catch (e) { toast(e.message, 'err'); }
  }

  /* ---- היסטוריית עריכות ---- */
  async function postHistory(el) {
    const pid = el.dataset.pid; closePop();
    try {
      const d = await api(`/v3/posts/${pid}/diffs`, { fresh: true });
      const list = unwrap(d).timestamps || [];
      modal(`<h2 class="vilna">היסטוריית עריכות</h2>${list.length ? `<div class="chips-row">${list.map(t => `<button type="button" class="btn btn-sec" data-act="diffshow" data-pid="${pid}" data-since="${t}">${gdate(Number(t))}</button>`).join('')}</div><div class="prose" id="diffBody" dir="auto"></div>` : '<p class="muted">ההודעה לא נערכה.</p>'}`, 'dlg-lg');
    } catch (e) { toast('לא ניתן לטעון את ההיסטוריה', 'err'); }
  }
  async function diffShow(el) {
    try { const d = unwrap(await api(`/v3/posts/${el.dataset.pid}/diffs/${el.dataset.since}`, { fresh: true })); $('#diffBody').innerHTML = fixHtml(d.content || ''); }
    catch (e) { toast('לא ניתן לטעון את הגרסה', 'err'); }
  }

  async function vFlag(id) {
    const f = await api('/flags/' + enc(id), { fresh: true });
    const target = f.type === 'post' ? BASE + '/post/' + f.targetId : BASE + '/uid/' + f.targetId;
    const reports = (f.reports || []).map(r => `<div class="srow"><span>${esc(dec(r.value || ''))}</span><small class="muted">${T((r.reporter || {}).username || '')}${r.timestampISO ? ' · ' + ago(Date.parse(r.timestampISO)) : ''}</small></div>`).join('');
    return { html: narrow(`${f.type === 'post' ? 'דיווח על הודעה' : 'דיווח על משתמש'} #${esc(f.flagId)}`, '', card(`<div class="sform">${reports}<div class="srow"><a class="btn btn-sec" href="${target}">${f.type === 'post' ? 'מעבר להודעה' : 'מעבר לפרופיל'}</a><select class="fstate" data-flag="${esc(f.flagId)}">${sOpts(Object.entries(FSTATE), f.state)}</select></div></div>`) + flagExtra(f) + '<a href="#/flags">לכל הדיווחים</a>'), title: 'דיווח' };
  }

  /* ---- סקרים ---- */
  async function loadPolls() {
    const boxes = $$('.poll[data-poll]:not([data-on])'); if (!boxes.length) return;
    boxes.forEach(b => { b.dataset.on = '1'; });
    try {
      const list = await sio.emit('plugins.poll.get', { pollIds: boxes.map(b => +b.dataset.poll) });
      (list || []).filter(p => p && p.info).forEach(p => { const b = boxes.find(x => +x.dataset.poll === +p.info.pollId); if (b) drawPoll(b, p); });
      boxes.filter(b => !b._p).forEach(b => { b.innerHTML = S.me ? 'הסקר אינו זמין.' : '<button type="button" class="btn btn-sec" data-act="login">התחבר כדי לראות את הסקר</button>'; });
    } catch (e) { boxes.forEach(b => { delete b.dataset.on; b.textContent = 'לא ניתן לטעון את הסקר כרגע.'; }); }
  }
  function drawPoll(box, p, again) {
    const i = p.info, mine = ((p.vote || {}).options || []).map(Number), over = !!(i.deleted || i.ended || (+i.end && +i.end < Date.now()));
    const locked = over || (p.hasVoted && !!+i.disallowVoteUpdate), voting = S.me && !locked && (!p.hasVoted || again);
    const total = p.options.reduce((s, o) => s + (+o.voteCount || 0), 0), max = +i.maximumVotesPerUser || 1;
    box._p = p;
    box.innerHTML = `<b>${T(i.title || 'סקר')}</b>` + p.options.map(o => voting
      ? `<label class="check"><input type="${max > 1 ? 'checkbox' : 'radio'}" name="poll${i.pollId}" value="${o.id}"${mine.includes(+o.id) ? ' checked' : ''}> ${T(o.title)}</label>`
      : `<div class="pres"><span>${T(o.title)}${mine.includes(+o.id) ? ' ✓' : ''}</span><em>${fmt(o.voteCount)}</em><i style="width:${total ? Math.round((+o.voteCount || 0) * 100 / total) : 0}%"></i></div>`).join('')
      + `<div class="row">${voting ? `${max > 1 ? `<small class="muted">אפשר לבחור עד ${max}</small>` : ''}<button type="button" class="btn btn-primary" data-act="pvote">הצבעה</button>${+i.allowAnonVoting && !p.hasVoted ? '<button type="button" class="btn btn-sec" data-act="pvote" data-anon="1">הצבעה אנונימית</button>' : ''}${p.hasVoted ? '<button type="button" class="btn btn-sec" data-act="premove">ביטול ההצבעה שלי</button>' : ''}`
        : S.me && p.hasVoted && !locked ? '<button type="button" class="btn btn-sec" data-act="pchange">שינוי ההצבעה</button>' : !S.me ? '<button type="button" class="btn btn-sec" data-act="login">התחבר כדי להצביע</button>' : ''}${over ? '<small class="muted">הסקר הסתיים</small>' : ''}</div>`;
  }
  async function pollSend(el, remove) {
    const box = el.closest('.poll'), p = box._p, pollId = p.info.pollId;
    const options = $$('input:checked', box).map(x => +x.value);
    if (!remove && (!options.length || options.length > (+p.info.maximumVotesPerUser || 1))) { toast('יש לבחור אפשרות, לא יותר מהמותר', 'err'); return; }
    try {
      if (remove) await sio.emit('plugins.poll.removeVote', { pollId });
      else if (p.hasVoted) await sio.emit('plugins.poll.updateVote', { pollId, options });
      else await sio.emit('plugins.poll.vote', { pollId, options, voteAnon: !!el.dataset.anon });
      delete box.dataset.on; loadPolls();
    } catch (e) { toast(await errMsg(e), 'err'); }
  }

  /* ---- חשבון: אימייל, חיבורים פעילים, ייצוא ומחיקה ---- */
  async function accountExtra(d) {
    let ses = [];
    try { ses = (await api(`/user/${enc(S.me.userslug)}/sessions`, { fresh: true })).sessions || []; } catch (e) { /* אין הרשאה או שאין דף כזה */ }
    return `${d['email:disableEdit'] ? '' : `<form class="form sform" data-pform="email"><h3 class="vilna">שינוי אימייל</h3>${inp('אימייל חדש', 'email', 'email', 'required dir="ltr"')}${formEnd('שליחת אימות')}</form>`}
      ${ses.length ? `<div class="sform"><h3 class="vilna">חיבורים פעילים</h3>${ses.map(s => `<div class="srow"><span>${esc(dec([s.browser, s.version, s.platform].filter(Boolean).join(' ')))}${s.current ? ' · החיבור הזה' : ''}</span>${s.current ? '' : `<button type="button" class="btn btn-sec" data-act="sesdel" data-uuid="${esc(s.uuid)}">ניתוק</button>`}</div>`).join('')}</div>` : ''}
      <div class="sform"><h3 class="vilna">ייצוא המידע שלי</h3><div class="srow"><button type="button" class="btn btn-sec" data-act="export" data-type="profile">פרופיל</button><button type="button" class="btn btn-sec" data-act="export" data-type="posts">הודעות</button><button type="button" class="btn btn-sec" data-act="export" data-type="uploads">קבצים שהעליתי</button></div></div>
      <form class="form sform" data-pform="delaccount"><h3 class="vilna">מחיקת החשבון</h3><p class="muted">המחיקה סופית ואי אפשר לבטל אותה.</p>${d.canChangePassword === false ? '' : inp('הסיסמה שלך (אם אין לך סיסמה, השאר ריק)', 'pw', 'password', 'autocomplete="current-password"')}${formEnd('מחיקת החשבון')}</form>`;
  }

  // פעולות רגישות (אימייל, סיסמה, מחיקה) דורשות התחברות מהדקות האחרונות, בעיקר בחשבון Google
  const reauth = () => loginDialog('לפעולה הזו צריך להתחבר שוב. אחרי ההתחברות נסה שוב.');
  const PAGE_ACTS = {
    gjoin: el => write('PUT', `/groups/${enc(el.dataset.slug)}/membership/${S.me.uid}`).then(() => route(true)).catch(e => toast(e.message, 'err')),
    gleave: el => { if (confirm('לעזוב את הקבוצה?')) write('DELETE', `/groups/${enc(el.dataset.slug)}/membership/${S.me.uid}`).then(() => route(true)).catch(e => toast(e.message, 'err')); },
    nallread: () => sio.emit('notifications.markAllRead', null).then(() => { cache.clear(); route(true); }).catch(e => toast(e.message, 'err')),
    tallread: () => sio.emit('topics.markAllRead', null).then(() => { cache.clear(); refreshUnreadTopics(); route(true); }).catch(e => toast(e.message, 'err')),
    tmenu: (el, e) => { e.stopPropagation(); if ($('#pop')) closePop(); else topicMenu(el); },
    top: topicOp, posthist: postHistory, diffshow: diffShow,
    pvote: el => pollSend(el), premove: el => pollSend(el, true), pchange: el => { const b = el.closest('.poll'); drawPoll(b, b._p, true); },
    regabort: () => postForm('/register/abort', {}).catch(() => {}).then(async () => { cache.clear(); await loadSession(); updateUserBox(); location.hash = '#/'; }),
    sesdel: el => write('DELETE', `/users/${S.me.uid}/sessions/${enc(el.dataset.uuid)}`).then(() => route(true)).catch(e => toast(e.message, 'err')),
    export: el => write('POST', `/users/${S.me.uid}/exports/${el.dataset.type}`).then(() => toast('הייצוא בהכנה. תגיע התראה כשהקובץ יהיה מוכן.', 'ok')).catch(e => toast(e.message, 'err')),
    block: el => { const on = !el.dataset.on; sio.emit('user.toggleBlock', { blockeeUid: +el.dataset.uid, blockerUid: S.me.uid, action: on ? 'block' : 'unblock' }).then(() => { toast(on ? 'המשתמש נחסם' : 'החסימה בוטלה', 'ok'); cache.clear(); route(true); }).catch(e => toast(e.message, 'err')); },
    userflag: el => modal(`<h2 class="vilna">דיווח על משתמש</h2><form class="form" data-pform="userflag" data-uid="${el.dataset.uid}">${sFld('מה הבעיה?', '<textarea name="reason" rows="4" maxlength="500" required dir="auto"></textarea>')}${formEnd('שליחת דיווח')}</form>`, 'dlg-sm')
  };
  const PAGE_FORMS = {
    register: async f => {
      if (f.password.value !== f['password-confirm'].value) throw new Error('הסיסמאות אינן זהות.');
      const r = await postForm('/register', Object.fromEntries(new FormData(f)));
      cache.clear(); await refreshSession();
      if (/register\/complete/.test(r.next || '')) location.hash = '#/register/complete';
      else { location.hash = '#/'; toast(r.message ? strip(r.message) : 'ההרשמה הושלמה', 'ok'); }
    },
    regdone: async f => {
      // הפורום לא מחזיר JSON אלא מפנה: בשגיאה חזרה לדף ההשלמה, ובתקלה אל ?register=
      const r = await postForm('/register/complete', Object.fromEntries(new FormData(f)));
      const u = new URL(r.url || '', location.origin), bad = u.searchParams.get('register');
      if (bad) throw new Error(bad);
      if (/register\/complete\/?$/.test(u.pathname)) {
        const al = new DOMParser().parseFromString(r.html || '', 'text/html').querySelector('.alert-danger, .alert-warning, .alert-error');
        throw new Error((al && al.textContent.trim()) || 'ההרשמה לא הושלמה. בדוק את הפרטים ונסה שוב.');
      }
      cache.clear(); await refreshSession(); location.hash = '#/'; toast('ההרשמה הושלמה', 'ok');
    },
    resetsend: async f => { await sio.emit('user.reset.send', f.email.value.trim()); f.reset(); toast('אם הכתובת רשומה בפורום, נשלח אליה קישור', 'ok'); },
    resetcommit: async f => {
      if (f.pw.value !== f.pw2.value) throw new Error('הסיסמאות אינן זהות.');
      await sio.emit('user.reset.commit', { code: f.dataset.code, password: f.pw.value });
      location.hash = '#/'; toast('הסיסמה הוחלפה, אפשר להתחבר', 'ok');
    },
    contact: async f => { await postForm('/api/contact/send', Object.assign(S.me ? { username: S.me.username } : {}, Object.fromEntries(new FormData(f)), f.terms ? { terms: 'true' } : {})); f.reset(); toast('הפנייה נשלחה', 'ok'); },
    move: async f => { await write('PUT', `/topics/${f.dataset.tid}/move`, { cid: +f.cid.value }); closeModal(); toast('הנושא הועבר', 'ok'); route(true); },
    email: async f => { await write('POST', `/users/${S.me.uid}/emails`, { email: f.email.value.trim() }); f.reset(); toast('נשלח מייל אימות לכתובת החדשה', 'ok'); },
    delaccount: async f => {
      if (!confirm('למחוק את החשבון לצמיתות?')) return;
      await write('DELETE', `/users/${S.me.uid}/account`, f.pw && f.pw.value ? { password: f.pw.value } : {});
      location.hash = '#/'; location.reload();
    },
    userflag: async f => { await write('POST', '/flags', { type: 'user', id: +f.dataset.uid, reason: f.reason.value.trim() }); closeModal(); toast('הדיווח נשלח לצוות', 'ok'); }
  };
  document.addEventListener('submit', async e => {
    const f = e.target, run = f.dataset && PAGE_FORMS[f.dataset.pform]; if (!run) return;
    e.preventDefault();
    const btn = $('button[type=submit]', f), err = $('.err', f);
    btn.disabled = true; if (err) err.hidden = true;
    try { await run(f); } catch (x) {
      if (x.status === 401) reauth();
      else { const m = await errMsg(x) || 'הפעולה נכשלה.'; if (err) { err.textContent = m; err.hidden = false; } else toast(m, 'err'); }
    }
    btn.disabled = false;
  });
  document.addEventListener('input', e => {
    if (!e.target.classList || !e.target.classList.contains('pfilter')) return;
    const q = e.target.value.trim().toLowerCase();
    $$('[data-term]').forEach(n => { n.hidden = !!q && !n.dataset.term.includes(q); });
  });
  document.addEventListener('change', e => {
    const t = e.target; if (!t.classList || !t.classList.contains('fstate')) return;
    write('PUT', `/flags/${t.dataset.flag}`, { state: t.value }).then(() => toast('עודכן', 'ok')).catch(x => toast(x.message, 'err'));
  });

  /* ---------------- קריאה: תגובה ל-, תגובות, חתימה, אירועי נושא ---------------- */
  const uname = u => T((u || {}).displayname || (u || {}).username);
  const statusDot = u => { const s = u && u.status; return s && s !== 'offline' ? `<i class="ondot ${s === 'online' ? '' : 'away'}" title="${s === 'online' ? 'מחובר' : s === 'away' ? 'לא בסביבה' : 'נא לא להפריע'}"></i>` : ''; };
  const postUrl = pid => BASE + '/post/' + Number(pid);
  function replyToHtml(p) {
    if (!p.toPid) return '';
    const par = p.parent || {}, who = par.user ? uname(par.user) : 'הודעה קודמת';
    return `<div class="replyto"><button type="button" class="pact" data-act="parentpeek" aria-expanded="false" title="הצגת ההודעה שעליה הגיבו">${ico('reply')}<span>בתגובה ל${par.user ? '-' : ''}${who}</span></button><a class="pact" href="${postUrl(p.toPid)}" data-jump="${Number(p.toPid)}" title="מעבר להודעה">${ico('up')}</a>
      <div class="peek prose" hidden>${par.content || '<p class="muted">ההודעה אינה זמינה.</p>'}</div></div>`;
  }
  const repliesBtn = p => { const n = p.replies && +p.replies.count; return n ? `<button type="button" class="pact" data-act="replies" data-pid="${p.pid}" aria-expanded="false">${ico('msg')}<span>${n === 1 ? 'תגובה אחת' : fmt(n) + ' תגובות'}</span></button>` : ''; };
  async function showReplies(el) {
    const post = el.closest('.post'), old = $(':scope > .replies', post);
    if (old) { old.hidden = !old.hidden; el.setAttribute('aria-expanded', !old.hidden); return; }
    const box = document.createElement('div'); box.className = 'replies'; box.innerHTML = '<div class="muted">טוען…</div>';
    post.appendChild(box); el.setAttribute('aria-expanded', 'true');
    try {
      const list = unwrap(await api(`/v3/posts/${el.dataset.pid}/replies`, { fresh: true })).replies || [];
      box.innerHTML = fixHtml(list.map(r => `<div class="reply"><div class="tprev-h">${avatar(r.user, 28)}<a href="${userHref(r.user || {})}">${uname(r.user)}</a><a class="muted" href="${postUrl(r.pid)}" data-jump="${Number(r.pid)}">${ago(r.timestamp)}</a></div><div class="prose">${r.content || ''}</div></div>`).join('') || '<div class="muted">אין תגובות להצגה.</div>');
      decoratePosts([box]);
    } catch (e) { box.remove(); el.setAttribute('aria-expanded', 'false'); toast('לא ניתן לטעון את התגובות', 'err'); }
  }
  // חתימה: כשהפורום מוגדר להסתיר כפילויות, מוצגת רק בהודעה הראשונה של כל משתמש בנושא
  function sigHtml(p, d) {
    const s = p.user && p.user.signature;
    if (!s) return '';
    if (d['signatures:hideDuplicates']) {
      if (!S._sigs) S._sigs = new Map();
      if (!S._sigs.has(p.uid)) S._sigs.set(p.uid, p.pid);
      if (S._sigs.get(p.uid) !== p.pid) return '';
    }
    return `<div class="sig prose">${s}</div>`;
  }
  const editedHtml = p => p.edited ? `<small title="${gdate(p.edited)}">נערך${p.editor && p.editor.uid !== p.uid ? ' על ידי ' + uname(p.editor) : ''} · ${ago(p.edited)}</small>` : '';
  const EVENTS = { pin: ['pin', 'נעץ את הנושא'], unpin: ['pin', 'ביטל את נעיצת הנושא'], lock: ['lock', 'נעל את הנושא'], unlock: ['lock', 'פתח את הנושא'], delete: ['trash', 'מחק את הנושא'], restore: ['undo', 'שחזר את הנושא'], move: ['next', 'העביר את הנושא'], backlink: ['link', 'קישר לנושא הזה'], fork: ['link', 'פיצל את הנושא'], merge: ['link', 'מיזג נושאים'] };
  function findCat(cid, list = S.cats) { for (const c of list || []) { if (String(c.cid) === String(cid)) return c; const k = findCat(cid, c.children || []); if (k) return k; } return null; }
  function eventRow(e) {
    const known = EVENTS[e.type], from = e.type === 'move' && findCat(e.fromCid);
    let text = known ? known[1] + (from ? ` מהקטגוריה "${T(from.name)}"` : '') : esc(strip(e.text));
    const href = String(e.href || '');
    if (/^\/(post|topic)\/[^"\s]*$/.test(href)) text = `<a href="${esc(BASE + href)}">${text}</a>`;
    return `<div class="tevent">${ico(known ? known[0] : 'info')}<span>${known && e.user ? `<b>${uname(e.user)}</b> ` : ''}${text}</span><time title="${gdate(e.timestamp)}">${ago(e.timestamp)}</time></div>`;
  }
  const eventsHtml = p => p.events && p.events.length ? `<div class="tevents" data-after="${p.pid}">${p.events.map(eventRow).join('')}</div>` : '';
  const thumbsHtml = d => d.thumbs && d.thumbs.length ? `<div class="thumbs prose">${d.thumbs.map(t => `<img src="${esc(t.url)}" alt="תמונת הנושא" loading="lazy">`).join('')}</div>` : '';

  /* ---- קוד: הדגשת תחביר קלה, כפתור העתקה ולשוניות קוד מקובץ ---- */
  const HL_RE = /(\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(?<![:\\\w])\/\/[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\b(\d+(?:\.\d+)?)\b|\b(abstract|and|as|async|await|break|case|catch|class|const|continue|def|default|do|elif|else|enum|except|export|extends|false|final|finally|for|foreach|from|function|if|implements|import|in|interface|is|let|new|nil|None|not|null|or|package|private|protected|public|return|static|struct|super|switch|this|throw|True|true|False|try|type|typeof|undefined|using|var|void|while|with|yield)\b/g;
  const HL_HASH = /^(py|python|sh|bash|shell|yaml|yml|ruby|rb|toml|ini|ps1|powershell)$/;
  function highlight(code) {
    const lang = ((code.className.match(/(?:^|\s)language-([\w+-]+)/) || [])[1] || code.className.trim()).toLowerCase();
    const src = code.textContent;
    if (!lang || /^(text|txt|plaintext|nohighlight)$/.test(lang) || src.length > 20000 || code.children.length) return;
    const re = HL_HASH.test(lang) ? new RegExp('(#[^\\n]*)|' + HL_RE.source.slice(HL_RE.source.indexOf('("(?')), 'g') : HL_RE;
    let out = '', last = 0;
    src.replace(re, (m, c, s, n, k, at) => {
      out += esc(src.slice(last, at)) + `<span class="hl-${c ? 'c' : s ? 's' : n ? 'n' : 'k'}">${esc(m)}</span>`;
      last = at + m.length; return m;
    });
    code.innerHTML = out + esc(src.slice(last));
  }
  function enhanceProse(root) {
    $$('.prose pre', root).forEach(pre => {
      if (pre.closest('.edprev, .codebox')) return;
      pre.dir = 'ltr';
      const code = $('code', pre); if (code) highlight(code);
      const box = document.createElement('div'); box.className = 'codebox';
      pre.replaceWith(box); box.appendChild(pre);
      box.insertAdjacentHTML('beforeend', '<button type="button" class="copycode" data-act="copycode">העתקה</button>');
    });
  }
  function codeTab(btn) {
    const menu = btn.closest('.nav-tabs'), body = menu && menu.nextElementSibling; if (!body) return;
    const id = String(btn.dataset.bsTarget || '').slice(1);
    $$('.nav-link', menu).forEach(b => { b.classList.toggle('active', b === btn); b.setAttribute('aria-selected', b === btn); });
    Array.from(body.children).forEach(p => { const on = p.id === id; p.classList.toggle('active', on); p.classList.toggle('show', on); });
  }
  /* ---- צפייה מוגדלת בתמונות ---- */
  const closeLightbox = () => { const b = $('#lbox'); if (b) b.remove(); };
  function lightbox(src) {
    closeLightbox();
    document.body.insertAdjacentHTML('beforeend', `<div id="lbox" role="dialog" aria-label="תמונה מוגדלת"><img src="${esc(src)}" alt=""><div class="lbox-bar"><a class="btn btn-sec" href="${esc(src)}" target="_blank" rel="noopener" data-ext>${ico('ext')}פתיחה בחלון</a><button type="button" class="btn btn-sec" data-act="lbclose">${ico('x')}סגירה</button></div></div>`);
  }
  document.addEventListener('click', e => {
    if (S.blocked || !e.target.closest) return;
    const t = e.target;
    if (t.id === 'lbox') { closeLightbox(); return; }
    const img = t.closest('.prose img');
    if (img && !img.closest('a, .edprev, button') && !img.matches('.emoji, .av, .avatar') && (img.naturalWidth > 64 || !img.complete)) { lightbox(img.currentSrc || img.src); return; }
    const tab = t.closest('.nav-tabs .nav-link[data-bs-target]'); if (tab) { codeTab(tab); return; }
    // "מעבר להודעה" כשההודעה כבר על המסך: גוללים אליה בלי לטעון מחדש
    const j = t.closest('a[data-jump]'); if (!j) return;
    const node = $(`.post[data-pid="${j.dataset.jump}"]`);
    if (node) { e.preventDefault(); e.stopPropagation(); node.scrollIntoView({ block: 'start', behavior: 'smooth' }); node.classList.add('flash'); setTimeout(() => node.classList.remove('flash'), 2400); }
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#lbox')) { e.stopImmediatePropagation(); closeLightbox(); } }, true); // Esc סוגר רק את התמונה, לא גם את החלון שמתחתיה
  addEventListener('hashchange', closeLightbox);

  /* ---------------- רשימות: סינון, מיון ומעקב קטגוריה ---------------- */
  const hashQ = (base, params) => { const s = Object.entries(params).filter(x => x[1]).map(x => x[0] + '=' + enc(x[1])).join('&'); return base + (s ? '?' + s : ''); };
  const navSel = (label, cur, opts) => `<label class="navsel-l"><span>${label}</span><select class="navsel" aria-label="${label}">${opts.map(o => `<option value="${esc(o[0])}"${o[1] === cur ? ' selected' : ''}>${o[2]}</option>`).join('')}</select></label>`;
  const FILTERS = [['', 'הכול'], ['new', 'חדשים'], ['watched', 'במעקב'], ['unreplied', 'ללא מענה']];
  const TERMS = [['alltime', 'כל הזמנים'], ['daily', 'היום'], ['weekly', 'השבוע'], ['monthly', 'החודש']];
  function feedOpts(kind, q) {
    const pick = (v, list) => list.some(x => x[0] === v) ? v : '';
    const filter = kind === 'unsolved' ? '' : pick(q.get('filter'), FILTERS);
    const term = kind === 'recent' || kind === 'popular' ? pick(q.get('term'), TERMS) : '';
    return { filter, term: term === 'alltime' ? '' : term };
  }
  function feedBar(kind, o) {
    if (kind === 'unsolved') return '';
    const link = p => hashQ('#/' + kind, p);
    const tabs = FILTERS.filter(f => S.me || f[0] === '' || f[0] === 'unreplied').map(f => `<a class="${f[0] === o.filter ? 'on' : ''}" href="${link({ filter: f[0], term: o.term })}">${f[1]}</a>`).join('');
    const terms = kind === 'unread' ? '' : navSel('תקופה', o.term || 'alltime', TERMS.map(t => [link({ filter: o.filter, term: t[0] === 'alltime' ? '' : t[0] }), t[0], t[1]]));
    return `<div class="listbar"><div class="tabs sub">${tabs}</div>${terms}</div>`;
  }
  const CAT_SORTS = [['recently_replied', 'תגובה אחרונה'], ['recently_created', 'נושאים חדשים'], ['most_posts', 'הכי הרבה תגובות'], ['most_votes', 'הכי הרבה הצבעות'], ['most_views', 'הכי נצפים']];
  const POST_SORTS = [['oldest_to_newest', 'מהישן לחדש'], ['newest_to_oldest', 'מהחדש לישן'], ['most_votes', 'לפי הצבעות']];
  const sortSel = (list, cur, base) => navSel('מיון', cur, list.map(s => [hashQ(base, { sort: s[0] }), s[0], s[1]]));
  document.addEventListener('change', e => { const t = e.target; if (t.classList && t.classList.contains('navsel')) location.hash = t.value; });
  const CAT_STATES = [[4, 'במעקב', 'התראה על כל נושא חדש'], [3, 'עוקב בשקט', 'מופיע ב"לא נקראו", בלי התראות'], [2, 'רגיל', 'בלי מעקב'], [1, 'התעלמות', 'הנושאים לא יופיעו ב"אחרונים" וב"לא נקראו"']];
  const catState = d => d.isWatched ? 4 : d.isTracked ? 3 : d.isIgnored ? 1 : 2;
  const catTools = d => S.me ? `<button type="button" class="btn btn-sec" data-act="catwatch" data-cid="${d.cid}" data-state="${catState(d)}" aria-haspopup="true">${ico('bell')}<span>${CAT_STATES.find(s => s[0] === catState(d))[1]}</span>${ico('down', 'sm')}</button><button type="button" class="btn btn-sec" data-act="catread" data-cid="${d.cid}">${ico('tick2')}<span>סימון כנקרא</span></button>` : '';
  Object.assign(PAGE_ACTS, {
    catwatch: (el, e) => { e.stopPropagation(); if ($('#pop')) { closePop(); return; } popover(el, CAT_STATES.map(s => `<button type="button" class="pop-i" data-act="catstate" data-cid="${el.dataset.cid}" data-state="${s[0]}">${s[0] === +el.dataset.state ? ico('tick') : ''}${s[1]}<small>${s[2]}</small></button>`).join('')); },
    catstate: el => { closePop(); write('PUT', `/categories/${el.dataset.cid}/watch`, { state: +el.dataset.state }).then(() => { toast('עודכן', 'ok'); refreshUnreadTopics(); route(true); }).catch(x => toast(x.message, 'err')); },
    catread: el => sio.emit('topics.markCategoryTopicsRead', +el.dataset.cid).then(() => { cache.clear(); refreshUnreadTopics(); toast('הקטגוריה סומנה כנקראה', 'ok'); route(true); }).catch(async x => toast(await errMsg(x), 'err')),
    parentpeek: el => { const p = $('.peek', el.parentElement); p.hidden = !p.hidden; el.setAttribute('aria-expanded', !p.hidden); if (!p.hidden) decoratePosts([el.parentElement]); },
    replies: showReplies,
    lbclose: closeLightbox,
    copycode: el => { const t = $('pre', el.parentElement).textContent; (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => { el.textContent = 'הועתק'; setTimeout(() => { el.textContent = 'העתקה'; }, 1500); }).catch(() => toast('ההעתקה נכשלה', 'err')); },
    thumbdel: el => { const f = el.closest('form'); f._thumbs = []; $('.thumbprev', f).innerHTML = ''; }
  });

  /* ---- תמונת נושא (בפתיחת נושא חדש) ---- */
  async function uploadThumb(input) {
    const file = input.files[0], f = input.form; input.value = '';
    if (!file || !f) return;
    const box = $('.thumbprev', f); box.innerHTML = '<span class="muted">מעלה…</span>';
    try {
      const fd = new FormData(); fd.append('files[]', file, file.name);
      const r = await withCsrf(() => fetch(BASE + '/api/topic/thumb/upload', { method: 'POST', credentials: 'same-origin', headers: { 'x-csrf-token': S.csrf, Accept: 'application/json' }, body: fd }));
      const j = await r.json().catch(() => null);
      let list = j && j.response !== undefined ? j.response : j; if (list && list.images) list = list.images;
      const url = r.ok && Array.isArray(list) && list[0] && list[0].url;
      if (!url) throw new Error((j && j.status && j.status.message) || 'ההעלאה נכשלה');
      f._thumbs = [url];
      box.innerHTML = `<img src="${esc(url)}" alt=""><button type="button" class="btn btn-sec" data-act="thumbdel">${ico('x')}הסרה</button>`;
    } catch (x) { box.innerHTML = ''; toast(x.message || 'ההעלאה נכשלה', 'err'); }
  }
  document.addEventListener('change', e => { if (e.target.classList && e.target.classList.contains('thumbfile')) uploadThumb(e.target); });
  // השרת מצפה לנתיב יחסי לתיקיית ההעלאות (/files/...)
  const thumbsOf = f => f._thumbs && f._thumbs.length ? { thumbs: f._thumbs.map(u => u.replace(/^.*?\/assets\/uploads(?=\/files\/)/, '')) } : {};

  /* ---- חיפוש בתוך נושא ---- */
  // בפורום החיפוש בתוך נושא כבוי בשרת, ולכן מחפשים כאן: עמודי הנושא נטענים רק כשמחפשים, והתוצאות מופיעות תוך כדי טעינה
  let tsSeq = 0;
  function topicSearch() {
    const tp = S._tp; if (!tp) return;
    modal('<h2 class="vilna">חיפוש בנושא</h2><form class="form" id="tsForm"><div class="sfind-q"><input type="search" name="q" required minlength="2" placeholder="מה לחפש?" aria-label="מה לחפש"><button class="btn btn-primary" type="submit">חיפוש</button></div><p class="muted" id="tsStat"></p><div class="replies" id="tsRes"></div></form>', 'dlg-lg');
    const f = $('#tsForm'); f._tp = tp; setTimeout(() => f.q.focus(), 50);
  }
  async function runTopicSearch(f) {
    const seq = ++tsSeq, tp = f._tp, term = f.q.value.trim().toLowerCase(), res = $('#tsRes', f), stat = $('#tsStat', f);
    if (term.length < 2) return;
    res.innerHTML = ''; let found = 0, pages = tp.count;
    try {
      for (let pg = 1; pg <= pages; pg++) {
        stat.textContent = `מחפש… עמוד ${pg} מתוך ${pages}`;
        const d = await api(topicPath(tp, pg));
        if (seq !== tsSeq || !f.isConnected) return; // חיפוש חדש או שהחלון נסגר
        pages = (d.pagination && d.pagination.pageCount) || pages;
        const hits = (d.posts || []).filter(p => strip(p.content).toLowerCase().includes(term));
        found += hits.length;
        res.insertAdjacentHTML('beforeend', fixHtml(hits.map(p => { const x = strip(p.content), i = x.toLowerCase().indexOf(term), a = Math.max(0, i - 60); return `<a class="reply" href="${postUrl(p.pid)}" data-act="tsgo"><b>${uname(p.user)}</b> <span class="muted">${ago(p.timestamp)}</span><br>${a ? '…' : ''}${esc(x.slice(a, i))}<mark>${esc(x.slice(i, i + term.length))}</mark>${esc(x.slice(i + term.length, i + term.length + 90))}${x.length > i + term.length + 90 ? '…' : ''}</a>`; }).join('')));
      }
      stat.textContent = found === 1 ? 'הודעה אחת מתאימה' : found ? `${fmt(found)} הודעות מתאימות` : 'לא נמצאו תוצאות';
    } catch (e) { if (seq === tsSeq) stat.textContent = 'הטעינה נכשלה, נסה שוב.'; }
  }
  Object.assign(PAGE_ACTS, {
    tsearch: topicSearch,
    tsgo: (el, e) => { e.preventDefault(); const l = internalLink(el.getAttribute('href')); closeModal(); if (l) goInternal(l); }
  });
  document.addEventListener('submit', e => { if (e.target.id === 'tsForm') { e.preventDefault(); runTopicSearch(e.target); } });

  /* ---------------- חיפוש מתקדם ---------------- */
  const S_IN = [['titlesposts', 'כותרות והודעות'], ['titles', 'כותרות בלבד'], ['posts', 'הודעות בלבד']];
  const S_TIME = [['', 'בכל זמן'], ['86400', 'יום אחרון'], ['604800', 'שבוע אחרון'], ['2592000', 'חודש אחרון'], ['7776000', '3 חודשים'], ['31536000', 'שנה אחרונה']];
  const S_SORT = [['', 'רלוונטיות'], ['timestamp', 'תאריך: חדש קודם'], ['timestamp-asc', 'תאריך: ישן קודם'], ['votes', 'הצבעות'], ['topic.lastposttime', 'תגובה אחרונה בנושא'], ['topic.postcount', 'מספר תגובות'], ['topic.viewcount', 'צפיות']];
  function searchParams(q) {
    const get = k => (q.get(k) || '').trim();
    return { q: get('q'), in: get('in'), cid: get('cid').replace(/\D/g, ''), by: get('by'), time: get('time').replace(/\D/g, ''), sort: get('sort') };
  }
  function searchApiPath(o, page) {
    const p = ['term=' + enc(o.q), 'in=' + enc(o.in || 'titlesposts'), 'showAs=posts'];
    if (o.cid) p.push('categories[]=' + o.cid, 'searchChildren=true');
    if (o.by) o.by.split(',').map(x => x.trim()).filter(Boolean).forEach(u => p.push('by[]=' + enc(u)));
    if (o.time) p.push('timeFilter=newer', 'timeRange=' + o.time);
    if (o.sort) { const [by, dir] = o.sort.split('-'); p.push('sortBy=' + enc(by), 'sortDirection=' + (dir || 'desc')); }
    if (page > 1) p.push('page=' + page);
    return '/search?' + p.join('&');
  }
  function searchForm(o) {
    const cats = [['', 'כל הקטגוריות']];
    (function walk(list, pre) { list.forEach(c => { if (!c.disabled) { cats.push([c.cid, pre + dec(c.name)]); walk(c.children || [], pre + '— '); } }); })(S.cats, '');
    const open = !!(o.in || o.cid || o.by || o.time || o.sort);
    return `<form class="card scard form sfind" id="searchForm"><div class="sfind-q"><input type="search" name="q" value="${esc(o.q)}" placeholder="מה לחפש?" aria-label="מה לחפש"><button class="btn btn-primary" type="submit">${ico('search')}חיפוש</button></div>
      <details${open ? ' open' : ''}><summary>אפשרויות חיפוש</summary><div class="sfind-g">
        ${sFld('איפה', `<select name="in">${sOpts(S_IN, o.in || 'titlesposts')}</select>`)}
        ${sFld('קטגוריה', `<select name="cid">${sOpts(cats, o.cid)}</select>`)}
        ${sFld('מאת (שם משתמש)', `<input name="by" value="${esc(o.by)}" autocomplete="off">`)}
        ${sFld('מתי', `<select name="time">${sOpts(S_TIME, o.time)}</select>`)}
        ${sFld('מיון', `<select name="sort">${sOpts(S_SORT, o.sort)}</select>`)}
      </div></details></form>`;
  }
  document.addEventListener('submit', e => {
    const f = e.target; if (f.id !== 'searchForm') return;
    e.preventDefault();
    const o = Object.fromEntries(new FormData(f)); if (o.in === 'titlesposts') delete o.in;
    const h = hashQ('#/search', o);
    if (location.hash === h) route(); else location.hash = h;
  });

  /* ---------------- אירועים גלובליים ---------------- */
  document.addEventListener('input', e => { if (e.target.matches && e.target.matches('.usearch input')) liveUsers(e.target); });
  document.addEventListener('input', e => { if (e.target.classList && e.target.classList.contains('accpick')) setAccent(e.target.value); });
  document.addEventListener('input', e => { if (e.target.classList && e.target.classList.contains('esearch')) filterEmoji(e.target); });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('esearch')) e.preventDefault(); }); // Enter בחיפוש לא שולח את הטופס
  document.addEventListener('click', e => {
    if (S.blocked) return;
    const cat = e.target.closest('[data-ecat]');
    if (cat) { const box = cat.closest('.emoji-pan'), body = $('.ebody', box), s = $(`[data-sec="${cat.dataset.ecat}"]`, box); if (s) body.scrollTop += s.getBoundingClientRect().top - body.getBoundingClientRect().top; return; }
    const more = e.target.closest('[data-reactmore]');
    if (more && S._reactAnchor) { popover(S._reactAnchor, '<div class="emoji-pan inpop"></div>'); fillEmoji($('#pop .emoji-pan'), more.dataset.reactmore); return; }
    const emo = e.target.closest('[data-emo]');
    if (emo) { const ta = edTa(emo) || $('#chatText'); if (ta) insertText(ta, emo.dataset.emo); return; }
    if (!e.target.closest('.emoji-pan') && !e.target.closest('[data-act=emoji]')) closeEmoji();
    if (!e.target.closest('.edwrap')) $$('.eddrop').forEach(x => { x.hidden = true; });
    const spb = e.target.closest('button.extended-markdown-spoiler');
    if (spb) { const tg = $(spb.dataset.bsTarget || ''); if (tg) { const on = tg.classList.toggle('show'); spb.setAttribute('aria-expanded', on); const ii = $('i', spb); if (ii) ii.className = on ? 'fa fa-eye-slash' : 'fa fa-eye'; } return; }
    const tip = e.target.closest('i.extended-markdown-tooltip, .tip');
    if (tip && tip.title) { toast(tip.title); return; }
    const spl = e.target.closest('.spl'); if (spl) { spl.classList.toggle('on'); return; }
    const fm = e.target.closest('[data-fmt]');
    if (fm) { const ta = edTa(fm); if (ta) applyFmt(ta, fm.dataset.fmt); $$('.eddrop').forEach(x => { x.hidden = true; }); return; }
    const el = e.target.closest('[data-act]');
    if (el) {
      const act = el.dataset.act;
      if (act === 'login') { e.preventDefault(); loginDialog(); }
      else if (act === 'close') dismissModal();
      else if (act === 'collapse') toggleSide();
      else if (act === 'back') history.back();
      else if (act === 'sexpand') { if (document.documentElement.dataset.side === 'mini' && innerWidth > 820) { e.preventDefault(); toggleSide(); setTimeout(() => { const q = $('#q'); if (q) q.focus(); }, 30); } }
      else if (act === 'menu') { const s = $('#side'); if (s) s.classList.toggle('open'); }
      else if (act === 'reload') route();
      else if (act === 'notifs') { e.stopPropagation(); $('#pop') ? closePop() : showNotifs(el); }
      else if (act === 'umenu') {
        e.stopPropagation();
        if ($('#pop')) { closePop(); return; }
        popover(el, `<a class="pop-i" href="#/user/${enc(S.me.userslug)}">${ico('user')}הפרופיל שלי</a><a class="pop-i" href="#/settings">${ico('star')}הגדרות חשבון</a>${S.me.isAdmin || S.me.isGlobalMod || S.me.isMod ? `<a class="pop-i" href="#/flags">${ico('star')}דיווחים</a><a class="pop-i" href="#/queue">${ico('star')}תור אישורים</a>` : ''}<a class="pop-i" href="#/drafts">${ico('pencil')}טיוטות</a><button class="pop-i" data-act="mystatus">${ico('user')}הסטטוס שלי</button><button class="pop-i" data-act="kbhelp">${ico('help')}קיצורי מקלדת</button>${NOTIFIER ? `<button class="pop-i" data-act="hostset">${ico('star')}${HOST ? 'הגדרות התוכנה' : 'הגדרות התראות'}</button>` : ''}<button class="pop-i" data-act="logout">${ico('out')}התנתקות</button>`);
      }
      else if (act === 'tend') topicToEnd();
      else if (act === 'picpick') { const fi = $('#picFile'); if (fi) fi.click(); }
      else if (act === 'picdefault') defaultPicture();
      else if (PAGE_ACTS[act]) PAGE_ACTS[act](el, e);
      else if (act === 'upcancel') { const c = el.closest('.upi'); if (c && c._x) c._x.abort(); }
      else if (act === 'logout') { closePop(); logout(); }
      else if (act === 'notifpull') pullNotifFromForum(true).then(ok => toast(ok ? 'ההגדרות נטענו מהפורום' : 'הטעינה נכשלה', ok ? 'ok' : 'err'));
      else if (act === 'accent') setAccent(el.dataset.c);
      else if (act === 'mute') { saveMute({ until: el.dataset.h === '0' ? 0 : muteUntil(el.dataset.h) }); paintMute(); }
      else if (act === 'updcheck') { const m = $('#verMsg'); if (m) m.textContent = 'בודק…'; hostMsg('upd:check'); }
      else if (act === 'dlcmd') { hostMsg('dl:' + el.dataset.c + ':' + el.dataset.id); if (el.dataset.c === 'cancel') closeModal(); }
      else if (act === 'hostset') { e.preventDefault(); closePop(); hostSettings(); }
      else if (act === 'hosttest') { hostMsg('notifytest'); toast('נשלחה התראת בדיקה. לא רואה אותה? פתח את מרכז ההתראות של Windows (Win+N) ובדוק שמצב "נא לא להפריע" כבוי.'); }
      else if (act === 'chat') startChat(el.dataset.uid, el);
      else if (act === 'emoji') { const fm0 = el.closest('form'), p = (fm0 && $('.emoji-pan', fm0)) || $('.emoji-pan'); const was = p && p.hidden; closeEmoji(); if (p && was) { p.hidden = false; fillEmoji(p); } }
      else if (act === 'attach') { const f = el.closest('form'); const fi = $('.edfile:not([data-kind])', f) || $('#chatFile', f); if (fi) fi.click(); }
      else if (act === 'upimg') { const fi = $('.edfile[data-kind=img]', el.closest('form')); if (fi) fi.click(); }
      else if (act === 'drop') { const dd = $('.eddrop', el.parentElement); const was = dd.hidden; $$('.eddrop').forEach(x => { x.hidden = true; }); dd.hidden = !was; if (!dd.hidden) { const r = el.getBoundingClientRect(); dd.style.top = (r.bottom + 4) + 'px'; dd.style.left = Math.max(8, Math.min(r.left, innerWidth - 190)) + 'px'; } }
      else if (act === 'color') { const f = el.closest('form'), c = $('.edcolor', f), ta = edTa(el); f._sel = [ta.selectionStart, ta.selectionEnd]; c.click(); }
      else if (act === 'poll') pollDialog(el.closest('form'));
      else if (act === 'poll-add') { const pf = $('#pollForm'); $('#poOpts').insertAdjacentHTML('beforeend', pf._row('')); }
      else if (act === 'poll-del') { const r = el.closest('.porow'); if ($$('.porow').length > 1) r.remove(); else $('input', r).value = ''; }
      else if (act === 'poll-remove') { if (S._pollForm) { S._pollForm._polls = []; updatePollBtn(S._pollForm); } closeModal(); }
      else if (act === 'preview') { const f = el.closest('form'), sp = $('.edsplit', f), ta = $('textarea', f); const off = sp.classList.toggle('nosplit'); el.classList.toggle('on', !off); const lb = $('span', el); if (lb) lb.textContent = off ? 'הצגת תצוגה מקדימה' : 'הסתרת תצוגה מקדימה'; if (!off) refreshPreview(f); ta.focus(); }
      else if (act === 'zen') { const f = el.closest('form'); f.classList.toggle('zen'); el.classList.toggle('on', f.classList.contains('zen')); }
      else if (act === 'edhelp') edHelp();
      else if (act === 'opencomp') openComposer();
      else if (act === 'postmenu') { e.stopPropagation(); if ($('#pop')) closePop(); else postMenu(el); }
      else if (act === 'updyes') { S._upd = 'go'; hostMsg('upd:yes'); const b = $('#updBtns'); if (b) b.hidden = true; const m = $('#updMsg'); if (m) m.textContent = 'מוריד את העדכון…'; const br = $('#updBar'); if (br) br.hidden = false; }
      else if (act === 'updno') closeModal();
      else if (act === 'postedit') editPost(el.dataset.pid, el.dataset.idx);
      else if (act === 'postdel') { closePop(); deletePost(el.dataset.pid, el.dataset.idx, false); }
      else if (act === 'postrestore') { closePop(); deletePost(el.dataset.pid, el.dataset.idx, true); }
      else if (act === 'postflag') { closePop(); flagPost(el.dataset.pid); }
      else if (act === 'closemodal') dismissModal();
      else if (act === 'closecomp') { const f = $('#replyForm'); f.hidden = true; f.classList.remove('zen'); const b = $('[data-act=opencomp]'); if (b) b.hidden = false; }
      else if (act === 'cancelcomp') { const f = $('#replyForm'), ta = $('#replyText'); if (ta.value.trim() && !confirm('למחוק את הטיוטה?')) return; ta.value = ''; saveDraft(f); delete f.dataset.toPid; delete f.dataset.toUser; $('#replyTo').textContent = ''; f._polls = []; updatePollBtn(f); refreshPreview(f); f.hidden = true; f.classList.remove('zen'); const b = $('[data-act=opencomp]'); if (b) b.hidden = false; }
      else if (act === 'vote') doVote(el);
      else if (act === 'voters') { e.stopPropagation(); showVoters(el); }
      else if (act === 'msgedit') msgEdit(el.dataset.mid);
      else if (act === 'msgsave') msgSave(el.dataset.mid);
      else if (act === 'msgcancel') msgCancel(el.dataset.mid);
      else if (act === 'msgdel') msgDelete(el.dataset.mid);
      else if (act === 'react') { e.stopPropagation(); toggleReact(el); }
      else if (act === 'reactadd') { e.stopPropagation(); if ($('#pop')) closePop(); else reactPicker(el); }
      else if (act === 'bookmark') doBookmark(el);
      else if (act === 'follow') doFollow(el);
      else if (act === 'copylink') { closePop(); const u = `${location.origin}${BASE}/post/${el.dataset.pid}`; (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(() => toast('הקישור הועתק')).catch(() => toast(u)); }
      else if (act === 'quote') {
        const ta = $('#replyText'); if (!ta) { if (!needLogin('התחבר כדי להגיב.')) toast('אי אפשר להגיב בנושא הזה', 'err'); return; }
        const f = $('#replyForm'); f.dataset.toPid = el.dataset.pid; f.dataset.toUser = el.dataset.user; $('#replyTo').textContent = '· בתגובה ל-' + el.dataset.user;
        openComposer((ta.value ? ta.value + '\n' : '') + `@${el.dataset.slug || el.dataset.user} `); // תיוג אמיתי: לפי ה-slug של המשתמש
      }
      return;
    }
    // קישורים פנימיים של הפורום נפתחים בתוך התוכנה
    const a = e.target.closest('a[href]');
    if (a && !a.hasAttribute('data-ext') && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0 && !a.hasAttribute('download')) {
      const l = internalLink(a.getAttribute('href'));
      if (l) { e.preventDefault(); goInternal(l); }
    }
    const nl = e.target.closest('[data-nid]');
    if (nl) { markNotifsRead(x => String(x.nid) === nl.dataset.nid); closePop(); return; }
    if (!e.target.closest('#pop')) closePop();
  });
  document.addEventListener('input', e => { const t = e.target; if (t.id === 'chatText') { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 140) + 'px'; } });
  document.addEventListener('input', e => { if (e.target.id === 'csearch') filterRooms(e.target.value); if (e.target.matches && e.target.matches('textarea.edta')) refreshPreview(e.target.form); if (e.target.id === 'quickText') { e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 200) + 'px'; } });
  document.addEventListener('change', e => { if (e.target.classList && e.target.classList.contains('edcolor')) { const f = e.target.closest('form'), ta = $('textarea', f); if (f._sel) ta.setSelectionRange(f._sel[0], f._sel[1]); ED_FMT.color = ['%(' + e.target.value + ')[', ']', 'טקסט צבעוני']; applyFmt(ta, 'color'); } });
  document.addEventListener('change', e => { const t = e.target; if (t.name === 'cid' && t.form && t.form.id === 'newForm') { const v = $('.verchk', t.form); if (v) v.hidden = !VERSION_CIDS.includes(String(t.value)); } if (t.id === 'picFile') { uploadPicture(t.files[0]); t.value = ''; return; } if (t.id === 'chatFile' || (t.classList && t.classList.contains('edfile'))) { uploadFiles(t.files, edTa(t)); t.value = ''; } });
  document.addEventListener('paste', e => { if ((e.target.id === 'chatText' || (e.target.matches && e.target.matches('textarea.edta'))) && e.clipboardData && e.clipboardData.files && e.clipboardData.files.length) { e.preventDefault(); uploadFiles(e.clipboardData.files, e.target); } });
  const hasFiles = e => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  document.addEventListener('dragover', e => { if (hasFiles(e) && !(e.target.matches && e.target.matches('input[type=file]'))) e.preventDefault(); });
  document.addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); const h = e.target.closest && e.target.closest('.cpane, .composer, #editForm, #quickForm'); if (h && e.dataTransfer.files.length) { const ta = $('textarea:not([hidden])', h) || $('textarea', h); if (ta) { e.preventDefault(); uploadFiles(e.dataTransfer.files, ta); } } });
  document.addEventListener('submit', e => {
    if (e.target.id === 'chatForm') { e.preventDefault(); sendChat(e.target); }
    else if (e.target.id === 'editForm') { e.preventDefault(); submitEdit(e.target); }
    else if (e.target.id === 'flagForm') { e.preventDefault(); submitFlag(e.target); }
    else if (e.target.dataset && e.target.dataset.sform) { e.preventDefault(); saveSettingsForm(e.target); }
    else if (e.target.classList && e.target.classList.contains('usearch')) { e.preventDefault(); location.hash = usersHash(e.target.q.value.trim(), e.target.dataset.sort || '', 1); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && e.target.id === 'chatText') { e.preventDefault(); const sb = $('button[type=submit]', e.target.form); if (!sb || !sb.disabled) sendChat(e.target.form); } });
  window.addEventListener('scroll', e => { if ($('#pop') && e.target === document) closePop(); }, { passive: true, capture: true }); // גלילת הדף סוגרת חלונית צפה (היא קבועה ביחס לחלון)
  // ציטוט קטע מסומן: מופיע כפתור צף ליד הטקסט המסומן בפוסטים ובצ'אטים
  let qBtn = null, qTimer = 0, qSel = null;
  function hideQuote() { if (qBtn) qBtn.hidden = true; qSel = null; }
  function checkQuoteSel() {
    const sel = window.getSelection(), txt = sel ? sel.toString().trim() : '';
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !txt) { hideQuote(); return; }
    const range = sel.getRangeAt(0), anc = range.commonAncestorContainer, host = (anc.nodeType === 1 ? anc : anc.parentElement);
    const prose = host && host.closest ? host.closest('.post .prose, .msg .prose') : null;
    if (!prose) { hideQuote(); return; }
    const post = prose.closest('.post'), msg = prose.closest('.msg');
    qSel = { txt, post, msg };
    if (!qBtn) {
      qBtn = document.createElement('button'); qBtn.type = 'button'; qBtn.className = 'qbtn'; qBtn.innerHTML = ico('quote') + '<span>ציטוט</span>';
      qBtn.addEventListener('mousedown', ev => ev.preventDefault()); // לא לאבד את הסימון
      qBtn.addEventListener('click', doQuoteSel);
      document.body.appendChild(qBtn);
    }
    qBtn.hidden = false;
    const r = range.getBoundingClientRect(), w = qBtn.offsetWidth || 80, h = qBtn.offsetHeight || 34;
    let top = r.top - h - 8; if (top < 8) top = r.bottom + 8;
    let left = r.left + r.width / 2 - w / 2; left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    qBtn.style.top = top + 'px'; qBtn.style.left = left + 'px';
  }
  function doQuoteSel() {
    if (!qSel) return;
    const { txt, post, msg } = qSel, quoted = txt.split(/\r?\n/).map(l => '> ' + l).join('\n') + '\n\n';
    hideQuote();
    if (post) {
      const ta = $('#replyText'); if (!ta) { if (!needLogin('התחבר כדי להגיב.')) toast('אי אפשר להגיב בנושא הזה', 'err'); return; }
      const qb = $('[data-act=quote]', post), pid = post.dataset.pid, user = qb ? qb.dataset.user : '', slug = qb ? (qb.dataset.slug || user) : '';
      const f = $('#replyForm'); f.dataset.toPid = pid; f.dataset.toUser = user; $('#replyTo').textContent = '· בתגובה ל-' + user;
      openComposer((ta.value ? ta.value + '\n\n' : '') + (slug ? '@' + slug + ' [כתב](' + BASE + '/post/' + pid + '):\n' : '') + quoted);
      const t = $('#replyText'); setTimeout(() => { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }, 300);
    } else if (msg) {
      const t = $('#chatText'); if (!t) { toast('אי אפשר להגיב בשיחה הזו', 'err'); return; }
      t.value = (t.value ? t.value + '\n' : '') + quoted; t.dispatchEvent(new Event('input', { bubbles: true })); t.focus(); t.setSelectionRange(t.value.length, t.value.length);
    }
    const s = window.getSelection(); if (s) s.removeAllRanges();
  }
  document.addEventListener('selectionchange', () => { clearTimeout(qTimer); qTimer = setTimeout(checkQuoteSel, 180); });
  window.addEventListener('scroll', () => { if (qBtn && !qBtn.hidden) hideQuote(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { dismissModal(); closePop(); closeEmoji(); $$('.composer.zen').forEach(f => f.classList.remove('zen')); } });
  document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.code === 'KeyB' || e.code === 'KeyI') && e.target.matches && e.target.matches('textarea.edta')) { e.preventDefault(); applyFmt(e.target, e.code === 'KeyB' ? 'bold' : 'italic'); } });

  /* ================= תוספות: צ'אט קבוצתי, ניהול, טיוטות, קיצורים, קריאה במצב לא מקוון ================= */
  const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ללא אחסון */ } };
  const flatCats = () => { const out = []; (function walk(list, pre) { list.forEach(c => { if (!c.disabled && !c.isSection) out.push([c.cid, pre + dec(c.name)]); walk(c.children || [], pre + '— '); }); })(S.cats, ''); return out; };
  const fail = async x => toast(await errMsg(x) || 'הפעולה נכשלה', 'err');
  // מספר מתוך קישור של הפורום או מספר פשוט
  const idFrom = (v, kind) => { v = String(v || '').trim(); const m = v.match(new RegExp(kind + '/(\\d+)')); return m ? +m[1] : /^\d+$/.test(v) ? +v : 0; };

  /* ---- בחירת משתמשים (צ'אט קבוצתי, הוספת משתתפים, רשימות חסימה, העברת בעלות) ---- */
  const userPick = (single, name) => `<div class="upick" data-single="${single ? 1 : ''}"><div class="chips-row upsel"></div><input type="search" class="upq" placeholder="חפש שם משתמש" aria-label="${name || 'חפש משתמש'}" autocomplete="off" dir="auto"><div class="upres"></div></div>`;
  const userChip = u => `<span class="chip chip-tag upchip" data-uid="${esc(u.uid)}">${T(u.displayname || u.username)}<button type="button" data-act="uprm" aria-label="הסרה">${ico('x', 'sm')}</button></span>`;
  const pickedUids = root => $$('.upsel .upchip', root).map(c => +c.dataset.uid);
  let upTimer = 0, upSeq = 0;
  function userPickSearch(input) {
    clearTimeout(upTimer);
    const box = input.closest('.upick'), res = $('.upres', box), q = input.value.trim(), seq = ++upSeq;
    if (!q) { res.innerHTML = ''; return; }
    upTimer = setTimeout(async () => {
      try {
        const d = await api(usersApi(q, '', 1));
        if (seq !== upSeq) return;
        const have = new Set(pickedUids(box));
        res.innerHTML = (d.users || []).filter(u => !have.has(u.uid) && (!S.me || u.uid !== S.me.uid)).slice(0, 8)
          .map(u => `<button type="button" class="pop-i" data-act="upadd" data-uid="${u.uid}" data-name="${esc(dec(u.displayname || u.username))}">${avatar(u, 24)}<span>${T(u.displayname || u.username)}</span></button>`).join('') || '<p class="muted">לא נמצאו משתמשים.</p>';
      } catch (e) { res.innerHTML = '<p class="muted">החיפוש נכשל.</p>'; }
    }, 200);
  }
  document.addEventListener('input', e => { if (e.target.classList && e.target.classList.contains('upq')) userPickSearch(e.target); });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('upq')) e.preventDefault(); });
  Object.assign(PAGE_ACTS, {
    upadd: el => {
      const box = el.closest('.upick'), sel = $('.upsel', box);
      if (box.dataset.single) sel.innerHTML = '';
      sel.insertAdjacentHTML('beforeend', userChip({ uid: el.dataset.uid, username: el.dataset.name }));
      $('.upres', box).innerHTML = ''; const q = $('.upq', box); q.value = ''; q.focus();
    },
    uprm: el => el.closest('.upchip').remove()
  });

  /* ---- צ'אט: שיחה קבוצתית, ניהול משתתפים, שם, ציבוריים ---- */
  const chatTools = id => `<span class="chat-tools">
    <button type="button" class="iconbtn" data-act="csearchmsg" title="חיפוש בשיחה" aria-label="חיפוש בשיחה">${ico('search')}</button>
    <button type="button" class="iconbtn" data-act="cunread" data-room="${esc(id)}" title="סימון השיחה כלא נקראה" aria-label="סימון כלא נקראה">${ico('unread')}</button>
    <button type="button" class="iconbtn" data-act="croom" data-room="${esc(id)}" title="משתתפים והגדרות שיחה" aria-label="משתתפים והגדרות שיחה">${ico('users')}</button></span>`;
  async function roomDialog(id) {
    try {
      const [room, list] = await Promise.all([roomApi(id), api('/v3/chats/' + id + '/users', { fresh: true }).then(unwrap)]);
      const owner = !!room.isOwner, rows = (list.users || []).map(u => `<div class="srow">${avatar(u, 28)}<a href="${userHref({ userslug: u.userslug || String(u.username || '').toLowerCase().replace(/ /g, '-') })}" data-act="close">${T(u.displayname || u.username)}</a>${u.online && u.status !== 'offline' ? '<i class="ondot" title="מחובר"></i>' : ''}${u.isOwner ? '<small class="muted">מנהל השיחה</small>' : ''}${u.canKick ? `<button type="button" class="btn btn-sec" data-act="ckick" data-room="${esc(id)}" data-uid="${u.uid}">הסרה</button>` : ''}</div>`).join('');
      modal(`<h2 class="vilna">${roomTitle(room)}</h2>
        ${owner ? `<form class="form" data-pform="crename" data-room="${esc(id)}">${sFld('שם השיחה', `<input name="name" value="${esc(dec(room.roomName || ''))}" maxlength="75" dir="auto" required>`)}${formEnd('שינוי שם')}</form>` : ''}
        <h3 class="vilna">משתתפים</h3><div class="sform">${rows}</div>
        ${room.public ? '' : `<form class="form" data-pform="cinvite" data-room="${esc(id)}"><h3 class="vilna">הוספת משתתפים</h3>${userPick(false, 'הוספת משתתף')}${formEnd('הוספה')}</form>
        <button type="button" class="btn btn-sec" data-act="cleave" data-room="${esc(id)}">עזיבת השיחה</button>`}`, 'dlg-sm');
    } catch (x) { fail(x); }
  }
  async function publicRooms() {
    modal('<h2 class="vilna">חדרים ציבוריים</h2><div id="pubrooms" class="muted">טוען…</div>', 'dlg-sm');
    try {
      const d = await api('/user/' + enc(S.me.userslug) + '/chats', { fresh: true }), box = $('#pubrooms'); if (!box) return;
      box.className = '';
      box.innerHTML = (d.publicRooms || []).map(r => `<a class="pop-i" href="#/chat/${esc(r.roomId)}" data-act="gochat" data-room="${esc(r.roomId)}">${ico('chat')}<span>${T(r.roomName || 'חדר')}</span><small>${r.unreadCountText && r.unreadCountText !== '0' ? esc(r.unreadCountText) + ' חדשות' : ''}</small></a>`).join('') || '<p class="muted">אין חדרים ציבוריים פתוחים לך.</p>';
    } catch (x) { const box = $('#pubrooms'); if (box) box.textContent = 'לא ניתן לטעון את החדרים.'; }
  }
  Object.assign(PAGE_ACTS, {
    croom: el => roomDialog(el.dataset.room),
    cpublic: () => publicRooms(),
    gochat: el => { closeModal(); location.hash = '#/chat/' + el.dataset.room; },
    cnew: () => modal(`<h2 class="vilna">שיחה חדשה</h2><form class="form" data-pform="cnew">${userPick(false, 'משתתפים')}${sFld('שם לשיחה (לא חובה, לשיחה קבוצתית)', '<input name="roomName" maxlength="75" dir="auto">')}${formEnd('פתיחת שיחה')}</form>`, 'dlg-sm'),
    ckick: el => { if (confirm('להסיר את המשתתף מהשיחה?')) write('DELETE', `/chats/${el.dataset.room}/users/${el.dataset.uid}`).then(() => roomDialog(el.dataset.room)).catch(fail); },
    cleave: el => { if (confirm('לעזוב את השיחה? לא תקבל ממנה הודעות נוספות.')) write('DELETE', `/chats/${el.dataset.room}/users/${S.me.uid}`).then(() => { closeModal(); ROOMS.map = null; location.hash = '#/chats'; refreshChatUnread(); }).catch(fail); },
    cunread: el => {
      const id = el.dataset.room; if (S._chat) S._chat.seenMid = Infinity; // שלא תסומן מיד שוב כנקראה
      write('PUT', `/chats/${id}/state`).then(() => { ROOMS.map = null; toast('השיחה סומנה כלא נקראה', 'ok'); location.hash = '#/chats'; refreshChatUnread(); }).catch(fail);
    },
    creply: el => {
      const m = msgById(el.dataset.mid), f = $('#chatForm'); if (!m || !f) return;
      const u = m.fromUser || m.user || {};
      f.dataset.toMid = el.dataset.mid;
      const bar = $('#replyBar'); bar.hidden = false;
      $('span', bar).textContent = 'בתגובה ל' + dec(u.displayname || u.username || '') + ': ' + strip(m.content || '').slice(0, 90);
      $('#chatText').focus();
    },
    creplyx: () => { const f = $('#chatForm'); if (f) delete f.dataset.toMid; const b = $('#replyBar'); if (b) b.hidden = true; },
    cjump: el => { const t = $('.msg[data-mid="' + el.dataset.mid + '"]'); if (!t) { toast('ההודעה ישנה יותר. גלול למעלה כדי לטעון אותה.'); return; } t.scrollIntoView({ block: 'center' }); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 2000); },
    csearchmsg: () => modal(`<h2 class="vilna">חיפוש בשיחה</h2><form class="form" data-pform="csearch" data-room="${esc(S._chat ? S._chat.id : '')}">${sFld('מה לחפש', '<input type="search" name="q" minlength="3" required dir="auto">')}${formEnd('חיפוש')}</form><div id="msgres"></div>`, 'dlg-sm')
  });
  Object.assign(PAGE_FORMS, {
    cnew: async f => {
      const uids = pickedUids(f); if (!uids.length) throw new Error('בחר לפחות משתתף אחד.');
      const name = f.roomName.value.trim(), r = await write('POST', '/chats', Object.assign({ uids }, name ? { roomName: name } : {}));
      const id = r && (r.roomId || (r.room && r.room.roomId)); if (!id) throw new Error('לא ניתן לפתוח את השיחה.');
      closeModal(); ROOMS.map = null; location.hash = '#/chat/' + id;
    },
    cinvite: async f => {
      const uids = pickedUids(f); if (!uids.length) throw new Error('בחר משתמש להוספה.');
      await write('POST', `/chats/${f.dataset.room}/users`, { uids }); toast('נוסף לשיחה', 'ok'); roomDialog(f.dataset.room);
    },
    crename: async f => { await write('PUT', `/chats/${f.dataset.room}`, { name: f.name.value.trim() }); closeModal(); ROOMS.map = null; toast('שם השיחה עודכן', 'ok'); route(true); },
    csearch: async f => {
      const d = unwrap(await api(`/v3/search/chats/${f.dataset.room}/messages?query=${enc(f.q.value.trim())}`, { fresh: true })), box = $('#msgres'); if (!box) return;
      box.innerHTML = (d.messages || []).map(m => { const u = m.fromUser || m.user || {}; return `<div class="srow msghit"><b>${T(u.displayname || u.username)}</b><small class="muted">${m.timestamp ? gdate(m.timestamp) : ''}</small><div class="prose small" dir="auto">${fixHtml(m.content || '')}</div></div>`; }).join('') || '<p class="muted">לא נמצאו הודעות.</p>';
    }
  });
  const parentHtml = m => { const p = m.parent; if (!p) return ''; const u = p.user || {}; return `<button type="button" class="mquote" data-act="cjump" data-mid="${esc(p.mid)}"><b>${T(u.displayname || u.username)}</b><span dir="auto">${esc(strip(p.content || '').replace(/\[\[modules:chat\.message-deleted\]\]/, 'הודעה נמחקה').slice(0, 120))}</span></button>`; };
  // חיווי "מקליד…": שולחים רק בשינוי, ולכל היותר פעם ב-5 שניות. מופיע אצל האחר עד 7 שניות
  const typing = { room: '', sent: 0, on: false, names: new Map() };
  function sendTyping(on) {
    const f = $('#chatForm'), room = on && f ? f.dataset.room : typing.room;
    if (!room || !S.me || (!on && !typing.on)) return;
    if (on && typing.on && typing.room === room && Date.now() - typing.sent < 5000) return;
    typing.room = room; typing.on = on; typing.sent = Date.now();
    write('PUT', `/chats/${room}/typing`, { typing: on }).catch(() => {});
  }
  function showTyping(data) {
    if (!data || !S._chat || String(data.roomId) !== String(S._chat.id) || (S.me && data.uid === S.me.uid)) return;
    clearTimeout(typing.names.get(data.uid) && typing.names.get(data.uid).t);
    if (data.typing) typing.names.set(data.uid, { n: dec(data.username), room: String(data.roomId), t: setTimeout(() => { typing.names.delete(data.uid); paintTyping(); }, 7000) });
    else typing.names.delete(data.uid);
    paintTyping();
  }
  function paintTyping() {
    const el = $('#typing'); if (!el || !S._chat) return;
    const n = Array.from(typing.names.values()).filter(x => x.room === String(S._chat.id)).map(x => x.n);
    el.textContent = n.length ? n.join(', ') + (n.length > 1 ? ' מקלידים…' : ' מקליד…') : '';
  }
  document.addEventListener('input', e => { if (e.target.id === 'chatText') sendTyping(!!e.target.value.trim()); });
  document.addEventListener('focusout', e => { if (e.target.id === 'chatText') sendTyping(false); });

  /* ---- ניהול (מוצג רק למי שיש הרשאה; השרת בודק שוב) ---- */
  const isStaff = () => !!(S.me && (S.me.isAdmin || S.me.isGlobalMod || S.me.isMod));
  const topicStaff = () => !!(S._topic && S._topic.privileges && S._topic.privileges.isAdminOrMod);
  const postTools = (pid, idx) => {
    if (!topicStaff()) return '';
    const b = (act, label) => `<button type="button" class="pop-i" data-act="${act}" data-pid="${esc(pid)}">${ico('star')}${label}</button>`;
    return (String(idx) === '0' ? '' : b('mpmove', 'העברה לנושא אחר') + b('mfork', 'פיצול לנושא חדש')) + (S.me.isAdmin || S.me.isGlobalMod ? b('mowner', 'החלפת כותב ההודעה') : ''); // בפורום זה מותר רק למנהלים ולמנהלים כלליים
  };
  const needTopic = async v => { const tid = idFrom(v, 'topic'); if (!tid) throw new Error('הדבק קישור לנושא או את מספרו.'); const t = await api('/topic/' + tid, { fresh: true }); if (!t || !t.tid) throw new Error('הנושא לא נמצא.'); return t; };
  Object.assign(PAGE_ACTS, {
    mpmove: el => { closePop(); modal(`<h2 class="vilna">העברת הודעה</h2><form class="form" data-pform="mpmove" data-pid="${esc(el.dataset.pid)}">${sFld('נושא היעד (קישור או מספר)', '<input name="to" required dir="ltr">')}${formEnd('העברה')}</form>`, 'dlg-sm'); },
    mowner: el => { closePop(); modal(`<h2 class="vilna">החלפת כותב ההודעה</h2><form class="form" data-pform="mowner" data-pid="${esc(el.dataset.pid)}">${userPick(true, 'הכותב החדש')}${formEnd('החלפה')}</form>`, 'dlg-sm'); },
    mfork: el => {
      closePop();
      const all = $$('.post[data-pid]'), at = all.findIndex(p => p.dataset.pid === el.dataset.pid);
      const rows = all.slice(Math.max(0, at)).filter(p => p.dataset.idx !== '0').map(p => `<label class="check"><input type="checkbox" name="pid" value="${esc(p.dataset.pid)}"${p.dataset.pid === el.dataset.pid ? ' checked' : ''}> ${esc(((($('.prose', p) || {}).textContent) || '').trim().slice(0, 80) || 'הודעה ' + p.dataset.pid)}</label>`).join('');
      modal(`<h2 class="vilna">פיצול לנושא חדש</h2><form class="form" data-pform="mfork">${sFld('כותרת הנושא החדש', '<input name="title" required minlength="3" maxlength="255" dir="auto">')}${sFld('קטגוריה', `<select name="cid">${sOpts(flatCats(), S._topic.cid)}</select>`)}<fieldset class="nset forklist"><legend>ההודעות שיעברו (מוצגות אלה שנטענו)</legend>${rows}</fieldset>${formEnd('פיצול')}</form>`, 'dlg-sm');
    },
    mmerge: () => { closePop(); if (S._topic) modal(`<h2 class="vilna">איחוד נושאים</h2><form class="form" data-pform="mmerge" data-tid="${esc(S._topic.tid)}">${sFld('הנושא לאיחוד עם הנוכחי (קישור או מספר)', '<input name="other" required dir="ltr">')}${sFld('איזה נושא נשאר?', '<select name="main"><option value="this">הנושא הנוכחי</option><option value="other">הנושא השני</option></select>')}${formEnd('איחוד')}</form>`, 'dlg-sm'); }
  });
  Object.assign(PAGE_FORMS, {
    mpmove: async f => {
      const t = await needTopic(f.to.value);
      if (!confirm('להעביר את ההודעה אל "' + dec(t.title) + '"?')) return;
      await write('PUT', `/posts/${f.dataset.pid}/move`, { tid: t.tid }); closeModal(); toast('ההודעה הועברה', 'ok'); route(true);
    },
    mowner: async f => {
      const uid = pickedUids(f)[0]; if (!uid) throw new Error('בחר משתמש.');
      if (!confirm('להחליף את כותב ההודעה?')) return;
      await write('POST', '/posts/owner', { pids: [f.dataset.pid], uid }); closeModal(); toast('הכותב הוחלף', 'ok'); route(true);
    },
    mfork: async f => {
      const pids = $$('input[name=pid]:checked', f).map(x => x.value); if (!pids.length) throw new Error('בחר לפחות הודעה אחת.');
      const r = await sio.emit('topics.createTopicFromPosts', { title: f.title.value.trim(), pids, fromTid: S._topic.tid, cid: +f.cid.value });
      cache.clear(); closeModal(); toast('נוצר נושא חדש', 'ok'); if (r && r.tid) location.hash = '#/topic/' + r.tid; else route(true);
    },
    mmerge: async f => {
      const t = await needTopic(f.other.value), cur = +f.dataset.tid; if (t.tid === cur) throw new Error('זה אותו נושא.');
      const mainTid = f.main.value === 'this' ? cur : t.tid;
      if (!confirm('לאחד עם "' + dec(t.title) + '"? אי אפשר לבטל איחוד.')) return;
      await sio.emit('topics.merge', { tids: [cur, t.tid], options: { mainTid } });
      cache.clear(); closeModal(); toast('הנושאים אוחדו', 'ok'); if (mainTid === cur) route(true); else location.hash = '#/topic/' + mainTid;
    }
  });
  // תור אישור הודעות (/api/post-queue)
  async function vQueue() {
    if (!S.me) return gate('תור אישורים', 'צריך להתחבר.');
    const d = await api('/post-queue', { fresh: true });
    const rows = (d.posts || []).map(p => { const x = p.data || {}; return `<article class="card scard qitem"><h3>${T(x.title || (p.topic && p.topic.title) || 'הודעה')}</h3><div class="trow-sub">${T(p.user && p.user.username)} · ${p.category ? T(p.category.name) : ''} · ${x.tid ? 'תגובה' : 'נושא חדש'}</div><div class="prose" dir="auto">${fixHtml(x.content || '')}</div>${p.canAccept ? `<div class="row"><button type="button" class="btn btn-primary" data-act="qok" data-id="${esc(p.id)}">אישור</button><button type="button" class="btn btn-sec" data-act="qno" data-id="${esc(p.id)}">דחייה</button></div>` : '<p class="muted">ממתין לאישור.</p>'}</article>`; }).join('');
    return { html: narrow('תור אישורים', d.enabled ? '' : 'תור האישורים כבוי כרגע בפורום.', (rows || emptyState('אין הודעות בתור', '')) + pager(d.pagination, '#/queue')), title: 'תור אישורים' };
  }
  Object.assign(PAGE_ACTS, {
    qok: el => write('POST', `/posts/queue/${enc(el.dataset.id)}`).then(() => { toast('ההודעה אושרה', 'ok'); route(true); }).catch(fail),
    qno: el => { const msg = prompt('סיבת הדחייה (לא חובה):', ''); if (msg === null) return; write('DELETE', `/posts/queue/${enc(el.dataset.id)}${msg ? '?message=' + enc(msg) : ''}`).then(() => { toast('ההודעה נדחתה', 'ok'); route(true); }).catch(fail); }
  });
  // הערות ושיוך בדיווח
  const flagExtra = f => {
    const notes = (f.notes || []).map(n => `<div class="srow"><span dir="auto">${esc(dec(n.content || ''))}</span><small class="muted">${T((n.user || {}).username || '')}${n.datetimeISO ? ' · ' + ago(Date.parse(n.datetimeISO)) : ''}</small></div>`).join('');
    const who = (f.assignees || []).map(u => [u.uid, dec(u.username)]);
    return card(`<div class="sform">${who.length ? sFld('משויך אל', `<select class="fassign" data-flag="${esc(f.flagId)}">${sOpts([['', 'לא משויך']].concat(who), f.assignee || '')}</select>`) : ''}<h3 class="vilna">הערות צוות</h3>${notes || '<p class="muted">אין הערות.</p>'}<form class="form" data-pform="fnote" data-flag="${esc(f.flagId)}">${sFld('הערה חדשה', '<textarea name="note" rows="3" required dir="auto"></textarea>')}${formEnd('הוספת הערה')}</form></div>`);
  };
  PAGE_FORMS.fnote = async f => { await write('POST', `/flags/${f.dataset.flag}/notes`, { note: f.note.value.trim() }); toast('ההערה נוספה', 'ok'); route(true); };
  document.addEventListener('change', e => { const t = e.target; if (t.classList && t.classList.contains('fassign')) write('PUT', `/flags/${t.dataset.flag}`, { assignee: t.value }).then(() => toast('עודכן', 'ok')).catch(fail); });

  /* ---- פרופיל: הקבצים שלי ותמונת נושא ---- */
  PTABS.push(['uploads', 'הקבצים שלי', 1]);
  const uploadList = list => list && list.length ? `<div class="upgrid">${list.map(u => { const url = BASE + u.url; return `<figure class="card upcard"><a href="${esc(url)}" data-ext target="_blank" rel="noopener">${u.isImage ? `<img src="${esc(url)}" alt="" loading="lazy">` : ico('clip')}</a><figcaption dir="auto">${esc(u.filename)}</figcaption><button type="button" class="btn btn-sec" data-act="upcopy" data-url="${esc(u.url)}">העתקת קישור</button></figure>`; }).join('')}</div>` : emptyState('לא העלית קבצים', '');
  PAGE_ACTS.upcopy = el => { const u = location.origin + BASE + el.dataset.url; (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(() => toast('הקישור הועתק')).catch(() => toast(u)); };
  const coverTools = d => S.me && d.uid === S.me.uid ? `<div class="covtools"><button type="button" class="btn btn-sec" data-act="covpick">תמונת נושא</button>${d['cover:url'] ? '<button type="button" class="btn btn-sec" data-act="covdel">הסרה</button>' : ''}<input type="file" id="covFile" accept=".png,.jpg,.jpeg,.bmp" hidden></div>` : '';
  async function uploadCover(file) {
    if (!file) return;
    try {
      // מקטינים בצד הלקוח: ההעלאה עוברת ב-socket, שמוגבל בגודל ההודעה
      const img = await createImageBitmap(file), cv = document.createElement('canvas');
      let w = Math.min(1400, img.width), q = .85, data = '';
      for (let i = 0; i < 6; i++) {
        cv.width = w; cv.height = Math.round(img.height * w / img.width);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        data = cv.toDataURL('image/jpeg', q); if (data.length < 600000) break;
        w = Math.round(w * .8); q -= .07;
      }
      toast('מעלה תמונה…');
      await sio.emit('user.updateCover', { uid: S.me.uid, imageData: data, position: '50% 50%' });
      cache.clear(); toast('תמונת הנושא עודכנה', 'ok'); route(true);
    } catch (x) { fail(x); }
  }
  Object.assign(PAGE_ACTS, {
    covpick: () => { const f = $('#covFile'); if (f) f.click(); },
    covdel: () => { if (confirm('להסיר את תמונת הנושא?')) sio.emit('user.removeCover', { uid: S.me.uid }).then(() => { cache.clear(); route(true); }).catch(fail); }
  });
  document.addEventListener('change', e => { if (e.target.id === 'covFile') { uploadCover(e.target.files[0]); e.target.value = ''; } });

  /* ---- הגדרות: רשימות צ'אט, העדפות נוספות, צלילים, גודל כתב ---- */
  const chatLists = (d, s) => ['chatAllowList', 'chatDenyList'].map(k => {
    const users = d.settings[k + 'Users'] || [], have = new Set(users.map(u => String(u.uid)));
    const all = users.concat((s[k] || []).filter(u => !have.has(String(u))).map(u => ({ uid: u, username: 'משתמש ' + u })));
    return `<fieldset class="nset"><legend>${k === 'chatAllowList' ? 'רק אלה יכולים לשלוח לי הודעות (ריק = כולם)' : 'חסומים מלשלוח לי הודעות'}</legend><div class="upick" data-list="${k}"><div class="chips-row upsel">${all.map(userChip).join('')}</div><input type="search" class="upq" placeholder="חפש שם משתמש להוספה" autocomplete="off" dir="auto"><div class="upres"></div></div></fieldset>`;
  }).join('');
  const morePrefs = s => `<fieldset class="nset"><legend>רשימות</legend>
    ${sFld('מיון נושאים בקטגוריה', `<select name="categoryTopicSort">${sOpts([['recently_replied', 'תגובה אחרונה'], ['recently_created', 'נושאים חדשים'], ['most_posts', 'הכי הרבה תגובות'], ['most_votes', 'הכי הרבה הצבעות'], ['most_views', 'הכי נצפים']], s.categoryTopicSort)}</select>`)}
    ${sFld('מעקב ברירת מחדל אחרי קטגוריות', `<select name="categoryWatchState">${sOpts([['watching', 'מעקב מלא'], ['tracking', 'מעקב (ב"לא נקראו")'], ['notwatching', 'ללא מעקב'], ['ignoring', 'התעלמות']], s.categoryWatchState)}</select>`)}
    ${sFld('כמה ימים אחורה להציג ב"לא נקראו"', `<input type="number" name="unreadCutoff" min="1" max="${Math.max(14, +s.unreadCutoff || 14)}" value="${esc(s.unreadCutoff || 2)}">`)}</fieldset>`;
  const sndCfg = () => ({ chat: lsGet('otz-snd-chat') === '1', bell: lsGet('otz-snd-bell') === '1' });
  const sndSettings = () => `<fieldset class="nset"><legend>צלילים (במחשב הזה)</legend>
    <label class="check"><input type="checkbox" data-snd="chat"${sndCfg().chat ? ' checked' : ''}> צליל בהודעה פרטית נכנסת</label>
    <label class="check"><input type="checkbox" data-snd="bell"${sndCfg().bell ? ' checked' : ''}> צליל בהתראה חדשה</label></fieldset>`;
  let actx = null, sndAt = 0;
  function beep(kind) {
    if (!sndCfg()[kind] || S.blocked || muted() || Date.now() - sndAt < 1500) return;
    sndAt = Date.now();
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      (kind === 'chat' ? [660, 880] : [520]).forEach((hz, i) => {
        const o = actx.createOscillator(), g = actx.createGain(), at = actx.currentTime + i * .13;
        o.frequency.value = hz; g.gain.setValueAtTime(.12, at); g.gain.exponentialRampToValueAtTime(.001, at + .12);
        o.connect(g); g.connect(actx.destination); o.start(at); o.stop(at + .13);
      });
    } catch (e) { /* אין שמע */ }
  }
  const sndSeen = { chat: null, bell: null };
  const sndCount = (kind, n) => { if (sndSeen[kind] != null && n > sndSeen[kind]) beep(kind); sndSeen[kind] = n; };
  document.addEventListener('change', e => { const k = e.target.dataset && e.target.dataset.snd; if (k) { lsSet('otz-snd-' + k, e.target.checked ? '1' : '0'); if (e.target.checked) { sndAt = 0; beep(k); } } });
  const FSIZES = [['', 'רגיל'], ['0.9', 'קטן'], ['1.15', 'גדול'], ['1.3', 'גדול מאוד']];
  function applyFontSize() { const v = lsGet('otz-fs') || ''; if (v) document.documentElement.dataset.fs = v; else delete document.documentElement.dataset.fs; }
  const fontPanel = () => `<h3 class="vilna">גודל כתב</h3><p class="muted">משפיע על תוכן ההודעות ותיבות הכתיבה.</p><div class="row">${FSIZES.map(f => `<button type="button" class="btn ${(lsGet('otz-fs') || '') === f[0] ? 'btn-primary' : 'btn-sec'}" data-act="fsize" data-v="${f[0]}">${f[1]}</button>`).join('')}</div>`;
  PAGE_ACTS.fsize = el => { lsSet('otz-fs', el.dataset.v); applyFontSize(); $$('[data-act=fsize]').forEach(b => { b.className = 'btn ' + (b.dataset.v === el.dataset.v ? 'btn-primary' : 'btn-sec'); }); };
  const STATUSES = [['online', 'מחובר'], ['away', 'לא ליד המחשב'], ['dnd', 'לא להפריע'], ['offline', 'מוסתר']];
  Object.assign(PAGE_ACTS, {
    mystatus: el => { closePop(); modal(`<h2 class="vilna">הסטטוס שלי</h2><div class="row">${STATUSES.map(s => `<button type="button" class="btn ${S.me.status === s[0] ? 'btn-primary' : 'btn-sec'}" data-act="setstatus" data-v="${s[0]}">${s[1]}</button>`).join('')}</div>`, 'dlg-sm'); },
    setstatus: el => sio.emit('user.setStatus', el.dataset.v).then(() => { S.me.status = el.dataset.v; closeModal(); toast('הסטטוס עודכן', 'ok'); }).catch(fail),
    kbhelp: () => { closePop(); kbHelp(); }
  });

  /* ---- ניהול טיוטות ---- */
  function draftItems() {
    let keys = []; try { keys = Object.keys(localStorage).filter(k => k.startsWith('otz-draft:')); } catch (e) { /* */ }
    return keys.map(k => {
      const o = readDraft(k), p = k.split(':'); if (!o) return null;
      const id = p[2], what = p[1] === 'new' ? 'נושא חדש' : p[1] === 'chat' ? 'הודעה בשיחה' : p[1] === 'edit' ? 'עריכת הודעה' : 'תגובה בנושא';
      const href = p[1] === 'new' ? '#/new' : p[1] === 'chat' ? '#/chat/' + enc(id) : p[1] === 'edit' ? BASE + '/post/' + enc(id) : '#/topic/' + enc(id);
      return { k, what, href, title: o.title || '', text: o.content || '' };
    }).filter(Boolean);
  }
  function vDrafts() {
    const rows = draftItems().map(d => `<article class="trow"><div class="trow-main"><h3 class="trow-title"><a href="${esc(d.href)}">${esc(d.what)}${d.title ? ': ' + esc(d.title) : ''}</a></h3><div class="prose small" dir="auto">${esc(String(d.text).slice(0, 300))}</div></div><button type="button" class="btn btn-sec" data-act="draftdel" data-k="${esc(d.k)}">מחיקה</button></article>`).join('');
    return { html: narrow('טיוטות', 'מה שכתבת ועדיין לא נשלח, שמור במחשב הזה.', rows ? `<div class="tlist">${rows}</div>` : emptyState('אין טיוטות', '')), title: 'טיוטות' };
  }
  PAGE_ACTS.draftdel = el => { if (confirm('למחוק את הטיוטה?')) { writeDraft(el.dataset.k, null); route(true); } };

  /* ---- Ctrl+Enter לשליחה ---- */
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || !e.target.matches || !e.target.matches('textarea')) return;
    const f = e.target.form; if (!f) return;
    const b = $('button[type=submit]', f); if (!b) return;
    e.preventDefault(); if (!b.disabled && !e.repeat) f.requestSubmit(b);
  });

  /* ---- השלמת אימוג'י אחרי : ---- */
  const emo = { ta: null, list: [], idx: 0, start: 0 };
  function emoClose() { const b = $('#ebox'); if (b) b.remove(); emo.list = []; emo.ta = null; }
  function emoRender() {
    let b = $('#ebox'); if (!b) { b = document.createElement('div'); b.id = 'ebox'; b.className = 'pop'; document.body.appendChild(b); }
    b.innerHTML = emo.list.map((x, i) => `<button type="button" class="pop-i eitem ${i === emo.idx ? 'on' : ''}" data-i="${i}">${x[1].character ? esc(x[1].character) : ''} <span dir="ltr">:${esc(x[0])}:</span></button>`).join('');
    const r = emo.ta.getBoundingClientRect(), h = b.offsetHeight;
    b.style.top = Math.max(8, r.top - h - 6 > 8 ? r.top - h - 6 : Math.min(r.bottom + 6, innerHeight - h - 8)) + 'px';
    b.style.left = Math.max(8, Math.min(r.right - b.offsetWidth, innerWidth - b.offsetWidth - 8)) + 'px';
  }
  function emoPick(i) {
    const x = emo.list[i], ta = emo.ta; if (!x || !ta) return;
    ta.setSelectionRange(emo.start, ta.selectionStart); emoClose();
    insertText(ta, (x[1].character || ':' + x[0] + ':') + ' ');
  }
  async function emoUpdate(ta) {
    const m = ta.value.slice(0, ta.selectionStart).match(/(^|\s):([a-z0-9_+-]{2,30})$/i);
    if (!m) return emoClose();
    if (!emojiTbl.byName) await loadEmojiTable();
    const q = m[2].toLowerCase(), t = emojiTbl.byName; if (!t || document.activeElement !== ta) return;
    const names = Object.keys(t), hit = names.filter(n => n.startsWith(q)).concat(names.filter(n => !n.startsWith(q) && n.includes(q))).slice(0, 7);
    if (!hit.length) return emoClose();
    emo.ta = ta; emo.start = ta.selectionStart - q.length - 1; emo.idx = 0; emo.list = hit.map(n => [n, t[n]]); emoRender();
  }
  document.addEventListener('input', e => { if (e.target.matches && e.target.matches(MENTION_TA)) emoUpdate(e.target); });
  document.addEventListener('keydown', e => {
    if (!emo.list.length || e.target !== emo.ta) return;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { stop(); const n = emo.list.length; emo.idx = (emo.idx + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; emoRender(); }
    else if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') { stop(); emoPick(emo.idx); }
    else if (e.key === 'Escape') { stop(); emoClose(); }
  }, true);
  document.addEventListener('mousedown', e => { const it = e.target.closest && e.target.closest('#ebox .eitem'); if (it) { e.preventDefault(); emoPick(+it.dataset.i); } });
  document.addEventListener('focusout', e => { if (e.target === emo.ta) setTimeout(() => { if (document.activeElement !== emo.ta) emoClose(); }, 150); });
  window.addEventListener('hashchange', emoClose);

  /* ---- קיצורי מקלדת (לפי מיקום המקש, כדי שיעבדו גם בפריסה עברית). לא פועלים בזמן הקלדה ---- */
  const KB_GO = { KeyH: ['#/', 'דף הבית'], KeyR: ['#/recent', 'אחרונים'], KeyU: ['#/unread', 'לא נקראו'], KeyC: ['#/chats', 'הודעות'], KeyN: ['#/notifications', 'התראות'], KeyD: ['#/drafts', 'טיוטות'] };
  function kbHelp() {
    const row = (k, t) => `<div class="srow"><kbd dir="ltr">${k}</kbd><span>${t}</span></div>`;
    modal(`<h2 class="vilna">קיצורי מקלדת</h2><div class="sform">${row('/', 'חיפוש')}${row('J / K', 'ההודעה או הנושא הבא / הקודם')}${row('Enter', 'פתיחת הנושא המסומן')}${row('N', 'נושא חדש')}${row('R', 'תגובה בנושא הפתוח')}${Object.keys(KB_GO).map(k => row('G ' + k.slice(3), KB_GO[k][1])).join('')}${row('Ctrl+Enter', 'שליחה מתיבת הכתיבה')}${row('Esc', 'סגירת חלון')}${row('?', 'החלון הזה')}</div>`, 'dlg-sm');
  }
  let kbG = 0, kbRow = null;
  function kbStep(dir) {
    const items = $$('#view .post, #view .tlist > .trow'); if (!items.length) return;
    let i = items.indexOf(kbRow);
    if (i < 0) i = items.findIndex(x => x.getBoundingClientRect().bottom > 90) - (dir > 0 ? 1 : 0);
    if (kbRow) kbRow.classList.remove('kbsel');
    kbRow = items[Math.max(0, Math.min(items.length - 1, i + dir))];
    kbRow.classList.add('kbsel'); kbRow.scrollIntoView({ block: kbRow.classList.contains('post') ? 'start' : 'nearest' });
  }
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || S.blocked || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const t = e.target;
    if (t.isContentEditable || (t.matches && t.matches('input, textarea, select'))) return;
    if (($('#layer') && $('#layer').firstChild) || $('#pop')) return;
    if (kbG && Date.now() - kbG < 1500 && KB_GO[e.code]) { kbG = 0; e.preventDefault(); location.hash = KB_GO[e.code][0]; return; }
    kbG = 0;
    if (e.code === 'Slash') { e.preventDefault(); if (e.shiftKey) { kbHelp(); return; } if (document.documentElement.dataset.side === 'mini' && innerWidth > 820) toggleSide(); const q = $('#q'); if (q) q.focus(); return; }
    if (e.shiftKey || e.repeat && e.code !== 'KeyJ' && e.code !== 'KeyK') return;
    if (e.code === 'KeyG') kbG = Date.now();
    else if (e.code === 'KeyJ' || e.code === 'KeyK') { e.preventDefault(); kbStep(e.code === 'KeyJ' ? 1 : -1); }
    else if (e.code === 'Enter' && t === document.body && kbRow && document.body.contains(kbRow)) { const a = $('.trow-title a', kbRow); if (a) a.click(); }
    else if (e.code === 'KeyN') { e.preventDefault(); location.hash = '#/new'; }
    else if (e.code === 'KeyR') { const q = $('#quickText'); if (q) { e.preventDefault(); q.focus(); } else if ($('[data-act=opencomp]')) { e.preventDefault(); openComposer(); } }
  });

  /* ---- קריאה במצב לא מקוון: עותק מקומי של נושאים ורשימות שנצפו (לעולם לא שיחות). נמחק בהתנתקות ---- */
  const OFFLINE = /^\/(topic\/|recent|popular|unsolved|unread(\?|$)|category\/|categories)/;
  const offKey = p => BASE + '/__offline' + p;
  let offAt = 0;
  async function offSave(path, d) {
    if (!window.caches || !OFFLINE.test(path)) return;
    try {
      const c = await caches.open('otz-offline'), k = offKey(path);
      await c.delete(k); await c.put(k, new Response(JSON.stringify({ t: Date.now(), d }), { headers: { 'Content-Type': 'application/json' } }));
      const keys = await c.keys(); for (let i = 0; i < keys.length - 40; i++) await c.delete(keys[i]);
    } catch (e) { /* אין מקום או אין תמיכה */ }
  }
  async function offLoad(path) {
    if (!window.caches || !OFFLINE.test(path) || S.blocked) return null;
    try { const r = await (await caches.open('otz-offline')).match(offKey(path)); if (!r) return null; const o = await r.json(); offAt = o.t; offBanner(true); return o.d; } catch (e) { return null; }
  }
  function offClear() { try { if (window.caches) caches.delete('otz-offline').catch(() => {}); } catch (e) { /* */ } }
  function offBanner(on) {
    let b = $('#offbar');
    if (!on) { offAt = 0; if (b) b.remove(); return; }
    const main = $('.main'), view = $('#view'); if (!main || !view) return;
    if (!b) { b = document.createElement('div'); b.id = 'offbar'; main.insertBefore(b, view); }
    b.textContent = 'אין חיבור. מוצג עותק שמור מ־' + gdate(offAt) + ', וייתכן שיש תוכן חדש יותר.';
  }

  /* ---------------- הפעלה ---------------- */
  // רענון מוני "לא נקראו", הודעות והתראות: כל 15 שניות, וגם מיד כשחוזרים לחלון או עוברים מסך
  async function refreshBell() {
    if (!S.me) return;
    try { notifyBell(applyRead(await fetchNotifs())); } catch (e) { /* */ }
  }

  /* ---------------- התראות Windows ---------------- */
  // כל סבב רענון משווה למה שכבר ראינו: הסבב הראשון רק "מסמן" (בלי להתריע על מה שהיה קיים), ומשם כל התראה או הודעה חדשה שלא נקראה
  // נשלחת למארח, שמציג אותה כהתראת Windows. כשהחלון בפוקוס לא מתריעים (המשתמש רואה את המונים).
  const NOTIFY = { uid: null, n: null, c: null, q: [], t: 0 };
  function notifyReset() { if (!S.me) { NOTIFY.uid = null; NOTIFY.n = NOTIFY.c = null; return false; } if (NOTIFY.uid !== S.me.uid) { NOTIFY.uid = S.me.uid; NOTIFY.n = NOTIFY.c = null; } return true; }
  /* ---- השתקה זמנית ושעות שקט (נשמרות במחשב) ---- */
  const muteCfg = () => { const d = { until: 0, quiet: 0, from: '23:00', to: '07:00' }; try { return Object.assign(d, JSON.parse(localStorage.getItem('otz-mute'))); } catch (e) { return d; } };
  const saveMute = o => { try { localStorage.setItem('otz-mute', JSON.stringify(Object.assign(muteCfg(), o))); } catch (e) { /* */ } };
  function muted(now = new Date()) {
    const c = muteCfg();
    if (now.getTime() < c.until) return true;
    if (!c.quiet) return false;
    const mins = t => +t.slice(0, 2) * 60 + +t.slice(3, 5), m = now.getHours() * 60 + now.getMinutes(), a = mins(c.from), b = mins(c.to);
    return a < b ? m >= a && m < b : a > b && (m >= a || m < b);
  }
  // "1": לשעה. "am": עד 07:00 הקרוב
  function muteUntil(kind, now = new Date()) {
    if (kind !== 'am') return now.getTime() + 3600000;
    const t = new Date(now); t.setHours(7, 0, 0, 0); if (t <= now) t.setDate(t.getDate() + 1);
    return t.getTime();
  }
  function paintMute() {
    const el = $('#muteState'); if (!el) return;
    const u = muteCfg().until, on = Date.now() < u;
    el.textContent = on ? 'ההתראות מושתקות עד ' + new Date(u).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) : '';
    const off = $('#muteOff'); if (off) off.hidden = !on;
  }
  function notifyQueue(title, body, path) {
    if (S.blocked || muted()) return;
    if (path && path.startsWith('/chats/')) NOTIFY.q = NOTIFY.q.filter(i => i.path !== path); // אותה שיחה לא נספרת פעמיים
    NOTIFY.q.push({ title, body, path });
    clearTimeout(NOTIFY.t);
    NOTIFY.t = setTimeout(() => { // אוספים כמה שניות: אם הגיעו כמה דברים יחד, שולחים התראה אחת מסכמת
      const q = NOTIFY.q.splice(0); if (!q.length) return;
      const m = q.length === 1 ? q[0] : { title: q.length + ' התראות חדשות', body: q.slice(0, 3).map(i => i.title + (i.body ? ': ' + i.body.split('\n')[0] : '')).join('\n'), path: '' };
      hostMsg('notify:' + [m.title, m.body, m.path].join('\u001f'));
    }, 700);
  }
  // סוגי התראות: לכל סוג מתג משלו (נשמר במחשב). preview: להציג את תוכן ההודעה בהתראה (כבוי = רק "יש הודעה חדשה", לפרטיות)
  const NKINDS = [['chat', 'הודעה פרטית חדשה'], ['mention', 'אזכור (תיוג) שלי'], ['reply', 'תגובה בנושא או בפוסט שלי'], ['like', 'לייק על פוסט שלי'], ['topic', 'נושא חדש (ממשתמשים וקטגוריות שאני עוקב אחריהם)'], ['follow', 'עוקב חדש'], ['other', 'התראות אחרות']];
  const NLABEL = { chat: 'הודעה פרטית חדשה', mention: 'אזכור חדש', reply: 'תגובה חדשה', like: 'לייק חדש', topic: 'נושא חדש', follow: 'עוקב חדש', other: 'התראה חדשה' };
  const NCFG = Object.assign({ chat: 1, mention: 1, reply: 1, topic: 1, follow: 1, like: 0, other: 1, preview: 1 }, (() => { try { return JSON.parse(localStorage.getItem('otz-notif')) || {}; } catch (e) { return {}; } })());
  const nOn = k => !!HCFG.notify && !!NCFG[k];
  // שאיבת ההגדרות הקיימות מהפורום: סוג התראה פעיל אם לפחות אחד מסוגי הפורום המתאימים אינו "ללא" (לייקים: גם לא "בלי התראות")
  const N_FORUM = { chat: ['new-chat', 'new-group-chat', 'new-public-chat'], mention: ['mention'], reply: ['new-reply', 'post-edit'], like: ['upvote', 'reaction'], topic: ['new-topic', 'new-topic-with-tag', 'new-topic-in-category'], follow: ['follow'] };
  async function pullNotifFromForum(force) {
    if (!S.me || (!force && !SCRIPT && localStorage.getItem('otz-notif'))) return false;
    try {
      const d = await api('/user/' + enc(S.me.userslug) + '/settings', { fresh: true }), st = d.settings || {};
      Object.keys(N_FORUM).forEach(k => {
        const vals = N_FORUM[k].map(t => st['notificationType_' + t]).filter(v => v !== undefined);
        if (vals.length) NCFG[k] = vals.some(v => v !== 'none') && !(k === 'like' && st.upvoteNotifFreq === 'disabled') ? 1 : 0;
      });
      localStorage.setItem('otz-notif', JSON.stringify(NCFG));
      syncHostSettings();
      return true;
    } catch (x) { return false; }
  }
  function nKind(type) {
    const t = String(type || '');
    if (/chat/.test(t)) return 'chat';
    if (/mention/.test(t)) return 'mention';
    if (/reply|new-post|post-edit/.test(t)) return 'reply';
    if (/vote|like|reaction/.test(t)) return 'like';
    if (/topic/.test(t)) return 'topic';
    if (/follow/.test(t)) return 'follow';
    return 'other';
  }
  async function notifyBell(list) {
    if (!NOTIFIER || !notifyReset()) return;
    const unread = list.filter(x => !x.read), seen = NOTIFY.n;
    NOTIFY.n = new Set(unread.map(x => String(x.nid)));
    if (!seen || !HCFG.notify || userActive()) return;
    // הודעות פרטיות מטופלות מרשימת השיחות (למניעת כפילות)
    const fresh = unread.filter(x => !seen.has(String(x.nid)) && nKind(x.type) !== 'chat' && nOn(nKind(x.type)));
    if (!fresh.length) return;
    const lang = NCFG.preview && fresh.some(x => NKEY.test(x.bodyShort || '')) ? await notifLang() : null;
    fresh.forEach(x => {
      // שורה ראשונה: מי ובאיזה נושא. שורה שנייה: תחילת ההודעה עצמה
      const text = NCFG.preview ? [fillNotif(x.bodyShort, lang), strip(x.bodyLong || '')].filter(Boolean).join('\n') : '';
      notifyQueue(NLABEL[nKind(x.type)], text, x.path || '');
    });
  }
  function notifyChats(rooms) {
    if (!NOTIFIER || !notifyReset()) return;
    const cur = new Map(), seen = NOTIFY.c;
    (rooms || []).filter(r => r.unread).forEach(r => { const t = r.teaser; cur.set(String(r.roomId), String((t && (t.timestamp || t.mid || t.content)) || r.unread)); });
    NOTIFY.c = cur;
    if (!seen || !nOn('chat') || userActive()) return;
    (rooms || []).filter(r => r.unread && cur.get(String(r.roomId)) !== seen.get(String(r.roomId))).forEach(r => {
      const t = r.teaser, who = t && t.user ? dec(t.user.displayname || t.user.username || '') : '';
      const room = r.roomName && NCFG.preview ? ' בשיחה ' + dec(r.roomName) : '';
      notifyQueue(NLABEL.chat + (who && NCFG.preview ? ' מאת ' + who : '') + room, t && NCFG.preview ? strip(t.content || '') : '', '/chats/' + r.roomId);
    });
  }
  // חלון "יצאה גרסה חדשה": המארח שולח upd:ask / upd:prog / upd:install / upd:err, והתשובות חוזרות ב-upd:ack / upd:yes / upd:no
  function updateDialog(latest, current) {
    if (!$('#layer')) return; // בלי אישור upd:ack המארח יציג את ההצעה בדרך משלו
    modal(`<div class="updlg"><div class="updic">${ico('refresh')}</div><h2 class="vilna">יצאה גרסה חדשה</h2>
      <p>פורום אוצריא <b dir="ltr">${esc(latest)}</b> מוכן להתקנה. הגרסה שלך: <span dir="ltr">${esc(current)}</span>.</p>
      <p class="muted" id="updMsg">התוכנה תיסגר לרגע ותיפתח מחדש בגרסה החדשה.</p>
      <div class="upl-bar" id="updBar" hidden><i></i></div>
      <div class="row" id="updBtns"><button class="btn btn-primary" type="button" data-act="updyes">עדכן עכשיו</button><button class="btn" type="button" data-act="updno">אחר כך</button></div></div>`, 'dlg-sm');
    S._upd = 'ask'; // אחרי modal(): הוא עצמו סוגר חלון קודם
    hostMsg('upd:ack');
  }
  function updateStatus(d) {
    const msg = $('#updMsg'), bar = $('#updBar'), btns = $('#updBtns'); if (!msg) return;
    if (d.startsWith('upd:prog:')) { const n = +d.slice(9) || 0; msg.textContent = 'מוריד את העדכון… ' + n + '%'; bar.hidden = false; $('i', bar).style.width = n + '%'; }
    else if (d === 'upd:install') { msg.textContent = 'מתקין… התוכנה תיפתח מחדש בעוד רגע.'; bar.hidden = false; $('i', bar).style.width = '100%'; }
    else if (d.startsWith('upd:err:')) { S._upd = ''; msg.textContent = 'ההורדה נכשלה: ' + d.slice(8); bar.hidden = true; btns.innerHTML = `<a class="btn btn-primary" data-ext href="https://github.com/yeuda-zaksh/otzaria-forum-app/releases/latest" target="_blank" rel="noopener">פתיחת דף ההורדה</a><button class="btn" type="button" data-act="close">סגירה</button>`; }
  }
  // חלון הורדת קובץ: המארח שולח dl:מזהה|מצב|אחוז|גודל|שם, והכפתורים חוזרים אליו ב-dl:cancel / dl:open / dl:folder
  function cssHex(v) {
    const el = document.createElement('i'); el.style.color = `var(${v})`; document.body.appendChild(el);
    const c = document.createElement('canvas').getContext('2d'); c.fillStyle = getComputedStyle(el).color; el.remove(); c.fillRect(0, 0, 1, 1);
    return '#' + Array.from(c.getImageData(0, 0, 1, 1).data.slice(0, 3), x => x.toString(16).padStart(2, '0')).join('');
  }
  function downloadStatus(d) {
    const [id, state, pct, size, ...rest] = d.slice(3).split('|'), name = rest.join('|');
    const btn = (c, label, cls) => `<button class="btn ${cls}" type="button" data-act="dlcmd" data-c="${c}" data-id="${id}">${label}</button>`;
    if (state === 'start') {
      hostMsg('dl:theme:' + cssHex('--bar') + ',' + cssHex('--ink'));
      modal(`<div class="updlg" id="dlBox" data-id="${id}"><div class="updic">${ico('download')}</div><h2 class="vilna">הורדת קובץ</h2>
        <p class="dlname" dir="ltr">${esc(name)}</p><p class="muted" id="dlMsg">מתחיל בהורדה…</p>
        <div class="upl-bar" id="dlBar"><i></i></div><div class="row" id="dlBtns">${btn('cancel', 'ביטול', 'btn-sec')}</div></div>`, 'dlg-sm');
      return;
    }
    const box = $('#dlBox'), mine = box && box.dataset.id === id;
    if (state === 'page') { if (mine) closeModal(); return; }
    if (!mine) { // החלון נסגר וההורדה המשיכה ברקע
      if (state === 'done') { toast('ההורדה הסתיימה: ' + name + ' (בתיקיית ההורדות)', 'ok'); }
      else if (state === 'fail') toast('ההורדה נכשלה: ' + name, 'err');
      return;
    }
    $('.dlname', box).textContent = name;
    const msg = $('#dlMsg'), bar = $('#dlBar'), btns = $('#dlBtns');
    if (state === 'run') { msg.textContent = size + (+pct >= 0 ? ' · ' + pct + '%' : ''); $('i', bar).style.width = Math.max(0, +pct) + '%'; return; }
    bar.hidden = true;
    msg.textContent = state === 'done' ? 'ההורדה הסתיימה. הקובץ בתיקיית ההורדות.' : 'ההורדה נכשלה.';
    btns.innerHTML = (state === 'done' ? btn('open', 'פתח את הקובץ', 'btn-primary') + btn('folder', 'הצג בתיקייה', 'btn-sec') : '') + '<button class="btn" type="button" data-act="close">סגירה</button>';
  }
  // חלון הגדרות התוכנה (התראות, הפעלה עם Windows, מגש מערכת)
  function hostSettings() {
    const row = (k, label) => `<label class="check"><input type="checkbox" data-hset="${k}"${HCFG[k] ? ' checked' : ''}> ${label}</label>`;
    const nrow = (k, label) => `<label class="check"><input type="checkbox" data-nk="${k}"${NCFG[k] ? ' checked' : ''}> ${label}</label>`;
    const mc = muteCfg();
    modal(`<h2 class="vilna">${HOST ? 'הגדרות התוכנה' : 'הגדרות התראות'}</h2><div class="form" id="hostSet">
      ${HOST ? row('notify', '<b>התראות Windows</b> (מתג ראשי)') : ''}
      <fieldset class="nset"><legend>על מה להתריע</legend>${NKINDS.map(n => nrow(n[0], n[1])).join('')}${nrow('preview', 'להציג בהתראה את תוכן ההודעה ושם השולח')}</fieldset>
      <fieldset class="nset"><legend>השתקה</legend>
        <div class="srow"><button type="button" class="btn btn-sec" data-act="mute" data-h="1">השתק לשעה</button><button type="button" class="btn btn-sec" data-act="mute" data-h="am">השתק עד הבוקר (07:00)</button><button type="button" class="btn btn-sec" data-act="mute" data-h="0" id="muteOff" hidden>ביטול ההשתקה</button></div>
        <small class="muted" id="muteState"></small>
        <label class="check"><input type="checkbox" data-mq="quiet"${mc.quiet ? ' checked' : ''}> שעות שקט קבועות</label>
        <div class="srow"><label>מ־ <input type="time" data-mq="from" value="${esc(mc.from)}"></label><label>עד <input type="time" data-mq="to" value="${esc(mc.to)}"></label></div>
      </fieldset>
      ${HOST ? row('autostart', 'הפעלה אוטומטית עם Windows (ברקע, במגש המערכת)') + row('tray', 'סגירת החלון ממשיכה לפעול ברקע, כדי שההתראות יימשכו') : ''}
      <p class="muted">לא מתריעים כשהחלון פתוח ופעיל.${HOST ? ' כדי לצאת לגמרי, לחץ על סמל התוכנה במגש המערכת ובחר "יציאה".' : ''}</p>
      <div class="srow">${HOST ? '<button type="button" class="btn btn-sec" data-act="hosttest">שלח התראת בדיקה</button>' : ''}${S.me ? '<button type="button" class="btn btn-sec" data-act="notifpull">טען מהגדרות הפורום</button>' : ''}</div>
      ${S.ver ? `<div class="srow"><span>גרסה <span dir="ltr">${esc(S.ver)}</span></span><button type="button" class="btn btn-sec" data-act="updcheck">בדיקת עדכונים</button><small class="muted" id="verMsg"></small></div>` : ''}
    </div>`, 'dlg-sm');
    syncHostSettings(); paintMute();
  }
  function syncHostSettings() {
    $$('#hostSet [data-hset]').forEach(c => { c.checked = !!HCFG[c.dataset.hset]; });
    $$('#hostSet [data-nk]').forEach(c => { c.checked = !!NCFG[c.dataset.nk]; c.disabled = !HCFG.notify; });
  }
  document.addEventListener('change', e => {
    const t = e.target, k = t.dataset && t.dataset.hset, nk = t.dataset && t.dataset.nk;
    if (k) hostMsg('set:' + k + ':' + (t.checked ? 1 : 0));
    const mq = t.dataset && t.dataset.mq;
    if (mq && (mq === 'quiet' || t.value)) saveMute({ [mq]: mq === 'quiet' ? (t.checked ? 1 : 0) : t.value });
    if (nk) { NCFG[nk] = t.checked ? 1 : 0; try { localStorage.setItem('otz-notif', JSON.stringify(NCFG)); } catch (x) { /* */ } }
  });

  // הרצה ברקע (חלון מוסתר במגש) חסכונית: בדיקה אחת בדקה, בלי רענון מוני "לא נקראו" (שמיועדים רק לתצוגה)
  let badgeAt = 0;
  function refreshBadges(force) {
    const bg = NOTIFIER && (document.hidden || !inFront()); // חלון מוסתר או לא בפוקוס: בדיקה אחת בדקה
    if (S.blocked || !S.me || (document.hidden && !(HOST || (SCRIPT && HCFG.notify))) || (!force && Date.now() - badgeAt < 4000) || (bg && Date.now() - badgeAt < 55000)) return;
    badgeAt = Date.now();
    if (!bg) refreshUnreadTopics();
    refreshChatUnread(); refreshBell();
  }
  // כשהעדכונים בזמן אמת עובדים, לחיצות והקשות לא מרעננות כלום, והבדיקה התקופתית היא רק רשת ביטחון.
  // כשאין חיבור חי נשאר הקצב הקודם: רענון בלחיצה (לכל היותר פעם בשנייה) ובדיקה כל 15 שניות (דקה כשהחלון ברקע)
  let idleT = 0, lastAct = 0, resumedAt = 0, beatAt = Date.now();
  const idleDelay = () => (NOTIFIER && (document.hidden || !inFront())) ? 60000 : 15000;
  function scheduleIdle() { clearTimeout(idleT); if (!S.blocked) idleT = setTimeout(() => { refreshBadges(true); scheduleIdle(); }, idleDelay()); }
  function onActivity() {
    if (live()) return;
    scheduleIdle(); const now = Date.now(); if (now - lastAct < (sio.up ? 5000 : 1000)) return; lastAct = now; refreshBadges(true);
  }
  // חזרה לחלון, מהשינה או מניתוק רשת: רענון מיידי
  function resume(force) {
    if (S.blocked || !S.started || (!force && Date.now() - resumedAt < 2000)) return;
    resumedAt = Date.now(); badgeAt = 0;
    sio.kick(force); refreshBadges(true); pollTopic(); pollChatNow(); scheduleIdle();
  }
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, onActivity, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', () => { syncRoom(); if (document.hidden) return; shabbatTick(); resume(); });
  window.addEventListener('focus', () => { shabbatTick(); resume(); });
  window.addEventListener('online', () => {
    shabbatTick();
    if (!S.started) { startApp(); return; }
    resume(true); if ($('#view [data-act=reload]')) route();
  });
  window.addEventListener('hashchange', () => { syncRoom(); setTimeout(() => { if (!live()) refreshBadges(); }, 1500); });
  // פער גדול בין פעימות = המחשב ישן (בלשונית מוסתרת הדפדפן מאט לפעם בדקה, ולכן הסף גבוה יותר)
  setInterval(() => { const gap = Date.now() - beatAt; beatAt = Date.now(); if (gap > 90000) { shabbatTick(); resume(true); } }, 5000);

  /* ---------------- שבת ויום טוב ---------------- */
  // אותה התנהגות כמו Shabbat-blocker של הפורום (Hebcal, ירושלים): אסור במלאכה משקיעת החמה ועד צאת הכוכבים (8.5 מעלות).
  // החישוב המקומי לפי אותם כללים עובד גם בלי רשת, ו-Hebcal נבדק בנוסף. מספיק שאחד מהם אומר ששבת כדי לחסום
  const SHB = window.SHABBAT_BLOCKER || {};
  const JLM = { lat: 31.76904, lon: 35.21633 };
  // זמן הערב בירושלים (אלגוריתם NOAA): הרגע שבו השמש בזווית zenith מהזנית
  function eveningTime(y, mo, d, zenith) {
    const rad = Math.PI / 180, sin = x => Math.sin(x * rad), cos = x => Math.cos(x * rad), day = Date.UTC(y, mo - 1, d);
    let min = 900;
    for (let i = 0; i < 2; i++) {
      const T = (day / 86400000 + 2440587.5 + min / 1440 - 2451545) / 36525;
      const L = (280.46646 + T * (36000.76983 + T * .0003032)) % 360, M = 357.52911 + T * (35999.05029 - .0001537 * T), e = .016708634 - T * (.000042037 + .0000001267 * T);
      const C = sin(M) * (1.914602 - T * (.004817 + .000014 * T)) + sin(2 * M) * (.019993 - .000101 * T) + sin(3 * M) * .000289, om = 125.04 - 1934.136 * T;
      const lam = L + C - .00569 - .00478 * sin(om);
      const eps = 23 + (26 + (21.448 - T * (46.815 + T * (.00059 - T * .001813))) / 60) / 60 + .00256 * cos(om);
      const decl = Math.asin(sin(eps) * sin(lam)) / rad, v = Math.pow(Math.tan(eps / 2 * rad), 2);
      const eqt = 4 / rad * (v * sin(2 * L) - 2 * e * sin(M) + 4 * e * v * sin(M) * cos(2 * L) - .5 * v * v * sin(4 * L) - 1.25 * e * e * sin(2 * M));
      const ha = Math.acos(cos(zenith) / (cos(JLM.lat) * cos(decl)) - Math.tan(JLM.lat * rad) * Math.tan(decl * rad)) / rad;
      min = 720 - 4 * JLM.lon - eqt + 4 * ha;
    }
    return day + min * 60000;
  }
  // שבת, או יום טוב בארץ ישראל. noon: חצות היום (UTC) של התאריך הלועזי
  function holyDay(noon) {
    if (new Date(noon).getUTCDay() === 6) return true;
    const p = {}; new Intl.DateTimeFormat('en-u-ca-hebrew', { day: 'numeric', month: 'long', timeZone: 'UTC' }).formatToParts(noon).forEach(x => { p[x.type] = x.value; });
    return ({ Tishri: [1, 2, 10, 15, 22], Nisan: [15, 21], Sivan: [6] }[p.month] || []).includes(parseInt(p.day, 10));
  }
  function assurLocal(now) {
    const p = {}; new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(now).forEach(x => { p[x.type] = +x.value; });
    const noon = Date.UTC(p.year, p.month - 1, p.day, 12);
    return (holyDay(noon) && now < eveningTime(p.year, p.month, p.day, 98.5)) || (holyDay(noon + 86400000) && now >= eveningTime(p.year, p.month, p.day, 90.833));
  }
  const hebcal = { assur: false, at: 0, tried: 0 };
  async function askHebcal() {
    hebcal.tried = Date.now();
    try {
      const r = await fetch('https://www.hebcal.com/zmanim?cfg=json&im=1&geonameid=281184', { cache: 'no-cache', signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
      if (!r.ok) return;
      const v = (await r.json()).status.isAssurBemlacha;
      if (typeof v !== 'boolean') return;
      hebcal.assur = v; hebcal.at = Date.now(); shabbatApply();
    } catch (e) { /* בלי רשת: החישוב המקומי קובע */ }
  }
  function isShabbat() {
    if (SHB.force === true) return true;
    let local = false; try { local = assurLocal(Date.now()); } catch (e) { /* דפדפן בלי לוח עברי */ }
    return local || (hebcal.assur && Date.now() - hebcal.at < 600000);
  }
  function shabbatApply() {
    const on = isShabbat();
    if (on && !S.blocked) shabbatBlock();
    else if (!on && S.blocked) { hostMsg('shabbat:0'); location.reload(); }
  }
  function shabbatTick() {
    shabbatApply();
    if (Date.now() - hebcal.tried > (S.blocked || hebcal.assur ? 60000 : 600000)) askHebcal();
  }
  function shabbatBlock() {
    S.blocked = true;
    sio.stop(); clearInterval(chatTimer); clearTimeout(idleT); clearTimeout(bootT); clearTimeout(NOTIFY.t); NOTIFY.q = [];
    hostMsg('shabbat:1');
    if (NOTIFIER) { lastBadge = 0; hostMsg('badge:0'); }
    document.title = 'פורום אוצריא — שומר שבת';
    document.body.innerHTML = WINBAR + `<div class="boot shabbat"><img class="sh-logo" src="${LOGO}" alt="לוגו"><h1 class="vilna">${esc(SHB.title || "שבת היום לה'")}</h1><img class="sh-img" src="${BASE}/assets/uploads/system/sabbath.png" alt="שבת שלום"><p>הדף אינו פעיל בשבת ובימים טובים לפי שעון ירושלים</p></div>`;
    if (window.__addGrips) window.__addGrips();
  }
  setInterval(shabbatTick, 5000);

  // כתובת רגילה של הפורום (/forum/topic/12/...) מתורגמת למסך המתאים בממשק
  async function openInitial() {
    const u = new URL(SCRIPT.initialUrl);
    if (u.hash.startsWith('#/')) { history.replaceState(null, '', BASE + '/' + u.hash); return; }
    const l = internalLink(u.href);
    let r = null;
    try { r = l && (l.async ? await l.async() : l); } catch (e) { /* נפתח את דף הבית */ }
    if (!r) r = { hash: '#/' };
    if (r.jump != null) S._jump = r.jump;
    const page = u.searchParams.get('page');
    history.replaceState(null, '', BASE + '/' + r.hash + (page && !r.hash.includes('?') ? '?page=' + enc(page) : ''));
  }
  let bootT = 0, bootTry = 0, booting = false;
  // מסכי טעינה ושגיאה: בתוכנה גם להם יש כפתורי חלון וגרירה
  function bootScreen(inner) {
    document.body.innerHTML = WINBAR + '<div class="boot"><img src="' + LOGO + '" alt="">' + inner + '</div>';
    if (window.__addGrips) window.__addGrips();
  }
  async function startApp() {
    if (booting || S.started || S.blocked) return;
    booting = true; clearTimeout(bootT);
    bootScreen('<div class="spin"></div>');
    try { await loadSession(); }
    catch (e) {
      booting = false;
      if (S.blocked) return;
      bootScreen('<p>לא הצלחנו להתחבר לפורום. בדוק את החיבור לאינטרנט. ננסה שוב בעוד רגע.</p><button class="btn btn-primary" id="bootRetry">נסה שוב</button>');
      $('#bootRetry').addEventListener('click', startApp);
      bootT = setTimeout(startApp, Math.min(30000, 3000 * Math.pow(2, bootTry++)));
      return;
    }
    booting = false;
    if (S.blocked) return;
    S.started = true;
    renderShell();
    scheduleIdle();
    if (SCRIPT) {
      await openInitial();
      SCRIPT.onOpen(p => { if (S.blocked) return; const l = internalLink(p.startsWith(BASE) ? p : BASE + (p[0] === '/' ? '' : '/') + p); if (l) goInternal(l); });
    }
    window.addEventListener('hashchange', () => route());
    route();
  }
  function init() {
    applyTheme(); applySide(); applyFontSize();
    shabbatTick(); // שולח shabbat:1 אם חסום
    if (!S.blocked) hostMsg('shabbat:0'); // המארח שומר את המצב, ולכן מדווחים תמיד מיד אחרי ready
    startApp();
  }
  init();
})();
