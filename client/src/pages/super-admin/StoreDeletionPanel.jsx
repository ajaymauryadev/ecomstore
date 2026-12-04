import { useState } from 'react';
import toast from 'react-hot-toast';
import { useDeleteArchivedStoreMutation, useGetDeletionPreviewQuery } from '../../features/superAdmin/superAdminApi';

export default function StoreDeletionPanel({ store }) {
  const id = store._id;
  const [typedId, setTypedId] = useState('');
  const [password, setPassword] = useState('');
  const { data, isFetching, refetch } = useGetDeletionPreviewQuery(id);
  const [remove, { isLoading }] = useDeleteArchivedStoreMutation();
  const preview = data?.data;
  const retry = preview?.status === 'failed';
  const submit = async (event) => {
    event.preventDefault();
    try {
      const result = await remove({ id, confirmStoreId: typedId, password, retry }).unwrap();
      setPassword('');
      toast.success(`Deletion ${result.data.status}`);
      refetch();
    } catch (error) {
      setPassword('');
      toast.error(error?.data?.message || 'Deletion failed; inspect status and retry.');
      refetch();
    }
  };
  return <section className="card space-y-4 border-red-500/25 p-4 sm:p-5" aria-label="Permanent store deletion">
    <h3 className="font-semibold text-red-300">Permanent store deletion</h3>
    <p className="break-all text-sm text-slate-300">Exact Store ID: <code className="select-all">{id}</code></p>
    <p className="break-words text-sm leading-6 text-slate-400">Slug: {store.slug}. The slug, audit history and required legal records remain reserved. Shared owner, organization, customers and sibling stores are preserved.</p>
    {isFetching && <p className="text-sm text-slate-400">Checking deletion impact…</p>}
    {preview && <>
      <p role="status" className="text-sm text-slate-300">Status: {preview.status}</p>
      <div className="grid gap-2 text-sm text-slate-300 sm:grid-cols-2 xl:grid-cols-3">{Object.entries(preview.counts || {}).map(([name, count]) =>
        <p key={name} className="flex flex-wrap justify-between gap-2 rounded-lg border border-navy-700/60 p-2"><span className="break-words capitalize text-slate-400">{name.replaceAll('_', ' ')}: </span><strong>{count}</strong></p>)}</div>
      {preview.blockedBy?.map((reason) => <p key={reason} className="text-sm text-amber-300">{reason}</p>)}
    </>}
    {(preview?.eligible || retry) && <form onSubmit={submit} className="space-y-3">
      <label className="block text-sm text-slate-300">Type the exact Store ID
        <input className="input mt-1" autoComplete="off" value={typedId} onChange={(event) => setTypedId(event.target.value)} required />
      </label>
      <label className="block text-sm text-slate-300">Reenter your password
        <input className="input mt-1" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
      </label>
      <button className="btn-danger w-full sm:w-auto" type="submit" disabled={isLoading || typedId !== id || !password}>
        {isLoading ? 'Processing…' : retry ? 'Retry deletion' : 'Permanently delete this store'}
      </button>
    </form>}
  </section>;
}
