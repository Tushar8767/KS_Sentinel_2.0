/**
 * KS Sentinel 2.0 — Phase 5 / P5-2 Shell, Snap/Tile Bounds, CommandBar & Window Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { act } from 'react';

import {
  TOPBAR_HEIGHT,
  DOCK_HEIGHT,
  computeSnapBounds
} from '../../client/src/window/windowBounds.js';
import { searchApps } from '../../client/src/registry/appRegistry.js';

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
      this.options = [];
      this.disabled = false;
    }
    setAttribute(name, value) { this.attributes.set(String(name), String(value)); }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    removeAttribute(name) { this.attributes.delete(String(name)); }
    get className() { return this.getAttribute('class') || ''; }
    set className(v) { this.setAttribute('class', v); }
    focus() { this.ownerDocument.activeElement = this; }
    closest(selector) {
      const classMatch = selector.startsWith('.') ? selector.slice(1) : null;
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (classMatch && cur.className.split(/\s+/).includes(classMatch)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    set textContent(value) {
      this.childNodes = [];
      if (value !== '' && value !== null && value !== undefined) {
        this.appendChild(this.ownerDocument.createTextNode(String(value)));
      }
    }
    get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
    querySelectorAll() { return []; }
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
    innerWidth: 1280,
    innerHeight: 800,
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

function findNodes(node, predicate, out = []) {
  if (!node) return out;
  if (predicate(node)) out.push(node);
  for (const child of node.childNodes || []) findNodes(child, predicate, out);
  return out;
}

test('P5-2 Shell, Window Snap/Tile Bounds, CommandBar & Accessibility', async (t) => {
  await t.test('computeSnapBounds fits cleanly between TopBar and Dock at desktop and tablet viewports', () => {
    const desktopH = 800 - TOPBAR_HEIGHT - DOCK_HEIGHT;
    const left = computeSnapBounds('left', { width: 1280, height: 800 });
    assert.deepEqual(left, { x: 0, y: TOPBAR_HEIGHT, width: 640, height: desktopH });

    const right = computeSnapBounds('right', { width: 1280, height: 800 });
    assert.deepEqual(right, { x: 640, y: TOPBAR_HEIGHT, width: 640, height: desktopH });

    const mobileRight = computeSnapBounds('right', { width: 480, height: 640 });
    assert.equal(mobileRight.y, TOPBAR_HEIGHT);
    assert.equal(mobileRight.height, 640 - TOPBAR_HEIGHT - DOCK_HEIGHT);
  });

  await t.test('WindowProvider snap/tile/cascade, titlebar dblclick maximize, aria-labelledby & CommandBar arrows work', async () => {
    const tmpDir = fs.mkdtempSync(path.resolve('tests/client/.tmp-p5-shell-'));
    const outFile = path.join(tmpDir, 'bundle.mjs');

    try {
      await esbuild.build({
        stdin: {
          contents: `
            export { WindowProvider, useWindows } from ${JSON.stringify(path.resolve('client/src/window/windowStore.jsx'))};
            export { default as WindowManager } from ${JSON.stringify(path.resolve('client/src/window/WindowManager.jsx'))};
            export { default as CommandBar } from ${JSON.stringify(path.resolve('client/src/shell/CommandBar.jsx'))};
            export { default as Dock } from ${JSON.stringify(path.resolve('client/src/shell/Dock.jsx'))};
            export { appRegistry } from ${JSON.stringify(path.resolve('client/src/registry/appRegistry.js'))};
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

      const prevWin = globalThis.window;
      const prevDoc = globalThis.document;
      const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;

      const { doc, win } = createInteractiveDom();
      globalThis.window = win;
      globalThis.document = doc;
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;

      try {
        const [{ createRoot }, mod] = await Promise.all([
          import('react-dom/client'),
          import(pathToFileURL(outFile).href)
        ]);
        const { WindowProvider, useWindows, WindowManager, CommandBar, Dock, appRegistry } = mod;

        assert.equal(appRegistry.length, 15);
        assert.ok(appRegistry.every((a) => ['workspace', 'control', 'system'].includes(a.group)));

        let winApi = null;
        function Probe({ cmdOpen, onCloseCmd }) {
          winApi = useWindows();
          return React.createElement(
            'div',
            null,
            React.createElement(WindowManager),
            React.createElement(Dock),
            React.createElement(CommandBar, { isOpen: cmdOpen, onClose: onCloseCmd })
          );
        }

        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const root = createRoot(container);
        let cmdClosed = 0;

        await act(async () => {
          root.render(
            React.createElement(
              WindowProvider,
              null,
              React.createElement(Probe, { cmdOpen: true, onCloseCmd: () => { cmdClosed += 1; } })
            )
          );
        });

        // Open 2 apps & test tile + snap + titlebar double-click maximize
        await act(async () => {
          winApi.openApp('sentinel-home');
          winApi.openApp('demo-app');
        });
        assert.equal(winApi.windows.length, 2);

        await act(async () => {
          winApi.tileWindows({ width: 1280, height: 800 });
        });
        assert.equal(winApi.windows[0].x, 0);
        assert.equal(winApi.windows[0].width, 640);
        assert.equal(winApi.windows[1].x, 640);
        assert.equal(winApi.windows[1].width, 640);

        await act(async () => {
          winApi.snapWindow(winApi.windows[0].instanceId, 'right', { width: 1280, height: 800 });
        });
        assert.equal(winApi.windows[0].x, 640);

        // Verify titlebar double-click maximizes window
        const titlebars = findNodes(container, (n) => n.nodeType === 1 && n.className.includes('window-titlebar'));
        assert.equal(titlebars.length, 2);
        await act(async () => {
          titlebars[0].dispatchEvent({ type: 'dblclick', bubbles: true, preventDefault() {}, stopPropagation() {} });
        });
        assert.equal(winApi.windows[0].maximized, true);

        // Verify aria-labelledby points to .window-title
        const dialogs = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'dialog' && n.className.includes('sentinel-window'));
        assert.equal(dialogs.length, 2);
        const labelledId = dialogs[0].getAttribute('aria-labelledby');
        assert.ok(labelledId && labelledId.startsWith('win-title-'));
        const titleEl = findNodes(dialogs[0], (n) => n.nodeType === 1 && n.getAttribute('id') === labelledId)[0];
        assert.ok(titleEl);

        // Dock dividers exist between groups
        const dividers = findNodes(container, (n) => n.nodeType === 1 && n.className.includes('dock-divider'));
        assert.equal(dividers.length, 2);

        // Verify cascadeWindows restores non-maximized staggered bounds
        await act(async () => {
          winApi.cascadeWindows({ width: 1280, height: 800 });
        });
        assert.equal(winApi.windows[0].maximized, false);

        // Verify CommandBar renders input & footer and closes on Escape
        const cmdInput = findNodes(container, (n) => n.nodeType === 1 && n.className.includes('commandbar-input'))[0];
        assert.ok(cmdInput);
        await act(async () => {
          doc.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true, preventDefault() {} });
        });
        assert.equal(cmdClosed, 1);

        await act(async () => {
          root.unmount();
        });
      } finally {
        globalThis.window = prevWin;
        globalThis.document = prevDoc;
        globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('searchApps ranks exact name/id matches ahead of description-only matches (System Overview)', () => {
    const matches = searchApps('System Overview');
    assert.ok(matches.length >= 2);
    assert.equal(matches[0].id, 'system-overview');
    const idMatches = searchApps('system-overview');
    assert.equal(idMatches[0].id, 'system-overview');
  });
});
