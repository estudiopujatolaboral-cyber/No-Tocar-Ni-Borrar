// Función de Netlify: atiende todas las direcciones /api/... de la página
import { responder } from '../../servidor/rutas.mjs';

export default async (req, context) => {
  const url = new URL(req.url);
  let body = {};
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    try { body = await req.json(); } catch (e) { body = {}; }
  }
  const r = await responder({
    metodo: req.method, path: url.pathname, body, params: url.searchParams,
    headers: Object.fromEntries(req.headers), ip: context.ip,
  });
  return new Response(JSON.stringify(r.json), {
    status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
};

export const config = { path: '/api/*' };
