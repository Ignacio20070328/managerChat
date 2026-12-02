// Rutas /api/whatsapp con un bot falso (sin navegador ni base de datos).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ErrorWhatsApp } = require('../bot/whatsapp');
const { conApp } = require('./ayuda-app');

/** Pide como dueño (o sin sesión), con la forma que usaban estas pruebas. */
async function conServidor(bot, fn) {
    await conApp({ bot }, ({ pedir }) => fn((ruta, metodo = 'GET', cuerpo, { sinToken = false } = {}) =>
        pedir(`/api${ruta}`, { rol: sinToken ? undefined : 'dueno', metodo, cuerpo })));
}

const botFalso = (extra = {}) => ({
    estado: () => 'esperando_qr',
    vinculacion: () => ({ estado: 'esperando_qr', qr: 'TEXTO-QR', codigo: null, vence: null, numero: null }),
    notificar: async () => false,
    conectar: async () => {},
    pedirCodigo: async () => 'ABCD1234',
    desvincular: async () => {},
    ...extra,
});

test('GET /whatsapp entrega el QR como imagen PNG, nunca el texto del QR', async () => {
    await conServidor(botFalso(), async (pedir) => {
        const r = await pedir('/whatsapp');
        assert.equal(r.status, 200);
        const datos = await r.json();
        assert.match(datos.qr, /^data:image\/png;base64,/);
        assert.ok(!JSON.stringify(datos).includes('TEXTO-QR'));
    });
});

test('las acciones exigen sesión y convierten los errores del bot en 409 con su mensaje', async () => {
    const bot = botFalso({ pedirCodigo: async () => { throw new ErrorWhatsApp('Espera unos segundos antes de pedir otro código'); } });
    await conServidor(bot, async (pedir) => {
        const sinSesion = await pedir('/whatsapp/conectar', 'POST', undefined, { sinToken: true });
        assert.equal(sinSesion.status, 401);
        const r = await pedir('/whatsapp/codigo', 'POST', { telefono: '56912345678' });
        assert.equal(r.status, 409);
        assert.equal((await r.json()).error, 'Espera unos segundos antes de pedir otro código');
    });
});

test('con BOT_DESACTIVADO las acciones responden 409 explicando cómo activarlo', async () => {
    const bot = botFalso({ estado: () => 'desactivado' });
    await conServidor(bot, async (pedir) => {
        const r = await pedir('/whatsapp/conectar', 'POST');
        assert.equal(r.status, 409);
        assert.match((await r.json()).error, /BOT_DESACTIVADO/);
    });
});
