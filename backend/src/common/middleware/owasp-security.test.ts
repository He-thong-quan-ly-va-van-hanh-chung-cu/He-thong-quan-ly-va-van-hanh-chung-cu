// =========================================================================
// OWASP SECURITY HARDENING UNIT TESTS (PROMPT 10/10)
// Verifies:
//   - Security HTTP headers (CSP, X-Frame-Options, Referrer-Policy, nosniff, no X-Powered-By)
//   - Prototype pollution rejection (400) & zero Object.prototype taint
//   - SSRF host/IP/protocol blocking on BuildingConfig.logoUrl
//   - JWT alg:none & tampered signature rejection
//   - CSV formula injection neutralization regression
// =========================================================================

import http from 'http';
import jwt from 'jsonwebtoken';
import { createExpressApp, io } from '../../main';
import { neutralizeCsvFormula } from '../../modules/reports/export-csv';
import { validateBuildingConfigInput } from '../../modules/settings/settings.service';
import { getJwtSecret } from './auth';

let passed = 0;
let failed = 0;

function check(cond: boolean, name: string, detail?: string) {
  if (cond) {
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${name}${detail ? ` -> ${detail}` : ''}`);
    failed++;
  }
}

function sendRawRequest(
  port: number,
  method: string,
  path: string,
  rawBody?: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          ...(rawBody !== undefined ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(rawBody) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        );
      }
    );
    req.on('error', reject);
    if (rawBody !== undefined) req.write(rawBody);
    req.end();
  });
}

async function run() {
  console.log('\n🛡️ OWASP SECURITY HARDENING UNIT TESTS:');
  const app = createExpressApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };

  try {
    // 1. Security HTTP headers
    const health = await sendRawRequest(addr.port, 'GET', '/health');
    check(health.status === 200, 'Health endpoint responds 200');
    check(health.headers['x-powered-by'] === undefined, 'X-Powered-By header is disabled');
    check(health.headers['x-frame-options'] === 'DENY', 'X-Frame-Options is DENY', String(health.headers['x-frame-options']));
    check(health.headers['x-content-type-options'] === 'nosniff', 'X-Content-Type-Options is nosniff');
    check(health.headers['referrer-policy'] === 'no-referrer', 'Referrer-Policy is no-referrer', String(health.headers['referrer-policy']));
    check(
      typeof health.headers['content-security-policy'] === 'string' &&
        health.headers['content-security-policy'].includes("default-src 'none'") &&
        health.headers['content-security-policy'].includes("frame-ancestors 'none'"),
      'CSP enforces default-src none & frame-ancestors none',
      String(health.headers['content-security-policy'])
    );

    // 2. Prototype pollution blocked with HTTP 400
    const pp1 = await sendRawRequest(addr.port, 'POST', '/api/auth/login', '{"__proto__":{"isAdmin":true},"identifier":"x","password":"y"}');
    check(pp1.status === 400, 'Top-level __proto__ JSON payload rejected with 400', `got ${pp1.status}`);
    check(({} as any).isAdmin === undefined, 'Object.prototype was NOT polluted by __proto__ payload');

    const pp2 = await sendRawRequest(addr.port, 'POST', '/api/auth/login', '{"nested":{"constructor":{"prototype":{"polluted":true}}}}');
    check(pp2.status === 400, 'Nested constructor.prototype payload rejected with 400', `got ${pp2.status}`);
    check(({} as any).polluted === undefined, 'Object.prototype was NOT polluted by constructor.prototype');

    const pp3 = await sendRawRequest(addr.port, 'GET', '/api/rooms?__proto__[x]=1');
    check(pp3.status === 400, 'Query string __proto__ payload rejected with 400', `got ${pp3.status}`);

    // 3. JWT alg:none and tampered signature rejected with 401
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ id: 1, role: 'ADMIN', sid: 'fake' })).toString('base64url');
    const algNoneToken = `${header}.${payload}.`;
    const rNone = await sendRawRequest(addr.port, 'GET', '/api/auth/me', undefined, {
      Authorization: `Bearer ${algNoneToken}`,
    });
    check(rNone.status === 401, 'JWT alg:none token rejected with 401', `got ${rNone.status}`);

    const validSigned = jwt.sign({ id: 1, role: 'ADMIN', sid: 'test' }, getJwtSecret(), { algorithm: 'HS256', expiresIn: '5m' });
    const tampered = `${validSigned.slice(0, -4)}XXXX`;
    const rTamper = await sendRawRequest(addr.port, 'GET', '/api/auth/me', undefined, {
      Authorization: `Bearer ${tampered}`,
    });
    check(rTamper.status === 401, 'Tampered HS256 JWT rejected with 401', `got ${rTamper.status}`);

    // 4. SSRF protection on BuildingConfig.logoUrl
    const blockedUrls = [
      'http://169.254.169.254/latest/meta-data/',
      'http://127.0.0.1:5432/logo.png',
      'http://localhost:6379/logo.png',
      'http://10.0.0.1/logo.png',
      'http://172.16.0.1/logo.png',
      'http://192.168.1.10/logo.png',
      'http://0.0.0.0/logo.png',
      'http://[::1]/logo.png',
      'http://[fe80::1]/logo.png',
      'http://[fc00::1]/logo.png',
      'http://internal.local/logo.png',
      'http://metadata.internal/logo.png',
      'javascript:alert(1)',
      'https://user:pass@example.com/logo.png',
    ];
    for (const bad of blockedUrls) {
      const res = validateBuildingConfigInput({ logoUrl: bad });
      check(!res.isValid, `SSRF logoUrl blocked: ${bad}`);
    }
    const okLogo = validateBuildingConfigInput({ logoUrl: 'https://res.cloudinary.com/demo/image/upload/logo.png' });
    check(okLogo.isValid === true, 'Valid public HTTPS Cloudinary logoUrl accepted');

    // 5. CSV formula injection regression
    const neutralized = neutralizeCsvFormula('=cmd|\'/C calc\'!A0');
    check(neutralized.startsWith("'="), 'CSV formula injection neutralized with leading quote', neutralized);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => io.close(() => resolve()));
  }

  console.log(`\n📊 OWASP SECURITY TESTS: ${passed} PASS | ${failed} FAIL\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('OWASP test crashed:', err);
  process.exit(1);
});
