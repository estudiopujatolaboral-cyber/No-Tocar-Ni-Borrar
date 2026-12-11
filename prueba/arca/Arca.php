<?php
/* Conexión con ARCA para Facturá Fácil.
   WSAA (autenticación con el certificado del estudio) + WSFEv1 (factura electrónica, mercado interno).
   El certificado es del estudio; cada cliente delega el servicio "Facturación Electrónica" al estudio,
   y en cada pedido se manda la CUIT del cliente como representada.
   Requiere PHP 7.4+ con las extensiones soap y openssl (vienen en casi todos los hostings con cPanel). */

class ArcaError extends Exception {}

class Arca
{
    const URLS = [
        'homologacion' => [
            'wsaa' => 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms?WSDL',
            'wsfe' => 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx?WSDL',
        ],
        'produccion' => [
            'wsaa' => 'https://wsaa.afip.gov.ar/ws/services/LoginCms?WSDL',
            'wsfe' => 'https://servicios1.afip.gov.ar/wsfev1/service.asmx?WSDL',
        ],
    ];

    private $cfg;

    /* $cfg = [
         'entorno'    => 'homologacion' | 'produccion',
         'cert'       => ruta al .crt del estudio,
         'clave'      => ruta al .key del estudio,
         'clave_pass' => contraseña de la clave ('' si no tiene),
         'cuit_estudio' => CUIT del estudio (titular del certificado),
         'carpeta_ta' => carpeta privada donde se guarda el ticket de acceso,
       ] */
    public function __construct(array $cfg)
    {
        if (!isset(self::URLS[$cfg['entorno']])) throw new ArcaError('Entorno inválido');
        foreach (['cert', 'clave'] as $k) {
            if (!is_readable($cfg[$k])) throw new ArcaError("No se puede leer el archivo: {$cfg[$k]}");
        }
        if (!is_dir($cfg['carpeta_ta'])) mkdir($cfg['carpeta_ta'], 0700, true);
        $this->cfg = $cfg + ['clave_pass' => ''];
    }

    // Los servidores de ARCA usan claves DH cortas: se baja el nivel de seguridad solo para estas conexiones
    private function soap(string $wsdl, int $version = SOAP_1_1): SoapClient
    {
        $ctx = stream_context_create(['ssl' => ['ciphers' => 'DEFAULT@SECLEVEL=1']]);
        return new SoapClient($wsdl, [
            'soap_version' => $version,
            'stream_context' => $ctx,
            'exceptions' => true,
            'trace' => true,
            'connection_timeout' => 20,
            'cache_wsdl' => WSDL_CACHE_DISK,
            'features' => SOAP_SINGLE_ELEMENT_ARRAYS,
        ]);
    }

    /* ---------- WSAA: ticket de acceso (dura unas 12 horas y se reutiliza) ---------- */
    private function ticket(): array
    {
        $archivo = $this->cfg['carpeta_ta'] . "/ta_wsfe_{$this->cfg['entorno']}.json";
        if (is_readable($archivo)) {
            $ta = json_decode(file_get_contents($archivo), true);
            // Se usa mientras le queden más de 10 minutos
            if ($ta && strtotime($ta['vence']) - time() > 600) return $ta;
        }

        $ahora = time();
        $tra = '<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header>'
            . '<uniqueId>' . $ahora . '</uniqueId>'
            . '<generationTime>' . date('c', $ahora - 600) . '</generationTime>'
            . '<expirationTime>' . date('c', $ahora + 600) . '</expirationTime>'
            . '</header><service>wsfe</service></loginTicketRequest>';

        $tmpTra = tempnam(sys_get_temp_dir(), 'tra');
        $tmpCms = tempnam(sys_get_temp_dir(), 'cms');
        file_put_contents($tmpTra, $tra);
        $ok = openssl_pkcs7_sign(
            $tmpTra, $tmpCms,
            'file://' . realpath($this->cfg['cert']),
            ['file://' . realpath($this->cfg['clave']), $this->cfg['clave_pass']],
            [], !PKCS7_DETACHED
        );
        $cms = $ok ? file_get_contents($tmpCms) : '';
        @unlink($tmpTra); @unlink($tmpCms);
        if (!$ok) throw new ArcaError('No se pudo firmar con el certificado: ' . openssl_error_string());
        // Se sacan los encabezados MIME y queda el CMS en base64
        $partes = preg_split("/\r?\n\r?\n/", $cms, 2);
        $cms = trim($partes[1] ?? '');

        try {
            $r = $this->soap(self::URLS[$this->cfg['entorno']]['wsaa'])->loginCms(['in0' => $cms]);
        } catch (SoapFault $e) {
            // "El CEE ya posee un TA valido": se pidió otro ticket mientras el anterior seguía vigente
            throw new ArcaError('WSAA: ' . $e->getMessage());
        }
        $xml = simplexml_load_string($r->loginCmsReturn);
        $ta = [
            'token' => (string)$xml->credentials->token,
            'sign' => (string)$xml->credentials->sign,
            'vence' => (string)$xml->header->expirationTime,
        ];
        file_put_contents($archivo, json_encode($ta), LOCK_EX);
        chmod($archivo, 0600);
        return $ta;
    }

    private function auth(string $cuitCliente): array
    {
        $ta = $this->ticket();
        return ['Token' => $ta['token'], 'Sign' => $ta['sign'], 'Cuit' => (float)$cuitCliente];
    }

    private function wsfe(): SoapClient
    {
        return $this->soap(self::URLS[$this->cfg['entorno']]['wsfe'], SOAP_1_2);
    }

    // Junta los errores que devuelve el WSFE
    private static function errores($res): string
    {
        $msgs = [];
        foreach ((array)($res->Errors->Err ?? []) as $e) $msgs[] = "{$e->Code}: {$e->Msg}";
        return implode(' | ', $msgs);
    }

    /* ---------- WSFEv1 ---------- */

    // Prueba de que ARCA responde (no necesita certificado)
    public function estado(): array
    {
        $r = $this->wsfe()->FEDummy()->FEDummyResult;
        return ['app' => $r->AppServer, 'base' => $r->DbServer, 'auth' => $r->AuthServer];
    }

    public function ultimoAutorizado(string $cuitCliente, int $ptoVta, int $tipoCbte): int
    {
        $r = $this->wsfe()->FECompUltimoAutorizado([
            'Auth' => $this->auth($cuitCliente), 'PtoVta' => $ptoVta, 'CbteTipo' => $tipoCbte,
        ])->FECompUltimoAutorizadoResult;
        if ($err = self::errores($r)) throw new ArcaError($err);
        return (int)$r->CbteNro;
    }

    // Para verificar una factura que quedó sin respuesta antes de volver a intentar
    public function consultar(string $cuitCliente, int $ptoVta, int $tipoCbte, int $numero)
    {
        $r = $this->wsfe()->FECompConsultar([
            'Auth' => $this->auth($cuitCliente),
            'FeCompConsReq' => ['CbteTipo' => $tipoCbte, 'CbteNro' => $numero, 'PtoVta' => $ptoVta],
        ])->FECompConsultarResult;
        if ($err = self::errores($r)) throw new ArcaError($err);
        return $r->ResultGet;
    }

    /* Pide el CAE de una factura. $f = [
         'cuit' => CUIT del cliente (emisor), 'pto_vta', 'tipo_cbte' (1 A, 6 B, 11 C),
         'concepto' (1 productos, 2 servicios, 3 ambos), 'doc_tipo' (80 CUIT, 96 DNI, 99 sin identificar), 'doc_nro',
         'fecha' (AAAA-MM-DD), 'importe_neto', 'importe_iva', 'importe_total',
         'alicuota_id' (5 = 21%, 4 = 10,5%... null en la C), 'condicion_iva_receptor_id',
       ]
       Devuelve ['numero', 'cae', 'cae_vto' (AAAA-MM-DD), 'observaciones'] o lanza ArcaError si ARCA la rechaza. */
    public function emitir(array $f): array
    {
        $numero = $this->ultimoAutorizado($f['cuit'], $f['pto_vta'], $f['tipo_cbte']) + 1;
        $fecha = str_replace('-', '', $f['fecha']);
        $esC = (int)$f['tipo_cbte'] === 11;

        $det = [
            'Concepto' => $f['concepto'],
            'DocTipo' => $f['doc_tipo'],
            'DocNro' => (float)($f['doc_tipo'] == 99 ? 0 : $f['doc_nro']),
            'CbteDesde' => $numero,
            'CbteHasta' => $numero,
            'CbteFch' => $fecha,
            'ImpTotal' => round($f['importe_total'], 2),
            'ImpTotConc' => 0,
            'ImpNeto' => round($esC ? $f['importe_total'] : $f['importe_neto'], 2), // en la C el neto es el total
            'ImpOpEx' => 0,
            'ImpTrib' => 0,
            'ImpIVA' => $esC ? 0 : round($f['importe_iva'], 2),
            'MonId' => 'PES',
            'MonCotiz' => 1,
            'CondicionIVAReceptorId' => $f['condicion_iva_receptor_id'],
        ];
        // Servicios: período facturado (el mes de la factura) y vencimiento del pago
        if ($f['concepto'] == 2 || $f['concepto'] == 3) {
            $det['FchServDesde'] = substr($fecha, 0, 6) . '01';
            $det['FchServHasta'] = date('Ymt', strtotime($f['fecha']));
            $det['FchVtoPago'] = $fecha;
        }
        // A y B: detalle del IVA
        if (!$esC) {
            $det['Iva'] = ['AlicIva' => [[
                'Id' => $f['alicuota_id'],
                'BaseImp' => round($f['importe_neto'], 2),
                'Importe' => round($f['importe_iva'], 2),
            ]]];
        }

        $r = $this->wsfe()->FECAESolicitar([
            'Auth' => $this->auth($f['cuit']),
            'FeCAEReq' => [
                'FeCabReq' => ['CantReg' => 1, 'PtoVta' => $f['pto_vta'], 'CbteTipo' => $f['tipo_cbte']],
                'FeDetReq' => ['FECAEDetRequest' => [$det]],
            ],
        ])->FECAESolicitarResult;

        $resp = $r->FeDetResp->FECAEDetResponse[0] ?? null;
        $obs = [];
        foreach ((array)($resp->Observaciones->Obs ?? []) as $o) $obs[] = "{$o->Code}: {$o->Msg}";

        if (!$resp || $resp->Resultado !== 'A') {
            $motivo = trim(self::errores($r) . ' ' . implode(' | ', $obs));
            throw new ArcaError('ARCA rechazó la factura: ' . ($motivo ?: 'sin detalle'));
        }
        $v = $resp->CAEFchVto;
        return [
            'numero' => $numero,
            'cae' => (string)$resp->CAE,
            'cae_vto' => substr($v, 0, 4) . '-' . substr($v, 4, 2) . '-' . substr($v, 6, 2),
            'observaciones' => implode(' | ', $obs),
        ];
    }

    // Link del QR obligatorio (RG 4892). Ese link se convierte en código QR en el PDF.
    public static function linkQr(array $f, int $numero, string $cae): string
    {
        $datos = [
            'ver' => 1, 'fecha' => $f['fecha'], 'cuit' => (float)$f['cuit'],
            'ptoVta' => (int)$f['pto_vta'], 'tipoCmp' => (int)$f['tipo_cbte'], 'nroCmp' => $numero,
            'importe' => round($f['importe_total'], 2), 'moneda' => 'PES', 'ctz' => 1,
            'tipoDocRec' => (int)$f['doc_tipo'], 'nroDocRec' => (float)($f['doc_tipo'] == 99 ? 0 : $f['doc_nro']),
            'tipoCodAut' => 'E', 'codAut' => (float)$cae,
        ];
        return 'https://www.afip.gob.ar/fe/qr/?p=' . base64_encode(json_encode($datos));
    }
}
