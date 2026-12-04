require('dotenv').config();
const express = require('express');
const cors = require('cors');

const kanbanRoutes = require('./routes/kanban');
const calibracionesRoutes = require('./routes/calibraciones');
const noticiasRoutes = require('./routes/noticias');
const equiposFotosRoutes = require('./routes/equipos-fotos');
const voiceRoutes = require('./routes/voice');

const app = express();
app.use(cors());
app.use(express.json({ limit: '15mb' }));

app.use('/api', (req, res, next) => {
  const key = req.headers['x-api-key'];
  if (!key || key !== process.env.API_KEY) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  next();
});

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.use('/api/kanban', kanbanRoutes);
app.use('/api/calibraciones', calibracionesRoutes);
app.use('/api/noticias', noticiasRoutes);
app.use('/api/equipos', equiposFotosRoutes);
app.use('/api/voice', voiceRoutes);

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`glab-api listening on port ${PORT}`));
