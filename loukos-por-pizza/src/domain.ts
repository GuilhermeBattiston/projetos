export const shop = {
  name: 'Loukos por Pizza',
  phone: '5587996551464',
  phoneDisplay: '(87) 99655-1464',
  phoneConfirmed: false,
  instagram: 'https://www.instagram.com/loukosporpizza/',
  address: 'Rua Agamenon Magalhães, 20',
  city: 'Bom Conselho, Pernambuco',
  postcode: '55330-000',
  map: 'https://www.google.com/maps/search/?api=1&query=Rua%20Agamenon%20Magalh%C3%A3es%2C%2020%2C%20Bom%20Conselho%20PE',
  deliveryNote: 'Condições de entrega a confirmar pelo atendimento.',
} as const;

export const categories = {
  tradicionais: 'Tradicionais',
  especiais: 'Especiais',
  doces: 'Doces',
  bebidas: 'Bebidas',
} as const;

export const sizes = [
  { id: 'media', name: 'Média', diameter: 25, maxFlavors: 1, borders: ['requeijao'], available: true },
  { id: 'grande', name: 'Grande', diameter: 35, maxFlavors: 2, borders: ['requeijao', 'cheddar'], available: true },
  { id: 'familia', name: 'Família', diameter: 40, maxFlavors: 2, borders: ['requeijao', 'cheddar'], available: true },
];

export const borders = [
  { id: 'sem-borda', name: 'Sem borda recheada', price: 0, available: true },
  { id: 'requeijao', name: 'Requeijão cremoso', price: 800, available: true },
  { id: 'cheddar', name: 'Cheddar', price: 900, available: true },
];

type Category = keyof typeof categories;
type MenuEntry = { id: string; name: string; category: Category; description: string; image: string; alt: string; available: boolean; demo: true };
type Flavor = MenuEntry & { category: Exclude<Category, 'bebidas'>; prices: Partial<Record<string, number>> };

export const flavors: Flavor[] = [
  { id: 'calabresa', name: 'Calabresa', category: 'tradicionais', description: 'Calabresa fatiada, cebola roxa e mussarela.', image: 'calabresa', alt: 'Pizza de calabresa com cebola roxa', available: true, prices: { media: 3200, grande: 4000, familia: 5200 }, demo: true },
  { id: 'marguerita', name: 'Marguerita', category: 'tradicionais', description: 'Tomate, folhas de manjericão e mussarela.', image: 'marguerita', alt: 'Pizza com tomate e folhas de manjericão', available: true, prices: { media: 3300, grande: 4200, familia: 5400 }, demo: true },
  { id: 'frango-requeijao', name: 'Frango com requeijão', category: 'especiais', description: 'Frango desfiado, mussarela e requeijão cremoso.', image: 'frango', alt: 'Pizza de frango desfiado com requeijão', available: true, prices: { media: 3600, grande: 4600, familia: 5800 }, demo: true },
  { id: 'pepperoni', name: 'Pepperoni', category: 'especiais', description: 'Pepperoni fatiado sobre uma camada de mussarela.', image: 'pepperoni', alt: 'Pizza de mussarela com fatias de pepperoni', available: true, prices: { media: 3800, grande: 4900, familia: 6100 }, demo: true },
  { id: 'chocolate', name: 'Chocolate', category: 'doces', description: 'Cobertura de chocolate sobre massa dourada.', image: 'doce', alt: 'Pizza doce com cobertura de chocolate', available: true, prices: { media: 3400, grande: 4500, familia: 5600 }, demo: true },
];

export const products: Array<MenuEntry & { category: 'bebidas'; price: number }> = [
  { id: 'cola', name: 'Refrigerante 2 L', category: 'bebidas', description: 'Refrigerante sabor cola, garrafa de 2 litros.', image: 'bebida', alt: 'Refrigerante de cola servido com gelo', available: true, price: 1200, demo: true },
  { id: 'agua', name: 'Água mineral 500 ml', category: 'bebidas', description: 'Água mineral sem gás, garrafa de 500 ml.', image: 'agua', alt: 'Copo de água mineral sem gás', available: true, price: 500, demo: true },
];

export type PizzaSelection = {
  sizeId: string;
  flavorIds: string[];
  borderId: string;
  extraIds?: string[];
  removals?: string[];
  note: string;
  quantity: number;
};

export type CartItem =
  | { id: string; kind: 'pizza'; selection: PizzaSelection }
  | { id: string; kind: 'product'; productId: string; note: string; quantity: number };

type Quote = { valid: boolean; errors: string[]; unit: number; subtotal: number };

const validQuantity = (value: number) => Number.isInteger(value) && value >= 1 && value <= 20;
const validMoney = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000;
const validNote = (value: unknown): value is string => typeof value === 'string' && value.length <= 200;
const invalid = (message: string): Quote => ({ valid: false, errors: [message], unit: 0, subtotal: 0 });
const quote = (unit: number, quantity: number): Quote => ({ valid: true, errors: [], unit, subtotal: unit * quantity });
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const money = (cents: number) => currency.format(cents / 100).replace(/\u00a0/g, ' ');

export const pricing: { halfAndHalf: 'maior' | 'media' } = { halfAndHalf: 'maior' };

export function quotePizza(s: PizzaSelection, policy = pricing.halfAndHalf): Quote {
  const size = sizes.find(option => option.id === s.sizeId && option.available);
  if (!size) return invalid('Escolha um tamanho disponível.');
  if (s.flavorIds.length < 1 || s.flavorIds.length > size.maxFlavors || new Set(s.flavorIds).size !== s.flavorIds.length) {
    return invalid(size.maxFlavors === 1 ? 'Escolha um sabor.' : 'Escolha um ou dois sabores diferentes.');
  }
  const selected = s.flavorIds.map(id => flavors.find(f => f.id === id && f.available));
  if (selected.some(f => !f)) return invalid('Um dos sabores está indisponível.');
  const isSweet = selected.map(f => f?.category === 'doces');
  if (isSweet.some(Boolean) && !isSweet.every(Boolean)) return invalid('Escolha sabores da mesma família: doces ou salgados.');
  const prices = selected.map(f => f?.prices[size.id]);
  if (!prices.every(validMoney)) return invalid('Um dos sabores não está disponível neste tamanho.');
  const border = borders.find(option => option.id === s.borderId && option.available);
  if (!border || !validMoney(border.price) || (border.id !== 'sem-borda' && !size.borders.includes(border.id))) {
    return invalid('Escolha uma borda disponível para este tamanho.');
  }
  if ((s.extraIds?.length ?? 0) || (s.removals?.length ?? 0) || !validNote(s.note) || !validQuantity(s.quantity)) {
    return invalid('Confira as personalizações, observações e quantidade.');
  }
  const base = policy === 'media'
    ? Math.round(prices.reduce((sum, price) => sum + price, 0) / prices.length)
    : Math.max(...prices);
  return quote(base + border.price, s.quantity);
}

export function quoteItem(item: CartItem): Quote {
  if (item.kind === 'pizza') return quotePizza(item.selection);
  const product = products.find(p => p.id === item.productId && p.available);
  if (!product || !validMoney(product.price)) return invalid('Bebida indisponível.');
  if (!validNote(item.note) || !validQuantity(item.quantity)) return invalid('Confira as observações e quantidade.');
  return quote(product.price, item.quantity);
}

export function cartGroup(item: CartItem): Category {
  if (item.kind === 'product') return 'bebidas';
  const selected = item.selection.flavorIds.map(id => flavors.find(f => f.id === id)?.category);
  if (selected.includes('doces')) return 'doces';
  return selected.includes('especiais') ? 'especiais' : 'tradicionais';
}

export const cartSubtotal = (items: CartItem[]) => items.reduce((sum, item) => sum + quoteItem(item).subtotal, 0);

const quantityOf = (item: CartItem) => item.kind === 'pizza' ? item.selection.quantity : item.quantity;
const itemSignature = (item: CartItem) => item.kind === 'pizza'
  ? JSON.stringify(['pizza', item.selection.sizeId, [...item.selection.flavorIds].sort(), item.selection.borderId, item.selection.note.trim()])
  : JSON.stringify(['product', item.productId, item.note.trim()]);

export function addCartItem(items: CartItem[], item: CartItem): CartItem[] {
  if (!quoteItem(item).valid) return items;
  const signature = itemSignature(item);
  const existing = items.find(entry => itemSignature(entry) === signature && quantityOf(entry) + quantityOf(item) <= 20);
  if (!existing) return [...items, item];
  const quantity = quantityOf(existing) + quantityOf(item);
  return items.map(entry => {
    if (entry !== existing) return entry;
    return entry.kind === 'pizza' ? { ...entry, selection: { ...entry.selection, quantity } } : { ...entry, quantity };
  });
}

const CART_KEY = 'webforge.loukos.cart.v1';
type CartStorage = Pick<Storage, 'getItem' | 'setItem'>;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readItem(value: unknown): CartItem | undefined {
  if (!record(value) || typeof value.id !== 'string' || !value.id || value.id.length > 100) return;
  if (value.kind === 'product' && typeof value.productId === 'string' && typeof value.quantity === 'number' && validNote(value.note)) {
    return { id: value.id, kind: 'product', productId: value.productId, quantity: value.quantity, note: value.note };
  }
  if (value.kind !== 'pizza' || !record(value.selection)) return;
  const { sizeId, flavorIds, borderId, extraIds, removals, note, quantity } = value.selection;
  if (typeof sizeId !== 'string' || !Array.isArray(flavorIds) || !flavorIds.every(id => typeof id === 'string') ||
    typeof borderId !== 'string' || !validNote(note) || typeof quantity !== 'number' ||
    (extraIds !== undefined && (!Array.isArray(extraIds) || extraIds.length > 0)) ||
    (removals !== undefined && (!Array.isArray(removals) || removals.length > 0))) return;
  return { id: value.id, kind: 'pizza', selection: { sizeId, flavorIds, borderId, note, quantity } };
}

export function loadCart(storage?: CartStorage): CartItem[] {
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(CART_KEY);
    const snapshot: unknown = raw ? JSON.parse(raw) : null;
    if (!record(snapshot) || snapshot.version !== 1 || !Array.isArray(snapshot.items)) return [];
    const items: CartItem[] = [];
    const ids = new Set<string>();
    for (const value of snapshot.items) {
      const item = readItem(value);
      if (!item || ids.has(item.id) || !quoteItem(item).valid) continue;
      ids.add(item.id);
      items.push(item);
    }
    return items;
  } catch {
    return [];
  }
}

export function saveCart(items: CartItem[], storage?: CartStorage): boolean {
  try {
    const clean = items.flatMap(value => {
      const item = readItem(value);
      return item && quoteItem(item).valid ? [item] : [];
    });
    (storage ?? globalThis.localStorage).setItem(CART_KEY, JSON.stringify({ version: 1, items: clean }));
    return true;
  } catch {
    return false;
  }
}

export type CheckoutDetails = {
  name: string;
  street: string;
  number: string;
  neighborhood: string;
  complement: string;
  reference: string;
  notes: string;
};

const checkoutFields = [
  ['name', 'Nome', 100, true], ['street', 'Rua', 150, true], ['number', 'Número', 20, true],
  ['neighborhood', 'Bairro', 100, true], ['complement', 'Complemento', 100, false],
  ['reference', 'Ponto de referência', 150, false], ['notes', 'Observações gerais', 300, false],
] as const;
const singleLine = (value: string) => value.trim().replace(/\s+/g, ' ');

export function checkoutErrors(details: CheckoutDetails): string[] {
  return checkoutFields.flatMap(([key, label, max, required]) => {
    const value = singleLine(details[key]);
    if (required && !value) return [`Preencha o campo ${label.toLowerCase()}.`];
    if (value.length > max) return [`${label} deve ter até ${max} caracteres.`];
    return [];
  });
}

export function buildWhatsAppMessage(items: CartItem[], details: CheckoutDetails): string {
  const lines = ['*DEMONSTRAÇÃO — não é um pedido real*', '', `Olá! Gostaria de fazer um pedido na ${shop.name}.`];
  if (singleLine(details.name)) lines.push('', '*CLIENTE*', `Nome: ${singleLine(details.name)}`);
  const headers = { tradicionais: 'PIZZAS TRADICIONAIS', especiais: 'PIZZAS ESPECIAIS', doces: 'PIZZAS DOCES', bebidas: 'BEBIDAS' };
  const valid = items.filter(item => quoteItem(item).valid);
  for (const category of Object.keys(headers) as Category[]) {
    const group = valid.filter(item => cartGroup(item) === category);
    if (!group.length) continue;
    lines.push('', `*${headers[category]}*`);
    for (const item of group) {
      if (item.kind === 'pizza') {
        const s = item.selection;
        const size = sizes.find(option => option.id === s.sizeId);
        const border = borders.find(option => option.id === s.borderId);
        lines.push('', `${s.quantity}x Pizza ${size?.name.toLowerCase()}`, 'Sabores:');
        for (const id of s.flavorIds) {
          const flavor = flavors.find(option => option.id === id);
          lines.push(`- ${s.flavorIds.length > 1 ? '1/2 ' : ''}${flavor?.name}`);
        }
        lines.push(`Borda: ${border?.name}`);
        if (singleLine(s.note)) lines.push(`Observação: ${singleLine(s.note)}`);
      } else {
        const product = products.find(option => option.id === item.productId);
        lines.push('', `${item.quantity}x ${product?.name}`);
        if (singleLine(item.note)) lines.push(`Observação: ${singleLine(item.note)}`);
      }
      lines.push(`Subtotal: ${money(quoteItem(item).subtotal)}`);
    }
  }
  lines.push('', `*TOTAL DOS PRODUTOS: ${money(cartSubtotal(valid))}*`, '', 'Entrega: a confirmar.', 'Pagamento: a combinar.');
  const address = checkoutFields.slice(1, 6).flatMap(([key, label]) => {
    const value = singleLine(details[key]);
    return value ? [`${label}: ${value}`] : [];
  });
  if (address.length) lines.push('', '*ENDEREÇO*', ...address);
  if (singleLine(details.notes)) lines.push('', `Observações gerais: ${singleLine(details.notes)}`);
  lines.push('', 'Aguardo a confirmação do pedido e do valor final.');
  return lines.join('\n');
}

export const whatsappUrl = (message: string) => `https://wa.me/?text=${encodeURIComponent(message)}`;
