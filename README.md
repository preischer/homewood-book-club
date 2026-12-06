# Homewood Book Club

A private book club site: the current book and everyone's progress, a reading schedule, nominations and voting (optionally anonymous), a rotation for whose turn it is to pick, date polls that turn into meetings with RSVPs and calendar reminders, spoiler-safe notes and favorite passages, a rated shelf, suggestions from Claude, and Goodreads import and export.

- **Hosting:** GitHub Pages (free, static files only).
- **Sign-in and data:** Firebase (free Spark plan). Members sign in with Google.
- **Who gets in:** only addresses you list in Firestore's `allowed` collection. Google confirms who each person is, and Firestore's rules refuse everyone else on Google's servers, not in the page. The page code and Firebase config are public, and that's fine: they contain no secrets.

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

## Good to know
- The repository can be public; it holds no member data or addresses. If you'd rather keep it private, GitHub Pages on a private repo needs a paid GitHub plan.
- Changes save immediately and show up live for everyone who has the page open.
- Goodreads has no public API anymore, so there's no live sync. Books come in through your Goodreads library export (CSV) or a pasted Goodreads link, and go back out as a file each member imports on Goodreads.
- If you change `firestore.rules` later (it was updated for date polls and club settings), paste the new version into Firestore → Rules and publish again.
- Free-plan limits (50,000 reads and 20,000 writes a day) are far beyond what a book club uses.
