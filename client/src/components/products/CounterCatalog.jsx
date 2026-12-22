import { memo } from 'react';
import { Plus, Star } from 'lucide-react';
import { imageSrc } from '../../utils/imageSrc';
import { variantLabel } from '../../utils/variantLabel';

const rupees = (value) => `₹${Number(value).toFixed(2)}`;

const Variant = memo(function Variant({ product, variant, onAdd, onPreset, quantity, favorite, onToggleFavorite }) {
  const measured = variant.measurement?.version === 1;
  const selected = quantity > 0;
  const displayedName = variantLabel(variant.name, variant.unit);
  const rate = variant.offerPrice ?? variant.retailPrice;
  const mass = variant.measurement?.dimension === 'mass';
  const presets = measured ? [
    ['₹5', 'amount', '5'], ['₹10', 'amount', '10'], ['₹20', 'amount', '20'],
    ...(mass ? [['250g', 'quantity', '250'], ['500g', 'quantity', '500'], ['1kg', 'quantity', '1000']]
      : [['250mL', 'quantity', '250'], ['500mL', 'quantity', '500'], ['1L', 'quantity', '1000']]),
  ] : [];
  return <div className="pos-catalog-variant" data-selected={selected || undefined}>
    <div className="pos-variant-heading"><span className="pos-variant-name">{displayedName}</span><span className="pos-variant-price">{rupees(rate)}{measured && <small>/{mass ? 'kg' : 'L'}</small>}</span></div>
    {measured ? <>
      <div className="pos-variant-presets">{presets.map(([label, mode, value]) => <button type="button" key={label} data-mode={mode}
        aria-label={`${product.name} ${displayedName} ${label}`} disabled={variant.stock < 1}
        onClick={() => onPreset(product, variant, mode, value)}>{label}</button>)}</div>
      <button type="button" className="pos-variant-other" disabled={variant.stock < 1}
        aria-label={`${product.name} ${displayedName} ${rupees(rate)} per ${mass ? 'kg' : 'liter'} add${quantity ? ', in bill' : ''}`}
        onClick={() => onAdd(product, variant)}>Other amount / weight</button>
    </> : <button type="button" className="pos-pack-button" disabled={variant.stock < 1 || quantity >= Math.min(variant.stock, 1000)}
      aria-label={`${product.name} ${displayedName} ${rupees(rate)} add${quantity ? ', in bill' : ''}`}
      data-added={quantity > 0 || undefined} onClick={() => onAdd(product, variant)}>
      <span>{quantity ? `${quantity} in bill` : variant.stock < 1 ? 'Out of stock' : `${variant.stock} left`}</span>
      <span className="pos-pack-add"><Plus size={16} aria-hidden="true" /> {rupees(rate)}</span>
    </button>}
    <button type="button" className="pos-variant-favorite" aria-label={`${favorite ? 'Remove' : 'Save'} ${product.name} ${displayedName} ${favorite ? 'from' : 'to'} favorites`}
      aria-pressed={favorite} onClick={() => onToggleFavorite(product, variant)}>
      <Star size={16} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
    </button>
  </div>;
});

export default memo(function CounterCatalog({ products, onAdd, onPreset, quantities, language = 'en', favorites = [], onToggleFavorite = () => {} }) {
  return <div className="pos-catalog-grid">
    {products.map((product) => <article key={product._id} className="pos-product-card">
      <div className="pos-product-image"><span aria-hidden="true">{product.name?.trim()?.charAt(0) || '•'}</span>
        {(product.images?.find((entry) => entry.isMain)?.url || product.images?.[0]?.url) &&
          <img src={imageSrc(product.images.find((entry) => entry.isMain)?.url || product.images[0].url)}
            alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />}
      </div>
      <h3>{product.aliases?.find((alias) => /[\u0900-\u097f]/.test(alias))
        ? language === 'hi' ? `${product.aliases.find((alias) => /[\u0900-\u097f]/.test(alias))} (${product.name})`
          : `${product.name} (${product.aliases.find((alias) => /[\u0900-\u097f]/.test(alias))})`
        : product.name}</h3>
      <div className="pos-product-variants">{product.variants?.filter((variant) => variant.isActive).map((variant) =>
        <Variant key={variant._id} product={product} variant={variant} onAdd={onAdd} onPreset={onPreset}
          quantity={quantities[variant._id] || 0} favorite={favorites.some((item) => item.variantId === String(variant._id))}
          onToggleFavorite={onToggleFavorite} />)}
      {!product.variants?.some((variant) => variant.isActive) && <p>Item unavailable</p>}</div>
    </article>)}
  </div>;
});
