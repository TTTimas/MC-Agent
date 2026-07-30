import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { App } from '../test-dist/App.js';

test('console renders a real React component from emitted TypeScript', () => {
  assert.equal(renderToStaticMarkup(createElement(App)), '<main><h1>MC-Agent Console</h1></main>');
});
