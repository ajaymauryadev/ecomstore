const plain = (value) => value?.toObject ? value.toObject({ virtuals: true }) : value;

const publicVariant = (variant) => ({
  _id: variant._id,
  name: variant.name,
  unit: variant.unit,
  retailPrice: variant.retailPrice,
  offerPrice: variant.offerPrice,
  stock: variant.stock,
  lowStockLimit: variant.lowStockLimit,
  isActive: variant.isActive,
  sellingPrice: variant.offerPrice ?? variant.retailPrice,
  discount: variant.offerPrice && variant.offerPrice < variant.retailPrice
    ? Math.round(((variant.retailPrice - variant.offerPrice) / variant.retailPrice) * 100) : null,
  stockStatus: variant.stock <= 0 ? 'out_of_stock'
    : variant.stock <= variant.lowStockLimit ? 'low_stock' : 'in_stock',
});

export function publicProduct(value) {
  const product = plain(value);
  const images = (product.images ?? []).map((image) => ({ url: image.url, isMain: image.isMain }));
  const variants = (product.variants ?? []).filter((variant) => variant.measurement == null).map(publicVariant);
  const prices = variants.filter((variant) => variant.isActive).map((variant) => variant.sellingPrice);
  const min = prices.length ? Math.min(...prices) : null;
  const max = prices.length ? Math.max(...prices) : null;
  const active = variants.filter((variant) => variant.isActive);
  return {
    _id: product._id,
    name: product.name,
    brand: product.brand,
    description: product.description,
    categoryId: product.categoryId,
    images,
    variants,
    isActive: product.isActive,
    isOnline: product.isOnline,
    isFeatured: product.isFeatured,
    tags: product.tags,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
    mainImage: images.find((image) => image.isMain)?.url ?? images[0]?.url ?? null,
    priceRange: min == null ? null : { min, max, isSingle: min === max },
    totalStock: variants.reduce((total, variant) => total + (variant.stock || 0), 0),
    stockStatus: !active.length ? 'inactive' : active.every((variant) => variant.stock <= 0)
      ? 'out_of_stock' : active.some((variant) => variant.stock > 0 && variant.stock <= variant.lowStockLimit)
        ? 'low_stock' : 'in_stock',
  };
}
