import { cookieBorrar } from "../lib/sesion.js";

// Borra la cookie de sesion. POST desde el menu; GET redirige a /login.
export default async (request) => {
  if (request.method === "GET") {
    return new Response(null, {
      status: 302,
      headers: { Location: "/login", "Set-Cookie": cookieBorrar(), "Cache-Control": "no-store" },
    });
  }
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "Content-Type": "application/json", "Set-Cookie": cookieBorrar(), "Cache-Control": "no-store" },
  });
};

export const config = { path: "/api/logout" };