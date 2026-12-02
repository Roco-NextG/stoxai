// FILE: netlify/functions/api-usuarios-editar.js
import { normalizarUsuario, errorUsuario, errorPassword, errorRolAsignable, esReservado } from "../lib/validacion.js";
import { exigirRol, almacenUsuarios, hashPassword, publico, nombreAdmin, json, leerJson } from "../lib/cuentas.js";

// Edicion de cuenta (solo admin): rol, activo y/o restablecer contraseña.
//
// OJO: desactivar una cuenta NO cierra su sesion abierta. La cookie firmada sigue
// valida hasta que caduque su "exp" (24 h; 30 dias en el kiosko), porque la edge
// function solo verifica la firma y no consulta el almacen. Para expulsar a todos
// de inmediato, cambia SESSION_SECRET en Netlify (invalida todas las sesiones).
export default async (request) => {
  if (request.method !== "POST") return json(405, { error: "metodo no permitido" });
  const { respuesta } = await exigirRol(request, "admin");
  if (respuesta) return respuesta;

  const body = await leerJson(request);
  const usuario = normalizarUsuario(body.usuario);
  if (errorUsuario(usuario)) return json(400, { error: errorUsuario(usuario) });
  if (esReservado(usuario, nombreAdmin())) {
    return json(400, { error: "el admin no se edita desde aqui (ni puede desactivarse)" });
  }

  const store = almacenUsuarios();
  const datos = await store.get(usuario, { type: "json" });
  if (!datos) return json(404, { error: "usuario no encontrado" });

  const nuevo = { ...datos };
  if (body.rol !== undefined) {
    const err = errorRolAsignable(body.rol);
    if (err) return json(400, { error: err });
    nuevo.rol = body.rol;
  }
  if (body.activo !== undefined) {
    if (typeof body.activo !== "boolean") return json(400, { error: "activo debe ser true o false" });
    nuevo.activo = body.activo;
  }
  if (body.password !== undefined) {
    const err = errorPassword(body.password);
    if (err) return json(400, { error: err });
    Object.assign(nuevo, await hashPassword(body.password));
  }

  await store.setJSON(usuario, nuevo);
  return json(200, { ok: true, usuario: publico(usuario, nuevo) });
};

export const config = { path: "/api/usuarios-editar" };