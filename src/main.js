import 'leaflet/dist/leaflet.css';
import './style.css';
import { onAuthStateChanged, signOut as firebaseSignOut } from 'firebase/auth';
import { get, ref, update } from 'firebase/database';
import { isFirebaseConfigured, auth, database } from './firebase.js';
import { ensureAnonymousUser, getOrCreateProfile, saveDisplayName } from './auth.js';
import { createTeam, joinTeam, listenToTeam, listenToLocations, listenToCheckIns, leaveTeam } from './teams.js';
import { formatDistance, getLocationFreshness, haversineDistance, startLocationSharing, stopLocationSharing } from './location.js';
import { createMap, markerIcon, meetingIcon } from './map.js';
import { sendSos, listenToAlerts, acknowledgeAlert, setCheckIn, setMeetingPoint } from './safety.js';
import { checkpointModal, dashboardSkeleton, escapeHtml, formScreen, landingScreen, lobbyScreen, logo, settingsModal, setupScreen, signedOutScreen, toast } from './ui.js';
import { createCheckpoint, listenToCheckpoints, listenToCheckpointClaims, listenToMapPings, listenToPhotoQuestSubmissions, listenToTeamPhotos, MAP_PINGS, claimCheckpoint, recordPhotoQuestSubmission, sendMapPing, uploadTeamPhoto } from './adventure.js';
import { getMemberProgress } from './gamification.js';
import { getDailyPhotoQuest, PHOTO_QUEST_PROMPTS } from './photo-quest.js';
import { startManhunt } from './manhunt.js';
import { notifyTeamActivity, requestTeamNotifications } from './notifications.js';

const app = document.getElementById('app');
const SIGNED_OUT_KEY = 'trailmates-signed-out';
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
  meetingPointSignature: null,
  hasFittedCrewBounds: false,
  sharing: false,
  watchId: null,
  currentLocation: null,
  checkpoints: [],
  checkpointClaims: {},
  pings: [],
  photos: [],
  photoQuest: null,
  photoQuestSubmissions: {},
  pendingQuestSubmission: null,
  pendingPhotoQuest: null,
  photoQuestUnsubscribe: null,
  photoQuestTimer: null,
  seenPingIds: new Set(),
  seenPhotoIds: new Set(),
  seenAlertIds: new Set(),
  hasInitialPingSnapshot: false,
  hasInitialPhotoSnapshot: false,
  hasInitialAlertSnapshot: false,
  checkpointMarkers: {},
  pingMarkers: {},
  claimingCheckpoints: new Set(),
  pingExpiryTimer: null,
  placingCheckpoint: false,
  manhuntController: null,
  inManhunt: false,
  screen: 'landing',
  unsubscribe: []
};

function render(html) {
  app.innerHTML = `${html}<div id="toast-root"></div>`;
}

function clearListeners() {
  if (state.manhuntController) {
    const controller = state.manhuntController;
    state.manhuntController = null;
    controller.exit().catch((error) => toast(`Could not exit Manhunt: ${error.message}`, 'error'));
  }
  state.unsubscribe.forEach((unsubscribe) => unsubscribe?.());
  state.unsubscribe = [];
  if (state.pingExpiryTimer !== null) {
    clearInterval(state.pingExpiryTimer);
    state.pingExpiryTimer = null;
  }
  if (state.photoQuestTimer !== null) {
    clearTimeout(state.photoQuestTimer);
    state.photoQuestTimer = null;
  }
  state.photoQuestUnsubscribe = null;
}

function subscribeToPhotoQuest() {
  const quest = state.photoQuest;
  if (!quest) return;
  const unsubscribe = listenToPhotoQuestSubmissions(
    state.team.id,
    quest.day,
    (submissions) => {
      state.photoQuestSubmissions = submissions;
      renderPhotoQuest();
    },
    (error) => {
      const permissionDenied = error.code === 'PERMISSION_DENIED' ||
        /permission_denied|permission denied/i.test(error.message || '');
      const detail = permissionDenied
        ? 'Confirm this account is still a team member and deploy the latest database.rules.json with team-member read access to photoQuestSubmissions.'
        : error.message;
      toast(`Could not load today's photo quest: ${detail}`, 'error');
    }
  );
  state.photoQuestUnsubscribe = unsubscribe;
  state.unsubscribe.push(unsubscribe);
}

function schedulePhotoQuestRollover() {
  if (state.photoQuestTimer !== null) clearTimeout(state.photoQuestTimer);
  const now = new Date();
  const nextUtcDay = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    1
  ));
  state.photoQuestTimer = window.setTimeout(() => {
    if (state.screen !== 'dashboard' || !state.team) return;
    const nextQuest = getDailyPhotoQuest(state.team.id);
    if (nextQuest.day !== state.photoQuest?.day) {
      state.photoQuest = nextQuest;
      state.photoQuestSubmissions = {};
      if (state.pendingQuestSubmission?.quest.day !== nextQuest.day) {
        state.pendingQuestSubmission = null;
      }
      state.photoQuestUnsubscribe?.();
      subscribeToPhotoQuest();
      renderPhotoQuest();
    }
    schedulePhotoQuestRollover();
  }, Math.max(1000, nextUtcDay.getTime() - Date.now()));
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
  document.getElementById('sign-out')?.addEventListener('click', signOutCurrentUser);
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
  bindLobbyActions();
  const unsubscribe = listenToTeam(team.id, (updated) => {
    if (!updated) return;
    state.team = updated;
    const lobbyVisible = document.querySelector('.lobby-shell');
    if (lobbyVisible) {
      render(lobbyScreen(updated));
      bindLobbyActions();
    }
  });
  state.unsubscribe.push(unsubscribe);
}

function bindLobbyActions() {
  bindCommonNavigation();
  document.getElementById('start-adventure')?.addEventListener('click', openDashboard);
  document.getElementById('settings-button')?.addEventListener('click', openSettings);
  document.getElementById('leave-team-lobby')?.addEventListener('click', handleLeaveTeam);
}

function openDashboard() {
  clearListeners();
  state.seenPingIds = new Set();
  state.seenPhotoIds = new Set();
  state.seenAlertIds = new Set();
  state.hasInitialPingSnapshot = false;
  state.hasInitialPhotoSnapshot = false;
  state.hasInitialAlertSnapshot = false;
  state.locations = {};
  state.checkIns = {};
  state.alerts = [];
  state.checkpoints = [];
  state.checkpointClaims = {};
  state.pings = [];
  state.photos = [];
  state.photoQuest = getDailyPhotoQuest(state.team.id);
  state.photoQuestSubmissions = {};
  state.pendingPhotoQuest = null;
  state.screen = 'dashboard';
  state.markers = {};
  state.meetingMarker = null;
  state.meetingPointSignature = null;
  state.hasFittedCrewBounds = false;
  state.checkpointMarkers = {};
  state.pingMarkers = {};
  render(dashboardSkeleton(state.team, state.user.uid));
  bindDashboard();
  state.map = createMap('map');
  state.map.on('click', handleCheckpointMapClick);
  state.pingExpiryTimer = window.setInterval(renderPingMarkers, 5000);

  state.unsubscribe.push(listenToTeam(state.team.id, (team) => {
    if (!team) return;
    state.team = team;
    renderMarkers();
    renderMeetingPoint();
    renderPhotoQuest();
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
    if (state.hasInitialAlertSnapshot) {
      alerts.forEach((alert) => {
        if (!state.seenAlertIds.has(alert.id) && alert.userId !== state.user.uid) {
          void notifyActivity({
            title: 'SOS alert',
            body: `${alert.displayName || 'A teammate'} needs help. Open TrailMates to view the alert.`,
            tag: `sos-${alert.id}`
          });
        }
      });
    } else {
      state.hasInitialAlertSnapshot = true;
    }
    alerts.forEach((alert) => state.seenAlertIds.add(alert.id));
    state.alerts = alerts;
    renderAlerts();
  }));
  state.unsubscribe.push(listenToCheckpoints(state.team.id, (checkpoints) => {
    state.checkpoints = checkpoints;
    renderCheckpoints();
    checkNearbyCheckpoints();
  }, (error) => toast(`Could not load checkpoints: ${error.message}`, 'error')));
  state.unsubscribe.push(listenToCheckpointClaims(state.team.id, (claims) => {
    state.checkpointClaims = claims;
    renderCheckpoints();
    renderProgress();
    checkNearbyCheckpoints();
  }, (error) => toast(`Could not load checkpoint claims: ${error.message}`, 'error')));
  state.unsubscribe.push(listenToMapPings(state.team.id, (pings) => {
    if (state.hasInitialPingSnapshot) {
      pings.forEach((ping) => {
        if (!state.seenPingIds.has(ping.id) && ping.userId !== state.user.uid) {
          const body = ping.type === 'comment'
            ? `${ping.displayName || 'A teammate'}: ${ping.comment}`
            : `${ping.displayName || 'A teammate'}: ${ping.label}`;
          void notifyActivity({ title: 'Crew update', body, tag: `ping-${ping.id}` });
        }
      });
    } else {
      state.hasInitialPingSnapshot = true;
    }
    pings.forEach((ping) => state.seenPingIds.add(ping.id));
    trimSeenIds(state.seenPingIds);
    state.pings = pings;
    renderPingFeed();
    renderPingMarkers();
  }, (error) => toast(`Could not load map pings: ${error.message}`, 'error')));
  state.unsubscribe.push(listenToTeamPhotos(state.team.id, (photos) => {
    if (state.hasInitialPhotoSnapshot) {
      photos.forEach((photo) => {
        if (!state.seenPhotoIds.has(photo.id) && photo.userId !== state.user.uid) {
          void notifyActivity({
            title: 'New trail photo',
            body: `${photo.displayName || 'A teammate'} shared a photo.`,
            tag: `photo-${photo.id}`
          });
        }
      });
    } else {
      state.hasInitialPhotoSnapshot = true;
    }
    photos.forEach((photo) => state.seenPhotoIds.add(photo.id));
    trimSeenIds(state.seenPhotoIds);
    state.photos = photos;
    renderTeamPhotos(photos);
    renderPhotoQuest();
  }, (error) => toast(`Could not load team photos: ${error.message}`, 'error')));
  subscribeToPhotoQuest();
  schedulePhotoQuestRollover();
  renderCrew();
  renderMeetingPoint();
  renderProgress();
  renderPhotoQuest();
}

function bindDashboard() {
  document.getElementById('copy-code')?.addEventListener('click', copyInviteCode);
  document.getElementById('manhunt-toggle')?.addEventListener('click', openManhunt);
  document.getElementById('settings-button')?.addEventListener('click', openSettings);
  document.getElementById('recenter-map')?.addEventListener('click', recenterMap);
  document.getElementById('share-location')?.addEventListener('click', toggleLocationSharing);
  document.getElementById('check-in')?.addEventListener('click', handleCheckIn);
  document.getElementById('sos-button')?.addEventListener('click', handleSos);
  const photoInput = document.getElementById('trail-photo-input');
  document.querySelector('[data-ping-camera]')?.addEventListener('click', () => {
    state.pendingPhotoQuest = null;
    void openPhotoCamera(photoInput);
  });
  document.getElementById('photo-quest')?.addEventListener('click', (event) => {
    const retryButton = event.target.closest('[data-photo-quest-retry]');
    if (retryButton) {
      void retryPendingPhotoQuestSubmission();
      return;
    }
    const button = event.target.closest('[data-photo-quest]');
    if (!button || button.disabled) return;
    const quest = state.photoQuest;
    if (!quest) return;
    state.pendingPhotoQuest = quest;
    void openPhotoCamera(photoInput, quest);
  });
  photoInput?.addEventListener('change', async (event) => {
    const [file] = event.currentTarget.files || [];
    if (!file) {
      state.pendingPhotoQuest = null;
      return;
    }
    const quest = state.pendingPhotoQuest;
    state.pendingPhotoQuest = null;
    await shareTeamPhoto(file, quest);
    event.currentTarget.value = '';
  });
  document.getElementById('add-checkpoint')?.addEventListener('click', () => {
    if (state.team.leaderId !== state.user.uid) return;
    state.placingCheckpoint = !state.placingCheckpoint;
    const button = document.getElementById('add-checkpoint');
    button.textContent = state.placingCheckpoint ? 'Cancel placement' : '＋ Drop one';
    document.getElementById('checkpoint-hint').textContent = state.placingCheckpoint
      ? 'Tap the map to place your checkpoint.'
      : 'Choose a checkpoint, then tap its spot on the map.';
    if (state.placingCheckpoint) toast('Tap the map where you want to place a checkpoint');
  });
  document.querySelectorAll('[data-ping]').forEach((button) => {
    button.addEventListener('click', () => handleMapPing(button.dataset.ping));
  });
  const commentForm = document.getElementById('ping-comment-form');
  document.querySelector('[data-ping-comment]')?.addEventListener('click', () => {
    commentForm.hidden = false;
    commentForm.querySelector('textarea')?.focus();
  });
  document.querySelector('[data-ping-comment-cancel]')?.addEventListener('click', () => {
    commentForm.reset();
    commentForm.hidden = true;
  });
  commentForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const input = form.elements.comment;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      if (await handleMapPing('comment', input.value)) {
        form.reset();
        form.hidden = true;
      }
    } finally {
      button.disabled = false;
    }
  });
  const notificationButton = document.getElementById('enable-notifications');
  updateNotificationButton(notificationButton);
  notificationButton?.addEventListener('click', async () => {
    try {
      const enabled = await requestTeamNotifications();
      if (!enabled) throw new Error('Notification permission was not granted.');
      updateNotificationButton(notificationButton);
      toast('Crew notifications enabled');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  document.getElementById('photo-gallery')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-download-photo]');
    if (button) void downloadTeamPhoto(button.dataset.downloadPhoto);
  });
  document.getElementById('alert-history')?.addEventListener('click', () => {
    document.getElementById('active-alert')?.scrollIntoView({ behavior: 'smooth' });
  });
}

function updateNotificationButton(button) {
  if (!button) return;
  if (!('Notification' in window)) {
    button.disabled = true;
    button.title = 'Notifications are not supported by this browser';
    button.setAttribute('aria-label', button.title);
    return;
  }
  if (Notification.permission === 'granted') {
    button.textContent = '🔔';
    button.title = 'Crew notifications enabled';
    button.setAttribute('aria-label', button.title);
  } else if (Notification.permission === 'denied') {
    button.textContent = '🔕';
    button.title = 'Notifications blocked; enable them in browser site settings';
    button.setAttribute('aria-label', button.title);
  } else {
    button.textContent = '🔔';
    button.title = 'Enable crew notifications';
    button.setAttribute('aria-label', button.title);
  }
}

function trimSeenIds(ids) {
  while (ids.size > 100) ids.delete(ids.values().next().value);
}

async function notifyActivity(activity) {
  const message = `${activity.title}: ${activity.body}`;
  if (document.visibilityState === 'visible' && document.hasFocus()) {
    toast(message);
    return;
  }
  try {
    await notifyTeamActivity(activity);
  } catch (error) {
    toast(`Could not display notification: ${error.message}`, 'error');
  }
}

async function downloadTeamPhoto(photoId) {
  const photo = state.photos.find((item) => item.id === photoId);
  if (!photo) {
    toast('This photo is no longer available in the team album.', 'error');
    return;
  }
  const button = document.querySelector(`[data-download-photo="${CSS.escape(photoId)}"]`);
  if (button) button.disabled = true;
  try {
    let imageSource = photo.imageData;
    if (!imageSource?.startsWith('data:image/jpeg;base64,')) {
      const legacyUrl = new URL(photo.imageUrl || '');
      if (legacyUrl.protocol !== 'https:' || legacyUrl.hostname !== 'firebasestorage.googleapis.com') {
        throw new Error('This photo has no downloadable image data.');
      }
      imageSource = legacyUrl.href;
    }
    const response = await fetch(imageSource);
    if (!response.ok) throw new Error(`Image conversion failed (${response.status}).`);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName = String(photo.displayName || 'teammate').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '') || 'teammate';
    link.href = objectUrl;
    link.download = `trailmates-${safeName}-${photo.id}.jpg`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  } catch (error) {
    toast(`Could not download photo: ${error.message}`, 'error');
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}

async function openManhunt() {
  if (state.manhuntController) {
    toast('Close the current Manhunt panel before opening another one.', 'error');
    return;
  }
  const button = document.getElementById('manhunt-toggle');
  if (button) button.disabled = true;
  const resumeSharing = state.sharing;
  const resumeNormalSharing = () => {
    if (!resumeSharing || state.screen !== 'dashboard' || state.sharing) return;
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
  };
  if (resumeSharing) {
    try {
      await stopLocationSharing(state.user.uid, state.team.id);
      state.sharing = false;
      state.watchId = null;
      document.getElementById('sharing-status').textContent = 'Paused for Manhunt';
      document.querySelector('#share-location')?.classList.remove('active');
    } catch (error) {
      if (button) button.disabled = false;
      toast(`Could not pause normal location sharing: ${error.message}`, 'error');
      return;
    }
  }
  state.inManhunt = true;
  if (button) button.hidden = true;
  const normalShareButton = document.getElementById('share-location');
  if (normalShareButton) normalShareButton.hidden = true;
  try {
    state.manhuntController = await startManhunt({
      team: state.team,
      user: state.user,
      map: state.map,
      onNotice: toast,
      onNewGame: () => {
        window.setTimeout(() => {
          if (state.screen === 'dashboard' && !state.manhuntController) void openManhunt();
        }, 0);
      },
      onRestoreNormal: () => {
        state.inManhunt = false;
        state.markers = {};
        state.checkpointMarkers = {};
        state.pingMarkers = {};
        state.meetingMarker = null;
        if (state.screen === 'dashboard' && document.getElementById('map') && state.map) {
          renderMarkers();
          renderCrew();
          renderCheckpoints();
          renderPingMarkers();
          renderMeetingPoint();
          state.map.invalidateSize();
        }
        resumeNormalSharing();
        const toggle = document.getElementById('manhunt-toggle');
        if (toggle) toggle.hidden = Boolean(state.manhuntController);
        const shareButton = document.getElementById('share-location');
        if (shareButton) shareButton.hidden = false;
      },
      onExit: () => {
        state.manhuntController = null;
        state.inManhunt = false;
        const toggle = document.getElementById('manhunt-toggle');
        if (toggle) {
          toggle.hidden = false;
          toggle.disabled = false;
        }
      }
    });
    if (button) button.hidden = true;
  } catch (error) {
    state.inManhunt = false;
    resumeNormalSharing();
    if (button) button.disabled = false;
    if (button) button.hidden = false;
    if (normalShareButton) normalShareButton.hidden = false;
    toast(`Could not open GPS Manhunt: ${error.message}`, 'error');
  }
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
      checkNearbyCheckpoints();
    },
    (error) => toast(error.message || 'Unable to access your location.', 'error')
  );
  if (state.watchId !== null) toast('Requesting location permission');
}

async function handleMapPing(type, comment = '') {
  try {
    const ping = await sendMapPing(state.team.id, {
      uid: state.user.uid,
      displayName: state.profile.displayName || 'Explorer'
    }, type, comment);
    toast(type === 'comment' ? 'Comment shared with your crew' : `${ping.emoji} ${ping.label} ping sent`);
    return true;
  } catch (error) {
    toast(error.message, 'error');
    return false;
  }
}

async function handleCheckpointMapClick(event) {
  if (!state.placingCheckpoint) return;
  state.placingCheckpoint = false;
  setCheckpointHint();
  document.body.insertAdjacentHTML('beforeend', checkpointModal());
  document.getElementById('checkpoint-coordinates').textContent =
    `${event.latlng.lat.toFixed(5)}, ${event.latlng.lng.toFixed(5)}`;
  document.getElementById('close-checkpoint-modal')?.addEventListener('click', closeCheckpointModal);
  document.getElementById('checkpoint-modal-backdrop')?.addEventListener('click', (clickEvent) => {
    if (clickEvent.target.id === 'checkpoint-modal-backdrop') closeCheckpointModal();
  });
  document.getElementById('checkpoint-form')?.addEventListener('submit', async (submitEvent) => {
    submitEvent.preventDefault();
    const data = new FormData(submitEvent.currentTarget);
    const title = String(data.get('title') || '').trim();
    if (!title) return;
    const submitButton = submitEvent.currentTarget.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    try {
      await createCheckpoint(state.team.id, {
        uid: state.user.uid,
        displayName: state.profile.displayName
      }, {
        title: title.slice(0, 50),
        clue: String(data.get('clue') || '').trim().slice(0, 240),
        latitude: event.latlng.lat,
        longitude: event.latlng.lng,
        hidden: data.get('hidden') === 'true'
      });
      toast('Checkpoint added. Crew members can claim it within 20 metres.');
    } catch (error) {
      toast(`Could not add checkpoint: ${error.message}`, 'error');
    } finally {
      closeCheckpointModal();
    }
  });
  document.getElementById('checkpoint-title')?.focus();
}

function closeCheckpointModal() {
  document.getElementById('checkpoint-modal-backdrop')?.remove();
}

function setCheckpointHint() {
  const hint = document.getElementById('checkpoint-hint');
  const button = document.getElementById('add-checkpoint');
  if (button) button.textContent = '＋ Drop one';
  if (hint) {
    hint.textContent = state.team.leaderId === state.user.uid
      ? 'Choose a checkpoint, then tap its spot on the map.'
      : 'Get within 20 metres to unlock a checkpoint.';
  }
}

function checkNearbyCheckpoints() {
  if (state.inManhunt) return;
  if (!state.currentLocation || state.checkpoints.length === 0) return;
  state.checkpoints.forEach((checkpoint) => {
    if (state.checkpointClaims[checkpoint.id]?.[state.user.uid] || state.claimingCheckpoints.has(checkpoint.id)) return;
    const distance = haversineDistance(
      state.currentLocation.latitude,
      state.currentLocation.longitude,
      checkpoint.latitude,
      checkpoint.longitude
    );
    if (distance > 20) return;

    state.claimingCheckpoints.add(checkpoint.id);
    claimCheckpoint(state.team.id, checkpoint, {
      uid: state.user.uid,
      displayName: state.profile.displayName || 'Explorer'
    }).then((claimed) => {
      if (!claimed) return;
      state.checkpointClaims[checkpoint.id] = {
        ...state.checkpointClaims[checkpoint.id],
        [state.user.uid]: { userId: state.user.uid, displayName: state.profile.displayName, claimedAt: Date.now() }
      };
      renderCheckpoints();
      renderProgress();
      playCheckpointSound();
      toast(`Checkpoint unlocked: ${checkpoint.title}${checkpoint.clue ? ` — ${checkpoint.clue}` : ''}`);
    }).catch((error) => {
      toast(`Could not claim checkpoint: ${error.message}`, 'error');
    }).finally(() => {
      state.claimingCheckpoints.delete(checkpoint.id);
    });
  });
}

function playCheckpointSound() {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(740, context.currentTime);
    oscillator.frequency.setValueAtTime(990, context.currentTime + 0.1);
    gain.gain.setValueAtTime(0.12, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.35);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.35);
    oscillator.addEventListener('ended', () => context.close());
  } catch {
    // Audio feedback is optional; the checkpoint unlock still succeeds.
  }
}

function renderCheckpoints() {
  if (state.inManhunt) return;
  const list = document.getElementById('checkpoint-list');
  if (!list) return;
  const activeMarkerIds = new Set();
  state.checkpoints.forEach((checkpoint) => {
    const claims = state.checkpointClaims[checkpoint.id] || {};
    const isDiscovered = checkpoint.visibility !== 'hidden' || Object.keys(claims).length > 0;
    if (!isDiscovered) return;
    const latLng = [checkpoint.latitude, checkpoint.longitude];
    activeMarkerIds.add(checkpoint.id);
    if (checkpoint.visibility === 'visible' || Object.keys(claims).length > 0) {
      if (!state.checkpointMarkers[checkpoint.id]) {
        state.checkpointMarkers[checkpoint.id] = window.L.circleMarker(latLng, {
          radius: 9,
          color: '#10251E',
          weight: 2,
          fillColor: '#B6E38A',
          fillOpacity: 0.95
        }).addTo(state.map).bindPopup(`<strong>${escapeHtml(checkpoint.title)}</strong><br>Checkpoint · 20 m claim radius`);
      } else {
        state.checkpointMarkers[checkpoint.id].setLatLng(latLng);
      }
    }
  });

  Object.keys(state.checkpointMarkers).forEach((id) => {
    if (!activeMarkerIds.has(id)) {
      state.map.removeLayer(state.checkpointMarkers[id]);
      delete state.checkpointMarkers[id];
    }
  });
  list.innerHTML = state.checkpoints.map((checkpoint) => {
    const claims = state.checkpointClaims[checkpoint.id] || {};
    const discovered = checkpoint.visibility !== 'hidden' || Object.keys(claims).length > 0;
    const mine = Boolean(claims[state.user.uid]);
    if (!discovered) {
      return `<div class="checkpoint-row"><span class="checkpoint-icon">?</span><div><strong>Hidden checkpoint</strong><small>Explore within 20 m to reveal it</small></div><span class="checkpoint-distance">Hidden</span></div>`;
    }
    const distance = state.currentLocation
      ? formatDistance(haversineDistance(state.currentLocation.latitude, state.currentLocation.longitude, checkpoint.latitude, checkpoint.longitude))
      : 'Location off';
    const clue = mine && checkpoint.clue ? `<small class="checkpoint-clue">${escapeHtml(checkpoint.clue)}</small>` : '';
    return `<div class="checkpoint-row"><span class="checkpoint-icon">${mine ? '✓' : '◆'}</span><div><strong>${escapeHtml(checkpoint.title)}</strong><small>${Object.keys(claims).length} claimed${checkpoint.visibility === 'hidden' ? ' · revealed' : ''}</small>${clue}</div><span class="checkpoint-distance">${mine ? 'Found' : distance}</span></div>`;
  }).join('') || '<p class="empty-note">No checkpoints yet. The leader can drop one on the map.</p>';
}

function renderProgress() {
  const xp = document.getElementById('xp-total');
  const badges = document.getElementById('badge-list');
  if (!xp || !badges) return;
  const progress = getMemberProgress(state.checkpointClaims, state.user.uid);
  xp.textContent = `${progress.xp} XP`;
  badges.innerHTML = progress.badges.map((badge) => `
    <div class="badge-card"><span>✦</span><div><strong>${badge.title}</strong><small>${badge.description}</small></div></div>
  `).join('') || '<p class="empty-note">Find a checkpoint to earn your first badge.</p>';
}

function renderPingFeed() {
  const feed = document.getElementById('ping-feed');
  if (!feed) return;
  feed.innerHTML = state.pings.slice(0, 4).map((ping) => {
    const pingDetails = MAP_PINGS[ping.type];
    if (!pingDetails) return '';
    const timestamp = new Date(ping.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const comment = ping.type === 'comment' && ping.comment
      ? `<p class="ping-comment-text">${escapeHtml(ping.comment)}</p>`
      : '';
    return `<div class="ping-entry"><span>${pingDetails.emoji}</span><div><strong>${escapeHtml(ping.displayName)} · ${pingDetails.label}</strong>${comment}<small>${timestamp}</small></div></div>`;
  }).join('') || '<p class="empty-note">Send a quick ping to your crew.</p>';
}

function renderTeamPhotos(photos) {
  const gallery = document.getElementById('photo-gallery');
  if (!gallery) return;
  gallery.innerHTML = photos.map((photo) => {
    const timestamp = new Date(photo.createdAt).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
    const questPrompt = PHOTO_QUEST_PROMPTS.find((prompt) => prompt.id === photo.questPromptId);
    const questLabel = questPrompt
      ? `<small class="photo-quest-tag">📸 Quest · ${escapeHtml(questPrompt.title)}</small>`
      : '';
    return `<article class="photo-card">
      <img src="${escapeHtml(photo.imageData || photo.imageUrl)}" alt="Trail photo shared by ${escapeHtml(photo.displayName)}" loading="lazy" />
      <div><strong>${escapeHtml(photo.displayName)}</strong><small>${escapeHtml(timestamp)}</small>
        ${questLabel}
        <button class="photo-download" type="button" data-download-photo="${escapeHtml(photo.id)}">⬇ Download photo</button>
      </div>
    </article>`;
  }).join('') || '<p class="empty-note">No trail photos yet. Share the first one with your crew.</p>';
}

function renderPhotoQuest() {
  const content = document.getElementById('photo-quest-content');
  const quest = state.photoQuest;
  if (!content || !quest) return;
  const members = state.team?.members || {};
  const target = Math.min(3, Math.max(1, Object.keys(members).length));
  const contributors = Object.entries(state.photoQuestSubmissions || {}).filter(([uid, submission]) =>
    Boolean(members[uid]) && submission?.userId === uid && submission.promptId === quest.promptId
  );
  const contributedByUser = contributors.some(([uid]) => uid === state.user?.uid);
  const pendingPhoto = getPendingPhotoQuestPhoto(quest);
  const hasPendingPhoto = Boolean(pendingPhoto) && !contributedByUser;
  const complete = contributors.length >= target;
  const names = contributors.slice(0, target).map(([uid]) =>
    escapeHtml(members[uid]?.displayName || 'Explorer')
  ).join(', ');
  content.innerHTML = `<div class="photo-quest-heading"><strong>Today's crew photo quest</strong><span>${complete ? 'Complete' : 'Co-op'}</span></div>
    <h3>${escapeHtml(quest.title)}</h3>
    <p>${escapeHtml(quest.instruction)}</p>
    <div class="photo-quest-progress"><strong>${Math.min(contributors.length, target)} / ${target}</strong><span>${complete ? 'Crew quest complete!' : 'different teammates have shared a quest photo'}</span></div>
    <small class="photo-quest-contributors">${names || 'Your crew has not submitted a quest photo yet.'}</small>
    ${hasPendingPhoto && !contributedByUser ? '<small class="photo-quest-contributors">Your photo is already shared; retry saving its quest progress.</small><button class="small-action" type="button" data-photo-quest-retry>Retry quest progress</button>' : ''}
    <button class="small-action" type="button" data-photo-quest ${contributedByUser || hasPendingPhoto ? 'disabled' : ''}>${contributedByUser ? 'You submitted today' : hasPendingPhoto ? 'Photo shared · progress pending' : 'Take today’s quest photo'}</button>
    <small class="photo-quest-safety">Use the camera to submit a compressed photo. Avoid faces, private property, and unsafe locations.</small>`;
}

function getPendingPhotoQuestPhoto(quest) {
  const pending = state.pendingQuestSubmission;
  if (pending?.teamId === state.team?.id && pending.quest.day === quest.day &&
    pending.quest.promptId === quest.promptId && pending.photo.userId === state.user?.uid) {
    return pending.photo;
  }
  return state.photos.find((photo) => photo.userId === state.user?.uid &&
    photo.questDay === quest.day && photo.questPromptId === quest.promptId);
}

function markPhotoQuestSubmitted(quest, photo) {
  const uid = state.user.uid;
  state.photoQuestSubmissions = {
    ...state.photoQuestSubmissions,
    [uid]: {
      userId: uid,
      photoId: photo.id,
      promptId: quest.promptId,
      submittedAt: Date.now()
    }
  };
}

function photoQuestSubmissionError(error) {
  const message = error?.message || 'Unknown Firebase error';
  const permissionDenied = error?.code === 'PERMISSION_DENIED' ||
    /PERMISSION_DENIED|permission denied/i.test(message);
  return permissionDenied
    ? `Firebase denied quest progress. Check that the Photo Quest rules in database.rules.json are deployed to trailmates-app. Details: ${message}`
    : `Quest progress could not be saved: ${message}`;
}

async function retryPendingPhotoQuestSubmission() {
  const quest = state.photoQuest;
  const photo = quest && getPendingPhotoQuestPhoto(quest);
  if (!photo || state.photoQuestSubmissions?.[state.user?.uid]?.promptId === quest.promptId) return;
  const button = document.querySelector('[data-photo-quest-retry]');
  if (button) {
    button.disabled = true;
    button.textContent = 'Saving quest progress…';
  }
  try {
    await recordPhotoQuestSubmission(state.team.id, { uid: state.user.uid }, quest, photo);
    if (state.pendingQuestSubmission?.photo.id === photo.id) {
      state.pendingQuestSubmission = null;
    }
    markPhotoQuestSubmitted(quest, photo);
    toast('Quest photo shared with your crew');
  } catch (error) {
    toast(photoQuestSubmissionError(error), 'error');
  } finally {
    renderPhotoQuest();
  }
}

async function openPhotoCamera(fileInput, quest = null) {
  const cameraButton = document.querySelector(quest ? '[data-photo-quest]' : '[data-ping-camera]');
  if (!navigator.mediaDevices?.getUserMedia) {
    state.pendingPhotoQuest = quest;
    fileInput?.click();
    return;
  }
  let stream;
  try {
    if (cameraButton) cameraButton.disabled = true;
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1440 } },
      audio: false
    });
    const cameraHeading = quest ? `Today's quest · ${escapeHtml(quest.title)}` : 'Take a trail photo';
    const questInstructions = quest
      ? `<p class="camera-quest-instructions">${escapeHtml(quest.instruction)}</p>`
      : '';
    document.body.insertAdjacentHTML('beforeend', `<div class="modal-backdrop camera-backdrop" id="camera-backdrop">
      <section class="modal-card camera-modal" role="dialog" aria-modal="true" aria-labelledby="camera-title">
        <div class="modal-head"><h2 id="camera-title">${cameraHeading}</h2><button class="icon-button" id="close-camera" type="button" aria-label="Close camera">×</button></div>
        ${questInstructions}
        <video id="trail-camera-video" autoplay playsinline></video>
        <div class="camera-controls"><button class="button button--primary" id="capture-trail-photo" type="button">${quest ? 'Capture quest photo' : 'Capture photo'}</button></div>
      </section>
    </div>`);
    const video = document.getElementById('trail-camera-video');
    video.srcObject = stream;
    await video.play();

    const capturedFile = await new Promise((resolve) => {
      const backdrop = document.getElementById('camera-backdrop');
      const closeCamera = (file = null) => {
        stream.getTracks().forEach((track) => track.stop());
        backdrop?.remove();
        resolve(file);
      };
      document.getElementById('close-camera')?.addEventListener('click', closeCamera, { once: true });
      backdrop?.addEventListener('click', (event) => {
        if (event.target === backdrop) closeCamera();
      }, { once: true });
      document.getElementById('capture-trail-photo')?.addEventListener('click', () => {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 1440 / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          if (!blob) {
            closeCamera();
            toast('Could not capture the photo. Please try again.', 'error');
            return;
          }
          closeCamera(new File([blob], `trail-photo-${Date.now()}.jpg`, { type: 'image/jpeg' }));
        }, 'image/jpeg', 0.82);
      }, { once: true });
    });
    if (capturedFile) await shareTeamPhoto(capturedFile, quest);
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop());
    document.getElementById('camera-backdrop')?.remove();
    toast(`Could not open the camera: ${error.message}`, 'error');
  } finally {
    state.pendingPhotoQuest = null;
    if (cameraButton?.isConnected) cameraButton.disabled = false;
  }
}

async function shareTeamPhoto(file, quest = null) {
  const button = document.querySelector(quest ? '[data-photo-quest]' : '[data-ping-camera]');
  if (button) {
    button.disabled = true;
    button.textContent = quest ? 'Uploading quest photo…' : 'Uploading photo…';
  }
  try {
    const photo = await uploadTeamPhoto(state.team.id, {
      uid: state.user.uid,
      displayName: state.profile.displayName || 'Explorer'
    }, file, quest);
    if (quest) {
      state.pendingQuestSubmission = { teamId: state.team.id, quest, photo };
      try {
        await recordPhotoQuestSubmission(state.team.id, { uid: state.user.uid }, quest, photo);
        state.pendingQuestSubmission = null;
        markPhotoQuestSubmitted(quest, photo);
        toast('Quest photo shared with your crew');
      } catch (error) {
        toast(`Photo was shared, but ${photoQuestSubmissionError(error)}`, 'error');
      }
    } else {
      toast('Photo shared with your crew');
    }
  } catch (error) {
    toast(`Could not share photo: ${error.message}`, 'error');
  } finally {
    const currentButton = document.querySelector(quest ? '[data-photo-quest]' : '[data-ping-camera]');
    if (quest) {
      renderPhotoQuest();
    } else if (currentButton) {
      currentButton.disabled = false;
      currentButton.innerHTML = '<span>📷</span>Share photo';
    }
  }
}

function renderPingMarkers() {
  if (!state.map || state.inManhunt) return;
  const activeByUser = new Map();
  const now = Date.now();
  state.pings.forEach((ping) => {
    if (now - ping.createdAt > 45000 || activeByUser.has(ping.userId)) return;
    const location = state.locations[ping.userId];
    const pingDetails = MAP_PINGS[ping.type];
    if (location && pingDetails) activeByUser.set(ping.userId, { location, pingDetails });
  });

  activeByUser.forEach(({ location, pingDetails }, userId) => {
    const latLng = [location.latitude, location.longitude];
    if (!state.pingMarkers[userId]) {
      state.pingMarkers[userId] = window.L.marker(latLng, {
        interactive: false,
        keyboard: false,
        icon: window.L.divIcon({
          className: 'live-ping-marker',
          html: `<span class="live-ping-bubble">${pingDetails.emoji}</span>`,
          iconSize: [36, 36],
          iconAnchor: [18, 54]
        })
      }).addTo(state.map);
    } else {
      state.pingMarkers[userId].setLatLng(latLng);
      state.pingMarkers[userId].setIcon(window.L.divIcon({
        className: 'live-ping-marker',
        html: `<span class="live-ping-bubble">${pingDetails.emoji}</span>`,
        iconSize: [36, 36],
        iconAnchor: [18, 54]
      }));
    }
  });

  Object.entries(state.pingMarkers).forEach(([userId, marker]) => {
    if (!activeByUser.has(userId)) {
      state.map.removeLayer(marker);
      delete state.pingMarkers[userId];
    }
  });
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
  if (!state.map || state.inManhunt) return;
  const members = state.team.members || {};
  const uids = Object.keys(members);
  const bounds = [];
  uids.forEach((uid, index) => {
    const member = members[uid];
    const location = state.locations[uid];
    if (!Number.isFinite(location?.latitude) || !Number.isFinite(location?.longitude)) {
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
  if (bounds.length > 0 && !state.hasFittedCrewBounds) {
    state.map.fitBounds(bounds, { padding: [35, 35], maxZoom: 16 });
    state.hasFittedCrewBounds = true;
  }
  renderCrew();
}

function renderCrew() {
  if (state.inManhunt) return;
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
  if (!state.map) return;
  if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) {
    if (state.meetingMarker) state.map.removeLayer(state.meetingMarker);
    state.meetingMarker = null;
    state.meetingPointSignature = null;
    return;
  }
  const signature = `${point.latitude},${point.longitude},${point.updatedAt || ''}`;
  if (state.meetingMarker && state.map.hasLayer(state.meetingMarker) &&
    signature === state.meetingPointSignature) return;
  if (state.meetingMarker) state.map.removeLayer(state.meetingMarker);
  state.meetingMarker = window.L.marker([point.latitude, point.longitude], { icon: meetingIcon() })
    .addTo(state.map)
    .bindPopup('<strong>Meeting point</strong>');
  if (!state.hasFittedCrewBounds || signature !== state.meetingPointSignature) {
    state.map.setView([point.latitude, point.longitude], 13);
    state.hasFittedCrewBounds = true;
  }
  state.meetingPointSignature = signature;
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
  document.getElementById('ack-alert')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await acknowledgeAlert(state.team.id, active.id, state.user.uid);
      toast('Alert acknowledged');
    } catch (error) {
      button.disabled = false;
      toast(`Could not acknowledge alert: ${error.message}`, 'error');
    }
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
    const input = event.currentTarget;
    const threshold = Number(input.value);
    if (state.team.leaderId !== state.user.uid) return;
    if (!Number.isInteger(threshold) || threshold < 100 || threshold > 10000) {
      input.value = String(state.team.separationThreshold || 500);
      toast('Separation warning must be a whole number from 100 to 10,000 metres.', 'error');
      return;
    }
    try {
      await update(ref(database), { [`teams/${state.team.id}/separationThreshold`]: threshold });
      state.team.separationThreshold = threshold;
      toast('Separation threshold updated');
    } catch (error) {
      input.value = String(state.team.separationThreshold || 500);
      toast(`Could not update separation threshold: ${error.message}`, 'error');
    }
  });
  document.getElementById('leave-team')?.addEventListener('click', handleLeaveTeam);
  document.getElementById('sign-out')?.addEventListener('click', signOutCurrentUser);
}

async function handleLeaveTeam(event) {
  if (!state.team || !state.user || !window.confirm('Leave this adventure?')) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await leaveTeam(state.user, state.team);
    clearListeners();
    closeSettings();
    state.team = null;
    route('landing');
  } catch (error) {
    toast(`Could not leave adventure: ${error.message}`, 'error');
    button.disabled = false;
  }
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

async function startGuestSession() {
  localStorage.removeItem(SIGNED_OUT_KEY);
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
    document.getElementById('retry-config')?.addEventListener('click', () => void startGuestSession());
  }
}

async function signOutCurrentUser() {
  if (!window.confirm('Sign out of this anonymous guest account? TrailMates cannot restore this account or its team membership afterward. Continuing again creates a new guest account.')) return;
  const signOutButton = document.getElementById('sign-out');
  if (signOutButton) signOutButton.disabled = true;
  try {
    if (state.manhuntController) {
      const controller = state.manhuntController;
      state.manhuntController = null;
      await controller.exit();
    }
    if (state.team && (state.watchId !== null || state.sharing)) {
      await stopLocationSharing(state.user.uid, state.team.id);
    }
    state.watchId = null;
    state.sharing = false;
    clearListeners();
    state.map?.remove();
    state.map = null;
    localStorage.removeItem('trailmates-team-id');
    localStorage.removeItem('trailmates-display-name');
    localStorage.setItem(SIGNED_OUT_KEY, 'true');
    await firebaseSignOut(auth);
    state.user = null;
    state.profile = null;
    state.team = null;
    closeSettings();
    render(signedOutScreen());
    document.getElementById('continue-as-guest')?.addEventListener('click', () => {
      void startGuestSession();
    });
  } catch (error) {
    localStorage.removeItem(SIGNED_OUT_KEY);
    if (signOutButton) signOutButton.disabled = false;
    toast(`Could not sign out: ${error.message}`, 'error');
  }
}

async function start() {
  if (!isFirebaseConfigured) {
    render(`<main class="setup-error"><div class="brand"><strong>TrailMates</strong></div><section><div class="eyebrow">Firebase setup required</div><h1>Connect your Firebase project</h1><p>Add the Firebase environment variables listed in <code>.env.example</code>, enable Anonymous Authentication, create a Realtime Database, and deploy <code>database.rules.json</code>.</p><button class="button button--primary" id="retry-config">Retry setup</button></section></main>`);
    document.getElementById('retry-config')?.addEventListener('click', () => window.location.reload());
    return;
  }

  if (localStorage.getItem(SIGNED_OUT_KEY) === 'true') {
    render(signedOutScreen());
    document.getElementById('continue-as-guest')?.addEventListener('click', () => {
      void startGuestSession();
    });
    return;
  }
  await startGuestSession();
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
  window.addEventListener('load', async () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    if (hadController) {
      navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
    }
    try {
      const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      await registration.update();
    } catch (error) {
      console.warn('TrailMates service worker update failed:', error);
    }
  });
}

window.L = (await import('leaflet')).default;
start();
