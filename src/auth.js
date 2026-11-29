import { signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import { get, ref, set } from 'firebase/database';
import { auth, database } from './firebase.js';

export async function ensureAnonymousUser() {
  return new Promise((resolve, reject) => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      unsubscribe();
      try {
        if (user) {
          resolve(user);
          return;
        }
        const result = await signInAnonymously(auth);
        resolve(result.user);
      } catch (error) {
        reject(error);
      }
    });
  });
}

export async function getOrCreateProfile(user) {
  const profileRef = ref(database, `users/${user.uid}`);
  const snapshot = await get(profileRef);
  const existing = snapshot.val();
  if (existing) return { uid: user.uid, ...existing };

  const profile = {
    displayName: localStorage.getItem('trailmates-display-name') || '',
    createdAt: Date.now()
  };
  await set(profileRef, profile);
  return { uid: user.uid, ...profile };
}

export async function saveDisplayName(user, displayName) {
  const name = displayName.trim();
  if (!name) throw new Error('Please enter a display name.');
  await set(ref(database, `users/${user.uid}/displayName`), name);
  localStorage.setItem('trailmates-display-name', name);
  return name;
}
