const { app, BrowserWindow, session } = require('electron'); const path = require('path');
app.setPath('userData', path.join(app.getPath('temp'), 'variants'));
if (process.env.FEAT) app.commandLine.appendSwitch(process.env.FEAT.split('=')[0], process.env.FEAT.split('=').slice(1).join('='));
app.whenReady().then(async () => {
  let how = 'loopback';
  session.defaultSession.setDisplayMediaRequestHandler((r, cb) => cb({ video: r.frame, audio: how }));
  const w = new BrowserWindow({ width: 300, height: 200 }); await w.loadFile(path.join(__dirname, 'player.html'));
  const raw = 'echoCancellation:false,noiseSuppression:false,autoGainControl:false';
  for (const [n, h, a] of [['raw', 'loopback', `{${raw}}`], ['true', 'loopback', 'true'], ['restrict', 'loopback', `{${raw},restrictOwnAudio:true}`], ['allDevices', 'loopbackAllDevices', `{${raw}}`], ['withoutChrome', 'loopbackWithoutChrome', `{${raw}}`]]) {
    how = h;
    const r = await w.webContents.executeJavaScript(`Promise.race([navigator.mediaDevices.getDisplayMedia({video:true,audio:${a}}).then(async s=>{const l=await level(new MediaStream(s.getAudioTracks()));const t=JSON.stringify(s.getAudioTracks()[0].getSettings());s.getTracks().forEach(t=>t.stop());return l+' '+t}).catch(e=>e.name+' '+e.message),new Promise(r=>setTimeout(()=>r('timeout'),6000))])`, true);
    console.log('T variant', process.env.FEAT || '', n, r);
  }
  app.exit(0);
});
