import { crearSesion, cookieSesion } from "../lib/sesion.js";
import { normalizarUsuario, errorUsuario, parsearCredencialesAdmin } from "../lib/validacion.js";
import {
  almacenUsuarios,
  almacenIntentos,
  verificarPassword,
  gastarTiempoHash,
  igualesSeguro,
  json,
  leerJson,
} from "../lib/cuentas.js";

// Limite de intentos fallidos, con tres contadores en el store "login-intentos"
// y ventana de 15 minutos contada desde el primer fallo de cada contador:
//  - usuario|ip : 5 fallos
//  - "u|"+usuario: 10 fallos desde cualquier IP (tambien bloquea al admin)
//  - "i|"+ip     : 30 fallos de cualquier usuario desde esa IP
// Si cualquiera llega a su tope se responde 429 sin mirar la contraseña.
// Ademas, cada fallo espera un retardo fijo.
//
// OJO: los contadores NO son atomicos. Se leen y luego se escriben (get + setJSON),
// asi que varias peticiones simultaneas pueden leer el mismo valor y contar menos
// fallos de los reales. Sirve para frenar ataques normales, no como limite exacto.
export const VENTANA_MS = 15 * 60 * 1000;
const RETARDO_FALLO_MS = 800;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const ERROR_CREDENCIALES = "usuario o contraseña incorrectos";

// Contadores que se comprueban, en este orden. El usuario ya esta validado
// (no puede contener "|"), asi que las claves no se mezclan entre si.
// borrarAlEntrar: si se borra tras un login correcto. El de IP no se borra, para
// que entrar con una cuenta propia no reinicie los fallos contra otras cuentas.
// Si la IP es desconocida ("?") no hay contador por IP: juntaria a todo el mundo.
export function contadoresIntento(usuario, ip) {
  const contadores = [
    { clave: `${usuario}|${ip}`, tope: 5, borrarAlEntrar: true },
    { clave: "u|" + usuario, tope: 10, borrarAlEntrar: true },
  ];
  if (ip !== "?") contadores.push({ clave: "i|" + ip, tope: 30, borrarAlEntrar: false });
  return contadores;
}

// Un registro caducado (fuera de la ventana) cuenta como si no existiera.
export function registroVigente(registro, ahoraMs) {
  if (!registro || typeof registro.fallos !== "number" || typeof registro.desde !== "number") return null;
  return ahoraMs - registro.desde > VENTANA_MS ? null : registro;
}

// Devuelve el primer contador que ha llegado a su tope, o null.
export function contadorBloqueado(contadores, registros, ahoraMs) {
  for (let i = 0; i < contadores.length; i++) {
    const r = registroVigente(registros[i], ahoraMs);
    if (r && r.fallos >= contadores[i].tope) return contadores[i];
  }
  return null;
}

export function registroTrasFallo(registro, ahoraMs) {
  const r = registroVigente(registro, ahoraMs);
  return r ? { ...r, fallos: r.fallos + 1 } : { fallos: 1, desde: ahoraMs };
}

export default async (request, context) => {
  if (request.method !== "POST") return json(405, { error: "metodo no permitido" });

  const secreto = process.env.SESSION_SECRET || "";
  const admin = parsearCredencialesAdmin(process.env.ADMIN_CREDENTIALS || "");
  if (!secreto || !admin) return json(503, { error: "Acceso no configurado" });

  const body = await leerJson(request);
  const usuario = normalizarUsuario(body.usuario);
  const password = typeof body.password === "string" ? body.password : "";
  if (errorUsuario(usuario) || !password || password.length > 200) {
    await esperar(RETARDO_FALLO_MS);
    return json(401, { error: ERROR_CREDENCIALES });
  }

  const ip = (context && context.ip) || request.headers.get("x-nf-client-connection-ip") || "?";
  const contadores = contadoresIntento(usuario, ip);
  const intentos = almacenIntentos();
  const registros = await Promise.all(
    contadores.map((c) => intentos.get(c.clave, { type: "json" }).catch(() => null))
  );
  const ahoraMs = Date.now();
  // Se comprueba antes que la contraseña, tambien para el admin: tras 10 fallos
  // desde cualquier IP queda bloqueado hasta que pasan 15 minutos desde el primero.
  if (contadorBloqueado(contadores, registros, ahoraMs)) {
    return json(429, { error: "demasiados intentos fallidos, espera unos minutos" });
  }

  let rol = null;
  if (usuario === admin.usuario) {
    // Admin unico: solo desde ADMIN_CREDENTIALS, nunca desde el almacen.
    if (igualesSeguro(password, admin.password)) rol = "admin";
  } else {
    const datos = await almacenUsuarios().get(usuario, { type: "json" });
    if (datos && datos.activo !== false) {
      if (await verificarPassword(password, datos.salt, datos.hash)) rol = datos.rol;
    } else {
      await gastarTiempoHash(password);
    }
  }

  // Una cuenta del almacen solo puede ser guest o user, aunque alguien haya escrito otra cosa.
  const rolValido = rol === "admin" ? usuario === admin.usuario : rol === "guest" || rol === "user";
  if (!rolValido) {
    await Promise.all(
      contadores.map((c, i) =>
        intentos.setJSON(c.clave, registroTrasFallo(registros[i], ahoraMs)).catch(() => {
          // si un contador falla, quedan los demas y el retardo
        })
      )
    );
    await esperar(RETARDO_FALLO_MS);
    return json(401, { error: ERROR_CREDENCIALES });
  }

  await Promise.all(
    contadores.map((c, i) =>
      c.borrarAlEntrar && registros[i]
        ? intentos.delete(c.clave).catch(() => {
            // sin importancia
          })
        : null
    )
  );

  // Sesion normal: sin Max-Age (se borra al cerrar el navegador), caduca a las 24 h por el exp.
  const token = await crearSesion(usuario, rol, secreto);
  return json(200, { ok: true, usuario, rol }, { "Set-Cookie": cookieSesion(token) });
};

export const config = { path: "/api/login" };