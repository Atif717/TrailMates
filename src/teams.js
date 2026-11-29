import { get, onValue, push, ref, remove, set, update } from 'firebase/database';
import { database } from './firebase.js';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

async function firebaseOperation(label, operation) {
  try {
    return await operation();
  } catch (error) {
    const wrapped = new Error(`${label}: ${error.message}`, { cause: error });
    wrapped.code = error.code;
    throw wrapped;
  }
}

export function generateInviteCode(length = 6) {
  const values = new Uint32Array(length);
  crypto.getRandomValues(values);
  return Array.from(values, (value) => alphabet[value % alphabet.length]).join('');
}

export async function createTeam(user, teamName, destination = '') {
  const name = teamName.trim();
  if (!name) throw new Error('Please enter a team name.');

  let code = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = generateInviteCode();
    const codeSnapshot = await firebaseOperation(
      'Checking invitation-code availability failed',
      () => get(ref(database, `inviteCodes/${candidate}`))
    );
    if (!codeSnapshot.exists()) {
      code = candidate;
      break;
    }
  }
  if (!code) throw new Error('Could not generate an available invitation code. Please try again.');

  const teamRef = push(ref(database, 'teams'));
  const teamId = teamRef.key;
  const now = Date.now();
  const displayNameSnapshot = await firebaseOperation(
    'Reading your profile failed',
    () => get(ref(database, `users/${user.uid}/displayName`))
  );
  const displayName = displayNameSnapshot.val() || 'Explorer';
  const team = {
    name,
    destination: destination.trim(),
    inviteCode: code,
    leaderId: user.uid,
    createdAt: now,
    maxMembers: 10,
    memberCount: 1,
    members: {
      [user.uid]: { displayName, role: 'leader', joinedAt: now }
    }
  };

  await firebaseOperation('Saving the adventure failed', () => set(teamRef, team));
  try {
    await firebaseOperation('Saving the invitation code and initial team records failed', () => update(ref(database), {
      [`inviteCodes/${code}`]: teamId,
      [`checkIns/${teamId}/${user.uid}`]: { status: 'not_checked_in', updatedAt: now },
      [`userTeams/${user.uid}/${teamId}`]: true
    }));
  } catch (error) {
    try {
      await remove(teamRef);
    } catch (cleanupError) {
      throw new Error(
        `${error.message}. The incomplete adventure could not be removed: ${cleanupError.message}`,
        { cause: error }
      );
    }
    throw error;
  }

  localStorage.setItem('trailmates-team-id', teamId);
  return { id: teamId, ...team };
}

export async function joinTeam(user, inviteCode) {
  const code = inviteCode.trim().toUpperCase();
  if (!code) throw new Error('Enter an invite code.');

  const codeSnapshot = await firebaseOperation(
    'Looking up the invitation code failed',
    () => get(ref(database, `inviteCodes/${code}`))
  );
  if (!codeSnapshot.exists()) throw new Error('Invalid invitation code.');
  const teamId = codeSnapshot.val();
  const teamRef = ref(database, `teams/${teamId}`);
  const existingMembership = await firebaseOperation(
    'Checking your existing team membership failed',
    () => get(ref(database, `userTeams/${user.uid}/${teamId}`))
  );
  if (existingMembership.exists()) {
    const teamSnapshot = await firebaseOperation('Loading your adventure failed', () => get(teamRef));
    if (!teamSnapshot.exists()) throw new Error('This adventure no longer exists.');
    localStorage.setItem('trailmates-team-id', teamId);
    return { id: teamId, ...teamSnapshot.val() };
  }

  const displayNameSnapshot = await firebaseOperation(
    'Reading your profile failed',
    () => get(ref(database, `users/${user.uid}/displayName`))
  );
  const joinedAt = Date.now();
  const [memberCountSnapshot, maxMembersSnapshot] = await Promise.all([
    firebaseOperation('Reading the adventure member count failed', () => get(ref(database, `teams/${teamId}/memberCount`))),
    firebaseOperation('Reading the adventure capacity failed', () => get(ref(database, `teams/${teamId}/maxMembers`)))
  ]);
  const memberCount = memberCountSnapshot.val();
  const maxMembers = maxMembersSnapshot.val();
  if (!Number.isInteger(memberCount) || !Number.isInteger(maxMembers)) {
    throw new Error('This adventure has invalid membership data. Ask its leader to recreate it.');
  }
  if (memberCount >= maxMembers) throw new Error('This adventure is full.');

  await firebaseOperation('Joining the adventure failed', () => update(ref(database), {
    [`teams/${teamId}/members/${user.uid}`]: {
      displayName: displayNameSnapshot.val() || 'Explorer',
      role: 'member',
      joinedAt,
      inviteCodeUsed: code
    },
    [`teams/${teamId}/memberCount`]: memberCount + 1
  }));

  try {
    await firebaseOperation('Saving your team status failed', () => update(ref(database), {
      [`checkIns/${teamId}/${user.uid}`]: { status: 'not_checked_in', updatedAt: joinedAt },
      [`userTeams/${user.uid}/${teamId}`]: true
    }));
  } catch (error) {
    try {
      await update(ref(database), {
        [`teams/${teamId}/members/${user.uid}`]: null,
        [`teams/${teamId}/memberCount`]: memberCount
      });
    } catch (cleanupError) {
      throw new Error(
        `${error.message}. Your incomplete membership could not be removed: ${cleanupError.message}`,
        { cause: error }
      );
    }
    throw error;
  }

  const teamSnapshot = await firebaseOperation('Loading the joined adventure failed', () => get(teamRef));
  if (!teamSnapshot.exists()) throw new Error('This adventure no longer exists.');

  localStorage.setItem('trailmates-team-id', teamId);
  return { id: teamId, ...teamSnapshot.val() };
}

export function listenToTeam(teamId, callback) {
  return onValue(ref(database, `teams/${teamId}`), (snapshot) => callback(snapshot.exists() ? { id: teamId, ...snapshot.val() } : null));
}

export function listenToLocations(teamId, callback) {
  return onValue(ref(database, `teamLocations/${teamId}`), (snapshot) => callback(snapshot.val() || {}));
}

export function listenToCheckIns(teamId, callback) {
  return onValue(ref(database, `checkIns/${teamId}`), (snapshot) => callback(snapshot.val() || {}));
}

export async function leaveTeam(user, team) {
  const updates = {};
  updates[`teamLocations/${team.id}/${user.uid}`] = null;
  updates[`checkIns/${team.id}/${user.uid}`] = null;
  updates[`userTeams/${user.uid}/${team.id}`] = null;

  const remaining = Object.entries(team.members || {}).filter(([uid]) => uid !== user.uid);
  if (remaining.length === 0) {
    updates[`teams/${team.id}`] = null;
    updates[`inviteCodes/${team.inviteCode}`] = null;
  } else {
    updates[`teams/${team.id}/members/${user.uid}`] = null;
    updates[`teams/${team.id}/memberCount`] = Math.max(0, (team.memberCount || remaining.length + 1) - 1);
    if (team.leaderId === user.uid) {
      updates[`teams/${team.id}/leaderId`] = remaining[0][0];
      updates[`teams/${team.id}/members/${remaining[0][0]}/role`] = 'leader';
    }
  }

  await update(ref(database), updates);
  localStorage.removeItem('trailmates-team-id');
}
