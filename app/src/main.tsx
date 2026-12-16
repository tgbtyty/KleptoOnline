import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './ui/styles.css';
import { validateCards } from './cards';

if (import.meta.env.DEV) {
  const problems = validateCards();
  if (problems.length) console.warn('Card definition problems:', problems);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
