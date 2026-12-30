<p align="center"><img src="build/icon.png" width="128" alt="Driftwave Media Player logo"></p>

# Driftwave Media Player

A minimal, free media player for Windows, Linux and Mac that plays your music and videos, with psychedelic visualizers that move with every beat. There's no library to manage and no clutter: drop something in and press play. It can also follow whatever else your PC is playing, and its source code is open for anyone to read.

<p align="center"><img src="docs/visualizers.png" width="720" alt="All 24 visualizers, from Spectrum to Driftwave"></p>

> ⚠️ **Photosensitivity warning:** some visualizers, and many Milkdrop presets, flash, strobe and show fast-moving patterns. If you have photosensitive epilepsy, or flashing lights affect you, please use caution or skip the visuals. Driftwave also says so in the Windows setup, and the first time it opens on Linux and Mac.

## New in 1.5
- **Speed for songs too** (1.5.10): right-click while a song plays to speed it up or slow it down. Hush and Moonlight stay calm at any speed.
- **Trip follows the whole song** (1.5.9): voices, melody and beat all move the kaleidoscope, and it builds up and stays wild while the song plays.
- **Whole playlists:** paste a playlist or album link and all of it goes into Up next, or paste several links at once.
- **Faster links:** skipping ahead picks up again quickly, and the next video usually starts right away.
- **Mini player with a thin bar** (1.5.7): just the visualizer or video with a slim strip of controls under it. It also snaps to the edges of your screen.
- **Smoother mini player:** it opens, closes and resizes in one clean step.
- **Safer links and downloads** (1.5.6): links can't reach devices on your home network, and saving ignores stray settings files.

Everything else that changed is on the [Releases](https://github.com/HungrySkull64/driftwave-media-player/releases) page.

## Features
- **Plays almost anything:** MP3, WAV, FLAC, OGG/Opus, M4A/AAC, MP4, MOV, M4V, MKV and WebM natively, plus AVI, WMV, FLV, MPEG/VOB, M2TS, 3GP, WMA, AIFF, APE and more through FFmpeg, converted live as they play, like VLC.
- **21 trippy visualizers plus Milkdrop** (the classic Winamp presets) that move with the beat, **and two calm ones** for podcasts and audiobooks, with auto-switch, favorites and your own rotation.
- **Listen to my PC** (Windows, off until you press its button in the bar or pick it in the mini player's menu): the visualizers react to whatever your computer is playing, in a music app, a browser or a game. When that app tells Windows what's on, Driftwave shows the song, artist and cover, and play, pause, skip and the timebar control it. The sound only drives the visuals: it isn't recorded, saved or sent anywhere.
- **Visualizers on videos too**: ✦ or V swaps a video, or a link with a picture (YouTube, Twitch…), for the visualizers, which react to its sound; the button beside ✦ brings the picture back.
- **Right-click the visuals** to step through them, jump to one, favorite it (♥), set auto-switch (all visuals or only your favorites) or skip one. Every right-click menu also has **Add**: files, a folder or a link.
- **Open with Driftwave:** double-click files in Explorer, or set Driftwave as the default player.
- **Links (experimental):** paste a YouTube, Twitch, Kick, SoundCloud or Bandcamp link, a radio stream or a direct media URL, several at once or a whole playlist. Timestamps work, and dubbed videos start in the original language.
- **Gapless playback and crossfade**, a 10-band **EQ** (presets or your own) and **playback speed** from 0.25× to 2×.
- **Media keys and the Windows media overlay**, with title, artist and cover art.
- **Drop a whole folder** to play everything in it. **Shuffle** (a fresh random order every round) and **repeat** sit beside the main controls, and you can drag songs in Up next to reorder them.
- **Right-click a video** for a compact menu: Fit / Fill / Stretch, zoom up to 4× (then drag the picture to look around, or Ctrl+scroll over it), speed, audio language, subtitles, snapshot and fullscreen. Right-click the visuals while a song plays to change its speed, switch visuals and more.
- **Private mode** (Windows, ⚙ › App): Windows doesn't keep track of what you play in Driftwave (no recent files, no taskbar list, no song names in the window title or media overlay), and **clear traces** removes what's already there.
- **Editor link** (off by default, ⚙ › App): lets a video editor or another app on the same computer use Driftwave as its player, opening files at a time, playing, pausing, seeking and following the playhead. You can also start a file at a time from the command line with `--at=1:23`. See [docs/editor-link.md](docs/editor-link.md).
- **Subtitles:** .srt/.vtt/.ass files next to a video load on their own, plus subtitles inside MKV/MP4 files and YouTube captions.
- **Mini player**: a small Driftwave widget that stays on top, with cover art that glows to the beat (or a tiny live visualizer), a soft moving aurora, and a picture above the bar (the video, or a visualizer for music; ✦ switches visuals) that one button hides to keep just the bar. Drag it by the bar or the picture. Right-click it for visuals, size, see-through, corners and always on top. The time sits on the right and lights up while you move through the song; the volume shows right above its slider. Also **snapshots** of any video frame or visualizer, a **sleep timer** and **volume levelling**.

## Download
Grab the latest version from [Releases](https://github.com/HungrySkull64/driftwave-media-player/releases):
- **Driftwave-Media-Player-Setup-x.y.z.exe** installs the app, adds a Start menu shortcut and, if you like, a desktop one (a checkbox on the last page), and adds Driftwave to **Open with** for music and video files.
- Or unzip the portable build and run **Driftwave Media Player.exe**.
- **Linux:** the **.AppImage** runs without installing (make it executable, then open it), or install the **.deb** with `sudo apt install ./Driftwave-Media-Player-x.y.z-linux-amd64.deb`.
- **Mac:** the **.dmg** (`mac-arm64` for Apple Silicon, `mac-x64` for Intel). Drag Driftwave into Applications.

The app isn't code-signed yet. On Windows, SmartScreen may say "Unknown publisher": click **More info → Run anyway**. On a Mac, the first launch says macOS can't verify it: click **Done**, then **System Settings → Privacy & Security → Open Anyway** (once).

## Found a bug?
**[Report it here](https://github.com/HungrySkull64/driftwave-media-player/issues/new?template=bug_report.yml)**. It takes a minute and needs a free GitHub account. Reports are public, so please leave out anything private. You can also [see what others have reported](https://github.com/HungrySkull64/driftwave-media-player/issues).

## Use it
- Drag music, videos or whole folders onto the window, or click **Open files** / **＋** (Ctrl+O). Ctrl+Shift+O plays a folder.
- Anything the built-in engine can't open (AVI, WMV, DivX, WMA, AIFF…) is converted live with FFmpeg as it plays, seeking included.
- Videos with Dolby or DTS sound (common in MKV files) play with sound too: like VLC, Driftwave decodes it live with FFmpeg as the video plays. FFmpeg comes with the installer, so this works right away, offline too.
- Click a video to pause it (you can turn this off in ⚙), double-click for fullscreen.
- Click a song in **Up next** (☰ or Q) to jump to it; ✕ removes it.

| Key | Action |
| --- | --- |
| Space | Play / pause |
| ← / → | Back / forward 5 seconds |
| Ctrl+← / Ctrl+→ | Previous / next song |
| < / > | Slower / faster (0.25× to 2×, also in ⚙) |
| ↑ / ↓ | Volume in 5% steps, up to 200% (scrolling over the picture works too) |
| M | Mute |
| I | Show now playing info |
| Q | Show / hide Up next |
| Ctrl+O | Open files |
| Ctrl+Shift+O | Play a folder |
| Ctrl+L | Open a link (experimental) |
| V / Shift+V | Next / previous visualizer (right-click ✦ to pick one) |
| F or F11 | True fullscreen, covering the taskbar (or double-click the video or visuals); Esc leaves |
| C | Subtitles on / off |
| [ / ] | Previous / next chapter |
| ? | Show all shortcuts |
| S | Snapshot (saved to Pictures\Driftwave; right-click 📷 to open the folder or pick another) |
| P | Mini player (small, stays on top; starts in the top-left corner, then remembers where you put it) |

Click the video or the visuals to pause or play (turn this off in ⚙ › Click to pause).

Keyboard and headset media keys work, and Driftwave shows up in the Windows media overlay with title, artist and cover art.

**Now playing:** title, artist, album and cover art are read from the file's tags and fade in when a song starts or when you move the mouse over the visuals. Hover the song in the bottom-left corner for a card with more details.

**Playlists:** press Save in Up next to keep the list as an `.m3u8` file; open it again with ＋, Ctrl+O or by dropping it on the player.

**Settings (⚙):** grouped into Sound, Video, Visuals and App, each of which folds open and closed.
- **Speed:** 0.25× to 2× for songs and videos (also in the right-click menus, or the < and > keys). Voices keep their pitch; double-click the slider to reset.
- **Crossfade:** songs always play back to back with no gap, or blend them with a 2–12 second crossfade.
- **EQ:** Flat, Bass, Vocal, Treble or Punch, or **Custom ›**, which turns the panel into ten big sliders (±12 dB) of your own; ← goes back.
- **Level volume:** evens out loud and quiet songs and videos (on by default).
- **Sleep:** fade out and stop after this song, or after 15 minutes, 30 minutes or an hour.
- **Timebar and volume:** scroll over the timebar to skip 5 seconds; scroll over the picture or the bar to change the volume. The volume slider fills purple up to 100%, then starts again in teal for the boost up to 200%.
- **Resume:** videos and links over 20 minutes pick up where you stopped. Only the file or link and the time are kept, for 7 days at most; turn it off or clear it in ⚙.
- **Language:** appears when a link or file has several sound tracks (YouTube's auto-dubs, MKV dubs). For links the original is picked by default.
- **Subtitles:** pick a track, or Off. Files named like the video (`Movie.srt`, `Movie.en.srt`, or in a `Subs` folder) show up automatically; once you choose a language, later videos use it too.
- **Visuals:** choose which visualizers are in rotation, auto-switch every song, every minute or every 5 minutes (from all of them or only your favorites), and turn on **Lighter visuals** if your computer struggles. Driftwave offers that by itself when its visuals strain the computer for a while.

## Open a link (experimental)
Press **Ctrl+L** (or the 🔗 button), paste a link and press Enter.

- **Direct links** (MP3/MP4 URLs, internet radio, `.m3u8`) play right away, visualizers included.
- **Sites like YouTube, Twitch, Kick, SoundCloud and Bandcamp** go through [yt-dlp](https://github.com/yt-dlp/yt-dlp), which Driftwave downloads on first use and keeps up to date. These sites change often, so expect the occasional hiccup.
- **Timestamps** work: a link with one (like YouTube's `&t=2406s`) starts at that point.
- **Playlists** (YouTube playlists, SoundCloud sets, Bandcamp albums and artist pages, Internet Archive items) go into Up next: the first 500 of a long one, or 100 of a YouTube mix, which never ends. The first one starts while the rest are still loading. Songs that aren't free to play are greyed out and passed over. A link to one video in a playlist adds the whole playlist and starts at that video.
- **Several links** can be pasted together or one after another; then each video link means just that video. **＋ Up next** adds them without interrupting what's playing.
- **Where it comes from:** while a link plays, the bar names its site, with tiny bars that move with the sound. Click it to open the page in your browser.
- **Copy-protected sites** (Spotify, Apple Music, Netflix…) can't be opened as links. On Windows, **Listen to my PC** can still show visualizers for music playing in another app.

**Saving:** choose **⬇ Download** in the link box, or the **⬇** button in the bar while a link plays. Files are saved one after another to `Music\Driftwave` (changeable), and **Stop** ends the lot. **Only download royalty-free or non-copyrighted material, your own content, or things you have permission to save**, and respect each site's terms: see the [DISCLAIMER](DISCLAIMER.md). Driftwave says so before your first download.

## Visualizers
Twenty-one trippy modes, from Spectrum, Swirl and Tunnel to Terrain, Tesla, Nebula, Liquid and Trip, plus **Milkdrop**, which plays about 400 classic Winamp Milkdrop presets (through [butterchurn](https://github.com/jberg/butterchurn)) and changes preset every 25 seconds and on every song. Milkdrop presets can flash brightly. Press **V** (or the ✦ button) to switch, double-click the visuals for fullscreen. **Moonlight** and **Hush** are the calm ones, good for podcasts, audiobooks and mellow music: slow and soft, with Moonlight's lake swelling with the sound and a shooting star now and then, and Hush's silk threads opening into petals. In **⚙** you can pick which modes are in rotation and have them auto-switch every song or every few minutes.

Want to add one? Each visualizer is a small object in [`src/visualizers.js`](src/visualizers.js) with a `draw()` function that gets the canvas and the current audio levels.

## Develop
```
npm install
npm start            # run the app
npm run check        # syntax + script load-order check
npm run lint         # ESLint
npm test             # unit tests (Node's built-in test runner)
npm run privacy      # look for keys and personal email addresses
npm run package:win  # build dist/Driftwave Media Player-win32-x64/Driftwave Media Player.exe
npm run dist:win     # Windows installer (dist/installer)
npm run dist:linux   # Linux AppImage and .deb
npm run dist:mac     # Mac .dmg files (Apple Silicon and Intel; run on a Mac)
```

### Where things live
| File | What it does |
| --- | --- |
| `src/main.js` | Starts the app and connects the window's requests to the modules below |
| `src/main/window.js` | The window, its size and place, mini player, files opened from Explorer |
| `src/main/menu.js`, `src/menu/` | Right-click menus, shown in a small window of their own so they can reach past the player's edges |
| `src/main/load.js` | How busy the computer is, and how much of that is Driftwave |
| `src/main/links.js` | Links: YouTube, Twitch, Bandcamp… via yt-dlp, playlists, captions, the local stream relay |
| `src/main/streams.js` | Choosing the picture and sound quality of a link (unit-tested) |
| `src/main/homenet.js` | Keeps links and playlists away from devices on your home network |
| `src/main/listen.js`, `src/main/nowplaying.ps1` | Listen to my PC: the computer's sound, and song info from Windows |
| `src/main/media.js` | Local files: tags, folders, FFmpeg probing and live sound, subtitles |
| `src/main/saving.js` | Saving links, snapshots |
| `src/main/updates.js` | Checking for and installing app updates (checksum-verified) |
| `src/main/tools.js` | yt-dlp, Deno and FFmpeg: download, update, run |
| `src/main/editorlink.js` | The editor link: a local pipe other apps use to drive the player ([protocol](docs/editor-link.md)) |
| `src/main/recent.js` | Private mode: keeping files out of Windows' recent lists |
| `src/main/startup.js` | The startup log, and a clear message if Driftwave can't start |
| `src/main/config.js` | The settings file and checksum-verified downloads |
| `src/main/util.js` | Small pure helpers (unit-tested) |
| `src/preload.js` | The small, safe bridge between the window and the app process |
| `src/index.html`, `src/styles.css` | The window's layout and look |
| `src/app/core.js` | Shared state, the two players (decks), the audio chain (EQ, levelling) |
| `src/app/flashnote.js` | The flashing lights warning the first time Driftwave opens on Linux and Mac |
| `src/app/media.js` | Stream quality note, language picker, live FFmpeg sound, companion video, gapless and crossfade |
| `src/app/skip.js` | Skipping in links: keeps the separate picture in step with the sound, quick preview picture |
| `src/app/ahead.js` | Loads the first seconds of the next link once the current one is fully loaded |
| `src/app/queue.js` | Up next, tags, play / pause / next, now-playing card, player events and error recovery |
| `src/app/controls.js` | Buttons, ⚙ settings, resume, keyboard shortcuts |
| `src/app/subparse.js` | Reading SRT / WebVTT subtitle text (unit-tested) |
| `src/app/subtitles.js` | Finding, choosing and showing subtitles |
| `src/app/features.js` | Sleep timer, snapshots, mini player, playlist links, chapters, shortcut sheet |
| `src/app/input.js` | Media keys and drag and drop |
| `src/app/strain.js` | Deciding when the visuals strain the computer (unit-tested) |
| `src/app/lighter.js` | Lighter visuals: the setting and the offer |
| `src/app/minimenu.js` | The mini player's right-click menu |
| `src/app/visuals.js` | Visualizer switching, rotation, fullscreen, Milkdrop frame, the draw loop |
| `src/app/linktext.js` | Reading links out of pasted text, spotting playlists (unit-tested) |
| `src/app/downloads.js` | Saving links: the ⬇ menu and the download queue |
| `src/app/linkbox.js` | The link box (Ctrl+L) |
| `src/app/source.js` | The name of the site a link comes from, in the bar |
| `src/app/listen.js` | Listen to my PC: feeds the visuals, shows the song |
| `src/app/extras.js` | Update checks, default player, Private mode, the editor link |
| `src/visualizers.js` | The visualizers themselves |
| `src/trip-worlds.js` | The worlds that the Trip visualizer moves through |

The files in `src/app/` are plain scripts loaded in order by `index.html` and share one scope, so a file may only use, *while loading*, things defined in itself or an earlier file. `npm run check` catches mistakes. CI runs the check, lint, tests and privacy check before every build.

## Roadmap
Done so far: player, 21 visualizers plus Milkdrop and two calm ones, video, installer and Open with, media keys, gapless and crossfade, EQ, links and playlists, speed and language, subtitles, mini player, snapshots, sleep timer, volume levelling, Private mode, Listen to my PC and the editor link.

Maybe next: more visualizers, lyrics. Ideas are welcome in [Issues](https://github.com/HungrySkull64/driftwave-media-player/issues), and bugs go in the [bug report form](https://github.com/HungrySkull64/driftwave-media-player/issues/new?template=bug_report.yml).

## License
Copyright (c) 2026 HungrySkullMedia. All rights not expressly granted are reserved.

Driftwave is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, copy, modify and distribute it for noncommercial purposes only. **Commercial use, including selling Driftwave or any copy or derivative work of it, is prohibited without the prior written permission of the copyright holder.** Any copy you distribute must include the license and its copyright notice. If this summary and the [LICENSE](LICENSE) differ, the LICENSE governs.

FFmpeg, Electron and the other components listed in the [third-party notices](THIRD_PARTY_NOTICES.md) are licensed under their own terms. See also the [DISCLAIMER](DISCLAIMER.md).
