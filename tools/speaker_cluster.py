# Groups the speech of a clip by voice. usage: speaker_cluster.py <16k mono wav> <segments.json> <out.json> [profile.json]
# segments.json: [[start, end], ...] seconds. Each segment gets a voice fingerprint (SpeechBrain ECAPA); segments whose fingerprints
# are close (cosine >= 0.55) are one speaker. Long segments make the groups, short ones (< 0.8 s, too little sound to trust) join the nearest.
# profile.json (optional): {"center": [...]}, the saved voice of the streamer: the group closest to it (cosine >= 0.5) is the streamer.
# out.json: { segments: [{start, end, cluster}], centers: [[...]], seconds: [...], streamer: index or null, by: "profile" | "largest" }
import json, os, sys
import numpy as np
import soundfile as sf
import torch
from speechbrain.inference.speaker import EncoderClassifier

wav, segs_file, out = sys.argv[1:4]
profile = json.load(open(sys.argv[4])) if len(sys.argv) > 4 and os.path.exists(sys.argv[4]) else None
data, rate = sf.read(wav, dtype='float32')
segs = json.load(open(segs_file))
model = EncoderClassifier.from_hparams(source='speechbrain/spkrec-ecapa-voxceleb', savedir=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'models', 'speaker', 'ecapa'), run_opts={'device': 'cpu'})
emb = []
for a, b in segs:
    x = torch.tensor(data[int(a * rate):int(b * rate)]).unsqueeze(0)
    emb.append(model.encode_batch(x).squeeze().detach().numpy())
E = np.array(emb); E = E / np.linalg.norm(E, axis=1, keepdims=True)
order = sorted(range(len(segs)), key=lambda i: -(segs[i][1] - segs[i][0]))
centers, labels = [], [0] * len(segs)
for i in order:
    e = E[i]; long = segs[i][1] - segs[i][0] >= 0.8
    sims = [float(e @ c) for c in centers]
    if sims and (max(sims) >= 0.55 or not long):
        k = int(np.argmax(sims)); labels[i] = k
        if long: centers[k] = centers[k] + e; centers[k] /= np.linalg.norm(centers[k])
    else:
        centers.append(e.copy()); labels[i] = len(centers) - 1
seconds = [0.0] * len(centers)
for (a, b), k in zip(segs, labels): seconds[k] += b - a
streamer, by = None, 'largest'
if centers:
    streamer = int(np.argmax(seconds))
    if profile:
        p = np.array(profile['center'], dtype='float32'); p /= np.linalg.norm(p)
        sims = [float(c @ p) for c in centers]
        if max(sims) >= 0.5: streamer, by = int(np.argmax(sims)), 'profile'
json.dump({'segments': [{'start': a, 'end': b, 'cluster': int(k)} for (a, b), k in zip(segs, labels)], 'centers': [c.tolist() for c in centers],
           'seconds': seconds, 'streamer': streamer, 'by': by}, open(out, 'w'))
print('speakers found:', len(centers))
