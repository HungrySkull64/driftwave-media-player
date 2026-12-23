import soundcard as sc, numpy as np, warnings
warnings.filterwarnings('ignore')
print('T default speaker', sc.default_speaker())
for m in sc.all_microphones(include_loopback=True):
    try:
        with m.recorder(samplerate=48000) as r: d = r.record(numframes=48000)
        print('T wasapi', m.name, 'loopback' if m.isloopback else 'mic', 'peak %.5f' % np.abs(d).max())
    except Exception as e: print('T wasapi', m.name, m.isloopback, 'failed', e)
