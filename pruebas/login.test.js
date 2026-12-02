const { test } = require('node:test');
const assert = require('node:assert');
const { MAX_INTENTOS } = require('../lib/auth');
const { PASSWORD, conApp } = require('./ayuda-app');

const login = (pedir, cuerpo, ipCliente) => pedir('/api/login', {
    metodo: 'POST', cuerpo, cabeceras: ipCliente ? { 'X-Forwarded-For': ipCliente } : {},
});

test('login detrás de un proxy local: los fallos de un cliente no bloquean a los demás', async () => {
    await conApp({}, async ({ pedir }) => {
        for (let i = 0; i < MAX_INTENTOS; i++) {
            assert.equal((await login(pedir, { usuario: 'dueno', password: 'mala' }, '203.0.113.7')).status, 401);
        }
        assert.equal((await login(pedir, { usuario: 'dueno', password: 'mala' }, '203.0.113.7')).status, 429, 'el que falló queda bloqueado');
        assert.equal((await login(pedir, { usuario: 'dueno', password: PASSWORD }, '198.51.100.2')).status, 200, 'otro cliente puede entrar');
    });
});

test('login con usuario: devuelve el token y el usuario con sus permisos, sin datos internos', async () => {
    await conApp({}, async ({ pedir }) => {
        const r = await login(pedir, { usuario: 'ayudante', password: PASSWORD });
        assert.equal(r.status, 200);
        const { token, usuario } = await r.json();
        assert.ok(token);
        assert.equal(usuario.rol, 'ayudante');
        assert.ok(usuario.permisos.includes('entregar') && !usuario.permisos.includes('decidir_pagos'));
        assert.equal(usuario.version_sesion, undefined);
        assert.equal(usuario.password_hash, undefined);
    });
});

test('login sin usuario entra como «dueno» (la APK anterior solo enviaba la contraseña)', async () => {
    await conApp({}, async ({ pedir }) => {
        const r = await login(pedir, { password: PASSWORD });
        assert.equal(r.status, 200);
        assert.equal((await r.json()).usuario.rol, 'dueno');
        assert.equal((await login(pedir, { usuario: 'otro', password: PASSWORD })).status, 401);
    });
});
