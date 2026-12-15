const crypto = require('node:crypto');
const Documento = require('../public/js/documento');
const categorias = ['servicio', 'impuesto', 'proveedores', 'prestamo'];
const tipos = ['Factura Electrónica', 'Recibo por Honorarios', 'Recibo Servicios Públicos',
    'Declaración Jurada PDT', 'Liquidación de Crédito', 'Boleta de Venta', 'Cronograma Bancario'];
const metodos = ['Transferencia Bancaria', 'Yape / Plin', 'Depósito en Cuenta',
    'Tarjeta de Débito/Crédito', 'Cheque de Gerencia', 'Efectivo'];
const frecuencias = { mensual: 1, bimestral: 2, trimestral: 3 };

function exigir(condicion, mensaje, status = 400) {
    if (!condicion) throw Object.assign(new Error(mensaje), { estadoHttp: status });
}

function texto(valor, campo, min, max) {
    const s = typeof valor === 'string' ? valor.trim().normalize('NFC') : '';
    exigir(s.length >= min && s.length <= max && /\p{L}/u.test(s) &&
        /^[\p{L}\p{M}\d .,'’&()#°º:/%+_-]+$/u.test(s) && !/^[+\-]/.test(s),
        campo + ' debe incluir letras, sin caracteres inválidos, entre ' + min + ' y ' + max + ' caracteres.');
    return s.replace(/ +/g, ' ');
}

function fecha(s) {
    return typeof s === 'string' && /^20(2\d|3[0-5])-\d{2}-\d{2}$/.test(s) &&
        Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}

function sumarMeses(fechaIso, mesesSumar) {
    const [y, m, d] = fechaIso.split('-').map(Number);
    const base = new Date(Date.UTC(y, (m - 1) + mesesSumar, 1));
    const ty = base.getUTCFullYear();
    const tm = base.getUTCMonth();
    const ultimoDia = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
    return new Date(Date.UTC(ty, tm, Math.min(d, ultimoDia))).toISOString().slice(0, 10);
}

function validarRucSunat(ruc) {
    if (typeof ruc !== 'string' || !/^(10|15|16|17|20)\d{9}$/.test(ruc)) return false;
    const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    let suma = 0;
    for (let i = 0; i < 10; i++) suma += Number(ruc[i]) * pesos[i];
    const verificador = (11 - (suma % 11)) % 10;
    return Number(ruc[10]) === verificador;
}

function proveedor(body) {
    exigir(body && typeof body === 'object', 'Datos de proveedor inválidos.');
    const ruc = String(body.ruc || '').trim();
    const esDniValido = /^\d{8}$/.test(ruc) && !/^0+$/.test(ruc);
    exigir(esDniValido || validarRucSunat(ruc), 'Documento inválido. Ingresa un DNI (8 dígitos) o un RUC SUNAT válido (11 dígitos con dígito verificador).');
    const razon_social = texto(body.razon_social, 'La razón social o nombre', 2, 150);

    const nombreComRaw = typeof body.nombre_comercial === 'string' ? body.nombre_comercial.trim() : '';
    const nombre_comercial = nombreComRaw ? texto(nombreComRaw, 'El nombre comercial', 2, 150) : null;

    const correoRaw = typeof body.correo === 'string' ? body.correo.trim() : '';
    if (correoRaw) {
        exigir(correoRaw.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correoRaw), 'Correo de proveedor inválido.');
    }
    const correo = correoRaw || null;

    const telRaw = typeof body.telefono === 'string' ? body.telefono.trim() : '';
    if (telRaw) {
        const soloDigTel = telRaw.replace(/\D/g, '');
        exigir(
            telRaw.length <= 30 && /^[\d +()\-]+$/.test(telRaw) &&
            soloDigTel.length >= 7 && soloDigTel.length <= 15 && !/^0+$/.test(soloDigTel),
            'Teléfono inválido. Ingresa un número real de 7 a 15 dígitos (ej. 988940558).'
        );
    }
    const telefono = telRaw || null;

    const bancoRaw = typeof body.banco === 'string' ? body.banco.trim() : '';
    if (bancoRaw) {
        exigir(bancoRaw.length >= 2 && bancoRaw.length <= 80 && !/[<>]/.test(bancoRaw), 'Nombre de banco inválido.');
    }
    const banco = bancoRaw || null;

    const ctaRaw = typeof body.numero_cuenta === 'string' ? body.numero_cuenta.trim() : '';
    if (ctaRaw) {
        const digCta = ctaRaw.replace(/\D/g, '');
        exigir(ctaRaw.length <= 40 && /^[\d\- ]+$/.test(ctaRaw) && digCta.length >= 8 && digCta.length <= 24 && !/^0+$/.test(digCta),
            'Número de cuenta inválido. Debe contener solo números o guiones (8 a 24 dígitos).');
    }
    const numero_cuenta = ctaRaw || null;

    const cciRaw = typeof body.cci === 'string' ? body.cci.replace(/[\s\-]/g, '').trim() : '';
    if (cciRaw) {
        exigir(/^\d{20}$/.test(cciRaw) && !/^0+$/.test(cciRaw), 'El CCI debe tener exactamente 20 dígitos numéricos válidos.');
    }
    let cci = cciRaw || null;

    const refRaw = typeof body.codigo_pago_referencia === 'string' ? body.codigo_pago_referencia.trim() : '';
    if (refRaw) {
        exigir(refRaw.length <= 60 && /^[A-Za-z0-9 ._\-/]+$/.test(refRaw), 'Código de pago / referencia inválido.');
    }
    let codigo_pago_referencia = refRaw || null;

    const TIPOS_METODO = new Set(['cuenta_bancaria', 'yape', 'plin', 'codigo_pago', 'otro']);
    const metodos_pago = [];
    const vistos = new Set();
    if (Array.isArray(body.metodos_pago)) {
        exigir(body.metodos_pago.length <= 10, 'Puedes registrar hasta 10 métodos de pago por proveedor.');
        for (const m of body.metodos_pago) {
            if (!m || typeof m !== 'object') continue;
            const tipo = TIPOS_METODO.has(m.tipo) ? m.tipo : 'cuenta_bancaria';
            const entidad = typeof m.banco === 'string' ? m.banco.trim().slice(0, 80) : '';
            const num = typeof m.numero === 'string' ? m.numero.trim().slice(0, 60) : '';
            const mCci = typeof m.cci === 'string' ? m.cci.replace(/[\s\-]/g, '').trim() : '';
            if (!entidad && !num && !mCci) continue;
            exigir(!/[<>]/.test(entidad) && !/[<>]/.test(num), 'Caracteres inválidos en método de pago.');

            if (tipo === 'yape' || tipo === 'plin') {
                const cel = num.replace(/\D/g, '');
                exigir(/^9\d{8}$/.test(cel), `${tipo === 'yape' ? 'Yape' : 'Plin'} requiere un celular peruano válido de 9 dígitos (empieza con 9).`);
                const clave = `${tipo}:${cel}`;
                exigir(!vistos.has(clave), `El número de ${tipo === 'yape' ? 'Yape' : 'Plin'} ${cel} está repetido.`);
                vistos.add(clave);
                metodos_pago.push({ tipo, banco: null, numero: cel, cci: null });
                continue;
            }

            if (tipo === 'cuenta_bancaria') {
                exigir(entidad.length >= 2, 'Indica el nombre del banco en cada cuenta bancaria (ej. BCP, BBVA, Interbank).');
                exigir(Boolean(num || mCci), `Ingresa el número de cuenta o CCI para ${entidad}.`);
                if (num) {
                    const dig = num.replace(/\D/g, '');
                    exigir(/^[\d\- ]+$/.test(num) && dig.length >= 8 && dig.length <= 24 && !/^0+$/.test(dig),
                        `Número de cuenta inválido en ${entidad} (usa solo dígitos o guiones, entre 8 y 24 dígitos).`);
                }
                if (mCci) {
                    exigir(/^\d{20}$/.test(mCci) && !/^0+$/.test(mCci), `El CCI en ${entidad} debe tener exactamente 20 dígitos válidos.`);
                }
                const clave = `cta:${(num || mCci).replace(/\D/g, '')}`;
                exigir(!vistos.has(clave), `La cuenta ${num || mCci} está repetida en este proveedor.`);
                vistos.add(clave);
                metodos_pago.push({ tipo, banco: entidad, numero: num || null, cci: mCci || null });
                continue;
            }

            if (tipo === 'codigo_pago') {
                exigir(num.length >= 3 && /^[A-Za-z0-9 ._\-/]+$/.test(num), 'Código de pago inválido (mínimo 3 caracteres alfanuméricos).');
                const clave = `cod:${num.toUpperCase()}`;
                exigir(!vistos.has(clave), `El código de pago ${num} está repetido.`);
                vistos.add(clave);
                metodos_pago.push({ tipo, banco: entidad || null, numero: num, cci: null });
                continue;
            }

            if (mCci) exigir(/^\d{20}$/.test(mCci) && !/^0+$/.test(mCci), 'El CCI debe tener exactamente 20 dígitos numéricos válidos.');
            metodos_pago.push({ tipo, banco: entidad || null, numero: num || null, cci: mCci || null });
        }
    }

    let bancoFinal = banco;
    let cuentaFinal = numero_cuenta;
    if (!metodos_pago.length && (bancoFinal || cuentaFinal || cci || codigo_pago_referencia)) {
        metodos_pago.push({
            tipo: bancoFinal || cuentaFinal || cci ? 'cuenta_bancaria' : 'codigo_pago',
            banco: bancoFinal,
            numero: cuentaFinal || codigo_pago_referencia,
            cci
        });
    } else if (metodos_pago.length) {
        const primeroBanco = metodos_pago.find(m => m.tipo === 'cuenta_bancaria') || metodos_pago[0];
        if (!bancoFinal && primeroBanco.banco) bancoFinal = primeroBanco.banco;
        if (!cuentaFinal && primeroBanco.numero) cuentaFinal = primeroBanco.numero;
        if (!cci && primeroBanco.cci) cci = primeroBanco.cci;
        const primeroCod = metodos_pago.find(m => m.tipo === 'codigo_pago');
        if (!codigo_pago_referencia && primeroCod?.numero) codigo_pago_referencia = primeroCod.numero;
    }

    return {
        ruc,
        razon_social,
        nombre_comercial,
        correo,
        telefono,
        banco: bancoFinal,
        numero_cuenta: cuentaFinal,
        cci,
        codigo_pago_referencia,
        metodos_pago
    };
}

// Perú mantiene UTC-5 todo el año.
function ahoraPeru() {
    return new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 16);
}

function filtros(req, res, next) {
    const { mes, anio, categoria, estado, q } = req.query;
    if (Object.values(req.query).some(v => typeof v !== 'string') ||
        (req.query.vista !== undefined && !['actual','periodo','emision','futuras'].includes(req.query.vista)) ||
        (mes !== undefined && !/^(0?[1-9]|1[0-2])$/.test(mes)) ||
        (anio !== undefined && !/^20(2\d|3[0-5])$/.test(anio)) ||
        (categoria !== undefined && ![...categorias, 'todas'].includes(categoria)) ||
        (estado !== undefined && !['todos','pendiente','vencido','por_vencer','programado','pagado','anulado'].includes(estado)) ||
        q?.length > 255) return res.status(400).json({ok:false, mensaje:'Filtros inválidos. Revisa el periodo, categoría y estado.'});
    const periodo = ahoraPeru().slice(0,7);
    const historico = req.baseUrl === '/api/dashboard' || estado === 'pagado';
    if (req.path === '/kpis' && mes && !anio && +mes > +periodo.slice(5)) {
        return res.status(400).json({ok:false, mensaje:'Periodo futuro.'});
    }
    if (historico && anio && (anio > periodo.slice(0,4) ||
        (mes && anio + '-' + mes.padStart(2,'0') > periodo))) {
        return res.status(400).json({ok:false, mensaje:'No puedes consultar pagos de un periodo futuro.'});
    }
    next();
}

function decimal(v) {
    return ['number','string'].includes(typeof v) && /^\d{1,10}(\.\d{1,2})?$/.test(String(v));
}

function validarDetalles(filas, categoria, monto) {
    exigir(Array.isArray(filas) && filas.length <= 100, 'Ingresa como máximo 100 detalles por comprobante.');
    if (!filas.length) return [];
    exigir(['servicio','proveedores'].includes(categoria), 'El desglose solo aplica a servicios y proveedores.');
    let suma = 0;
    const detalles = filas.map((fila,i) => {
        const campo = 'Detalle ' + (i+1);
        const descripcion = texto(fila?.descripcion, campo, 1, 120);
        const {cantidad, precio} = fila;
        const importe = Documento.subtotal(cantidad, precio);
        exigir(Number.isInteger(cantidad) && decimal(precio) && importe !== null,
            campo + ' requiere cantidad entera positiva y precio positivo con hasta dos decimales.');
        suma += importe;
        return {descripcion, cantidad, precio:Number(precio)};
    });
    exigir(suma === Math.round(Number(monto)*100), 'El monto debe coincidir con la suma del desglose.');
    return detalles;
}

function obligaciones(body, anterior) {
    const {categoria, fecha_emision: emision, fecha_vencimiento: vence, monto, ruc_beneficiario: doc} = body;
    const tipo = anterior?.tipo_comprobante ?? body.tipo_comprobante ?? 'Factura Electrónica';
    exigir(categorias.includes(categoria) && tipos.includes(tipo), 'Categoría o tipo de comprobante inválido.');
    const descripcion = texto(body.descripcion, 'El concepto', 3, 255);
    const beneficiario = texto(body.beneficiario, 'El beneficiario', 2, 150);
    exigir(typeof doc === 'string' && /^(?:\d{8}|(?:10|15|16|17|20)\d{9})$/.test(doc) && !/^0+$/.test(doc),
        'Ingresa un DNI de 8 dígitos o un RUC de 11 con prefijo 10, 15, 16, 17 o 20.');

    const tipoProg = anterior ? (anterior.tipo_programacion || 'unico') : (body.tipo_programacion || 'unico');
    exigir(['unico', 'recurrente'].includes(tipoProg), 'Tipo de programación inválido (usa unico o recurrente).');
    const esRecurrente = !anterior && tipoProg === 'recurrente';

    let proveedorId = anterior ? (anterior.proveedor_id ?? null) : null;
    if (body.proveedor_id !== undefined && body.proveedor_id !== null && body.proveedor_id !== '') {
        const pid = Number(body.proveedor_id);
        exigir(Number.isSafeInteger(pid) && pid > 0, 'Identificador de proveedor inválido.');
        proveedorId = pid;
    } else if (body.proveedor_id === null || body.proveedor_id === '') {
        proveedorId = null;
    }

    const tieneSerieONum = (body.serie != null && String(body.serie).trim() !== '') ||
        (body.numero != null && String(body.numero).trim() !== '');
    let identidad;
    if (esRecurrente && Documento.numerado(tipo) && !tieneSerieONum) {
        identidad = { serie: null, numero: null };
    } else {
        identidad = Documento.validar(tipo, doc, body.serie, body.numero);
        exigir(!identidad.error, identidad.error);
    }

    exigir(!identidad.serie || !body.generar_cuotas, 'Usa Liquidación de Crédito para generar un cronograma.');
    exigir(decimal(monto) && Number(monto) > 0, 'Monto positivo obligatorio con máximo dos decimales.');
    const detalles = validarDetalles(body.detalles === undefined ? anterior?.detalles ?? [] : body.detalles, categoria, monto);
    const hoy = ahoraPeru().slice(0, 10);
    exigir(fecha(emision) && fecha(vence) && emision <= hoy && vence >= emision,
        'Revisa las fechas (2020 a 2035). La emisión no puede ser futura ni posterior al vencimiento.');
    if (anterior) exigir(emision === anterior.fecha_emision, 'La fecha de emisión es inmutable.');

    const auto = body.generar_cuotas ?? false;
    exigir(!(esRecurrente && auto), 'No puedes combinar programación recurrente con cuotas de préstamo.');

    if (esRecurrente) {
        const frecuencia = String(body.frecuencia || '').trim().toLowerCase();
        const salto = frecuencias[frecuencia];
        exigir(Boolean(salto), 'Frecuencia inválida. Usa mensual, bimestral o trimestral.');
        const periodos = Number(body.cantidad_periodos);
        exigir(Number.isInteger(periodos) && periodos >= 2 && periodos <= 12, 'La cantidad de periodos debe ser un entero entre 2 y 12.');
        const recurrenciaId = 'REC-' + crypto.randomUUID().slice(0, 12).toUpperCase();
        const importePeriodo = Math.round(Number(monto) * 100) / 100;

        return Array.from({ length: periodos }, (_, i) => {
            const offset = i * salto;
            const fechaEmis = offset === 0 ? emision : sumarMeses(emision, offset);
            const fechaVenc = offset === 0 ? vence : sumarMeses(vence, offset);
            exigir(fecha(fechaEmis) && fecha(fechaVenc), 'Alguna cuota recurrente supera el rango de años permitido (2020-2035).');
            const etiqueta = `Recurrente ${i + 1} de ${periodos}`;
            const docCuota = i === 0 ? identidad : { serie: null, numero: null };
            return {
                ...docCuota,
                detalles,
                categoria,
                tipo_comprobante: tipo,
                descripcion,
                beneficiario,
                ruc_beneficiario: doc,
                proveedor_id: proveedorId,
                tipo_programacion: 'recurrente',
                recurrencia_id: recurrenciaId,
                monto: importePeriodo,
                fecha_emision: fechaEmis,
                fecha_vencimiento: fechaVenc,
                cuota_info: etiqueta
            };
        });
    }

    const tasa = body.tasa_interes ?? 0;
    const tipoInteres = body.tipo_interes ?? 'simple';
    exigir(['simple', 'compuesto'].includes(tipoInteres), 'Tipo de interés inválido (usa simple o compuesto).');
    exigir(typeof auto === 'boolean' && decimal(tasa) && Number(tasa) <= 100 &&
        ((!auto && !Number(tasa)) || (categoria === 'prestamo' && !anterior)), 'Interés o modalidad inválida.');
    const n = auto ? body.num_cuotas : 1;
    exigir(!auto || (Number.isInteger(n) && n >= 2 && n <= 60), 'Usa entre 2 y 60 cuotas.');
    exigir(body.cuota_info == null || typeof body.cuota_info === 'string', 'Cuota inválida.');
    const cuota = body.cuota_info || null;
    if (cuota !== null) {
        const esEtiquetaRec = anterior?.tipo_programacion === 'recurrente' && /^Recurrente \d{1,2} de \d{1,2}$/.test(cuota);
        const m = typeof cuota === 'string' && /^(?:cuota )?(\d{1,3})(?: de |\/)(\d{1,3})$/i.exec(cuota);
        exigir(esEtiquetaRec || (categoria === 'prestamo' && m && +m[1] > 0 && +m[1] <= +m[2]),
            'Cuota inválida. Ejemplo válido: Cuota 2 de 12.');
    }
    const capital = Math.round(Number(monto) * 100);
    let total;
    if (tipoInteres === 'compuesto' && Number(tasa) > 0) {
        const i = Number(tasa) / 100;
        if (n > 1) {
            const factor = Math.pow(1 + i, n);
            const cuotaExacta = capital * (i * factor) / (factor - 1);
            total = Math.round(cuotaExacta * n);
        } else {
            total = Math.round(capital * (1 + i));
        }
    } else {
        total = capital + Math.round(capital * Number(tasa) / 100);
    }
    exigir(total >= n && total <= 999999999999, 'El total excede el límite o no alcanza para todas las cuotas.');
    const [y, mes, dia] = emision.split('-').map(Number);
    return Array.from({length:n}, (_, i) => {
        const limite = new Date(Date.UTC(y, mes+i+1, 0)).getUTCDate();
        const fechaCuota = auto ? new Date(Date.UTC(y, mes+i, Math.min(dia, limite))).toISOString().slice(0,10) : vence;
        const etiqueta = auto ? 'Cuota ' + (i+1) + ' de ' + n : cuota;
        const sufijoInteres = Number(tasa) ? (tipoInteres === 'compuesto' ? 'TEM ' + tasa + '% comp.' : 'Int. ' + tasa + '%') : '';
        const extra = [auto && etiqueta, sufijoInteres].filter(Boolean).join(' ');
        const concepto = descripcion + (extra ? ' (' + extra + ')' : '');
        exigir(fecha(fechaCuota) && concepto.length <= 255, 'La cuota supera 2035 o el concepto es demasiado largo.');
        const centimos = Math.floor(total / n) + (i < total % n ? 1 : 0);
        return {...identidad, detalles, categoria, tipo_comprobante:tipo, descripcion:concepto, beneficiario, ruc_beneficiario:doc,
            proveedor_id: proveedorId, tipo_programacion: tipoProg, recurrencia_id: anterior?.recurrencia_id ?? null,
            monto:centimos/100, fecha_emision:emision, fecha_vencimiento:fechaCuota, cuota_info:etiqueta};
    });
}

function pago(body, item) {
    const {nro_operacion: op, fecha_pago: dia, hora_pago: hora, metodo_pago: metodo} = body;
    exigir(typeof op === 'string' && /^\d{4,12}$/.test(op) && Number(op)>0, 'Operación inválida. Usa de 4 a 12 dígitos con al menos uno distinto de cero.');
    exigir(metodos.includes(metodo) && body.declaracion === 'true', 'Selecciona un método válido y confirma la declaración.');
    const ahora = ahoraPeru();
    exigir(fecha(dia) && dia >= item.fecha_emision && typeof hora === 'string' &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(hora) && dia+'T'+hora <= ahora,
        'Fecha u hora de pago inválida. No se admite un pago futuro ni anterior a la emisión.');
}
module.exports = { exigir, texto, filtros, obligaciones, pago, ahoraPeru, validarRucSunat, proveedor, sumarMeses };
