import { StrictMode } from 'react';
import type { ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { WagmiProvider } from 'wagmi';
import { Toaster } from 'sonner';
import { wagmiConfig } from './chain/clients';
import { Layout } from './components/Layout';
import { Board } from './routes/Board';
import { NotFound } from './routes/NotFound';
import './theme/fonts';
import './theme/global.css';
import './theme/cheque.css';

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

const lazy = (load: () => Promise<{ Component: ComponentType }>) => ({ lazy: load });

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Board /> },
      { path: '/write', ...lazy(() => import('./routes/Write').then((m) => ({ Component: m.Write }))) },
      { path: '/cheque/:id', ...lazy(() => import('./routes/ChequePage').then((m) => ({ Component: m.ChequePage }))) },
      { path: '/name/:name', ...lazy(() => import('./routes/NamePage').then((m) => ({ Component: m.NamePage }))) },
      { path: '/attacks', ...lazy(() => import('./routes/Attacks').then((m) => ({ Component: m.Attacks }))) },
      { path: '/agents', ...lazy(() => import('./routes/Agents').then((m) => ({ Component: m.Agents }))) },
      { path: '/judges', ...lazy(() => import('./routes/Judges').then((m) => ({ Component: m.Judges }))) },
      { path: '*', element: <NotFound /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <Toaster position="bottom-right" toastOptions={{ unstyled: true, classNames: { toast: 'slip' } }} />
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
);
