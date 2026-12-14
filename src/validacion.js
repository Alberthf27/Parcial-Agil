const Documento = require('../public/js/documento');
const categorias = ['servicio', 'impuesto', 'proveedores', 'prestamo'];
const tipos = ['Factura Electrónica', 'Recibo por Honorarios', 'Recibo Servicios Públicos',
    'Declaración Jurada PDT', 'Liquidación de Crédito', 'Boleta de Venta', 'Cronograma Bancario'];
const metodos = ['Transferencia Bancaria', 'Yape / Plin', 'Depósito en Cuenta',
    'Tarjeta de Débito/Crédito', 'Cheque de Gerencia', 'Efectivo'];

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

// Perú mantiene UTC-5 todo el año.
function ahoraPeru() {
    return new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 16);
}

function filtros(req, res, next) {
    const { mes, anio, categoria, estado, q } = req.query;
    if (Object.values(req.query).some(v => typeof v !== 'string') ||
        (req.query.vista !== undefined && !['actual','periodo','emision'].includes(req.query.vista)) ||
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
    exigir(typeof doc === 'string' && /^(?:\d{8}|(?:10|15|17|20)\d{9})$/.test(doc) && !/^0+$/.test(doc),
        'Ingresa un DNI de 8 dígitos o un RUC de 11 con prefijo 10, 15, 17 o 20.');
    const identidad = Documento.validar(tipo, doc, body.serie, body.numero);
    exigir(!identidad.error, identidad.error);
    exigir(!identidad.serie || !body.generar_cuotas, 'Usa Liquidación de Crédito para generar un cronograma.');
    exigir(decimal(monto) && Number(monto) > 0, 'Monto positivo obligatorio con máximo dos decimales.');
    const detalles = validarDetalles(body.detalles === undefined ? anterior?.detalles ?? [] : body.detalles, categoria, monto);
    const hoy = ahoraPeru().slice(0, 10);
    exigir(fecha(emision) && fecha(vence) && emision <= hoy && vence >= emision,
        'Revisa las fechas (2020 a 2035). La emisión no puede ser futura ni posterior al vencimiento.');
    if (anterior) exigir(emision === anterior.fecha_emision, 'La fecha de emisión es inmutable.');

    const auto = body.generar_cuotas ?? false;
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
        const m = typeof cuota === 'string' && /^(?:cuota )?(\d{1,3})(?: de |\/)(\d{1,3})$/i.exec(cuota);
        exigir(categoria === 'prestamo' && m && +m[1] > 0 && +m[1] <= +m[2], 'Cuota inválida. Ejemplo válido: Cuota 2 de 12.');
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
module.exports = { exigir, texto, filtros, obligaciones, pago, ahoraPeru };
