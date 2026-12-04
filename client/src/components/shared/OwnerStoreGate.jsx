import { useEffect, useRef } from 'react';
import { useSelector } from 'react-redux';
import { useParams } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { useGetOwnerStoresQuery, useSelectStoreMutation } from '../../features/auth/authApi';
import StoreOwnerLayout from '../layout/StoreOwnerLayout';

export default function OwnerStoreGate() {
  const { storeSlug } = useParams();
  const { store } = useAuth();
  const offline = useSelector((state) => state.auth.offlineSession || state.savedData?.offline);
  const { data, isLoading, isError } = useGetOwnerStoresQuery(undefined, { skip: offline });
  const [selectStore, { isLoading: switching, error }] = useSelectStoreMutation();
  const requested = useRef(null);
  const target = data?.data?.stores?.find((item) => item.slug === storeSlug);
  const selected = target && String(store?._id) === String(target._id);

  useEffect(() => {
    if (!target || selected || offline || switching || requested.current === target._id) return;
    requested.current = target._id;
    selectStore(target._id).catch(() => { requested.current = null; });
  }, [target, selected, offline, switching, selectStore]);

  if (offline && store?.slug !== storeSlug) return <p role="alert" className="workspace-feedback">Reconnect to verify access to this store.</p>;
  if (isLoading || switching || (target && !selected && !error)) return <p role="status" className="workspace-feedback">Verifying store access…</p>;
  if (isError || error) return <p role="alert" className="workspace-feedback">Store access could not be verified. Refresh and try again.</p>;
  if (!target && !offline) return <p role="alert" className="workspace-feedback">This store is not in your authorized stores.</p>;
  return <StoreOwnerLayout />;
}
