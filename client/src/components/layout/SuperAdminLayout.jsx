import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import RouteContent from './RouteContent';
import { WorkspaceSyncStatus } from '../../offline/SavedDataStatus';
import { LogOut, Menu, Shield, X } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { SUPER_ADMIN_NAV } from '../../constants/superAdminNav';
import { cn } from '../../utils/cn';

function AdminNavigation({ user, logout, isLoggingOut, onNavigate }) {
  return <>
    <div className="flex h-20 items-center gap-3 border-b border-navy-700/60 px-5">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-purple-500/20 bg-purple-500/15"><Shield size={20} className="text-purple-300" aria-hidden="true" /></div>
      <div><p className="text-sm font-bold tracking-tight text-slate-100">Smart Kirana</p><p className="text-xs text-slate-400">Platform console</p></div>
    </div>
    <nav aria-label="Super admin navigation" className="flex-1 space-y-1 overflow-y-auto p-3">
      <p className="px-3 pb-2 pt-3 text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500">Manage</p>
      {SUPER_ADMIN_NAV.map((item) => <NavLink key={item.to} to={item.to} onClick={onNavigate} className={({ isActive }) => cn('nav-item min-h-11 rounded-xl px-3 text-sm', isActive && 'active')}><item.icon size={19} aria-hidden="true" /><span>{item.label}</span></NavLink>)}
    </nav>
    <div className="p-3 border-t border-navy-700/60 space-y-2">
      <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-navy-800/60"><div className="w-8 h-8 bg-purple-500/20 rounded-full flex items-center justify-center"><span className="text-xs font-bold text-purple-400">{user?.name?.[0]?.toUpperCase()}</span></div><div className="min-w-0"><p className="text-xs font-medium text-slate-200 truncate">{user?.name}</p><p className="text-[10px] text-slate-500">Super Admin</p></div></div>
      <button type="button" onClick={logout} disabled={isLoggingOut} className="nav-item min-h-11 w-full text-red-400 hover:text-red-300 hover:bg-red-500/10"><LogOut size={18} aria-hidden="true" /><span>Logout</span></button>
    </div>
  </>;
}

export default function SuperAdminLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const menuButtonRef = useRef(null);
  const drawerRef = useRef(null);
  const closeButtonRef = useRef(null);
  const { user, logout, isLoggingOut } = useAuth();
  const { pathname } = useLocation();
  const activePage = SUPER_ADMIN_NAV.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));
  useEffect(() => {
    if (!mobileOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    const menuButton = menuButtonRef.current;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { setMobileOpen(false); return; }
      if (event.key !== 'Tab') return;
      const items = [...(drawerRef.current?.querySelectorAll('a[href], button:not([disabled])') || [])];
      if (!items.length) return;
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1).focus(); }
      else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); document.body.style.overflow = previousOverflow; menuButton?.focus(); };
  }, [mobileOpen]);

  return (
    <div className="flex min-h-screen min-w-0 bg-navy-950">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-navy-700/60 bg-navy-900 lg:flex"><AdminNavigation user={user} logout={logout} isLoggingOut={isLoggingOut} /></aside>

      {mobileOpen && <div className="fixed inset-0 z-50 lg:hidden"><button type="button" aria-label="Close navigation overlay" className="absolute inset-0 h-full w-full bg-black/70 backdrop-blur-sm" onClick={() => setMobileOpen(false)} /><aside ref={drawerRef} aria-label="Super admin menu" className="relative flex h-full w-72 max-w-[85vw] flex-col border-r border-navy-700/60 bg-navy-900 shadow-2xl animate-slide-up"><button ref={closeButtonRef} type="button" onClick={() => setMobileOpen(false)} aria-label="Close navigation" title="Close navigation" className="absolute right-2 top-3 z-10 inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl text-slate-400 hover:bg-navy-700"><X size={20} /></button><AdminNavigation user={user} logout={logout} isLoggingOut={isLoggingOut} onNavigate={() => setMobileOpen(false)} /></aside></div>}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex h-16 items-center justify-between gap-3 border-b border-navy-700/60 bg-navy-900/90 px-4 backdrop-blur-xl sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button ref={menuButtonRef} type="button" onClick={() => setMobileOpen(true)} aria-label="Open navigation" title="Open navigation" aria-expanded={mobileOpen} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl text-slate-300 hover:bg-navy-700 lg:hidden"><Menu size={21} /></button>
            <div className="min-w-0"><p className="hidden text-[11px] font-semibold uppercase tracking-[0.15em] text-slate-500 sm:block">Platform / Super Admin</p><p className="truncate text-sm font-semibold text-slate-100">{activePage?.label || 'Platform console'}</p></div>
          </div>
          <div className="ml-auto flex min-w-0 items-center gap-3"><WorkspaceSyncStatus /><div className="hidden text-right sm:block"><p className="max-w-40 truncate text-sm font-medium text-slate-200">{user?.name}</p><p className="text-[11px] text-purple-300">Super Admin</p></div><div aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-purple-500/20 bg-purple-500/15 text-xs font-bold text-purple-300">{user?.name?.[0]?.toUpperCase() || 'S'}</div></div>
        </header>
        <main id="main-content" className="page-width min-w-0 flex-1 py-5 sm:py-7"><RouteContent><Outlet /></RouteContent></main>
      </div>
    </div>
  );
}
