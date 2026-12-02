const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const { ComprobanteInvalidoError, registrarComprobante } = require('./comprobantes');
const { procesarTexto, respuestaComprobanteSinPedido } = require('./conversacion');
const { SinPedidoError } = require('../servicios/pedidos');
const mensajes = require('./mensajes');
const { analizarEnSegundoPlano } = require('../servicios/analisis');
const asistente = require('../servicios/asistente');
const clientes = require('../servicios/clientes');

const SEGUNDOS_RECONOCER_ENVIO = 60; // ventana para reconocer un mensaje propio como enviado por el bot
// Sin vincular, el navegador queda abierto mostrando el QR solo este tiempo (luego se cierra: la app lo vuelve a pedir)
const MINUTOS_PARA_VINCULAR = 5;
const SEGUNDOS_ENTRE_CODIGOS = 30;

/**
 * Número para "Vincular con número de teléfono": solo dígitos y con código de país. Un celular chileno escrito
 * sin el 56 (9 dígitos que empiezan con 9) se completa; sin el código de país WhatsApp rechaza el código.
 */
function numeroParaVincular(texto) {
    const digitos = String(texto ?? '').replace(/\D/g, '').replace(/^00/, '');
    return /^9\d{8}$/.test(digitos) ? `56${digitos}` : digitos;
}

/** Error que la API muestra tal cual (ver rutas: /whatsapp). */
class ErrorWhatsApp extends Error {}

/**
 * Crea el bot de WhatsApp. No se conecta hasta llamar a iniciar().
 * Estados: iniciando → esperando_qr → conectado; sin_vincular (nunca se vinculó, se desvinculó o venció el QR),
 * desconectado, error_autenticacion.
 * @returns {{ iniciar, conectar, pedirCodigo, desvincular, vinculacion, estado, notificar, client }}
 */
function crearBot(db, { minutosParaVincular = MINUTOS_PARA_VINCULAR } = {}) {
    let client = null;
    let estado = 'sin_vincular';
    let qr = null;              // texto del QR vigente (solo en esperando_qr)
    let codigo = null;          // código para "Vincular con número de teléfono"
    let venceVinculacion = null;
    let temporizador = null;
    let ultimoCodigo = 0;

    // Textos que el bot está por enviar, por chat. Sirve para distinguir, entre los mensajes
    // propios, los que mandó el bot de los que el dueño escribió a mano.
    const enviosDelBot = new Map(); // chatId → [{ texto, hasta }]

    function registrarEnvio(chatId, texto) {
        const ahora = Date.now();
        const vigentes = (enviosDelBot.get(chatId) ?? []).filter((e) => e.hasta > ahora);
        vigentes.push({ texto, hasta: ahora + SEGUNDOS_RECONOCER_ENVIO * 1000 });
        enviosDelBot.set(chatId, vigentes);
    }

    /** ¿Este mensaje propio lo envió el bot? (lo consume para no confundirlo con uno igual del dueño) */
    function fueEnviadoPorElBot(chatId, texto) {
        const ahora = Date.now();
        const vigentes = (enviosDelBot.get(chatId) ?? []).filter((e) => e.hasta > ahora);
        const i = vigentes.findIndex((e) => e.texto === texto);
        if (i >= 0) vigentes.splice(i, 1);
        if (vigentes.length) enviosDelBot.set(chatId, vigentes); else enviosDelBot.delete(chatId);
        return i >= 0;
    }

    /** Responde al mensaje dejando registro de que lo envió el bot. */
    function responder(msg, texto) {
        registrarEnvio(msg.from, texto);
        return msg.reply(texto);
    }

    /** Solo chats individuales: se ignoran grupos, estados, canales y mensajes propios. */
    function esChatIndividual(msg) {
        if (msg.fromMe) return false;
        return msg.from.endsWith('@c.us') || msg.from.endsWith('@lid');
    }

    /**
     * Número de teléfono real (solo dígitos, con código de país). WhatsApp puede
     * identificar al remitente con un "LID" interno; en ese caso se pide el número.
     */
    async function telefonoDeChat(chatId) {
        if (chatId.endsWith('@c.us')) {
            return chatId.split('@')[0];
        }
        try {
            const [resultado] = await client.getContactLidAndPhone([chatId]);
            if (resultado?.pn) {
                return resultado.pn.split('@')[0];
            }
        } catch (error) {
            console.warn('No se pudo convertir el LID a teléfono:', error.message);
        }
        // Último recurso: el identificador interno, con prefijo para distinguirlo
        return `lid:${chatId.split('@')[0]}`;
    }

    const obtenerTelefono = (msg) => telefonoDeChat(msg.from);

    /**
     * Registra que el cliente interactuó con el bot (para "Clientes" y "Posibles compradores"), con su
     * nombre de perfil de WhatsApp. Solo se llama si el bot atendió el mensaje. Nunca interrumpe la respuesta.
     */
    function registrarContacto(msg, telefono) {
        clientes.registrarContacto(db, telefono, msg._data?.notifyName)
            .catch((error) => console.warn('No se pudo registrar el contacto:', error.message));
    }

    async function manejarComprobante(msg) {
        if (!(msg.body || '').toLowerCase().includes('comprobante')) {
            await responder(msg, mensajes.pedirPalabraComprobante).catch(() => {});
            return;
        }
        try {
            const media = await msg.downloadMedia();
            const telefono = await obtenerTelefono(msg);
            const { idPedido, total, reenvio } = await registrarComprobante(db, telefono, media);

            console.log(`Comprobante registrado: pedido #${idPedido} del cliente ${telefono}${reenvio ? ' (reenvío tras rechazo)' : ''}`);
            await responder(msg, mensajes.comprobanteRecibido(idPedido, total, reenvio));
            registrarContacto(msg, telefono);
            // Revisión previa con IA (si está configurada); no demora la respuesta al cliente
            analizarEnSegundoPlano(db, idPedido);
        } catch (error) {
            if (error instanceof SinPedidoError) {
                await responder(msg, await respuestaComprobanteSinPedido(db)).catch(() => {});
                registrarContacto(msg, await obtenerTelefono(msg));
            } else if (error instanceof ComprobanteInvalidoError) {
                console.warn('Comprobante rechazado:', error.message);
                await responder(msg, mensajes.formatoInvalido).catch(() => {});
            } else {
                console.error('Error al registrar el comprobante:', error);
                await responder(msg, mensajes.errorInterno).catch(() => {});
            }
        }
    }

    /** Envía en orden las partes de una respuesta (el menú con fotos). Si una foto falla, va su texto solo. */
    async function enviarPartes(msg, partes) {
        for (const [i, parte] of partes.entries()) {
            if (parte.foto) {
                try {
                    const media = MessageMedia.fromFilePath(parte.foto);
                    registrarEnvio(msg.from, parte.texto); // la leyenda llega como cuerpo del mensaje propio
                    await client.sendMessage(msg.from, media, { caption: parte.texto });
                    continue;
                } catch (error) {
                    console.warn('No se pudo enviar la foto de un producto:', error.message);
                }
            }
            if (i === 0) {
                await responder(msg, parte.texto);
            } else {
                registrarEnvio(msg.from, parte.texto);
                await client.sendMessage(msg.from, parte.texto);
            }
        }
    }

    async function manejarTexto(msg) {
        try {
            const telefono = await obtenerTelefono(msg);
            const respuesta = await procesarTexto(db, telefono, msg.body);
            if (respuesta) {
                if (respuesta.partes) await enviarPartes(msg, respuesta.partes);
                else await responder(msg, respuesta);
                registrarContacto(msg, telefono);
            }
        } catch (error) {
            console.error('Error al responder un mensaje:', error);
            await responder(msg, mensajes.errorInterno).catch(() => {});
        }
    }

    // Mensajes propios: si el dueño escribió a mano en un chat, el asistente de IA se calla ahí un rato
    async function alCrearMensaje(msg) {
        if (!msg.fromMe) return;
        const chatId = msg.to;
        if (!chatId || !(chatId.endsWith('@c.us') || chatId.endsWith('@lid'))) return;
        if (fueEnviadoPorElBot(chatId, msg.body)) return;
        try {
            const telefono = await telefonoDeChat(chatId);
            asistente.pausarPorDueno(telefono);
            console.log(`Asistente en pausa ${asistente.MINUTOS_PAUSA_POR_DUENO} min en el chat de ${telefono}: el dueño está respondiendo`);
        } catch (error) {
            console.warn('No se pudo pausar el asistente:', error.message);
        }
    }

    async function alRecibirMensaje(msg) {
        if (!esChatIndividual(msg)) return;
        // Sin el contenido: solo de quién y de qué tipo (para diagnosticar sin guardar conversaciones)
        console.log(`Mensaje recibido (${msg.type}) de ${msg.from.replace(/^(\d{4})\d+(\d{2})@/, '$1…$2@')}`);
        if (msg.hasMedia && msg.type === 'image') return manejarComprobante(msg);
        if (msg.type === 'chat') return manejarTexto(msg);
    }

    function limpiarVinculacion() {
        qr = null;
        codigo = null;
        venceVinculacion = null;
        clearTimeout(temporizador);
        temporizador = null;
    }

    /** Cierra el navegador de WhatsApp (sin borrar la sesión guardada). */
    async function cerrarCliente() {
        limpiarVinculacion();
        const anterior = client;
        if (!anterior) return;
        anterior.removeAllListeners();
        await anterior.destroy().catch(() => {});
    }

    /** Da MINUTOS_PARA_VINCULAR desde ahora para escanear el QR o escribir el código; si no, cierra el navegador. */
    function plazoParaVincular() {
        clearTimeout(temporizador);
        venceVinculacion = new Date(Date.now() + minutosParaVincular * 60_000);
        temporizador = setTimeout(async () => {
            if (estado !== 'esperando_qr') return;
            console.log('WhatsApp: venció el tiempo para vincular. Se puede volver a pedir desde Ajustes en la app.');
            await cerrarCliente();
            estado = 'sin_vincular';
        }, minutosParaVincular * 60_000);
        temporizador.unref?.();
    }

    function crearCliente() {
        const nuevo = new Client({ authStrategy: new LocalAuth(), deviceName: 'Gestor de pedidos' });

        nuevo.on('qr', (texto) => {
            if (estado !== 'esperando_qr') plazoParaVincular();
            estado = 'esperando_qr';
            qr = texto;
            if (process.stdout.isTTY) {
                qrcode.generate(texto, { small: true });
                console.log('Escanea este QR en "Dispositivos vinculados", o vincula desde Ajustes en la app');
            }
        });

        nuevo.on('code', (texto) => { codigo = texto; });

        nuevo.on('ready', () => {
            limpiarVinculacion();
            estado = 'conectado';
            console.log('¡Bot de WhatsApp conectado y listo para recibir comprobantes!');
        });

        nuevo.on('auth_failure', (mensaje) => {
            estado = 'error_autenticacion';
            console.error('Falló la autenticación de WhatsApp. Vuelve a vincular desde Ajustes en la app.', mensaje);
        });

        nuevo.on('disconnected', (motivo) => {
            limpiarVinculacion();
            // LOGOUT: se desvinculó desde el teléfono (la sesión ya no sirve)
            estado = motivo === 'LOGOUT' ? 'sin_vincular' : 'desconectado';
            console.error(`El bot de WhatsApp se desconectó (${motivo}). Se puede reconectar desde Ajustes en la app.`);
            cerrarCliente();
        });

        nuevo.on('message_create', alCrearMensaje);
        nuevo.on('message', alRecibirMensaje);
        return nuevo;
    }

    client = crearCliente();

    /** Abre WhatsApp: con sesión guardada se conecta solo; si no, queda esperando el QR o el código. */
    async function conectar() {
        if (['conectado', 'iniciando', 'esperando_qr'].includes(estado)) return;
        await cerrarCliente();
        client = crearCliente();
        estado = 'iniciando';
        client.initialize().catch((error) => {
            console.error('No se pudo iniciar el bot de WhatsApp:', error);
            if (estado === 'iniciando' || estado === 'esperando_qr') estado = 'desconectado';
        });
    }

    return {
        get client() { return client; },
        estado: () => estado,

        iniciar: conectar,
        conectar,

        /** Datos para vincular desde la app: QR vigente, código pedido y hasta cuándo valen. */
        vinculacion() {
            return {
                estado,
                qr: estado === 'esperando_qr' ? qr : null,
                codigo: estado === 'esperando_qr' ? codigo : null,
                vence: estado === 'esperando_qr' ? venceVinculacion : null,
                numero: estado === 'conectado' ? client?.info?.wid?.user ?? null : null,
            };
        },

        /**
         * Pide a WhatsApp un código de 8 caracteres para "Vincular con número de teléfono"
         * (sirve en el mismo teléfono que muestra la app, donde no se puede escanear el QR).
         */
        async pedirCodigo(telefono) {
            const numero = numeroParaVincular(telefono);
            if (!/^\d{10,15}$/.test(numero)) throw new ErrorWhatsApp('Escribe el número del WhatsApp del negocio con código de país, por ejemplo 56912345678');
            if (estado !== 'esperando_qr') throw new ErrorWhatsApp('Primero toca «Vincular WhatsApp» y espera a que aparezca el QR');
            if (Date.now() - ultimoCodigo < SEGUNDOS_ENTRE_CODIGOS * 1000) throw new ErrorWhatsApp('Espera unos segundos antes de pedir otro código');
            ultimoCodigo = Date.now();
            codigo = await client.requestPairingCode(numero);
            plazoParaVincular(); // el código vale unos minutos: se da el plazo completo desde ahora
            return codigo;
        },

        /** Cierra la sesión del número en este servidor (deja de recibir mensajes hasta vincular otra vez). */
        async desvincular() {
            if (estado !== 'conectado') throw new ErrorWhatsApp('WhatsApp no está conectado');
            const actual = client;
            actual.removeAllListeners();
            estado = 'sin_vincular';
            client = crearCliente();
            await actual.logout().catch((error) => console.warn('WhatsApp: error al desvincular:', error.message));
            console.log('WhatsApp desvinculado desde la app');
        },

        /** Envía un aviso al cliente. Devuelve false (sin lanzar) si no se pudo. */
        async notificar(telefono, texto) {
            if (estado !== 'conectado' || !telefono) return false;
            const chatId = telefono.startsWith('lid:') ? `${telefono.slice(4)}@lid` : `${telefono}@c.us`;
            try {
                registrarEnvio(chatId, texto);
                await client.sendMessage(chatId, texto);
                return true;
            } catch (error) {
                console.error(`No se pudo notificar a ${telefono}:`, error.message);
                return false;
            }
        }
    };
}

module.exports = { ErrorWhatsApp, MINUTOS_PARA_VINCULAR, crearBot, numeroParaVincular };
