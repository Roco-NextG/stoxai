import { exigirRol } from "../lib/cuentas.js";

// Crear tarjeta. Exige sesion con rol user o admin (un guest no puede crear) y pasa al servidor
// quien crea (x-usuario, x-rol): alli se aplican las reglas de fechas.
function nombreDe(sesion) {
  return String((sesion && (sesion.u ?? sesion.usuario ?? sesion.sub)) || "").toLowerCase();
}

export default async (request) => {
  try {
    const { respuesta, sesion } = await exigirRol(request, "user");
    if (respuesta) return respuesta;
    const usuario = nombreDe(sesion);
    if (!usuario) {
      return new Response(JSON.stringify({ success: false, message: "No se pudo identificar tu usuario en la sesion. Vuelve a iniciar sesion." }), {
        status: 403, headers: { "Content-Type": "application/json" }
      });
    }
    const body = await request.json();
    const response = await fetch(
      "https://stockserver.tail78d0c3.ts.net/glab-api/api/kanban/tarjetas",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": process.env.GLAB_API_KEY, "x-usuario": usuario, "x-rol": String(sesion.r) },
        body: JSON.stringify(body)
      }
    );
    const data = await response.json();
    return new Response(JSON.stringify(data), {
      status: response.status,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
    });
  } catch (error) {
    return new Response(JSON.stringify({ success: false, message: error.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
};

export const config = { path: "/api/add-kanban-tarjeta" };
