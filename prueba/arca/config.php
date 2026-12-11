<?php
/* Configuración de la conexión con ARCA. Completar y subir al hosting.
   Los archivos del certificado van en una carpeta FUERA de public_html (por ejemplo /home/usuario/arca_privado),
   así nadie los puede descargar desde el navegador. */
return [
    'entorno'      => 'homologacion',              // pasar a 'produccion' cuando las pruebas den bien
    'cuit_estudio' => '20XXXXXXXXX',               // CUIT titular del certificado (sin guiones)
    'cert'         => '/home/USUARIO/arca_privado/estudio.crt',
    'clave'        => '/home/USUARIO/arca_privado/estudio.key',
    'clave_pass'   => '',
    'carpeta_ta'   => '/home/USUARIO/arca_privado/tickets',
    'clave_prueba' => 'cambiar-esta-clave',        // para abrir prueba.php desde el navegador
];
