/**
 * KS Sentinel 2.0 — Phase 5 / P5-3 Dashboard Truthfulness, Notification & Dock Filter Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { act } from 'react';

import { getEventSeverity, isSecurityEvent } from '../../client/src/notifications/notificationUtils.js';
import { eventBus, EventTypes } from '../../client/src/events/eventBus.js';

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

test('P5-3 Dashboard Readiness, Notification Filtering & Dock Consolidation', async (t) => {
  await t.test('getEventSeverity and isSecurityEvent classify Phase 0-4 events cleanly', () => {
    assert.equal(getEventSeverity({ type: EventTypes.FILE_ACCESS_DENIED }), 'danger');
    assert.equal(getEventSeverity({ type: EventTypes.MACHINE_REVOKED }), 'danger');
    assert.equal(getEventSeverity({ type: EventTypes.POLICY_MODE_UPDATED }), 'warn');
    assert.equal(getEventSeverity({ type: EventTypes.BROKER_REQUEST_APPROVED }), 'success');
    assert.equal(getEventSeverity({ type: EventTypes.APP_OPENED }), 'info');

    assert.equal(isSecurityEvent({ type: EventTypes.POLICY_MODE_UPDATED }), true);
    assert.equal(isSecurityEvent({ type: EventTypes.WINDOW_FOCUSED }), false);
  });

  await t.test('Dashboard shows live Phase 4 readiness badges, NotificationCenter filters security events & Dock hides legacy clones', async () => {
    const tmpDir = fs.mkdtempSync(path.resolve('tests/client/.tmp-p5-dash-'));
    const outFile = path.join(tmpDir, 'bundle.mjs');

    try {
      await esbuild.build({
        stdin: {
          contents: `
            export { WindowProvider } from ${JSON.stringify(path.resolve('client/src/window/windowStore.jsx'))};
            export { default as Dashboard } from ${JSON.stringify(path.resolve('client/src/apps/dashboard/Dashboard.jsx'))};
            export { default as NotificationCenter } from ${JSON.stringify(path.resolve('client/src/notifications/NotificationCenter.jsx'))};
            export { default as Dock } from ${JSON.stringify(path.resolve('client/src/shell/Dock.jsx'))};
            export { appRegistry } from ${JSON.stringify(path.resolve('client/src/registry/appRegistry.js'))};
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

      const { doc, win } = createInteractiveDom();
      globalThis.window = win;
      globalThis.document = doc;
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.endsWith('/api/health')) return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
        if (u.endsWith('/api/agent/status')) return new Response(JSON.stringify({ connected: true, state: 'CONNECTED', agent: { agentId: 'a1', agentVersion: '2.0.0', platform: 'win32', arch: 'x64' } }), { status: 200 });
        if (u.endsWith('/api/workspaces/active')) return new Response(JSON.stringify({ active: false }), { status: 200 });
        if (u.endsWith('/api/projects/active')) return new Response(JSON.stringify({ active: false }), { status: 200 });
        if (u.endsWith('/api/machines')) return new Response(JSON.stringify({ machines: [{ agentId: 'a1', connected: true }] }), { status: 200 });
        if (u.endsWith('/api/policy/rules')) return new Response(JSON.stringify({ mode: 'strict', defaultPosture: 'UNKNOWN', mutationGateOpen: true }), { status: 200 });
        if (u.includes('/api/broker/requests')) return new Response(JSON.stringify({ requests: [{ id: 'r1' }] }), { status: 200 });
        if (u.endsWith('/api/ai/status')) return new Response(JSON.stringify({ configured: false, provider: 'openai' }), { status: 200 });
        return new Response(JSON.stringify({ available: false }), { status: 200 });
      };

      try {
        const [{ createRoot }, mod] = await Promise.all([
          import('react-dom/client'),
          import(pathToFileURL(outFile).href)
        ]);
        const { WindowProvider, Dashboard, NotificationCenter, Dock, appRegistry, eventBus: bus, EventTypes: ET } = mod;

        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const root = createRoot(container);

        let openedApp = null;
        let closedNc = 0;

        await act(async () => {
          root.render(
            React.createElement(
              WindowProvider,
              null,
              React.createElement(Dashboard),
              React.createElement(Dock),
              React.createElement(NotificationCenter, {
                isOpen: true,
                onClose: () => { closedNc += 1; },
                onOpenApp: (id) => { openedApp = id; }
              })
            )
          );
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 30));
        });

        // Dashboard reflects live policy & broker & session enforcement (no stale NOT ACTIVE)
        const text = container.textContent;
        assert.ok(text.includes('ENFORCED'), 'Auth readiness must be ENFORCED');
        assert.ok(text.includes('STRICT'), 'Policy mode should display live STRICT');
        assert.ok(text.includes('1 PENDING'), 'Broker should reflect live 1 PENDING');
        assert.ok(text.includes('UNKNOWN (DEFERRED)'), 'Rakshak should remain UNKNOWN (DEFERRED)');
        assert.ok(!text.includes('NOT ACTIVE'), 'Stale NOT ACTIVE readiness label must be gone');

        // Quick launch buttons are actual <button> tags
        const qlBtns = findNodes(container, (n) => n.nodeType === 1 && n.className.includes('quick-launch-card'));
        assert.equal(qlBtns.length, appRegistry.length);
        assert.ok(qlBtns.every((b) => b.tagName === 'BUTTON'));

        // Dock filters dockHidden items cleanly against appRegistry
        const dockItems = findNodes(container, (n) => n.nodeType === 1 && n.className.includes('dock-item'));
        const expectedDockCount = appRegistry.filter((a) => !a.dockHidden).length;
        assert.equal(dockItems.length, expectedDockCount);
        assert.ok(dockItems.length < appRegistry.length);

        // NotificationCenter filter + click-to-open
        await act(async () => {
          bus.publish(ET.APP_OPENED, { appId: 'git-center', title: 'Git Center' });
          bus.publish(ET.POLICY_MODE_UPDATED, { title: 'strict' });
        });
        assert.ok(container.textContent.includes('Events (2)'));

        const secFilterBtn = findNodes(container, (n) => n.nodeType === 1 && n.textContent === 'Security')[0];
        assert.ok(secFilterBtn);
        await act(async () => {
          secFilterBtn.click();
        });
        assert.ok(container.textContent.includes('Events (1)'));

        const allFilterBtn = findNodes(container, (n) => n.nodeType === 1 && n.textContent === 'All')[0];
        await act(async () => {
          allFilterBtn.click();
        });
        const openBtn = findNodes(container, (n) => n.nodeType === 1 && n.className.includes('notification-open-btn'))[0];
        assert.ok(openBtn);
        await act(async () => {
          openBtn.click();
        });
        assert.equal(openedApp, 'git-center');
        assert.equal(closedNc, 1);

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
});
