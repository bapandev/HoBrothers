// ==UserScript==
// @name         Nifty – iJewel Open Folder / Copy / Compare
// @namespace    hobrothers.cad
// @version      4.0
// @description  Adds Open Folder, Copy Link and Compare-with-previous buttons under every iJewel3D link in Nifty comments. Open Folder searches the job number in iJewel3D and opens that folder in a new tab.
// @match        https://hbusa.nifty.pm/*
// @match        https://ijewel3d.com/customdesign/*
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  // =====================================================================
  //  PART 1 – runs on iJewel3D: auto-open the folder matching the job no.
  // =====================================================================
  if (location.hostname === 'ijewel3d.com') {
    const params = new URLSearchParams(location.search);
    const job = (params.get('ijjob') || '').toUpperCase();
    if (!job) return;

    // clean the helper param out of the address bar
    params.delete('ijjob');
    history.replaceState(history.state, '', location.pathname + (params.toString() ? '?' + params : ''));

    let tries = 0;
    const timer = setInterval(() => {
      tries++;
      const folder = [...document.querySelectorAll('.ij-fold')].find(el => {
        const nm = el.querySelector('.nm') || el;
        return nm.textContent.trim().toUpperCase() === job;
      });
      if (folder) {
        clearInterval(timer);
        folder.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));   // iJewel opens folders on double-click
      } else if (tries > 40) {           // ~20 s – give up, leave the search results visible
        clearInterval(timer);
      }
    }, 500);
    return;
  }

  // =====================================================================
  //  PART 2 – runs on Nifty: buttons under every iJewel link
  // =====================================================================
  if (window.__ijInlineLoaded) return;
  window.__ijInlineLoaded = true;

  const st = document.createElement('style');
  st.textContent = `
  .ijBar{display:flex;gap:6px;margin:4px 0 6px}
  .ijBar button{font:600 11px system-ui;padding:3px 9px;border-radius:5px;border:0;cursor:pointer;color:#fff;line-height:16px}
  .ijBar .f{background:#d97706}.ijBar .c{background:#4b5563}.ijBar .p{background:#7c3aed}
  .ijBar button:hover{filter:brightness(1.15)}`;
  document.head.appendChild(st);

  const clean = h => h.split('#')[0];

  // All iJewel links in the open task, sorted by version (V1, V2, ...)
  function getLinks() {
    const seen = new Map();
    [...document.querySelectorAll('a[href*="ijewel3d.com"]')]
      .filter(a => a.offsetParent !== null)
      .forEach((a, i) => {
        const href = clean(a.href);
        if (seen.has(href)) return;
        const block = a.closest('.nifty-md, p') || a.parentElement;
        const m = (block ? block.textContent : '').replace(href, ' ').match(/\bV\s*-?\s*(\d+)\b/i);
        seen.set(href, { href, ver: m ? +m[1] : null, order: i });
      });
    const list = [...seen.values()];
    list.forEach((l, i) => { if (l.ver == null) l.ver = i + 1; });
    return list.sort((a, b) => a.ver - b.ver || a.order - b.order);
  }

  function getJob(nearEl) {
    // prefer a job number written next to the link, else the last one on the page
    const block = nearEl && (nearEl.closest('.nifty-md, p') || nearEl.parentElement);
    const near = block && block.textContent.match(/\bJ\d{6}\b/i);
    if (near) return near[0].toUpperCase();
    const m = document.body.innerText.match(/\bJ\d{6}\b/g);
    return m ? m[m.length - 1].toUpperCase() : '';
  }

  function openFolder(job) {
    const url = 'https://ijewel3d.com/customdesign/folders?search=' + encodeURIComponent(job) +
                '&ijjob=' + encodeURIComponent(job);
    window.open(url, '_blank');
  }

  // ---------- separate window for Compare ----------
  function openWindow(links, rightIdx, leftIdx) {
    const job = getJob();
    const w = window.open('', 'ijCompare', `width=${screen.availWidth},height=${screen.availHeight},left=0,top=0`);
    if (!w) { alert('Please allow pop-ups for hbusa.nifty.pm'); return; }
    const d = w.document;
    d.open();
    d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${job} – iJewel Compare</title></head>
      <body style="margin:0;height:100vh;display:flex;flex-direction:column;background:#111827;font:13px system-ui;color:#e5e7eb">
      <div id="bar" style="display:flex;gap:10px;align-items:center;padding:8px 12px;background:#1f2937">
        <b style="font-size:15px">${job}</b><span>Compare versions</span></div>
      <div id="panes" style="flex:1;display:flex;gap:4px;padding:4px;min-height:0"></div></body></html>`);
    d.close();

    const btnStyle = 'background:#374151;color:#fff;border:1px solid #4b5563;border-radius:6px;padding:5px 8px;font:13px system-ui;cursor:pointer';
    const panes = d.getElementById('panes');
    const sides = {};

    function makePane(side, color, title) {
      const p = d.createElement('div');
      p.style.cssText = 'flex:1;display:flex;flex-direction:column;min-width:0;border-radius:6px;overflow:hidden';
      const head = d.createElement('div');
      head.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 10px;background:#273244';
      const tag = d.createElement('span');
      tag.textContent = title;
      tag.style.cssText = `font-weight:700;padding:2px 8px;border-radius:10px;background:${color}`;
      const sel = d.createElement('select');
      sel.style.cssText = btnStyle;
      links.forEach((l, i) => { const o = d.createElement('option'); o.value = i; o.textContent = 'V' + l.ver; sel.appendChild(o); });
      const a = d.createElement('a');
      a.target = '_blank'; a.textContent = 'Open in new tab ↗';
      a.style.cssText = 'color:#93c5fd;margin-left:auto;text-decoration:none';
      const f = d.createElement('iframe');
      f.setAttribute('allow', 'fullscreen; xr-spatial-tracking'); f.allowFullscreen = true;
      f.style.cssText = 'flex:1;border:0;width:100%;background:#fff';
      head.append(tag, sel, a); p.append(head, f); panes.appendChild(p);
      sides[side] = { sel, a, f };
      sel.onchange = () => set(side, +sel.value);
    }
    function set(side, idx) {
      const s = sides[side], l = links[idx];
      s.sel.value = idx; s.f.src = l.href; s.a.href = l.href;
    }

    makePane('left', '#b45309', 'PREVIOUS');
    makePane('right', '#047857', 'CURRENT');
    set('right', rightIdx);
    set('left', leftIdx);
    const sw = d.createElement('button');
    sw.textContent = '⇄ Swap'; sw.style.cssText = btnStyle;
    sw.onclick = () => { const L = +sides.left.sel.value, R = +sides.right.sel.value; set('left', R); set('right', L); };
    d.getElementById('bar').appendChild(sw);
    w.focus();
  }

  // ---------- 3 small buttons under every link ----------
  function addButtons() {
    document.querySelectorAll('a[href*="ijewel3d.com"]:not([data-ij-done])').forEach(a => {
      if (a.offsetParent === null) return;                 // hidden copy – check again later
      a.setAttribute('data-ij-done', '1');
      if (a.closest('[contenteditable="true"]')) return;   // skip the comment editor box
      const host = a.closest('p') || a;
      if (host.nextElementSibling && host.nextElementSibling.classList.contains('ijBar')) return;
      const href = clean(a.href);
      const bar = document.createElement('div');
      bar.className = 'ijBar';
      bar.innerHTML = '<button class="f">📂 Open folder</button><button class="c">📋 Copy link</button><button class="p">⇆ Compare prev</button>';
      const stop = e => { e.preventDefault(); e.stopPropagation(); };

      bar.querySelector('.f').onclick = e => {
        stop(e);
        const b = e.currentTarget;
        const job = getJob(a);
        if (!job) { b.textContent = 'No job no. found'; setTimeout(() => (b.textContent = '📂 Open folder'), 1500); return; }
        openFolder(job);
      };
      bar.querySelector('.c').onclick = e => {
        stop(e);
        const b = e.currentTarget;
        navigator.clipboard.writeText(href).then(() => {
          b.textContent = '✔ Copied'; setTimeout(() => (b.textContent = '📋 Copy link'), 1500);
        });
      };
      bar.querySelector('.p').onclick = e => {
        stop(e);
        const b = e.currentTarget;
        const links = getLinks(); const i = links.findIndex(l => l.href === href);
        if (i <= 0) { b.textContent = 'No previous version'; setTimeout(() => (b.textContent = '⇆ Compare prev'), 1500); return; }
        openWindow(links, i, i - 1);
      };
      host.insertAdjacentElement('afterend', bar);
    });
  }

  // light polling instead of a MutationObserver (avoids feedback loops with Nifty's editor)
  addButtons();
  setInterval(addButtons, 1500);
})();
