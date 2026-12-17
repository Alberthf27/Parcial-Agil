const Documento = require('../../public/js/documento');
const express = require('express');
const router = express.Router();
const multer = require('multer');
const db = require('../db');
const valid = require('../validacion');
const { exigir } = valid;
const { huella } = require('../comprobantes');
const upload = multer({limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 6, fieldSize: 256 }});

router.use(valid.filtros);
router.param('id', (req, res, next, id) => {
    if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647) {
        return res.status(400).json({ok:false, mensaje:'Identificador inválido.'});
    }
    next();
});

function formatDateISO(val) {
    if (!val) return '';
    if (val instanceof Date) {
        return val.toISOString().split('T')[0];
    }
    return String(val).split('T')[0];
}

// Función auxiliar para calcular el semáforo y días restantes
function enrichObligacionWithSemaforo(rawItem) {
    const fVencStr = formatDateISO(rawItem.fecha_vencimiento);
    const fEmisStr = formatDateISO(rawItem.fecha_emision);
    const fPagoStr = formatDateISO(rawItem.fecha_pago);

    const item = {
        ...rawItem,
        detalles:rawItem.detalles ?? [], revision:rawItem.revision ?? 0,
        proveedor_id: rawItem.proveedor_id ?? null,
        tipo_programacion: rawItem.tipo_programacion || 'unico',
        recurrencia_id: rawItem.recurrencia_id ?? null,
        confirmacion_pasarela: rawItem.confirmacion_pasarela ?? null,
        fecha_vencimiento: fVencStr,
        fecha_emision: fEmisStr,
        fecha_pago: fPagoStr,
        hora_pago: rawItem.hora_pago || null
    };

    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);

    // Parsear fecha vencimiento
    const [y, m, d] = (item.fecha_vencimiento || '').split('-').map(Number);
    const fVenc = new Date(y, m - 1, d);
    fVenc.setHours(0, 0, 0, 0);

    const diffMs = fVenc.getTime() - hoy.getTime();
    const diffDias = Math.round(diffMs / (1000 * 60 * 60 * 24));

    let semaforo = {
        codigo: 'programado',
        color: 'azul',
        etiqueta: 'Programado',
        dias_restantes: diffDias,
        clase_badge: 'bg-blue-100 text-blue-800 border-blue-200',
        alerta_critica: false
    };

    if (item.estado === 'anulado') {
        semaforo = {
            codigo: 'anulado',
            color: 'gris',
            etiqueta: 'Anulado',
            dias_restantes: 0,
            clase_badge: 'bg-slate-200 text-slate-700 border-slate-300',
            alerta_critica: false
        };
    } else if (item.estado === 'pagado') {
        semaforo = {
            codigo: 'pagado',
            color: 'verde',
            etiqueta: 'Pagado',
            dias_restantes: diffDias,
            clase_badge: 'bg-emerald-100 text-emerald-800 border-emerald-300',
            alerta_critica: false
        };
    } else if (diffDias < 0) {
        const diasTarde = Math.abs(diffDias);
        semaforo = {
            codigo: 'vencido',
            color: 'rojo',
            etiqueta: `Vencido (${diasTarde} ${diasTarde === 1 ? 'día' : 'días'})`,
            detalle_tiempo: `${diasTarde} ${diasTarde === 1 ? 'día' : 'días'} de retraso`,
            dias_restantes: diffDias,
            clase_badge: 'bg-red-600 text-white font-bold shadow-sm',
            alerta_critica: true
        };
    } else if (diffDias <= 3) {
        const textoDias = diffDias === 0 ? 'Vence Hoy' : `Quedan ${diffDias} ${diffDias === 1 ? 'día' : 'días'}`;
        semaforo = {
            codigo: 'por_vencer',
            color: 'naranja',
            etiqueta: `Por Vencer (${textoDias})`,
            detalle_tiempo: textoDias,
            dias_restantes: diffDias,
            clase_badge: 'bg-amber-500 text-white font-semibold',
            alerta_critica: true
        };
    }

    return {
        ...item,
        monto: parseFloat(item.monto),
        semaforo
    };
}

// GET /api/obligaciones
// Soporta query params: mes, anio, categoria, estado, q
router.get('/', async (req, res) => {
    try {
        const { mes, anio, categoria, estado, q } = req.query;

        const result = await db.query('SELECT * FROM obligaciones ORDER BY fecha_vencimiento ASC');
        let list = result.rows || [];

        // Filtrar y enriquecer
        const vista = req.query.vista || (estado === 'anulado' && !mes && !anio ? 'periodo' : 'actual');
        const periodo = valid.ahoraPeru().slice(0,7);
        let enriched = list.filter(o => o.estado !== 'pagado').map(enrichObligacionWithSemaforo);
        if (vista === 'actual') {
            if (estado !== 'anulado') enriched = enriched.filter(o => o.estado === 'pendiente');
            const anioRef = anio || periodo.slice(0,4);
            if (mes) {
                const limite = `${anioRef}-${String(mes).padStart(2,'0')}`;
                enriched = enriched.filter(o => o.fecha_vencimiento && o.fecha_vencimiento.slice(0,7) <= limite);
            } else if (anio) {
                enriched = enriched.filter(o => o.fecha_vencimiento && o.fecha_vencimiento.slice(0,4) <= String(anio));
            } else {
                enriched = enriched.filter(o => o.fecha_vencimiento && o.fecha_vencimiento.slice(0,7) <= periodo);
            }
        } else if (vista === 'futuras') {
            if (estado !== 'anulado') enriched = enriched.filter(o => o.estado === 'pendiente');
            enriched = enriched.filter(o => o.fecha_vencimiento && o.fecha_vencimiento.slice(0,7) > periodo);
        } else if (vista === 'emision') {
            const coincide = fecha => fecha && (!mes || +fecha.slice(5,7) === +mes) &&
                (!anio || +fecha.slice(0,4) === +anio);
            enriched = enriched.filter(o => coincide(o.fecha_emision));
        } else {
            const coincide = fecha => fecha && (!mes || +fecha.slice(5,7) === +mes) &&
                (!anio || +fecha.slice(0,4) === +anio);
            enriched = enriched.filter(o => coincide(o.fecha_vencimiento));
        }

        if (categoria && categoria !== 'todas') {
            enriched = enriched.filter(o => o.categoria.toLowerCase() === categoria.toLowerCase());
        }

        if (estado && estado !== 'todos') {
            if (estado === 'vencido') {
                enriched = enriched.filter(o => o.semaforo.codigo === 'vencido');
            } else if (estado === 'por_vencer') {
                enriched = enriched.filter(o => o.semaforo.codigo === 'por_vencer');
            } else if (estado === 'programado') {
                enriched = enriched.filter(o => o.semaforo.codigo === 'programado' && o.estado !== 'pagado' && o.estado !== 'anulado');
            } else if (estado === 'pendiente') {
                enriched = enriched.filter(o => o.estado === 'pendiente');
            } else {
                enriched = enriched.filter(o => o.estado === estado);
            }
        }

        // Búsqueda textual en tiempo real (por descripción, beneficiario o RUC)
        if (q && q.trim() !== '') {
            const queryClean = q.trim().toLowerCase();
            enriched = enriched.filter(o =>
                (o.descripcion || '').toLowerCase().includes(queryClean) ||
                o.detalles.some(d=>d.descripcion.toLowerCase().includes(queryClean)) ||
                (o.beneficiario || '').toLowerCase().includes(queryClean) ||
                (o.ruc_beneficiario || '').toLowerCase().includes(queryClean) ||
                Documento.etiqueta(o).toLowerCase().includes(queryClean) ||
                (o.tipo_comprobante || '').toLowerCase().includes(queryClean) ||
                (o.nro_operacion || '').toLowerCase().includes(queryClean)
            );
        }

        // Orden predeterminado: Vencidos -> Por Vencer (<= 3 días) -> Programados -> Pagados -> Anulados
        const prioridadSemaforo = {
            'vencido': 1,
            'por_vencer': 2,
            'programado': 3,
            'pagado': 4,
            'anulado': 5
        };

        enriched.sort((a, b) => {
            const pA = prioridadSemaforo[a.semaforo.codigo] || 99;
            const pB = prioridadSemaforo[b.semaforo.codigo] || 99;
            if (pA !== pB) return pA - pB;
            return (a.fecha_vencimiento || '').localeCompare(b.fecha_vencimiento || '');
        });

        res.json({
            ok: true,
            total: enriched.length,
            obligaciones: enriched
        });
    } catch (error) {
        console.error('Error en GET /api/obligaciones:', error);
        res.status(500).json({ ok: false, mensaje: 'Error interno al consultar obligaciones.' });
    }
});

// ==========================================
// GET /api/obligaciones/pagadas — Historial de pagos realizados (gerente y asistente)
// ==========================================
router.get('/pagadas', async (req, res) => {
    try {
        const { mes, q } = req.query;
        const result = await db.query('SELECT * FROM obligaciones WHERE estado = $1 ORDER BY fecha_pago DESC, id DESC', ['pagado']);
        let list = result.rows.map(o => ({
            id: o.id,
            beneficiario: o.beneficiario,
            ruc_beneficiario: o.ruc_beneficiario || '',
            descripcion: o.descripcion,
            categoria: o.categoria,
            monto: Number(o.monto || 0),
            fecha_vencimiento: o.fecha_vencimiento instanceof Date ? o.fecha_vencimiento.toISOString().slice(0, 10) : (o.fecha_vencimiento || ''),
            fecha_pago: o.fecha_pago instanceof Date ? o.fecha_pago.toISOString().slice(0, 10) : (o.fecha_pago || ''),
            hora_pago: o.hora_pago || '',
            nro_operacion: o.nro_operacion || '',
            metodo_pago: o.metodo_pago || '',
            comprobante_url: o.comprobante_url || `/api/obligaciones/${o.id}/comprobante`,
            confirmacion_pasarela: o.confirmacion_pasarela || null
        }));

        if (mes && /^\d{4}-\d{2}$/.test(String(mes))) {
            list = list.filter(o => o.fecha_pago.startsWith(String(mes)));
        }
        if (q && String(q).trim()) {
            const term = String(q).trim().toLowerCase();
            list = list.filter(o =>
                o.beneficiario.toLowerCase().includes(term) ||
                o.descripcion.toLowerCase().includes(term) ||
                o.ruc_beneficiario.toLowerCase().includes(term) ||
                o.nro_operacion.toLowerCase().includes(term) ||
                o.metodo_pago.toLowerCase().includes(term)
            );
        }

        list.sort((a, b) => (`${b.fecha_pago} ${b.hora_pago}`).localeCompare(`${a.fecha_pago} ${a.hora_pago}`) || b.id - a.id);
        const totalMonto = list.reduce((acc, o) => acc + Math.round(o.monto * 100), 0) / 100;

        res.json({ ok: true, total: list.length, totalMonto, pagos: list });
    } catch (error) {
        console.error('Error en GET /api/obligaciones/pagadas:', error);
        res.status(500).json({ ok: false, mensaje: 'Error interno al consultar historial de pagos.' });
    }
});

const manejar = fn => (req,res,next) => fn(req,res).catch(next);

async function confirmarProveedor(req, res, fila) {
    if (fila.ruc_beneficiario.length !== 11 || req.body.confirmar_razon_social === true) return true;
    const nombres = await db.nombresProveedor(fila.ruc_beneficiario, Number(req.params.id || 0));
    const normalizar = nombre => nombre.normalize('NFC').toUpperCase().replace(/[.\s]+/g, '');
    if (!nombres.length || nombres.some(n => normalizar(n) === normalizar(fila.beneficiario))) return true;
    res.status(409).json({ok:false, confirmar_razon_social:true, proveedor:nombres[0],
        mensaje:'Este RUC ya tiene registrada otra razón social. Verifica el emisor.'});
    return false;
}

const auditoria = require('../auditoria');

router.post('/', manejar(async (req,res) => {
    const filas = valid.obligaciones(req.body);
    if (filas[0].proveedor_id) {
        const prov = await db.obtenerProveedor(filas[0].proveedor_id);
        exigir(prov && prov.activo !== false, 'El proveedor seleccionado no existe o está inactivo.', 400);
    }
    if (!await confirmarProveedor(req,res,filas[0])) return;
    const nuevas = (await db.crear(filas, req.session.usuario.id)).map(enrichObligacionWithSemaforo);
    const hoy = valid.ahoraPeru().slice(0,10);
    const venceHoy = nuevas.find(o => o.fecha_vencimiento === hoy);
    if (venceHoy) {
        const detallePush = `${venceHoy.beneficiario} · ${venceHoy.descripcion} (S/ ${Number(venceHoy.monto).toFixed(2)})`;
        require('../avisos').notificarHoy(detallePush).catch(() => console.warn('No se pudo enviar aviso de vencimiento.'));
    }
    const primera = nuevas[0];
    const esRecurrente = primera.tipo_programacion === 'recurrente';
    const total = (nuevas.reduce((s, o) => s + Math.round(Number(o.monto) * 100), 0) / 100).toFixed(2);
    const accion = esRecurrente ? 'deuda.recurrente' : (nuevas.length > 1 ? 'prestamo.creado' : 'deuda.creada');
    await auditoria.registrar(
        req,
        accion,
        esRecurrente
            ? `${primera.beneficiario} · ${primera.descripcion} · ${nuevas.length} periodos (${primera.recurrencia_id})`
            : nuevas.length > 1
            ? `${primera.beneficiario} · ${nuevas.length} cuotas por un total de S/ ${total}`
            : `${primera.beneficiario} · ${primera.descripcion} · S/ ${Number(primera.monto).toFixed(2)}`
    );
    res.status(201).json({ok:true, mensaje: esRecurrente ? `${nuevas.length} cuotas recurrentes programadas.`
        : nuevas.length > 1 ? `${nuevas.length} cuotas registradas por un total de S/ ${total}.` : 'Registro completado.',
        ...(nuevas.length === 1 ? {obligacion:nuevas[0]} : {obligaciones:nuevas})});
}));

// POST /api/obligaciones/importar — Importación masiva atómica desde Excel / CSV / Matriz
router.post('/importar', manejar(async (req, res) => {
    const registros = req.body?.registros;
    exigir(Array.isArray(registros) && registros.length > 0, 'Envía al menos una obligación para importar.');
    exigir(registros.length <= 500, 'Puedes importar hasta 500 obligaciones por lote.');

    const hoy = valid.ahoraPeru().slice(0, 10);
    const filasValidadas = [];
    for (let i = 0; i < registros.length; i++) {
        const raw = registros[i] || {};
        const vence = String(raw.fecha_vencimiento || '').trim();
        let emision = String(raw.fecha_emision || '').trim();
        if (!emision && vence) {
            emision = vence <= hoy ? vence : hoy;
        }
        if (emision && vence && emision > vence) {
            emision = vence <= hoy ? vence : hoy;
        }
        try {
            const catItem = raw.categoria || 'proveedores';
            const rawCuota = typeof raw.cuota_info === 'string' ? raw.cuota_info.trim() : '';
            const mCuota = /^(?:cuota )?(\d{1,3})(?: de |\/)(\d{1,3})$/i.exec(rawCuota);
            const cuotaValida = (catItem === 'prestamo' && mCuota && +mCuota[1] > 0 && +mCuota[1] <= +mCuota[2])
                ? rawCuota
                : null;
            const lista = valid.obligaciones({
                categoria: catItem,
                tipo_comprobante: raw.tipo_comprobante || 'Recibo Servicios Públicos',
                descripcion: raw.descripcion,
                beneficiario: raw.beneficiario,
                ruc_beneficiario: raw.ruc_beneficiario,
                proveedor_id: raw.proveedor_id || null,
                monto: raw.monto,
                fecha_emision: emision,
                fecha_vencimiento: vence,
                cuota_info: cuotaValida,
                serie: raw.serie || null,
                numero: raw.numero || null,
                tipo_programacion: 'unico'
            });
            filasValidadas.push(...lista);
        } catch (err) {
            exigir(false, `Registro #${i + 1} (${String(raw.descripcion || 'sin concepto').slice(0, 40)}): ${err.message}`, 400);
        }
    }

    const creadas = (await db.crear(filasValidadas, req.session.usuario.id)).map(enrichObligacionWithSemaforo);
    const totalImporte = creadas.reduce((acc, o) => acc + Number(o.monto || 0), 0);

    const venceHoy = creadas.find(o => o.fecha_vencimiento === hoy);
    if (venceHoy) {
        const detallePush = `${venceHoy.beneficiario} · ${venceHoy.descripcion} (S/ ${Number(venceHoy.monto).toFixed(2)})`;
        require('../avisos').notificarHoy(detallePush).catch(() => console.warn('No se pudo enviar aviso de vencimiento.'));
    }

    await auditoria.registrar(
        req,
        'deuda.importada',
        `Importación Excel/CSV · ${creadas.length} obligaciones · Total S/ ${totalImporte.toFixed(2)}`
    );

    res.status(201).json({
        ok: true,
        total: creadas.length,
        monto_total: Math.round(totalImporte * 100) / 100,
        mensaje: `Se importaron ${creadas.length} obligaciones (S/ ${totalImporte.toFixed(2)}).`,
        obligaciones: creadas
    });
}));

router.get('/:id/comprobante', manejar(async (req,res) => {
    const archivo = await db.comprobante(Number(req.params.id));
    exigir(archivo, 'Comprobante no encontrado.', 404);
    res.set({'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store'})
        .type(archivo.tipo).send(Buffer.from(archivo.base64, 'base64'));
}));

async function modificar(req,res,cambios,archivo) {
    const row = await db.actualizar(Number(req.params.id), cambios, archivo, req.revision);
    exigir(row, 'La deuda cambió. Actualiza la lista y revisa los datos antes de continuar.', 409);
    const item = enrichObligacionWithSemaforo(row);
    if (item.estado === 'pendiente' && item.fecha_vencimiento === valid.ahoraPeru().slice(0,10)) {
        const detallePush = `${item.beneficiario} · ${item.descripcion} (S/ ${Number(item.monto).toFixed(2)})`;
        require('../avisos').notificarHoy(detallePush).catch(() => console.warn('No se pudo enviar aviso de vencimiento.'));
    }
    const accion = cambios.estado === 'pagado' ? 'pago.voucher'
        : cambios.estado === 'anulado' ? 'deuda.anulada'
        : 'deuda.editada';
    const detalle = cambios.estado === 'pagado'
        ? `${item.beneficiario} · S/ ${Number(item.monto).toFixed(2)} · Op. ${item.nro_operacion || 'S/N'}`
        : cambios.estado === 'anulado'
        ? `${item.beneficiario} · ${item.descripcion} · Motivo: ${item.motivo_anulacion || '—'}`
        : `${item.beneficiario} · ${item.descripcion} · S/ ${Number(item.monto).toFixed(2)}`;
    await auditoria.registrar(req, accion, detalle);
    res.json({ok:true, obligacion:item});
}

async function pendiente(req) {
    const row = (await db.query('SELECT * FROM obligaciones WHERE id = $1',[Number(req.params.id)])).rows[0];
    exigir(row, 'Obligación no encontrada.', 404);
    exigir(row.estado === 'pendiente', 'Solo puedes modificar obligaciones pendientes.', 409);
    req.revision = row.revision ?? 0;
    if (req.body.revision !== undefined) {
        exigir(String(req.body.revision) === String(req.revision), 'La deuda cambió. Actualiza la lista y revisa los datos.',409);
    }
    return enrichObligacionWithSemaforo(row);
}

router.put('/:id', manejar(async (req,res) => {
    const item = await pendiente(req);
    const fila = valid.obligaciones(req.body,item)[0];
    if (!await confirmarProveedor(req,res,fila)) return;
    return modificar(req,res,fila);
}));

router.post('/:id/anular', manejar(async (req,res) => {
    await pendiente(req);
    return modificar(req,res,{estado:'anulado', motivo_anulacion:valid.texto(req.body.motivo,'El motivo',5,255)});
}));

router.delete('/:id', (req,res) => res.status(405).json({ok:false, mensaje:'Usa Anular e indica el motivo.'}));

router.post('/:id/pagar', upload.single('comprobante'), manejar(async (req,res) => {
    const item = await pendiente(req);
    valid.pago(req.body,item);
    const hash = await huella(req.file);
    const {fecha_pago,hora_pago,nro_operacion,metodo_pago} = req.body;
    const tipo = req.file.mimetype;
    return modificar(req,res, {
        estado:'pagado', fecha_pago, hora_pago, nro_operacion, metodo_pago,
        comprobante_url:'/api/obligaciones/'+item.id+'/comprobante', comprobante_tipo:tipo
    }, {huella:hash, base64:req.file.buffer.toString('base64'), tipo});
}));

router.use((error,req,res,next) => {
    if (error instanceof multer.MulterError) return res.status(400).json({ok:false,
        mensaje:'Adjunta un único comprobante de hasta 10 MB y revisa los campos.'});
    if (error.estadoHttp) return res.status(error.estadoHttp).json({ok:false, mensaje:error.message});
    if (error.code === '23505') {
        const mensajes = {
            documento_unico:'Ya existe un comprobante con el mismo RUC, tipo, serie y número. Revisa el registro original.',
            compromiso_sin_numero_unico:'Ya existe una obligación con el mismo documento, concepto, importe y vencimiento.',
            pago_operacion_unica:'El número de operación ya fue utilizado en otro pago.',
            comprobantes_huella_key:'El comprobante ya fue utilizado en otro pago.'
        };
        return res.status(409).json({ok:false, mensaje:mensajes[error.constraint] || 'Registro duplicado.'});
    }
    console.error('Error de obligaciones', error.code || error.name);
    res.status(500).json({ok:false, mensaje:'No se pudo procesar la obligación.'});
});
module.exports = router;
