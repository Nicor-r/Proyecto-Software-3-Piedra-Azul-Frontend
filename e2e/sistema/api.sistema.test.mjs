// Pruebas de SISTEMA: ejercitan el sistema completo desplegado (Keycloak + backend + PostgreSQL)
// a través de su interfaz pública, la API REST, sin simular ningún componente.
//
// Ejecución:   npm run e2e:sistema
// Requiere Node 22 o superior (usa el ejecutor de pruebas y fetch integrados).
//
// Configuración por variables de entorno (las contraseñas NUNCA se guardan en el repositorio):
//   E2E_API_URL            backend            (por defecto, el de Render)
//   E2E_KEYCLOAK_URL       Keycloak           (por defecto, el de Render)
//   E2E_<ROL>_EMAIL        correo de la cuenta (por defecto, la cuenta de demostración @piedrazul.com)
//   E2E_<ROL>_PASSWORD     contraseña de la cuenta. Sin ella, las pruebas de ese rol se omiten.
//   con <ROL> = ADMIN | AGENDADOR | MEDICO | TERAPISTA | PACIENTE
//   E2E_REGISTRO_PASSWORD  contraseña para la cuenta de pruebas que se registra desde la API (RF2)
//
// El plan gratuito de Render duerme los servicios tras 15 minutos: la primera prueba los despierta y
// puede tardar hasta unos minutos.

import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

const API = (process.env.E2E_API_URL ?? 'https://piedrazul-api-6tid.onrender.com').replace(/\/$/, '');
const KEYCLOAK = (process.env.E2E_KEYCLOAK_URL ?? 'https://keycloack-piedrazul.onrender.com').replace(/\/$/, '');
const REALM = 'piedrazul';
const ISSUER = `${KEYCLOAK}/realms/${REALM}`;
const MEDICO_AGENDA = process.env.E2E_MEDICO_AGENDA ?? 'doc-1';
const EMAIL_REGISTRO = 'e2e-paciente@piedrazul.test';
const CEDULA_REGISTRO = '1999000001';
const SEGUNDOS = 1000;

const CUENTAS = {
  ADMIN: { email: env('ADMIN', 'EMAIL', 'admin@piedrazul.com'), password: env('ADMIN', 'PASSWORD'), rol: 'ADMIN' },
  AGENDADOR: { email: env('AGENDADOR', 'EMAIL', 'agendador@piedrazul.com'), password: env('AGENDADOR', 'PASSWORD'), rol: 'AGENDADOR' },
  MEDICO: { email: env('MEDICO', 'EMAIL', 'medico@piedrazul.com'), password: env('MEDICO', 'PASSWORD'), rol: 'MEDICO' },
  TERAPISTA: { email: env('TERAPISTA', 'EMAIL', 'terapista1@piedrazul.com'), password: env('TERAPISTA', 'PASSWORD'), rol: 'THERAPIST' },
  PACIENTE: { email: env('PACIENTE', 'EMAIL', 'paciente@piedrazul.com'), password: env('PACIENTE', 'PASSWORD'), rol: 'PATIENT' },
};

function env(rol, campo, porDefecto) {
  return process.env[`E2E_${rol}_${campo}`] ?? porDefecto;
}

// ------------------------------------------------------------------ utilidades

async function http(metodo, ruta, { token, json, base = API } = {}) {
  const respuesta = await fetch(base + ruta, {
    method: metodo,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: json !== undefined ? JSON.stringify(json) : undefined,
    signal: AbortSignal.timeout(180 * SEGUNDOS),
  });
  const texto = await respuesta.text();
  let cuerpo = texto;
  try { cuerpo = JSON.parse(texto); } catch { /* no es JSON (por ejemplo, un CSV) */ }
  return { status: respuesta.status, cuerpo, cabeceras: respuesta.headers };
}

async function iniciarSesion(email, password) {
  const respuesta = await fetch(`${ISSUER}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'piedrazul-api', username: email, password }),
    signal: AbortSignal.timeout(180 * SEGUNDOS),
  });
  assert.equal(respuesta.status, 200, `Keycloak rechazó el inicio de sesión de ${email}`);
  return (await respuesta.json()).access_token;
}

function decodificar(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

const tokens = new Map();
async function tokenDe(clave) {
  if (!tokens.has(clave)) {
    const { email, password } = CUENTAS[clave];
    tokens.set(clave, await iniciarSesion(email, password));
  }
  return tokens.get(clave);
}

async function esperarServicio(url, nombre) {
  const limite = Date.now() + 240 * SEGUNDOS;
  while (Date.now() < limite) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20 * SEGUNDOS) });
      if (r.ok) return;
    } catch { /* sigue dormido */ }
    await new Promise((resolver) => setTimeout(resolver, 5 * SEGUNDOS));
  }
  throw new Error(`${nombre} no respondió a tiempo (${url})`);
}

function iso(fecha) {
  return fecha.toISOString().slice(0, 10);
}

/** Días hábiles a partir de dentro de `desde` días (así queda margen para cancelar: mínimo 2 días). */
function diasHabiles(desde, cantidad) {
  const dias = [];
  const fecha = new Date();
  fecha.setDate(fecha.getDate() + desde);
  while (dias.length < cantidad) {
    if (fecha.getDay() !== 0 && fecha.getDay() !== 6) dias.push(iso(fecha));
    fecha.setDate(fecha.getDate() + 1);
  }
  return dias;
}

function hayPassword(clave) {
  return Boolean(CUENTAS[clave].password);
}

// ------------------------------------------------------------------ pruebas

describe('Sistema Piedra Azul: API desplegada con Keycloak y PostgreSQL', { concurrency: false }, () => {
  /** Estado compartido por el flujo del paciente (RF2 → RF6). */
  const flujo = { fecha: null, hora: null, citaId: null, token: null };

  before(async () => {
    await esperarServicio(`${KEYCLOAK}/health/ready`, 'Keycloak');
    await esperarServicio(`${API}/actuator/health`, 'El backend');
  }, { timeout: 500 * SEGUNDOS });

  it('el backend informa que está sano', async () => {
    const r = await http('GET', '/actuator/health');

    assert.equal(r.status, 200);
    assert.equal(r.cuerpo.status, 'UP');
  });

  it('rechaza las peticiones sin token, con token basura o firmado por otro emisor', async () => {
    assert.equal((await http('GET', '/api/citas/mis-citas')).status, 401);
    assert.equal((await http('GET', '/api/citas/mis-citas', { token: 'abc.def.ghi' })).status, 401);

    // Token con formato válido pero firmado con una clave que no es la de Keycloak.
    const cabecera = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const cuerpo = Buffer.from(JSON.stringify({ sub: 'x', email: 'paciente@piedrazul.com', iss: ISSUER, exp: 4102444800 })).toString('base64url');
    const falso = `${cabecera}.${cuerpo}.firma-falsa`;
    assert.equal((await http('GET', '/api/citas/mis-citas', { token: falso })).status, 401);
  });

  for (const [clave, cuenta] of Object.entries(CUENTAS)) {
    it(`Keycloak autentica a ${clave} y su token trae el emisor y el rol ${cuenta.rol}`, { skip: !hayPassword(clave) && `falta E2E_${clave}_PASSWORD` }, async () => {
      const claims = decodificar(await tokenDe(clave));

      assert.equal(claims.iss, ISSUER);
      assert.equal(claims.email, cuenta.email);
      assert.ok(claims.realm_access.roles.includes(cuenta.rol), `roles recibidos: ${claims.realm_access.roles}`);
    });
  }

  it('cada rol solo accede a lo suyo (403 en rutas de otro rol)', { skip: !hayPassword('PACIENTE') && 'falta E2E_PACIENTE_PASSWORD' }, async () => {
    const paciente = await tokenDe('PACIENTE');

    assert.equal((await http('GET', '/api/medico/perfil', { token: paciente })).status, 403);
    assert.equal((await http('GET', '/api/admin/doctors', { token: paciente })).status, 403);
    assert.equal((await http('GET', '/api/citas', { token: paciente })).status, 403);
  });

  it('el listado y la exportación de todas las citas exigen sesión (control de acceso)', async () => {
    const fecha = diasHabiles(5, 1)[0];

    assert.equal((await http('GET', '/api/citas')).status, 401, 'GET /api/citas debe exigir token');
    assert.equal(
      (await http('GET', `/api/citas/exportar-agendador?medicoId=${MEDICO_AGENDA}&fecha=${fecha}`)).status,
      401,
      'la exportación del agendador debe exigir token',
    );
  });

  it('el admin y el médico acceden a sus propias rutas', { skip: !(hayPassword('ADMIN') && hayPassword('MEDICO')) && 'faltan contraseñas' }, async () => {
    assert.equal((await http('GET', '/api/admin/doctors', { token: await tokenDe('ADMIN') })).status, 200);
    assert.equal((await http('GET', '/api/medico/perfil', { token: await tokenDe('MEDICO') })).status, 200);
  });

  it('RF3: la configuración de agenda es del administrador (404 solo si el médico aún no tiene una)', { skip: !(hayPassword('ADMIN') && hayPassword('PACIENTE')) && 'faltan contraseñas' }, async () => {
    const ruta = `/api/admin/schedule-config/${MEDICO_AGENDA}`;
    const admin = await http('GET', ruta, { token: await tokenDe('ADMIN') });
    const paciente = await http('GET', ruta, { token: await tokenDe('PACIENTE') });

    assert.ok([200, 404].includes(admin.status), `el admin recibió ${admin.status}`);
    assert.equal(paciente.status, 403);
    assert.equal((await http('GET', ruta)).status, 401);
  });

  // ---- RF2: registro de usuario (Keycloak + perfil local) -------------------------------

  it('RF2: un paciente se registra desde la API y puede iniciar sesión en Keycloak', { skip: !process.env.E2E_REGISTRO_PASSWORD && 'falta E2E_REGISTRO_PASSWORD' }, async () => {
    const password = process.env.E2E_REGISTRO_PASSWORD;
    const registro = await http('POST', '/api/auth/register', {
      json: {
        nombreCompleto: 'Paciente Pruebas Automaticas',
        email: EMAIL_REGISTRO,
        numeroIdentificacion: CEDULA_REGISTRO,
        numeroTelefonico: '3000000000',
        password,
        confirmPassword: password,
      },
    });
    // 201 la primera vez; 400 («ya registrado») en las siguientes: la cuenta de pruebas se reutiliza.
    assert.ok([201, 400].includes(registro.status), `registro respondió ${registro.status}`);

    flujo.token = await iniciarSesion(EMAIL_REGISTRO, password);
    const claims = decodificar(flujo.token);
    assert.ok(claims.realm_access.roles.includes('PATIENT'));
    assert.equal((await http('GET', '/api/citas/mis-citas', { token: flujo.token })).status, 200);
  });

  it('RF2: no permite registrar dos veces el mismo correo', { skip: !process.env.E2E_REGISTRO_PASSWORD && 'falta E2E_REGISTRO_PASSWORD' }, async () => {
    const password = process.env.E2E_REGISTRO_PASSWORD;
    const r = await http('POST', '/api/auth/register', {
      json: {
        nombreCompleto: 'Otro Nombre', email: EMAIL_REGISTRO, numeroIdentificacion: '1999000002',
        numeroTelefonico: '3000000001', password, confirmPassword: password,
      },
    });

    assert.equal(r.status, 400);
  });

  // ---- RF2 y RF6: agendar y cancelar -----------------------------------------------------

  it('RF2: el paciente ve franjas disponibles y agenda una cita', { skip: !process.env.E2E_REGISTRO_PASSWORD && 'falta E2E_REGISTRO_PASSWORD' }, async () => {
    for (const fecha of diasHabiles(5, 10)) {
      const franjas = await http('GET', `/api/citas/disponibles?medicoId=${MEDICO_AGENDA}&fecha=${fecha}`, { token: flujo.token });
      assert.equal(franjas.status, 200);
      const libre = franjas.cuerpo.find((f) => f.disponible);
      if (libre) {
        flujo.fecha = fecha;
        flujo.hora = libre.hora.slice(0, 5);
        break;
      }
    }
    assert.ok(flujo.fecha, 'no hay ninguna franja libre en los próximos días hábiles');

    const cita = await http('POST', '/api/citas/agendar', {
      token: flujo.token,
      json: { medicoId: MEDICO_AGENDA, fecha: flujo.fecha, hora: flujo.hora },
    });

    assert.equal(cita.status, 201, JSON.stringify(cita.cuerpo));
    assert.equal(cita.cuerpo.pacienteId, EMAIL_REGISTRO);
    flujo.citaId = cita.cuerpo.id;

    const mias = await http('GET', '/api/citas/mis-citas', { token: flujo.token });
    assert.ok(mias.cuerpo.some((c) => c.id === flujo.citaId && c.estado !== 'CANCELADA'));
  });

  it('RF2: la franja agendada deja de estar disponible y no se puede reservar dos veces', { skip: !process.env.E2E_REGISTRO_PASSWORD && 'falta E2E_REGISTRO_PASSWORD' }, async () => {
    const franjas = await http('GET', `/api/citas/disponibles?medicoId=${MEDICO_AGENDA}&fecha=${flujo.fecha}`, { token: flujo.token });
    const ocupada = franjas.cuerpo.find((f) => f.hora.startsWith(flujo.hora));
    assert.equal(ocupada.disponible, false);

    const repetida = await http('POST', '/api/citas/agendar', {
      token: flujo.token,
      json: { medicoId: MEDICO_AGENDA, fecha: flujo.fecha, hora: flujo.hora },
    });
    assert.equal(repetida.status, 409);
  });

  // ---- RF1, RF4, RF5, RF7: consultas de los otros roles ----------------------------------

  it('RF1: el agendador lista las citas de un médico en una fecha', { skip: !(hayPassword('AGENDADOR') && process.env.E2E_REGISTRO_PASSWORD) && 'faltan contraseñas' }, async () => {
    const r = await http('GET', `/api/citas?medicoId=${MEDICO_AGENDA}&fecha=${flujo.fecha}`, { token: await tokenDe('AGENDADOR') });

    assert.equal(r.status, 200);
    assert.equal(typeof r.cuerpo.total, 'number');
    assert.ok(r.cuerpo.citas.some((c) => c.id === flujo.citaId), 'la cita recién agendada no aparece en el listado');
    assert.equal(r.cuerpo.total, r.cuerpo.citas.length);
  });

  it('RF4: el agendador exporta las citas de un médico y fecha en CSV', { skip: !(hayPassword('AGENDADOR') && process.env.E2E_REGISTRO_PASSWORD) && 'faltan contraseñas' }, async () => {
    const r = await http('GET', `/api/citas/exportar-agendador?medicoId=${MEDICO_AGENDA}&fecha=${flujo.fecha}`, { token: await tokenDe('AGENDADOR') });

    assert.equal(r.status, 200);
    assert.match(r.cabeceras.get('content-type'), /text\/csv/);
    assert.match(r.cabeceras.get('content-disposition'), /attachment/);
    assert.ok(String(r.cuerpo).split('\n').length >= 2, 'el CSV debe tener encabezado y al menos una fila');
  });

  it('RF5: el agendador consulta el historial de citas de un paciente por su cédula', { skip: !(hayPassword('AGENDADOR') && process.env.E2E_REGISTRO_PASSWORD) && 'faltan contraseñas' }, async () => {
    const r = await http('GET', `/api/citas/paciente/${CEDULA_REGISTRO}`, { token: await tokenDe('AGENDADOR') });

    assert.equal(r.status, 200);
    assert.ok(r.cuerpo.some((c) => c.id === flujo.citaId), 'el historial no incluye la cita agendada');
  });

  it('RF7: el médico obtiene el reporte de citas por mes de un año', { skip: !hayPassword('MEDICO') && 'falta E2E_MEDICO_PASSWORD' }, async () => {
    const r = await http('GET', `/api/reportes/citas-por-mes?anio=${new Date().getFullYear()}`, { token: await tokenDe('MEDICO') });

    assert.equal(r.status, 200);
    assert.equal(typeof r.cuerpo, 'object');
  });

  // ---- RF6: cancelar ---------------------------------------------------------------------

  it('RF6: cancelar sin justificación se rechaza y la cita sigue vigente', { skip: !process.env.E2E_REGISTRO_PASSWORD && 'falta E2E_REGISTRO_PASSWORD' }, async () => {
    const r = await http('PUT', `/api/citas/${flujo.citaId}/cancelar`, { token: flujo.token, json: { motivo: '' } });

    assert.equal(r.status, 400);
    const mias = await http('GET', '/api/citas/mis-citas', { token: flujo.token });
    assert.notEqual(mias.cuerpo.find((c) => c.id === flujo.citaId).estado, 'CANCELADA');
  });

  it('RF6: otro paciente no puede cancelar una cita ajena', { skip: !(hayPassword('PACIENTE') && process.env.E2E_REGISTRO_PASSWORD) && 'faltan contraseñas' }, async () => {
    const r = await http('PUT', `/api/citas/${flujo.citaId}/cancelar`, {
      token: await tokenDe('PACIENTE'),
      json: { motivo: 'Intento de cancelar una cita que no es mía' },
    });

    assert.equal(r.status, 403);
  });

  it('RF6: el paciente cancela con justificación y la franja queda libre otra vez', { skip: !process.env.E2E_REGISTRO_PASSWORD && 'falta E2E_REGISTRO_PASSWORD' }, async () => {
    const r = await http('PUT', `/api/citas/${flujo.citaId}/cancelar`, {
      token: flujo.token,
      json: { motivo: 'Prueba automática de cancelación' },
    });

    assert.equal(r.status, 200, JSON.stringify(r.cuerpo));
    assert.equal(r.cuerpo.estado, 'CANCELADA');
    assert.equal(r.cuerpo.motivoCancelacion, 'Prueba automática de cancelación');
    assert.ok(r.cuerpo.fechaCancelacion);

    const franjas = await http('GET', `/api/citas/disponibles?medicoId=${MEDICO_AGENDA}&fecha=${flujo.fecha}`, { token: flujo.token });
    assert.equal(franjas.cuerpo.find((f) => f.hora.startsWith(flujo.hora)).disponible, true, 'la franja debería haberse liberado');
  });
});
