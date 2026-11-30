import {
  get,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  runTransaction,
  serverTimestamp,
  set
} from 'firebase/database';
import { database } from './firebase.js';
import { haversineDistance } from './location.js';
import { ManhuntMapView, mountManhuntPanel } from './manhunt-ui.js';

const DEFAULT_CONFIG = {
  durationMs: 20 * 60 * 1000,
  headStartMs: 2 * 60 * 1000,
  pingIntervalMs: 60 * 1000,
  mode: 'classic',
  area: null,
  baseZone: null
};
const MANHUNT_PRESETS = {
  quick: { label: 'Quick · 10 min', durationMs: 10 * 60 * 1000, headStartMs: 60 * 1000, pingIntervalMs: 30 * 1000 },
  balanced: { label: 'Balanced · 20 min', durationMs: 20 * 60 * 1000, headStartMs: 2 * 60 * 1000, pingIntervalMs: 60 * 1000 },
  expedition: { label: 'Expedition · 40 min', durationMs: 40 * 60 * 1000, headStartMs: 5 * 60 * 1000, pingIntervalMs: 120 * 1000 }
};
const CONVERSION_MS = 15 * 1000;
const LOCATION_STALE_MS = 45 * 1000;
const RADAR_VISIBLE_MS = 10 * 1000;
const SHOWDOWN_MS = 3 * 60 * 1000;
const HOST_LEASE_MS = 12 * 1000;
const GPS_READY_ACCURACY_METERS = 75;

function dbPath(teamId, ...parts) {
  return ref(database, `manhunt/${teamId}/${parts.join('/')}`);
}

function serverNow(offset) {
  return Date.now() + offset;
}

function permissionErrorDetail(error) {
  const permissionDenied = error.code === 'PERMISSION_DENIED' ||
    /permission_denied|permission denied/i.test(error.message || '');
  return permissionDenied
    ? 'Firebase denied access. Confirm the latest database.rules.json is deployed and this account is still a team member.'
    : error.message;
}

function randomCatchCode() {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(bytes[0] % 10000).padStart(4, '0');
}

function getRole(game, uid) {
  return game?.roles?.[uid] || 'spectator';
}

function locationIsFresh(location, now) {
  return location && Number.isFinite(location.updatedAt) &&
    now >= location.updatedAt && now - location.updatedAt <= LOCATION_STALE_MS;
}

function isHiderTeamRole(role) {
  return role === 'hider' || role === 'converting' || role === 'trapped';
}

function remainingHiders(game) {
  return Object.entries(game?.roles || {})
    .filter(([, role]) => role === 'hider' || role === 'converting')
    .map(([uid]) => uid);
}

function formatCountdown(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export async function startManhunt({ team, user, map, onRestoreNormal, onExit, onNewGame, onNotice }) {
  const teamId = team.id;
  const userId = user.uid;
  const gameRef = dbPath(teamId, 'game');
  const presenceRef = dbPath(teamId, 'presence', userId);
  let active = true;
  let ended = false;
  let connected = false;
  let offset = 0;
  let game = null;
  let presence = {};
  let locations = {};
  let radar = null;
  let privateCode = null;
  let danger = null;
  let coordinator = null;
  let mapView;
  let panel;
  let selection = null;
  let geoWatchId = null;
  let locationWriteBlocked = false;
  let locationWriteInFlight = false;
  let locationWriteRetryAt = 0;
  let lastLocationWriteNoticeAt = 0;
  let displayTimer = null;
  let hostTimer = null;
  let leaseTimer = null;
  let radarUnsubscribe = null;
  let endedGameUnsubscribe = null;
  let radarSubscriptionPingAt = null;
  let presenceDisconnect = onDisconnect(presenceRef);
  let locationUnsubscribes = [];
  let hostRequestUnsubscribes = [];
  let hostListenersKey;
  let codeCreationPending = false;
  let lastFittedZones = null;
  let hasCenteredOnGps = false;
  let lastDangerRefresh = 0;
  let radarPublishInFlight = false;
  const subscriptions = [];
  const handledRequests = new Set();
  const outsideReadings = new Map();
  const noticeTimes = new Map();

  const isHost = () => coordinator?.uid === userId && game?.hostUid === userId;
  const notify = (message, type = 'error') => {
    const now = Date.now();
    if ((noticeTimes.get(message) || 0) > now) return;
    noticeTimes.set(message, now + 8000);
    onNotice?.(message, type);
  };
  const isPlayerOnline = (uid) => {
    const status = presence[uid];
    return Boolean(status?.online && Number.isFinite(status.updatedAt) &&
      serverNow(offset) - status.updatedAt <= HOST_LEASE_MS);
  };
  function getLobbyReadiness() {
    const roles = game?.roles || {};
    const activePlayers = Object.entries(roles).filter(([, role]) => role === 'seeker' || role === 'hider');
    const seekers = activePlayers.filter(([, role]) => role === 'seeker');
    const hiders = activePlayers.filter(([, role]) => role === 'hider');
    const area = game?.config?.area;
    const base = game?.config?.baseZone;
    const areaReady = area?.type === 'circle' && Number.isFinite(area.radiusM) &&
      area.radiusM >= 50 && area.radiusM <= 5000 &&
      Number.isFinite(area.center?.latitude) && area.center.latitude >= -90 && area.center.latitude <= 90 &&
      Number.isFinite(area.center?.longitude) && area.center.longitude >= -180 && area.center.longitude <= 180;
    const baseReady = Number.isFinite(base?.center?.latitude) &&
      base.center.latitude >= -90 && base.center.latitude <= 90 &&
      Number.isFinite(base?.center?.longitude) &&
      base.center.longitude >= -180 && base.center.longitude <= 180;
    const baseDistance = areaReady && baseReady
      ? haversineDistance(
        area.center.latitude,
        area.center.longitude,
        base.center.latitude,
        base.center.longitude
      )
      : Infinity;
    const baseInsideArea = baseDistance + 15 <= (area?.radiusM || 0);
    const playerReadiness = Object.fromEntries(activePlayers.map(([uid]) => {
      const online = isPlayerOnline(uid);
      const status = presence[uid];
      const gpsReady = online && status?.gpsReady === true &&
        Number.isFinite(status.gpsAccuracy) &&
        status.gpsAccuracy <= GPS_READY_ACCURACY_METERS;
      return [uid, { online, gpsReady, accuracy: status?.gpsAccuracy }];
    }));
    const allPlayersOnline = activePlayers.length > 0 &&
      activePlayers.every(([uid]) => playerReadiness[uid].online);
    const allPlayersGpsReady = activePlayers.length > 0 &&
      activePlayers.every(([uid]) => playerReadiness[uid].gpsReady);
    const config = game?.config || {};
    const settingsReady = Number.isFinite(config.durationMs) && config.durationMs >= 300000 &&
      config.durationMs <= 7200000 && Number.isFinite(config.headStartMs) &&
      config.headStartMs >= 0 && config.headStartMs <= 600000 &&
      Number.isFinite(config.pingIntervalMs) &&
      config.pingIntervalMs >= 20000 && config.pingIntervalMs <= 300000;
    return {
      areaReady,
      baseReady,
      baseInsideArea,
      rolesReady: seekers.length > 0 && hiders.length > 0,
      settingsReady,
      playerReadiness,
      allPlayersOnline,
      allPlayersGpsReady,
      canStart: connected && settingsReady && areaReady && baseReady && baseInsideArea &&
        seekers.length > 0 && hiders.length > 0 && allPlayersOnline && allPlayersGpsReady
    };
  }

  function drawMap() {
    if (!active || !mapView || !game) return;
    const role = getRole(game, userId);
    const ownLocation = locations[userId] || null;
    const now = serverNow(offset);
    mapView.draw({
      game,
      players: presence,
      role,
      userId,
      locations,
      radar,
      selfLocation: ownLocation,
      danger,
      now
    });
  }

  function getCurrentViewState() {
    const role = getRole(game, userId);
    const now = serverNow(offset);
    const ownLocation = locations[userId] || null;
    const targetTime = game?.status === 'headstart'
      ? game.headStartEndsAt
      : game?.endsAt;
    let nearest = Infinity;
    if (role === 'seeker' && radar?.expiresAt > now) {
      Object.values(radar.locations || {}).forEach((point) => {
        const distance = haversineDistance(
          locations[userId]?.latitude,
          locations[userId]?.longitude,
          point.latitude,
          point.longitude
        );
        if (Number.isFinite(distance)) nearest = Math.min(nearest, distance);
      });
    }
    const proximity = nearest === Infinity
      ? 'Waiting for radar ping'
      : nearest < 30 ? 'Hot · under 30 m' : nearest <= 80 ? 'Warm · 30–80 m' : 'Cold · over 80 m';
    const outsideSince = game?.players?.[userId]?.outsideSince;
    return {
      game,
      players: presence,
      now,
      connected,
      gpsReady: locationIsFresh(ownLocation, now) &&
        Number.isFinite(ownLocation?.accuracy) &&
        ownLocation.accuracy <= GPS_READY_ACCURACY_METERS,
      gpsAccuracy: ownLocation?.accuracy ?? null,
      readiness: game?.status === 'lobby' ? getLobbyReadiness() : null,
      catchCode: privateCode,
      countdown: Number.isFinite(targetTime) ? formatCountdown(targetTime - now) : '—',
      conversionRemaining: game?.roles?.[userId] === 'converting'
        ? Math.max(0, Math.ceil(((game.players?.[userId]?.conversionEndsAt || now) - now) / 1000))
        : null,
      proximity,
      danger: Boolean(danger?.active && danger.expiresAt > now),
      baseAlert: Boolean(game?.baseAlertUntil && game.baseAlertUntil > now),
      outsideRemaining: Number.isFinite(outsideSince)
        ? Math.max(0, Math.ceil((outsideSince + 15000 - now) / 1000))
        : null
    };
  }

  function render() {
    if (!active || !panel) return;
    panel.render(getCurrentViewState());
    drawMap();
  }

  async function writePresence(online) {
    const location = locations[userId];
    const now = serverNow(offset);
    const gpsReady = Boolean(online && locationIsFresh(location, now) &&
      Number.isFinite(location.accuracy) && location.accuracy <= GPS_READY_ACCURACY_METERS);
    const status = { online, updatedAt: serverTimestamp(), gpsReady };
    if (Number.isFinite(location?.accuracy)) {
      status.gpsAccuracy = Math.min(1000, Math.max(0, Math.round(location.accuracy)));
    }
    await set(presenceRef, status);
  }

  function canShareManhuntLocation() {
    return active && !ended &&
      ['headstart', 'hunt', 'showdown'].includes(game?.status) &&
      ['seeker', 'hider', 'converting', 'trapped'].includes(getRole(game, userId)) &&
      !locationWriteBlocked;
  }

  function stopGps() {
    if (geoWatchId === null) return;
    navigator.geolocation.clearWatch(geoWatchId);
    geoWatchId = null;
  }

  function syncGpsWithGame() {
    if (!active || ended || game?.status === 'ended') {
      stopGps();
      return;
    }
    startGps();
  }

  function startGps() {
    if (!navigator.geolocation) {
      notify('Location services are unavailable; GPS Manhunt needs location permission.');
      return;
    }
    if (geoWatchId !== null) return;
    geoWatchId = navigator.geolocation.watchPosition((position) => {
      const location = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: Math.round(position.coords.accuracy),
        updatedAt: serverNow(offset)
      };
      locations[userId] = location;
      if (!hasCenteredOnGps && !game?.config?.area?.center && !game?.config?.baseZone?.center && map.getZoom() < 12) {
        mapView?.centerOn(location, 16);
      }
      hasCenteredOnGps = true;
      render();
      if (isHost()) {
        void monitorLocation(userId, location)
          .catch((error) => notify(`Could not monitor Manhunt location: ${error.message}`));
      }
      if (!canShareManhuntLocation() || locationWriteInFlight || Date.now() < locationWriteRetryAt) return;
      locationWriteInFlight = true;
      set(dbPath(teamId, 'liveLocations', userId), {
        ...location,
        updatedAt: serverTimestamp()
      })
        .then(() => {
          locationWriteRetryAt = 0;
        })
        .catch((error) => {
          const permissionDenied = error.code === 'PERMISSION_DENIED' ||
            error.code === 'permission_denied' ||
            /PERMISSION_DENIED|permission denied/i.test(error.message || '');
          if (permissionDenied) {
            locationWriteBlocked = true;
            notify('Manhunt location sharing was paused because Firebase denied the write. Deploy the current database rules, then exit and re-enter Manhunt.', 'error');
            return;
          }
          locationWriteRetryAt = Date.now() + 5000;
          if (Date.now() - lastLocationWriteNoticeAt >= 30000) {
            lastLocationWriteNoticeAt = Date.now();
            notify(`Could not share Manhunt location: ${error.message}`, 'error');
          }
        })
        .finally(() => {
          locationWriteInFlight = false;
        });
    }, (error) => {
      if (error.code === error.PERMISSION_DENIED) {
        stopGps();
        notify('Location permission is blocked. Enable location access for TrailMates and re-enter Manhunt.');
        return;
      }
      notify(`Manhunt location error: ${error.message}`);
    }, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 5000
    });
  }

  async function initializeGame() {
    const existing = await get(gameRef);
    if (existing.exists()) return;
    if (team.leaderId !== userId) return;
    const members = team.members || {};
    const roles = Object.fromEntries(Object.keys(members).map((uid) => [uid, uid === userId ? 'seeker' : 'hider']));
    const displayNames = Object.fromEntries(Object.entries(members).map(([uid, member]) => [uid, member.displayName || 'Explorer']));
    const initial = {
      status: 'lobby',
      hostUid: userId,
      config: DEFAULT_CONFIG,
      roles,
      displayNames,
      players: {},
      tagsBySeeker: {},
      createdAt: serverNow(offset)
    };
    await runTransaction(gameRef, (current) => current || initial, { applyLocally: false });
  }

  async function claimHostLease() {
    if (!active || !connected || !game || ended) return;
    const now = serverNow(offset);
    const eligible = Object.entries(presence)
      .filter(([uid]) => isPlayerOnline(uid))
      .map(([uid]) => uid);
    if (!eligible.includes(userId)) eligible.push(userId);
    eligible.sort();
    const candidate = eligible[0];
    if (candidate !== userId) return;
    const leaseRef = dbPath(teamId, 'coordinator');
    const result = await runTransaction(leaseRef, (current) => {
      if (current?.leaseUntil > now && current.uid !== userId) return;
      return { uid: userId, leaseUntil: now + HOST_LEASE_MS };
    }, { applyLocally: false });
    if (result.committed && result.snapshot.val()?.uid === userId) {
      coordinator = result.snapshot.val();
      await runTransaction(gameRef, (current) => {
        if (!current || current.hostUid === userId) return current;
        return { ...current, hostUid: userId };
      }, { applyLocally: false });
      render();
    }
  }

  async function ensureNewMembers(members) {
    if (!isHost() || !game || game.status === 'ended') return;
    const missing = Object.entries(members || {}).filter(([uid]) => !game.roles?.[uid]);
    if (!missing.length) return;
    await runTransaction(gameRef, (current) => {
      if (!current || current.hostUid !== userId) return;
      const updated = { ...current, roles: { ...current.roles }, displayNames: { ...current.displayNames }, players: { ...current.players } };
      missing.forEach(([uid, member]) => {
        updated.roles[uid] = 'spectator';
        updated.displayNames[uid] = member.displayName || 'Explorer';
        updated.players[uid] = { tags: 0 };
      });
      return updated;
    }, { applyLocally: false });
  }

  function syncLocationListeners() {
    locationUnsubscribes.forEach((unsubscribe) => unsubscribe());
    locationUnsubscribes = [];
    if (!game || !active) return;
    if (!['headstart', 'hunt', 'showdown'].includes(game.status)) {
      Object.keys(locations).forEach((uid) => {
        if (uid !== userId) delete locations[uid];
      });
      return;
    }
    const ownRole = getRole(game, userId);
    const hostCanReadAll = isHost();
    Object.entries(game.roles || {}).forEach(([uid, targetRole]) => {
      if (uid === userId) return;
      const targetState = game.players?.[uid] || {};
      const sameRole = targetRole === ownRole && ownRole === 'seeker' ||
        isHiderTeamRole(targetRole) && isHiderTeamRole(ownRole);
      const allowedByUi = uid === userId || hostCanReadAll || sameRole ||
        (ownRole === 'seeker' && isHiderTeamRole(targetRole) &&
          (targetRole === 'converting' || targetState.exposed || targetState.signalLost));
      if (!allowedByUi) return;
      const unsubscribe = onValue(dbPath(teamId, 'liveLocations', uid), (snapshot) => {
        if (!active) return;
        if (snapshot.exists()) {
          const value = snapshot.val();
          locations[uid] = { ...value, updatedAt: Number(value.updatedAt) };
          if (isHost()) {
            void monitorLocation(uid, locations[uid])
              .catch((error) => notify(`Could not monitor Manhunt location: ${error.message}`));
          }
        } else {
          delete locations[uid];
        }
        render();
      }, (error) => {
        if (uid === userId) notify(`Could not read your Manhunt location: ${error.message}`);
      });
      locationUnsubscribes.push(unsubscribe);
    });
  }

  function syncRadarListener() {
    if (!active || getRole(game, userId) !== 'seeker' || !game?.lastPingAt) {
      radarUnsubscribe?.();
      radarUnsubscribe = null;
      radarSubscriptionPingAt = null;
      radar = null;
      return;
    }
    if (radarSubscriptionPingAt === game.lastPingAt) return;
    radarUnsubscribe?.();
    radarSubscriptionPingAt = game.lastPingAt;
    radarUnsubscribe = onValue(dbPath(teamId, 'pings', 'latest'), (snapshot) => {
      radar = snapshot.val();
      render();
    }, () => {
      radar = null;
      radarUnsubscribe = null;
      render();
    });
  }

  function syncHostListeners() {
    const activeStatus = ['headstart', 'hunt', 'showdown'].includes(game?.status);
    const nextKey = isHost() && activeStatus
      ? `${game.status}:${game.config?.mode || 'classic'}`
      : null;
    if (nextKey === hostListenersKey) return;
    hostRequestUnsubscribes.forEach((unsubscribe) => unsubscribe());
    hostRequestUnsubscribes = [];
    hostListenersKey = nextKey;
    if (nextKey === null) return;
    if (['hunt', 'showdown'].includes(game.status)) {
      hostRequestUnsubscribes.push(onValue(dbPath(teamId, 'tagRequests'), (snapshot) => {
        const requests = snapshot.val() || {};
        Object.entries(requests).forEach(([targetUid, byRequest]) => {
          Object.entries(byRequest || {}).forEach(([requestId, request]) => {
            const key = `${targetUid}/${requestId}`;
            if (!handledRequests.has(key)) {
              handledRequests.add(key);
              void handleTagRequest(targetUid, requestId, request);
            }
          });
        });
      }, (error) => notify(`Could not load Manhunt tag requests: ${permissionErrorDetail(error)}`)));
    }
    hostRequestUnsubscribes.push(onValue(dbPath(teamId, 'caughtRequests'), (snapshot) => {
      const requests = snapshot.val() || {};
      Object.entries(requests).forEach(([hiderUid, request]) => {
        const key = `caught/${hiderUid}/${request?.requestedAt || ''}`;
        if (!handledRequests.has(key) && request?.requestedAt) {
          handledRequests.add(key);
          void processCatch(hiderUid, null, null).catch((error) => notify(`Could not process catch request: ${error.message}`));
        }
      });
    }, (error) => notify(`Could not load catch requests: ${permissionErrorDetail(error)}`)));
    if (game.config?.mode === 'rescue') {
      hostRequestUnsubscribes.push(onValue(dbPath(teamId, 'rescueRequests'), (snapshot) => {
        const requests = snapshot.val() || {};
        Object.entries(requests).forEach(([trappedUid, byRescuer]) => {
          Object.entries(byRescuer || {}).forEach(([rescuerUid, request]) => {
            const key = `rescue/${trappedUid}/${rescuerUid}/${request?.requestedAt || ''}`;
            if (!handledRequests.has(key) && request?.requestedAt) {
              handledRequests.add(key);
              void handleRescueRequest(trappedUid, rescuerUid, request);
            }
          });
        });
      }, (error) => notify(`Could not load rescue requests: ${permissionErrorDetail(error)}`)));
    }
  }

  function endGame(current, now, reason) {
    const survivors = Object.entries(current.roles || {})
      .filter(([, role]) => role === 'hider')
      .map(([uid]) => uid);
    const winner = reason === 'stopped'
      ? null
      : reason === 'timeout' && survivors.length > 0 ? 'hiders' : 'seekers';
    const lastSurvivor = winner === 'hiders' && survivors.length === 1 ? survivors[0] : null;
    const hunter = Object.entries(current.tagsBySeeker || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    return {
      ...current,
      status: 'ended',
      winner,
      lastSurvivor,
      topHunter: hunter,
      endReason: reason,
      endedAt: now
    };
  }

  async function processCatch(hiderUid, seekerUid, requestCode) {
    if (!isHost() || !game || !['headstart', 'hunt', 'showdown'].includes(game.status)) return;
    if (seekerUid) {
      if (game.status === 'headstart') {
        notify('Tagging starts when the head start ends.');
        return;
      }
      const codeSnapshot = await get(dbPath(teamId, 'privateCodes', hiderUid));
      if (!codeSnapshot.exists() || String(codeSnapshot.val()) !== String(requestCode)) {
        notify('That catch code is incorrect.');
        return;
      }
      const now = serverNow(offset);
      const seekerLocation = locations[seekerUid];
      const hiderLocation = locations[hiderUid];
      if (!locationIsFresh(seekerLocation, now) || !locationIsFresh(hiderLocation, now)) {
        notify('Tag not verified: both players need a fresh GPS signal.');
        return;
      }
      const distance = haversineDistance(
        seekerLocation.latitude,
        seekerLocation.longitude,
        hiderLocation.latitude,
        hiderLocation.longitude
      );
      const tolerance = Math.min(((seekerLocation.accuracy || 0) + (hiderLocation.accuracy || 0)) / 2, 10);
      if (distance > 15 + tolerance) {
        notify('Tag not verified: the hider is not within 15 metres (GPS tolerance applied).');
        return;
      }
    }

    await runTransaction(gameRef, (current) => {
      if (!current || current.status === 'ended') return;
      const now = serverNow(offset);
      if (current.endsAt && now >= current.endsAt) {
        return endGame(current, now, 'timeout');
      }
      if (current.roles?.[hiderUid] !== 'hider') return;
      if (seekerUid && current.roles?.[seekerUid] !== 'seeker') return;
      const players = { ...current.players };
      const rescueMode = current.config?.mode === 'rescue';
      players[hiderUid] = {
        ...(players[hiderUid] || {}),
        conversionEndsAt: rescueMode ? null : now + CONVERSION_MS,
        caughtAt: now,
        trappedAt: rescueMode ? now : null,
        exposed: rescueMode || players[hiderUid]?.exposed || false,
        tags: players[hiderUid]?.tags || 0
      };
      const tagsBySeeker = { ...current.tagsBySeeker };
      if (seekerUid) tagsBySeeker[seekerUid] = (tagsBySeeker[seekerUid] || 0) + 1;
      const updated = {
        ...current,
        roles: { ...current.roles, [hiderUid]: rescueMode ? 'trapped' : 'converting' },
        players,
        tagsBySeeker
      };
      return remainingHiders(updated).length === 0
        ? endGame(updated, now, 'all-hiders-caught')
        : updated;
    }, { applyLocally: false });
    if (!seekerUid) {
      remove(dbPath(teamId, 'caughtRequests', hiderUid)).catch((error) => notify(`Could not clear catch request: ${error.message}`));
    }
  }

  async function handleTagRequest(hiderUid, requestId, request) {
    if (!request || request.status === 'done') return;
    try {
      await processCatch(hiderUid, request.requestedBy, request.code);
    } catch (error) {
      notify(`Could not process tag request: ${error.message}`);
    } finally {
      remove(dbPath(teamId, 'tagRequests', hiderUid, requestId))
        .catch((error) => notify(`Could not clear tag request: ${error.message}`));
    }
  }

  async function processRescueRequest(trappedUid, rescuerUid) {
    if (!isHost() || game?.config?.mode !== 'rescue' ||
      !['headstart', 'hunt', 'showdown'].includes(game?.status)) return;
    const now = serverNow(offset);
    const trappedLocation = locations[trappedUid];
    const rescuerLocation = locations[rescuerUid];
    if (!locationIsFresh(trappedLocation, now) || !locationIsFresh(rescuerLocation, now)) {
      notify('Rescue not verified: both players need a fresh GPS signal.');
      return;
    }
    const distance = haversineDistance(
      trappedLocation.latitude,
      trappedLocation.longitude,
      rescuerLocation.latitude,
      rescuerLocation.longitude
    );
    const tolerance = Math.min(((trappedLocation.accuracy || 0) + (rescuerLocation.accuracy || 0)) / 2, 10);
    if (distance > 15 + tolerance) {
      notify('Rescue not verified: get within 15 metres of your trapped teammate.');
      return;
    }
    const result = await runTransaction(gameRef, (current) => {
      if (!current || current.config?.mode !== 'rescue' ||
        !['hunt', 'showdown'].includes(current.status) ||
        current.roles?.[trappedUid] !== 'trapped' || current.roles?.[rescuerUid] !== 'hider') return;
      const players = { ...current.players };
      players[trappedUid] = {
        ...(players[trappedUid] || {}),
        trappedAt: null,
        rescuedAt: now,
        exposed: false,
        signalLost: false
      };
      return { ...current, roles: { ...current.roles, [trappedUid]: 'hider' }, players };
    }, { applyLocally: false });
    if (result.committed) notify('Rescue verified! Your teammate is back in the game.', 'info');
    else notify('Rescue was not completed; the game or player roles changed.');
  }

  async function handleRescueRequest(trappedUid, rescuerUid, request) {
    try {
      if (request?.requestedBy === rescuerUid) {
        await processRescueRequest(trappedUid, rescuerUid);
      }
    } catch (error) {
      notify(`Could not process rescue request: ${error.message}`);
    } finally {
      remove(dbPath(teamId, 'rescueRequests', trappedUid, rescuerUid))
        .catch((error) => notify(`Could not clear rescue request: ${error.message}`));
    }
  }

  async function processExpirationsAndWins() {
    if (!isHost() || !game) return;
    await runTransaction(gameRef, (current) => {
      if (!current || current.status === 'ended') return current;
      const now = serverNow(offset);
      let updated = { ...current, roles: { ...current.roles }, players: { ...current.players } };
      Object.entries(updated.players).forEach(([uid, player]) => {
        if (updated.roles[uid] === 'converting' && player?.conversionEndsAt <= now) {
          updated.roles[uid] = 'seeker';
          updated.players[uid] = { ...player, conversionEndsAt: null };
        }
        const latestPlayer = updated.players[uid];
        if (Number.isFinite(latestPlayer?.outsideSince) && now >= latestPlayer.outsideSince + 15000) {
          updated.players[uid] = { ...latestPlayer, exposed: true };
        }
      });
      if (updated.endsAt && now >= updated.endsAt) return endGame(updated, now, 'timeout');
      if (remainingHiders(updated).length === 0) return endGame(updated, now, 'all-hiders-caught');
      if (updated.status === 'headstart' && now >= updated.headStartEndsAt) {
        updated.status = updated.endsAt - now <= SHOWDOWN_MS ? 'showdown' : 'hunt';
        updated.nextPingAt = now + (updated.status === 'showdown' ? 20000 : updated.config.pingIntervalMs);
      } else if (updated.status === 'hunt' && updated.endsAt - now <= SHOWDOWN_MS) {
        updated.status = 'showdown';
        updated.nextPingAt = now + 20000;
      }
      return updated;
    }, { applyLocally: false });
    if (game?.status !== 'ended') await updateSignalLoss();
  }

  async function publishRadarIfDue() {
    if (radarPublishInFlight || !isHost() || !['hunt', 'showdown'].includes(game?.status)) return;
    const now = serverNow(offset);
    if (!game.nextPingAt || now < game.nextPingAt) return;
    radarPublishInFlight = true;
    try {
      const snapshotLocations = {};
      Object.entries(game.roles || {}).forEach(([uid, role]) => {
        if (role !== 'hider') return;
        const location = locations[uid];
        if (location) snapshotLocations[uid] = { latitude: location.latitude, longitude: location.longitude };
      });
      const expiresAt = now + RADAR_VISIBLE_MS;
      await set(dbPath(teamId, 'pings', 'latest'), {
        locations: snapshotLocations,
        createdAt: serverTimestamp(),
        expiresAt
      });
      const interval = game.status === 'showdown' ? 20000 : game.config.pingIntervalMs;
      const result = await runTransaction(gameRef, (current) => {
        if (!current || current.status === 'ended') return;
        return { ...current, lastPingAt: now, nextPingAt: now + interval };
      }, { applyLocally: false });
      if (result.committed) {
        game = result.snapshot.val();
        syncRadarListener();
        render();
      }
    } finally {
      radarPublishInFlight = false;
    }
  }

  async function updateSignalLoss() {
    if (!isHost()) return;
    const now = serverNow(offset);
    if (!['headstart', 'hunt', 'showdown'].includes(game?.status)) return;
    const stale = Object.entries(game?.roles || {}).filter(([uid, role]) => {
      if (role !== 'hider' || game.players?.[uid]?.signalLost) return false;
      const lastSeen = locations[uid]?.updatedAt || game.startedAt;
      return Number.isFinite(lastSeen) && now - lastSeen > LOCATION_STALE_MS;
    });
    if (!stale.length) return;
    await runTransaction(gameRef, (current) => {
      if (!current || current.status === 'ended') return;
      const players = { ...current.players };
      stale.forEach(([uid]) => {
        players[uid] = { ...(players[uid] || {}), signalLost: true, exposed: true, signalLostAt: now };
      });
      return { ...current, players };
    }, { applyLocally: false });
  }

  async function monitorLocation(uid, location) {
    if (!isHost() || !game || !location ||
      !['headstart', 'hunt', 'showdown'].includes(game.status)) return;
    const role = getRole(game, uid);
    const now = serverNow(offset);
    if (role === 'hider' && game.players?.[uid]?.signalLost && locationIsFresh(location, now)) {
      await runTransaction(gameRef, (current) => {
        if (!current || current.roles?.[uid] !== 'hider') return;
        const players = { ...current.players, [uid]: { ...(current.players?.[uid] || {}), signalLost: false, signalLostAt: null } };
        return { ...current, players };
      }, { applyLocally: false });
    }
    if (role === 'hider' && game.config?.area?.center && game.config.area.radiusM) {
      const center = game.config.area.center;
      const distance = haversineDistance(location.latitude, location.longitude, center.latitude, center.longitude);
      if (distance > game.config.area.radiusM + 8) {
        const count = (outsideReadings.get(uid) || 0) + 1;
        outsideReadings.set(uid, count);
        if (count >= 2 && !Number.isFinite(game.players?.[uid]?.outsideSince)) {
          await runTransaction(gameRef, (current) => {
            if (!current || current.roles?.[uid] !== 'hider' || current.players?.[uid]?.outsideSince) return;
            return {
              ...current,
              players: { ...current.players, [uid]: { ...(current.players?.[uid] || {}), outsideSince: now } }
            };
          }, { applyLocally: false });
        }
      } else {
        outsideReadings.set(uid, 0);
        if (game.players?.[uid]?.outsideSince || game.players?.[uid]?.exposed) {
          await runTransaction(gameRef, (current) => {
            if (!current || current.roles?.[uid] !== 'hider') return;
            const players = { ...current.players, [uid]: { ...(current.players?.[uid] || {}), outsideSince: null, exposed: false } };
            return { ...current, players };
          }, { applyLocally: false });
        }
      }
    }

    if (role === 'seeker' && game.status === 'headstart' && game.config?.baseZone?.center) {
      const center = game.config.baseZone.center;
      const distance = haversineDistance(location.latitude, location.longitude, center.latitude, center.longitude);
      if (distance > 20 && (!game.baseAlertUntil || game.baseAlertUntil < now)) {
        await runTransaction(gameRef, (current) => {
          if (!current || current.status !== 'headstart') return;
          return { ...current, baseAlertBy: uid, baseAlertUntil: now + 15000 };
        }, { applyLocally: false });
      }
    }
    if (now - lastDangerRefresh >= 4000) {
      lastDangerRefresh = now;
      await updateDangerAlerts();
    }
  }

  async function updateDangerAlerts() {
    if (!isHost() || !game || !['headstart', 'hunt', 'showdown'].includes(game.status)) return;
    const now = serverNow(offset);
    const seekers = Object.entries(game.roles || {})
      .filter(([uid, role]) => role === 'seeker' && locationIsFresh(locations[uid], now));
    const hiders = Object.entries(game.roles || {})
      .filter(([uid, role]) => role === 'hider' && locationIsFresh(locations[uid], now));
    await Promise.all(hiders.map(async ([hiderUid]) => {
      const hider = locations[hiderUid];
      const isNear = seekers.some(([uid]) => {
        const seeker = locations[uid];
        if (!seeker) return false;
        const distance = haversineDistance(hider.latitude, hider.longitude, seeker.latitude, seeker.longitude);
        const tolerance = Math.min(((hider.accuracy || 0) + (seeker.accuracy || 0)) / 2, 10);
        return distance <= 40 + tolerance;
      });
      await set(dbPath(teamId, 'dangerAlerts', hiderUid), {
        active: isNear,
        updatedAt: serverTimestamp(),
        expiresAt: now + 5000
      });
    }));
  }

  async function hostWork() {
    if (!active || !isHost() || ended) return;
    try {
      const now = serverNow(offset);
      const outsideDue = Object.entries(game?.players || {})
        .filter(([, player]) => Number.isFinite(player?.outsideSince) && !player.exposed)
        .some(([, player]) => now >= player.outsideSince + 15000);
      const conversionDue = Object.entries(game?.players || {})
        .some(([uid, player]) => game.roles?.[uid] === 'converting' && player?.conversionEndsAt <= now);
      const staleDue = Object.entries(game?.roles || {}).some(([uid, role]) =>
        role === 'hider' && !game.players?.[uid]?.signalLost &&
        now - (locations[uid]?.updatedAt || game.startedAt) > LOCATION_STALE_MS
      );
      const scheduleDue = game?.status === 'headstart' && now >= game.headStartEndsAt ||
        game?.status === 'hunt' && game.endsAt - now <= SHOWDOWN_MS ||
        ['headstart', 'hunt', 'showdown'].includes(game?.status) && now >= game.endsAt;
      if (outsideDue || conversionDue || staleDue || scheduleDue) await processExpirationsAndWins();
      await publishRadarIfDue();
      if (now - lastDangerRefresh >= 4000) {
        lastDangerRefresh = now;
        await updateDangerAlerts();
      }
    } catch (error) {
      notify(`Manhunt host update failed: ${error.message}`);
    } finally {
      if (active && isHost() && !ended) {
        clearTimeout(hostTimer);
        hostTimer = window.setTimeout(hostWork, 1000);
      }
    }
  }

  async function handlePresenceChange(snapshot) {
    const wasConnected = connected;
    connected = snapshot.val() === true;
    if (wasConnected !== connected) render();
    if (!connected || !active) return;
    try {
      await presenceDisconnect.set({ online: false, updatedAt: serverTimestamp() });
      await writePresence(true);
      clearTimeout(leaseTimer);
      leaseTimer = window.setTimeout(heartbeat, 0);
    } catch (error) {
      notify(`Could not register Manhunt presence: ${error.message}`);
    }
  }

  function syncGame(nextGame) {
    if (!active) return;
    game = nextGame;
    syncGpsWithGame();
    syncLocationListeners();
    syncRadarListener();
    syncHostListeners();
    const area = game?.config?.area;
    const baseZone = game?.config?.baseZone;
    const hasZone = Boolean(area?.center || baseZone?.center);
    const zoneSignature = hasZone ? JSON.stringify([area || null, baseZone || null]) : null;
    if (zoneSignature && zoneSignature !== lastFittedZones) {
      mapView?.fitArena(area, baseZone);
      lastFittedZones = zoneSignature;
    } else if (!zoneSignature) {
      lastFittedZones = null;
    }
    render();
    if (game?.status === 'ended') {
      void finishGame().catch((error) => notify(`Could not finish Manhunt cleanly: ${error.message}`));
    }
    else scheduleHostWork();
  }

  function scheduleHostWork() {
    clearTimeout(hostTimer);
    if (active && isHost() && game && !ended) hostTimer = window.setTimeout(hostWork, 0);
  }

  async function heartbeat() {
    if (!active || !connected || ended) return;
    try {
      await writePresence(true);
      await claimHostLease();
      if (isHost()) {
        const now = serverNow(offset);
        await runTransaction(dbPath(teamId, 'coordinator'), (current) => {
          if (!current || current.uid !== userId) return;
          return { uid: userId, leaseUntil: now + HOST_LEASE_MS };
        }, { applyLocally: false });
        if (game?.hostUid !== userId) {
          await runTransaction(gameRef, (current) => current ? { ...current, hostUid: userId } : current, { applyLocally: false });
        }
        if (!hostTimer) scheduleHostWork();
      }
    } catch (error) {
      notify(`Manhunt host election failed: ${error.message}`);
    } finally {
      if (active && !ended) leaseTimer = window.setTimeout(heartbeat, 4000);
    }
  }

  async function finishGame() {
    if (ended || game?.status !== 'ended') return;
    ended = true;
    await stopActiveGameResources();
    panel.render(getCurrentViewState());
    onRestoreNormal?.();
    endedGameUnsubscribe = onValue(gameRef, (snapshot) => {
      const nextGame = snapshot.val();
      if (!active || nextGame?.status !== 'lobby' || nextGame.hostUid === userId) return;
      void exitManhunt()
        .then(() => onNewGame?.())
        .catch((error) => notify(`Could not join the new Manhunt lobby: ${error.message}`));
    }, (error) => notify(`Could not monitor for a new Manhunt lobby: ${error.message}`));
  }

  async function stopActiveGameResources() {
    clearTimeout(displayTimer);
    clearTimeout(hostTimer);
    clearTimeout(leaseTimer);
    subscriptions.forEach((unsubscribe) => unsubscribe());
    subscriptions.length = 0;
    endedGameUnsubscribe?.();
    endedGameUnsubscribe = null;
    locationUnsubscribes.forEach((unsubscribe) => unsubscribe());
    locationUnsubscribes = [];
    radarUnsubscribe?.();
    radarUnsubscribe = null;
    hostRequestUnsubscribes.forEach((unsubscribe) => unsubscribe());
    hostRequestUnsubscribes = [];
    stopGps();
    try {
      await remove(dbPath(teamId, 'liveLocations', userId));
      delete locations[userId];
    } catch (error) {
      notify(`Could not clear your Manhunt location: ${error.message}`);
    }
    if (connected) {
      try {
        await writePresence(false);
        await presenceDisconnect.cancel();
      } catch (error) {
        notify(`Could not clear Manhunt presence: ${error.message}`);
      }
    }
    mapView?.restore();
    mapView = null;
  }

  async function exitManhunt() {
    if (!active && !ended) return;
    active = false;
    await stopActiveGameResources();
    panel?.destroy();
    map.off('click', handleMapPick);
    onExit?.();
  }

  async function saveConfigChanges(updates) {
    if (!isHost() || game?.status !== 'lobby') {
      throw new Error('Only the active Manhunt host can change lobby settings.');
    }
    const result = await runTransaction(gameRef, (current) => {
      if (!current || current.hostUid !== userId || current.status !== 'lobby') return;
      return { ...current, config: { ...current.config, ...updates } };
    }, { applyLocally: false });
    if (!result.committed) throw new Error('Manhunt settings were not saved. Confirm that you are the active host and try again.');
    game = result.snapshot.val();
    render();
  }

  async function saveConfig(key, value) {
    await saveConfigChanges({ [key]: value });
  }

  async function handleAction(action, target) {
    try {
      if (action === 'new-game') {
        if (!isHost() || game?.status !== 'ended') return;
        target.disabled = true;
        try {
          const now = serverNow(offset);
          const leaseResult = await runTransaction(dbPath(teamId, 'coordinator'), (current) => {
            if (current?.leaseUntil > now && current.uid !== userId) return;
            return { uid: userId, leaseUntil: now + HOST_LEASE_MS };
          }, { applyLocally: false });
          if (!leaseResult.committed || leaseResult.snapshot.val()?.uid !== userId) {
            throw new Error('Another player is currently coordinating this Manhunt. Ask them to create the next lobby.');
          }
          coordinator = leaseResult.snapshot.val();
          const result = await runTransaction(gameRef, (current) => {
            if (!current || current.status !== 'ended') return;
            const roles = Object.fromEntries(Object.keys(current.roles || {}).map((uid) => [
              uid,
              uid === userId ? 'seeker' : 'hider'
            ]));
            return {
              status: 'lobby',
              hostUid: userId,
              config: DEFAULT_CONFIG,
              roles,
              displayNames: current.displayNames || {},
              players: {},
              tagsBySeeker: {},
              createdAt: now
            };
          }, { applyLocally: false });
          if (!result.committed) {
            throw new Error('The match is no longer ended. Refresh Manhunt and try again.');
          }
          await exitManhunt();
          notify('New Manhunt lobby created. Reopening setup…', 'info');
          onNewGame?.();
        } finally {
          if (panel?.element.isConnected) target.disabled = false;
        }
        return;
      }
      if (action === 'exit') {
        await exitManhunt();
        return;
      }
      if (action === 'stop-game') {
        if (!isHost() || !['headstart', 'hunt', 'showdown'].includes(game?.status)) return;
        if (!window.confirm('End this Manhunt for everyone? The match will be marked as stopped, with no winner.')) return;
        const now = serverNow(offset);
        const result = await runTransaction(gameRef, (current) => {
          if (!current || current.hostUid !== userId ||
            !['headstart', 'hunt', 'showdown'].includes(current.status)) return;
          return endGame(current, now, 'stopped');
        }, { applyLocally: false });
        if (!result.committed) throw new Error('The match could not be stopped. It may have already ended.');
        return;
      }
      if (action === 'pick-area' || action === 'pick-base') {
        if (!isHost() || game?.status !== 'lobby') {
          throw new Error('Only the active Manhunt host can place lobby zones.');
        }
        selection = action === 'pick-area' ? 'area' : 'base';
        map.getContainer().classList.add('manhunt-map-picking');
        mapView?.setPicking(selection, () => {
          selection = null;
          map.getContainer().classList.remove('manhunt-map-picking');
          mapView?.setPicking(null);
        });
        if (locations[userId] && !game.config?.area?.center && !game.config?.baseZone?.center) {
          mapView?.centerOn(locations[userId], 16);
        }
        map.invalidateSize();
        map.getContainer().scrollIntoView({ behavior: 'smooth', block: 'center' });
        window.setTimeout(() => map.invalidateSize({ pan: false }), 300);
        notify(`Tap the map to set the ${selection === 'area' ? 'play-area' : 'base-zone'} center.`, 'info');
        return;
      }
      if (action === 'setting') {
        const key = target.dataset.manhuntSetting;
        if (key === 'mode') {
          if (!['classic', 'rescue'].includes(target.value)) throw new Error('Choose a valid Manhunt mode.');
          await saveConfig('mode', target.value);
          return;
        }
        if (key === 'preset') {
          const preset = MANHUNT_PRESETS[target.value];
          if (!preset) throw new Error('Choose a valid Manhunt preset.');
          await saveConfigChanges({
            durationMs: preset.durationMs,
            headStartMs: preset.headStartMs,
            pingIntervalMs: preset.pingIntervalMs
          });
          return;
        }
        const value = Number(target.value);
        if (!Number.isFinite(value)) throw new Error('Enter a valid game setting.');
        const config = game.config || DEFAULT_CONFIG;
        if (key === 'areaRadius') {
          if (value < 50 || value > 5000) throw new Error('Play-area radius must be 50–5000 metres.');
          await saveConfig('area', config.area ? { ...config.area, radiusM: value } : null);
        } else if (key === 'duration') {
          if (value < 5 || value > 120) throw new Error('Match duration must be 5–120 minutes.');
          await saveConfig('durationMs', value * 60000);
        } else if (key === 'headStart') {
          if (value < 0 || value > 10) throw new Error('Head start must be 0–10 minutes.');
          await saveConfig('headStartMs', value * 60000);
        } else if (key === 'pingInterval') {
          if (value < 20 || value > 300) throw new Error('Radar interval must be 20–300 seconds.');
          await saveConfig('pingIntervalMs', value * 1000);
        }
        return;
      }
      if (action === 'cycle-role') {
        if (!isHost() || game?.status !== 'lobby') return;
        const order = ['seeker', 'hider', 'spectator'];
        const currentRole = getRole(game, target.dataset.uid);
        const nextRole = order[(order.indexOf(currentRole) + 1) % order.length];
        await runTransaction(gameRef, (current) => {
          if (!current || current.status !== 'lobby' || current.hostUid !== userId) return;
          return { ...current, roles: { ...current.roles, [target.dataset.uid]: nextRole } };
        }, { applyLocally: false });
        return;
      }
      if (action === 'auto-assign') {
        if (!isHost() || game?.status !== 'lobby') return;
        const eligible = Object.keys(game.roles || {}).sort();
        if (eligible.length < 2) throw new Error('At least two players are needed to start Manhunt.');
        const seekerCount = Math.max(1, Math.round(eligible.length / 5));
        const roles = Object.fromEntries(eligible.map((uid, index) => [uid, index < seekerCount ? 'seeker' : 'hider']));
        await runTransaction(gameRef, (current) => current?.status === 'lobby' && current.hostUid === userId
          ? { ...current, roles }
          : undefined, { applyLocally: false });
        return;
      }
      if (action === 'start') {
        if (!isHost()) return;
        const readiness = getLobbyReadiness();
        if (!connected) throw new Error('You are offline. Reconnect before starting Manhunt.');
        if (!readiness.areaReady || !readiness.baseReady) throw new Error('Set a valid play area and Seeker base first.');
        if (!readiness.baseInsideArea) throw new Error('The full 15 m Seeker base must fit inside the play area.');
        if (!readiness.rolesReady) throw new Error('Assign at least one Seeker and one Hider.');
        if (!readiness.settingsReady) throw new Error('Check the match duration, head start, and radar interval settings.');
        if (!readiness.allPlayersOnline) throw new Error('All assigned Seekers and Hiders must be online before the match starts.');
        if (!readiness.allPlayersGpsReady) throw new Error('Wait for every Seeker and Hider to get a GPS fix accurate to 75 m or better.');
        const now = serverNow(offset);
        const result = await runTransaction(gameRef, (current) => {
          if (!current || current.status !== 'lobby' ||
            !current.config?.area?.center || !current.config?.baseZone?.center) return;
          const area = current.config.area;
          const base = current.config.baseZone;
          const config = current.config;
          if (!Number.isFinite(config.durationMs) || config.durationMs < 300000 || config.durationMs > 7200000 ||
            !Number.isFinite(config.headStartMs) || config.headStartMs < 0 || config.headStartMs > 600000 ||
            !Number.isFinite(config.pingIntervalMs) || config.pingIntervalMs < 20000 || config.pingIntervalMs > 300000 ||
            !Number.isFinite(area.radiusM) || area.radiusM < 50 || area.radiusM > 5000 ||
            !Number.isFinite(area.center.latitude) || area.center.latitude < -90 || area.center.latitude > 90 ||
            !Number.isFinite(area.center.longitude) || area.center.longitude < -180 || area.center.longitude > 180 ||
            !Number.isFinite(base.center.latitude) || base.center.latitude < -90 || base.center.latitude > 90 ||
            !Number.isFinite(base.center.longitude) || base.center.longitude < -180 || base.center.longitude > 180 ||
            haversineDistance(
              area.center.latitude,
              area.center.longitude,
              base.center.latitude,
              base.center.longitude
            ) + 15 > area.radiusM) return;
          const hiders = Object.values(current.roles || {}).filter((role) => role === 'hider');
          const seekers = Object.values(current.roles || {}).filter((role) => role === 'seeker');
          if (!hiders.length || !seekers.length) return;
          const headStartEndsAt = now + current.config.headStartMs;
          return {
            ...current,
            status: current.config.headStartMs ? 'headstart' : 'hunt',
            startedAt: now,
            headStartEndsAt,
            endsAt: headStartEndsAt + current.config.durationMs,
            nextPingAt: headStartEndsAt + current.config.pingIntervalMs,
            players: Object.fromEntries(Object.keys(current.roles).map((uid) => [uid, { ...(current.players?.[uid] || {}), tags: current.players?.[uid]?.tags || 0 }]))
          };
        }, { applyLocally: false });
        if (!result.committed) throw new Error('Manhunt setup changed before start. Review the readiness checklist and try again.');
        return;
      }
      if (action === 'center') {
        mapView?.centerOn(locations[userId]);
        return;
      }
      if (action === 'caught') {
        if (getRole(game, userId) !== 'hider') return;
        await set(dbPath(teamId, 'caughtRequests', userId), { requestedAt: serverTimestamp() });
        notify('Catch request sent to the game host.', 'info');
        return;
      }
      if (action === 'rescue') {
        if (game?.config?.mode !== 'rescue' || getRole(game, userId) !== 'hider') return;
        const trappedUid = target.dataset.uid;
        if (getRole(game, trappedUid) !== 'trapped') return;
        await set(dbPath(teamId, 'rescueRequests', trappedUid, userId), {
          requestedBy: userId,
          requestedAt: serverTimestamp()
        });
        notify('Rescue request sent for GPS verification.', 'info');
        return;
      }
      if (action === 'tag') {
        if (getRole(game, userId) !== 'seeker') return;
        const targetUid = target.dataset.uid;
        const code = panel.element.querySelector(`[data-catch-code="${CSS.escape(targetUid)}"]`)?.value.trim();
        if (!/^\d{4}$/.test(code || '')) throw new Error('Enter the hider’s 4-digit catch code.');
        const requestRef = push(dbPath(teamId, 'tagRequests', targetUid));
        await set(requestRef, { requestedBy: userId, code, requestedAt: serverTimestamp() });
        notify('Tag request sent to the host for GPS verification.', 'info');
        return;
      }
      if (action === 'remove-offline') {
        if (!isHost() || isPlayerOnline(target.dataset.uid) || getRole(game, target.dataset.uid) !== 'hider') return;
        await runTransaction(gameRef, (current) => {
          if (!current || current.hostUid !== userId || current.status === 'ended') return;
          return {
            ...current,
            roles: { ...current.roles, [target.dataset.uid]: 'spectator' },
            players: { ...current.players, [target.dataset.uid]: { ...(current.players?.[target.dataset.uid] || {}), removed: true } }
          };
        }, { applyLocally: false });
        await processExpirationsAndWins();
        return;
      }
    } catch (error) {
      notify(error.message || 'Manhunt action failed.');
    }
  }

  async function handleMapPick(event) {
    if (!active || !selection) return;
    const point = { latitude: event.latlng.lat, longitude: event.latlng.lng };
    try {
      if (selection === 'area') {
        const radius = Number(panel.element.querySelector('[data-manhunt-setting="areaRadius"]')?.value || 300);
        await saveConfig('area', { type: 'circle', center: point, radiusM: radius });
        mapView?.fitArena(game.config?.area, game.config?.baseZone, 'area');
        lastFittedZones = JSON.stringify([game.config?.area || null, game.config?.baseZone || null]);
      } else {
        await saveConfig('baseZone', { center: point, radiusM: 15 });
        mapView?.fitArena(game.config?.area, game.config?.baseZone, 'base');
        lastFittedZones = JSON.stringify([game.config?.area || null, game.config?.baseZone || null]);
      }
    } catch (error) {
      notify(`Could not save Manhunt zone: ${error.message}`);
    } finally {
      selection = null;
      map.getContainer().classList.remove('manhunt-map-picking');
      mapView?.setPicking(null);
      render();
    }
  }

  function updateDisplay() {
    clearTimeout(displayTimer);
    if (!active || !game) return;
    render();
    if (game.status === 'lobby' || game.status === 'ended') return;
    const nextDeadline = game.status === 'headstart' ? game.headStartEndsAt : game.endsAt;
    const now = serverNow(offset);
    const until = Number.isFinite(nextDeadline) ? nextDeadline - now : 1000;
    displayTimer = window.setTimeout(updateDisplay, Math.min(1000, Math.max(250, until)));
  }

  if (team.leaderId === userId) {
    await initializeGame();
  } else {
    const existing = await get(gameRef);
    if (!existing.exists()) throw new Error('The team leader must open Manhunt setup first.');
  }
  const view = mountManhuntPanel(team, userId, isHost, handleAction, MANHUNT_PRESETS);
  panel = view;
  mapView = new ManhuntMapView(map, onRestoreNormal);

  subscriptions.push(onValue(ref(database, '.info/serverTimeOffset'), (snapshot) => {
    offset = Number(snapshot.val()) || 0;
    updateDisplay();
  }));
  subscriptions.push(onValue(ref(database, '.info/connected'), (snapshot) => {
    void handlePresenceChange(snapshot);
  }));
  subscriptions.push(onValue(gameRef, (snapshot) => syncGame(snapshot.val()), (error) => notify(`Could not load Manhunt: ${error.message}`)));
  subscriptions.push(onValue(dbPath(teamId, 'presence'), (snapshot) => {
    presence = snapshot.val() || {};
    void ensureNewMembers(team.members || {}).catch((error) => notify(`Could not initialize new player: ${error.message}`));
    render();
    if (connected) void claimHostLease().then(() => syncHostListeners()).catch((error) => notify(`Host election failed: ${error.message}`));
  }, (error) => notify(`Could not load Manhunt presence: ${error.message}`)));
  subscriptions.push(onValue(dbPath(teamId, 'coordinator'), (snapshot) => {
    coordinator = snapshot.val();
    syncLocationListeners();
    syncHostListeners();
    render();
    scheduleHostWork();
  }, (error) => notify(`Could not load Manhunt coordinator: ${error.message}`)));
  subscriptions.push(onValue(dbPath(teamId, 'privateCodes', userId), (snapshot) => {
    privateCode = snapshot.val();
    if (!privateCode && !codeCreationPending && getRole(game, userId) === 'hider') {
      codeCreationPending = true;
      set(dbPath(teamId, 'privateCodes', userId), randomCatchCode())
        .catch((error) => notify(`Could not create your catch code: ${error.message}`))
        .finally(() => { codeCreationPending = false; });
    }
    render();
  }, (error) => notify(`Could not load your catch code: ${error.message}`)));
  subscriptions.push(onValue(dbPath(teamId, 'dangerAlerts', userId), (snapshot) => {
    const wasActive = danger?.active && danger.expiresAt > serverNow(offset);
    danger = snapshot.val();
    if (!wasActive && danger?.active && danger.expiresAt > serverNow(offset) && navigator.vibrate) navigator.vibrate([150, 100, 150]);
    render();
  }, (error) => notify(`Could not load danger alert: ${error.message}`)));

  const membersRef = ref(database, `teams/${teamId}/members`);
  subscriptions.push(onValue(membersRef, (snapshot) => {
    const members = snapshot.val() || {};
    if (isHost()) void ensureNewMembers(members).catch((error) => notify(`Could not add new player: ${error.message}`));
    if (game && isHost()) {
      const displayNames = { ...game.displayNames };
      Object.entries(members).forEach(([uid, member]) => { displayNames[uid] = member.displayName || 'Explorer'; });
      runTransaction(gameRef, (current) => current?.hostUid === userId
        ? { ...current, displayNames }
        : undefined, { applyLocally: false }).catch((error) => notify(error.message));
    }
  }, (error) => notify(`Could not monitor team membership: ${error.message}`)));

  try {
    map.on('click', handleMapPick);
    await writePresence(true);
    await claimHostLease();
    leaseTimer = window.setTimeout(heartbeat, 0);
    updateDisplay();
  } catch (error) {
    active = false;
    await stopActiveGameResources();
    view.destroy();
    map.off('click', handleMapPick);
    onExit?.();
    throw error;
  }

  return { exit: exitManhunt };
}
