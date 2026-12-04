import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import brand from './brand.json';
import '../styles/global.css';

const root = document.getElementById('root');
if (!root) throw new Error(brand.name + ' application root is missing.');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
