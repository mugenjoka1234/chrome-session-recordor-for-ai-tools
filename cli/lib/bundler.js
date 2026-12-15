/**
 * @file Generates the portable HTML session bundle.
 */

function extractPath(url) {
  try { return new URL(url).pathname; }
  catch { return url || '(unknown page)'; }
}

function cap(s, n) {
  const str = s != null ? String(s) : '';
  return str.length > n ? str.slice(0, n) + '…' : str;
}

export function buildUserStory(events) {
  const steps = [];
  let currentPath = null;

  function maybePageHeader(url) {
    if (!url) return;
    const path = extractPath(url);
    if (path !== currentPath) {
      currentPath = path;
      steps.push({ label: path, eventId: null, isPageHeader: true, stepType: 'page' });
    }
  }

  for (const e of events) {
    if (e.type === 'navigation') {
      maybePageHeader(e.url);
      continue;
    }

    if (e.type === 'click') {
      const name = e.target?.name || e.target?.role;
      if (!name) continue;
      maybePageHeader(e.url);
      const css = e.target?.cssPath || '';
      const inferredRole = e.target?.role
        || (e.target?.tag === 'a'      ? 'link'
          : e.target?.tag === 'button' ? 'button'
          : (css.includes('> a >') || css.includes('> a.')) ? 'link'
          : (css.includes('> button >') || css.includes('> button.')) ? 'button'
          : '');
      const role = inferredRole ? `${inferredRole} ` : '';
      const displayName = cap(e.target?.name || e.target?.role, 60);
      steps.push({ label: `Clicked ${role}"${displayName}"`, eventId: e.id ?? null,
        isPageHeader: false, stepType: 'click' });
      continue;
    }

    if (e.type === 'input-pause') {
      const fieldName = e.target?.name || e.target?.role;
      if (!fieldName) continue;
      maybePageHeader(e.url);
      const fieldKey = cap(fieldName, 60);
      const newStep = { label: `Typed in "${fieldKey}" (${e.valueLength ?? '?'} chars)`,
        eventId: e.id ?? null, isPageHeader: false, stepType: 'input', _fieldKey: fieldKey };
      const prev = steps.length ? steps[steps.length - 1] : null;
      if (prev && !prev.isPageHeader && prev.stepType === 'input' && prev._fieldKey === fieldKey) {
        steps[steps.length - 1] = newStep;
      } else {
        steps.push(newStep);
      }
      continue;
    }

    if (e.type === 'change') {
      const role = e.target?.role;
      if (!['select', 'checkbox', 'radio'].includes(role)) continue;
      const name = cap(e.target?.name || '', 60);
      maybePageHeader(e.url);
      const label = role === 'select'
        ? `Selected "${cap(String(e.value ?? ''), 60)}" from "${name}"`
        : `Toggled "${name}" ${e.value ? 'on' : 'off'}`;
      steps.push({ label, eventId: e.id ?? null, isPageHeader: false, stepType: 'change' });
      continue;
    }

    if (e.type === 'submit') {
      maybePageHeader(e.url);
      const name = e.target?.name ? ` "${cap(e.target.name, 60)}"` : '';
      steps.push({ label: `Submitted form${name}`, eventId: e.id ?? null,
        isPageHeader: false, stepType: 'submit' });
      continue;
    }

    if (e.type === 'checkpoint') {
      maybePageHeader(e.url);
      steps.push({ label: `📍 "${cap(e.note || e.label || '', 80)}"`,
        eventId: e.id ?? null, isPageHeader: false, stepType: 'checkpoint' });
      continue;
    }

    if (e.type === 'js-error') {
      maybePageHeader(e.url);
      steps.push({ label: `⚠ Error: ${cap(e.message || e.label || '', 80)}`,
        eventId: e.id ?? null, isPageHeader: false, stepType: 'error' });
      continue;
    }

    if (e.type === 'promise-error') {
      maybePageHeader(e.url);
      steps.push({ label: `⚠ Unhandled rejection: ${cap(e.reason || e.message || e.label || '', 80)}`,
        eventId: e.id ?? null, isPageHeader: false, stepType: 'error' });
      continue;
    }

  }

  // Add outcome step summarising error state (network errors stay in Findings, not Steps)
  if (steps.some(s => !s.isPageHeader)) {
    const errCount = events.filter(e =>
      (e.type === 'network-response' && (e.status === 'error' || (typeof e.status === 'number' && e.status >= 400))) ||
      e.type === 'js-error' || e.type === 'promise-error'
    ).length;
    if (errCount > 0) {
      steps.push({ label: `✗ Session ended — ${errCount} API/JS error${errCount !== 1 ? 's' : ''} detected`, eventId: null, isPageHeader: false, stepType: 'outcome-error' });
    } else {
      steps.push({ label: `✓ Session completed — no errors detected`, eventId: null, isPageHeader: false, stepType: 'outcome-ok' });
    }
  }

  return steps;
}

function escHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildStoryHtml(steps) {
  if (!steps.some(s => !s.isPageHeader)) {
    return '<p class="muted">No user actions recorded.</p>';
  }
  let html = '';
  let stepNum = 1;
  let olOpen = false;
  for (const step of steps) {
    if (step.isPageHeader) {
      if (olOpen) { html += '\n    </ol>'; olOpen = false; }
      html += `\n    <div class="story-page">📄 ${escHtml(step.label)}</div>`;
    } else {
      if (!olOpen) {
        html += `\n    <ol class="story-steps" start="${stepNum}">`;
        olOpen = true;
      }
      const cls = step.stepType === 'checkpoint'   ? ' class="step-checkpoint"'
                : step.stepType === 'error'         ? ' class="step-error"'
                : step.stepType === 'outcome-error' ? ' class="step-outcome-error"'
                : step.stepType === 'outcome-ok'    ? ' class="step-outcome-ok"'
                : '';
      const inner = step.eventId != null
        ? `<a class="story-link" href="#e-${escHtml(String(step.eventId))}">${escHtml(step.label)}</a>`
        : `<span>${escHtml(step.label)}</span>`;
      html += `\n      <li${cls}>${inner}</li>`;
      stepNum++;
    }
  }
  if (olOpen) html += '\n    </ol>';
  return html;
}

export function buildBundleHtml({ meta, events, findings, screenshotMap, linked }) {
  const intent = meta.intent || meta.sessionId || 'Session';
  const profile = meta.profile || '—';
  const startedAt = meta.recording?.startedAt ? new Date(meta.recording.startedAt).toLocaleString() : '—';
  const durationSec = meta.recording?.durationMs ? Math.round(meta.recording.durationMs / 1000) : 0;

  const story         = buildUserStory(events);
  const storyBodyHtml = buildStoryHtml(story);
  const storyCollapsed = story.filter(s => !s.isPageHeader).length < 2;

  // Deduplicate findings by patternId+name; show count badge and up to 3 unique messages
  const findingGroups = new Map();
  for (const f of findings) {
    const key = `${f.patternId || ''}::${f.name || ''}`;
    if (!findingGroups.has(key)) findingGroups.set(key, { ...f, count: 0, messages: [] });
    const g = findingGroups.get(key);
    g.count++;
    if (g.messages.length < 3 && !g.messages.includes(f.message || '')) g.messages.push(f.message || '');
  }
  const dedupedFindings = [...findingGroups.values()];
  const findingsHtml = dedupedFindings.length ? dedupedFindings.map(f => `
    <div class="finding finding-${(f.priority || '').toLowerCase()}">
      <span class="badge">${escHtml(f.priority || '—')}</span>${f.count > 1 ? `<span class="badge badge-count">×${f.count}</span>` : ''}
      <strong>${escHtml(f.name || '')}</strong>
      ${f.messages.map(m => `<p>${escHtml(m)}</p>`).join('')}
      <code>Pattern: ${escHtml(f.patternId || '')} | Status: ${escHtml(f.status || '')}</code>
    </div>`).join('') : '<p class="muted">No findings detected.</p>';

  const iconMap = { click: '🖱', change: '✏️', submit: '📤', navigation: '🧭',
    'network-request': '⬆', 'network-response': '⬇', 'js-error': '⚡',
    checkpoint: '📍', scroll: '↕', 'session-start': '▶', 'session-end': '⏹',
    'keyboard-escape': '⎋', 'keyboard-shortcut': '⌨', 'keyboard-enter': '↵',
    'input-pause': '⌨' };

  // Index requests by requestId so response rows can look up endpoint + body
  const reqMap = {};
  for (const e of events) {
    if (e.type === 'network-request' && e.requestId) reqMap[e.requestId] = e;
  }

  const eventsHtml = events.map(e => {
    const icon = iconMap[e.type] || '·';
    const time = e.timestamp ? new Date(e.timestamp).toLocaleTimeString() : '';
    const isNetError = e.type === 'network-response' &&
      (e.status === 'error' || (typeof e.status === 'number' && e.status >= 400));

    // Use endpointUrl (added by extension patch) or fall back to paired request url
    const paired   = e.requestId ? reqMap[e.requestId] : null;
    const endpoint = e.endpointUrl || paired?.url || e.url || '';
    const method   = e.method || paired?.method || '';

    const label = e.type === 'network-response'
      ? `${method} ${endpoint.split('?')[0]} → ${e.status || ''}${e.errorMessage ? ' — ' + e.errorMessage : ''}${typeof e.durationMs === 'number' ? ' (' + e.durationMs + 'ms)' : ''}`.trim()
      : (e.label || e.target?.name || e.url || e.type);

    // For network errors show request payload and response body if captured,
    // otherwise tell engineers how to enable full capture
    let detail = '';
    if (isNetError) {
      const reqBody  = paired?.requestBody;
      const respBody = e.responseBody;
      if (reqBody)  detail += `<pre class="net-detail"><b>Request body:</b>\n${escHtml(reqBody.slice(0, 600))}</pre>`;
      if (respBody) detail += `<pre class="net-detail"><b>Response body:</b>\n${escHtml(respBody.slice(0, 600))}</pre>`;
      if (!reqBody && !respBody) detail += `<p class="net-hint">Payload not captured — add <code>"capture":"full"</code> to the profile's network config to enable.</p>`;
    }

    let img = '';
    if (e.screenshotRef) {
      const src = linked ? e.screenshotRef : (screenshotMap[e.screenshotRef] || e.screenshotRef);
      img = `<img src="${src}" class="screenshot" loading="lazy" alt="screenshot at event ${escHtml(String(e.id))}" data-lightbox="${escHtml(src)}">`;
    }
    const errorClass = isNetError ? ' event-net-error' : '';
    const evId = e.id != null ? ` id="e-${escHtml(String(e.id))}"` : '';
    return `<div${evId} class="event event-${escHtml(e.type)}${errorClass}">
      <span class="time">${escHtml(time)}</span>
      <span class="icon">${icon}</span>
      <span class="type">${escHtml(e.type)}</span>
      <span class="label">${escHtml(String(label || '').slice(0, 150))}</span>
      ${detail}${img}
    </div>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escHtml(intent)} — Session Recorder</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:system-ui,-apple-system,sans-serif;font-size:13px;color:#1a1a1a;background:#f8f9fa;display:flex;flex-direction:column;min-height:100vh}
    .header{background:#fff;border-bottom:1px solid #e5e7eb;padding:16px 24px}
    .header h1{font-size:1.1rem;font-weight:600;margin-bottom:6px}
    .chips{display:flex;gap:8px;flex-wrap:wrap}
    .chip{background:#f3f4f6;border:1px solid #e5e7eb;border-radius:4px;padding:2px 8px;font-size:11px}
    .main{display:grid;grid-template-columns:320px 1fr;flex:1;min-height:0}
    .sidebar{background:#fff;border-right:1px solid #e5e7eb;overflow-y:auto;padding:16px}
    .sidebar h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#6b7280;margin-bottom:10px}
    .finding{border:1px solid #e5e7eb;border-radius:6px;padding:10px 12px;margin-bottom:8px}
    .finding-critical{border-left:3px solid #dc2626}
    .finding-high{border-left:3px solid #f97316}
    .finding-medium{border-left:3px solid #eab308}
    .finding p{margin-top:4px;color:#4b5563;font-size:12px}
    .finding code{font-size:10px;color:#9ca3af;display:block;margin-top:4px}
    .badge{display:inline-block;padding:1px 6px;border-radius:3px;font-size:10px;font-weight:600;margin-right:4px;background:#f3f4f6}
    .timeline{overflow-y:auto;padding:16px}
    .event{display:grid;grid-template-columns:64px 20px 120px 1fr;gap:6px;align-items:start;padding:5px 8px;border-radius:4px;margin-bottom:2px}
    .event:hover{background:#f3f4f6}
    .event-js-error,.event-ui-error,.event-row-error,.event-net-error{background:#fef2f2;color:#991b1b}
    .event-checkpoint{background:#fff7ed;font-weight:600}
    .event-session-start,.event-session-end{background:#f0f9ff;color:#0369a1}
    .time{color:#9ca3af;font-size:11px}
    .icon{text-align:center}
    .type{color:#6b7280;font-size:11px}
    .label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .net-detail{grid-column:1/-1;margin-top:4px;background:#fff;border:1px solid #fca5a5;border-radius:4px;padding:6px 8px;font-size:11px;white-space:pre-wrap;word-break:break-all;color:#7f1d1d;max-height:160px;overflow-y:auto}
    .net-hint{grid-column:1/-1;margin-top:4px;font-size:11px;color:#9ca3af;font-style:italic}
    .screenshot{max-width:100%;max-height:120px;margin-top:4px;border-radius:4px;grid-column:1/-1;object-fit:contain;cursor:zoom-in;transition:opacity .15s}
    .screenshot:hover{opacity:.85}
    .muted{color:#9ca3af;font-size:12px}
    dialog.lb{border:none;background:transparent;padding:0;max-width:100vw;max-height:100vh;width:100vw;height:100vh}
    dialog.lb[open]{display:flex;align-items:center;justify-content:center}
    dialog.lb::backdrop{background:rgba(0,0,0,.85);cursor:zoom-out}
    dialog.lb img{max-width:92vw;max-height:92vh;object-fit:contain;border-radius:6px;box-shadow:0 4px 40px rgba(0,0,0,.5);cursor:zoom-out}
    .story{background:#fff;border-bottom:1px solid #e5e7eb;padding:12px 24px}
    .story-hdr{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}
    .story-hdr>span{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#6b7280}
    .story-toggle{border:1px solid #e5e7eb;border-radius:4px;background:#f9fafb;color:#6b7280;font-size:14px;padding:0 8px;cursor:pointer;line-height:22px}
    .story-page{width:100%;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:#9ca3af;margin-top:10px;padding-bottom:2px}
    .story-page:first-child{margin-top:0}
    .story-steps{list-style:decimal;padding-left:1.8rem;margin:2px 0 0}
    .story-steps li{padding:2px 0;font-size:12px;color:#374151}
    .story-link{color:inherit;text-decoration:none}
    .story-link:hover{text-decoration:underline;color:#2563eb}
    .step-checkpoint{background:#fff7ed;padding:1px 4px;border-radius:3px}
    .step-error{color:#991b1b}
    .step-outcome-ok{color:#15803d;font-style:italic;list-style:none;margin-left:-1.8rem;margin-top:6px;padding-top:4px;border-top:1px solid #e5e7eb}
    .step-outcome-error{color:#991b1b;font-style:italic;font-weight:600;list-style:none;margin-left:-1.8rem;margin-top:6px;padding-top:4px;border-top:1px solid #fecaca}
    .badge-count{background:#fee2e2;color:#991b1b;font-size:10px;padding:1px 5px;border-radius:3px;margin-right:4px}
    .story-collapsed{display:none}
  </style>
</head>
<body>
  <dialog class="lb" id="lb" onclick="this.close()">
    <img id="lb-img" src="" alt="full-size screenshot">
  </dialog>
  <header class="header">
    <h1>${escHtml(intent)}</h1>
    <div class="chips">
      <span class="chip">📅 ${escHtml(startedAt)}</span>
      <span class="chip">⏱ ${durationSec}s</span>
      <span class="chip">📦 ${escHtml(profile)} v${meta.profileVersion || 1}</span>
      <span class="chip">🔢 ${events.length} events</span>
      <span class="chip" title="Session ID">${escHtml(meta.sessionId || '')}</span>
      ${dedupedFindings.length ? `<span class="chip">🔍 ${dedupedFindings.length} finding${dedupedFindings.length !== 1 ? 's' : ''}${findings.length > dedupedFindings.length ? ` (${findings.length} total)` : ''}</span>` : ''}
    </div>
  </header>
  <section class="story" id="story">
    <div class="story-hdr">
      <span>Steps to Reproduce</span>
      <button class="story-toggle" id="story-toggle" aria-expanded="${storyCollapsed ? 'false' : 'true'}">${storyCollapsed ? '+' : '−'}</button>
    </div>
    <div class="story-body${storyCollapsed ? ' story-collapsed' : ''}" id="story-body">
      ${storyBodyHtml}
    </div>
  </section>
  <main class="main">
    <aside class="sidebar">
      <h2>Findings</h2>
      ${findingsHtml}
    </aside>
    <section class="timeline">
      ${eventsHtml}
    </section>
  </main>
  <script>
    const lb=document.getElementById('lb'),lbImg=document.getElementById('lb-img');
    document.querySelectorAll('img[data-lightbox]').forEach(img=>{
      img.addEventListener('click',e=>{
        lbImg.src=img.dataset.lightbox;
        lb.showModal();
        e.stopPropagation();
      });
    });
    document.addEventListener('keydown',e=>{if(e.key==='Escape')lb.close();});
    const storyToggle=document.getElementById('story-toggle');
    const storyBody=document.getElementById('story-body');
    if(storyToggle&&storyBody){
      storyToggle.addEventListener('click',()=>{
        const collapsed=storyBody.classList.toggle('story-collapsed');
        storyToggle.textContent=collapsed?'+':'−';
        storyToggle.setAttribute('aria-expanded',String(!collapsed));
      });
    }
  </script>
</body>
</html>`;
}
