import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PASSWORD, startApp } from '../api/test/helpers.js';

const PORT = 4173;
const ORIGIN = `http://localhost:${PORT}`;

let t, server, browser;
const errors = [];

beforeAll(async () => {
  if (!existsSync('web/dist/index.html')) throw new Error('Primero ejecuta npm run build');
  t = await startApp({ APP_ORIGIN: ORIGIN });
  server = t.app.listen(PORT);
  // CHROME_PATH permite usar otro Chromium si no hay Chrome instalado.
  const { CHROME_PATH: executablePath, CI } = process.env;
  browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel: 'chrome' }), args: CI ? ['--no-sandbox'] : [] });
});
afterAll(async () => {
  await browser?.close();
  server?.close();
  await t?.stop();
});

async function login({ company, email }, password = PASSWORD) {
  const context = await browser.newContext({ locale: 'es-CL' });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(ORIGIN);
  await page.getByLabel('Código de tu empresa').fill(company);
  await page.getByLabel('Correo').fill(email);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  return page;
}

it('una empresa nueva recibe, atiende y resuelve una solicitud', async () => {
  const platform = await login(await t.addUser(null, 'platform'));
  await platform.getByRole('button', { name: 'Agregar empresa' }).click();
  await platform.getByLabel('Nombre de la empresa').fill('Viña Peumo');
  await platform.getByLabel('Código').fill('peumo');
  await platform.getByLabel('Quién la administrará').fill('Rosa Díaz');
  await platform.getByLabel('Correo de esa persona').fill('rosa@peumo.cl');
  await platform.getByRole('button', { name: 'Crear empresa' }).click();
  const temporary = await platform.locator('.secret').innerText();

  // La contraseña temporal obliga a elegir una propia.
  const admin = await login({ company: 'peumo', email: 'rosa@peumo.cl' }, temporary);
  await admin.getByLabel('Contraseña temporal').fill(temporary);
  await admin.getByLabel('Contraseña nueva', { exact: true }).fill('una-frase-bien-larga');
  await admin.getByLabel('Repite la contraseña nueva').fill('una-frase-bien-larga');
  await admin.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await admin.getByText('Todavía no hay solicitudes').or(admin.getByText('Ninguna solicitud coincide')).waitFor();

  const company = await t.root.forPlatform().one("SELECT id, slug FROM companies WHERE slug = 'peumo'");
  const requester = await login(await t.addUser(company, 'requester', { name: 'Luis Vera' }));
  await requester.getByRole('link', { name: 'Nueva solicitud' }).click();
  // El asunto se debe mostrar como texto, nunca interpretarse como HTML.
  const subject = '<img src=x onerror="throw Error(1)"> no carga';
  await requester.getByLabel('Asunto').fill(subject);
  await requester.getByLabel('Qué ocurre').fill('Desde ayer');
  await requester.getByRole('button', { name: 'Crear solicitud' }).click();
  await requester.getByRole('heading', { name: subject }).waitFor();

  await admin.reload();
  await admin.getByRole('link', { name: subject }).click();
  await admin.getByRole('button', { name: 'Atender' }).click();
  await admin.getByRole('radio', { name: 'Nota interna' }).check();
  await admin.getByRole('textbox', { name: 'Nota interna' }).fill('Revisar el proxy');
  await admin.getByRole('button', { name: 'Guardar nota' }).click();
  await admin.locator('.message-note').waitFor();
  await admin.getByRole('button', { name: 'Resolver' }).click();
  await admin.getByRole('dialog').getByRole('textbox').fill('Quedó listo');
  await admin.getByRole('dialog').getByRole('button', { name: 'Resolver' }).click();
  await admin.getByRole('dialog').waitFor({ state: 'detached' });

  await requester.reload();
  await requester.getByText('Quedó listo').waitFor();
  expect(await requester.getByText('Revisar el proxy').count()).toBe(0);
  await requester.getByRole('button', { name: 'Confirmar solución' }).click();
  await requester.getByText('Esta solicitud está cerrada').waitFor();

  await admin.getByRole('link', { name: 'Reportes' }).click();
  await admin.getByRole('heading', { name: 'Por responsable' }).waitFor();
  expect(errors).toEqual([]);
});

it('otra empresa no ve la solicitud ni con la dirección exacta', async () => {
  const company = await t.addCompany('Vecina');
  const page = await login(await t.addUser(company, 'admin'));
  await page.getByRole('heading', { name: 'Solicitudes' }).waitFor();
  await page.goto(`${ORIGIN}/solicitudes/1`);
  await page.getByText('No existe esa solicitud').waitFor();
});
