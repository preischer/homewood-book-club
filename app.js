import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc, onSnapshot, runTransaction } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './config.js';
import { seedClub } from './seed.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const VIEWS = ['now','next','meetings','shelf','members','goodreads'];
const blank = () => ({name: '', members: {}, books: [], meetings: [], polls: [], settings: {anonVotes: false, rotation: [], skip: [], turn: ''}});
// Club data is written by members' browsers, so clean it on the way in: IDs may only hold safe characters
// (they go into HTML attributes) and numbers must be numbers. Together with the page's Content-Security-Policy,
// this stops a bad value in the database from running code in anyone's browser.
const safeId = v => String(v ?? '').replace(/[^\w-]/g, '_').slice(0, 128);
const num = v => (Number.isFinite(+v) ? +v : 0);
function scrub(x, key) {
  if (Array.isArray(x)) return x.map(v => scrub(v, key));
  if (x && typeof x === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(x)) {
      const sk = (key === 'members' || key === 'votes' || key === 'progress' || key === 'ratings' || key === 'rsvp') ? safeId(k) : k;
      o[sk] = (key === 'progress' || key === 'ratings') ? num(v) : scrub(v, k);
    }
    return o;
  }
  if (['id', 'by', 'who', 'turn', 'book', 'bookId'].includes(key) || key === 'rotation' || key === 'skip') return typeof x === 'string' ? safeId(x) : x;
  if (['page', 'pages', 'at', 'addedAt', 'finishedAt', 'startedAt'].includes(key)) return num(x);
  return x;
}
const normalize = raw => { const d = scrub(raw || {}); return ({name: d?.name || '', members: d?.members || {}, books: Array.isArray(d?.books) ? d.books : [], meetings: Array.isArray(d?.meetings) ? d.meetings : [], polls: Array.isArray(d?.polls) ? d.polls : [],
  settings: {anonVotes: !!d?.settings?.anonVotes, rotation: d?.settings?.rotation || [], skip: d?.settings?.skip || [], turn: d?.settings?.turn || ''}}); };
const S = {d: blank(), uid: null, imp: [], edit: null, unsub: null, joining: false, open: new Set(), showAll: false};

/* ---------- gate ---------- */
function gate(msg, {signIn = false, out = false} = {}) {
  $('#gate').hidden = false; $('#app').hidden = true;
  $('#gateMsg').textContent = msg;
  $('#gateSignIn').hidden = !signIn; $('#gateOut').hidden = !out;
}

if (String(firebaseConfig.apiKey).startsWith('PASTE')) {
  gate('This page is not connected to its Firebase project yet. Fill in config.js (see the README).');
  throw new Error('config.js not filled in');
}
const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
const db = getFirestore(fb);
const clubRef = doc(db, 'club', 'main');
const provider = new GoogleAuthProvider();
provider.setCustomParameters({prompt: 'select_account'});

$('#signInBtn').addEventListener('click', async () => {
  try { await signInWithPopup(auth, provider); }
  catch (e) {
    if (e?.code === 'auth/popup-closed-by-user' || e?.code === 'auth/cancelled-popup-request') return;
    gate(e?.code === 'auth/popup-blocked' ? 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.'
      : e?.code === 'auth/unauthorized-domain' ? "This web address isn't on the Firebase project's authorized domains yet (see the README)."
      : "Sign-in didn't finish. Try again.", {signIn: true});
  }
});

onAuthStateChanged(auth, async u => {
  if (S.unsub) { S.unsub(); S.unsub = null; }
  if (!u) { S.uid = null; gate('Sign in with the Google account the organizer added to the club.', {signIn: true}); return; }
  gate('Checking the member list…');
  const email = String(u.email || '').toLowerCase();
  let ok = false;
  try { ok = !!email && (await getDoc(doc(db, 'allowed', email))).exists(); } catch (e) { ok = false; }
  if (!ok) { gate(`${email || 'This account'} isn't on the club's member list. Ask the organizer to add it, or sign in with a different Google account.`, {out: true}); return; }
  S.uid = u.uid; S.joinEmail = email; S.joinName = (u.displayName || email.split('@')[0]).split(' ')[0];
  $('#gate').hidden = true; $('#app').hidden = false;
  render();
  S.unsub = onSnapshot(clubRef, snap => { S.d = normalize(snap.data()); note(''); render(); ensureMe(); },
    () => note("Lost the connection to the club record. Reload the page to try again."));
});

function ensureMe() {
  // Members keep their address on the club record so the reminder script knows who hasn't answered.
  if (!S.uid || S.d.members[S.uid]?.email === S.joinEmail || S.joining) return;
  S.joining = true; const uid = S.uid, name = S.joinName, email = S.joinEmail, at = Date.now();
  mutate(d => { const m = d.members[uid]; d.members[uid] = {name: m?.name || name, joined: m?.joined || at, email}; }).finally(() => S.joining = false);
}

/* Every change runs as a transaction on the one club document, so two people voting at once both count. */
async function mutate(fn, okMsg) {
  const local = structuredClone(S.d); fn(local); S.d = local; render();
  try {
    await runTransaction(db, async tx => {
      const s = await tx.get(clubRef); const d = normalize(s.exists() ? s.data() : seedClub()); fn(d); tx.set(clubRef, d);
    });
    if (okMsg) toast(okMsg);
  } catch (e) {
    toast(e?.code === 'permission-denied' ? "You don't have access to change this." : "That didn't save. Check your connection and try again.");
  }
}

/* ---------- helpers ---------- */
const nid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const on = o => Object.entries(o || {}).filter(([, v]) => v);
const hue = t => { let h = 0; for (const ch of String(t)) h = (h*31 + ch.charCodeAt(0)) >>> 0; return h % 5 + 1; };
const cover = (b, cls='') => `<div class="cover c${hue(b.title)} ${cls}" aria-hidden="true"><span class="ct">${esc(b.title)}</span><span class="ca">${esc(b.author||'')}</span></div>`;
const grUrl = b => b.grId ? `https://www.goodreads.com/book/show/${encodeURIComponent(b.grId)}` : `https://www.goodreads.com/search?q=${encodeURIComponent((b.title||'')+' '+(b.author||''))}`;
const grLinks = b => `<a href="${grUrl(b)}" target="_blank" rel="noopener">${b.grId?'Goodreads page':'Find on Goodreads'}</a>` + (b.grId ? ` · <a href="https://www.goodreads.com/review/edit/${encodeURIComponent(b.grId)}" target="_blank" rel="noopener">Rate or review there</a>` : '');
const members = () => Object.entries(S.d.members).map(([id, m]) => ({id, ...m})).sort((a, b) => (a.joined||0) - (b.joined||0));
const nameOf = id => S.d.members[id]?.name || 'Former member';
const names = ids => ids.map(nameOf).map(esc).join(', ');
const toDate = s => { const [y,m,d] = String(s).split('-').map(Number); return new Date(y, m-1, d); };
const today = () => { const d = new Date(); d.setHours(0,0,0,0); return d; };
const daysTo = s => Math.round((toDate(s) - today()) / 864e5);
const fmtDate = s => toDate(s).toLocaleDateString(undefined, {weekday:'long', month:'long', day:'numeric'});
const fmtShort = s => toDate(s).toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric'});
const fmtTime = t => { const [h, m] = String(t).split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, {hour:'numeric', minute:'2-digit'}); };
const stamp = s => toDate(s).toLocaleDateString(undefined, {month:'short', day:'numeric'});
const meta = b => [b.author, b.pages ? b.pages + ' pages' : ''].filter(Boolean).map(esc).join(' · ');
const find = (d, id) => d.books.find(b => b.id === id);
const book = id => find(S.d, id);
const current = () => S.d.books.find(b => b.status === 'current');
const nextMeeting = () => S.d.meetings.filter(m => m.date && daysTo(m.date) >= 0).sort((a,b) => a.date.localeCompare(b.date))[0];
function parseGr(url) {
  const m = String(url).match(/goodreads\.com\/book\/show\/(\d+)[-.]?([^?#/]*)/i);
  if (!m) return null;
  let slug = m[2] || ''; try { slug = decodeURIComponent(slug); } catch (e) {}
  return {grId: m[1], title: slug.replace(/[-_]+/g, ' ').trim().replace(/\b\w/g, c => c.toUpperCase())};
}
function parseCSV(t) {
  const rows = []; let r = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i+1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { r.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i+1] === '\n') i++; r.push(f); f = ''; if (r.length > 1 || r[0]) rows.push(r); r = []; }
    else f += c;
  }
  if (f || r.length) { r.push(f); rows.push(r); }
  return rows;
}
function parseGoodreads(text) {
  const rows = parseCSV(text.replace(/^﻿/, ''));
  if (!rows.length) return [];
  const h = rows[0].map(x => x.trim()), col = n => h.indexOf(n);
  const ix = {id:col('Book Id'), t:col('Title'), a:col('Author'), p:col('Number of Pages'), s:col('Exclusive Shelf'), my:col('My Rating')};
  if (ix.t < 0) return [];
  return rows.slice(1).map(r => ({
    grId: (r[ix.id]||'').trim(), title: (r[ix.t]||'').trim(), author: (r[ix.a]||'').trim(),
    pages: parseInt(r[ix.p], 10) || 0, shelf: (r[ix.s]||'').trim() || 'unshelved', my: parseInt(r[ix.my], 10) || 0
  })).filter(b => b.title);
}
function calUrl(m) {
  const bk = book(m.bookId), p = n => String(n).padStart(2, '0'), ymd = d => d.getFullYear() + p(d.getMonth()+1) + p(d.getDate());
  const d = toDate(m.date); let dates;
  if (m.time) { const [h, mi] = m.time.split(':').map(Number), s = new Date(d); s.setHours(h, mi); const e = new Date(s.getTime() + 2*36e5), t = x => ymd(x) + 'T' + p(x.getHours()) + p(x.getMinutes()) + '00'; dates = t(s) + '/' + t(e); }
  else { const e = new Date(d); e.setDate(e.getDate() + 1); dates = ymd(d) + '/' + ymd(e); }
  const q = new URLSearchParams({action:'TEMPLATE', text: (S.d.name || 'Book club') + (bk ? ': ' + bk.title : ''), dates, details: m.notes || '', location: m.place || ''});
  return 'https://calendar.google.com/calendar/render?' + q;
}
function inviteText(m) {
  const bk = book(m.bookId);
  return [(S.d.name || 'Book club') + ' meets ' + fmtDate(m.date) + (m.time ? ' at ' + fmtTime(m.time) : '') + (m.place ? ', ' + m.place : '') + '.',
    bk ? "We're discussing " + bk.title + (bk.author ? ' by ' + bk.author : '') + '.' : '', m.notes || '', 'RSVP on the club page: ' + location.origin + location.pathname + '#meetings'].filter(Boolean).join('\n');
}
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 4000); }
function note(msg) { const n = $('#notice'); n.textContent = msg; n.hidden = !msg; }

/* ---------- rendering ---------- */
function route() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'now';
  for (const n of VIEWS) $('#v-' + n).hidden = n !== v;
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + v));
}

function renderNow() {
  const b = current(), m = nextMeeting();
  $('#progBlock').hidden = $('#qBlock').hidden = !b;
  const slip = m ? `<div class="slip"><span class="label">Next meeting</span><span class="stampdate">${esc(stamp(m.date))}</span>
      <span>${esc(fmtDate(m.date))}${m.time ? ' at ' + esc(fmtTime(m.time)) : ''}</span>${m.place ? `<span>${esc(m.place)}</span>` : ''}
      <span>${daysTo(m.date) === 0 ? 'Today' : daysTo(m.date) === 1 ? 'Tomorrow' : daysTo(m.date) + ' days left'}</span>
      <a href="#meetings">RSVP and details</a></div>`
    : `<div class="slip"><span class="label">Next meeting</span><span>Nothing scheduled.</span><a href="#meetings">Schedule one</a></div>`;
  if (!b) {
    $('#nowBox').innerHTML = `<div class="current"><div class="info"><h2>Nothing on the desk yet</h2>
      <p class="muted">Nominate books under <a href="#next">Up next</a>, vote, then choose Start reading on the winner. You can also pull candidates from your <a href="#goodreads">Goodreads shelves</a>.</p></div>${slip}</div>`;
    return;
  }
  $('#nowBox').innerHTML = `<div class="current">${cover(b)}
    <div class="info"><span class="label">Now reading</span><h2>${esc(b.title)}</h2><p class="muted">${meta(b)}</p>
      <p class="small">${grLinks(b)} · <button class="link" data-act="edit-book" data-id="${b.id}">Edit</button></p>
      <div class="row"><button data-act="finish" data-id="${b.id}">Mark finished</button><button class="link" data-act="unstart" data-id="${b.id}">Move back to nominations</button></div>
    </div>${slip}</div>`;
  const mine = b.progress?.[S.uid], inp = $('#progInput');
  if (document.activeElement !== inp) inp.value = mine ?? '';
  if (b.pages) inp.max = b.pages; else inp.removeAttribute('max');
  const d = m ? Math.max(daysTo(m.date), 1) : 0, left = b.pages - (mine || 0);
  $('#paceLine').textContent = b.pages && m ? (left > 0 ? `${Math.ceil(left / d)} pages a day gets you there` : 'You finished') : '';
  const rows = members().map(x => [x, b.progress?.[x.id] || 0]).sort((a, c) => c[1] - a[1]);
  $('#progList').innerHTML = rows.map(([x, p]) => {
    const pct = b.pages ? Math.min(100, Math.round(p / b.pages * 100)) : 0;
    return `<div class="prog"><span>${esc(x.name)}${x.id === S.uid ? ' (you)' : ''}</span><div class="bar"><i style="width:${pct}%"></i></div><span>${!b.pages ? 'p. ' + p : pct >= 100 ? 'finished' : pct + '%'}</span></div>`;
  }).join('');
  const qs = b.questions || [];
  $('#qList').innerHTML = qs.length ? qs.map(q => `<div class="q"><p>${esc(q.t)} <span class="muted small">— ${esc(nameOf(q.by))}</span></p><button class="link" data-act="del-q" data-q="${esc(q.id)}">Remove</button></div>`).join('')
    : `<p class="muted small">No questions yet. Add the ones you want to talk about.</p>`;
}

const planned = () => S.d.books.filter(b => b.status === 'planned').sort((a, b) => (a.order ?? a.addedAt ?? 0) - (b.order ?? b.addedAt ?? 0));
function renderPlan() {
  const cur = current(), ps = planned();
  $('#comingUp').hidden = !ps.length;
  $('#comingUp').innerHTML = ps.length ? '<span class="label">Coming up</span> ' + ps.map(b => `<b>${esc(b.title)}</b>${b.when ? ' (' + esc(b.when) + ')' : ''}`).join(' · ') + ' · <a href="#next">Schedule</a>' : '';
  $('#planList').innerHTML = ps.length ? `<div class="list">` + ps.map(b => `<div class="item">${cover(b,'sm')}
      <div class="body"><span class="label">${esc(b.when || 'Date to be set')}</span><span class="title">${esc(b.title)}</span><span class="muted small">${meta(b)}</span>
        <span class="small">${grLinks(b)} · <button class="link" data-act="edit-book" data-id="${b.id}">Edit</button></span>
        <div class="row"><button data-act="start" data-id="${b.id}" ${cur ? 'disabled title="Finish the current book first"' : ''}>Start reading</button>
          <button class="link" data-act="unplan" data-id="${b.id}">Move to nominations</button>
          <button class="link" data-act="del-book" data-id="${b.id}">Remove</button></div></div></div>`).join('') + `</div>`
    : `<div class="empty">No books scheduled. When the club settles on a pick, add it below with a month, or choose Schedule on a nomination.</div>`;
}
function renderNext() {
  const cur = current();
  $('#nomLabel').textContent = S.d.settings.anonVotes ? 'Votes are anonymous' : 'Vote for as many as you like';
  const noms = S.d.books.filter(b => b.status === 'nominated').sort((a,b) => on(b.votes).length - on(a.votes).length || (a.addedAt||0) - (b.addedAt||0));
  $('#nomList').innerHTML = noms.length ? `<div class="list">` + noms.map(b => {
    const v = on(b.votes).map(([id]) => id), mine = v.includes(S.uid);
    return `<div class="item"><div class="tally"><b>${v.length}</b><span class="label">${v.length === 1 ? 'vote' : 'votes'}</span></div>${cover(b,'sm')}
      <div class="body"><span class="title">${esc(b.title)}</span><span class="muted small">${meta(b)}</span>
        <span class="small muted">${b.by ? 'Nominated by ' + esc(nameOf(b.by)) + '. ' : ''}${v.length && !S.d.settings.anonVotes ? 'Votes: ' + names(v) + '.' : ''}</span>
        <span class="small">${grLinks(b)} · <button class="link" data-act="edit-book" data-id="${b.id}">Edit</button></span>
        <div class="row"><button class="${mine ? 'on' : ''}" data-act="vote" data-id="${b.id}" aria-pressed="${mine}">${mine ? 'Voted' : 'Vote'}</button>
          <button data-act="start" data-id="${b.id}" ${cur ? 'disabled title="Finish the current book first"' : ''}>Start reading</button>
          <button data-act="plan" data-id="${b.id}">Schedule</button>
          <button class="link" data-act="del-book" data-id="${b.id}">Remove</button></div></div></div>`;
  }).join('') + `</div>` : `<div class="empty">No nominations yet. Add the first one below, or bring in your to-read shelf from <a href="#goodreads">Goodreads</a>.</div>`;
}

function renderMeetings() {
  const sel = $('#mBook'), keep = sel.value;
  sel.innerHTML = `<option value="">Not decided</option>` + S.d.books.filter(b => b.status !== 'finished').map(b => `<option value="${b.id}">${esc(b.title)}</option>`).join('');
  sel.value = keep; if (!sel.value) sel.value = current()?.id || '';
  const up = S.d.meetings.filter(m => m.date && daysTo(m.date) >= 0).sort((a,b) => a.date.localeCompare(b.date));
  const past = S.d.meetings.filter(m => m.date && daysTo(m.date) < 0).sort((a,b) => b.date.localeCompare(a.date));
  const card = (m, isPast) => {
    const r = m.rsvp || {}, by = k => Object.entries(r).filter(([, v]) => v === k).map(([id]) => id), mine = r[S.uid], bk = book(m.bookId);
    const btn = (k, l) => `<button class="${mine === k ? 'on' : ''}" data-act="rsvp" data-id="${m.id}" data-v="${k}" aria-pressed="${mine === k}">${l}</button>`;
    return `<div class="item"><div class="tally"><span class="stampdate sm">${esc(stamp(m.date))}</span></div>
      <div class="body"><span class="title">${esc(fmtDate(m.date))}${m.time ? ' at ' + esc(fmtTime(m.time)) : ''}</span>
        <span class="muted small">${[m.place, m.host ? 'Hosted by ' + m.host : '', bk ? 'Discussing ' + bk.title : ''].filter(Boolean).map(esc).join(' · ')}</span>
        ${m.notes ? `<span>${esc(m.notes)}</span>` : ''}
        <span class="small muted">${[['yes','Going'],['maybe','Maybe'],['no',"Can't make it"]].filter(([k]) => by(k).length).map(([k,l]) => `${l} (${by(k).length}): ${names(by(k))}`).join(' · ') || 'No replies yet.'}</span>
        ${isPast ? '' : `<div class="row">${btn('yes','Going') + btn('maybe','Maybe') + btn('no',"Can't make it")}</div>
        <span class="small"><a href="${esc(calUrl(m))}" target="_blank" rel="noopener">Add to Google Calendar</a> · <button class="link" data-act="ics" data-id="${m.id}">Calendar file with reminders</button></span>`}
        <div class="row">${isPast ? '' : `<button data-act="copy-invite" data-id="${m.id}">Copy invite text</button>`}<button class="link" data-act="del-meet" data-id="${m.id}">Remove</button></div></div></div>`;
  };
  $('#meetList').innerHTML = (up.length ? `<div class="list">${up.map(m => card(m)).join('')}</div>` : `<div class="empty">No meetings scheduled. Add a date below and everyone can RSVP here.</div>`)
    + (past.length ? `<p class="label" style="margin-top:20px">Past meetings</p><div class="list">${past.slice(0,6).map(m => card(m, true)).join('')}</div>` : '');
}

/* ---------- turn rotation ---------- */
function rotOrder(d) {
  const ms = Object.entries(d.members).sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0)).map(([id]) => id);
  const r = d.settings.rotation.filter(id => d.members[id]);
  return [...r, ...ms.filter(id => !r.includes(id))];
}
function turnOf(d) {
  const act = rotOrder(d).filter(id => !d.settings.skip.includes(id)); if (!act.length) return null;
  const who = act.includes(d.settings.turn) ? d.settings.turn : act[0], i = act.indexOf(who);
  return {who, next: act[(i + 1) % act.length], count: act.length};
}
function renderTurn() {
  const t = turnOf(S.d), box = $('#turnBox');
  box.hidden = !t || t.count < 2;
  if (t) box.innerHTML = `<span>It's <b>${esc(nameOf(t.who))}</b>'s turn to pick the next book. After that, ${esc(nameOf(t.next))}.</span><button data-act="turn-next">${esc(nameOf(t.who))} picked. Next turn</button>`;
  $('#turnNow').textContent = t ? 'Now: ' + nameOf(t.who) : '';
  const o = rotOrder(S.d);
  $('#rotList').innerHTML = o.map((id, i) => {
    const off = S.d.settings.skip.includes(id), now = t && t.who === id;
    return `<div class="rot ${off ? 'off' : ''}"><b>${esc(nameOf(id))}</b><span class="label">${now ? 'Their turn' : off ? 'Sitting out' : ''}</span>
      <button data-act="rot-move" data-id="${id}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move ${esc(nameOf(id))} earlier">↑</button><button data-act="rot-move" data-id="${id}" data-dir="1" ${i === o.length - 1 ? 'disabled' : ''} aria-label="Move ${esc(nameOf(id))} later">↓</button>
      <button class="link" data-act="rot-skip" data-id="${id}">${off ? 'Include' : 'Skip'}</button>${!now && !off ? `<button class="link" data-act="rot-set" data-id="${id}">Make it their turn</button>` : ''}</div>`;
  }).join('');
  $('#setAnon').checked = S.d.settings.anonVotes;
}

/* ---------- notes and passages, hidden past each reader's page ---------- */
function noteCard(n, b) {
  const q = n.kind === 'quote';
  return `<div class="note ${q ? 'quote' : ''}"><div class="nmeta"><span class="label">${n.page ? 'Page ' + n.page : 'No spoilers'}${q ? ' · Quote' : ''}</span><span class="small muted">${esc(nameOf(n.by))}</span>${n.by === S.uid ? `<button class="link" data-act="del-note" data-b="${b.id}" data-n="${esc(n.id)}">Remove</button>` : ''}</div>${q ? `<blockquote>${esc(n.t)}</blockquote>` : `<p>${esc(n.t)}</p>`}</div>`;
}
const sortNotes = ns => [...(ns || [])].sort((x, y) => (x.page || 0) - (y.page || 0) || (x.at || 0) - (y.at || 0));
function renderTalk() {
  const b = current(); $('#talkBlock').hidden = !b; if (!b) return;
  if (S.talkFor !== b.id) { S.talkFor = b.id; S.showAll = false; }
  const mine = b.progress?.[S.uid] || 0, ns = sortNotes(b.notes);
  const ok = n => S.showAll || n.by === S.uid || !n.page || n.page <= mine;
  const shown = ns.filter(ok), hidden = ns.filter(n => !ok(n));
  $('#talkList').innerHTML = (shown.length ? `<div class="notes">${shown.map(n => noteCard(n, b)).join('')}</div>`
      : ns.length ? '' : `<p class="muted small">Nothing posted yet. Tag a post with its page and it stays hidden from anyone who hasn't logged that far.</p>`)
    + (hidden.length ? `<p class="small muted">${hidden.length} ${hidden.length === 1 ? 'post is' : 'posts are'} from later in the book, starting at page ${Math.min(...hidden.map(n => n.page))}. Update your page above to unlock them, or <button class="link" data-act="show-all">show them anyway</button>.</p>` : '')
    + (S.showAll && ns.some(n => n.page > mine && n.by !== S.uid) ? `<p class="small"><button class="link" data-act="hide-later">Hide posts past my page again</button></p>` : '');
}

/* ---------- files: Goodreads export and calendar reminders ---------- */
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], {type})), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
function icsFor(m) {
  const bk = book(m.bookId), p = n => String(n).padStart(2, '0'), d = toDate(m.date);
  const tx = s => String(s || '').replace(/\\/g, '\\\\').replace(/[,;]/g, c => '\\' + c).replace(/\n/g, '\\n');
  const title = (S.d.name || 'Book club') + (bk ? ': ' + bk.title : '');
  const local = x => x.getFullYear() + p(x.getMonth() + 1) + p(x.getDate()) + 'T' + p(x.getHours()) + p(x.getMinutes()) + '00';
  const day = x => x.getFullYear() + p(x.getMonth() + 1) + p(x.getDate());
  let when;
  if (m.time) { const [h, mi] = m.time.split(':').map(Number), s = new Date(d); s.setHours(h, mi); when = ['DTSTART:' + local(s), 'DTEND:' + local(new Date(s.getTime() + 2 * 36e5))]; }
  else { const e = new Date(d); e.setDate(e.getDate() + 1); when = ['DTSTART;VALUE=DATE:' + day(d), 'DTEND;VALUE=DATE:' + day(e)]; }
  const alarm = (trig, msg) => ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + tx(msg), 'TRIGGER:' + trig, 'END:VALARM'];
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Book Club Ledger//EN', 'BEGIN:VEVENT',
    'UID:' + m.id + '@book-club-ledger', 'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''), ...when,
    'SUMMARY:' + tx(title), 'LOCATION:' + tx(m.place), 'DESCRIPTION:' + tx([m.notes, 'Club page: ' + location.origin + location.pathname + '#meetings'].filter(Boolean).join('\n')),
    ...alarm('-P7D', (bk ? 'One week until book club. Time to finish ' + bk.title : 'Book club is in one week') + '.'),
    ...alarm('-P1D', 'Book club is tomorrow.'),
    ...(m.time ? alarm('-PT2H', 'Book club in two hours.') : []),
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
function ideasPrompt() {
  const avg = b => { const r = on(b.ratings).map(([, v]) => v); return r.length ? (r.reduce((x, y) => x + y, 0) / r.length).toFixed(1) + '/5' : 'not rated'; };
  const line = b => '- ' + b.title + (b.author ? ' by ' + b.author : '');
  const done = S.d.books.filter(b => b.status === 'finished'), cur = current(), plan = S.d.books.filter(b => b.status === 'planned'), noms = S.d.books.filter(b => b.status === 'nominated');
  return [`I'm in a ${members().length}-person book club. Suggest 8 books we'd enjoy discussing next, with one or two sentences each on why it would make a good discussion.`,
    '\nBooks we have read, with our average rating:', ...done.map(b => line(b) + ' (' + avg(b) + ')'),
    cur ? '\nReading now:\n' + line(cur) : '', plan.length ? '\nAlready scheduled:\n' + plan.map(line).join('\n') : '',
    noms.length ? '\nAlready nominated:\n' + noms.map(line).join('\n') : '',
    "\nDon't suggest anything listed above. Mix genres, lean toward what we rated highly, and say roughly how long each book is."].filter(x => x !== '').join('\n');
}

function optRow() { return `<div class="row"><input type="date" class="po-date" aria-label="Date" style="max-width:180px"><input type="time" class="po-time" aria-label="Time (optional)" style="max-width:150px"><button type="button" class="link" data-act="poll-del-opt">Remove</button></div>`; }
function resetPollForm() { $('#pollForm').reset(); $('#pOpts').innerHTML = optRow() + optRow() + optRow(); }
function renderPolls() {
  const sel = $('#pBook'), keep = sel.value, open = S.d.books.filter(b => b.status !== 'finished');
  sel.innerHTML = `<option value="">No particular book</option>` + open.map(b => `<option value="${b.id}">${esc(b.title)}</option>`).join('');
  sel.value = keep;
  const box = $('#pollList');
  if (box.contains(document.activeElement) && document.activeElement.matches('input')) { S.pollStale = true; return; }
  S.pollStale = false;
  const ms = members();
  if (!S.d.polls.length) { box.innerHTML = `<div class="empty">No dates being worked out. Propose a few options below and everyone can mark which work for them.</div>`; return; }
  box.innerHTML = S.d.polls.map(pl => {
    const v = pl.votes || {}, opts = [...(pl.options || [])].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const who = (o, k) => ms.filter(x => v[x.id]?.[o.id] === k).map(x => x.id);
    const score = o => who(o, 'yes').length * 2 + who(o, 'maybe').length - who(o, 'no').length * 0.1;
    let best = opts.length ? opts.reduce((a, b) => score(b) > score(a) ? b : a) : null;
    if (best && !who(best, 'yes').length && !who(best, 'maybe').length) best = null;
    const waiting = ms.filter(x => !Object.values(v[x.id] || {}).some(Boolean)).map(x => x.id), bk = book(pl.bookId);
    return `<div class="poll"><div class="head"><h3>${esc(pl.title)}</h3><span class="small muted">${[bk ? 'For ' + bk.title : '', pl.place].filter(Boolean).map(esc).join(' · ')}</span></div>
      <div class="list">${opts.map(o => {
        const y = who(o, 'yes'), mb = who(o, 'maybe'), n = who(o, 'no'), mine = v[S.uid]?.[o.id] || '', isBest = best && o.id === best.id;
        const btn = (k, l) => `<button class="chip ${mine === k ? 'on' : ''}" data-act="pvote" data-p="${pl.id}" data-o="${o.id}" data-v="${k}" aria-pressed="${mine === k}">${l}</button>`;
        return `<div class="opt ${isBest ? 'best' : ''}"><div class="otop"><span class="title">${esc(fmtShort(o.date))}${o.time ? ' · ' + esc(fmtTime(o.time)) : ''}</span>${isBest ? '<span class="label">Best so far</span>' : ''}<span class="count">${y.length} yes${mb.length ? ' · ' + mb.length + ' if needed' : ''}${n.length ? ' · ' + n.length + ' no' : ''}</span></div>
          <span class="small muted">${[['Works', y], ['If needed', mb], ["Can't", n]].filter(([, a]) => a.length).map(([l, a]) => l + ': ' + names(a)).join(' · ') || 'No answers yet.'}</span>
          <div class="row">${btn('yes', 'Works') + btn('maybe', 'If needed') + btn('no', "Can't")}<button class="link" data-act="pick" data-p="${pl.id}" data-o="${o.id}">Pick this date</button><button class="link" data-act="del-opt" data-p="${pl.id}" data-o="${o.id}">Remove</button></div></div>`;
      }).join('')}</div>
      <span class="small muted">${waiting.length ? 'Waiting on ' + names(waiting) + '.' : 'Everyone has answered.'}</span>
      <form class="row" data-addopt="${pl.id}"><input type="date" required aria-label="Another date" style="max-width:180px"><input type="time" aria-label="Time (optional)" style="max-width:150px"><button type="submit">Add a date</button><button type="button" class="link" data-act="del-poll" data-p="${pl.id}">Remove poll</button></form></div>`;
  }).join('');
}
function goodreadsCsv() {
  const u = S.uid, q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"', p = n => String(n).padStart(2, '0');
  const ymd = t => { const d = new Date(t); return d.getFullYear() + '/' + p(d.getMonth() + 1) + '/' + p(d.getDate()); };
  const shelf = (S.d.name || 'book club').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const head = ['Book Id', 'Title', 'Author', 'ISBN', 'My Rating', 'Date Read', 'Date Added', 'Bookshelves', 'Exclusive Shelf'];
  const rows = S.d.books.filter(b => b.status !== 'nominated').map(b => {
    const ex = b.status === 'finished' ? 'read' : b.status === 'current' ? 'currently-reading' : 'to-read';
    return [b.grId || '', b.title, b.author || '', '', ex === 'read' ? (b.ratings?.[u] || 0) : 0, ex === 'read' && b.finishedAt && !b.readIn ? ymd(b.finishedAt) : '', b.addedAt ? ymd(b.addedAt) : '', shelf, ex].map(q).join(',');
  });
  return {csv: [head.map(q).join(','), ...rows].join('\n'), name: shelf + '-for-goodreads.csv', count: rows.length};
}
window.__goodreadsCsv = goodreadsCsv;
function renderShelf() {
  const done = S.d.books.filter(b => b.status === 'finished').sort((a,b) => (b.finishedAt||0) - (a.finishedAt||0));
  const all = done.flatMap(b => on(b.ratings).map(([, v]) => v)), pages = done.reduce((n,b) => n + (b.pages||0), 0);
  $('#shelfStats').textContent = done.length ? `${done.length} ${done.length === 1 ? 'book' : 'books'}${pages ? ' · ' + pages.toLocaleString() + ' pages' : ''}${all.length ? ' · club average ' + (all.reduce((a,b) => a+b, 0) / all.length).toFixed(1) + '/5' : ''}` : '';
  $('#shelfList').innerHTML = done.length ? `<div class="list">` + done.map(b => {
    const rs = on(b.ratings), avg = rs.length ? (rs.reduce((n,[, v]) => n+v, 0) / rs.length).toFixed(1) : null, mine = b.ratings?.[S.uid] || 0;
    return `<div class="item">${cover(b,'sm')}<div class="body"><span class="title">${esc(b.title)}</span><span class="muted small">${meta(b)}${b.readIn ? ' · read in ' + esc(b.readIn) : b.finishedAt ? ' · finished ' + new Date(b.finishedAt).toLocaleDateString(undefined,{month:'short',year:'numeric'}) : ''}</span>
      <span class="small">${avg ? `Club rating <b>${avg}</b>/5. ${rs.map(([id, v]) => esc(nameOf(id)) + ' ' + v).join(', ')}` : '<span class="muted">Not rated yet</span>'}</span>
      <div class="row"><span class="small muted">Your rating</span><span class="stars" role="group" aria-label="Your rating">${[1,2,3,4,5].map(n => `<button data-act="rate" data-id="${b.id}" data-n="${n}" aria-label="${n} of 5" aria-pressed="${n <= mine}">${n <= mine ? '★' : '☆'}</button>`).join('')}</span></div>
      ${(b.notes || []).length ? (() => { const ns = sortNotes(b.notes), qn = ns.filter(n => n.kind === 'quote').length, cn = ns.length - qn;
        return `<details data-d="${b.id}" ${S.open.has(b.id) ? 'open' : ''}><summary class="small">${[qn ? qn + (qn === 1 ? ' passage' : ' passages') : '', cn ? cn + (cn === 1 ? ' note' : ' notes') : ''].filter(Boolean).join(' · ')}</summary><div class="notes" style="margin-top:10px">${ns.map(n => noteCard(n, b)).join('')}</div></details>`; })() : ''}
      <div class="row"><span class="small">${grLinks(b)} · <button class="link" data-act="edit-book" data-id="${b.id}">Edit</button></span><button class="link" data-act="del-book" data-id="${b.id}">Remove</button></div></div></div>`;
  }).join('') + `</div>` : `<div class="empty">Books land here when you mark them finished, with everyone's star ratings. To backfill what the club already read, import them from <a href="#goodreads">Goodreads</a>.</div>`;
}

function renderMembers() {
  const ms = members();
  $('#memCount').textContent = ms.length ? ms.length + (ms.length === 1 ? ' member' : ' members') : '';
  $('#memList').innerHTML = ms.length ? `<div class="list">` + ms.map(x => {
    const rated = S.d.books.filter(b => b.status === 'finished' && b.ratings?.[x.id]).length;
    return `<div class="q"><p><b>${esc(x.name)}</b>${x.id === S.uid ? ' <span class="muted small">(you)</span>' : ''}</p><span class="small muted">${rated ? rated + ' rated' : ''}</span></div>`;
  }).join('') + `</div>` : `<div class="empty">Nobody has signed in yet.</div>`;
}

function renderImport() {
  $('#impBlock').hidden = !S.imp.length;
  if (!S.imp.length) return;
  const shelf = $('#impShelf').value, q = $('#impSearch').value.trim().toLowerCase();
  const rows = S.imp.filter(b => (shelf === 'all' || b.shelf === shelf) && (!q || (b.title + ' ' + b.author).toLowerCase().includes(q)));
  $('#impCount').textContent = rows.length > 60 ? `Showing 60 of ${rows.length}. Search to narrow it down.` : `${rows.length} ${rows.length === 1 ? 'book' : 'books'}`;
  $('#impList').innerHTML = `<div class="list">` + rows.slice(0,60).map(b => {
    const i = S.imp.indexOf(b), inClub = S.d.books.some(x => (b.grId && x.grId === b.grId) || x.title === b.title);
    return `<div class="item">${cover(b,'sm')}<div class="body"><span class="title">${esc(b.title)}</span><span class="muted small">${meta(b)} · ${esc(b.shelf)}${b.my ? ' · you rated it ' + b.my + '/5' : ''}</span>
      <div class="row">${inClub ? '<span class="label">On the club page</span>' : `<button data-act="imp" data-i="${i}" data-s="nominated">Nominate</button><button data-act="imp" data-i="${i}" data-s="finished">Add as already read</button>`}</div></div></div>`;
  }).join('') + `</div>`;
}

function render() {
  $('#clubName').textContent = S.d.name || 'Our Book Club';
  document.title = (S.d.name || 'Book Club') + ' Ledger';
  $('#meName').textContent = S.d.members[S.uid]?.name || S.joinName || '';
  route(); renderNow(); renderTalk(); renderPlan(); renderTurn(); renderNext(); renderPolls(); renderMeetings(); renderShelf(); renderMembers(); renderImport();
}

/* ---------- actions ---------- */
function armed(el, label = 'Tap again to remove') { if (el.dataset.armed) return true; el.dataset.armed = '1'; el.textContent = label; return false; }
const acts = {
  'sign-out'() { signOut(auth); },
  'edit-club'() { S.edit = 'club'; const i = $('#editInput'); i.value = S.d.name || ''; i.placeholder = 'Club name'; $('#editRow').hidden = false; i.focus(); },
  'edit-me'() { S.edit = 'me'; const i = $('#editInput'); i.value = S.d.members[S.uid]?.name || ''; i.placeholder = 'Name the club sees'; $('#editRow').hidden = false; i.focus(); },
  'edit-cancel'() { $('#editRow').hidden = true; },
  vote(el) { const id = el.dataset.id, u = S.uid; mutate(d => { const b = find(d, id); if (b) b.votes = {...b.votes, [u]: !b.votes?.[u]}; }); },
  start(el) { const id = el.dataset.id, at = Date.now(); mutate(d => { if (d.books.some(b => b.status === 'current')) return; const b = find(d, id); if (b) { b.status = 'current'; b.startedAt = at; } }); location.hash = '#now'; },
  plan(el) { S.edit = 'plan:' + el.dataset.id; const i = $('#editInput'); i.value = ''; i.placeholder = 'When? e.g. June'; $('#editRow').hidden = false; window.scrollTo({top: 0}); i.focus(); },
  unplan(el) { const id = el.dataset.id; mutate(d => { const b = find(d, id); if (b) { b.status = 'nominated'; b.when = ''; } }); },
  'edit-book'(el) {
    const b = book(el.dataset.id); if (!b) return; S.editBook = b.id;
    $('#beHead').textContent = 'Edit ' + b.title; $('#beTitle').value = b.title || ''; $('#beAuthor').value = b.author || ''; $('#bePages').value = b.pages || '';
    $('#beGr').value = b.grId ? 'https://www.goodreads.com/book/show/' + b.grId : ''; $('#beWhen').value = b.when || ''; $('#beWhenWrap').hidden = b.status !== 'planned';
    $('#bookEdit').hidden = false; $('#bookEdit').scrollIntoView({block: 'start'}); $('#beTitle').focus();
  },
  'edit-book-cancel'() { $('#bookEdit').hidden = true; S.editBook = null; },
  pvote(el) { const pid = el.dataset.p, oid = el.dataset.o, val = el.dataset.v, u = S.uid;
    mutate(d => { const pl = d.polls.find(x => x.id === pid); if (!pl) return; const mine = {...pl.votes?.[u]}; mine[oid] = mine[oid] === val ? '' : val; pl.votes = {...pl.votes, [u]: mine}; }); },
  pick(el) {
    if (!armed(el, 'Tap again to make this the meeting')) return;
    const pid = el.dataset.p, oid = el.dataset.o, mid = nid();
    mutate(d => {
      const pl = d.polls.find(x => x.id === pid), o = pl?.options.find(x => x.id === oid); if (!o) return;
      const rsvp = {}; for (const [u, c] of Object.entries(pl.votes || {})) if (c?.[oid]) rsvp[u] = c[oid];
      d.meetings.push({id: mid, date: o.date, time: o.time || '', place: pl.place || '', host: '', bookId: pl.bookId || '', notes: '', rsvp});
      const b = find(d, pl.bookId); if (b && b.status === 'planned') b.when = fmtShort(o.date);
      d.polls = d.polls.filter(x => x.id !== pid);
    }, 'Meeting set. Everyone\'s answers carried over as RSVPs.');
  },
  'del-opt'(el) { if (armed(el)) { const pid = el.dataset.p, oid = el.dataset.o; mutate(d => { const pl = d.polls.find(x => x.id === pid); if (pl) pl.options = pl.options.filter(o => o.id !== oid); }); } },
  'del-poll'(el) { if (armed(el)) { const pid = el.dataset.p; mutate(d => { d.polls = d.polls.filter(x => x.id !== pid); }); } },
  'poll-add-opt'() { $('#pOpts').insertAdjacentHTML('beforeend', optRow()); },
  'poll-del-opt'(el) { if ($('#pOpts').children.length > 1) el.closest('.row').remove(); },
  'show-all'() { S.showAll = true; renderTalk(); },
  'hide-later'() { S.showAll = false; renderTalk(); },
  'del-note'(el) { if (!armed(el)) return; const bid = el.dataset.b, id = el.dataset.n; mutate(d => { const b = find(d, bid); if (b) b.notes = (b.notes || []).filter(n => n.id !== id); }); },
  'turn-next'() { mutate(d => { const t = turnOf(d); if (t) d.settings.turn = t.next; }); },
  'rot-set'(el) { const id = el.dataset.id; mutate(d => { d.settings.turn = id; }); },
  'rot-skip'(el) { const id = el.dataset.id; mutate(d => { const s = d.settings.skip; d.settings.skip = s.includes(id) ? s.filter(x => x !== id) : [...s, id]; }); },
  'rot-move'(el) { const id = el.dataset.id, dir = +el.dataset.dir; mutate(d => { const o = rotOrder(d), i = o.indexOf(id), j = i + dir; if (i < 0 || j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; d.settings.rotation = o; }); },
  ics(el) { const m = S.d.meetings.find(x => x.id === el.dataset.id); if (m && download('book-club-' + m.date + '.ics', icsFor(m), 'text/calendar')) toast('Open the file to add it to your calendar. Reminders: a week, a day and two hours before.'); },
  ideas() {
    const text = ideasPrompt(), tab = window.open('https://claude.ai/new?q=' + encodeURIComponent(text), '_blank', 'noopener');
    navigator.clipboard.writeText(text).then(() => toast(tab === null ? 'Prompt copied. Open claude.ai and paste it in.' : 'Prompt copied. Paste it into Claude if it isn\'t filled in already.'),
      () => toast('Claude opened in a new tab. If the prompt is missing, copying was blocked; ask again from a different browser.'));
  },
  'gr-export'() {
    const {csv, name, count} = goodreadsCsv(); if (!count) { toast('No scheduled, current or finished books to send yet.'); return; }
    if (download(name, csv, 'text/csv')) toast(`Downloaded ${count} books. Now import the file on Goodreads.`);
  },
  unstart(el) { const id = el.dataset.id; mutate(d => { const b = find(d, id); if (b) b.status = 'nominated'; }); },
  finish(el) { const id = el.dataset.id, at = Date.now(); mutate(d => { const b = find(d, id); if (b) { b.status = 'finished'; b.finishedAt = at; } }, 'Moved to the shelf. Add your rating.'); location.hash = '#shelf'; },
  rate(el) { const id = el.dataset.id, n = +el.dataset.n, u = S.uid; mutate(d => { const b = find(d, id); if (b) b.ratings = {...b.ratings, [u]: b.ratings?.[u] === n ? 0 : n}; }); },
  rsvp(el) { const id = el.dataset.id, v = el.dataset.v, u = S.uid; mutate(d => { const m = d.meetings.find(x => x.id === id); if (m) m.rsvp = {...m.rsvp, [u]: m.rsvp?.[u] === v ? '' : v}; }); },
  'del-book'(el) { if (armed(el)) { const id = el.dataset.id; mutate(d => { d.books = d.books.filter(b => b.id !== id); }); } },
  'del-meet'(el) { if (armed(el)) { const id = el.dataset.id; mutate(d => { d.meetings = d.meetings.filter(m => m.id !== id); }); } },
  'del-q'(el) { const q = el.dataset.q, id = current()?.id; mutate(d => { const b = find(d, id); if (b) b.questions = (b.questions || []).filter(x => x.id !== q); }); },
  async 'copy-invite'(el) {
    const text = inviteText(S.d.meetings.find(x => x.id === el.dataset.id));
    try { await navigator.clipboard.writeText(text); toast('Invite copied. Paste it into your group chat.'); }
    catch (e) { toast("Copying isn't allowed in this browser. Select the meeting details and copy them by hand."); }
  },
  imp(el) {
    const r = S.imp[+el.dataset.i], fin = el.dataset.s === 'finished', u = S.uid, at = Date.now();
    const b = {id: nid(), title: r.title, author: r.author, pages: r.pages, grId: r.grId, status: el.dataset.s, by: u, addedAt: at, votes: {}, progress: {}, ratings: {}, questions: []};
    if (fin) { b.finishedAt = at; if (r.my) b.ratings = {[u]: r.my}; }
    mutate(d => { d.books.push(b); }, fin ? 'Added to the shelf.' : 'Nominated.');
  }
};

document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el && acts[el.dataset.act]) acts[el.dataset.act](el); });
$('#editRow').addEventListener('submit', e => {
  e.preventDefault(); const v = $('#editInput').value.trim().slice(0, 60); if (!v) return; $('#editRow').hidden = true;
  if (S.edit === 'club') mutate(d => { d.name = v; });
  else if (S.edit.startsWith('plan:')) { const id = S.edit.slice(5); mutate(d => { const b = find(d, id); if (b) { b.status = 'planned'; b.when = v; } }, 'Added to the schedule.'); }
  else { const u = S.uid; mutate(d => { d.members[u] = {...d.members[u], name: v}; }); }
});
$('#progForm').addEventListener('submit', e => {
  e.preventDefault(); const b = current(); if (!b) return;
  let n = parseInt($('#progInput').value, 10); if (!(n >= 0)) return; if (b.pages) n = Math.min(n, b.pages);
  const id = b.id, u = S.uid; mutate(d => { const x = find(d, id); if (x) x.progress = {...x.progress, [u]: n}; }, 'Progress saved.');
});
$('#qForm').addEventListener('submit', e => {
  e.preventDefault(); const t = $('#qInput').value.trim().slice(0, 400), b = current(); if (!t || !b) return;
  const q = {id: nid(), t, by: S.uid}, id = b.id; $('#qInput').value = '';
  mutate(d => { const x = find(d, id); if (x) x.questions = [...(x.questions || []), q]; });
});
$('#talkForm').addEventListener('submit', e => {
  e.preventDefault(); const b = current(), t = $('#tText').value.trim().slice(0, 1500); if (!b || !t) return;
  let page = parseInt($('#tPage').value, 10) || 0; if (b.pages) page = Math.min(page, b.pages);
  const n = {id: nid(), by: S.uid, at: Date.now(), page: Math.max(page, 0), kind: $('#tKind').value === 'quote' ? 'quote' : 'comment', t}, id = b.id;
  $('#tText').value = ''; $('#tPage').value = '';
  mutate(d => { const x = find(d, id); if (x) x.notes = [...(x.notes || []), n]; }, page && page > (b.progress?.[S.uid] || 0) ? 'Posted. Others see it once they reach page ' + page + '.' : 'Posted.');
});
$('#setAnon').addEventListener('change', e => { const v = e.target.checked; mutate(d => { d.settings.anonVotes = v; }, v ? 'Votes are now anonymous.' : 'Votes show names again.'); });
document.addEventListener('toggle', e => { const id = e.target.dataset?.d; if (id) e.target.open ? S.open.add(id) : S.open.delete(id); }, true);
$('#bookEdit').addEventListener('submit', e => {
  e.preventDefault(); const id = S.editBook, title = $('#beTitle').value.trim(); if (!id || !title) return;
  const link = $('#beGr').value.trim(), g = parseGr(link);
  if (link && !g) { toast("That doesn't look like a Goodreads book link. It should contain /book/show/ followed by a number."); return; }
  const upd = {title, author: $('#beAuthor').value.trim(), pages: parseInt($('#bePages').value, 10) || 0, grId: g?.grId || '', when: $('#beWhen').value.trim()};
  $('#bookEdit').hidden = true; S.editBook = null;
  mutate(d => { const b = find(d, id); if (b) { Object.assign(b, upd); if (b.status !== 'planned') delete b.when; } }, 'Book saved.');
});
$('#pollForm').addEventListener('submit', e => {
  e.preventDefault();
  const options = [...$('#pOpts').children].map(r => ({id: nid() + Math.random().toString(36).slice(2, 4), date: r.querySelector('.po-date').value, time: r.querySelector('.po-time').value})).filter(o => o.date);
  if (!options.length) { toast('Add at least one date.'); return; }
  const bk = book($('#pBook').value);
  const pl = {id: nid(), title: $('#pTitle').value.trim() || toDate(options.map(o => o.date).sort()[0]).toLocaleDateString(undefined, {month: 'long'}) + ' meeting', bookId: bk?.id || '', place: $('#pPlace').value.trim(), options, votes: {}, by: S.uid, at: Date.now()};
  resetPollForm(); mutate(d => { d.polls.push(pl); }, 'Dates proposed. Everyone can mark which work.');
  $('#pollList').scrollIntoView({block: 'start'});
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-addopt]'); if (!f) return; e.preventDefault();
  const [di, ti] = f.querySelectorAll('input'); if (!di.value) return;
  const o = {id: nid(), date: di.value, time: ti.value}, pid = f.dataset.addopt; document.activeElement?.blur();
  mutate(d => { const pl = d.polls.find(x => x.id === pid); if (pl) pl.options = [...pl.options, o]; });
});
document.addEventListener('focusout', () => setTimeout(() => { if (S.pollStale && !$('#pollList').contains(document.activeElement)) renderPolls(); }, 0));
resetPollForm();
$('#bGr').addEventListener('input', e => { const g = parseGr(e.target.value); if (g && !$('#bTitle').value) $('#bTitle').value = g.title; });
$('#bookForm').addEventListener('submit', e => {
  e.preventDefault(); const title = $('#bTitle').value.trim(); if (!title) return;
  const b = {id: nid(), title, author: $('#bAuthor').value.trim(), pages: parseInt($('#bPages').value, 10) || 0, grId: parseGr($('#bGr').value)?.grId || '', status: 'nominated', by: S.uid, addedAt: Date.now(), votes: {}, progress: {}, ratings: {}, questions: []};
  const when = $('#bWhen').value.trim(); if (when) { b.status = 'planned'; b.when = when; }
  e.target.reset(); mutate(d => { d.books.push(b); }, when ? 'Added to the schedule.' : 'Nominated.');
});
$('#meetForm').addEventListener('submit', e => {
  e.preventDefault();
  const m = {id: nid(), date: $('#mDate').value, time: $('#mTime').value, place: $('#mPlace').value.trim(), host: $('#mHost').value.trim(), bookId: $('#mBook').value, notes: $('#mNotes').value.trim(), rsvp: {}};
  e.target.reset(); mutate(d => { d.meetings.push(m); }, 'Meeting added.');
});
$('#csvFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  S.imp = parseGoodreads(await f.text());
  if (!S.imp.length) { toast("That doesn't look like a Goodreads library export."); renderImport(); return; }
  const shelves = [...new Set(S.imp.map(b => b.shelf))];
  $('#impShelf').innerHTML = `<option value="all">All shelves (${S.imp.length})</option>` + shelves.map(s => `<option value="${esc(s)}">${esc(s)} (${S.imp.filter(b => b.shelf === s).length})</option>`).join('');
  $('#impShelf').value = shelves.includes('to-read') ? 'to-read' : 'all';
  renderImport();
});
$('#impShelf').addEventListener('change', renderImport);
$('#impSearch').addEventListener('input', renderImport);
window.addEventListener('hashchange', route);
