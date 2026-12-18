# Driftwave Audio

A minimal, open-source audio player with trippy visualizers. No library to manage, no clutter: drop in some files and press play. Built with Electron.

## Download
Grab the latest Windows build from [Releases](https://github.com/blurp64/driftwave-audio/releases), unzip it and run **Driftwave Audio.exe**. The app isn't code-signed yet, so Windows may warn you: click **More info → Run anyway**.

## Use it
- Drag audio files onto the window, or click **Open files** / **＋** (Ctrl+O).
- Plays MP3, WAV, FLAC, OGG/Opus, M4A/AAC.
- Click a song in **Up next** (☰ or Q) to jump to it; ✕ removes it.

| Key | Action |
| --- | --- |
| Space | Play / pause |
| ← / → | Back / forward 5 seconds |
| Ctrl+← / Ctrl+→ | Previous / next song |
| ↑ / ↓ | Volume |
| M | Mute |
| Q | Show / hide Up next |
| Ctrl+O | Open files |

Keyboard media keys (play/pause, next, previous) work too.

## Develop
```
npm install
npm start            # run the app
npm run package:win  # build dist/Driftwave Audio-win32-x64/Driftwave Audio.exe
```

## Roadmap
1. Bare-bones player (done)
2. Visualizers: multiple trippy modes, fullscreen
3. Installer, open-with for audio files, remember settings
4. Optional: lightweight playlists

## License
[MIT](LICENSE)
