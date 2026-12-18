<p align="center"><img src="build/icon.png" width="128" alt="Driftwave Media Player logo"></p>

# Driftwave Media Player

A minimal, open-source audio player with trippy visualizers. No library to manage, no clutter: drop in some files and press play. Built with Electron.

## Download
Grab the latest Windows build from [Releases](https://github.com/blurp64/driftwave-media-player/releases), unzip it and run **Driftwave Media Player.exe**. The app isn't code-signed yet, so Windows may warn you: click **More info → Run anyway**.

## Use it
- Drag music, videos or whole folders onto the window, or click **Open files** / **＋** (Ctrl+O). Ctrl+Shift+O plays a folder.
- Music: MP3, WAV, FLAC, OGG/Opus, M4A/AAC.
- Video: MP4, MOV, M4V, MKV, WebM (H.264, VP8/VP9, AV1; H.265/HEVC where your graphics card supports it). AVI/WMV aren't supported yet.
- Click a video to pause it, double-click for fullscreen.
- Click a song in **Up next** (☰ or Q) to jump to it; ✕ removes it.

| Key | Action |
| --- | --- |
| Space | Play / pause |
| ← / → | Back / forward 5 seconds |
| Ctrl+← / Ctrl+→ | Previous / next song |
| < / > | Slower / faster (0.25× to 2×, also in ⚙) |
| ↑ / ↓ | Volume |
| M | Mute |
| I | Show now playing info |
| Q | Show / hide Up next |
| Ctrl+O | Open files |
| Ctrl+Shift+O | Play a folder |
| Ctrl+L | Open a link (experimental) |
| V / Shift+V | Next / previous visualizer |
| F or F11 | Fullscreen (or double-click the visuals) |

Keyboard and headset media keys work, and Driftwave shows up in the Windows media overlay with title, artist and cover art.

**Now playing:** title, artist, album and cover art are read from the file's tags and fade in when a song starts or when you move the mouse over the visuals.

**Gapless and crossfade:** songs always play back to back with no gap. Open **⚙** to blend them with a 2–12 second crossfade, or pick an EQ preset (Bass, Vocal, Treble, Punch).

## Open a link (experimental)
Press **Ctrl+L** (or the 🔗 button) and paste a link. Direct media and stream links (MP3/MP4 URLs, internet radio, `.m3u8`) play right away, visualizers included. Links with a timestamp (like YouTube's `&t=2406s`) start at that point. Pages like YouTube, Twitch or Kick go through [yt-dlp](https://github.com/yt-dlp/yt-dlp), which Driftwave downloads on first use and updates if a site changes. When a site sends picture and sound separately (YouTube often does), Driftwave plays both in sync. These sites change often, so expect the occasional hiccup. Sites with copy protection (Spotify, Netflix…) can't work. 

While a link is playing, a **⬇** button lets you save it (video, or audio only) to `Music\Driftwave` (changeable). Joining YouTube's separate video and audio needs FFmpeg, which Driftwave downloads once the first time it's needed. Please respect each site's terms and copyright: see [DISCLAIMER](DISCLAIMER.md).

## Visualizers
Fifteen modes, from Spectrum and Tunnel to Vortex, Kaleidoscope and Fireworks. Press **V** (or the ✦ button) to switch, double-click the visuals for fullscreen. In **⚙** you can pick which modes are in rotation and have them auto-switch every song or every few minutes.

Want to add one? Each visualizer is a small object in [`src/visualizers.js`](src/visualizers.js) with a `draw()` function that gets the canvas and the current audio levels.

## Develop
```
npm install
npm start            # run the app
npm run package:win  # build dist/Driftwave Media Player-win32-x64/Driftwave Media Player.exe
```

## Roadmap
1. ~~Bare-bones player~~ (v0.1)
2. ~~Visualizers: trippy modes, fullscreen~~ (v0.2)
3. ~~Video playback~~ (v0.3)
4. Installer, open-with for audio files, remember settings
5. Optional: lightweight playlists

## License
[MIT](LICENSE). See also [DISCLAIMER](DISCLAIMER.md) and [third-party notices](THIRD_PARTY_NOTICES.md).
