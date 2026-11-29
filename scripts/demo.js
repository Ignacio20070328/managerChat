// Datos de ejemplo para probar o presentar la app sin WhatsApp.
//   npm run demo:cargar   → crea productos, pedidos en todas las etapas, comprobantes y análisis de IA
//   npm run demo:borrar   → borra SOLO los datos de ejemplo (nunca datos reales)
//
// Los clientes de ejemplo usan teléfonos que empiezan con PREFIJO_DEMO y los productos
// llevan "(ejemplo)" en la descripción: así se distinguen de los reales al borrar.
// El análisis de IA es SIMULADO (no se llama a ningún proveedor), pero las reglas son las reales.

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const fs = require('fs/promises');
const db = require('../config/db');
const pedidos = require('../servicios/pedidos');
const productos = require('../servicios/productos');
const configuracion = require('../servicios/configuracion');
const analisis = require('../servicios/analisis');
const { crearCadena } = require('../servicios/ia');
const { registrarComprobante, prepararCarpeta } = require('../bot/comprobantes');
const { CARPETA_UPLOADS } = require('../config/carpetas');

const { PREFIJO_DEMO } = require('../config/demo');
const MARCA_PRODUCTO = '(ejemplo)';
const tel = (n) => `${PREFIJO_DEMO}${String(n).padStart(4, '0')}`;
const haceMinutos = (m) => new Date(Date.now() - m * 60_000);
const haceDias = (d, hora = 15) => { const f = new Date(Date.now() - d * 86_400_000); f.setHours(hora, 20, 0, 0); return f; };

const CUENTA_NEGOCIO = '12345678';
const DATOS_TRANSFERENCIA = `Banco Ejemplo\nCuenta Vista N° ${CUENTA_NEGOCIO}\nRUT 11.111.111-1\nTitular: Mermeladas Terry\npagos@ejemplo.cl`;

const { generarImagenes } = require('./comprobante-ejemplo');
const clientes = require('../servicios/clientes');

// ---------- Escenario ----------

async function hayDemo() {
    const [[c]] = await db.query('SELECT COUNT(*) AS n FROM Clientes WHERE telefono LIKE ?', [`${PREFIJO_DEMO}%`]);
    const [[p]] = await db.query('SELECT COUNT(*) AS n FROM Productos WHERE descripcion LIKE ?', [`%${MARCA_PRODUCTO}%`]);
    return c.n + p.n > 0;
}

async function cargar() {
    if (await hayDemo()) {
        console.log('Ya hay datos de ejemplo cargados. Para empezar de nuevo: npm run demo:borrar');
        return;
    }
    await prepararCarpeta();

    // Productos (se omiten los que ya existan con el mismo nombre)
    const catalogo = {};
    for (const [clave, nombre, precio, descripcion, activo] of [
        ['frambuesa', 'Mermelada de Frambuesa', 4500, 'Frasco 250 g', true],
        ['cereza', 'Mermelada de Cereza', 5000, 'Frasco 250 g', true],
        ['mora', 'Mermelada de Mora', 4800, 'Frasco 250 g, sin azúcar', true],
        ['damasco', 'Mermelada de Damasco', 4200, 'Sin stock por ahora', false],
    ]) {
        try {
            catalogo[clave] = await productos.crear(db, { nombre, precio, descripcion: `${descripcion} ${MARCA_PRODUCTO}`, activo });
        } catch (error) {
            if (error.status !== 409) throw error;
            const [[existente]] = await db.query('SELECT * FROM Productos WHERE nombre = ?', [nombre]);
            catalogo[clave] = existente;
            console.log(`  (ya existía "${nombre}": se usa el existente)`);
        }
    }

    // Configuración: solo si está vacía (no pisa datos reales)
    const config = await configuracion.obtener(db);
    const cambios = {};
    if (!config.datos_transferencia) cambios.datos_transferencia = DATOS_TRANSFERENCIA;
    if (config.nombre_negocio === 'Mi emprendimiento') cambios.nombre_negocio = 'Mermeladas Terry';
    if (Object.keys(cambios).length) await configuracion.actualizar(db, cambios);

    const item = (clave, cantidad) => ({ id_producto: catalogo[clave].id_producto, cantidad });
    const fechaTexto = (f) => f.toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

    // Comprobantes de ejemplo: lo que "lee" la IA simulada es exactamente lo que dice la imagen
    const C = (operacion, monto, cuandoPago, banco = 'Banco Ejemplo', color = '#0057b8', cuenta = CUENTA_NEGOCIO) =>
        ({ operacion, monto, cuandoPago, banco, color, cuenta, fecha: fechaTexto(cuandoPago) });
    const comprobantes = {
        ok: C('0048213377', 14500, haceMinutos(28), 'BancoEjemplo Personas', '#c8102e'),
        menor: C('0091822004', 4000, haceMinutos(130)),
        original: C('0066120045', 9500, haceDias(3, 11)),
        // Reutiliza el N° de operación del comprobante "original" (ya entregado)
        copia: C('0066120045', 9500, haceDias(3, 11)),
        aprobado1: C('0011200331', 9000, haceDias(0, 10)),
        aprobado2: C('0011200877', 4800, haceDias(1, 17)),
        rechazado: C('0055100912', 5000, haceDias(2, 12), 'Banco Ejemplo', '#0057b8', '98765432'),
    };
    // [días atrás, cantidad, cliente]: el 20 compra seguido (excelente); el 60 compró hace más de un mes (inactivo)
    const entregados = [[20, 1, 20], [12, 2, 20], [6, 2, 20], [5, 1, 21], [5, 3, 20], [4, 2, 22], [2, 1, 21], [1, 3, 20],
        [52, 1, 60], [45, 2, 60]].map(([dias, n, cliente], i) =>
        ({ clave: `entregado${i}`, dias, cliente, items: [item(i % 2 ? 'frambuesa' : 'cereza', n)] }));
    for (const e of entregados) comprobantes[e.clave] = C(`00${String(30000000 + e.dias * 1000 + e.items[0].cantidad * 7)}`, 0, haceDias(e.dias, 13));

    console.log('Generando imágenes de comprobantes…');
    // El monto de los entregados se calcula de sus productos
    for (const e of entregados) {
        const p = catalogo[e.items[0].id_producto === catalogo.cereza.id_producto ? 'cereza' : 'frambuesa'];
        comprobantes[e.clave].monto = p.precio * e.items[0].cantidad;
    }
    const imagenes = await generarImagenes(Object.values(comprobantes));

    // IA simulada: devuelve los datos del comprobante correspondiente a la imagen recibida
    const porImagen = new Map(Object.values(comprobantes).map((c) => [imagenes.get(c.operacion), c]));
    const iaDemo = crearCadena([{
        nombre: 'simulado', modelo: () => 'demo',
        analizar: async ({ imagenBase64 }) => {
            const c = porImagen.get(imagenBase64);
            const f = c.cuandoPago;
            const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(f).replace(' ', 'T');
            return { es_comprobante: true, monto: c.monto, banco_origen: c.banco, banco_destino: 'Banco Ejemplo',
                cuenta_destino: c.cuenta, titular_destino: 'Mermeladas Terry', numero_operacion: c.operacion, fecha_transferencia: local };
        }
    }]);

    /** Crea un pedido en la etapa pedida y ajusta sus fechas para que parezcan reales. */
    async function pedido(n, { items, comprobante, etapa, pedidoHace, motivo }) {
        const telefono = tel(n);
        let id;
        if (items) id = (await pedidos.crearPedidoPorPagar(db, telefono, items)).id_pedido;
        if (comprobante) {
            const c = comprobantes[comprobante];
            id = (await registrarComprobante(db, telefono, { mimetype: 'image/png', data: imagenes.get(c.operacion) })).idPedido;
            const recibido = new Date(c.cuandoPago.getTime() + 2 * 60_000);
            await db.query('UPDATE Pedidos SET fecha = ?, fecha_comprobante = ? WHERE id_pedido = ?',
                [items ? new Date(recibido.getTime() - 40 * 60_000) : recibido, recibido, id]);
            await analisis.analizarPedido(db, id, { cadena: iaDemo });
            if (etapa === 'Aprobado' || etapa === 'Entregado') {
                await pedidos.aprobar(db, id);
                await db.query('UPDATE Pedidos SET fecha_aprobacion = ? WHERE id_pedido = ?', [new Date(recibido.getTime() + 25 * 60_000), id]);
            }
            if (etapa === 'Entregado') {
                await pedidos.entregar(db, id);
                await db.query('UPDATE Pedidos SET fecha_entrega = ? WHERE id_pedido = ?', [new Date(recibido.getTime() + 26 * 3_600_000), id]);
            }
            if (etapa === 'Rechazado') {
                await pedidos.rechazar(db, id, motivo);
                await db.query('UPDATE Pedidos SET fecha_rechazo = ? WHERE id_pedido = ?', [new Date(recibido.getTime() + 15 * 60_000), id]);
            }
        } else if (pedidoHace) {
            await db.query('UPDATE Pedidos SET fecha = ? WHERE id_pedido = ?', [pedidoHace, id]);
        }
        return id;
    }

    console.log('Creando pedidos…');
    // Historial (primero, para que el "original" sea anterior a la "copia")
    for (const e of entregados) await pedido(e.cliente, { items: e.items, comprobante: e.clave, etapa: 'Entregado' });
    await pedido(30, { items: [item('frambuesa', 1), item('cereza', 1)], comprobante: 'original', etapa: 'Entregado' });
    await pedido(31, { items: [item('cereza', 1)], comprobante: 'rechazado', etapa: 'Rechazado', motivo: 'La transferencia fue a otra cuenta' });
    // Por entregar
    await pedido(40, { items: [item('frambuesa', 2)], comprobante: 'aprobado1', etapa: 'Aprobado' });
    await pedido(41, { items: [item('mora', 1)], comprobante: 'aprobado2', etapa: 'Aprobado' });
    // Comprobantes por revisar: uno correcto, monto menor, sin pedido previo y uno reutilizado
    await pedido(1, { items: [item('cereza', 2), item('frambuesa', 1)], comprobante: 'ok' });
    await pedido(2, { items: [item('mora', 1)], comprobante: 'menor' });
    await pedido(4, { items: [item('frambuesa', 1), item('cereza', 1)], comprobante: 'copia' });
    // Esperando pago
    await pedido(50, { items: [item('cereza', 3)], pedidoHace: haceMinutos(45) });
    await pedido(51, { items: [item('frambuesa', 1), item('mora', 2)], pedidoHace: haceDias(1, 19) });
    // Con problemas: además del pago rechazado, dejó un pedido sin pagar hace 5 días
    await pedido(31, { items: [item('mora', 1)], pedidoHace: haceDias(5, 18) });

    // Clientes y posibles compradores: uno canceló sin pagar y dos escribieron sin pedir
    const cancelado = await pedido(52, { items: [item('cereza', 2)], pedidoHace: haceDias(3, 12) });
    await pedidos.cancelarPorCliente(db, tel(52), cancelado);
    await db.query('UPDATE Pedidos SET fecha_cancelacion = ? WHERE id_pedido = ?', [haceDias(3, 13), cancelado]);
    for (const [n, dias] of [[70, 1], [71, 9]]) {
        await clientes.registrarContacto(db, tel(n), null);
        await db.query('UPDATE Clientes SET fecha_ultimo_mensaje = ? WHERE telefono = ?', [haceDias(dias, 16), tel(n)]);
    }
    // Nombres (en WhatsApp llegan del perfil de cada cliente) y una nota del dueño
    const NOMBRES = {
        1: 'Camila Rojas', 2: 'Matías González', 4: 'Diego Muñoz', 20: 'Francisca Díaz', 21: 'Joaquín Pérez',
        22: 'Antonia Soto', 30: 'Benjamín Silva', 31: 'Martina Contreras', 40: 'Tomás Morales', 41: 'Isidora López',
        50: 'Vicente Araya', 51: 'Florencia Fuentes', 52: 'Agustín Reyes', 60: 'Catalina Vargas', 70: 'Valentina Castro',
        71: 'Lucas Herrera',
    };
    for (const [n, nombre] of Object.entries(NOMBRES)) {
        await db.query('UPDATE Clientes SET nombre_completo = ? WHERE telefono = ?', [nombre, tel(n)]);
    }
    await db.query('UPDATE Clientes SET nota = ? WHERE telefono = ?',
        ['Compra casi todas las semanas. Prefiere retirar en la tarde.', tel(20)]);
    // Como si cada uno se hubiera registrado con su primer mensaje o pedido (no hoy)
    await db.query(
        `UPDATE Clientes c SET c.fecha_registro = LEAST(
             COALESCE((SELECT MIN(p.fecha) FROM Pedidos p WHERE p.id_cliente = c.id_cliente), c.fecha_registro),
             COALESCE(c.fecha_ultimo_mensaje, c.fecha_registro))
         WHERE c.telefono LIKE ?`, [`${PREFIJO_DEMO}%`]);

    const [conteo] = await db.query(
        `SELECT p.estado, COUNT(*) AS n FROM Pedidos p JOIN Clientes c USING (id_cliente)
         WHERE c.telefono LIKE ? GROUP BY p.estado`, [`${PREFIJO_DEMO}%`]);
    console.log('Listo. Pedidos de ejemplo por etapa:', Object.fromEntries(conteo.map((r) => [r.estado, r.n])));
    console.log('Abre la app (o deslízala hacia abajo para recargar).');
}

async function borrar() {
    const [archivos] = await db.query(
        `SELECT p.ruta_comprobante FROM Pedidos p JOIN Clientes c USING (id_cliente)
         WHERE c.telefono LIKE ? AND p.ruta_comprobante IS NOT NULL`, [`${PREFIJO_DEMO}%`]);
    // AnalisisComprobante y DetallePedido se borran en cascada con el pedido
    const [p] = await db.query(
        'DELETE p FROM Pedidos p JOIN Clientes c USING (id_cliente) WHERE c.telefono LIKE ?', [`${PREFIJO_DEMO}%`]);
    const [c] = await db.query('DELETE FROM Clientes WHERE telefono LIKE ?', [`${PREFIJO_DEMO}%`]);
    // Solo productos de ejemplo que ningún pedido real use
    const [pr] = await db.query(
        `DELETE FROM Productos WHERE descripcion LIKE ?
         AND id_producto NOT IN (SELECT DISTINCT id_producto FROM DetallePedido)`, [`%${MARCA_PRODUCTO}%`]);
    for (const { ruta_comprobante } of archivos) {
        await fs.unlink(path.join(CARPETA_UPLOADS, path.basename(ruta_comprobante))).catch(() => {});
    }
    console.log(`Borrados: ${p.affectedRows} pedidos, ${c.affectedRows} clientes, ${pr.affectedRows} productos y ${archivos.length} imágenes de ejemplo.`);
    console.log('La configuración del negocio (Ajustes) no se tocó.');
}

const accion = process.argv[2];
(accion === 'cargar' ? cargar() : accion === 'borrar' ? borrar() : Promise.reject(new Error('Uso: node scripts/demo.js cargar|borrar')))
    .catch((error) => { console.error('Error:', error.message); process.exitCode = 1; })
    .finally(() => db.end());
