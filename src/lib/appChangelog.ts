// The app's own release notes, bundled.
//
// Why bundled rather than fetched: the firmware's notes come free from the
// GitHub release body, but there is no equivalent for the app. iOS exposes the
// store's notes through the iTunes lookup API (see fetchLatestApp), Android
// exposes nothing — Play's "What's new" is not in the page HTML, so it can't be
// scraped alongside the version. Bundling is the only source that works on both
// platforms, and it works offline (the phone is often on a table-only Wi-Fi).
//
// MAINTENANCE: add an entry here whenever app.json's `version` is bumped, with
// the same copy that goes into fastlane/metadata/en-CA/release_notes.txt (and a
// ≤500-char cut in fastlane/metadata/android/en-CA/changelogs/<versionCode>.txt
// — Play rejects longer ones). Newest first. Notes are shown verbatim, so write
// them for owners, not developers.

export interface AppReleaseNote {
  /** Bare version, matching app.json's `version` (no "v" prefix). */
  version: string
  notes: string
}

export const APP_CHANGELOG: AppReleaseNote[] = [
  {
    version: '1.4.7',
    notes: [
      '• Easier on the table: sending a pattern no longer reads and rewrites the table’s whole pattern list (firmware v0.2.3 and later), and neither does deleting one (firmware v0.2.10)',
      '• Copying a playlist to a table that’s drawing now tells you to stop it first, instead of failing partway',
      '• A table on older firmware no longer has its log collected while it draws; the app waits until it’s idle',
      '• A rectangular table that can’t be reached no longer keeps the whole app on its G-code patterns: the round library shows until it answers',
    ].join('\n'),
  },
  {
    version: '1.4.6',
    notes: [
      '• Fixed the player’s times when you open the app during a pattern: it shows how long the pattern has really been running, and the time left counts down instead of up',
    ].join('\n'),
  },
  {
    version: '1.4.5',
    notes: [
      '• Fixed the sand preview on some phones, where it showed flat sand with only the ball moving. Sand thumbnails of imported patterns made there are drawn again',
    ].join('\n'),
  },
  {
    version: '1.4.4',
    notes: [
      '• Settings › LED strip takes up to 400 LEDs (needs firmware v0.2.5 or newer)',
      '• On strips longer than 255 LEDs, Twinkle, Juggle, Lightning, Fireworks and the other sparkle effects now cover the whole ring in the app’s previews. Firmware v0.2.6 fixes the same on the table',
    ].join('\n'),
  },
  {
    version: '1.4.3',
    notes: [
      '• Fields near the bottom of a page or sheet stay above the keyboard',
      '• Messages shown while a sheet is open now appear on top of it',
      '• A playlist’s Play button no longer hides behind the phone’s navigation buttons',
    ].join('\n'),
  },
  {
    version: '1.4.2',
    notes: [
      '• Sand thumbnails and the sand preview player have more contrast, so a pattern’s grooves and ridges stand out',
    ].join('\n'),
  },
  {
    version: '1.4.1',
    notes: [
      '• Sync to table keeps going in the background on firmware v0.2.3 or newer: switch apps or lock your phone and it carries on',
      '• While a sync sends, the app shows the table is receiving patterns, with progress and time left, and holds back what the table can’t do meanwhile',
      '• Vote on Pattern Hub patterns, in the Pattern Hub and in Browse',
      '• One Sync to table button in Pattern Hub',
      '• Delete account now sits apart, behind a confirm',
    ].join('\n'),
  },
  {
    version: '1.4.0',
    notes: [
      '• Pattern Hub: browse the duneweaver.com pattern library in Browse. Dune Weaver plan owners sign in with their duneweaver.com account to sync patterns to the phone and the table, and new patterns get a red badge',
      '• Thumbnails and the preview player show patterns in sand, with the ball, the way your table draws them',
      '• Rectangular tables play G-code patterns, such as Sandify’s, with a starter set built in',
      '• Tap a pattern in Browse to watch it draw before you send it',
      '• 114 more LED effects and 68 palettes, ported from WLED, on firmware that has them',
      '• Settings › Table size sets a round table’s size, so sand previews and Pattern Hub versions fit it',
      '• Made for iPhone Duo: unfolded, your table and what’s playing sit beside the app',
    ].join('\n'),
  },
  {
    version: '1.3.1',
    notes: 'Fixes a crash on Android when opening a pattern in Browse.',
  },
  {
    version: '1.3.0',
    notes: [
      'A redesign of the whole app:',
      '',
      '• Control shows your table from above, with the ball where it really is and plain words for what the table is doing',
      '• The LEDs screen previews your ring live, and a gallery shows every effect in your own colours. Tap one to play it',
      '• Settings is reorganized into simple groups, and each row shows its current value',
      '• Playlists show their first patterns as a cover, and the one playing is marked',
      '• In Browse, Play sends a pattern to the table and draws it in one tap. Sorting moved into the Show menu',
      '• Read each firmware version’s release notes before you install it',
      '• On iOS 26, the tab bar and the now-playing bar use the new system look',
      '• Light and dark now follow your phone’s appearance setting',
    ].join('\n'),
  },
  {
    version: '1.2.0',
    notes: [
      '• Fixed: with more than one table, the brightness, LED speed and table speed sliders could change the first table you opened instead of the one you’re controlling. Sliders now always act on the selected table',
    ].join('\n'),
  },
  {
    version: '1.1.2',
    notes: [
      '• Support for tables with the new ESP32-S3 board — firmware updates pick the right update file for your board automatically, and the app asks which board you have when the table can’t say',
      '• Beta firmware is now hidden from the version picker unless you turn on “Show beta versions” — the build on your table is always listed either way',
      '• The version picker now badges the installed build correctly, so a table on a beta build can install its final release',
      '• The LED screen shows what your lights are really doing — when quiet hours or a saved “while playing / while idle” effect is overriding your choice, it says so and explains how to get control back',
      '• Saving “Off” as a playing or idle effect is now clearly called out, so LEDs that stay dark are no longer a mystery',
    ].join('\n'),
  },
  {
    version: '1.1.1',
    notes: [
      '• Pause the table to change its settings — no more waiting out a whole playlist (needs Dune Weaver Firmware v0.1.18 or newer)',
      '• Renaming a table in the app now renames it on your network too, so it shows up under the name you picked (needs Dune Weaver Firmware v0.1.18 or newer)',
      '• Read what changed — release notes for both the app and your table’s firmware, right in Settings',
      '• Patterns with no thumbnail are now flagged in Browse, with a tap through to sync previews from your table',
      '• Load a table’s pattern list from a file when Wi-Fi is weak, instead of waiting on the table',
      '• Tap the speed to type an exact value',
      '• A long list of pattern folders now scrolls inside the filter sheet',
    ].join('\n'),
  },
  {
    version: '1.1.0',
    notes: [
      'A big update with lots of polish:',
      '',
      '• Between patterns, the app clearly shows the table is waiting — with the pattern that’s on the sand and a live countdown to the next one',
      '• Install any firmware version right from the app, not just the latest',
      '• Motion-reactive LEDs: set the look you want, then “Save current” for playing or idle; brightness now shows as a percentage',
      '• Playlist options — shuffle, repeat, and time between patterns — are remembered per table',
      '• Table settings lock while a pattern is running, so changes don’t fail silently',
      '• More reliable connection to busy tables, timestamped table logs, and a smoother “copy playlist to another table”',
      '• Sliders no longer scroll the page while you adjust them, and long times now show hours',
    ].join('\n'),
  },
  {
    version: '1.0.11',
    notes: [
      '• The between-patterns wait is now clearly labelled, showing the pattern that’s on the table and a smooth countdown',
      '• Install any firmware version, not just the latest — handy for rolling back',
      '• Motion-reactive LEDs: set the look you want, then “Save current” for playing or idle; brightness now shows as a %',
      '• Playlist options (shuffle, repeat, time between patterns) are remembered per table',
      '• Sliders no longer scroll the page while you adjust them, and long times now show hours',
    ].join('\n'),
  },
  {
    version: '1.0.8',
    notes: [
      '• A whole new look — a warm, sand-and-basalt design inspired by the table itself, in both dark and light modes',
      '• Favorites — tap the heart on any pattern, then filter to your favorites from the new dropdown next to search',
      '• New expanded player — watch progress sweep around your pattern on a glowing disc',
      '• New display and telemetry typefaces throughout',
    ].join('\n'),
  },
  {
    version: '1.0.7',
    notes: [
      '• Fixed: pausing a pattern now lets you resume it — the play button reliably picks the pattern back up',
      '• Switching between tables is snappier — a table that’s slow to respond no longer holds up the one you switched to',
      '• Bigger, easier-to-tap controls for playlist settings, LED colors, and pattern filters',
      '• Faster startup — your table’s patterns and playlists appear instantly from a saved copy, then refresh with a pull-down',
      '• More reliable connection to your table, especially right after you open the app or when it’s busy with a pattern',
    ].join('\n'),
  },
  {
    version: '1.0.5',
    notes: [
      '• Protect your table with a password — set, change, or remove it in Settings, and the app remembers it on this phone (needs Dune Weaver Firmware v0.1.11 or newer)',
      '• Choose your own clear patterns for the “from center” and “from edge” sweeps, with an optional dedicated clear speed',
      '• New Diagnostics view collects your table’s logs so you can view and share them if something goes wrong',
      '• Clearer error messages that tell you what to try next — a missing SD card, a busy table, or a full card now read plainly',
      '• “Up next” now follows the real shuffle order, and editing a playlist asks before saving or discarding your changes',
      '• A “Check for updates” button, smoother Wi-Fi password entry, and more reliable preview syncing from the table',
    ].join('\n'),
  },
  {
    version: '1.0.4',
    notes: [
      '• Wi-Fi controls in Settings — see how your table is connected, move it to a different Wi-Fi network right from the app, or switch it to standalone hotspot mode for router-free setups (needs Dune Weaver Firmware v0.1.8 or newer)',
      '• Tables are now recognized by their hardware identity, so they’re found again automatically after your router hands out a new address — even tables added by IP',
      '• Firmware updates show a full-screen progress view with a restart countdown',
      '• More reliable update checks and small fixes',
    ].join('\n'),
  },
  {
    version: '1.0.3',
    notes: [
      '• Pattern previews now sync from your table — patterns bulk-loaded onto the SD card with the Pattern Manager get their thumbnails automatically, or on demand with “Sync previews from table” in Settings',
      '• Sending or deleting patterns now keeps the table’s on-card catalog in step, so pushed patterns no longer disappear after the table restarts',
      '• Small fixes and polish',
    ].join('\n'),
  },
  {
    version: '1.0.0',
    notes: 'Initial release.',
  },
]

/** Bundled notes for an exact version ("1.1.0" or "v1.1.0"), or null. */
export function appNotesFor(version: string | null | undefined): string | null {
  if (!version) return null
  const want = version.replace(/^v/, '')
  return APP_CHANGELOG.find((e) => e.version === want)?.notes ?? null
}
