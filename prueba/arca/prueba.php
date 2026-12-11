<?php
/* Prueba de la conexión con ARCA. Se abre desde el navegador:
     https://estudioquacquarini.com.ar/facturar/arca/prueba.php?clave=LA_CLAVE_DE_CONFIG
   1) Verifica que ARCA responde.  2) Pide el ticket con el certificado.  3) Muestra el último número.
   Con &emitir=1 emite una Factura C de $100 a consumidor final (solo en homologación, sin validez fiscal).
   Borrar este archivo cuando la conexión esté probada. */
header('Content-Type: text/plain; charset=utf-8');
$cfg = require __DIR__ . '/config.php';
if (($_GET['clave'] ?? '') !== $cfg['clave_prueba'] || $cfg['clave_prueba'] === 'cambiar-esta-clave') {
    http_response_code(403); exit("Acceso denegado\n");
}
require __DIR__ . '/Arca.php';

$cuit = preg_replace('/\D/', '', $_GET['cuit'] ?? $cfg['cuit_estudio']); // en homologación: el CUIT del estudio
$pv = (int)($_GET['pv'] ?? 1);
$tipo = (int)($_GET['tipo'] ?? 11);

foreach (['soap', 'openssl'] as $ext) {
    echo "Extensión $ext: " . (extension_loaded($ext) ? 'OK' : 'FALTA (pedirla al hosting)') . "\n";
}
try {
    $arca = new Arca($cfg);
    echo "Entorno: {$cfg['entorno']}\n\n";

    echo "1) ARCA responde: " . json_encode($arca->estado()) . "\n";

    $ult = $arca->ultimoAutorizado($cuit, $pv, $tipo);
    echo "2) Ticket de acceso: OK (certificado y autorización correctos)\n";
    echo "3) Último comprobante tipo $tipo del punto de venta $pv de $cuit: $ult\n";

    if (!empty($_GET['emitir'])) {
        if ($cfg['entorno'] !== 'homologacion') exit("\nLa factura de prueba solo se emite en homologación.\n");
        $f = [
            'cuit' => $cuit, 'pto_vta' => $pv, 'tipo_cbte' => 11, 'concepto' => 2,
            'doc_tipo' => 99, 'doc_nro' => 0, 'fecha' => date('Y-m-d'),
            'importe_neto' => 100, 'importe_iva' => 0, 'importe_total' => 100,
            'alicuota_id' => null, 'condicion_iva_receptor_id' => 5,
        ];
        $r = $arca->emitir($f);
        echo "\n4) Factura C emitida: N° {$r['numero']} · CAE {$r['cae']} · vence {$r['cae_vto']}\n";
        if ($r['observaciones']) echo "   Observaciones: {$r['observaciones']}\n";
        echo "   QR: " . Arca::linkQr($f, $r['numero'], $r['cae']) . "\n";
    }
} catch (Throwable $e) {
    echo "\nERROR: " . $e->getMessage() . "\n";
}
