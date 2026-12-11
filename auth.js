import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, deleteDoc, collection, getDocs, serverTimestamp, onSnapshot, runTransaction } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

const gate = document.getElementById('authGate');
const status = document.getElementById('authStatus');
const shell = document.getElementById('appShell');
const signInButton = document.getElementById('googleSignIn');
const signOutButton = document.getElementById('signOutButton');
const adminButton = document.getElementById('adminButton');
const userEmail = document.getElementById('userEmail');
const userAvatar = document.getElementById('userAvatar');
const teamSwitcher = document.getElementById('teamSwitcher');
const teamBadge = document.getElementById('teamBadge');

const ALL_TEAMS = '__all__';
const ACTIVE_TEAM_KEY = 'granitic-active-team';
const LEGACY_TEAM = 'CNIB';
const STARTER_TEAMS = ['CNIB', 'CNOB'];
const DEFAULT_SETTINGS = {
  company: 'Granitic Group Limited',
  currency: 'HKD',
  bank: { beneficiary: '', account: '', clearingNo: '', bank: '', swift: '', address: '' }
};

let auth, store, currentUser, stopAccessWatch = null;
const session = { isSuperAdmin: false, team: null, activeTeam: null, teams: [], lastSettings: '', lastTeamData: '' };

const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const say = message => (window.toast ? window.toast(escHtml(message)) : window.alert(message));
const configReady = Object.values(firebaseConfig).every(v => v && !v.startsWith('REPLACE_'));

window.isAllTeamsView = () => session.activeTeam === ALL_TEAMS;

function showGate(message) {
  shell.classList.add('hidden');
  gate.classList.remove('hidden');
  status.textContent = message;
}

function showDashboard(user, isSuperAdmin, team) {
  currentUser = user;
  stopAccessWatch?.();
  const watchRef = doc(store, isSuperAdmin ? 'admins' : 'users', user.uid);
  stopAccessWatch = onSnapshot(watchRef, snap => {
    const active = isSuperAdmin ? snap.exists() : snap.exists() && snap.data().status === 'approved' && !!snap.data().team;
    if (!active) {
      currentUser = null;
      shell.classList.add('hidden');
      status.textContent = 'Dashboard access has been removed or changed. Contact your administrator.';
      gate.classList.remove('hidden');
      signOut(auth).catch(() => {});
      return;
    }
    // A team member moved to another team: reload so they only see the new team's records.
    if (!isSuperAdmin && snap.data().team !== team) window.location.reload();
  });
  gate.classList.add('hidden');
  shell.classList.remove('hidden');
  userEmail.textContent = user.email || '';
  userAvatar.textContent = (user.displayName || user.email || 'G').slice(0, 1).toUpperCase();
  adminButton.classList.toggle('hidden', !isSuperAdmin);
}

/* ---------- Teams ---------- */

function teamIdFromName(name) {
  return String(name || '').trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}
function teamName(id) {
  return session.teams.find(t => t.id === id)?.name || id || '';
}
async function loadTeams() {
  const snap = await getDocs(collection(store, 'teams'));
  session.teams = snap.docs.map(d => ({ id: d.id, name: d.data().name || d.id })).sort((a, b) => a.name.localeCompare(b.name));
  return session.teams;
}
async function createTeam(name) {
  const id = teamIdFromName(name);
  if (!id) throw new Error('Enter a team name.');
  if (id === ALL_TEAMS.toUpperCase() || id === 'ALL') throw new Error('Choose a different team name.');
  if (session.teams.some(t => t.id === id)) throw new Error(`Team ${id} already exists.`);
  await setDoc(doc(store, 'teams', id), { name: id, createdAt: serverTimestamp(), createdBy: currentUser?.email || '' });
  await loadTeams();
  setupTeamControls();
  return id;
}

// Runs for super admins: creates the starter teams and moves the old shared workspace into CNIB once.
async function ensureTeamSetup() {
  let teams = await loadTeams();
  for (const name of STARTER_TEAMS) {
    if (!teams.some(t => t.id === name)) await setDoc(doc(store, 'teams', name), { name, createdAt: serverTimestamp() });
  }
  teams = await loadTeams();

  const legacyRef = doc(store, 'workspaces', 'main');
  const legacySnap = await getDoc(legacyRef);
  if (legacySnap.exists() && !legacySnap.data().migratedTo) {
    const legacy = legacySnap.data();
    const teamRef = doc(store, 'teamWorkspaces', LEGACY_TEAM);
    const existingSnap = await getDoc(teamRef);
    const existing = existingSnap.exists() ? existingSnap.data() : {};
    const mergeBy = (current = [], incoming = [], key) => {
      const seen = new Set(current.map(r => String(r[key])));
      return [...current, ...incoming.filter(r => !seen.has(String(r[key])))];
    };
    await setDoc(teamRef, {
      clients: mergeBy(existing.clients, legacy.clients, 'brand'),
      sales: mergeBy(existing.sales, legacy.sales, 'id'),
      jobs: mergeBy(existing.jobs, legacy.jobs, 'id')
    });
    const settingsRef = doc(store, 'settings', 'company');
    if (!(await getDoc(settingsRef)).exists()) {
      await setDoc(settingsRef, {
        company: legacy.company || DEFAULT_SETTINGS.company,
        currency: legacy.currency || DEFAULT_SETTINGS.currency,
        bank: { ...DEFAULT_SETTINGS.bank, ...(legacy.bank || {}) }
      });
    }
    // Seed the shared number counter with the highest existing quotation/invoice numbers.
    const maxes = {};
    (legacy.sales || []).forEach(s => {
      const m = String(s.id || '').match(/^(GR|INV)(\d{4})(\d+)$/);
      if (m) maxes[m[1] + m[2]] = Math.max(maxes[m[1] + m[2]] || 0, Number(m[3]));
    });
    await bumpCounters(maxes);
    await setDoc(legacyRef, { migratedTo: LEGACY_TEAM, migratedAt: serverTimestamp() }, { merge: true });
  }
}

/* ---------- Workspace loading and saving ---------- */

const settingsKey = d => JSON.stringify({ company: d.company, currency: d.currency, bank: d.bank });
const stripTeam = rows => (rows || []).map(({ _team, ...rest }) => rest);
const teamPayload = d => ({ clients: stripTeam(d.clients), sales: stripTeam(d.sales), jobs: stripTeam(d.jobs) });

async function loadSettings() {
  const snap = await getDoc(doc(store, 'settings', 'company'));
  const data = snap.exists() ? snap.data() : {};
  return { ...DEFAULT_SETTINGS, ...data, bank: { ...DEFAULT_SETTINGS.bank, ...(data.bank || {}) } };
}

async function loadActiveWorkspace() {
  const settings = await loadSettings();
  let data;
  if (session.activeTeam === ALL_TEAMS) {
    const snaps = await Promise.all(session.teams.map(t => getDoc(doc(store, 'teamWorkspaces', t.id))));
    data = { ...settings, clients: [], sales: [], jobs: [] };
    snaps.forEach((snap, i) => {
      const label = session.teams[i].name, d = snap.exists() ? snap.data() : {};
      ['clients', 'sales', 'jobs'].forEach(k => (d[k] || []).forEach(r => data[k].push({ ...r, _team: label })));
    });
    data.sales.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  } else {
    const snap = await getDoc(doc(store, 'teamWorkspaces', session.activeTeam));
    const d = snap.exists() ? snap.data() : {};
    data = { ...settings, clients: d.clients || [], sales: d.sales || [], jobs: d.jobs || [] };
  }
  session.lastSettings = settingsKey(data);
  session.lastTeamData = JSON.stringify(teamPayload(data));
  return data;
}

async function persistWorkspace(data) {
  const writes = [];
  const sKey = settingsKey(data);
  if (sKey !== session.lastSettings) {
    if (!session.isSuperAdmin) throw new Error('Only super admins can change company settings.');
    writes.push(setDoc(doc(store, 'settings', 'company'), JSON.parse(sKey)).then(() => { session.lastSettings = sKey; }));
  }
  // "All teams" is a view-only mode, so only a single team's records are ever written.
  if (session.activeTeam && session.activeTeam !== ALL_TEAMS) {
    const payload = teamPayload(data), tKey = JSON.stringify(payload);
    if (tKey !== session.lastTeamData) {
      writes.push(setDoc(doc(store, 'teamWorkspaces', session.activeTeam), payload).then(() => { session.lastTeamData = tKey; }));
    }
  }
  await Promise.all(writes);
}

async function bumpCounters(maxes) {
  if (!Object.keys(maxes).length) return;
  const ref = doc(store, 'counters', 'documents');
  await runTransaction(store, async tx => {
    const snap = await tx.get(ref), cur = snap.exists() ? snap.data() : {}, next = {};
    Object.entries(maxes).forEach(([stem, n]) => { if (n > Number(cur[stem] || 0)) next[stem] = n; });
    if (Object.keys(next).length) tx.set(ref, next, { merge: true });
  });
}

// Reserves the next quotation/invoice number from a shared counter so two teams never get the same number.
window.reserveDocumentNumber = async (prefix, date, localId) => {
  const yymm = String(date || '').slice(2, 7).replace('-', '');
  if (!/^\d{4}$/.test(yymm)) return localId;
  const stem = `${prefix}${yymm}`;
  const localN = Number(String(localId || '').slice(stem.length)) || 1;
  const ref = doc(store, 'counters', 'documents');
  return runTransaction(store, async tx => {
    const snap = await tx.get(ref);
    const n = Math.max(Number(snap.exists() ? snap.data()[stem] || 0 : 0) + 1, localN);
    tx.set(ref, { [stem]: n }, { merge: true });
    return `${stem}${String(n).padStart(3, '0')}`;
  });
};

/* ---------- Team switcher ---------- */

function setupTeamControls() {
  if (session.isSuperAdmin) {
    teamBadge.classList.add('hidden');
    teamSwitcher.classList.remove('hidden');
    teamSwitcher.innerHTML = `<option value="${ALL_TEAMS}">All teams</option>` +
      session.teams.map(t => `<option value="${escHtml(t.id)}">${escHtml(t.name)}</option>`).join('');
    teamSwitcher.value = session.activeTeam;
    teamSwitcher.onchange = async () => {
      const previous = session.activeTeam;
      session.activeTeam = teamSwitcher.value;
      teamSwitcher.disabled = true;
      try {
        window.initializeDashboard(await loadActiveWorkspace());
        try { localStorage.setItem(ACTIVE_TEAM_KEY, session.activeTeam); } catch { /* storage unavailable */ }
      } catch (error) {
        session.activeTeam = previous;
        teamSwitcher.value = previous;
        say(`Could not open that team: ${error.message}`);
      } finally { teamSwitcher.disabled = false; }
    };
  } else {
    teamSwitcher.classList.add('hidden');
    teamBadge.classList.remove('hidden');
    teamBadge.textContent = `Team ${teamName(session.team)}`;
  }
}

/* ---------- Start-up ---------- */

if (!configReady) {
  showGate('Firebase setup required. Add your project settings to firebase-config.js.');
  signInButton.disabled = true;
} else {
  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    store = getFirestore(app);
    window.dashboardPersistence = persistWorkspace;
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
        const isSuperAdmin = (await getDoc(doc(store, 'admins', user.uid))).exists();
        currentUser = user;
        if (isSuperAdmin) {
          session.isSuperAdmin = true;
          session.team = null;
          await ensureTeamSetup();
          let saved = null;
          try { saved = localStorage.getItem(ACTIVE_TEAM_KEY); } catch { /* storage unavailable */ }
          session.activeTeam = saved === ALL_TEAMS || session.teams.some(t => t.id === saved) ? saved : ALL_TEAMS;
        } else if (account.status === 'approved') {
          if (!account.team) {
            await signOut(auth);
            showGate('Your account is approved but has not been added to a team yet. Contact your administrator.');
            return;
          }
          session.isSuperAdmin = false;
          session.team = account.team;
          session.activeTeam = account.team;
          await loadTeams();
        } else if (account.status === 'rejected') {
          await signOut(auth);
          showGate('This account has not been approved. Contact your administrator.');
          return;
        } else {
          await signOut(auth);
          showGate('Your account is waiting for administrator approval.');
          return;
        }
        window.initializeDashboard(await loadActiveWorkspace());
        setupTeamControls();
        showDashboard(user, isSuperAdmin, session.team);
      } catch (error) {
        await signOut(auth);
        showGate(`Could not verify account access: ${error.message}`);
      }
    });
  } catch (error) { showGate(`Firebase could not start: ${error.message}`); }
}

/* ---------- Account access (super admins) ---------- */

async function openAdminPanel() {
  if (!currentUser || !session.isSuperAdmin) return;
  const root = document.getElementById('adminRoot');
  root.innerHTML = `<div class="admin-tools"><section class="admin-card">
    <div class="panel-head"><div><h2>Account access</h2><div class="secondary">Approve Google accounts and choose which team each one belongs to. Super admins see every team.</div></div>
    <div><button class="btn small" id="bankSettingsButton">Company bank details</button> <button class="btn small" id="closeAdmin">Close</button></div></div>
    <div class="admin-teams"><div><b>Teams</b><div class="team-chips" id="teamChips"></div></div>
    <div class="team-create"><input id="newTeamName" maxlength="40" placeholder="New team name"><button class="btn small primary" id="createTeamButton">＋ Create team</button></div></div>
    <div id="adminList">Loading accounts…</div></section></div>`;
  root.querySelector('#closeAdmin').onclick = () => root.replaceChildren();
  root.querySelector('#bankSettingsButton').onclick = () => { root.replaceChildren(); window.openCompanyBankSettings(); };

  const renderChips = () => {
    root.querySelector('#teamChips').innerHTML = session.teams.length
      ? session.teams.map(t => `<span class="team-chip">${escHtml(t.name)}</span>`).join('')
      : '<span class="secondary">No teams yet</span>';
  };
  renderChips();
  root.querySelector('#createTeamButton').onclick = async () => {
    const input = root.querySelector('#newTeamName');
    try {
      const id = await createTeam(input.value);
      say(`Team ${id} created`);
      openAdminPanel();
    } catch (error) { say(error.message); }
  };

  try {
    await loadTeams();
    renderChips();
    const [users, admins] = await Promise.all([getDocs(collection(store, 'users')), getDocs(collection(store, 'admins'))]);
    const adminIds = new Set(admins.docs.map(d => d.id));
    const list = root.querySelector('#adminList');
    if (users.empty) { list.textContent = 'No sign-in requests yet.'; return; }
    const order = { pending: 0, approved: 1, rejected: 2 };
    const rows = users.docs.map(s => ({ id: s.id, ...s.data() }))
      .sort((a, b) => (adminIds.has(b.id) - adminIds.has(a.id)) || ((order[a.status] ?? 0) - (order[b.status] ?? 0)) || String(a.email).localeCompare(String(b.email)));
    list.innerHTML = rows.map(u => {
      const isSuper = adminIds.has(u.id), isSelf = u.id === currentUser.uid;
      const state = ['pending', 'approved', 'rejected'].includes(u.status) ? u.status : 'pending';
      const teamOptions = `<option value="">Choose team…</option>` + session.teams.map(t => `<option value="${escHtml(t.id)}" ${t.id === u.team ? 'selected' : ''}>${escHtml(t.name)}</option>`).join('');
      const label = isSuper ? 'SUPER ADMIN · ALL TEAMS' : state === 'approved' ? `APPROVED · ${u.team ? `TEAM ${escHtml(teamName(u.team))}` : 'NO TEAM YET'}` : state.toUpperCase();
      const controls = isSuper
        ? (isSelf ? '<span class="secondary">You</span>' : `<button class="btn small" data-super="remove" data-uid="${u.id}">Remove super admin</button>`)
        : `<select class="select team-select" data-team-for="${u.id}" aria-label="Team for ${escHtml(u.email)}">${teamOptions}</select>
           <button class="btn small primary" data-approve="${u.id}">${state === 'approved' ? 'Save team' : 'Approve'}</button>
           <button class="btn small" data-reject="${u.id}">Reject</button>
           <button class="btn small" data-super="add" data-uid="${u.id}">Make super admin</button>`;
      return `<div class="admin-user"><div><b>${escHtml(u.email)}</b>${u.name ? `<div class="secondary">${escHtml(u.name)}</div>` : ''}<div class="secondary">${label}</div></div><div class="admin-actions">${controls}</div></div>`;
    }).join('');

    list.querySelectorAll('[data-approve]').forEach(button => button.onclick = async () => {
      const uid = button.dataset.approve, team = list.querySelector(`[data-team-for="${uid}"]`).value;
      if (!team) { say('Choose a team first'); return; }
      try {
        await setDoc(doc(store, 'users', uid), { status: 'approved', team }, { merge: true });
        say(`Saved · team ${teamName(team)}`);
        openAdminPanel();
      } catch (error) { say(`Not saved: ${error.message}`); }
    });
    list.querySelectorAll('[data-reject]').forEach(button => button.onclick = async () => {
      try {
        await setDoc(doc(store, 'users', button.dataset.reject), { status: 'rejected' }, { merge: true });
        openAdminPanel();
      } catch (error) { say(`Not saved: ${error.message}`); }
    });
    list.querySelectorAll('[data-super]').forEach(button => button.onclick = async () => {
      const uid = button.dataset.uid, user = rows.find(r => r.id === uid), adding = button.dataset.super === 'add';
      const question = adding
        ? `Make ${user?.email} a super admin? They will see and manage every team's deals and approve accounts.`
        : `Remove super admin access from ${user?.email}? They will need a team to keep using the dashboard.`;
      if (!window.confirm(question)) return;
      try {
        if (adding) {
          await setDoc(doc(store, 'admins', uid), { role: 'super-admin', email: user?.email || '', grantedBy: currentUser.email || '', grantedAt: serverTimestamp() });
          await setDoc(doc(store, 'users', uid), { status: 'approved' }, { merge: true });
        } else {
          await deleteDoc(doc(store, 'admins', uid));
        }
        openAdminPanel();
      } catch (error) { say(`Not saved: ${error.message}`); }
    });
  } catch (error) { root.querySelector('#adminList').textContent = `Unable to load accounts: ${error.message}`; }
}
