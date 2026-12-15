const PDF = require('pdfkit');
const mail = require('nodemailer');
const db = require('./db');
const {ahoraPeru, exigir} = require('./validacion');
const Documento = require('../public/js/documento');

const fecha = d => d instanceof Date ? d.toISOString().slice(0,10) : d;
const soles = centimos => 'S/ ' + (centimos/100).toFixed(2);
const suma = filas => filas.reduce((total,o) => total + Math.round(Number(o.monto)*100),0);

function mesRelativo(periodo, desplazamiento) {
    const [y,m] = periodo.split('-').map(Number);
    return new Date(Date.UTC(y,m-1+desplazamiento,1)).toISOString().slice(0,7);
}

async function deudas() {
    const {rows} = await db.query('SELECT * FROM obligaciones ORDER BY fecha_vencimiento ASC');
    return rows.filter(o => o.estado !== 'anulado').map(o => ({...o,
        fecha_vencimiento:fecha(o.fecha_vencimiento), fecha_pago:fecha(o.fecha_pago)}))
        .sort((a,b)=>a.fecha_vencimiento.localeCompare(b.fecha_vencimiento));
}

function anual(filas, actual = ahoraPeru().slice(0,7)) {
    return Array.from({length:12}, (_,i) => {
        const mes = mesRelativo(actual,i-11);
        const grupo = filas.filter(o => o.estado !== 'anulado' && o.fecha_vencimiento.startsWith(mes));
        const pendientes = grupo.filter(o => o.estado === 'pendiente');
        return {mes,total:suma(grupo)/100, saldo:suma(pendientes)/100,
            pendientes:pendientes.map(o => ({id:o.id,fecha:o.fecha_vencimiento,concepto:o.descripcion,
                proveedor:o.beneficiario,monto:Number(o.monto),documento:Documento.etiqueta(o),detalles:o.detalles || []}))};
    });
}

function generarPDF(titulo, bloques) {
    return new Promise((resolve,reject) => {
        const doc = new PDF({size:'A4',margin:45,info:{Title:titulo}});
        const partes = [];
        doc.on('data', b=>partes.push(b));
        doc.on('error',reject);
        doc.on('end',()=>resolve(Buffer.concat(partes)));
        const cabecera = () => {
            doc.font('Helvetica-Bold').fontSize(11).fillColor('#087567').text('CASHFLOW GUARD     /     CONTROL DE PAGOS');
            doc.moveDown().fontSize(20).fillColor('#11243b').text(titulo).moveDown();
        };
        doc.on('pageAdded',cabecera);
        cabecera();
        for (const bloque of bloques) {
            if (doc.y > 675) doc.addPage();
            doc.font('Helvetica-Bold').fontSize(13).fillColor('#087567').text(bloque.titulo).moveDown(0.5);
            doc.font('Helvetica').fontSize(10).fillColor('#11243b');
            for (const linea of bloque.lineas) {
                if (doc.y + doc.heightOfString(linea) > 785) {
                    doc.addPage();
                    doc.font('Helvetica').fontSize(10);
                }
                doc.text(linea,{lineGap:2}).moveDown(0.8);
            }
            doc.moveDown();
        }
        doc.end();
    });
}

async function mensual(mes) {
    exigir(typeof mes==='string' && /^20(2\d|3[0-5])-(0[1-9]|1[0-2])$/.test(mes) &&
        mes <= ahoraPeru().slice(0,7),'Periodo inválido o futuro.');
    const filas = await deudas();
    const vencen = filas.filter(o=>o.fecha_vencimiento.startsWith(mes));
    const pagos = filas.filter(o=>o.estado==='pagado' && o.fecha_pago?.startsWith(mes))
        .sort((a,b)=>a.fecha_pago.localeCompare(b.fecha_pago));
    const desglose = o => (o.detalles || []).map(d =>
        '    ' + d.descripcion + '   ·   ' + d.cantidad + ' x ' + soles(Math.round(d.precio*100)) +
        '   =   ' + soles(Documento.subtotal(d.cantidad,d.precio)));
    const detalle = o => [o.beneficiario, Documento.etiqueta(o), o.descripcion, soles(suma([o]))].filter(Boolean).join('  |  ');
    return generarPDF((process.env.PAGOS_DEMO === 'true' ? 'DEMO · ' : '') + 'Reporte mensual · ' + mes, [
        {titulo:'Vencimientos del periodo   '+soles(suma(vencen)),lineas:vencen.length ?
            vencen.flatMap(o=>[o.fecha_vencimiento+' · '+o.estado.toUpperCase()+'   '+detalle(o), ...desglose(o)]) : ['Sin vencimientos.']},
        {titulo:'Pagos registrados en el mes   '+soles(suma(pagos)),lineas:pagos.length ?
            pagos.flatMap(o=>[detalle(o)+'\n'+[o.fecha_pago,o.metodo_pago || 'Método sin registrar','Operación '+(o.nro_operacion || 'sin registrar')].join('  |  '),
                ...(o.fecha_vencimiento.startsWith(mes) ? [] : desglose(o))]) : ['Sin pagos.']},
        {titulo:'Criterio del informe',lineas:['Estado al '+ahoraPeru().slice(0,10)+' (Lima). Los pagos pueden corresponder a deudas de otros meses. Los totales de ambas secciones no se suman.']}
    ]);
}

function smtpEnv() {
    const apiKey = (process.env.BREVO_API_KEY || process.env.RESEND_API_KEY || process.env.EMAIL_API_KEY || '').trim();
    const host = (process.env.SMTP_HOST || '').trim();
    const user = (process.env.SMTP_USER || '').trim();
    const pass = (process.env.SMTP_PASS || '').trim();
    const from = (process.env.SMTP_FROM || '').trim() || (apiKey.startsWith('re_') ? 'onboarding@resend.dev' : user);
    const port = Number(process.env.SMTP_PORT || 587);
    if (apiKey) {
        const provider = apiKey.startsWith('re_') ? 'resend' : 'brevo';
        return { mode: provider, apiKey, host: host || 'smtp.gmail.com', port, user, pass, from: from || user || 'onboarding@resend.dev', origen: 'env' };
    }
    if (!host || !user || !pass || !from) return null;
    return { mode: 'smtp', apiKey: '', host, port, user, pass, from, origen: 'env' };
}

async function obtenerSmtp() {
    const servidor = smtpEnv();
    if (servidor?.apiKey) return servidor;
    const prefs = await db.preferencias('smtp:config');
    const saved = prefs['smtp:config'];
    if (saved && typeof saved === 'object') {
        const apiKey = String(saved.apiKey || '').trim();
        const user = String(saved.user || '').trim();
        const from = String(saved.from || user).trim();
        if (apiKey) {
            const mode = saved.mode === 'resend' || apiKey.startsWith('re_') ? 'resend' : 'brevo';
            return {
                mode,
                apiKey,
                host: String(saved.host || 'smtp.gmail.com').trim(),
                port: Number(saved.port || 587),
                user,
                pass: String(saved.pass || '').trim(),
                from: from || user || 'onboarding@resend.dev',
                origen: 'web'
            };
        }
        if (saved.host && user && saved.pass) {
            return {
                mode: 'smtp',
                apiKey: '',
                host: String(saved.host).trim(),
                port: Number(saved.port || 587),
                user,
                pass: String(saved.pass).trim(),
                from: from || user,
                origen: 'web'
            };
        }
    }
    return smtpEnv();
}

function smtpListo() {
    return Boolean(smtpEnv());
}

async function smtpListoAsync() {
    return Boolean(await obtenerSmtp());
}

async function correoGuardado() {
    const prefs = await db.preferencias('reporte:email');
    const guardado = prefs['reporte:email'];
    if (typeof guardado === 'string' && guardado.trim()) return guardado.trim();
    return (process.env.REPORTE_EMAIL || '').trim();
}

async function correoListo() {
    return await smtpListoAsync() && Boolean(await correoGuardado());
}

async function enviarPorHttpsApi({ mode, apiKey, user, from, correoDestino, mes, content, prueba }) {
    const filename = prueba ? 'prueba-cashflow.pdf' : 'deudas-' + mes + '.pdf';
    const subject = prueba ? 'CashFlow Guard | Prueba de entrega PDF' : 'CashFlow Guard | Reporte ' + mes;
    const text = prueba ? 'Este PDF contiene únicamente datos ficticios.' : 'Se adjunta el reporte de vencimientos y pagos del periodo ' + mes + '.';
    const base64 = content.toString('base64');

    if (mode === 'resend') {
        const sender = from && from.includes('@') ? from : 'CashFlow Guard <onboarding@resend.dev>';
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            signal: AbortSignal.timeout(15000),
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from: sender,
                to: [correoDestino],
                subject,
                text,
                attachments: [{ filename, content: base64 }]
            })
        });
        const data = await res.json().catch(() => ({}));
        exigir(res.ok && data.id, `Resend rechazó el envío: ${data.message || data.name || res.status}`, 502);
        return;
    }

    // Brevo (ex-Sendinblue) HTTP API v3 (puerto 443, gratis 300/día sin dominio propio)
    const senderEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user || '')
        ? user
        : (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from || '') ? from : '');
    exigir(senderEmail, 'Configura tu correo remitente verificado en Brevo para enviar vía API HTTPS.', 400);
    const senderName = (from && !from.includes('@')) ? from : 'CashFlow Guard';
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: {
            'api-key': apiKey,
            'Content-Type': 'application/json',
            'Accept': 'application/json'
        },
        body: JSON.stringify({
            sender: { name: senderName, email: senderEmail },
            to: [{ email: correoDestino }],
            subject,
            textContent: text,
            attachment: [{ name: filename, content: base64 }]
        })
    });
    const data = await res.json().catch(() => ({}));
    exigir(res.ok, `Brevo rechazó el envío: ${data.message || data.code || res.status}`, 502);
}

async function enviarPrueba(destino) {
    const smtp = await obtenerSmtp();
    exigir(smtp?.apiKey, 'Configura Resend o Brevo y guarda los cambios antes de probar.', 503);
    exigir(typeof destino === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destino), 'Indica el correo de destino.');
    const content = await generarPDF('Prueba de entrega PDF', [{
        titulo:'Ejemplo ficticio · Sin valor contable',
        lineas:['Material de oficina  |  S/ 25.90', 'Generado en Lima el ' + ahoraPeru().slice(0,16)]
    }]);
    await enviarPorHttpsApi({...smtp,correoDestino:destino,content,prueba:true});
}

async function enviar(mes, destino) {
    const smtp = await obtenerSmtp();
    exigir(smtp,'Falta configurar el correo (puedes hacerlo en el módulo Configuración).',503);
    const correoDestino = typeof destino === 'string' && destino.trim() ? destino.trim() : await correoGuardado();
    exigir(correoDestino && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correoDestino),'Ingresa un correo destinatario válido para recibir el reporte PDF.',400);
    const content = await mensual(mes);
    if (smtp.apiKey) {
        await enviarPorHttpsApi({ ...smtp, correoDestino, mes, content });
        return correoDestino;
    }
    const { host, port, user, pass, from } = smtp;
    const clave = host.toLowerCase() === 'smtp.gmail.com' ? pass.replace(/\s/g, '') : pass;
    if (host.toLowerCase() === 'smtp.gmail.com') {
        exigir(clave.length === 16, 'Gmail requiere una contraseña de aplicación de 16 caracteres. En Render Free usa Brevo o Resend por HTTPS.', 503);
    }
    const transport = mail.createTransport({
        host,
        port,
        secure: port === 465,
        requireTLS: port !== 465,
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 10000,
        auth: { user, pass: clave }
    });
    try {
        const entrega = await transport.sendMail({
            from: from && from.includes('@') ? from : `${from || 'CashFlow Guard'} <${user}>`,
            to: correoDestino,
            subject: 'CashFlow Guard | Reporte ' + mes,
            text: 'Se adjunta el reporte de vencimientos y pagos del periodo ' + mes + '.',
            attachments: [{ filename: 'deudas-' + mes + '.pdf', content, contentType: 'application/pdf' }]
        });
        exigir(entrega.accepted.length && !entrega.rejected.length,'El servidor de correo rechazó el envío.',502);
    } catch (err) {
        if (err.code === 'EAUTH' || err.responseCode === 535) {
            exigir(false, 'El servidor de correo rechazó las credenciales. Revisa el usuario y la contraseña de aplicación.', 502);
        }
        if (/ETIMEDOUT|ECONNREFUSED|ESOCKET|Greeting never received|timeout/i.test(String(err?.code || err?.message || ''))) {
            exigir(false, 'No se pudo conectar por SMTP. Revisa el servidor y el puerto. Si tu alojamiento bloquea SMTP, configura Brevo o Resend por HTTPS.', 504);
        }
        throw err;
    }
    return correoDestino;
}

module.exports = {anual, deudas, mensual, enviar, enviarPrueba, correoListo, smtpListo, smtpListoAsync, obtenerSmtp, correoGuardado, mesRelativo, generarPDF};
