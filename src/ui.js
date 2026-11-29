export function logo(compact = false) {
  return `<div class="brand ${compact ? 'brand--compact' : ''}">
    <div class="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 48 48"><path d="M7 35 18.5 15l6 10 5-7L41 35H7Z"/><path d="m18.5 15 6 10 5-7" fill="none" stroke="currentColor" stroke-width="2"/></svg>
    </div>
    <div><strong>TrailMates</strong>${compact ? '' : '<span>Never lose your crew</span>'}</div>
  </div>`;
}

export function toast(message, type = '') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const item = document.createElement('div');
  item.className = `toast ${type}`;
  item.textContent = message;
  root.appendChild(item);
  setTimeout(() => item.remove(), 4200);
}

export function setupScreen() {
  return `<main class="auth-shell">
    ${logo()}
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
        <div class="avatar-marker avatar-marker--one">A</div>
        <div class="avatar-marker avatar-marker--two">K</div>
        <div class="avatar-marker avatar-marker--three">M</div>
      </div>
    </section>
    <section class="landing-actions">
      <button class="button button--primary" id="create-adventure"><span class="button-icon">＋</span><span><strong>Create an adventure</strong><small>Start a new team</small></span><b>→</b></button>
      <button class="button button--outline" id="join-adventure"><span class="button-icon">⌗</span><span><strong>Join with invite code</strong><small>Enter a 6-character code</small></span><b>→</b></button>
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
  </main>`;
}

export function dashboardSkeleton(team) {
  return `<main class="dashboard-shell">
    <nav class="dashboard-nav">${logo(true)}<div class="nav-actions"><button class="icon-button" id="alert-history" title="Alerts">!</button><button class="icon-button" id="settings-button" title="Settings">⚙</button></div></nav>
    <header class="adventure-head">
      <div><div class="eyebrow">Live adventure</div><h1>${escapeHtml(team.name)}</h1></div>
      <button class="code-pill" id="copy-code">⌗ ${escapeHtml(team.inviteCode)}</button>
    </header>
    <div id="active-alert"></div>
    <section class="map-card"><div id="map"></div><button class="recenter-button" id="recenter-map" title="Recenter">◎</button></section>
    <section class="dashboard-actions">
      <button class="action-button" id="share-location"><span class="action-icon">◎</span><span><strong>Share location</strong><small id="sharing-status">Start tracking</small></span></button>
      <button class="action-button" id="check-in"><span class="action-icon">✓</span><span><strong>I'm safe</strong><small id="checkin-status">Not checked in</small></span></button>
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
      </form>
    </section>
  </div>`;
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[character]);
}
