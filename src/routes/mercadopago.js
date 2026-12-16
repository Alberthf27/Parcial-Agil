const crypto = require('node:crypto');
const router = require('express').Router();
const db = require('../db');
const mp = require('../mercadopago');
const auditoria = require('../auditoria');
const { exigir, ahoraPeru } = require('../validacion');
const { generarPDF } = require('../reportes');

const CLAVE_CONFIG = 'mp:medios_admin';
const CLAVE_CREDS = 'mp:credenciales';
const CLAVE_TARJETA = 'mp:tarjeta_admin';
const CLAVE_CVV = 'mp:tarjeta_cvv_demo';
const MEDIOS_VALIDOS = ['tarjeta'];
const CAMPOS_PAN_PROHIBIDOS = ['cardNumber', 'card_number', 'pan'];
const CAMPOS_PCI_PROHIBIDOS = [...CAMPOS_PAN_PROHIBIDOS, 'securityCode', 'security_code', 'cvv', 'cvc'];
const ocupadas = new Set();

function claveBoveda(accessToken) {
    return crypto.createHash('sha256')
        .update(String(process.env.CARD_VAULT_SECRET || process.env.SESSION_SECRET || accessToken))
        .digest();
}

function cifrarCvv(cvv, accessToken) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', claveBoveda(accessToken), iv);
    const enc = Buffer.concat([cipher.update(String(cvv), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return { v: 1, iv: iv.toString('base64'), tag: tag.toString('base64'), data: enc.toString('base64') };
}

function descifrarCvv(blob, accessToken) {
    if (!blob || typeof blob !== 'object' || blob.v !== 1 || !blob.iv || !blob.tag || !blob.data || !accessToken) return null;
    try {
        const decipher = crypto.createDecipheriv(
            'aes-256-gcm',
            claveBoveda(accessToken),
            Buffer.from(blob.iv, 'base64')
        );
        decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
        const dec = Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]).toString('utf8');
        return /^\d{3,4}$/.test(dec) ? dec : null;
    } catch {
        return null;
    }
}

async function leerCvvGuardado() {
    const prefs = await db.preferencias(CLAVE_CVV);
    const saved = prefs[CLAVE_CVV];
    return saved && typeof saved === 'object' ? saved : null;
}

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
    return mp.verificarEntorno(mp.credencialesEfectivas(prefs[CLAVE_CREDS]));
}

async function leerConfigAdmin() {
    const prefs = await db.preferencias(CLAVE_CONFIG);
    const saved = prefs[CLAVE_CONFIG];
    if (!saved || typeof saved !== 'object') {
        return { medios: ['tarjeta'], notaAdmin: '', correoPagador: '' };
    }
    return {
        medios: Array.isArray(saved.medios) ? saved.medios.filter(m => MEDIOS_VALIDOS.includes(m)) : [],
        notaAdmin: typeof saved.notaAdmin === 'string' ? saved.notaAdmin : '',
        correoPagador: typeof saved.correoPagador === 'string' ? saved.correoPagador : ''
    };
}

async function leerTarjetaGuardada() {
    const prefs = await db.preferencias(CLAVE_TARJETA);
    const saved = prefs[CLAVE_TARJETA];
    if (!saved || typeof saved !== 'object' || !saved.customerId || !saved.cardId) return null;
    return saved;
}

function tarjetaPublica(t, esGerente = false) {
    if (!t) return null;
    const base = {
        cardId: t.cardId,
        brand: t.brand,
        lastFour: t.lastFour,
        paymentMethodId: t.paymentMethodId,
        paymentTypeId: t.paymentTypeId
    };
    if (!esGerente) return base;
    return {
        ...base,
        expirationMonth: t.expirationMonth,
        expirationYear: t.expirationYear,
        cardholderName: t.cardholderName,
        email: t.email
    };
}

router.get('/config', async (req, res, next) => {
    try {
        const guardadas = (await db.preferencias(CLAVE_CREDS))[CLAVE_CREDS];
        const actuales = mp.credencialesEfectivas(guardadas);
        // Mantener los ajustes accesibles para corregir una credencial revocada.
        let errorCuenta = null;
        const creds = await mp.verificarEntorno(actuales).catch(() => {
            errorCuenta = 'No se pudo verificar la cuenta de Mercado Pago. Revisa las credenciales o vuelve a intentar.';
            return null;
        });
        const config = await leerConfigAdmin();
        const tarjeta = await leerTarjetaGuardada();
        const cvvBlob = await leerCvvGuardado();
        const esGerente = req.session.usuario?.rol === 'gerente';
        res.json({
            habilitado: Boolean(creds),
            sandbox: mp.esSandbox(creds),
            origen: guardadas ? 'web' : actuales?.origen || null,
            errorCuenta,
            comercio: creds?.comercio || null,
            publicKey: creds ? creds.publicKey : null,
            accessTokenMask: esGerente && creds ? mp.enmascarar(creds.accessToken) : null,
            medios: config.medios,
            notaAdmin: config.notaAdmin,
            correoPagador: esGerente ? config.correoPagador : '',
            tarjetaGuardada: tarjetaPublica(tarjeta, esGerente),
            pagoUnClicListo: Boolean(tarjeta && cvvBlob && creds && descifrarCvv(cvvBlob, creds.accessToken))
        });
    } catch (e) {
        next(e);
    }
});

router.put('/config', async (req, res, next) => {
    try {
        exigir(req.session.usuario?.rol === 'gerente', 'Solo el administrador/gerente puede configurar la pasarela.', 403);
        const { medios, notaAdmin, correoPagador, publicKey, accessToken, limpiarCredenciales } = req.body || {};
        exigir(Array.isArray(medios) && medios.every(m => MEDIOS_VALIDOS.includes(m)),
            'Solo se admite el pago directo con tarjeta en la pasarela.');
        const correo = typeof correoPagador === 'string' ? correoPagador.trim().slice(0, 120) : '';
        if (correo) exigir(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo), 'El correo del pagador configurado no es válido.');
        const nota = typeof notaAdmin === 'string' ? notaAdmin.trim().slice(0, 160) : '';
        const limpio = {
            medios: [...new Set(medios)],
            notaAdmin: nota,
            correoPagador: correo
        };
        let cambioCreds = '';
        if (limpiarCredenciales === true) {
            await db.guardar(CLAVE_CREDS, null);
            await db.guardar(CLAVE_CVV, null);
            cambioCreds = ' · credenciales web limpiadas (vuelve a variables del servidor)';
        } else if ((typeof publicKey === 'string' && publicKey.trim()) || (typeof accessToken === 'string' && accessToken.trim())) {
            const actual = mp.credencialesEfectivas((await db.preferencias(CLAVE_CREDS))[CLAVE_CREDS]);
            const nuevaPk = String(publicKey || '').trim() || actual?.publicKey || '';
            const nuevaAt = String(accessToken || '').trim() || actual?.accessToken || '';
            const validas = mp.validarCredenciales(nuevaPk, nuevaAt);
            exigir(validas, 'Revisa los campos de Mercado Pago. Usa Public Key en la clave pública y Access Token en la privada. No uses Client Secret.');
            const verificadas = await mp.verificarEntorno(validas);
            await db.guardar(CLAVE_CREDS, validas);
            if (!actual || actual.publicKey !== validas.publicKey || actual.accessToken !== validas.accessToken) {
                await db.guardar(CLAVE_CVV, null);
            }
            cambioCreds = ` · credenciales MP actualizadas (${mp.esSandbox(verificadas) ? 'Prueba' : 'Producción'})`;
        }

        await db.guardar(CLAVE_CONFIG, limpio);
        const creds = await leerCredsActivas();
        const tarjeta = await leerTarjetaGuardada();
        const cvvBlob = await leerCvvGuardado();
        await auditoria.registrar(
            req,
            'config.mercadopago',
            `Tarjeta: ${limpio.medios.includes('tarjeta') ? 'habilitada' : 'deshabilitada'}${limpio.notaAdmin ? ` · ${limpio.notaAdmin}` : ''}${cambioCreds}`
        );

        res.json({
            ok: true,
            habilitado: Boolean(creds),
            sandbox: mp.esSandbox(creds),
            origen: creds ? creds.origen : null,
            publicKey: creds ? creds.publicKey : null,
            accessTokenMask: creds ? mp.enmascarar(creds.accessToken) : null,
            tarjetaGuardada: tarjetaPublica(tarjeta),
            pagoUnClicListo: Boolean(tarjeta && cvvBlob && creds && descifrarCvv(cvvBlob, creds.accessToken)),
            ...limpio
        });
    } catch (e) {
        next(e);
    }
});

// GET /api/mp/tarjeta-guardada — Solo gerente
router.get('/tarjeta-guardada', async (req, res, next) => {
    try {
        exigir(req.session.usuario?.rol === 'gerente', 'Solo el gerente puede consultar la tarjeta corporativa configurada.', 403);
        const tarjeta = await leerTarjetaGuardada();
        res.json({ ok: true, tarjeta: tarjeta || null });
    } catch (e) {
        next(e);
    }
});

// POST /api/mp/tarjeta-guardada — Solo gerente (PCI-DSS: solo recibe token del SDK MP)
router.post('/tarjeta-guardada', async (req, res, next) => {
    try {
        exigir(req.session.usuario?.rol === 'gerente', 'Solo el gerente puede pre-configurar la tarjeta corporativa.', 403);
        const body = req.body || {};
        for (const campo of CAMPOS_PCI_PROHIBIDOS) {
            exigir(body[campo] === undefined, 'Por seguridad PCI-DSS, nunca envíes número de tarjeta ni CVV al servidor.', 400);
        }

        const creds = await leerCredsActivas();
        exigir(creds, 'Configura primero tus credenciales de Mercado Pago.', 503);

        const token = typeof body.token === 'string' ? body.token.trim() : '';
        exigir(token.length > 0, 'Falta el token seguro de tarjeta generado por Mercado Pago.');

        const config = await leerConfigAdmin();
        const email = String(body.email || config.correoPagador || '').trim().toLowerCase();
        if (mp.esSandbox(creds)) {
            exigir(/^test_payer_\d{1,10}@testuser\.com$/.test(email),
                'Modo de prueba. Actualiza la página y usa el correo de prueba sugerido y una tarjeta ficticia de Mercado Pago.');
        }
        exigir(email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Ingresa un correo válido para asociar la tarjeta en Mercado Pago.');

        const anterior = await leerTarjetaGuardada();
        const customer = await mp.obtenerOCrearCustomer({ accessToken: creds.accessToken, email });
        const card = await mp.guardarTarjetaCustomer({
            accessToken: creds.accessToken,
            customerId: customer.id,
            token
        });

        const metadata = {
            customerId: customer.id,
            cardId: card.cardId,
            brand: card.brand,
            lastFour: card.lastFour,
            expirationMonth: card.expirationMonth,
            expirationYear: card.expirationYear,
            cardholderName: card.cardholderName || String(body.cardholderName || '').trim().slice(0, 120),
            paymentMethodId: card.paymentMethodId || String(body.paymentMethodId || '').trim(),
            paymentTypeId: card.paymentTypeId || String(body.paymentTypeId || 'credit_card').trim(),
            email: customer.email || email,
            payerDocType: String(body.payerDocType || 'DNI').trim().slice(0, 10),
            payerDocNumber: String(body.payerDocNumber || '').replace(/\D/g, '').slice(0, 20)
        };

        await db.guardar(CLAVE_TARJETA, metadata);
        await db.guardar(CLAVE_CVV, null);

        // Si había una tarjeta anterior distinta en el mismo customer, intentar limpiarla sin bloquear
        if (anterior && anterior.cardId && anterior.cardId !== metadata.cardId) {
            mp.eliminarTarjetaCustomer({
                accessToken: creds.accessToken,
                customerId: anterior.customerId,
                cardId: anterior.cardId
            }).catch(() => {});
        }

        // Habilitar automáticamente el medio 'tarjeta' si aún no lo estaba
        if (!config.medios.includes('tarjeta')) {
            await db.guardar(CLAVE_CONFIG, {
                ...config,
                medios: ['tarjeta'],
                correoPagador: config.correoPagador || metadata.email
            });
        }

        await auditoria.registrar(
            req,
            'config.tarjeta_guardada',
            `${metadata.brand} •••• ${metadata.lastFour} (${metadata.paymentTypeId}) asociada a ${metadata.email}`
        );

        res.status(201).json({ ok: true, tarjeta: tarjetaPublica(metadata, true) });
    } catch (e) {
        next(e);
    }
});

// DELETE /api/mp/tarjeta-guardada — Solo gerente
router.delete('/tarjeta-guardada', async (req, res, next) => {
    try {
        exigir(req.session.usuario?.rol === 'gerente', 'Solo el gerente puede eliminar la tarjeta corporativa.', 403);
        const actual = await leerTarjetaGuardada();
        exigir(actual, 'No hay una tarjeta corporativa guardada.', 404);

        const creds = await leerCredsActivas();
        if (creds) {
            await mp.eliminarTarjetaCustomer({
                accessToken: creds.accessToken,
                customerId: actual.customerId,
                cardId: actual.cardId
            });
        }

        await db.guardar(CLAVE_TARJETA, null);
        await db.guardar(CLAVE_CVV, null);
        await auditoria.registrar(
            req,
            'config.tarjeta_eliminada',
            `${actual.brand} •••• ${actual.lastFour} eliminada`
        );

        res.json({ ok: true });
    } catch (e) {
        next(e);
    }
});

// POST /api/mp/tarjeta-guardada/activar-un-clic — Solo gerente
router.post('/tarjeta-guardada/activar-un-clic', async (req, res, next) => {
    try {
        exigir(req.session.usuario?.rol === 'gerente', 'Solo el gerente puede activar el pago en 1 clic.', 403);
        const body = req.body || {};
        for (const campo of CAMPOS_PAN_PROHIBIDOS) {
            exigir(body[campo] === undefined, 'Por seguridad PCI-DSS, nunca envíes número de tarjeta al servidor.', 400);
        }

        const creds = await leerCredsActivas();
        exigir(creds, 'Configura primero tus credenciales de Mercado Pago.', 503);

        const tarjeta = await leerTarjetaGuardada();
        exigir(tarjeta, 'No hay una tarjeta corporativa guardada.', 409);

        const securityCode = String(body.securityCode || '').trim();
        exigir(/^\d{3,4}$/.test(securityCode), 'Ingresa un código de seguridad (CVV) válido de 3 o 4 dígitos.', 400);

        await mp.crearCardTokenDesdeServidor({
            publicKey: creds.publicKey,
            cardId: tarjeta.cardId,
            securityCode,
            deviceSessionId: body.deviceSessionId
        });

        await db.guardar(CLAVE_CVV, cifrarCvv(securityCode, creds.accessToken));
        await auditoria.registrar(
            req,
            'config.tarjeta_un_clic_activado',
            `Pago 1-clic activado para ${tarjeta.brand} •••• ${tarjeta.lastFour}`
        );

        res.json({ ok: true, pagoUnClicListo: true });
    } catch (e) {
        next(e);
    }
});

// DELETE /api/mp/tarjeta-guardada/activar-un-clic — Solo gerente
router.delete('/tarjeta-guardada/activar-un-clic', async (req, res, next) => {
    try {
        exigir(req.session.usuario?.rol === 'gerente', 'Solo el gerente puede desactivar el pago en 1 clic.', 403);
        await db.guardar(CLAVE_CVV, null);
        await auditoria.registrar(
            req,
            'config.tarjeta_un_clic_desactivado',
            'Pago 1-clic desactivado'
        );
        res.json({ ok: true, pagoUnClicListo: false });
    } catch (e) {
        next(e);
    }
});

async function finalizarPagoAprobado({ item, pago, referencia, creds, req }) {
    if(item.espera_pago?.tipo==='tarjeta') {
        exigir(item.espera_pago.comercio===(creds.comercio?.id||'prueba'),'La cuenta receptora ha cambiado.',409);
    }
    const id = item.id;
    const monto = Number(item.monto);
    exigir(pago.externalReference === referencia &&
        referencia === `CG-DEUDA-${id}-REV-${Number(item.revision ?? 0)}` &&
        Math.round(Number(pago.confirmacion.amount) * 100) === Math.round(monto * 100) && monto > 0 &&
        (!pago.currency || pago.currency === 'PEN'),
        'El pago no coincide con la deuda actual. Verifica la operación en Mercado Pago antes de reintentar.', 409);
    const prov = item.proveedor_id
        ? await db.obtenerProveedor(item.proveedor_id)
        : await db.obtenerProveedorPorRuc(item.ruc_beneficiario);

    const instante=Date.parse(pago.confirmacion.processed_at);
    const ahora = Number.isFinite(instante) ? new Date(instante-5*3600000).toISOString().slice(0,16) : ahoraPeru();
    const codigo = `MP-${String(pago.paymentId).slice(-12)}`;
    const conf = pago.confirmacion;
    const tipoLabel = conf.payment_type_id === 'debit_card' ? 'Débito' : 'Crédito';
    const sufijo4 = conf.last_four_digits ? ` •••• ${conf.last_four_digits}` : '';
    const etiquetaMedio = `MP · Tarjeta${sufijo4}`.slice(0, 50);
    const etiquetaModo = mp.esSandbox(creds) ? 'PRUEBA · Sin cargo real' : 'OPERACIÓN CERTIFICADA';

    const lineasProveedor = [
        `Proveedor: ${prov?.razon_social || item.beneficiario} (RUC/DNI: ${prov?.ruc || item.ruc_beneficiario || 'S/N'})`,
        ...(prov?.banco ? [`Banco / Cuenta: ${prov.banco}${prov.numero_cuenta ? ' · ' + prov.numero_cuenta : ''}`] : []),
        ...(prov?.cci ? [`CCI: ${prov.cci}`] : []),
        ...(prov?.codigo_pago_referencia ? [`Código referencia: ${prov.codigo_pago_referencia}`] : [])
    ];

    const pdf = await generarPDF(`Comprobante Mercado Pago · ${etiquetaModo}`, [{
        titulo: `Tarjeta (${tipoLabel}${sufijo4}) · S/ ${monto.toFixed(2)}`,
        lineas: [
            ...lineasProveedor,
            'El cobro se acredita en la cuenta configurada de Mercado Pago. Los datos bancarios del proveedor son informativos.',
            `Concepto: ${item.descripcion}`,
            `Método: ${(conf.payment_method_id || 'tarjeta').toUpperCase()} (${conf.payment_type_id})`,
            `Orden MP: ${conf.order_id}`,
            `Pago MP: ${conf.payment_id}`,
            `Estado MP: ${conf.status} / ${conf.status_detail}`,
            `Referencia de la deuda: ${referencia}`,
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
        comprobante_url: `/api/obligaciones/${id}/comprobante`,
        confirmacion_pasarela: conf
    }, {
        tipo: 'application/pdf',
        base64: pdf.toString('base64'),
        huella: crypto.createHash('sha256').update(pdf).digest('hex')
    }, item.revision);

    exigir(row, 'La deuda cambió mientras se procesaba el pago.', 409);
    await auditoria.registrar(
        req,
        pago.reconciliado ? 'pago.mercadopago.reconciliado' : 'pago.mercadopago',
        `${etiquetaMedio} (${conf.payment_type_id}) · ${item.beneficiario} · S/ ${monto.toFixed(2)} · Pago ${conf.payment_id}`
    );
    return {
        ok: true,
        reconciliado: Boolean(pago.reconciliado),
        obligacion: row,
        orderId: conf.order_id,
        paymentId: conf.payment_id,
        confirmacion_pasarela: conf,
        mensaje: mp.esSandbox(creds) ? 'Pago de prueba aprobado en Mercado Pago. Sin cargo real.' : pago.reconciliado
            ? 'Pago recuperado y conciliado automáticamente desde Mercado Pago (sin doble cobro).'
            : 'Pago con tarjeta procesado y certificado automáticamente.'
    };
}

router.post('/pagar', async (req, res, next) => {
    try {
        exigir(['asistente', 'gerente'].includes(req.session.usuario?.rol), 'No tienes permisos para ejecutar pagos.', 403);
        const body = req.body || {};
        for (const campo of CAMPOS_PCI_PROHIBIDOS) {
            exigir(body[campo] === undefined, 'Por seguridad PCI-DSS, nunca envíes número de tarjeta ni CVV al servidor.', 400);
        }

        const creds = await leerCredsActivas();
        exigir(creds, 'Mercado Pago no está configurado (ingresa tus claves en Configuración o en Render).', 503);

        const id = Number(body.id);
        if (!mp.esSandbox(creds)) {
            exigir(creds.comercio?.id && body.comercioId === creds.comercio.id,
                'La cuenta receptora no coincide. Recarga la página y verifica el comercio antes de pagar.',409);
        }
        exigir(Number.isSafeInteger(id) && id > 0, 'Identificador de deuda inválido.');
        const medio = body.medio || 'tarjeta';
        exigir(medio === 'tarjeta', 'El pago directo admite únicamente tarjeta (crédito o débito).');

        const config = await leerConfigAdmin();
        const tarjetaGuardada = await leerTarjetaGuardada();
        exigir(config.medios.includes('tarjeta') || Boolean(tarjetaGuardada),
            'El administrador aún no ha habilitado el pago con tarjeta.', 403);

        const usarGuardada = body.pagoUnClic === true ||
            body.usarTarjetaGuardada === true ||
            (body.usarTarjetaGuardada !== false && Boolean(tarjetaGuardada) && !body.paymentMethodId);
        const esUnClic = body.pagoUnClic === true || (usarGuardada && !body.token);

        if (usarGuardada) {
            exigir(tarjetaGuardada, 'No hay una tarjeta corporativa pre-configurada por el administrador.', 409);
        }

        let cvvUnClic = null;
        if (esUnClic) {
            const cvvBlob = await leerCvvGuardado();
            cvvUnClic = descifrarCvv(cvvBlob, creds.accessToken);
            exigir(cvvUnClic, 'El gerente debe activar el pago 1-clic en Configuración.', 409);
        }

        const resultado = await exclusivo(id, async () => {
            const item = (await db.query('SELECT * FROM obligaciones WHERE id = $1', [id])).rows[0];
            exigir(item, 'Obligación no encontrada.', 404);
            exigir(item.estado === 'pendiente', 'Esta deuda ya no está pendiente.', 409);
            exigir(!item.espera_pago,'Confirmación pendiente. Revisa Salidas bancarias antes de volver a pagar.',409);

            const revision = body.revision;
            if (revision !== undefined && revision !== null) {
                exigir(Number(revision) === Number(item.revision ?? 0), 'La deuda fue modificada. Actualiza la lista antes de pagar.', 409);
            }

            // Referencia estable por deuda y revisión para conciliar todos los intentos.
            const referencia = `CG-DEUDA-${id}-REV-${Number(item.revision ?? 0)}`;
            const monto = Number(item.monto);

            // 1. Reconciliación previa: si un intento anterior sufrió timeout pero SÍ se cobró en MP, no vuelve a cobrar
            let pago = await mp.buscarPagoAprobadoPorReferencia({
                accessToken: creds.accessToken,
                referencia
            });

            let tokenEfectivo = body.token;
            if (!pago && esUnClic) {
                const freshToken = await mp.crearCardTokenDesdeServidor({
                    publicKey: creds.publicKey,
                    cardId: tarjetaGuardada.cardId,
                    securityCode: cvvUnClic,
                    deviceSessionId: body.deviceSessionId
                });
                tokenEfectivo = freshToken.id;
            }

            // La reserva en BD protege incluso si el servidor reinicia entre la orden y el PDF.
            const espera={tipo:'tarjeta',inicio:Date.now(),referencia,comercio:creds.comercio?.id||'prueba',consultas:0};
            exigir(await db.cambiarEspera(id,item.revision??0,null,espera),'Otra operación cambió esta deuda. Revisa Salidas bancarias.',409);
            try {
                if (!pago) pago = await mp.pagarOrden({
                    accessToken: creds.accessToken,
                    referencia,
                    monto,
                    medio: 'tarjeta',
                    token: tokenEfectivo,
                    customerId: usarGuardada ? tarjetaGuardada.customerId : undefined,
                    paymentMethodId: usarGuardada ? tarjetaGuardada.paymentMethodId : body.paymentMethodId,
                    paymentTypeId: usarGuardada ? tarjetaGuardada.paymentTypeId : body.paymentTypeId,
                    installments: body.installments || 1,
                    payerEmail: usarGuardada ? tarjetaGuardada.email : (body.payerEmail || config.correoPagador),
                    payerDocType: usarGuardada ? (tarjetaGuardada.payerDocType || 'DNI') : body.payerDocType,
                    payerDocNumber: usarGuardada ? (tarjetaGuardada.payerDocNumber || undefined) : body.payerDocNumber,
                    lastFour: usarGuardada ? tarjetaGuardada.lastFour : body.lastFour,
                    deviceSessionId: body.deviceSessionId,
                    descripcion: item.descripcion,
                    beneficiario: item.beneficiario
                });
                return await finalizarPagoAprobado({ item, pago, referencia, creds, req });
            } catch(error) {
                if(!pago && [400,402].includes(error.estadoHttp)) {
                    await db.cambiarEspera(id,item.revision??0,espera,null);
                    throw error;
                }
                exigir(false,'Confirmación pendiente. No vuelvas a pagar. Consulta Salidas bancarias para verificar sin generar otro cargo.',409);
            }
        });

        res.json(resultado);
    } catch (e) {
        next(e);
    }
});

// Webhook asíncrono server-to-server de Mercado Pago (verifica pago directamente contra la API oficial de MP)
async function webhookHandler(req, res) {
    try {
        const paymentId = req.body?.data?.id || req.query?.['data.id'] || req.query?.id;
        const tipo = req.body?.type || req.query?.topic || req.query?.type || '';
        if (!paymentId || (tipo && !String(tipo).includes('payment') && !String(tipo).includes('order'))) {
            return res.status(200).json({ ok: true, ignorado: true });
        }

        const creds = await leerCredsActivas();
        if (!creds) return res.status(200).json({ ok: true, sin_credenciales: true });

        const pago = await mp.obtenerPagoPorId({ accessToken: creds.accessToken, paymentId });
        if (!pago || !pago.externalReference) {
            return res.status(200).json({ ok: true, no_aprobado: true });
        }

        const match = /^CG-DEUDA-(\d+)-REV-(\d+)$/.exec(String(pago.externalReference));
        if (!match) return res.status(200).json({ ok: true, referencia_ajena: true });

        const deudaId = Number(match[1]);
        const resultado = await exclusivo(deudaId, async () => {
            const item = (await db.query('SELECT * FROM obligaciones WHERE id = $1', [deudaId])).rows[0];
            if (!item || item.estado !== 'pendiente') return;
            return finalizarPagoAprobado({
                item,
                pago,
                referencia: pago.externalReference,
                creds,
                req: { session: { usuario: { username: 'mercadopago-webhook', rol: 'sistema' } } }
            });
        });

        return res.status(200).json({ ok: true, conciliado: Boolean(resultado), deudaId });
    } catch (error) {
        if (error.estadoHttp === 409) return res.status(200).json({ ok: false, conciliado: false });
        return res.status(503).json({ ok: false, reintentar: true });
    }
}

router.use((err, req, res, next) => {
    res.status(err.estadoHttp || 500).json({
        ok: false,
        mensaje: err.estadoHttp ? err.message : 'No se pudo procesar la operación con Mercado Pago.'
    });
});

// Recuperación exclusivamente de lectura en la pasarela. Nunca reenvía una orden.
async function verificarEspera(id,req) {
    return exclusivo(id,async()=>{
        const item=(await db.query('SELECT * FROM obligaciones WHERE id = $1',[id])).rows[0];
        if(!item || item.estado!=='pendiente' || item.espera_pago?.tipo!=='tarjeta') return false;
        const espera=item.espera_pago;
        const creds=await leerCredsActivas();
        exigir(creds && espera.comercio===(creds.comercio?.id||'prueba'),'Revisa la cuenta receptora configurada.',409);
        const referencia=espera.referencia;
        const pago=await mp.buscarPagoAprobadoPorReferencia({accessToken:creds.accessToken,referencia});
        if(pago) {
            await finalizarPagoAprobado({item,pago,referencia,creds,req});
            return true;
        }
        await db.cambiarEspera(id,item.revision??0,espera,{...espera,consultas:espera.consultas+1,ultima:Date.now()});
        return false;
    });
}
router.verificarEspera = verificarEspera;
router.webhookHandler = webhookHandler;
module.exports = router;
