# TrailMates User Guide

TrailMates helps a group coordinate an outdoor adventure. Create a crew, share live locations when you choose, check in, send quick updates, share trail photos, and optionally play GPS Manhunt.

## What TrailMates includes

- Private adventure crews with invite codes.
- An interactive map with shared crew locations and location freshness.
- Optional location sharing, safety check-ins, SOS alerts, and crew notifications.
- Quick pings, comments, a shared photo album, and a daily cooperative Photo Quest.
- Map checkpoints, claims, XP, and badges.
- Optional GPS Manhunt in Classic Tag or Rescue mode.

## 1. Get started

1. Open TrailMates in a modern browser over HTTPS.
2. Choose a display name so teammates can recognize you.
3. Create an adventure by entering a team name and, optionally, a destination. Or choose **Join with invite code** and enter the six-character code from your team leader.
4. In the lobby, check that your teammates have joined, then choose **Start adventure**.

TrailMates uses an anonymous guest account; there is no password-based sign-in. Your guest identity belongs to this browser/device. Signing out and continuing as a new guest creates a different identity: the old guest account cannot be recovered, and its team membership does not transfer.

## 2. Use the adventure dashboard

### Map and location sharing

- The map displays teammates who are sharing their location. Tap **Recenter** to return the map to your location.
- Tap **Share location** to start or stop sharing. Sharing is opt-in and continues only while TrailMates and the browser are running in the foreground.
- The crew list shows who is online and whether their location is fresh or delayed. Tap a crew member to focus the map on them.
- Location requires browser permission and a usable GPS signal. You can change site location permission in your browser settings.

### Check in and get help

- Tap **I'm safe** to record a safety check-in for your crew. This is a manual check-in, not automatic incident detection.
- Tap **SOS** if you need help. Confirm the prompt to alert your adventure crew. Teammates can see and acknowledge the alert.
- SOS is not a replacement for local emergency services. Call the appropriate emergency number if there is immediate danger.

### Quick pings and comments

Use the **Quick pings** buttons to send a short crew update:

- **Water** — you need water or found a water stop.
- **Photo op** — point out a photo opportunity.
- **Wait up** — ask the crew to pause.
- **Wildlife** — report a wildlife sighting.
- **Comment to crew** — write a short message for the live crew feed.

Pings and comments are visible to your adventure crew. Keep comments useful and avoid sharing sensitive personal information.

## 3. Photos and Photo Quest

### Share and download trail photos

1. In **Trail photos**, choose **Share photo**.
2. Allow camera access if prompted, or select an image if the camera is unavailable.
3. The app compresses the image before sharing it with the crew.
4. Use **Download photo** beneath an album image to save it to your device.

The app keeps up to three recent photos per teammate and displays the twelve most recent photos in the album. Photos are stored in the team's Realtime Database, so storage limits and data usage apply.

### Complete the daily crew Photo Quest

1. Open **Today's crew photo quest** to see the shared prompt and crew progress.
2. Choose **Take today's quest photo** and capture a suitable trail detail.
3. Each teammate can contribute once for that UTC day. The crew goal is up to three different contributors, depending on crew size.

Choose safe, permitted subjects. Do not photograph people without permission, private property, or enter unsafe areas to get a photo. If the photo appears in the album but progress is denied, ask the app administrator to deploy the current database rules. The quest card can retry progress for the already-shared photo.

## 4. Checkpoints and progress

- The adventure leader can choose **Drop one**, then tap the map to place a checkpoint. Add a name and optional clue; the leader can hide its marker.
- Crew members can claim a checkpoint when their device reports being within 20 metres. The distance is GPS-based and may be inaccurate.
- Claims contribute to your XP and badges in **Your trail progress**.
- A hidden checkpoint hides its marker in the interface; it does not hide its coordinates from authenticated members of the team.

## 5. Optional GPS Manhunt

Manhunt is a friendly, optional Hide & Seek game. Open **GPS Manhunt** with your crew and follow the lobby checklist.

### Set up a match

The leader should:

1. Choose **Classic Tag** or **Rescue** and select a match preset, or customize the duration, head start, and radar interval.
2. Set the circular play-area center and radius on the map.
3. Set the Seeker base center. Its radius is fixed at 15 metres and the whole base must fit inside the play area.
4. Assign at least one Seeker and one Hider. **Auto-assign** chooses roughly one Seeker per five players; **Change role** cycles a player's role.
5. Start only when all assigned players are online and have GPS accuracy of 75 metres or better.

### Classic Tag rules

- During the head start, Hiders move away while Seekers remain at the base. Leaving the base triggers an alert.
- Seekers receive approximate radar snapshots, not continuous Hider locations. A snapshot lasts ten seconds; radar becomes more frequent in the final three minutes.
- Hiders are generally hidden from Seekers except during radar snapshots or while exposed. Staying outside the play area for 15 seconds exposes a Hider.
- After the head start, a Seeker enters a Hider's four-digit catch code and taps **Tag**. The host checks both recent GPS positions and accepts the tag only within 15 metres plus a limited GPS-accuracy tolerance. A Hider can also tap **I'm caught**.
- A tagged Hider has a 15-second cooldown, then becomes a Seeker. Seekers win when all Hiders are caught; Hiders win if time expires while Hiders remain active.

### Rescue rules

- A caught Hider becomes **trapped** instead of converting to a Seeker.
- A Hider teammate can request a rescue while within 15 metres of a trapped player. The host verifies both fresh GPS positions and applies a limited accuracy tolerance.
- A rescued player returns to the Hider team. Seekers win if every Hider is trapped; Hiders win if time expires while Hiders remain active.

The host can end a match early. Do not physically tag, chase, block, or startle anyone. Manhunt is coordinated by participants' devices and is not tamper-proof; GPS can drift, and it must not be used for prizes, safety-critical decisions, or precise location secrecy.

## 6. Notifications and installation

- Tap the bell button and grant browser notification permission to enable crew notifications.
- Notifications depend on TrailMates being open or running in a connected background tab. Notifications while the app is fully closed are not currently supported.
- If your browser offers **Install app**, you can add TrailMates to your home screen. Installation does not change location or notification permissions.

## Troubleshooting

- **I can't see a teammate:** Ask them to turn on **Share location**, check their browser's location permission, and keep the app open.
- **My location is missing or delayed:** Move to a place with a clearer GPS signal, check device location settings, and wait for an update.
- **Manhunt won't start:** Confirm the play area and base are set, there is at least one Seeker and one Hider, and every assigned player is online with GPS ready.
- **Photo Quest progress is denied:** The photo may still be in the crew album. Ask the administrator to deploy the current Realtime Database rules, then use **Retry quest progress** if shown.
- **Notifications don't appear:** Check browser notification permission and keep TrailMates open and connected.
- **I signed out and can't see my old crew:** Signing out starts a new anonymous guest identity; the previous guest account cannot be restored.

For administrator setup and Firebase deployment instructions, see [README.md](./README.md).
