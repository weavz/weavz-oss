/**
 * Connect Portal page — self-contained HTML served at GET /connect/portal.
 * Shows grid of integrations for an end user to connect via popup.
 *
 * Same Weavz-branded shell as the hosted connect page (page.ts).
 */

import { connectThemeHead, connectThemeToggleScript, connectTopBar, connectTrustFooter } from './theme'

export function renderPortalPage(publicUrl: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
${connectThemeHead('Connect — Weavz')}
</head>
<body class="portal-page">
<div class="card card-wide">
  ${connectTopBar()}
  <!-- Loading -->
  <div class="view" id="v-load">
    <div class="loader-wrap">
      <div class="loader"></div>
      <p class="loader-label">Loading integrations\\u2026</p>
    </div>
  </div>

  <!-- Error -->
  <div class="view out" id="v-err">
    <div class="hdr">
      <h1 class="hdr-title">Something went wrong</h1>
      <p class="hdr-desc" id="err-msg"></p>
    </div>
  </div>

  <!-- Grid -->
  <div class="view out" id="v-grid">
    <div class="hdr">
      <h1 class="hdr-title" id="grid-title">Connect your integrations</h1>
      <p class="hdr-desc" id="grid-desc"></p>
    </div>
    <div class="grid" id="grid"></div>
    ${connectTrustFooter()}
  </div>
</div>

${connectThemeToggleScript()}
<script>
(function() {
  var API = ${JSON.stringify(publicUrl)};
  var params = new URLSearchParams(location.search);
  var token = params.get('token');
  var $ = function(id) { return document.getElementById(id); };

  function swap(showId) {
    ['v-load','v-err','v-grid'].forEach(function(id) {
      var el = $(id);
      if (id === showId) el.classList.remove('out');
      else el.classList.add('out');
    });
  }

  function fail(msg) {
    $('err-msg').textContent = msg;
    swap('v-err');
  }

  if (!token) { fail('Missing connect token.'); return; }

  fetch(API + '/api/v1/end-users/portal/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: token }),
  })
  .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
  .then(function(res) {
    if (!res.ok) { fail(res.data.error || 'Failed to load.'); return; }

    var data = res.data;
    var integrations = data.integrations;
    var endUser = data.endUser;
    var workspaceName = data.workspaceName;

    if (endUser.displayName) {
      $('grid-title').textContent = 'Welcome, ' + endUser.displayName;
    }
    if (workspaceName) {
      $('grid-desc').textContent = 'Connect your accounts for ' + workspaceName;
    }

    if (integrations.length === 0) {
      fail('No integrations are configured for this workspace.');
      return;
    }

    var grid = $('grid');
    for (var i = 0; i < integrations.length; i++) {
      var integ = integrations[i];
      var row = document.createElement('div');
      row.className = 'int-row';
      row.setAttribute('data-name', integ.name);
      row.setAttribute('data-workspace-integration-id', integ.workspaceIntegrationId);

      var logoHtml;
      if (integ.logoUrl) {
        logoHtml = '<img class="int-logo" src="' + esc(integ.logoUrl) + '" alt="' + esc(integ.displayName) + '" onerror="this.style.display=\\'none\\';this.nextElementSibling.style.display=\\'flex\\'"><div class="logo-fb" style="display:none">' + esc(integ.displayName[0].toUpperCase()) + '</div>';
      } else {
        logoHtml = '<div class="logo-fb">' + esc(integ.displayName[0].toUpperCase()) + '</div>';
      }

      var aliasHtml = integ.alias !== integ.name ? '<div class="int-alias">' + esc(integ.alias) + '</div>' : '';
      var btnClass = integ.connected ? 'int-btn connected' : 'int-btn connect';
      var btnText = integ.connected ? '\\u2713 Connected' : 'Connect';

      row.innerHTML = logoHtml
        + '<div class="int-info"><div class="int-name">' + esc(integ.displayName) + '</div>' + aliasHtml + '</div>'
        + '<button class="' + btnClass + '" data-integration="' + esc(integ.name) + '" data-workspace-integration-id="' + esc(integ.workspaceIntegrationId) + '">' + btnText + '</button>';

      grid.appendChild(row);
    }

    swap('v-grid');

    // Handle connect button clicks
    grid.addEventListener('click', function(e) {
      var btn = e.target.closest('.int-btn.connect');
      if (!btn || btn.classList.contains('connected')) return;

	      var integName = btn.getAttribute('data-integration');
	      var workspaceIntegrationId = btn.getAttribute('data-workspace-integration-id');
	      btn.disabled = true;
	      btn.textContent = 'Connecting\\u2026';
	      var popup = window.open('about:blank', 'weavz-connect', 'width=500,height=700,scrollbars=yes');

	      fetch(API + '/api/v1/end-users/portal/start-connect', {
	        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token, integrationName: integName, workspaceIntegrationId: workspaceIntegrationId }),
      })
      .then(function(r) { return r.json().then(function(d) { return { ok: r.ok, data: d }; }); })
      .then(function(r) {
	        if (!r.ok) {
	          btn.textContent = 'Connect';
	          btn.disabled = false;
	          if (popup && !popup.closed) popup.close();
	          alert(r.data.error || 'Failed to start connection.');
	          return;
	        }

	        // Navigate the synchronously opened popup so browsers do not block it.
	        if (popup && !popup.closed) popup.location.href = r.data.connectUrl;
	        else popup = window.open(r.data.connectUrl, 'weavz-connect', 'width=500,height=700,scrollbars=yes');
	        if (!popup) {
	          btn.className = 'int-btn connect';
	          btn.textContent = 'Connect';
	          btn.disabled = false;
	          alert('Popup blocked. Allow popups for this page and try again.');
	          return;
	        }
	        var done = false;
	        function markConnected() {
	          if (done) return;
	          done = true;
	          btn.className = 'int-btn connected';
	          btn.textContent = '\\u2713 Connected';
	          btn.disabled = false;
	        }
	        function resetConnect() {
	          if (done) return;
	          done = true;
	          btn.className = 'int-btn connect';
	          btn.textContent = 'Connect';
	          btn.disabled = false;
	        }

	        // Listen for postMessage result
	        function onMessage(event) {
	          if (!event.data || event.data.type !== 'weavz-connect-result') return;
	          window.removeEventListener('message', onMessage);

	          if (event.data.status === 'success') {
	            markConnected();
	          } else {
	            resetConnect();
	          }
	        }
	        window.addEventListener('message', onMessage);

	        var pollSession = setInterval(function() {
	          if (done) {
	            clearInterval(pollSession);
	            return;
	          }
	          fetch(API + '/api/v1/connect/session/poll', {
	            method: 'POST',
	            headers: { 'Content-Type': 'application/json' },
	            body: JSON.stringify({ token: r.data.token }),
	          })
	          .then(function(res) { return res.json().then(function(d) { return { ok: res.ok, data: d }; }); })
	          .then(function(res) {
	            if (!res.ok) return;
	            if (res.data.status === 'COMPLETED') {
	              clearInterval(pollSession);
	              window.removeEventListener('message', onMessage);
	              markConnected();
	            } else if (res.data.status === 'FAILED') {
	              clearInterval(pollSession);
	              window.removeEventListener('message', onMessage);
	              resetConnect();
	            }
	          })
	          .catch(function() {});
	        }, 1200);

	        // Fallback: poll popup closed
	        var pollClosed = setInterval(function() {
	          if (popup && popup.closed) {
	            clearInterval(pollClosed);
	            if (!done && btn.textContent === 'Connecting\\u2026') {
	              resetConnect();
	            }
	          }
	        }, 500);
	      })
	      .catch(function() {
	        if (popup && !popup.closed) popup.close();
	        btn.textContent = 'Connect';
	        btn.disabled = false;
      });
    });
  })
  .catch(function() { fail('Network error.'); });

  function esc(s) { var d = document.createElement('div'); d.textContent = s; return d.innerHTML; }
})();
</script>
</body>
</html>`
}
