/**
 * KS Sentinel 2.0 — Module 15 Activity Center Frontend Tests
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

test('Module 15: ActivityCenter UI, Category Tabs & Live Sync', async () => {
  const tmpDir = fs.mkdtempSync(path.resolve('tests/client/.tmp-ac-'));
  const outFile = path.join(tmpDir, 'bundle.mjs');

  try {
    await esbuild.build({
      stdin: {
        contents: `
          export { default as ActivityCenter, ACTIVITY_TABS } from ${JSON.stringify(path.resolve('client/src/apps/activity/ActivityCenter.jsx'))};
          export { getAppById } from ${JSON.stringify(path.resolve('client/src/registry/appRegistry.js'))};
          export { eventBus, EventTypes } from ${JSON.stringify(path.resolve('client/src/events/eventBus.js'))};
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

    const allEvents = [
      {
        id: 'ev1',
        timestamp: '2026-12-22T12:00:00.000Z',
        category: 'git',
        severity: 'success',
        title: 'Broker Action Executed (workspace.git.commit)',
        event: 'broker.execute.success',
        actor: 'operator',
        role: 'gateway',
        outcome: 'success',
        target: 'workspace.git.commit',
        status: 200,
        detail: { grantId: 'g-1' }
      },
      {
        id: 'ev2',
        timestamp: '2026-12-22T11:59:00.000Z',
        category: 'security',
        severity: 'warn',
        title: 'Failed Login Attempt',
        event: 'auth.login.failure',
        actor: 'unknown',
        role: 'operator',
        outcome: 'denied',
        target: 'login',
        status: 401
      }
    ];

    globalThis.fetch = async (url) => {
      const u = String(url);
      calls.push(u);
      if (failMode) {
        return new Response(JSON.stringify({ message: 'Audit service failed.' }), { status: 500 });
      }
      const isGit = u.includes('category=git');
      const items = isGit ? [allEvents[0]] : allEvents;
      return new Response(JSON.stringify({
        items,
        total: 2,
        filteredTotal: items.length,
        offset: 0,
        limit: 30,
        truncated: false,
        counts: { all: 2, system: 0, git: 1, workspace: 0, ai: 0, security: 1, machine: 0, agent: 0 }
      }), { status: 200 });
    };

    try {
      const [{ createRoot }, mod] = await Promise.all([
        import('react-dom/client'),
        import(pathToFileURL(outFile).href)
      ]);

      const regEntry = mod.getAppById('activity-center');
      assert.ok(regEntry);
      assert.equal(regEntry.group, 'control');
      assert.equal(mod.ACTIVITY_TABS.length, 8);

      const container = doc.createElement('div');
      doc.body.appendChild(container);
      const root = createRoot(container);

      await act(async () => {
        root.render(React.createElement(mod.ActivityCenter));
      });
      await act(async () => {
        await Promise.resolve();
      });

      assert.ok(container.textContent.includes('Broker Action Executed'));
      assert.ok(container.textContent.includes('Failed Login Attempt'));
      assert.ok(container.textContent.includes('Event Inspector'));

      // Filter by Git category
      const tabs = findNodes(container, (n) => n.tagName === 'BUTTON' && n.getAttribute?.('role') === 'tab');
      const gitTab = tabs.find((t) => t.textContent.includes('Git'));
      assert.ok(gitTab);

      await act(async () => {
        gitTab.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      assert.ok(calls.some((u) => u.includes('category=git')));
      assert.ok(!container.textContent.includes('Failed Login Attempt'));

      // Live eventBus trigger refreshes feed
      const beforeCount = calls.length;
      await act(async () => {
        mod.eventBus.publish(mod.EventTypes.WORKSPACE_OPENED, { title: 'Default Workspace' });
      });
      await act(async () => {
        await Promise.resolve();
      });
      assert.ok(calls.length > beforeCount);

      // Error handling renders alert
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
      assert.match(alerts[0].textContent, /Audit service failed/);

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
