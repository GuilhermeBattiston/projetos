import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  addCartItem, borders, buildWhatsAppMessage, cartGroup, cartSubtotal, checkoutErrors, flavors,
  loadCart, products, quoteItem, quotePizza, saveCart, shop, whatsappUrl, type CartItem, type CheckoutDetails,
  type PizzaSelection,
} from '../src/domain.ts';

const selection: PizzaSelection = {
  sizeId: 'grande', flavorIds: ['calabresa', 'frango-requeijao'], borderId: 'requeijao', note: 'Sem cebola', quantity: 1,
};
const pizza: CartItem = { id: 'pizza-1', kind: 'pizza', selection };
const cola: CartItem = { id: 'cola-1', kind: 'product', productId: 'cola', quantity: 1, note: '' };
const details: CheckoutDetails = {
  name: 'João', street: 'Rua São José', number: '8', neighborhood: 'Centro', complement: '',
  reference: '', notes: 'Tocar a campainha.',
};

const storageFixture = () => {
  const writes = new Map<string, string>();
  return {
    getItem: (key: string) => writes.get(key) ?? null,
    setItem: (key: string, value: string) => { writes.set(key, value); },
    snapshot: () => [...writes.values()][0],
  };
};

test('calcula preço e subtotal em centavos', () => {
  assert.deepEqual(quotePizza({ ...selection, flavorIds: ['calabresa'], quantity: 2 }), {
    valid: true, errors: [], unit: 4800, subtotal: 9600,
  });
  assert.equal(quotePizza(selection).subtotal, 5400);
  assert.equal(quotePizza(selection, 'media').subtotal, 5100);
  assert.equal(cartSubtotal([pizza, cola]), 6600);
  assert.equal(cartGroup(pizza), 'especiais');
  assert.equal(cartGroup(cola), 'bebidas');
});

test('valida os três cenários financeiros do briefing', () => {
  const semBorda = { ...selection, borderId: 'sem-borda' };
  assert.equal(quotePizza({ ...semBorda, flavorIds: ['calabresa'], quantity: 2 }).subtotal, 8000);
  assert.equal(quotePizza(semBorda, 'maior').unit, 4600);
  const chocolate: CartItem = { ...pizza, selection: { ...semBorda, flavorIds: ['chocolate'] } };
  assert.equal(cartSubtotal([chocolate, cola]), 5700);
});

test('rejeita opções incompatíveis e quantidades fora do limite', () => {
  for (const override of [
    { sizeId: 'inexistente' }, { sizeId: 'media' }, { sizeId: 'media', flavorIds: ['calabresa'], borderId: 'cheddar' },
    { flavorIds: [] }, { flavorIds: ['calabresa', 'calabresa'] }, { flavorIds: ['calabresa', 'chocolate'] },
    { flavorIds: ['calabresa', 'marguerita', 'pepperoni'] }, { borderId: 'inexistente' },
    { quantity: 0 }, { quantity: 21 }, { quantity: 1.5 }, { note: 'X'.repeat(201) }, { extraIds: ['extra'] },
  ]) {
    assert.equal(quotePizza({ ...selection, ...override }).valid, false);
  }
  assert.equal(quoteItem({ ...cola, productId: 'desconhecido' }).valid, false);
});

test('rejeita indisponibilidade e preços inválidos no catálogo', () => {
  const calabresa = flavors.find(f => f.id === 'calabresa')!;
  const border = borders.find(b => b.id === 'requeijao')!;
  const initial = calabresa.prices.grande;
  try {
    calabresa.available = false;
    assert.equal(quotePizza(selection).valid, false);
    calabresa.available = true;
    calabresa.prices.grande = -1;
    assert.equal(quotePizza(selection).valid, false);
    calabresa.prices.grande = initial;
    border.available = false;
    assert.equal(quotePizza(selection).valid, false);
  } finally {
    calabresa.available = true;
    calabresa.prices.grande = initial;
    border.available = true;
  }
});

test('agrupa somente configurações equivalentes', () => {
  const reordered = { ...pizza, id: 'same', selection: { ...selection, flavorIds: [...selection.flavorIds].reverse() } };
  const result = addCartItem([pizza], reordered);
  assert.equal(result.length, 1);
  assert.equal(cartSubtotal(result), 10800);
  const different = { ...pizza, id: 'different', selection: { ...selection, note: 'Sem tomate' } };
  assert.equal(addCartItem(result, different).length, 2);
});

test('persiste somente dados do carrinho e revalida preço e disponibilidade', () => {
  const storage = storageFixture();
  const product = products.find(p => p.id === 'cola')!;
  const initial = product.price;
  assert.equal(saveCart([pizza, cola], storage), true);
  assert.deepEqual(loadCart(storage), [pizza, cola]);
  assert.doesNotMatch(storage.snapshot(), /price|subtotal|João|Rua/);
  try {
    product.price = 1500;
    assert.equal(cartSubtotal(loadCart(storage)), 6900);
    product.available = false;
    assert.deepEqual(loadCart(storage), [pizza]);
  } finally {
    product.price = initial;
    product.available = true;
  }
});

test('descarta armazenamento inválido, esquema desconhecido e itens corrompidos', () => {
  for (const invalid of ['{}', '{', '{"version":2,"items":[]}', '{"version":1,"items":[null,{"kind":"pizza"}]}']) {
    assert.deepEqual(loadCart({ getItem: () => invalid, setItem() {} }), []);
  }
  const blocked = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); } };
  assert.deepEqual(loadCart(blocked), []);
  assert.equal(saveCart([pizza], blocked), false);
});

test('valida campos de entrega e preserva dados opcionais no texto quando presentes', () => {
  assert.equal(checkoutErrors(details).length, 0);
  assert.match(checkoutErrors({ ...details, name: '   ' })[0], /nome/);
  assert.match(checkoutErrors({ ...details, street: 'X'.repeat(151) })[0], /150/);
  const message = buildWhatsAppMessage([pizza, cola], details);
  assert.match(message, /DEMONSTRAÇÃO/);
  assert.match(message, /1\/2 Calabresa\n- 1\/2 Frango com requeijão/);
  assert.match(message, /Sem cebola/);
  assert.match(message, /João/);
  assert.match(message, /São José/);
  assert.match(message, /\*BEBIDAS\*/);
  assert.match(message, /TOTAL DOS PRODUTOS: R\$ 66,00/);
  assert.match(message, /Entrega: a confirmar/);
  assert.doesNotMatch(message, /Complemento|PIZZAS DOCES/);
  const withExtra = buildWhatsAppMessage([cola], { ...details, complement: 'Ap. 2' });
  assert.match(withExtra, /Complemento: Ap\. 2/);
  assert.doesNotMatch(withExtra, /PIZZAS/);
  const url = new URL(whatsappUrl(message));
  assert.equal(url.pathname, '/');
  assert.equal(url.searchParams.get('text'), message);
  assert.equal(url.href.includes(shop.phone), false);
});
