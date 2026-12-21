/**
 * KS Sentinel 2.0 — Phase 3 Interactive Component Runtime Tests
 * Verifies NotificationCenter (Escape, 2nd-click toggle guard, outside click)
 * and WorkspaceManager (listbox/option structure, modal dialog semantics, Escape close)
 * using real React 18 `createRoot`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';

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
      this.value = '';
    }

    setAttribute(name, value) { this.attributes.set(String(name), String(value)); }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    removeAttribute(name) { this.attributes.delete(String(name)); }

    get className() { return this.getAttribute('class') || ''; }
    set className(v) { this.setAttribute('class', v); }

    focus() {
      this.ownerDocument.activeElement = this;
    }

    closest(selector) {
      const attrMatch = selector.match(/^\[([^=\]]+)="([^"]+)"\]$/);
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (attrMatch && cur.getAttribute(attrMatch[1]) === attrMatch[2]) return cur;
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
  for (const child of root.childNodes || []) findNodes(child, predicate, out);
  return out;
}

async function bundleComponentForNode(entryRelPath, tmpOutRelPath) {
  const result = await esbuild.build({
    entryPoints: [path.resolve(entryRelPath)],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    write: false,
    external: ['react', 'react-dom', 'react-dom/client'],
    plugins: [
      {
        name: 'ignore-css',
        setup(build) {
          build.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
        }
      }
    ]
  });

  const outPath = path.resolve(tmpOutRelPath);
  fs.writeFileSync(outPath, result.outputFiles[0].text, 'utf8');
  return outPath;
}

test('P3-2 Interactive Component Semantics (NotificationCenter & WorkspaceManager)', async () => {
  const { win, doc } = createInteractiveDom();
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevFetch = globalThis.fetch;

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      activeWorkspaceId: 'ws_1',
      workspaces: [
        { id: 'ws_1', name: 'Primary Workspace', status: 'ACTIVE', rootPath: 'D:\\work\\one', createdAt: '2026-12-21T00:00:00Z' },
        { id: 'ws_2', name: 'Secondary Workspace', status: 'INACTIVE', rootPath: 'D:\\work\\two', createdAt: '2026-12-21T00:00:00Z' }
      ]
    })
  });

  const { createRoot } = await import('react-dom/client');
  const tmpFiles = [];

  try {
    const ncTmp = await bundleComponentForNode(
      'client/src/notifications/NotificationCenter.jsx',
      'client/src/notifications/.tmp-notification-center.mjs'
    );
    const wsTmp = await bundleComponentForNode(
      'client/src/apps/workspace/WorkspaceManager.jsx',
      'client/src/apps/workspace/.tmp-workspace-manager.mjs'
    );
    tmpFiles.push(ncTmp, wsTmp);

    const { default: NotificationCenter } = await import(`${pathToFileURL(ncTmp).href}?t=${Date.now()}`);
    const { default: WorkspaceManager } = await import(`${pathToFileURL(wsTmp).href}?t=${Date.now()}`);

    // 1. NotificationCenter Escape, toggle-button guard, and outside-click tests
    {
      const container = doc.createElement('div');
      doc.body.appendChild(container);
      const root = createRoot(container);
      try {
        let closeCalls = 0;

        const toggleBtn = doc.createElement('button');
        toggleBtn.setAttribute('data-notification-toggle', 'true');
        const outsideDiv = doc.createElement('div');
        doc.body.appendChild(toggleBtn);
        doc.body.appendChild(outsideDiv);

        root.render(React.createElement(NotificationCenter, { isOpen: true, onClose: () => { closeCalls += 1; } }));
        for (let i = 0; i < 20 && !(doc._listeners.get('pointerdown')?.size > 0); i++) {
          await new Promise((r) => setTimeout(r, 15));
        }

        // Pointerdown on [data-notification-toggle="true"] must NOT fire onClose (allows 2nd-click toggle)
        toggleBtn.dispatchEvent({ type: 'pointerdown', bubbles: true });
        assert.equal(closeCalls, 0, 'Toggle button pointerdown must not trigger outside-click close');

        // Pointerdown outside must trigger onClose
        outsideDiv.dispatchEvent({ type: 'pointerdown', bubbles: true });
        assert.equal(closeCalls, 1, 'Outside pointerdown must dismiss NotificationCenter');

        // Escape keydown must trigger onClose
        doc.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true });
        assert.equal(closeCalls, 2, 'Escape keydown must dismiss NotificationCenter');
      } finally {
        root.unmount();
        await new Promise((r) => setTimeout(r, 30));
      }
    }

    // 2. WorkspaceManager listbox semantics & Create Modal dialog + Escape tests
    {
      const container = doc.createElement('div');
      doc.body.appendChild(container);
      const root = createRoot(container);
      try {
        root.render(React.createElement(WorkspaceManager));
        for (let i = 0; i < 20 && findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'listbox').length === 0; i++) {
          await new Promise((r) => setTimeout(r, 15));
        }

        const listbox = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'listbox')[0];
        assert.ok(listbox, 'WorkspaceManager should render a role="listbox" container');
        assert.ok(
          listbox.childNodes.every((c) => c.nodeType === 1 && c.getAttribute('role') === 'option'),
          'role="listbox" should contain only role="option" children (header must sit outside listbox)'
        );

        const newWsBtn = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('aria-label') === 'Create new workspace')[0];
        assert.ok(newWsBtn);
        newWsBtn.click();
        for (let i = 0; i < 20 && findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'dialog').length === 0; i++) {
          await new Promise((r) => setTimeout(r, 15));
        }

        const dialog = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'dialog')[0];
        assert.ok(dialog, 'Create Workspace modal should have role="dialog"');
        assert.equal(dialog.getAttribute('aria-modal'), 'true');
        assert.equal(dialog.getAttribute('aria-labelledby'), 'ws-create-modal-title');
        assert.equal(doc.activeElement.getAttribute('id'), 'ws-create-name', 'Opening modal should focus workspace name input');

        doc.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true });
        for (let i = 0; i < 20 && findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'dialog').length > 0; i++) {
          await new Promise((r) => setTimeout(r, 15));
        }

        const dialogsAfterEscape = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'dialog');
        assert.equal(dialogsAfterEscape.length, 0, 'Escape key must close Create Workspace modal');
      } finally {
        root.unmount();
        await new Promise((r) => setTimeout(r, 30));
      }
    }
  } finally {
    for (const f of tmpFiles) {
      try { fs.unlinkSync(f); } catch {}
    }
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});
