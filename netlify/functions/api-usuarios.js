// FILE: netlify/functions/api-usuarios.js
import { exigirRol, almacenUsuarios, publico, nombreAdmin, json } from "../lib/cuentas.js";

// Lista de cuentas (solo admin). Nunca devuelve hash ni salt.
export default async (request) => {
  if (request.method !== "GET") return json(405, { error: "metodo no permitido" });
  const { respuesta } = await exigirRol(request, "admin");
  if (respuesta) return respuesta;

  const store = almacenUsuarios();
  const { blobs } = await store.list();
  const usuarios = [];
  for (const b of blobs) {
    const datos = await store.get(b.key, { type: "json" });
    if (datos) usuarios.push(publico(b.key, datos));
  }
  usuarios.sort((a, b) => a.usuario.localeCompare(b.usuario));
  return json(200, { admin: nombreAdmin(), usuarios });
};

export const config = { path: "/api/usuarios" };