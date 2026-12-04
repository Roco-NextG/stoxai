import os
import wave
from piper import PiperVoice

VOICE_PATH = "/home/raspi002/piper-voices/es_MX-claude-high.onnx"
OUT_DIR = "/home/raspi002/responses"

NUMEROS = ["uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez"]

RESPONSES = {}
for n in NUMEROS:
    RESPONSES[f"ventilador_{n}_on"] = f"Hecho, ventilador {n} encendido."
    RESPONSES[f"ventilador_{n}_off"] = f"Vale, ventilador {n} apagado."

RESPONSES.update({
    "todos_on": "Perfecto, todos los ventiladores encendidos.",
    "todos_off": "Perfecto, todos los ventiladores apagados.",
    "error_individual": "Uy, no pude conectar con Home Assistant. Inténtalo de nuevo.",
    "error_todos": "Uy, hubo un problema con los ventiladores. Inténtalo de nuevo.",
    "no_entendido": "No te he entendido bien. ¿Puedes repetirlo?",
    "libre_no_implementado": "Te escuché, pero todavía no sé responder preguntas de stock o equipos. Eso llega pronto.",
})

os.makedirs(OUT_DIR, exist_ok=True)
voice = PiperVoice.load(VOICE_PATH)

for key, text in RESPONSES.items():
    out_path = os.path.join(OUT_DIR, f"{key}.wav")
    with wave.open(out_path, "wb") as wav_file:
        voice.synthesize_wav(text, wav_file)
    print(f"generado: {out_path} <- {text!r}")

print("Listo, todas las respuestas pre-generadas.")
