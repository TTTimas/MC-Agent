import { createRoot } from 'react-dom/client';

import { App } from './App';

const root = document.querySelector('#root');

if (root === null) {
  throw new Error('Console root element is missing');
}

createRoot(root).render(<App />);
