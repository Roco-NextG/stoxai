// Utilidades solo para Netlify Functions (Node): hash de contraseñas, almacen
// de usuarios en Netlify Blobs y lectura de la sesion. No importar desde la edge.
import { scrypt, randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { verificarSesion, leerCookie } from "./sesion.js";
import { alcanza } from "./permisos.js";

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const LONGITUD = 64;

function scryptAsync(password, salt) {
  return new Promise((ok, mal) =>
    scrypt(password, salt, LONGITUD, SCRYPT, (err, clave) => (err ? mal(err) : ok(clave)))
  );
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt);
  return { salt: salt.toString("hex"), hash: hash.toString("hex") };
}

export async function verificarPassword(password, saltHex, hashHex) {
  if (typeof saltHex !== "string" || typeof hashHex !== "string") return false;
  const esperado = Buffer.from(hashHex, "hex");
  if (esperado.length !== LONGITUD) return false;
  const calculado = await scryptAsync(String(password), Buffer.from(saltHex, "hex"));
  return timingSafeEqual(calculado, esperado);
}

// Para no revelar por tiempos si el usuario existe.
const SALT_FALSA = "00112233445566778899aabbccddeeff";
const HASH_FALSO = "00".repeat(LONGITUD);
export async function gastarTiempoHash(password) {
  await verificarPassword(password, SALT_FALSA, HASH_FALSO);
}

// Comparacion en tiempo constante de cadenas (via SHA-256 de cada una).
export function igualesSeguro(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

// Clave de las funciones enchufes-*: API_SECRET (scripts del servidor) o
// FANS_UI_KEY (navegador, inyectada por la edge function a user/admin).
export function claveFansValida(request, { permitirUi = true } = {}) {
  const clave = request.headers.get("x-api-key") || "";
  if (!clave) return false;
  const maestra = process.env.API_SECRET || "";
  const ui = process.env.FANS_UI_KEY || "";
  const okMaestra = maestra ? igualesSeguro(clave, maestra) : false;
  const okUi = permitirUi && ui ? igualesSeguro(clave, ui) : false;
  return okMaestra || okUi;
}

export function almacenUsuarios() {
  return getStore("usuarios");
}

export function almacenIntentos() {
  return getStore("login-intentos");
}

// Lo que la API puede devolver de una cuenta: nunca hash ni salt.
export function publico(usuario, datos) {
  return {
    usuario,
    rol: datos.rol,
    activo: datos.activo !== false,
    creado: datos.creado || null,
    creado_por: datos.creado_por || null,
  };
}

export function json(status, cuerpo, extra = {}) {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });
}

export async function leerJson(request) {
  try {
    const b = await request.json();
    return b && typeof b === "object" ? b : {};
  } catch (_e) {
    return {};
  }
}

export async function sesionDe(request) {
  const secreto = process.env.SESSION_SECRET || "";
  const token = leerCookie(request.headers.get("cookie"));
  return token ? verificarSesion(token, secreto) : null;
}

// Comprueba sesion y rol dentro de la funcion (ademas de la edge function).
// Devuelve { sesion } o { respuesta } con el error ya preparado.
export async function exigirRol(request, minimo) {
  if (!process.env.SESSION_SECRET) return { respuesta: json(503, { error: "Acceso no configurado" }) };
  const sesion = await sesionDe(request);
  if (!sesion) return { respuesta: json(401, { error: "no autenticado" }) };
  if (!alcanza(sesion.r, minimo)) return { respuesta: json(403, { error: "sin permiso" }) };
  return { sesion };
}

export function nombreAdmin() {
  const t = (process.env.ADMIN_CREDENTIALS || "").trim();
  const i = t.indexOf(":");
  return i > 0 ? t.slice(0, i).trim().toLowerCase() : "admin";
}