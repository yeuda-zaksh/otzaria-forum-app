/*
  מעטפת הסקריפט לטמפרמונקי. build-userscript.ps1 משבץ כאן את app/app.css ואת app/app.js.
  הסקריפט מחליף את דפי הפורום בממשק החדש; דפים שאין להם מסך בממשק (הרשמה, ניהול, הגדרות מלאות ועוד) נשארים כרגיל.
*/
(function () {
  'use strict';

  const BASE = '/forum';
  const CSS = /*__CSS__*/'';

  const get = (k, d) => { try { return GM_getValue(k, d); } catch (e) { return d; } };
  const set = (k, v) => { try { GM_setValue(k, v); } catch (e) { /* */ } };
  const menu = (t, f) => { try { GM_registerMenuCommand(t, f); } catch (e) { /* */ } };
  const ses = {
    get classic() { try { return sessionStorage.getItem('otz-classic') === '1'; } catch (e) { return false; } },
    set classic(v) { try { if (v) sessionStorage.setItem('otz-classic', '1'); else sessionStorage.removeItem('otz-classic'); } catch (e) { /* */ } }
  };

  // אילו כתובות יש להן מסך בממשק
  function hasScreen(path) {
    const p = path.slice(BASE.length).replace(/\/+$/, '');
    return p === '' || /^\/(recent|unread|popular|unsolved|users|categories|tags|chats)$/.test(p)
      || /^\/(topic|post|uid|category|chats)\/\d+/.test(p) || /^\/tags?\/[^/]+$/.test(p)
      || /^\/user\/[^/]+(\/(topics|posts|chats\/\d+))?$/.test(p);
  }

  const url = new URL(location.href);
  if (url.pathname !== BASE && !url.pathname.startsWith(BASE + '/')) return;
  if (url.searchParams.get('otz') === '0') ses.classic = true; // "פתח בממשק הרגיל": נשארים בממשק המקורי בלשונית הזו
  const enabled = get('enabled', true);
  menu(enabled ? 'כיבוי הממשק החדש' : 'הפעלת הממשק החדש', () => { set('enabled', !enabled); ses.classic = false; location.reload(); });

  if (!enabled || ses.classic || !hasScreen(url.pathname)) {
    if (enabled && !/^\/forum\/(admin|auth|api|assets|login|register|reset)(\/|$)/.test(url.pathname)) addReturnButton();
    return;
  }

  function addReturnButton() {
    const add = () => {
      if (!document.body || document.getElementById('otz-back')) return;
      const b = document.createElement('button');
      b.id = 'otz-back'; b.type = 'button'; b.textContent = 'לממשק החדש';
      b.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:99999;padding:8px 14px;border:0;border-radius:20px;background:#805610;color:#fff;font:600 14px sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)';
      b.addEventListener('click', () => {
        ses.classic = false;
        const u = new URL(location.href); u.searchParams.delete('otz');
        if (hasScreen(u.pathname)) location.replace(u.href); else location.href = BASE + '/';
      });
      document.body.appendChild(b);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add); else add();
  }

  /* ---- החלפת הדף: עוצרים את טעינת הפורום הרגיל ובונים מסמך ריק ---- */
  window.stop();
  const root = document.documentElement;
  Array.from(root.attributes).forEach(a => root.removeAttribute(a.name));
  root.lang = 'he'; root.dir = 'rtl';
  root.innerHTML = '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>פורום אוצריא</title><link rel="icon" href="/forum/assets/uploads/system/favicon.ico"></head><body></body>';
  try { GM_addStyle(CSS); } catch (e) { const s = document.createElement('style'); s.textContent = CSS; document.head.appendChild(s); }

  /* ---- מונה בכותרת הלשונית ---- */
  let badge = 0;
  const titleEl = document.querySelector('title');
  function paintTitle() {
    const clean = titleEl.textContent.replace(/^\(\d+\+?\) /, '');
    const next = (badge ? '(' + (badge > 99 ? '99+' : badge) + ') ' : '') + clean;
    if (next !== titleEl.textContent) titleEl.textContent = next;
  }
  new MutationObserver(paintTitle).observe(titleEl, { childList: true });

  /* ---- תיאום בין לשוניות: לא מתריעים כשלשונית אחרת בפוקוס, ולא מתריעים פעמיים ---- */
  const tabId = Math.random().toString(36).slice(2);
  const readJson = k => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } };
  const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* */ } };
  const beat = () => { if (document.hasFocus()) writeJson('otz-focus', { id: tabId, t: Date.now() }); };
  const unbeat = () => { if (readJson('otz-focus').id === tabId) writeJson('otz-focus', {}); };
  window.addEventListener('focus', beat);
  window.addEventListener('blur', unbeat);
  window.addEventListener('pagehide', unbeat);
  setInterval(beat, 3000); beat();

  let openPath = () => {};
  function notify(title, body, path) {
    const sent = readJson('otz-sent'), now = Date.now(), key = [title, body, path].join('|').slice(0, 200);
    Object.keys(sent).forEach(k => { if (now - sent[k] > 120000) delete sent[k]; });
    if (sent[key]) return;
    sent[key] = now; writeJson('otz-sent', sent);
    const click = () => { try { window.focus(); } catch (e) { /* */ } if (path) openPath(path); };
    try { GM_notification({ title, text: body || title, tag: 'otz:' + (path || title), onclick: click }); }
    catch (e) {
      if (!window.Notification || Notification.permission !== 'granted') return;
      const n = new Notification(title, { body, tag: 'otz:' + (path || title) }); n.onclick = () => { click(); n.close(); };
    }
  }

  const OTZ_SCRIPT = {
    initialUrl: url.href,
    otherTabFocused: () => { const f = readJson('otz-focus'); return !!f.id && f.id !== tabId && Date.now() - f.t < 10000; },
    onOpen: fn => { openPath = fn; },
    classicUrl: href => { const u = new URL(href, location.href); u.searchParams.set('otz', '0'); return u.href; },
    post(msg) {
      if (msg.startsWith('badge:')) { badge = +msg.slice(6) || 0; paintTitle(); }
      else if (msg.startsWith('notify:')) { const [t, b, p] = msg.slice(7).split('\u001f'); notify(t, b, p); }
    }
  };

  menu('מעבר לממשק הרגיל (בלשונית הזו)', () => { ses.classic = true; location.href = BASE + '/'; });

  /*__APP__*/
})();
