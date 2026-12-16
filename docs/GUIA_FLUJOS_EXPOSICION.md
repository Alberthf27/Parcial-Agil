# Guía de Flujos Principales — CashFlow Guard (Sustentación Final)

**URL Producción:** https://sistema-pagos-xe26.onrender.com  
**Cuentas base:**
- **Gerente** administra la integración, revisa salidas, configura y consulta auditoría.
- **Asistente** consulta obligaciones y salidas, y puede vincularlas. No accede al secreto.

---

## Checklist rápido 5 minutos ANTES de proyectar

1. En **Configuración → Correo para Reportes PDF**, comprueba el destinatario de Resend. Con el remitente de prueba usa el correo de registro.
2. **Tarjeta Corporativa y Pago 1-Clic (EN PRIVADO, antes de conectar el proyector):** **Configuración** → **Tarjeta Corporativa** → **Registrar tarjeta** (guardar la tarjeta tokenizada en Mercado Pago) y luego ingresar el CVV una única vez en **Activar pago 1-clic** (se valida contra Mercado Pago y se guarda cifrado con AES-256-GCM en servidor). Al terminar, los datos del titular, vencimiento y correo quedan **enmascarados automáticamente** y el asistente podrá pagar en **1 solo clic** sin ver ni escribir jamás el CVV.
   - Para la exposición evita cargos reales. Mercado Pago abona al comercio configurado, no al CCI del catálogo.
3. **Avisos Push del dispositivo:** en Chrome/Edge (ventana normal, NO incógnito), hacer clic en **Activar avisos del dispositivo** (barra lateral izquierda) y aceptar el permiso del navegador.

---

## Flujo 1 — Catálogo de Proveedores (RUC SUNAT y DNI RENIEC)

1. Ir a **Proveedores** (`gerente`).
2. Ingresar un **RUC (11 dígitos)** o **DNI (8 dígitos)** y pulsar **Buscar**:
   - Busca primero en nuestra propia BD (Catálogo → Caché persistente `cache:padron_doc` → Historial) para **no gastar cuota externa repetida**.
   - Si es nuevo, consulta **SUNAT / RENIEC** en vivo y autocompleta la razón social o nombre completo.
3. Pulsar **`+ Agregar método`** para registrar uno o varios métodos de pago del proveedor (**Cuenta bancaria + CCI**, **Yape**, **Plin**, **Código de pago**). El proveedor **nunca** entrega credenciales de pasarela.
4. Guardar. La tabla muestra el tipo (`Empresa · RUC`, `PN con RUC` o `Persona Natural · DNI`), el indicador **`Tarjeta · Flujo automático`** y todas sus cuentas.

---

## Flujo 2 — Registro de Obligaciones (4 modalidades)

Ir a **Obligaciones**:

### 2A. Pago único (RUC o DNI)
- Clic en **`+ Nuevo`**.
- Ingresar **RUC o DNI** a la izquierda → pulsar **Buscar** → se autocompleta **Beneficiario** a la derecha.
  - Si es **DNI (8 dígitos)**, cambia automáticamente a *Recibo / Sin factura* y oculta *Serie* y *Número*.
- Completar concepto, importe, emisión y vencimiento → **Guardar**.

### 2B. Pago recurrente (2 a 12 periodos)
- En **`+ Nuevo`**, seleccionar **Programación: Recurrente**, frecuencia (`Mensual`, `Bimestral` o `Trimestral`) y periodos (ej. `6`).
- Crea todas las cuotas consecutivas en **una sola transacción**, ajustando fin de mes (`28/29/30/31`).
- En el listado por defecto (**`Corte: pendientes hasta el mes`**) solo aparece la cuota del mes actual (más vencidas anteriores). Las cuotas futuras quedan ocultas hasta cambiar el filtro a **`Futuras / Programadas`**.

### 2C. Préstamo bancario con interés compuesto
- En **`+ Nuevo`**, elegir Categoría **`Préstamo Bancario`**, marcar generación automática de cuotas, elegir **Interés Compuesto** (cuota francesa), capital, tasa mensual y número de cuotas.

### 2D. Importador universal Excel / CSV / Matriz de doble entrada
- Clic en **`Importar Excel`** (junto a `+ Nuevo`).
- Subir `.xlsx`, `.xls`, `.csv` (soporta varias hojas) **o pegar directo desde Excel (`Ctrl+C` → `Ctrl+V`)**.
- Elegir:
  - **Modo Matriz (meses en columnas):** ideal para cuadros de doble entrada con conceptos en filas y meses (`Ene`, `Feb`, `Oct-26`, `Mes 1`...) en columnas. Desmarca columnas de totales/basura, elige `Desde fila` / `Hasta fila` y día de vencimiento.
  - **Modo Lista (1 fila = 1 obligación):** asigna cada columna (`Concepto`, `Beneficiario`, `RUC/DNI`, `Monto`, `Vencimiento`...) u `Omitir`.
- Limpia automáticamente `S/`, `$`, separadores de miles (`1,250.50` o `1.250,50`), fechas seriales de Excel y filas de `TOTAL`.
- Verifica la vista previa y pulsa **Importar obligaciones** (guardado atómico en BD).

---

## Flujo 3 — Pago de Deudas (Directo con Tarjeta + Voucher Antifraude)

En cualquier deuda pendiente → clic en **`Pagar`**:

### 3A. Pago Directo con Tarjeta en 1 Clic (Mercado Pago PCI-DSS + Antifraude)
- Pestaña **Pago Directo (Tarjeta)** → **Pagar con Tarjeta**:
  - Con **Pago 1-clic activo** (pre-autorizado por Gerencia en Configuración), muestra la tarjeta corporativa protegida (`•••• •••• •••• 1234`, sin exponer titular, vencimiento ni CVV) y permite liquidar al instante con **1 solo clic** (`Pagar S/ X.XX ahora (1 clic)`).
  - Si Pago 1-clic no está activado, solicita el CVV oculto como respaldo.
  - Incluye siempre la opción **Usar otra tarjeta** por si el evaluador desea probar con otra tarjeta en vivo, y envía el blindaje antifraude oficial `security.js` (`X-meli-session-id`) junto con la identificación del titular.
- **Fiabilidad nivel fintech:**
  - La referencia `CG-DEUDA-{id}-REV-{rev}` permite conciliar los pagos con `GET /v1/payments/search` y `POST /api/mp/webhook`. La cabecera `X-Idempotency-Key` se calcula con la referencia y el token. Al reenviar el mismo token se conserva la clave. Tras un rechazo, un token nuevo genera otra clave.
  - Solo si Mercado Pago responde `processed / accredited`, guarda el JSON oficial en `confirmacion_pasarela`, genera el **PDF certificado** automáticamente y cambia el estado a `pagado`.

### 3B. Pago Manual con Voucher (Antifraude)
- Pestaña **Voucher manual**: exige método, fecha/hora, **N° de operación único**, archivo (JPG/PNG/PDF) y casilla de declaración.
- Bloquea **imágenes duplicadas** por huella **SHA-256** (aunque se renombre el archivo) y **N° de operación repetido**.

---

### 3C. Conciliación automática de salidas bancarias

**Vía directa con Mercado Pago.** En **Salidas bancarias → Sincronizar Mercado Pago**, el gerente puede consultar los pagos de las últimas 24 horas de la cuenta conectada como pagadora. El servicio de Cloudflare solicita una revisión cada cinco minutos aunque el navegador esté cerrado. El gerente puede pausar la importación desde la casilla de segundo plano. Se excluyen cobros recibidos, operaciones fallidas, no acreditadas, de prueba o reembolsadas. Si falta el nombre del receptor se muestra su ID de comercio y se requiere revisar el destino antes de vincular. No consulta el estado de cuenta de una tarjeta externa. Esta operación solo lee pagos existentes.

**Si la confirmación tarda**

1. Si pagaste en otra aplicación, usa **Obligaciones → Pagar → Ya pagué fuera del sistema**. Se bloquea otro cobro y la deuda sigue pendiente. Si la alerta no llega, revisa el movimiento original y usa **Salidas bancarias → Adjuntar voucher** o vincula la salida correspondiente.
2. Si el pago directo se interrumpe, revisa **Salidas bancarias → Verificar sin cobrar**. Los intentos en espera sobreviven a reinicios. El servicio solo consulta el estado, con intervalos crecientes de cinco minutos a una hora. La falta de respuesta nunca prueba que el cargo fracasó.
3. Después de 15 minutos aparece **Requiere revisión**. Solo gerencia puede desbloquear un intento de tarjeta después de verificar con el emisor que no hubo cargo, dejar constancia y pasar la consulta final. Si persiste la incertidumbre mantén el bloqueo.
4. Comprueba la hora de la última revisión y la última consulta correcta. Tras una caída se vuelven a consultar hasta siete días de salidas. Una interrupción mayor requiere revisar el extracto del período restante.

**Operación técnica.** El Worker en `workers/conciliacion` se ejecuta por Cron y usa un secreto independiente `CONCILIACION_CRON_SECRET` compartido únicamente con Render. Solo puede invocar POST /api/conciliacion/revisar. En Render, `CONCILIACION_CUENTA_MP` identifica la cuenta pagadora autorizada al inicio. No se copian las credenciales de Mercado Pago al Worker. Para desplegar desde esa carpeta usa Wrangler con el secreto como binding y mantén desactivadas las URL públicas.

**Vía alternativa para avisos del banco**

1. Registra una obligación de demostración por S/ 27.43 con beneficiario Librería Central en un entorno de prueba. El movimiento bancario se realiza fuera del sistema.
2. En **Salidas bancarias** abre **Integración webhook** en privado. El gerente copia la URL y el secreto. En MacroDroid usa el disparador de notificación de la app bancaria original, limita el filtro a operaciones salientes completadas y configura una solicitud HTTP POST, tipo application/json y encabezado X-Webhook-Secret. En Gmail Apps Script filtra por remitente verificado y usa el mismo formato con UrlFetchApp. Nunca incluyas claves, CVV, OTP ni números de cuenta completos.
3. Envía JSON con los campos de la alerta. Usa la hora original con zona horaria para que los reintentos de una misma entrega conserven la referencia.

```json
{"origen":"macrodroid_push","app":"BCP","titulo":"Compra realizada","texto":"Pagaste S/ 27.43 en Librería Central con tu tarjeta ****1234. Operación 70012345","fecha_hora":"2026-12-15T10:00:00-05:00"}
```

4. Sin teléfono, pega solo el texto en **Prueba rápida → Procesar alerta de salida**. La simulación escribe en la base y puede liquidar la deuda. Se identifica como simulación en la bandeja, el JSON y el PDF.
5. Pulsa **Actualizar**. Si hay una sola coincidencia por monto y nombre, o un monto único sin destinatario, abre **Ver JSON** y **PDF**. Si varias coinciden, revisa el movimiento y usa **Vincular y Certificar**. Si el destinatario contradice la deuda, no la vincules. El gerente puede descartar con motivo.
6. Comprueba **Auditoría** y **Evolución anual**. El certificado documenta la conciliación de una alerta reenviada. No constituye una firma del banco ni prueba independiente del abono. No vuelvas a pagar la misma obligación con tarjeta.

El webhook admite también Authorization Bearer. Evita el secreto en la URL porque puede aparecer en registros de terceros. La variable CONCILIACION_WEBHOOK_SECRET inicializa la primera clave si existe. Al rotar, actualiza los emisores. Si falta hora de origen, se registra la hora de recepción en Lima y se deduplica sin el reloj de recepción para que el reenvío sea estable.

## Flujo 4 — Notificaciones Push en el Dispositivo

- Con **Activar avisos del dispositivo** activado, crear una obligación con fecha de vencimiento **HOY** (puede ser con la pestaña minimizada o cerrada).
- El backend dispara inmediatamente la notificación **Web Push (VAPID persistido en PostgreSQL)** directo al sistema operativo del dispositivo sin entrar al sistema ni abrir correo.

---

## Flujo 5 — Gráfico Dinámico de 12 Meses + Reporte Mensual PDF por Correo

1. Ir a **Evolución anual** (`gerente`).
2. Muestra el gráfico interactivo de los **últimos 12 meses** (barras comparativas pendiente vs. pagado).
3. **Segundo nivel de navegación.** Al hacer clic en una barra mensual se muestra el resumen del mes (total, liquidado y pendiente) y la lista de deudas pendientes. Las deudas ya pagadas se consultan exclusivamente en el reporte mensual PDF, conforme al requerimiento 1.
4. Pulsar **Descargar PDF** o **Enviar por correo** para emitir el reporte mensual oficial en PDF al correo configurado.

---

## Flujo 6 — Auditoría, Roles y Seguridad (Respuestas clave)

- **Auditoría (`/api/admin/auditoria`):** registra cada creación, importación Excel, edición, anulación con motivo, pago con tarjeta/voucher y cambios de configuración con usuario y hora de Lima (`America/Lima`). Nada se borra físicamente.
- **PCI-DSS:** el backend rechaza con `400` cualquier petición que envíe `cardNumber`, `pan` o `cvv`.
- **Roles y Privacidad:** `asistente` no recibe credenciales, correo, titular ni vencimiento de la tarjeta (`GET /api/mp/config`).
