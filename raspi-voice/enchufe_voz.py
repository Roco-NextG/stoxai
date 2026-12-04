import sys
sys.path.insert(0, "/home/raspi002/Whisplay/runtime")
import os
import json
import time
import wave
import subprocess
import threading
import random
import requests
import traceback
import numpy as np
from whisplay_client import create_whisplay_hardware
from PIL import Image, ImageDraw, ImageFont
from vosk import Model, KaldiRecognizer

# --- Configuracion Home Assistant (cargada desde ~/.env via systemd EnvironmentFile) ---
HA_URL = os.environ["HA_URL"]
HA_TOKEN = os.environ["HA_TOKEN"]

# --- Groq Whisper (STT en la nube para preguntas libres, fuera de los comandos de ventiladores) ---
GROQ_API_KEY = os.environ["GROQ_API_KEY"]
GROQ_STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions"

# --- Cerebro de voz (glab-api: Claude + tools sobre Stock/Equipos, via los webhooks de n8n ya existentes) ---
GLAB_VOICE_URL = os.environ["GLAB_VOICE_URL"]
GLAB_API_KEY = os.environ["GLAB_API_KEY"]
LIVE_TTS_PATH = "/tmp/live_reply.wav"

PLUGS = {
    "ventilador uno": "switch.wharehouse_fan1",
    "ventilador dos": "switch.wharehouse_fan2",
    "ventilador tres": "switch.wharehouse_fan03",
    "ventilador cuatro": "switch.wharehouse_fan04",
    "ventilador cinco": "switch.wharehouse_fan05",
    "ventilador seis": "switch.wharehouse_fan06",
    "ventilador siete": "switch.wharehouse_fan07",
    "ventilador ocho": "switch.wharehouse_fan08",
    "ventilador nueve": "switch.wharehouse_fan09",
    "ventilador diez": "switch.wharehouse_fan10",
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
    arr = np.asarray(image.convert("RGB"), dtype=np.uint16)
    r = (arr[:, :, 0] & 0xF8) << 8
    g = (arr[:, :, 1] & 0xFC) << 3
    b = arr[:, :, 2] >> 3
    value = (r | g | b).astype(">u2")
    return value.tobytes()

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

CAPTION_TOP = 200

def draw_caption(draw, width, text, color):
    """Encoge la fuente hasta que quepa todo; si ni al tamano minimo entra,
    trunca a lo que si entra y lo marca con '...' en vez de cortarlo fuera de pantalla."""
    if not text:
        return
    max_width = width - 16
    available_h = board.LCD_HEIGHT - CAPTION_TOP - 4

    font_size = 26
    best = None
    while font_size >= 11:
        font = get_font(font_size)
        lines = wrap_lines(draw, text, font, max_width)
        line_h = draw.textbbox((0, 0), "Ag", font=font)[3] + 5
        max_lines_fit = max(1, available_h // line_h)
        if len(lines) <= max_lines_fit:
            best = (font, lines, line_h)
            break
        font_size -= 2

    if best is None:
        font = get_font(11)
        line_h = draw.textbbox((0, 0), "Ag", font=font)[3] + 5
        max_lines_fit = max(1, available_h // line_h)
        lines = wrap_lines(draw, text, font, max_width)[:max_lines_fit]
        if lines:
            lines[-1] = lines[-1].rstrip() + "..."
        best = (font, lines, line_h)

    font, lines, line_h = best
    y = CAPTION_TOP
    for line in lines:
        lb = draw.textbbox((0, 0), line, font=font)
        tw = lb[2] - lb[0]
        draw.text(((width - tw) // 2, y), line, font=font, fill=color)
        y += line_h

def _draw_brow(draw, i, cx, cy, hw, hh, fg, state):
    """i: 0=ojo izquierdo (en pantalla), 1=ojo derecho. Da personalidad/asimetria por estado."""
    by = cy - hh - 16
    bw = hw * 0.9

    if state == "idle":
        draw.arc([cx - bw, by - 4, cx + bw, by + 14], start=205, end=335, fill=fg, width=5)
    elif state == "listening":
        draw.arc([cx - bw, by - 14, cx + bw, by + 4], start=200, end=340, fill=fg, width=6)
    elif state == "thinking":
        if i == 0:
            draw.arc([cx - bw, by - 20, cx + bw, by - 2], start=195, end=345, fill=fg, width=6)
        else:
            draw.line([cx - bw, by + 6, cx + bw, by + 2], fill=fg, width=6)
    elif state == "success":
        draw.arc([cx - bw, by - 18, cx + bw, by], start=200, end=340, fill=fg, width=6)
    elif state == "error":
        if i == 0:
            draw.line([cx - bw, by - 6, cx + bw, by + 10], fill=fg, width=6)
        else:
            draw.line([cx - bw, by + 10, cx + bw, by - 6], fill=fg, width=6)

def draw_face(state, caption="", eye_open=1.0, left_open=None, right_open=None,
              pupil_dx=0, pupil_dy=0, mouth_open=None, squash=1.0):
    """eye_open: 0 (cerrado/parpadeo) a 1 (abierto) - solo afecta idle.
    left_open/right_open: override por ojo (para guinos) - si None, usan eye_open.
    pupil_dx/dy: desplazamiento de la pupila en listening/thinking (animacion de mirada).
    mouth_open: None = sin boca, 0..1 = dibuja boca con esa apertura (animacion al hablar).
    squash: 1.0 normal, <1 aplastado, >1 estirado - para el rebote de "aterrizaje" al llegar a un estado."""
    width, height = board.LCD_WIDTH, board.LCD_HEIGHT
    bg = EYE_BG[state]
    fg = (235, 245, 255)
    image = Image.new("RGB", (width, height), bg)
    draw = ImageDraw.Draw(image)
    (lx, ly), (rx, ry) = eye_centers(width)
    eye_opens = [left_open if left_open is not None else eye_open,
                 right_open if right_open is not None else eye_open]

    for i, (cx, cy) in enumerate([(lx, ly), (rx, ry)]):
        hw, hh = EYE_W // 2, max(4, int(EYE_H // 2 * squash))
        box = [cx - hw, cy - hh, cx + hw, cy + hh]

        if state == "idle":
            open_h = max(2, int(hh * 0.55 * eye_opens[i]))
            flat = [cx - hw, cy - open_h, cx + hw, cy + open_h]
            draw.rounded_rectangle(flat, radius=max(2, open_h), fill=fg)
        elif state in ("listening", "thinking"):
            draw.ellipse(box, fill=fg)
            pr = 10
            pcx = cx + pupil_dx
            pcy = cy + pupil_dy
            draw.ellipse([pcx - pr, pcy - pr, pcx + pr, pcy + pr], fill=(20, 30, 40))
        elif state == "success":
            draw.arc([cx - hw, cy - hh, cx + hw, cy + hh], start=200, end=340, fill=fg, width=14)
        elif state == "error":
            draw.line([cx - hw * 0.7, cy - hh * 0.6, cx + hw * 0.7, cy + hh * 0.6], fill=fg, width=12)
            draw.line([cx - hw * 0.7, cy + hh * 0.6, cx + hw * 0.7, cy - hh * 0.6], fill=fg, width=12)

        _draw_brow(draw, i, cx, cy, hw, hh, fg, state)

    if mouth_open is not None:
        cx = width // 2
        mw = 46
        mh = max(4, int(34 * mouth_open))
        my = EYE_CY + EYE_H // 2 + 26
        draw.rounded_rectangle([cx - mw // 2, my - mh // 2, cx + mw // 2, my + mh // 2],
                                radius=max(2, mh // 2), fill=fg)

    draw_caption(draw, width, caption, fg if state != "idle" else (180, 195, 220))
    board.draw_image(0, 0, width, height, rgb565_bytes(image))

def _squash_land(state, caption, **kwargs):
    """Rebote rapido (aplastar-estirar-asentar) al llegar a un estado nuevo, ~0.3s."""
    for s in (0.6, 1.18, 0.92, 1.0):
        draw_face(state, caption, squash=s, **kwargs)
        time.sleep(0.07)

# --- Animacion en segundo plano (parpadeo en idle, boca al hablar) ---
_anim_stop = threading.Event()
_anim_thread = None

def _run_animation(worker):
    global _anim_thread
    _anim_stop.clear()
    _anim_thread = threading.Thread(target=worker, daemon=True)
    _anim_thread.start()

def _stop_animation():
    _anim_stop.set()
    if _anim_thread is not None:
        _anim_thread.join(timeout=1)

def _idle_blink_worker():
    while not _anim_stop.is_set():
        draw_face("idle", "GEZE", eye_open=1.0)
        if _anim_stop.wait(random.uniform(1.8, 2.2)):
            break
        if random.random() < 0.12:
            # guino: un solo ojo (al azar) se cierra, el otro se queda abierto
            if random.random() < 0.5:
                draw_face("idle", "GEZE", left_open=0.05, right_open=1.0)
            else:
                draw_face("idle", "GEZE", left_open=1.0, right_open=0.05)
        else:
            draw_face("idle", "GEZE", eye_open=0.05)
        if _anim_stop.wait(0.18):
            break

_led_stop = threading.Event()
_led_thread = None

def _led_breathe_worker():
    t = 0.0
    while not _led_stop.is_set():
        phase = t % 1.0  # 1 Hz, como el pulso de antena de la referencia
        level = int(10 + 50 * (1 - abs(phase - 0.5) * 2))
        board.set_rgb(0, 0, level)
        t += 0.05
        if _led_stop.wait(0.05):
            break

def _start_led_breathe():
    global _led_thread
    _led_stop.clear()
    _led_thread = threading.Thread(target=_led_breathe_worker, daemon=True)
    _led_thread.start()

def _stop_led_breathe():
    _led_stop.set()
    if _led_thread is not None:
        _led_thread.join(timeout=1)

def draw_idle():
    _stop_animation()
    _run_animation(_idle_blink_worker)
    _start_led_breathe()

def _listening_pulse_worker():
    offsets = [(-6, 0), (0, -4), (6, 0), (0, 4)]
    i = 0
    while not _anim_stop.is_set():
        dx, dy = offsets[i % len(offsets)]
        draw_face("listening", "Escuchando...", pupil_dx=dx, pupil_dy=dy)
        i += 1
        if _anim_stop.wait(0.35):
            break

def draw_listening():
    _stop_animation()
    _stop_led_breathe()
    _squash_land("listening", "Escuchando...")
    _run_animation(_listening_pulse_worker)

def draw_thinking():
    # reservado para cuando la respuesta tarde (p.ej. ida y vuelta a la nube en Fase 3)
    _stop_animation()
    _stop_led_breathe()
    _squash_land("thinking", "Pensando...", pupil_dy=-14)

def draw_result(text, ok=True):
    _stop_animation()
    _stop_led_breathe()
    state = "success" if ok else "error"
    _squash_land(state, text.upper())

def _talking_worker(state, caption):
    mouths = [0.0, 0.35, 0.8, 0.4, 0.9, 0.2]
    i = 0
    while not _anim_stop.is_set():
        draw_face(state, caption, mouth_open=mouths[i % len(mouths)])
        i += 1
        if _anim_stop.wait(0.12):
            break

def draw_talking(ok, caption):
    _stop_animation()
    _run_animation(lambda: _talking_worker("success" if ok else "error", caption))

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

def parse_fan_command(text):
    """Busca un comando de ventilador (target + accion) en texto libre, tolerando palabras
    de relleno y ambos ordenes. Devuelve (target, turn_on) o (None, None) si no encaja."""
    words = [w for w in text.lower().split() if w != "[unk]" and w not in FILLER_WORDS]
    if not words:
        return None, None

    turn_on = None
    if words[0] in ON_WORDS + OFF_WORDS:
        turn_on = words[0] in ON_WORDS
        rest = words[1:]
    elif words[-1] in ON_WORDS + OFF_WORDS:
        turn_on = words[-1] in ON_WORDS
        rest = words[:-1]
    else:
        return None, None

    target = " ".join(rest)
    if target == "todos":
        return "todos", turn_on
    if target in PLUGS:
        return target, turn_on
    return None, None

def recognize_free_form(wav_path):
    """Transcripcion libre con Groq Whisper, para lo que no sea un comando de ventilador."""
    try:
        with open(wav_path, "rb") as f:
            files = {"file": (os.path.basename(wav_path), f, "audio/wav")}
            data = {"model": "whisper-large-v3-turbo", "language": "es", "response_format": "json"}
            headers = {"Authorization": f"Bearer {GROQ_API_KEY}"}
            r = requests.post(GROQ_STT_URL, headers=headers, files=files, data=data, timeout=15)
        if r.status_code == 200:
            return r.json().get("text", "").strip()
        print(f"Groq STT error: status={r.status_code} body={r.text[:200]}")
    except Exception as e:
        print("Error llamando a Groq:", e)
    return ""

def query_voice_brain(text):
    """Pregunta/accion de Stock o Equipos: Claude+tools en glab-api, sobre los webhooks de n8n
    ya existentes (los mismos que usa el bot de Telegram) y la Postgres de equipos/calibraciones."""
    try:
        r = requests.post(
            GLAB_VOICE_URL,
            headers={"x-api-key": GLAB_API_KEY, "Content-Type": "application/json"},
            json={"text": text},
            timeout=25
        )
        if r.status_code == 200:
            return r.json().get("reply", "No tengo una respuesta para eso."), True
        print(f"voice-brain error: status={r.status_code} body={r.text[:200]}")
    except Exception as e:
        print("Error llamando al asistente de stock/equipos:", e)
    return None, False

# --- Voz (confirmacion, pre-generada con generate_responses.py) ---
def speak(response_key, ok=True, caption=""):
    wav_path = os.path.join(RESPONSES_DIR, f"{response_key}.wav")
    draw_talking(ok, caption)
    proc = subprocess.Popen(["paplay", "--device=alsa_output.platform-sound.stereo-fallback", wav_path])
    proc.wait()
    _stop_animation()
    draw_result(caption, ok=ok)

def speak_dynamic(text):
    """Como speak(), pero sintetizando el texto en el momento (no hay audio pregrabado posible
    para una respuesta libre de Claude). Usa un proceso aparte para no cargar el modelo de Piper
    en el servicio principal (RAM muy ajustada en esta Pi).
    La respuesta ya es valida (vino del cerebro de Stock/Equipos) aunque la voz falle - por eso
    siempre se muestra en pantalla como exito, la voz es solo un extra si da tiempo."""
    audio_ok = True
    try:
        subprocess.run(
            ["python3", "/home/raspi002/speak_live.py", text, LIVE_TTS_PATH],
            timeout=45, check=True, capture_output=True
        )
    except subprocess.TimeoutExpired:
        print("Sintesis de voz en vivo tardo demasiado (>45s), se muestra solo en pantalla")
        audio_ok = False
    except Exception as e:
        stderr = e.stderr.decode(errors="replace")[:300] if getattr(e, "stderr", None) else ""
        print("Error sintetizando voz en vivo:", e, stderr)
        audio_ok = False

    draw_talking(True, text)
    if audio_ok:
        proc = subprocess.Popen(["paplay", "--device=alsa_output.platform-sound.stereo-fallback", LIVE_TTS_PATH])
        proc.wait()
    else:
        time.sleep(2)
    _stop_animation()
    draw_result(text, ok=True)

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

def execute_fan_command(target, turn_on):
    if target == "todos":
        results = {name: call_ha(entity_id, turn_on) for name, entity_id in PLUGS.items()}
        ok = all(results.values())
        estado = "encendidos" if turn_on else "apagados"
        if ok:
            board.set_rgb(0, 255, 0)
            speak("todos_on" if turn_on else "todos_off", ok=True, caption=f"todos {estado}")
        else:
            board.set_rgb(255, 120, 0)
            speak("error_todos", ok=False, caption="error HA")
    else:
        ok = call_ha(PLUGS[target], turn_on)
        estado = "encendido" if turn_on else "apagado"
        if ok:
            board.set_rgb(0, 255, 0)
            speak(f"{target.replace(' ', '_')}_{'on' if turn_on else 'off'}", ok=True, caption=f"{target} {estado}")
        else:
            board.set_rgb(255, 120, 0)
            speak("error_individual", ok=False, caption="error HA")

# --- Flujo principal al pulsar boton ---
def on_button_press():
    try:
        draw_listening()
        board.set_rgb(0, 150, 255)

        record_audio()
        text = recognize_command()
        print("Reconocido:", repr(text))

        target, turn_on = parse_fan_command(text)

        if target is not None:
            execute_fan_command(target, turn_on)
        else:
            draw_thinking()
            free_text = recognize_free_form(REC_WAV)
            if free_text:
                print("Libre (Groq):", repr(free_text))
                # Vosk a veces garabatea un comando de ventilador real - si Groq lo
                # transcribio mas claro, dale una segunda oportunidad antes de mandarlo
                # al cerebro de Stock/Equipos (que no sabe nada de ventiladores).
                target2, turn_on2 = parse_fan_command(free_text)
                if target2 is not None:
                    execute_fan_command(target2, turn_on2)
                else:
                    reply, ok = query_voice_brain(free_text)
                    if ok:
                        board.set_rgb(0, 180, 255)
                        speak_dynamic(reply)
                    else:
                        board.set_rgb(255, 120, 0)
                        speak("error_voice_brain", ok=False, caption="error de conexion")
            else:
                board.set_rgb(255, 0, 0)
                speak("no_entendido", ok=False, caption="no entendido")

        time.sleep(2)
        draw_idle()  # tambien retoma el pulso del LED (respiracion ~1Hz)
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
    _stop_animation()
    _stop_led_breathe()
    board.cleanup()
