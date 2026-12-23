const { app, BrowserWindow } = require('electron');
const path = require('path');
app.setName('Fake'); app.setPath('userData', path.join(app.getPath('temp'), 'fakeplayer'));
app.setAppUserModelId('Spotify.Fake');
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 300, height: 200, x: 900, y: 0, webPreferences: { webSecurity: false } });
  w.webContents.on('console-message', (e) => console.log('player:', e.message));
  await w.loadFile(path.join(__dirname, 'player.html'));
  await w.webContents.executeJavaScript('go()', true);
});
