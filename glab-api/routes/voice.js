const express = require('express');
const router = express.Router();
const pool = require('../db');

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
const MODEL = 'claude-sonnet-5';
const N8N_BASE = 'https://stockserver.tail78d0c3.ts.net/webhook';
const MAX_TOOL_ROUNDS = 5;

const SYSTEM_PROMPT = `Eres el asistente de voz del laboratorio GEZE. Respondes preguntas y ejecutas acciones sobre el inventario de Stock y la ubicacion/calibracion de Equipos, usando las herramientas disponibles.

Responde siempre en espanol, de forma breve y natural (una o dos frases), como si hablaras en voz alta - nada de markdown, nada de listas, nada de simbolos raros.

Si una accion de escritura (agregar o reducir stock) tiene exito, confirmala explicitamente con la cantidad resultante. Si no encuentras algo, dilo claramente en vez de inventar. Si una peticion es ambigua (por ejemplo, el mismo producto existe en varias ubicaciones), pide la ubicacion antes de actuar.`;

const TOOLS = [
  {
    name: 'consultar_stock',
    description: 'Busca productos en el inventario de stock por nombre y/o ubicacion (coincidencia parcial, no hace falta el nombre exacto). Devuelve cantidad, ubicacion y stock minimo.',
    input_schema: {
      type: 'object',
      properties: {
        producto: { type: 'string', description: 'Nombre o parte del nombre del producto a buscar' },
        ubicacion: { type: 'string', description: 'Ubicacion o parte del nombre de la ubicacion' }
      }
    }
  },
  {
    name: 'agregar_stock',
    description: 'Aumenta el stock de un producto en una ubicacion. Si el producto+ubicacion no existe todavia, lo crea.',
    input_schema: {
      type: 'object',
      properties: {
        producto: { type: 'string' },
        ubicacion: { type: 'string' },
        cantidad: { type: 'number', description: 'Unidades a anadir' },
        stock_minimo: { type: 'number', description: 'Opcional, solo aplica si se esta creando un producto nuevo' }
      },
      required: ['producto', 'ubicacion', 'cantidad']
    }
  },
  {
    name: 'reducir_stock',
    description: 'Reduce la cantidad de un producto en una ubicacion (por ejemplo, consumo de material). No elimina el producto del inventario, solo baja la cantidad.',
    input_schema: {
      type: 'object',
      properties: {
        producto: { type: 'string' },
        ubicacion: { type: 'string' },
        cantidad: { type: 'number', description: 'Unidades a restar' }
      },
      required: ['producto', 'ubicacion', 'cantidad']
    }
  },
  {
    name: 'consultar_equipos',
    description: 'Busca equipos de laboratorio por nombre, marca o modelo. Devuelve su ubicacion y el estado de calibracion (dias restantes hasta la proxima).',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre, marca o modelo del equipo a buscar' }
      }
    }
  }
];

async function fetchStock() {
  const r = await fetch(`${N8N_BASE}/api_stock`);
  const data = await r.json();
  const d = Array.isArray(data) ? data[0] : data;
  return d.stock || [];
}

function filtrarPorTexto(lista, campo, texto) {
  if (!texto) return lista;
  const needle = texto.trim().toLowerCase();
  return lista.filter((item) => (item[campo] || '').toString().toLowerCase().includes(needle));
}

async function toolConsultarStock({ producto, ubicacion }) {
  let stock = await fetchStock();
  stock = filtrarPorTexto(stock, 'nombre', producto);
  stock = filtrarPorTexto(stock, 'ubicacion', ubicacion);
  return stock.slice(0, 15).map((s) => ({
    producto: s.nombre, ubicacion: s.ubicacion, cantidad: s.cantidad, stock_minimo: s.stock_minimo
  }));
}

async function toolAgregarStock({ producto, ubicacion, cantidad, stock_minimo }) {
  const r = await fetch(`${N8N_BASE}/api_add_stock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ producto, ubicacion, cantidad, stock_minimo: stock_minimo || 10 })
  });
  return await r.json();
}

async function toolReducirStock({ producto, ubicacion, cantidad }) {
  const r = await fetch(`${N8N_BASE}/api_delete_stock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ producto, ubicacion, cantidad })
  });
  return await r.json();
}

async function toolConsultarEquipos({ nombre }) {
  const { rows } = await pool.query(
    `SELECT e.nombre, e.marca, e.modelo, u.nombre AS ubicacion,
       (c.proxima_calibracion - CURRENT_DATE) AS dias_restantes
     FROM equipos e
     LEFT JOIN ubicaciones u ON u.id = e.ubicacion_id
     LEFT JOIN LATERAL (
       SELECT * FROM calibraciones cc WHERE cc.equipo_id = e.id
       ORDER BY cc.fecha_ultima DESC NULLS LAST LIMIT 1
     ) c ON true
     WHERE e.nombre ILIKE $1 OR e.marca ILIKE $1 OR e.modelo ILIKE $1
     LIMIT 15`,
    [`%${nombre || ''}%`]
  );
  return rows;
}

const TOOL_IMPL = {
  consultar_stock: toolConsultarStock,
  agregar_stock: toolAgregarStock,
  reducir_stock: toolReducirStock,
  consultar_equipos: toolConsultarEquipos
};

router.post('/query', async (req, res) => {
  const text = (req.body.text || '').trim();
  if (!text) return res.status(400).json({ success: false, message: 'text es obligatorio' });

  console.log(`[voice/query] ${new Date().toISOString()} - "${text}"`);
  const messages = [{ role: 'user', content: text }];

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const response = await fetch(ANTHROPIC_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: 500,
          system: SYSTEM_PROMPT,
          tools: TOOLS,
          messages
        })
      });

      if (!response.ok) {
        const errBody = await response.text();
        console.error('[voice/query] Error API Anthropic:', response.status, errBody.slice(0, 300));
        return res.status(502).json({ success: false, message: 'Error llamando al modelo' });
      }

      const data = await response.json();
      const toolUses = (data.content || []).filter((b) => b.type === 'tool_use');

      if (toolUses.length === 0) {
        const textBlock = (data.content || []).find((b) => b.type === 'text');
        return res.json({ success: true, reply: textBlock?.text?.trim() || 'No tengo una respuesta para eso.' });
      }

      messages.push({ role: 'assistant', content: data.content });

      const toolResults = [];
      for (const tu of toolUses) {
        let result;
        try {
          const impl = TOOL_IMPL[tu.name];
          result = impl ? await impl(tu.input || {}) : { error: 'herramienta desconocida' };
        } catch (toolError) {
          result = { error: toolError.message };
        }
        toolResults.push({ type: 'tool_result', tool_use_id: tu.id, content: JSON.stringify(result) });
      }
      messages.push({ role: 'user', content: toolResults });
    }

    res.json({ success: true, reply: 'No pude completar la consulta, intentalo de nuevo.' });
  } catch (error) {
    console.error('[voice/query] Error:', error.message);
    res.status(500).json({ success: false, message: 'Error procesando la consulta' });
  }
});

module.exports = router;
