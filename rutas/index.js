const express = require('express');
const QRCode = require('qrcode');
const { conflicto, idValido, prohibido } = require('../lib/errores');
const { crearToken } = require('../lib/auth');
const usuarios = require('../servicios/usuarios');
const { ErrorWhatsApp } = require('../bot/whatsapp');
const pedidos = require('../servicios/pedidos');
const clientes = require('../servicios/clientes');
const productos = require('../servicios/productos');
const configuracion = require('../servicios/configuracion');
const resumen = require('../servicios/resumen');
const analisis = require('../servicios/analisis');
const { cadenaDesdeEntorno } = require('../servicios/ia');
const mensajes = require('../bot/mensajes');

/** Estado de WhatsApp para la app; el QR va como imagen PNG (data URL) para mostrarlo sin librerías nativas. */
async function estadoWhatsApp(bot) {
    const v = bot.vinculacion();
    return {
        ...v,
        qr: v.qr ? await QRCode.toDataURL(v.qr, { margin: 2, width: 320, errorCorrectionLevel: 'L' }) : null,
    };
}

/** Exige que el usuario de la sesión (req.usuario, ver lib/auth.requiereSesion) tenga el permiso. */
const puede = (permiso) => (req, res, next) => {
    if (!req.usuario?.permisos.includes(permiso)) throw prohibido();
    next();
};

/**
 * Rutas autenticadas de la API. Express 5 envía al manejador de errores
 * cualquier excepción de un handler async (incluidos los ErrorApi).
 * Cada ruta exige un permiso del rol del usuario (servicios/usuarios.PERMISOS).
 * @param bot     { estado(): string, notificar(telefono, texto): Promise<boolean> }
 * @param ia      cadena de proveedores de IA (servicios/ia); por defecto la del .env
 * @param secreto TOKEN_SECRET (para emitir un token nuevo al cambiar la contraseña propia)
 */
function crearRutas({ db, bot, ia = cadenaDesdeEntorno(), secreto }) {
    const r = express.Router();
    const registrar = (req, idPedido, accion) => usuarios.registrarAccion(db, req.usuario.id_usuario, idPedido, accion);

    // --- Sesión: quién soy y mi contraseña ---
    r.get('/yo', (req, res) => {
        const { version_sesion: _v, ...usuario } = req.usuario;
        res.json(usuario);
    });

    // { actual, nueva }: cierra las otras sesiones de este usuario y devuelve un token nuevo para este teléfono
    r.put('/yo/password', async (req, res) => {
        const u = await usuarios.cambiarPasswordPropia(db, req.usuario.id_usuario, req.body?.actual, req.body?.nueva);
        res.json({ token: crearToken(secreto, { idUsuario: u.id_usuario, version: u.version_sesion }) });
    });

    // --- Usuarios (solo el dueño) ---
    r.get('/usuarios', puede('usuarios'), async (req, res) => {
        res.json({ usuarios: await usuarios.listar(db), roles: usuarios.PERMISOS });
    });
    r.post('/usuarios', puede('usuarios'), async (req, res) => {
        res.status(201).json(await usuarios.crear(db, req.body || {}));
    });
    r.put('/usuarios/:id', puede('usuarios'), async (req, res) => {
        res.json(await usuarios.actualizar(db, idValido(req.params.id, 'ID de usuario'), req.body || {}, req.usuario.id_usuario));
    });

    // --- Pedidos ---
    r.get('/pedidos', puede('ver_pedidos'), async (req, res) => {
        if (req.query.cancelacion === 'solicitada') return res.json(await pedidos.listarCancelacionesSolicitadas(db));
        res.json(await pedidos.listarPorEstado(db, req.query.estado));
    });

    // Con su historial: quién lo aprobó, rechazó, entregó o canceló
    r.get('/pedidos/:id', puede('ver_pedidos'), async (req, res) => {
        const id = idValido(req.params.id, 'ID de pedido');
        res.json({ ...(await pedidos.obtener(db, id)), acciones: await usuarios.accionesDePedido(db, id) });
    });

    r.put('/pedidos/:id/aprobar', puede('decidir_pagos'), async (req, res) => {
        const pedido = await pedidos.aprobar(db, idValido(req.params.id, 'ID de pedido'));
        await registrar(req, pedido.id_pedido, 'aprobado');
        const notificado = await bot.notificar(pedido.telefono, mensajes.pagoAprobado(pedido));
        res.json({ ...pedido, notificado });
    });

    r.put('/pedidos/:id/rechazar', puede('decidir_pagos'), async (req, res) => {
        const pedido = await pedidos.rechazar(db, idValido(req.params.id, 'ID de pedido'), req.body?.motivo);
        await registrar(req, pedido.id_pedido, 'rechazado');
        const notificado = await bot.notificar(pedido.telefono, mensajes.pagoRechazado(pedido));
        res.json({ ...pedido, notificado });
    });

    // Vuelve a analizar el comprobante con IA (espera el resultado)
    r.post('/pedidos/:id/analizar', puede('decidir_pagos'), async (req, res) => {
        const id = idValido(req.params.id, 'ID de pedido');
        await analisis.analizarPedido(db, id, { cadena: ia });
        res.json(await pedidos.obtener(db, id));
    });

    // Cancelar (el dueño): si el cliente ya había pagado, la devolución se coordina por fuera
    r.put('/pedidos/:id/cancelar', puede('decidir_pagos'), async (req, res) => {
        const pedido = await pedidos.cancelarPorDueno(db, idValido(req.params.id, 'ID de pedido'));
        await registrar(req, pedido.id_pedido, 'cancelado');
        const notificado = await bot.notificar(pedido.telefono, mensajes.pedidoCanceladoPorDueno(pedido));
        res.json({ ...pedido, notificado });
    });

    // Seguir con un pedido que el cliente pidió cancelar
    r.put('/pedidos/:id/mantener', puede('decidir_pagos'), async (req, res) => {
        const pedido = await pedidos.mantenerPedido(db, idValido(req.params.id, 'ID de pedido'));
        await registrar(req, pedido.id_pedido, 'mantenido');
        const notificado = await bot.notificar(pedido.telefono, mensajes.cancelacionNoAceptada(pedido));
        res.json({ ...pedido, notificado });
    });

    r.put('/pedidos/:id/entregar', puede('entregar'), async (req, res) => {
        const pedido = await pedidos.entregar(db, idValido(req.params.id, 'ID de pedido'));
        await registrar(req, pedido.id_pedido, 'entregado');
        res.json(pedido);
    });

    // --- Productos ---
    r.get('/productos', puede('ver_productos'), async (req, res) => {
        res.json(await productos.listar(db));
    });

    r.post('/productos', puede('editar_productos'), async (req, res) => {
        res.status(201).json(await productos.crear(db, req.body || {}));
    });

    // Foto del producto: { imagen: base64 } (la app la manda recortada y achicada)
    // El permiso se revisa ANTES de leer el cuerpo grande
    r.put('/productos/:id/foto', puede('editar_productos'), express.json({ limit: '8mb' }), async (req, res) => {
        res.json(await productos.guardarFoto(db, idValido(req.params.id, 'ID de producto'), req.body?.imagen));
    });
    r.delete('/productos/:id/foto', puede('editar_productos'), async (req, res) => {
        res.json(await productos.quitarFoto(db, idValido(req.params.id, 'ID de producto')));
    });

    r.put('/productos/:id', puede('editar_productos'), async (req, res) => {
        res.json(await productos.actualizar(db, idValido(req.params.id, 'ID de producto'), req.body || {}));
    });

    // --- Clientes (calificación, notas y posibles compradores) ---
    r.get('/clientes', puede('ver_clientes'), async (req, res) => {
        res.json(await clientes.listar(db));
    });

    r.get('/clientes/posibles', puede('ver_clientes'), async (req, res) => {
        res.json(await clientes.posiblesCompradores(db));
    });

    r.get('/clientes/:id', puede('ver_clientes'), async (req, res) => {
        res.json(await clientes.obtener(db, idValido(req.params.id, 'ID de cliente')));
    });

    r.put('/clientes/:id', puede('editar_clientes'), async (req, res) => {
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
    r.post('/whatsapp/conectar', puede('ajustes'), conBot(() => bot.conectar()));
    r.post('/whatsapp/codigo', puede('ajustes'), conBot((req) => bot.pedirCodigo(req.body?.telefono)));
    r.post('/whatsapp/desvincular', puede('ajustes'), conBot(() => bot.desvincular()));

    // --- Configuración del negocio ---
    r.get('/configuracion', async (req, res) => {
        res.json({ ...(await configuracion.obtener(db)), colores_disponibles: configuracion.COLORES_MARCA });
    });

    r.put('/configuracion', puede('ajustes'), async (req, res) => {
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
