/** Shared browser transport embedded in the portable MCP App resources. */
export const MCP_APP_BRIDGE_SOURCE = String.raw`
function applyWeavzMcpHostContext(context) {
  var root = document.documentElement;
  if (context.theme === 'light' || context.theme === 'dark') {
    root.setAttribute('data-theme', context.theme);
    root.style.colorScheme = context.theme;
  }
  var variables = context.styles && context.styles.variables;
  Object.keys(variables || {}).forEach(function (key) {
    if (/^--[a-z0-9-]+$/i.test(key) && typeof variables[key] === 'string') root.style.setProperty(key, variables[key]);
  });
}
function createWeavzMcpAppBridge(options) {
  options = options || {};
  var parent = window.parent;
  var nextId = 1;
  var pending = Object.create(null);
  var connected = false;
  var closed = false;
  var hostCapabilities = {};
  var hostContext = {};
  function post(message) {
    if (parent && parent !== window) parent.postMessage(message, '*');
  }
  function request(method, params) {
    if (closed) return Promise.reject(new Error('This Weavz view is closed. Open a new view to continue.'));
    var id = nextId++;
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        delete pending[id];
        reject(new Error('The MCP client did not respond. Open Weavz in your browser to continue.'));
      }, 15000);
      pending[id] = { resolve: resolve, reject: reject, timer: timer };
      post({ jsonrpc: '2.0', id: id, method: method, params: params || {} });
    });
  }
  function notify(method, params) {
    if (connected && !closed) post({ jsonrpc: '2.0', method: method, params: params || {} });
  }
  function updateContext(context) {
    hostContext = Object.assign({}, hostContext, context || {});
    if (options.onHostContext) options.onHostContext(hostContext);
  }
  function close() {
    closed = true;
    connected = false;
    window.removeEventListener('message', receive);
    Object.keys(pending).forEach(function (id) {
      clearTimeout(pending[id].timer);
      pending[id].reject(new Error('This Weavz view was closed.'));
      delete pending[id];
    });
    if (options.onTeardown) options.onTeardown();
  }
  function receive(event) {
    if (event.source !== parent || closed) return;
    var message = event.data;
    if (!message || message.jsonrpc !== '2.0') return;
    if (!message.method && Object.prototype.hasOwnProperty.call(pending, message.id)) {
      var handler = pending[message.id];
      delete pending[message.id];
      clearTimeout(handler.timer);
      if (message.error) handler.reject(new Error(message.error.message || 'The MCP client could not complete this request.'));
      else handler.resolve(message.result);
      return;
    }
    if (!connected) return;
    if (message.method === 'ui/notifications/tool-result' && options.onToolResult) options.onToolResult(message.params);
    if (message.method === 'ui/notifications/tool-input' && options.onToolInput) options.onToolInput(message.params);
    if (message.method === 'ui/notifications/tool-cancelled' && options.onCancelled) options.onCancelled(message.params);
    if (message.method === 'ui/notifications/host-context-changed') updateContext(message.params);
    if (message.method === 'ping' && message.id !== undefined) post({ jsonrpc: '2.0', id: message.id, result: {} });
    if (message.method === 'ui/resource-teardown' || message.method === 'ui/notifications/request-teardown') {
      if (message.id !== undefined) post({ jsonrpc: '2.0', id: message.id, result: {} });
      close();
    }
  }
  window.addEventListener('message', receive);
  return {
    connect: function () {
      return request('ui/initialize', {
        protocolVersion: '2026-01-26',
        appInfo: { name: options.name || 'weavz', version: '1.1.0' },
        appCapabilities: { availableDisplayModes: options.availableDisplayModes || ['inline', 'fullscreen'] }
      }).then(function (result) {
        if (!result || result.protocolVersion !== '2026-01-26') throw new Error('This MCP client does not support this Weavz view.');
        hostCapabilities = result.hostCapabilities || {};
        connected = true;
        updateContext(result.hostContext);
        notify('ui/notifications/initialized', {});
        return result;
      });
    },
    callTool: function (name, args) {
      if (!connected || !hostCapabilities.serverTools) return Promise.reject(new Error('This MCP client cannot run app controls. Use the Weavz dashboard instead.'));
      return request('tools/call', { name: name, arguments: args || {} });
    },
    openLink: function (url) {
      var parsed;
      try { parsed = new URL(url); } catch (_) { return Promise.reject(new Error('The link is invalid.')); }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return Promise.reject(new Error('The link must use HTTPS or HTTP.'));
      if (!connected || !hostCapabilities.openLinks) return Promise.reject(new Error('This MCP client cannot open links. Copy the URL into your browser.'));
      return request('ui/open-link', { url: parsed.toString() });
    },
    notify: notify,
    getHostContext: function () { return hostContext; },
    isClosed: function () { return closed; },
    close: close
  };
}
`
