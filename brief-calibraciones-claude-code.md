# Brief para Claude Code: alta y actualización de equipos por foto (StoxAI)

Pega este documento al inicio de la sesión de Claude Code, dentro del repo `stoxai`. Antes de escribir código, haz el **Paso 0** y confírmame los resultados.

## 1. Objetivo

El técnico fotografía un equipo y su placa de serial. El sistema extrae marca, modelo y número de serie con un modelo de visión, comprueba si el equipo ya existe en la base de datos y, tras una **confirmación humana obligatoria**, actualiza la ficha o crea un equipo nuevo.

Sirve para dos cosas: (a) el inventario inicial, porque el Excel de calibraciones está desactualizado; (b) las altas futuras de equipos comprados. Canal principal: bot de Telegram. Canal de respaldo y de pruebas: la web del dashboard.

Plazo: primera versión funcional en 2 a 3 semanas. Alcance mínimo: foto, lectura, confirmar, guardar.

## 2. Lo que ya he verificado en el repo

- Frontend: todo en `public/index.html` (unas 4.900 líneas, HTML/CSS/JS sin framework ni build). El panel "Equipos y Calibración" carga `/api/calibraciones` y tiene modales de alta y edición (`ae-*`, `ee-*`) y un importador de `.xlsx` (`confirmImport`).
- Cada `/api/...` es una Netlify Function que hace de proxy hacia un webhook de n8n. El CRUD de equipos (`api_add_equipo`, `api_edit_equipo`, `api_delete_equipo`, `api_calibrar_equipo`, `api_calibraciones`) vive **en n8n**, no en el repo. Los equipos se identifican por `numero_serie`.
- Campos de equipo que usa el frontend hoy: `nombre`, `tipo`, `numero_serie`, `ubicacion`, `fecha_ultima`, `frecuencia_dias`, `proxima_calibracion`, `estado`. **No existen** marca, modelo, calibración externa/interna, ni fotos. El Excel de Rommel sí tiene la columna externa/interna.
- El importador actual solo mapea `nombre`, `tipo`, `numero_serie`, `ubicacion`, `frecuencia_dias` y llama a `add-equipo` fila por fila. No sé si el workflow de n8n rechaza seriales duplicados.
- Patrón de subida de fotos ya existente: `api-upload-foto-banco.js` → n8n → MinIO.
- `glab-api` (Express, PM2, puerto 3001, habla directo con PostgreSQL) está en `/home/server/glab-api/` y **no está en este repo**.
- `netlify/functions/telegram.js` tiene un error de sintaxis (`const N8N_URL` declarada dos veces en las líneas 1 a 3; `node --check` falla). Probablemente no se usa y el webhook de Telegram apunta directo a n8n, pero hay que confirmarlo. No lo toques sin verificarlo.
- Los endpoints no tienen autenticación y devuelven `Access-Control-Allow-Origin: *`. El repo es público.

## 3. Reglas del equipo (README, secciones 5 y 6)

- Ninguna credencial en el repo, ni en código ni en README. Todo en `.env` local o en variables de entorno de Netlify y del servidor.
- Probar siempre en local con `netlify dev`. No hacer `netlify deploy --prod` hasta validar; los créditos de build son limitados. Tras un deploy, `git push`.
- Tú no puedes crear ni editar workflows de n8n: los crea Rommel a mano en la UI. No toques los workflows existentes.
- Cambios de base de datos **solo aditivos** y con backup previo (`/home/server/backup_postgres.sh`). Nada de borrar ni renombrar columnas.
- Commits pequeños y descriptivos. Antes de cada fase, dime el plan y espera mi OK.

## 4. Paso 0: auditoría (no escribas código todavía)

1. Conéctate al servidor y ejecuta `\d equipos` y `\d calibraciones` en `stock_db`. Dime las columnas reales, los índices y si hay restricción de unicidad en `numero_serie`.
2. Cuenta equipos, seriales duplicados y seriales vacíos o con formato raro (espacios, minúsculas, guiones).
3. Mira cómo se calcula `proxima_calibracion` y `estado` (¿en SQL, en n8n?) y qué hace `api_add_equipo` si el serial ya existe.
4. Dime si `glab-api` está en git en algún sitio. Propón traerlo al repo (carpeta `glab-api/`) sin incluir credenciales.
5. Comprueba si el workflow actual del bot de Telegram recibe fotos y qué comandos tiene.
6. Pídeme una muestra del Excel (solo cabeceras y 3 filas) para diseñar el mapeo de columnas del importador.

## 5. Diseño propuesto

**Dónde vive la lógica.** Recomendación: endpoint nuevo en `glab-api` (sin límite corto de tiempo y cerca de PostgreSQL). Una Netlify Function se queda corta con la llamada de visión más las consultas. Si `glab-api` no se puede versionar ahora, alternativa: Netlify Function en modo background. Decide tras el Paso 0 y justifícalo.

**Modelo de datos (migración aditiva, `db/migrations/001_equipos_fotos.sql`):**
- En `equipos`: `marca`, `modelo`, `calibracion_externa` (boolean), `proveedor_calibracion`, `foto_equipo_url`, `foto_placa_url`, `numero_serie_norm` (serial en mayúsculas, sin espacios ni guiones), `origen` (`excel`, `foto`, `manual`).
- Índice sobre (`marca`, `numero_serie_norm`). **No** añadir restricción UNIQUE hasta limpiar los duplicados existentes.
- Tabla `alta_foto_sesiones` (`id`, `chat_id`, `payload` jsonb, `estado`, `expira_en`) para guardar la lectura pendiente de confirmación, porque en Telegram la confirmación llega como un mensaje posterior.
- Fotos en MinIO, bucket nuevo `equipos`, siguiendo el patrón de bancos.

**Endpoints:**
- `POST /equipos/extraer-foto`: recibe 1 o 2 imágenes. Llama al modelo de visión (API `claude-sonnet-5-5`, clave en variable de entorno). Devuelve JSON con `marca`, `modelo`, `numero_serie`, `tipo_sugerido`, `fecha_calibracion_etiqueta` (si hay etiqueta), `confianza` por campo, `legible` y `notas`. El prompt debe exigir transcripción literal, `null` ante la duda, nunca inventar, y marcar los caracteres ambiguos (0/O, 1/I, 5/S, 8/B). **No escribe nada en la base de datos.**
- Resolución de duplicados: normalizar el serial, buscar por (`marca`, `numero_serie_norm`) y, si no hay coincidencia exacta, buscar parecidos (distancia de edición 1 o 2). Respuesta: `existe`, `similar` (con el candidato) o `nuevo`.
- `POST /equipos/confirmar-foto`: recibe los datos ya revisados por la persona. Si existe, actualiza solo campos vacíos y adjunta las fotos; no sobrescribe fechas de calibración salvo que la persona lo confirme. Si es nuevo, lo crea. Al crear, pide los datos que la foto no da: ubicación, `frecuencia_dias` y externa/interna.

**Interfaces:**
1. Web (primero, para poder probar sin Telegram): botón "Alta por foto" en el panel de equipos con `<input type="file" accept="image/*" capture="environment" multiple>`, reducción de la imagen a unos 1600 px en el cliente y pantalla de confirmación editable con el resultado `existe`/`similar`/`nuevo`.
2. Telegram (después): workflow nuevo en n8n, que creará Rommel. Tú entregas la especificación nodo por nodo y, si es posible, el JSON importable. Flujo: foto(s) → descargar archivo → `extraer-foto` → mensaje con los datos y botones Confirmar / Corregir / Cancelar → callback → `confirmar-foto`. Solo responde a una lista blanca de `chat_id` autorizados.
3. Importador del Excel: ampliar el existente con marca, modelo, externa/interna y comprobación de duplicados. Debe tener un modo **simulación** que informe de cuántos son nuevos, cuántos ya existen, cuántos están duplicados y cuáles están vencidos, sin escribir nada.

## 6. Seguridad y coste

- La clave de la API de visión nunca en el cliente ni en el repo. Límite de tamaño de imagen, limitación de peticiones por minuto y registro de cada llamada.
- El endpoint web no puede quedar abierto: cada lectura tiene coste. Propón una protección mínima (secreto compartido añadido por la Netlify Function, o esperar a Netlify Identity si ya está en marcha). En Telegram, la lista blanca de `chat_id` hace ese papel.
- Las fotos pueden mostrar información interna; guárdalas solo en MinIO, nunca en el repo.

## 7. Fases y criterios de aceptación

| Fase | Entrega | Está lista cuando |
|---|---|---|
| 0 | Auditoría | Me has dado el esquema real y los duplicados existentes |
| 1 | Migración y backup | Columnas nuevas creadas sin romper el dashboard actual |
| 2 | `extraer-foto` | Con 10 fotos reales devuelve JSON válido y marca lo ilegible como `null` |
| 3 | `confirmar-foto` y duplicados | Un serial ya existente nunca crea un duplicado; uno casi igual se detecta como `similar` |
| 4 | UI web | Desde el móvil, foto → confirmar → ficha creada o actualizada |
| 5 | Telegram | Mismo flujo desde el bot, con lista blanca de usuarios |
| 6 | Importador del Excel y piloto | Informe de simulación revisado por mí; piloto de unos 20 equipos con porcentaje de lecturas correctas medido |

## 8. Fuera de alcance de esta primera versión

Etiquetas QR, archivo de certificados PDF, rediseño de los avisos de vencimiento y reconocimiento local sin API. Anótalos como siguientes pasos si surgen.

## 9. Decisiones que me tienes que plantear

- Dónde vive la lógica (glab-api o Netlify Function) y cómo versionar `glab-api`.
- Qué hacer con equipos sin placa de serial (cables, accesorios): necesitarán un identificador interno propio.
- Si `numero_serie` sigue siendo la clave de edición y borrado, o si conviene pasar a un `id` interno.
