// FILE: netlify/functions/api-responsables.js
import { exigirRol, almacenUsuarios, json } from "../lib/cuentas.js";

// Lista de cuentas que pueden ser responsables de un test: solo rol "user" y activas.
// Devuelve unicamente el nombre de usuario (nunca hash, salt ni otros datos).
// La puede leer cualquier user o admin (los guest no).
export default async (request) => {
  if (request.method !== "GET") return json(405, { error: "metodo no permitido" });
  const { respuesta } = await exigirRol(request, "user");
  if (respuesta) return respuesta;

  const store = almacenUsuarios();
  const { blobs } = await store.list();
  const responsables = [];
  for (const b of blobs) {
    const datos = await store.get(b.key, { type: "json" });
    if (datos && datos.rol === "user" && datos.activo !== false) responsables.push({ usuario: b.key });
  }
  responsables.sort((a, b) => a.usuario.localeCompare(b.usuario));
  return json(200, { responsables });
};

export const config = { path: "/api/responsables" };
