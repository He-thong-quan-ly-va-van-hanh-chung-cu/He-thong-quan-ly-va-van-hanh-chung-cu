// =========================================================================
// SMTP MAILER UNIT TESTS (MOCKED TRANSPORT — NO LIVE CREDENTIALS NEEDED)
// =========================================================================

import assert from 'assert';
import {
  getSmtpConfig,
  isSmtpConfigured,
  sanitizeEmailHeaderValue,
  sendOperationalEmail,
  verifySmtpConnection,
} from './smtp-mailer.service';

let passed = 0;
function check(cond: boolean, name: string) {
  assert(cond, name);
  passed++;
  console.log(`  ✅ [PASS] ${name}`);
}

async function run() {
  console.log('\n📧 SMTP MAILER UNIT TESTS:');

  // 1. Config parsing & placeholder rejection
  check(isSmtpConfigured({}) === false, 'Empty env reports SMTP not configured');
  check(
    isSmtpConfigured({
      SMTP_HOST: 'smtp.example.com',
      SMTP_USER: 'user',
      SMTP_PASS: 'pass',
      SMTP_FROM: 'no-reply@example.com',
    }) === false,
    'Placeholder smtp.example.com rejected'
  );
  const cfg = getSmtpConfig({
    SMTP_HOST: 'smtp.mailprovider.test',
    SMTP_PORT: '465',
    SMTP_USER: 'mailer@building.test',
    SMTP_PASS: 'SuperSecretPw!9',
    SMTP_FROM: 'noreply@building.test',
  });
  check(cfg !== null && cfg.secure === true && cfg.port === 465, 'Valid port 465 config enables TLS secure=true');

  // 2. CRLF header injection blocked
  let crlfBlocked = false;
  try {
    sanitizeEmailHeaderValue('user@test.com\r\nBcc: attacker@evil.com', 'to');
  } catch {
    crlfBlocked = true;
  }
  check(crlfBlocked, 'CRLF injection in recipient email blocked');

  let subjBlocked = false;
  try {
    sanitizeEmailHeaderValue('Invoice\nX-Injected: true', 'subject');
  } catch {
    subjBlocked = true;
  }
  check(subjBlocked, 'LF injection in subject header blocked');

  // 3. Unconfigured skip behavior
  const skipped = await sendOperationalEmail(
    { to: 'resident@building.test', subject: 'Test', text: 'Hello' },
    { env: {} }
  );
  check(skipped.sent === false && skipped.skipped === true, 'Unconfigured SMTP skips cleanly without throwing');

  // 4. Mocked sendMail success
  let captured: any = null;
  const sent = await sendOperationalEmail(
    { to: 'resident@building.test', subject: 'Thong bao hoa don', text: 'Body' },
    {
      env: {
        SMTP_HOST: 'smtp.mailprovider.test',
        SMTP_USER: 'mailer@building.test',
        SMTP_PASS: 'SuperSecretPw!9',
        SMTP_FROM: 'noreply@building.test',
      },
      transporter: {
        async sendMail(msg: any) {
          captured = msg;
          return { messageId: '<msg-1@test>' } as any;
        },
      },
    }
  );
  check(sent.sent === true && sent.messageId === '<msg-1@test>' && captured?.to === 'resident@building.test', 'Mocked sendMail dispatches sanitized payload');

  // 5. Redact SMTP_PASS on verify failure
  const failedVerify = await verifySmtpConnection(
    {
      SMTP_HOST: 'smtp.mailprovider.test',
      SMTP_USER: 'mailer@building.test',
      SMTP_PASS: 'TopSecretSmtpPass42',
      SMTP_FROM: 'noreply@building.test',
    },
    () => ({
      async verify() {
        throw new Error('Auth failed for password TopSecretSmtpPass42');
      },
    })
  );
  check(
    failedVerify.ok === false &&
      failedVerify.status === 'FAILED' &&
      !String(failedVerify.reason).includes('TopSecretSmtpPass42') &&
      String(failedVerify.reason).includes('[REDACTED]'),
    'Failed SMTP verify redacts SMTP_PASS from error reason'
  );

  // 6. Unconfigured verify returns honest BLOCKED status
  const blockedVerify = await verifySmtpConnection({});
  check(blockedVerify.ok === false && blockedVerify.status === 'BLOCKED', 'Missing SMTP creds returns honest BLOCKED status');

  console.log(`\n📊 SMTP MAILER UNIT TESTS: ${passed} PASS | 0 FAIL\n`);
}

run().catch((err) => {
  console.error('❌ SMTP unit test failed:', err?.message || err);
  process.exit(1);
});
