const express = require('express');
const QRCode = require('qrcode');
const { conflicto, idValido } = require('../lib/errores');
const { ErrorWhatsApp } = require('../bot/whatsapp');
const pedidos = require('../servicios/pedidos');
const clientes = require('../servicios/clientes');
const productos = require('../servicios/productos');
const configuracion = require('../servicios/configuracion');
const resumen = require('../servicios/resumen');
const analisis = require('../servicios/analisis');
const { cadenaDesdeEntorno } = require('../servicios/ia');
const mensajes = require('../bot/mensajes');

/**
 * Rutas autenticadas de la API. Express 5 envía al manejador de errores
 * cualquier excepción de un handler async (incluidos los ErrorApi).
 * @param bot { estado(): string, notificar(telefono, texto): Promise<boolean> }
 * @param ia  cadena de proveedores de IA (servicios/ia); por defecto la del .env
 */
/** Estado de WhatsApp para la app; el QR va como imagen PNG (data URL) para mostrarlo sin librerías nativas. */
async function estadoWhatsApp(bot) {
    const v = bot.vinculacion();
    return {
        ...v,
        qr: v.qr ? await QRCode.toDataURL(v.qr, { margin: 2, width: 320, errorCorrectionLevel: 'L' }) : null,
    };
}

function crearRutas({ db, bot, ia = cadenaDesdeEntorno() }) {
    const r = express.Router();

    // --- Pedidos ---
    r.get('/pedidos', async (req, res) => {
        if (req.query.cancelacion === 'solicitada') return res.json(await pedidos.listarCancelacionesSolicitadas(db));
        res.json(await pedidos.listarPorEstado(db, req.query.estado));
    });

    r.get('/pedidos/:id', async (req, res) => {
        res.json(await pedidos.obtener(db, idValido(req.params.id, 'ID de pedido')));
    });

    r.put('/pedidos/:id/aprobar', async (req, res) => {
        const pedido = await pedidos.aprobar(db, idValido(req.params.id, 'ID de pedido'));
        const notificado = await bot.notificar(pedido.telefono, mensajes.pagoAprobado(pedido));
        res.json({ ...pedido, notificado });
    });

    r.put('/pedidos/:id/rechazar', async (req, res) => {
        const pedido = await pedidos.rechazar(db, idValido(req.params.id, 'ID de pedido'), req.body?.motivo);
        const notificado = await bot.notificar(pedido.telefono, mensajes.pagoRechazado(pedido));
        res.json({ ...pedido, notificado });
    });

    // Vuelve a analizar el comprobante con IA (espera el resultado)
    r.post('/pedidos/:id/analizar', async (req, res) => {
        const id = idValido(req.params.id, 'ID de pedido');
        await analisis.analizarPedido(db, id, { cadena: ia });
        res.json(await pedidos.obtener(db, id));
    });

    // Cancelar (el dueño): si el cliente ya había pagado, la devolución se coordina por fuera
    r.put('/pedidos/:id/cancelar', async (req, res) => {
        const pedido = await pedidos.cancelarPorDueno(db, idValido(req.params.id, 'ID de pedido'));
        const notificado = await bot.notificar(pedido.telefono, mensajes.pedidoCanceladoPorDueno(pedido));
        res.json({ ...pedido, notificado });
    });

    // Seguir con un pedido que el cliente pidió cancelar
    r.put('/pedidos/:id/mantener', async (req, res) => {
        const pedido = await pedidos.mantenerPedido(db, idValido(req.params.id, 'ID de pedido'));
        const notificado = await bot.notificar(pedido.telefono, mensajes.cancelacionNoAceptada(pedido));
        res.json({ ...pedido, notificado });
    });

    r.put('/pedidos/:id/entregar', async (req, res) => {
        res.json(await pedidos.entregar(db, idValido(req.params.id, 'ID de pedido')));
    });

    // --- Productos ---
    r.get('/productos', async (req, res) => {
        res.json(await productos.listar(db));
    });

    r.post('/productos', async (req, res) => {
        res.status(201).json(await productos.crear(db, req.body || {}));
    });

    // Foto del producto: { imagen: base64 } (la app la manda recortada y achicada)
    r.put('/productos/:id/foto', express.json({ limit: '8mb' }), async (req, res) => {
        res.json(await productos.guardarFoto(db, idValido(req.params.id, 'ID de producto'), req.body?.imagen));
    });
    r.delete('/productos/:id/foto', async (req, res) => {
        res.json(await productos.quitarFoto(db, idValido(req.params.id, 'ID de producto')));
    });

    r.put('/productos/:id', async (req, res) => {
        res.json(await productos.actualizar(db, idValido(req.params.id, 'ID de producto'), req.body || {}));
    });

    // --- Clientes (calificación, notas y posibles compradores) ---
    r.get('/clientes', async (req, res) => {
        res.json(await clientes.listar(db));
    });

    r.get('/clientes/posibles', async (req, res) => {
        res.json(await clientes.posiblesCompradores(db));
    });

    r.get('/clientes/:id', async (req, res) => {
        res.json(await clientes.obtener(db, idValido(req.params.id, 'ID de cliente')));
    });

    r.put('/clientes/:id', async (req, res) => {
        res.json(await clientes.actualizar(db, idValido(req.params.id, 'ID de cliente'), req.body || {}));
    });

    // --- WhatsApp del negocio: vincular (QR o código), reconectar y desvincular desde la app ---
    const conBot = (accion) => async (req, res) => {
        if (bot.estado() === 'desactivado') {
            throw conflicto('WhatsApp está desactivado en el servidor (BOT_DESACTIVADO=1 en .env). Quita esa línea y reinicia el servicio.');
        }
        try {
            await accion(req);
        } catch (error) {
            if (error instanceof ErrorWhatsApp) throw conflicto(error.message);
            throw error;
        }
        res.json(await estadoWhatsApp(bot));
    };

    r.get('/whatsapp', async (req, res) => {
        res.json(await estadoWhatsApp(bot));
    });
    r.post('/whatsapp/conectar', conBot(() => bot.conectar()));
    r.post('/whatsapp/codigo', conBot((req) => bot.pedirCodigo(req.body?.telefono)));
    r.post('/whatsapp/desvincular', conBot(() => bot.desvincular()));

    // --- Configuración del negocio ---
    r.get('/configuracion', async (req, res) => {
        res.json({ ...(await configuracion.obtener(db)), colores_disponibles: configuracion.COLORES_MARCA });
    });

    r.put('/configuracion', async (req, res) => {
        res.json({ ...(await configuracion.actualizar(db, req.body)), colores_disponibles: configuracion.COLORES_MARCA });
    });

    // --- Inicio / Estadísticas ---
    r.get('/resumen', async (req, res) => {
        res.json({ ...(await resumen.obtener(db)), bot: bot.estado(), ia: { activa: ia.activa, proveedores: ia.nombres, soloDemo: process.env.IA_SOLO_DEMO === '1', puedeConversar: ia.puedeConversar } });
    });

    return r;
}

/** Ruta que trae su propio lector de JSON (app.js no le aplica el límite de 10 KB). */
const RUTA_FOTO_PRODUCTO = /^\/api\/productos\/\d+\/foto\/?$/;

module.exports = { RUTA_FOTO_PRODUCTO, crearRutas };
