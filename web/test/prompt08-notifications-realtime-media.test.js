import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webSrc = path.resolve(__dirname, '../src');

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test('P8-WEB-1: Strictly ONE Socket.IO client singleton exists in web/src (realtimeClient.ts)', () => {
  const files = walkFiles(webSrc);
  const ioImports = [];
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    if (content.includes("from 'socket.io-client'") || content.includes('from "socket.io-client"')) {
      ioImports.push(path.relative(webSrc, f).replace(/\\/g, '/'));
    }
  }
  assert.deepEqual(ioImports, ['utils/realtimeClient.ts']);

  const rtClient = fs.readFileSync(path.join(webSrc, 'utils/realtimeClient.ts'), 'utf8');
  assert.ok(rtClient.includes("'notification:read'"));
  assert.ok(rtClient.includes("'notification:read-all'"));
  assert.ok(rtClient.includes("'notification:updated'"));
});

test('P8-WEB-2: useActivityNotifications uses PostgreSQL server state, NOT localStorage source of truth', () => {
  const hook = fs.readFileSync(path.join(webSrc, 'utils/useActivityNotifications.ts'), 'utf8');
  assert.ok(hook.includes('API_ENDPOINTS.NOTIFICATIONS.UNREAD_COUNT'));
  assert.ok(hook.includes('API_ENDPOINTS.NOTIFICATIONS.MARK_READ'));
  assert.ok(hook.includes('API_ENDPOINTS.NOTIFICATIONS.ACTIVITY_MARK_READ'));
  assert.ok(hook.includes('API_ENDPOINTS.NOTIFICATIONS.ACTIVITY_READ_ALL'));
  assert.ok(hook.includes('API_ENDPOINTS.NOTIFICATIONS.ACTIVITY_IMPORT_READ_STATE'));
  assert.ok(hook.includes('localStorage.removeItem(key)'));
  assert.ok(!hook.includes('localStorage.setItem('));
  assert.ok(hook.includes("subscribeRealtimeEvent('notification:read'"));
  assert.ok(hook.includes("subscribeRealtimeEvent('notification:read-all'"));
  assert.ok(hook.includes("subscribeRealtimeEvent('connect'"));
});

test('P8-WEB-3: Notification Center, Technician & Resident pages support server read state, priority & realtime sync', () => {
  const center = fs.readFileSync(path.join(webSrc, 'pages/NotificationsCenterPage.tsx'), 'utf8');
  assert.ok(center.includes('isSafeInternalTargetPath'));
  assert.ok(center.includes('getNotificationPriorityMeta'));
  assert.ok(center.includes('readFilter'));
  assert.ok(center.includes('priorityFilter'));
  assert.ok(center.includes('Đi tới'));
  assert.ok(center.includes('navigate(selectedItem.targetPath)'));

  const tech = fs.readFileSync(path.join(webSrc, 'pages/TechnicianNotificationsPage.tsx'), 'utf8');
  assert.ok(tech.includes("subscribeRealtimeEvent('notification:new'"));
  assert.ok(tech.includes("subscribeRealtimeEvent('notification:read'"));
  assert.ok(tech.includes('API_ENDPOINTS.NOTIFICATIONS.MARK_READ'));
  assert.ok(tech.includes('API_ENDPOINTS.NOTIFICATIONS.READ_ALL'));

  const resPage = fs.readFileSync(path.join(webSrc, 'pages/resident-portal/ResidentNotificationsPage.tsx'), 'utf8');
  assert.ok(resPage.includes('useResidentNotificationSocket'));
  assert.ok(resPage.includes("subscribeRealtimeEvent('notification:read'"));
  assert.ok(resPage.includes('API_ENDPOINTS.NOTIFICATIONS.MARK_READ'));
  assert.ok(resPage.includes('API_ENDPOINTS.NOTIFICATIONS.READ_ALL'));
});

test('P8-WEB-4: AnnouncementsPage sends structured targetScope instead of TECHNICIAN magic string', () => {
  const ann = fs.readFileSync(path.join(webSrc, 'pages/AnnouncementsPage.tsx'), 'utf8');
  assert.ok(ann.includes("params.append('view', 'managed')"));
  assert.ok(ann.includes("targetScope: 'DEPARTMENT'"));
  assert.ok(ann.includes("targetDepartment: 'TECHNICAL'"));
  assert.ok(ann.includes("targetScope: 'BUILDING'"));
});

test('P8-WEB-5: activityNotifications pure helpers validate safe deep links & priority metadata', async () => {
  const mod = await import('../src/utils/activityNotifications.ts');
  assert.equal(mod.isSafeInternalTargetPath('/contracts'), true);
  assert.equal(mod.isSafeInternalTargetPath('/tickets/dispatch?id=1'), true);
  assert.equal(mod.isSafeInternalTargetPath('javascript:alert(1)'), false);
  assert.equal(mod.isSafeInternalTargetPath('https://evil.example'), false);
  assert.equal(mod.isSafeInternalTargetPath('//evil.example'), false);
  assert.equal(mod.isSafeInternalTargetPath('/contracts/../admin'), false);
  assert.equal(mod.getNotificationPriorityMeta('URGENT').label, 'Khẩn cấp');
  assert.equal(mod.getNotificationPriorityMeta('HIGH').label, 'Cao');
  assert.equal(mod.isActivityItemUnread({ id: 'n1', createdAt: new Date().toISOString(), isRead: true }, 1, mod.createDefaultReadState()), false);
  assert.equal(mod.isActivityItemUnread({ id: 'n2', createdAt: '2020-01-01T00:00:00Z', isRead: false }, 1, mod.createDefaultReadState()), true);
});

test('P8-WEB-6: SecureMediaViewer renders raw PDF download card & signedUpload forwards allowed_formats', () => {
  const viewer = fs.readFileSync(path.join(webSrc, 'components/common/SecureMediaViewer.tsx'), 'utf8');
  assert.ok(viewer.includes("if (resourceType === 'raw')"));
  assert.ok(viewer.includes('noopener noreferrer'));

  const signed = fs.readFileSync(path.join(webSrc, 'utils/media/signedUpload.ts'), 'utf8');
  assert.ok(signed.includes("formData.append('allowed_formats'"));
});
