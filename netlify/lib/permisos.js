// Tabla de autorizacion por rol, compartida por la edge function y las funciones.
// JS puro (sin dependencias) para que funcione igual en Deno y en Node.
//
// Reglas:
//  - Rutas publicas (sin sesion): ver esPublica().
//  - /api/usuarios* -> admin, con cualquier metodo.
//  - Rutas listadas en TABLA -> ese rol, con cualquier metodo.
//  - Resto: GET/HEAD/OPTIONS -> guest; cualquier otro metodo -> admin (falla cerrado:
//    si una funcion de escritura nueva no se anade a TABLA, solo el admin puede usarla).

export const NIVEL = { guest: 0, user: 1, admin: 2 };

export function alcanza(rol, minimo) {
  return rol in NIVEL && minimo in NIVEL && NIVEL[rol] >= NIVEL[minimo];
}

const G = "guest";
const U = "user";
const A = "admin";

export const TABLA = {
  // Cuenta propia: cualquier rol logueado
  "/api/logout": G,
  "/api/cambiar-password": G,
  "/api/oficina-chat-feedback": G,
  // Consulta del chatbot de oficina: es una lectura hecha por POST (no estaba en
  // la lista original; sin esta linea un guest podria dar feedback pero no preguntar).
  "/api/oficina-chat-consulta": G,

  // user y admin
  "/api/add-stock": U,
  "/api/edit-stock": U,
  "/api/add-equipo": U,
  "/api/edit-equipo": U,
  "/api/calibrar-equipo": U,
  "/api/add-calibracion-galgas": U,
  "/api/edit-calibracion-galgas": U,
  "/api/add-kanban-tarjeta": U,
  "/api/edit-kanban-tarjeta": U,
  "/api/move-kanban-tarjeta": U,
  "/api/add-kanban-tarjeta-etiqueta": U,
  "/api/delete-kanban-tarjeta-etiqueta": U,
  "/api/set-command": U, // enchufes-set-command
  "/api/set-schedule": U, // enchufes-set-schedule

  // Solo admin
  "/api/delete-stock": A,
  "/api/delete-stock-permanente": A,
  "/api/delete-equipo": A,
  "/api/delete-calibracion-galgas": A,
  "/api/delete-kanban-tarjeta": A,
  "/api/add-kanban-columna": A,
  "/api/edit-kanban-columna": A,
  "/api/delete-kanban-columna": A,
  "/api/add-kanban-etiqueta": A,
  "/api/delete-kanban-etiqueta": A,
  "/api/add-noticia": A,
  "/api/edit-noticia": A,
  "/api/delete-noticia": A,
  "/api/add-noticia-persona": A,
  "/api/edit-noticia-persona": A,
  "/api/delete-noticia-persona": A,
  "/api/save-noticia-config": A,
  "/api/add-banco": A,
  "/api/edit-banco": A,
  "/api/delete-banco": A,
  "/api/add-setup": A,
  "/api/edit-setup": A,
  "/api/delete-setup": A,
  "/api/add-paso": A,
  "/api/edit-paso": A,
  "/api/delete-paso": A,
  "/api/add-setup-software": A, // no existe edit-setup-software
  "/api/delete-setup-software": A,
  "/api/add-software": A,
  "/api/edit-software": A,
  "/api/delete-software": A,
  "/api/upload-foto-banco": A,
  "/api/delete-foto-banco": A,
  "/api/upload-foto-paso": A, // las fotos de setups se guardan por paso
  "/api/delete-foto-paso": A,
  "/api/upload-documento-banco": A,
  "/api/delete-documento-banco": A,
  "/api/upload-documento-setup": A,
  "/api/delete-documento-setup": A,
  "/api/edit-oficina-puesto": A,
  "/api/edit-oficina-keywords": A,
};

// Funciones cuyo nombre no se traduce a /api/<nombre-sin-prefijo>.
const ALIAS_FUNCIONES = {
  "enchufes-set-command": "/api/set-command",
  "enchufes-set-schedule": "/api/set-schedule",
  "enchufes-get-schedule": "/api/schedule",
  "enchufes-get-command": "/api/get-command",
  "enchufes-ack-command": "/api/ack-command",
  "enchufes-heartbeat": "/api/heartbeat",
  "enchufes-report-state": "/api/report-state",
  "enchufes-status": "/api/status",
  telegram: "/webhook",
};

// Normaliza la ruta: decodifica, pasa a minusculas (en ese orden, para que %41 no
// se escape), sin barras repetidas ni barra final, y traduce las URLs internas
// /.netlify/functions/<nombre> a su ruta publica para que no sirvan de atajo.
export function normalizarRuta(ruta) {
  let p = String(ruta || "/");
  try {
    p = decodeURIComponent(p);
  } catch (_e) {
    // se deja tal cual
  }
  p = p.toLowerCase();
  p = p.replace(/\/{2,}/g, "/");
  if (p.length > 1) p = p.replace(/\/+$/, "");
  const m = p.match(/^\/\.netlify\/functions\/([^/]+)/);
  if (m) {
    const nombre = m[1];
    if (ALIAS_FUNCIONES[nombre]) return ALIAS_FUNCIONES[nombre];
    if (nombre.startsWith("api-")) return "/api/" + nombre.slice(4);
    return "/.netlify/functions/" + nombre;
  }
  return p;
}

const LECTURA = new Set(["GET", "HEAD", "OPTIONS"]);

// Devuelve el rol minimo para ruta+metodo.
export function rolMinimo(ruta, metodo) {
  const p = normalizarRuta(ruta);
  const m = String(metodo || "GET").toUpperCase();
  if (p === "/api/usuarios" || p.startsWith("/api/usuarios-") || p.startsWith("/api/usuarios/")) return A;
  if (Object.prototype.hasOwnProperty.call(TABLA, p)) return TABLA[p];
  // Funcion interna sin ruta publica conocida: escrituras solo admin
  if (p.startsWith("/.netlify/functions/") && !LECTURA.has(m)) return A;
  return LECTURA.has(m) ? G : A;
}

// Rutas a las que se entra sin sesion.
export function esPublica(ruta, metodo) {
  const p = normalizarRuta(ruta);
  const m = String(metodo || "GET").toUpperCase();
  if ((p === "/login" || p === "/login.html") && (m === "GET" || m === "HEAD")) return true;
  if (p === "/api/login" && m === "POST") return true;
  if (p === "/kiosko" && m === "GET") return true;
  return false;
}