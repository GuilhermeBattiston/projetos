import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const baseURL = process.env.BASE_URL || 'http://127.0.0.1:5173/';
const origin = new URL(baseURL).origin;
const screenshotDir = process.env.SCREENSHOT_DIR;
const widths = [320, 360, 390, 430, 768, 1024, 1440, 1920];
const failures = [];
const blockedExternal = [];
const externalOrderLinks = [];

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ reducedMotion: 'reduce', locale: 'pt-BR' });

await context.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.origin === origin) {
    await route.continue();
  } else {
    blockedExternal.push(url.origin);
    if (/^(wa\.me|(?:api\.|web\.)?whatsapp\.com)$/.test(url.hostname)) {
      externalOrderLinks.push(url.searchParams.get('text') ?? '');
    }
    await route.abort();
  }
});

const pageErrors = [];
context.on('page', tab => tab.on('pageerror', error => pageErrors.push(error.message)));
const page = await context.newPage();
page.setDefaultTimeout(5000);
const check = async (name, fn) => {
  try {
    await fn();
    console.log('OK', name);
  } catch (error) {
    failures.push({ name, error: error.message.split('\n').slice(0, 8).join('\n') });
    console.error('FALHA', name, error.message);
  }
};

async function load() {
  const response = await page.goto(baseURL, { waitUntil: 'networkidle' });
  assert.ok(response?.ok(), `HTTP ${response?.status()}`);
  await page.getByRole('main').waitFor();
}

async function capture(name, target = page) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await target.screenshot({ path: join(screenshotDir, `${name}.png`) });
}

async function responsiveAudit() {
  for (const width of widths) {
    await check(`Responsividade a ${width}px`, async () => {
      await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 });
      await load();
      const metrics = await page.evaluate(async () => {
        await document.fonts.ready;
        return {
          excess: document.documentElement.scrollWidth - window.innerWidth,
          titles: [...document.querySelectorAll('h1')].filter(n => n.getBoundingClientRect().height > 0).length,
          imagesWithoutAlt: [...document.images].filter(n => !n.hasAttribute('alt')).map(n => n.src),
          overflowing: [...document.querySelectorAll('body *')]
            .filter(n => n.getBoundingClientRect().right > window.innerWidth + 2 && n.getBoundingClientRect().width > 1)
            .slice(-5).map(n => `${n.tagName}.${n.className}`),
        };
      });
      assert.ok(metrics.excess <= 1, `overflow horizontal de ${metrics.excess}px: ${metrics.overflowing.join(', ')}`);
      assert.equal(metrics.titles, 1, 'hierarquia da página deve ter um H1 visível');
      assert.deepEqual(metrics.imagesWithoutAlt, [], 'toda imagem deve declarar alt, ainda que vazio');
      if ([390, 1440].includes(width)) await capture(`home-${width}`);
    });
  }
}

async function imageAudit() {
  await check('Imagens locais carregam', async () => {
    const images = await page.locator('img').evaluateAll(async nodes => {
      for (const img of nodes) img.loading = 'eager';
      await Promise.allSettled(nodes.map(n => n.decode()));
      return nodes.map(img => ({ src: img.currentSrc || img.src, width: img.naturalWidth }));
    });
    assert.ok(images.length > 0, 'nenhuma fotografia encontrada');
    assert.deepEqual(images.filter(img => img.width === 0), [], 'imagens que falharam');
  });
}

try {
  await responsiveAudit();
  await imageAudit();
  // O fluxo de pedidos é executado no final para capturar erros de JavaScript após as interações.
  if (process.env.LAYOUT_ONLY !== '1') await orderAudit();
  await check('Sem exceções de JavaScript', () => assert.deepEqual(pageErrors, []));
  await check('Nenhum envio para o WhatsApp', () => assert.deepEqual(externalOrderLinks, []));
} finally {
  await browser.close();
}

console.log(JSON.stringify({ failures, blockedExternal: [...new Set(blockedExternal)] }, null, 2));
process.exitCode = failures.length > 0 ? 1 : 0;

async function orderAudit() {
  await page.setViewportSize({ width: 390, height: 844 });
  await context.addInitScript(() => {
    window.attemptedOrderURLs = [];
    window.open = url => {
      window.attemptedOrderURLs.push(String(url));
      return null;
    };
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: origin,
  });
  await load();
  const id = name => page.getByTestId(name);
  const dialog = page.getByRole('dialog');
  const heading = (name, scope = page) => scope.getByRole('heading', { name });
  const increase = scope => scope.getByRole('button', { name: /^Aumentar quantidade/i });
  const decrease = scope => scope.getByRole('button', { name: /^Diminuir quantidade/i });
  const normalized = value => value.replace(/\s+/g, ' ').trim();
  const visibleText = async locator => (await locator.waitFor(), normalized(await locator.innerText()));
  const openCart = async () => {
    const mobileCart = page.getByRole('button', { name: /Ver pedido/ });
    if (await mobileCart.isVisible()) await mobileCart.click();
    else await id('cart-open').click();
  };

  await check('Cardápio, navegação móvel, pesquisa e categorias', async () => {
    await page.getByRole('button', { name: 'Abrir menu' }).click();
    await page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('link', { name: 'Cardápio' }).click();
    assert.equal(new URL(page.url()).hash, '#cardapio');
    await heading('Nosso cardápio').waitFor();
    assert.match(await visibleText(page.locator('.demo-note')), /demonstração/i);
    await id('menu-search').fill('frango');
    await heading(/Frango com requeijão/i).waitFor();
    assert.equal(await heading(/^Calabresa$/).count(), 0);
    await id('menu-search').fill('busca-sem-resultado');
    await page.getByText('Nenhum produto encontrado.', { exact: false }).waitFor();
    await id('menu-search').clear();
    await id('menu-category-bebidas').click();
    assert.equal(await id('menu-category-bebidas').getAttribute('aria-pressed'), 'true');
    await heading(/Refrigerante 2 L/i).waitFor();
    assert.equal(await heading(/^Calabresa$/).count(), 0);
    await id('menu-category-todos').click();
  });

  await check('Teclado, foco e fechamento do configurador', async () => {
    await id('builder-open').focus();
    await page.keyboard.press('Enter');
    await dialog.waitFor();
    assert.equal(await dialog.evaluate(node => node.contains(document.activeElement)), true);
    await page.keyboard.press('Tab');
    assert.equal(await dialog.evaluate(node => node.contains(document.activeElement)), true);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await id('builder-open').evaluate(node => node === document.activeElement), true);
  });

  await check('Pizza inteira, meio a meio, borda, quantidade e validação', async () => {
    await id('builder-open').click();
    await dialog.waitFor();
    assert.equal(await id('builder-size-grande').getAttribute('aria-pressed'), 'true');
    assert.match(await visibleText(id('builder-add')), /R\$ 40,00/);
    await increase(dialog).click();
    assert.match(await visibleText(id('builder-add')), /R\$ 80,00/);
    await decrease(dialog).click();
    await id('builder-flavor-frango-requeijao').click();
    assert.equal(await id('builder-flavor-calabresa').getAttribute('aria-pressed'), 'true');
    assert.equal(await id('builder-flavor-frango-requeijao').getAttribute('aria-pressed'), 'true');
    assert.match(await visibleText(id('builder-add')), /R\$ 46,00/);
    assert.equal(await id('builder-flavor-marguerita').isDisabled(), true);
    await id('builder-border').selectOption('requeijao');
    assert.match(await visibleText(id('builder-add')), /R\$ 54,00/);
    await id('builder-size-grande').click();
    await id('builder-flavor-calabresa').click();
    await id('builder-flavor-frango-requeijao').click();
    assert.equal(await id('builder-add').isDisabled(), true);
    await id('builder-flavor-calabresa').click();
    await id('builder-flavor-frango-requeijao').click();
    await id('builder-border').selectOption('requeijao');
    await dialog.getByLabel('Observações', { exact: true }).fill('Sem cebola, por favor.');
    await capture('builder-mobile');
    await id('builder-add').click();
    await dialog.waitFor({ state: 'hidden' });
  });

  await check('Bebida, persistência, agrupamento, edição e remoção', async () => {
    await id('menu-category-bebidas').click();
    await page.getByRole('button', { name: /Adicionar Refrigerante 2 L/i }).click();
    await dialog.getByRole('button', { name: /Adicionar ao pedido/ }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: /Adicionar Água/i }).click();
    await dialog.getByRole('button', { name: /Adicionar ao pedido/ }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'networkidle' });
    await openCart();
    assert.equal(await id('cart-line').count(), 3);
    await heading('Bebidas', dialog).waitFor();
    await heading(/^(Pizzas )?Especiais$/i, dialog).waitFor();
    const water = id('cart-line').filter({ hasText: /Água/i });
    await water.getByTestId('cart-remove').click();
    assert.equal(await id('cart-line').count(), 2);
    assert.match(await visibleText(dialog.locator('.cart-total')), /R\$ 66,00/);
    const pizza = id('cart-line').filter({ hasText: /Calabresa/ });
    await increase(pizza).click();
    assert.match(await visibleText(dialog.locator('.cart-total')), /R\$ 120,00/);
    await decrease(pizza).click();
    await pizza.getByTestId('cart-edit').click();
    await dialog.getByPlaceholder('Ex.: sem cebola').fill('Atenção: sem cebola.');
    await id('builder-add').click();
    await dialog.getByText('Atenção: sem cebola.', { exact: true }).waitFor();
    assert.match(await visibleText(dialog.locator('.cart-total')), /R\$ 66,00/);
    await capture('cart-mobile');
  });

  await check('Checkout, prévia, cópia, codificação e preservação do carrinho', async () => {
    await id('checkout-open').click();
    await id('checkout-submit').click();
    assert.equal(await page.evaluate(() => window.attemptedOrderURLs.length), 0, 'formulário inválido tentou abrir link');
    assert.equal(await dialog.getByLabel('Nome', { exact: true }).evaluate(input => input.validity.valueMissing), true);
    await dialog.getByLabel('Nome', { exact: true }).fill('João Teste');
    await dialog.getByLabel('Rua ou avenida', { exact: true }).fill('Rua São José');
    await dialog.getByLabel('Número', { exact: true }).fill('10');
    await dialog.getByLabel('Bairro', { exact: true }).fill('Centro');
    const preview = await id('checkout-preview').innerText();
    for (const expected of [/João Teste/, /Rua São José/, /Calabresa/, /Frango/, /REFRIGERANTE/i, /PIZZAS/i, /Bebidas/i, /R\$\s66,00/, /a confirmar/i, /Atenção: sem cebola/]) {
      assert.match(preview, expected);
    }
    assert.doesNotMatch(preview, /Complemento:|Ponto de referência:/i);
    await dialog.getByRole('button', { name: 'Copiar mensagem' }).click();
    // Windows clipboard uses CRLF; compare the same message with normalized line endings.
    assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), preview.replace(/\r\n/g, '\n'));
    await id('checkout-submit').click();
    const opened = await page.evaluate(() => window.attemptedOrderURLs);
    assert.equal(opened.length, 1);
    const url = new URL(opened[0]);
    assert.equal(url.origin, 'https://wa.me');
    assert.equal(url.pathname, '/');
    assert.equal(url.searchParams.get('text'), preview);
    assert.match(opened[0], /Jo%C3%A3o/);
    assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes('João Teste'), 'dados de endereço persistidos');
    await capture('checkout-mobile');
    await page.setViewportSize({ width: 320, height: 720 });
    const overflow = await dialog.evaluate(node => node.scrollWidth - node.clientWidth);
    assert.ok(overflow <= 1, `checkout com rolagem horizontal de ${overflow}px`);
    await capture('checkout-320');
    await dialog.getByRole('button', { name: 'Voltar ao carrinho' }).click();
    assert.equal(await id('cart-line').count(), 2);
  });
}
