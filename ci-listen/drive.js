const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'), path = require('path');
app.setPath('userData', path.join(app.getPath('temp'), 'dwtest'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (...a) => console.log('T', ...a);
app.whenReady().then(async () => {
  await wait(4000);
  const w = BrowserWindow.getAllWindows()[0], wc = w.webContents;
  wc.on('console-message', (e) => { if (/error|warn/i.test(e.level)) out('CONSOLE', e.message); });
  const js = (c) => wc.executeJavaScript(c).catch((e) => 'ERR ' + e.message);
  const cmd = (c, v) => js(`${c}`).then(() => wait(1500));
  const st = async (l) => out(l, await js(`JSON.stringify({pcOn, name:pcTrack?.name, artist:pcTrack?.tags.artist, album:pcTrack?.tags.album, app:pcTrack?.app, playing:pcTrack?.playing, pic:(pcTrack?.tags.picture||'').length, thumb:els.thumb.naturalWidth, cur:els.cur.textContent, dur:els.dur.textContent, canSeek:pcTrack?.canSeek})`));
  const shot = async (n) => fs.writeFileSync(`shot-${n}.png`, (await wc.capturePage()).toPNG());
  const lv = `(async()=>{if(!pcAnalyser)return 'none';const a=[];const b=new Uint8Array(1024);for(let i=0;i<30;i++){pcAnalyser.getByteFrequencyData(b);a.push(Math.max(...b.slice(1,8)));await new Promise(r=>setTimeout(r,50))}return Math.min(...a)+'..'+Math.max(...a)+' lvl '+pcLevelDb?.toFixed(1)})()`;
  await js(`document.getElementById('defCard').classList.add('hidden')`);
  out('can', await js('pcCan'), 'button shown', await js(`!pcBtn.classList.contains('hidden')`));
  const t0 = Date.now();
  await js('pcBtn.click()'); await wait(300);
  while (Date.now() - t0 < 15000 && await js('!pcOn || pcTrack===PC_IDLE')) await wait(100);
  out('first song info after', Date.now() - t0, 'ms; toast:', await js('els.visName.textContent'));
  await wait(2500); await st('on'); out('sound', await js(lv)); await shot('full');
  await cmd('next()'); await wait(1500); await st('next');
  await cmd('prev()'); await st('prev');
  await cmd('pcSeek(60)'); await st('seek60');
  await cmd('togglePlay()'); await st('pause'); out('sound', await js(lv));
  await cmd('togglePlay()'); await st('play');
  await js('toggleMini()'); await wait(1500); await shot('mini'); await js('toggleMini()'); await wait(800);
  const { execFileSync } = require('child_process');
  const ps = () => execFileSync('tasklist', ['/FI', 'IMAGENAME eq powershell.exe', '/FO', 'CSV', '/NH']).toString().trim();
  out('helper', ps());
  // Our own song: is Driftwave left out of what the PC plays?
  await js(`stopListening()`); await wait(1500); out('helper after stop', ps());
  await js(`addTracks([{file:null,filename:'beat.wav',name:'own',url:${JSON.stringify(require('url').pathToFileURL(path.resolve('beat.wav')).href)}}],true)`); await wait(2000);
  const spawnList = `[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]; Add-Type -AssemblyName System.Runtime.WindowsRuntime; $a=[WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'}|select -First 1; $t=$a.MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]).Invoke($null,@([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync())); $t.Wait(); $t.Result.GetSessions()|%{$_.SourceAppUserModelId}`;
  try { out('sessions', execFileSync('powershell', ['-NoProfile', '-Command', spawnList]).toString().trim().split(/\s*\n/).join(' | ')); } catch (e) { out('sessions failed', e.message.slice(0, 300)); }
  await js('pcBtn.click()'); await wait(4000); await st('again');
  try { out(fs.readFileSync(path.join(app.getPath('userData'), 'startup.log'), 'utf8').split('\n').filter((l) => /Listen/.test(l)).join('\n')); } catch {}
  app.quit(); setTimeout(() => app.exit(0), 5000);
});
