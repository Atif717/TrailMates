import L from 'leaflet';
import { escapeHtml } from './ui.js';

const GAME_ZOOM = 22;
const NATIVE_TILE_ZOOM = 19;

export class ManhuntMapView {
  constructor(map, onRestore) {
    this.map = map;
    this.onRestore = onRestore;
    this.tiles = [];
    this.addedFallbackTile = false;
    this.fallbackTile = null;
    this.previousMaxZoom = map.getMaxZoom();
    const existingLayers = [];
    map.eachLayer((layer) => existingLayers.push(layer));
    existingLayers.forEach((layer) => {
      if (layer instanceof L.TileLayer) {
        this.tiles.push({ layer, maxZoom: layer.options.maxZoom, maxNativeZoom: layer.options.maxNativeZoom });
        layer.options.maxNativeZoom = NATIVE_TILE_ZOOM;
        layer.options.maxZoom = GAME_ZOOM;
        layer.redraw();
      } else {
        map.removeLayer(layer);
      }
    });
    if (!this.tiles.length) {
      const fallbackTile = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: GAME_ZOOM,
        maxNativeZoom: NATIVE_TILE_ZOOM,
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(map);
      this.fallbackTile = fallbackTile;
      this.tiles.push({ layer: fallbackTile, maxZoom: GAME_ZOOM, maxNativeZoom: NATIVE_TILE_ZOOM });
      this.addedFallbackTile = true;
    }
    this.layers = L.layerGroup().addTo(map);
    map.setMaxZoom(GAME_ZOOM);
    this.mapCard = map.getContainer().closest('.map-card');
    this.pickingHint = document.createElement('div');
    this.pickingHint.className = 'manhunt-map-hint';
    this.pickingHint.hidden = true;
    this.pickingHint.innerHTML = '<strong></strong><span></span><button type="button" aria-label="Cancel map placement">Cancel</button>';
    this.mapCard?.append(this.pickingHint);
    requestAnimationFrame(() => map.invalidateSize({ pan: false }));
  }

  fitArena(area, baseZone, focus = 'area') {
    if (focus === 'base' && baseZone?.center) {
      this.map.setView([baseZone.center.latitude, baseZone.center.longitude], 20);
    } else if (area?.type === 'circle' && area.center) {
      const bounds = L.circle([area.center.latitude, area.center.longitude], { radius: area.radiusM }).getBounds();
      this.map.fitBounds(bounds, { padding: [32, 32], maxZoom: 18 });
    } else if (baseZone?.center) {
      this.map.setView([baseZone.center.latitude, baseZone.center.longitude], 19);
    }
  }

  centerOn(location, zoom = 20) {
    if (location) this.map.flyTo([location.latitude, location.longitude], zoom);
  }

  setPicking(selection, onCancel) {
    this.pickingHint.hidden = !selection;
    if (!selection) return;
    const heading = selection === 'area' ? 'Place play-area center' : 'Place Seeker base center';
    const detail = selection === 'area'
      ? 'Tap the map where you want the circular boundary centered.'
      : 'Tap the map where Seekers must stay during the head start. Base radius: 15 m.';
    this.pickingHint.querySelector('strong').textContent = heading;
    this.pickingHint.querySelector('span').textContent = detail;
    this.pickingHint.querySelector('button').onclick = (event) => {
      event.stopPropagation();
      onCancel?.();
    };
    requestAnimationFrame(() => this.map.invalidateSize({ pan: false }));
  }

  draw({ game, players, role, userId, locations, radar, selfLocation, danger, now }) {
    this.layers.clearLayers();
    const config = game?.config || {};
    const area = config.area;
    const base = config.baseZone;
    if (area?.type === 'circle' && area.center && Number.isFinite(area.radiusM)) {
      L.circle([area.center.latitude, area.center.longitude], {
        radius: area.radiusM,
        color: '#b6e38a',
        weight: 4,
        fillColor: '#b6e38a',
        fillOpacity: 0.16
      }).addTo(this.layers)
        .bindTooltip(`PLAY AREA · ${Math.round(area.radiusM)} m radius`, {
          permanent: true,
          direction: 'center',
          className: 'manhunt-zone-label'
        });
    }
    if (base?.center) {
      L.circle([base.center.latitude, base.center.longitude], {
        radius: 15,
        color: '#ffcb57',
        weight: 3,
        dashArray: '4 4',
        fillColor: '#f4b942',
        fillOpacity: 0.38
      }).addTo(this.layers);
      L.circleMarker([base.center.latitude, base.center.longitude], {
        radius: 7,
        color: '#fff',
        weight: 2,
        fillColor: '#e58719',
        fillOpacity: 1
      }).addTo(this.layers).bindTooltip('SEEKER BASE · 15 m', {
        permanent: true,
        direction: 'top',
        className: 'manhunt-zone-label manhunt-zone-label--base'
      });
    }
    if (selfLocation) {
      L.circle([selfLocation.latitude, selfLocation.longitude], {
        radius: Math.max(1, Number(selfLocation.accuracy) || 1),
        color: '#398ba0',
        weight: 1,
        fillColor: '#63c5da',
        fillOpacity: 0.12
      }).addTo(this.layers);
    }

    Object.entries(locations).forEach(([uid, location]) => {
      if (!location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) return;
      const targetRole = game?.roles?.[uid];
      const targetState = game?.players?.[uid] || {};
      if (uid !== userId && role === 'seeker' && targetRole === 'hider' && !targetState.exposed && !targetState.signalLost) return;
      if (uid !== userId && (role === 'hider' || role === 'converting' || role === 'trapped') &&
        targetRole !== 'hider' && targetRole !== 'converting' && targetRole !== 'trapped') return;
      const name = game?.displayNames?.[uid] || 'Explorer';
      L.marker([location.latitude, location.longitude], {
        icon: L.divIcon({
          className: `manhunt-marker manhunt-marker--${targetRole || 'spectator'}${uid === userId ? ' manhunt-marker--self' : ''}`,
          html: `<span>${uid === userId ? '◎ ' : ''}${escapeHtml(name.slice(0, 12))}${uid === userId ? ' · you' : ''}</span>`,
          iconSize: [112, 28],
          iconAnchor: [56, 14]
        }),
        zIndexOffset: uid === userId ? 1000 : 500
      }).addTo(this.layers);
    });

    const radarLocations = radar?.locations || {};
    if (role === 'seeker' && radar?.expiresAt > now) {
      Object.entries(radarLocations).forEach(([uid, point]) => {
        if (!point || uid === userId) return;
        L.circleMarker([point.latitude, point.longitude], {
          radius: 10,
          color: '#b63434',
          weight: 2,
          fillColor: '#ff7070',
          fillOpacity: 0.7,
          className: 'manhunt-radar-ping'
        }).addTo(this.layers).bindTooltip('Radar ping · approximate');
      });
    }
    if (danger) this.map.getContainer().classList.add('manhunt-danger');
    else this.map.getContainer().classList.remove('manhunt-danger');
  }

  restore() {
    this.layers.clearLayers();
    this.map.removeLayer(this.layers);
    this.tiles.forEach(({ layer, maxZoom, maxNativeZoom }) => {
      layer.options.maxZoom = maxZoom;
      layer.options.maxNativeZoom = maxNativeZoom;
      layer.redraw();
    });
    this.map.setMaxZoom(this.previousMaxZoom);
    this.map.getContainer().classList.remove('manhunt-danger');
    this.map.getContainer().classList.remove('manhunt-map-picking');
    this.pickingHint?.remove();
    if (this.addedFallbackTile) {
      this.map.removeLayer(this.fallbackTile);
    }
    this.map.invalidateSize({ pan: false });
    this.onRestore?.();
  }
}

export function mountManhuntPanel(team, userId, host, onAction, presets) {
  const dashboard = document.querySelector('.dashboard-shell');
  const panel = document.createElement('section');
  panel.className = 'panel manhunt-panel';
  panel.id = 'manhunt-panel';
  panel.setAttribute('aria-live', 'polite');
  dashboard?.querySelector('.dashboard-actions')?.before(panel);
  const handleClick = (event) => {
    const button = event.target.closest('[data-manhunt-action]');
    if (button) onAction(button.dataset.manhuntAction, button);
  };
  const handleChange = (event) => {
    if (event.target.matches('[data-manhunt-setting]')) {
      onAction('setting', event.target);
    }
  };
  let latestSnapshot = null;
  const handleFocusOut = () => {
    window.setTimeout(() => {
      if (latestSnapshot && !panel.contains(document.activeElement)) renderSnapshot(latestSnapshot);
    }, 0);
  };
  panel.addEventListener('click', handleClick);
  panel.addEventListener('change', handleChange);
  panel.addEventListener('focusout', handleFocusOut);
  const replaceMarkup = (markup) => {
    const values = new Map(Array.from(panel.querySelectorAll('input')).map((input) => [
      input.dataset.manhuntSetting || `catch:${input.dataset.catchCode || ''}`,
      input.value
    ]));
    panel.innerHTML = markup;
    panel.querySelectorAll('input').forEach((input) => {
      const key = input.dataset.manhuntSetting || `catch:${input.dataset.catchCode || ''}`;
      if (values.has(key)) input.value = values.get(key);
    });
  };

  function updateClock(snapshot) {
    const phaseClock = panel.querySelector('.manhunt-phase strong');
    if (phaseClock) phaseClock.textContent = snapshot.countdown || '—';
    const conversionClock = panel.querySelector('[data-conversion-countdown]');
    if (conversionClock) conversionClock.textContent = `${snapshot.conversionRemaining ?? 0}s`;
    const outsideClock = panel.querySelector('[data-outside-countdown]');
    if (outsideClock) outsideClock.textContent = `${snapshot.outsideRemaining ?? 0}s`;
  }

  function renderSnapshot(snapshot) {
    const focusedInput = panel.contains(document.activeElement) &&
      document.activeElement.matches('input, textarea, select');
    if (focusedInput) {
      updateClock(snapshot);
      return;
    }

    const game = snapshot.game;
    const players = snapshot.players || {};
    const now = snapshot.now || Date.now();
    const role = game?.roles?.[userId] || 'spectator';
    const isHost = host();
    const config = game?.config || {};
    const areaCenter = config.area?.center;
    const baseCenter = config.baseZone?.center;
    const areaPosition = areaCenter
      ? `${Number(areaCenter.latitude).toFixed(5)}, ${Number(areaCenter.longitude).toFixed(5)}`
      : 'Not set yet';
    const basePosition = baseCenter
      ? `${Number(baseCenter.latitude).toFixed(5)}, ${Number(baseCenter.longitude).toFixed(5)}`
      : 'Not set yet';
    const status = game?.status || 'lobby';
    const countdown = snapshot.countdown || '—';
    const readiness = snapshot.readiness || {};
    const presetKey = Object.entries(presets).find(([, preset]) =>
      config.durationMs === preset.durationMs &&
      config.headStartMs === preset.headStartMs &&
      config.pingIntervalMs === preset.pingIntervalMs
    )?.[0] || 'custom';
    const presetOptions = Object.entries(presets)
      .map(([key, preset]) => `<option value="${key}" ${presetKey === key ? 'selected' : ''}>${escapeHtml(preset.label)}</option>`)
      .join('');
    const roleRows = Object.entries(game?.roles || {}).map(([uid, playerRole]) => {
      const name = escapeHtml(game?.displayNames?.[uid] || team.members?.[uid]?.displayName || 'Explorer');
      const online = players[uid]?.online && Number.isFinite(players[uid].updatedAt) &&
        now - players[uid].updatedAt <= 12000;
      const roleText = playerRole === 'converting'
        ? 'Converting'
        : playerRole.charAt(0).toUpperCase() + playerRole.slice(1);
      const gpsReady = online && players[uid]?.gpsReady === true;
      const accuracy = Number.isFinite(players[uid]?.gpsAccuracy)
        ? ` · ±${Math.round(players[uid].gpsAccuracy)} m`
        : '';
      const gpsText = playerRole === 'spectator'
        ? 'GPS not required'
        : !online
          ? 'Offline · reconnecting'
          : gpsReady
            ? `GPS ready${accuracy}`
            : players[uid]?.gpsAccuracy > 75
              ? `GPS accuracy is weak${accuracy}`
              : 'Waiting for GPS fix';
      const roleAction = isHost && status === 'lobby'
        ? `<button class="small-action" data-manhunt-action="cycle-role" data-uid="${escapeHtml(uid)}">Change role</button>`
        : isHost && status !== 'ended' && playerRole === 'hider' && !online
          ? `<button class="small-action" data-manhunt-action="remove-offline" data-uid="${escapeHtml(uid)}">Remove</button>`
          : '';
      return `<div class="manhunt-player"><span><strong>${name}</strong><small>${online ? 'Online' : 'Offline'} · ${roleText}</small><small class="manhunt-gps-status">${escapeHtml(gpsText)}</small></span>${roleAction}</div>`;
    }).join('');

    if (status === 'ended') {
      const stopped = game.endReason === 'stopped';
      const winner = stopped ? 'Stopped by host' : game.winner === 'hiders' ? 'Hiders win' : 'Seekers win';
      const survivor = game.lastSurvivor ? escapeHtml(game.displayNames?.[game.lastSurvivor] || 'Unknown') : '—';
      const hunter = game.topHunter ? escapeHtml(game.displayNames?.[game.topHunter] || 'Unknown') : '—';
      replaceMarkup(`<div class="panel-heading"><h2>${stopped ? 'Manhunt ended early' : 'Manhunt complete'}</h2><span class="status-chip">${winner}</span></div>
        <div class="manhunt-content">${stopped ? '<p>No winner was recorded.</p>' : `<p><strong>Last survivor:</strong> ${survivor}</p><p><strong>Top hunter:</strong> ${hunter}</p>`}
        ${isHost ? '<button class="button button--primary" data-manhunt-action="new-game">Create new Manhunt lobby</button>' : ''}
        <button class="button button--outline" data-manhunt-action="exit">Return to TrailMates</button></div>`);
      return;
    }

    const configControls = isHost && status === 'lobby' ? `
      <div class="manhunt-config">
        <div class="manhunt-setup-steps" aria-label="Manhunt setup progress">
          <div class="${readiness.areaReady ? 'is-ready' : ''}"><strong>1 · Play area</strong><small>${readiness.areaReady ? 'Boundary set' : 'Choose a center and radius'}</small></div>
          <div class="${readiness.baseReady && readiness.baseInsideArea ? 'is-ready' : ''}"><strong>2 · Seeker base</strong><small>${!readiness.baseReady ? 'Choose a base center' : readiness.baseInsideArea ? 'Base is inside the play area' : 'Move the full 15 m base inside the boundary'}</small></div>
          <div class="${readiness.rolesReady ? 'is-ready' : ''}"><strong>3 · Roles</strong><small>${readiness.rolesReady ? 'At least one Seeker and Hider' : 'Assign at least one Seeker and one Hider'}</small></div>
          <div class="${readiness.settingsReady && readiness.allPlayersGpsReady && readiness.allPlayersOnline ? 'is-ready' : ''}"><strong>4 · Rules &amp; player readiness</strong><small>${!snapshot.connected ? 'Reconnect to Firebase' : !readiness.settingsReady ? 'Check match duration and radar settings' : !readiness.allPlayersOnline ? 'Bring all assigned players online' : readiness.allPlayersGpsReady ? 'Everyone has a usable GPS fix' : 'Wait for GPS accuracy of 75 m or better'}</small></div>
        </div>
        <label>Play area radius (m)<input type="number" min="50" max="5000" step="10" value="${config.area?.radiusM || 300}" data-manhunt-setting="areaRadius"></label>
        <button class="small-action" data-manhunt-action="pick-area">${areaCenter ? 'Move play-area center on map' : 'Choose play-area center on map'}</button>
        <small class="manhunt-zone-status">Play-area center: ${areaPosition} · radius ${config.area?.radiusM || 300} m</small>
        <button class="small-action" data-manhunt-action="pick-base">${baseCenter ? 'Move Seeker base on map' : 'Choose Seeker base center on map'}</button>
        <small class="manhunt-zone-status">Seeker base center: ${basePosition} · radius 15 m</small>
        <p class="manhunt-map-help">Tap a button, then tap the map. The play area uses the radius above; the Seeker base is always 15 m. You can reposition either one before starting.</p>
        <label>Game mode<select data-manhunt-setting="mode">
          <option value="classic" ${!config.mode || config.mode === 'classic' ? 'selected' : ''}>Classic Tag</option>
          <option value="rescue" ${config.mode === 'rescue' ? 'selected' : ''}>Rescue</option>
        </select></label>
        <small class="manhunt-note">${config.mode === 'rescue' ? 'Tagged Hiders are trapped; another Hider can rescue them within 15 m.' : 'Tagged Hiders become Seekers after a 15-second cooldown.'}</small>
        <label>Match preset<select data-manhunt-setting="preset"><option value="custom" ${presetKey === 'custom' ? 'selected' : ''}>Custom settings</option>${presetOptions}</select></label>
        <label>Match duration (minutes)<input type="number" min="5" max="120" value="${Math.round((config.durationMs || 1200000) / 60000)}" data-manhunt-setting="duration"></label>
        <label>Head start (minutes)<input type="number" min="0" max="10" value="${Math.round((config.headStartMs ?? 120000) / 60000)}" data-manhunt-setting="headStart"></label>
        <label>Radar interval (seconds)<input type="number" min="20" max="300" value="${Math.round((config.pingIntervalMs || 60000) / 1000)}" data-manhunt-setting="pingInterval"></label>
        <button class="small-action" data-manhunt-action="auto-assign">Auto-assign roles</button>
        <h3 class="manhunt-section-heading">Players · role · connection · GPS</h3>
        <div class="manhunt-player-list">${roleRows}</div>
        <button class="button button--primary" data-manhunt-action="start" ${readiness.canStart ? '' : 'disabled'}>Start Manhunt</button>
        ${!readiness.canStart ? '<small class="manhunt-note">Complete all four setup steps. GPS status is approximate and can vary by device.</small>' : ''}
        <button class="button button--outline" data-manhunt-action="exit">Exit Manhunt mode</button>
      </div>` : `<div class="manhunt-player-list">${roleRows}</div>`;
    const playControls = status !== 'lobby' ? `
      <div class="manhunt-content">
        <p class="manhunt-phase">${escapeHtml(status.toUpperCase())} <strong>${countdown}</strong></p>
        <button class="small-action" data-manhunt-action="center">Center on me</button>
        ${role === 'hider' ? `<p>Your catch code: <strong class="manhunt-code">${escapeHtml(snapshot.catchCode || 'Loading…')}</strong></p><button class="button button--outline" data-manhunt-action="caught">I'm caught</button>` : ''}
        ${role === 'trapped' ? '<p class="manhunt-warning">You are trapped. Stay somewhere safe and visible; a Hider teammate can request a GPS-verified rescue within 15 m.</p>' : ''}
        ${role === 'hider' && config.mode === 'rescue' ? `<div class="manhunt-rescue-list"><strong>Rescue a teammate</strong><small>Get within 15 m; the host checks both GPS locations.</small>${Object.entries(game?.roles || {}).filter(([, otherRole]) => otherRole === 'trapped').map(([uid]) => `<button class="small-action" data-manhunt-action="rescue" data-uid="${escapeHtml(uid)}">Rescue ${escapeHtml(game.displayNames?.[uid] || 'teammate')}</button>`).join('') || '<small>No teammates are trapped right now.</small>'}</div>` : ''}
        ${role === 'converting' ? `<p class="manhunt-note">Converting to seeker · <span data-conversion-countdown>${snapshot.conversionRemaining ?? 0}s</span> before you can tag.</p>` : ''}
        ${role === 'seeker' ? `<div class="manhunt-player-list">${Object.entries(game?.roles || {}).filter(([, otherRole]) => otherRole === 'hider').map(([uid]) => `<div class="manhunt-tag"><label>${escapeHtml(game.displayNames?.[uid] || 'Hider')} code<input type="text" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" data-catch-code="${escapeHtml(uid)}" placeholder="4 digits"></label><button class="small-action" data-manhunt-action="tag" data-uid="${escapeHtml(uid)}">Tag</button></div>`).join('')}</div>
        <p class="manhunt-note">Radar distances are approximate. Tags are accepted only when the host verifies you are within 15 m.</p>` : ''}
        ${role === 'spectator' ? '<p class="manhunt-note">You joined after the match started. Ask the host to add you as a seeker.</p>' : ''}
        ${isHost ? '<button class="button button--danger manhunt-stop" data-manhunt-action="stop-game">End Manhunt for everyone</button>' : ''}
        <button class="button button--outline" data-manhunt-action="exit">Exit Manhunt mode</button>
      </div>` : '';
    const proximity = role === 'seeker' ? `<p class="manhunt-radar-status">Proximity radar: <strong>${escapeHtml(snapshot.proximity || 'Waiting for radar ping')}</strong></p>` : '';
    const outside = role === 'hider' && snapshot.outsideRemaining !== null
      ? `<p class="manhunt-warning">Return inside the play area in <span data-outside-countdown>${snapshot.outsideRemaining}s</span> or your location will be exposed.</p>`
      : '';
    const alert = snapshot.baseAlert ? '<p class="manhunt-warning">A seeker has left the base during head start.</p>' : '';
    const danger = role === 'hider' && snapshot.danger ? '<p class="manhunt-warning manhunt-danger-alert">Seeker nearby! Move carefully and stay within the play area.</p>' : '';
    const modeRules = config.mode === 'rescue'
      ? 'Rescue mode: captured Hiders are trapped until another Hider reaches them; capture is still verified by GPS.'
      : 'Classic mode: captured Hiders become Seekers after a 15-second cooldown.';
    replaceMarkup(`<div class="panel-heading"><h2>GPS Hide &amp; Seek</h2><span class="status-chip">${escapeHtml(status)}</span></div>
      <div class="manhunt-content"><p>Play only in a safe, permitted area. No physical contact; SOS remains available if anyone needs help.</p>
      <p class="manhunt-mode-rules">${escapeHtml(modeRules)}</p>
      <p class="manhunt-connection ${snapshot.connected ? 'is-connected' : 'is-disconnected'}">${snapshot.connected ? 'Connected · game updates synced' : 'Offline · reconnecting; game updates may be delayed'}</p>
      <p class="manhunt-connection ${snapshot.gpsReady ? 'is-connected' : 'is-disconnected'}">${snapshot.gpsReady ? `Your GPS is ready · ±${Math.round(snapshot.gpsAccuracy)} m` : 'Your GPS is warming up or needs better accuracy'}</p>${proximity}${outside}${alert}${danger}
      ${status === 'lobby' ? isHost ? configControls : `${configControls}<button class="button button--outline" data-manhunt-action="exit">Exit Manhunt mode</button>` : playControls}</div>`);
  }

  return {
    element: panel,
    render(snapshot) {
      latestSnapshot = snapshot;
      renderSnapshot(snapshot);
    },
    updateClock,
    destroy() {
      panel.removeEventListener('click', handleClick);
      panel.removeEventListener('change', handleChange);
      panel.removeEventListener('focusout', handleFocusOut);
      panel.remove();
    }
  };
}
