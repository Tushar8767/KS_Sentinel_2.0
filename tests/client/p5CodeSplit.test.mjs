/**
 * KS Sentinel 2.0 — Phase 5 / P5-5 Lazy Code-Splitting & Phase 4 Control Center Primitive Integration Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { act } from 'react';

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
    closest() { return null; }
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
      this.hidden = false;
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

test('P5-5 React.lazy WindowManager & Phase 4 Control Center Shared Primitives', async () => {
  const tmpDir = fs.mkdtempSync(path.resolve('tests/client/.tmp-p5-lazy-'));
  const outFile = path.join(tmpDir, 'bundle.mjs');

  try {
    await esbuild.build({
      stdin: {
        contents: `
          export { WindowProvider, useWindows } from ${JSON.stringify(path.resolve('client/src/window/windowStore.jsx'))};
          export { default as WindowManager } from ${JSON.stringify(path.resolve('client/src/window/WindowManager.jsx'))};
          export { default as PolicyBrokerCenter } from ${JSON.stringify(path.resolve('client/src/apps/broker/PolicyBrokerCenter.jsx'))};
          export { default as MachineManager } from ${JSON.stringify(path.resolve('client/src/apps/machines/MachineManager.jsx'))};
          export { default as GitCenter } from ${JSON.stringify(path.resolve('client/src/apps/git/GitCenter.jsx'))};
          export { default as AICenter } from ${JSON.stringify(path.resolve('client/src/apps/ai/AICenter.jsx'))};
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
    const prevFetch = globalThis.fetch;
    const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;

    const { doc, win } = createInteractiveDom();
    globalThis.window = win;
    globalThis.document = doc;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/api/policy/rules')) {
        return new Response(JSON.stringify({ mode: 'standard', defaultPosture: 'UNKNOWN', mutationGateOpen: true, capabilities: [] }), { status: 200 });
      }
      if (u.includes('/api/broker/requests')) {
        return new Response(JSON.stringify({ requests: [] }), { status: 200 });
      }
      if (u.endsWith('/api/machines')) {
        return new Response(JSON.stringify({ multiAgentEnabled: true, machines: [{ agentId: 'a1', agentName: 'Host', connected: true, state: 'CONNECTED', transport: 'websocket' }] }), { status: 200 });
      }
      if (u.includes('/api/machines/')) {
        return new Response(JSON.stringify({ available: true, machine: { hostname: 'win-host' } }), { status: 200 });
      }
      if (u.endsWith('/api/ai/status')) {
        return new Response(JSON.stringify({ configured: false, provider: 'openai' }), { status: 200 });
      }
      if (u.endsWith('/api/workspaces')) {
        return new Response(JSON.stringify({ workspaces: [{ id: 'ws1', name: 'Default', isActive: true }] }), { status: 200 });
      }
      if (u.includes('/api/git/')) {
        return new Response(JSON.stringify({ branch: 'main', staged: [], unstaged: [], untracked: [], commits: [], branches: [], remotes: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    try {
      const [{ createRoot }, mod] = await Promise.all([
        import('react-dom/client'),
        import(pathToFileURL(outFile).href)
      ]);
      const { WindowProvider, useWindows, WindowManager, PolicyBrokerCenter, MachineManager, GitCenter, AICenter } = mod;

      // 1. Lazy WindowManager resolves and renders lazy app cleanly
      {
        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const root = createRoot(container);
        let api = null;
        function Probe() {
          api = useWindows();
          return React.createElement(WindowManager);
        }

        await act(async () => {
          root.render(React.createElement(WindowProvider, null, React.createElement(Probe)));
        });
        await act(async () => {
          api.openApp('sentinel-home');
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 30));
        });
        assert.ok(container.textContent.includes('Welcome to KS Sentinel 2.0'));

        await act(async () => {
          root.unmount();
        });
      }

      // 2. Phase 4 apps render shared AppHeader & StatusBadge cleanly
      {
        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const root = createRoot(container);

        await act(async () => {
          root.render(
            React.createElement(
              'div',
              null,
              React.createElement(PolicyBrokerCenter),
              React.createElement(MachineManager),
              React.createElement(GitCenter),
              React.createElement(AICenter)
            )
          );
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 30));
        });

        const headers = findNodes(container, (n) => n.nodeType === 1 && n.tagName === 'HEADER' && n.className.includes('ui-header'));
        assert.equal(headers.length, 4, 'All 4 Phase 4 apps must use shared <AppHeader>');
        assert.ok(container.textContent.includes('UNKNOWN (Deferred)'));
        assert.ok(container.textContent.includes('MULTI-AGENT ENABLED'));
        assert.ok(container.textContent.includes('UNCONFIGURED (Set AI_API_KEY)'));

        await act(async () => {
          root.unmount();
        });
      }
    } finally {
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      globalThis.fetch = prevFetch;
      globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
