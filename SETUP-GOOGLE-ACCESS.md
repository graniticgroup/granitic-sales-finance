# Granitic Sales & Finance access setup

The app is a static site for GitHub Pages. Firebase Authentication provides Google sign-in, and Cloud Firestore stores approval status plus the shared workspace. The public HTML contains no demo client records or company bank account number.

## Firebase setup already completed

- Firebase project: `granitic-sales-and-finance`
- Web app: `Granitic Sales and Finance Dashboard`
- Google sign-in enabled; public support email set to `oris@graniticgroup.com`
- Cloud Firestore created in `asia-east2`

## Before publishing

1. Publish the current `firestore.rules` in **Firebase Console → Firestore Database → Rules**. The rules let only an admin or a user whose status is `approved` read or change `/workspaces/main`.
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

The first sign-in migrates existing browser demo records, if present, into Firestore. If there is no old local data, it creates an empty shared workspace.

## Data and security scope

Workspace reads and writes are checked by Firestore rules against the signed-in UID and approval status. Records are now shared in Firestore rather than saved in browser local storage. All approved users can access the shared company workspace. Admins manage approvals; create the first admin directly in the Firebase Console because admin documents cannot be created from the app.

This is still a demo implementation. The whole workspace is stored in one Firestore document, which is suitable only for a small demo and can run into Firestore document size or simultaneous-edit limits as the business grows. Before production use, split clients, sales, jobs, costs and payments into separate documents, add backups and audit history, and review access rules.
