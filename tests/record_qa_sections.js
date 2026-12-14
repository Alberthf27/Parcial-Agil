const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { chromium } = require('playwright');

const OUT_DIR = process.env.QA_VIDEO_DIR || path.join(os.tmpdir(), 'cg-qa-videos');
fs.mkdirSync(OUT_DIR, { recursive: true });

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-qa-vid-'));
process.env.LOCAL_DB_PATH = path.join(tmpDir, 'vid_db.json');
process.env.MP_PUBLIC_KEY = 'TEST-11111111-2222-3333-4444-555555555555';
process.env.MP_ACCESS_TOKEN = 'TEST-9999999999999999-000000-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123456789';

const db = require('../src/db');
const app = require('../src/server');
const { ahoraPeru } = require('../src/validacion');

async function grabarSeccion(browser, nombreArchivo, fn) {
    const vidTmp = fs.mkdtempSync(path.join(tmpDir, 'sec-'));
    const context = await browser.newContext({
        viewport: { width: 1280, height: 720 },
        permissions: ['notifications'],
        recordVideo: { dir: vidTmp, size: { width: 1280, height: 720 } }
    });
    const page = await context.newPage();
    try {
        await fn(page);
    } finally {
        const video = page.video();
        await context.close();
        const rawPath = await video.path();
        const destino = path.join(OUT_DIR, nombreArchivo);
        fs.copyFileSync(rawPath, destino);
        console.log(`🎬 Grabado: ${destino} (${(fs.statSync(destino).size / 1024).toFixed(1)} KB)`);
    }
}

async function login(page, baseUrl, user, pass) {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.fill('#login-username', user);
    await page.fill('#login-password', pass);
    await page.click('#form-login button[type="submit"]');
    await page.waitForSelector(user === 'gerente' ? '#module-gerente:not(.hidden)' : '#module-asistente:not(.hidden)', { timeout: 8000 });
    await page.waitForTimeout(500);
}

async function main() {
    await db.initDatabase();
    const server = await new Promise(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const hoy = ahoraPeru().slice(0, 10);

    const voucher1Path = path.join(tmpDir, 'voucher_original.png');
    const voucher1CopiaPath = path.join(tmpDir, 'voucher_renombrado.png');
    const voucher2Path = path.join(tmpDir, 'voucher_distinto.png');
    const img1 = await sharp({ create: { width: 160, height: 100, channels: 3, background: { r: 15, g: 118, b: 110 } } }).png().toBuffer();
    const img2 = await sharp({ create: { width: 160, height: 100, channels: 3, background: { r: 30, g: 64, b: 175 } } }).png().toBuffer();
    fs.writeFileSync(voucher1Path, img1);
    fs.writeFileSync(voucher1CopiaPath, img1);
    fs.writeFileSync(voucher2Path, img2);

    const browser = await chromium.launch({
        executablePath: '/usr/bin/google-chrome',
        headless: true,
        slowMo: 220,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
    });

    try {
        // ============================================================
        // VIDEO 1: REQ 1 — LOGIN, FILTROS TEMPORALES Y REPORTE PDF
        // ============================================================
        await grabarSeccion(browser, 'video_01_filtros_y_pdf.webm', async (page) => {
            await page.goto(baseUrl, { waitUntil: 'networkidle' });
            // Rechazo de clave mala
            await page.fill('#login-username', 'asistente');
            await page.fill('#login-password', 'incorrecta');
            await page.click('#form-login button[type="submit"]');
            await page.waitForTimeout(700);

            // Login correcto asistente
            await page.fill('#login-password', 'asistente123');
            await page.click('#form-login button[type="submit"]');
            await page.waitForSelector('#module-asistente:not(.hidden)');
            await page.waitForTimeout(800);

            // Probar los 3 modos de filtro temporal
            await page.selectOption('#filtro-modo-asistente', 'periodo');
            await page.waitForTimeout(800);
            await page.selectOption('#filtro-modo-asistente', 'emision');
            await page.waitForTimeout(800);
            await page.selectOption('#filtro-modo-asistente', 'actual');
            await page.waitForTimeout(800);
            // Simular corte a mes futuro
            await page.selectOption('#filtro-mes-asistente', '12');
            await page.waitForTimeout(900);
        });

        // ============================================================
        // VIDEO 2: REQ 2 — MERCADO PAGO (ADMIN + YAPE/TARJETA) Y ANTI-FRAUDE
        // ============================================================
        await grabarSeccion(browser, 'video_02_mercadopago_y_antifraude.webm', async (page) => {
            // 1. Gerente configura Yape + Tarjeta
            await login(page, baseUrl, 'gerente', 'gerente123');
            await page.click('#mp-configurar');
            await page.waitForSelector('#mp-ajustes[open]');
            await page.check('#mp-form-ajustes input[value="yape"]');
            await page.check('#mp-form-ajustes input[value="tarjeta"]');
            await page.fill('#mp-admin-nota', 'Visa Empresarial •••• 0604 / Yape Gerencia');
            await page.fill('#mp-admin-correo', 'gerencia@castillorobles.pe');
            await page.waitForTimeout(700);
            await page.click('#mp-form-ajustes button[type="submit"]');
            await page.waitForTimeout(800);

            // 2. Asistente crea deuda de proveedor y abre pago directo MP
            await page.click('#btn-logout');
            await page.waitForSelector('#view-login:not(.hidden)');
            await login(page, baseUrl, 'asistente', 'asistente123');

            await page.click('#btn-open-modal-crear');
            await page.waitForSelector('#modal-crear-obligacion:not(.hidden)');
            await page.selectOption('#crear-categoria', 'proveedores');
            await page.fill('#crear-serie', 'F001');
            await page.fill('#crear-numero', '00005501');
            await page.fill('#crear-descripcion', 'Insumos Proveedor Demo MP');
            await page.fill('#crear-beneficiario', 'Distribuidora Andina SAC');
            await page.fill('#crear-ruc', '20601234567');
            await page.fill('#crear-monto', '150.00');
            await page.fill('#crear-emision', hoy);
            await page.fill('#crear-vencimiento', hoy);
            await page.click('#form-crear-obligacion button[type="submit"]');
            await page.waitForSelector('#modal-crear-obligacion', { state: 'hidden' });
            await page.waitForTimeout(500);

            await page.fill('#buscador-asistente', 'Proveedor Demo MP');
            await page.waitForTimeout(500);
            await page.locator('#tabla-obligaciones-asistente button:has-text("Pagar")').first().click();
            await page.waitForSelector('#mp-proveedor-box:not(.hidden)');
            await page.waitForTimeout(600);
            await page.click('#btn-abrir-mp');
            await page.waitForSelector('#mp-orden[open]');
            await page.waitForTimeout(900);
            await page.click('#mp-tab-tarjeta');
            await page.waitForTimeout(900);
            await page.click('#mp-orden form[method="dialog"] button');
            await page.click('#modal-pagar-obligacion .btn-close-modal');
            await page.fill('#buscador-asistente', '');
            await page.waitForTimeout(400);

            // 3. Anti-fraude: pagar #1, luego intentar duplicar imagen renombrada y N° operación
            await page.locator('#tabla-obligaciones-asistente button:has-text("Pagar")').first().click();
            await page.waitForSelector('#modal-pagar-obligacion:not(.hidden)');
            await page.fill('#pagar-nro-operacion', '884422');
            await page.setInputFiles('#pagar-archivo', voucher1Path);
            await page.check('#pagar-declaracion-responsabilidad');
            await page.click('#btn-submit-pago');
            await page.waitForSelector('#modal-pagar-obligacion', { state: 'hidden' });
            await page.waitForTimeout(600);

            await page.locator('#tabla-obligaciones-asistente button:has-text("Pagar")').first().click();
            await page.waitForSelector('#modal-pagar-obligacion:not(.hidden)');
            await page.fill('#pagar-nro-operacion', '884423');
            await page.setInputFiles('#pagar-archivo', voucher1CopiaPath);
            await page.check('#pagar-declaracion-responsabilidad');
            await page.click('#btn-submit-pago');
            await page.waitForTimeout(900);

            await page.fill('#pagar-nro-operacion', '884422');
            await page.setInputFiles('#pagar-archivo', voucher2Path);
            await page.check('#pagar-declaracion-responsabilidad');
            await page.click('#btn-submit-pago');
            await page.waitForTimeout(1000);
            await page.click('#modal-pagar-obligacion .btn-close-modal');
        });

        // ============================================================
        // VIDEO 3: REQ 3 & PRÉSTAMOS — INTERÉS COMPUESTO, EDICIÓN Y ANULACIÓN
        // ============================================================
        await grabarSeccion(browser, 'video_03_prestamo_compuesto_y_herramientas.webm', async (page) => {
            await login(page, baseUrl, 'asistente', 'asistente123');
            await page.click('#btn-open-modal-crear');
            await page.waitForSelector('#modal-crear-obligacion:not(.hidden)');
            await page.selectOption('#crear-categoria', 'prestamo');
            await page.fill('#crear-descripcion', 'Préstamo Maquinaria Compuesto');
            await page.fill('#crear-beneficiario', 'Financiera Demo SAC');
            await page.fill('#crear-ruc', '20555999111');
            await page.fill('#crear-monto', '1000');
            await page.selectOption('#crear-tipo-interes', 'compuesto');
            await page.fill('#crear-interes', '5');
            await page.check('#modalidad-auto');
            await page.fill('#crear-num-cuotas', '3');
            await page.waitForTimeout(1100);
            await page.click('#form-crear-obligacion button[type="submit"]');
            await page.waitForSelector('#modal-crear-obligacion', { state: 'hidden' });
            await page.waitForTimeout(700);

            // Detalle técnico y Anulación formal
            await page.locator('#tabla-obligaciones-asistente tr').first().click();
            await page.waitForSelector('#modal-detalle-obligacion:not(.hidden)');
            await page.waitForTimeout(800);
            await page.click('#modal-detalle-obligacion .btn-close-modal');

            await page.locator('#tabla-obligaciones-asistente button[title="Anular obligación"]').first().click();
            await page.waitForSelector('#modal-anular-obligacion:not(.hidden)');
            await page.fill('#anular-motivo', 'Error de digitación verificado en QA');
            await page.waitForTimeout(600);
            await page.click('#form-anular-obligacion button[type="submit"]');
            await page.waitForSelector('#modal-anular-obligacion', { state: 'hidden' });
            await page.waitForTimeout(800);
        });

        // ============================================================
        // VIDEO 4: REQ 4 — DASHBOARD GERENTE Y GRÁFICO DINÁMICO 12 MESES
        // ============================================================
        await grabarSeccion(browser, 'video_04_grafico_12_meses_gerente.webm', async (page) => {
            await login(page, baseUrl, 'gerente', 'gerente123');
            await page.waitForTimeout(800);
            await page.click('#btn-grafico-anual');
            await page.waitForSelector('#anual[open]');
            await page.waitForTimeout(900);
            // Navegar por distintos meses en Nivel 2
            await page.locator('#barras > button').nth(9).click();
            await page.waitForTimeout(800);
            await page.locator('#barras > button').nth(10).click();
            await page.waitForTimeout(800);
            await page.locator('#barras > button').last().click();
            await page.waitForTimeout(1100);
        });
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    console.log('✅ Las 4 grabaciones por sección finalizaron correctamente.');
}

main().catch(err => {
    console.error('Error grabando videos QA:', err);
    process.exit(1);
});
