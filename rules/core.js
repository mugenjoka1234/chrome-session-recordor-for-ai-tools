/**
 * @file Core detection rules.
 * Each rule: { id, name, priority, category, hint, detect(events) → Signal[] }
 * Signal: { patternId, name, priority, category, message, eventIds, firstTimestamp }
 */
import { isKnownNoise } from './known-noise.js';

function ms(e) { return new Date(e.timestamp).getTime(); }

export const RULES = [
  {
    id: 'API_SAVE_FAILURE',
    name: 'API save failure',
    priority: 'High',
    category: 'API / save',
    hint: 'The API rejected the row. Check error message for format issues.',
    detect(events) {
      const rowErrors  = events.filter(e => e.type === 'row-error');
      const uiErrors   = events.filter(e => e.type === 'ui-error');
      const netErrors  = events.filter(e => e.type === 'network-response' && e.status >= 400);
      return rowErrors.map(re => {
        const nearby = [...uiErrors, ...netErrors].filter(e => Math.abs(ms(e) - ms(re)) < 3000);
        const msg = nearby.length > 0
          ? (nearby[0].label || nearby[0].errorMessage || 'Row save failed')
          : (re.label || 'Row save failed');
        return {
          patternId: 'API_SAVE_FAILURE', name: 'API save failure', priority: 'High',
          category: 'API / save', message: msg.slice(0, 200),
          eventIds: [re.id, ...nearby.map(e => e.id)].filter(Boolean),
          firstTimestamp: re.timestamp
        };
      });
    }
  },

  {
    id: 'NETWORK_ERROR',
    name: 'Network error response',
    priority: 'High',
    category: 'API / network',
    hint: 'A fetch/XHR call returned an error status.',
    detect(events) {
      // Build reqMap so we can resolve the actual API endpoint from the paired request
      const reqMap = {};
      for (const e of events) {
        if (e.type === 'network-request' && e.requestId) reqMap[e.requestId] = e;
      }
      // status can be a number (HTTP 4xx/5xx) OR the string "error" (fetch/network failure)
      return events
        .filter(e => e.type === 'network-response' &&
          (e.status === 'error' || (typeof e.status === 'number' && e.status >= 400)))
        .map(e => {
          const paired = e.requestId ? reqMap[e.requestId] : null;
          const endpoint = (e.endpointUrl || paired?.url || e.url || '').split('?')[0];
          const method = e.method || paired?.method || 'GET';
          return {
            patternId: 'NETWORK_ERROR', name: 'Network error response', priority: 'High',
            category: 'API / network',
            message: e.status === 'error'
              ? `${method} ${endpoint} → Failed to fetch${e.errorMessage ? ': ' + e.errorMessage : ''}`
              : `${method} ${endpoint} → ${e.status}`,
            eventIds: [e.id].filter(Boolean),
            firstTimestamp: e.timestamp
          };
        });
    }
  },

  {
    id: 'FRICTION_REPEATED_CLICKS',
    name: 'Repeated clicks without result',
    priority: 'Medium',
    category: 'UX / friction',
    hint: 'Element may be unresponsive or missing visual feedback.',
    detect(events) {
      const signals = [];
      const clicks = events.filter(e => e.type === 'click' && e.target?.cssPath);
      const byCss = {};
      for (const c of clicks) {
        const key = c.target.cssPath;
        if (!byCss[key]) byCss[key] = [];
        byCss[key].push(c);
      }
      for (const [, group] of Object.entries(byCss)) {
        if (group.length < 3) continue;
        for (let i = 0; i <= group.length - 3; i++) {
          const win = group.slice(i, i + 3);
          if (ms(win[2]) - ms(win[0]) > 15_000) continue;
          const last = win[win.length - 1];
          const success = events.find(e =>
            (e.type === 'row-saved' || e.type === 'ui-success') &&
            ms(e) > ms(last) && ms(e) - ms(last) < 5_000
          );
          if (!success) {
            const label = win[0].label?.slice(0, 60) || win[0].target?.name?.slice(0, 60) || 'element';
            signals.push({
              patternId: 'FRICTION_REPEATED_CLICKS', name: 'Repeated clicks without result',
              priority: 'Medium', category: 'UX / friction',
              message: `${group.length}× clicks on "${label}" with no success outcome`,
              eventIds: win.map(e => e.id).filter(Boolean),
              firstTimestamp: win[0].timestamp
            });
            break;
          }
        }
      }
      return signals;
    }
  },

  {
    id: 'NAVIGATION_ESCAPE',
    name: 'Navigation away after error',
    priority: 'Critical',
    category: 'Crash / navigation',
    hint: 'An unhandled exception may have triggered a redirect.',
    detect(events) {
      const signals = [];
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (e.type !== 'navigation') continue;
        const errorsBefore = events
          .slice(Math.max(0, i - 20), i)
          .filter(p => ['row-error','ui-error','js-error'].includes(p.type) && ms(e) - ms(p) < 10_000);
        if (errorsBefore.length > 0) {
          signals.push({
            patternId: 'NAVIGATION_ESCAPE', name: 'Navigation away after error',
            priority: 'Critical', category: 'Crash / navigation',
            message: `Navigated to "${e.url || e.label || 'unknown'}" following an error`,
            eventIds: [errorsBefore[0].id, e.id].filter(Boolean),
            firstTimestamp: errorsBefore[0].timestamp
          });
        }
      }
      return signals;
    }
  },

  {
    id: 'JS_RUNTIME_ERROR',
    name: 'Unhandled JavaScript error',
    priority: 'High',
    category: 'Runtime error',
    hint: 'A JS exception was thrown. Check whether the UI broke visibly.',
    detect(events) {
      return events
        .filter(e => (e.type === 'js-error' || e.type === 'promise-error') &&
          !isKnownNoise(e.message))
        .map(e => ({
          patternId: 'JS_RUNTIME_ERROR', name: 'Unhandled JavaScript error',
          priority: 'High', category: 'Runtime error',
          message: (e.message || e.reason || 'Unhandled error').slice(0, 200),
          eventIds: [e.id].filter(Boolean),
          firstTimestamp: e.timestamp
        }));
    }
  },

  {
    id: 'REPEATED_ESCAPE',
    name: 'Repeated Escape key — possible frustration or confusion',
    priority: 'Medium',
    category: 'UX / friction',
    hint: 'User pressed Escape multiple times quickly — something may not be closing or dismissing as expected.',
    detect(events) {
      const escapes = events.filter(e => e.type === 'keyboard-escape');
      if (escapes.length < 3) return [];
      for (let i = 0; i <= escapes.length - 3; i++) {
        const win = escapes.slice(i, i + 3);
        const span = new Date(win[2].timestamp) - new Date(win[0].timestamp);
        if (span < 30_000) {
          return [{
            patternId: 'REPEATED_ESCAPE',
            name: 'Repeated Escape — possible user frustration',
            priority: 'Medium',
            category: 'UX / friction',
            message: `${escapes.length}× Escape key pressed — user may be trying to dismiss something that isn't closing`,
            eventIds: win.map(e => e.id).filter(Boolean),
            firstTimestamp: win[0].timestamp
          }];
        }
      }
      return [];
    }
  },

  {
    id: 'SILENT_FAILURE',
    name: 'Silent failure — errors with no success outcome',
    priority: 'High',
    category: 'UX / failure',
    hint: 'Session ended with error events but no success events.',
    detect(events) {
      const hasSuccess = events.some(e => e.type === 'ui-success' || e.type === 'row-saved');
      const errors     = events.filter(e =>
        ['row-error','ui-error','js-error'].includes(e.type) ||
        (e.type === 'network-response' &&
          (e.status === 'error' || (typeof e.status === 'number' && e.status >= 400))));
      if (!hasSuccess && errors.length > 0) {
        return [{
          patternId: 'SILENT_FAILURE', name: 'Silent failure',
          priority: 'High', category: 'UX / failure',
          message: `${errors.length} error event(s), no success outcome`,
          eventIds: errors.slice(0, 3).map(e => e.id).filter(Boolean),
          firstTimestamp: errors[0]?.timestamp || null
        }];
      }
      return [];
    }
  },
];
