import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, collection, getDocs, serverTimestamp, onSnapshot } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

const gate = document.getElementById('authGate');
const status = document.getElementById('authStatus');
const shell = document.getElementById('appShell');
const signInButton = document.getElementById('googleSignIn');
const signOutButton = document.getElementById('signOutButton');
const adminButton = document.getElementById('adminButton');
const userEmail = document.getElementById('userEmail');
const userAvatar = document.getElementById('userAvatar');
let auth, store, currentUser, stopAccessWatch = null;

const configReady = Object.values(firebaseConfig).every(v => v && !v.startsWith('REPLACE_'));
function showGate(message) {
  shell.classList.add('hidden');
  gate.classList.remove('hidden');
  status.textContent = message;
}
function showDashboard(user, isAdmin) {
  currentUser = user;
  stopAccessWatch?.();
  const watchRef = doc(store, isAdmin ? 'admins' : 'users', user.uid);
  stopAccessWatch = onSnapshot(watchRef, snap => {
    const active = isAdmin ? snap.exists() : snap.exists() && snap.data().status === 'approved';
    if (!active) {
      currentUser = null;
      shell.classList.add('hidden');
      status.textContent = 'Dashboard access has been removed. Contact your administrator.';
      gate.classList.remove('hidden');
      signOut(auth).catch(() => {});
    }
  });
  gate.classList.add('hidden');
  shell.classList.remove('hidden');
  userEmail.textContent = user.email || '';
  userAvatar.textContent = (user.displayName || user.email || 'G').slice(0, 1).toUpperCase();
  adminButton.classList.toggle('hidden', !isAdmin);
}

async function loadWorkspace() {
  const ref = doc(store, 'workspaces', 'main');
  const snap = await getDoc(ref);
  if (snap.exists()) return snap.data();

  // Import records already entered in this browser on the old demo, once only.
  let legacy = null;
  try {
    const raw = localStorage.getItem('granitic-sales-finance-demo-v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.clients) && Array.isArray(parsed.sales) && Array.isArray(parsed.jobs)) legacy = parsed;
    }
  } catch { /* Ignore malformed legacy browser data. */ }

  const initial = {
    company: 'Granitic Group Limited',
    currency: legacy?.currency || 'HKD',
    bank: { beneficiary: '', account: '', clearingNo: '', bank: '', swift: '', address: '' },
    clients: legacy?.clients || [],
    sales: legacy?.sales || [],
    jobs: legacy?.jobs || []
  };
  await setDoc(ref, initial);
  return initial;
}

if (!configReady) {
  showGate('Firebase setup required. Add your project settings to firebase-config.js.');
  signInButton.disabled = true;
} else {
  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    store = getFirestore(app);
    window.dashboardPersistence = data => setDoc(doc(store, 'workspaces', 'main'), data);
    signInButton.onclick = async () => {
      status.textContent = 'Opening Google sign-in…';
      try { await signInWithPopup(auth, new GoogleAuthProvider()); }
      catch (error) { status.textContent = error.message || 'Google sign-in did not complete.'; }
    };
    signOutButton.onclick = () => signOut(auth);
    adminButton.onclick = openAdminPanel;
    onAuthStateChanged(auth, async user => {
      if (!user) { currentUser = null; stopAccessWatch?.(); stopAccessWatch = null; showGate('Sign in with your approved Google account to continue.'); return; }
      status.textContent = 'Checking account access…';
      try {
        const ref = doc(store, 'users', user.uid);
        let snap = await getDoc(ref);
        if (!snap.exists()) {
          await setDoc(ref, { uid: user.uid, email: user.email || '', name: user.displayName || '', photoURL: user.photoURL || '', status: 'pending', createdAt: serverTimestamp() });
          snap = await getDoc(ref);
        }
        const account = snap.data();
        const adminSnap = await getDoc(doc(store, 'admins', user.uid));
        if (adminSnap.exists() || account.status === 'approved') {
          const workspace = await loadWorkspace();
          window.initializeDashboard(workspace);
          showDashboard(user, adminSnap.exists());
        } else if (account.status === 'rejected') {
          await signOut(auth);
          showGate('This account has not been approved. Contact your administrator.');
        } else {
          await signOut(auth);
          showGate('Your account is waiting for administrator approval.');
        }
      } catch (error) {
        await signOut(auth);
        showGate(`Could not verify account access: ${error.message}`);
      }
    });
  } catch (error) { showGate(`Firebase could not start: ${error.message}`); }
}

async function openAdminPanel() {
  if (!currentUser) return;
  const root = document.getElementById('adminRoot');
  root.innerHTML = '<div class="admin-tools"><section class="admin-card"><div class="panel-head"><div><h2>Account access</h2><div class="secondary">Approve Google accounts allowed to use the dashboard.</div></div><div><button class="btn small" id="bankSettingsButton">Company bank details</button> <button class="btn small" id="closeAdmin">Close</button></div></div><div id="adminList">Loading accounts…</div></section></div>';
  root.querySelector('#closeAdmin').onclick = () => root.replaceChildren();
  root.querySelector('#bankSettingsButton').onclick = () => { root.replaceChildren(); window.openCompanyBankSettings(); };
  try {
    const users = await getDocs(collection(store, 'users'));
    const list = root.querySelector('#adminList');
    if (users.empty) { list.textContent = 'No sign-in requests yet.'; return; }
    list.innerHTML = users.docs.map(s => {
      const u = s.data();
      const safeEmail = String(u.email || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
      const state = ['pending', 'approved', 'rejected'].includes(u.status) ? u.status : 'pending';
      return `<div class="admin-user"><div><b>${safeEmail}</b><div class="secondary">${state.toUpperCase()}</div></div><div><button class="btn small" data-status="approved" data-uid="${s.id}">Approve</button> <button class="btn small" data-status="rejected" data-uid="${s.id}">Reject</button></div></div>`;
    }).join('');
    list.querySelectorAll('[data-status]').forEach(button => button.onclick = async () => {
      await setDoc(doc(store, 'users', button.dataset.uid), { status: button.dataset.status }, { merge: true });
      openAdminPanel();
    });
  } catch (error) { root.querySelector('#adminList').textContent = `Unable to load accounts: ${error.message}`; }
}
