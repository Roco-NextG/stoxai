export default async (request) => {
  try {
    const { tarjeta_id, etiqueta_id } = await request.json();
    const response = await fetch(
      `https://stockserver.tail78d0c3.ts.net/glab-api/api/kanban/tarjetas/${tarjeta_id}/etiquetas`,
      { method: "POST", headers: { "Content-Type": "application/json", "x-api-key": process.env.GLAB_API_KEY }, body: JSON.stringify({ etiqueta_id }) }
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

export const config = { path: "/api/add-kanban-tarjeta-etiqueta" };
