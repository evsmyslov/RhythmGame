# Pulsewake

This branch tracks the 2.0 reengineering effort. The baseline is commit `a412743` (Android 1.4.3), with `v1.4.2` as the published APK reference. See the [roadmap and session handoff](docs/ROADMAP.md), [architecture decision](docs/adr/0001-runtime.md) and [verification commands](docs/TESTING.md).

A four-lane rhythm game for Android and the web with an [iPhone development target](ios/README.md). The five built-in maps range from Glass Ferry at 76 BPM to Ion Storm at 196 BPM. Audio files and downloadable media use onset analysis. Tracks start after four visible beats. Resuming uses two beats. Android requests a display mode near 120 Hz and notes render on each display callback. YouTube notes follow the embedded player clock. If the video position stops advancing while the iframe still reports playback, judgement waits for the player. Short stalls recover automatically. After three seconds of waiting, choose **Resume** to return to the same attempt with a two-beat count-in. The frame report separates frozen video time from explicit buffering. The game looks up the video ID in its bundled timing index, then checks for a linked recording with matching duration and beat data. Players can enter or tap a tempo for other clips. Timing data provenance is listed in `dist/assets/video-timing-source.txt`. During play, its video stays visible behind the field. Touch devices in Auto mode use a static tint and draw lighting only for hits and combo feedback. Full effects retain the animated lights and blur. SoundCloud can import full recordings published in a creator’s feed. Spotify and Apple Music can offer previews, identified before play or MP3 export. Internet Archive recordings, direct media links and local files also support analysis and export when the audio is readable.

On the Glass Ferry ready screen, choose **Practice gestures** for a 17-second lesson with taps, a hold, a slide and a two-lane chord. Pause to turn **Gesture hints** off or back on. The game remembers the choice and shows which gestures you completed on the results screen. You can replay the lesson, return to the full track, or choose **Calibrate audio timing**. Saving the output profile opens the original track ready to play. Closing calibration takes you back to the lesson result. Practice runs work offline and leave personal bests and the library untouched.

Hold the start of a slide and follow the coloured ribbon as it bends across lanes.

Pause to resume, restart or change settings. Leaving an unfinished track asks for confirmation. Choose **Stay**, then **Resume** to play from the saved position after two beats. Back during play opens the pause screen. Track, menu and hit volume, effects quality, calibration, vibration and language are saved on the device. The game includes English and Russian. Built-in maps work offline in the APK. The Records tab shows a public leaderboard for each built-in map. Players can submit their local best under a nickname.

The title screen can replay the last played track at its saved difficulty. With multiple entries, the library combines text search with a source filter for built-in tracks, files and links. The player library lives on the device. Played files and readable audio links are stored for offline replay. Streaming links retain their tempo, beat offset and difficulty. The library also includes played built-in maps and the demo. Removing an entry leaves personal scores intact.

Runs start with 100 health. During playable passages health drains by 0.6 to 1.4 points per second depending on difficulty. The meter eases toward its current value. Pauses, buffering, count-ins and long rests suspend drain. After the first empty press, each extra press within half a second of the previous empty press costs 6 HP during active play. Practice is exempt. This does not change note judgements, combos or score calculations. A missed note or broken slide costs 12.5, a good hit restores 3 and a perfect hit restores 5. At zero health the music stops and the dimmed field offers retry, difficulty selection and return to the main menu. Only completed runs can set a record. The library lets players select a difficulty on every replay. Alternate difficulties of built-in tracks use generated charts and separate local scores. The published map leaderboard uses the authored difficulty.

## Web

Serve `dist/` with a static HTTP server. GitHub Pages serves the contents on `gh-pages`.

On iPhone, open the [public beta](https://evsmyslov.github.io/RhythmGame/) in Safari and choose **Share → Add to Home Screen**. The public site still served v22 when this branch reached v48. The development [iPhone app](ios/README.md) requires signing.

After playing a local song, choose **Choose a track → Change track**. Cancelling the picker keeps the previous selection. The launcher artwork comes from the title screen SVG. Run `node scripts/build-icons.mjs` with Playwright Chromium to regenerate the icons.

## Android

The current development build, 2.0.0-slice.28, uses versionCode 49 and package `app.pulsewake.mobile`. An in-place update from a compatible beta requires the matching signing identity. CI signs both test APKs with a new temporary key per run. For testing alongside an installed beta, choose **Pulsewake-QA-2.0.0-slice.28.apk**. It uses `app.pulsewake.mobile.qa` and separate local data. Use the standard CI APK only on a clean device. Keep your existing game and library installed. See [Android testing](docs/TESTING.md#slice28).

Add `--qa` before any other build flags to select the separate test package. Verify it with `python3 scripts/verify-apk.py path.apk --qa --aapt "$ANDROID_HOME/build-tools/36.0.0/aapt"`. Requires Android 10 or later. To build, install a JDK, Android SDK Platform 36 and Build Tools 36.0.0. Set `ANDROID_HOME`, `PULSEWAKE_KEYSTORE` (keystore containing the alias `pulsewake`) and `PULSEWAKE_STORE_PASS`, then run:

```sh
bash android/build.sh Pulsewake-2.0.0-slice.28.apk
```

Slice.1 shows the completed track, difficulty, personal best and replay together. Built-in tracks use their album art. The results show how many accepted notes were early, late, or displayed as 0 ms. A completed slide counts once, using its start. Players can open Diagnostics for the optional input log and frame timings.

On the built-in track selection screen, tap Preview 12s to hear the first playable phrase. The sample uses the track volume, works offline and stops when you select a different track or start playing.

Since Core.4 the game reuses the analysis of the current recording when retrying at another difficulty. It keeps one idle analysis worker for up to 90 seconds while the page is visible.

Choose General, Speaker, Wired headphones or Bluetooth in Settings → Calibration and save the offset for that output. The General profile inherits the existing offset.

Enable “Measure frame and input timing” in Settings. Open **Frame intervals** on pause or under **Diagnostics** in the results to copy a report for each played third of the track. It shows the sample count, mean, P95, P99, longest interval and percentages over 12.5 and 33 ms between animation callbacks. The Input timing log on pause and results exposes up to 64 recent presses as local CSV, including DOM delivery times and the accepted chart position. For a physical Android run, follow the [device scenarios and CSV export instructions](docs/TESTING.md#pw-010-тест-core1-на-физическом-android).

For signing on another machine, use `bash android/build.sh --unsigned Pulsewake-2.0.0-slice.28-unsigned.apk` and sign the aligned output with the release key.

## Scores

`leaderboard/worker/index.js` serves the public ranking. Its D1 schema is in `leaderboard/drizzle/`. Only a player’s nickname and best score appear in the top 20. The game keeps the player credential on the device. The server stores its hash.

Revised maps have separate ranking IDs. The public music metadata endpoint is implemented in `leaderboard/worker/media.js`. MP3 export uses the bundled lamejs encoder in a Web Worker and the Android document picker.
