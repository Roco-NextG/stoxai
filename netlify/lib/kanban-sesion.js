import { exigirRol } from "./cuentas.js";

// Para las funciones de tarjetas del Test Management: exige sesion con rol user o admin (un guest no escribe)
// y devuelve quien es, para que el servidor aplique los permisos del test (solo su responsable o el admin).
export async function exigirUsuario(request) {
  const { respuesta, sesion } = await exigirRol(request, "user");
  if (respuesta) return { respuesta };
  const usuario = String((sesion && (sesion.u ?? sesion.usuario ?? sesion.sub)) || "").toLowerCase();
  if (!usuario) {
    return {
      respuesta: new Response(
        JSON.stringify({ success: false, message: "No se pudo identificar tu usuario en la sesion. Vuelve a iniciar sesion." }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      )
    };
  }
  return { usuario, rol: String(sesion.r) };
}

export function cabecerasKanban(quien, extra = {}) {
  return { "x-api-key": process.env.GLAB_API_KEY, "x-usuario": quien.usuario, "x-rol": quien.rol, ...extra };
}
