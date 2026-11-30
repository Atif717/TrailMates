export function logo(compact = false) {
  return `<div class="brand ${compact ? 'brand--compact' : ''}">
    <div class="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 48 48"><path d="M7 35 18.5 15l6 10 5-7L41 35H7Z"/><path d="m18.5 15 6 10 5-7" fill="none" stroke="currentColor" stroke-width="2"/></svg>
    </div>
    <div><strong>TrailMates</strong>${compact ? '' : '<span>Never lose your crew</span>'}</div>
  </div>`;
}

const activeToasts = new Map();
const toastTimers = new WeakMap();

export function toast(message, type = '') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const key = `${type}\0${message}`;
  const existing = activeToasts.get(key);
  if (existing) {
    clearTimeout(toastTimers.get(existing));
    existing.remove();
  }
  const item = document.createElement('div');
  item.className = `toast ${type}`;
  item.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const text = document.createElement('span');
  text.textContent = message;
  item.append(text);
  const dismiss = () => {
    clearTimeout(toastTimers.get(item));
    item.remove();
    if (activeToasts.get(key) === item) activeToasts.delete(key);
  };
  if (type === 'error') {
    const closeButton = document.createElement('button');
    closeButton.className = 'toast-dismiss';
    closeButton.type = 'button';
    closeButton.setAttribute('aria-label', 'Dismiss notification');
    closeButton.textContent = '×';
    closeButton.addEventListener('click', dismiss);
    item.append(closeButton);
  }
  activeToasts.set(key, item);
  root.appendChild(item);
  toastTimers.set(item, setTimeout(dismiss, 4200));
}

export function setupScreen() {
  return `<main class="auth-shell auth-shell--setup">
    ${logo()}
    <section class="welcome-poster" aria-label="Adventure awaits your crew">
      <div class="welcome-poster-copy">
        <span>TRAILMATES FIELD NOTES</span>
        <strong>Adventure<br />awaits your crew.</strong>
        <small>Make every trail a story.</small>
      </div>
      <svg class="welcome-poster-art" viewBox="0 0 180 140" aria-hidden="true">
        <circle cx="142" cy="28" r="15" fill="#f4c653" stroke="#493b54" stroke-width="3" />
        <path d="m0 91 39-48 35 40 33-49 57 57v49H0Z" fill="#9cc5a0" stroke="#493b54" stroke-width="3" stroke-linejoin="round" />
        <path d="m48 85 26-2 33-49 30 43-18-9-13 9-12-5-17 19-16-10Z" fill="#fffdf7" stroke="#493b54" stroke-width="2" stroke-linejoin="round" />
        <path d="M0 105q38-19 73-3t107-5v43H0Z" fill="#739a78" stroke="#493b54" stroke-width="3" />
        <path d="M18 132q34-30 70-12t68-18" fill="none" stroke="#fff1cf" stroke-width="7" stroke-linecap="round" />
        <g stroke="#493b54" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <ellipse cx="124" cy="104" rx="18" ry="15" fill="#df8b4e" />
          <path d="m108 93 2-23 15 13 14-13 3 25" fill="#df8b4e" />
          <ellipse cx="126" cy="91" rx="19" ry="17" fill="#df8b4e" />
          <ellipse cx="127" cy="97" rx="12" ry="9" fill="#f4e4c4" />
          <circle cx="120" cy="89" r="2" fill="#493b54" stroke="none" />
          <circle cx="133" cy="89" r="2" fill="#493b54" stroke="none" />
          <path d="m124 96 3-2 3 2-3 3z" fill="#493b54" />
          <path d="M126 99q-1 4-5 3m5-3q1 4 5 3" fill="none" stroke-width="1.8" />
        </g>
      </svg>
    </section>
    <section class="setup-card">
      <div class="eyebrow">Welcome, explorer</div>
      <h1>What should the crew call you?</h1>
      <p>Choose a name your teammates will recognise on the map.</p>
      <form id="profile-form">
        <label for="display-name">Display name</label>
        <div class="input-wrap"><span>◎</span><input id="display-name" name="displayName" autocomplete="nickname" maxlength="32" placeholder="Your name" /></div>
        <div class="permission-note"><span>◉</span><div><strong>Location permission comes later</strong><small>You decide when TrailMates starts sharing.</small></div></div>
        <button class="button button--primary" type="submit">Continue <span>→</span></button>
      </form>
    </section>
  </main>`;
}

export function signedOutScreen() {
  return `<main class="auth-shell">
    ${logo()}
    <section class="setup-card">
      <div class="eyebrow">Signed out</div>
      <h1>Welcome back</h1>
      <p>TrailMates uses anonymous guest accounts. Continue to start a new guest session on this device. Your previous guest account cannot be restored, and its team membership will not transfer to the new guest.</p>
      <button class="button button--primary" id="continue-as-guest" type="button">Continue as guest <span>→</span></button>
    </section>
  </main>`;
}

export function landingScreen() {
  return `<main class="landing-shell">
    <nav class="top-nav">${logo(true)}<button class="icon-button" id="install-button" hidden title="Install app">↓</button></nav>
    <section class="hero">
      <div class="hero-orb hero-orb--one"></div><div class="hero-orb hero-orb--two"></div>
      <div class="hero-copy">
        <div class="eyebrow">Group adventure safety</div>
        <h1>Never lose<br /><em>your crew.</em></h1>
        <p>Share your live location, find each other on the trail, and stay safer together.</p>
      </div>
      <div class="trail-visual" aria-hidden="true">
        <div class="ridge ridge--back"></div><div class="ridge ridge--front"></div>
        <div class="map-route"></div>
        <div class="trail-mascot">
          <svg viewBox="0 0 150 145">
            <g class="mascot-bounce" stroke="#493b30" stroke-linecap="round" stroke-linejoin="round" stroke-width="4">
              <path d="M43 99C17 101 14 77 28 69c13-7 25 4 18 14-4 6-12 5-13 0" fill="#d47a43"/>
              <ellipse cx="76" cy="99" rx="34" ry="25" fill="#df8b4e"/>
              <path d="M68 113v11m27-11v11" fill="none"/>
              <ellipse cx="67" cy="124" rx="10" ry="5" fill="#f3d9ad"/>
              <ellipse cx="99" cy="124" rx="10" ry="5" fill="#f3d9ad"/>
              <path d="M91 76c4-17 20-20 27-9v28" fill="#527557"/>
              <path d="M97 78c11-4 18 2 20 10" fill="none" stroke="#d6b36f"/>
              <path d="m49 48 2-31 23 19m6 0 23-19-2 34" fill="#c96d3c"/>
              <path d="m57 39 1-12 11 11m26-1 10-12-1 16" fill="#f3c58f" stroke-width="3"/>
              <ellipse cx="77" cy="58" rx="34" ry="30" fill="#df8b4e"/>
              <ellipse cx="79" cy="67" rx="23" ry="17" fill="#f4e4c4" stroke-width="3"/>
              <ellipse cx="67" cy="54" rx="3" ry="5" fill="#342e28" stroke="none"/>
              <ellipse cx="88" cy="54" rx="3" ry="5" fill="#342e28" stroke="none"/>
              <path d="M74 66q5-5 10 0l-5 5z" fill="#493b30" stroke="none"/>
              <path d="M79 71q-1 7-7 5m7-5q1 7 7 5" fill="none" stroke-width="2.5"/>
              <circle cx="60" cy="67" r="3" fill="#e99d83" stroke="none"/>
              <circle cx="98" cy="67" r="3" fill="#e99d83" stroke="none"/>
            </g>
            <path class="mascot-spark" d="m126 41 3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="#f0c873"/>
            <circle class="mascot-spark mascot-spark--small" cx="30" cy="42" r="4" fill="#f0c873"/>
          </svg>
        </div>
        <div class="avatar-marker avatar-marker--one">A</div>
        <div class="avatar-marker avatar-marker--two">K</div>
        <div class="avatar-marker avatar-marker--three">M</div>
      </div>
    </section>
    <section class="landing-actions">
      <button class="button button--primary" id="create-adventure"><span class="button-icon">＋</span><span><strong>Create an adventure</strong><small>Start a new team</small></span><b>→</b></button>
      <button class="button button--outline" id="join-adventure"><span class="button-icon">⌗</span><span><strong>Join with invite code</strong><small>Enter a 6-character code</small></span><b>→</b></button>
      <button class="button button--outline landing-signout" id="sign-out" type="button">Sign out</button>
    </section>
  </main>`;
}

export function formScreen(kind) {
  const isCreate = kind === 'create';
  return `<main class="form-shell">
    <nav class="top-nav">${logo(true)}<button class="icon-button" id="back-home" aria-label="Back">←</button></nav>
    <section class="form-card">
      <div class="eyebrow">${isCreate ? 'New adventure' : 'Existing adventure'}</div>
      <h1>${isCreate ? 'Create your crew' : 'Join the crew'}</h1>
      <p>${isCreate ? 'Give your team a name and add an optional destination.' : 'Enter the invitation code shared by your team leader.'}</p>
      <form id="${isCreate ? 'create-form' : 'join-form'}">
        ${isCreate ? `
          <label for="team-name">Adventure name</label>
          <input id="team-name" name="teamName" maxlength="50" placeholder="Dandeli Weekend" />
          <label for="destination">Destination <span>(optional)</span></label>
          <input id="destination" name="destination" maxlength="50" placeholder="Dandeli, Karnataka" />
        ` : `
          <label for="invite-code">Invitation code</label>
          <input class="code-input" id="invite-code" name="inviteCode" maxlength="6" autocomplete="off" placeholder="ABC123" />
        `}
        <button class="button button--primary" type="submit">${isCreate ? 'Create adventure' : 'Join adventure'} <span>→</span></button>
      </form>
    </section>
  </main>`;
}

export function lobbyScreen(team) {
  const members = Object.entries(team.members || {});
  return `<main class="dashboard-shell lobby-shell">
    <nav class="top-nav">${logo(true)}<button class="icon-button" id="settings-button" aria-label="Settings">⚙</button></nav>
    <header class="lobby-head">
      <div class="eyebrow">Adventure lobby</div>
      <h1>${escapeHtml(team.name)}</h1>
      ${team.destination ? `<p>⌖ ${escapeHtml(team.destination)}</p>` : ''}
    </header>
    <section class="invite-card">
      <span>INVITE CODE</span>
      <strong>${escapeHtml(team.inviteCode)}</strong>
      <button id="copy-code" class="icon-button" title="Copy code">⧉</button>
    </section>
    <section class="panel">
      <div class="panel-heading"><h2>Crew <small>${members.length}/${team.maxMembers || 10}</small></h2><span class="status-chip">Lobby</span></div>
      <div class="member-list">${members.map(([uid, member]) => `
        <div class="member-row"><div class="avatar">${escapeHtml(member.displayName || 'E').charAt(0).toUpperCase()}</div><div><strong>${escapeHtml(member.displayName || 'Explorer')}</strong><small>${member.role === 'leader' ? 'Team leader' : 'Crew member'}</small></div><span class="ready-dot"></span></div>
      `).join('')}</div>
    </section>
    <button class="button button--primary lobby-start" id="start-adventure">Start adventure <span>→</span></button>
    <button class="button button--outline lobby-leave" id="leave-team-lobby" type="button">Leave adventure</button>
  </main>`;
}

export function dashboardSkeleton(team, userId) {
  return `<main class="dashboard-shell">
    <nav class="dashboard-nav">${logo(true)}<div class="nav-actions"><button class="icon-button" id="enable-notifications" type="button" aria-label="Enable crew notifications" title="Enable crew notifications">🔔</button><button class="icon-button" id="alert-history" title="Alerts">!</button><button class="icon-button" id="settings-button" title="Settings">⚙</button></div></nav>
    <header class="adventure-head">
      <div><div class="eyebrow">Live adventure</div><h1>${escapeHtml(team.name)}</h1></div>
      <div class="adventure-head-actions"><button class="small-action" id="manhunt-toggle">GPS Manhunt</button><button class="code-pill" id="copy-code">⌗ ${escapeHtml(team.inviteCode)}</button></div>
    </header>
    <div id="active-alert"></div>
    <section class="map-card"><div id="map"></div><button class="recenter-button" id="recenter-map" title="Recenter">◎</button></section>
    <section class="dashboard-actions">
      <button class="action-button" id="share-location"><span class="action-icon">◎</span><span><strong>Share location</strong><small id="sharing-status">Start tracking</small></span></button>
      <button class="action-button" id="check-in"><span class="action-icon">✓</span><span><strong>I'm safe</strong><small id="checkin-status">Not checked in</small></span></button>
    </section>
    <section class="panel ping-panel">
      <div class="panel-heading"><h2>Quick pings</h2><span class="status-chip">Crew only</span></div>
      <div class="ping-actions">
        <button class="ping-button" data-ping="water"><span>💧</span>Water</button>
        <button class="ping-button" data-ping="photo"><span>📸</span>Photo op</button>
        <button class="ping-button" data-ping="wait"><span>✋</span>Wait up</button>
        <button class="ping-button" data-ping="wildlife"><span>🦌</span>Wildlife</button>
        <button class="ping-button" data-ping-camera><span>📷</span>Share photo</button>
      </div>
      <button class="comment-ping-button" data-ping-comment type="button"><span aria-hidden="true">💬</span> Comment to crew</button>
      <form class="ping-comment-form" id="ping-comment-form" hidden>
        <textarea id="ping-comment" name="comment" aria-label="Comment to share with your crew" maxlength="240" rows="2" placeholder="Write a comment for your crew…" required></textarea>
        <div class="ping-comment-actions">
          <button class="small-action" type="button" data-ping-comment-cancel>Cancel</button>
          <button class="small-action" type="submit">Send comment</button>
        </div>
      </form>
      <div class="ping-feed" id="ping-feed"></div>
    </section>
    <section class="panel photo-panel">
      <div class="panel-heading"><h2>Trail photos</h2><span class="status-chip">Crew album</span></div>
      <p class="panel-hint">Compressed photos are shared with everyone in this adventure. Up to 3 recent photos per teammate.</p>
      <div class="photo-quest" id="photo-quest"><div id="photo-quest-content"></div></div>
      <input class="photo-file-input" id="trail-photo-input" type="file" accept="image/*" capture="environment" />
      <div class="photo-gallery" id="photo-gallery" aria-live="polite"></div>
    </section>
    <section class="panel checkpoint-panel">
      <div class="panel-heading"><h2>Trail checkpoints</h2>${team.leaderId === userId ? '<button class="small-action" id="add-checkpoint">＋ Drop one</button>' : ''}</div>
      <p class="panel-hint" id="checkpoint-hint">${team.leaderId === userId ? 'Choose a checkpoint, then tap its spot on the map.' : 'Get within 20 metres to unlock a checkpoint.'}</p>
      <div class="checkpoint-list" id="checkpoint-list"></div>
    </section>
    <section class="panel progress-panel">
      <div class="panel-heading"><h2>Your trail progress</h2><span class="xp-total" id="xp-total">0 XP</span></div>
      <div class="badge-list" id="badge-list"></div>
    </section>
    <section class="panel crew-panel">
      <div class="panel-heading"><h2>Crew</h2><span class="status-chip" id="crew-count">0 online</span></div>
      <div class="member-list" id="crew-list"></div>
    </section>
    <button class="sos-button" id="sos-button"><span>!</span><strong>SOS</strong></button>
  </main>`;
}

export function settingsModal(team) {
  return `<div class="modal-backdrop" id="modal-backdrop">
    <section class="modal-card" role="dialog" aria-modal="true">
      <div class="modal-head"><h2>Adventure settings</h2><button class="icon-button" id="close-modal">×</button></div>
      <form id="settings-form">
        <label for="edit-name">Display name</label><input id="edit-name" name="displayName" maxlength="32" />
        ${team.leaderId ? `<label for="separation-threshold">Separation warning <span>(metres)</span></label><input id="separation-threshold" name="threshold" type="number" min="100" max="10000" value="${team.separationThreshold || 500}" />` : ''}
        <button class="button button--outline" type="button" id="leave-team">Leave adventure</button>
        <button class="button button--outline" type="button" id="sign-out">Sign out</button>
      </form>
    </section>
  </div>`;
}

export function checkpointModal() {
  return `<div class="modal-backdrop" id="checkpoint-modal-backdrop">
    <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="checkpoint-modal-title">
      <div class="modal-head"><h2 id="checkpoint-modal-title">New checkpoint</h2><button class="icon-button" id="close-checkpoint-modal" type="button" aria-label="Close">×</button></div>
      <p class="panel-hint">Crew members can claim this checkpoint when their shared location is within 20 metres.</p>
      <form id="checkpoint-form">
        <label for="checkpoint-title">Checkpoint name</label>
        <input id="checkpoint-title" name="title" maxlength="50" required placeholder="Lookout point" />
        <label for="checkpoint-clue">Clue <span>(optional)</span></label>
        <input id="checkpoint-clue" name="clue" maxlength="240" placeholder="Look for the old trail marker" />
        <label class="checkbox-label"><input type="checkbox" name="hidden" value="true" /> Hide its map marker until someone finds it</label>
        <div class="checkpoint-coordinates" id="checkpoint-coordinates"></div>
        <button class="button button--primary" type="submit">Save checkpoint</button>
      </form>
    </section>
  </div>`;
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[character]);
}
