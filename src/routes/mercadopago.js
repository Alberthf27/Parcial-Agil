const crypto = require('node:crypto');
const router = require('express').Router();
const db = require('../db');
const mp = require('../mercadopago');
const auditoria = require('../auditoria');
const { exigir, ahoraPeru } = require('../validacion');
const { generarPDF } = require('../reportes');

const CLAVE_CONFIG = 'mp:medios_admin';
const CLAVE_CREDS = 'mp:credenciales';
const MEDIOS_VALIDOS = ['yape', 'tarjeta'];
const ocupadas = new Set();

async function exclusivo(id, fn) {
    exigir(!ocupadas.has(id), 'Ya hay un pago en curso para esta deuda. Espera unos segundos.', 409);
    ocupadas.add(id);
    try {
        return await fn();
    } finally {
        ocupadas.delete(id);
    }
}

async function leerCredsActivas() {
    const prefs = await db.preferencias(CLAVE_CREDS);
    return mp.credencialesEfectivas(prefs[CLAVE_CREDS]);
}

async function leerConfigAdmin() {
    const prefs = await db.preferencias(CLAVE_CONFIG);
    const saved = prefs[CLAVE_CONFIG];
    if (!saved || typeof saved !== 'object') {
        return { medios: [], notaAdmin: '', correoPagador: '' };
    }
    return {
        medios: Array.isArray(saved.medios) ? saved.medios.filter(m => MEDIOS_VALIDOS.includes(m)) : [],
        notaAdmin: typeof saved.notaAdmin === 'string' ? saved.notaAdmin : '',
        correoPagador: typeof saved.correoPagador === 'string' ? saved.correoPagador : ''
    };
}

router.get('/config', async (req, res, next) => {
    try {
        const creds = await leerCredsActivas();
        const config = await leerConfigAdmin();
        const esGerente = req.session.usuario?.rol === 'gerente';
        res.json({
            habilitado: Boolean(creds),
            sandbox: mp.esSandbox(creds),
            origen: creds ? creds.origen : null,
            publicKey: creds ? creds.publicKey : null,
            accessTokenMask: esGerente && creds ? mp.enmascarar(creds.accessToken) : null,
            medios: config.medios,
            notaAdmin: config.notaAdmin,
            correoPagador: config.correoPagador
        });
    } catch (e) {
        next(e);
    }
});

router.put('/config', async (req, res, next) => {
    try {
        exigir(req.session.usuario?.rol === 'gerente', 'Solo el administrador/gerente puede configurar los medios de pago.', 403);
        const { medios, notaAdmin, correoPagador, publicKey, accessToken, limpiarCredenciales } = req.body || {};
        exigir(Array.isArray(medios) && medios.every(m => MEDIOS_VALIDOS.includes(m)), 'Medios de pago inválidos.');
        const correo = typeof correoPagador === 'string' ? correoPagador.trim().slice(0, 120) : '';
        if (correo) exigir(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo), 'El correo del pagador configurado no es válido.');
        const nota = typeof notaAdmin === 'string' ? notaAdmin.trim().slice(0, 160) : '';
        const limpio = {
            medios: [...new Set(medios)],
            notaAdmin: nota,
            correoPagador: correo
        };
        await db.guardar(CLAVE_CONFIG, limpio);

        let cambioCreds = '';
        if (limpiarCredenciales === true) {
            await db.guardar(CLAVE_CREDS, null);
            cambioCreds = ' · credenciales web limpiadas (vuelve a variables del servidor)';
        } else if ((typeof publicKey === 'string' && publicKey.trim()) || (typeof accessToken === 'string' && accessToken.trim())) {
            const actual = await leerCredsActivas();
            const nuevaPk = String(publicKey || '').trim() || actual?.publicKey || '';
            const nuevaAt = String(accessToken || '').trim() || actual?.accessToken || '';
            const validas = mp.validarCredenciales(nuevaPk, nuevaAt);
            exigir(validas, 'Las credenciales de Mercado Pago deben iniciar con APP_USR- o TEST- y ser válidas.');
            await db.guardar(CLAVE_CREDS, validas);
            cambioCreds = ` · credenciales MP actualizadas (${mp.esSandbox(validas) ? 'Prueba' : 'Producción'})`;
        }

        const creds = await leerCredsActivas();
        await auditoria.registrar(
            req,
            'config.mercadopago',
            `Medios: ${limpio.medios.join(', ') || 'ninguno'}${limpio.notaAdmin ? ` · ${limpio.notaAdmin}` : ''}${cambioCreds}`
        );

        res.json({
            ok: true,
            habilitado: Boolean(creds),
            sandbox: mp.esSandbox(creds),
            origen: creds ? creds.origen : null,
            publicKey: creds ? creds.publicKey : null,
            accessTokenMask: creds ? mp.enmascarar(creds.accessToken) : null,
            ...limpio
        });
    } catch (e) {
        next(e);
    }
});

router.post('/pagar', async (req, res, next) => {
    try {
        exigir(['asistente', 'gerente'].includes(req.session.usuario?.rol), 'No tienes permisos para ejecutar pagos a proveedores.', 403);
        const creds = await leerCredsActivas();
        exigir(creds, 'Mercado Pago no está configurado (ingresa tus claves en Configuración o en Render).', 503);

        const id = Number(req.body?.id);
        exigir(Number.isSafeInteger(id) && id > 0, 'Identificador de deuda inválido.');
        const medio = req.body?.medio;
        exigir(MEDIOS_VALIDOS.includes(medio), 'Selecciona Yape o Tarjeta.');

        const config = await leerConfigAdmin();
        exigir(config.medios.includes(medio), 'El administrador aún no ha habilitado este medio de pago.', 403);

        const resultado = await exclusivo(id, async () => {
            const item = (await db.query('SELECT * FROM obligaciones WHERE id = $1', [id])).rows[0];
            exigir(item, 'Obligación no encontrada.', 404);
            exigir(item.categoria === 'proveedores', 'El pago directo por pasarela solo aplica a deudas de proveedores.', 409);
            exigir(item.estado === 'pendiente', 'Esta deuda ya no está pendiente.', 409);

            const revision = req.body?.revision;
            if (revision !== undefined && revision !== null) {
                exigir(Number(revision) === Number(item.revision ?? 0), 'La deuda fue modificada. Actualiza la lista antes de pagar.', 409);
            }

            const referencia = `CG-${id}-${crypto.randomUUID().slice(0, 8)}`;
            const monto = Number(item.monto);

            const pago = await mp.pagarOrden({
                accessToken: creds.accessToken,
                referencia,
                monto,
                medio,
                token: req.body?.token,
                paymentMethodId: req.body?.paymentMethodId,
                paymentTypeId: req.body?.paymentTypeId,
                installments: req.body?.installments,
                payerEmail: req.body?.payerEmail || config.correoPagador,
                payerDocType: req.body?.payerDocType,
                payerDocNumber: req.body?.payerDocNumber,
                payerPhone: req.body?.payerPhone
            });

            const ahora = ahoraPeru();
            const codigo = `MP-${String(pago.paymentId).slice(-12)}`;
            const etiquetaMedio = medio === 'yape' ? 'Mercado Pago · Yape' : 'Mercado Pago · Tarjeta';
            const etiquetaModo = mp.esSandbox(creds) ? 'PRUEBA · Sin cargo real' : 'OPERACIÓN CERTIFICADA';

            const pdf = await generarPDF(`Comprobante Mercado Pago · ${etiquetaModo}`, [{
                titulo: `${etiquetaMedio} · S/ ${monto.toFixed(2)}`,
                lineas: [
                    `Proveedor: ${item.beneficiario} (RUC/DNI: ${item.ruc_beneficiario || 'S/N'})`,
                    `Concepto: ${item.descripcion}`,
                    `Orden MP: ${pago.orderId}`,
                    `Pago MP: ${pago.paymentId}`,
                    `Referencia interna: ${referencia}`,
                    `Fecha y hora (Lima): ${ahora.slice(0, 16).replace('T', ' ')}`
                ]
            }]);

            const row = await db.actualizar(id, {
                estado: 'pagado',
                fecha_pago: ahora.slice(0, 10),
                hora_pago: ahora.slice(11, 16),
                nro_operacion: codigo,
                metodo_pago: etiquetaMedio,
                comprobante_tipo: 'application/pdf',
                comprobante_url: `/api/obligaciones/${id}/comprobante`
            }, {
                tipo: 'application/pdf',
                base64: pdf.toString('base64'),
                huella: crypto.createHash('sha256').update(pdf).digest('hex')
            }, item.revision);

            exigir(row, 'La deuda cambió mientras se procesaba el pago.', 409);
            await auditoria.registrar(
                req,
                'pago.mercadopago',
                `${etiquetaMedio} · ${item.beneficiario} · S/ ${monto.toFixed(2)} · Op. ${codigo}`
            );
            return { ok: true, obligacion: row, orderId: pago.orderId, paymentId: pago.paymentId, mensaje: 'Pago procesado y certificado automáticamente.' };
        });

        res.json(resultado);
    } catch (e) {
        next(e);
    }
});

router.use((err, req, res, next) => {
    res.status(err.estadoHttp || 500).json({
        ok: false,
        mensaje: err.estadoHttp ? err.message : 'No se pudo procesar el pago con Mercado Pago.'
    });
});

module.exports = router;
