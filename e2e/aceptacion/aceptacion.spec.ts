import { expect, Page, test } from '@playwright/test';

/**
 * Pruebas de ACEPTACIÓN. Cada prueba corresponde a un criterio de aceptación de una historia de usuario
 * y se ejecuta con un navegador real contra el sistema desplegado.
 */

const EMAIL_REGISTRO = 'e2e-paciente@piedrazul.test';

interface Cuenta {
  email: string;
  password?: string;
}

function cuenta(rol: string, emailPorDefecto: string): Cuenta {
  return {
    email: process.env[`E2E_${rol}_EMAIL`] ?? emailPorDefecto,
    password: process.env[`E2E_${rol}_PASSWORD`],
  };
}

const ADMIN = cuenta('ADMIN', 'admin@piedrazul.com');
const AGENDADOR = cuenta('AGENDADOR', 'agendador@piedrazul.com');
const MEDICO = cuenta('MEDICO', 'medico@piedrazul.com');
const TERAPISTA = cuenta('TERAPISTA', 'terapista1@piedrazul.com');
const PACIENTE = cuenta('PACIENTE', 'paciente@piedrazul.com');
const PACIENTE_PRUEBAS: Cuenta = { email: EMAIL_REGISTRO, password: process.env['E2E_REGISTRO_PASSWORD'] };

async function iniciarSesion(page: Page, { email, password }: Cuenta): Promise<void> {
  await page.goto('/auth/login');
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(password ?? '');
  await page.locator('button.submit-btn').click();
  // Keycloak puede estar despertando: la redirección tarda hasta unos minutos.
  await expect(page).not.toHaveURL(/\/auth\/login/, { timeout: 240_000 });
}

/** Próximos días hábiles (lunes a viernes) a partir de dentro de `desde` días, en formato AAAA-MM-DD. */
function diasHabiles(desde: number, cantidad: number): string[] {
  const dias: string[] = [];
  const fecha = new Date();
  fecha.setDate(fecha.getDate() + desde);
  while (dias.length < cantidad) {
    if (fecha.getDay() !== 0 && fecha.getDay() !== 6) {
      dias.push(fecha.toISOString().slice(0, 10));
    }
    fecha.setDate(fecha.getDate() + 1);
  }
  return dias;
}

test.describe('Autenticación con Keycloak (RNF de seguridad)', () => {
  test('un visitante sin sesión que intenta agendar es llevado al inicio de sesión', async ({ page }) => {
    await page.goto('/citas/agendar');

    await expect(page).toHaveURL(/\/auth\/login/);
    await expect(page.locator('#login-email')).toBeVisible();
  });

  test('con credenciales incorrectas se muestra un mensaje claro y no se entra', async ({ page }) => {
    await page.goto('/auth/login');
    await page.locator('#login-email').fill('paciente@piedrazul.com');
    await page.locator('#login-password').fill('una-contraseña-equivocada');
    await page.locator('button.submit-btn').click();

    await expect(page.getByText('Correo o contraseña incorrectos.')).toBeVisible({ timeout: 240_000 });
    await expect(page).toHaveURL(/\/auth\/login/);
  });

  test('un paciente inicia sesión, ve que su sesión está activa y puede cerrarla', async ({ page }) => {
    test.skip(!PACIENTE.password, 'falta E2E_PACIENTE_PASSWORD');

    await iniciarSesion(page, PACIENTE);

    await expect(page.getByText('Sesión iniciada')).toBeVisible();
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page.getByRole('link', { name: 'Iniciar sesión' }).first()).toBeVisible();

    // Cerrada la sesión, las rutas protegidas vuelven a pedir inicio de sesión.
    await page.goto('/citas/mis-citas');
    await expect(page).toHaveURL(/\/auth\/login/);
  });
});

test.describe('Cada rol llega a su propio panel', () => {
  const casos: { nombre: string; cuenta: Cuenta; ruta: RegExp }[] = [
    { nombre: 'administrador', cuenta: ADMIN, ruta: /\/admin\// },
    { nombre: 'agendador', cuenta: AGENDADOR, ruta: /\/agendador\// },
    { nombre: 'médico', cuenta: MEDICO, ruta: /\/medico/ },
    { nombre: 'terapista', cuenta: TERAPISTA, ruta: /\/terapista\// },
  ];

  for (const caso of casos) {
    test(`el ${caso.nombre} inicia sesión y es llevado a su panel`, async ({ page }) => {
      test.skip(!caso.cuenta.password, `falta la contraseña del ${caso.nombre}`);

      await iniciarSesion(page, caso.cuenta);

      await expect(page).toHaveURL(caso.ruta);
    });
  }

  test('un paciente no puede abrir el panel del administrador', async ({ page }) => {
    test.skip(!PACIENTE.password, 'falta E2E_PACIENTE_PASSWORD');

    await iniciarSesion(page, PACIENTE);
    await page.goto('/admin/resumen');

    await expect(page).not.toHaveURL(/\/admin\//);
  });
});

test.describe('RF2 y RF6: el paciente agenda y cancela una cita', () => {
  test('agenda una cita eligiendo profesional, día y horario, la ve en «Mis citas» y la cancela con justificación', async ({ page }) => {
    test.skip(!PACIENTE_PRUEBAS.password, 'falta E2E_REGISTRO_PASSWORD (la cuenta la crean las pruebas de sistema)');

    await iniciarSesion(page, PACIENTE_PRUEBAS);

    // ---- Agendar -----------------------------------------------------------------
    await page.goto('/citas/agendar');
    const profesionales = page.locator('button.profesional');
    await expect(profesionales.first()).toBeVisible();

    const franjasLibres = page.locator('button.franja:not([disabled])');
    let franjaElegida = false;

    // Se prueba con cada profesional y varios días hábiles hasta encontrar un horario libre.
    const total = await profesionales.count();
    for (let i = 0; i < total && !franjaElegida; i++) {
      await profesionales.nth(i).click();
      for (const dia of diasHabiles(5, 8)) {
        await page.locator('#fecha').fill(dia);
        await expect(page.getByText('Buscando horarios…')).toBeHidden({ timeout: 120_000 });
        if ((await franjasLibres.count()) > 0) {
          await franjasLibres.first().click();
          franjaElegida = true;
          break;
        }
      }
    }
    expect(franjaElegida, 'ningún profesional tiene horarios libres en los próximos días hábiles').toBe(true);

    await expect(page.getByRole('heading', { name: 'Confirma tu cita' })).toBeVisible();
    await page.getByRole('button', { name: 'Confirmar cita' }).click();
    await expect(page.getByRole('heading', { name: '¡Tu cita quedó agendada!' })).toBeVisible();

    // ---- Verla en «Mis citas» ------------------------------------------------------
    await page.getByRole('link', { name: 'Ver mis citas' }).click();
    await expect(page).toHaveURL(/\/citas\/mis-citas/);
    const botonCancelar = page.getByRole('button', { name: 'Cancelar', exact: true }).first();
    await expect(botonCancelar).toBeEnabled();

    // ---- Cancelar eligiendo el motivo de una lista (CR-01) ---------------------------
    await botonCancelar.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const confirmar = page.getByRole('button', { name: 'Sí, cancelar cita' });
    await expect(confirmar).toBeDisabled(); // sin motivo no se puede confirmar

    await page.locator('#motivo').selectOption('OTRO');
    await expect(confirmar).toBeDisabled(); // «Otro» exige escribir el motivo
    await page.locator('#detalle').fill('Prueba de aceptación automática');
    await expect(confirmar).toBeEnabled();
    await confirmar.click();

    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByText('Cancelada').first()).toBeVisible();
  });
});

test.describe('RF1: el agendador consulta las citas de un médico en una fecha', () => {
  test('filtra por especialista y fecha y ve el total de citas encontradas', async ({ page }) => {
    test.skip(!AGENDADOR.password, 'falta E2E_AGENDADOR_PASSWORD');

    await iniciarSesion(page, AGENDADOR);
    await page.goto('/agendador/citas');

    const especialista = page.locator('#filtro-especialista');
    await expect(especialista.locator('option')).not.toHaveCount(1, { timeout: 120_000 });
    await especialista.selectOption({ index: 1 });
    await page.locator('#filtro-fecha').fill(diasHabiles(1, 1)[0]);
    await page.locator('button.btn-buscar').click();

    await expect(page.locator('.conteo-resultados')).toContainText('citas encontradas');
    await expect(page.locator('table.tabla-citas')).toBeVisible();
  });
});
