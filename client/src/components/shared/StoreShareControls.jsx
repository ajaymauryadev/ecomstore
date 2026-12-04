import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { ExternalLink, Link2, QrCode } from 'lucide-react';
import Modal from '../ui/Modal';

export function storeShareUrl(path) {
  const configured = import.meta.env.VITE_PLATFORM_ORIGIN;
  const origin = configured ? new URL(configured).origin : globalThis.location?.origin;
  return new URL(path, origin).href;
}

export default function StoreShareControls({ path, storeName }) {
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState(false);
  const url = storeShareUrl(path);
  const copy = async () => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
  };
  return <div className="flex flex-wrap items-center gap-2">
    <a className="btn-secondary text-xs" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> Open Website</a>
    <button type="button" className="btn-secondary text-xs" onClick={copy}><Link2 size={14} /> {copied ? 'Copied' : 'Copy Link'}</button>
    <button type="button" className="btn-secondary text-xs" onClick={() => setShowQr(true)}><QrCode size={14} /> QR</button>
    <Modal isOpen={showQr} onClose={() => setShowQr(false)} title={`Share ${storeName}`}>
      <div className="flex flex-col items-center gap-4">
        <QRCodeSVG value={url} size={220} level="M" marginSize={4} title={`QR link to ${storeName}`} role="img" aria-label={`QR link to ${storeName}`} className="max-w-full h-auto rounded-xl bg-white" />
        <p className="break-all text-sm text-slate-300">{url}</p>
      </div>
    </Modal>
  </div>;
}
