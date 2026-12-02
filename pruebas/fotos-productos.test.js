// Fotos de productos: validación de la imagen y menú con fotos (sin base de datos ni WhatsApp).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const productos = require('../servicios/productos');
const { MAX_FOTOS_MENU, respuestaCatalogo } = require('../bot/conversacion');
const mensajes = require('../bot/mensajes');

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);

test('formato de la foto: se reconoce por sus bytes, no por lo que dice el cliente', () => {
    assert.equal(productos.formatoImagen(JPG), 'jpg');
    assert.equal(productos.formatoImagen(PNG), 'png');
    assert.equal(productos.formatoImagen(WEBP), 'webp');
    assert.equal(productos.formatoImagen(Buffer.from('<svg onload=alert(1)>')), null);
    assert.equal(productos.formatoImagen(Buffer.from('GIF89a')), null);
});

test('guardarFoto rechaza datos vacíos, demasiado grandes o que no son imagen, sin tocar la base', async () => {
    const db = { query: async () => { throw new Error('no debería consultar la base'); } };
    await assert.rejects(productos.guardarFoto(db, 1, ''), /Falta la imagen/);
    await assert.rejects(productos.guardarFoto(db, 1, Buffer.from('hola').toString('base64')), /JPG, PNG o WebP/);
    const enorme = Buffer.concat([JPG, Buffer.alloc(productos.FOTO_MAXIMA_BYTES)]).toString('base64');
    await assert.rejects(productos.guardarFoto(db, 1, enorme), /5 MB/);
});

test('la API entrega la ruta de la foto (con sesión) y el bot la ruta en disco, sin salirse de la carpeta', () => {
    const p = { foto: '/uploads/productos/producto_abc.jpg' };
    assert.match(productos.archivoFoto(p), /public\/uploads\/productos\/producto_abc\.jpg$/);
    assert.match(productos.archivoFoto({ foto: '/uploads/productos/../../../.env' }), /public\/uploads\/productos\/\.env$/);
    assert.equal(productos.archivoFoto({ foto: null }), null);
});

const producto = (n, foto) => ({ id_producto: n, nombre: `Producto ${n}`, descripcion: n === 1 ? 'Grande (ejemplo)' : null, precio: 1000 * n, foto });

test('menu sin fotos: el catálogo de siempre en un solo texto', () => {
    const lista = [producto(1, null), producto(2, null)];
    assert.equal(respuestaCatalogo(lista, 'Mi negocio'), mensajes.catalogo(lista, 'Mi negocio'));
});

test('menu con fotos: encabezado, una foto por producto con su número del menú, y el resto en el cierre', () => {
    const lista = [producto(1, '/uploads/productos/a.jpg'), producto(2, null), producto(3, '/uploads/productos/c.png')];
    const { partes } = respuestaCatalogo(lista, 'Mi negocio');
    assert.equal(partes.length, 4);
    assert.match(partes[0].texto, /Mi negocio/);
    assert.match(partes[1].foto, /a\.jpg$/);
    assert.equal(partes[1].texto, '*1. Producto 1* — $1.000\nGrande\nPara pedir: *1x1*');
    assert.match(partes[2].foto, /c\.png$/);
    assert.match(partes[2].texto, /^\*3\. Producto 3\*.*\n.*\*3x1\*/s, 'el número es el del menú, no el de la foto');
    assert.match(partes[3].texto, /Otros productos:\n\*2\.\* Producto 2/);
    assert.ok(!partes[3].foto);
});

test(`menu con muchas fotos: como máximo ${MAX_FOTOS_MENU}; los demás van en texto`, () => {
    const lista = Array.from({ length: 13 }, (_, i) => producto(i + 1, `/uploads/productos/${i}.jpg`));
    const { partes } = respuestaCatalogo(lista, 'Mi negocio');
    assert.equal(partes.filter((p) => p.foto).length, MAX_FOTOS_MENU);
    assert.match(partes.at(-1).texto, /\*11\.\* Producto 11[\s\S]*\*13\.\* Producto 13/);
});
