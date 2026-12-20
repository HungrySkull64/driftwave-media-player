# Third-party notices

Driftwave Media Player itself is licensed under the PolyForm Noncommercial License 1.0.0 (see LICENSE). It is built on, bundles, or downloads the following open-source software. Each is the property of its authors and is used under its own licence.

| Component | Used for | Licence |
| --- | --- | --- |
| [Electron](https://github.com/electron/electron) (includes Chromium, Node.js and FFmpeg) | App runtime and media decoding | MIT (Electron); BSD-3-Clause and others (Chromium); LGPL-2.1 (FFmpeg as shipped in Electron) |
| [hls.js](https://github.com/video-dev/hls.js) | Playing HLS (`.m3u8`) streams | Apache-2.0 (see `src/vendor/hls.LICENSE`) |
| [butterchurn](https://github.com/jberg/butterchurn) and [butterchurn-presets](https://github.com/jberg/butterchurn-presets) | The Milkdrop visualizer and its presets | MIT (see `src/milkdrop/butterchurn.LICENSE` and `src/milkdrop/butterchurn-presets.LICENSE`) |
| [music-metadata](https://github.com/Borewit/music-metadata) | Reading title, artist, album and cover art from files | MIT |
| [FFmpeg](https://ffmpeg.org) ([yt-dlp builds](https://github.com/yt-dlp/FFmpeg-Builds)) | Joining video and audio when you save a link, and converting formats the built-in engine can't play. An unmodified build is included in the installer (`resources/ffmpeg/`, with its licence and a `SOURCE.txt` saying exactly which source it was built from); the matching FFmpeg source is attached to every GitHub release | GPL-3.0 (this build) |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Finding the media stream behind a web link, and saving links (downloaded from its official GitHub releases on first use; not included in the installer) | The Unlicense |
| [Deno](https://deno.com) | Runs YouTube's stream-unlocking code for yt-dlp in a sandbox (downloaded from its official GitHub releases the first time a YouTube link is used, checksum-verified; not included in the installer) | MIT |

Full licence texts for Electron and Chromium ship with the app (`LICENSE` and `LICENSES.chromium.html` in the install folder).
