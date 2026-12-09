# Swing Door Test Bench Analyzer (Beckhoff log analyzer)

Digital Tool que analiza logs de banco de ensayo Beckhoff (CSV ";"-separado,
~50MB / ~325k filas) y muestra gráficas, valores clave y descargas (Excel +
PNG), sin tocar el motor de análisis Python más de lo necesario.

- **Frontend**: [`public/tools/beckhoff-analyzer.html`](../../public/tools/beckhoff-analyzer.html)
- **Backend**: [`routes/beckhoff.js`](../routes/beckhoff.js) (Express, en `glab-api`)
- **Motor de análisis**: [`beckhoff_analyzer.py`](./beckhoff_analyzer.py) (sin tocar su lógica,
  solo se le añadieron los campos cosméticos `test_name`/`product_name` a `AnalyzerConfig`)
- **Wrapper CLI**: [`beckhoff_service.py`](./beckhoff_service.py) — lo invoca Node vía
  `child_process.spawn`, una vez por subida, y cachea sus salidas en disco.

## Por qué esta ruta NO pasa por las Netlify Functions

El resto de la app llama a `/api/...`, que las Netlify Functions reenvían a n8n o
a `glab-api`. Esas funciones corren en un runtime tipo Lambda con un límite de
request body de ~6MB — insuficiente para un CSV de 50MB.

Por eso el frontend de esta tool llama **directo** a la URL pública de `glab-api`
(vía Tailscale Funnel, ver variable `API_BASE` en `beckhoff-analyzer.html`), sin
pasar por Netlify. Y por eso, en `glab-api/index.js`, la ruta `/api/beckhoff` está
montada **antes** del middleware de `x-api-key`: es cómputo de solo lectura sobre
un archivo que sube el propio usuario, no toca Postgres, y así no hace falta
exponer la API key que protege Kanban/Equipos/Calibraciones en el HTML/JS público.

## Flujo

1. `POST /api/beckhoff/analyze` (multipart: `file`, `test_name`, `product_name`)
   → valida extensión/tamaño/columnas → guarda el CSV en un directorio de job
   (`os.tmpdir()/beckhoff-jobs/<uuid>/source.csv`) → spawnea
   `beckhoff_service.py` una sola vez → cachea `report.xlsx`, `detail.xlsx` y
   los 4 PNG en ese mismo directorio → responde con `meta`, `key_summary`,
   `energy_final_wh`, `raw_counts_warning` y los 4 PNG en base64 (para
   mostrarlos sin otra petición).
2. Las descargas (`GET /api/beckhoff/download/:jobId/report|detail|chart/:name|all`)
   se sirven del directorio cacheado — nunca se vuelve a analizar el CSV.
3. Cada job se borra solo a los 60 minutos (`JOB_TTL_MS`); si el proceso se
   reinicia (PM2), un barrido al arrancar limpia carpetas huérfanas más viejas
   que ese TTL.

## Instalación local

```bash
cd glab-api/beckhoff
python3 -m venv venv
./venv/bin/pip install -r requirements.txt       # producción
./venv/bin/pip install -r requirements-dev.txt   # + pytest, para los tests

cd ..
npm install   # instala multer y archiver además de las dependencias existentes
```

Node detecta automáticamente `glab-api/beckhoff/venv/bin/python3` si existe;
si no, usa `python3` del sistema (o lo que diga `BECKHOFF_PYTHON_BIN`).

## Correr en local

```bash
cd glab-api
node index.js          # usa PORT de .env, por defecto 3001
```

El frontend (`beckhoff-analyzer.html`) detecta `localhost`/`127.0.0.1` y llama a
`http://localhost:3001/api/beckhoff`; en producción llama a
`https://stockserver.tail78d0c3.ts.net/glab-api/api/beckhoff`.

## Tests

```bash
# motor Python
cd glab-api/beckhoff && ./venv/bin/python -m pytest tests/

# endpoints Express (levanta la app real + spawnea Python real)
cd glab-api && npm test
```

## Despliegue al servidor (pendiente de ejecutar — necesita SSH manual)

En el servidor (`ssh server@100.86.121.107`):

```bash
cd /home/server/glab-api
git pull
npm install                                   # multer + archiver
cd beckhoff
python3 -m venv venv
./venv/bin/pip install -r requirements.txt
cd ..
pm2 restart glab-api
```

## Decisiones a revisar

- **Sin API key en `/api/beckhoff`**: deliberado (ver arriba), pero es la
  primera ruta pública sin autenticación en `glab-api`. Si en algún momento
  esto molesta, la alternativa es un token de un solo uso emitido por una ruta
  autenticada vía el proxy de Netlify.
- **Tamaño máximo de subida**: 80MB (los logs reales son ~50MB, se deja margen).
- **Gráficas mostradas en pantalla**: son los mismos 4 PNG que genera
  matplotlib para el reporte/descarga (no gráficas interactivas separadas), para
  garantizar que lo que se ve coincide exactamente con lo que se descarga.
- **Entorno Python en el servidor**: no se pudo verificar en esta sesión que
  el servidor ya tenga `python3`/pandas/matplotlib instalados — el despliegue
  necesita crear el venv de `requirements.txt` ahí (paso de arriba).
