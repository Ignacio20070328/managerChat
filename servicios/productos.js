const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { conflicto, noEncontrado, validacion } = require('../lib/errores');
const { CARPETA_FOTOS_PRODUCTOS } = require('../config/carpetas');

const PRECIO_MAXIMO = 10_000_000; // CLP
const FOTO_MAXIMA_BYTES = 5 * 1024 * 1024;
const RUTA_FOTOS = '/uploads/productos';

function normalizarCampos(datos, { parcial }) {
    const campos = {};

    if (datos.nombre !== undefined || !parcial) {
        const nombre = typeof datos.nombre === 'string' ? datos.nombre.trim() : '';
        if (nombre.length < 2 || nombre.length > 80) throw validacion('El nombre debe tener entre 2 y 80 caracteres');
        campos.nombre = nombre;
    }
    if (datos.descripcion !== undefined) {
        if (datos.descripcion !== null && typeof datos.descripcion !== 'string') throw validacion('Descripción inválida');
        const descripcion = (datos.descripcion ?? '').trim();
        if (descripcion.length > 255) throw validacion('La descripción no puede superar 255 caracteres');
        campos.descripcion = descripcion || null;
    }
    if (datos.precio !== undefined || !parcial) {
        const precio = Number(datos.precio);
        if (!Number.isInteger(precio) || precio <= 0 || precio > PRECIO_MAXIMO) {
            throw validacion('El precio debe ser un número entero de pesos mayor que 0');
        }
        campos.precio = precio;
    }
    if (datos.activo !== undefined) {
        if (typeof datos.activo !== 'boolean') throw validacion('"activo" debe ser verdadero o falso');
        campos.activo = datos.activo ? 1 : 0;
    }
    return campos;
}

// foto: ruta para la app (con sesión); el bot usa archivoFoto() para la ruta en disco.
const aProducto = ({ foto, ...fila }) => ({ ...fila, activo: Boolean(fila.activo), foto: foto ? `${RUTA_FOTOS}/${foto}` : null });

/** Ruta en disco de la foto de un producto (para enviarla por WhatsApp), o null. */
const archivoFoto = (producto) => (producto.foto ? path.join(CARPETA_FOTOS_PRODUCTOS, path.basename(producto.foto)) : null);

async function listar(db, { soloActivos = false } = {}) {
    const [filas] = await db.query(
        `SELECT id_producto, nombre, descripcion, precio, foto, activo
         FROM Productos ${soloActivos ? 'WHERE activo = 1' : ''}
         ORDER BY activo DESC, nombre ASC`
    );
    return filas.map(aProducto);
}

async function obtener(db, idProducto) {
    const [filas] = await db.query(
        'SELECT id_producto, nombre, descripcion, precio, foto, activo FROM Productos WHERE id_producto = ?',
        [idProducto]
    );
    if (filas.length === 0) throw noEncontrado('El producto no existe');
    return aProducto(filas[0]);
}

async function crear(db, datos) {
    const campos = normalizarCampos(datos, { parcial: false });
    try {
        const [r] = await db.query('INSERT INTO Productos SET ?', [campos]);
        return obtener(db, r.insertId);
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw conflicto('Ya existe un producto con ese nombre');
        throw error;
    }
}

async function actualizar(db, idProducto, datos) {
    const campos = normalizarCampos(datos, { parcial: true });
    if (Object.keys(campos).length === 0) throw validacion('No hay cambios que guardar');
    try {
        const [r] = await db.query('UPDATE Productos SET ? WHERE id_producto = ?', [campos, idProducto]);
        if (r.affectedRows === 0) throw noEncontrado('El producto no existe');
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw conflicto('Ya existe un producto con ese nombre');
        throw error;
    }
    return obtener(db, idProducto);
}

/** Formato real de la imagen según sus primeros bytes (no se confía en lo que dice el cliente). */
function formatoImagen(datos) {
    if (datos.length > 3 && datos[0] === 0xff && datos[1] === 0xd8 && datos[2] === 0xff) return 'jpg';
    if (datos.length > 8 && datos.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
    if (datos.length > 12 && datos.toString('ascii', 0, 4) === 'RIFF' && datos.toString('ascii', 8, 12) === 'WEBP') return 'webp';
    return null;
}

/**
 * Guarda la foto del producto (JPEG, PNG o WebP en base64, máx. 5 MB) con un nombre aleatorio y borra la anterior.
 * La app ya la envía recortada y achicada.
 */
async function guardarFoto(db, idProducto, base64) {
    if (typeof base64 !== 'string' || base64.length === 0) throw validacion('Falta la imagen');
    const datos = Buffer.from(base64.replace(/^data:[^;]+;base64,/, ''), 'base64');
    if (datos.length > FOTO_MAXIMA_BYTES) throw validacion('La foto supera los 5 MB');
    const extension = formatoImagen(datos);
    if (!extension) throw validacion('La foto debe ser JPG, PNG o WebP');

    const anterior = await obtener(db, idProducto); // 404 si no existe
    await fs.mkdir(CARPETA_FOTOS_PRODUCTOS, { recursive: true });
    const nombre = `producto_${crypto.randomUUID()}.${extension}`;
    const destino = path.join(CARPETA_FOTOS_PRODUCTOS, nombre);
    await fs.writeFile(destino, datos, { flag: 'wx' });
    try {
        const [r] = await db.query('UPDATE Productos SET foto = ? WHERE id_producto = ?', [nombre, idProducto]);
        if (r.affectedRows === 0) throw noEncontrado('El producto no existe');
    } catch (error) {
        await fs.unlink(destino).catch(() => {});
        throw error;
    }
    if (anterior.foto) await fs.unlink(archivoFoto(anterior)).catch(() => {});
    return obtener(db, idProducto);
}

async function quitarFoto(db, idProducto) {
    const producto = await obtener(db, idProducto);
    if (!producto.foto) return producto;
    await db.query('UPDATE Productos SET foto = NULL WHERE id_producto = ?', [idProducto]);
    await fs.unlink(archivoFoto(producto)).catch(() => {});
    return obtener(db, idProducto);
}

module.exports = { FOTO_MAXIMA_BYTES, actualizar, archivoFoto, crear, formatoImagen, guardarFoto, listar, obtener, quitarFoto };
