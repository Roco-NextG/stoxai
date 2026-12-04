# Agente de voz (Raspberry Pi 3A+ + Whisplay HAT)

Scripts que corren en la Raspberry Pi `raspi002` (`172.20.0.132` en la red de la oficina, hostname `raspi002`, usuario SSH `raspi002`). Antes vivian solo en el dispositivo, sin versionar; se trajeron aqui el 2026-12-04.

## Que hace cada script

- **`enchufe_voz.py`** — servicio principal (`systemd/enchufe.service`). Reconocimiento de voz en español (Vosk, gramatica cerrada) para los 10 ventiladores reales (`wharehouse_fan1`..`fan10`); si no coincide, transcribe la misma grabacion con **Groq Whisper** (STT en la nube) y la manda al endpoint `POST /api/voice/query` de `glab-api` (Claude + tools sobre Stock/Equipos, ver abajo). Respuestas habladas pregrabadas (Piper) para los comandos de ventilador; para las respuestas de Stock/Equipos (texto dinamico, no se puede pregrabar) sintetiza en el momento llamando a `speak_live.py` como proceso aparte. Pantalla Whisplay con avatar de ojos animado: parpadeo (~2s, con guiños asimetricos ocasionales), cejas con personalidad por estado (incluye asimetria en "pensando"), boca animada al hablar, rebote de "aterrizaje" (squash/stretch) al cambiar de estado, y el LED RGB respirando (~1Hz) en reposo. Controla los ventiladores del almacen llamando directo a Home Assistant.
- **`speak_live.py`** — invocado por `enchufe_voz.py` para sintetizar texto dinamico (respuestas de Claude) en un proceso separado, para no mantener el modelo de Piper cargado en el servicio principal (RAM muy ajustada: cargarlo toma ~12-20s bajo carga real, pero evita sumar ~100MB permanentes al proceso principal). Timeout de 45s. Si la sintesis falla o tarda demasiado, la respuesta igual se muestra en pantalla (es valida, vino de Claude) solo que sin audio. Esto hace que las respuestas de Stock/Equipos tarden ~20-35s en total (Groq + Claude + carga de Piper) — se podria acelerar mas adelante si se consigue mas RAM para esta Pi.
- **`netlify_poll.py`** — servicio (`systemd/netlify-poll.service`). Hace polling cada 3s contra las Netlify Functions de "Fans" (`/api/heartbeat`, `/api/get-command`, `/api/ack-command`) para que el panel web pueda ver el estado real de la Pi y encender/apagar ventiladores desde el navegador. Estaba escrito pero nunca corria como servicio — se reactivo en esta fase.
- **`generate_responses.py`** — utilidad manual (no es un servicio). Pre-genera los `.wav` de las respuestas habladas con Piper (voz `es_MX-claude-high`) para que `enchufe_voz.py` no tenga que sintetizar en vivo (elimina el delay). Correr de nuevo solo si se agregan/cambian frases.
- **`find_plugs.py`** — utilidad manual de descubrimiento de enchufes Sonoff en la red local (mDNS `_ewelink._tcp`).
- **`get_devicekey.py`** — utilidad manual: login a la cuenta eWeLink para listar `deviceid`/`devicekey` de los enchufes. Requiere las variables `EWELINK_*` del `.env`.

## Variables de entorno

Ningun script tiene secretos hardcodeados — todos leen de `~/.env` en la Pi (ver `.env.example` aqui). Los servicios systemd cargan ese archivo via `EnvironmentFile=`.

## Desplegar un cambio

```bash
scp raspi-voice/enchufe_voz.py raspi002@172.20.0.132:~/enchufe_voz.py
ssh -t raspi002@172.20.0.132 'sudo systemctl restart enchufe.service'
```

Igual para `netlify_poll.py` con `netlify-poll.service`.

## Instalar los servicios por primera vez en una Pi nueva

```bash
scp raspi-voice/systemd/*.service <pi>:/tmp/
ssh -t <pi> 'sudo cp /tmp/*.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now enchufe.service netlify-poll.service'
```

## El "cerebro" de Stock/Equipos (glab-api, sin n8n)

Las preguntas libres (lo que no es un comando de ventilador) NO pasan por el webhook "StoxAI - Voice Agent" de n8n que planeamos originalmente (eso sigue bloqueado por falta de acceso a n8n). En su lugar, `POST /api/voice/query` en `glab-api` ([glab-api/routes/voice.js](../glab-api/routes/voice.js)) hace Claude + tool-use directamente contra:
- Los **webhooks de n8n que ya existian y ya funcionan** (`webhook/api_stock`, `api_add_stock`, `api_delete_stock`) — los mismos que usan el frontend y el bot de Telegram, sin tocar nada dentro de n8n.
- La **Postgres de equipos/calibraciones directamente**, reusando el mismo `pool` que ya tiene `glab-api` (sin pasar por n8n para eso).

Esto evita depender del acceso al editor de n8n para tener Stock y Equipos funcionando por voz.

## Pendiente (ver tambien seccion 9 del README principal)

- Reusar la logica real de Claude+tools del bot de Telegram (el workflow de n8n) en vez de la version propia en `glab-api` — util si/cuando se consiga acceso a n8n, para no mantener dos "cerebros" distintos.
- Ampliar las tools de `voice.js` (alta de equipos por voz, mas acciones de calibracion).
- Acelerar `speak_live.py` (ahora mismo ~20-35s por respuesta dinamica) si se consigue mas RAM para la Pi, o explorando TTS en la nube cuando haya una voz en español decente disponible (Groq no tiene todavia).
- Soportar mas de un comando de ventilador por pulsacion de boton (hoy solo entiende uno a la vez; un pedido compuesto como "enciende el 7 y el 2" no se reconoce).
- Avatar: sincronizar la boca con el volumen real del audio (hoy es un patron fijo), y transiciones mas suaves entre frames.
- Reproduccion de canciones (baja prioridad).
- Revisar footprint de memoria (la Pi tiene 415MB RAM, muy ajustado con los dos servicios corriendo).
