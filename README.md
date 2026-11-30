# TrailMates

Real-time group location tracking and adventure safety PWA built with Vite, vanilla JavaScript, Firebase, and Leaflet.

For a step-by-step guide to using the app, see [USER_GUIDE.md](./USER_GUIDE.md).

## Current features

- Anonymous Firebase Authentication and display-name profiles.
- Sign out and continue as a new anonymous guest; anonymous guest identities cannot be recovered or transferred to another guest.
- Adventure creation, invite codes, invite joining, member lobby, and leaving a team.
- Opt-in foreground GPS sharing, live team markers, member distances, and location freshness.
- Team check-ins and in-app SOS alerts.
- One-tap crew pings shown in the feed and briefly above sharing teammates on the map.
- Crew comments shared in the live quick-pings feed.
- A live, timestamped team photo album; captured photos are compressed and stored in Realtime Database, with up to 3 recent photos per teammate and a download action for each image.
- A daily cooperative Photo Quest: every crew gets the same rotating prompt, teammates submit one compressed photo each, and shared progress is tracked without saving photo data twice.
- Opt-in browser notifications for new teammate pings, photos, and SOS alerts while the app is open or backgrounded and connected.
- Leader-created visible/hidden-from-map checkpoints; members can claim one when their device reports they are within 20 metres.
- XP and badges derived from each member's saved checkpoint claims.
- Optional GPS Hide & Seek with Classic Tag and Rescue modes, leader-configured circular arena/base zones, Quick/Balanced/Expedition presets, head start, server-offset match clocks, temporary radar snapshots, GPS-checked tags/rescues, and post-game results.
- PWA manifest, app icons, and same-origin application-shell caching.

Hidden checkpoints conceal their marker in the interface, not their coordinates from authenticated team members. Proximity is checked on the client and is suitable for friendly game mechanics, not anti-cheat or security-sensitive rewards. Trusted geofence verification would require server-side logic.

Manhunt is also a friendly-play client-coordinated mode, not a tamper-proof game. Its new `/manhunt/{teamId}` rules restrict reads of live Manhunt locations by role, but the existing `/teamLocations/{teamId}` rules remain unchanged and continue to allow team members to read normal shared locations. Pause normal sharing before play and have every participant use the Manhunt-enabled app. The elected host client coordinates tags, timers, radar, and state transitions; a modified client or an online host can cheat. Do not use this mode where precise location secrecy or authoritative results are required. That requires trusted server code and corresponding rules changes.

Team photo records and image data are readable only by signed-in members of that team. Photos are compressed to at most 240 KB each and stored directly in Realtime Database; the gallery displays the 12 most recent photos. Database free-tier quotas and bandwidth still apply, so this avoids Firebase Storage but does not mean unlimited free storage.

Photo Quest rotates a shared crew prompt by UTC day. Each player’s progress record stores only the photo ID and prompt metadata; the compressed image is stored once in the existing team album and remains subject to its retention limit. If progress is denied after upload, the photo remains in the album and the quest card offers a retry after the current database rules are deployed. Prompts are designed for safe trail details—do not photograph people, private property, or enter unsafe areas.

Browser notifications require permission via the bell button in the dashboard. They are triggered by the app's live Realtime Database listeners and therefore require the app to remain open/connected (including in a running background tab). Notifications while the app is fully closed require a trusted push sender such as Firebase Cloud Messaging with backend code; this project does not currently include that infrastructure.

## Testing Manhunt

1. Deploy the updated Realtime Database rules before opening the feature:

   ```powershell
   npx firebase-tools deploy --only database --project trailmates-app
   ```
2. Build and start the PWA locally:

   ```powershell
   npm run build
   npm run dev
   ```
3. Create or join the same adventure in two browser profiles/devices, open **GPS Manhunt** on each, and allow location permission. The device shows its own GPS marker in the lobby locally; lobby coordinates are not sent to Firebase. The leader follows the four-step readiness checklist: set the play area and a base that fits inside it, assign Seeker/Hider roles, and wait for every assigned player to be online with GPS accuracy of 75 m or better. Presence shares only GPS readiness and accuracy—not lobby coordinates.
4. To verify Classic Tag, test head-start/base alerts, wait for a radar ping, then attempt a tag while the two devices are within 15 m and use the hider's catch code. Confirm the converting player keeps sharing location during the 15-second cooldown, then check role conversion, showdown, the final summary, and the host's **Create new Manhunt lobby** action. Try each match preset and the host's early-stop action.
5. To verify Rescue, select it in the lobby, start a match, and tag a Hider with two devices within the GPS tolerance. Confirm that Hider becomes trapped, remains visible to the Hider team, and can be rescued by a Hider teammate within 15 m. Check that the rescued player returns to the Hider role and that trapping every Hider ends the match for Seekers.
6. In the dashboard photo panel, open **Today's crew photo quest**, capture the prompt with two different team members, and confirm the progress count, quest label, and photo download in both profiles.

Use a safe, permitted outdoor area and do not physically tag or chase anyone. GPS accuracy and browser background execution vary by device; stop play and use the existing SOS feature if anyone needs help.

## Manhunt rules

- The team leader opens the lobby, sets the circular play-area center and radius, sets the 15 m seeker base, and assigns at least one Seeker and one Hider. **Auto-assign** chooses about one Seeker per five players; **Change role** cycles a player between Seeker, Hider, and Spectator.
- The configured match duration starts after the head start. During the head start, Hiders can move away while Seekers must stay at the base. Leaving the base triggers an alert. Hiders stay hidden from Seekers except for radar snapshots or while exposed.
- Once the hunt begins, Seekers receive approximate Hider positions at each radar interval. A radar snapshot is shown for 10 seconds; in the final three minutes, the interval changes to 20 seconds. The proximity indicator uses the latest radar snapshot, so it is approximate rather than live.
- Hiders see other Hiders and receive an alert when a Seeker is within about 40 m. Leaving the play area starts a 15-second warning; remaining outside exposes the Hider until they return. GPS readings allow a small drift tolerance.
- To tag, a Seeker enters the Hider's four-digit code and taps **Tag** after the head start. The host checks both recent GPS positions and accepts the tag only within 15 m plus a capped accuracy tolerance. Alternatively, a Hider can tap **I'm caught**. A caught Hider has a 15-second conversion cooldown, then becomes a Seeker.
- Seekers win when all Hiders have been caught and converted. If time expires while any Hiders remain uncaught, Hiders win; the remaining uncaught Hider is the last survivor. The top hunter is the Seeker with the most verified tags.
- In Rescue mode, a caught Hider becomes trapped instead of converting. Trapped players keep sharing location with their Hider teammates and the host, but not with Seekers. A Hider can request a rescue when within 15 m of a trapped teammate; the host checks both fresh GPS positions and applies a capped accuracy tolerance. Rescued players rejoin as Hiders. Seekers win if every Hider is trapped; if time expires while Hiders remain active, Hiders win.
- The host can end a match early for safety or other reasons. Early-stopped games are recorded without a winner.
- After the result, the current coordinator can create a fresh lobby. The host's app reopens setup automatically, and other open Manhunt screens detect the new lobby and rejoin it. Players who closed the app can open **GPS Manhunt** again to join.

Manhunt uses client-side coordination and GPS checks for friendly play only. They are not tamper-proof and should not be used for safety-critical or prize-based results.

## Setup

1. Create a Firebase project.
2. Enable **Authentication > Sign-in method > Anonymous**.
3. Create a Realtime Database. Firebase Storage is not required for team photos.
4. Copy `.env.example` to `.env` and add the web app configuration. `VITE_FIREBASE_STORAGE_BUCKET` is optional because the app does not require Firebase Storage.
5. Deploy `database.rules.json` with the Firebase CLI:

   ```powershell
   npx firebase-tools deploy --only database --project <FIREBASE_PROJECT_ID>
   ```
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
