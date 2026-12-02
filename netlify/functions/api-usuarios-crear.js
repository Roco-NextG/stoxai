import {
  normalizarUsuario,
  errorUsuario,
  errorPassword,
  errorRolAsignable,
  esReservado,
} from "../lib/validacion.js";
import { exigirRol, almacenUsuarios, hashPassword, publico, nombreAdmin, json, leerJson } from "../lib/cuentas.js";

// Alta de cuenta (solo admin). Rol guest o user; nunca admin.
export default async (request) => {
  if (request.method !== "POST") return json(405, { error: "metodo no permitido" });
  const { sesion, respuesta } = await exigirRol(request, "admin");
  if (respuesta) return respuesta;

  const body = await leerJson(request);
  const usuario = normalizarUsuario(body.usuario);
  const rol = body.rol;
  const password = body.password;
  const err = errorUsuario(usuario) || errorRolAsignable(rol) || errorPassword(password);
  if (err) return json(400, { error: err });
  if (esReservado(usuario, nombreAdmin())) return json(400, { error: "ese nombre de usuario esta reservado" });

  const store = almacenUsuarios();
  if (await store.get(usuario, { type: "json" })) return json(409, { error: "ese usuario ya existe" });

  const { salt, hash } = await hashPassword(password);
  const datos = { rol, salt, hash, activo: true, creado: new Date().toISOString(), creado_por: sesion.u };
  const r = await store.setJSON(usuario, datos, { onlyIfNew: true });
  if (r && r.modified === false) return json(409, { error: "ese usuario ya existe" });
  return json(201, { ok: true, usuario: publico(usuario, datos) });
};

export const config = { path: "/api/usuarios-crear" };