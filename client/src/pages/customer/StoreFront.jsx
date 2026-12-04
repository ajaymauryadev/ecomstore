import { publicStoreRoot, publicProductPath } from '../../constants/routes';
import { useInfiniteProducts } from '../../hooks/useInfiniteProducts';
import { memo, useState, useMemo, useCallback, useRef } from 'react';
import { useSelector } from 'react-redux';
import toast from 'react-hot-toast';
import { useOutletContext, useParams, useNavigate, Link } from 'react-router-dom';
import { useSavedSearchParams } from '../../offline/useSavedSearchParams';
import { ShoppingCart, Plus, Minus, Heart, Star, AlertTriangle, LayoutGrid, Tag, Sparkles, X } from 'lucide-react';
import { useGetCustomerProfileQuery, useToggleFavoriteMutation } from '../../features/customer/customerApi';
import { selectCurrentUser } from '../../features/auth/authSlice';
import { useGetPublicCategoriesQuery } from '../../features/categories/categoryApi';
import { useCart } from '../../hooks/useCart';
import { formatCurrency } from '../../utils/formatters';
import { cn } from '../../utils/cn';
import CategoryBrowser from '../../components/products/CategoryBrowser';
import CatalogFilters from '../../components/products/CatalogFilters';
import StorefrontCarousel from '../../components/products/StorefrontCarousel';
import CategoryArtwork from '../../components/products/CategoryArtwork';

import { nullableImageSrc as imgSrc } from '../../utils/imageSrc';

/* ─── Variant Selector ─────────────────────────────────── */
function VariantSelector({ variants, selected, onSelect }) {
  const active = variants.filter((v) => v.isActive);
  if (active.length <= 1) return null;

  return (
    <div className="flex flex-wrap gap-1.5 mt-2">
      {active.map((v) => (
        <button
          key={v._id}
          type="button"
          aria-pressed={selected?._id === v._id}
          onClick={(e) => { e.stopPropagation(); onSelect(v); }}
          className={cn(
            'min-h-9 px-2 py-1 text-xs font-semibold rounded-lg border transition-all duration-150',
            selected?._id === v._id
              ? 'bg-gold-500/15 border-gold-500/50 text-gold-400'
              : v.stock <= 0
              ? 'bg-navy-800 border-navy-700 text-slate-600 cursor-not-allowed'
              : 'bg-navy-800 border-navy-700 text-slate-400 hover:border-navy-500 hover:text-slate-300'
          )}
          disabled={v.stock <= 0}
        >
          {v.name}
          {v.stock <= 0 && <span className="ml-0.5 text-[9px]"> OOS</span>}
        </button>
      ))}
    </div>
  );
}

/* ─── Add / Qty control ────────────────────────────────── */
function CartControl({ product, variant }) {
  const { cartReady = true } = useOutletContext() || {};
  const { getItemQuantity, addItem, updateQuantity } = useCart();
  const cartKey = `${product._id}_${variant._id}`;
  const qty = getItemQuantity(cartKey);
  const outOfStock = variant.stock <= 0;

  const cartItem = {
    _id: cartKey,
    productId: product._id,
    variantId: variant._id,
    name: product.name,
    variantName: variant.name,
    image: imgSrc(product.mainImage),
    price: variant.offerPrice ?? variant.retailPrice,
    mrp: variant.retailPrice,
    stock: variant.stock,
    unit: variant.unit,
  };

  if (outOfStock) {
    return (
      <span className="text-[11px] font-semibold text-slate-600 bg-navy-700 px-2 py-1.5 rounded-xl">
        Out of Stock
      </span>
    );
  }

  if (qty === 0) {
    return (
      <button
        type="button"
        aria-label={`Add ${product.name} to cart`}
        disabled={!cartReady}
        onClick={(e) => { e.stopPropagation(); addItem(cartItem); }}
        className="storefront-add"
      >
        <ShoppingCart size={14} aria-hidden="true" /> Add to cart
      </button>
    );
  }

  return (
    <div
      className="storefront-quantity flex items-center justify-between gap-0 w-full"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label={`Decrease quantity of ${product.name}`}
        disabled={!cartReady}
        onClick={() => updateQuantity(cartKey, qty - 1)}
        className="w-11 h-11 rounded-xl bg-navy-700 hover:bg-navy-600 flex items-center justify-center text-slate-300 transition-colors"
      >
        <Minus size={12} />
      </button>
      <span className="text-sm font-bold text-gold-400 w-5 text-center select-none">{qty}</span>
      <button
        type="button"
        aria-label={`Increase quantity of ${product.name}`}
        onClick={() => qty < variant.stock && updateQuantity(cartKey, qty + 1)}
        disabled={!cartReady || qty >= variant.stock}
        className="w-11 h-11 rounded-xl bg-gold-500/10 hover:bg-gold-500/20 disabled:opacity-40 flex items-center justify-center text-gold-400 transition-colors"
      >
        <Plus size={12} />
      </button>
    </div>
  );
}

/* ─── Product Card ──────────────────────────────────────── */
const ProductCard = memo(function ProductCard({ product, priority = false, isFavorited = false, favoriteDisabled = false, onFavorite }) {
  const { storeSlug } = useParams();
  const activeVariants = useMemo(() => product.variants?.filter((v) => v.isActive) || [], [product.variants]);
  const defaultVariant = activeVariants.find((v) => v.stock > 0) ?? activeVariants[0];
  const [selectedVariantId, setSelectedVariantId] = useState(defaultVariant?._id);
  const selectedVariant = activeVariants.find((variant) => variant._id === selectedVariantId) ?? defaultVariant;

  if (!selectedVariant || !activeVariants.length) return null;

  const mainImg = imgSrc(product.mainImage);
  const retail = selectedVariant.retailPrice;
  const offer = selectedVariant.offerPrice;
  const price = offer ?? retail;
  const discount = retail > price ? Math.round(((retail - price) / retail) * 100) : null;
  const saving = Math.max(0, retail - price);
  const isLowStock = selectedVariant.stock > 0 && selectedVariant.stock <= selectedVariant.lowStockLimit;

  return (
    <article className="storefront-product bg-navy-800 rounded-2xl border border-navy-700/60 hover:border-navy-600 hover:shadow-card overflow-hidden transition-all duration-200 flex flex-col min-w-0">
      {/* Image — clicking goes to product detail */}
      <Link to={publicProductPath(storeSlug, product._id)} aria-label={`View ${product.name}`} className="relative aspect-square bg-navy-750 overflow-hidden block">
        {mainImg ? (
          // React 18 requires the lowercase HTML attribute; newer React uses fetchPriority.
          // eslint-disable-next-line react/no-unknown-property
          <img src={mainImg} alt={product.name} className="w-full h-full object-contain" loading={priority ? 'eager' : 'lazy'} fetchpriority={priority ? 'high' : 'auto'} decoding="async" width="240" height="240" />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-navy-700/50">
            <ShoppingCart size={28} strokeWidth={1} className="text-navy-500" />
          </div>
        )}

        {/* Badges */}
        <div className="absolute top-2 left-2 flex flex-col gap-1">
          {discount > 0 && (
            <span className="bg-gold-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded-md leading-none">
              {discount}% OFF
            </span>
          )}
          {isLowStock && (
            <span className="bg-amber-100 text-amber-900 text-[10px] font-bold px-1.5 py-0.5 rounded-md flex items-center gap-0.5 leading-none">
              <AlertTriangle size={8} /> {selectedVariant.stock} left
            </span>
          )}
        </div>

        {product.isFeatured && <span className="storefront-featured"><Star size={8} fill="currentColor" /> Top</span>}

        {selectedVariant.stock <= 0 && (
          <div className="absolute inset-0 bg-navy-900/70 flex items-center justify-center">
            <span className="bg-navy-800 text-slate-400 text-xs font-bold px-3 py-1.5 rounded-xl border border-navy-600">
              Out of Stock
            </span>
          </div>
        )}
      </Link>
      <button type="button" className="storefront-favorite" aria-label={`${isFavorited ? 'Remove' : 'Save'} ${product.name} ${isFavorited ? 'from' : 'to'} favourites`}
        aria-pressed={isFavorited} disabled={favoriteDisabled} onClick={() => onFavorite(product._id)}>
        <Heart size={16} fill={isFavorited ? 'currentColor' : 'none'} aria-hidden="true" />
      </button>

      {/* Info */}
      <div className="storefront-product-body p-3 flex flex-col gap-2 flex-1">
        <div className="storefront-product-info flex-1 min-h-0">
          <p className="storefront-product-brand">
            {product.categoryId?.emoji} {product.brand || product.categoryId?.name || ''}
          </p>
          <Link to={publicProductPath(storeSlug, product._id)} className="storefront-product-name text-base font-semibold text-slate-200 leading-snug mt-1 line-clamp-2 break-words hover:text-gold-400 transition-colors block">
            {product.name}
          </Link>

          {/* Variant selector */}
          <VariantSelector
            variants={activeVariants}
            selected={selectedVariant}
            onSelect={(variant) => setSelectedVariantId(variant._id)}
          />
          {activeVariants.length === 1 && <p className="storefront-pack-size">{selectedVariant.name}</p>}
        </div>

        {/* Price + Add */}
        <div className="storefront-product-footer mt-auto">
          <div className="storefront-product-price-row">
            <div className="storefront-product-price">
              <p className="font-bold text-slate-100 leading-tight">{formatCurrency(price)}</p>
              {saving > 0 && (
                <p className="text-[11px] text-slate-500 line-through leading-tight">{formatCurrency(retail)}</p>
              )}
            </div>
            {saving > 0 && <span className="storefront-product-saving">Save {formatCurrency(saving)}</span>}
          </div>
          <CartControl product={product} variant={selectedVariant} />
        </div>
      </div>
    </article>
  );
});

/* ─── Skeleton card ─────────────────────────────────────── */
function SkeletonCard() {
  return (
    <div className="storefront-product-skeleton bg-navy-800 rounded-2xl border border-navy-700/40 overflow-hidden animate-pulse">
      <div className="aspect-square bg-navy-700" />
      <div className="p-3 space-y-2">
        <div className="h-3 bg-navy-700 rounded w-1/3" />
        <div className="h-4 bg-navy-700 rounded w-4/5" />
        <div className="h-3 bg-navy-700 rounded w-2/3" />
        <div className="flex justify-between mt-2">
          <div className="h-5 bg-navy-700 rounded w-1/4" />
          <div className="w-8 h-8 bg-navy-700 rounded-xl" />
        </div>
      </div>
    </div>
  );
}

/* ─── Main StoreFront ───────────────────────────────────── */
function ProductResults({ storeSlug, filters, title, onReset, hasFilters }) {
  const { products, meta, sentinel, hasMore, fetching, initialLoading, error, retry, loadMore, offline } = useInfiniteProducts(storeSlug, filters);
  const navigate = useNavigate();
  const user = useSelector(selectCurrentUser);
  const { store } = useOutletContext() || {};
  const canFavorite = user?.role === 'customer' && (user.tenantId?._id ?? user.tenantId) === store?._id;
  // Optional favourite metadata must never replace the catalog with a read error.
  const { data: profile } = useGetCustomerProfileQuery(storeSlug, {
    skip: !canFavorite, selectFromResult: ({ currentData }) => ({ data: currentData }),
  });
  const [toggleFavorite] = useToggleFavoriteMutation();
  const pendingFavorites = useRef(new Set());
  const favoriteIds = useMemo(() => new Set(profile?.data?.user?.favoriteProductIds ?? []), [profile]);
  const onFavorite = useCallback((productId) => {
    if (!canFavorite) { navigate(`${publicStoreRoot(storeSlug)}/auth`); return; }
    if (pendingFavorites.current.has(productId)) return;
    pendingFavorites.current.add(productId);
    void toggleFavorite({ slug: storeSlug, productId }).unwrap()
      .catch((failure) => toast.error(failure?.data?.message || 'Could not update favourites. Try again.'))
      .finally(() => pendingFavorites.current.delete(productId));
  }, [canFavorite, navigate, storeSlug, toggleFavorite]);

  return (
    <section aria-label="Product results" aria-busy={fetching} className="storefront-results space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold text-slate-100 break-words min-w-0">{title}</h2>
        <p role="status" className="text-xs text-slate-500 shrink-0">{meta ? `${meta.total} product${meta.total === 1 ? '' : 's'}` : ''}</p>
      </div>
      {error && !products.length ? <div role="alert" className="card p-6 text-center">
        <AlertTriangle size={32} className="mx-auto text-amber-400" aria-hidden="true" />
        <h3 className="font-semibold text-slate-100 mt-3">Products could not be loaded</h3>
        <button type="button" onClick={retry} className="btn btn-secondary btn-sm min-h-11 mt-4">Try again</button>
      </div> : initialLoading ? <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {Array.from({ length: 8 }).map((_, index) => <SkeletonCard key={index} />)}
      </div> : !products.length ? <div className="flex flex-col items-center text-center py-12 text-slate-500">
        <ShoppingCart size={40} strokeWidth={1} className="mb-3" aria-hidden="true" />
        <p className="font-medium">{hasFilters ? 'No products match your search and filters' : 'No products here yet'}</p>
        {hasFilters && <><p className="text-sm mt-1">Try another category or clear your filters.</p>
          <button type="button" onClick={onReset} className="btn btn-secondary min-h-11 mt-4">Clear all filters</button></>}
      </div> : <>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {products.map((product, index) => <ProductCard key={product._id} product={product} priority={index < 4}
            isFavorited={favoriteIds.has(product._id)} favoriteDisabled={canFavorite && !profile} onFavorite={onFavorite} />)}
        </div>
      </>}
      <div ref={sentinel} className="storefront-scroll-end" aria-label="Continue exploring products">
        {products.length > 0 && (error ? <p role="status">More products could not be loaded. <button type="button" onClick={retry}>Try again</button></p>
          : fetching ? <p role="status">Finding more favourites…</p>
            : hasMore && offline ? <p role="status">You’re offline. Your saved products are still here.</p>
              : hasMore ? <button type="button" className={globalThis.IntersectionObserver ? 'sr-only focus:not-sr-only' : undefined} onClick={loadMore}>Explore more products</button>
                : <p>You’ve explored this collection.</p>)}
      </div>
    </section>
  );
}

export default function StoreFront({ showCategories = false }) {
  const navigate = useNavigate();
  const { storeSlug } = useParams();
  const { store } = useOutletContext() || {};
  const [searchParams, setSearchParams] = useSavedSearchParams();
  const search = (searchParams.get('q') || '').trim();
  const activeCategoryId = searchParams.get('cat') || 'all';
  const sort = ['price_asc', 'price_desc', 'newest', 'name'].includes(searchParams.get('sort')) ? searchParams.get('sort') : 'recommended';
  const flags = ['inStock', 'offer', 'featured'];
  const filters = {
    ...(search && { search }),
    ...(activeCategoryId !== 'all' && { categoryId: activeCategoryId }),
    ...(sort !== 'recommended' && { sort }),
    ...Object.fromEntries(flags.filter((flag) => searchParams.get(flag) === 'true').map((flag) => [flag, 'true'])),
  };
  const { data: catData, isLoading: catLoading, isError: catError, refetch: refetchCategories } = useGetPublicCategoriesQuery(storeSlug);
  const categories = catData?.data?.categories || [];
  const activeCategory = categories.find((category) => category._id === activeCategoryId);
  const hasFilters = Object.keys(filters).length > 0;
  const updateFilter = (name, value) => setSearchParams((previous) => {
    const next = new URLSearchParams(previous);
    if (value && value !== 'all' && value !== 'recommended') next.set(name, value);
    else next.delete(name);
    return next;
  });
  const clearFilters = () => setSearchParams({});

  return (
    <div className="storefront-home space-y-4">

      {showCategories ? <CategoryBrowser categories={categories} activeId={activeCategoryId} onSelect={(id) => updateFilter('cat', id)}
        loading={catLoading} error={catError} onRetry={refetchCategories} storeSlug={storeSlug} storeName={store?.name} /> : <nav aria-label="Product categories" className="category-quick-links">
        <button type="button" aria-label="Browse categories" onClick={() => navigate(`${publicStoreRoot(storeSlug)}/categories${searchParams.size ? `?${searchParams}` : ''}`)}
          className={cn('storefront-category', activeCategoryId === 'all' && 'is-selected')}><span className="storefront-category-art"><LayoutGrid size={23} aria-hidden="true" /></span><span>For you</span></button>
        {categories.map((category) => <button key={category._id} type="button" aria-pressed={activeCategoryId === category._id}
          onClick={() => updateFilter('cat', category._id)} className={cn('storefront-category', activeCategoryId === category._id && 'is-selected')}>
          <span className="storefront-category-art" aria-hidden="true"><CategoryArtwork category={category} /></span><span>{category.name}</span>
        </button>)}
      </nav>}
      {!showCategories && !hasFilters && <>
        <StorefrontCarousel key={storeSlug} store={store} storeSlug={storeSlug} />
        <nav className="storefront-discover" aria-label="Discover your store">
          <Link to={`${publicStoreRoot(storeSlug)}?offer=true`}><Tag size={17} aria-hidden="true" /><span>Explore offers</span></Link>
          <Link to={`${publicStoreRoot(storeSlug)}?featured=true`}><Sparkles size={17} aria-hidden="true" /><span>Store favourites</span></Link>
        </nav>
      </>}
      <CatalogFilters params={searchParams} onChange={setSearchParams} categories={categories} storeSlug={storeSlug} />
      {hasFilters && <div className="catalog-applied" role="group" aria-label="Applied filters">
        <div className="catalog-applied-chips">
          {activeCategoryId !== 'all' && <button type="button" aria-label={`Remove category filter: ${activeCategory?.name || 'Selected category'}`}
            onClick={() => updateFilter('cat', null)} className="catalog-applied-chip">
            {activeCategory?.name || 'Selected category'} <X size={12} aria-hidden="true" /></button>}
          {search && <button type="button" aria-label="Remove search filter" onClick={() => updateFilter('q', null)} className="catalog-applied-chip">
            “{search}” <X size={12} aria-hidden="true" /></button>}
          {[['inStock', 'In stock'], ['offer', 'Offers'], ['featured', 'Featured']].filter(([key]) => searchParams.get(key) === 'true')
            .map(([key, label]) => <button key={key} type="button" aria-label={`Remove ${label} filter`} onClick={() => updateFilter(key, null)}
              className="catalog-applied-chip">{label}<X size={12} aria-hidden="true" /></button>)}
        </div>
        <button type="button" onClick={clearFilters} className="catalog-clear">Clear all filters</button>
      </div>}
      <ProductResults key={`${storeSlug}:${JSON.stringify(filters)}`} storeSlug={storeSlug} filters={filters}
        title={activeCategory?.name || (search ? 'Search results' : 'All products')} onReset={clearFilters} hasFilters={hasFilters} />
    </div>
  );
}
