// FILE: netlify/functions/enchufes-get-schedule.js
import { getStore } from "@netlify/blobs";
import { claveFansValida } from "../lib/cuentas.js";

const DEFAULT_SCHEDULE = { auto: false, shutoffTime: "18:00" };

export default async (request) => {
  // Acepta API_SECRET (scripts del servidor) y FANS_UI_KEY (navegador)
  if (!claveFansValida(request)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" }
    });
  }

  try {
    const store = getStore("enchufes");
    const schedule = (await store.get("schedule", { type: "json" })) || DEFAULT_SCHEDULE;

    return new Response(JSON.stringify(schedule), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
};

export const config = {
  path: "/api/schedule"
};