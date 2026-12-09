import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, Instagram, MapPin, Menu, Minus, Phone, Pizza, Plus, Search, ShoppingBag, X } from 'lucide-react';
import { addCartItem, borders, cartGroup, cartSubtotal, categories, flavors, loadCart, money, pricing, products, quoteItem, quotePizza, saveCart, shop, sizes, type CartItem, type PizzaSelection } from './domain';
import Checkout from './Checkout';

const asset = (file: string) => `${import.meta.env.BASE_URL}img/${file}`;
const menuCategories = ['tradicionais', 'especiais', 'doces', 'bebidas'] as const;
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const categoryName = (id: string) => categories[id as keyof typeof categories] ?? id;
type PizzaItem = Extract<CartItem, { kind: 'pizza' }>;
type FlatItem = Extract<CartItem, { kind: 'product' }>;
type Panel = { type: 'builder'; flavorId?: string; item?: PizzaItem } | { type: 'drink'; productId: string; item?: FlatItem } | { type: 'cart' } | { type: 'checkout' };

function Brand() {
  return <a className="brand" href="#inicio"><img width="48" height="48" src={asset('marca.jpg')} alt="" /><span>Loukos <small>por Pizza</small></span></a>;
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement;
    dialog?.showModal();
    document.body.classList.add('modal-open');
    return () => {
      dialog?.close();
      document.body.classList.remove('modal-open');
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return <dialog ref={ref} className="dialog" aria-labelledby="panel-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="dialog-sheet">
      <header className="dialog-head"><h2 id="panel-title">{title}</h2><button className="icon-btn" aria-label="Fechar" onClick={onClose}><X size={22} /></button></header>
      {children}
    </section>
  </dialog>;
}

function Quantity({ value, change, label = 'Quantidade' }: { value: number; change: (n: number) => void; label?: string }) {
  return <div className="quantity" data-testid="builder-quantity" aria-label={label}>
    <button type="button" aria-label={`Diminuir ${label.toLowerCase()}`} disabled={value <= 1} onClick={() => change(value - 1)}><Minus size={16} /></button>
    <output aria-live="polite">{value}</output>
    <button type="button" aria-label={`Aumentar ${label.toLowerCase()}`} disabled={value >= 20} onClick={() => change(value + 1)}><Plus size={16} /></button>
  </div>;
}

function PizzaBuilder({ flavorId, item, onSave }: { flavorId?: string; item?: PizzaItem; onSave: (item: CartItem) => void }) {
  const [selection, setSelection] = useState<PizzaSelection>(() => item?.selection ?? {
    sizeId: 'grande', flavorIds: [flavorId ?? 'calabresa'], borderId: 'sem-borda', extraIds: [], removals: [], note: '', quantity: 1,
  });
  const noteId = useId();
  const selectedFlavors = selection.flavorIds.map(id => flavors.find(f => f.id === id)?.name).filter(Boolean);
  const size = sizes.find((s) => s.id === selection.sizeId);
  const quote = quotePizza(selection);
  const activeFlavor = flavors.find((f) => f.id === selection.flavorIds[0]);
  const set = (patch: Partial<PizzaSelection>) => setSelection((prev) => ({ ...prev, ...patch }));
  const toggleFlavor = (id: string) => {
    const ids = selection.flavorIds;
    if (ids.includes(id)) { set({ flavorIds: ids.filter((f) => f !== id) }); return; }
    set({ flavorIds: (size?.maxFlavors ?? 1) === 1 ? [id] : [...ids, id].slice(0, 2) });
  };
  return <form className="builder" onSubmit={(e) => { e.preventDefault(); if (quote.valid) onSave({ id: item?.id ?? crypto.randomUUID(), kind: 'pizza', selection }); }}>
    <div className="builder-intro"><img src={asset(`${activeFlavor?.image ?? 'calabresa'}.webp`)} width="112" height="112" alt="" /><div><strong>{selectedFlavors.length ? selectedFlavors.join(' + ') : 'Escolha seu sabor'}</strong><p>Cardápio de demonstração</p></div></div>
    <fieldset><legend>Tamanho</legend><div className="size-options">
      {sizes.filter(s => s.available).map((s) => <button type="button" key={s.id} data-testid={`builder-size-${s.id}`} aria-pressed={size?.id === s.id}
        onClick={() => set({ sizeId: s.id, flavorIds: selection.flavorIds.slice(0, Math.min(s.maxFlavors, 2)), borderId: 'sem-borda' })}><strong>{s.name}</strong><span>{s.diameter} cm</span></button>)}
    </div></fieldset>
    <fieldset><legend>Sabores</legend>
      <p className="quiet">{(size?.maxFlavors ?? 1) >= 2 ? `Escolha até dois sabores. No meio a meio, a demonstração cobra ${pricing.halfAndHalf === 'maior' ? 'o sabor de maior valor' : 'a média dos dois sabores'}.` : 'Escolha um sabor para este tamanho.'}</p>
      <div className="flavor-options">{flavors.filter(f => f.available).map(f => {
        const selected = selection.flavorIds.includes(f.id);
        const incompatible = !!activeFlavor && (activeFlavor.category === 'doces') !== (f.category === 'doces');
        const multiple = (size?.maxFlavors ?? 1) > 1;
        const unavailableForSize = size && f.prices[size.id] == null;
        return <button type="button" key={f.id} data-testid={`builder-flavor-${f.id}`} aria-pressed={selected} disabled={!selected && (unavailableForSize || (multiple && (incompatible || selection.flavorIds.length >= 2)))} onClick={() => toggleFlavor(f.id)}>{f.name}</button>;
      })}</div>
    </fieldset>
    <label className="field">Borda <select data-testid="builder-border" value={selection.borderId} onChange={e => set({ borderId: e.target.value })}>
      {borders.filter(b => b.available && (b.id === 'sem-borda' || size?.borders.includes(b.id))).map(b => <option key={b.id} value={b.id}>{b.name}{b.price > 0 ? ` + ${money(b.price)}` : ''}</option>)}
    </select></label>
    <div className="field"><label htmlFor={noteId}>Observações</label><textarea id={noteId} maxLength={200} value={selection.note} onChange={e => set({ note: e.target.value })} placeholder="Ex.: sem cebola" rows={2} /></div>
    {!quote.valid && <p className="form-error" role="status">{quote.errors[0]}</p>}
    <footer className="dialog-actions"><Quantity value={selection.quantity} change={quantity => set({ quantity })} />
      <button className="btn primary" data-testid="builder-add" disabled={!quote.valid} type="submit">{item ? 'Salvar pizza' : 'Adicionar ao pedido'} <strong>{money(quote.subtotal)}</strong></button>
    </footer>
  </form>;
}

function DrinkBuilder({ productId, item, onSave }: { productId: string; item?: FlatItem; onSave: (item: CartItem) => void }) {
  const product = products.find(p => p.id === productId);
  const [quantity, setQuantity] = useState(item?.quantity ?? 1);
  const [note, setNote] = useState(item?.note ?? '');
  if (!product?.available) return <p>Este produto está indisponível.</p>;
  return <form onSubmit={e => { e.preventDefault(); onSave({ id: item?.id ?? crypto.randomUUID(), kind: 'product', productId, quantity, note }); }}>
    <p>{product.description}</p>
    <label className="field">Observações <textarea rows={2} value={note} maxLength={200} onChange={e => setNote(e.target.value)} /></label>
    <footer className="dialog-actions"><Quantity value={quantity} change={setQuantity} /><button className="btn primary" type="submit">{item ? 'Salvar bebida' : 'Adicionar ao pedido'} <strong>{money(product.price * quantity)}</strong></button></footer>
  </form>;
}

function itemTitle(item: CartItem) {
  if (item.kind === 'product') return products.find(p => p.id === item.productId)?.name ?? 'Bebida';
  return item.selection.flavorIds.map(id => flavors.find(f => f.id === id)?.name).filter(Boolean).join(' + ');
}

function Cart({ items, onEdit, onQuantity, onRemove, onClose, onCheckout }: {
  items: CartItem[]; onEdit: (i: CartItem) => void; onQuantity: (i: CartItem, n: number) => void; onRemove: (id: string) => void; onClose: () => void; onCheckout: () => void;
}) {
  if (!items.length) return <div className="cart-empty"><ShoppingBag size={46} strokeWidth={1.4} /><h3>Seu carrinho está vazio</h3><p>Escolha uma pizza ou bebida para começar.</p><button className="btn primary" onClick={onClose}><ArrowLeft size={17} /> Voltar ao cardápio</button></div>;
  return <div className="cart">
    {menuCategories.map(category => {
      const group = items.filter(item => cartGroup(item) === category);
      return group.length > 0 && <section className="cart-group" key={category}><h3>{categoryName(category)}</h3>{group.map(item => {
        const quantity = item.kind === 'pizza' ? item.selection.quantity : item.quantity;
        const note = item.kind === 'pizza' ? item.selection.note : item.note;
        return <article data-testid="cart-line" className="cart-line" key={item.id}>
          <div className="cart-item-title"><strong>{itemTitle(item)}</strong><strong>{money(quoteItem(item).subtotal)}</strong></div>
          {item.kind === 'pizza' && <p>{sizes.find(s => s.id === item.selection.sizeId)?.name} · {borders.find(b => b.id === item.selection.borderId)?.name}</p>}
          {note && <p>{note}</p>}
          <div className="cart-line-actions"><Quantity value={quantity} change={n => onQuantity(item, n)} label={`Quantidade de ${itemTitle(item)}`} />
            <button className="plain" data-testid="cart-edit" onClick={() => onEdit(item)}>Editar</button>
            <button className="plain" data-testid="cart-remove" onClick={() => onRemove(item.id)}>Remover</button></div>
        </article>;
      })}</section>;
    })}
    <div className="cart-total"><span>Total dos produtos</span><strong>{money(cartSubtotal(items))}</strong></div>
    <p className="quiet">Condições de entrega a confirmar pelo atendimento.</p>
    <div className="dialog-actions"><button className="btn secondary" onClick={onClose}>Continuar comprando</button><button className="btn primary" data-testid="checkout-open" onClick={onCheckout}>Finalizar pelo WhatsApp <ArrowRight size={17} /></button></div>
  </div>;
}

export default function App() {
  const [items, setItems] = useState<CartItem[]>(() => loadCart());
  const [panel, setPanel] = useState<Panel | null>(null);
  const [category, setCategory] = useState<string>('todos');
  const [query, setQuery] = useState('');
  const [navOpen, setNavOpen] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => { saveCart(items); }, [items]);
  useEffect(() => { if (!notice) return; const t = window.setTimeout(() => setNotice(''), 2500); return () => window.clearTimeout(t); }, [notice]);
  const count = items.reduce((n, i) => n + (i.kind === 'pizza' ? i.selection.quantity : i.quantity), 0);
  const match = (product: { name: string; category: string; description: string }) => (category === 'todos' || product.category === category) &&
    normalize(`${product.name} ${product.description}`).includes(normalize(query.trim()));
  const menu = [...flavors.map(f => ({ ...f, pizza: true as const })), ...products.map(p => ({ ...p, pizza: false as const }))]
    .sort((a, b) => ['calabresa','marguerita','frango-requeijao','pepperoni','chocolate'].indexOf(a.id) - ['calabresa','marguerita','frango-requeijao','pepperoni','chocolate'].indexOf(b.id))
    .filter(match);
  const printMenu = [...menu.filter(p => p.pizza), ...menu.filter(p => !p.pizza)];
  const openCart = () => setPanel({ type: 'cart' });
  const close = () => setPanel(null);
  const save = (item: CartItem) => {
    const wasEditing = panel && 'item' in panel && !!panel.item;
    setItems(prev => addCartItem(prev.filter(p => p.id !== item.id), item));
    setNotice(wasEditing ? 'Pedido atualizado.' : 'Adicionado ao pedido.');
    if (wasEditing) openCart(); else close();
  };
  const updateQuantity = (item: CartItem, quantity: number) => setItems(prev => prev.map(p => p.id !== item.id ? p : p.kind === 'pizza' ? { ...p, selection: { ...p.selection, quantity } } : { ...p, quantity }));
  const title = panel?.type === 'builder' ? 'Monte sua pizza' : panel?.type === 'drink' ? products.find(p => p.id === panel.productId)?.name ?? 'Bebida' : panel?.type === 'checkout' ? 'Finalizar pedido' : 'Seu pedido';
  return <>
    <a className="skip-link" href="#cardapio">Pular para o cardápio</a>
    <header className="site-header" id="inicio"><div className="shell header-inner"><Brand />
      <nav aria-label="Navegação principal" className={navOpen ? 'nav active' : 'nav'}><a onClick={() => setNavOpen(false)} href="#inicio">Início</a><a onClick={() => setNavOpen(false)} href="#cardapio">Cardápio</a><a onClick={() => setNavOpen(false)} href="#contato">Contato</a></nav>
      <div className="header-actions"><button className="btn cart-button" data-testid="cart-open" aria-label={`Meu pedido, ${count} ${count === 1 ? "item" : "itens"}`} onClick={openCart}><ShoppingBag size={18} /> <span>Meu pedido</span><b>{count}</b></button><button onClick={() => setNavOpen(!navOpen)} className="icon-btn menu-toggle" aria-expanded={navOpen} aria-label={navOpen ? 'Fechar menu' : 'Abrir menu'}>{navOpen ? <X size={22} /> : <Menu size={22} />}</button></div>
    </div></header>
    <main>
      <section className="hero" aria-labelledby="hero-title">
        <picture className="hero-picture"><source media="(max-width: 620px)" srcSet={asset("hero-mobile.webp")} /><img src={asset('hero.webp')} width="1520" height="1013" alt="Fotografia ilustrativa de pizza de calabresa com cebola roxa" fetchPriority="high" /></picture>
        <div className="shell hero-content"><p className="location"><MapPin size={15} /> BOM CONSELHO, PE</p><h1 id="hero-title">A queridinha<br /> <em>da cidade.</em></h1>
          <p className="hero-copy">Escolha seus sabores favoritos, monte seu pedido e revise a mensagem para o WhatsApp.</p>
          <div className="hero-actions"><a className="btn primary" href="#cardapio">Ver cardápio <ArrowDown size={18} /></a><button className="btn hero-secondary" data-testid="builder-open" onClick={() => setPanel({ type: 'builder' })}>Fazer meu pedido <ArrowRight size={18} /></button></div>
        </div>
      </section>
      <div className="service-strip"><div className="shell service-inner"><span><Pizza size={20} /> Pizza do seu jeito</span><span><ShoppingBag size={20} /> Pedido organizado para WhatsApp</span><span><MapPin size={20} /> Consulte as condições de entrega</span></div></div>
      <section id="cardapio" className="menu-section shell"><div className="section-heading"><div><p className="section-label">LOUKOS POR PIZZA</p><h2>Nosso cardápio</h2></div>
        <label className="search"><Search size={19} /><span className="sr-only">Buscar no cardápio</span><input data-testid="menu-search" type="search" placeholder="Buscar no cardápio" value={query} onChange={e => setQuery(e.target.value)} /></label>
      </div><p className="demo-note">Cardápio em demonstração. Fotos ilustrativas, sabores, tamanhos e preços sujeitos à confirmação.</p>
      <div className="categories" role="group" aria-label="Categorias do cardápio">{['todos', ...menuCategories].map(id => <button key={id} data-testid={`menu-category-${id}`} aria-pressed={category === id} onClick={() => setCategory(id)}>{id === 'todos' ? 'Todos' : categoryName(id)}</button>)}</div>
      {printMenu.length ? <div className="product-grid">{printMenu.map(p => {
        const price = p.pizza ? Math.min(...Object.values(p.prices).filter(n => typeof n === 'number')) : p.price;
        const image = p.image;
        return <article className="product" key={p.id}><img src={asset(`${image}.webp`)} width="512" height="512" alt={p.alt} loading="lazy" />
          <div className="product-info"><p className="product-category">{categoryName(p.category)}</p><h3>{p.name}</h3><p>{p.description}</p>
            <div className="product-footer"><div>{p.pizza && <small>A partir de</small>}<strong>{money(price)}</strong></div>
              <button className="product-button" type="button" disabled={!p.available} aria-label={p.available ? (p.pizza ? `Escolher ${p.name}` : `Adicionar ${p.name}`) : `${p.name} indisponível`}
              onClick={() => setPanel(p.pizza ? { type: 'builder', flavorId: p.id } : { type: 'drink', productId: p.id })}><Plus size={21} /> <span>{!p.available ? 'Indisponível' : p.pizza ? 'Escolher' : 'Adicionar'}</span></button></div>
          </div></article>;
      })}</div> : <p role="status" className="empty-menu">Nenhum produto encontrado. Tente outro sabor ou categoria.</p>}
      </section>
      <section className="how"><div className="shell"><h2>Como pedir</h2><ol><li><span>01</span><div><strong>Escolha seus produtos</strong><p>Monte uma pizza ou escolha uma bebida.</p></div></li><li><span>02</span><div><strong>Revise seu pedido</strong><p>Confira os itens, quantidades e total.</p></div></li><li><span>03</span><div><strong>Prepare a mensagem</strong><p>Revise e compartilhe pelo WhatsApp.</p></div></li></ol></div></section>
      <section id="contato" className="contact shell"><div><p className="section-label">BOM CONSELHO, PE</p><h2>Onde encontrar</h2><p>{shop.address}<br />{shop.city} · {shop.postcode}</p><a className="btn secondary" href={shop.map} target="_blank" rel="noreferrer"><MapPin size={18} /> Ver localização <ArrowUpRight size={17} /></a></div><div className="contact-links"><a href={`tel:+${shop.phone}`}><Phone size={20} /><div><small>Telefone divulgado</small><strong>{shop.phoneDisplay}</strong></div><ArrowUpRight size={19} /></a><a href={shop.instagram} target="_blank" rel="noreferrer"><Instagram size={21} /><div><small>Instagram oficial</small><strong>@loukosporpizza</strong></div><ArrowUpRight size={19} /></a><p>Entrega grátis divulgada no perfil. Condições a confirmar pelo atendimento.</p></div></section>
    </main>
    <footer className="site-footer"><div className="shell footer-inner"><Brand /><span>{shop.address} · {shop.city}</span><div><a href={`tel:+${shop.phone}`}>{shop.phoneDisplay}</a><a href={shop.instagram} target="_blank" rel="noreferrer">Instagram</a></div><small>Protótipo comercial · WEBFORGE</small></div></footer>
    {count > 0 && <div className="mobile-cart"><button className="btn primary" type="button" onClick={openCart}><ShoppingBag size={18} /><span>{count} {count === 1 ? 'item' : 'itens'} · {money(cartSubtotal(items))}</span><strong>Ver pedido</strong></button></div>}
    <div className={notice ? 'toast visible' : 'toast'} role="status">{notice}</div>
    {panel && <Modal key={panel.type} title={title} onClose={close}>
      {panel.type === 'builder' && <PizzaBuilder flavorId={panel.flavorId} item={panel.item} onSave={save} />}
      {panel.type === 'drink' && <DrinkBuilder productId={panel.productId} item={panel.item} onSave={save} />}
      {panel.type === 'cart' && <Cart items={items} onEdit={item => setPanel(item.kind === 'pizza' ? { type: 'builder', item } : { type: 'drink', productId: item.productId, item })} onQuantity={updateQuantity} onRemove={id => setItems(prev => prev.filter(p => p.id !== id))} onClose={() => { close(); window.location.hash = 'cardapio'; }} onCheckout={() => setPanel({ type: 'checkout' })} />}
      {panel.type === 'checkout' && <Checkout items={items} onBack={openCart} />}
    </Modal>}
  </>;
}
