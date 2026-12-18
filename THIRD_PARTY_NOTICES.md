# Third-party notices

Driftwave Audio is built on, bundles, or downloads the following open-source software. Each is the property of its authors and is used under its own licence.

| Component | Used for | Licence |
| --- | --- | --- |
| [Electron](https://github.com/electron/electron) (includes Chromium, Node.js and FFmpeg) | App runtime and media decoding | MIT (Electron); BSD-3-Clause and others (Chromium); LGPL-2.1 (FFmpeg as shipped in Electron) |
| [hls.js](https://github.com/video-dev/hls.js) | Playing HLS (`.m3u8`) streams | Apache-2.0 (see `src/vendor/hls.LICENSE`) |
| [music-metadata](https://github.com/Borewit/music-metadata) | Reading title, artist, album and cover art from files | MIT |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Finding the media stream behind a web link (downloaded from its official GitHub releases on first use; not included in the installer) | The Unlicense |

Full licence texts for Electron and Chromium ship with the app (`LICENSE` and `LICENSES.chromium.html` in the install folder).
