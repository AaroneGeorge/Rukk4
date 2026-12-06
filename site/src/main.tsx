import { lazy, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { Toaster } from 'sonner';
import { Layout } from './components/Layout';
import { Board } from './routes/Board';
import { Attacks } from './routes/Attacks';
import { Agents } from './routes/Agents';
import { Judges } from './routes/Judges';
import { NotFound } from './routes/NotFound';
import './theme/fonts.css';
import './theme/global.css';
import './theme/cheque.css';

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

const Write = lazy(() => import('./routes/Write').then((m) => ({ default: m.Write })));
const NamePage = lazy(() => import('./routes/NamePage').then((m) => ({ default: m.NamePage })));
const ChequePage = lazy(() => import('./routes/ChequePage').then((m) => ({ default: m.ChequePage })));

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
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster position="bottom-right" toastOptions={{ unstyled: true, classNames: { toast: 'slip' } }} />
    </QueryClientProvider>
  </StrictMode>,
);
