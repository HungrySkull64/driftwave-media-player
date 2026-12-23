const r = 44100, n = r * 240, b = Buffer.alloc(44 + n * 2);
b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
b.writeUInt32LE(r, 24); b.writeUInt32LE(r * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) { const t = i / r, p = t % 0.5; b.writeInt16LE(Math.round(9000 * Math.sin(2 * Math.PI * 55 * p) * Math.exp(-p * 9) + 1500 * Math.sin(2 * Math.PI * 440 * t)), 44 + i * 2); }
require('fs').writeFileSync('beat.wav', b);
