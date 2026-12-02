// Pruebas del bot de WhatsApp con mensajes simulados (no se conecta a WhatsApp ni a la base).
// Ejecutar: npm test
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const asistente = require('../servicios/asistente');
const { crearBot } = require('../bot/whatsapp');

const bot = crearBot(null); // sin iniciar(): no abre WhatsApp
const alCrearMensaje = bot.client.listeners('message_create')[0];
const TEL = '56900000077';
const CHAT = `${TEL}@c.us`;

const propio = (body, to = CHAT) => ({ fromMe: true, to, body });
const silenciar = () => { const l = console.log; console.log = () => {}; return () => { console.log = l; }; };

beforeEach(() => asistente.reiniciarEstado());

test('si el dueño escribe a mano en un chat, el asistente se pausa en ese chat', async () => {
    const r = silenciar();
    try { await alCrearMensaje(propio('Hola, te respondo yo')); } finally { r(); }
    assert.equal(asistente.estaPausado(TEL), true);
    assert.equal(asistente.estaPausado('56900000078'), false);
});

test('los mensajes que envía el propio bot NO pausan el asistente', async () => {
    // Simula que el bot respondió: notificar() registra el envío antes de mandarlo
    bot.client.sendMessage = async () => {};
    bot.client.emit('ready');
    const r = silenciar();
    try {
        assert.equal(await bot.notificar(TEL, '🎉 Tu pago fue aprobado'), true);
        await alCrearMensaje(propio('🎉 Tu pago fue aprobado'));
    } finally { r(); }
    assert.equal(asistente.estaPausado(TEL), false);
    // …pero si después el dueño escribe el mismo texto a mano, sí cuenta como del dueño
    const r2 = silenciar();
    try { await alCrearMensaje(propio('🎉 Tu pago fue aprobado')); } finally { r2(); }
    assert.equal(asistente.estaPausado(TEL), true);
});

test('mensajes de grupos, estados o recibidos no pausan nada', async () => {
    await alCrearMensaje(propio('hola grupo', '120363000@g.us'));
    await alCrearMensaje(propio('mi estado', 'status@broadcast'));
    await alCrearMensaje({ fromMe: false, to: CHAT, from: CHAT, body: 'hola' });
    assert.equal(asistente.estaPausado(TEL), false);
});

// --- Vincular WhatsApp desde la app (sin abrir el navegador: se simulan los eventos del cliente) ---
const { ErrorWhatsApp } = require('../bot/whatsapp');

function botDePrueba(opciones) {
    const b = crearBot(null, opciones);
    b.client.destroy = async () => {};
    return b;
}

test('vincular: el QR y el plazo existen solo mientras se espera; al conectar desaparecen', () => {
    const b = botDePrueba();
    assert.equal(b.estado(), 'sin_vincular');
    b.client.emit('qr', 'TEXTO-QR');
    const v = b.vinculacion();
    assert.equal(v.estado, 'esperando_qr');
    assert.equal(v.qr, 'TEXTO-QR');
    assert.ok(v.vence > new Date());
    b.client.info = { wid: { user: '56912345678' } };
    const r = silenciar();
    try { b.client.emit('ready'); } finally { r(); }
    assert.deepEqual(b.vinculacion(), { estado: 'conectado', qr: null, codigo: null, vence: null, numero: '56912345678' });
});

test('vincular: si nadie escanea a tiempo, se cierra el navegador y queda «sin vincular»', async () => {
    const b = botDePrueba({ minutosParaVincular: 0.001 }); // 60 ms
    let cerrado = false;
    b.client.destroy = async () => { cerrado = true; };
    b.client.emit('qr', 'TEXTO-QR');
    const r = silenciar();
    try { await new Promise((listo) => setTimeout(listo, 150)); } finally { r(); }
    assert.equal(b.estado(), 'sin_vincular');
    assert.equal(b.vinculacion().qr, null);
    assert.ok(cerrado);
});

test('código de vinculación: valida el número, exige estar esperando y limita la frecuencia', async () => {
    const b = botDePrueba();
    await assert.rejects(b.pedirCodigo('56912345678'), (e) => e instanceof ErrorWhatsApp && /Vincular WhatsApp/.test(e.message));
    b.client.emit('qr', 'TEXTO-QR');
    await assert.rejects(b.pedirCodigo('123'), /código de país/);
    await assert.rejects(b.pedirCodigo('12345678'), /código de país/);
    const pedidos = [];
    b.client.requestPairingCode = async (numero) => { pedidos.push(numero); return 'ABCD1234'; };
    assert.equal(await b.pedirCodigo('+56 9 1234 5678'), 'ABCD1234');
    assert.deepEqual(pedidos, ['56912345678']);
    assert.equal(b.vinculacion().codigo, 'ABCD1234');
    await assert.rejects(b.pedirCodigo('56912345678'), /Espera unos segundos/);
});

test('número para vincular: un celular chileno sin el 56 se completa; los demás quedan como vienen', () => {
    const { numeroParaVincular } = require('../bot/whatsapp');
    assert.equal(numeroParaVincular('912345678'), '56912345678');
    assert.equal(numeroParaVincular('9 1234 5678'), '56912345678');
    assert.equal(numeroParaVincular('+56 9 1234 5678'), '56912345678');
    assert.equal(numeroParaVincular('0056912345678'), '56912345678');
    assert.equal(numeroParaVincular('5491123456789'), '5491123456789'); // Argentina, ya con código de país
    assert.equal(numeroParaVincular('812345678'), '812345678');         // no es celular chileno: no se adivina
});

test('desvincular: solo con WhatsApp conectado; después queda «sin vincular» con un cliente nuevo', async () => {
    const b = botDePrueba();
    await assert.rejects(b.desvincular(), /no está conectado/);
    const r = silenciar();
    try {
        b.client.emit('ready');
        const anterior = b.client;
        let cerroSesion = false;
        anterior.logout = async () => { cerroSesion = true; };
        await b.desvincular();
        assert.ok(cerroSesion);
        assert.notEqual(b.client, anterior);
    } finally { r(); }
    assert.equal(b.estado(), 'sin_vincular');
    assert.equal(await b.notificar(TEL, 'hola'), false);
});

test('al desconectarse por LOGOUT queda «sin vincular»; por otra causa, «desconectado»', () => {
    const r = silenciar();
    try {
        const a = botDePrueba();
        a.client.emit('ready');
        a.client.emit('disconnected', 'LOGOUT');
        assert.equal(a.estado(), 'sin_vincular');
        const b = botDePrueba();
        b.client.emit('ready');
        b.client.emit('disconnected', 'NAVIGATION');
        assert.equal(b.estado(), 'desconectado');
    } finally {
        r();
    }
});
