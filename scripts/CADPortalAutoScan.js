// ==UserScript==
// @name         Nifty CAD - Copy Job No + NEW/REV  ➜  CAD Portal Auto-Scan
// @namespace    hobrothers-cad
// @version      3.4
// @description  v3.4: version read even when "V2" and the iJewel link are separate messages; designer = board owner first; all versions on the same day = NEW. Nifty:shows Job No, NEW/REV + version, designer; Copy sends it to the CAD Portal. Portal: a single "Fill + Add" button in the Assign To card fills Bin (B-NEWCAD / B-CADREV) + Employee and adds the job, asks CONFIRM YES/NO before Carry Out, then asks PRICE CAD YES/NO (B-PRICECAD · Priti). v3.3: works without GM_* functions (e.g. when run from a loader) — the portal then reads the job from the clipboard that Nifty's Copy button filled.
// @match        https://hbusa.nifty.pm/*
// @match        https://cad.hobrothers.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addValueChangeListener
// ==/UserScript==

(function () {
  'use strict';

  const STORE_KEY = 'hb_last_job';
  const BIN = { NEW: 'B-NEWCAD', REV: 'B-CADREV' };
  // GM storage is only there when run directly by Tampermonkey with @grant.
  // Without it, Nifty → Portal goes through the clipboard instead.
  const HAS_GM = typeof GM_setValue === 'function' && typeof GM_getValue === 'function';

  /* ---------------- shared helpers ---------------- */
  function copy(text) {
    const fallback = () => {
      const t = document.createElement('textarea');
      t.value = text;
      document.body.appendChild(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    };
    if (navigator.clipboard) navigator.clipboard.writeText(text).catch(fallback);
    else fallback();
  }

  // "J088021 | REV V4 | Shibam Khanra"  →  job info
  function parseJobText(s) {
    const m = (s || '').trim().match(/^(J\d{5,7})\s*\|\s*(NEW|REV)(?:\s*(V\d{1,2}))?\s*(?:\|\s*(.+))?$/i);
    if (!m) return null;
    const by = (m[4] || '').trim();
    return { job: m[1].toUpperCase(), type: m[2].toUpperCase(), ver: (m[3] || '').toUpperCase(), by, board: by, text: s.trim() };
  }

  if (location.hostname === 'hbusa.nifty.pm') nifty();
  else if (location.hostname === 'cad.hobrothers.com') portal();

  /* =================================================================
     NIFTY SIDE
     version is read only from iJewel comments (e.g. "V1 https://ijewel3d…").
     File attachments like "J074544-V2.3dm" do not count as a version.
     ================================================================= */
  function nifty() {
    const BOX_ID = 'hb-jobcopy-box';

    function getJobNo() {
      const title = document.querySelector('.task-panel-title, .content-panel-title');
      if (!title) return null;
      const m = (title.innerText || '').match(/J\d{5,7}/i);
      return m ? m[0].toUpperCase() : null;
    }

    function getComments() {
      return [...document.querySelectorAll('.message')]
        .filter(m => !m.closest('.chat-panel-holder'))
        .map(m => {
          const user =
            m.querySelector('.message-username')?.innerText.trim() ||
            m.closest('.messages-group')?.querySelector('.message-username')?.innerText.trim() ||
            '';
          const body = m.querySelector('.message-body')?.innerText || '';
          const links = [...m.querySelectorAll('a')].map(a => a.href || '');
          const hasIjewel = /ijewel3d\.com/i.test(body) || links.some(h => /ijewel3d\.com/i.test(h));
          const isFile = links.some(h => /api\.nifty\.pm\/files\//i.test(h));
          const isActivity = m.classList.contains('discussion-activity-item');
          // day heading of the group this comment sits in ("Tuesday, December 8", "Today")
          const day = (m.closest('.discusison-day-group, .discussion-day-group')
            ?.querySelector(':scope > .discussion-item-divider')?.innerText || '').trim();
          return { user, body, hasIjewel, isFile, isActivity, day };
        });
    }

    // Highest "V<n>" in a list of comments, ignoring URLs and file names
    function maxVersion(list) {
      let maxV = 0;
      list.forEach(c => {
        const text = c.body
          .replace(/https?:\/\/\S+/gi, ' ')
          .replace(/\S+\.[a-z0-9]{2,5}\b/gi, ' ');
        (text.match(/\bV\s?(\d{1,2})(?!\d)/gi) || []).forEach(v => {
          const n = parseInt(v.replace(/\D/g, ''), 10);
          if (n > maxV) maxV = n;
        });
      });
      return maxV;
    }

    function getBoardDesigner() {
      const m = document.title.match(/^\s*CAD\s*-\s*(.+?)\s*(?:Tasks|Docs|Files|Overview|Messages|Discussion)?\s*\|/i);
      if (!m) return '';
      const name = m[1].trim();
      return /central/i.test(name) ? '' : name;
    }

    function analyse() {
      const job = getJobNo();
      if (!job) return null;
      const board = getBoardDesigner();
      const comments = getComments();
      // An iJewel link posted as its own message right after "V2" (same user)
      // is read together with that message, so the version is not lost.
      const ijewel = comments.map((c, i) => {
        if (!c.hasIjewel) return null;
        const p = comments[i - 1];
        return (p && !p.isActivity && !p.isFile && !p.hasIjewel && p.user === c.user)
          ? { ...c, body: p.body + '\n' + c.body } : c;
      }).filter(Boolean);
      if (!ijewel.length) {
        return { job, type: 'NEW', ver: '', by: board, board, text: `${job} | NEW${board ? ' | ' + board : ''}` };
      }
      let maxV = maxVersion(ijewel);
      if (!maxV) maxV = maxVersion(comments.filter(c => !c.isFile));
      const ver = maxV ? 'V' + maxV : '';
      // designer whose board the job is on comes first; iJewel poster only if no board
      const by = board || ijewel[ijewel.length - 1].user;
      // all iJewel versions (V1, V2 …) posted on the same day = still a NEW job
      const firstDay = ijewel[0].day, lastDay = ijewel[ijewel.length - 1].day;
      const sameDay = !!firstDay && firstDay === lastDay;
      if (maxV <= 1 || sameDay) {
        const text = `${job} | NEW${ver ? ' ' + ver : ''}${by ? ' | ' + by : ''}`;
        return { job, type: 'NEW', ver, by, board, text };
      }
      const text = `${job} | REV ${ver} | ${by}`.replace(/\s+\|/g, ' |').trim();
      return { job, type: 'REV', ver, by, board, text };
    }

    function send(info) {
      if (!HAS_GM) return; // clipboard copy is enough — the portal reads it
      try { GM_setValue(STORE_KEY, JSON.stringify({ ...info, ts: Date.now() })); } catch {}
    }

    const CLIP_SVG =
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-clipboard-copy">' +
      '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/>' +
      '<path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>' +
      '<path d="M16 4h2a2 2 0 0 1 2 2v4"/><path d="M21 14H11"/><path d="m15 10-4 4 4 4"/></svg>';

    const findShareBtn = () =>
      [...document.querySelectorAll('.task-panel-title button, .content-panel-title button')]
        .find(b => b.id !== BOX_ID && /share via portal/i.test(b.innerText || ''));

    function render() {
      const info = analyse();
      let btn = document.getElementById(BOX_ID);
      const share = findShareBtn();
      if (!info || !share) { if (btn) btn.remove(); return; }

      if (!btn || btn.previousElementSibling !== share) {
        if (btn) btn.remove();
        btn = share.cloneNode(true);
        btn.id = BOX_ID;
        btn.type = 'button';
        btn.classList.remove('ml-auto');
        btn.style.marginLeft = '0';
        ['aria-expanded', 'aria-haspopup', 'aria-controls', 'data-state', 'aria-label'].forEach(a => btn.removeAttribute(a));
        const oldSvg = btn.querySelector('svg');
        if (oldSvg) oldSvg.outerHTML = CLIP_SVG;
        const label = [...btn.querySelectorAll('span')].find(s => /share via portal/i.test(s.textContent));
        if (label) label.setAttribute('data-k', 'label');
        btn.addEventListener('click', e => {
          e.preventDefault();
          e.stopPropagation();
          const data = JSON.parse(btn.dataset.info);
          copy(data.text);
          send(data);
          setLabel(btn, '✔ Copied');
          setTimeout(() => setLabel(btn, btn.dataset.label), 1300);
        });
        share.after(btn);
      }
      if (btn.dataset.text !== info.text) {
        btn.dataset.text = info.text;
        btn.dataset.info = JSON.stringify(info);
        btn.dataset.label = `Copy · ${info.type}${info.ver ? ' ' + info.ver : ''}`;
        btn.title = `Copy "${info.text}" and send it to CAD Portal`;
        setLabel(btn, btn.dataset.label);
      }
    }

    function setLabel(btn, text) {
      const span = btn.querySelector('[data-k=label]');
      if (span) span.textContent = text;
    }

    let t;
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(render, 400); })
      .observe(document.body, { childList: true, subtree: true });
    render();
  }

  /* =================================================================
     CAD PORTAL SIDE
     ⚡ FILL + ADD → fill + BC check → CONFIRM (YES / NO) → Carry Out
       → PRICE CAD? YES / NO → YES: B-PRICECAD · PRITI → Carry Out
     Without GM storage the job is read from the clipboard on click.
     ================================================================= */
  function portal() {
    const BOX_ID = 'hb-autoscan-box';
    const LABEL = '⚡ FILL + ADD';
    const PRICE_BIN = 'B-PRICECAD';
    const PRICE_EMP = 'PRITI'; // BC code for Priti Singh
    const ASK_PRICE = true;    // true = ask PRICE CAD YES/NO · false = always do Price CAD automatically
    const DELAY = 3000;        // countdown before starting (ms) — only used when CONFIRM = false
    const CONFIRM = true;      // true = stop before Carry Out and ask YES / NO
    const C = { orange: '#e8590c', run: '#37515a', ok: '#15803d', bad: '#b91c1c', grey: '#8a9aa0', NEW: '#b45309', REV: '#1d4ed8' };
    const $ = s => document.querySelector(s);
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const norm = s => (s || '').toLowerCase().replace(/[^a-z]/g, '');

    let current = null;
    let busy = false;
    let counting = false;
    let countT, tickT, resetT;
    let confirmDone = null, confirmT;

    function setVal(el, v) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function findEmployee(name) {
      if (!name) return '';
      const opts = [...(document.getElementById('empList')?.options || [])];
      const n = norm(name);
      if (!n) return '';
      const exact = opts.filter(o => norm(o.label) === n || norm(o.value) === n);
      if (exact.length === 1) return exact[0].value;
      const words = name.toLowerCase().split(/[^a-z]+/).filter(Boolean);
      const wordsOf = o => (o.label || '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
      const byWords = opts.filter(o => {
        const lw = wordsOf(o);
        return words.every(w => lw.some(x => x.startsWith(w))) ||
               words.every(w => norm(o.value).includes(w));
      });
      if (byWords.length === 1) return byWords[0].value;
      const byPrefix = opts.filter(o => norm(o.label).startsWith(n) || norm(o.value).startsWith(n));
      return byPrefix.length === 1 ? byPrefix[0].value : '';
    }

    const resolveEmployee = info => findEmployee(info.by) || findEmployee(info.board) || '';
    const findCarryBtn = () =>
      [...document.querySelectorAll('button')].find(b => /carry\s*out/i.test(b.innerText || ''));
    const rowFor = job => [...document.querySelectorAll('.scan-row')].find(
      r => r.querySelector('.scan-no')?.innerText.trim().toUpperCase() === job
    );

    async function readClipboardJob() {
      try { return parseJobText(await navigator.clipboard.readText()); } catch { return null; }
    }

    async function openScanTab() {
      if ($('#scanJobIn') && $('#scanJobIn').offsetParent) return;
      const tab = [...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Job Scanning');
      if (tab) tab.click();
      for (let i = 0; i < 20 && !($('#scanJobIn') && $('#scanJobIn').offsetParent); i++) await sleep(150);
    }

    async function waitForRow(job, ms = 20000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const row = rowFor(job);
        if (row) {
          const chipEl = row.querySelector('.scan-chip');
          const chip = chipEl?.innerText || '';
          if (row.classList.contains('ok') || chipEl?.classList.contains('ok') ||
              chipEl?.classList.contains('staged') || /ready|in\s*bc/i.test(chip)) return { ok: true };
          if (/fail|not\s/i.test(chip) || /\b(fail|failed|err|bad)\b/.test(row.className) ||
              /\b(fail|failed|err|bad)\b/.test(chipEl?.className || '')) {
            return { ok: false, msg: row.querySelector('.scan-desc')?.innerText || chip || 'failed' };
          }
        }
        await sleep(250);
      }
      return { ok: false, msg: 'timed out waiting for BC lookup' };
    }

    const panelOn = () => !!document.getElementById('scanPanel')?.classList.contains('on');

    async function resetBatch() {
      if (!panelOn()) return;
      const next = [...document.querySelectorAll('button')].find(
        b => b.offsetParent && /next\s*batch/i.test(b.innerText || '')
      );
      if (next) next.click();
      for (let i = 0; i < 20 && panelOn(); i++) await sleep(150);
      await sleep(200);
    }

    async function addJob(job, bin, code, step) {
      await openScanTab();
      await resetBatch();
      const res = $('#scanRes'), emp = $('#scanEmp'), scan = $('#scanJobIn');
      if (!res || !emp || !scan) throw new Error('Scan console not found on page');

      step('FILLING…', 15);
      const binBtn = document.querySelector(`button[data-value="${bin}"]`);
      if (binBtn) binBtn.click();
      setVal(res, bin);
      await sleep(200);
      setVal(emp, code);

      document.querySelectorAll('.scan-row .scan-rm').forEach(b => b.click());
      await sleep(200);

      step('ADDING…', 30);
      setVal(scan, job);
      const addBtn = [...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Add');
      if (addBtn) addBtn.click();
      else scan.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      step('CHECKING BC…', 50);
      const r = await waitForRow(job);
      if (!r.ok) throw new Error(`${job}: ${r.msg}`);
      if (res.value !== bin) setVal(res, bin);
      if (emp.value !== code) setVal(emp, code);
    }

    async function carryOut(job, step) {
      const carry = document.getElementById('btnCarry') || findCarryBtn();
      if (!carry) throw new Error('Carry Out Assignment button not found');
      for (let i = 0; i < 40 && carry.disabled; i++) await sleep(150);
      if (carry.disabled) throw new Error(`${job}: Carry Out button stayed disabled`);
      step('CARRYING OUT…', 75);
      carry.click();

      const end = Date.now() + 30000;
      while (Date.now() < end) {
        if (panelOn()) {
          const title = document.getElementById('scanTitle')?.innerText || '';
          const items = document.getElementById('scanItems')?.innerText || '';
          if (/carried\s*out/i.test(title) && items.toUpperCase().includes(job)) { await sleep(300); return; }
          if (/\b(fail(ed|ure)?|error|could not|cannot)\b/i.test(title)) throw new Error(`${job}: ${title} ${items}`.trim());
        }
        await sleep(250);
      }
      throw new Error(`${job}: no confirmation from Business Central`);
    }

    /* ---------------- UI ---------------- */
    const el = k => document.querySelector(`#${BOX_ID} [data-k=${k}]`);

    function mode(m) { // 'fill' | 'count' | 'ask' | 'confirm'
      if (!el('row')) return;
      el('row').style.display = (m === 'ask' || m === 'confirm') ? 'none' : 'flex';
      el('cancel').style.display = m === 'count' ? 'block' : 'none';
      el('ask').style.display = m === 'ask' ? 'flex' : 'none';
      el('confirm').style.display = m === 'confirm' ? 'block' : 'none';
    }

    function askConfirm(job, prefix) {
      return new Promise(resolve => {
        const refresh = () => {
          const t = el('ctext'), yes = el('cyes');
          if (!t || !yes) return;
          const bin = $('#scanRes')?.value || '';
          const emp = $('#scanEmp')?.value || '';
          t.textContent = '';
          const add = (x, css) => { const s = document.createElement('span'); s.textContent = x; if (css) s.style.cssText = css; t.appendChild(s); };
          add(`${prefix}CHECK:  `, `color:${C.grey}`);
          add(job, 'font-weight:700');
          add('  →  ');
          add(bin || 'NO BIN', bin ? 'font-weight:700' : `font-weight:700;color:${C.bad}`);
          add('  /  ');
          add(emp || 'NO EMPLOYEE', emp ? 'font-weight:700' : `font-weight:700;color:${C.bad}`);
          const ok = !!(bin && emp);
          yes.disabled = !ok;
          yes.style.opacity = ok ? '1' : '.45';
          yes.style.cursor = ok ? 'pointer' : 'not-allowed';
        };
        confirmDone = ok => { clearInterval(confirmT); confirmDone = null; resolve(ok); };
        refresh();
        confirmT = setInterval(refresh, 400);
        mode('confirm');
      });
    }

    function setBtn(text, bg) {
      const b = el('fill');
      if (!b) return;
      el('label').textContent = text;
      b.style.background = b.style.borderColor = bg;
    }

    function setBar(pct, ms) {
      const bar = el('bar');
      if (!bar) return;
      bar.style.transition = 'none';
      if (ms) { void bar.offsetWidth; bar.style.transition = `width ${ms}ms linear`; }
      else { void bar.offsetWidth; bar.style.transition = 'width .35s ease'; }
      bar.style.width = pct + '%';
    }

    function idle(delay) {
      clearTimeout(resetT);
      resetT = setTimeout(() => {
        if (busy || counting) return;
        mode('fill');
        setBtn(LABEL, C.orange);
        el('bar').style.transition = 'none';
        el('bar').style.width = '0%';
        show(current);
      }, delay || 0);
    }

    function result(text, bg, tip) {
      mode('fill');
      setBtn(text, bg);
      setBar(100);
      if (tip) el('fill').title = tip;
      idle(3000);
    }

    function renderInfo(info, note) {
      const box = el('info');
      if (!box) return;
      box.textContent = '';
      if (!info) {
        box.textContent = HAS_GM ? 'No job yet — click Copy in Nifty' : 'Click Copy in Nifty, then ⚡ FILL + ADD (reads clipboard)';
        box.style.color = C.grey;
        return;
      }
      box.style.color = '#37515a';
      const add = (t, css) => { const s = document.createElement('span'); s.textContent = t; if (css) s.style.cssText = css; box.appendChild(s); };
      const code = resolveEmployee(info);
      add(info.job, 'font-weight:700');
      add(' · ');
      add(`${info.type}${info.ver ? ' ' + info.ver : ''}`, `font-weight:700;color:${C[info.type]}`);
      if (info.by || info.board) add(' · ' + (info.by || info.board));
      add(`  →  ${BIN[info.type]} / `, `color:${C.grey}`);
      add(code || 'employee not matched', code ? `color:${C.grey}` : `color:${C.bad};font-weight:700`);
      if (note) add('  ' + note, `color:${C.grey}`);
    }

    /* ---------------- flow ---------------- */
    function startCountdown() {
      const info = current;
      if (busy || counting || !info) return;
      counting = true;
      clearTimeout(resetT);
      mode('count');
      setBtn('', C.orange);
      setBar(0);
      setBar(100, DELAY);
      let left = Math.round(DELAY / 1000);
      const lbl = () => el('label') && (el('label').textContent = `STARTING ${info.job} IN ${left}…`);
      lbl();
      tickT = setInterval(() => { left--; if (left > 0) lbl(); }, 1000);
      countT = setTimeout(() => { stopCountdown(); run(info); }, DELAY);
    }

    function stopCountdown() {
      counting = false;
      clearTimeout(countT);
      clearInterval(tickT);
    }

    function cancel() {
      if (!counting) return;
      stopCountdown();
      mode('fill');
      setBtn('CANCELLED', C.grey);
      setBar(0);
      idle(1500);
    }

    const stepFn = prefix => (text, pct) => { setBtn(prefix + text, C.run); setBar(pct); };

    async function run(info) {
      if (busy || !info) return;
      busy = true;
      mode('fill');
      let carried = false;
      try {
        const step = stepFn('');
        await addJob(info.job, BIN[info.type], resolveEmployee(info), step);
        if (CONFIRM && !(await askConfirm(info.job, ''))) { notCarried(); return; }
        mode('fill');
        await carryOut(info.job, step);
        step('✓ ASSIGNED', 100);
        setBtn(`✓ ${info.job} → ${BIN[info.type]}`, C.ok);
        carried = true;
      } catch (e) {
        result('✕ FAILED — hover for reason', C.bad, e.message);
      } finally {
        busy = false;
      }
      if (!carried) return;
      await sleep(900);
      if (ASK_PRICE) askPrice(info.job);
      else priceCad(info.job);
    }

    function notCarried() {
      document.querySelectorAll('.scan-row .scan-rm').forEach(b => b.click());
      result('✕ NOT CARRIED OUT', C.grey);
    }

    function askPrice(job) {
      el('ask').dataset.job = job;
      el('yes').textContent = `PRICE CAD → PRITI — YES`;
      el('yes').title = `${job} → ${PRICE_BIN} · ${PRICE_EMP}, then Carry Out`;
      mode('ask');
    }

    async function priceCad(job) {
      if (busy) return;
      busy = true;
      mode('fill');
      try {
        const step = stepFn('PRICE · ');
        const code = [...(document.getElementById('empList')?.options || [])].some(o => o.value === PRICE_EMP)
          ? PRICE_EMP : findEmployee(PRICE_EMP);
        if (!code) throw new Error(`"${PRICE_EMP}" not found in BC employee list`);
        await addJob(job, PRICE_BIN, code, step);
        if (CONFIRM && !(await askConfirm(job, 'PRICE · '))) { busy = false; notCarried(); return; }
        mode('fill');
        await carryOut(job, step);
        busy = false;
        result(`✓ ${job} → ${PRICE_BIN} · PRITI`, C.ok);
      } catch (e) {
        busy = false;
        result('✕ PRICE FAILED — hover for reason', C.bad, e.message);
      }
    }

    function ensureBox() {
      let box = document.getElementById(BOX_ID);
      const card = document.getElementById('scard1');
      if (box && card && card.contains(box)) return box;
      if (!card) return null;
      if (box) box.remove();

      const css = bg =>
        `cursor:pointer;border:1px solid ${bg};border-radius:7px;height:34px;background:${bg};color:#fff;` +
        'font:700 11px Outfit,sans-serif;letter-spacing:.04em';
      box = document.createElement('div');
      box.id = BOX_ID;
      box.style.cssText = 'margin:10px 0 12px';
      box.innerHTML =
        '<div data-k="row" style="display:flex;gap:6px">' +
          `<button type="button" data-k="fill" style="position:relative;overflow:hidden;flex:1;${css(C.orange)};transition:background .25s">` +
            '<span data-k="bar" style="position:absolute;left:0;top:0;bottom:0;width:0;background:rgba(255,255,255,.28);pointer-events:none"></span>' +
            `<span data-k="label" style="position:relative">${LABEL}</span>` +
          '</button>' +
          `<button type="button" data-k="cancel" style="display:none;width:88px;${css('#fff')};color:${C.bad};border-color:${C.bad}">✕ CANCEL</button>` +
        '</div>' +
        '<div data-k="ask" style="display:none;gap:6px">' +
          `<button type="button" data-k="yes" style="flex:2;${css(C.ok)}">PRICE CAD — YES</button>` +
          `<button type="button" data-k="no" style="flex:1;${css(C.grey)}">NO</button>` +
        '</div>' +
        '<div data-k="confirm" style="display:none;border:1px solid #f0c36d;background:#fff8e6;border-radius:7px;padding:6px">' +
          '<div data-k="ctext" style="font:500 12px/1.4 Outfit,system-ui,sans-serif;color:#37515a;margin:0 2px 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></div>' +
          '<div style="display:flex;gap:6px">' +
            `<button type="button" data-k="cyes" style="flex:2;${css(C.ok)}">✓ YES — CARRY OUT</button>` +
            `<button type="button" data-k="cno" style="flex:1;${css(C.bad)}">✕ NO</button>` +
          '</div>' +
        '</div>' +
        '<div data-k="info" style="margin-top:5px;font:500 11px/1.35 Outfit,system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></div>';

      const header = card.querySelector('.ch');
      if (header && header.nextSibling) card.insertBefore(box, header.nextSibling);
      else card.prepend(box);

      box.querySelector('[data-k=fill]').onclick = async () => {
        if (busy || counting) return;
        if (!HAS_GM) {
          const info = await readClipboardJob();
          if (!info) { result('✕ CLICK COPY IN NIFTY FIRST', C.bad, 'Clipboard has no "J…… | NEW/REV" text'); return; }
          show(info);
        }
        if (!current) return;
        if (CONFIRM) run(current); else startCountdown();
      };
      box.querySelector('[data-k=cyes]').onclick = () => { if (confirmDone && !el('cyes').disabled) confirmDone(true); };
      box.querySelector('[data-k=cno]').onclick = () => { if (confirmDone) confirmDone(false); };
      box.querySelector('[data-k=cancel]').onclick = cancel;
      box.querySelector('[data-k=yes]').onclick = () => priceCad(el('ask').dataset.job);
      box.querySelector('[data-k=no]').onclick = () => { mode('fill'); setBtn(LABEL, C.orange); setBar(0); show(current); };
      if (confirmDone) setTimeout(() => mode('confirm'), 0);
      return box;
    }

    function show(info) {
      current = info;
      const box = ensureBox();
      if (!box) return;
      renderInfo(info);
      if (busy || counting) return;
      const btn = el('fill');
      const usable = !!info || !HAS_GM;
      btn.disabled = !usable;
      btn.style.opacity = usable ? '1' : '.5';
      btn.title = info
        ? (CONFIRM ? `${info.text}\nClick to fill — you confirm YES before Carry Out` : `${info.text}\nClick, then you have ${DELAY / 1000} sec to cancel`)
        : (HAS_GM ? 'No job yet — click Copy in Nifty' : 'Click Copy in Nifty first — this reads the job from the clipboard');
    }

    const load = () => {
      if (!HAS_GM) return null;
      try { return JSON.parse(GM_getValue(STORE_KEY, 'null')); } catch { return null; }
    };
    show(load());
    if (HAS_GM && typeof GM_addValueChangeListener === 'function') {
      GM_addValueChangeListener(STORE_KEY, (k, o, n) => {
        try {
          if (counting) cancel();
          if (confirmDone) confirmDone(false);
          show(JSON.parse(n));
        } catch {}
      });
    }
    let rt;
    new MutationObserver(() => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        const box = document.getElementById(BOX_ID);
        const card = document.getElementById('scard1');
        if (card && (!box || !card.contains(box))) show(current);
      }, 300);
    }).observe(document.body, { childList: true, subtree: true });
    setTimeout(() => show(current), 2500);
  }
})();
