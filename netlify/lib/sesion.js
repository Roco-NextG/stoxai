// Sesion firmada (cookie "stox_session") compartida por la edge function (Deno)
// y las Netlify Functions (Node). Solo usa WebCrypto: nada de modulos de Node aqui.
//
// Formato: base64url(payloadJSON) + "." + base64url(HMAC-SHA256(payloadB64, SESSION_SECRET))
// payload = { u: usuario, r: rol, exp: epoch en segundos }

export const NOMBRE_COOKIE = "stox_session";
export const DURACION_SESION_S = 24 * 60 * 60; // 24 h
export const DURACION_KIOSKO_S = 30 * 24 * 60 * 60; // 30 dias
export const ROLES = ["guest", "user", "admin"];

const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;

export function b64urlDesdeBytes(bytes) {
  let bin = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function bytesDesdeB64url(texto) {
  if (typeof texto !== "string" || !/^[A-Za-z0-9_-]*$/.test(texto)) return null;
  const b64 = texto.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((texto.length + 3) % 4);
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch (_e) {
    return null;
  }
}

async function claveHmac(secreto) {
  return subtle().importKey("raw", enc.encode(secreto), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

// Comparacion en tiempo constante de dos cadenas (se comparan sus SHA-256).
export async function igualesTiempoConstante(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const [ha, hb] = await Promise.all([
    subtle().digest("SHA-256", enc.encode(a)),
    subtle().digest("SHA-256", enc.encode(b)),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function firmarSesion(payload, secreto) {
  if (!secreto) throw new Error("SESSION_SECRET vacio");
  const cuerpo = b64urlDesdeBytes(enc.encode(JSON.stringify(payload)));
  const firma = await subtle().sign("HMAC", await claveHmac(secreto), enc.encode(cuerpo));
  return cuerpo + "." + b64urlDesdeBytes(firma);
}

export async function crearSesion(usuario, rol, secreto, duracionS = DURACION_SESION_S, ahoraS = ahora()) {
  return firmarSesion({ u: usuario, r: rol, exp: ahoraS + duracionS }, secreto);
}

// Devuelve el payload si la firma es valida y no ha caducado; si no, null.
export async function verificarSesion(token, secreto, ahoraS = ahora()) {
  if (!secreto || typeof token !== "string" || token.length > 4096) return null;
  const partes = token.split(".");
  if (partes.length !== 2) return null;
  const [cuerpo, firmaB64] = partes;
  const firma = bytesDesdeB64url(firmaB64);
  if (!cuerpo || !firma) return null;
  let valida = false;
  try {
    // verify() de WebCrypto compara en tiempo constante
    valida = await subtle().verify("HMAC", await claveHmac(secreto), firma, enc.encode(cuerpo));
  } catch (_e) {
    return null;
  }
  if (!valida) return null;
  const bytes = bytesDesdeB64url(cuerpo);
  if (!bytes) return null;
  let p;
  try {
    p = JSON.parse(dec.decode(bytes));
  } catch (_e) {
    return null;
  }
  if (!p || typeof p !== "object") return null;
  if (typeof p.u !== "string" || !p.u) return null;
  if (!ROLES.includes(p.r)) return null;
  if (typeof p.exp !== "number" || !Number.isFinite(p.exp) || p.exp <= ahoraS) return null;
  return { u: p.u, r: p.r, exp: p.exp };
}

export function ahora() {
  return Math.floor(Date.now() / 1000);
}

// Lee una cookie de la cabecera Cookie.
export function leerCookie(cabecera, nombre = NOMBRE_COOKIE) {
  if (!cabecera) return null;
  for (const trozo of cabecera.split(";")) {
    const i = trozo.indexOf("=");
    if (i === -1) continue;
    if (trozo.slice(0, i).trim() === nombre) return trozo.slice(i + 1).trim();
  }
  return null;
}

// Sin maxAge: cookie de sesion (se borra al cerrar el navegador).
export function cookieSesion(token, maxAgeS) {
  let c = `${NOMBRE_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/`;
  if (typeof maxAgeS === "number") c += `; Max-Age=${Math.floor(maxAgeS)}`;
  return c;
}

export function cookieBorrar() {
  return `${NOMBRE_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}