import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { MirvoHybridStemApp } from './src-hybrid/main.tsx';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <MirvoHybridStemApp />
  </ErrorBoundary>
);
