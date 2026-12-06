import { lazy, Suspense } from 'react';
import { NavLink, Outlet, Link } from 'react-router';
import { ROOT_NAME } from '../config';
import { useRukka } from '../chain/hooks';
import { Addr, Loading } from './ui';
import { BrandName } from './BrandName';

const HeaderWallet = lazy(() => import('./HeaderWallet'));

const NAV = [
  ['/', 'Board'],
  ['/write', 'Write'],
  ['/attacks', 'Refusals'],
  ['/agents', 'Agents'],
  ['/judges', 'For judges'],
] as const;

export function Layout() {
  const rukka = useRukka();
  return (
    <>
      <header className="masthead">
        <div className="wrap">
          <div className="masthead-row">
            <Link to="/" className="brand">
              <BrandName />
              <span className="brand-sub">cheques payable to a name</span>
            </Link>
            <Suspense
              fallback={
                <button type="button" className="btn ghost" disabled>
                  Connect wallet
                </button>
              }
            >
              <HeaderWallet />
            </Suspense>
          </div>
          <nav className="nav" aria-label="Main">
            {NAV.map(([to, label]) => (
              <NavLink key={to} to={to} end={to === '/'}>
                {label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main>
        <div className="wrap">
          <Suspense fallback={<Loading>Opening the page</Loading>}>
            <Outlet />
          </Suspense>
        </div>
      </main>
      <footer className="footer">
        <div className="wrap">
          <span>
            Chequebook {rukka.data ? <Addr a={rukka.data.address} full /> : rukka.isError ? 'not found' : '…'}, read from{' '}
            <span className="num">rukka.chequebook</span> on <span className="num">{ROOT_NAME}</span>
          </span>
          <span>Sepolia test network. Test dollars only.</span>
        </div>
      </footer>
    </>
  );
}
