# Homewood Book Club

A private book club site: the current book and everyone's progress, a reading schedule, nominations and voting (optionally anonymous), a rotation for whose turn it is to pick, date polls that turn into meetings with RSVPs and calendar reminders, spoiler-safe notes and favorite passages, a rated shelf, suggestions from Claude, and Goodreads import and export.

- **Hosting:** GitHub Pages (free, static files only).
- **Sign-in and data:** Firebase (free Spark plan). Members sign in with Google.
- **Who gets in:** only addresses you list in Firestore's `allowed` collection. Google confirms who each person is, and Firestore's rules refuse everyone else on Google's servers, not in the page. The page code and Firebase config are public, and that's fine: they contain no secrets.

## What's on the site
- **Reading Room:** the current book with its cover, everyone's page progress, spoiler-safe notes and passages, and Program notes (questions for the meeting). Links to borrow it from Chicago Public Library or Libby, or buy it from Bookshop.org.
- **Up next:** whose turn it is to pick, the reading schedule, nominations with voting, and Add a book, which looks up title, author, pages and cover on Open Library as you type.
- **Meetings:** date polls, RSVPs, a suggested host (whoever hosted least recently), addresses that open in Maps, who's bringing what, calendar links, and for past meetings, who came and the Liner notes (a recap).
- **The Stacks:** everything the club has finished, as a wall of covers, with ratings and saved notes.
- **Archives:** Season in review for each year, books by year, club favorites, the most divisive books, whose picks scored best, and attendance.
- **Members:** whose turn to pick, club settings, and how to put the site on your home screen like an app.
- **Covers** come from Open Library (free, no account). Books without one get found in the background. To fix a wrong cover, choose Edit on the book, then Look up details and cover, or Use a plain cover.

The look is an homage to the University of Virginia Library: the green-shaded lamps and oak of Shannon Library's reading rooms, set in Caslon, with Music Library touches (Program notes, Liner notes, Season in review, and a staff-line divider).

## One-time setup (about 15 minutes)

### 1. Create the Firebase project
1. Go to https://console.firebase.google.com and click **Create a project**. Name it something like `book-club`. You can turn off Google Analytics.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable.** Pick your support email and save.
3. **Build → Firestore Database → Create database.** Choose a location near you and start in **production mode**.
4. In Firestore, open the **Rules** tab, replace everything with the contents of `firestore.rules` from this repo, and click **Publish**.

### 2. Add the members
In **Firestore → Data**, click **Start collection**:
- Collection ID: `allowed`
- Document ID: the member's Gmail address in **lowercase**, for example `someone@gmail.com`
- Add one field so Firebase accepts the document, for example `name` (string) = `Forrest`

Repeat **Add document** for each person, including **yourself**: currently you, Forrest, Marin, Aidan and Tess. To remove someone later, delete their document.

The club starts with the reading schedule in `seed.js`. It is written once, the first time a member signs in; after that, edit everything on the site.

### 3. Connect the site to Firebase
1. **Project settings** (gear icon) → **Your apps** → the **</>** (Web) icon. Register the app; you don't need Firebase Hosting.
2. Copy the `apiKey`, `authDomain`, `projectId` and `appId` values into `config.js` and commit that change.

### 4. Publish on GitHub Pages
1. In this repository: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, folder `/ (root)`. Save.
2. After a minute the site is at `https://<your-username>.github.io/<repo-name>/`.
3. Back in Firebase: **Authentication → Settings → Authorized domains → Add domain** → `<your-username>.github.io`.

### 5. Invite people
Send the link. Each member clicks **Sign in with Google** and picks the account you added. Anyone else sees "isn't on the club's member list" and no club data.

## Security
- **Who can see anything:** only Google accounts listed in Firestore's `allowed` collection. The check runs in Firestore's rules on Google's servers, so the public page code can't get around it. Anyone else who signs in sees "isn't on the club's member list" and no club data.
- **What's public:** this repository and the Firebase web settings in `config.js`. Neither contains member addresses or secrets. Member addresses live only in Firebase.
- **The Firebase key** is restricted to `preischer.github.io` and the project's own sign-in page, and to the sign-in and database services, so nobody can use it from elsewhere or for anything else.
- **Rules:** members can read and edit the club record, nobody can delete it from the website, and its shape is checked on every save. The member list can only be changed in the Firebase console.
- **Page hardening:** a Content-Security-Policy only lets the page load code from itself and Google's Firebase servers (plus book details from Open Library), and club data is cleaned when it loads, so a bad value saved by someone can't run code in other members' browsers.
- **Your Google account owns all of this.** Keep 2-Step Verification on for it.
- If you ever give an AI tool or another computer access to the Firebase CLI, run `firebase logout` there afterwards, or remove "Firebase CLI" at https://myaccount.google.com/permissions.

## Email reminders from your Gmail (optional, free)

`reminders/Code.gs` is a Google Apps Script that runs once a day in your own Google account. It:
- puts each upcoming meeting on your Google Calendar and invites every member, so it lands on their calendars with their usual alerts;
- emails everyone a week before and the day before each meeting, with who's going, who's a maybe and who hasn't answered;
- nudges anyone who hasn't marked dates on an open date poll, at most every few days.

Everything is sent from your Gmail. Members get the reminder emails as BCC, so they don't see each other's addresses.

1. Go to https://script.google.com while signed in to the Google account that owns the Firebase project, and click **New project**. Name it `Book club reminders`.
2. Replace the contents of `Code.gs` with `reminders/Code.gs` from this repo. At the top, set `PROJECT_ID` to your Firebase project ID (the same one in `config.js`).
3. Click the gear icon (**Project Settings**), tick **Show "appsscript.json" manifest file in editor**, and set **Time zone** to yours.
4. Back in the editor, open `appsscript.json` and replace it with `reminders/appsscript.json` from this repo. Then change its `timeZone` to match step 3, for example `America/New_York` or `America/Los_Angeles`.
5. Pick **preview** in the function menu and click **Run**. Google asks you to allow access to your email, calendar and Firebase data; you may see "Google hasn't verified this app", which is expected for your own script (click **Advanced → Go to Book club reminders**). The log shows what it *would* send today, without sending anything.
6. When the preview looks right, pick **setUp** and click **Run**. That schedules the daily run at about 9 a.m. and does the first run.

Change `REMIND_DAYS_BEFORE`, `CALENDAR_INVITES` or the nudge timing at the top of the script any time. Members' addresses come from the `allowed` list, so adding someone there also adds them to reminders.

## Good to know
- The repository can be public; it holds no member data or addresses. If you'd rather keep it private, GitHub Pages on a private repo needs a paid GitHub plan.
- Changes save immediately and show up live for everyone who has the page open.
- Goodreads has no public API anymore, so there's no live sync. Books come in through your Goodreads library export (CSV) or a pasted Goodreads link, and go back out as a file each member imports on Goodreads.
- If you change `firestore.rules` later (it was updated for date polls and club settings), paste the new version into Firestore → Rules and publish again.
- Free-plan limits (50,000 reads and 20,000 writes a day) are far beyond what a book club uses.

## Photos

Each room has library photos behind it, rotated daily: UVA (Shannon, Alderman, the Rotunda, Old Cabell Hall and its Music Library), Bowdoin's Hawthorne-Longfellow Library and UChicago's Harper and Mansueto libraries, plus a few stock shots. They live in `bg/` as small JPEGs. All come from Wikimedia Commons and are public domain, CC0, CC BY 2.0 or CC BY 3.0. The site's footer lists each one with its author, license and a link to its Commons page. To add one, drop a JPEG of about 1280px into `bg/` and add it to `PHOTOS` and `BACKDROPS` in `app.js`.
