/* Simulador del servidor de Facturá Fácil (versión de prueba).
   Hace de servidor y de ARCA para que la página funcione abriendo el archivo, sin servidor ni conexión.
   La usa el personal del estudio: entra con el CUIT y la contraseña de un cliente y factura a su nombre.
   Desde el ingreso también se agregan clientes, se cambian sus datos y se los da de baja (con su CUIT y
   contraseña). La baja borra al cliente si no tiene facturas; si tiene, se conservan y no se le puede
   facturar más. Un cliente dado de baja se reactiva entrando con su contraseña.
   Cada cliente emite las facturas que le corresponden según su condición frente al IVA (ver EMISORES):
   Responsable Inscripto → A y B; Monotributo o Exento → C.
   Validaciones como app/services/facturacion.py (facturafacil). El PDF lo arma pdf.js, con el diseño del comprobante de ARCA.
   Los datos se guardan en localStorage y se releen en cada pedido (si hay dos pestañas abiertas, ven lo mismo).
   El CAE es inventado: todo sale como "SIN VALIDEZ FISCAL (PRUEBA)". */
(function () {
  'use strict';
  const CLAVE = 'ff_prueba_db';
  const pad = (n, l) => String(n).padStart(l, '0');
  const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1, 2) + '-' + pad(d.getDate(), 2);
  const hoy = () => iso(new Date());
  const sumarDias = (f, n) => { const d = new Date(f + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };
  const dif = (a, b) => Math.round((new Date(a + 'T12:00:00') - new Date(b + 'T12:00:00')) / 864e5);
  const r2 = x => Math.round(x * 100) / 100;

  // ---- Tablas (app/arca/constantes.py)
  // Tipos de comprobante de ARCA: 1 = Factura A, 6 = Factura B, 11 = Factura C.
  const TIPOS_CBTE = {
    1: { letra: 'A', nombre: 'Factura A', cod: '001' },
    6: { letra: 'B', nombre: 'Factura B', cod: '006' },
    11: { letra: 'C', nombre: 'Factura C', cod: '011' },
  };
  // Qué facturas emite cada condición frente al IVA del cliente.
  // "Autónomo" no es una condición de IVA: en IVA un autónomo es Responsable Inscripto (o Exento).
  const MONOTRIBUTO = 'Responsable Monotributo';
  const EMISORES = {
    'IVA Responsable Inscripto': [1, 6],
    [MONOTRIBUTO]: [11],
    'IVA Sujeto Exento': [11],
  };
  const DOC_TIPOS = { 80: 'CUIT', 86: 'CUIL', 96: 'DNI', 99: 'Sin identificar' };
  const CONDICIONES_IVA_RECEPTOR = {
    1: 'IVA Responsable Inscripto', 4: 'IVA Sujeto Exento', 5: 'Consumidor Final', 6: 'Responsable Monotributo',
    7: 'Sujeto No Categorizado', 8: 'Proveedor del Exterior', 9: 'Cliente del Exterior', 10: 'IVA Liberado – Ley N° 19.640',
    13: 'Monotributista Social', 15: 'IVA No Alcanzado', 16: 'Monotributo Trabajador Independiente Promovido',
  };
  // Condiciones del receptor que admite cada letra (como FEParamGetCondicionIvaReceptor; verificar con ARCA).
  // A: Responsables Inscriptos y Monotributistas. B: el resto (consumidor final, exento, etc.). C: cualquiera.
  const CONDICIONES_POR_LETRA = { A: [1, 6, 13, 16], B: [4, 5, 7, 9, 10, 15], C: [1, 4, 5, 6, 7, 9, 10, 13, 15, 16] };
  // Alícuotas de IVA con su código de ARCA (FEParamGetTiposIva).
  const ALICUOTAS_IVA = [{ id: 5, pct: 21 }, { id: 4, pct: 10.5 }, { id: 6, pct: 27 }, { id: 8, pct: 5 }, { id: 9, pct: 2.5 }, { id: 3, pct: 0 }];
  const CONDICIONES_VENTA = ['Contado', 'Transferencia Bancaria', 'Tarjeta de Débito', 'Tarjeta de Crédito', 'Otros medios de pago electrónico', 'Cuenta Corriente', 'Cheque', 'Tiquet', 'Otra'];
  const TOPE_CF = 10000000;

  function validarCuit(c) {
    if (!/^\d{11}$/.test(c)) return false;
    const p = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    let s = 0; for (let i = 0; i < 10; i++) s += +c[i] * p[i];
    let dv = 11 - (s % 11); dv = dv === 11 ? 0 : dv === 10 ? 9 : dv;
    return dv === +c[10];
  }
  function caeSimulado() { let s = '7'; for (let i = 0; i < 13; i++) s += Math.floor(Math.random() * 10); return s; }

  // Importes según la letra. A: se carga el importe sin IVA y el IVA se suma.
  // B: se carga el precio final (IVA incluido) y se calcula el IVA contenido. C: no lleva IVA.
  function calcularImportes(tipo, monto, alicuotaId) {
    if (tipo === 11) return { importe_neto: r2(monto), importe_iva: 0, importe_total: r2(monto), alicuota_id: null };
    const pct = ALICUOTAS_IVA.find(a => a.id === alicuotaId).pct / 100;
    if (tipo === 1) {
      const neto = r2(monto), iva = r2(neto * pct);
      return { importe_neto: neto, importe_iva: iva, importe_total: r2(neto + iva), alicuota_id: alicuotaId };
    }
    const total = r2(monto), neto = r2(total / (1 + pct));
    return { importe_neto: neto, importe_iva: r2(total - neto), importe_total: total, alicuota_id: alicuotaId };
  }

  // ---- Datos de ejemplo: un cliente por cada condición frente al IVA
  const R = (id, doc_tipo, doc_nro, nombre, cond, domicilio = '') => ({ id, doc_tipo, doc_nro, nombre, domicilio, condicion_iva_receptor_id: cond });
  const DOM = {
    sur: 'Av. Pellegrini 2450 - Rosario, Santa Fe', gomez: 'Mitre 845 - Rosario, Santa Fe',
    roldan: 'Ruta 9 Km 312 - Roldán, Santa Fe', club: 'San Martín 500 - Pujato, Santa Fe',
  };

  function armarCuenta(cliente, receptores, plan) {
    // plan: [días atrás, receptor (0 = consumidor final), concepto, importe, condición de venta, tipo de comprobante]
    const numeros = {};
    const facturas = plan.map(([dias, r, detalle, monto, cv, tipo]) => {
      const rec = r ? receptores[r - 1] : null, fecha = sumarDias(hoy(), -dias);
      numeros[tipo] = (numeros[tipo] || 0) + 1; // cada tipo de comprobante lleva su propia numeración
      return {
        id: 0, tipo_cbte: tipo, punto_venta: cliente.punto_venta, numero: numeros[tipo], fecha, concepto: cliente.concepto,
        ...fechasServicio(cliente.concepto, fecha),
        doc_tipo: rec ? rec.doc_tipo : 99, doc_nro: rec ? rec.doc_nro : '0', receptor_nombre: rec ? rec.nombre : 'Consumidor Final',
        receptor_domicilio: rec ? rec.domicilio : '', condicion_iva_receptor_id: rec ? rec.condicion_iva_receptor_id : 5,
        detalle, ...calcularImportes(tipo, monto, 5), condicion_venta: CONDICIONES_VENTA[cv], estado: 'autorizada',
        cae: caeSimulado(), cae_vto: sumarDias(fecha, 10), observaciones: '', entorno: 'prueba',
      };
    });
    return { cliente: { password: 'prueba123', activo: true, baja_en: null, ajuste_facturado_12m: 0, nombre_fantasia: '', iibb: '', email: '', celular: '', ...cliente }, receptores, facturas };
  }
  // Servicios: período facturado (el mes de la factura) y vencimiento del pago (el día de la factura).
  // Es lo mismo que se le manda a ARCA en la versión real (servidor/arca.mjs y arca/Arca.php).
  function fechasServicio(concepto, fecha) {
    if (concepto !== 2 && concepto !== 3) return { fch_serv_desde: null, fch_serv_hasta: null, fch_vto_pago: null };
    const [a, m] = fecha.split('-'), ultimo = new Date(+a, +m, 0).getDate();
    return { fch_serv_desde: `${a}-${m}-01`, fch_serv_hasta: `${a}-${m}-${pad(ultimo, 2)}`, fch_vto_pago: fecha };
  }

  function datosIniciales() {
    const monotributo = armarCuenta({
      id: 1, cuit: '20123456786', razon_social: 'Martín Gómez', domicilio: 'San Martín 1250 - Rosario, Santa Fe',
      condicion_iva: MONOTRIBUTO, categoria: 'D', punto_venta: 3, concepto: 2, iibb: '0213456786',
      email: 'martin.gomez@ejemplo.com', celular: '341 6001234',
      tope_anual: 30628651.43, ajuste_facturado_12m: 1850000, inicio_actividades: '2021-03-01',
    }, [
      R(1, 80, '30712345671', 'Distribuidora del Sur S.R.L.', 1, DOM.sur), R(2, 80, '27301234568', 'María Laura Gómez', 6, DOM.gomez),
      R(3, 96, '28456789', 'Juan Pérez', 5), R(4, 80, '20223334440', 'Taller Mecánico Roldán', 1, DOM.roldan),
    ], [
      [318, 1, 'Honorarios profesionales', 1650000, 1, 11], [290, 2, 'Servicios prestados', 1420000, 4, 11], [262, 0, 'Asesoramiento', 980000, 0, 11],
      [236, 4, 'Mantenimiento mensual', 1750000, 1, 11], [205, 1, 'Honorarios profesionales', 1650000, 1, 11], [178, 3, 'Servicios prestados', 1210000, 4, 11],
      [150, 2, 'Servicios prestados', 1500000, 1, 11], [121, 0, 'Asesoramiento', 1100000, 0, 11], [93, 4, 'Mantenimiento mensual', 1850000, 1, 11],
      [64, 1, 'Honorarios profesionales', 1980000, 1, 11], [35, 2, 'Servicios prestados', 1640000, 4, 11], [9, 3, 'Servicios prestados', 1320000, 4, 11],
    ]);
    const inscripto = armarCuenta({
      id: 2, cuit: '27234567891', razon_social: 'Carolina Ruiz', domicilio: 'Córdoba 1840 - Rosario, Santa Fe',
      condicion_iva: 'IVA Responsable Inscripto', categoria: '', punto_venta: 2, concepto: 2,
      nombre_fantasia: 'RUIZ CONSULTORA', iibb: '0219876541', tope_anual: 0, inicio_actividades: '2016-08-01',
      email: 'carolina.ruiz@ejemplo.com', celular: '341 6005678',
    }, [
      R(1, 80, '30712345671', 'Distribuidora del Sur S.R.L.', 1, DOM.sur), R(2, 80, '20223334440', 'Taller Mecánico Roldán', 1, DOM.roldan),
      R(3, 80, '27301234568', 'María Laura Gómez', 6, DOM.gomez), R(4, 80, '30555666779', 'Club Atlético Pujato', 4, DOM.club),
      R(5, 96, '28456789', 'Juan Pérez', 5),
    ], [ // en la A el importe es sin IVA; en la B, el precio final
      [115, 1, 'Servicios de consultoría', 1200000, 1, 1], [98, 3, 'Honorarios profesionales', 450000, 1, 1], [84, 5, 'Asesoramiento técnico', 180000, 0, 6],
      [70, 2, 'Servicios de consultoría', 950000, 1, 1], [61, 0, 'Asesoramiento técnico', 120000, 4, 6], [45, 4, 'Honorarios profesionales', 300000, 1, 6],
      [33, 1, 'Servicios de consultoría', 1200000, 1, 1], [26, 3, 'Honorarios profesionales', 480000, 4, 1], [18, 0, 'Asesoramiento técnico', 150000, 0, 6],
      [12, 2, 'Servicios de consultoría', 990000, 1, 1], [6, 5, 'Asesoramiento técnico', 210000, 4, 6], [2, 1, 'Servicios de consultoría', 1250000, 1, 1],
    ]);
    const exento = armarCuenta({
      id: 3, cuit: '20301234563', razon_social: 'Pablo Sosa', domicilio: 'Belgrano 420 - Pujato, Santa Fe',
      condicion_iva: 'IVA Sujeto Exento', categoria: '', punto_venta: 1, concepto: 2, iibb: 'Exento',
      tope_anual: 0, inicio_actividades: '2019-04-01', email: 'pablo.sosa@ejemplo.com', celular: '3464 400123',
    }, [
      R(1, 96, '28456789', 'Juan Pérez', 5), R(2, 80, '30555666779', 'Club Atlético Pujato', 4, DOM.club),
      R(3, 80, '30712345671', 'Distribuidora del Sur S.R.L.', 1, DOM.sur),
    ], [
      [140, 2, 'Servicios de enseñanza', 380000, 1, 11], [110, 1, 'Clases particulares', 95000, 0, 11], [80, 3, 'Curso de capacitación', 620000, 1, 11],
      [52, 2, 'Servicios de enseñanza', 380000, 1, 11], [24, 1, 'Clases particulares', 95000, 4, 11], [5, 2, 'Servicios de enseñanza', 420000, 1, 11],
    ]);
    const cuentas = {};
    [monotributo, inscripto, exento].forEach(c => { cuentas[c.cliente.cuit] = c; });
    // Número interno de factura, único entre todos los clientes, en orden de fecha
    Object.values(cuentas).flatMap(c => c.facturas).sort((a, b) => a.fecha.localeCompare(b.fecha)).forEach((f, i) => { f.id = i + 1; });
    // sesiones: token → CUIT del cliente con el que se entró
    return { v: VERSION, sesiones: {}, cuentas };
  }

  // Al cambiar los datos de ejemplo se sube la versión: lo guardado con una versión anterior se descarta.
  const VERSION = 8;
  let db;
  function leerGuardado() { try { const j = JSON.parse(localStorage.getItem(CLAVE)); return j && j.v === VERSION ? j : null; } catch (e) { return null; } }
  function guardar() { try { localStorage.setItem(CLAVE, JSON.stringify(db)); } catch (e) { /* sin almacenamiento: queda en memoria */ } }
  db = leerGuardado() || datosIniciales(); guardar();

  // ---- Respuestas con la forma de fetch()
  class ErrorHttp extends Error { constructor(status, detail) { super(typeof detail === 'string' ? detail : 'Error'); this.status = status; this.detail = detail; } }
  const respuesta = (status, cuerpo, blob) => ({
    status, ok: status >= 200 && status < 300,
    json: async () => cuerpo, blob: async () => blob,
  });
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const nuevoToken = () => 'prueba-' + Date.now().toString(36) + Math.random().toString(36).slice(2);

  function facturado12m(cta) {
    const desde = sumarDias(hoy(), -365);
    return cta.facturas.filter(f => f.estado === 'autorizada' && f.fecha > desde).reduce((s, f) => s + f.importe_total, 0) + (cta.cliente.ajuste_facturado_12m || 0);
  }
  const tiposDe = c => (EMISORES[c.condicion_iva] || [11]).map(t => ({ id: t, letra: TIPOS_CBTE[t].letra, nombre: TIPOS_CBTE[t].nombre }));
  const todasLasFacturas = () => Object.values(db.cuentas).flatMap(cta => cta.facturas.map(f => [f, cta]));

  function facturaDict(f, cta) {
    const c = cta.cliente;
    return {
      id: f.id, tipo_cbte: f.tipo_cbte, letra: TIPOS_CBTE[f.tipo_cbte].letra, tipo_nombre: TIPOS_CBTE[f.tipo_cbte].nombre, cod: TIPOS_CBTE[f.tipo_cbte].cod,
      numero: pad(f.punto_venta, 5) + '-' + pad(f.numero, 8), punto_venta: f.punto_venta, nro: f.numero, fecha: f.fecha, concepto: f.concepto,
      qr: f.estado === 'autorizada' ? linkQr(c, f) : null,
      cliente_id: c.id, cliente: c.razon_social, cuit: c.cuit, emisor_condicion: c.condicion_iva, // quién factura
      receptor: f.receptor_nombre, receptor_domicilio: f.receptor_domicilio || '', doc_tipo: f.doc_tipo, doc_nro: f.doc_nro,
      fch_serv_desde: f.fch_serv_desde || null, fch_serv_hasta: f.fch_serv_hasta || null, fch_vto_pago: f.fch_vto_pago || null,
      condicion_iva_receptor: CONDICIONES_IVA_RECEPTOR[f.condicion_iva_receptor_id] || '',
      detalle: f.detalle, importe_neto: f.importe_neto, importe_iva: f.importe_iva,
      alicuota: f.alicuota_id ? ALICUOTAS_IVA.find(a => a.id === f.alicuota_id).pct : null,
      importe_total: f.importe_total, condicion_venta: f.condicion_venta,
      estado: f.estado, cae: f.cae, cae_vto: f.cae_vto, observaciones: f.observaciones, entorno: f.entorno,
    };
  }

  // ---- Clientes del estudio
  // Acepta el nombre oficial o formas comunes ("monotributo", "RI", "autónomo", "exento").
  function condicionEmisor(texto) {
    const t = String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
    if (t.includes('monotrib') || t === 'mono' || t === 'rm') return MONOTRIBUTO;
    if (t.includes('exent')) return 'IVA Sujeto Exento';
    if (t.includes('inscript') || t.includes('autonom') || t === 'ri') return 'IVA Responsable Inscripto';
    return null;
  }
  function clienteDict(cta) {
    const c = cta.cliente, mes = hoy().slice(0, 7), f12 = facturado12m(cta);
    const delMes = cta.facturas.filter(f => f.estado === 'autorizada' && f.fecha.startsWith(mes));
    return {
      id: c.id, cuit: c.cuit, razon_social: c.razon_social, nombre_fantasia: c.nombre_fantasia || '', iibb: c.iibb || '',
      domicilio: c.domicilio, condicion_iva: c.condicion_iva,
      email: c.email || '', celular: c.celular || '', // para mandarle el original de sus facturas
      tipos_cbte: tiposDe(c), letras: tiposDe(c).map(t => t.letra),
      categoria: c.categoria, tope_anual: c.tope_anual, punto_venta: c.punto_venta, concepto: c.concepto,
      inicio_actividades: c.inicio_actividades || null, activo: c.activo !== false, baja_en: c.baja_en || null,
      facturado_mes: r2(delMes.reduce((s, f) => s + f.importe_total, 0)), facturas_mes: delMes.length,
      facturado_mes_neto: r2(delMes.reduce((s, f) => s + f.importe_neto, 0)), iva_debito_mes: r2(delMes.reduce((s, f) => s + f.importe_iva, 0)),
      facturado_12m: f12, pct_tope: c.condicion_iva === MONOTRIBUTO && c.tope_anual ? Math.round(f12 / c.tope_anual * 1000) / 10 : null,
      facturas_emitidas: cta.facturas.length, // si es 0 se puede eliminar
    };
  }
  // Campos del cliente que carga el estudio (alta y edición)
  function aplicarDatos(c, d, alta) {
    if (d.razon_social !== undefined || alta) {
      const nombre = String(d.razon_social || '').trim();
      if (!nombre) throw new ErrorHttp(422, 'Falta la razón social o el nombre');
      c.razon_social = nombre;
    }
    if (d.condicion_iva !== undefined || alta) {
      const cond = condicionEmisor(d.condicion_iva || MONOTRIBUTO);
      if (!cond) throw new ErrorHttp(422, 'Condición frente al IVA inválida: Monotributo, Responsable Inscripto (el autónomo es Responsable Inscripto) o Exento');
      c.condicion_iva = cond;
    }
    if (d.punto_venta !== undefined || alta) {
      const pv = parseInt(d.punto_venta, 10);
      if (!(pv > 0 && pv < 100000)) throw new ErrorHttp(422, 'Falta el punto de venta (el de tipo Web Services)');
      c.punto_venta = pv;
    }
    if (d.domicilio !== undefined) c.domicilio = String(d.domicilio || '').trim();
    if (d.nombre_fantasia !== undefined) c.nombre_fantasia = String(d.nombre_fantasia || '').trim().slice(0, 60); // va arriba en la factura
    if (d.iibb !== undefined) c.iibb = String(d.iibb || '').trim().slice(0, 30); // N° de Ingresos Brutos o "Exento"
    if (d.email !== undefined) { // mail y celular del cliente: ahí se le manda el original de cada factura
      const email = String(d.email || '').trim().slice(0, 120);
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ErrorHttp(422, 'El mail del cliente no es válido');
      c.email = email;
    }
    if (d.celular !== undefined) c.celular = String(d.celular || '').replace(/[^\d+ ()-]/g, '').trim().slice(0, 30);
    if (d.concepto !== undefined) c.concepto = [1, 2, 3].includes(+d.concepto) ? +d.concepto : 2;
    if (d.inicio_actividades !== undefined) c.inicio_actividades = d.inicio_actividades || null;
    if (d.categoria !== undefined) c.categoria = String(d.categoria || '').trim().toUpperCase().slice(0, 2);
    if (d.tope_anual !== undefined) c.tope_anual = Math.max(0, Number(d.tope_anual) || 0);
    if (c.condicion_iva !== MONOTRIBUTO) { c.categoria = ''; c.tope_anual = 0; } // solo aplican al monotributo
  }

  // ---- Emisión (app/services/facturacion.py)
  function emitir(cta, d) {
    const c = cta.cliente, permitidos = EMISORES[c.condicion_iva] || [11], fecha = d.fecha || hoy();
    if (c.activo === false) throw new ErrorHttp(409, `${c.razon_social} está dado de baja: reactivalo para poder facturar`);
    let docTipo = Number(d.doc_tipo == null ? 99 : d.doc_tipo), docNro = String(d.doc_nro == null ? '0' : d.doc_nro).replace(/[-.]/g, '').trim();
    let nombre = d.receptor_nombre == null ? 'Consumidor Final' : String(d.receptor_nombre);
    const cond = Number(d.condicion_iva_receptor_id == null ? 5 : d.condicion_iva_receptor_id), detalle = String(d.detalle || '');
    const condVenta = d.condicion_venta || 'Contado';
    if (!detalle.trim() || detalle.length > 500) throw new ErrorHttp(422, [{ msg: 'Falta el concepto/detalle' }]);
    if (!CONDICIONES_VENTA.includes(condVenta)) throw new ErrorHttp(422, 'Condición de venta inválida');
    if (!CONDICIONES_IVA_RECEPTOR[cond]) throw new ErrorHttp(422, 'Condición frente al IVA del receptor inválida');
    if (!DOC_TIPOS[docTipo]) throw new ErrorHttp(422, 'Tipo de documento inválido');

    // Letra: si no viene, se elige por la condición del cliente y la del receptor
    const tipo = d.tipo_cbte == null
      ? (permitidos.length === 1 ? permitidos[0] : CONDICIONES_POR_LETRA.A.includes(cond) ? 1 : 6)
      : Number(d.tipo_cbte);
    if (!TIPOS_CBTE[tipo]) throw new ErrorHttp(422, 'Tipo de comprobante inválido');
    if (!permitidos.includes(tipo)) throw new ErrorHttp(422, `Siendo ${c.condicion_iva}, ${c.razon_social} no puede emitir ${TIPOS_CBTE[tipo].nombre}: le corresponde ${permitidos.map(t => TIPOS_CBTE[t].nombre).join(' o ')}`);
    const letra = TIPOS_CBTE[tipo].letra;
    if (!CONDICIONES_POR_LETRA[letra].includes(cond)) {
      throw new ErrorHttp(422, letra === 'A' ? 'La Factura A es para receptores Responsables Inscriptos o Monotributistas: a este le corresponde Factura B'
        : letra === 'B' ? 'A un receptor Responsable Inscripto o Monotributista le corresponde Factura A'
        : 'Condición frente al IVA del receptor inválida');
    }

    // Importes
    let alicuota = null;
    if (letra !== 'C') {
      alicuota = Number(d.alicuota_id == null ? 5 : d.alicuota_id);
      if (!ALICUOTAS_IVA.some(a => a.id === alicuota)) throw new ErrorHttp(422, 'Alícuota de IVA inválida');
    }
    const monto = Number(letra === 'A' ? d.importe_neto : d.importe_total);
    if (!(monto > 0)) throw new ErrorHttp(422, [{ msg: 'El importe debe ser mayor a cero' }]);
    const imp = calcularImportes(tipo, monto, alicuota);

    if (docTipo === 99) {
      docNro = '0'; nombre = nombre || 'Consumidor Final';
      if (cond !== 5) throw new ErrorHttp(422, 'Sin identificar solo corresponde a consumidor final');
      if (imp.importe_total >= TOPE_CF) throw new ErrorHttp(422, 'Por el monto, hay que identificar al consumidor final (DNI o CUIT)');
    } else if (docTipo === 80 || docTipo === 86) {
      if (!validarCuit(docNro)) throw new ErrorHttp(422, 'El CUIT/CUIL del receptor no es válido');
    } else if (docTipo === 96 && !/^\d{6,8}$/.test(docNro)) throw new ErrorHttp(422, 'El DNI no es válido');
    if ([1, 6, 13, 16].includes(cond) && docTipo !== 80) throw new ErrorHttp(422, 'Para esa condición frente al IVA hay que informar el CUIT');
    const margen = c.concepto === 1 ? 5 : 10;
    if (Math.abs(dif(fecha, hoy())) > margen) throw new ErrorHttp(422, `La fecha debe estar dentro de ±${margen} días de hoy`);

    // Cada letra tiene su propia numeración en ARCA
    const numero = cta.facturas.filter(f => f.punto_venta === c.punto_venta && f.tipo_cbte === tipo).reduce((m, f) => Math.max(m, f.numero), 0) + 1;
    const f = {
      id: todasLasFacturas().reduce((m, [x]) => Math.max(m, x.id), 0) + 1, tipo_cbte: tipo, punto_venta: c.punto_venta, numero, fecha, concepto: c.concepto,
      ...fechasServicio(c.concepto, fecha),
      doc_tipo: docTipo, doc_nro: docNro, receptor_nombre: nombre.trim(), receptor_domicilio: String(d.receptor_domicilio || '').trim().slice(0, 120),
      condicion_iva_receptor_id: cond, detalle: detalle.trim(), ...imp, condicion_venta: condVenta,
      estado: 'autorizada', cae: caeSimulado(), cae_vto: sumarDias(fecha, 10), observaciones: '', entorno: 'prueba',
    };
    cta.facturas.push(f);
    const conocido = cta.receptores.find(r => r.doc_tipo === docTipo && r.doc_nro === docNro);
    if (conocido && f.receptor_domicilio) conocido.domicilio = f.receptor_domicilio; // queda el último domicilio usado
    if (d.guardar_receptor !== false && docTipo !== 99 && !conocido) {
      cta.receptores.push({ id: cta.receptores.reduce((m, r) => Math.max(m, r.id), 0) + 1, doc_tipo: docTipo, doc_nro: docNro, nombre: f.receptor_nombre, domicilio: f.receptor_domicilio, condicion_iva_receptor_id: cond });
    }
    guardar();
    return facturaDict(f, cta);
  }

  // ---- PDF: mismo diseño que el comprobante de ARCA (pdf.js, el mismo que usa la versión conectada a ARCA)
  // QR de ARCA (RG 4892), igual que Arca::linkQr y servidor/reglas.mjs. En la prueba el CAE es inventado.
  function linkQr(c, f) {
    const datos = {
      ver: 1, fecha: f.fecha, cuit: +c.cuit, ptoVta: f.punto_venta, tipoCmp: f.tipo_cbte, nroCmp: f.numero,
      importe: r2(f.importe_total), moneda: 'PES', ctz: 1, tipoDocRec: f.doc_tipo, nroDocRec: f.doc_tipo === 99 ? 0 : +f.doc_nro,
      tipoCodAut: 'E', codAut: +f.cae,
    };
    return 'https://www.afip.gob.ar/fe/qr/?p=' + btoa(JSON.stringify(datos));
  }
  function generarPdf(cta, f, copia) {
    if (!window.jspdf || !window.FacturaPdf) throw new ErrorHttp(503, 'Para generar el PDF hace falta conexión a internet. Probá de nuevo con conexión.');
    return window.FacturaPdf.generar(facturaDict(f, cta), clienteDict(cta), copia ? { copias: [copia] } : {});
  }

  // ---- Enrutador
  async function atender(url, opts) {
    const u = new URL(url, 'http://local'), path = u.pathname, metodo = (opts.method || 'GET').toUpperCase();
    const body = opts.body ? JSON.parse(opts.body) : {}, headers = opts.headers || {};
    let m;
    // CUIT y contraseña del cliente
    const credenciales = (cuit = body.usuario) => {
      const cta = db.cuentas[String(cuit || '').replace(/\D/g, '')];
      if (!cta || body.password !== cta.cliente.password) throw new ErrorHttp(401, 'CUIT o contraseña incorrectos');
      return cta;
    };
    const abrirSesion = cta => { const token = nuevoToken(); db.sesiones[token] = cta.cliente.cuit; guardar(); return { token, nombre: cta.cliente.razon_social }; };
    const cerrarSesiones = cuit => Object.keys(db.sesiones).forEach(t => { if (db.sesiones[t] === cuit) delete db.sesiones[t]; });

    if (path === '/api/auth/login' && metodo === 'POST') {
      const cta = credenciales();
      if (cta.cliente.activo === false) throw new ErrorHttp(403, `${cta.cliente.razon_social} está dado de baja`);
      return abrirSesion(cta);
    }
    if (path === '/api/auth/reactivar' && metodo === 'POST') { // entrar con su contraseña reactiva al cliente
      const cta = credenciales();
      if (cta.cliente.activo !== false) throw new ErrorHttp(409, 'El cliente ya está activo');
      cta.cliente.activo = true; cta.cliente.baja_en = null;
      return abrirSesion(cta);
    }
    if (path === '/api/clientes' && metodo === 'POST') { // agregar un cliente (desde el ingreso)
      const cuit = String(body.cuit || '').replace(/\D/g, '');
      if (!validarCuit(cuit)) throw new ErrorHttp(422, 'CUIT inválido');
      const ex = db.cuentas[cuit];
      if (ex) {
        throw new ErrorHttp(409, ex.cliente.activo === false
          ? `Ese CUIT ya está cargado (${ex.cliente.razon_social}) y está dado de baja: ingresá con su CUIT y contraseña para reactivarlo.`
          : `Ese CUIT ya está cargado (${ex.cliente.razon_social}): ingresá con su CUIT y contraseña.`);
      }
      const password = String(body.password || '');
      if (password.length < 6) throw new ErrorHttp(422, 'La contraseña tiene que tener al menos 6 caracteres');
      const c = {
        id: Object.values(db.cuentas).reduce((mx, x) => Math.max(mx, x.cliente.id), 0) + 1, cuit, password,
        domicilio: '', nombre_fantasia: '', iibb: '', email: '', celular: '', categoria: '', tope_anual: 0, ajuste_facturado_12m: 0, concepto: 2, inicio_actividades: null, activo: true, baja_en: null,
      };
      aplicarDatos(c, body, true);
      db.cuentas[cuit] = { cliente: c, receptores: [], facturas: [] };
      return { ...abrirSesion(db.cuentas[cuit]), cliente: clienteDict(db.cuentas[cuit]) };
    }
    // Cambiar datos y dar de baja, desde el ingreso con el CUIT y la contraseña del cliente (sin entrar a facturar)
    if (path === '/api/clientes/acceso' && metodo === 'POST') return clienteDict(credenciales());
    if ((m = path.match(/^\/api\/clientes\/(\d+)$/)) && metodo === 'PATCH') {
      const cta = credenciales(m[1]), c = cta.cliente;
      const nueva = body.nueva_password ? String(body.nueva_password) : '';
      if (nueva && nueva.length < 6) throw new ErrorHttp(422, 'La contraseña nueva tiene que tener al menos 6 caracteres');
      aplicarDatos(c, body, false);
      if (nueva) { c.password = nueva; cerrarSesiones(c.cuit); }
      guardar(); return clienteDict(cta);
    }
    if ((m = path.match(/^\/api\/clientes\/(\d+)\/baja$/)) && metodo === 'POST') {
      const cta = credenciales(m[1]), c = cta.cliente, n = cta.facturas.length;
      if (!n) { delete db.cuentas[c.cuit]; cerrarSesiones(c.cuit); guardar(); return { eliminado: true, nombre: c.razon_social }; } // sin facturas: se borra
      if (c.activo === false) throw new ErrorHttp(409, `${c.razon_social} ya está dado de baja`);
      c.activo = false; c.baja_en = new Date().toISOString(); cerrarSesiones(c.cuit); guardar(); // sus facturas se conservan
      return { eliminado: false, nombre: c.razon_social, facturas: n };
    }
    if (path === '/api/parametros') {
      return {
        condiciones_venta: CONDICIONES_VENTA,
        condiciones_iva_receptor: Object.entries(CONDICIONES_IVA_RECEPTOR).map(([id, nombre]) => ({ id: +id, nombre })),
        condiciones_por_letra: CONDICIONES_POR_LETRA, alicuotas_iva: ALICUOTAS_IVA,
        doc_tipos: Object.entries(DOC_TIPOS).map(([id, nombre]) => ({ id: +id, nombre })),
        tope_consumidor_final: TOPE_CF, entorno: 'prueba',
      };
    }
    // Desde acá, con la sesión del cliente con el que se entró
    const h = String(headers.Authorization || headers.authorization || '');
    const cuit = h.startsWith('Bearer ') && db.sesiones[h.slice(7)], cta = cuit && db.cuentas[cuit];
    if (!cta) throw new ErrorHttp(401, 'Sesión inválida');
    const c = cta.cliente;
    if (c.activo === false) throw new ErrorHttp(401, `${c.razon_social} está dado de baja`);

    if (path === '/api/me' && metodo === 'GET') return clienteDict(cta);
    if (path === '/api/receptores' && metodo === 'GET') return cta.receptores.slice().sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    if (path === '/api/facturas' && metodo === 'GET') {
      const limite = Math.min(+(u.searchParams.get('limite') || 50), 1000);
      return cta.facturas.slice().sort((a, b) => b.id - a.id).slice(0, limite).map(f => facturaDict(f, cta));
    }
    if (path === '/api/facturas' && metodo === 'POST') { await espera(1600); return emitir(cta, body); }
    if ((m = path.match(/^\/api\/facturas\/(\d+)\/pdf$/))) {
      const f = cta.facturas.find(x => x.id === +m[1]);
      if (!f) throw new ErrorHttp(404, 'No existe');
      if (f.estado !== 'autorizada') throw new ErrorHttp(409, 'La factura no está autorizada');
      return { __blob: generarPdf(cta, f, u.searchParams.get('copia')) }; // ?copia=ORIGINAL o DUPLICADO: una sola hoja
    }
    throw new ErrorHttp(404, 'Not Found');
  }

  window.Simulador = {
    async fetch(url, opts = {}) {
      await espera(150);
      db = leerGuardado() || db; // lo último guardado, aunque lo haya cambiado otra pestaña
      try {
        const r = await atender(url, opts);
        return r && r.__blob ? respuesta(200, null, r.__blob) : respuesta(200, r);
      } catch (e) {
        if (e instanceof ErrorHttp) return respuesta(e.status, { detail: e.detail });
        return respuesta(500, { detail: 'Error interno del simulador: ' + e.message });
      }
    },
    reiniciar() { db = datosIniciales(); guardar(); },
  };
})();
