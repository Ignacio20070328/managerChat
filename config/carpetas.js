const path = require('path');

// Carpeta donde se guardan las fotos de los comprobantes (ignorada por git)
const CARPETA_UPLOADS = path.join(__dirname, '../public/uploads');
// Fotos de los productos (dentro de uploads: quedan protegidas con sesión y entran en los respaldos)
const CARPETA_FOTOS_PRODUCTOS = path.join(CARPETA_UPLOADS, 'productos');

module.exports = { CARPETA_FOTOS_PRODUCTOS, CARPETA_UPLOADS };
