const { test } = require('node:test');
const assert = require('node:assert');
const clientes = require('../servicios/clientes');

const AHORA = new Date('2026-11-29T15:00:00Z');
const haceDias = (dias) => new Date(AHORA.getTime() - dias * 86_400_000);

test('calificar: sin historial es «nuevo», sin estrellas', () => {
    const c = clientes.calificar({});
    assert.equal(c.nivel, 'nuevo');
    assert.equal(c.estrellas, null);
    assert.deepEqual(c.motivos, []);
});

test('calificar: los pagos suben y los problemas bajan, sin que un solo pedido defina al cliente', () => {
    assert.equal(clientes.calificar({ pagados: 1 }).estrellas, 3.5);
    assert.equal(clientes.calificar({ pagados: 1 }).nivel, 'bueno');
    assert.equal(clientes.calificar({ pagados: 8 }).nivel, 'excelente');
    assert.equal(clientes.calificar({ rechazados: 1 }).nivel, 'regular');
    assert.equal(clientes.calificar({ rechazados: 2, abandonados: 1 }).nivel, 'riesgoso');
    // Muchos pagos pesan más que un problema aislado
    assert.ok(clientes.calificar({ pagados: 6, cancelados: 1 }).estrellas >= 4);
    for (const historial of [{ pagados: 50 }, { rechazados: 50 }, { pagados: 3, rechazados: 3 }]) {
        const { estrellas } = clientes.calificar(historial);
        assert.ok(estrellas >= 1 && estrellas <= 5 && estrellas * 2 === Math.round(estrellas * 2));
    }
});

test('calificar: explica los motivos en palabras', () => {
    const { motivos } = clientes.calificar({ pagados: 2, rechazados: 1, abandonados: 1 });
    assert.deepEqual(motivos.map((m) => m.texto), [
        '2 pedidos pagados', '1 pago rechazado', `1 pedido sin pagar hace más de ${clientes.DIAS_SIN_PAGAR} días`,
    ]);
    assert.deepEqual(motivos.map((m) => m.positivo), [true, false, false]);
});

const cliente = (datos) => ({
    pedidos: 0, pagados: 0, total_por_pagar: null, ultimo_estado: null, ultimo_cancelado_por: null,
    ultimo_pedido: null, ultima_compra: null, fecha_ultimo_mensaje: null, ...datos,
});

test('posibles compradores: cada cliente en un solo grupo', () => {
    const lista = [
        cliente({ id_cliente: 1, pedidos: 1, total_por_pagar: 5000, ultimo_estado: 'PorPagar', ultimo_pedido: haceDias(1) }),
        cliente({ id_cliente: 2, pedidos: 1, ultimo_estado: 'Cancelado', ultimo_cancelado_por: 'cliente', ultimo_pedido: haceDias(5) }),
        cliente({ id_cliente: 3, fecha_ultimo_mensaje: haceDias(2) }),
        cliente({ id_cliente: 4, pedidos: 2, pagados: 2, ultimo_estado: 'Entregado', ultimo_pedido: haceDias(45), ultima_compra: haceDias(45) }),
        // No son posibles compradores:
        cliente({ id_cliente: 5, pedidos: 1, pagados: 1, ultimo_estado: 'Entregado', ultimo_pedido: haceDias(3) }), // compra reciente
        cliente({ id_cliente: 6, fecha_ultimo_mensaje: haceDias(60) }),                                            // escribió hace mucho
        cliente({ id_cliente: 7, pedidos: 1, ultimo_estado: 'Cancelado', ultimo_cancelado_por: 'dueno', ultimo_pedido: haceDias(2) }),
        cliente({ id_cliente: 8, pedidos: 1, ultimo_estado: 'Cancelado', ultimo_cancelado_por: 'cliente', ultimo_pedido: haceDias(40) }),
        // Compró hace tiempo pero tiene un pedido por pagar: va a "sin pagar", no a "inactivos"
        cliente({ id_cliente: 9, pedidos: 3, pagados: 2, total_por_pagar: 3000, ultimo_pedido: haceDias(40) }),
    ];
    const g = clientes.clasificarPosibles(lista, AHORA);
    const ids = (grupo) => grupo.map((c) => c.id_cliente).sort();
    assert.deepEqual(ids(g.sinPagar), [1, 2, 9]);
    assert.deepEqual(ids(g.sinPedido), [3]);
    assert.deepEqual(ids(g.inactivos), [4]);
});

test('nombre de WhatsApp: sin saltos ni caracteres de control, con largo máximo', () => {
    assert.equal(clientes.limpiarNombre('  Ana\n\tPérez‎ '), 'Ana Pérez');
    assert.equal(clientes.limpiarNombre('x'.repeat(300)).length, 120);
    assert.equal(clientes.limpiarNombre('   '), null);
    assert.equal(clientes.limpiarNombre(undefined), null);
});

// Conexión falsa: registra las consultas
function dbFalsa(respuestas = []) {
    const consultas = [];
    return {
        consultas,
        async query(sql, valores) {
            consultas.push({ sql, valores });
            return respuestas.shift() ?? [{ affectedRows: 1 }];
        },
    };
}

test('actualizar: valida nombre y nota antes de tocar la base', async () => {
    const db = dbFalsa();
    await assert.rejects(clientes.actualizar(db, 1, {}), /nada que cambiar/);
    await assert.rejects(clientes.actualizar(db, 1, { nombre: '   ' }), /Escribe un nombre/);
    await assert.rejects(clientes.actualizar(db, 1, { nota: 'x'.repeat(501) }), /hasta 500/);
    await assert.rejects(clientes.actualizar(db, 1, { nota: 5 }), /Nota inválida/);
    assert.equal(db.consultas.length, 0);
});

test('actualizar: cambiar el nombre lo marca como editado; nota vacía se borra', async () => {
    const db = dbFalsa([[{ affectedRows: 0 }]]);
    await assert.rejects(clientes.actualizar(db, 9, { nombre: ' Ana ', nota: '  ' }), /no existe/);
    const { sql, valores } = db.consultas[0];
    assert.match(sql, /nombre_completo = \?, nombre_editado = 1, nota = \?/);
    assert.deepEqual(valores, ['Ana', null, 9]);
});

test('registrarContacto: no reemplaza un nombre que puso el dueño', async () => {
    const db = dbFalsa();
    await clientes.registrarContacto(db, '56911112222', 'Ana\n');
    const { sql, valores } = db.consultas[0];
    assert.match(sql, /nombre_editado = 0/);
    assert.deepEqual(valores, ['56911112222', 'Ana', 'Ana']);
    // Sin nombre de perfil: se crea con el nombre por defecto y no se pisa el existente
    await clientes.registrarContacto(db, '56911112222', undefined);
    assert.deepEqual(db.consultas[1].valores, ['56911112222', 'Cliente Nuevo', null]);
});
