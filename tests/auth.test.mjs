// FILE: tests/auth.test.mjs
// Pruebas de las partes puras del login (sin deploy ni red).
// Ejecutar con:  node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  firmarSesion,
  crearSesion,
  verificarSesion,
  leerCookie,
  cookieSesion,
  cookieBorrar,
  igualesTiempoConstante,
  b64urlDesdeBytes,
  DURACION_SESION_S,
} from "../netlify/lib/sesion.js";
import { rolMinimo, esPublica, alcanza, normalizarRuta, TABLA } from "../netlify/lib/permisos.js";
import {
  errorUsuario,
  errorPassword,
  errorRolAsignable,
  esReservado,
  normalizarUsuario,
  parsearCredencialesAdmin,
} from "../netlify/lib/validacion.js";
import { hashPassword, verificarPassword, igualesSeguro, publico } from "../netlify/lib/cuentas.js";
import {
  contadoresIntento,
  contadorBloqueado,
  registroVigente,
  registroTrasFallo,
  VENTANA_MS,
} from "../netlify/functions/api-login.js";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const SECRETO = "secreto-de-prueba-solo-para-tests";
const T0 = 1_800_000_000;

// ---------- Cookie de sesion ----------

test("firma y verifica una sesion valida", async () => {
  const token = await crearSesion("ana", "user", SECRETO, DURACION_SESION_S, T0);
  const p = await verificarSesion(token, SECRETO, T0 + 10);
  assert.deepEqual(p, { u: "ana", r: "user", exp: T0 + DURACION_SESION_S });
});

test("rechaza sesion caducada", async () => {
  const token = await crearSesion("ana", "user", SECRETO, 60, T0);
  assert.equal(await verificarSesion(token, SECRETO, T0 + 60), null);
  assert.equal(await verificarSesion(token, SECRETO, T0 + 3600), null);
});

test("rechaza firma con otro secreto", async () => {
  const token = await crearSesion("ana", "admin", SECRETO, 60, T0);
  assert.equal(await verificarSesion(token, "otro-secreto", T0), null);
});

test("rechaza payload manipulado (subir rol)", async () => {
  const token = await crearSesion("ana", "guest", SECRETO, 60, T0);
  const [, firma] = token.split(".");
  const falso = b64urlDesdeBytes(new TextEncoder().encode(JSON.stringify({ u: "ana", r: "admin", exp: T0 + 60 })));
  assert.equal(await verificarSesion(falso + "." + firma, SECRETO, T0), null);
});

test("rechaza rol desconocido aunque este bien firmado", async () => {
  const token = await firmarSesion({ u: "x", r: "root", exp: T0 + 60 }, SECRETO);
  assert.equal(await verificarSesion(token, SECRETO, T0), null);
});

test("rechaza tokens mal formados", async () => {
  for (const t of ["", "abc", "a.b.c", "!!.??", ".", "a.", ".b", null, undefined, 42]) {
    assert.equal(await verificarSesion(t, SECRETO, T0), null, String(t));
  }
  assert.equal(await verificarSesion("a.b", "", T0), null);
});

test("cookie: atributos y lectura", () => {
  const c = cookieSesion("TOK");
  assert.match(c, /^stox_session=TOK; HttpOnly; Secure; SameSite=Lax; Path=\/$/);
  assert.doesNotMatch(c, /Max-Age/);
  assert.match(cookieSesion("TOK", 2592000), /Max-Age=2592000$/);
  assert.match(cookieBorrar(), /Max-Age=0/);
  assert.equal(leerCookie("a=1; stox_session=xyz.abc; b=2"), "xyz.abc");
  assert.equal(leerCookie("a=1"), null);
  assert.equal(leerCookie(null), null);
});

test("comparacion en tiempo constante", async () => {
  assert.equal(await igualesTiempoConstante("abc", "abc"), true);
  assert.equal(await igualesTiempoConstante("abc", "abd"), false);
  assert.equal(await igualesTiempoConstante("abc", "abcd"), false);
  assert.equal(await igualesTiempoConstante("abc", null), false);
  assert.equal(igualesSeguro("abc", "abc"), true);
  assert.equal(igualesSeguro("abc", "ab"), false);
});

// ---------- Permisos ----------

test("lecturas: guest", () => {
  for (const r of ["/", "/index.html", "/api/stock", "/api/kanban-tarjetas", "/api/status", "/tools/calibracion-galgas.html"]) {
    assert.equal(rolMinimo(r, "GET"), "guest", r);
  }
});

test("escrituras de user", () => {
  for (const r of ["/api/add-stock", "/api/edit-stock", "/api/calibrar-equipo", "/api/move-kanban-tarjeta",
    "/api/add-kanban-tarjeta-etiqueta", "/api/delete-kanban-tarjeta-etiqueta", "/api/set-command", "/api/set-schedule"]) {
    assert.equal(rolMinimo(r, "POST"), "user", r);
  }
});

test("escrituras solo admin (con cualquier metodo)", () => {
  for (const r of ["/api/delete-stock", "/api/delete-kanban-tarjeta", "/api/add-kanban-etiqueta", "/api/save-noticia-config",
    "/api/upload-foto-banco", "/api/delete-documento-setup", "/api/edit-oficina-puesto"]) {
    assert.equal(rolMinimo(r, "POST"), "admin", r);
    assert.equal(rolMinimo(r, "GET"), "admin", r + " GET");
    assert.equal(rolMinimo(r, "DELETE"), "admin", r + " DELETE");
  }
});

test("/api/usuarios* solo admin, tambien en lectura", () => {
  for (const r of ["/api/usuarios", "/api/usuarios-crear", "/api/usuarios-editar", "/api/usuarios-borrar", "/api/usuarios/"]) {
    assert.equal(rolMinimo(r, "GET"), "admin", r);
    assert.equal(rolMinimo(r, "POST"), "admin", r);
  }
});

test("guest puede: feedback, consulta, logout, cambiar contraseña", () => {
  for (const r of ["/api/oficina-chat-feedback", "/api/oficina-chat-consulta", "/api/logout", "/api/cambiar-password"]) {
    assert.equal(rolMinimo(r, "POST"), "guest", r);
  }
});

test("escritura no listada exige admin", () => {
  assert.equal(rolMinimo("/api/algo-nuevo", "POST"), "admin");
  assert.equal(rolMinimo("/api/algo-nuevo", "PUT"), "admin");
  assert.equal(rolMinimo("/api/algo-nuevo", "DELETE"), "admin");
  assert.equal(rolMinimo("/webhook", "POST"), "admin");
  assert.equal(rolMinimo("/api/algo-nuevo", "GET"), "guest");
});

test("se decodifica antes de pasar a minusculas", () => {
  assert.equal(normalizarRuta("/api/%41dd-noticia"), "/api/add-noticia");
  assert.equal(rolMinimo("/api/%41dd-noticia", "POST"), "admin");
  assert.equal(rolMinimo("/api/%41DD-STOCK", "POST"), "user");
});

test("sin atajos por mayusculas, barras o /.netlify/functions", () => {
  assert.equal(rolMinimo("/API/Delete-Stock", "POST"), "admin");
  assert.equal(rolMinimo("/api/delete-stock/", "POST"), "admin");
  assert.equal(rolMinimo("//api//delete-stock", "POST"), "admin");
  assert.equal(rolMinimo("/api/delete%2Dstock", "POST"), "admin");
  assert.equal(rolMinimo("/.netlify/functions/api-delete-stock", "POST"), "admin");
  assert.equal(rolMinimo("/.netlify/functions/api-usuarios", "GET"), "admin");
  assert.equal(rolMinimo("/.netlify/functions/enchufes-set-command", "POST"), "user");
  assert.equal(rolMinimo("/.netlify/functions/desconocida", "POST"), "admin");
  assert.equal(normalizarRuta("/.netlify/functions/enchufes-get-schedule"), "/api/schedule");
});

test("rutas publicas", () => {
  assert.equal(esPublica("/login", "GET"), true);
  assert.equal(esPublica("/login.html", "GET"), true);
  assert.equal(esPublica("/api/login", "POST"), true);
  assert.equal(esPublica("/kiosko", "GET"), true);
  assert.equal(esPublica("/api/login", "GET"), false);
  assert.equal(esPublica("/login", "POST"), false);
  assert.equal(esPublica("/", "GET"), false);
  assert.equal(esPublica("/api/usuarios", "GET"), false);
});

test("jerarquia de roles", () => {
  assert.equal(alcanza("admin", "user"), true);
  assert.equal(alcanza("user", "user"), true);
  assert.equal(alcanza("guest", "user"), false);
  assert.equal(alcanza("user", "admin"), false);
  assert.equal(alcanza("root", "guest"), false);
});

test("cada ruta de la tabla existe como config.path de alguna funcion", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "netlify", "functions");
  const rutas = new Set();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".js"))) {
    const m = readFileSync(join(dir, f), "utf8").match(/path:\s*"([^"]+)"/);
    if (m) rutas.add(m[1]);
  }
  const faltan = Object.keys(TABLA).filter((r) => !rutas.has(r));
  assert.deepEqual(faltan, []);
});

// ---------- Validaciones ----------

test("validacion de usuario", () => {
  for (const ok of ["ana", "j.franco", "user_01", "a-b", "x".repeat(32)]) assert.equal(errorUsuario(ok), null, ok);
  for (const mal of ["ab", "x".repeat(33), "Ana", "ana lopez", "ana@geze", "", null, "ñu1"]) {
    assert.notEqual(errorUsuario(mal), null, String(mal));
  }
  assert.equal(normalizarUsuario("  Ana.Lopez "), "ana.lopez");
});

test("validacion de contraseña y rol", () => {
  assert.equal(errorPassword("1234567890"), null);
  assert.notEqual(errorPassword("123456789"), null);
  assert.notEqual(errorPassword(undefined), null);
  assert.equal(errorRolAsignable("guest"), null);
  assert.equal(errorRolAsignable("user"), null);
  assert.notEqual(errorRolAsignable("admin"), null);
  assert.equal(esReservado("admin"), true);
  assert.equal(esReservado("kiosko"), true);
  assert.equal(esReservado("jefe", "jefe"), true);
  assert.equal(esReservado("ana"), false);
});

test("ADMIN_CREDENTIALS", () => {
  assert.deepEqual(parsearCredencialesAdmin("admin:una:clave"), { usuario: "admin", password: "una:clave" });
  assert.equal(parsearCredencialesAdmin("admin"), null);
  assert.equal(parsearCredencialesAdmin(":x"), null);
  assert.equal(parsearCredencialesAdmin("admin:"), null);
  assert.equal(parsearCredencialesAdmin(""), null);
});

// ---------- Limite de intentos de login ----------

const AHORA = 1_800_000_000_000;
const reg = (fallos, haceMs = 0) => ({ fallos, desde: AHORA - haceMs });

test("contadores: claves, topes y orden", () => {
  assert.deepEqual(contadoresIntento("ana", "1.2.3.4"), [
    { clave: "ana|1.2.3.4", tope: 5, borrarAlEntrar: true },
    { clave: "u|ana", tope: 10, borrarAlEntrar: true },
    { clave: "i|1.2.3.4", tope: 30, borrarAlEntrar: false },
  ]);
});

test("tras login correcto se borran usuario|ip y u|usuario, pero no i|ip", () => {
  const borrar = contadoresIntento("ana", "1.2.3.4").filter((c) => c.borrarAlEntrar).map((c) => c.clave);
  assert.deepEqual(borrar, ["ana|1.2.3.4", "u|ana"]);
});

test("IP desconocida: sin contador por IP", () => {
  const c = contadoresIntento("ana", "?");
  assert.deepEqual(c.map((x) => x.clave), ["ana|?", "u|ana"]);
  assert.equal(c.some((x) => x.clave.startsWith("i|")), false);
  // sigue bloqueando por usuario|ip y por usuario
  assert.equal(contadorBloqueado(c, [reg(5), null], AHORA).clave, "ana|?");
  assert.equal(contadorBloqueado(c, [null, reg(10)], AHORA).clave, "u|ana");
  assert.equal(contadorBloqueado(c, [reg(4), reg(9)], AHORA), null);
});

test("bloquea si cualquiera de los tres llega a su tope", () => {
  const c = contadoresIntento("ana", "1.2.3.4");
  assert.equal(contadorBloqueado(c, [null, null, null], AHORA), null);
  assert.equal(contadorBloqueado(c, [reg(4), reg(9), reg(29)], AHORA), null);
  assert.equal(contadorBloqueado(c, [reg(5), null, null], AHORA).clave, "ana|1.2.3.4");
  assert.equal(contadorBloqueado(c, [reg(1), reg(10), null], AHORA).clave, "u|ana");
  assert.equal(contadorBloqueado(c, [null, null, reg(30)], AHORA).clave, "i|1.2.3.4");
  // varios a la vez: devuelve el primero en el orden de comprobacion
  assert.equal(contadorBloqueado(c, [reg(5), reg(10), reg(30)], AHORA).clave, "ana|1.2.3.4");
});

test("el admin se bloquea tras 10 fallos desde cualquier IP y se libera a los 15 min", () => {
  const otraIp = contadoresIntento("admin", "9.9.9.9");
  const porUsuario = reg(10, 60 * 1000); // 10 fallos repartidos en otras IPs
  assert.equal(contadorBloqueado(otraIp, [null, porUsuario, null], AHORA).clave, "u|admin");
  const pasado = reg(10, VENTANA_MS + 1);
  assert.equal(contadorBloqueado(otraIp, [null, pasado, null], AHORA), null);
});

test("ventana de 15 min e incremento", () => {
  assert.equal(registroVigente(reg(3, VENTANA_MS), AHORA).fallos, 3);
  assert.equal(registroVigente(reg(3, VENTANA_MS + 1), AHORA), null);
  assert.equal(registroVigente({ fallos: "x" }, AHORA), null);
  assert.deepEqual(registroTrasFallo(null, AHORA), { fallos: 1, desde: AHORA });
  assert.deepEqual(registroTrasFallo(reg(2, 1000), AHORA), { fallos: 3, desde: AHORA - 1000 });
  assert.deepEqual(registroTrasFallo(reg(9, VENTANA_MS + 1), AHORA), { fallos: 1, desde: AHORA });
});

// ---------- Hash de contraseñas ----------

test("scrypt: hash, verificacion y salt distinta", async () => {
  const a = await hashPassword("contraseña-larga-1");
  const b = await hashPassword("contraseña-larga-1");
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.hash, b.hash);
  assert.equal(await verificarPassword("contraseña-larga-1", a.salt, a.hash), true);
  assert.equal(await verificarPassword("contraseña-larga-2", a.salt, a.hash), false);
  assert.equal(await verificarPassword("x", a.salt, "abcd"), false);
});

test("publico() nunca devuelve hash ni salt", () => {
  const p = publico("ana", { rol: "user", salt: "s", hash: "h", activo: true, creado: "2026-01-01", creado_por: "admin" });
  assert.deepEqual(Object.keys(p).sort(), ["activo", "creado", "creado_por", "rol", "usuario"]);
});