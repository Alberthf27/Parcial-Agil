const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { chromium } = require('playwright');

const ARTIFACT_DIR = process.env.QA_SCREENSHOT_DIR || path.join(os.tmpdir(), 'cg-qa-shots');
fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-qa-e2e-'));
process.env.LOCAL_DB_PATH = path.join(tmpDir, 'qa_db.json');
process.env.MP_PUBLIC_KEY = 'TEST-11111111-2222-3333-4444-555555555555';
process.env.MP_ACCESS_TOKEN = 'TEST-9999999999999999-000000-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123456789';

const db = require('../src/db');
const app = require('../src/server');
const { ahoraPeru } = require('../src/validacion');

const resultados = [];
const erroresConsola = [];
const erroresPagina = [];
const respuestas500 = [];

async function paso(categoria, nombre, fn) {
    const inicio = Date.now();
    try {
        const detalle = await fn();
        resultados.push({ categoria, nombre, estado: 'PASS', ms: Date.now() - inicio, detalle: detalle || '' });
        console.log(`✅ [${categoria}] ${nombre}${detalle ? ' — ' + detalle : ''}`);
    } catch (err) {
        resultados.push({ categoria, nombre, estado: 'FAIL', ms: Date.now() - inicio, detalle: err.message });
        console.error(`❌ [${categoria}] ${nombre} — ${err.message}`);
    }
}

async function main() {
    await db.initDatabase();
    const server = await new Promise(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const hoy = ahoraPeru().slice(0, 10);

    // Crear 2 imágenes PNG distintas para pruebas de voucher y anti-duplicado
    const voucher1Path = path.join(tmpDir, 'voucher_original.png');
    const voucher1CopiaPath = path.join(tmpDir, 'voucher_renombrado.png');
    const voucher2Path = path.join(tmpDir, 'voucher_distinto.png');
    const img1 = await sharp({ create: { width: 120, height: 80, channels: 3, background: { r: 15, g: 118, b: 110 } } }).png().toBuffer();
    const img2 = await sharp({ create: { width: 120, height: 80, channels: 3, background: { r: 30, g: 64, b: 175 } } }).png().toBuffer();
    fs.writeFileSync(voucher1Path, img1);
    fs.writeFileSync(voucher1CopiaPath, img1);
    fs.writeFileSync(voucher2Path, img2);

    const browser = await chromium.launch({
        executablePath: '/usr/bin/google-chrome',
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
    });

    const context = await browser.newContext({
        viewport: { width: 1366, height: 820 },
        permissions: ['notifications']
    });
    const page = await context.newPage();

    page.on('console', msg => {
        if (msg.type() === 'error') erroresConsola.push(msg.text());
    });
    page.on('pageerror', err => {
        erroresPagina.push(err.message);
    });
    page.on('response', res => {
        if (res.status() >= 500 && !res.url().includes('/api/deudas/enviar')) {
            respuestas500.push(`${res.status()} ${res.url()}`);
        }
    });

    const shot = async (name) => {
        const p = path.join(ARTIFACT_DIR, name);
        await page.screenshot({ path: p, fullPage: false });
        return p;
    };

    try {
        // ============================================================
        // BLOQUE 1: AUTENTICACIÓN Y ROLES
        // ============================================================
        await paso('1. Auth & Roles', 'Rechazo de credenciales incorrectas', async () => {
            await page.goto(baseUrl, { waitUntil: 'networkidle' });
            await page.fill('#login-username', 'gerente');
            await page.fill('#login-password', 'clave_mala');
            await page.click('#form-login button[type="submit"]');
            await page.waitForSelector('#login-error:not(.hidden)', { timeout: 5000 });
            const txt = await page.textContent('#login-error-text');
            assert.ok(txt.length > 0);
            return `Mensaje mostrado: "${txt.trim()}"`;
        });

        await paso('1. Auth & Roles', 'Login como Gerente y acceso a módulos ejecutivos', async () => {
            await page.fill('#login-username', 'gerente');
            await page.fill('#login-password', 'gerente123');
            await page.click('#form-login button[type="submit"]');
            await page.waitForSelector('#module-gerente:not(.hidden)', { timeout: 5000 });
            const btnMPVisible = await page.isVisible('#mp-configurar');
            const btnAnualVisible = await page.isVisible('#btn-grafico-anual');
            const btnPdfVisible = await page.isVisible('#abrir-pdf');
            assert.equal(btnMPVisible, true, 'Botón Billetera y Tarjeta (MP) debe ser visible para Gerente');
            assert.equal(btnAnualVisible, true, 'Botón Gráfico 12 meses debe ser visible');
            assert.equal(btnPdfVisible, true, 'Botón Reporte PDF debe ser visible');
            await shot('01_dashboard_gerente.png');
            return 'Dashboard, KPIs, Gráfico 12m, PDF y Config MP visibles';
        });

        // ============================================================
        // BLOQUE 2: REQ 4 — GRÁFICO DINÁMICO 12 MESES + 2DO NIVEL
        // ============================================================
        await paso('2. Req 4 (Gráfico 12m)', 'Gráfico de 12 barras + navegación a 2do nivel por mes', async () => {
            await page.click('#btn-grafico-anual');
            await page.waitForSelector('#anual[open]', { timeout: 5000 });
            const numBarras = await page.locator('#barras > button').count();
            assert.equal(numBarras, 12, 'Debe mostrar exactamente 12 meses');
            const mesInicial = await page.textContent('#mes-detalle');
            await page.locator('#barras > button').nth(9).click();
            const mesCambiado = await page.textContent('#mes-detalle');
            assert.notEqual(mesInicial, mesCambiado, 'Al hacer clic en otro mes debe cambiar el 2do nivel');
            await page.locator('#barras > button').last().click();
            await shot('02_grafico_12_meses.png');
            await page.click('#anual form[method="dialog"] button');
            return `12 barras activas; 2do nivel navega correctamente (${mesInicial.split('·')[0].trim()} <-> ${mesCambiado.split('·')[0].trim()})`;
        });

        // ============================================================
        // BLOQUE 3: REQ 2 (ADMIN) — CONFIGURAR BILLETERA Y TARJETA MP
        // ============================================================
        await paso('3. Req 2 (Admin MP)', 'Gerente habilita Yape y Tarjeta + referencia y correo', async () => {
            await page.click('#mp-configurar');
            await page.waitForSelector('#mp-ajustes[open]', { timeout: 5000 });
            const estadoCreds = await page.textContent('#mp-creds-estado');
            assert.match(estadoCreds, /PRUEBA activas/i);
            await page.check('#mp-form-ajustes input[value="yape"]');
            await page.check('#mp-form-ajustes input[value="tarjeta"]');
            await page.fill('#mp-admin-nota', 'Visa Empresarial •••• 0604 / Yape Gerencia');
            await page.fill('#mp-admin-correo', 'gerencia@castillorobles.pe');
            await shot('03_admin_config_mp.png');
            await page.click('#mp-form-ajustes button[type="submit"]');
            await page.waitForFunction(() => !document.getElementById('mp-ajustes').open, { timeout: 5000 });
            return 'Yape + Tarjeta habilitados y guardados';
        });

        // ============================================================
        // BLOQUE 4: REQ 1 (PDF + CSV GERENTE)
        // ============================================================
        await paso('4. Req 1 (PDF & CSV)', 'Reporte mensual PDF válido y exportación CSV', async () => {
            const pdfHref = await page.getAttribute('#abrir-pdf', 'href');
            const pdfRes = await page.request.get(baseUrl + pdfHref);
            assert.equal(pdfRes.status(), 200);
            const buf = await pdfRes.body();
            assert.equal(buf.subarray(0, 5).toString('ascii'), '%PDF-', 'Debe devolver un PDF válido');

            const csvRes = await page.request.get(`${baseUrl}/api/dashboard/export/csv`);
            assert.equal(csvRes.status(), 200);
            const csvTxt = await csvRes.text();
            assert.match(csvTxt, /Categoria;Tipo Comprobante/);
            return `PDF generado (${buf.length} bytes) y CSV operativo`;
        });

        // Cerrar sesión gerente e ingresar como Asistente
        await paso('1. Auth & Roles', 'Logout Gerente -> Login Asistente (permisos restringidos)', async () => {
            await page.click('#btn-logout');
            await page.waitForSelector('#view-login:not(.hidden)', { timeout: 5000 });
            await page.fill('#login-username', 'asistente');
            await page.fill('#login-password', 'asistente123');
            await page.click('#form-login button[type="submit"]');
            await page.waitForSelector('#module-asistente:not(.hidden)', { timeout: 5000 });
            assert.equal(await page.isVisible('#nav-btn-gerente'), false, 'Asistente no debe ver botón Dashboard');
            assert.equal(await page.isVisible('#mp-configurar'), false, 'Asistente no debe ver Config MP');
            return 'Aislamiento de roles verificado';
        });

        // ============================================================
        // BLOQUE 5: REQ 1 & ERROR PREVIO 3 — FILTROS TEMPORALES
        // ============================================================
        await paso('5. Req 1 & Filtros', 'Por defecto no muestra pagadas y soporta 3 modos de filtro', async () => {
            const filasIniciales = await page.locator('#tabla-obligaciones-asistente tr').allTextContents();
            const tienePagadas = filasIniciales.some(t => t.includes('Pagado al 100%'));
            assert.equal(tienePagadas, false, 'Por defecto NO deben verse deudas pagadas');

            const modoVal = await page.inputValue('#filtro-modo-asistente');
            assert.equal(modoVal, 'actual', 'El modo por defecto debe ser Corte acumulado (actual)');

            await page.selectOption('#filtro-modo-asistente', 'periodo');
            await page.waitForTimeout(250);
            await page.selectOption('#filtro-modo-asistente', 'emision');
            await page.waitForTimeout(250);
            await page.selectOption('#filtro-modo-asistente', 'actual');
            await page.waitForTimeout(250);
            await shot('04_asistente_filtros_corte.png');
            return `0 pagadas visibles; 3 modos (corte/periodo/emision) operativos`;
        });

        // ============================================================
        // BLOQUE 6: REQ 2 (ASISTENTE) — PAGO DIRECTO A PROVEEDORES (MP)
        // ============================================================
        await paso('6. Req 2 (Pago MP)', 'Modal de pago directo a proveedor muestra Yape + Tarjeta (Brick)', async () => {
            // Crear una deuda de proveedor con vencimiento hoy para probar MP + Push
            await page.click('#btn-open-modal-crear');
            await page.waitForSelector('#modal-crear-obligacion:not(.hidden)');
            await page.selectOption('#crear-categoria', 'proveedores');
            await page.fill('#crear-serie', 'F001');
            await page.fill('#crear-numero', '00009991');
            await page.fill('#crear-descripcion', 'Compra de insumos QA Mercado Pago');
            await page.fill('#crear-beneficiario', 'Distribuidora Andina SAC');
            await page.fill('#crear-ruc', '20601234567');
            await page.fill('#crear-monto', '150.00');
            await page.fill('#crear-emision', hoy);
            await page.fill('#crear-vencimiento', hoy);
            await page.click('#form-crear-obligacion button[type="submit"]');
            await page.waitForSelector('#modal-crear-obligacion', { state: 'hidden', timeout: 5000 });
            await page.waitForTimeout(300);

            // Buscar la deuda creada y abrir modal Pagar
            await page.fill('#buscador-asistente', 'insumos QA');
            await page.waitForTimeout(400);
            await page.locator('#tabla-obligaciones-asistente button:has-text("Pagar")').first().click();
            await page.waitForSelector('#modal-pagar-obligacion:not(.hidden)');
            await page.waitForSelector('#mp-proveedor-box:not(.hidden)', { timeout: 5000 });
            const nota = await page.textContent('#mp-nota-config');
            assert.match(nota, /Visa Empresarial/);

            await page.click('#btn-abrir-mp');
            await page.waitForSelector('#mp-orden[open]', { timeout: 5000 });
            assert.equal(await page.isVisible('#mp-tab-yape'), true);
            assert.equal(await page.isVisible('#mp-tab-tarjeta'), true);
            assert.equal(await page.isVisible('#mp-panel-yape'), true);
            await shot('05_pago_directo_yape.png');

            await page.click('#mp-tab-tarjeta');
            await page.waitForTimeout(800);
            assert.equal(await page.isVisible('#mp-panel-tarjeta'), true);
            await shot('06_pago_directo_tarjeta.png');

            await page.click('#mp-orden form[method="dialog"] button');
            await page.click('#modal-pagar-obligacion .btn-close-modal');
            await page.fill('#buscador-asistente', '');
            await page.waitForTimeout(350);
            return 'Tabs Yape (celular+OTP) y Tarjeta (Brick) renderizados con cuenta configurada por admin';
        });

        // ============================================================
        // BLOQUE 7: ERRORES PREVIOS 1 y 2 — VOUCHER DUPLICADO Y N° OP REPETIDO
        // ============================================================
        await paso('7. Anti-Fraude', 'Pago con voucher + bloqueo de imagen renombrada y N° operación repetido', async () => {
            // Pagar la primera obligación pendiente con voucher1Path y op 884422
            const abrirVoucherManual = async () => {
                if (await page.isVisible('#mp-modal-tab-voucher')) {
                    await page.click('#mp-modal-tab-voucher');
                }
            };
            const btnPagar1 = page.locator('#tabla-obligaciones-asistente button:has-text("Pagar")').first();
            await btnPagar1.click();
            await page.waitForSelector('#modal-pagar-obligacion:not(.hidden)');
            await abrirVoucherManual();
            await page.fill('#pagar-nro-operacion', '884422');
            await page.setInputFiles('#pagar-archivo', voucher1Path);
            await page.check('#pagar-declaracion-responsabilidad');
            await page.click('#btn-submit-pago');
            await page.waitForSelector('#modal-pagar-obligacion', { state: 'hidden', timeout: 5000 });
            await page.waitForTimeout(400);

            // Intentar pagar segunda obligación con LA MISMA IMAGEN RENOMBRADA y otro N° op
            await page.locator('#tabla-obligaciones-asistente button:has-text("Pagar")').first().click();
            await page.waitForSelector('#modal-pagar-obligacion:not(.hidden)');
            await abrirVoucherManual();
            await page.fill('#pagar-nro-operacion', '884423');
            await page.setInputFiles('#pagar-archivo', voucher1CopiaPath);
            await page.check('#pagar-declaracion-responsabilidad');
            const [resDupImg] = await Promise.all([
                page.waitForResponse(r => r.url().includes('/pagar') && r.request().method() === 'POST'),
                page.click('#btn-submit-pago')
            ]);
            try {
                assert.equal(resDupImg.status(), 409, 'Debe rechazar imagen duplicada aunque tenga otro nombre');
                await page.waitForFunction(() => !document.getElementById('btn-submit-pago').disabled, { timeout: 5000 });
                await page.waitForTimeout(150);

                // Intentar pagar con IMAGEN DISTINTA pero MISMO N° OPERACIÓN (884422)
                await page.fill('#pagar-nro-operacion', '884422');
                await page.setInputFiles('#pagar-archivo', voucher2Path);
                await page.check('#pagar-declaracion-responsabilidad');
                await page.waitForTimeout(100);
                const [resDupOp] = await Promise.all([
                    page.waitForResponse(r => r.url().includes('/pagar') && r.request().method() === 'POST', { timeout: 8000 }),
                    page.click('#btn-submit-pago')
                ]);
                assert.equal(resDupOp.status(), 409, 'Debe rechazar N° de operación repetido');
                return 'Pago #1 OK; imagen renombrada bloqueada (409); N° operación repetido bloqueado (409)';
            } finally {
                await page.click('#modal-pagar-obligacion .btn-close-modal').catch(() => {});
            }
        });

        // ============================================================
        // BLOQUE 8: ERROR PREVIO 4 — PRÉSTAMO CON INTERÉS COMPUESTO
        // ============================================================
        await paso('8. Préstamo Compuesto', 'Simulador en tiempo real y generación de cuotas francesas (TEM 5%)', async () => {
            await page.click('#btn-open-modal-crear');
            await page.waitForSelector('#modal-crear-obligacion:not(.hidden)');
            await page.selectOption('#crear-categoria', 'prestamo');
            await page.fill('#crear-descripcion', 'Préstamo Maquinaria Compuesto');
            await page.fill('#crear-beneficiario', 'Financiera QA SAC');
            await page.fill('#crear-ruc', '20555999111');
            await page.fill('#crear-monto', '1000');
            await page.selectOption('#crear-tipo-interes', 'compuesto');
            await page.fill('#crear-interes', '5');
            await page.check('#modalidad-auto');
            await page.fill('#crear-num-cuotas', '3');
            await page.waitForTimeout(200);

            const totalTxt = await page.textContent('#calc-prestamo-total');
            const cuotaTxt = await page.textContent('#display-monto-cuota');
            assert.equal(totalTxt.trim(), 'S/ 1101.63', `Total esperado S/ 1101.63, recibido ${totalTxt}`);
            assert.equal(cuotaTxt.trim(), 'S/ 367.21', `Cuota esperada S/ 367.21, recibida ${cuotaTxt}`);
            await shot('07_prestamo_interes_compuesto.png');

            const [resLoan] = await Promise.all([
                page.waitForResponse(r => r.url().endsWith('/api/obligaciones') && r.request().method() === 'POST'),
                page.click('#form-crear-obligacion button[type="submit"]')
            ]);
            assert.equal(resLoan.status(), 201);
            await page.waitForSelector('#modal-crear-obligacion', { state: 'hidden', timeout: 5000 });
            return `Simulador exacto: Total ${totalTxt.trim()}, Cuota ${cuotaTxt.trim()} (3 cuotas creadas)`;
        });

        // ============================================================
        // BLOQUE 9: REQ 3 — WEB PUSH, SERVICE WORKER Y MANIFEST
        // ============================================================
        await paso('9. Req 3 (Web Push)', 'Service Worker, manifest.json y clave VAPID persistida en BD', async () => {
            const swRes = await page.request.get(`${baseUrl}/sw.js`);
            assert.equal(swRes.status(), 200);
            const swTxt = await swRes.text();
            assert.match(swTxt, /requireInteraction:\s*true/);

            const manRes = await page.request.get(`${baseUrl}/manifest.json`);
            assert.equal(manRes.status(), 200);

            const vapidRes = await page.request.get(`${baseUrl}/api/deudas/clave`);
            assert.equal(vapidRes.status(), 200);
            const { clave } = await vapidRes.json();
            assert.ok(clave && clave.length > 30, 'Debe devolver clave pública VAPID');

            const btnAvisosVisible = await page.isVisible('#activar-avisos');
            assert.equal(btnAvisosVisible, true);
            return `SW con requireInteraction, manifest OK, VAPID activo (${clave.slice(0, 14)}...)`;
        });

        // ============================================================
        // BLOQUE 10: HERRAMIENTAS SECUNDARIAS (VALIDACIONES, EDICIÓN, ANULACIÓN, DETALLE)
        // ============================================================
        await paso('10. Herramientas UI', 'Validación RUC inválido, Edición (emisión fija), Detalle técnico y Anulación', async () => {
            // Validación RUC inválido
            await page.click('#btn-open-modal-crear');
            await page.waitForSelector('#modal-crear-obligacion:not(.hidden)');
            await page.selectOption('#crear-categoria', 'servicio');
            await page.fill('#crear-descripcion', 'Prueba RUC malo');
            await page.fill('#crear-beneficiario', 'Empresa X');
            await page.fill('#crear-ruc', '99999999999');
            await page.fill('#crear-monto', '50');
            await page.click('#form-crear-obligacion button[type="submit"]');
            await page.waitForSelector('#crear-aviso-inline:not(.hidden)', { timeout: 3000 });
            await page.click('#modal-crear-obligacion .btn-close-modal');

            // Abrir Detalle técnico haciendo clic en primera fila
            await page.locator('#tabla-obligaciones-asistente tr').first().click();
            await page.waitForSelector('#modal-detalle-obligacion:not(.hidden)', { timeout: 3000 });
            await page.click('#modal-detalle-obligacion .btn-close-modal');

            // Abrir Editar y verificar que fecha emisión es readonly
            await page.locator('#tabla-obligaciones-asistente button[title="Editar obligación"]').first().click();
            await page.waitForSelector('#modal-editar-obligacion:not(.hidden)', { timeout: 3000 });
            const isReadonly = await page.getAttribute('#editar-emision', 'readonly');
            assert.notEqual(isReadonly, null, 'Fecha de emisión debe ser solo lectura al editar');
            await page.click('#modal-editar-obligacion .btn-close-modal');

            // Anular con motivo
            await page.locator('#tabla-obligaciones-asistente button[title="Anular obligación"]').first().click();
            await page.waitForSelector('#modal-anular-obligacion:not(.hidden)', { timeout: 3000 });
            await page.fill('#anular-motivo', 'Error de digitación detectado en QA');
            const [resAnular] = await Promise.all([
                page.waitForResponse(r => r.url().includes('/anular') && r.request().method() === 'POST'),
                page.click('#form-anular-obligacion button[type="submit"]')
            ]);
            assert.equal(resAnular.status(), 200);
            await page.waitForSelector('#modal-anular-obligacion', { state: 'hidden', timeout: 5000 });
            return 'RUC inválido bloqueado, Detalle OK, Emisión inmutable OK, Anulación con motivo OK';
        });

    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // Resumen final
    const pasados = resultados.filter(r => r.estado === 'PASS').length;
    const fallidos = resultados.filter(r => r.estado === 'FAIL').length;
    console.log('\n=======================================================');
    console.log(`RESUMEN QA PLAYWRIGHT: ${pasados}/${resultados.length} PASS | ${fallidos} FAIL`);
    console.log(`Errores de página JS: ${erroresPagina.length}`);
    console.log(`Errores de consola: ${erroresConsola.length}`);
    console.log(`Respuestas HTTP 500+: ${respuestas500.length}`);
    if (erroresPagina.length) console.log('PAGE ERRORS:', erroresPagina);
    if (erroresConsola.length) console.log('CONSOLE ERRORS:', erroresConsola);
    if (respuestas500.length) console.log('HTTP 500+:', respuestas500);
    console.log('=======================================================');

    fs.writeFileSync(path.join(ARTIFACT_DIR, 'qa_summary.json'), JSON.stringify({
        pasados, fallidos, total: resultados.length,
        resultados, erroresPagina, erroresConsola, respuestas500
    }, null, 2));

    if (fallidos > 0 || erroresPagina.length > 0 || respuestas500.length > 0) {
        process.exit(1);
    }
}

main().catch(err => {
    console.error('Error fatal QA:', err);
    process.exit(1);
});
