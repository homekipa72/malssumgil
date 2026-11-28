'use strict';
const assert = require('node:assert/strict');
const configHandler = require('../api/config');

function responseMock() {
  return {
    headers: {}, statusCode: 200, body: null,
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
}

const oldUrl = process.env.SUPABASE_URL;
const oldKey = process.env.SUPABASE_ANON_KEY;
try {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  const guestRes = responseMock();
  configHandler({ method: 'GET' }, guestRes);
  assert.deepEqual(guestRes.body, { supabaseUrl: '', supabaseAnonKey: '' });
  assert.equal(guestRes.headers['Cache-Control'], 'no-store, max-age=0');

  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'public-anon-key';
  const configuredRes = responseMock();
  configHandler({ method: 'GET' }, configuredRes);
  assert.deepEqual(configuredRes.body, {
    supabaseUrl: 'https://example.supabase.co',
    supabaseAnonKey: 'public-anon-key'
  });

  const methodRes = responseMock();
  configHandler({ method: 'POST' }, methodRes);
  assert.equal(methodRes.statusCode, 405);
  assert.equal(methodRes.headers.Allow, 'GET');
} finally {
  if (oldUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = oldUrl;
  if (oldKey === undefined) delete process.env.SUPABASE_ANON_KEY; else process.env.SUPABASE_ANON_KEY = oldKey;
}
console.log('account config tests: OK');
