// Respuestas del bot a mensajes de texto. No depende de WhatsApp: recibe el
// teléfono y el texto y devuelve la respuesta (o null si no corresponde responder).

const productos = require('../servicios/productos');
const pedidos = require('../servicios/pedidos');
const configuracion = require('../servicios/configuracion');
const { ErrorApi } = require('../lib/errores');
const mensajes = require('./mensajes');
const asistenteServicio = require('../servicios/asistente');

const quitarTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

// Palabras que activan cada comando (el mensaje completo, sin tildes ni mayúsculas).
// Lo que no es un comando solo lo responde el asistente de IA, y solo si el dueño lo activó
// en Ajustes (requiere un número dedicado: con un número personal contestaría a todos).
const COMANDOS = {
    menu: ['menu', 'catalogo', 'productos', 'precios', 'pedir', 'comprar'],
    estado: ['estado', 'mi pedido', 'estado pedido', 'estado de mi pedido'],
    ayuda: ['ayuda', 'info', 'informacion'],
    // Escribió "comprobante" pero sin la foto
    comprobante: ['comprobante', 'el comprobante', 'envio comprobante', 'envio el comprobante', 'aqui va el comprobante']
};

// "1x2", "1 x 2", "1*2", "1×2" separados por coma, punto y coma, "y" o saltos de línea
const ITEM = /(\d{1,3})\s*[x×*]\s*(\d{1,3})/g;
const SOLO_ITEMS = /^\s*\d{1,3}\s*[x×*]\s*\d{1,3}(\s*(,|;|\by\b|\n)?\s*\d{1,3}\s*[x×*]\s*\d{1,3})*\s*[.,;!]?\s*$/i;

/**
 * Quita el formato de WhatsApp que el cliente copia del menú: "*1x2*" (negrita), "_1x2_", "~1x2~".
 * Conserva el "*" entre dos números porque "1*2" también sirve para pedir.
 */
const sinFormato = (texto) => (texto || '').replace(/[_~]/g, '').replace(/(?<!\d\s*)\*|\*(?!\s*\d)/g, '');

function normalizar(texto) {
    return quitarTildes(sinFormato(texto).toLowerCase()).replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ').trim();
}

function detectarComando(texto) {
    const limpio = normalizar(texto);
    for (const [comando, palabras] of Object.entries(COMANDOS)) {
        if (palabras.includes(limpio)) return comando;
    }
    return null;
}

/** "1x2, 2x1" → [{ numero: 1, cantidad: 2 }, { numero: 2, cantidad: 1 }] o null si no es un pedido. */
function parsearItems(texto) {
    texto = sinFormato(texto);
    if (!SOLO_ITEMS.test(texto)) return null;
    return [...texto.matchAll(ITEM)].map((m) => ({ numero: Number(m[1]), cantidad: Number(m[2]) }));
}

const MAX_FOTOS_MENU = 10; // más fotos serían demasiados mensajes seguidos: el resto va en texto

/**
 * Respuesta a "menu". Sin fotos: el catálogo en un solo texto. Con fotos: { partes: [{ texto } | { foto, texto }] }
 * (encabezado, una foto por producto con su nombre, precio y código, y el cierre con cómo pedir).
 * `foto` es la ruta en disco; bot/whatsapp.js la envía como imagen con `texto` de leyenda.
 */
function respuestaCatalogo(lista, nombreNegocio) {
    const numerados = lista.map((producto, i) => ({ producto, numero: i + 1, foto: productos.archivoFoto(producto) }));
    const conFoto = numerados.filter((p) => p.foto).slice(0, MAX_FOTOS_MENU);
    if (conFoto.length === 0) return mensajes.catalogo(lista, nombreNegocio);
    const sinFoto = numerados.filter((p) => !conFoto.includes(p));
    return {
        partes: [
            { texto: mensajes.catalogoEncabezado(nombreNegocio) },
            ...conFoto.map((p) => ({ foto: p.foto, texto: mensajes.fotoProducto(p.producto, p.numero) })),
            { texto: mensajes.catalogoCierre(sinFoto, lista) },
        ],
    };
}

/**
 * @param asistente  servicio del asistente de IA (inyectable en pruebas). Responde lo que no es un comando,
 *                   solo si el dueño lo activó en Ajustes; si no, el bot sigue sin responder conversaciones.
 */
async function procesarTexto(db, telefono, texto, { asistente = asistenteServicio } = {}) {
    // ¿Responde "sí" o "no" a un pedido o a una cancelación que el bot le propuso?
    const confirmacion = await asistente.manejarConfirmacion?.(db, telefono, texto);
    if (confirmacion) return confirmacion;

    // "cancelar mi pedido" (funciona aunque el asistente esté apagado, como los demás comandos)
    if (asistente.esPedidoDeCancelar?.(texto)) return asistente.iniciarCancelacion(db, telefono);

    const comando = detectarComando(texto);

    if (comando === 'menu') {
        const [lista, config] = await Promise.all([
            productos.listar(db, { soloActivos: true }),
            configuracion.obtener(db)
        ]);
        return respuestaCatalogo(lista, config.nombre_negocio);
    }
    if (comando === 'estado') {
        return mensajes.estadoPedido(await pedidos.ultimoDelCliente(db, telefono));
    }
    if (comando === 'ayuda') {
        return mensajes.ayuda;
    }
    if (comando === 'comprobante') {
        return mensajes.faltaFotoComprobante;
    }

    const solicitados = parsearItems(texto);
    if (!solicitados) return asistente.responder(db, telefono, texto);
    asistente.descartarPropuesta?.(telefono); // pidió directo con códigos: la propuesta anterior ya no aplica

    // Los números corresponden al orden del catálogo que muestra "menu"
    const catalogo = await productos.listar(db, { soloActivos: true });
    const items = [];
    for (const { numero, cantidad } of solicitados) {
        const producto = catalogo[numero - 1];
        if (!producto) return mensajes.pedidoInvalido(`El producto número ${numero} no existe`);
        if (cantidad === 0) return mensajes.pedidoInvalido('La cantidad debe ser mayor que 0');
        items.push({ id_producto: producto.id_producto, cantidad });
    }

    try {
        const pedido = await pedidos.crearPedidoPorPagar(db, telefono, items);
        const config = await configuracion.obtener(db);
        return mensajes.pedidoCreado(pedido, config.datos_transferencia);
    } catch (error) {
        if (error instanceof ErrorApi && error.status === 400) return mensajes.pedidoInvalido(error.message);
        throw error;
    }
}

/** Respuesta cuando llega un comprobante pero el cliente no tiene pedido: el catálogo y cómo pedir. */
async function respuestaComprobanteSinPedido(db) {
    const [lista, config] = await Promise.all([productos.listar(db, { soloActivos: true }), configuracion.obtener(db)]);
    return mensajes.comprobanteSinPedido(lista, config.nombre_negocio);
}

module.exports = {
    MAX_FOTOS_MENU, detectarComando, parsearItems, procesarTexto, respuestaCatalogo, respuestaComprobanteSinPedido
};
