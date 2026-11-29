import { ref, set, remove } from 'firebase/database';
import { database } from './firebase.js';

let watchId = null;
let lastWrite = null;

export function haversineDistance(lat1, lon1, lat2, lon2) {
  const toRad = (degrees) => degrees * Math.PI / 180;
  const earthRadius = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatDistance(metres) {
  if (!Number.isFinite(metres)) return 'Unknown';
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;
}

export function startLocationSharing(userId, teamId, onUpdate, onError) {
  if (!navigator.geolocation) {
    onError(new Error('Location services are not supported by this browser.'));
    return null;
  }
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);

  watchId = navigator.geolocation.watchPosition(
    (position) => {
      const location = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: Math.round(position.coords.accuracy),
        updatedAt: position.timestamp || Date.now(),
        sharing: true
      };

      const now = Date.now();
      const movedEnough = !lastWrite || haversineDistance(
        lastWrite.latitude, lastWrite.longitude, location.latitude, location.longitude
      ) >= 12;
      if (!lastWrite || now - lastWrite.writtenAt >= 15000) {
        if (movedEnough || now - lastWrite?.writtenAt >= 30000) {
          set(ref(database, `teamLocations/${teamId}/${userId}`), location).catch(onError);
          lastWrite = { ...location, writtenAt: now };
        }
      }
      onUpdate(location);
    },
    (error) => onError(error),
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
  );
  return watchId;
}

export function stopLocationSharing(userId, teamId) {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  lastWrite = null;
  return remove(ref(database, `teamLocations/${teamId}/${userId}`));
}

export function getLocationFreshness(updatedAt) {
  if (!updatedAt) return { label: 'Not sharing', className: 'offline' };
  const age = Date.now() - updatedAt;
  if (age <= 30000) return { label: 'Live', className: 'live' };
  if (age <= 120000) return { label: 'Delayed', className: 'delayed' };
  return { label: 'Stale', className: 'stale' };
}
