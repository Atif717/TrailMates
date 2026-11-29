# TrailMates

Real-time group location tracking and adventure safety PWA built with Vite, vanilla JavaScript, Firebase, and Leaflet.

## Setup

1. Create a Firebase project.
2. Enable **Authentication > Sign-in method > Anonymous**.
3. Create a Realtime Database.
4. Copy `.env.example` to `.env` and add the web app configuration.
5. Deploy `database.rules.json` in the Firebase Console or with the Firebase CLI.
6. Install dependencies and start the app:

```powershell
npm install
npm run dev
```

## Firebase CLI

From the project directory:

```powershell
npx firebase-tools login
npx firebase-tools use --add
npx firebase-tools deploy --only database
```

The `use --add` prompt asks you to select the Firebase project and choose an alias. For a non-interactive project selection, use:

```powershell
npx firebase-tools use <FIREBASE_PROJECT_ID>
npx firebase-tools deploy --only database
```

## Vercel

Set the `VITE_FIREBASE_*` variables in Vercel Project Settings, then deploy. Add the deployed HTTPS domain to Firebase Authentication's authorised domains.

## GPS requirements

Browser geolocation requires HTTPS (or localhost). Location sharing remains active only while the app is in the foreground and the browser is running.
