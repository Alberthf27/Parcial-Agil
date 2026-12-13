# CashFlow Guard — Control Financiero y Gestión de Pasivos

Sistema corporativo para la gestión ágil de obligaciones financieras, prevención de penalizaciones y control de mora tributaria y comercial.

---

## 1. Visión General del Negocio

El sistema resuelve el principal dolor financiero de las organizaciones operativas: **evitar el cobro de moras, intereses bancarios y multas fiscales (SUNAT) causadas por vencimientos inadvertidos**.

- **Perfil Asistente (Operativo):**
  - Registro de obligaciones con validación fiscal de RUC y Tipo de Comprobante.
  - Semáforo de urgencia en tiempo real (Mora Activa, Vencimiento Inminente $\le 3$ días, Plazo Regular y Liquidado).
  - Certificación y pago al 100% adjuntando comprobante bancario (JPG, PNG, WEBP, PDF) y código de operación.
  - Anulación formal de registros por error de digitación.
  - Búsqueda y filtrado instantáneo por texto libre (concepto, proveedor, RUC).
- **Perfil Gerente (Supervisión Ejecutiva):**
  - Monitoreo en tiempo real de **4 KPIs Clave del Periodo**: Total Compromisos, Total Liquidado (con porcentaje de avance), Total Pendiente en Plazo y Total en Riesgo de Mora.
  - Evolución de deudas y detalle mensual en PDF.
  - Desglose presupuestario por categoría de gasto.
  - Exportación consolidada en formato **CSV compatible con Excel** para contabilidad.

---

## 2. Credenciales de Acceso

| Perfil | Usuario | Contraseña | Rol y Permisos |
| :--- | :--- | :--- | :--- |
| **Gerente** | `gerente` | `gerente123` | Supervisión ejecutiva, gráfico anual y reporte mensual, KPIs y exportación |
| **Asistente** | `asistente` | `asistente123` | Registro de pasivos, certificación de vouchers y anulación por error |

*(La pantalla de inicio de sesión incluye botones de 1 clic para autocompletar credenciales en pruebas).*

---

## 3. Arquitectura del Sistema

```text
Paarcial_Agile/
│
├── docs/                      # Documentación técnica y especificaciones
│   ├── AGENT_CONTEXT.md       # Contexto maestro del sistema y reglas de negocio
│   ├── SCRUM_SPRINT.md        # Historias de usuario (HU-01 a HU-06) y criterios de aceptación
│   └── DATABASE_SCHEMA.sql    # Esquema relacional DDL (PostgreSQL)
│
├── src/                       # Código de la API REST (Node.js / Express)
│   ├── server.js              # Inicialización de Express y middlewares
│   ├── db.js                  # Conector Neon PostgreSQL y motor local fallback
│   └── routes/                # Rutas modulares
│       ├── auth.js            # Autenticación y gestión de roles
│       ├── obligaciones.js    # CRUD, semáforo, validación fiscal y anulación
│       └── dashboard.js       # Cálculo de los 4 KPIs y exportación CSV
│
├── tests/                     # Suite de Pruebas Automatizadas
│   └── e2e.test.js            # Pruebas End-to-End con Playwright
│
├── uploads/                   # Comprobantes históricos y de demostración
│
├── public/                    # Frontend Modular (Vanilla JS, Tailwind CSS, Lucide Icons)
│   ├── index.html             # Interfaz SPA corporativa (Light Mode)
│   ├── css/styles.css         # Tipografía Plus Jakarta Sans / JetBrains Mono y Toasts
│   └── js/
│       ├── api.js             # Cliente HTTP desacoplado
│       ├── auth.js            # Control de sesión
│       ├── asistente.js       # Módulo operativo
│       ├── gerente.js         # Módulo ejecutivo
│       └── app.js             # Notificaciones Toast y ciclo de vida
│
├── package.json
└── README.md
```

---

## 4. Mitigaciones de Integridad y Errores Implementadas

1. **Prevención de Error Humano:**
   - **Incoherencia de Fechas:** Bloqueo estricto si la fecha de vencimiento es anterior a la fecha de emisión.
   - **Duplicidad:** Las facturas, boletas y recibos por honorarios se identifican por RUC del emisor, tipo, serie y número. Los demás documentos se comparan por proveedor, importe y vencimiento.
   - **Anulación con Motivo:** Registro formal del motivo de error de digitación para retirar el pasivo sin borrar trazabilidad.
   - **Sistema Toast:** Eliminación de los `alert()` bloqueantes del navegador por notificaciones contextuales animadas.
2. **Rigor Legal y Fiscal (SUNAT / Perú):**
   - **Validación de RUC:** Comprobación de formato (11 dígitos, prefijos válidos 10, 15, 17, 20) o DNI (8 dígitos).
   - **Tipo de Comprobante:** Clasificación formal conforme al Reglamento de Comprobantes de Pago (*Factura Electrónica, Recibo por Honorarios, Recibo Servicios Públicos, Declaración Jurada PDT, Liquidación de Crédito*).
   - **Alerta de Sanción Tributaria:** Identificación automática de multas por omisión (Art. 178 Num. 1 C.T.) e intereses moratorios (TIM) para impuestos vencidos.

---

## 5. Instalación y Ejecución

### Prerrequisitos
- Node.js (v20 o superior)
- npm (v9 o superior)

### Pasos de Inicio
1. Instalar dependencias:
   ```bash
   npm install
   ```

2. Configuración de Base de Datos:
   - **Opción A (Recomendada):** Crear archivo `.env` en la raíz con la cadena de conexión de Neon:
     ```env
     PORT=3001
     DATABASE_URL=postgresql://usuario:password@ep-xyz.sa-east-1.aws.neon.tech/sistema_pagos?sslmode=verify-full
     ```
   - Para Neon por HTTPS usa `NEON_HTTP=true` con Node.js 20 o superior. Si el entorno requiere proxy, usa Node.js 24.5+ con `NODE_USE_ENV_PROXY=1`. El arranque inicializa el esquema y los datos de demostración en una transacción. Si falla PostgreSQL, se detiene el arranque.
   - **Opción B (Fallback Local):** Si `DATABASE_URL` no está definida, el sistema activa automáticamente su motor de persistencia local en `data/local_db.json`.

3. Iniciar el servidor:
   ```bash
   npm start
   ```

4. Abrir en el navegador:
   👉 **http://localhost:3001**

---

## 6. Pruebas Automatizadas

El proyecto incluye una suite completa de pruebas End-to-End con Playwright:

```bash
npm test
```

Valida:
- Rechazo de credenciales incorrectas.
- Acceso por roles y permisos diferenciados.
- Bloqueo de errores humanos de digitación (fechas incongruentes, montos inválidos).
- Registro con validación fiscal de RUC y Tipo de Comprobante.
- Buscador reactivo en tiempo real.
- Cálculo de los 4 KPIs del Dashboard Ejecutivo.
- Navegación por el gráfico anual y apertura del reporte PDF.

### Validaciones de pagos

Con Node.js 20 o superior, ejecuta `npm ci` y `npm run dev`. Al iniciar, PostgreSQL crea la tabla `comprobantes` y los índices únicos. Si hay duplicados históricos, revisa los registros antes de migrar. La transacción se revierte sin eliminar datos. Los adjuntos anteriores en `uploads/` no adquieren huellas retroactivamente.

- El asistente puede registrar, editar, pagar o anular obligaciones pendientes. El gerente consulta y exporta. Las sesiones duran hasta ocho horas y terminan al reiniciar el servidor de desarrollo.
- Un número de operación solo puede liquidar una obligación. Se ignoran ceros iniciales al comparar. Los comprobantes nuevos se guardan en la base junto con una huella SHA-256 de los píxeles decodificados o los bytes del PDF. No hay verificación bancaria ni reconocimiento de texto.
- Para revisar vencimientos futuros usa los filtros de obligaciones programadas. Los reportes y filtros de pagos se limitan al periodo actual o anterior, hora de Lima.
- `npm run test:validaciones` crea una base JSON temporal. Para probar PostgreSQL, configura `TEST_PG_URL` con una base local vacía de nombre `cf_test_123` o equivalente con sufijo numérico. Quedarán datos de prueba en esa base. La suite de navegador `npm test` también crea registros, usa un servidor de pruebas.

## Caso Deudas

Para probar sin conectar Neon, instala las dependencias con `npm ci` y ejecuta `npm run demo:deudas`. Abre http://localhost:3010. La demostración usa datos separados en `data/deudas-demo.json` y desactiva el correo. La aplicación habitual conserva el puerto 3001.

1. Ingresa como gerente y abre **Medios de prueba**. Habilita la billetera o tarjeta simulada. El gerente asume provisionalmente las funciones administrativas.
2. Abre **Evolución anual**. Cada barra suma los importes con vencimiento en ese mes, incluidas las pagadas y excluidas las anuladas. Los 12 meses incluyen el actual según la hora de Lima. Selecciona una barra para consultar el saldo y las obligaciones pendientes. Abre el PDF del mes para consultar las pagadas. El PDF separa vencimientos y pagos efectivos por fecha, por lo que un mismo registro puede aparecer en ambas secciones.
3. Como asistente, en **Obligaciones** se muestran inicialmente las pendientes hasta el fin del mes actual. Para ver futuras, selecciona **Por periodo**. En la fila de Distribuidora Industrial elige **Pagar** y confirma la simulación. El voucher generado indica que es una prueba. Este flujo no guarda datos bancarios ni procesa cargos. Para pagos externos se mantiene el registro manual con voucher y número de operación.
4. Ejecuta `npm run test:demo` para probar este recorrido con datos temporales. Requiere Chromium en Linux o Edge en Windows.

### Un comprobante con varios conceptos

En **Obligaciones**, el asistente puede elegir **Servicios Básicos** o **Proveedores** y usar **Agregar detalle**. Cada línea lleva una descripción, cantidad entera positiva y precio unitario final en soles. El formulario acepta punto o coma decimal. Se pueden registrar hasta 100 líneas por comprobante. El monto se calcula en céntimos y el servidor comprueba que coincida. Si se omite el desglose, el importe se ingresa manualmente.

Por ejemplo, cinco resmas a S/ 15, dos tóneres a S/ 120 y diez lapiceros a S/ 2 suman una obligación de S/ 335. La búsqueda admite nombres de productos. El desglose se consulta en la ficha, al registrar el pago, en el detalle del gráfico del gerente y en el PDF. El pago sigue siendo por el total, con un único voucher.

La interfaz envía la revisión de la deuda al editar, anular o registrar el pago manual. Si alguien la modificó, actualiza el listado antes de repetir la operación. Los comprobantes anteriores conservan sus importes y empiezan sin líneas.

### Activación de entregas

- El servidor debe permanecer encendido. Si usas PostgreSQL con `DB_AUTO_MIGRATE=false`, aplica antes la creación de la tabla `preferencias` y las columnas `obligaciones.detalles` y `obligaciones.revision` de `docs/DATABASE_SCHEMA.sql` en la base elegida. En JSON, las preferencias quedan en un archivo privado junto a la base.
- En cada dispositivo, habilita las notificaciones desde la barra lateral y concede el permiso del navegador. Web Push requiere HTTPS o localhost, acceso al servicio push y soporte del navegador y del sistema operativo. El servidor revisa los vencimientos cada cinco minutos. Envía un aviso agrupado al día por dispositivo si hay pendientes que vencen hoy. Para equipos compartidos desactiva los avisos antes de salir, pues la suscripción persiste al cerrar sesión.
- Para usar varias instancias con una base compartida, configura las mismas claves VAPID en todos los servidores y un contacto válido en `VAPID_SUBJECT` con formato `mailto:direccion@dominio`. Conserva las claves en un gestor de secretos. En desarrollo se generan en `.vapid.json`, excluido de Git.
- Define las variables SMTP y `REPORTE_EMAIL` en el servidor para habilitar el envío manual desde el panel del gerente. El transporte exige TLS. El envío programado se activa solo con `REPORTE_AUTOMATICO=true`. Al arrancar y cada cinco minutos se comprueba si falta enviar el PDF del mes anterior. Puede enviarse en cuanto se activa la opción. Se registra un envío por periodo y base de datos. Los envíos manuales son independientes.

### Mercado Pago Perú · Checkout Pro en pruebas

Ejecuta `npm run sandbox:mp` y abre [el servidor de pruebas](http://127.0.0.1:3011). Este proceso usa un único archivo local, `data/mp-sandbox.json`, una sesión propia y el puerto 3011. Ignora la URL de Neon y desactiva las entregas por correo y Web Push. La aplicación habitual y la simulación del puerto 3010 siguen separadas.

Esta integración ensaya el pago a **un proveedor de prueba**. El vendedor titular del token recibe el pago de Checkout Pro. Vincular su cuenta a un RUC es una decisión del gerente dentro del sistema. Mercado Pago no identifica al destinatario a partir del RUC. El comprador elige su instrumento en la página de Mercado Pago. El gerente autoriza los tipos de medio y CashFlow Guard nunca captura los datos de la tarjeta. No se realizan transferencias a cuentas arbitrarias ni se almacenan tarjetas de empresa.

1. En [Tus integraciones](https://www.mercadopago.com.pe/developers/panel/app) crea una aplicación Checkout Pro. Según la [guía de cuentas de prueba](https://www.mercadopago.com.pe/developers/es/docs/checkout-pro-preferences/test-accounts), el vendedor ficticio se crea automáticamente y su token de prueba puede empezar por `APP_USR-`. Usa exclusivamente la sección de credenciales de prueba y un comprador ficticio distinto de Perú en una ventana privada. Nunca uses credenciales de producción. El servidor exige que `/users/me` confirme el ID del vendedor, MPE y la etiqueta `test_user`. Si falta esa evidencia o el enlace `sandbox_init_point` para Perú, se bloquea la operación.
2. Copia `.env.mp.example` como `.env.mp.local` en la raíz del repositorio y completa las tres variables en privado. Introduce el token de prueba del vendedor y los IDs numéricos de las dos cuentas. No compartas el token ni lo subas a Git. Reinicia el servidor de pruebas. Sin credenciales puedes ver la interfaz y ejecutar la suite local.
3. Ingresa como gerente y abre **Configurar Mercado Pago**. Revisa el vendedor, vincula el RUC del ejemplo `20502391044` y habilita tarjeta o billetera. Guarda. Para deshabilitar los dos medios, desmarca ambos y guarda.
4. Como asistente, abre **Obligaciones → Por periodo**. Busca Distribuidora Industrial y pulsa **Mercado Pago**. Revisa el importe, elige el medio habilitado y crea la orden. **Pagar** sigue siendo el registro con voucher externo. Abre el enlace de prueba, usa la cuenta compradora de prueba y los instrumentos de prueba admitidos por la plataforma. No uses tarjetas ni dinero reales.
5. Regresa a la ventana de CashFlow Guard. El servidor consulta el estado cada 30 segundos mientras está encendido. Con el diálogo abierto también se consulta cada 15 segundos. Puedes pulsar **Verificar pago**. Tras la aprobación, abre la constancia de prueba y comprueba el PDF mensual con el gerente.
6. Mientras la orden está activa se bloquean los cambios, la anulación y el pago manual. Si se rechaza, se puede reabrir la misma preferencia. La vigencia solicitada es de 30 minutos. Después de dos minutos adicionales, la deuda se libera solo si la API no informa pagos activos. Si se detectan inconsistencias, conserva la deuda pendiente y revisa la operación con la cuenta vendedora antes de repetirla.

El servidor contrasta la búsqueda por referencia, el pago individual y la orden comercial antes de liquidar. Comprueba que sea de prueba, el vendedor, el comprador, el medio, el importe en PEN, la acreditación y la preferencia. Los estados contradictorios requieren revisión. Esta versión no concilia reembolsos posteriores ni implementa webhooks de producción.

`npm run test:mp` prueba el flujo completo de la aplicación con respuestas HTTP simuladas y datos temporales. No acredita una operación externa. La disponibilidad de la billetera, la selección de tarjeta, los campos de respuesta y la aceptación de las credenciales deben comprobarse con las cuentas de prueba de Perú.
