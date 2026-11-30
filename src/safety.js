import { onValue, push, ref, update } from 'firebase/database';
import { database } from './firebase.js';

export async function sendSos(teamId, user, location) {
  const alertRef = push(ref(database, `teamAlerts/${teamId}`));
  await update(ref(database), {
    [`teamAlerts/${teamId}/${alertRef.key}`]: {
      type: 'SOS',
      userId: user.uid,
      displayName: user.displayName,
      latitude: Number.isFinite(location?.latitude) ? location.latitude : null,
      longitude: Number.isFinite(location?.longitude) ? location.longitude : null,
      createdAt: Date.now(),
      status: 'active'
    }
  });
  return alertRef.key;
}

export function listenToAlerts(teamId, callback) {
  return onValue(ref(database, `teamAlerts/${teamId}`), (snapshot) => {
    const alerts = snapshot.val() || {};
    callback(Object.entries(alerts).map(([id, alert]) => ({ id, ...alert })).reverse());
  });
}

export async function acknowledgeAlert(teamId, alertId, userId) {
  await update(ref(database), {
    [`teamAlerts/${teamId}/${alertId}/status`]: 'acknowledged',
    [`teamAlerts/${teamId}/${alertId}/acknowledgedBy`]: userId,
    [`teamAlerts/${teamId}/${alertId}/acknowledgedAt`]: Date.now()
  });
}

export async function setCheckIn(teamId, userId, status) {
  await update(ref(database), {
    [`checkIns/${teamId}/${userId}`]: { status, updatedAt: Date.now() }
  });
}

export async function setMeetingPoint(teamId, point) {
  await update(ref(database), {
    [`teams/${teamId}/meetingPoint`]: { ...point, updatedAt: Date.now() }
  });
}
