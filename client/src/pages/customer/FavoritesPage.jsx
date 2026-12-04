import { publicStoreRoot, publicProductPath } from '../../constants/routes';
import { Link, useParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { ArrowLeft, Heart } from 'lucide-react';
import { selectCurrentUser } from '../../features/auth/authSlice';
import { useGetFavoritesQuery } from '../../features/customer/customerApi';
import { useClientPagination } from '../../hooks/usePagination';
import Pagination from '../../components/ui/Pagination';
import { formatCurrency } from '../../utils/formatters';
import { imageSrc as imgSrc } from '../../utils/imageSrc';

export default function FavoritesPage() {
  const { storeSlug } = useParams();
  const user = useSelector(selectCurrentUser);
  const isCustomer = user?.role === 'customer';
  const { currentData: favData, isLoading, isFetching, isError, refetch } = useGetFavoritesQuery(storeSlug, { skip: !isCustomer });
  const favorites = favData?.data?.products || [];
  const favoritesPaging = useClientPagination(favorites, storeSlug, 'cards');

  if (!isCustomer) return (
    <div className="text-center py-16 text-slate-500">
      <Heart size={40} className="mx-auto mb-3" aria-hidden="true" />
      <h1 className="text-xl font-bold text-slate-100">Favourites</h1>
      <p className="mt-2">Log in to see your saved products.</p>
      <Link to={`${publicStoreRoot(storeSlug)}/auth`} className="btn btn-primary mt-4">Login / Register</Link>
    </div>
  );

  return (
    <div className="max-w-4xl mx-auto space-y-5 pb-8">
      <Link to={`${publicStoreRoot(storeSlug)}/account`} className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-gold-400">
        <ArrowLeft size={16} aria-hidden="true" /> My Account
      </Link>
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-100">Favourites</h1>
        {favData && <p className="text-sm text-slate-500 mt-1">{favorites.length} saved products</p>}
      </div>
      {isLoading ? <p role="status" className="py-12 text-center text-slate-500">Loading favourites…</p> : null}
      {isError && <div role="alert" className="card space-y-3">
        <p>Could not refresh your favourites. Please try again.</p>
        <button type="button" onClick={refetch} className="btn btn-secondary">Try again</button>
      </div>}
      {!isLoading && !isError && !favorites.length && <div className="card text-center py-12">
        <Heart size={36} className="mx-auto text-red-400 mb-3" aria-hidden="true" />
        <p className="font-semibold text-slate-200">No favourites yet</p>
        <p className="text-sm text-slate-500 mt-1">Tap the heart on a product to save it here.</p>
        <Link to={`${publicStoreRoot(storeSlug)}`} className="btn btn-primary mt-4">Browse products</Link>
      </div>}
      {favorites.length > 0 && <div id="favorites-section" className="card" aria-busy={isFetching}>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {favoritesPaging.items.map((product) => {
              const variant = product.variants?.filter((v) => v.isActive)?.[0];
              if (!variant) return null;
              const price = variant.offerPrice ?? variant.retailPrice;
              const image = product.mainImage || product.images?.find((entry) => entry.isMain)?.url || product.images?.[0]?.url;
              return (
                <Link
                  key={product._id}
                  to={publicProductPath(storeSlug, product._id)}
                  className="bg-navy-800 rounded-xl border border-navy-700/60 overflow-hidden hover:border-navy-600 transition-all"
                >
                  <div className="aspect-square bg-navy-750">
                    {image ? (
                      <img src={imgSrc(image)} alt="" className="w-full h-full object-cover" loading="lazy" decoding="async" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-navy-700">
                        <Heart size={20} className="text-navy-500" />
                      </div>
                    )}
                  </div>
                  <div className="p-2">
                    <p className="text-xs text-slate-200 line-clamp-1">{product.name}</p>
                    <p className="text-xs font-bold text-gold-400 mt-0.5">{formatCurrency(price)}</p>
                  </div>
                </Link>
              );
            })}
          </div>
      </div>}
      <Pagination meta={favoritesPaging.meta} page={favoritesPaging.page} onPageChange={favoritesPaging.setPage} label="favorites" hideOnSinglePage />
    </div>
  );
}
