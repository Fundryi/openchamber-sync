import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

export async function launchBrowser(root) {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? chromium.executablePath();
  const home = `${root}/browser-home`;
  const tmp = `${home}/tmp`;
  await mkdir(tmp, { recursive: true });
  const tempKeys = ['TMP', 'TEMP', 'TMPDIR'];
  const previous = Object.fromEntries(tempKeys.map((key) => [key, process.env[key]]));
  for (const key of tempKeys) process.env[key] = tmp;
  try {
    return await chromium.launch({
      executablePath, headless: true, timeout: 20_000,
      env: {
        SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, PATH: process.env.PATH,
        HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TMP: tmp, TEMP: tmp, TMPDIR: tmp,
      },
      args: ['--disable-background-networking'],
    });
  } finally {
    for (const key of tempKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

export async function openPage(browser, instance, { mobile = false, desktopPreferences = false } = {}) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1600, height: 940 };
  const context = await browser.newContext({ viewport, screen: viewport, isMobile: mobile, hasTouch: mobile });
  const cookies = instance.cookie.split('; ').map((cookie) => {
    const separator = cookie.indexOf('=');
    return { name: cookie.slice(0, separator), value: cookie.slice(separator + 1), url: instance.url };
  });
  await context.addCookies(cookies);
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== instance.url && !['data:', 'blob:'].includes(url.protocol)) return route.abort();
    if (desktopPreferences && url.pathname === '/api/config/settings') {
      url.searchParams.set('surface', 'desktop');
      return route.continue({ url: url.href });
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const target = new URL('/', instance.url);
  if (mobile) target.searchParams.set('surface', 'mobile');
  try {
    await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  } catch (error) {
    await context.close();
    throw error;
  }
  return page;
}

export async function openPanel(page, mobile = false, retried = false) {
  const iframe = page.locator('iframe[title="Settings Sync"]');
  if (!(await iframe.isVisible())) {
    let button;
    if (mobile) {
      button = page.getByRole('tab', { name: 'Settings Sync', exact: true })
        .or(page.getByRole('button', { name: 'Settings Sync', exact: true })).first();
      const workspace = page.getByRole('button', { name: /^Open workspace panel/ }).first();
      await Promise.any([button.waitFor({ timeout: 20_000 }), workspace.waitFor({ timeout: 20_000 }), iframe.waitFor({ timeout: 20_000 })]);
      if (!await iframe.isVisible() && !await button.isVisible()) await workspace.click();
    } else {
      button = page.getByRole('navigation', { name: 'Panel surfaces' })
        .getByRole('button', { name: /^Settings Sync(?:,|$)/ });
    }
    if (!await iframe.isVisible()) {
      await button.click();
      try {
        await iframe.waitFor({ state: 'visible', timeout: mobile ? 12_000 : 4_000 });
      } catch (error) {
        if (error.name !== 'TimeoutError') throw error;
        if (mobile) {
          if (retried) throw error;
          await page.reload({ waitUntil: 'domcontentloaded' });
          return openPanel(page, true, true);
        }
        await button.click();
      }
    }
  }
  try {
    await iframe.waitFor({ state: 'visible', timeout: 15_000 });
  } catch (error) {
    if (error.name !== 'TimeoutError' || retried) throw error;
    await page.reload({ waitUntil: 'domcontentloaded' });
    return openPanel(page, mobile, true);
  }
  if (!mobile && (await iframe.boundingBox())?.width <= 520) {
    const handle = page.getByRole('separator', { name: 'Resize context panel', exact: true })
      .and(page.locator('[aria-orientation="vertical"]')).last();
    await handle.waitFor();
    const { x, y, width, height } = await handle.boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x - 360, y + height / 2, { steps: 10 });
    await page.mouse.up();
  }
  return page.frameLocator('iframe[title="Settings Sync"]');
}

export const button = (surface, name) => surface.getByRole('button', { name, exact: typeof name === 'string' });

export function machineHeader(frame, machine) {
  return frame.getByRole('columnheader', { name: new RegExp(`\\b${machine.label}\\b`, 'i') });
}

export function settingRow(frame, title, view) {
  const rows = frame.getByRole('row').filter({ has: frame.getByText(title, { exact: true }) });
  return view ? rows.filter({ has: frame.getByText(view, { exact: true }) }) : rows;
}

export async function machineCell(frame, row, machine) {
  const header = machineHeader(frame, machine);
  await header.waitFor();
  const index = await header.evaluate((element) => Array.from(element.parentElement.children).indexOf(element));
  return row.getByRole('cell').or(row.getByRole('gridcell')).or(row.getByRole('rowheader')).nth(index);
}

export async function chooseMachine(frame, name, machine) {
  const picker = frame.getByRole('combobox', { name });
  const trigger = button(frame, name);
  await picker.or(trigger).first().waitFor();
  if (await picker.isVisible() && await picker.evaluate((element) => element.tagName === 'SELECT')) {
    await picker.selectOption({ label: machine.label });
    return;
  }
  await (await picker.isVisible() ? picker : trigger).click();
  await frame.getByRole('option', { name: machine.label, exact: true })
    .or(frame.getByRole('menuitem', { name: machine.label, exact: true }))
    .or(button(frame, machine.label)).first().click();
}

export function settingCard(frame, title, views) {
  return frame.getByRole('group', { name: `${title}, ${views}`, exact: true });
}

export async function settings(page, query) {
  const search = page.getByRole('textbox', { name: /search settings/i }).or(page.getByPlaceholder(/search settings/i)).first();
  if (!(await search.isVisible())) await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await search.fill(query);
}

export async function capture(page, file) {
  const link = page.frameLocator('iframe[title="Settings Sync"]').getByLabel(/^Device link\b/i);
  await page.screenshot({ path: `${file}.png`, timeout: 7_000, mask: [link] });
  const roots = [page.locator('body')];
  if (await page.locator('iframe[title="Settings Sync"]').count() === 1) {
    roots.push(page.frameLocator('iframe[title="Settings Sync"]').locator('body'));
  }
  const text = await Promise.all(roots.map((root) => root.innerText({ timeout: 4_000 }).catch(() => '')));
  return text.join('\n\n');
}
