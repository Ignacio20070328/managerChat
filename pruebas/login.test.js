const { test } = require('node:test');
const assert = require('node:assert');
const { crearApp } = require('../app');
const { hashearPassword, MAX_INTENTOS } = require('../lib/auth');

// La app sin base de datos ni bot: el login no los usa
async function conServidor(fn) {
    const app = crearApp({
        db: null,
        auth: { secreto: 'secreto-de-prueba-'.repeat(3), passwordHash: hashearPassword('correcta-123') },
        bot: { estado: () => 'desactivado', notificar: async () => false },
    });
    const servidor = app.listen(0, '127.0.0.1');
    await new Promise((r) => servidor.once('listening', r));
    try {
        await fn(`http://127.0.0.1:${servidor.address().port}`);
    } finally {
        servidor.close();
    }
}

const login = (base, password, ipCliente) => fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(ipCliente && { 'X-Forwarded-For': ipCliente }) },
    body: JSON.stringify({ password }),
});

test('login detrás de un proxy local: los fallos de un cliente no bloquean a los demás', async () => {
    await conServidor(async (base) => {
        for (let i = 0; i < MAX_INTENTOS; i++) {
            assert.equal((await login(base, 'mala', '203.0.113.7')).status, 401);
        }
        assert.equal((await login(base, 'mala', '203.0.113.7')).status, 429, 'el que falló queda bloqueado');
        assert.equal((await login(base, 'correcta-123', '198.51.100.2')).status, 200, 'otro cliente puede entrar');
    });
});
