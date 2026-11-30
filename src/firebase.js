import { initializeApp, getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getDatabase } from 'firebase/database';

const env = import.meta.env;
const config = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  databaseURL: env.VITE_FIREBASE_DATABASE_URL,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
  ...(env.VITE_FIREBASE_STORAGE_BUCKET ? { storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET } : {})
};

export const isFirebaseConfigured = [
  config.apiKey,
  config.authDomain,
  config.databaseURL,
  config.projectId,
  config.messagingSenderId,
  config.appId
].every(Boolean);
export const app = isFirebaseConfigured
  ? (getApps()[0] || initializeApp(config))
  : null;
export const auth = app ? getAuth(app) : null;
export const database = app ? getDatabase(app) : null;
