// importador.js — Importador universal de Excel (.xlsx/.xls), CSV y cuadros de doble entrada (matriz)
window.ImportadorExcel = (() => {
    const el = id => document.getElementById(id);

    const MESES_MAP = {
        ene: 1, enero: 1, jan: 1, january: 1,
        feb: 2, febrero: 2, february: 2,
        mar: 3, marzo: 3, march: 3,
        abr: 4, abril: 4, apr: 4, april: 4,
        may: 5, mayo: 5,
        jun: 6, junio: 6, june: 6,
        jul: 7, julio: 7, july: 7,
        ago: 8, agosto: 8, aug: 8, august: 8,
        sep: 9, set: 9, sept: 9, septiembre: 9, setiembre: 9, september: 9,
        oct: 10, octubre: 10, october: 10,
        nov: 11, noviembre: 11, november: 11,
        dic: 12, diciembre: 12, dec: 12, december: 12
    };

    const CAT_MAP = {
        servicio: 'servicio', servicios: 'servicio', luz: 'servicio', agua: 'servicio', internet: 'servicio', alquiler: 'servicio',
        impuesto: 'impuesto', impuestos: 'impuesto', sunat: 'impuesto', igv: 'impuesto', renta: 'impuesto', tributo: 'impuesto',
        proveedor: 'proveedores', proveedores: 'proveedores', insumo: 'proveedores', insumos: 'proveedores', compra: 'proveedores',
        prestamo: 'prestamo', prestamos: 'prestamo', credito: 'prestamo', banco: 'prestamo', cuota: 'prestamo', financiamiento: 'prestamo'
    };

    let workbookActual = null;
    let rawRows = [];
    let modo = 'matriz'; // 'matriz' | 'lista'
    let columnasMatriz = []; // [{ idx, titulo, activo, periodo }]
    let mapeoLista = {}; // { colIdx: campo }
    let registrosListos = [];

    function sinTildes(s) {
        return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    }

    function ultimoDiaMes(anio, mes) {
        return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
    }

    function fechaDesdePeriodo(periodo, diaSel) {
        const m = /^(\d{4})-(\d{2})$/.exec(String(periodo || '').trim());
        if (!m) return '';
        const y = Number(m[1]);
        const mo = Number(m[2]);
        if (y < 2020 || y > 2035 || mo < 1 || mo > 12) return '';
        const maxD = ultimoDiaMes(y, mo);
        const d = diaSel === 'fin' ? maxD : Math.min(Math.max(1, Number(diaSel) || maxD), maxD);
        return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }

    function sumarMesesYM(anio, mes, offset) {
        const dt = new Date(Date.UTC(anio, (mes - 1) + offset, 1));
        return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    }

    // Limpia montos de cualquier Excel: "S/ 1,250.50", "1.250,50", "$450", "(120.00)", "-"
    function limpiarMonto(val) {
        if (typeof val === 'number') {
            if (!Number.isFinite(val)) return 0;
            return Math.round(val * 100) / 100;
        }
        let s = String(val ?? '').trim();
        if (!s || /^[-—–]+$/.test(s)) return 0;
        const esNeg = /[-−(]/.test(s);
        s = s.replace(/[^\d.,]/g, '');
        if (!s) return 0;
        const lastComma = s.lastIndexOf(',');
        const lastDot = s.lastIndexOf('.');
        if (lastComma > -1 && lastDot > -1) {
            if (lastComma > lastDot) {
                // Formato europeo: 1.250,50
                s = s.replace(/\./g, '').replace(',', '.');
            } else {
                // Formato US/PE: 1,250.50
                s = s.replace(/,/g, '');
            }
        } else if (lastComma > -1) {
            const decPart = s.slice(lastComma + 1);
            if (decPart.length === 1 || decPart.length === 2) {
                s = s.replace(',', '.');
            } else {
                s = s.replace(/,/g, '');
            }
        }
        const n = Number(s);
        if (!Number.isFinite(n)) return 0;
        const r = Math.round(n * 100) / 100;
        return esNeg ? -r : r;
    }

    function serialExcelAIso(serial) {
        if (typeof serial !== 'number' || serial < 40000 || serial > 60000) return '';
        const ms = Math.round((serial - 25569) * 86400 * 1000);
        const dt = new Date(ms);
        if (Number.isNaN(dt.getTime())) return '';
        const y = dt.getUTCFullYear();
        if (y < 2020 || y > 2035) return '';
        return dt.toISOString().slice(0, 10);
    }

    // Interpreta encabezados de meses/periodos: "Ene", "Oct-26", "2026-11", "11/2026", "Mes 1", "Cuota 3", serial Excel
    function detectarPeriodoHeader(rawHeader, anioBase, indiceMesSecuencial = 0) {
        if (typeof rawHeader === 'number') {
            const iso = serialExcelAIso(rawHeader);
            if (iso) return iso.slice(0, 7);
        }
        const raw = String(rawHeader ?? '').trim();
        if (!raw) return '';
        const limpio = sinTildes(raw);

        // Omitir columnas resumen obvias
        if (/\b(total|subtotal|suma|promedio|tasa|tea|tem|interes|capital|saldo|nro|item|codigo|ruc|dni)\b/.test(limpio)) {
            return '';
        }

        // YYYY-MM o YYYY/MM
        let m = /^(20\d{2})[-/.](0?[1-9]|1[0-2])(?:[-/.]\d{1,2})?$/.exec(limpio);
        if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}`;

        // MM/YYYY o DD/MM/YYYY
        m = /^(?:(0?[1-9]|[12]\d|3[01])[-/.])?(0?[1-9]|1[0-2])[-/.](20\d{2}|\d{2})$/.exec(limpio);
        if (m) {
            const yy = m[3].length === 2 ? Number('20' + m[3]) : Number(m[3]);
            return `${yy}-${String(m[2]).padStart(2, '0')}`;
        }

        // Nombre de mes con o sin año ("Oct", "Oct-26", "Diciembre 2026", "Ene 27")
        for (const [nombre, numMes] of Object.entries(MESES_MAP)) {
            const re = new RegExp(`(?:^|[^a-z])${nombre}(?:[^a-z]|$)`);
            if (re.test(limpio)) {
                const yrMatch = /(20\d{2})|(?:[-/\s'](\d{2}))\b/.exec(limpio);
                const yr = yrMatch
                    ? (yrMatch[1] ? Number(yrMatch[1]) : Number('20' + yrMatch[2]))
                    : anioBase;
                return `${yr}-${String(numMes).padStart(2, '0')}`;
            }
        }

        // "Mes 1", "Cuota 2", "Periodo 3", "M1", "P2"
        m = /^(?:mes|cuota|periodo|m|p)\s*#?\s*(\d{1,2})$/.exec(limpio);
        if (m) {
            const num = Math.max(1, Number(m[1]));
            const mesInicio = new Date().getMonth() + 1;
            return sumarMesesYM(anioBase, mesInicio, num - 1);
        }

        if (indiceMesSecuencial > 0) {
            return sumarMesesYM(anioBase, 1, indiceMesSecuencial - 1);
        }
        return '';
    }

    // Interpreta una celda de fecha en modo Lista
    function limpiarFecha(val, anioBase, diaDef) {
        if (typeof val === 'number') {
            return serialExcelAIso(val);
        }
        const s = String(val ?? '').trim();
        if (!s) return '';
        // YYYY-MM-DD
        let m = /^(20\d{2})[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])$/.exec(s);
        if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
        // DD/MM/YYYY o DD-MM-YY
        m = /^(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|1[0-2])[-/.](20\d{2}|\d{2})$/.exec(s);
        if (m) {
            const yy = m[3].length === 2 ? Number('20' + m[3]) : Number(m[3]);
            return `${yy}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
        }
        const per = detectarPeriodoHeader(s, anioBase, 0);
        if (per) return fechaDesdePeriodo(per, diaDef);
        return '';
    }

    function detectarSeparador(texto) {
        const sep = el('imp-sep')?.value || 'auto';
        if (sep !== 'auto') return sep === '\\t' ? '\t' : sep;
        const muestra = texto.split(/\r?\n/).filter(l => l.trim()).slice(0, 8).join('\n');
        const candidatos = ['\t', ';', ',', '|'];
        let mejor = '\t';
        let max = 0;
        for (const c of candidatos) {
            const cnt = (muestra.match(new RegExp(c === '|' ? '\\|' : c, 'g')) || []).length;
            if (cnt > max) { max = cnt; mejor = c; }
        }
        return max > 0 ? mejor : '\t';
    }

    function parseTextoDelimitado(texto) {
        const sep = detectarSeparador(texto);
        const filas = [];
        let fila = [];
        let celda = '';
        let enComillas = false;
        const limpio = texto.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

        for (let i = 0; i < limpio.length; i++) {
            const ch = limpio[i];
            if (enComillas) {
                if (ch === '"' && limpio[i + 1] === '"') {
                    celda += '"';
                    i++;
                } else if (ch === '"') {
                    enComillas = false;
                } else {
                    celda += ch;
                }
            } else if (ch === '"' && celda === '') {
                enComillas = true;
            } else if (ch === sep) {
                fila.push(celda.trim());
                celda = '';
            } else if (ch === '\n') {
                fila.push(celda.trim());
                if (fila.some(x => x !== '')) filas.push(fila);
                fila = [];
                celda = '';
            } else {
                celda += ch;
            }
        }
        fila.push(celda.trim());
        if (fila.some(x => x !== '')) filas.push(fila);
        return filas;
    }

    function normalizarMatriz(filas) {
        const maxCols = Math.min(40, Math.max(0, ...filas.map(r => r.length)));
        return filas.map(r => {
            const out = new Array(maxCols).fill('');
            for (let c = 0; c < maxCols; c++) {
                const v = r[c];
                out[c] = v === null || v === undefined ? '' : v;
            }
            return out;
        });
    }

    function obtenerHeaders() {
        const hIdx = Number(el('imp-fila-header')?.value || 1) - 1;
        const numCols = rawRows[0]?.length || 0;
        const row = (hIdx >= 0 && rawRows[hIdx]) ? rawRows[hIdx] : [];
        return Array.from({ length: numCols }, (_, c) => {
            const val = row[c];
            const txt = val !== undefined && val !== null && String(val).trim() !== ''
                ? String(val).trim()
                : `Columna ${c + 1}`;
            return { idx: c, raw: val, titulo: txt };
        });
    }

    function setModo(nuevoModo) {
        modo = nuevoModo;
        const btnMat = el('imp-modo-matriz');
        const btnLis = el('imp-modo-lista');
        if (btnMat) {
            btnMat.className = modo === 'matriz'
                ? 'py-1.5 px-2 rounded text-xs font-semibold bg-slate-900 text-white'
                : 'py-1.5 px-2 rounded text-xs font-semibold text-slate-700 hover:text-slate-900';
        }
        if (btnLis) {
            btnLis.className = modo === 'lista'
                ? 'py-1.5 px-2 rounded text-xs font-semibold bg-slate-900 text-white'
                : 'py-1.5 px-2 rounded text-xs font-semibold text-slate-700 hover:text-slate-900';
        }
        el('imp-panel-matriz')?.classList.toggle('hidden', modo !== 'matriz');
        el('imp-panel-lista')?.classList.toggle('hidden', modo !== 'lista');
        recalcularPreview();
    }

    function autoConfigurarColumnas() {
        const headers = obtenerHeaders();
        const anioBase = Number(el('imp-mat-anio')?.value) || new Date().getFullYear();

        // Contar cuántas columnas parecen meses/periodos para decidir automáticamente Matriz vs Lista
        let mesesDetectados = 0;
        columnasMatriz = headers.map(h => {
            const per = detectarPeriodoHeader(h.raw, anioBase, 0);
            if (per) mesesDetectados++;
            return { idx: h.idx, titulo: h.titulo, activo: Boolean(per), periodo: per };
        });

        // Auto-mapeo para Modo Lista
        mapeoLista = {};
        const usados = new Set();
        const asignar = (colIdx, campo) => {
            if (!usados.has(campo)) {
                mapeoLista[colIdx] = campo;
                usados.add(campo);
            }
        };
        for (const h of headers) {
            const t = sinTildes(h.titulo);
            if (/(concepto|descripcion|detalle|glosa|item|deuda|prestamo|obligacion)/.test(t)) asignar(h.idx, 'descripcion');
            else if (/(beneficiario|proveedor|acreedor|entidad|banco|empresa|razon|cliente|nombre)/.test(t)) asignar(h.idx, 'beneficiario');
            else if (/(ruc|dni|documento|identidad)/.test(t)) asignar(h.idx, 'ruc');
            else if (/(emision|emitido|creacion)/.test(t)) asignar(h.idx, 'emision');
            else if (/(vencimiento|vence|fecha_pago|f\.?\s*venc|fecha)/.test(t)) asignar(h.idx, 'vencimiento');
            else if (/(monto|importe|valor|pago|total|saldo|capital)/.test(t) && !/nro|num|cant/.test(t)) asignar(h.idx, 'monto');
            else if (/cuota/.test(t)) asignar(h.idx, 'cuota_info');
            else if (/(categoria|tipo|rubro)/.test(t)) asignar(h.idx, 'categoria');
            else if (/(serie)/.test(t)) asignar(h.idx, 'serie');
            else if (/(numero|nro|correlativo)/.test(t)) asignar(h.idx, 'numero');
            else if (/(periodo|mes)/.test(t)) asignar(h.idx, 'cuota_info');
        }
        if (!usados.has('descripcion') && headers.length) mapeoLista[0] = 'descripcion';

        // Poblar selectores de Matriz (Concepto, Beneficiario, RUC)
        const selCon = el('imp-mat-concepto');
        const selBen = el('imp-mat-benef');
        const selRuc = el('imp-mat-ruc');
        if (selCon && selBen && selRuc) {
            selCon.replaceChildren();
            selBen.replaceChildren(new Option('— Igual al concepto / por defecto —', '-1'));
            selRuc.replaceChildren(new Option('— Usar RUC/DNI por defecto —', '-1'));
            for (const h of headers) {
                selCon.add(new Option(`${h.idx + 1}. ${h.titulo}`, String(h.idx)));
                selBen.add(new Option(`${h.idx + 1}. ${h.titulo}`, String(h.idx)));
                selRuc.add(new Option(`${h.idx + 1}. ${h.titulo}`, String(h.idx)));
            }
            const colCon = headers.find(h => mapeoLista[h.idx] === 'descripcion') || headers.find(h => !columnasMatriz[h.idx]?.activo) || headers[0];
            const colBen = headers.find(h => mapeoLista[h.idx] === 'beneficiario' && h.idx !== colCon?.idx);
            const colRuc = headers.find(h => mapeoLista[h.idx] === 'ruc');
            if (colCon) selCon.value = String(colCon.idx);
            if (colBen) selBen.value = String(colBen.idx);
            if (colRuc) selRuc.value = String(colRuc.idx);
        }

        renderControlesMatriz();
        renderControlesLista();

        // Auto-elegir modo: si hay 2+ columnas de meses -> Matriz; si no -> Lista
        setModo(mesesDetectados >= 2 ? 'matriz' : 'lista');
    }

    function renderControlesMatriz() {
        const cont = el('imp-mat-columnas');
        if (!cont) return;
        const colCon = Number(el('imp-mat-concepto')?.value ?? -1);
        const colBen = Number(el('imp-mat-benef')?.value ?? -1);
        const colRuc = Number(el('imp-mat-ruc')?.value ?? -1);

        cont.replaceChildren();
        for (const col of columnasMatriz) {
            if (col.idx === colCon || col.idx === colBen || col.idx === colRuc) {
                col.activo = false;
                continue;
            }
            const card = document.createElement('div');
            card.className = 'p-2 rounded bg-white border border-slate-300 space-y-1';

            const top = document.createElement('label');
            top.className = 'flex items-center gap-1.5 cursor-pointer font-semibold text-[11px] text-slate-900 truncate';
            const chk = document.createElement('input');
            chk.type = 'checkbox';
            chk.checked = col.activo;
            chk.className = 'w-3.5 h-3.5 accent-blue-600 shrink-0';
            chk.onchange = () => {
                col.activo = chk.checked;
                if (col.activo && !col.periodo) {
                    const anio = Number(el('imp-mat-anio')?.value) || new Date().getFullYear();
                    col.periodo = `${anio}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
                    inpMes.value = col.periodo;
                }
                recalcularPreview();
            };
            const span = document.createElement('span');
            span.className = 'truncate';
            span.title = col.titulo;
            span.textContent = `${col.idx + 1}. ${col.titulo}`;
            top.append(chk, span);

            const inpMes = document.createElement('input');
            inpMes.type = 'month';
            inpMes.value = col.periodo || '';
            inpMes.className = 'w-full px-1.5 py-1 rounded border text-[11px] font-mono';
            inpMes.onchange = () => {
                col.periodo = inpMes.value;
                if (col.periodo && !col.activo) {
                    col.activo = true;
                    chk.checked = true;
                }
                recalcularPreview();
            };

            card.append(top, inpMes);
            cont.append(card);
        }
    }

    function renderControlesLista() {
        const cont = el('imp-lista-mapeo');
        if (!cont) return;
        const headers = obtenerHeaders();
        const campos = [
            ['', '— Omitir columna —'],
            ['descripcion', 'Concepto *'],
            ['beneficiario', 'Beneficiario / Proveedor'],
            ['ruc', 'RUC / DNI'],
            ['monto', 'Importe (S/) *'],
            ['vencimiento', 'Fecha Vencimiento *'],
            ['emision', 'Fecha Emisión'],
            ['categoria', 'Categoría'],
            ['cuota_info', 'Cuota / Referencia'],
            ['serie', 'Serie comprobante'],
            ['numero', 'Número comprobante']
        ];

        cont.replaceChildren();
        for (const h of headers) {
            const box = document.createElement('div');
            box.className = 'p-2 rounded bg-white border border-slate-300 space-y-1';
            const lbl = document.createElement('div');
            lbl.className = 'text-[11px] font-bold text-slate-800 truncate';
            lbl.title = h.titulo;
            lbl.textContent = `${h.idx + 1}. ${h.titulo}`;

            const sel = document.createElement('select');
            sel.className = 'w-full px-2 py-1 rounded border text-[11px]';
            for (const [val, txt] of campos) sel.add(new Option(txt, val));
            sel.value = mapeoLista[h.idx] || '';
            sel.onchange = () => {
                mapeoLista[h.idx] = sel.value;
                recalcularPreview();
            };

            box.append(lbl, sel);
            cont.append(box);
        }
    }

    function cargarFilasBrutas(filas) {
        rawRows = normalizarMatriz(filas);
        if (!rawRows.length) {
            el('imp-config-wrap')?.classList.add('hidden');
            registrosListos = [];
            renderPreview(0);
            return;
        }
        el('imp-config-wrap')?.classList.remove('hidden');

        // Auto-detectar primera fila de títulos (primera fila con >=2 celdas no vacías)
        let headerRow = 1;
        for (let i = 0; i < Math.min(rawRows.length, 10); i++) {
            const llenas = rawRows[i].filter(c => String(c ?? '').trim() !== '').length;
            if (llenas >= 2) {
                headerRow = i + 1;
                break;
            }
        }
        el('imp-fila-header').value = String(headerRow);
        el('imp-fila-desde').value = String(Math.min(rawRows.length, headerRow + 1));
        el('imp-fila-hasta').value = String(rawRows.length);
        el('imp-fila-desde').max = String(rawRows.length);
        el('imp-fila-hasta').max = String(rawRows.length);
        el('imp-fila-header').max = String(rawRows.length);

        autoConfigurarColumnas();
    }

    function esFilaTotal(texto) {
        const t = sinTildes(texto);
        return /^(total|totales|subtotal|sub total|suma|resumen|promedio|gran total)\b/.test(t);
    }

    function normalizarDoc(raw, defDoc) {
        const limpio = String(raw || '').replace(/\D/g, '');
        if (/^(?:\d{8}|(?:10|15|16|17|20)\d{9})$/.test(limpio) && !/^0+$/.test(limpio)) return limpio;
        const d = String(defDoc || '').replace(/\D/g, '');
        if (/^(?:\d{8}|(?:10|15|16|17|20)\d{9})$/.test(d) && !/^0+$/.test(d)) return d;
        return '';
    }

    function normalizarCategoria(raw, defCat) {
        const t = sinTildes(raw);
        for (const [k, v] of Object.entries(CAT_MAP)) {
            if (t.includes(k)) return v;
        }
        return defCat || 'prestamo';
    }

    function recalcularPreview() {
        const desde = Math.max(1, Number(el('imp-fila-desde')?.value) || 1) - 1;
        const hasta = Math.min(rawRows.length, Math.max(desde + 1, Number(el('imp-fila-hasta')?.value) || rawRows.length));
        const omitirTotales = Boolean(el('imp-omitir-totales')?.checked);
        const omitirCeros = Boolean(el('imp-omitir-ceros')?.checked);
        const defCat = el('imp-def-categoria')?.value || 'prestamo';
        const defBenef = (el('imp-def-benef')?.value || '').trim();
        const defRuc = (el('imp-def-ruc')?.value || '').trim();
        const defComp = el('imp-def-comprobante')?.value || 'Cronograma Bancario';
        const anioBase = Number(el('imp-mat-anio')?.value) || new Date().getFullYear();
        const diaSel = el('imp-mat-dia')?.value || 'fin';

        const alerta = el('imp-alerta');
        if (alerta) alerta.textContent = '';

        const rucBaseValido = normalizarDoc('', defRuc);
        if (!rucBaseValido && alerta) {
            alerta.textContent = 'Ingresa un RUC (11) o DNI (8) válido en "RUC/DNI por defecto".';
        }

        registrosListos = [];
        let omitidas = 0;

        if (modo === 'matriz') {
            const colCon = Number(el('imp-mat-concepto')?.value ?? 0);
            const colBen = Number(el('imp-mat-benef')?.value ?? -1);
            const colRuc = Number(el('imp-mat-ruc')?.value ?? -1);
            const colsActivas = columnasMatriz.filter(c => c.activo && c.periodo);

            for (let r = desde; r < hasta; r++) {
                const fila = rawRows[r];
                if (!fila) continue;
                const conceptoBase = String(fila[colCon] ?? '').trim();
                if (!conceptoBase) { omitidas++; continue; }
                if (omitirTotales && esFilaTotal(conceptoBase)) { omitidas++; continue; }

                const benefFila = colBen >= 0 ? String(fila[colBen] ?? '').trim() : '';
                const rucFila = colRuc >= 0 ? String(fila[colRuc] ?? '').trim() : '';
                const docFinal = normalizarDoc(rucFila, defRuc);
                if (!docFinal) { omitidas++; continue; }

                const benefFinal = (benefFila || defBenef || conceptoBase).slice(0, 150);

                const celdasValidas = [];
                for (const col of colsActivas) {
                    const monto = limpiarMonto(fila[col.idx]);
                    if (omitirCeros && monto <= 0) continue;
                    if (monto <= 0) { omitidas++; continue; }
                    const vence = fechaDesdePeriodo(col.periodo, diaSel);
                    if (!vence) { omitidas++; continue; }
                    celdasValidas.push({ col, monto, vence });
                }

                celdasValidas.forEach(({ col, monto, vence }, idxC) => {
                    const descFinal = `${conceptoBase} (${col.titulo})`.slice(0, 255);
                    if (descFinal.length < 3 || benefFinal.length < 2) { omitidas++; return; }

                    registrosListos.push({
                        categoria: defCat,
                        tipo_comprobante: defComp,
                        descripcion: descFinal,
                        beneficiario: benefFinal,
                        ruc_beneficiario: docFinal,
                        monto,
                        fecha_vencimiento: vence,
                        cuota_info: (defCat === 'prestamo' && celdasValidas.length > 1)
                            ? `Cuota ${idxC + 1} de ${celdasValidas.length}`
                            : null
                    });
                });
            }
        } else {
            // Modo Lista: 1 fila = 1 obligación
            const colDe = campo => {
                const entry = Object.entries(mapeoLista).find(([, v]) => v === campo);
                return entry ? Number(entry[0]) : -1;
            };
            const cDesc = colDe('descripcion');
            const cBen = colDe('beneficiario');
            const cRuc = colDe('ruc');
            const cMonto = colDe('monto');
            const cVenc = colDe('vencimiento');
            const cEmis = colDe('emision');
            const cCat = colDe('categoria');
            const cCuota = colDe('cuota_info');
            const cSerie = colDe('serie');
            const cNum = colDe('numero');

            const hoyIso = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);

            for (let r = desde; r < hasta; r++) {
                const fila = rawRows[r];
                if (!fila) continue;
                const desc = cDesc >= 0 ? String(fila[cDesc] ?? '').trim() : '';
                const benefRaw = cBen >= 0 ? String(fila[cBen] ?? '').trim() : '';
                if (!desc && !benefRaw) { omitidas++; continue; }
                if (omitirTotales && (esFilaTotal(desc) || esFilaTotal(benefRaw))) { omitidas++; continue; }

                const monto = cMonto >= 0 ? limpiarMonto(fila[cMonto]) : 0;
                if (omitirCeros && monto <= 0) { omitidas++; continue; }
                if (monto <= 0) { omitidas++; continue; }

                const vence = cVenc >= 0 ? limpiarFecha(fila[cVenc], anioBase, diaSel) : hoyIso;
                if (!vence) { omitidas++; continue; }

                const emis = cEmis >= 0 ? limpiarFecha(fila[cEmis], anioBase, diaSel) : '';
                const docFinal = normalizarDoc(cRuc >= 0 ? fila[cRuc] : '', defRuc);
                if (!docFinal) { omitidas++; continue; }

                const descFinal = (desc || benefRaw).slice(0, 255);
                const benefFinal = (benefRaw || defBenef || descFinal).slice(0, 150);
                if (descFinal.length < 3 || benefFinal.length < 2) { omitidas++; continue; }

                const catFinal = cCat >= 0 ? normalizarCategoria(fila[cCat], defCat) : defCat;
                const serie = cSerie >= 0 ? String(fila[cSerie] ?? '').trim() : '';
                const numero = cNum >= 0 ? String(fila[cNum] ?? '').trim() : '';
                const cuota = cCuota >= 0 ? String(fila[cCuota] ?? '').trim().slice(0, 50) : null;

                registrosListos.push({
                    categoria: catFinal,
                    tipo_comprobante: defComp,
                    descripcion: descFinal,
                    beneficiario: benefFinal,
                    ruc_beneficiario: docFinal,
                    monto,
                    fecha_emision: emis || undefined,
                    fecha_vencimiento: vence,
                    cuota_info: cuota || null,
                    serie: serie || null,
                    numero: numero || null
                });
            }
        }

        if (registrosListos.length > 500 && alerta) {
            alerta.textContent = `Se detectaron ${registrosListos.length} filas; recorta el rango para importar hasta 500 por lote.`;
        }
        renderPreview(omitidas);
    }

    function renderPreview(omitidas) {
        const tbody = el('imp-preview-tbody');
        const resumen = el('imp-resumen');
        const btn = el('btn-imp-confirmar');
        const total = registrosListos.length;
        const suma = registrosListos.reduce((a, r) => a + Number(r.monto || 0), 0);

        if (resumen) {
            resumen.textContent = total
                ? `${total} obligaciones listas · Total S/ ${suma.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${omitidas ? ` · (${omitidas} filas omitidas)` : ''}`
                : 'Sin obligaciones válidas con la configuración actual. Ajusta el formato, rango o columnas.';
        }
        if (btn) {
            btn.disabled = total === 0 || total > 500;
            btn.textContent = total > 0 ? `Importar ${total} obligaciones` : 'Importar obligaciones';
        }
        if (!tbody) return;
        tbody.replaceChildren();

        if (!total) {
            tbody.innerHTML = '<tr><td colspan="6" class="text-center py-5 text-xs text-slate-500">Carga un Excel o pega celdas arriba para ver la vista previa.</td></tr>';
            return;
        }

        const muestra = registrosListos.slice(0, 40);
        for (const r of muestra) {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td class="font-mono-numbers text-xs whitespace-nowrap"></td>
                <td class="font-medium text-slate-900 text-xs"></td>
                <td class="text-slate-700 text-xs"></td>
                <td class="font-mono text-xs whitespace-nowrap"></td>
                <td class="text-xs capitalize whitespace-nowrap"></td>
                <td class="text-right font-mono-numbers font-semibold text-xs whitespace-nowrap"></td>
            `;
            tr.cells[0].textContent = typeof formatFechaDDMMAA === 'function' ? formatFechaDDMMAA(r.fecha_vencimiento) : r.fecha_vencimiento;
            tr.cells[1].textContent = r.descripcion;
            tr.cells[2].textContent = r.beneficiario;
            tr.cells[3].textContent = r.ruc_beneficiario;
            tr.cells[4].textContent = r.categoria;
            tr.cells[5].textContent = `S/ ${Number(r.monto).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
            tbody.append(tr);
        }
        if (total > muestra.length) {
            const trMore = document.createElement('tr');
            trMore.innerHTML = `<td colspan="6" class="text-center py-2 text-[11px] text-slate-600 bg-slate-50">... y ${total - muestra.length} obligaciones más listas para importar.</td>`;
            tbody.append(trMore);
        }
    }

    function leerHojaWorkbook(nombreHoja) {
        if (!workbookActual || !window.XLSX) return;
        const sheet = workbookActual.Sheets[nombreHoja];
        if (!sheet) return;
        const rows = window.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' });
        cargarFilasBrutas(rows);
    }

    function procesarArchivo(file) {
        if (!file) return;
        const nombre = file.name.toLowerCase();
        if (/\.(csv|tsv|txt)$/.test(nombre)) {
            const reader = new FileReader();
            reader.onload = () => {
                workbookActual = null;
                el('imp-hoja-wrap')?.classList.add('hidden');
                const txt = String(reader.result || '');
                if (el('imp-texto')) el('imp-texto').value = txt.slice(0, 80000);
                cargarFilasBrutas(parseTextoDelimitado(txt));
            };
            reader.readAsText(file, 'utf-8');
            return;
        }

        if (!window.XLSX) {
            return Toast.error('No se cargó la librería de Excel. Recarga la página.');
        }
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const data = new Uint8Array(reader.result);
                workbookActual = window.XLSX.read(data, { type: 'array' });
                const nombres = workbookActual.SheetNames || [];
                const selHoja = el('imp-hoja');
                if (selHoja) {
                    selHoja.replaceChildren();
                    nombres.forEach(n => selHoja.add(new Option(n, n)));
                    el('imp-hoja-wrap')?.classList.toggle('hidden', nombres.length <= 1);
                }
                if (nombres.length) leerHojaWorkbook(nombres[0]);
            } catch {
                Toast.error('No se pudo leer el archivo Excel. Verifica que no esté dañado o con contraseña.');
            }
        };
        reader.readAsArrayBuffer(file);
    }

    function bindEvents() {
        const modal = el('modal-importar-excel');
        const btnAbrir = el('btn-open-modal-importar');
        if (!modal || !btnAbrir) return;

        btnAbrir.addEventListener('click', () => {
            modal.classList.remove('hidden');
            if (window.lucide) window.lucide.createIcons();
        });

        el('imp-archivo')?.addEventListener('change', e => {
            const file = e.target.files?.[0];
            if (file) procesarArchivo(file);
        });

        el('imp-hoja')?.addEventListener('change', e => leerHojaWorkbook(e.target.value));

        const reparseTexto = () => {
            const txt = el('imp-texto')?.value || '';
            if (!txt.trim()) return cargarFilasBrutas([]);
            workbookActual = null;
            el('imp-hoja-wrap')?.classList.add('hidden');
            cargarFilasBrutas(parseTextoDelimitado(txt));
        };
        el('imp-texto')?.addEventListener('input', reparseTexto);
        el('imp-sep')?.addEventListener('change', () => {
            if ((el('imp-texto')?.value || '').trim()) reparseTexto();
        });

        el('btn-imp-limpiar')?.addEventListener('click', () => {
            workbookActual = null;
            if (el('imp-archivo')) el('imp-archivo').value = '';
            if (el('imp-texto')) el('imp-texto').value = '';
            el('imp-hoja-wrap')?.classList.add('hidden');
            cargarFilasBrutas([]);
        });

        el('btn-imp-ejemplo')?.addEventListener('click', () => {
            const ejemplo = [
                'Concepto\tBanco\tOct-26\tNov-26\tDic-26\tEne-27\tTotal',
                'Préstamo Capital Trabajo (TEM 2.5%)\tBCP\tS/ 1,245.80\tS/ 1,245.80\tS/ 1,245.80\tS/ 1,245.80\tS/ 4,983.20',
                'Leasing Maquinaria\tBBVA\t890.50\t890.50\t890.50\t0\t2,671.50',
                'Línea Crédito Proveedores\tInterbank\t0\t540.00\t540.00\t540.00\t1,620.00',
                'TOTAL MENSUAL\t\t2,136.30\t2,676.30\t2,676.30\t1,785.80\t9,274.70'
            ].join('\n');
            if (el('imp-texto')) el('imp-texto').value = ejemplo;
            reparseTexto();
        });

        el('imp-modo-matriz')?.addEventListener('click', () => setModo('matriz'));
        el('imp-modo-lista')?.addEventListener('click', () => setModo('lista'));

        el('imp-fila-header')?.addEventListener('change', () => {
            const h = Number(el('imp-fila-header').value) || 0;
            if (Number(el('imp-fila-desde').value) <= h) {
                el('imp-fila-desde').value = String(Math.min(rawRows.length, h + 1));
            }
            autoConfigurarColumnas();
        });

        ['imp-fila-desde', 'imp-fila-hasta', 'imp-omitir-totales', 'imp-omitir-ceros',
            'imp-mat-dia', 'imp-def-categoria', 'imp-def-benef', 'imp-def-ruc', 'imp-def-comprobante']
            .forEach(id => {
                el(id)?.addEventListener('input', recalcularPreview);
                el(id)?.addEventListener('change', recalcularPreview);
            });

        el('imp-mat-anio')?.addEventListener('change', autoConfigurarColumnas);
        ['imp-mat-concepto', 'imp-mat-benef', 'imp-mat-ruc'].forEach(id => {
            el(id)?.addEventListener('change', () => {
                renderControlesMatriz();
                recalcularPreview();
            });
        });

        el('btn-imp-cols-todas')?.addEventListener('click', () => {
            const anio = Number(el('imp-mat-anio')?.value) || new Date().getFullYear();
            let seq = 1;
            const colCon = Number(el('imp-mat-concepto')?.value ?? -1);
            const colBen = Number(el('imp-mat-benef')?.value ?? -1);
            const colRuc = Number(el('imp-mat-ruc')?.value ?? -1);
            for (const c of columnasMatriz) {
                if (c.idx === colCon || c.idx === colBen || c.idx === colRuc) continue;
                const det = detectarPeriodoHeader(c.titulo, anio, 0);
                if (det) {
                    c.periodo = det;
                    c.activo = true;
                } else if (!/total|subtotal|suma/i.test(c.titulo)) {
                    c.periodo = c.periodo || sumarMesesYM(anio, 1, seq - 1);
                    c.activo = true;
                    seq++;
                }
            }
            renderControlesMatriz();
            recalcularPreview();
        });

        el('btn-imp-cols-ninguna')?.addEventListener('click', () => {
            for (const c of columnasMatriz) c.activo = false;
            renderControlesMatriz();
            recalcularPreview();
        });

        el('btn-imp-confirmar')?.addEventListener('click', async () => {
            if (!registrosListos.length) return;
            const btn = el('btn-imp-confirmar');
            await window.conCarga(btn, `Importando ${registrosListos.length}...`, async () => {
                try {
                    const res = await API.importarObligaciones(registrosListos);
                    if (!res.ok) {
                        Toast.error(res.mensaje || 'No se pudieron importar las obligaciones.');
                        return;
                    }
                    modal.classList.add('hidden');
                    Toast.success(res.mensaje || `Se importaron ${res.total} obligaciones.`);
                    if (window.AsistenteModule) await window.AsistenteModule.cargarObligaciones();
                } catch {
                    Toast.error('Error de conexión al importar el lote.');
                }
            });
        });
    }

    document.addEventListener('DOMContentLoaded', bindEvents);

    return { limpiarMonto, detectarPeriodoHeader, limpiarFecha };
})();
