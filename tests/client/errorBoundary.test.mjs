/**
 * KS Sentinel 2.0 — WindowErrorBoundary Runtime Component Test
 * Phase 3 / P3-2 Corrective Patch: Verifies React 18 error isolation & Reload recovery
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';

function createMiniDom() {
  class MiniNode {
    constructor(nodeType, nodeName) {
      this.nodeType = nodeType;
      this.nodeName = nodeName;
      this.parentNode = null;
      this.childNodes = [];
      this.ownerDocument = null;
      this._listeners = new Map();
    }

    get firstChild() {
      return this.childNodes[0] || null;
    }

    get lastChild() {
      return this.childNodes[this.childNodes.length - 1] || null;
    }

    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentNode.childNodes.length
        ? this.parentNode.childNodes[idx + 1]
        : null;
    }

    get previousSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
    }

    appendChild(child) {
      if (child.parentNode) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }

    insertBefore(newNode, refNode) {
      if (!refNode) return this.appendChild(newNode);
      if (newNode.parentNode) {
        newNode.parentNode.removeChild(newNode);
      }
      const idx = this.childNodes.indexOf(refNode);
      if (idx === -1) return this.appendChild(newNode);
      newNode.parentNode = this;
      this.childNodes.splice(idx, 0, newNode);
      return newNode;
    }

    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }

    addEventListener(type, listener) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(listener);
    }

    removeEventListener(type, listener) {
      this._listeners.get(type)?.delete(listener);
    }

    dispatchEvent(event) {
      event.target = event.target || this;
      let cur = this;
      while (cur) {
        event.currentTarget = cur;
        for (const fn of cur._listeners.get(event.type) || []) {
          fn(event);
        }
        if (!event.bubbles || event.cancelBubble) break;
        cur = cur.parentNode;
      }
      return true;
    }

    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
  }

  class MiniElement extends MiniNode {
    constructor(tagName, ownerDocument) {
      super(1, tagName.toUpperCase());
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = ownerDocument;
      this.attributes = new Map();
      this.style = {};
      this.dataset = {};
    }

    setAttribute(name, value) {
      this.attributes.set(String(name), String(value));
    }

    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    removeAttribute(name) {
      this.attributes.delete(String(name));
    }

    set textContent(value) {
      this.childNodes = [];
      if (value !== '' && value !== null && value !== undefined) {
        this.appendChild(this.ownerDocument.createTextNode(String(value)));
      }
    }

    get textContent() {
      return this.childNodes.map((c) => c.textContent).join('');
    }

    click() {
      this.dispatchEvent({
        type: 'click',
        bubbles: true,
        cancelable: true,
        stopPropagation() { this.cancelBubble = true; },
        preventDefault() {}
      });
    }
  }

  class MiniText extends MiniNode {
    constructor(text, ownerDocument) {
      super(3, '#text');
      this.ownerDocument = ownerDocument;
      this.nodeValue = String(text);
    }

    set textContent(v) {
      this.nodeValue = String(v);
    }

    get textContent() {
      return this.nodeValue;
    }
  }

  class MiniDocument extends MiniNode {
    constructor() {
      super(9, '#document');
      this.ownerDocument = this;
      this.documentElement = new MiniElement('html', this);
      this.body = new MiniElement('body', this);
      this.documentElement.appendChild(this.body);
      this.appendChild(this.documentElement);
      this.activeElement = this.body;
    }

    createElement(tag) {
      return new MiniElement(tag, this);
    }

    createTextNode(text) {
      return new MiniText(text, this);
    }

    createComment(text) {
      const c = new MiniNode(8, '#comment');
      c.nodeValue = String(text);
      c.textContent = '';
      c.ownerDocument = this;
      return c;
    }

    createElementNS(_ns, tag) {
      return this.createElement(tag);
    }
  }

  const doc = new MiniDocument();
  const win = {
    document: doc,
    navigator: { userAgent: 'node-test' },
    Node: MiniNode,
    Element: MiniElement,
    HTMLElement: MiniElement,
    HTMLIFrameElement: class HTMLIFrameElement {},
    addEventListener() {},
    removeEventListener() {}
  };
  doc.defaultView = win;
  return { win, doc };
}

function findNodes(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.childNodes || []) {
    findNodes(child, predicate, out);
  }
  return out;
}

test('P3-2 WindowErrorBoundary runtime isolation and Reload recovery', async () => {
  const { win, doc } = createMiniDom();
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevConsoleError = console.error;

  globalThis.window = win;
  globalThis.document = doc;
  const loggedErrors = [];
  console.error = (...args) => loggedErrors.push(args.map(String).join(' '));

  const srcPath = path.resolve('client/src/window/WindowErrorBoundary.jsx');
  const source = fs.readFileSync(srcPath, 'utf8');
  const compiled = esbuild.transformSync(source, {
    loader: 'jsx',
    format: 'esm',
    sourcefile: srcPath
  });

  // Load ReactDOM client after window/document globals are set, and write compiled ESM to a temp file beside client/src so relative `react` resolves cleanly
  const { createRoot } = await import('react-dom/client');
  const tmpModPath = path.resolve('client/src/window/.tmp-window-error-boundary.mjs');
  fs.writeFileSync(tmpModPath, compiled.code, 'utf8');

  let root = null;
  try {
    const { default: WindowErrorBoundary } = await import(`${pathToFileURL(tmpModPath).href}?t=${Date.now()}`);

    let shouldCrash = true;
    function VolatileApp() {
      if (shouldCrash) {
        throw new Error('Simulated widget crash');
      }
      return React.createElement('div', { 'data-testid': 'recovered-app' }, 'Recovered App Content');
    }

    function HealthySiblingApp() {
      return React.createElement('div', { 'data-testid': 'healthy-sibling' }, 'Sibling Still Healthy');
    }

    const container = doc.createElement('div');
    doc.body.appendChild(container);
    root = createRoot(container);

    root.render(
      React.createElement(
        'div',
        null,
        React.createElement(
          WindowErrorBoundary,
          { appId: 'volatile-app', windowTitle: 'Volatile App' },
          React.createElement(VolatileApp)
        ),
        React.createElement(
          WindowErrorBoundary,
          { appId: 'healthy-app', windowTitle: 'Healthy App' },
          React.createElement(HealthySiblingApp)
        )
      )
    );

    await new Promise((r) => setTimeout(r, 30));

    // 1. Isolation check: crashing window displays alert fallback while healthy sibling renders normally
    const alerts = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'alert');
    assert.equal(alerts.length, 1, 'Crashing window should display role="alert" ErrorBoundary fallback');
    assert.match(alerts[0].textContent, /Volatile App encountered a runtime error/);
    assert.match(alerts[0].textContent, /Simulated widget crash/);

    const siblings = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('data-testid') === 'healthy-sibling');
    assert.equal(siblings.length, 1, 'Healthy sibling window must remain isolated and mounted');
    assert.equal(siblings[0].textContent, 'Sibling Still Healthy');

    assert.ok(
      loggedErrors.some((msg) => msg.includes('[WindowErrorBoundary:volatile-app]')),
      'componentDidCatch should log bounded app error'
    );

    // 2. Recovery check: fix underlying fault and click Reload App
    shouldCrash = false;
    const reloadBtn = findNodes(alerts[0], (n) => n.nodeType === 1 && n.tagName === 'BUTTON')[0];
    assert.ok(reloadBtn, 'Reload App button should exist inside ErrorBoundary fallback');
    reloadBtn.click();

    await new Promise((r) => setTimeout(r, 30));

    const alertsAfter = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'alert');
    assert.equal(alertsAfter.length, 0, 'Alert fallback should clear after Reload App recovery');

    const recovered = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('data-testid') === 'recovered-app');
    assert.equal(recovered.length, 1, 'VolatileApp should re-render after Reload App');
    assert.equal(recovered[0].textContent, 'Recovered App Content');
  } finally {
    if (root) {
      root.unmount();
      await new Promise((r) => setTimeout(r, 10));
    }
    try {
      fs.unlinkSync(tmpModPath);
    } catch {
      // Ignore cleanup error
    }
    console.error = prevConsoleError;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});
