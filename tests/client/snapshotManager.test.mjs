/**
 * KS Sentinel 2.0 — Module 17 Snapshot Manager Frontend Tests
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
    focus() { this.ownerDocument.activeElement = this; }
    closest() { return null; }
    querySelectorAll() { return []; }
    set textContent(value) {
      this.childNodes = [];
      if (value !== '' && value !== null && value !== undefined) {
        this.appendChild(this.ownerDocument.createTextNode(String(value)));
      }
    }
    get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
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

test('Module 17: SnapshotManager UI, Live Diff & Step-Up Rollback Queue', async () => {
  const tmpDir = fs.mkdtempSync(path.resolve('tests/client/.tmp-sm-'));
  const outFile = path.join(tmpDir, 'bundle.mjs');

  try {
    await esbuild.build({
      stdin: {
        contents: `
          export { default as SnapshotManager } from ${JSON.stringify(path.resolve('client/src/apps/snapshots/SnapshotManager.jsx'))};
          export { getAppById } from ${JSON.stringify(path.resolve('client/src/registry/appRegistry.js'))};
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
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      calls.push({ url: u, method: init.method || 'GET' });
      if (u.endsWith('/api/workspaces')) {
        return new Response(JSON.stringify([{ id: 'ws1', name: 'Default Workspace', isActive: true }]), { status: 200 });
      }
      if (u.includes('/api/snapshots/snap_test_001/diff')) {
        return new Response(JSON.stringify({
          snapshotId: 'snap_test_001',
          modified: ['src/App.jsx'],
          deleted: [],
          added: ['tmp.txt'],
          unchangedCount: 12,
          totalChanges: 2
        }), { status: 200 });
      }
      if (u.includes('/api/snapshots/snap_test_001/rollback') && init.method === 'POST') {
        return new Response(JSON.stringify({
          requiresApproval: true,
          request: {
            id: 'req-rb-1',
            capability: 'workspace.snapshot.rollback',
            riskTier: 'HIGH',
            requireStepUp: true,
            reason: 'Rollback working tree'
          }
        }), { status: 202 });
      }
      if (u.includes('/api/snapshots?')) {
        return new Response(JSON.stringify({
          snapshots: [{
            snapshotId: 'snap_test_001',
            label: 'Pre-AI Refactor',
            status: 'ACTIVE',
            rootPath: 'D:\\repo',
            fileCount: 13,
            totalBytes: 24576,
            git: { branch: 'main' },
            createdAt: '2026-12-22T12:00:00.000Z'
          }]
        }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    };

    try {
      const [{ createRoot }, mod] = await Promise.all([
        import('react-dom/client'),
        import(pathToFileURL(outFile).href)
      ]);

      const reg = mod.getAppById('snapshot-manager');
      assert.ok(reg);
      assert.equal(reg.group, 'workspace');

      const container = doc.createElement('div');
      doc.body.appendChild(container);
      const root = createRoot(container);

      await act(async () => {
        root.render(React.createElement(mod.SnapshotManager));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      assert.ok(container.textContent.includes('Pre-AI Refactor'));
      assert.ok(container.textContent.includes('snap_test_001'));

      // Verify Working Tree Diff
      const diffBtn = findNodes(container, (n) => n.tagName === 'BUTTON' && n.textContent.includes('Verify Diff'))[0];
      assert.ok(diffBtn);
      await act(async () => {
        diffBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      assert.ok(container.textContent.includes('src/App.jsx'));
      assert.ok(container.textContent.includes('tmp.txt'));

      // Queue Rollback -> StepUpModal opens requiring password
      const rbBtn = findNodes(container, (n) => n.tagName === 'BUTTON' && n.textContent.includes('Rollback'))[0];
      assert.ok(rbBtn);
      await act(async () => {
        rbBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      assert.ok(container.textContent.includes('Approve workspace.snapshot.rollback'));
      assert.ok(container.textContent.includes('Operator Password (Step-Up Verification)'));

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
