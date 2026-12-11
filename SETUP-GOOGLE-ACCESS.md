# Granitic Sales & Finance access setup

The app is a static site for GitHub Pages. Firebase Authentication provides Google sign-in, and Cloud Firestore stores approval status, teams and each team's records. The public HTML contains no demo client records or company bank account number.

## Firebase setup already completed

- Firebase project: `granitic-sales-and-finance`
- Web app: `Granitic Sales and Finance Dashboard`
- Google sign-in enabled; public support email set to `oris@graniticgroup.com`
- Cloud Firestore created in `asia-east2`

## Before publishing

1. Publish the current `firestore.rules` in **Firebase Console → Firestore Database → Rules**. The rules limit each team to its own records and give super admins access to every team (see **Teams and super admins** below).
2. Confirm Google sign-in is enabled at **Authentication → Sign-in method**.
3. In **Authentication → Settings → Authorized domains**, add the GitHub Pages hostname after you create the repository (for example, `yourname.github.io`, without protocol or path).
4. Put these files together at the repository root; rename `sales-finance-demo.html` to `index.html`:
   - `index.html`
   - `auth.js`
   - `firebase-config.js`
   - `granitic-logo.png`
   - `granitic-company-chop.png`
5. Enable GitHub Pages for the `main` branch and repository root. Open the deployed HTTPS URL.

## Bootstrap the first administrator

1. Sign in once using the intended administrator’s Google account. The app records the account as pending and signs it out.
2. In **Firebase Console → Authentication → Users**, copy that account’s UID.
3. In **Firestore Data**, create collection `admins` and a document whose document ID is that UID. A field such as `role: "admin"` is optional.
4. Sign in again. An account with an `admins/{uid}` document can enter and manage approvals.
5. Other users sign in once to create pending requests. The admin can approve or reject them from **Account access**.
6. Enter the company’s bank information in **Account access → Company bank details**. The data is saved in Firestore and used on invoice PDFs.

## Teams and super admins

- **Super admins** have a document in `admins/{uid}`. They see every team (team switcher at the top, default "All teams"), approve accounts, choose each account's team, create teams, and add or remove other super admins from **Account access**. A super admin cannot remove their own access.
- **"All teams"** is view-only. To add or change records, a super admin picks a specific team in the switcher.
- **Team members** are approved users with a `team` field on `users/{uid}`. They only load and save `teamWorkspaces/{team}`; Firestore rules block other teams' data. An approved account without a team cannot enter until a super admin assigns one.
- Each team has its own clients, quotations, invoices, jobs, costs and payments in `teamWorkspaces/{teamId}`. Company name, currency and bank details live in `settings/company` (only super admins can change them).
- Quotation and invoice numbers come from a shared counter in `counters/documents`, so numbers never repeat across teams.
- On the first super-admin sign-in after the teams update, teams CNIB and CNOB are created and the old shared workspace (`workspaces/main`) is copied into CNIB. The old document is kept as a backup and marked `migratedTo: "CNIB"`.

## Data and security scope

Reads and writes are checked by Firestore rules (`firestore.rules`) against the signed-in UID, approval status and team. Publish the rules in **Firebase Console → Firestore Database → Rules** whenever they change.

This is still a small-business implementation: each team's records are stored in one Firestore document, which can run into document size or simultaneous-edit limits as the business grows. Before larger-scale use, split records into separate documents, add backups and audit history, and review access rules.
