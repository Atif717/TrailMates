import 'leaflet/dist/leaflet.css';
import './style.css';
import { onAuthStateChanged } from 'firebase/auth';
import { get, ref } from 'firebase/database';
import { isFirebaseConfigured, auth, database } from './firebase.js';
import { ensureAnonymousUser, getOrCreateProfile, saveDisplayName } from './auth.js';
import { createTeam, joinTeam, listenToTeam, listenToLocations, listenToCheckIns, leaveTeam } from './teams.js';
import { formatDistance, getLocationFreshness, haversineDistance, startLocationSharing, stopLocationSharing } from './location.js';
import { createMap, markerIcon, meetingIcon } from './map.js';
import { sendSos, listenToAlerts, acknowledgeAlert, setCheckIn, setMeetingPoint } from './safety.js';
import { dashboardSkeleton, escapeHtml, formScreen, landingScreen, lobbyScreen, logo, settingsModal, setupScreen, toast } from './ui.js';

const app = document.getElementById('app');
const state = {
  user: null,
  profile: null,
  team: null,
  locations: {},
  checkIns: {},
  alerts: [],
  map: null,
  markers: {},
  meetingMarker: null,
  sharing: false,
  watchId: null,
  currentLocation: null,
  screen: 'landing',
  unsubscribe: []
};

function render(html) {
  app.innerHTML = `${html}<div id="toast-root"></div>`;
}

function clearListeners() {
  state.unsubscribe.forEach((unsubscribe) => unsubscribe?.());
  state.unsubscribe = [];
}

function route(screen) {
  state.screen = screen;
  if (screen === 'landing') render(landingScreen());
  if (screen === 'setup') render(setupScreen());
  if (screen === 'create') render(formScreen('create'));
  if (screen === 'join') render(formScreen('join'));
  bindCommonNavigation();
}

function bindCommonNavigation() {
  document.getElementById('create-adventure')?.addEventListener('click', () => route('create'));
  document.getElementById('join-adventure')?.addEventListener('click', () => route('join'));
  document.getElementById('back-home')?.addEventListener('click', () => route('landing'));
  document.getElementById('profile-form')?.addEventListener('submit', handleProfile);
  document.getElementById('create-form')?.addEventListener('submit', handleCreate);
  document.getElementById('join-form')?.addEventListener('submit', handleJoin);
  document.querySelectorAll('#copy-code').forEach((button) => button.addEventListener('click', copyInviteCode));
}

async function handleProfile(event) {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    const name = new FormData(event.currentTarget).get('displayName');
    await saveDisplayName(state.user, name);
    state.profile.displayName = String(name).trim();
    route('landing');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

async function handleCreate(event) {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    const data = new FormData(event.currentTarget);
    const team = await createTeam(state.user, data.get('teamName'), data.get('destination'));
    openLobby(team);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

async function handleJoin(event) {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    const code = new FormData(event.currentTarget).get('inviteCode');
    const team = await joinTeam(state.user, code);
    openLobby(team);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

function openLobby(team) {
  state.team = team;
  render(lobbyScreen(team));
  bindCommonNavigation();
  const unsubscribe = listenToTeam(team.id, (updated) => {
    if (!updated) return;
    state.team = updated;
    const lobbyVisible = document.querySelector('.lobby-shell');
    if (lobbyVisible) {
      render(lobbyScreen(updated));
      bindCommonNavigation();
      document.getElementById('start-adventure')?.addEventListener('click', openDashboard);
    }
  });
  state.unsubscribe.push(unsubscribe);
  document.getElementById('start-adventure')?.addEventListener('click', openDashboard);
  document.getElementById('settings-button')?.addEventListener('click', openSettings);
  document.getElementById('copy-code')?.addEventListener('click', copyInviteCode);
}

function openDashboard() {
  clearListeners();
  render(dashboardSkeleton(state.team));
  bindDashboard();
  state.map = createMap('map');

  state.unsubscribe.push(listenToTeam(state.team.id, (team) => {
    if (!team) return;
    state.team = team;
  }));
  state.unsubscribe.push(listenToLocations(state.team.id, (locations) => {
    state.locations = locations;
    renderMarkers();
  }));
  state.unsubscribe.push(listenToCheckIns(state.team.id, (checkIns) => {
    state.checkIns = checkIns;
    renderCrew();
  }));
  state.unsubscribe.push(listenToAlerts(state.team.id, (alerts) => {
    state.alerts = alerts;
    renderAlerts();
  }));
  renderCrew();
  renderMeetingPoint();
}

function bindDashboard() {
  document.getElementById('copy-code')?.addEventListener('click', copyInviteCode);
  document.getElementById('settings-button')?.addEventListener('click', openSettings);
  document.getElementById('recenter-map')?.addEventListener('click', recenterMap);
  document.getElementById('share-location')?.addEventListener('click', toggleLocationSharing);
  document.getElementById('check-in')?.addEventListener('click', handleCheckIn);
  document.getElementById('sos-button')?.addEventListener('click', handleSos);
  document.getElementById('alert-history')?.addEventListener('click', () => {
    document.getElementById('active-alert')?.scrollIntoView({ behavior: 'smooth' });
  });
}

function toggleLocationSharing() {
  if (state.sharing) {
    stopLocationSharing(state.user.uid, state.team.id).catch((error) => toast(error.message, 'error'));
    state.sharing = false;
    document.getElementById('sharing-status').textContent = 'Start tracking';
    document.querySelector('#share-location')?.classList.remove('active');
    toast('Location sharing stopped');
    return;
  }

  state.watchId = startLocationSharing(
    state.user.uid,
    state.team.id,
    (location) => {
      state.currentLocation = location;
      state.locations[state.user.uid] = location;
      state.sharing = true;
      document.getElementById('sharing-status').textContent = 'Sharing live';
      document.querySelector('#share-location')?.classList.add('active');
      renderMarkers();
    },
    (error) => toast(error.message || 'Unable to access your location.', 'error')
  );
  if (state.watchId !== null) toast('Requesting location permission');
}

async function handleCheckIn() {
  try {
    await setCheckIn(state.team.id, state.user.uid, 'safe');
    toast('You are marked safe');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function handleSos() {
  if (!window.confirm('Send an SOS alert to this adventure crew?')) return;
  try {
    await sendSos(state.team.id, { uid: state.user.uid, displayName: state.profile.displayName }, state.currentLocation);
    toast('SOS alert sent to the crew', 'error');
  } catch (error) {
    toast(error.message, 'error');
  }
}

const markerColors = ['#B6E38A', '#63C5DA', '#F4B942', '#A78BFA', '#FB7185', '#2DD4BF', '#F97316', '#60A5FA'];

function renderMarkers() {
  if (!state.map) return;
  const members = state.team.members || {};
  const uids = Object.keys(members);
  const bounds = [];
  uids.forEach((uid, index) => {
    const member = members[uid];
    const location = state.locations[uid];
    if (!location?.latitude || !location?.longitude) {
      if (state.markers[uid]) {
        state.map.removeLayer(state.markers[uid]);
        delete state.markers[uid];
      }
      return;
    }
    const latLng = [location.latitude, location.longitude];
    bounds.push(latLng);
    if (!state.markers[uid]) {
      const distance = uid === state.user.uid ? null : state.currentLocation
        ? haversineDistance(state.currentLocation.latitude, state.currentLocation.longitude, location.latitude, location.longitude)
        : null;
      const name = escapeHtml(member.displayName || 'Explorer');
      const freshness = getLocationFreshness(location.updatedAt);
      const marker = window.L.marker(latLng, { icon: markerIcon(markerColors[index % markerColors.length], member.displayName || 'E') })
        .addTo(state.map)
        .bindPopup(`<strong>${name}${uid === state.user.uid ? ' (you)' : ''}</strong><br>${freshness.label}${distance !== null ? ` · ${formatDistance(distance)} away` : ''}<br><small>Accuracy: ${location.accuracy ? `${location.accuracy} m` : 'Unknown'}</small>`);
      state.markers[uid] = marker;
    } else {
      state.markers[uid].setLatLng(latLng);
      const distance = uid === state.user.uid ? null : state.currentLocation
        ? haversineDistance(state.currentLocation.latitude, state.currentLocation.longitude, location.latitude, location.longitude)
        : null;
      const freshness = getLocationFreshness(location.updatedAt);
      state.markers[uid].setPopupContent(`<strong>${escapeHtml(member.displayName || 'Explorer')}${uid === state.user.uid ? ' (you)' : ''}</strong><br>${freshness.label}${distance !== null ? ` · ${formatDistance(distance)} away` : ''}<br><small>Accuracy: ${location.accuracy ? `${location.accuracy} m` : 'Unknown'}</small>`);
    }
  });
  if (bounds.length > 0) {
    state.map.fitBounds(bounds, { padding: [35, 35], maxZoom: 16 });
  }
  renderCrew();
}

function renderCrew() {
  const list = document.getElementById('crew-list');
  const count = document.getElementById('crew-count');
  if (!list) return;
  const members = Object.entries(state.team.members || {});
  if (count) {
    const liveCount = members.filter(([uid]) => state.locations[uid]?.sharing).length;
    count.textContent = `${liveCount} sharing`;
  }
  list.innerHTML = members.map(([uid, member], index) => {
    const location = state.locations[uid];
    const freshness = getLocationFreshness(location?.updatedAt);
    const distance = uid !== state.user.uid && state.currentLocation && location
      ? formatDistance(haversineDistance(state.currentLocation.latitude, state.currentLocation.longitude, location.latitude, location.longitude))
      : '';
    const checkIn = state.checkIns[uid]?.status === 'safe';
    return `<button class="member-row member-row--card" data-member="${uid}">
      <div class="avatar" style="--avatar:${markerColors[index % markerColors.length]}">${escapeHtml(member.displayName || 'E').charAt(0).toUpperCase()}</div>
      <div><strong>${escapeHtml(member.displayName || 'Explorer')}${uid === state.user.uid ? ' <small>(you)</small>' : ''}</strong><small>${distance || freshness.label} ${checkIn ? '· Safe' : ''}</small></div>
      <span class="freshness freshness--${freshness.className}">${freshness.label}</span>
    </button>`;
  }).join('');
  list.querySelectorAll('.member-row').forEach((row) => row.addEventListener('click', () => focusMember(row.dataset.member)));
}

function focusMember(uid) {
  const location = state.locations[uid];
  const marker = state.markers[uid];
  if (location && state.map) state.map.flyTo([location.latitude, location.longitude], 16);
  marker?.openPopup();
}

function recenterMap() {
  if (state.currentLocation) {
    state.map.flyTo([state.currentLocation.latitude, state.currentLocation.longitude], 16);
  } else {
    toast('Enable location sharing to recenter');
  }
}

function renderMeetingPoint() {
  const point = state.team.meetingPoint;
  if (!state.map || !point) return;
  if (state.meetingMarker) state.map.removeLayer(state.meetingMarker);
  state.meetingMarker = window.L.marker([point.latitude, point.longitude], { icon: meetingIcon() })
    .addTo(state.map)
    .bindPopup('<strong>Meeting point</strong>');
  state.map.setView([point.latitude, point.longitude], 13);
}

function renderAlerts() {
  const host = document.getElementById('active-alert');
  if (!host) return;
  const active = state.alerts.find((alert) => alert.status === 'active');
  if (!active) {
    host.innerHTML = '';
    return;
  }
  host.innerHTML = `<section class="emergency-banner"><div><span>EMERGENCY ALERT</span><strong>${escapeHtml(active.displayName)} needs assistance</strong><small>${new Date(active.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></div><button id="ack-alert">Acknowledge</button></section>`;
  document.getElementById('ack-alert')?.addEventListener('click', async () => {
    await acknowledgeAlert(state.team.id, active.id, state.user.uid);
    toast('Alert acknowledged');
  });
}

async function openSettings() {
  document.body.insertAdjacentHTML('beforeend', settingsModal(state.team));
  const nameInput = document.getElementById('edit-name');
  if (nameInput) nameInput.value = state.profile.displayName || '';
  document.getElementById('close-modal')?.addEventListener('click', closeSettings);
  document.getElementById('modal-backdrop')?.addEventListener('click', (event) => {
    if (event.target.id === 'modal-backdrop') closeSettings();
  });
  document.getElementById('edit-name')?.addEventListener('change', async (event) => {
    try {
      await saveDisplayName(state.user, event.target.value);
      state.profile.displayName = event.target.value.trim();
      toast('Display name updated');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  document.getElementById('separation-threshold')?.addEventListener('change', async (event) => {
    const threshold = Number(event.target.value);
    if (state.team.leaderId === state.user.uid) {
      const { update, ref } = await import('firebase/database');
      await update(ref(database), { [`teams/${state.team.id}/separationThreshold`]: threshold });
      toast('Separation threshold updated');
    }
  });
  document.getElementById('leave-team')?.addEventListener('click', async () => {
    if (!window.confirm('Leave this adventure?')) return;
    await leaveTeam(state.user, state.team);
    clearListeners();
    closeSettings();
    state.team = null;
    route('landing');
  });
}

function closeSettings() {
  document.getElementById('modal-backdrop')?.remove();
}

async function copyInviteCode() {
  if (!state.team?.inviteCode) return;
  try {
    await navigator.clipboard.writeText(state.team.inviteCode);
    toast('Invite code copied');
  } catch {
    toast(`Invite code: ${state.team.inviteCode}`);
  }
}

async function start() {
  if (!isFirebaseConfigured) {
    render(`<main class="setup-error"><div class="brand"><strong>TrailMates</strong></div><section><div class="eyebrow">Firebase setup required</div><h1>Connect your Firebase project</h1><p>Add the Firebase environment variables listed in <code>.env.example</code>, enable Anonymous Authentication, create a Realtime Database, and deploy <code>database.rules.json</code>.</p><button class="button button--primary" id="retry-config">Retry setup</button></section></main>`);
    document.getElementById('retry-config')?.addEventListener('click', () => window.location.reload());
    return;
  }

  render(setupScreen());
  try {
    state.user = await ensureAnonymousUser();
    state.profile = await getOrCreateProfile(state.user);
    if (!state.profile.displayName) {
      render(setupScreen());
      bindCommonNavigation();
    } else {
      const teamId = localStorage.getItem('trailmates-team-id');
      if (teamId) {
        const snapshot = await get(ref(database, `teams/${teamId}`));
        if (snapshot.exists()) {
          openLobby({ id: teamId, ...snapshot.val() });
        } else {
          localStorage.removeItem('trailmates-team-id');
          route('landing');
        }
      } else {
        route('landing');
      }
    }
  } catch (error) {
    render(`<main class="setup-error"><section><div class="eyebrow">Connection error</div><h1>Could not connect</h1><p>${escapeHtml(error.message)}</p><button class="button button--primary" id="retry-config">Try again</button></section></main>`);
    document.getElementById('retry-config')?.addEventListener('click', () => window.location.reload());
  }
}

let deferredPrompt;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredPrompt = event;
  document.querySelector('#install-button')?.removeAttribute('hidden');
  document.querySelector('#install-button')?.addEventListener('click', async () => {
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
  });
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

window.L = (await import('leaflet')).default;
start();
