# AniTime for jinsb (iOS 27.0 – 27.2.x)

The animated anime-girl clock of **AniTime 1.0.3** (Havoc, `xyz.cypwn.anitime`) on the lock screen, ported
to [jinsb](https://github.com/34306/jinsb) — the iOS 27 tweak app — as a **script tweak from a source**.

jinsb loads a tweak in two ways: compiled into the app (Theos sources, needs a Mac) or as a script from a
source (`repo.json` or any `.json` file). This repository is the second: `repo.json` **is** the source —
one file, no compilation, no `.deb`. The build publishes it to GitHub Pages under the name
**`stable.json`**, which is the address to add in jinsb.

## Install

1. Install jinsb (iOS 27.0 – 27.2.1, arm64e; not from LiveContainer) and open it.
2. **Sources** tab → `+` → paste the address of the source:

   ```
   https://urzex-cool.github.io/AniTime-Source/stable.json
   ```

   (the workflow publishes it to GitHub Pages; `beta.json` and `repo.json` in the same folder are the same
   source under other names, and any `.json` address works in jinsb — it fetches that file as it is).

   On a repository whose Pages are not turned on, the same file works from the raw address:
   `https://raw.githubusercontent.com/P1XX-Messenger/AniTime-Source/main/repo.json` (once the workflow has written it).
3. Open **AniTime** in that source → **Get** → it appears in **Tweaks** → **From sources**, switched on.
4. Lock the screen. Only the clock: the girls hold the digits of the time, the colon between the pairs; the
   lock screen's own date and time are hidden (`SBFLockScreenDateView`'s subviews and neighbours that hold text —
   `UIImageView`/`Label`/`DateString` — are hidden, not removed).

The address is shown, ready to copy, on the Pages root (`https://urzex-cool.github.io/AniTime-Source/`).

Settings are in the tweak's row in **Tweaks**: animation style, scale, vertical offset, 12/24-hour time.
The tweak's switch turns it off and gives the stock clock back.

## How the port works

A jinsb script runs JavaScript in jinsb's `Script.m` and works on SpringBoard through the bridge: messages
to SpringBoard's objects, method hooks, timers, `views()`. This tweak:

* hooks `SBFLockScreenDateView` (`-layoutSubviews`, `-didMoveToWindow`) and
  `SBFLockScreenDateViewController` (`-viewDidLayoutSubviews`) — the container of the lock screen's stock
  date and time. The hook only queues a step (`after(0, …)`); the work is done there, when SpringBoard is
  done laying out (making the images inside the hook held the main thread long enough for the watchdog);
* hides the stock date and time: every subview of the container, plus the text views a level down
  (`_UILegibilityLabel` of the time) and the text views beside it (the date can sit there) — hidden and
  alpha 0, not removed;
* adds its own `UIView` over it: five `UIImageView`s — four digits and the colon, in AniTime's layout
  (45 × 100 pt per digit at scale 1.0, 18 × 100 for the colon, 3 pt gaps, centred), placed in the
  container's own coordinates (so rotation and other devices need no special case). No date label: only the
  clock.

The sprites are the original GIFs of the AniTime package, as the two public ports of it carry them —
[AniTime6](https://github.com/physmathdev/AniTime6) (`layout/Library/Application Support/AniTime6`) and
[LSClock](https://github.com/hidoxd/free-anitime-ios-18.5) (`Resources`). They travel inside the script as
`data:image/gif;base64,…` URIs and become `UIImage`s inside SpringBoard (`+[UIImage imageWithData:]` — a
JS string crosses the bridge as a UTF-8 string, which is already valid base64 for `NSData`), so each GIF's
frame timing and drawing is UIKit's own. `Static` uses the still first frame of each GIF.

Known limits of the script bridge (jinsb's own documentation): a hook costs about a millisecond and runs on
SpringBoard's main thread — fine on `layoutSubviews` of one view, and the minute timer only rebuilds the
views when the minute changes.

## SnowBoard (the theming engine), ported too

The same source also carries **SnowBoard 2.0.6** (`com.spark.snowboard`, SparkDev) as a script tweak —
`src/snowboard.js` + `src/snowboard.json`. Its themes are folders of images named after what they replace
(`AppIcon@3x.png`, `AppIconMask@3x.png`, `Dock@3x.png`, `Badge@3x.png`, `PageDots@3x.png`, `FolderIcon@3x.png`, ...).

* **Reading a theme.** A jinsb script has the bridge and nothing else: no file system, no pages, no WebView of its
  own. So the theme's address is a folder on the web (GitHub Pages of a theme repository, or any server that shows a
  file listing) and its images are fetched with `NSData`'s `dataWithContentsOfURL:` through the bridge, one by one;
  the bytes go into `+[UIImage imageWithData:]`.
* **Putting it on.** `SBIconView`'s icon image view gets `AppIcon@3x.png` (its `iconImageView`'s image, or the
  `UIImageView` inside it), the mask view gets `AppIconMask@3x.png`, `SBDockView` gets `Dock@3x.png`,
  `SBIconBadgeView` gets `Badge@3x.png`, `SBIconListPageControl` gets `PageDots@3x.png`. The hooks
  (`SBIconView -layoutSubviews`, `-didMoveToWindow`) only queue a step; the images are set there.
* **The sheet.** While the "preview" setting is on, a small sheet shows the theme's images on tiles (a `UIWindow`
  at level 1000, no view controller of its own).
* **The switch.** Off: the images the views had before are put back (`setImage:` with the image kept before).
* **What the port cannot do.** SnowBoard is compiled into every process: an app's own icon, the Settings app, the
  status bar, Control Center, the respring logo, sounds, fonts and widget extensions are out of a script's reach
  (see the top of `src/snowboard.js`).

`src/sb_check.py` is its check (the manifest, `node --check`, and a dry run against stand-ins for the bridge).

## CloseAll (closes every app of the app switcher), ported too

The jailbreak tweak **CloseAll 1.1.6** by ETHN (`com.nahtedetihw.closeall`, iOS 15-16) as a script tweak —
`src/closeall.js` + `src/closeall.json`.

* **The button.** A Close button (55 × 25, 13 pt from the right, 10 pt under the safe area) is put on the window
  the switcher's cards are in (`card.window()`), on a translucent pill. If iOS does not deliver a card event, the
  switcher's own view controller supplies its view and the button is kept visible for that controller's appearance.
  It is not attached to the coordinator's unrelated root view (which can stay on the home screen).
* **When it shows.** Once a second, and after a card appears: a card container must be in a window, its ancestors
  not hidden nor faded, its frame on the display, and what `-hitTest:withEvent:` finds at its middle must be the
  card itself (nothing above it: home screen, an app). A card the system shows as a plain "dehydrated" snapshot
  (an app that sat in the background) is not hit-tested to the card; another card that is a real one decides. The
  touch hook (`-sendEvent:`) is cheap whatever it does — see the hooks below — and a touch on the button's rect
  while the switcher was thought hidden shows the button again ("Close touched where it was thought hidden").
  While the switcher's view controller is presented the button is not hidden by a card check that says "not
  seen": before 1.1.6 the card check could drop the button for a moment and bring it back on the next tick —
  the button appeared and disappeared at random.
* **Close.** A tap is caught two ways: `UIControl -touchesEnded:withEvent:` on the button itself (UIKit sends it
  the touches of the control that was tapped — rare in SpringBoard), and, while a card is on screen, the touch's
  start and end in `-[UIWindow sendEvent:]` being on the button's rectangle or its hit-test. It closes every app of
  the switcher that is not locked and is not the one playing now
  (`-_deleteAppLayoutsMatchingBundleIdentifier:`, or one layout at a time with `-_deleteAppLayout:forReason:`; the
  layouts come from `-recentAppLayouts` or, if that is not there, from the cards the script has seen). A card
  that holds several apps at once (Split View, Slide Over, a group) is closed app by app: every bundle id of its
  layout is closed, not only the first one. When there is nothing to close the button shakes, as the original does.
* **Lock.** Swipe down on an app's card in the switcher to lock or unlock it: the card gets a lock badge (a 35 pt
  circle with `lock.fill` above its top left) and the app is kept by Close. The app playing now
  (`SBMediaController`) is kept too. The locked apps are remembered between resprings in SpringBoard's own user
  defaults (`com.urzex.closeall.locks`); the `resetLocks` setting clears them.
* **Suggestions** (`SBSwitcherAppSuggestionViewController`) are hidden. The switcher's own card size is left alone
  since 1.1.1: `SBAppSwitcherSettings -deckSwitcherPageScale` / `-spacingBetweenLeadingEdgeAndIcon` were the
  original's small cards for its lock badges, but on the newer systems the switcher lays its cards out by hand on
  every frame of the animation, and a changed scale makes that hand layout run the whole time (the `shrinkCards`
  setting stays in the manifest but no longer hooks anything).
* **Cheap hooks — why it lagged.** Each hook call is a fault in SpringBoard's main thread that waits for jinsb to
  answer, and each message through the bridge costs SpringBoard's main thread a turn. So: no `views()` (that walks
  every view of every window through the bridge — seconds, it froze the switcher mid-animation in 1.0.0); a card
  is hooked only for `-didMoveToWindow` (not `-layoutSubviews`, called every frame of the animation, nor its
  reuse methods); the card hook makes no call into SpringBoard at all and only queues a step (0.12 s at most);
  what a class answers (`respondsToSelector:`) is asked once and kept; the app playing now is read once in 3 s; a
  card's badge is touched only when its lock state changes.
* **What a script cannot do.** A block and a C function cannot be given to SpringBoard from a script, so there is
  no target-action for the button and no sound: the badge has no animation.
* **The cards of iOS 27** are `SBFluidSwitcherItemContainer` views (`SBFluidSwitcherItemContainer` with its
  `appLayout`; `SBReusableSnapshotItemContainer` is asked for too). Every hook checks that its class exists first
  and logs what it found, and the start line of the log lists the hooks that went in.
* **With the jinsb app closed.** A tweak of this source has no `"app"` key, so jinsb runs it in SpringBoard, not
  in the app: it goes on working when the jinsb app is closed (as the other tweaks of this source do). Closing and
  reopening jinsb starts a new run on top of the views the old one left in SpringBoard — the button and pill of an
  earlier run are hidden by their tag when this run places its own
  ("CloseAll: hid N view(s) of an earlier run").
* **The log** (jinsb's Log tab) says where a tap stopped: "CloseAll: Close tapped", "closed N app(s), kept K",
  "no app layouts from the switcher". The first time a card is seen it also writes the classes above it
  (`card chain: SBFluidSwitcherItemContainer[...] <- SBFluidSwitcherContentView[...] <- UIWindow[...]`, with each
  view's frame, hidden and alpha) — that is what the switcher's view tree on a device looks like, and what the
  visibility check is tuned against.

Settings: `buttonTitle`, `lockNowPlaying`, `hideSuggestions`, `shrinkCards`, `resetLocks`. `src/ca_check.py` is its
check: the manifest, `node --check`, and a dry run against a stand-in SpringBoard with cards, app layouts, the
touch stream and user defaults — the button's place and title, the badge, the swipe down, Close with the locked
and playing apps, and the tweak's switch off and on.

## SplitScreen Duo (a vertical split of two independent windows)

The same source also carries **SplitScreen Duo** (`com.urzex.splitscreen`) as a script tweak —
`src/splitscreen.js` + `src/splitscreen.json`. It is the jinsb script port of the **JinsbSplitScreen**
package (`JinsbSplitScreen.zip` in this repository, and the `Jinsb Split Screen` project): a vertical
split of two independent panes, each hosting an app by its bundle id, **without MilkyWay**. Switch it on
in **Tweaks**.

* **The panes.** A full-screen `UIWindow` of our own (tagged, so a later run hides the window an earlier
  run left) holds two rounded pane views, the top and the bottom one, and the divider between them. The
  apps are the package's `PrivateSceneBridge` steps, called through the script bridge:
  `SBApplicationController -applicationWithBundleIdentifier:`, the app's `FBScene` from `FBSceneManager`
  (`-sceneWithIdentifier:` or `-scenes`), its `-uiPresentationManager` ->
  `-createPresenterWithIdentifier:` (requester `com.jinsb.splitscreen.host.<slot>.<bundle id>`) ->
  `-activate` -> `-presentationView`; that view is put into the pane and given the pane's frame. An app
  whose scene does not exist yet (never opened) gets a fallback pane with its name and bundle id.
* **What a script cannot do.** Blocks do not cross the bridge, so `-[FBScene updateSettingsWithBlock:]`
  (the package's per-scene resize) is not called: the presentation view is resized, and an app that lays
  itself out by its scene's settings may draw at the old size. The kernel is not changed — the split is a
  window over SpringBoard; the home screen shows under it.
* **The divider.** A dark bar with a grabber in the gap (`divider` setting). Touches are read in
  `-[UIWindow sendEvent:]` (no target-action or gesture recognizer can cross the bridge):
  * drag up/down — resize between 22 % and 78 %, released values snap to 30/50/70;
  * double tap — back to 50/50;
  * hold 0.5 s — the menu: Swap, Replace top, Replace bottom, Reset 50 / 50, Collapse top,
    Collapse bottom.
* **The picker.** Replace opens a list of the installed apps (`LSApplicationWorkspace
  -allInstalledApplications`, sorted by name): a tap picks the app of that slot, a drag scrolls the
  list, a tap outside or on Close closes it.
* **Collapse.** The collapsed window gives the other the whole height; a pill ("Restore second window")
  gives both back on a tap.
* **Session.** The two bundle ids, the ratio and the collapsed window are kept in SpringBoard's user
  defaults (`com.jinsb.splitscreen.session.v1`) and restored when the tweak is switched on again:
  changes from the picker / menu carry over between runs, while the `topApp`, `bottomApp`, `preset` and
  `collapse` settings apply at start and re-apply on change. `resetLayout` (change the text) clears the
  saved session.
* **Not run on a device.** The private selectors are called the way the package calls them, guarded by
  try/catch — a missing class or selector only logs. The log tab (jinsb's log) shows which of
  `FBSceneManager`, `SBApplicationController`, `LSApplicationWorkspace` are present and what each slot
  got: a hosted scene or a fallback.

Settings: `topApp`, `bottomApp` (bundle ids), `preset` (50/50, 30/70, 70/30), `gap`, `topInset`,
`bottomInset`, `collapse`, `swap`, `divider`, `resetLayout`. `src/ss_check.py` is its check: the manifest,
`node --check`, and a dry run against a stand-in for the bridge (private scene bridge, panes, divider
frames, drag, double tap, hold menu, collapse and restore pill, the saved session, a fallback pane, the
switch off and on).

## ClassicCC16 (the iOS 16 look for Control Center)

The native Theos project lives in [`ClassicCC16/`](ClassicCC16) (`Tweak.x`, `Makefile`,
`ClassicCC16.plist`, `control`, `README.md`): a MobileSubstrate tweak for SpringBoard that removes the
Liquid Glass shaders from `CABackdropLayer -setFilters:`, tints the slider glyphs monochrome and rounds
the tiles, buttons and sliders (`cornerCurve = continuous`, 18 pt tiles, 22 pt sliders). Build it with
`make package` in a Theos setup; it is not part of the jinsb source.

The jinsb script version stays in the source as well (`src/ios16cc.js` + `src/ios16cc.json`, package
`com.urzex.classiccc16` in `repo.json` / `stable.json`); it is kept so the source still carries the
tweak as a script, and its checks (`src/cc16_check.py`) are unchanged.

**ClassicCC16** (`com.urzex.classiccc16`) restyles the stock Control Center towards iOS 16 —
`src/ios16cc.js` + `src/ios16cc.json`.

* **What changes.** The module views get rounded-square corners with the `continuous` curve instead of
  the circular Liquid Glass buttons: `CCUIContentModuleContentContainerView`, `CCUIButtonModuleView`,
  `CCUIRoundButton` and `CCUILabeledRoundButton` (their `layoutSubviews` hook), the brightness and
  volume sliders `CCUIContinuousSliderView` (the `sliderRadius` setting), and `MTMaterialView` inside
  Control Center. With `hideGlassBorders` on, their border width and shadow opacity go to 0.
* **The dark backdrop.** A `UIBlurEffect` (style 2, dark) in a `UIVisualEffectView` is put at the bottom
  of the module container (tagged, so it is made once) and given the `blurAlpha` opacity; the
  container's own background is a dark tint of the same strength.
* **No overlay.** The tweak adds no window: it only edits the views Control Center already has, so it
  cannot lock the screen.
* **Not run on a device.** The class names above are the Control Center ones; a class that is not
  there only logs "skip missing class" and the tweak does nothing.

Settings: `cornerRadius` (pt), `sliderRadius` (pt), `blurAlpha`, `hideGlassBorders`.
`src/cc16_check.py` is its check: the manifest, `node --check`, plain ASCII, and a dry run against
stand-ins for the bridge (the hooks, the restyle pass, the log lines).

## GlassIsland (a glass Dynamic Island that takes notifications)

**GlassIsland** (`com.urzex.glassisland`) gives the Dynamic Island a frosted glass look and pulls
incoming notification banners into it — `src/glassisland.js` + `src/glassisland.json`.

* **The island.** `SBSystemApertureContainerView` gets a translucent backdrop (tagged, made once), a
  thin border and the `continuous` corner curve; `glassAlpha` and `borderWidth` set how strong they
  are. The backdrop is the system's own Liquid Glass (`UIGlassEffect`, style clear, then regular) when
  the build has it — kept at alpha 1.0 so its refraction and specular rim show — and `UIBlurEffect`
  (ultra thin material dark) otherwise; the opaque subviews of the expanded island, including
  `_SBSystemApertureContentBorderView`, are cleared so the icons and the wallpaper show through. The
  glass is removed again when the island collapses back to the compact pill.
* **The banners.** `NCNotificationShortLookView`'s `-layoutSubviews` moves a banner into a compact
  pill at `y = 11`, capped in height, and gives it the same glass and border; with `showInIsland` off
  it only lifts it under the island (`compactBanners`).
* **The glow.** With `glowEnabled` on, the island and the banner get a shadow of the app's own
  colour (a small table of bundle names, Telegram, WhatsApp, YouTube, Mail, Ozon and others, the rest
  a soft blue) for 3.5 s, then back to the idle border.
* **Nothing of its own.** No window, no touch handling: the island's and the banners' own tap, swipe
  and quick reply keep working. The hooks go in at load, as AniTime's do; the switch in Tweaks turns
  it off.

Settings: `showInIsland`, `glassAlpha`, `borderWidth`, `glowEnabled`, `glowStrength`, `compactBanners`.
`src/gi_check.py` is its check: the manifest, `node --check`, plain ASCII, and a dry run against
stand-ins for the bridge (the four hooks, the log lines).

## StatusPill (the status bar battery widget and VPN badge)

**StatusPill** (`com.urzex.statuspill`) draws a compact battery widget in the right corner of the status
bar, with a VPN badge beside the clock or the widget — `src/statuspill.js` + `src/statuspill.json`.

* **The widget.** A compact `UIWindow` (44 × 44 pt, scaled by `scale`) at window level 1001, above the
  status bar window: an open U-shaped battery progress arc (`CAShapeLayer` + `UIBezierPath`, gray track
  with `showTrackGray`) around a dark vertical capsule (`#1C1C1E`, `alpha = 0.96`). Inside the capsule:
  the `wifi` SF Symbol (or `wifi.slash`), five cellular signal dots, and the bold battery percentage.
  The arc is green `#34C759`, amber at 30 % or below and red at 15 % or below.
* **The VPN badge.** A second compact window (33 × 16 pt, level 1001) with a rounded outlined `VPN`
  label, shown while VPN is active and hidden otherwise (`showVpn`), fading and scaling in and out with
  `CABasicAnimation`. With `vpnPosition = "time"` it sits at `vpnOffsetX`, `offsetY + 13`; with `"pill"`
  it sits left of the StatusPill.
* **The data.** Battery from `UIDevice.currentDevice` (`batteryLevel`, `batteryState`), Wi-Fi from
  `SBWiFiManager.sharedInstance` (`isAssociated` / `wiFiEnabled`), signal from
  `SBTelephonyManager.sharedTelephonyManager.signalStrengthBars`, VPN from `SBTelephonyManager`,
  `NEVPNManager.sharedManager.connection.status` and the status bar's `VPN` label. Every system call is
  guarded by `respondsToSelector:`; the refresh timer runs every second and stops when switched off.
* **The hook.** `STUIStatusBar_Wrapper -layoutSubviews` hides only the compact right-hand status bar
  items (`alpha = 0`) while `hideSystemRight` is on — known battery, Wi-Fi and cellular view classes,
  plus a window-space (`convertRect:toView:`) fallback walk; the clock on the left is left alone.
  Switching the tweak off restores them and hides both windows.

Settings: `offsetX`, `offsetY`, `scale`, `hideSystemRight`, `showTrackGray`, `showVpn`, `vpnPosition`,
`vpnOffsetX`. `src/sp_check.py` is its check: the manifest, plain ASCII, balanced brackets, `node --check`,
and a dry run against stand-ins for the bridge (the hook, both windows and the log lines).

## Repository

```
ClassicCC16/               the native Theos tweak (Tweak.x, Makefile, ClassicCC16.plist, control, README.md)
ClassicCC16.zip            the same native Theos tweak as a zip (the archive it was unpacked from)
src/
  tweak.template.js        the script (the one file to edit)
  tweak.js                 the script with the sprites in it (written by make_payload.py)
  package.json             id, name, version, description, prefs (the rows of the settings page)
  snowboard.js             SnowBoard for jinsb (the theming engine): the script
  snowboard.json           its package (prefs: themeURL, showIcons, showMask, showDock, showBadge, showDots, preview)
  sb_check.py              the checks for SnowBoard (manifest, syntax, a dry run)
  closeall.js              CloseAll for jinsb (the app switcher): the script
  closeall.json            its package (prefs: buttonTitle, lockNowPlaying, hideSuggestions, shrinkCards, resetLocks)
  ca_check.py              the checks for CloseAll (manifest, syntax, a dry run)
  splitscreen.js           SplitScreen Duo for jinsb (vertical split of two independent panes): the script
  splitscreen.json         its package (topApp, bottomApp, preset, gap, topInset, bottomInset, collapse, swap, divider, resetLayout)
  ss_check.py              the checks for SplitScreen Duo (manifest, syntax, a dry run with the private scene bridge)
  ios16cc.js               ClassicCC16 for jinsb (the iOS 16 look for Control Center): the script
  ios16cc.json             its package (prefs: cornerRadius, sliderRadius, blurAlpha, hideGlassBorders)
  cc16_check.py            the checks for ClassicCC16 (manifest, syntax, a dry run)
  glassisland.js           GlassIsland for jinsb (glass Dynamic Island with notifications): the script
  glassisland.json         its package (prefs: showInIsland, glassAlpha, borderWidth, glowEnabled, glowStrength, compactBanners)
  gi_check.py              the checks for GlassIsland (manifest, syntax, a dry run)
  statuspill.js            StatusPill for jinsb (status bar battery widget and VPN badge): the script
  statuspill.json          its package (prefs: offsetX, offsetY, scale, hideSystemRight, showTrackGray, showVpn, vpnPosition, vpnOffsetX)
  sp_check.py              the checks for StatusPill (manifest, ASCII, brackets, syntax, a dry run)
  fetcher.py               fetches the 12 GIFs, builds everything (what the workflow runs)
  make_payload.py          template + gifs/sprites.json -> src/tweak.js
  refresh_repo.py          tweak.js + package.json -> repo.json (and tweak.built.js)
  to_pages.py              repo.json -> build/pages: stable.json, beta.json, repo.json, index.html
  check.py                 the checks (shapes of the source, sprites, syntax, a dry run)
.github/workflows/build.yml  fetches, builds, checks, publishes to Pages, keeps repo.json as an artifact
.github/workflows/ci.yml     runs the checks on push
```

## Rebuilding

```sh
python3 src/fetcher.py     # GIFs from the two ports -> gifs/sprites.json -> src/tweak.js -> repo.json
python3 src/check.py       # shapes, base64/GIF headers, syntax and a dry run (node, if installed)
```

`fetcher.py` needs the network and (for the Static setting) Pillow: `pip install pillow`. It also runs
`to_pages.py`, which writes the Pages folder `build/pages`:

```
build/pages/stable.json     the source — the address to add in jinsb
build/pages/beta.json       the same packages, named "AniTime (beta)"
build/pages/repo.json       the same packages, the name jinsb's own template uses
build/pages/index.html      the page that shows the stable.json address to copy
```

The workflow does all of it on every push and publishes `build/pages` to GitHub Pages. Pages must be set
to deploy from GitHub Actions (Settings → Pages → Source: GitHub Actions) once, in the repository the
first build runs in.

## What was not checked

Nothing here was run on a device: the hooks' class and method names are the ones iOS 18 and earlier use
(`SBFLockScreenDateView` / `SBFLockScreenDateViewController`), and the jinsb bridge is used as documented in
its `source_template/README.md` and `Script.m`. If the lock screen date view has been renamed or reshaped in
iOS 27, the tweak logs "AniTime …" lines into jinsb's log and simply shows nothing; the class names are in
one place in `src/tweak.template.js`.
