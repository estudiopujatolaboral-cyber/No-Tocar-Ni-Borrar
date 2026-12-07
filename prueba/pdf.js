/* PDF de la factura con el mismo diseño que el comprobante de ARCA ("Comprobantes en línea"):
   A4, ORIGINAL, DUPLICADO y TRIPLICADO, importes como los muestra ARCA (1250000,00) y el QR.
   Las medidas (en mm) salen de un comprobante real de ARCA.
   Lo usan la versión de prueba (simulador.js) y la conectada a ARCA (app.js). Necesita jsPDF y qrcode.js. */
window.FacturaPdf = (function () {
  'use strict';
  const pad = (n, l) => String(n).padStart(l, '0');
  const fechaAR = f => f ? String(f).slice(0, 10).split('-').reverse().join('/') : '';
  const n2 = x => Number(x || 0).toFixed(2).replace('.', ',');          // 1250000,00: sin separador de miles, como ARCA
  const pctTxt = p => String(p).replace('.', ',') + '%';
  const DOC = { 80: 'CUIT', 86: 'CUIL', 96: 'DNI' };
  const IVAS = [27, 21, 10.5, 5, 2.5, 0];
  const OTROS_TRIBUTOS = ['Per./Ret. de Impuesto a las Ganancias', 'Per./Ret. de IVA', 'Per./Ret. Ingresos Brutos', 'Impuestos Internos', 'Impuestos Municipales'];

  const L = 5.3, R = 205, MX = 105.3;                                   // bordes y centro (donde va la letra)
  const COLS = {                                                       // columnas del detalle
    A: { x: [5.3, 19.4, 62, 78, 92, 115, 126, 149, 170, 205],
      tit: ['Código', 'Producto / Servicio', 'Cantidad', 'U. Medida', 'Precio Unit.', '% Bonif', 'Subtotal', 'Alícuota IVA', 'Subtotal c/IVA'] },
    otras: { x: [5.3, 19.4, 69.1, 92.1, 106.9, 135.5, 146.8, 172.2, 205],
      tit: ['Código', 'Producto / Servicio', 'Cantidad', 'U. Medida', 'Precio Unit.', '% Bonif', 'Imp. Bonif.', 'Subtotal'] },
  };

  // QR con cuadraditos (sin imágenes); junta los cuadraditos seguidos de cada fila
  function dibujarQr(pdf, texto, x, y, lado) {
    const q = qrcode(0, 'M'); q.addData(texto); q.make();
    const n = q.getModuleCount(), t = lado / n;
    pdf.setFillColor(0, 0, 0);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!q.isDark(r, c)) continue;
        let fin = c; while (fin + 1 < n && q.isDark(r, fin + 1)) fin++;
        pdf.rect(x + c * t, y + r * t, (fin - c + 1) * t + 0.02, t + 0.02, 'F');
        c = fin;
      }
    }
  }

  /* f: factura como la devuelve /api/facturas. e: cliente que factura (/api/me).
     o.copias: qué hojas lleva (por defecto las tres; para mandar, solo 'ORIGINAL' o solo 'DUPLICADO').
     El período de servicios usa f.fch_serv_desde / f.fch_serv_hasta / f.fch_vto_pago; si no vienen,
     el mes de la factura y vencimiento el mismo día (lo que se le manda a ARCA). */
  const COPIAS = ['ORIGINAL', 'DUPLICADO', 'TRIPLICADO'];
  function generar(f, e, o = {}) {
    const copias = (o.copias || COPIAS).filter(c => COPIAS.includes(c));
    if (!window.jspdf) throw new Error('Para generar el PDF hace falta conexión a internet.');
    const { jsPDF } = window.jspdf, pdf = new jsPDF({ unit: 'mm', format: 'a4' });
    const t = s => String(s ?? '').replace(/[–—]/g, '-');
    const letra = f.letra, esA = letra === 'A', esB = letra === 'B';
    const nro = f.nro ?? +String(f.numero).split('-')[1];
    const alic = f.alicuota ?? 0;
    const fuente = (estilo, tam) => { pdf.setFont('helvetica', estilo); pdf.setFontSize(tam); };
    const texto = (s, x, y, estilo, tam, o) => { fuente(estilo, tam); pdf.text(s, x, y, o); };
    // "Etiqueta:" en negrita y el valor en xv (o a continuación). El valor puede ocupar varias líneas.
    const campo = (et, valor, x, y, o = {}) => {
      const tam = o.tam || 9;
      texto(et, x, y, 'bold', tam);
      const xv = o.xv || x + pdf.getTextWidth(et) + 1.4;
      fuente(o.negrita ? 'bold' : 'normal', o.tv || tam);
      const lineas = o.hasta ? pdf.splitTextToSize(t(valor), o.hasta - xv) : [t(valor)];
      lineas.slice(0, o.max || 2).forEach((l, i) => pdf.text(l, xv, (o.yv || y) + i * (o.alto || 3.7)));
    };
    // Servicios: período facturado
    let desde = f.fch_serv_desde, hasta = f.fch_serv_hasta;
    if (!desde || !hasta) {
      const [a, m] = f.fecha.split('-');
      desde = `${a}-${m}-01`; hasta = `${a}-${m}-${pad(new Date(+a, +m, 0).getDate(), 2)}`;
    }
    const vtoPago = f.fch_vto_pago || f.fecha;

    pdf.setProperties({ title: `${f.tipo_nombre} ${f.numero}` });
    (copias.length ? copias : COPIAS).forEach((copia, pagina) => {
      if (pagina) pdf.addPage('a4');
      pdf.setDrawColor(0); pdf.setTextColor(0); pdf.setLineWidth(0.2);

      // Encabezado: copia arriba; abajo, quien factura | letra | comprobante
      pdf.rect(L, 8.1, R - L, 51.5);
      pdf.line(L, 17.8, R, 17.8);
      texto(copia, MX, 14.9, 'bold', 14, { align: 'center' });
      pdf.line(MX, 32.5, MX, 59.6);
      pdf.setLineWidth(0.25); pdf.setFillColor(255, 255, 255); pdf.rect(97, 18, 16.6, 14.5, 'FD'); pdf.setLineWidth(0.2);
      texto(letra, MX, 26.1, 'bold', 24, { align: 'center' });
      texto('COD. ' + f.cod, MX, 30.4, 'bold', 8, { align: 'center' });

      fuente('bold', 10);
      pdf.text(pdf.splitTextToSize(t(e.nombre_fantasia || e.razon_social), 88)[0], 51, 27.3, { align: 'center' });
      campo('Razón Social:', e.razon_social, 7.4, 41.1, { hasta: 100 });
      campo('Domicilio Comercial:', e.domicilio || '', 7.4, 49.6, { hasta: 104 });
      campo('Condición frente al IVA:', e.condicion_iva, 7.4, 58.4, { negrita: true, xv: 46.2 });

      texto(f.clase === 'nc' ? 'NOTA DE CRÉDITO' : f.clase === 'nd' ? 'NOTA DE DÉBITO' : 'FACTURA', 120.3, 27.3, 'bold', f.clase === 'factura' || !f.clase ? 18 : 16);
      texto('Punto de Venta:', 120.3, 35, 'bold', 9);
      texto(pad(f.punto_venta, 5), 147.1, 35.3, 'bold', 10);
      texto('Comp. Nro:', 162.6, 35, 'bold', 9);
      texto(pad(nro, 8), 182.4, 35.3, 'bold', 10);
      campo('Fecha de Emisión:', fechaAR(f.fecha), 120.3, 40.7, { negrita: true, tv: 10, xv: 151, yv: 40.8 });
      campo('CUIT:', e.cuit, 120.3, 48.8, { xv: 130.2 });
      campo('Ingresos Brutos:', e.iibb || '', 120.3, 53.1, { xv: 147.8 });
      campo('Fecha de Inicio de Actividades:', fechaAR(e.inicio_actividades), 120.3, 57.3, { xv: 171.4 });

      // Período facturado (solo servicios)
      pdf.rect(L, 60, R - L, 7.7);
      if (f.concepto === 2 || f.concepto === 3) {
        campo('Período Facturado Desde:', fechaAR(desde), 7.4, 65.4, { tam: 10, xv: 56.1 });
        campo('Hasta:', fechaAR(hasta), 82, 65.4, { tam: 10, xv: 93.5 });
        campo('Fecha de Vto. para el pago:', fechaAR(vtoPago), 128.1, 65.4, { tam: 10, xv: 174.6 });
      }

      // Receptor
      pdf.rect(L, 68.4, R - L, 21.9);
      if (f.doc_tipo !== 99) campo((DOC[f.doc_tipo] || 'Doc.') + ':', f.doc_nro, 7.4, 72.2, { xv: 16.7 });
      campo('Apellido y Nombre / Razón Social:', f.receptor, 78.4, 71.8, { tam: 8, xv: 124.5, hasta: R - 1.5, alto: 3.2 });
      campo('Condición frente al IVA:', f.condicion_iva_receptor || '', 7.4, 77.8, { tam: 8, xv: 46.2 });
      campo('Domicilio:', f.receptor_domicilio || '', 110.2, 77.8, { tam: 8, xv: 124.5, hasta: R - 1.5, alto: 3.2 });
      campo('Condición de venta:', f.condicion_venta, 7.4, 84.9, { tam: 8, xv: 39.9 });

      // Detalle
      const C = esA ? COLS.A : COLS.otras, x = C.x;
      pdf.setFillColor(204, 204, 204); pdf.rect(L, 91, R - L, 6.4, 'FD');
      x.slice(1, -1).forEach(cx => pdf.line(cx, 91, cx, 97.4));
      C.tit.forEach((tt, k) => {
        const chico = k >= 4 || (esA && k >= 2);                       // ARCA usa 8 en las primeras columnas y 7 en el resto
        if (k <= 1) texto(tt, x[k] + (k ? 1.8 : 1.4), 95.3, 'bold', 8);
        else texto(tt, (x[k] + x[k + 1]) / 2, chico ? 95.1 : 95.3, 'bold', chico ? 7 : 8, { align: 'center' });
      });
      const y = 102, der = (s, k, m = 0.8) => pdf.text(s, x[k + 1] - m, y, { align: 'right' });
      fuente('normal', 8);
      pdf.splitTextToSize(t(f.detalle), x[2] - x[1] - 0.6).slice(0, 22).forEach((l, i) => pdf.text(l, x[1] + 0.7, 101.4 + i * 3.25));
      der('1,00', 2, 0.7);
      texto('unidades', x[3] + 2.6, 101.8, 'normal', 7); fuente('normal', 8);
      der(n2(esA ? f.importe_neto : f.importe_total), 4);
      pdf.text('0,00', x[5] + 2.9, y);
      if (esA) {
        der(n2(f.importe_neto), 6);
        pdf.text(pctTxt(alic), (x[7] + x[8]) / 2, y, { align: 'center' });
        der(n2(f.importe_total), 8);
      } else {
        der('0,00', 6, 0.4);
        der(n2(f.importe_total), 7);
      }

      // Nota de crédito o débito: la factura que corrige
      if ((f.clase === 'nc' || f.clase === 'nd') && f.asociada) {
        campo('Comprobante asociado:', `${f.asociada.tipo_nombre} N° ${f.asociada.numero} del ${fechaAR(f.asociada.fecha)}`, 7.4, 154, { tam: 8.5 });
      }

      // Totales
      const tot = (et, val, ty, tam = 9) => { texto(et, 173.2, ty, 'bold', tam, { align: 'right' }); pdf.text(val, 202.2, ty, { align: 'right' }); };
      pdf.setLineWidth(0.35);
      if (esA) {
        pdf.rect(L, 160, R - L, 55.5); pdf.setLineWidth(0.2);
        // Otros tributos (no se usan: van en cero)
        texto('Otros tributos', 8, 166, 'bold', 9);
        pdf.setFillColor(204, 204, 204); pdf.rect(8, 168, 102, 5.5, 'FD');
        texto('Descripción', 10, 171.8, 'bold', 7.5); pdf.text('Detalle', 66, 171.8); pdf.text('Alíc. %', 84, 171.8); pdf.text('Importe', 108, 171.8, { align: 'right' });
        fuente('normal', 7.5);
        OTROS_TRIBUTOS.forEach((d, k) => { pdf.text(d, 10, 178 + k * 4.6); pdf.text('0,00', 108, 178 + k * 4.6, { align: 'right' }); });
        texto('Importe Otros Tributos: $', 92, 204.5, 'bold', 8, { align: 'right' }); pdf.text('0,00', 108, 204.5, { align: 'right' });
        // IVA por alícuota
        let ty = 169.6;
        tot('Importe Neto Gravado: $', n2(f.importe_neto), ty);
        IVAS.forEach(p => { ty += 5.2; tot(`IVA ${p}%: $`, n2(p === alic ? f.importe_iva : 0), ty); });
        ty += 5.2; tot('Importe Otros Tributos: $', '0,00', ty);
        tot('Importe Total: $', n2(f.importe_total), 211.2, 10);
      } else {
        pdf.rect(L, 182.4, R - L, 33.1); pdf.setLineWidth(0.2);
        tot('Subtotal: $', n2(f.importe_total), 198.1);
        tot('Importe Otros Tributos: $', '0,00', 204.5);
        tot('Importe Total: $', n2(f.importe_total), 211.2, 10);
        if (esB) { // Ley 27.743: en la B se informa el IVA contenido en el precio
          texto('Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)', 8, 198.1, 'bold', 8);
          campo('IVA Contenido: $', n2(f.importe_iva), 8, 204.5, { tam: 8 });
          campo('Otros Impuestos Nacionales Indirectos: $', '0,00', 8, 211.2, { tam: 8 });
        }
      }

      // Pie: QR, ARCA, CAE
      if (f.qr && window.qrcode) dibujarQr(pdf, f.qr, 7.6, 230.9, 27.2);
      else {
        pdf.setDrawColor(150); pdf.setLineDashPattern([1.2, 1.2], 0); pdf.rect(7.6, 230.9, 27.2, 27.2); pdf.setLineDashPattern([], 0); pdf.setDrawColor(0);
        pdf.setTextColor(120); texto(['Sin QR', '(prueba)'], 21.2, 243.5, 'normal', 7, { align: 'center' }); pdf.setTextColor(0);
      }
      pdf.setTextColor(85, 85, 85);
      texto('ARCA', 39.9, 235.4, 'bold', 19);
      const centroArca = 39.9 + pdf.getTextWidth('ARCA') / 2;
      texto('AGENCIA DE RECAUDACIÓN', centroArca, 237.2, 'normal', 3.8, { align: 'center' });
      pdf.text('Y CONTROL ADUANERO', centroArca, 238.6, { align: 'center' });
      pdf.setTextColor(0);
      texto('Comprobante Autorizado', 39.9, 245.4, 'bolditalic', 9);
      texto('Esta Agencia no se responsabiliza por los datos ingresados en el detalle de la operación', 39.9, 251.4, 'bolditalic', 6);
      texto('Pág. 1/1', 97.3, 231.9, 'bold', 10);
      texto('CAE N°:', 166.9, 230.9, 'bold', 10, { align: 'right' });
      texto(String(f.cae || ''), 168.6, 230.9, 'normal', 10);
      texto('Fecha de Vto. de CAE:', 166.9, 236.2, 'bold', 10, { align: 'right' });
      texto(fechaAR(f.cae_vto), 168.6, 236.2, 'normal', 10);

      // Marca de agua fuera de producción
      if (f.entorno !== 'produccion') {
        pdf.saveGraphicsState();
        pdf.setGState(new pdf.GState({ opacity: 0.35 }));
        pdf.setTextColor(217, 51, 51);
        texto(f.entorno === 'homologacion' ? 'HOMOLOGACIÓN - SIN VALIDEZ FISCAL' : 'SIN VALIDEZ FISCAL (PRUEBA)', MX, 150, 'bold', 28, { align: 'center', angle: 20 });
        pdf.restoreGraphicsState(); pdf.setTextColor(0);
      }
    });
    return pdf.output('blob');
  }

  // Nombre del archivo como el de ARCA: CUIT_tipo_puntodeventa_número.pdf (20123456786_011_00003_00000026.pdf).
  // Si lleva una sola copia, se agrega cuál (..._DUPLICADO.pdf)
  const nombreArchivo = (f, copia) => `${f.cuit}_${f.cod || pad(f.tipo_cbte, 3)}_${String(f.numero).replace('-', '_')}${copia ? '_' + copia : ''}.pdf`;

  return { generar, nombreArchivo };
})();
