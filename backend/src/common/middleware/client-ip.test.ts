// =========================================================================
// REVERSE PROXY CLIENT IP HARDENING TESTS (FINAL LOGIC HARDENING)
// Verifies:
//   - Direct connection without proxy returns socket/Express IP
//   - Spoofed X-Forwarded-For is IGNORED when trust proxy = false
//   - Trusted proxy (trust proxy = 1 / 'loopback') extracts real client IP
//   - Two distinct clients behind same proxy get separate rate-limit buckets
//     and distinct AuditLog IP addresses
//   - IPv4, IPv4-mapped IPv6, pure IPv6, and missing/unknown IP handling
// =========================================================================

import assert from 'assert';
import http from 'http';
import express from 'express';
import { createRateLimiterMiddleware, getClientIp, InMemoryRateLimitStore } from './rate-limit';
import { buildAuditContextFromRequest } from '../../modules/audit/audit.service';

let passed = 0;
function check(cond: boolean, name: string, detail?: string) {
  assert(cond, detail ? `${name} -> ${detail}` : name);
  passed++;
  console.log(`  ✅ [PASS] ${name}`);
}

function sendReq(
  port: number,
  path: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, method: 'GET', path, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode || 0, body: text ? JSON.parse(text) : null });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function buildTestApp(trustProxy: boolean | number | string) {
  const app = express();
  app.set('trust proxy', trustProxy);
  const store = new InMemoryRateLimitStore(100);
  const limiter = createRateLimiterMiddleware({
    namespace: 'test:client-ip',
    windowMs: 60_000,
    maxRequests: 2,
    keyGenerator: (req) => `ip:${getClientIp(req)}`,
    store,
    message: 'Too many requests.',
  });
  app.get('/probe', limiter, (req, res) => {
    const audit = buildAuditContextFromRequest(req);
    res.json({
      clientIp: getClientIp(req),
      auditIp: audit.ipAddress,
    });
  });
  return app;
}

async function run() {
  console.log('\n🌐 REVERSE PROXY CLIENT IP TESTS:');

  // 1. Unit checks: IPv4, IPv4-mapped IPv6, pure IPv6, fallback, unknown
  check(getClientIp({ ip: '203.0.113.10', socket: { remoteAddress: '10.0.0.1' } } as any) === '203.0.113.10', 'Prefers Express req.ip over proxy socket remoteAddress');
  check(getClientIp({ ip: '::ffff:198.51.100.7', socket: { remoteAddress: '10.0.0.1' } } as any) === '198.51.100.7', 'Normalizes IPv4-mapped IPv6 (::ffff:...) to IPv4');
  check(getClientIp({ ip: '2001:db8::42', socket: { remoteAddress: '10.0.0.1' } } as any) === '2001:db8::42', 'Preserves pure IPv6 address');
  check(getClientIp({ ip: '', socket: { remoteAddress: '::ffff:127.0.0.1' } } as any) === '127.0.0.1', 'Falls back to normalized socket.remoteAddress when req.ip is empty');
  check(getClientIp({ ip: '  ', socket: {} } as any) === 'unknown', 'Returns unknown when neither req.ip nor socket.remoteAddress is valid');
  check(buildAuditContextFromRequest({ ip: '', socket: {} }).ipAddress === null, 'Audit context maps unknown IP to null');

  // 2. Untrusted proxy (trust proxy = false): spoofed X-Forwarded-For is IGNORED
  const untrustedServer = http.createServer(buildTestApp(false));
  await new Promise<void>((r) => untrustedServer.listen(0, '127.0.0.1', r));
  const untrustedPort = (untrustedServer.address() as { port: number }).port;
  try {
    const r1 = await sendReq(untrustedPort, '/probe', { 'x-forwarded-for': '1.2.3.4' });
    const r2 = await sendReq(untrustedPort, '/probe', { 'x-forwarded-for': '5.6.7.8' });
    const r3 = await sendReq(untrustedPort, '/probe', { 'x-forwarded-for': '9.10.11.12' });
    check(r1.status === 200 && r1.body.clientIp === '127.0.0.1' && r1.body.auditIp === '127.0.0.1', 'trust proxy=false ignores spoofed X-Forwarded-For and matches AuditLog IP', JSON.stringify(r1.body));
    check(r2.status === 200 && r2.body.clientIp === '127.0.0.1', 'Second spoofed X-Forwarded-For shares socket bucket');
    check(r3.status === 429, 'Spoofed X-Forwarded-For CANNOT bypass rate limit when proxy is untrusted', `got ${r3.status}`);
  } finally {
    await new Promise<void>((r) => untrustedServer.close(() => r()));
  }

  // 3. Trusted proxy (trust proxy = 1): two distinct clients behind same proxy get separate buckets & AuditLog IPs
  const trustedServer = http.createServer(buildTestApp(1));
  await new Promise<void>((r) => trustedServer.listen(0, '127.0.0.1', r));
  const trustedPort = (trustedServer.address() as { port: number }).port;
  try {
    const a1 = await sendReq(trustedPort, '/probe', { 'x-forwarded-for': '203.0.113.10' });
    const a2 = await sendReq(trustedPort, '/probe', { 'x-forwarded-for': '203.0.113.10' });
    const a3 = await sendReq(trustedPort, '/probe', { 'x-forwarded-for': '203.0.113.10' });
    const b1 = await sendReq(trustedPort, '/probe', { 'x-forwarded-for': '203.0.113.11' });
    const spoofChain = await sendReq(trustedPort, '/probe', { 'x-forwarded-for': '9.9.9.9, 203.0.113.25' });

    check(a1.status === 200 && a1.body.clientIp === '203.0.113.10' && a1.body.auditIp === '203.0.113.10', 'trust proxy=1 extracts Client A IP consistently for limiter and AuditLog', JSON.stringify(a1.body));
    check(a2.status === 200 && a3.status === 429, 'Client A hits rate limit on 3rd request');
    check(b1.status === 200 && b1.body.clientIp === '203.0.113.11' && b1.body.auditIp === '203.0.113.11', 'Client B behind same proxy is NOT grouped with Client A');
    check(spoofChain.status === 200 && spoofChain.body.clientIp === '203.0.113.25', 'trust proxy=1 takes right-most hop (203.0.113.25), ignoring spoofed left-most IP (9.9.9.9)', JSON.stringify(spoofChain.body));
  } finally {
    await new Promise<void>((r) => trustedServer.close(() => r()));
  }

  // 4. Trusted loopback CIDR string
  const loopbackServer = http.createServer(buildTestApp('loopback'));
  await new Promise<void>((r) => loopbackServer.listen(0, '127.0.0.1', r));
  const loopbackPort = (loopbackServer.address() as { port: number }).port;
  try {
    const v6 = await sendReq(loopbackPort, '/probe', { 'x-forwarded-for': '2001:db8::99' });
    check(v6.status === 200 && v6.body.clientIp === '2001:db8::99' && v6.body.auditIp === '2001:db8::99', 'trust proxy=loopback handles IPv6 client IP accurately', JSON.stringify(v6.body));
  } finally {
    await new Promise<void>((r) => loopbackServer.close(() => r()));
  }

  console.log(`\n📊 REVERSE PROXY CLIENT IP TESTS: ${passed} PASS | 0 FAIL\n`);
}

run().catch((err) => {
  console.error('❌ Client IP test failed:', err?.message || err);
  process.exit(1);
});
