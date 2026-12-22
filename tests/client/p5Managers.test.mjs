/**
 * KS Sentinel 2.0 — Phase 5 / P5-4 WorkspaceManager, ProjectManager & FileManager Modernization Tests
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
    closest() { return null; }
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

test('P5-4 WorkspaceManager, ProjectManager & FileManager Modernization', async () => {
  const tmpDir = fs.mkdtempSync(path.resolve('tests/client/.tmp-p5-mgr-'));
  const outFile = path.join(tmpDir, 'bundle.mjs');

  try {
    await esbuild.build({
      stdin: {
        contents: `
          export { default as WorkspaceManager } from ${JSON.stringify(path.resolve('client/src/apps/workspace/WorkspaceManager.jsx'))};
          export { default as ProjectManager } from ${JSON.stringify(path.resolve('client/src/apps/projects/ProjectManager.jsx'))};
          export { default as FileManager } from ${JSON.stringify(path.resolve('client/src/apps/files/FileManager.jsx'))};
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
      if (u.endsWith('/api/machines')) {
        return new Response(JSON.stringify({
          machines: [{ agentId: 'laptop-02', agentName: 'Workstation 02', connected: true, state: 'CONNECTED' }]
        }), { status: 200 });
      }
      if (u.endsWith('/api/workspaces/active')) {
        return new Response(JSON.stringify({
          active: true,
          workspace: { id: 'ws-1', name: 'Core WS', rootPath: 'D:\\repo' }
        }), { status: 200 });
      }
      if (u.endsWith('/api/workspaces')) {
        return new Response(JSON.stringify({
          activeWorkspaceId: 'ws-1',
          workspaces: [
            { id: 'ws-1', name: 'Core WS', status: 'ACTIVE', rootPath: 'D:\\repo', createdAt: '2026-12-21T00:00:00Z' },
            { id: 'ws-2', name: 'Secondary WS', status: 'INACTIVE', rootPath: 'D:\\sec', createdAt: '2026-12-21T00:00:00Z' }
          ]
        }), { status: 200 });
      }
      if (u.includes('/api/projects')) {
        return new Response(JSON.stringify({
          activeProjectId: 'p-1',
          projects: [
            { id: 'p-1', workspaceId: 'ws-1', name: 'Core Sub', status: 'ACTIVE', rootPath: 'D:\\repo\\sub', createdAt: '2026-12-21T00:00:00Z' }
          ]
        }), { status: 200 });
      }
      if (u.includes('/api/files/list')) {
        return new Response(JSON.stringify({
          root: 'D:\\repo',
          currentPath: '/',
          items: [{ name: 'README.md', type: 'file', size: 120, extension: '.md' }],
          total: 1,
          truncated: false
        }), { status: 200 });
      }
      if (u.includes('/api/files/read')) {
        return new Response(JSON.stringify({ content: '# KS Sentinel', path: 'README.md' }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    try {
      const [{ createRoot }, mod] = await Promise.all([
        import('react-dom/client'),
        import(pathToFileURL(outFile).href)
      ]);
      const { WorkspaceManager, ProjectManager, FileManager } = mod;

      // 1. WorkspaceManager agentId selector & ModalDialog delete prompt
      {
        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const root = createRoot(container);
        await act(async () => {
          root.render(React.createElement(WorkspaceManager));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 25));
        });

        const newBtn = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('aria-label') === 'Create new workspace')[0];
        assert.ok(newBtn);
        await act(async () => {
          newBtn.click();
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 25));
        });

        const agentInput = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('id') === 'ws-create-agent')[0];
        const agentDatalist = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('id') === 'ws-agent-datalist')[0];
        assert.ok(agentInput, 'Workspace create modal must expose agentId input');
        assert.ok(agentDatalist && agentDatalist.textContent.includes('Workstation 02'));

        await act(async () => {
          doc.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true, preventDefault() {} });
        });
        assert.equal(findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'dialog').length, 0);

        const delBtn = findNodes(container, (n) => n.nodeType === 1 && n.textContent === 'Delete')[0];
        assert.ok(delBtn);
        await act(async () => {
          delBtn.click();
        });
        const delDialog = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'dialog')[0];
        assert.ok(delDialog && delDialog.textContent.includes('Confirm Delete'));

        await act(async () => {
          root.unmount();
        });
      }

      // 2. ProjectManager listbox accessibility & ModalDialog Escape
      {
        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const root = createRoot(container);
        await act(async () => {
          root.render(React.createElement(ProjectManager));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 25));
        });

        const listbox = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'listbox')[0];
        assert.ok(listbox);
        const options = findNodes(listbox, (n) => n.nodeType === 1 && n.getAttribute('role') === 'option');
        assert.equal(options.length, 1);

        const newProjBtn = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('aria-label') === 'Create new project')[0];
        assert.ok(newProjBtn);
        await act(async () => {
          newProjBtn.click();
        });
        const dialog = findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'dialog')[0];
        assert.ok(dialog);
        assert.equal(dialog.getAttribute('aria-modal'), 'true');
        assert.equal(dialog.getAttribute('aria-labelledby'), 'proj-create-modal-title');

        await act(async () => {
          doc.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true, preventDefault() {} });
        });
        assert.equal(findNodes(container, (n) => n.nodeType === 1 && n.getAttribute('role') === 'dialog').length, 0);

        await act(async () => {
          root.unmount();
        });
      }

      // 3. FileManager preview expand & copy path controls
      {
        const container = doc.createElement('div');
        doc.body.appendChild(container);
        const root = createRoot(container);
        await act(async () => {
          root.render(React.createElement(FileManager));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 30));
        });

        const expandBtn = findNodes(container, (n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent.includes('Expand'))[0];
        assert.ok(expandBtn);
        assert.equal(expandBtn.getAttribute('aria-pressed'), 'false');
        await act(async () => {
          expandBtn.click();
        });
        assert.equal(expandBtn.getAttribute('aria-pressed'), 'true');

        assert.ok(findNodes(container, (n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent.includes('Copy Path')).length === 1);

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
