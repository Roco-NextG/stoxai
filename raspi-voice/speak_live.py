import sys
import wave
from piper import PiperVoice

VOICE_PATH = "/home/raspi002/piper-voices/es_MX-claude-high.onnx"


def main():
    text = sys.argv[1]
    out_path = sys.argv[2]
    voice = PiperVoice.load(VOICE_PATH)
    with wave.open(out_path, "wb") as wav_file:
        voice.synthesize_wav(text, wav_file)


if __name__ == "__main__":
    main()
