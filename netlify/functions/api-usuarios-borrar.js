// FILE: netlify/functions/api-usuarios-borrar.js
import { normalizarUsuario, errorUsuario, esReservado } from "../lib/validacion.js";
import { exigirRol, almacenUsuarios, nombreAdmin, json, leerJson } from "../lib/cuentas.js";

// Borrado de cuenta (solo admin).
//
// OJO: borrar una cuenta NO cierra su sesion abierta; la cookie firmada sigue
// valida hasta su "exp" (24 h). Cambiar SESSION_SECRET invalida todas las sesiones.
export default async (request) => {
  if (request.method !== "POST") return json(405, { error: "metodo no permitido" });
  const { respuesta } = await exigirRol(request, "admin");
  if (respuesta) return respuesta;

  const body = await leerJson(request);
  const usuario = normalizarUsuario(body.usuario);
  if (errorUsuario(usuario)) return json(400, { error: errorUsuario(usuario) });
  if (esReservado(usuario, nombreAdmin())) return json(400, { error: "esa cuenta no se puede borrar" });

  const store = almacenUsuarios();
  if (!(await store.get(usuario, { type: "json" }))) return json(404, { error: "usuario no encontrado" });
  await store.delete(usuario);
  return json(200, { ok: true });
};

export const config = { path: "/api/usuarios-borrar" };