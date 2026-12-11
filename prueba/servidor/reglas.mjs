// Tablas y reglas de facturación: tipos de comprobante, condiciones frente al IVA, importes y armado de facturas y notas.

export const TIPOS_CBTE = {
  1: { letra: 'A', nombre: 'Factura A', cod: '001', clase: 'factura' },
  6: { letra: 'B', nombre: 'Factura B', cod: '006', clase: 'factura' },
  11: { letra: 'C', nombre: 'Factura C', cod: '011', clase: 'factura' },
  3: { letra: 'A', nombre: 'Nota de Crédito A', cod: '003', clase: 'nc' },
  8: { letra: 'B', nombre: 'Nota de Crédito B', cod: '008', clase: 'nc' },
  13: { letra: 'C', nombre: 'Nota de Crédito C', cod: '013', clase: 'nc' },
  2: { letra: 'A', nombre: 'Nota de Débito A', cod: '002', clase: 'nd' },
  7: { letra: 'B', nombre: 'Nota de Débito B', cod: '007', clase: 'nd' },
  12: { letra: 'C', nombre: 'Nota de Débito C', cod: '012', clase: 'nd' },
};
// Nota de crédito y de débito que corresponden a cada factura (misma letra)
export const NC_DE = { 1: 3, 6: 8, 11: 13 };
export const ND_DE = { 1: 2, 6: 7, 11: 12 };
export const TIPOS_NC = [3, 8, 13];
export const TIPOS_ND = [2, 7, 12];
export const MONOTRIBUTO = 'Responsable Monotributo';
// Qué facturas emite cada condición frente al IVA del cliente
export const EMISORES = {
  'IVA Responsable Inscripto': [1, 6],
  [MONOTRIBUTO]: [11],
  'IVA Sujeto Exento': [11],
};
export const DOC_TIPOS = { 80: 'CUIT', 86: 'CUIL', 96: 'DNI', 99: 'Sin identificar' };
export const CONCEPTOS = { 1: 'Productos', 2: 'Servicios', 3: 'Productos y servicios' };
export const CONDICIONES_IVA_RECEPTOR = {
  1: 'IVA Responsable Inscripto', 4: 'IVA Sujeto Exento', 5: 'Consumidor Final', 6: 'Responsable Monotributo',
  7: 'Sujeto No Categorizado', 8: 'Proveedor del Exterior', 9: 'Cliente del Exterior', 10: 'IVA Liberado – Ley N° 19.640',
  13: 'Monotributista Social', 15: 'IVA No Alcanzado', 16: 'Monotributo Trabajador Independiente Promovido',
};
// Condiciones del receptor que admite cada letra (FEParamGetCondicionIvaReceptor)
export const CONDICIONES_POR_LETRA = { A: [1, 6, 13, 16], B: [4, 5, 7, 9, 10, 15], C: [1, 4, 5, 6, 7, 9, 10, 13, 15, 16] };
// Alícuotas de IVA con su código de ARCA (FEParamGetTiposIva)
export const ALICUOTAS_IVA = [{ id: 5, pct: 21 }, { id: 4, pct: 10.5 }, { id: 6, pct: 27 }, { id: 8, pct: 5 }, { id: 9, pct: 2.5 }, { id: 3, pct: 0 }];
export const CONDICIONES_VENTA = ['Contado', 'Transferencia Bancaria', 'Tarjeta de Débito', 'Tarjeta de Crédito', 'Otros medios de pago electrónico', 'Cuenta Corriente', 'Cheque', 'Tiquet', 'Otra'];
export const TOPE_CF = 10000000;

export class ErrorHttp extends Error {
  constructor(status, detail) { super(typeof detail === 'string' ? detail : 'Error'); this.status = status; this.detail = detail; }
}

export const r2 = x => Math.round(x * 100) / 100;
const pad = (n, l) => String(n).padStart(l, '0');

// Fecha de hoy en Argentina (el servidor corre en horario UTC)
export const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
export const sumarDias = (f, n) => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const dif = (a, b) => Math.round((new Date(a + 'T12:00:00Z') - new Date(b + 'T12:00:00Z')) / 864e5);

export function validarCuit(c) {
  if (!/^\d{11}$/.test(c)) return false;
  const p = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let s = 0; for (let i = 0; i < 10; i++) s += +c[i] * p[i];
  let dv = 11 - (s % 11); dv = dv === 11 ? 0 : dv === 10 ? 9 : dv;
  return dv === +c[10];
}

// A: se carga el importe sin IVA y el IVA se suma. B: precio final con IVA incluido. C: sin IVA.
export function calcularImportes(tipo, monto, alicuotaId) {
  if (tipo === 11) return { importe_neto: r2(monto), importe_iva: 0, importe_total: r2(monto), alicuota_id: null };
  const pct = ALICUOTAS_IVA.find(a => a.id === alicuotaId).pct / 100;
  if (tipo === 1) {
    const neto = r2(monto), iva = r2(neto * pct);
    return { importe_neto: neto, importe_iva: iva, importe_total: r2(neto + iva), alicuota_id: alicuotaId };
  }
  const total = r2(monto), neto = r2(total / (1 + pct));
  return { importe_neto: neto, importe_iva: r2(total - neto), importe_total: total, alicuota_id: alicuotaId };
}

export const tiposDe = cond => (EMISORES[cond] || [11]).map(t => ({ id: t, letra: TIPOS_CBTE[t].letra, nombre: TIPOS_CBTE[t].nombre }));

// Acepta el nombre oficial o formas comunes ("monotributo", "RI", "autónomo", "exento")
export function condicionEmisor(texto) {
  const t = String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  if (t.includes('monotrib') || t === 'mono' || t === 'rm') return MONOTRIBUTO;
  if (t.includes('exent')) return 'IVA Sujeto Exento';
  if (t.includes('inscript') || t.includes('autonom') || t === 'ri') return 'IVA Responsable Inscripto';
  return null;
}

// Campos del cliente que carga el estudio (alta y edición). Modifica c.
export function aplicarDatos(c, d, alta) {
  if (d.razon_social !== undefined || alta) {
    const nombre = String(d.razon_social || '').trim();
    if (!nombre) throw new ErrorHttp(422, 'Falta la razón social o el nombre');
    c.razon_social = nombre.slice(0, 200);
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
  if (d.domicilio !== undefined) c.domicilio = String(d.domicilio || '').trim().slice(0, 200);
  if (d.iibb !== undefined) c.iibb = String(d.iibb || '').trim().slice(0, 30); // N° de Ingresos Brutos o "Exento"
  if (d.nombre_fantasia !== undefined) c.nombre_fantasia = String(d.nombre_fantasia || '').trim().slice(0, 60); // va arriba en la factura
  if (d.email !== undefined) { // mail y celular del cliente: ahí se le manda el original de cada factura
    const email = String(d.email || '').trim().slice(0, 120);
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ErrorHttp(422, 'El mail del cliente no es válido');
    c.email = email;
  }
  if (d.celular !== undefined) c.celular = String(d.celular || '').replace(/[^\d+ ()-]/g, '').trim().slice(0, 30);
  if (d.concepto !== undefined) c.concepto = [1, 2, 3].includes(+d.concepto) ? +d.concepto : 2;
  if (d.inicio_actividades !== undefined) c.inicio_actividades = /^\d{4}-\d{2}-\d{2}$/.test(d.inicio_actividades || '') ? d.inicio_actividades : null;
  if (d.categoria !== undefined) c.categoria = String(d.categoria || '').trim().toUpperCase().slice(0, 2);
  if (d.tope_anual !== undefined) c.tope_anual = Math.max(0, Number(d.tope_anual) || 0);
  if (c.condicion_iva !== MONOTRIBUTO) { c.categoria = ''; c.tope_anual = 0; } // solo aplican al monotributo
}

// Valida el pedido de factura y devuelve los datos listos para ARCA (sin número ni CAE)
export function prepararFactura(c, d) {
  const permitidos = EMISORES[c.condicion_iva] || [11], fecha = d.fecha || hoy();
  if (c.activo === false) throw new ErrorHttp(409, `${c.razon_social} está dado de baja: reactivalo para poder facturar`);
  let docTipo = Number(d.doc_tipo == null ? 99 : d.doc_tipo), docNro = String(d.doc_nro == null ? '0' : d.doc_nro).replace(/[-.\s]/g, '');
  let nombre = d.receptor_nombre == null ? 'Consumidor Final' : String(d.receptor_nombre).trim().slice(0, 200);
  const cond = Number(d.condicion_iva_receptor_id == null ? 5 : d.condicion_iva_receptor_id), detalle = String(d.detalle || '').trim();
  const condVenta = d.condicion_venta || 'Contado';
  if (!detalle || detalle.length > 500) throw new ErrorHttp(422, [{ msg: 'Falta el concepto/detalle' }]);
  if (!CONDICIONES_VENTA.includes(condVenta)) throw new ErrorHttp(422, 'Condición de venta inválida');
  if (!CONDICIONES_IVA_RECEPTOR[cond]) throw new ErrorHttp(422, 'Condición frente al IVA del receptor inválida');
  if (!DOC_TIPOS[docTipo]) throw new ErrorHttp(422, 'Tipo de documento inválido');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new ErrorHttp(422, 'Fecha inválida');

  const tipo = d.tipo_cbte == null
    ? (permitidos.length === 1 ? permitidos[0] : CONDICIONES_POR_LETRA.A.includes(cond) ? 1 : 6)
    : Number(d.tipo_cbte);
  if (!TIPOS_CBTE[tipo] || TIPOS_CBTE[tipo].clase !== 'factura') throw new ErrorHttp(422, 'Tipo de comprobante inválido');
  if (!permitidos.includes(tipo)) throw new ErrorHttp(422, `Siendo ${c.condicion_iva}, ${c.razon_social} no puede emitir ${TIPOS_CBTE[tipo].nombre}: le corresponde ${permitidos.map(t => TIPOS_CBTE[t].nombre).join(' o ')}`);
  const letra = TIPOS_CBTE[tipo].letra;
  if (!CONDICIONES_POR_LETRA[letra].includes(cond)) {
    throw new ErrorHttp(422, letra === 'A' ? 'La Factura A es para receptores Responsables Inscriptos o Monotributistas: a este le corresponde Factura B'
      : letra === 'B' ? 'A un receptor Responsable Inscripto o Monotributista le corresponde Factura A'
      : 'Condición frente al IVA del receptor inválida');
  }

  let alicuota = null;
  if (letra !== 'C') {
    alicuota = Number(d.alicuota_id == null ? 5 : d.alicuota_id);
    if (!ALICUOTAS_IVA.some(a => a.id === alicuota)) throw new ErrorHttp(422, 'Alícuota de IVA inválida');
  }
  const monto = Number(letra === 'A' ? d.importe_neto : d.importe_total);
  if (!(monto > 0) || monto > 1e12) throw new ErrorHttp(422, [{ msg: 'El importe debe ser mayor a cero' }]);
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

  return {
    cuit: c.cuit, tipo_cbte: tipo, punto_venta: c.punto_venta, fecha, concepto: c.concepto,
    doc_tipo: docTipo, doc_nro: docNro, receptor_nombre: nombre || 'Consumidor Final', receptor_domicilio: String(d.receptor_domicilio || '').trim().slice(0, 120),
    condicion_iva_receptor_id: cond, detalle, ...imp, condicion_venta: condVenta,
  };
}

/* Nota de crédito sobre una factura autorizada: anula todo (anular: true) o una parte (descuento).
   El importe se carga igual que en la factura: en la A sin IVA; en la B y la C, el total.
   saldo: lo que queda de la factura después de las notas de crédito anteriores. */
export function prepararNotaCredito(c, fac, d, saldo) {
  if (c.activo === false) throw new ErrorHttp(409, `${c.razon_social} está dado de baja: reactivalo para poder hacer notas de crédito`);
  const tipoFac = fac.tipo_cbte, tipo = NC_DE[tipoFac];
  if (!tipo) throw new ErrorHttp(422, 'Solo se puede hacer una nota de crédito sobre una factura');
  if (fac.estado !== 'autorizada') throw new ErrorHttp(409, 'La factura no está autorizada por ARCA');
  if (!(saldo > 0.009)) throw new ErrorHttp(409, 'Esa factura ya está anulada por completo con notas de crédito');
  const alicuota = fac.alicuota_id, total = Number(fac.importe_total);
  let imp;
  if (d.anular) {
    if (Math.abs(saldo - total) > 0.009) { // ya tenía notas de crédito o débito: se anula lo que queda
      imp = calcularImportes(tipoFac === 1 ? 6 : tipoFac, saldo, alicuota);
    } else imp = { importe_neto: Number(fac.importe_neto), importe_iva: Number(fac.importe_iva), importe_total: total, alicuota_id: alicuota };
  } else {
    const monto = Number(d.importe);
    if (!(monto > 0)) throw new ErrorHttp(422, 'El importe de la nota de crédito debe ser mayor a cero');
    imp = calcularImportes(tipoFac, monto, alicuota);
    if (imp.importe_total > saldo + 0.009) {
      throw new ErrorHttp(422, `La nota de crédito no puede superar lo que queda de la factura (${saldo.toLocaleString('es-AR', { minimumFractionDigits: 2 })} con IVA incluido)`);
    }
  }
  if (imp.alicuota_id === undefined) imp.alicuota_id = alicuota;
  const letra = TIPOS_CBTE[tipo].letra, nro = numeroTxt(fac.punto_venta, fac.numero);
  const detalle = String(d.detalle || '').trim().slice(0, 500)
    || (d.anular ? `Anulación de la Factura ${letra} N° ${nro}` : `Descuento sobre la Factura ${letra} N° ${nro}`);
  return armarNota(c, fac, tipo, imp, detalle);
}

/* Nota de débito sobre una factura autorizada: suma un importe (intereses, recargos, diferencias de precio).
   El importe se carga igual que en la factura: en la A sin IVA; en la B y la C, el total. */
export function prepararNotaDebito(c, fac, d) {
  if (c.activo === false) throw new ErrorHttp(409, `${c.razon_social} está dado de baja: reactivalo para poder hacer notas de débito`);
  const tipoFac = fac.tipo_cbte, tipo = ND_DE[tipoFac];
  if (!tipo) throw new ErrorHttp(422, 'Solo se puede hacer una nota de débito sobre una factura');
  if (fac.estado !== 'autorizada') throw new ErrorHttp(409, 'La factura no está autorizada por ARCA');
  const monto = Number(d.importe);
  if (!(monto > 0) || monto > 1e12) throw new ErrorHttp(422, 'El importe de la nota de débito debe ser mayor a cero');
  const imp = calcularImportes(tipoFac, monto, fac.alicuota_id);
  const nro = numeroTxt(fac.punto_venta, fac.numero);
  const detalle = String(d.detalle || '').trim().slice(0, 500) || `Recargo sobre la Factura ${TIPOS_CBTE[tipo].letra} N° ${nro}`;
  return armarNota(c, fac, tipo, imp, detalle);
}

// Nota de crédito o débito: mismos datos del receptor que la factura y la factura como comprobante asociado
function armarNota(c, fac, tipo, imp, detalle) {
  return {
    cuit: c.cuit, tipo_cbte: tipo, punto_venta: fac.punto_venta, fecha: hoy(), concepto: fac.concepto,
    doc_tipo: fac.doc_tipo, doc_nro: fac.doc_nro, receptor_nombre: fac.receptor_nombre, receptor_domicilio: fac.receptor_domicilio || '',
    condicion_iva_receptor_id: fac.condicion_iva_receptor_id, detalle, ...imp, condicion_venta: fac.condicion_venta,
    // Comprobante asociado (ARCA lo exige en las notas de crédito) y período de la factura original
    asociado: { tipo: fac.tipo_cbte, punto_venta: fac.punto_venta, numero: fac.numero, fecha: fac.fecha, cuit: c.cuit, id: fac.id },
  };
}

export const numeroTxt = (pv, n) => pad(pv, 5) + '-' + pad(n, 8);

// Link del QR obligatorio (RG 4892)
export function linkQr(f) {
  const datos = {
    ver: 1, fecha: f.fecha, cuit: Number(f.cuit), ptoVta: f.punto_venta, tipoCmp: f.tipo_cbte, nroCmp: f.numero,
    importe: r2(f.importe_total), moneda: 'PES', ctz: 1, tipoDocRec: f.doc_tipo, nroDocRec: Number(f.doc_tipo === 99 ? 0 : f.doc_nro),
    tipoCodAut: 'E', codAut: Number(f.cae),
  };
  return 'https://www.afip.gob.ar/fe/qr/?p=' + Buffer.from(JSON.stringify(datos)).toString('base64');
}
