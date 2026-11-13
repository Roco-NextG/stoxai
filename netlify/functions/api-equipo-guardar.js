export default async (request) => {
  try {
    const body = await request.json();
    const isUpdate = !!(body && body.id);
    const url = isUpdate
      ? `https://stockserver.tail78d0c3.ts.net/glab-api/api/equipos/${encodeURIComponent(body.id)}`
      : "https://stockserver.tail78d0c3.ts.net/glab-api/api/equipos";
    const response = await fetch(url, {
      method: isUpdate ? "PUT" : "POST",
      headers: { "Content-Type": "application/json", "x-api-key": "GlabAPI2026SecureKey" },
      body: JSON.stringify(body)
    });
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

export const config = { path: "/api/equipo-guardar" };
