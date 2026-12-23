const { app, BrowserWindow, session, desktopCapturer } = require('electron');
const path = require('path');
app.setName('Fake'); app.setPath('userData', path.join(app.getPath('temp'), 'fakeplayer'));
app.setAppUserModelId('Spotify.Fake');
app.whenReady().then(async () => {
  let mode='frame';
  session.defaultSession.setDisplayMediaRequestHandler(async (r, cb) => cb({ video: mode === 'frame' ? r.frame : (await desktopCapturer.getSources({ types: ['screen'] }))[0], audio: 'loopback' }));
  const w = new BrowserWindow({ width: 300, height: 200, x: 900, y: 0, webPreferences: { webSecurity: false } });
  w.webContents.on('console-message', (e) => console.log('player:', e.message));
  await w.loadFile(path.join(__dirname, 'player.html'));
  await w.webContents.executeJavaScript('go()', true);
  await w.webContents.executeJavaScript('mics()', true);
  for (mode of ['frame', 'screen']) for (const keep of [false, true]) console.log('capture', mode, 'keep video', keep, await w.webContents.executeJavaScript(`cap(${keep})`, true).catch((e) => e.message));
});
