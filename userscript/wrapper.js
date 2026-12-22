/*
  מעטפת הסקריפט לטמפרמונקי. build-userscript.ps1 משבץ כאן את app/app.css ואת app/app.js.
  הסקריפט מחליף את כל דפי הפורום בממשק החדש (חוץ מלוח הניהול). מי שלא מעוניין בו מכבה את הסקריפט ב-Tampermonkey.
*/
(function () {
  'use strict';

  const BASE = '/forum';
  const CSS = /*__CSS__*/'';


  // לוח הניהול, ההתחברות עם Google וקבצים נשארים של הפורום; כל שאר הכתובות מוצגות בממשק
  const url = new URL(location.href);
  if (url.pathname !== BASE && !url.pathname.startsWith(BASE + '/')) return;
  if (/^\/forum\/(admin|api|auth|assets|uploads|plugins|socket\.io)(\/|$)/.test(url.pathname) || /\.(xml|json|webmanifest|js|css|png|jpe?g|gif|svg|ico|zip|pdf|exe|txt|rss)$/i.test(url.pathname)) return;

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
    post(msg) {
      if (msg.startsWith('badge:')) { badge = +msg.slice(6) || 0; paintTitle(); }
      else if (msg.startsWith('notify:')) { const [t, b, p] = msg.slice(7).split('\u001f'); notify(t, b, p); }
    }
  };

  /*__APP__*/
})();
