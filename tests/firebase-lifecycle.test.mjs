import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync('index.html', 'utf8');
const start = index.indexOf('function mxFirebasePageHide(event)');
const end = index.indexOf("window.addEventListener('load'", start);
assert.ok(start >= 0 && end > start, 'Firebase page lifecycle source must be present');
const lifecycleSource = index.slice(start, end);

function loadLifecycle(db) {
  const listeners = {};
  const context = {
    db,
    window: {
      addEventListener: (type, handler) => { listeners[type] = handler; }
    }
  };
  vm.createContext(context);
  vm.runInContext(lifecycleSource, context);
  return listeners;
}

test('Firebase database closes on pagehide and reconnects only after BFCache restore', () => {
  const calls = [];
  const listeners = loadLifecycle({
    goOffline: () => calls.push('offline'),
    goOnline: () => calls.push('online')
  });
  assert.equal(typeof listeners.pagehide, 'function');
  assert.equal(typeof listeners.pageshow, 'function');

  listeners.pagehide({ persisted: false });
  assert.deepEqual(calls, [], 'normal navigation leaves the database connection untouched');
  listeners.pagehide({ persisted: true });
  listeners.pageshow({ persisted: false });
  assert.deepEqual(calls, ['offline'], 'a normal pageshow does not reconnect an unloaded document');
  listeners.pageshow({ persisted: true });
  assert.deepEqual(calls, ['offline', 'online'], 'BFCache restore reopens database sync');
});

test('Firebase lifecycle is safe with the inert offline fallback', () => {
  const listeners = loadLifecycle({});
  assert.doesNotThrow(() => listeners.pagehide({ persisted: true }));
  assert.doesNotThrow(() => listeners.pageshow({ persisted: true }));
});
