// =========================================================================
// SMTP LIVE VERIFICATION SCRIPT (PROMPT 10/10)
// Honestly reports BLOCKED/CONFIGURED when live SMTP credentials are absent.
// Never fakes a PASS and never prints SMTP_PASS.
// =========================================================================
import 'dotenv/config';
import { isSmtpConfigured, sendOperationalEmail, verifySmtpConnection } from './smtp-mailer.service';

async function main() {
  console.log('\n======================================================');
  console.log('📧 SMTP LIVE VERIFICATION');
  console.log('======================================================\n');

  if (!isSmtpConfigured()) {
    console.log('  ⚠️  [STATUS] BLOCKED / CONFIGURED (no live SMTP credentials configured in environment).');
    console.log('      Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM to execute live verification.');
    process.exit(0);
  }

  const verify = await verifySmtpConnection();
  if (!verify.ok) {
    console.error(`  ❌ [FAIL] SMTP verify failed (${verify.status}): ${verify.reason || 'unknown error'}`);
    process.exit(1);
  }
  console.log('  ✅ [PASS] SMTP TLS/auth connection verified.');

  const recipient = (process.env.SMTP_TEST_RECIPIENT || '').trim();
  if (recipient) {
    const sendRes = await sendOperationalEmail({
      to: recipient,
      subject: '[Smoke Test] Apartment Management System SMTP Verification',
      text: 'This automated message confirms live SMTP delivery.',
    });
    if (!sendRes.sent) {
      console.error(`  ❌ [FAIL] SMTP send failed: ${sendRes.reason || 'unknown error'}`);
      process.exit(1);
    }
    console.log(`  ✅ [PASS] Live test email sent (messageId=${sendRes.messageId || 'ok'}).`);
  } else {
    console.log('  ℹ️  [INFO] SMTP_TEST_RECIPIENT unset; skipped sending live test email.');
  }
}

main().catch((err) => {
  console.error('❌ Unexpected SMTP live test error:', err?.message || err);
  process.exit(1);
});
