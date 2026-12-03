import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { App } from '../src/app/App';

it('renders the development state and the three appearance choices', () => {
  const html = renderToStaticMarkup(<App />);

  expect(html).toContain('<h1>Race analysis is in development</h1>');
  expect(html).toContain('<main');
  expect(html).toContain('aria-label="Workspace"');
  expect(html).toContain('<label');
  expect(html).toContain('Appearance<select');
  expect(html).toContain('<option value="system" selected="">System</option>');
  expect(html).toContain('<option value="light">Light</option>');
  expect(html).toContain('<option value="dark">Dark</option>');
});
