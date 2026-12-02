# Reads a text file aloud with Kokoro (an open speech model that runs on this Mac) and writes a wav file.
# usage: kokoro_say.py <model.onnx> <voices.bin> <text file> <voice> <speed> <out.wav>
# usage: kokoro_say.py <model.onnx> <voices.bin> --list
import sys
import soundfile as sf
from kokoro_onnx import Kokoro

if sys.argv[3] == '--list':
    print('\n'.join(sorted(Kokoro(sys.argv[1], sys.argv[2]).get_voices())))
    sys.exit(0)
model, voices, textfile, voice, speed, out = sys.argv[1:7]
text = open(textfile, encoding='utf-8').read()
samples, rate = Kokoro(model, voices).create(text, voice=voice, speed=float(speed), lang='en-gb' if voice.startswith('b') else 'en-us')
sf.write(out, samples, rate)
