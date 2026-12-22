/**
 * KS Sentinel 2.0 — Module 14 System Center Frontend Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { act } from 'react';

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
  }

  class MiniElement extends MiniNode {
    constructor(tagName, ownerDocument) {
      super(1, tagName.toUpperCase());
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = ownerDocument;
      this.attributes = new Map();
      this.style = { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } };
      this.dataset = {};
      this.options = [];
      this.value = '';
      this.disabled = false;
    }
    setAttribute(name, value) { this.attributes.set(String(name), String(value)); }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    removeAttribute(name) { this.attributes.delete(String(name)); }
    get className() { return this.getAttribute('class') || ''; }
    set className(v) { this.setAttribute('class', v); }
    set textContent(value) {
      this.childNodes = [];
      if (value !== '' && value !== null && value !== undefined) {
        this.appendChild(this.ownerDocument.createTextNode(String(value)));
      }
    }
    get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
    focus() { this.ownerDocument.activeElement = this; }
    closest() { return null; }
    querySelectorAll() { return []; }
    click() {
      this.dispatchEvent({ type: 'click', bubbles: true, cancelable: true, defaultPrevented: false, stopPropagation() { this.cancelBubble = true; }, preventDefault() { this.defaultPrevented = true; } });
    }
  }

  class MiniText extends MiniNode {
    constructor(data, ownerDocument) {
      super(3, '#text');
      this.nodeValue = String(data);
      this.ownerDocument = ownerDocument;
    }
    get textContent() { return this.nodeValue; }
    set textContent(v) { this.nodeValue = String(v); }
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
    createTextNode(text) { return new MiniText(text, this); }
    createComment(text) {
      const c = new MiniNode(8, '#comment');
      c.nodeValue = String(text);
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
    location: { origin: 'http://localhost:5173', hostname: 'localhost' },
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

function findNodes(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.childNodes || []) findNodes(ch, pred, out);
  return out;
}

test('Module 14: SystemCenter UI & appRegistry Integration', async () => {
  const tmpDir = fs.mkdtempSync(path.resolve('tests/client/.tmp-sc-'));
  const outFile = path.join(tmpDir, 'bundle.mjs');

  try {
    await esbuild.build({
      stdin: {
        contents: `
          export { default as SystemCenter, SYSTEM_SECTIONS } from ${JSON.stringify(path.resolve('client/src/apps/system/SystemCenter.jsx'))};
          export { appRegistry, getAppById } from ${JSON.stringify(path.resolve('client/src/registry/appRegistry.js'))};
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

    const { doc, win } = createMiniDom();
    globalThis.window = win;
    globalThis.document = doc;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    const calls = [];
    let failMode = false;

    globalThis.fetch = async (url) => {
      const u = String(url);
      calls.push(u);
      if (failMode && u.includes('/api/system/')) {
        return new Response(JSON.stringify({ message: 'Target Sentinel Agent is offline.' }), { status: 409 });
      }
      if (u.endsWith('/api/machines')) {
        return new Response(JSON.stringify({
          machines: [{ agentId: 'host-01', agentName: 'Primary Host', state: 'CONNECTED', connected: true }]
        }), { status: 200 });
      }
      if (u.includes('/api/system/overview')) {
        return new Response(JSON.stringify({
          agent: { agentId: 'host-01', agentVersion: '2.0.0' },
          machine: { hostname: 'WORKSTATION-1', osVersion: 'Windows 11', architecture: 'x64', uptimeSeconds: 7200 },
          cpu: { model: 'Ryzen 7', cores: 8, usagePercent: 24.5 },
          memory: { totalBytes: 17179869184, usedBytes: 8589934592, usagePercent: 50.0 },
          storage: { mount: 'C:\\', totalBytes: 500000000000, freeBytes: 250000000000, usagePercent: 50.0 },
          network: [{ name: 'Wi-Fi', family: 'IPv4', address: '192.168.1.44' }],
          collectedAt: new Date().toISOString()
        }), { status: 200 });
      }
      if (u.includes('/api/system/processes')) {
        const hasSearch = u.includes('search=node');
        return new Response(JSON.stringify({
          items: hasSearch
            ? [{ pid: 404, name: 'node', memoryBytes: 104857600, cpuSeconds: 4.2, state: 'Running' }]
            : [{ pid: 100, name: 'System', memoryBytes: 20971520, cpuSeconds: 10.1, state: 'Running' }],
          total: 2,
          filteredTotal: hasSearch ? 1 : 2,
          offset: u.includes('offset=50') ? 50 : 0,
          limit: 50,
          truncated: !hasSearch
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ drives: [], adapters: [], items: [], perCore: [], total: 0 }), { status: 200 });
    };

    try {
      const [{ createRoot }, mod] = await Promise.all([
        import('react-dom/client'),
        import(pathToFileURL(outFile).href)
      ]);

      const regEntry = mod.getAppById('system-center');
      assert.ok(regEntry, 'system-center must be registered in appRegistry');
      assert.equal(regEntry.group, 'control');
      assert.equal(mod.SYSTEM_SECTIONS.length, 8);

      const container = doc.createElement('div');
      doc.body.appendChild(container);
      const root = createRoot(container);

      await act(async () => {
        root.render(React.createElement(mod.SystemCenter));
      });
      await act(async () => {
        await Promise.resolve();
      });

      assert.ok(container.textContent.includes('24.5%'));
      assert.ok(container.textContent.includes('WORKSTATION-1'));
      assert.ok(container.textContent.includes('192.168.1.44'));

      // Switch to Processes tab
      const tabs = findNodes(container, (n) => n.tagName === 'BUTTON' && n.getAttribute?.('role') === 'tab');
      assert.equal(tabs.length, 8);
      const procTab = tabs.find((b) => b.textContent.includes('Processes'));
      assert.ok(procTab);

      await act(async () => {
        procTab.click();
      });
      await act(async () => {
        await Promise.resolve();
      });

      assert.ok(container.textContent.includes('System'));
      assert.ok(calls.some((u) => u.includes('/api/system/processes')));

      // Click Next page button
      const nextBtn = findNodes(container, (n) => n.tagName === 'BUTTON' && n.textContent.includes('Next'));
      assert.equal(nextBtn.length, 1);
      await act(async () => {
        nextBtn[0].click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      assert.ok(calls.some((u) => u.includes('offset=50')));

      // Trigger HTTP 409 offline/error alert
      failMode = true;
      const refreshBtn = findNodes(container, (n) => n.tagName === 'BUTTON' && n.textContent.includes('Refresh'))[0];
      await act(async () => {
        refreshBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      const alerts = findNodes(container, (n) => n.getAttribute?.('role') === 'alert');
      assert.equal(alerts.length, 1);
      assert.match(alerts[0].textContent, /offline/);

      await act(async () => {
        root.unmount();
      });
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
