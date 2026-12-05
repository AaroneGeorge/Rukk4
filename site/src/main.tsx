import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { WagmiProvider } from 'wagmi';
import { Toaster } from 'sonner';
import { wagmiConfig } from './chain/clients';
import { Layout } from './components/Layout';
import { Board } from './routes/Board';
import { Write } from './routes/Write';
import { ChequePage } from './routes/ChequePage';
import { NamePage } from './routes/NamePage';
import { Attacks } from './routes/Attacks';
import { Agents } from './routes/Agents';
import { Judges } from './routes/Judges';
import { NotFound } from './routes/NotFound';
import './theme/fonts';
import './theme/global.css';
import './theme/cheque.css';

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Board /> },
      { path: '/write', element: <Write /> },
      { path: '/cheque/:id', element: <ChequePage /> },
      { path: '/name/:name', element: <NamePage /> },
      { path: '/attacks', element: <Attacks /> },
      { path: '/agents', element: <Agents /> },
      { path: '/judges', element: <Judges /> },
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
