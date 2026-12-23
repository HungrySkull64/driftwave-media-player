# Third-party notices

Driftwave Media Player is Copyright (c) 2026 HungrySkullMedia and is licensed under the PolyForm Noncommercial License 1.0.0 (see [LICENSE](LICENSE)). That license does not apply to the third-party software below, which the Software is built on, bundles or downloads. Each component remains the property of its respective authors and is used under its own license.

| Component | Used for | License |
| --- | --- | --- |
| [Electron](https://github.com/electron/electron) (includes Chromium, Node.js and FFmpeg) | App runtime and media decoding | MIT (Electron); BSD-3-Clause and others (Chromium); LGPL-2.1 (FFmpeg as shipped in Electron) |
| [hls.js](https://github.com/video-dev/hls.js) | Playing HLS (`.m3u8`) streams | Apache-2.0 (see `src/vendor/hls.LICENSE`) |
| [butterchurn](https://github.com/jberg/butterchurn) and [butterchurn-presets](https://github.com/jberg/butterchurn-presets) | The Milkdrop visualizer and its presets | MIT (see `src/milkdrop/butterchurn.LICENSE` and `src/milkdrop/butterchurn-presets.LICENSE`) |
| [music-metadata](https://github.com/Borewit/music-metadata) | Reading title, artist, album and cover art from files | MIT |
| [FFmpeg](https://ffmpeg.org) ([yt-dlp builds](https://github.com/yt-dlp/FFmpeg-Builds)) | Joining video and audio when you save a link, and converting formats the built-in engine can't play. An unmodified build is included in the installer (`resources/ffmpeg/`, with its license and a `SOURCE.txt` saying exactly which source it was built from); the matching FFmpeg source is attached to every GitHub release | GPL-3.0 (this build) |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Finding the media stream behind a web link, and saving links (downloaded from its official GitHub releases on first use; not included in the installer) | The Unlicense |
| [Deno](https://deno.com) | Runs YouTube's stream-unlocking code for yt-dlp in a sandbox (downloaded from its official GitHub releases the first time a YouTube link is used, checksum-verified; not included in the installer) | MIT |

Site names, and the Bandcamp mark (from [Bandcamp's own logos page](https://bandcamp.com/buttons)), only show where a link comes from. They belong to their owners, and Driftwave isn't affiliated with or endorsed by any of these sites.

Full license texts ship with the app in its install folder: `Driftwave-LICENSE.txt` (Driftwave itself), `LICENSE.electron.txt` (Electron) and `LICENSES.chromium.html` (Chromium). The Electron and Chromium licenses apply only to those components, not to Driftwave.
