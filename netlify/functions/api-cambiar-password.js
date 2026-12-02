import { errorPassword } from "../lib/validacion.js";
import {
  exigirRol,
  almacenUsuarios,
  verificarPassword,
  hashPassword,
  nombreAdmin,
  json,
  leerJson,
} from "../lib/cuentas.js";

// Cambio de la contraseña propia (cualquier rol logueado). Exige la actual.
export default async (request) => {
  if (request.method !== "POST") return json(405, { error: "metodo no permitido" });

  const { sesion, respuesta } = await exigirRol(request, "guest");
  if (respuesta) return respuesta;

  if (sesion.r === "admin" || sesion.u === nombreAdmin()) {
    return json(400, { error: "la contraseña del admin se cambia en la variable ADMIN_CREDENTIALS de Netlify" });
  }

  const body = await leerJson(request);
  const actual = typeof body.actual === "string" ? body.actual : "";
  const nueva = typeof body.nueva === "string" ? body.nueva : "";
  const err = errorPassword(nueva);
  if (err) return json(400, { error: err });

  const store = almacenUsuarios();
  const datos = await store.get(sesion.u, { type: "json" });
  if (!datos || datos.activo === false) {
    return json(400, { error: "esta cuenta no tiene contraseña propia" }); // p. ej. "kiosko"
  }
  if (!(await verificarPassword(actual, datos.salt, datos.hash))) {
    return json(400, { error: "la contraseña actual no es correcta" });
  }

  const { salt, hash } = await hashPassword(nueva);
  await store.setJSON(sesion.u, { ...datos, salt, hash });
  return json(200, { ok: true });
};

export const config = { path: "/api/cambiar-password" };