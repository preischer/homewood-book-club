import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc, onSnapshot, runTransaction } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './config.js';
import { seedClub } from './seed.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const VIEWS = ['now','next','meetings','shelf','stats','members','goodreads'];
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
      const sk = ['members', 'votes', 'progress', 'ratings', 'rsvp', 'came'].includes(key) ? safeId(k) : k;
      o[sk] = (key === 'progress' || key === 'ratings') ? num(v) : scrub(v, k);
    }
    return o;
  }
  if (['id', 'by', 'who', 'turn', 'book', 'bookId', 'hostId', 'recapBy'].includes(key) || key === 'rotation' || key === 'skip') return typeof x === 'string' ? safeId(x) : x;
  if (['page', 'pages', 'at', 'addedAt', 'finishedAt', 'startedAt', 'olCover', 'year'].includes(key)) return num(x);
  return x;
}
const normalize = raw => { const d = scrub(raw || {}); return ({name: d?.name || '', members: d?.members || {}, books: Array.isArray(d?.books) ? d.books : [], meetings: Array.isArray(d?.meetings) ? d.meetings : [], polls: Array.isArray(d?.polls) ? d.polls : [],
  settings: {anonVotes: !!d?.settings?.anonVotes, rotation: d?.settings?.rotation || [], skip: d?.settings?.skip || [], turn: d?.settings?.turn || ''}}); };
const S = {d: blank(), uid: null, imp: [], edit: null, unsub: null, joining: false, open: new Set(), showAll: false, sugg: {b: [], be: []}, pick: {}, tried: new Set(), stale: {}, statYear: ''};

/* Page backdrops: library photos behind each room, rotated daily. All free to reuse; credits in the colophon. */
const PHOTOS = {
  'shannon': ['Shannon Library, UVA', 'Packer1028', 'CC0', 'Shannon_Library,_UVA.jpg'],
  'alderman': ['Alderman Library, UVA', 'Vtn5n', 'Public domain', 'Alderman_Library.JPG'],
  'bowdoin-hl': ['Hawthorne-Longfellow Library, Bowdoin', 'Daderot', 'Public domain', 'Hawthorne-Longfellow_Library_-_Bowdoin_College_-_IMG_7781.JPG'],
  'lamps': ['Books and reading lamps', 'chuttersnap', 'CC0', 'Books_in_stack_with_lamps_(Unsplash).jpg'],
  'stacks': ['A bookshop in towers', 'Eli Francis', 'CC0', 'Old_books_(Unsplash).jpg'],
  'bookplate': ['Bowdoin College Library bookplate', 'Bowdoin College Library', 'Public domain', 'Bowdoin_College_Library_-_DPLA_-_20438d4969641532b93bebf52f151925.jpg'],
  'cabell': ['Old Cabell Hall, home of the UVA Music Library', 'Packer1028', 'CC0', 'Old_Cabell_Hall_interior.jpg'],
  'cabell-fog': ['Old Cabell Hall in the fog', 'JuxtaposedJacob', 'CC0', 'Foggy_Old_Cabell_Hall.png'],
  'chopin': ['Chopin, Polonaise Op. 53, in his hand', 'Frédéric Chopin', 'Public domain', 'Chopin_polonaise_Op._53.jpg'],
  'harper': ['Harper Memorial Library reading room, UChicago', 'Thomas W. Goodspeed', 'Public domain', 'University_of_Chicago_-_THE_READING_ROOM_HARPER_MEMORIAL_LIBRARY.jpg'],
  'woodwork': ['Library woodwork', 'shankar s.', 'CC BY 2.0', 'Love_that_wood_work_inside_the_library!_(20563469858).jpg'],
  'old-books': ['Old books', 'Ch. Maderthoner', 'CC0', 'Old_Books_02.JPG'],
  'jefferson-plan': ["Jefferson's plan of the Rotunda dome room", 'Thomas Jefferson', 'Public domain', 'University_of_Virginia_Rotunda_plan_dome_room_retouched.png'],
  'uva-1856': ['The University of Virginia, 1856', 'Casimir Bohn', 'Public domain', 'University_of_Virginia_1856_(Bohn)_color.jpg'],
  'bowdoin-1845': ['Bowdoin College, 1845', 'Fitz Henry Lane', 'Public domain', 'Bowdoin_College_1845.jpeg'],
  'alderman-postcard': ['Alderman Library postcard', 'Boston Public Library', 'CC BY 2.0', 'Alderman_Library,_University_of_Virginia,_Charlottesville,_Va._(8598916930).jpg'],
  'dome-room': ['The Rotunda Dome Room, UVA', 'Phil Roeder', 'CC BY 2.0', 'RotundaDomeRoom.jpg'],
  'dome-room-2': ['The Dome Room, looking up', 'Alex Proimos', 'CC BY 2.0', 'The_Dome_Room_-_The_Rotunda_-_University_of_Virginia_(5868240156).jpg'],
  'bowdoin-1910': ['Bowdoin College, about 1910', 'Detroit Publishing Co.', 'Public domain', 'Bowdoin_College_c1910_LOC_6a05723u.jpg'],
  'mansueto': ['Inside the Mansueto Library, UChicago', 'Ragettho', 'CC0', 'Mansueto_outage_-_interior.jpg'],
  'mansueto-dome': ['The Mansueto Library dome, UChicago', 'Bohao Zhao', 'CC BY 3.0', 'The_Joe^Rika_Mansueto_Library_-_panoramio.jpg'],
};
const BACKDROPS = {
  gate: ['shannon', 'harper', 'bowdoin-hl', 'dome-room'],
  now: ['shannon', 'lamps', 'bowdoin-hl', 'alderman'],
  next: ['stacks', 'bookplate', 'old-books'],
  meetings: ['cabell', 'chopin', 'cabell-fog'],
  shelf: ['harper', 'woodwork', 'old-books'],
  stats: ['jefferson-plan', 'uva-1856', 'bowdoin-1845', 'alderman-postcard'],
  members: ['dome-room', 'dome-room-2', 'bowdoin-1910'],
  goodreads: ['mansueto', 'mansueto-dome'],
};
function setBackdrop(room) {
  const list = BACKDROPS[room] || BACKDROPS.now;
  const day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);
  const key = list[day % list.length], [title, by] = PHOTOS[key];
  const el = $('#backdrop');
  if (el.dataset.key !== key) { el.dataset.key = key; el.style.backgroundImage = `url("bg/${key}.jpg")`; }
  const c = $('#bgCredit'); if (c) c.textContent = `Pictured: ${title} (${by}).`;
  const v = $('#vistaCap'); if (v) v.textContent = `↖ ${title}`;
}
function photoCredits() {
  const ul = $('#photoCredits'); if (!ul || ul.childElementCount) return;
  ul.innerHTML = Object.values(PHOTOS).map(([t, by, lic, file]) =>
    `<li><a href="https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}" target="_blank" rel="noopener">${esc(t)}</a>, ${esc(by)}, ${esc(lic)}</li>`).join('');
}

/* ---------- gate ---------- */
function gate(msg, {signIn = false, out = false} = {}) {
  $('#gate').hidden = false; $('#app').hidden = true; setBackdrop('gate');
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
  gate('Checking your library card…');
  const email = String(u.email || '').toLowerCase();
  let ok = false;
  try { ok = !!email && (await getDoc(doc(db, 'allowed', email))).exists(); } catch (e) { ok = false; }
  if (!ok) { gate(`${email || 'This account'} isn't on the club's member list. Ask the organizer to add it, or sign in with a different Google account.`, {out: true}); return; }
  S.uid = u.uid; S.joinEmail = email; S.joinName = (u.displayName || email.split('@')[0]).split(' ')[0];
  $('#gate').hidden = true; $('#app').hidden = false;
  render();
  S.unsub = onSnapshot(clubRef, snap => { S.d = normalize(snap.data()); note(''); render(); ensureMe(); fillCovers(); },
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
const hue = t => { let h = 2166136261; for (const ch of String(t)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h % 5 + 1; };
const coverUrl = id => `https://covers.openlibrary.org/b/id/${encodeURIComponent(id)}-M.jpg?default=false`;
const cover = (b, cls='') => `<div class="cover c${hue(b.title)} ${cls}" aria-hidden="true">${b.olCover ? `<img src="${coverUrl(b.olCover)}" alt="" loading="lazy">` : ''}<span class="ct">${esc(b.title)}</span><span class="ca">${esc(b.author||'')}</span></div>`;
// Where to get it: Chicago Public Library (catalog and Libby) and Bookshop.org, which supports independent bookstores.
const getLinks = b => { const q = encodeURIComponent([b.title, b.author].filter(Boolean).join(' '));
  return `Borrow: <a href="https://chipublib.bibliocommons.com/v2/search?query=${q}&searchType=smart" target="_blank" rel="noopener">Chicago Public Library</a> · <a href="https://libbyapp.com/search/chipublib/search/query-${q}/page-1" target="_blank" rel="noopener">Libby</a> · Buy: <a href="https://bookshop.org/search?keywords=${q}" target="_blank" rel="noopener">Bookshop.org</a>`; };
const mapUrl = place => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(place);
const grUrl = b => b.grId ? `https://www.goodreads.com/book/show/${encodeURIComponent(b.grId)}` : `https://www.goodreads.com/search?q=${encodeURIComponent((b.title||'')+' '+(b.author||''))}`;
const grLinks = b => `<a href="${grUrl(b)}" target="_blank" rel="noopener">${b.grId?'Goodreads page':'Find on Goodreads'}</a>` + (b.grId ? ` · <a href="https://www.goodreads.com/review/edit/${encodeURIComponent(b.grId)}" target="_blank" rel="noopener">Rate or review there</a>` : '');
const members = () => Object.entries(S.d.members).map(([id, m]) => ({id, ...m})).sort((a, b) => (a.joined||0) - (b.joined||0));
const nameOf = id => S.d.members[id]?.name || 'Former member';
const avatar = x => `<span class="av c${hue(x.id)}" aria-hidden="true">${esc((x.name || '?').trim().charAt(0).toUpperCase())}</span>`;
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
function sparkle(el) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = el.getBoundingClientRect();
  for (let i = 0; i < 10; i++) {
    const s = document.createElement('span'); s.className = 'spark'; s.textContent = '✦';
    s.style.left = r.left + r.width / 2 + 'px'; s.style.top = r.top + r.height / 2 + 'px';
    const ang = i / 10 * Math.PI * 2, dist = 28 + Math.random() * 22;
    s.animate([{transform: 'translate(-50%,-50%) scale(.4)', opacity: 1}, {transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) scale(1) rotate(90deg)`, opacity: 0}], {duration: 700, easing: 'cubic-bezier(.2,.7,.3,1)'}).onfinish = () => s.remove();
    document.body.append(s);
  }
}
const SHH = ['Shhh!', 'Shhhhh. This is a library.', 'Please keep your voice down.', 'Overdue fines are payable in snacks.', 'Silence is golden. Discussion is better.'];
let shh = 0;
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 4000); }
function note(msg) { const n = $('#notice'); n.textContent = msg; n.hidden = !msg; }

/* ---------- book details and covers from Open Library (free, no key) ---------- */
async function olSearch(q, limit = 6) {
  const p = new URLSearchParams({q, limit, fields: 'key,title,author_name,number_of_pages_median,cover_i,first_publish_year'});
  const r = await fetch('https://openlibrary.org/search.json?' + p);
  if (!r.ok) throw new Error('Open Library ' + r.status);
  return ((await r.json()).docs || []).map(x => ({title: String(x.title || ''), author: String(x.author_name?.[0] || ''), pages: num(x.number_of_pages_median), olCover: num(x.cover_i), year: num(x.first_publish_year)})).filter(x => x.title);
}
const squash = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
function renderSugg(f) {
  const box = $(f === 'b' ? '#bSugg' : '#beSugg'), list = S.sugg[f];
  box.hidden = !list.length;
  box.innerHTML = list.map((x, i) => `<button type="button" class="sg" data-act="sugg" data-f="${f}" data-i="${i}">${cover(x, 'sm')}<span><b>${esc(x.title)}</b><span class="small muted">${[x.author, x.year || '', x.pages ? x.pages + ' pages' : ''].filter(Boolean).map(esc).join(' · ')}</span></span></button>`).join('')
    + (list.length ? `<button type="button" class="link small" data-act="sugg-close" data-f="${f}">None of these</button>` : '');
}
let suggT, suggSeq = 0;
function lookUp(f, q) {
  clearTimeout(suggT);
  if (q.trim().length < 3) { S.sugg[f] = []; renderSugg(f); return; }
  suggT = setTimeout(async () => {
    const seq = ++suggSeq;
    try { const r = await olSearch(q); if (seq === suggSeq) { S.sugg[f] = r; renderSugg(f); } }
    catch (e) { if (seq === suggSeq) { S.sugg[f] = []; renderSugg(f); } }
  }, 450);
}
// Books added before this feature, or typed in by hand, get their cover found once in the background.
async function fillCovers() {
  if (S.filling) return;
  const b = S.d.books.find(x => !x.olCover && !x.olTried && x.title && !S.tried.has(x.id)); if (!b) return;
  S.filling = true; S.tried.add(b.id);
  let hit = null;
  try {
    const r = await olSearch([b.title, b.author].filter(Boolean).join(' '), 5);
    hit = r.find(x => x.olCover && (squash(x.title) === squash(b.title) || squash(x.title).startsWith(squash(b.title)))) || null;
  } catch (e) { S.filling = false; return; }
  const id = b.id;
  await mutate(d => { const x = find(d, id); if (!x || x.olCover) return; x.olTried = true;
    if (hit) { x.olCover = hit.olCover; if (!x.pages && hit.pages) x.pages = hit.pages; if (!x.author && hit.author) x.author = hit.author; } });
  S.filling = false; setTimeout(fillCovers, 300);
}
document.addEventListener('error', e => { if (e.target.matches?.('.cover img')) e.target.remove(); }, true);

// Don't redraw a section while someone is typing in it; catch up when they leave the field.
function busy(sel, key) {
  const box = $(sel), el = document.activeElement;
  if (box.contains(el) && el.matches('input, textarea, select')) { S.stale[key] = true; return true; }
  S.stale[key] = false; return false;
}

/* ---------- rendering ---------- */
function route() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'now';
  for (const n of VIEWS) $('#v-' + n).hidden = n !== v;
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + v));
  setBackdrop(v); photoCredits();
}

function renderNow() {
  const b = current(), soon = nextMeeting();
  const m = (b && S.d.meetings.filter(x => x.bookId === b.id && x.date && daysTo(x.date) >= 0).sort((x, y) => x.date.localeCompare(y.date))[0]) || soon;
  const other = soon && soon !== m ? `<span class="small muted">Club night first: ${esc(stamp(soon.date))}${book(soon.bookId) ? ', ' + esc(book(soon.bookId).title) : ''}</span>` : '';
  $('#progBlock').hidden = $('#qBlock').hidden = !b;
  const going = m ? on(m.rsvp).filter(([, v]) => v === 'yes').map(([id]) => nameOf(id)) : [];
  const slip = m ? `<div class="slip"><div class="sliphead"><span class="label">Date due</span><span class="hand">${daysTo(m.date) === 0 ? 'tonight!' : daysTo(m.date) === 1 ? 'tomorrow!' : daysTo(m.date) + ' days to go'}</span></div>
      <span class="stampdate">${esc(stamp(m.date))}</span>
      <span>${esc(fmtDate(m.date))}${m.time ? ' at ' + esc(fmtTime(m.time)) : ''}</span>${m.place ? `<span><a href="${esc(mapUrl(m.place))}" target="_blank" rel="noopener">${esc(m.place)}</a></span>` : ''}${hostName(m) ? `<span>Hosted by ${esc(hostName(m))}</span>` : ''}
      ${going.length ? `<span class="hand signed">${going.map(esc).join(', ')}</span>` : ''}
      ${other}<button class="link" data-act="go-meet" data-id="${m.id}">RSVP and details</button></div>`
    : `<div class="slip"><div class="sliphead"><span class="label">Date due</span></div><span class="hand">nothing on the books!</span><a href="#meetings">Schedule one</a></div>`;
  if (!b) {
    $('#nowBox').innerHTML = `<div class="current"><div class="info"><h2>Nothing on the desk yet</h2><p class="hand">the reading lamp is on, but nobody's home</p>
      <p class="muted">Nominate books under <a href="#next">Up next</a>, vote, then choose Start reading on the winner. You can also pull candidates from your <a href="#goodreads">Goodreads shelves</a>.</p></div>${slip}</div>`;
    return;
  }
  $('#nowBox').innerHTML = `<div class="current">${cover(b)}
    <div class="info"><span class="label">Shannon Reading Room · now reading</span><h2>${esc(b.title)}</h2><p class="muted">${meta(b)}</p>
      <p class="small">${grLinks(b)} · <button class="link" data-act="edit-book" data-id="${b.id}">Edit</button></p>
      <p class="small">${getLinks(b)}</p>
      <div class="row"><button data-act="finish" data-id="${b.id}">Mark finished</button><button class="link" data-act="unstart" data-id="${b.id}">Move back to nominations</button></div>
    </div>${slip}</div>`;
  const mine = b.progress?.[S.uid], inp = $('#progInput');
  if (document.activeElement !== inp) inp.value = mine ?? '';
  if (b.pages) inp.max = b.pages; else inp.removeAttribute('max');
  const d = m ? Math.max(daysTo(m.date), 1) : 0, left = b.pages - (mine || 0);
  const per = Math.ceil(left / d);
  $('#paceLine').textContent = b.pages && m ? (left > 0 ? (per > 100 ? `a heroic ${per} pages a day gets you there` : `${per} pages a day gets you there`) : 'you finished. show-off.') : '';
  const rows = members().map(x => [x, b.progress?.[x.id] || 0]).sort((a, c) => c[1] - a[1]);
  $('#progList').innerHTML = rows.map(([x, p]) => {
    const pct = b.pages ? Math.min(100, Math.round(p / b.pages * 100)) : 0;
    return `<div class="prog"><span>${esc(x.name)}${x.id === S.uid ? ' <span class="hand">(you)</span>' : ''}</span><div class="bar"><i style="width:${pct}%"></i></div><span class="hand">${!p ? 'spine uncracked' : !b.pages ? 'p. ' + p : pct >= 100 ? 'finished ✦' : 'p. ' + p}</span></div>`;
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
        <span class="small">${getLinks(b)}</span>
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
        <span class="small">${getLinks(b)}</span>
        <div class="row"><button class="${mine ? 'on' : ''}" data-act="vote" data-id="${b.id}" aria-pressed="${mine}">${mine ? 'Voted' : 'Vote'}</button>
          <button data-act="start" data-id="${b.id}" ${cur ? 'disabled title="Finish the current book first"' : ''}>Start reading</button>
          <button data-act="plan" data-id="${b.id}">Schedule</button>
          <button class="link" data-act="del-book" data-id="${b.id}">Remove</button></div></div></div>`;
  }).join('') + `</div>` : `<div class="empty"><span class="hand">The suggestion box is gathering dust.</span> Add the first nomination below, or bring in your to-read shelf from <a href="#goodreads">Goodreads</a>.</div>`;
}

const hostName = m => m.hostId ? nameOf(m.hostId) : (m.host || '');
// Next host: whoever hosted least recently (never hosted comes first, in the order people joined).
function hostSuggestion() {
  const last = {};
  for (const m of S.d.meetings) if (m.hostId && m.date && daysTo(m.date) <= 0 && (!last[m.hostId] || m.date > last[m.hostId])) last[m.hostId] = m.date;
  const booked = new Set(S.d.meetings.filter(m => m.hostId && m.date && daysTo(m.date) > 0).map(m => m.hostId));
  const ms = members().filter(x => !booked.has(x.id));
  if (!ms.length) return null;
  const x = [...ms].sort((p, q) => (last[p.id] || '').localeCompare(last[q.id] || ''))[0];
  return {id: x.id, last: last[x.id] || ''};
}
const came = m => m.came && Object.keys(m.came).length ? on(m.came).map(([id]) => id) : on(m.rsvp).filter(([, v]) => v === 'yes').map(([id]) => id);
function renderMeetings() {
  const sel = $('#mBook'), keep = sel.value;
  sel.innerHTML = `<option value="">Not decided</option>` + S.d.books.filter(b => b.status !== 'finished').map(b => `<option value="${b.id}">${esc(b.title)}</option>`).join('');
  sel.value = keep; if (!sel.value) sel.value = current()?.id || '';
  const hs = $('#mHostId'), hk = hs.value, sug = hostSuggestion(), ms = members();
  hs.innerHTML = `<option value="">Not decided</option>` + ms.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
  hs.value = S.hostTouched ? hk : (sug?.id || '');
  $('#hostHint').textContent = sug ? `Next up to host: ${nameOf(sug.id)}${sug.last ? ', who last hosted ' + fmtShort(sug.last) : ", who hasn't hosted yet"}.` : '';
  if (busy('#meetList', 'meet')) return;
  const up = S.d.meetings.filter(m => m.date && daysTo(m.date) >= 0).sort((a,b) => a.date.localeCompare(b.date));
  const past = S.d.meetings.filter(m => m.date && daysTo(m.date) < 0).sort((a,b) => b.date.localeCompare(a.date));
  const card = (m, isPast) => {
    const r = m.rsvp || {}, by = k => Object.entries(r).filter(([, v]) => v === k).map(([id]) => id), mine = r[S.uid], bk = book(m.bookId);
    const btn = (k, l) => `<button class="${mine === k ? 'on' : ''}" data-act="rsvp" data-id="${m.id}" data-v="${k}" aria-pressed="${mine === k}">${l}</button>`;
    const bring = (m.bring || []).map(x => `<li>${esc(nameOf(x.by))}: ${esc(x.t)}${x.by === S.uid ? ` <button class="link" data-act="del-bring" data-id="${m.id}" data-n="${esc(x.id)}">Remove</button>` : ''}</li>`).join('');
    const where = m.place ? `<a href="${esc(mapUrl(m.place))}" target="_blank" rel="noopener">${esc(m.place)}</a>` : '';
    const bits = [where, hostName(m) ? 'Hosted by ' + esc(hostName(m)) : '', bk ? 'Discussing ' + esc(bk.title) : ''].filter(Boolean).join(' · ');
    const hostSel = `<label class="small muted inline">Host <select data-hostfor="${m.id}" aria-label="Host">${`<option value="">Not decided</option>` + ms.map(x => `<option value="${x.id}" ${m.hostId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>`;
    if (isPast) {
      const c = came(m), guessed = !(m.came && Object.keys(m.came).length);
      if (S.meetEdit === m.id) return card(m, false);
      return `<div class="item" id="mt-${m.id}"><div class="tally"><span class="stampdate sm">${esc(stamp(m.date))}</span></div>
      <div class="body"><span class="title">${esc(fmtDate(m.date))}</span><span class="muted small">${bits}</span>
        <div class="sub"><span class="label">Who came</span><div class="row">${ms.map(x => `<button class="chip ${c.includes(x.id) ? 'on' : ''}" data-act="came" data-id="${m.id}" data-u="${x.id}" aria-pressed="${c.includes(x.id)}">${esc(x.name)}</button>`).join('')}</div>${guessed && c.length ? '<span class="small muted">Filled in from RSVPs. Tap to correct.</span>' : ''}</div>
        <div class="sub"><span class="label">Liner notes</span>${S.recap === m.id
          ? `<form class="grid" data-recap="${m.id}"><textarea class="wide" rows="4" maxlength="3000" aria-label="Liner notes: the meeting recap">${esc(m.recap || '')}</textarea><div class="row wide"><button class="primary" type="submit">Save recap</button><button type="button" data-act="recap-cancel">Cancel</button></div></form>`
          : `${m.recap ? `<p class="recap">${esc(m.recap)}</p><span class="small muted">${m.recapBy ? 'Written by ' + esc(nameOf(m.recapBy)) + '. ' : ''}</span>` : '<span class="small muted">What did you talk about? Best lines, verdicts, what to read next.</span>'}<div class="row"><button data-act="recap" data-id="${m.id}">${m.recap ? 'Edit liner notes' : 'Write the liner notes'}</button></div>`}</div>
        <div class="row"><button class="link" data-act="meet-edit" data-id="${m.id}">Edit date</button><button class="link" data-act="del-meet" data-id="${m.id}">Remove</button></div></div></div>`;
    }
    if (S.meetEdit === m.id) return `<div class="item" id="mt-${m.id}"><div class="tally"><span class="stampdate sm">${esc(stamp(m.date))}</span></div>
      <div class="body"><form class="grid" data-meetedit="${m.id}">
        <label>Date<input name="date" type="date" required value="${esc(m.date)}"></label>
        <label>Time<input name="time" type="time" value="${esc(m.time || '')}"></label>
        <label class="wide">Place<input name="place" maxlength="120" value="${esc(m.place || '')}" placeholder="Address, so it links to a map"></label>
        <label class="wide">Book<select name="bookId"><option value="">Not decided</option>${S.d.books.filter(x => x.status !== 'finished' || x.id === m.bookId).map(x => `<option value="${x.id}" ${x.id === m.bookId ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select></label>
        <label class="wide">Notes<input name="notes" maxlength="300" value="${esc(m.notes || '')}"></label>
        <div class="row wide"><button class="primary" type="submit">Save changes</button><button type="button" data-act="meet-edit-cancel">Cancel</button></div>
      </form></div></div>`;
    return `<div class="item" id="mt-${m.id}"><div class="tally"><span class="stampdate sm">${esc(stamp(m.date))}</span></div>
      <div class="body"><span class="title">${esc(fmtDate(m.date))}${m.time ? ' at ' + esc(fmtTime(m.time)) : ''}</span>
        <span class="muted small">${bits}</span>
        ${m.notes ? `<span>${esc(m.notes)}</span>` : ''}
        <span class="small muted">${[['yes','Going'],['maybe','Maybe'],['no',"Can't make it"]].filter(([k]) => by(k).length).map(([k,l]) => `${l} (${by(k).length}): ${names(by(k))}`).join(' · ') || 'No replies yet.'}</span>
        <div class="row">${btn('yes','Going') + btn('maybe','Maybe') + btn('no',"Can't make it")}</div>
        <div class="sub"><span class="label">Who's bringing what</span>${bring ? `<ul class="bring">${bring}</ul>` : '<span class="small muted">Nothing signed up yet.</span>'}
          <form class="row" data-bring="${m.id}"><input maxlength="80" placeholder="I'll bring…" aria-label="What you'll bring" style="flex:1 1 180px"><button type="submit">Sign up</button></form></div>
        <div class="row">${hostSel}</div>
        <span class="small"><a href="${esc(calUrl(m))}" target="_blank" rel="noopener">Add to Google Calendar</a> · <button class="link" data-act="ics" data-id="${m.id}">Calendar file with reminders</button></span>
        <div class="row"><button data-act="meet-edit" data-id="${m.id}">Edit date and details</button><button data-act="copy-invite" data-id="${m.id}">Copy invite text</button><button class="link" data-act="del-meet" data-id="${m.id}">Remove</button></div></div></div>`;
  };
  $('#meetList').innerHTML = (up.length ? `<div class="list">${up.map(m => card(m)).join('')}</div>` : `<div class="empty">No meetings scheduled. Add a date below and everyone can RSVP here.</div>`)
    + (past.length ? `<p class="label" style="margin-top:20px">Past meetings</p><div class="list">${past.slice(0, S.allPast ? 999 : 4).map(m => card(m, true)).join('')}</div>`
      + (past.length > 4 && !S.allPast ? `<p class="small"><button class="link" data-act="all-past">Show all ${past.length} past meetings</button></p>` : '') : '');
}

/* ---------- stats and year in review ---------- */
const ratingsOf = b => on(b.ratings).map(([, v]) => v);
const avgOf = xs => xs.length ? xs.reduce((p, q) => p + q, 0) / xs.length : 0;
const yearOf = b => b.readIn ? String(b.readIn).slice(0, 4) : b.finishedAt ? String(new Date(b.finishedAt).getFullYear()) : '';
function renderStats() {
  const done = S.d.books.filter(b => b.status === 'finished'), box = $('#statsBox');
  if (!done.length) { box.innerHTML = `<div class="empty">Stats show up once the club has finished books.</div>`; return; }
  const years = [...new Set(done.map(yearOf).filter(Boolean))].sort().reverse();
  if (!years.includes(S.statYear)) S.statYear = years[0] || '';
  const y = S.statYear, yb = done.filter(b => yearOf(b) === y);
  const rated = done.filter(b => ratingsOf(b).length >= 2).map(b => ({b, avg: avgOf(ratingsOf(b)), spread: Math.max(...ratingsOf(b)) - Math.min(...ratingsOf(b))}));
  const fav = [...rated].sort((p, q) => q.avg - p.avg).slice(0, 3);
  const split = rated.filter(x => x.spread >= 2).sort((p, q) => q.spread - p.spread || p.avg - q.avg).slice(0, 3);
  const talked = b => (b.notes || []).length + (b.questions || []).length;
  // Year in review
  const yr = rated.filter(x => yearOf(x.b) === y), top = [...yr].sort((p, q) => q.avg - p.avg)[0], low = [...yr].sort((p, q) => p.avg - q.avg)[0];
  const most = [...yb].sort((p, q) => talked(q) - talked(p))[0], pagesY = yb.reduce((n, b) => n + (b.pages || 0), 0);
  const meetY = S.d.meetings.filter(m => m.date?.startsWith(y) && daysTo(m.date) < 0);
  const review = [`The club read <b>${yb.length}</b> ${yb.length === 1 ? 'book' : 'books'}${pagesY ? `, about <b>${pagesY.toLocaleString()}</b> pages` : ''}${meetY.length ? `, over ${meetY.length} ${meetY.length === 1 ? 'meeting' : 'meetings'}` : ''}.`,
    top ? `Favorite: <b>${esc(top.b.title)}</b> at ${top.avg.toFixed(1)}/5.` : '',
    low && top && low.b !== top.b ? `Least loved: <b>${esc(low.b.title)}</b> at ${low.avg.toFixed(1)}/5.` : '',
    most && talked(most) ? `Most talked about: <b>${esc(most.title)}</b>, with ${talked(most)} notes and questions.` : ''].filter(Boolean);
  const yearRows = [...new Set(done.map(yearOf))].sort().reverse().map(yy => { const bs = done.filter(b => yearOf(b) === yy), rs = bs.flatMap(ratingsOf);
    return `<tr><th scope="row">${esc(yy || 'Undated')}</th><td>${bs.length}</td><td>${bs.reduce((n, b) => n + (b.pages || 0), 0).toLocaleString() || '–'}</td><td>${rs.length ? avgOf(rs).toFixed(1) : '–'}</td></tr>`; }).join('');
  const maxBooks = Math.max(...years.map(yy => done.filter(b => yearOf(b) === yy).length), 1);
  const bars = [...years].reverse().map(yy => { const n = done.filter(b => yearOf(b) === yy).length;
    return `<div class="prog"><span>${esc(yy)}</span><div class="bar"><i style="width:${Math.round(n / maxBooks * 100)}%"></i></div><span>${n} ${n === 1 ? 'book' : 'books'}</span></div>`; }).join('');
  const row = (x, extra) => `<div class="item">${cover(x.b, 'sm')}<div class="body"><span class="title">${esc(x.b.title)}</span><span class="small muted">${extra}</span></div></div>`;
  const pickers = Object.entries(done.filter(b => b.by && ratingsOf(b).length).reduce((o, b) => ((o[b.by] = o[b.by] || []).push(avgOf(ratingsOf(b))), o), {}))
    .map(([id, xs]) => ({id, n: xs.length, avg: avgOf(xs)})).sort((p, q) => q.avg - p.avg);
  const past = S.d.meetings.filter(m => m.date && daysTo(m.date) < 0), ms = members();
  const att = ms.map(x => ({x, n: past.filter(m => came(m).includes(x.id)).length})).sort((p, q) => q.n - p.n);
  const readers = ms.map(x => ({x, rated: done.filter(b => b.ratings?.[x.id]).length, notes: S.d.books.reduce((n, b) => n + (b.notes || []).filter(t => t.by === x.id).length + (b.questions || []).filter(t => t.by === x.id).length, 0)}));
  box.innerHTML = `
    <div class="block review"><div class="head"><h2>Season in review</h2>${years.length > 1 ? `<select id="statYear" aria-label="Year">${years.map(yy => `<option ${yy === y ? 'selected' : ''}>${esc(yy)}</option>`).join('')}</select>` : `<span class="label">${esc(y)}</span>`}</div>
      ${review.map(t => `<p>${t}</p>`).join('')}
      ${yb.length ? `<div class="covers">${yb.map(b => cover(b, 'sm')).join('')}</div>` : ''}</div>
    <div class="block"><h2>Books by year</h2>${bars}
      <table class="stats"><thead><tr><th scope="col">Year</th><th scope="col">Books</th><th scope="col">Pages</th><th scope="col">Avg rating</th></tr></thead><tbody>${yearRows}</tbody></table></div>
    <div class="block"><h2>Club favorites</h2>${fav.length ? fav.map(x => row(x, `${x.avg.toFixed(1)}/5 from ${ratingsOf(x.b).length} ratings`)).join('') : '<p class="small muted">Needs at least two ratings on a book.</p>'}</div>
    <div class="block"><h2>Most divisive</h2>${split.length ? split.map(x => row(x, `Ratings from ${Math.min(...ratingsOf(x.b))} to ${Math.max(...ratingsOf(x.b))} stars. ${on(x.b.ratings).map(([id, v]) => esc(nameOf(id)) + ' ' + v).join(', ')}`)).join('') : '<p class="small muted">No real disagreements yet: no book has ratings two or more stars apart.</p>'}</div>
    <div class="block"><h2>Whose picks scored best</h2>${pickers.length ? pickers.map(p => `<div class="prog"><span>${esc(nameOf(p.id))}</span><div class="bar"><i style="width:${Math.round(p.avg / 5 * 100)}%"></i></div><span>${p.avg.toFixed(1)}/5 · ${p.n}</span></div>`).join('') : '<p class="small muted">Counts books nominated on this page once they are finished and rated.</p>'}</div>
    <div class="block"><h2>Attendance</h2>${past.length ? att.map(a => `<div class="prog"><span>${esc(a.x.name)}</span><div class="bar"><i style="width:${Math.round(a.n / past.length * 100)}%"></i></div><span>${a.n} of ${past.length}</span></div>`).join('') : '<p class="small muted">Shows after the first meeting. Mark who came on each past meeting.</p>'}</div>
    <div class="block"><h2>Readers</h2>${readers.map(r => `<div class="q"><div class="who-row">${avatar(r.x)}<p><b>${esc(r.x.name)}</b></p></div><span class="small muted">${r.rated} rated · ${r.notes} notes and questions</span></div>`).join('')}</div>`;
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
  $('#shelfGrid').hidden = done.length < 2;
  $('#shelfGrid').innerHTML = done.map(b => { const rs = ratingsOf(b);
    return `<button class="link" data-act="jump" data-id="${b.id}" style="display:flex;flex-direction:column;gap:6px;text-align:left;color:inherit;min-width:0">${cover(b)}<span class="r">${rs.length ? '★ ' + avgOf(rs).toFixed(1) : 'Not rated'}</span></button>`; }).join('');
  $('#shelfList').innerHTML = done.length ? `<div class="list">` + done.map(b => {
    const rs = on(b.ratings), avg = rs.length ? (rs.reduce((n,[, v]) => n+v, 0) / rs.length).toFixed(1) : null, mine = b.ratings?.[S.uid] || 0;
    return `<div class="item" id="s-${b.id}">${cover(b,'sm')}<div class="body"><span class="title">${esc(b.title)}</span><span class="muted small">${meta(b)}${b.readIn ? ' · read in ' + esc(b.readIn) : b.finishedAt ? ' · finished ' + new Date(b.finishedAt).toLocaleDateString(undefined,{month:'short',year:'numeric'}) : ''}</span>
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
    return `<div class="q"><div class="who-row">${avatar(x)}<p><b>${esc(x.name)}</b>${x.id === S.uid ? ' <span class="muted small">(you)</span>' : ''}</p></div><span class="small muted">${rated ? rated + ' rated' : ''}</span></div>`;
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
  document.title = S.d.name || 'Book Club';
  $('#meName').textContent = S.d.members[S.uid]?.name || S.joinName || '';
  route(); renderNow(); renderTalk(); renderPlan(); renderTurn(); renderNext(); renderPolls(); renderMeetings(); renderShelf(); renderStats(); renderMembers(); renderImport();
}

/* ---------- actions ---------- */
function armed(el, label = 'Tap again to remove') { if (el.dataset.armed) return true; el.dataset.armed = '1'; el.textContent = label; return false; }
const acts = {
  sugg(el) {
    const f = el.dataset.f, x = S.sugg[f][+el.dataset.i]; if (!x) return;
    const p = f === 'b' ? 'b' : 'be';
    $('#' + p + 'Title').value = x.title; if (x.author) $('#' + p + 'Author').value = x.author; if (x.pages) $('#' + p + 'Pages').value = x.pages;
    S.pick[f] = {title: x.title, olCover: x.olCover}; if (f === 'be') $('#beNoCover').checked = false;
    S.sugg[f] = []; renderSugg(f); $('#' + p + 'Title').focus();
  },
  'sugg-close'(el) { const f = el.dataset.f; S.sugg[f] = []; renderSugg(f); },
  'be-lookup'() { const q = [$('#beTitle').value, $('#beAuthor').value].filter(Boolean).join(' '); lookUp('be', q); toast('Looking up on Open Library…'); },
  came(el) { const id = el.dataset.id, u = el.dataset.u;
    mutate(d => { const m = d.meetings.find(x => x.id === id); if (!m) return;
      const c = m.came && Object.keys(m.came).length ? {...m.came} : Object.fromEntries(on(m.rsvp).filter(([, v]) => v === 'yes').map(([k]) => [k, true]));
      c[u] = !c[u]; m.came = c; }); },
  recap(el) { S.recap = el.dataset.id; renderMeetings(); $(`form[data-recap="${el.dataset.id}"] textarea`)?.focus(); },
  'recap-cancel'() { S.recap = null; document.activeElement?.blur(); renderMeetings(); },
  'del-bring'(el) { const id = el.dataset.id, n = el.dataset.n; mutate(d => { const m = d.meetings.find(x => x.id === id); if (m) m.bring = (m.bring || []).filter(x => x.id !== n); }); },
  'all-past'() { S.allPast = true; renderMeetings(); },
  'go-meet'(el) { const id = el.dataset.id; location.hash = '#meetings';
    requestAnimationFrame(() => setTimeout(() => { const t = document.getElementById('mt-' + id); if (t) { t.scrollIntoView({behavior: 'smooth', block: 'start'}); t.animate?.([{background: 'var(--accent-soft)'}, {background: 'transparent'}], {duration: 1600}); } }, 60)); },
  'meet-edit'(el) { S.meetEdit = el.dataset.id; renderMeetings(); const t = document.getElementById('mt-' + S.meetEdit); t?.scrollIntoView({block: 'nearest'}); t?.querySelector('input')?.focus(); },
  'meet-edit-cancel'() { S.meetEdit = null; document.activeElement?.blur(); renderMeetings(); },
  jump(el) { const t = document.getElementById('s-' + el.dataset.id); if (t) { t.scrollIntoView({behavior: 'smooth', block: 'start'}); t.animate?.([{background: 'var(--accent-soft)'}, {background: 'transparent'}], {duration: 1400}); } },
  'sign-out'() { signOut(auth); },
  shh() { toast(SHH[shh++ % SHH.length]); },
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
    $('#beNoCover').checked = false; S.pick.be = null; S.sugg.be = []; renderSugg('be');
    $('#beCoverNote').textContent = b.olCover ? 'Has a cover from Open Library.' : 'No cover yet.';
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
  finish(el) { const id = el.dataset.id, at = Date.now(); mutate(d => { const b = find(d, id); if (b) { b.status = 'finished'; b.finishedAt = at; } }, 'Into the stacks it goes! Add your rating.'); location.hash = '#shelf'; },
  rate(el) { const id = el.dataset.id, n = +el.dataset.n, u = S.uid; if (n === 5 && book(id)?.ratings?.[u] !== 5) sparkle(el); mutate(d => { const b = find(d, id); if (b) b.ratings = {...b.ratings, [u]: b.ratings?.[u] === n ? 0 : n}; }); },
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
  const id = b.id, u = S.uid; mutate(d => { const x = find(d, id); if (x) x.progress = {...x.progress, [u]: n}; }, 'Bookmark moved to page ' + n + '.');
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
  if ($('#beNoCover').checked) Object.assign(upd, {olCover: 0, olTried: true});
  else if (S.pick.be?.olCover) Object.assign(upd, {olCover: S.pick.be.olCover, olTried: true});
  $('#bookEdit').hidden = true; S.editBook = null; S.pick.be = null; S.sugg.be = []; renderSugg('be');
  mutate(d => { const b = find(d, id); if (b) { Object.assign(b, upd); if (b.status !== 'planned') delete b.when; } }, 'Book saved.');
});
$('#pollForm').addEventListener('submit', e => {
  e.preventDefault();
  const options = [...$('#pOpts').children].map(r => ({id: nid() + Math.random().toString(36).slice(2, 4), date: r.querySelector('.po-date').value, time: r.querySelector('.po-time').value})).filter(o => o.date);
  if (!options.length) { toast('Add at least one date.'); return; }
  const bk = book($('#pBook').value);
  const pl = {id: nid(), title: $('#pTitle').value.trim() || toDate(options.map(o => o.date).sort()[0]).toLocaleDateString(undefined, {month: 'long'}) + ' meeting', bookId: bk?.id || '', place: $('#pPlace').value.trim(), options, votes: {}, by: S.uid, at: Date.now()};
  resetPollForm(); $('#pollForm').closest('details')?.removeAttribute('open'); mutate(d => { d.polls.push(pl); }, 'Dates proposed. Everyone can mark which work.');
  $('#pollList').scrollIntoView({block: 'start'});
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-addopt]'); if (!f) return; e.preventDefault();
  const [di, ti] = f.querySelectorAll('input'); if (!di.value) return;
  const o = {id: nid(), date: di.value, time: ti.value}, pid = f.dataset.addopt; document.activeElement?.blur();
  mutate(d => { const pl = d.polls.find(x => x.id === pid); if (pl) pl.options = [...pl.options, o]; });
});
document.addEventListener('focusout', () => setTimeout(() => {
  if (S.pollStale && !$('#pollList').contains(document.activeElement)) renderPolls();
  if (S.stale.meet && !$('#meetList').contains(document.activeElement)) renderMeetings();
}, 0));
$('#mHostId').addEventListener('change', () => { S.hostTouched = true; });
document.addEventListener('change', e => {
  const t = e.target;
  if (t.matches('select[data-hostfor]')) { const id = t.dataset.hostfor, v = t.value; t.blur(); mutate(d => { const m = d.meetings.find(x => x.id === id); if (m) { m.hostId = v; m.host = ''; } }, v ? nameOf(v) + ' is hosting.' : 'Host cleared.'); }
  if (t.id === 'statYear') { S.statYear = t.value; renderStats(); }
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-meetedit]'); if (!f) return; e.preventDefault();
  const id = f.dataset.meetedit, v = k => f.elements[k].value.trim();
  const x = {date: v('date'), time: v('time'), place: v('place').slice(0, 120), bookId: v('bookId'), notes: v('notes').slice(0, 300)};
  if (!x.date) return; S.meetEdit = null; document.activeElement?.blur();
  mutate(d => { const m = d.meetings.find(y => y.id === id); if (m) Object.assign(m, x); }, 'Meeting updated.');
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-bring]'), r = e.target.closest('form[data-recap]'); if (!f && !r) return; e.preventDefault();
  if (f) { const i = f.querySelector('input'), t = i.value.trim().slice(0, 80), id = f.dataset.bring, x = {id: nid(), by: S.uid, t}; if (!t) return; i.value = ''; i.blur();
    mutate(d => { const m = d.meetings.find(y => y.id === id); if (m) m.bring = [...(m.bring || []), x]; }, 'Noted. Very generous of you.'); }
  if (r) { const t = r.querySelector('textarea').value.trim().slice(0, 3000), id = r.dataset.recap, u = S.uid; S.recap = null; document.activeElement?.blur();
    mutate(d => { const m = d.meetings.find(y => y.id === id); if (m) { m.recap = t; m.recapBy = t ? u : ''; } }, 'Liner notes filed.'); }
});
// Phone app: show how to add it to the home screen, unless it's already open from there.
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
$('#installBlock').hidden = !!standalone;
$('#installIos').hidden = !/iPhone|iPad|iPod/.test(navigator.userAgent) && /Android/.test(navigator.userAgent);
$('#installAndroid').hidden = /iPhone|iPad|iPod/.test(navigator.userAgent);
resetPollForm();
$('#bGr').addEventListener('input', e => { const g = parseGr(e.target.value); if (g && !$('#bTitle').value) { $('#bTitle').value = g.title; lookUp('b', g.title); } });
$('#bTitle').addEventListener('input', e => { if (S.pick.b && S.pick.b.title !== e.target.value) S.pick.b = null; lookUp('b', e.target.value); });
$('#bookForm').addEventListener('submit', e => {
  e.preventDefault(); const title = $('#bTitle').value.trim(); if (!title) return;
  const b = {id: nid(), title, author: $('#bAuthor').value.trim(), pages: parseInt($('#bPages').value, 10) || 0, grId: parseGr($('#bGr').value)?.grId || '', status: 'nominated', by: S.uid, addedAt: Date.now(), votes: {}, progress: {}, ratings: {}, questions: []};
  const when = $('#bWhen').value.trim(); if (when) { b.status = 'planned'; b.when = when; }
  if (S.pick.b?.olCover && S.pick.b.title === title) { b.olCover = S.pick.b.olCover; b.olTried = true; }
  S.pick.b = null; S.sugg.b = []; renderSugg('b');
  e.target.closest('details')?.removeAttribute('open');
  e.target.reset(); mutate(d => { d.books.push(b); }, when ? 'Added to the schedule.' : 'Nominated. May the best book win.');
});
$('#meetForm').addEventListener('submit', e => {
  e.preventDefault();
  const m = {id: nid(), date: $('#mDate').value, time: $('#mTime').value, place: $('#mPlace').value.trim(), host: '', hostId: $('#mHostId').value, bookId: $('#mBook').value, notes: $('#mNotes').value.trim(), rsvp: {}, bring: []};
  e.target.reset(); S.hostTouched = false; e.target.closest('details')?.removeAttribute('open'); mutate(d => { d.meetings.push(m); }, 'On the calendar. Spread the word (quietly).');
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
