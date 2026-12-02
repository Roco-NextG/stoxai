import type { Config, Context } from "https://edge.netlify.com";
import {
  crearSesion,
  verificarSesion,
  leerCookie,
  cookieSesion,
  cookieBorrar,
  igualesTiempoConstante,
  DURACION_KIOSKO_S,
} from "../lib/sesion.js";
import { esPublica, rolMinimo, alcanza, normalizarRuta } from "../lib/permisos.js";

// Login propio con roles. Sustituye a la antigua basic-auth.ts.
// Aqui solo se verifica la firma HMAC de la cookie (WebCrypto); las contraseñas
// se comprueban en la funcion api-login (scrypt).

const VARIABLES = ["ADMIN_CREDENTIALS", "SESSION_SECRET", "KIOSK_TOKEN", "FANS_UI_KEY"];

function json(status: number, cuerpo: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });
}

function quiereHtml(request: Request): boolean {
  return (request.headers.get("accept") || "").includes("text/html");
}

function redirigir(destino: string, cookie?: string): Response {
  const h = new Headers({ Location: destino, "Cache-Control": "no-store" });
  if (cookie) h.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers: h });
}

function scriptSeguro(obj: Record<string, string>): string {
  let s = "";
  for (const [k, v] of Object.entries(obj)) {
    s += "window." + k + "=" + JSON.stringify(v).replace(/</g, "\\u003c") + ";";
  }
  return "<script>" + s + "</script>";
}

export default async (request: Request, context: Context) => {
  // 1) Scripts del servidor con la clave maestra: pasan sin mas.
  const apiSecret = Netlify.env.get("API_SECRET") || "";
  const claveCabecera = request.headers.get("x-api-key") || "";
  if (apiSecret && claveCabecera && (await igualesTiempoConstante(claveCabecera, apiSecret))) {
    return context.next();
  }

  const env: Record<string, string> = {};
  for (const n of VARIABLES) env[n] = (Netlify.env.get(n) || "").trim();
    if (VARIABLES.some((n) => !env[n])) {
    const faltan = VARIABLES.filter((n) => !env[n]);
    return new Response("Acceso no configurado: faltan " + faltan.join(", "), { status: 503 });
  }

  const url = new URL(request.url);
  const ruta = normalizarRuta(url.pathname);
  const metodo = request.method.toUpperCase();
  const esApi = ruta.startsWith("/api/") || ruta.startsWith("/.netlify/");

  // 2) Pantalla del kiosko: /kiosko?token=XXX -> sesion "kiosko" (rol user) de 30 dias.
  if (ruta === "/kiosko" && metodo === "GET") {
    const token = url.searchParams.get("token") || "";
    if (token && (await igualesTiempoConstante(token, env.KIOSK_TOKEN))) {
      const sesion = await crearSesion("kiosko", "user", env.SESSION_SECRET, DURACION_KIOSKO_S);
      return redirigir("/", cookieSesion(sesion, DURACION_KIOSKO_S));
    }
    return new Response("Acceso denegado", { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  // 3) Otras rutas publicas.
  if (esPublica(url.pathname, metodo)) return context.next();

  // 4) Sesion.
  const cookie = leerCookie(request.headers.get("cookie"));
  const sesion = cookie ? await verificarSesion(cookie, env.SESSION_SECRET) : null;
  if (!sesion) {
    const borrar = cookie ? cookieBorrar() : undefined; // cookie caducada o manipulada
    if (!esApi && quiereHtml(request)) return redirigir("/login", borrar);
    return json(401, { error: "no autenticado" }, borrar ? { "Set-Cookie": borrar } : {});
  }

  // 5) Escrituras desde otro origen: fuera (defensa extra contra CSRF ademas de SameSite=Lax).
  if (!["GET", "HEAD", "OPTIONS"].includes(metodo)) {
    const origen = request.headers.get("origin");
    if (origen && origen !== url.origin) return json(403, { error: "sin permiso" });
  }

  // 6) Autorizacion por rol.
  if (!alcanza(sesion.r, rolMinimo(url.pathname, metodo))) {
    return json(403, { error: "sin permiso" });
  }

  const respuesta = await context.next();

  // 7) Inyeccion en las paginas HTML.
  try {
    const tipo = respuesta.headers.get("content-type") || "";
    if (respuesta.status === 200 && tipo.includes("text/html")) {
      const datos: Record<string, string> = { STOX_ROLE: sesion.r, STOX_USER: sesion.u };
      // Nunca API_SECRET en el navegador: solo la clave de la UI de ventiladores.
      if (sesion.r === "user" || sesion.r === "admin") datos.STOX_FANS_KEY = env.FANS_UI_KEY;
      const inyeccion = scriptSeguro(datos);
      const html = await respuesta.clone().text();
      const nuevo = html.includes("</head>") ? html.replace("</head>", inyeccion + "</head>") : inyeccion + html;
      const cabeceras = new Headers(respuesta.headers);
      cabeceras.delete("content-length");
      cabeceras.delete("content-encoding");
      cabeceras.set("cache-control", "no-store");
      return new Response(nuevo, { status: 200, headers: cabeceras });
    }
  } catch (_e) {
    // si falla la inyeccion, se sirve la pagina tal cual
  }
  return respuesta;
};

export const config: Config = { path: "/*" };