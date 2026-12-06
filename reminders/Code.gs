/**
 * Book club reminders, sent from your own Gmail and Google Calendar.
 * Runs once a day. Setup steps are in the README under "Email reminders".
 *
 * Every day it:
 *  1. Puts each upcoming meeting on your Google Calendar and invites every member.
 *  2. Emails everyone a week before and the day before each meeting, with who's coming.
 *  3. Nudges anyone who hasn't answered an open date poll (every few days, not daily).
 */
const CONFIG = {
  PROJECT_ID: 'PASTE_FIREBASE_PROJECT_ID',
  SITE_URL: 'https://preischer.github.io/homewood-book-club/',
  REMIND_DAYS_BEFORE: [7, 1],
  CALENDAR_INVITES: true,
  POLL_NUDGE_AFTER_DAYS: 2,   // wait this long after a poll opens before nudging
  POLL_NUDGE_EVERY_DAYS: 3,   // then nudge each person at most this often
};

let DRY_RUN = false;

/** Run this once from the editor: it schedules the daily run and does a first run. */
function setUp() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'runDaily').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('runDaily').timeBased().everyDays(1).atHour(9).create();
  runDaily();
}

/** Shows what would be sent today in the execution log, without sending anything. */
function preview() {
  DRY_RUN = true;
  runDaily();
}

function runDaily() {
  if (CONFIG.PROJECT_ID.indexOf('PASTE') === 0) throw new Error('Set CONFIG.PROJECT_ID to your Firebase project ID first.');
  const club = readClub_();
  if (!club) { console.log('No club record yet. Sign in to the site once, then try again.'); return; }
  const people = people_(club);
  if (CONFIG.CALENDAR_INVITES) syncCalendar_(club, people);
  meetingReminders_(club, people);
  pollNudges_(club, people);
}

/* ---------- reading the club record from Firestore ---------- */
function firestore_(path) {
  const url = 'https://firestore.googleapis.com/v1/projects/' + CONFIG.PROJECT_ID + '/databases/(default)/documents/' + path;
  const res = UrlFetchApp.fetch(url, {
    headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': CONFIG.PROJECT_ID},
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code === 404) return null;
  if (code !== 200) throw new Error('Firestore answered ' + code + ': ' + res.getContentText().slice(0, 400));
  return JSON.parse(res.getContentText());
}
function plain_(v) {
  if (!v) return null;
  if ('mapValue' in v) { const o = {}, f = v.mapValue.fields || {}; Object.keys(f).forEach(k => o[k] = plain_(f[k])); return o; }
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(plain_);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  return null;
}
function readClub_() {
  const doc = firestore_('club/main');
  if (!doc) return null;
  const c = plain_({mapValue: {fields: doc.fields || {}}});
  c.members = c.members || {}; c.books = c.books || []; c.meetings = c.meetings || []; c.polls = c.polls || [];
  return c;
}
/** Everyone on the allowed list, plus which signed-in member each address belongs to. */
function people_(club) {
  const list = firestore_('allowed?pageSize=300');
  const allowed = ((list && list.documents) || []).map(d => decodeURIComponent(d.name.split('/').pop()).toLowerCase());
  const byUid = {};
  Object.keys(club.members).forEach(id => { const e = (club.members[id].email || '').toLowerCase(); if (e && allowed.indexOf(e) >= 0) byUid[id] = e; });
  return {all: allowed, byUid: byUid, name: id => (club.members[id] && club.members[id].name) || 'Someone'};
}

/* ---------- dates ---------- */
function tz_() { return Session.getScriptTimeZone(); }
function utcDay_(ymd) { const p = ymd.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); }
function daysUntil_(ymd) { return Math.round((utcDay_(ymd) - utcDay_(Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'))) / 864e5); }
function when_(m) {
  const d = Utilities.parseDate(m.date + ' 12:00', tz_(), 'yyyy-MM-dd HH:mm');
  let s = Utilities.formatDate(d, tz_(), 'EEEE, MMMM d');
  if (m.time) s += ' at ' + Utilities.formatDate(Utilities.parseDate(m.date + ' ' + m.time, tz_(), 'yyyy-MM-dd HH:mm'), tz_(), 'h:mm a');
  return s;
}
function shortDay_(o) { return Utilities.formatDate(Utilities.parseDate(o.date + ' 12:00', tz_(), 'yyyy-MM-dd HH:mm'), tz_(), 'EEE, MMM d') + (o.time ? ' at ' + Utilities.formatDate(Utilities.parseDate(o.date + ' ' + o.time, tz_(), 'yyyy-MM-dd HH:mm'), tz_(), 'h:mm a') : ''); }
function bookOf_(club, id) { return club.books.filter(b => b.id === id)[0] || null; }
function esc_(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]); }

/* ---------- sending ---------- */
function send_(to, bcc, subject, lines, clubName) {
  const text = lines.join('\n');
  const html = lines.map(l => l === '' ? '<br>' : '<div>' + esc_(l).replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>') + '</div>').join('');
  if (DRY_RUN) { console.log('WOULD EMAIL to=' + to + (bcc.length ? ' bcc=' + bcc.join(',') : '') + '\nSubject: ' + subject + '\n' + text); return; }
  MailApp.sendEmail({to: to, bcc: bcc.join(','), subject: subject, body: text, htmlBody: html, name: clubName});
}
function once_(key) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(key)) return false;
  if (!DRY_RUN) props.setProperty(key, String(Date.now()));
  return true;
}

/* ---------- 1. calendar invites ---------- */
function syncCalendar_(club, people) {
  const props = PropertiesService.getScriptProperties(), cal = CalendarApp.getDefaultCalendar();
  const me = (Session.getEffectiveUser().getEmail() || '').toLowerCase();
  const guests = people.all.filter(e => e !== me);
  const live = {};
  club.meetings.filter(m => m.date && daysUntil_(m.date) >= 0).forEach(m => {
    live[m.id] = true;
    const bk = bookOf_(club, m.bookId), title = (club.name || 'Book club') + (bk ? ': ' + bk.title : '');
    const sig = [m.date, m.time, m.place, title].join('|'), saved = JSON.parse(props.getProperty('event:' + m.id) || 'null');
    let ev = saved && cal.getEventById(saved.id);
    if (ev && saved.sig !== sig) { if (DRY_RUN) console.log('WOULD MOVE calendar event for ' + m.date); else ev.deleteEvent(); ev = null; }
    if (ev) { guests.forEach(g => { if (!ev.getGuestByEmail(g) && !DRY_RUN) ev.addGuest(g); }); return; }
    if (daysUntil_(m.date) < 1) return;   // don't send invites for a meeting that's today
    const opts = {location: m.place || '', description: [m.notes, 'RSVP and details: ' + CONFIG.SITE_URL + '#meetings'].filter(Boolean).join('\n\n'), guests: guests.join(','), sendInvites: true};
    if (DRY_RUN) { console.log('WOULD INVITE ' + guests.join(', ') + ' to "' + title + '" on ' + when_(m)); return; }
    if (m.time) {
      const start = Utilities.parseDate(m.date + ' ' + m.time, tz_(), 'yyyy-MM-dd HH:mm');
      ev = cal.createEvent(title, start, new Date(start.getTime() + 2 * 36e5), opts);
    } else {
      ev = cal.createAllDayEvent(title, Utilities.parseDate(m.date + ' 12:00', tz_(), 'yyyy-MM-dd HH:mm'), opts);
    }
    props.setProperty('event:' + m.id, JSON.stringify({id: ev.getId(), sig: sig}));
  });
  // Meetings removed from the site come off the calendar too.
  Object.keys(props.getProperties()).filter(k => k.indexOf('event:') === 0 && !live[k.slice(6)]).forEach(k => {
    const saved = JSON.parse(props.getProperty(k)), m = club.meetings.filter(x => x.id === k.slice(6))[0];
    if (m && daysUntil_(m.date) < 0) { if (!DRY_RUN) props.deleteProperty(k); return; }   // past meeting: leave it on the calendar
    const ev = cal.getEventById(saved.id);
    if (DRY_RUN) { console.log('WOULD REMOVE a calendar event for a deleted meeting'); return; }
    if (ev) ev.deleteEvent();
    props.deleteProperty(k);
  });
}

/* ---------- 2. meeting reminders ---------- */
function meetingReminders_(club, people) {
  const me = Session.getEffectiveUser().getEmail();
  club.meetings.forEach(m => {
    if (!m.date) return;
    const d = daysUntil_(m.date);
    if (CONFIG.REMIND_DAYS_BEFORE.indexOf(d) < 0 || !once_('remind:' + m.id + ':' + m.date + ':' + d)) return;
    const bk = bookOf_(club, m.bookId), rsvp = m.rsvp || {};
    const ids = Object.keys(people.byUid), group = k => ids.filter(id => rsvp[id] === k).map(people.name);
    const unanswered = ids.filter(id => !rsvp[id]).map(people.name);
    const notJoined = people.all.length - ids.length;
    const lines = [
      (d === 1 ? 'Book club is tomorrow.' : 'Book club is in ' + d + ' days.') + (bk && d > 1 ? ' Time to finish ' + bk.title + '.' : ''),
      '',
      'When: ' + when_(m),
      m.place ? 'Where: ' + m.place : '',
      bk ? 'Book: ' + bk.title + (bk.author ? ' by ' + bk.author : '') : '',
      m.notes ? 'Notes: ' + m.notes : '',
      '',
      group('yes').length ? 'Going: ' + group('yes').join(', ') : '',
      group('maybe').length ? 'Maybe: ' + group('maybe').join(', ') : '',
      group('no').length ? "Can't make it: " + group('no').join(', ') : '',
      unanswered.length || notJoined ? "Haven't answered: " + unanswered.concat(notJoined ? [notJoined + (notJoined === 1 ? ' person who hasn\'t' : ' people who haven\'t') + ' signed in yet'] : []).join(', ') : '',
      '',
      'RSVP and details: ' + CONFIG.SITE_URL + '#meetings'
    ].filter((l, i, a) => l !== '' || (a[i - 1] !== '' && i > 0));
    const subject = (d === 1 ? 'Tomorrow: ' : 'In ' + d + ' days: ') + (club.name || 'Book club') + (bk ? ', ' + bk.title : '');
    send_(me, people.all.filter(e => e !== me.toLowerCase()), subject, lines, club.name || 'Book club');
  });
}

/* ---------- 3. date poll nudges ---------- */
function pollNudges_(club, people) {
  const props = PropertiesService.getScriptProperties(), now = Date.now();
  club.polls.forEach(pl => {
    if ((now - (pl.at || 0)) / 864e5 < CONFIG.POLL_NUDGE_AFTER_DAYS || !(pl.options || []).length) return;
    const votes = pl.votes || {}, answered = {};
    Object.keys(votes).forEach(id => { const v = votes[id] || {}; if (Object.keys(v).some(k => v[k])) answered[id] = true; });
    const waiting = people.all.filter(e => !Object.keys(people.byUid).some(id => people.byUid[id] === e && answered[id]));
    const bk = bookOf_(club, pl.bookId);
    waiting.forEach(e => {
      const key = 'nudge:' + pl.id + ':' + e, last = Number(props.getProperty(key) || 0);
      if (last && (now - last) / 864e5 < CONFIG.POLL_NUDGE_EVERY_DAYS) return;
      const opts = pl.options.slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).map(o => '- ' + shortDay_(o));
      send_(e, [], 'Which dates work for the ' + pl.title + '?', [
        'We\'re picking a date for the ' + pl.title + (bk ? ' (' + bk.title + ')' : '') + '. Could you mark which of these work for you?', '',
        ...opts, '',
        'Mark your dates: ' + CONFIG.SITE_URL + '#meetings'
      ], club.name || 'Book club');
      if (!DRY_RUN) props.setProperty(key, String(now));
    });
  });
}
