// Las direcciones /api que usa la página (las mismas que responde simulador.js)
import {
  ErrorHttp, TIPOS_CBTE, CONDICIONES_IVA_RECEPTOR, CONDICIONES_POR_LETRA, ALICUOTAS_IVA, CONDICIONES_VENTA, DOC_TIPOS, TOPE_CF,
  MONOTRIBUTO, validarCuit, aplicarDatos, prepararFactura, prepararNotaCredito, prepararNotaDebito, tiposDe, hoy, sumarDias, r2, numeroTxt, linkQr,
} from './reglas.mjs';
import { q, uno } from './db.mjs';
import { validarAcceso, leer, hashClave, claveOk, abrirSesion, frenoLogin } from './sesion.mjs';
import * as arca from './arca.mjs';
import { recategorizacion, recategorizacionTodos } from './monotributo.mjs';

const num = x => x == null ? null : Number(x);

/* ---------- Armado de respuestas ---------- */
async function clienteDict(c) {
  const ent = arca.entorno(), mes = hoy().slice(0, 7), desde = sumarDias(hoy(), -365);
  const t = await uno(`SELECT
      COALESCE(SUM(CASE WHEN tipo_cbte IN (3, 8, 13) THEN -importe_total ELSE importe_total END) FILTER (WHERE estado = 'autorizada' AND fecha > $3), 0) AS f12,
      COALESCE(SUM(CASE WHEN tipo_cbte IN (3, 8, 13) THEN -importe_total ELSE importe_total END) FILTER (WHERE estado = 'autorizada' AND fecha LIKE $4), 0) AS mes_total,
      COALESCE(SUM(CASE WHEN tipo_cbte IN (3, 8, 13) THEN -importe_neto ELSE importe_neto END) FILTER (WHERE estado = 'autorizada' AND fecha LIKE $4), 0) AS mes_neto,
      COALESCE(SUM(CASE WHEN tipo_cbte IN (3, 8, 13) THEN -importe_iva ELSE importe_iva END) FILTER (WHERE estado = 'autorizada' AND fecha LIKE $4), 0) AS mes_iva,
      COUNT(*) FILTER (WHERE estado = 'autorizada' AND fecha LIKE $4 AND tipo_cbte IN (1, 6, 11)) AS mes_n,
      COUNT(*) AS total
    FROM facturas WHERE cuit_cliente = $1 AND entorno = $2`, [c.cuit, ent, desde, mes + '%']);
  const f12 = r2(+t.f12 + Number(c.ajuste_facturado_12m || 0));
  const recat = c.condicion_iva === MONOTRIBUTO ? await recategorizacion(c, ent).catch(() => null) : null;
  const tope = recat?.actual?.ingresos || Number(c.tope_anual); // el tope sale de la tabla vigente; si no, el cargado a mano
  return {
    id: c.cuit, cuit: c.cuit, razon_social: c.razon_social, nombre_fantasia: c.nombre_fantasia || '', domicilio: c.domicilio, iibb: c.iibb, condicion_iva: c.condicion_iva,
    email: c.email || '', celular: c.celular || '', // para mandarle el original de sus facturas
    tipos_cbte: tiposDe(c.condicion_iva), letras: tiposDe(c.condicion_iva).map(x => x.letra),
    categoria: c.categoria, tope_anual: tope, punto_venta: c.punto_venta, concepto: c.concepto,
    inicio_actividades: c.inicio_actividades || null, activo: c.activo, baja_en: c.baja_en,
    facturado_mes: r2(+t.mes_total), facturas_mes: +t.mes_n, facturado_mes_neto: r2(+t.mes_neto), iva_debito_mes: r2(+t.mes_iva),
    facturado_12m: f12, pct_tope: c.condicion_iva === MONOTRIBUTO && tope ? Math.round(f12 / tope * 1000) / 10 : null,
    facturas_emitidas: +t.total, entorno: ent, recat,
  };
}

// Período facturado (servicios): el mes de la factura, igual que lo que se informa a ARCA
function fechasServicio(concepto, fecha) {
  if (concepto !== 2 && concepto !== 3) return { fch_serv_desde: null, fch_serv_hasta: null, fch_vto_pago: null };
  const [a, m] = fecha.split('-'), ultimo = new Date(Date.UTC(+a, +m, 0)).getUTCDate();
  return { fch_serv_desde: `${a}-${m}-01`, fch_serv_hasta: `${a}-${m}-${String(ultimo).padStart(2, '0')}`, fch_vto_pago: fecha };
}

// Notas de crédito hechas sobre las facturas (lo acreditado de cada una) y datos de la factura asociada
async function extrasNc(filas) {
  const ids = filas.map(f => f.id), asoc = filas.map(f => f.asociada_id).filter(Boolean);
  const acred = ids.length ? await q(`SELECT asociada_id,
        SUM(CASE WHEN tipo_cbte IN (3, 8, 13) THEN importe_total ELSE 0 END) AS t,
        SUM(CASE WHEN tipo_cbte IN (2, 7, 12) THEN importe_total ELSE 0 END) AS d
      FROM facturas WHERE asociada_id = ANY($1::int[]) AND estado IN ('autorizada', 'pendiente') GROUP BY asociada_id`, [ids]) : [];
  const orig = asoc.length ? await q('SELECT id, tipo_cbte, punto_venta, numero, fecha FROM facturas WHERE id = ANY($1::int[])', [asoc]) : [];
  return { acred: Object.fromEntries(acred.map(r => [r.asociada_id, +r.t])), deb: Object.fromEntries(acred.map(r => [r.asociada_id, +r.d])), orig: Object.fromEntries(orig.map(r => [r.id, r])) };
}

function facturaDict(f, c, x = { acred: {}, deb: {}, orig: {} }) {
  const T = TIPOS_CBTE[f.tipo_cbte], alic = f.alicuota_id ? ALICUOTAS_IVA.find(a => a.id === f.alicuota_id).pct : null;
  const base = {
    id: f.id, tipo_cbte: f.tipo_cbte, letra: T.letra, tipo_nombre: T.nombre, cod: T.cod,
    numero: numeroTxt(f.punto_venta, f.numero), punto_venta: f.punto_venta, nro: f.numero, fecha: f.fecha, concepto: f.concepto,
    cliente_id: c.cuit, cliente: c.razon_social, cuit: c.cuit, emisor_condicion: c.condicion_iva,
    receptor: f.receptor_nombre, receptor_domicilio: f.receptor_domicilio, doc_tipo: f.doc_tipo, doc_nro: f.doc_nro,
    condicion_iva_receptor: CONDICIONES_IVA_RECEPTOR[f.condicion_iva_receptor_id] || '',
    ...fechasServicio(f.concepto, f.fecha),
    detalle: f.detalle, importe_neto: num(f.importe_neto), importe_iva: num(f.importe_iva), alicuota: alic,
    importe_total: num(f.importe_total), condicion_venta: f.condicion_venta,
    estado: f.estado, cae: f.cae, cae_vto: f.cae_vto, observaciones: f.observaciones, entorno: f.entorno,
    clase: T.clase,
  };
  if (T.clase === 'factura') { // lo acreditado (notas de crédito), lo debitado (notas de débito) y lo que queda
    base.acreditado = r2(x.acred[f.id] || 0);
    base.debitado = r2((x.deb || {})[f.id] || 0);
    base.saldo = r2(num(f.importe_total) + base.debitado - base.acreditado);
  } else if (f.asociada_id && x.orig[f.asociada_id]) {
    const o = x.orig[f.asociada_id];
    base.asociada = { id: o.id, tipo_nombre: TIPOS_CBTE[o.tipo_cbte].nombre, numero: numeroTxt(o.punto_venta, o.numero), fecha: o.fecha };
  }
  if (f.estado === 'autorizada' && f.entorno !== 'simulado') base.qr = linkQr({ ...f, cuit: c.cuit, importe_total: num(f.importe_total) });
  return base;
}

// ¿El estudio está conectado a ARCA? Certificado cargado y vigente, y ARCA responde.
async function estadoEstudio() {
  const cfg = await arca.configuracion('produccion');
  if (!cfg?.certificado) return { conectado: false, motivo: 'falta cargar el certificado del estudio' };
  const dias = Math.floor((new Date(cfg.cert_vence) - Date.now()) / 864e5);
  if (dias < 0) return { conectado: false, motivo: 'venció el certificado del estudio' };
  try {
    const s = await arca.estadoServidores('produccion');
    if ([s.app, s.base, s.autenticacion].some(x => x !== 'OK')) return { conectado: false, motivo: 'ARCA está con problemas' };
  } catch (e) { return { conectado: false, motivo: 'ARCA no responde' }; }
  return { conectado: true, cert_vence: cfg.cert_vence, dias_cert: dias };
}

/* ---------- ¿El cliente ya puede facturar en ARCA? ----------
   Al agregar o cambiar un cliente se le pregunta a ARCA el último comprobante de su punto de venta:
   si responde, la delegación al estudio y el punto de venta Web Services están bien. */
async function chequearArca(c) {
  const ent = arca.entorno();
  if (ent === 'simulado') return null;
  const pv = c.punto_venta, tipo = tiposDe(c.condicion_iva)[0].id;
  const global = await estadoEstudio();
  if (!global.conectado) return { ok: false, corto: global.motivo, mensaje: `No se puede facturar: ${global.motivo}. Avisale al administrador.` };
  try {
    await arca.ultimoAutorizado(c.cuit, pv, tipo);
    return { ok: true, corto: 'puede facturar', mensaje: 'ARCA confirmó que ya puede facturar', cert_dias: global.dias_cert };
  } catch (e) {
    const t = e.message || '';
    let mensaje, corto;
    if (e instanceof arca.ArcaSinRespuesta) { corto = 'ARCA no responde'; mensaje = 'ARCA no respondió. Probá de nuevo en un rato.'; }
    else if ((e.codigos || []).includes(11002) || /punto de venta/i.test(t)) {
      corto = `el punto de venta ${pv} no está habilitado para Web Services`;
      mensaje = `El punto de venta ${pv} no está habilitado para Web Services en ARCA. Revisá que el cliente lo haya creado con un sistema que termine en "Web Services" (paso 1C de la guía) y que el número coincida.`;
    } else if ((e.codigos || []).some(x => x >= 600 && x <= 602) || /relaci|autoriz|representa/i.test(t)) {
      corto = 'falta la autorización en ARCA';
      mensaje = 'Falta la autorización en ARCA: o el cliente todavía no delegó Facturación Electrónica al titular del certificado del estudio (paso 1A de la guía), o todavía no se aceptó esa delegación desde la CUIT del estudio eligiendo el computador fiscal facturafacil (paso 1B). Si la delegación se hizo hoy, puede tardar hasta 12 horas en tomarse: probá de nuevo más tarde. Si sigue igual, avisale al administrador.';
    } else { corto = 'ARCA devolvió un error'; mensaje = 'ARCA respondió: ' + t; }
    return { ok: false, corto, mensaje };
  }
}

/* ---------- Emisión con ARCA ---------- */
// Facturas que quedaron sin respuesta de ARCA: se buscan en ARCA para saber si se autorizaron
async function verificarPendientes(cuit, filtro = {}) {
  const ent = arca.entorno();
  const pend = await q(`SELECT * FROM facturas WHERE cuit_cliente = $1 AND entorno = $2 AND estado = 'pendiente'
      AND ($3::int IS NULL OR (punto_venta = $3 AND tipo_cbte = $4)) AND creado < now() - interval '20 seconds' ORDER BY id LIMIT 5`,
    [cuit, ent, filtro.pv ?? null, filtro.tipo ?? null]);
  for (const f of pend) {
    if (ent === 'simulado') { await q("UPDATE facturas SET estado = 'rechazada', observaciones = 'No se completó' WHERE id = $1", [f.id]); continue; }
    try {
      const r = await arca.consultar(cuit, f.punto_venta, f.tipo_cbte, f.numero);
      if (r && Math.abs(r.importe_total - Number(f.importe_total)) < 0.01) {
        await q("UPDATE facturas SET estado = 'autorizada', cae = $2, cae_vto = $3 WHERE id = $1", [f.id, r.cae, r.cae_vto]);
      } else if (r) {
        await q("UPDATE facturas SET estado = 'rechazada', observaciones = 'Ese número lo usó otro comprobante en ARCA' WHERE id = $1", [f.id]);
      } else {
        await q("UPDATE facturas SET estado = 'rechazada', observaciones = 'No llegó a ARCA: no se emitió' WHERE id = $1", [f.id]);
      }
    } catch (e) { if (!(e instanceof arca.ArcaSinRespuesta)) throw e; }
  }
}

async function emitir(c, body, f = prepararFactura(c, body)) {
  const ent = arca.entorno();
  if (ent !== 'simulado') {
    await verificarPendientes(c.cuit, { pv: f.punto_venta, tipo: f.tipo_cbte });
    const sigue = await uno("SELECT 1 FROM facturas WHERE cuit_cliente = $1 AND entorno = $2 AND estado = 'pendiente' AND punto_venta = $3 AND tipo_cbte = $4",
      [c.cuit, ent, f.punto_venta, f.tipo_cbte]);
    if (sigue) throw new ErrorHttp(409, 'Hay un comprobante anterior esperando respuesta de ARCA. Esperá unos segundos y probá de nuevo.');
  }

  for (let intento = 0; ; intento++) {
    // Número: en ARCA, el último autorizado + 1. En simulado, el último guardado + 1.
    f.numero = ent === 'simulado'
      ? +(await uno('SELECT COALESCE(MAX(numero), 0) AS n FROM facturas WHERE cuit_cliente = $1 AND entorno = $2 AND punto_venta = $3 AND tipo_cbte = $4',
        [c.cuit, ent, f.punto_venta, f.tipo_cbte])).n + 1
      : await arca.ultimoAutorizado(c.cuit, f.punto_venta, f.tipo_cbte) + 1;

    const fila = await uno(`INSERT INTO facturas (cuit_cliente, entorno, tipo_cbte, punto_venta, numero, fecha, concepto, doc_tipo, doc_nro,
        receptor_nombre, receptor_domicilio, condicion_iva_receptor_id, detalle, importe_neto, importe_iva, importe_total, alicuota_id, condicion_venta, estado, asociada_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'pendiente',$19) RETURNING id`,
      [c.cuit, ent, f.tipo_cbte, f.punto_venta, f.numero, f.fecha, f.concepto, f.doc_tipo, f.doc_nro, f.receptor_nombre, f.receptor_domicilio,
        f.condicion_iva_receptor_id, f.detalle, f.importe_neto, f.importe_iva, f.importe_total, f.alicuota_id, f.condicion_venta, f.asociado ? f.asociado.id : null]);

    let r;
    try {
      r = ent === 'simulado' ? arca.caeSimulado(f.fecha) : await arca.solicitarCae(f);
    } catch (e) {
      if (e instanceof arca.ArcaSinRespuesta) {
        throw new ErrorHttp(504, 'ARCA no respondió. El comprobante quedó pendiente: en unos segundos se verifica sola en la lista de facturas. No la vuelvas a emitir.');
      }
      if (e instanceof arca.ArcaError) {
        // 10016: el número ya no es el próximo (otra factura salió al mismo tiempo): se reintenta con el siguiente
        if (e.codigos.includes(10016) && intento < 2) { await q('DELETE FROM facturas WHERE id = $1', [fila.id]); continue; }
        await q("UPDATE facturas SET estado = 'rechazada', observaciones = $2 WHERE id = $1", [fila.id, e.message.slice(0, 1000)]);
        throw new ErrorHttp(422, e.message);
      }
      throw e;
    }
    await q("UPDATE facturas SET estado = 'autorizada', cae = $2, cae_vto = $3, observaciones = $4 WHERE id = $1",
      [fila.id, r.cae, r.cae_vto, r.observaciones || '']);
    if (body.guardar_receptor !== false && f.doc_tipo !== 99 && !f.asociado) {
      await q(`INSERT INTO receptores (cuit_cliente, doc_tipo, doc_nro, nombre, domicilio, condicion_iva_receptor_id) VALUES ($1,$2,$3,$4,$5,$6)
               ON CONFLICT (cuit_cliente, doc_tipo, doc_nro) DO UPDATE SET nombre = $4, condicion_iva_receptor_id = $6,
                 domicilio = CASE WHEN $5 <> '' THEN $5 ELSE receptores.domicilio END`,
        [c.cuit, f.doc_tipo, f.doc_nro, f.receptor_nombre, f.receptor_domicilio, f.condicion_iva_receptor_id]);
    }
    const nueva = await uno('SELECT * FROM facturas WHERE id = $1', [fila.id]);
    return facturaDict(nueva, c, await extrasNc([nueva]));
  }
}

/* ---------- Enrutador ---------- */
export async function atender({ metodo, path, body = {}, headers = {}, ip = '', params = new URLSearchParams() }) {
  let m;
  const h = k => headers[k] || headers[k.toLowerCase()] || '';

  if (path === '/api/acceso' && metodo === 'POST') {
    return { acceso: await validarAcceso(body.codigo, !!body.recordar, ip || 'sin-ip') };
  }
  const esEstudio = !!leer(h('X-Acceso'), 'acceso'); // entró un empleado con el código del estudio
  const credenciales = async (cuit = body.usuario) => {
    const c = await uno('SELECT * FROM clientes WHERE cuit = $1', [String(cuit || '').replace(/\D/g, '')]);
    if (!c || !claveOk(body.password, c.password_hash)) throw new ErrorHttp(401, 'CUIT o contraseña incorrectos');
    return c;
  };

  // Ingreso con el CUIT y la contraseña: lo usan los empleados (con el código) y los clientes (sin el código)
  if (path === '/api/auth/login' && metodo === 'POST') {
    if (esEstudio) {
      const c = await credenciales();
      if (!c.activo) throw new ErrorHttp(403, `${c.razon_social} está dado de baja`);
      return abrirSesion(c, 'estudio');
    }
    const freno = await frenoLogin(ip || 'sin-ip');
    let c;
    try { c = await credenciales(); } catch (e) { await freno.fallo(); throw e; }
    await freno.ok();
    if (!c.activo) throw new ErrorHttp(401, 'Tu cuenta está dada de baja. Comunicate con el estudio.');
    return abrirSesion(c, 'cliente');
  }
  // Listas para armar los comprobantes: no tienen datos de nadie
  if (path === '/api/parametros') {
    return {
      condiciones_venta: CONDICIONES_VENTA,
      condiciones_iva_receptor: Object.entries(CONDICIONES_IVA_RECEPTOR).map(([id, nombre]) => ({ id: +id, nombre })),
      condiciones_por_letra: CONDICIONES_POR_LETRA, alicuotas_iva: ALICUOTAS_IVA,
      doc_tipos: Object.entries(DOC_TIPOS).map(([id, nombre]) => ({ id: +id, nombre })),
      tope_consumidor_final: TOPE_CF, entorno: arca.entorno(),
    };
  }
  // Lo del estudio (clientes, recategorización, certificado) necesita el código del estudio.
  // Lo de la sesión de un cliente (sus facturas) solo necesita la sesión.
  const esSesion = /^\/api\/(me|me\/.*|receptores|facturas|facturas\/.*)$/.test(path);
  if (!esEstudio && !esSesion) throw new ErrorHttp(401, 'acceso');
  // Cambiar datos y dar de baja: alcanza con el CUIT, porque para llegar acá ya se puso el código del estudio
  const porCuit = async cuit => {
    const c = await uno('SELECT * FROM clientes WHERE cuit = $1', [String(cuit || '').replace(/\D/g, '')]);
    if (!c) throw new ErrorHttp(404, 'No hay ningún cliente cargado con ese CUIT');
    return c;
  };

  if (path === '/api/auth/reactivar' && metodo === 'POST') {
    const c = await credenciales();
    if (c.activo) throw new ErrorHttp(409, 'El cliente ya está activo');
    await q('UPDATE clientes SET activo = true, baja_en = NULL WHERE cuit = $1', [c.cuit]);
    return abrirSesion(c);
  }
  if (path === '/api/clientes' && metodo === 'POST') {
    const cuit = String(body.cuit || '').replace(/\D/g, '');
    if (!validarCuit(cuit)) throw new ErrorHttp(422, 'CUIT inválido');
    const ex = await uno('SELECT razon_social, activo FROM clientes WHERE cuit = $1', [cuit]);
    if (ex) {
      throw new ErrorHttp(409, !ex.activo
        ? `Ese CUIT ya está cargado (${ex.razon_social}) y está dado de baja: ingresá con su CUIT y contraseña para reactivarlo.`
        : `Ese CUIT ya está cargado (${ex.razon_social}): ingresá con su CUIT y contraseña.`);
    }
    const password = String(body.password || '');
    if (password.length < 6) throw new ErrorHttp(422, 'La contraseña tiene que tener al menos 6 caracteres');
    const c = { cuit, domicilio: '', iibb: '', nombre_fantasia: '', email: '', celular: '', categoria: '', tope_anual: 0, concepto: 2, inicio_actividades: null };
    aplicarDatos(c, body, true);
    const nuevo = await uno(`INSERT INTO clientes (cuit, razon_social, domicilio, iibb, condicion_iva, categoria, tope_anual, punto_venta, concepto, inicio_actividades, password_hash,
        nombre_fantasia, email, celular)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [cuit, c.razon_social, c.domicilio, c.iibb, c.condicion_iva, c.categoria, c.tope_anual, c.punto_venta, c.concepto, c.inicio_actividades, hashClave(password),
        c.nombre_fantasia, c.email, c.celular]);
    return { ...abrirSesion(nuevo), cliente: await clienteDict(nuevo), arca: await chequearArca(nuevo) };
  }
  // Panel de recategorización del monotributo (pantalla de ingreso, solo con el código del estudio)
  if (path === '/api/recategorizacion' && metodo === 'GET') return recategorizacionTodos(arca.entorno(), MONOTRIBUTO);
  if (path === '/api/clientes/acceso' && metodo === 'POST') return clienteDict(await porCuit(body.usuario));
  // Contraseña olvidada: el personal del estudio (ya entró con el código del estudio) le pone una nueva al cliente
  if ((m = path.match(/^\/api\/clientes\/(\d+)\/restablecer$/)) && metodo === 'POST') {
    const nueva = String(body.nueva_password || '');
    if (nueva.length < 6) throw new ErrorHttp(422, 'La contraseña nueva tiene que tener al menos 6 caracteres');
    const c = await uno('UPDATE clientes SET password_hash = $2, pw_version = pw_version + 1 WHERE cuit = $1 RETURNING razon_social',
      [m[1], hashClave(nueva)]);
    if (!c) throw new ErrorHttp(404, 'No hay ningún cliente cargado con ese CUIT');
    return { nombre: c.razon_social };
  }
  if ((m = path.match(/^\/api\/clientes\/(\d+)$/)) && metodo === 'PATCH') {
    const c = await porCuit(m[1]);
    const nueva = body.nueva_password ? String(body.nueva_password) : '';
    if (nueva && nueva.length < 6) throw new ErrorHttp(422, 'La contraseña nueva tiene que tener al menos 6 caracteres');
    aplicarDatos(c, body, false);
    const act = await uno(`UPDATE clientes SET razon_social = $2, domicilio = $3, iibb = $4, condicion_iva = $5, categoria = $6, tope_anual = $7,
        punto_venta = $8, concepto = $9, inicio_actividades = $10,
        password_hash = COALESCE($11, password_hash), pw_version = pw_version + $12,
        nombre_fantasia = $13, email = $14, celular = $15 WHERE cuit = $1 RETURNING *`,
      [c.cuit, c.razon_social, c.domicilio, c.iibb, c.condicion_iva, c.categoria, c.tope_anual, c.punto_venta, c.concepto, c.inicio_actividades,
        nueva ? hashClave(nueva) : null, nueva ? 1 : 0, c.nombre_fantasia, c.email, c.celular]);
    return { ...(await clienteDict(act)), arca: await chequearArca(act) };
  }
  if ((m = path.match(/^\/api\/clientes\/(\d+)\/baja$/)) && metodo === 'POST') {
    const c = await porCuit(m[1]);
    const n = +(await uno('SELECT COUNT(*) AS n FROM facturas WHERE cuit_cliente = $1 AND entorno = $2', [c.cuit, arca.entorno()])).n;
    if (!n) { // sin facturas: se borra (con las de prueba, si las tuviera)
      await q('DELETE FROM facturas WHERE cuit_cliente = $1', [c.cuit]);
      await q('DELETE FROM clientes WHERE cuit = $1', [c.cuit]);
      return { eliminado: true, nombre: c.razon_social };
    }
    if (!c.activo) throw new ErrorHttp(409, `${c.razon_social} ya está dado de baja`);
    await q('UPDATE clientes SET activo = false, baja_en = now(), pw_version = pw_version + 1 WHERE cuit = $1', [c.cuit]);
    return { eliminado: false, nombre: c.razon_social, facturas: n };
  }

  /* ---- Conexión con ARCA (certificado del estudio) ---- */
  if (path === '/api/arca' && metodo === 'GET') {
    const cfg = await arca.configuracion('produccion');
    return { produccion: cfg ? { cuit: cfg.cuit, csr: cfg.csr, certificado: !!cfg.certificado, cert_vence: cfg.cert_vence } : null };
  }
  // ¿Está conectado a ARCA? Certificado cargado y vigente, y ARCA responde. Lo muestra la franja de arriba.
  if (path === '/api/arca/estado' && metodo === 'GET') return estadoEstudio();
  if (path === '/api/arca/pedido' && metodo === 'POST') {
    const ent = 'produccion', cuit = String(body.cuit || '').replace(/\D/g, '');
    if (!validarCuit(cuit)) throw new ErrorHttp(422, 'CUIT del estudio inválido');
    return { csr: await arca.generarPedido(ent, cuit) };
  }
  if (path === '/api/arca/certificado' && metodo === 'POST') {
    try { return await arca.guardarCertificado('produccion', body.certificado); }
    catch (e) { if (e instanceof arca.ArcaError) throw new ErrorHttp(422, e.message); throw e; }
  }
  if (path === '/api/arca/probar' && metodo === 'POST') {
    const ent = 'produccion', cfg = await arca.configuracion(ent);
    if (!cfg?.certificado) throw new ErrorHttp(422, 'Falta cargar el certificado');
    const pasos = [];
    try {
      pasos.push('ARCA responde: ' + JSON.stringify(await arca.estadoServidores(ent)));
      const cuit = String(body.cuit || cfg.cuit).replace(/\D/g, ''), pv = +body.punto_venta || 1;
      const ult = await arca.ultimoAutorizado(cuit, pv, +body.tipo_cbte || 11, ent);
      pasos.push('Certificado y autorización: OK');
      pasos.push(`Último comprobante del punto de venta ${pv} de ${cuit}: ${ult}`);
      return { ok: true, pasos };
    } catch (e) {
      pasos.push('ERROR: ' + e.message);
      return { ok: false, pasos };
    }
  }

  /* ---- Con la sesión del cliente con el que se entró ---- */
  const auth = h('Authorization');
  const s = auth.startsWith('Bearer ') ? leer(auth.slice(7), 'sesion') : null;
  const c = s && await uno('SELECT * FROM clientes WHERE cuit = $1', [s.cuit]);
  if (!c || c.pw_version !== s.v) throw new ErrorHttp(401, 'Sesión inválida');
  if (!c.activo) throw new ErrorHttp(401, `${c.razon_social} está dado de baja`);

  if (path === '/api/me' && metodo === 'GET') return { ...(await clienteDict(c)), modo: s.m || 'estudio' };
  // El cliente cambia su propia contraseña (pide la actual); las otras sesiones de ese cliente se cierran
  if (path === '/api/me/clave' && metodo === 'POST') {
    if (!claveOk(body.actual, c.password_hash)) throw new ErrorHttp(422, 'La contraseña actual no es correcta');
    const nueva = String(body.nueva || '');
    if (nueva.length < 6) throw new ErrorHttp(422, 'La contraseña nueva tiene que tener al menos 6 caracteres');
    const act = await uno('UPDATE clientes SET password_hash = $2, pw_version = pw_version + 1 WHERE cuit = $1 RETURNING *', [c.cuit, hashClave(nueva)]);
    return abrirSesion(act, s.m || 'estudio');
  }
  if (path === '/api/me/arca' && metodo === 'GET') return chequearArca(c);
  if (path === '/api/receptores' && metodo === 'GET') {
    return q('SELECT id, doc_tipo, doc_nro, nombre, domicilio, condicion_iva_receptor_id FROM receptores WHERE cuit_cliente = $1 ORDER BY nombre', [c.cuit]);
  }
  if (path === '/api/facturas' && metodo === 'GET') {
    if (arca.entorno() !== 'simulado') await verificarPendientes(c.cuit).catch(() => {});
    const limite = Math.min(Math.max(+(params.get('limite') || 50), 1), 1000);
    const filas = await q('SELECT * FROM facturas WHERE cuit_cliente = $1 AND entorno = $2 ORDER BY id DESC LIMIT $3', [c.cuit, arca.entorno(), limite]);
    const x = await extrasNc(filas);
    return filas.map(f => facturaDict(f, c, x));
  }
  if (path === '/api/facturas' && metodo === 'POST') return emitir(c, body);
  if ((m = path.match(/^\/api\/facturas\/(\d+)\/nota-credito$/)) && metodo === 'POST') {
    const fac = await uno('SELECT * FROM facturas WHERE id = $1 AND cuit_cliente = $2 AND entorno = $3', [+m[1], c.cuit, arca.entorno()]);
    if (!fac) throw new ErrorHttp(404, 'No encontramos esa factura');
    const x = await extrasNc([fac]), saldo = r2(Number(fac.importe_total) + (x.deb[fac.id] || 0) - (x.acred[fac.id] || 0));
    return emitir(c, body, prepararNotaCredito(c, fac, body, saldo));
  }
  if ((m = path.match(/^\/api\/facturas\/(\d+)\/nota-debito$/)) && metodo === 'POST') {
    const fac = await uno('SELECT * FROM facturas WHERE id = $1 AND cuit_cliente = $2 AND entorno = $3', [+m[1], c.cuit, arca.entorno()]);
    if (!fac) throw new ErrorHttp(404, 'No encontramos esa factura');
    return emitir(c, body, prepararNotaDebito(c, fac, body));
  }
  throw new ErrorHttp(404, 'Not Found');
}

// Convierte errores en respuestas HTTP
export async function responder(pedido) {
  try {
    return { status: 200, json: await atender(pedido) };
  } catch (e) {
    if (e instanceof ErrorHttp) return { status: e.status, json: { detail: e.detail } };
    console.error(e);
    return { status: 500, json: { detail: 'Error del servidor: ' + e.message } };
  }
}
