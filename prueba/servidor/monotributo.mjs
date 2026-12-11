// Recategorización del monotributo: categorías vigentes (las que publica la web del estudio, tomadas de ARCA)
// y el cálculo de la próxima recategorización de un cliente con lo que facturó en Facturá Fácil.
import { q, uno } from './db.mjs';
import { hoy, r2 } from './reglas.mjs';

const URL_CATEGORIAS = process.env.MONOTRIBUTO_URL || 'https://estudioquacquarini.com.ar/datos/monotributo.json';
const HORAS = 6;
let cache = null, cacheEn = 0;

// Lee las categorías; si la web no responde usa la última copia guardada en la base
export async function categorias() {
  if (cache && Date.now() - cacheEn < HORAS * 3600e3) return cache;
  try {
    const r = await fetch(URL_CATEGORIAS, { signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (!Array.isArray(j.categorias) || !j.categorias.length) throw new Error('sin categorías');
    cache = { vigencia: j.vigencia || '', categorias: j.categorias.map(c => ({
      categoria: String(c.categoria).toUpperCase(), ingresos: Number(c.ingresos),
      cuota_servicios: Number(c.totalServicios) || null, cuota_ventas: Number(c.totalVentas) || null })) };
    cacheEn = Date.now();
    await q(`INSERT INTO ajustes (clave, valor) VALUES ('monotributo', $1) ON CONFLICT (clave) DO UPDATE SET valor = $1`, [JSON.stringify(cache)]).catch(() => {});
    return cache;
  } catch (e) {
    const g = await uno(`SELECT valor FROM ajustes WHERE clave = 'monotributo'`).catch(() => null);
    if (g) { cache = JSON.parse(g.valor); cacheEn = Date.now() - (HORAS - 0.5) * 3600e3; return cache; } // reintenta en media hora
    return null;
  }
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const ultimoDia = (a, m) => new Date(Date.UTC(a, m, 0)).getUTCDate();

// Próxima recategorización: hasta el 5 de febrero (mira enero a diciembre del año anterior)
// o hasta el 5 de agosto (mira julio del año anterior a junio). Pasado el día 5 ya cuenta la siguiente.
export function proximaRecat(fecha = hoy()) {
  const [a, m, d] = fecha.split('-').map(Number);
  let lim;
  if (m === 1 || (m === 2 && d <= 5)) lim = [a, 2];
  else if (m < 8 || (m === 8 && d <= 5)) lim = [a, 8];
  else lim = [a + 1, 2];
  const [la, lm] = lim;
  const desde = lm === 2 ? `${la - 1}-01-01` : `${la - 1}-07-01`;
  const hasta = lm === 2 ? `${la - 1}-12-31` : `${la}-06-30`;
  return {
    limite: `${la}-${String(lm).padStart(2, '0')}-05`, limite_txt: `5 de ${MESES[lm - 1]} de ${la}`,
    desde, hasta, periodo_txt: lm === 2 ? `enero a diciembre de ${la - 1}` : `julio de ${la - 1} a junio de ${la}`,
    cerrado: fecha > hasta,
  };
}

// Categoría que corresponde a un monto anual (null = supera la última: queda fuera del monotributo)
export function categoriaPara(tabla, monto) {
  return tabla.categorias.find(c => monto <= c.ingresos) || null;
}

// Evalúa la recategorización de un cliente con lo que facturó en el período
function evaluar(c, facturado, tabla, p) {
  const ventas = Number(c.concepto) === 1; // solo productos: cuota de venta de cosas muebles; si no, la de servicios
  const conCuota = x => x && { categoria: x.categoria, ingresos: x.ingresos, cuota: ventas ? x.cuota_ventas : x.cuota_servicios };
  const res = { ...p, facturado, vigencia: tabla?.vigencia || '', tabla_ok: !!tabla };
  // Menos de 6 meses de actividad al cierre del período: no se recategoriza
  if (c.inicio_actividades) {
    const [ia, im, id] = String(c.inicio_actividades instanceof Date ? c.inicio_actividades.toISOString() : c.inicio_actividades).slice(0, 10).split('-').map(Number);
    const seis = new Date(Date.UTC(ia, im - 1 + 6, Math.min(id, ultimoDia(ia, im + 6)))).toISOString().slice(0, 10);
    if (seis > p.hasta) res.nueva_actividad = true;
  }
  if (!tabla) return res;
  res.actual = conCuota(tabla.categorias.find(x => x.categoria === String(c.categoria || '').toUpperCase())) || null;
  const nueva = categoriaPara(tabla, facturado);
  res.excluido = !nueva;
  res.corresponde = conCuota(nueva);
  const orden = x => tabla.categorias.findIndex(y => y.categoria === x);
  res.cambio = res.nueva_actividad ? 'nueva' : res.excluido ? 'excluido' : !res.actual ? 'sin_categoria'
    : orden(nueva.categoria) > orden(res.actual.categoria) ? 'sube' : orden(nueva.categoria) < orden(res.actual.categoria) ? 'baja' : 'igual';
  return res;
}

const SUMA = `COALESCE(SUM(CASE WHEN tipo_cbte IN (3, 8, 13) THEN -importe_total ELSE importe_total END), 0)`;

// Un cliente (para el tope de su categoría)
export async function recategorizacion(c, ent) {
  const tabla = await categorias(), p = proximaRecat();
  const t = await uno(`SELECT ${SUMA} AS f FROM facturas WHERE cuit_cliente = $1 AND entorno = $2 AND estado = 'autorizada' AND fecha BETWEEN $3 AND $4`,
    [c.cuit, ent, p.desde, p.hasta]);
  return evaluar(c, r2(+t.f), tabla, p);
}

// Todos los monotributistas activos, para el panel de la pantalla de ingreso
export async function recategorizacionTodos(ent, MONOTRIBUTO) {
  const tabla = await categorias(), p = proximaRecat();
  const filas = await q(`SELECT c.cuit, c.razon_social, c.nombre_fantasia, c.categoria, c.concepto, c.inicio_actividades, c.email, c.celular,
      (SELECT ${SUMA} FROM facturas f WHERE f.cuit_cliente = c.cuit AND f.entorno = $2 AND f.estado = 'autorizada' AND f.fecha BETWEEN $3 AND $4) AS f
    FROM clientes c WHERE c.activo AND c.condicion_iva = $1 ORDER BY c.razon_social`, [MONOTRIBUTO, ent, p.desde, p.hasta]);
  const prioridad = { excluido: 0, sube: 1, sin_categoria: 2, baja: 3, igual: 4, nueva: 5 };
  const clientes = filas.map(c => {
    const { desde, hasta, limite, limite_txt, periodo_txt, cerrado, vigencia, tabla_ok, ...r } = evaluar(c, r2(+c.f), tabla, p);
    return { cuit: c.cuit, nombre: c.razon_social, email: c.email || '', celular: c.celular || '', ...r };
  }).sort((a, b) => (prioridad[a.cambio] ?? 9) - (prioridad[b.cambio] ?? 9));
  return { ...p, vigencia: tabla?.vigencia || '', tabla_ok: !!tabla, clientes };
}
