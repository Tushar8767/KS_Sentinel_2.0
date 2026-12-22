/**
 * KS Sentinel 2.0 — Module 16 Project Health Frontend Tests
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

test('Module 16: ProjectHealth UI & Warning Explanation', async () => {
  const tmpDir = fs.mkdtempSync(path.resolve('tests/client/.tmp-ph-'));
  const outFile = path.join(tmpDir, 'bundle.mjs');

  try {
    await esbuild.build({
      stdin: {
        contents: `
          export { default as ProjectHealth, HEALTH_DIMENSIONS } from ${JSON.stringify(path.resolve('client/src/apps/health/ProjectHealth.jsx'))};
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

    let failMode = false;

    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.endsWith('/api/projects')) {
        return new Response(JSON.stringify([{ id: 'proj_1', name: 'KS Sentinel Core', rootPath: 'D:\\repo' }]), { status: 200 });
      }
      if (u.endsWith('/api/projects/active')) {
        return new Response(JSON.stringify({ project: { id: 'proj_1' } }), { status: 200 });
      }
      if (failMode && u.includes('/health')) {
        return new Response(JSON.stringify({ message: 'Agent offline for health check' }), { status: 409 });
      }
      if (u.endsWith('/health/explain') && init.method === 'POST') {
        return new Response(JSON.stringify({
          projectId: 'proj_1',
          usedAi: false,
          aiConfigured: false,
          explanation: 'TESTS: Add unit tests. SECURITY: Review Rakshak posture.'
        }), { status: 200 });
      }
      if (u.endsWith('/health')) {
        return new Response(JSON.stringify({
          project: { id: 'proj_1', name: 'KS Sentinel Core', rootPath: 'D:\\repo' },
          overallStatus: 'warn',
          checks: {
            git: { status: 'pass', summary: 'Clean on main', warnings: [] },
            dependencies: { status: 'pass', summary: '7 deps (package-lock.json)', warnings: [] },
            build: { status: 'pass', summary: 'Build output present (client/dist)', warnings: [] },
            tests: { status: 'warn', summary: 'No test files discovered', warnings: ['No test files found.'] },
            environment: { status: 'pass', summary: 'Node v22 & .gitignore env hygiene OK', warnings: [] },
            security: { status: 'warn', summary: 'Policy STANDARD • Rakshak UNKNOWN', warnings: ['Rakshak telemetry is UNKNOWN.'] }
          },
          warnings: [
            { category: 'tests', message: 'No test files found.' },
            { category: 'security', message: 'Rakshak telemetry is UNKNOWN.' }
          ]
        }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    };

    try {
      const [{ createRoot }, mod] = await Promise.all([
        import('react-dom/client'),
        import(pathToFileURL(outFile).href)
      ]);

      const regEntry = mod.getAppById('project-health');
      assert.ok(regEntry);
      assert.equal(regEntry.group, 'workspace');
      assert.equal(mod.HEALTH_DIMENSIONS.length, 6);

      const container = doc.createElement('div');
      doc.body.appendChild(container);
      const root = createRoot(container);

      await act(async () => {
        root.render(React.createElement(mod.ProjectHealth));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      const txt = container.textContent;
      assert.ok(txt.includes('Clean on main'));
      assert.ok(txt.includes('No test files found.'));
      assert.ok(txt.includes('Rakshak telemetry is UNKNOWN.'));

      // Explain Warnings (AI)
      const explainBtn = findNodes(container, (n) => n.tagName === 'BUTTON' && n.textContent.includes('Explain Warnings'))[0];
      assert.ok(explainBtn);
      await act(async () => {
        explainBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      assert.ok(container.textContent.includes('DETERMINISTIC GUIDANCE'));
      assert.ok(container.textContent.includes('Add unit tests.'));

      // Offline error alert
      failMode = true;
      const checkBtn = findNodes(container, (n) => n.tagName === 'BUTTON' && n.textContent.includes('Check Health'))[0];
      await act(async () => {
        checkBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      const alerts = findNodes(container, (n) => n.getAttribute?.('role') === 'alert');
      assert.equal(alerts.length, 1);
      assert.match(alerts[0].textContent, /Agent offline/);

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
