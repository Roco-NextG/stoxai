# Agente de voz (Raspberry Pi 3A+ + Whisplay HAT)

Scripts que corren en la Raspberry Pi `raspi002` (`172.20.0.132` en la red de la oficina, hostname `raspi002`, usuario SSH `raspi002`). Antes vivian solo en el dispositivo, sin versionar; se trajeron aqui el 2026-12-04.

## Que hace cada script

- **`enchufe_voz.py`** — servicio principal (`systemd/enchufe.service`). Reconocimiento de voz en español (Vosk, gramatica cerrada) para comandos de ventiladores; si no coincide, transcribe la misma grabacion con **Groq Whisper** (STT en la nube) y lo muestra/dice (todavia sin responder preguntas reales de Stock/Equipos — eso depende del webhook de n8n, Fase 2-4). Respuestas habladas pregrabadas (Piper) para lo ya soportado. Pantalla Whisplay con avatar de ojos animado: parpadeo (~2s, con guiños asimetricos ocasionales), cejas con personalidad por estado (incluye asimetria en "pensando"), boca animada al hablar, rebote de "aterrizaje" (squash/stretch) al cambiar de estado, y el LED RGB respirando (~1Hz) en reposo. Controla los ventiladores del almacen llamando directo a Home Assistant.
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

## Pendiente (ver tambien seccion 9 del README principal)

- Fase 2-4: webhook "StoxAI - Voice Agent" en n8n (reusa la logica Claude+tools del bot de Telegram) para que la transcripcion libre (ya funcionando via Groq) de verdad responda preguntas de Stock/Equipos en vez del mensaje placeholder actual. Bloqueado: falta acceso a n8n.
- Avatar: sincronizar la boca con el volumen real del audio (hoy es un patron fijo), y transiciones mas suaves entre frames.
- Reproduccion de canciones (baja prioridad).
- Revisar footprint de memoria (la Pi tiene 415MB RAM, muy ajustado con los dos servicios corriendo).
