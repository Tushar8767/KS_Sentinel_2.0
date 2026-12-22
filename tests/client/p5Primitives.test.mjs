/**
 * KS Sentinel 2.0 — Phase 5 / P5-1 Design Tokens, Formatters & Shared UI Primitives Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { act } from 'react';

import { formatBytes, formatUptime } from '../../client/src/utils/formatters.js';

function createInteractiveDom() {
  class MiniNode {
    constructor(nodeType, nodeName) {
      this.nodeType = nodeType;
      this.nodeName = nodeName;
      this.parentNode = null;
      this.childNodes = [];
      this.ownerDocument = null;
      this._listeners = new Map();
    }
    get firstChild() { return this.childNodes[0] || null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentNode.childNodes.length ? this.parentNode.childNodes[idx + 1] : null;
    }
    get previousSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(newNode, refNode) {
      if (!refNode) return this.appendChild(newNode);
      if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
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
        for (const fn of cur._listeners.get(event.type) || []) fn(event);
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
      this.style = {
        setProperty(k, v) { this[k] = v; },
        removeProperty(k) { delete this[k]; }
      };
      this.dataset = {};
      this.value = '';
      this.disabled = false;
    }
    setAttribute(name, value) {
      this.attributes.set(String(name), String(value));
      if (name === 'disabled') this.disabled = true;
    }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    removeAttribute(name) {
      this.attributes.delete(String(name));
      if (name === 'disabled') this.disabled = false;
    }
    get className() { return this.getAttribute('class') || ''; }
    set className(v) { this.setAttribute('class', v); }
    focus() { this.ownerDocument.activeElement = this; }
    set textContent(value) {
      this.childNodes = [];
      if (value !== '' && value !== null && value !== undefined) {
        this.appendChild(this.ownerDocument.createTextNode(String(value)));
      }
    }
    get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
    querySelectorAll() {
      const out = [];
      const walk = (n) => {
        for (const child of n.childNodes) {
          if (child.nodeType === 1) {
            if (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A'].includes(child.tagName) && !child.disabled) {
              out.push(child);
            }
            walk(child);
          }
        }
      };
      walk(this);
      return out;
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
    set textContent(v) { this.nodeValue = String(v); }
    get textContent() { return this.nodeValue; }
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
    createElement(tag) { return new MiniElement(tag, this); }
    createTextNode(txt) { return new MiniText(txt, this); }
    createComment(txt) {
      const c = new MiniNode(8, '#comment');
      c.nodeValue = String(txt);
      c.textContent = '';
      c.ownerDocument = this;
      return c;
    }
    createElementNS(_ns, tag) { return this.createElement(tag); }
  }

  const doc = new MiniDocument();
  const win = {
    document: doc,
    location: { origin: 'http://localhost' },
    HTMLElement: MiniElement,
    HTMLIFrameElement: class HTMLIFrameElement {},
    Element: MiniElement,
    Node: MiniNode,
    addEventListener: doc.addEventListener.bind(doc),
    removeEventListener: doc.removeEventListener.bind(doc)
  };
  doc.defaultView = win;
  return { doc, win };
}

function walkTree(node, predicate, out = []) {
  if (!node) return out;
  if (predicate(node)) out.push(node);
  for (const child of node.childNodes || []) walkTree(child, predicate, out);
  return out;
}

test('P5-1 Formatters, CSS Token Contracts & Shared UI Primitives', async (t) => {
  await t.test('formatBytes and formatUptime handle boundaries accurately', () => {
    assert.equal(formatBytes(null), '0 B');
    assert.equal(formatBytes(undefined, '—'), '—');
    assert.equal(formatBytes(-5, '—'), '—');
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(1536), '1.5 KB');
    assert.equal(formatBytes(1048576), '1.0 MB');

    assert.equal(formatUptime(0), '0m');
    assert.equal(formatUptime(null), '0m');
    assert.equal(formatUptime(90300), '1d 1h 5m');
  });

  await t.test('tokens.css defines missing compatibility variables and primitives.css includes focus & reduced motion', () => {
    const tokensCss = fs.readFileSync(path.resolve('client/src/styles/tokens.css'), 'utf8');
    for (const token of [
      '--surface-canvas',
      '--surface-base',
      '--surface-elevated',
      '--bg-surface',
      '--border-subtle',
      '--border-hover',
      '--focus-ring',
      '--accent-amber'
    ]) {
      assert.ok(tokensCss.includes(`${token}:`), `tokens.css missing ${token}`);
    }

    const primitivesCss = fs.readFileSync(path.resolve('client/src/styles/primitives.css'), 'utf8');
    assert.ok(primitivesCss.includes(':focus-visible'));
    assert.ok(primitivesCss.includes('prefers-reduced-motion'));

    for (const cssFile of [
      'client/src/apps/files/fileManager.css',
      'client/src/apps/workspace/workspace.css',
      'client/src/apps/projects/projects.css'
    ]) {
      const content = fs.readFileSync(path.resolve(cssFile), 'utf8');
      assert.ok(content.includes('user-select: text;'), `${cssFile} should allow container text selection`);
    }
  });

  await t.test('ModalDialog, StepUpModal & UI primitives render, dismiss on Escape (unless busy), and restore focus', async () => {
    const tmpDir = fs.mkdtempSync(path.resolve('tests/client/.tmp-p5-ui-'));
    const outFile = path.join(tmpDir, 'bundle.mjs');

    try {
      await esbuild.build({
        stdin: {
          contents: `
            export * from ${JSON.stringify(path.resolve('client/src/ui/index.js'))};
            export { default as StepUpModal } from ${JSON.stringify(path.resolve('client/src/apps/StepUpModal.jsx'))};
          `,
          resolveDir: path.resolve('.'),
          loader: 'js'
        },
        bundle: true,
        format: 'esm',
        platform: 'neutral',
        mainFields: ['module', 'main'],
        outfile: outFile,
        external: ['react', 'react-dom', 'react-dom/client'],
        loader: { '.css': 'empty' }
      });

      const prevWindow = globalThis.window;
      const prevDocument = globalThis.document;
      const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;

      const { doc, win } = createInteractiveDom();
      globalThis.window = win;
      globalThis.document = doc;
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;

      try {
        const [{ createRoot }, uiMod] = await Promise.all([
          import('react-dom/client'),
          import(pathToFileURL(outFile).href)
        ]);
        const { AppHeader, StatusBadge, AlertBanner, EmptyState, LoadingState, SplitPane, StepUpModal } = uiMod;

        const container = doc.createElement('div');
        const triggerBtn = doc.createElement('button');
        doc.body.appendChild(triggerBtn);
        doc.body.appendChild(container);
        triggerBtn.focus();

        const root = createRoot(container);
        let cancelled = 0;
        let busyFlag = false;

        function Harness({ open, busy, error }) {
          return React.createElement(
            'div',
            null,
            React.createElement(AppHeader, {
              title: 'TEST HEADER',
              subtitle: 'Sub',
              badge: React.createElement(StatusBadge, { tone: 'ok' }, 'ONLINE')
            }),
            React.createElement(AlertBanner, { tone: 'warn' }, 'Warning state'),
            React.createElement(SplitPane, {
              sidebar: React.createElement(LoadingState, { label: 'Loading panel' }),
              main: React.createElement(EmptyState, { title: 'No data', description: 'Empty' })
            }),
            React.createElement(StepUpModal, {
              open,
              title: 'Step-Up Required',
              description: 'Verify operator password',
              busy,
              error,
              onConfirm: () => {},
              onCancel: () => { cancelled += 1; }
            })
          );
        }

        await act(async () => {
          root.render(React.createElement(Harness, { open: true, busy: false, error: 'Bad password' }));
        });

        const dialogs = walkTree(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'dialog');
        assert.equal(dialogs.length, 1);
        assert.equal(dialogs[0].getAttribute('aria-modal'), 'true');
        assert.ok(container.textContent.includes('TEST HEADER'));
        assert.ok(container.textContent.includes('Bad password'));

        // Busy blocks Escape
        await act(async () => {
          busyFlag = true;
          root.render(React.createElement(Harness, { open: true, busy: busyFlag, error: null }));
        });
        await act(async () => {
          doc.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true, preventDefault() {} });
        });
        assert.equal(cancelled, 0);

        // Non-busy allows Escape and closing restores focus to trigger button
        await act(async () => {
          root.render(React.createElement(Harness, { open: true, busy: false, error: null }));
        });
        await act(async () => {
          doc.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true, preventDefault() {} });
        });
        assert.equal(cancelled, 1);

        await act(async () => {
          root.render(React.createElement(Harness, { open: false, busy: false, error: null }));
        });
        assert.equal(doc.activeElement, triggerBtn);

        await act(async () => {
          root.unmount();
        });
      } finally {
        globalThis.window = prevWindow;
        globalThis.document = prevDocument;
        globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
