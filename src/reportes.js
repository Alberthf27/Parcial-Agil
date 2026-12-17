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
    const hoy = ahoraPeru().slice(0, 10);
    const hoyMs = Date.parse(hoy + 'T00:00:00Z');
    return Array.from({length:12}, (_,i) => {
        const mes = mesRelativo(actual,i-11);
        const grupo = filas.filter(o => o.estado !== 'anulado' && o.fecha_vencimiento.startsWith(mes));
        const pendientes = grupo.filter(o => o.estado === 'pendiente');
        let enMoraCount = 0;
        let vencidoCents = 0;
        let moraLegalCents = 0;
        const pendientesDetalle = pendientes.map(o => {
            const vtoMs = Date.parse(o.fecha_vencimiento + 'T00:00:00Z');
            const diasMora = (Number.isFinite(vtoMs) && vtoMs < hoyMs)
                ? Math.floor((hoyMs - vtoMs) / 86400000)
                : 0;
            const montoCents = Math.round(Number(o.monto) * 100);
            // Interés moratorio legal referencial: 0.03% diario (0.9% mensual, TIM SUNAT / Art. 33 C.T.)
            const moraCents = diasMora > 0 ? Math.round(montoCents * 0.0003 * diasMora) : 0;
            if (diasMora > 0) {
                enMoraCount++;
                vencidoCents += montoCents;
                moraLegalCents += moraCents;
            }
            return {
                id: o.id,
                fecha: o.fecha_vencimiento,
                concepto: o.descripcion,
                proveedor: o.beneficiario,
                monto: Number(o.monto),
                documento: Documento.etiqueta(o),
                detalles: o.detalles || [],
                diasMora,
                enMora: diasMora > 0,
                moraLegal: moraCents / 100
            };
        });
        const catTotales = { proveedores: 0, servicio: 0, impuesto: 0, prestamo: 0 };
        for (const o of grupo) {
            const c = Object.hasOwn(catTotales, o.categoria) ? o.categoria : 'proveedores';
            catTotales[c] += Math.round(Number(o.monto) * 100);
        }
        const categorias = [
            { id: 'proveedores', nombre: 'Proveedores', total: catTotales.proveedores / 100 },
            { id: 'servicio', nombre: 'Servicios Básicos', total: catTotales.servicio / 100 },
            { id: 'impuesto', nombre: 'Impuestos (SUNAT)', total: catTotales.impuesto / 100 },
            { id: 'prestamo', nombre: 'Préstamos', total: catTotales.prestamo / 100 }
        ].filter(c => c.total > 0);
        return {
            mes,
            total: suma(grupo)/100,
            saldo: suma(pendientes)/100,
            enMoraCount,
            vencido: vencidoCents / 100,
            moraLegal: moraLegalCents / 100,
            categorias,
            pendientes: pendientesDetalle
        };
    });
}

function generarPDF(titulo, bloques, extras = null) {
    return new Promise((resolve, reject) => {
        const doc = new PDF({ size: 'A4', margin: 40, info: { Title: titulo, Author: 'CashFlow Guard' } });
        const partes = [];
        doc.on('data', b => partes.push(b));
        doc.on('error', reject);
        doc.on('end', () => resolve(Buffer.concat(partes)));

        const pageW = doc.page.width;
        const left = 40;
        const contentW = pageW - 80;
        let pagina = 1;

        const dibujarCabecera = () => {
            doc.save();
            doc.rect(0, 0, pageW, 88).fill('#0f172a');
            doc.rect(0, 88, pageW, 4).fill('#10b981');
            doc.font('Helvetica-Bold').fontSize(9).fillColor('#6ee7b7')
                .text('CASTILLO ROBLES  ·  CASHFLOW GUARD  ·  CONTROL FINANCIERO', left, 22, { width: contentW });
            doc.font('Helvetica-Bold').fontSize(17).fillColor('#ffffff')
                .text(titulo, left, 40, { width: contentW - 120, lineBreak: false, ellipsis: true });
            const esConstancia = /comprobante|constancia|pago/i.test(titulo);
            const badgeTxt = esConstancia ? 'CERTIFICADO' : 'REPORTE OFICIAL';
            doc.roundedRect(pageW - 148, 36, 108, 22, 4).fill('#065f46');
            doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#ecfdf5')
                .text(badgeTxt, pageW - 148, 43, { width: 108, align: 'center' });
            doc.restore();
            doc.y = 108;
        };

        const dibujarPie = () => {
            doc.save();
            const pieY = doc.page.height - 54;
            doc.moveTo(left, pieY - 6).lineTo(left + contentW, pieY - 6).lineWidth(0.5).strokeColor('#cbd5e1').stroke();
            doc.font('Helvetica').fontSize(8).fillColor('#64748b')
                .text(`Documento emitido por CashFlow Guard · ${ahoraPeru().slice(0, 16).replace('T', ' ')} (Lima)`, left, pieY, { width: contentW - 70, lineBreak: false });
            doc.text(`Pág. ${pagina}`, left + contentW - 60, pieY, { width: 60, align: 'right', lineBreak: false });
            doc.restore();
        };

        doc.on('pageAdded', () => {
            pagina++;
            dibujarCabecera();
        });

        dibujarCabecera();

        // Resumen ejecutivo + gráficos vectoriales (solo para Reporte Mensual)
        if (extras?.kpis?.length) {
            const gap = 8;
            const cardW = (contentW - gap * (extras.kpis.length - 1)) / extras.kpis.length;
            const y0 = doc.y;
            extras.kpis.forEach((k, i) => {
                const x = left + i * (cardW + gap);
                doc.save();
                doc.roundedRect(x, y0, cardW, 48, 5).fill(k.bg || '#f8fafc');
                doc.roundedRect(x, y0, cardW, 48, 5).lineWidth(0.7).strokeColor(k.border || '#cbd5e1').stroke();
                doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#475569')
                    .text(k.label.toUpperCase(), x + 7, y0 + 8, { width: cardW - 14, lineBreak: false });
                doc.font('Helvetica-Bold').fontSize(12).fillColor(k.color || '#0f172a')
                    .text(k.valor, x + 7, y0 + 21, { width: cardW - 14, lineBreak: false });
                if (k.sub) {
                    doc.font('Helvetica').fontSize(7).fillColor('#64748b')
                        .text(k.sub, x + 7, y0 + 36, { width: cardW - 14, lineBreak: false });
                }
                doc.restore();
            });
            doc.y = y0 + 60;
        }

        if (extras?.serie6m?.length) {
            const chartTop = doc.y;
            const chartH = 128;
            doc.save();
            doc.roundedRect(left, chartTop, contentW, chartH, 5).fill('#f8fafc');
            doc.roundedRect(left, chartTop, contentW, chartH, 5).lineWidth(0.6).strokeColor('#cbd5e1').stroke();
            doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0f172a')
                .text('Evolución de los últimos 6 meses (Pagado vs. Pendiente / Mora)', left + 10, chartTop + 8);
            // Leyenda
            const legY = chartTop + 9;
            doc.rect(left + contentW - 175, legY + 1, 8, 8).fill('#059669');
            doc.font('Helvetica').fontSize(7.5).fillColor('#334155').text('Pagado', left + contentW - 164, legY);
            doc.rect(left + contentW - 118, legY + 1, 8, 8).fill('#2563eb');
            doc.text('Pendiente', left + contentW - 107, legY);
            doc.rect(left + contentW - 56, legY + 1, 8, 8).fill('#dc2626');
            doc.text('Mora', left + contentW - 45, legY);

            const maxVal = Math.max(1, ...extras.serie6m.map(m => m.total));
            const baseLineY = chartTop + chartH - 22;
            const maxBarH = 66;
            const slotW = (contentW - 24) / extras.serie6m.length;
            doc.moveTo(left + 12, baseLineY).lineTo(left + contentW - 12, baseLineY).lineWidth(0.5).strokeColor('#cbd5e1').stroke();

            extras.serie6m.forEach((m, i) => {
                const cx = left + 12 + i * slotW;
                const barW = Math.min(34, slotW - 18);
                const bx = cx + (slotW - barW) / 2;
                const totalH = m.total > 0 ? Math.max(4, Math.round((m.total / maxVal) * maxBarH)) : 0;
                const pendH = m.saldo > 0 ? Math.max(2, Math.round((m.saldo / Math.max(0.01, m.total)) * totalH)) : 0;
                const pagH = Math.max(0, totalH - pendH);
                if (pagH > 0) doc.rect(bx, baseLineY - pagH, barW, pagH).fill('#059669');
                if (pendH > 0) doc.rect(bx, baseLineY - pagH - pendH, barW, pendH).fill(m.enMoraCount > 0 ? '#dc2626' : '#2563eb');
                doc.font('Helvetica-Bold').fontSize(7).fillColor(m.enMoraCount > 0 ? '#b91c1c' : '#334155')
                    .text(m.total.toFixed(0), cx, baseLineY - totalH - 11, { width: slotW, align: 'center', lineBreak: false });
                doc.font('Helvetica').fontSize(7.5).fillColor('#475569')
                    .text(m.mes, cx, baseLineY + 5, { width: slotW, align: 'center', lineBreak: false });
            });
            doc.restore();
            doc.y = chartTop + chartH + 10;
        }

        if (extras?.categorias?.length) {
            const catTop = doc.y;
            const catH = 26 + extras.categorias.length * 18 + 8;
            doc.save();
            doc.roundedRect(left, catTop, contentW, catH, 5).fill('#ffffff');
            doc.roundedRect(left, catTop, contentW, catH, 5).lineWidth(0.6).strokeColor('#cbd5e1').stroke();
            doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0f172a')
                .text('Distribución del periodo por categoría', left + 10, catTop + 8);
            const maxCat = Math.max(1, ...extras.categorias.map(c => c.total));
            const totalCat = Math.max(1, extras.categorias.reduce((s, c) => s + c.total, 0));
            extras.categorias.forEach((c, i) => {
                const ry = catTop + 26 + i * 18;
                const pct = Math.round((c.total / totalCat) * 100);
                const bw = Math.max(4, Math.round((c.total / maxCat) * (contentW - 230)));
                doc.font('Helvetica-Bold').fontSize(8).fillColor('#334155').text(c.nombre, left + 10, ry + 2, { width: 115, lineBreak: false });
                doc.roundedRect(left + 128, ry + 2, contentW - 230, 9, 2).fill('#e2e8f0');
                doc.roundedRect(left + 128, ry + 2, bw, 9, 2).fill(c.color || '#2563eb');
                doc.font('Helvetica').fontSize(8).fillColor('#0f172a')
                    .text(`${soles(c.total)} (${pct}%)`, left + contentW - 96, ry + 2, { width: 86, align: 'right', lineBreak: false });
            });
            doc.restore();
            doc.y = catTop + catH + 12;
        }

        for (const bloque of bloques) {
            if (doc.y > 700) {
                dibujarPie();
                doc.addPage();
            }
            const headerY = doc.y;
            doc.save();
            doc.roundedRect(left, headerY, contentW, 24, 4).fill('#f1f5f9');
            doc.rect(left, headerY, 4, 24).fill('#059669');
            doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a')
                .text(bloque.titulo, left + 12, headerY + 6, { width: contentW - 20 });
            doc.restore();
            doc.y = headerY + 32;

            for (const linea of bloque.lineas) {
                const texto = String(linea || '');
                const idx = texto.indexOf(':');
                const esPar = idx > 0 && idx < 32 && !texto.includes('\n') && !texto.startsWith('    ');
                const alto = doc.font('Helvetica').fontSize(9.5).heightOfString(texto, { width: contentW - 16, lineGap: 2 });
                if (doc.y + alto + 10 > 775) {
                    dibujarPie();
                    doc.addPage();
                }
                const rowY = doc.y;
                if (esPar) {
                    const clave = texto.slice(0, idx + 1);
                    const valor = texto.slice(idx + 1).trim();
                    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#334155')
                        .text(clave, left + 8, rowY, { width: 145 });
                    doc.font('Helvetica').fontSize(9.5).fillColor('#0f172a')
                        .text(valor, left + 158, rowY, { width: contentW - 166, lineGap: 2 });
                    const finY = Math.max(doc.y, rowY + 14);
                    doc.moveTo(left + 8, finY + 3).lineTo(left + contentW - 8, finY + 3)
                        .lineWidth(0.4).strokeColor('#e2e8f0').stroke();
                    doc.y = finY + 8;
                } else {
                    doc.font('Helvetica').fontSize(9.5).fillColor('#1e293b')
                        .text(texto, left + 8, rowY, { width: contentW - 16, lineGap: 2 });
                    doc.moveDown(0.5);
                }
            }
            doc.moveDown(0.6);
        }

        dibujarPie();
        doc.end();
    });
}

async function mensual(mes, filtro = 'todo') {
    exigir(typeof mes==='string' && /^20(2\d|3[0-5])-(0[1-9]|1[0-2])$/.test(mes) &&
        mes <= ahoraPeru().slice(0,7),'Periodo inválido o futuro.');
    const modo = ['todo', 'pagados', 'pendientes'].includes(String(filtro || 'todo')) ? String(filtro || 'todo') : 'todo';
    const filas = await deudas();
    const hoy = ahoraPeru().slice(0, 10);
    const hoyMs = Date.parse(hoy + 'T00:00:00Z');
    const vencen = filas.filter(o=>o.fecha_vencimiento.startsWith(mes));
    const pagos = filas.filter(o=>o.estado==='pagado' && o.fecha_pago?.startsWith(mes))
        .sort((a,b)=>a.fecha_pago.localeCompare(b.fecha_pago));
    const acumuladoImpago = filas.filter(o => o.estado === 'pendiente' && o.fecha_vencimiento.slice(0, 7) <= mes);
    const vencidasEnMora = acumuladoImpago
        .map(o => {
            const vtoMs = Date.parse(o.fecha_vencimiento + 'T00:00:00Z');
            const diasMora = (Number.isFinite(vtoMs) && vtoMs < hoyMs) ? Math.floor((hoyMs - vtoMs) / 86400000) : 0;
            const montoCents = Math.round(Number(o.monto) * 100);
            const moraCents = diasMora > 0 ? Math.round(montoCents * 0.0003 * diasMora) : 0;
            return { ...o, diasMora, moraCents };
        })
        .filter(o => o.diasMora > 0);
    const totalMoraCents = vencidasEnMora.reduce((acc, o) => acc + o.moraCents, 0);
    const serieAnual = anual(filas, mes);
    const serie6m = serieAnual.slice(-6);
    const mapaCat = {
        proveedores: { nombre: 'Proveedores', color: '#2563eb', total: 0 },
        servicio: { nombre: 'Servicios Básicos', color: '#059669', total: 0 },
        impuesto: { nombre: 'Impuestos (SUNAT)', color: '#d97706', total: 0 },
        prestamo: { nombre: 'Préstamos Bancarios', color: '#7c3aed', total: 0 }
    };
    for (const o of vencen) {
        const key = mapaCat[o.categoria] ? o.categoria : 'proveedores';
        mapaCat[key].total += Math.round(Number(o.monto) * 100);
    }
    const categorias = Object.values(mapaCat).filter(c => c.total > 0);
    const totalMesCents = suma(vencen);
    const pagadoMesCents = suma(pagos);
    const acumuladoImpagoCents = suma(acumuladoImpago);
    const kpis = [
        { label: 'Total del periodo', valor: soles(totalMesCents), sub: `${vencen.length} obligación(es)`, bg: '#f8fafc', border: '#cbd5e1', color: '#0f172a' },
        { label: 'Pagado en el mes', valor: soles(pagadoMesCents), sub: `${pagos.length} pago(s) liquidado(s)`, bg: '#ecfdf5', border: '#a7f3d0', color: '#065f46' },
        { label: 'Acumulado impago', valor: soles(acumuladoImpagoCents), sub: `${acumuladoImpago.length} pendiente(s) hasta ${mes}`, bg: '#eff6ff', border: '#bfdbfe', color: '#1e40af' },
        { label: 'Mora legal (0.03%/día)', valor: soles(totalMoraCents), sub: `${vencidasEnMora.length} vencida(s) · Art. 33 C.T.`, bg: totalMoraCents > 0 ? '#fff1f2' : '#f8fafc', border: totalMoraCents > 0 ? '#fecdd3' : '#cbd5e1', color: totalMoraCents > 0 ? '#be123c' : '#475569' }
    ];

    const desglose = o => (o.detalles || []).map(d =>
        '    ' + d.descripcion + '   ·   ' + d.cantidad + ' x ' + soles(Math.round(d.precio*100)) +
        '   =   ' + soles(Documento.subtotal(d.cantidad,d.precio)));
    const detalle = o => [o.beneficiario, Documento.etiqueta(o), o.descripcion, soles(suma([o]))].filter(Boolean).join('  |  ');
    const sufijoModo = modo === 'pagados' ? ' · Solo Pagos' : modo === 'pendientes' ? ' · Pendientes y Mora' : '';
    const bloques = [];
    if (modo !== 'pagados') {
        bloques.push({
            titulo:'Ley de Mora y Penalidades acumuladas (TIM 0.03% diario · Art. 33 C.T.)   +'+soles(totalMoraCents),
            lineas:vencidasEnMora.length ?
                vencidasEnMora.map(o=>`${o.fecha_vencimiento} (${o.diasMora} días mora) · ${o.beneficiario} | ${o.descripcion} | Capital ${soles(suma([o]))} | Penalidad est. +${soles(o.moraCents)}`)
                : ['Sin deudas vencidas en mora al cierre del periodo.']
        });
        const vencenFiltradas = modo === 'pendientes' ? vencen.filter(o => o.estado === 'pendiente') : vencen;
        bloques.push({
            titulo:(modo === 'pendientes' ? 'Deudas pendientes del periodo   ' : 'Vencimientos del periodo   ')+soles(suma(vencenFiltradas)),
            lineas:vencenFiltradas.length ?
                vencenFiltradas.flatMap(o=>[o.fecha_vencimiento+' · '+o.estado.toUpperCase()+'   '+detalle(o), ...desglose(o)]) : ['Sin vencimientos pendientes.']
        });
    }
    if (modo !== 'pendientes') {
        bloques.push({
            titulo:'Pagos registrados en el mes   '+soles(pagadoMesCents),
            lineas:pagos.length ?
                pagos.flatMap(o=>[detalle(o)+'\n'+[o.fecha_pago,o.metodo_pago || 'Método sin registrar','Operación '+(o.nro_operacion || 'sin registrar')].join('  |  '),
                    ...(o.fecha_vencimiento.startsWith(mes) ? [] : desglose(o))]) : ['Sin pagos registrados en el mes.']
        });
    }
    bloques.push({
        titulo:'Criterio del informe y marco de mora',
        lineas:[
            'Corte: '+hoy+' (Lima). Filtro aplicado: '+(modo === 'pagados' ? 'Solo pagos realizados del mes.' : modo === 'pendientes' ? 'Solo deudas pendientes y mora acumulada.' : 'Completo (vencimientos, pagos del mes y acumulado impago).'),
            'Base legal referencial: Interés moratorio de 0.03% diario (0.9% mensual, TIM SUNAT / Art. 33 Código Tributario) sobre capital vencido sin alterar el comprobante original.'
        ]
    });
    return generarPDF((process.env.PAGOS_DEMO === 'true' ? 'DEMO · ' : '') + 'Reporte mensual · ' + mes + sufijoModo, bloques, { kpis, serie6m, categorias });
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

async function enviar(mes, destino, filtro = 'todo') {
    const smtp = await obtenerSmtp();
    exigir(smtp,'Falta configurar el correo (puedes hacerlo en el módulo Configuración).',503);
    const correoDestino = typeof destino === 'string' && destino.trim() ? destino.trim() : await correoGuardado();
    exigir(correoDestino && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correoDestino),'Ingresa un correo destinatario válido para recibir el reporte PDF.',400);
    const content = await mensual(mes, filtro);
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
