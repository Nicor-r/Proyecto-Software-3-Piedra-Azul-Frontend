import { defineConfig } from '@playwright/test';

/**
 * Pruebas de ACEPTACIÓN: un navegador real recorre el sitio desplegado como lo haría una persona
 * (Vercel → Keycloak → Render → Neon). Se ejecutan con `npm run e2e:aceptacion`.
 *
 * Variables de entorno (las contraseñas no se guardan en el repositorio):
 *   E2E_WEB_URL            sitio a probar (por defecto, el de Vercel)
 *   E2E_<ROL>_EMAIL        correo de la cuenta (por defecto, la de demostración @piedrazul.com)
 *   E2E_<ROL>_PASSWORD     contraseña; sin ella, las pruebas de ese rol se omiten
 *   con <ROL> = ADMIN | AGENDADOR | MEDICO | TERAPISTA | PACIENTE
 *   E2E_REGISTRO_PASSWORD  contraseña de la cuenta de pruebas e2e-paciente@piedrazul.test, que crean las
 *                          pruebas de sistema; con ella se prueba el flujo de agendar y cancelar.
 */
export default defineConfig({
  testDir: './e2e/aceptacion',
  // Render y Keycloak (plan gratuito) tardan en despertar: los tiempos son generosos a propósito.
  timeout: 5 * 60_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env['CI'] ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'e2e/informe-aceptacion' }]],
  use: {
    baseURL: process.env['E2E_WEB_URL'] ?? 'https://piedrazul-one.vercel.app',
    locale: 'es-CO',
    actionTimeout: 60_000,
    navigationTimeout: 120_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
