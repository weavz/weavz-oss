/**
 * Hosted connect page — self-contained HTML served at GET /connect.
 * Handles OAuth2, SECRET_TEXT, BASIC_AUTH, and CUSTOM_AUTH flows.
 *
 * Design: Weavz-branded connect shell with system-aware light/dark themes,
 * smooth state transitions, animated success state, and trust footer.
 */

import { connectThemeHead, connectThemeToggleScript, connectTopBar, connectTrustFooter } from './theme'

export function renderConnectPage(publicUrl: string, origin?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
${connectThemeHead('Connect — Weavz')}
</head>
<body>
<div class="card">
  ${connectTopBar()}
  <!-- Loading -->
  <div class="view" id="v-load">
    <div class="loader-wrap">
      <div class="loader"></div>
      <p class="loader-label">Preparing secure connection\u2026</p>
    </div>
  </div>

  <!-- Error -->
  <div class="view out" id="v-err">
    <div class="status">
      <div class="s-icon err">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </div>
      <h2 class="s-title">Connection Failed</h2>
      <p class="s-desc" id="err-msg"></p>
      <p class="s-hint">Close this window and try again.</p>
    </div>
  </div>

  <!-- Form -->
  <div class="view out" id="v-form">
    <div class="hdr">
      <div class="logo-wrap">
        <div class="logo-glow"></div>
        <img id="int-logo" class="int-logo" src="" alt="" style="display:none">
        <div id="logo-fb" class="logo-fb" style="display:none"></div>
      </div>
      <h1 class="hdr-title" id="int-title"></h1>
      <p class="hdr-desc" id="int-desc"></p>
    </div>
    <div class="alert out" id="f-alert"></div>
    <form id="cform" autocomplete="off">
      <div id="fields"></div>
      <button type="submit" class="btn" id="btn-sub">
        <span id="btn-txt">Connect</span>
        <svg id="btn-arrow" class="btn-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
        <div class="btn-spin out" id="btn-sp"></div>
      </button>
    </form>
    ${connectTrustFooter()}
  </div>

  <!-- Success -->
  <div class="view out" id="v-ok">
    <div class="status">
      <div class="s-icon ok">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline class="ck-draw" points="20 6 9 17 4 12"/></svg>
      </div>
      <h2 class="s-title">Connected</h2>
      <p class="s-desc">This window will close automatically.</p>
    </div>
  </div>
</div>

${connectThemeToggleScript()}
<script>
(function() {
  var API = ${JSON.stringify(publicUrl)};
  var TARGET_ORIGIN = ${origin ? JSON.stringify(origin) : "'*'"};
  var params = new URLSearchParams(location.search);
  var token = params.get('token');

  var $ = function(id) { return document.getElementById(id); };
  function swap(showId) {
    ['v-load','v-err','v-form','v-ok'].forEach(function(id) {
      var el = $(id);
      if (id === showId) { el.classList.remove('out'); }
      else { el.classList.add('out'); }
    });
  }

  function postResult(data) {
    if (window.opener) {
      window.opener.postMessage(Object.assign({ type: 'weavz-connect-result' }, data), TARGET_ORIGIN);
      setTimeout(function() { window.close(); }, 2000);
    }
  }

  function fail(msg) {
    $('err-msg').textContent = msg;
    swap('v-err');
    postResult({ status: 'error', error: msg });
  }

  if (!token) { fail('Missing connect token.'); return; }

  fetch(API + '/api/v1/connect/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: token }),
  })
  .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
  .then(function(res) {
    if (!res.ok) { fail(res.data.error || 'Session initialization failed.'); return; }

    var data = res.data;
    var session = data.session;
    var integ = data.integration;
    var authType = integ.authType;
    var isOAuth = authType === 'OAUTH2' || authType === 'CLOUD_OAUTH2' || authType === 'PLATFORM_OAUTH2';
    var isClientCredentialsOAuth = integ.oauthGrantType === 'client_credentials';
    var hasProps = integ.props && Object.keys(integ.props).length > 0;

    // OAuth without auth props: redirect immediately
    if (isOAuth && !hasProps && !isClientCredentialsOAuth) {
      if (data.authorizationUrl) {
        location.href = data.authorizationUrl;
      } else {
        fail('OAuth authorization URL not available.');
      }
      return;
    }

    // Credential form, including OAuth auth props that must be collected before redirect
    swap('v-form');

    // Logo
    if (integ.logoUrl) {
      var logo = $('int-logo');
      logo.src = integ.logoUrl;
      logo.style.display = 'block';
      logo.onerror = function() { logo.style.display = 'none'; showFB(integ.displayName); };
    } else {
      showFB(integ.displayName);
    }
    function showFB(n) {
      var fb = $('logo-fb');
      fb.textContent = (n || '?')[0].toUpperCase();
      fb.style.display = 'flex';
    }

    $('int-title').textContent = 'Connect ' + integ.displayName;
    if (integ.authDescription) $('int-desc').textContent = integ.authDescription;

    var fields = $('fields');
    if (authType === 'SECRET_TEXT') {
      fields.innerHTML = '<div class="fld"><label for="f-s">API Key / Token</label><div class="input-wrap"><svg class="input-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="8" cy="15" r="5"/><path d="M11.3 11.7 21 2m-3 3 3 3"/></svg><input type="password" id="f-s" required autocomplete="off" placeholder="Enter your API key or token"></div></div>';
    } else if (authType === 'BASIC_AUTH') {
      var uL = integ.usernameLabel || 'Username';
      var pL = integ.passwordLabel || 'Password';
      fields.innerHTML = '<div class="fld"><label for="f-u">' + esc(uL) + '</label><div class="input-wrap"><svg class="input-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/></svg><input type="text" id="f-u" required autocomplete="off"></div></div>'
        + '<div class="fld"><label for="f-p">' + esc(pL) + '</label><div class="input-wrap"><svg class="input-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg><input type="password" id="f-p" required autocomplete="off"></div></div>';
    } else if ((authType === 'CUSTOM_AUTH' || isOAuth) && integ.props) {
      renderProps(integ.props);
    }

    $('btn-txt').textContent = 'Connect ' + integ.displayName;

    // Submit
    $('cform').addEventListener('submit', function(e) {
      e.preventDefault();
      $('f-alert').classList.add('out');
      $('btn-sub').disabled = true;
      $('btn-txt').textContent = 'Connecting\u2026';
      $('btn-arrow').classList.add('out');
      $('btn-sp').classList.remove('out');

      var body = { token: token };
      if (authType === 'SECRET_TEXT') {
        body.secretText = $('f-s').value;
      } else if (authType === 'BASIC_AUTH') {
        body.username = $('f-u').value;
        body.password = $('f-p').value;
      } else if (authType === 'CUSTOM_AUTH') {
        body.props = collectProps(integ.props);
      } else if (isOAuth) {
        body.props = integ.props ? collectProps(integ.props) : {};
      }

      fetch(API + '/api/v1/connect/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
      .then(function(r) {
        if (!r.ok) {
          $('f-alert').textContent = r.data.error || 'Connection failed.';
          $('f-alert').classList.remove('out');
          resetBtn();
          return;
        }
        if (isOAuth && !r.data.connection) {
          if (r.data.authorizationUrl) {
            location.href = r.data.authorizationUrl;
          } else {
            $('f-alert').textContent = 'OAuth authorization URL not available.';
            $('f-alert').classList.remove('out');
            resetBtn();
          }
          return;
        }
        swap('v-ok');
        postResult({
          status: 'success',
          connectionId: r.data.connection.id,
          integrationName: session.integrationName,
          externalId: session.externalId,
        });
      })
      .catch(function() {
        $('f-alert').textContent = 'Network error. Please try again.';
        $('f-alert').classList.remove('out');
        resetBtn();
      });
    });

    function resetBtn() {
      $('btn-sub').disabled = false;
      $('btn-txt').textContent = 'Connect ' + integ.displayName;
      $('btn-arrow').classList.remove('out');
      $('btn-sp').classList.add('out');
    }
  })
  .catch(function() { fail('Network error.'); });

  function esc(s) { var d = document.createElement('div'); d.textContent = s; return d.innerHTML; }
  function attr(s) { return esc(String(s)); }
  function hasDefault(p) { return p && p.defaultValue !== undefined && p.defaultValue !== null; }
  function defaultString(p) { return hasDefault(p) ? String(p.defaultValue) : ''; }
  function defaultValueAttr(p) { return hasDefault(p) ? ' value="' + attr(defaultString(p)) + '"' : ''; }

  function optionsHtml(options, selectedValue) {
    var html = '<option value="">Select\u2026</option>';
    var selected = selectedValue !== undefined && selectedValue !== null ? String(selectedValue) : '';
    for (var j = 0; j < options.length; j++) {
      var o = options[j];
      var value = String(o.value);
      html += '<option value="' + attr(value) + '"' + (selected && value === selected ? ' selected' : '') + '>' + esc(o.label || value) + '</option>';
    }
    return html;
  }

  function renderProps(props) {
    var html = '';
    var keys = Object.keys(props);
    var dynamicKeys = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var p = props[k];
      var req = p.required ? ' required' : '';
      var id = 'f-c-' + k;
      var lbl = esc(p.displayName || k);
      var hint = p.description ? '<div class="hint">' + esc(p.description) + '</div>' : '';

      if (p.type === 'CHECKBOX') {
        html += '<div class="chk-row"><input type="checkbox" id="' + id + '"' + req + (p.defaultValue === true ? ' checked' : '') + '><label for="' + id + '">' + lbl + '</label></div>';
        if (p.description) html += '<div class="hint" style="margin-bottom:16px;margin-top:-8px">' + esc(p.description) + '</div>';
      } else if (p.type === 'STATIC_DROPDOWN' && p.options && p.options.options) {
        var opts = optionsHtml(p.options.options, p.defaultValue);
        html += '<div class="fld"><label for="' + id + '">' + lbl + '</label><select id="' + id + '"' + req + '>' + opts + '</select>' + hint + '</div>';
      } else if (p.type === 'DROPDOWN') {
        dynamicKeys.push(k);
        html += '<div class="fld"><label for="' + id + '">' + lbl + '</label><select id="' + id + '"' + req + ' disabled><option value="">Loading\u2026</option></select><div class="hint" id="' + id + '-hint"></div></div>';
      } else if (p.type === 'LONG_TEXT') {
        html += '<div class="fld"><label for="' + id + '">' + lbl + '</label><textarea id="' + id + '"' + req + ' placeholder="' + esc(p.description || '') + '">' + esc(defaultString(p)) + '</textarea>' + hint + '</div>';
      } else if (p.type === 'NUMBER') {
        html += '<div class="fld"><label for="' + id + '">' + lbl + '</label><input type="number" id="' + id + '"' + req + defaultValueAttr(p) + '>' + hint + '</div>';
      } else if (p.type === 'SECRET_TEXT') {
        html += '<div class="fld"><label for="' + id + '">' + lbl + '</label><div class="input-wrap"><svg class="input-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="8" cy="15" r="5"/><path d="M11.3 11.7 21 2m-3 3 3 3"/></svg><input type="password" id="' + id + '"' + req + ' autocomplete="off"></div>' + hint + '</div>';
      } else {
        html += '<div class="fld"><label for="' + id + '">' + lbl + '</label><input type="text" id="' + id + '"' + req + defaultValueAttr(p) + '>' + hint + '</div>';
      }
    }
    $('fields').innerHTML = html;

    for (var x = 0; x < keys.length; x++) {
      (function(changedKey) {
        var el = $('f-c-' + changedKey);
        if (!el) return;
        el.addEventListener('change', function() { refreshDynamicProps(changedKey, props); });
      })(keys[x]);
    }

    for (var y = 0; y < dynamicKeys.length; y++) {
      loadDynamicOptions(dynamicKeys[y], props);
    }
  }

  function refreshDynamicProps(changedKey, props) {
    var keys = Object.keys(props);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var p = props[k];
      if (p.type === 'DROPDOWN' && p.refreshers && p.refreshers.indexOf(changedKey) !== -1) {
        var el = $('f-c-' + k);
        if (el) el.value = '';
        loadDynamicOptions(k, props);
      }
    }
  }

  function loadDynamicOptions(key, props) {
    var p = props[key];
    var select = $('f-c-' + key);
    var hint = $('f-c-' + key + '-hint');
    if (!select) return;

    var missing = [];
    if (p.refreshers) {
      for (var i = 0; i < p.refreshers.length; i++) {
        var refresher = p.refreshers[i];
        var value = readPropValue(refresher, props[refresher]);
        if (value === undefined || value === null || value === '') missing.push(props[refresher]?.displayName || refresher);
      }
    }

    if (missing.length > 0) {
      select.disabled = true;
      select.innerHTML = '<option value="">Select ' + esc(missing.join(', ')) + ' first</option>';
      if (hint) hint.textContent = '';
      return;
    }

    var previous = select.value || (p.defaultValue !== undefined && p.defaultValue !== null ? String(p.defaultValue) : '');
    select.disabled = true;
    select.innerHTML = '<option value="">Loading\u2026</option>';
    if (hint) hint.textContent = '';

    fetch(API + '/api/v1/connect/property-options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token, propertyName: key, input: collectProps(props) }),
    })
    .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
    .then(function(res) {
      if (!res.ok) { throw new Error(res.data.error || 'Options unavailable'); }
      var options = res.data.options || [];
      var selected = previous;
      var hasSelected = false;
      for (var i = 0; i < options.length; i++) {
        if (String(options[i].value) === selected) { hasSelected = true; break; }
      }
      if (!hasSelected) {
        selected = p.defaultValue !== undefined && p.defaultValue !== null ? String(p.defaultValue) : '';
        for (var j = 0; j < options.length; j++) {
          if (String(options[j].value) === selected) { hasSelected = true; break; }
        }
      }
      select.innerHTML = optionsHtml(options, selected);
      select.disabled = !!res.data.disabled || options.length === 0;
      if (selected) select.value = selected;
      if (hint) hint.textContent = res.data.placeholder || '';
    })
    .catch(function(error) {
      select.disabled = true;
      select.innerHTML = '<option value="">Options unavailable</option>';
      if (hint) hint.textContent = error.message || 'Unable to load options.';
    });
  }

  function collectProps(props) {
    var result = {};
    var keys = Object.keys(props);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var p = props[k];
      result[k] = readPropValue(k, p);
    }
    return result;
  }

  function readPropValue(k, p) {
    var el = $('f-c-' + k);
    if (!el || !p) return undefined;
    if (p.type === 'CHECKBOX') return el.checked;
    if (p.type === 'NUMBER') return el.value ? Number(el.value) : undefined;
    return el.value || undefined;
  }
})();
</script>
</body>
</html>`
}

/**
 * Renders the OAuth callback result page (success or error).
 * Used by GET /api/v1/connect/oauth-callback.
 * Matches the hosted connect page design language.
 */
export function renderOAuthCallbackPage(result: {
  status: 'success' | 'error'
  connectionId?: string
  integrationName?: string
  externalId?: string
  error?: string
  successRedirectUri?: string | null
  errorRedirectUri?: string | null
  origin?: string
}): string {
  if (result.status === 'success' && result.successRedirectUri) {
    const url = new URL(result.successRedirectUri)
    url.searchParams.set('connectionId', result.connectionId || '')
    url.searchParams.set('integrationName', result.integrationName || '')
    url.searchParams.set('externalId', result.externalId || '')
    return renderCallbackRedirectPage({
      status: 'success',
      title: 'Connected',
      message: 'Your account is connected. Returning you to the application.',
      targetUrl: url.toString(),
    })
  }

  if (result.status === 'error' && result.errorRedirectUri) {
    const url = new URL(result.errorRedirectUri)
    url.searchParams.set('error', result.error || 'Unknown error')
    return renderCallbackRedirectPage({
      status: 'error',
      title: 'Connection Failed',
      message: 'Returning you to the application with the error details.',
      targetUrl: url.toString(),
      detail: result.error || 'Authorization failed',
    })
  }

  const isSuccess = result.status === 'success'
  const title = isSuccess ? 'Connected' : 'Connection Failed'
  const message = isSuccess
    ? 'This window will close automatically.'
    : (result.error || 'An error occurred during authorization.')

  const postMessageData = isSuccess
    ? `{ type: 'weavz-connect-result', status: 'success', connectionId: ${JSON.stringify(result.connectionId || '')}, integrationName: ${JSON.stringify(result.integrationName || '')}, externalId: ${JSON.stringify(result.externalId || '')} }`
    : `{ type: 'weavz-connect-result', status: 'error', error: ${JSON.stringify(result.error || 'Authorization failed')} }`

  return `<!DOCTYPE html>
<html lang="en">
<head>
${connectThemeHead(`${title} — Weavz`)}
</head>
<body>
<div class="card">
  ${connectTopBar()}
  <div class="status">
    <div class="s-icon ${isSuccess ? 'ok' : 'err'}">
      ${isSuccess
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline class="ck-draw" points="20 6 9 17 4 12"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>'
      }
    </div>
    <h2 class="s-title">${title}</h2>
    <p class="s-desc">${escapeHtml(message)}</p>
  </div>
</div>
${connectThemeToggleScript()}
<script>
if (window.opener) {
  var TARGET_ORIGIN = ${result.origin ? JSON.stringify(result.origin) : "location.origin"};
  window.opener.postMessage(${postMessageData}, TARGET_ORIGIN);
  setTimeout(function() { window.close(); }, 2000);
}
</script>
</body>
</html>`
}

function renderCallbackRedirectPage(params: {
  status: 'success' | 'error'
  title: string
  message: string
  targetUrl: string
  detail?: string
}): string {
  const isSuccess = params.status === 'success'
  let targetHost = 'your application'
  try {
    const parsed = new URL(params.targetUrl)
    targetHost = parsed.host || parsed.origin || targetHost
  } catch {
    // Invalid redirect URLs fall back to the generic target label.
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
${connectThemeHead(`${params.title} — Weavz`)}
<meta http-equiv="refresh" content="1;url=${escapeHtml(params.targetUrl)}">
<style>
.callback-target {
  margin-top: 14px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card-muted);
  color: var(--muted-foreground);
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.callback-actions { margin-top: 20px; }
.callback-actions .btn { margin-top: 0; text-decoration: none; }
.callback-detail {
  margin-top: 12px;
  color: var(--destructive);
  font-size: 13px;
  line-height: 1.45;
}
</style>
</head>
<body>
<div class="card">
  ${connectTopBar()}
  <div class="status">
    <div class="s-icon ${isSuccess ? 'ok' : 'err'}">
      ${isSuccess
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline class="ck-draw" points="20 6 9 17 4 12"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>'
      }
    </div>
    <h1 class="s-title">${escapeHtml(params.title)}</h1>
    <p class="s-desc">${escapeHtml(params.message)}</p>
    ${params.detail ? `<p class="callback-detail">${escapeHtml(params.detail)}</p>` : ''}
    <div class="callback-target">Redirecting to ${escapeHtml(targetHost)}</div>
  </div>
  <div class="callback-actions">
    <a class="btn" href="${escapeHtml(params.targetUrl)}">Continue</a>
  </div>
</div>
${connectThemeToggleScript()}
</body>
</html>`
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
