import sys
sys.path.insert(0, "/home/raspi002/Whisplay/runtime")
import os
import json
import time
import wave
import subprocess
import requests
import traceback
from whisplay_client import create_whisplay_hardware
from PIL import Image, ImageDraw, ImageFont
from vosk import Model, KaldiRecognizer

# --- Configuracion Home Assistant (cargada desde ~/.env via systemd EnvironmentFile) ---
HA_URL = os.environ["HA_URL"]
HA_TOKEN = os.environ["HA_TOKEN"]

PLUGS = {
    "ventilador uno": "switch.wharehouse_fan1",
    "ventilador dos": "switch.wharehouse_fan2",
}

ON_WORDS = ("encender", "enciende", "prender")
OFF_WORDS = ("apagar", "apaga")

ha_headers = {
    "Authorization": f"Bearer {HA_TOKEN}",
    "Content-Type": "application/json",
}
# --- Audio ---
PULSE_SOURCE = "alsa_input.platform-sound.stereo-fallback"
PULSE_SINK = "alsa_output.platform-sound.stereo-fallback"
REC_WAV = "/tmp/rec.wav"
RECORD_SECONDS = 4
SAMPLE_RATE = 16000

MODEL_PATH = "/home/raspi002/vosk-model-es"
model = Model(MODEL_PATH)
RESPONSES_DIR = "/home/raspi002/responses"

FILLER_WORDS = {"los", "las", "el", "la", "ventiladores"}

def build_grammar():
    phrases = []
    targets = list(PLUGS.keys()) + ["todos"]
    for action in ON_WORDS + OFF_WORDS:
        for target in targets:
            phrases.append(f"{target} {action}")
            phrases.append(f"{action} {target}")
    phrases.append("[unk]")
    return json.dumps(phrases)

GRAMMAR = build_grammar()

# --- Fuentes / pantalla ---
def get_font(size=40):
    try:
        return ImageFont.truetype(
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", size
        )
    except Exception:
        return ImageFont.load_default()

def rgb565_bytes(image):
    rgb = image.convert("RGB")
    output = bytearray()
    for y in range(rgb.height):
        for x in range(rgb.width):
            r, g, b = rgb.getpixel((x, y))
            value = ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)
            output.append((value >> 8) & 0xFF)
            output.append(value & 0xFF)
    return bytes(output)

def wrap_lines(draw, text, font, max_width):
    words = text.split()
    lines = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        w = draw.textbbox((0, 0), candidate, font=font)[2]
        if w <= max_width or not current:
            current = candidate
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines

# --- Avatar (ojos con expresion segun el estado) ---
EYE_W, EYE_H = 56, 70
EYE_GAP = 26
EYE_CY = 110  # deja espacio debajo para el texto de estado

EYE_BG = {
    "idle": (10, 25, 60),
    "listening": (0, 110, 200),
    "thinking": (120, 70, 0),
    "success": (0, 120, 40),
    "error": (150, 20, 20),
}

def eye_centers(width):
    cx = width // 2
    return (cx - EYE_GAP // 2 - EYE_W // 2, EYE_CY), (cx + EYE_GAP // 2 + EYE_W // 2, EYE_CY)

def draw_caption(draw, width, text, color):
    if not text:
        return
    font = get_font(26)
    bbox = draw.textbbox((0, 0), text, font=font)
    lines = wrap_lines(draw, text, font, width - 24) if bbox[2] - bbox[0] > width - 24 else [text]
    y = 210
    for line in lines[:2]:
        lb = draw.textbbox((0, 0), line, font=font)
        tw = lb[2] - lb[0]
        draw.text(((width - tw) // 2, y), line, font=font, fill=color)
        y += (lb[3] - lb[1]) + 6

def draw_face(state, caption=""):
    width, height = board.LCD_WIDTH, board.LCD_HEIGHT
    bg = EYE_BG[state]
    fg = (235, 245, 255)
    image = Image.new("RGB", (width, height), bg)
    draw = ImageDraw.Draw(image)
    (lx, ly), (rx, ry) = eye_centers(width)

    for (cx, cy) in [(lx, ly), (rx, ry)]:
        hw, hh = EYE_W // 2, EYE_H // 2
        box = [cx - hw, cy - hh, cx + hw, cy + hh]

        if state == "idle":
            flat = [cx - hw, cy - hh // 3, cx + hw, cy + hh // 3]
            draw.rounded_rectangle(flat, radius=hh // 3, fill=fg)
        elif state == "listening":
            draw.ellipse(box, fill=fg)
            pr = 10
            draw.ellipse([cx - pr, cy - pr, cx + pr, cy + pr], fill=(20, 30, 40))
        elif state == "thinking":
            draw.ellipse(box, fill=fg)
            pr = 10
            poff = -hh // 2 + pr + 4
            draw.ellipse([cx - pr, cy + poff - pr, cx + pr, cy + poff + pr], fill=(20, 30, 40))
        elif state == "success":
            draw.arc([cx - hw, cy - hh, cx + hw, cy + hh], start=200, end=340, fill=fg, width=14)
        elif state == "error":
            draw.line([cx - hw * 0.7, cy - hh * 0.6, cx + hw * 0.7, cy + hh * 0.6], fill=fg, width=12)
            draw.line([cx - hw * 0.7, cy + hh * 0.6, cx + hw * 0.7, cy - hh * 0.6], fill=fg, width=12)

    draw_caption(draw, width, caption, fg if state != "idle" else (180, 195, 220))
    board.draw_image(0, 0, width, height, rgb565_bytes(image))

def draw_idle():
    draw_face("idle", "GEZE")

def draw_listening():
    draw_face("listening", "Escuchando...")

def draw_thinking():
    # reservado para cuando la respuesta tarde (p.ej. ida y vuelta a la nube en Fase 3)
    draw_face("thinking", "Pensando...")

def draw_result(text, ok=True):
    draw_face("success" if ok else "error", text.upper())

# --- Grabacion y reconocimiento ---
def record_audio():
    subprocess.run([
        "timeout", str(RECORD_SECONDS),
        "parecord",
        "--device=" + PULSE_SOURCE,
        "--channels=1",
        "--rate=" + str(SAMPLE_RATE),
        "--file-format=wav",
        REC_WAV
    ])

def recognize_command():
    rec = KaldiRecognizer(model, SAMPLE_RATE, GRAMMAR)
    wf = wave.open(REC_WAV, "rb")
    while True:
        data = wf.readframes(4000)
        if len(data) == 0:
            break
        rec.AcceptWaveform(data)
    result = json.loads(rec.FinalResult())
    return result.get("text", "").strip()

# --- Voz (confirmacion, pre-generada con generate_responses.py) ---
def speak(response_key):
    wav_path = os.path.join(RESPONSES_DIR, f"{response_key}.wav")
    subprocess.run(["paplay", "--device=alsa_output.platform-sound.stereo-fallback", wav_path])

# --- Home Assistant ---
def call_ha(entity_id, turn_on):
    service = "turn_on" if turn_on else "turn_off"
    url = f"{HA_URL}/api/services/switch/{service}"
    try:
        r = requests.post(url, headers=ha_headers, json={"entity_id": entity_id}, timeout=5)
        print(f"HA respuesta: status={r.status_code} body={r.text[:200]}")
        return r.status_code == 200
    except Exception as e:
        print("Error llamando a Home Assistant:", e)
        return False

# --- Flujo principal al pulsar boton ---
def on_button_press():
    try:
        draw_listening()
        board.set_rgb(0, 150, 255)

        record_audio()
        text = recognize_command()
        print("Reconocido:", repr(text))

        words = [w for w in text.split() if w != "[unk]" and w not in FILLER_WORDS]

        turn_on = None
        if words and words[0] in ON_WORDS + OFF_WORDS:
            turn_on = words[0] in ON_WORDS
            target = " ".join(words[1:])
        elif words and words[-1] in ON_WORDS + OFF_WORDS:
            turn_on = words[-1] in ON_WORDS
            target = " ".join(words[:-1])
        else:
            target = ""

        if target == "todos" and turn_on is not None:
            results = {}
            for name, entity_id in PLUGS.items():
                results[name] = call_ha(entity_id, turn_on)
            ok = all(results.values())
            estado = "encendidos" if turn_on else "apagados"
            if ok:
                board.set_rgb(0, 255, 0)
                draw_result(f"todos {estado}", ok=True)
                speak("todos_on" if turn_on else "todos_off")
            else:
                board.set_rgb(255, 120, 0)
                draw_result("error HA", ok=False)
                speak("error_todos")
        elif target in PLUGS and turn_on is not None:
            ok = call_ha(PLUGS[target], turn_on)
            estado = "encendido" if turn_on else "apagado"
            if ok:
                board.set_rgb(0, 255, 0)
                draw_result(f"{target} {estado}", ok=True)
                speak(f"{target.replace(' ', '_')}_{'on' if turn_on else 'off'}")
            else:
                board.set_rgb(255, 120, 0)
                draw_result("error HA", ok=False)
                speak("error_individual")
        else:
            board.set_rgb(255, 0, 0)
            draw_result("no entendido", ok=False)
            speak("no_entendido")

        time.sleep(2)
        draw_idle()
        board.set_rgb(0, 0, 0)
    except Exception:
        print("=== ERROR EN on_button_press ===")
        traceback.print_exc()

def on_button_release():
    pass

board = create_whisplay_hardware(app_id=os.getenv("WHISPLAY_APP_ID", "enchufe-voz"))
board.set_backlight(70)
board.on_button_press(on_button_press)
board.on_button_release(on_button_release)

draw_idle()

print("Listo. Pulsa el boton y di un comando, ej: 'ventilador uno encender'")

try:
    while True:
        time.sleep(0.5)
except KeyboardInterrupt:
    pass
finally:
    board.cleanup()
