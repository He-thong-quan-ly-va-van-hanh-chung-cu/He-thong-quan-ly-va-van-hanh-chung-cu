// =========================================================================
// PROMPT 03 REGRESSION TESTS — REALTIME, UNIFIED TICKETS, QUOTES & EMERGENCY
// =========================================================================

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_SRC = path.join(__dirname, '../src');

function listSourceFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('Prompt 03 — Single Socket.IO Client & Realtime Sync', () => {
  it('P3-RT-01: Chỉ duy nhất web/src/utils/realtimeClient.ts được phép import socket.io-client và gọi io()', () => {
    const files = listSourceFiles(WEB_SRC);
    const importers = [];
    const ioCallers = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes("from 'socket.io-client'") || content.includes('from "socket.io-client"')) {
        importers.push(path.relative(WEB_SRC, file).replace(/\\/g, '/'));
      }
      if (/(?<![A-Za-z0-9_])io\s*\(/.test(content)) {
        ioCallers.push(path.relative(WEB_SRC, file).replace(/\\/g, '/'));
      }
    }

    assert.deepStrictEqual(importers, ['utils/realtimeClient.ts']);
    assert.deepStrictEqual(ioCallers, ['utils/realtimeClient.ts']);
  });

  it('P3-RT-02: RealtimeContext lắng nghe permissions:updated -> refreshProfile() và auth:revoked theo sessionId', () => {
    const ctxSrc = fs.readFileSync(path.join(WEB_SRC, 'contexts/RealtimeContext.tsx'), 'utf8');
    assert(ctxSrc.includes("'permissions:updated'"), 'Phải lắng nghe permissions:updated');
    assert(ctxSrc.includes('refreshProfile()'), 'Phải gọi refreshProfile() khi quyền cập nhật');
    assert(ctxSrc.includes("'auth:revoked'"), 'Phải lắng nghe auth:revoked');
    assert(ctxSrc.includes('revokedSid !== currentSid'), 'Chỉ đăng xuất đúng phiên bị thu hồi');
    assert(ctxSrc.includes("'emergency:alert'"), 'Phải lắng nghe emergency:alert');
    assert(ctxSrc.includes("'emergency:updated'"), 'Phải lắng nghe emergency:updated');
  });

  it('P3-RT-03: App.tsx bọc RealtimeProvider bên trong AuthProvider', () => {
    const appSrc = fs.readFileSync(path.join(WEB_SRC, 'App.tsx'), 'utf8');
    const authIdx = appSrc.indexOf('<AuthProvider>');
    const rtIdx = appSrc.indexOf('<RealtimeProvider>');
    assert(authIdx !== -1 && rtIdx !== -1 && rtIdx > authIdx, 'RealtimeProvider phải nằm bên trong AuthProvider');
  });
});

describe('Prompt 03 — Unified Ticket Workflow (Type A & B), Quotes & CANCELLED', () => {
  it('P3-TK-01: CreateTicketTab hỗ trợ phân loại BUILDING_MAINTENANCE vs PAID_REPAIR và mức ưu tiên', () => {
    const src = fs.readFileSync(path.join(WEB_SRC, 'pages/resident-portal/tickets/CreateTicketTab.tsx'), 'utf8');
    assert(src.includes('BUILDING_MAINTENANCE'));
    assert(src.includes('PAID_REPAIR'));
    assert(src.includes('ticketType'));
    assert(src.includes('priority'));
  });

  it('P3-TK-02: TicketTimelineTab hủy phiếu qua POST /api/tickets/:id/cancel (KHÔNG dùng status: CLOSED)', () => {
    const src = fs.readFileSync(path.join(WEB_SRC, 'pages/resident-portal/tickets/TicketTimelineTab.tsx'), 'utf8');
    assert(src.includes('API_ENDPOINTS.TICKETS.CANCEL('), 'Phải gọi API cancel riêng');
    assert(!src.includes("status: 'CLOSED'"), 'Tuyệt đối không dùng CLOSED để hủy phiếu');
    assert(src.includes('TicketQuotesHistoryPanel'), 'Phải nhúng panel báo giá & lịch sử');
  });

  it('P3-TK-03: TicketQuotesHistoryPanel kiểm soát Maker-Checker và chặn gửi cư dân khi chưa duyệt nội bộ', () => {
    const src = fs.readFileSync(path.join(WEB_SRC, 'components/tickets/TicketQuotesHistoryPanel.tsx'), 'utf8');
    assert(src.includes('API_ENDPOINTS.TICKETS.QUOTE_SUBMIT'));
    assert(src.includes('API_ENDPOINTS.TICKETS.QUOTE_APPROVE'));
    assert(src.includes('API_ENDPOINTS.TICKETS.QUOTE_SEND'));
    assert(src.includes('API_ENDPOINTS.TICKETS.QUOTE_RESPOND'));
    assert(src.includes('activeUser?.id === quote.createdById'), 'Phải chặn người tạo tự duyệt trên UI');
    assert(src.includes('!isApproved'), 'Phải chặn gửi cư dân khi chưa duyệt nội bộ');
    assert(src.includes('isInternal'), 'Phải hỗ trợ ghi chú nội bộ cho nhân sự');
  });
});

describe('Prompt 03 — Emergency SOS & Fire Alarm UI Safety', () => {
  it('P3-EMR-01: ResidentEmergencyPage có 2 nút SOS/FIRE_ALARM tách biệt, disclaimer bắt buộc và tel:114/113/115', () => {
    const src = fs.readFileSync(path.join(WEB_SRC, 'pages/resident-portal/ResidentEmergencyPage.tsx'), 'utf8');
    assert(src.includes("'SOS'"));
    assert(src.includes("'FIRE_ALARM'"));
    assert(src.includes('Idempotency-Key'), 'Phải gửi Idempotency-Key chống tạo cảnh báo trùng');
    assert(src.includes('KHÔNG tự động gọi 114 / 113 / 115'), 'Phải có disclaimer rõ ràng');
    assert(src.includes('href="tel:114"'));
    assert(src.includes('href="tel:113"'));
    assert(src.includes('href="tel:115"'));
  });

  it('P3-EMR-02: EmergencyCenterPage kiểm tra lý do FALSE_ALARM >= 5 ký tự và phân quyền nút thao tác', () => {
    const src = fs.readFileSync(path.join(WEB_SRC, 'pages/EmergencyCenterPage.tsx'), 'utf8');
    assert(src.includes("hasPermission('emergency.acknowledge')"));
    assert(src.includes("hasPermission('emergency.respond')"));
    assert(src.includes("hasPermission('emergency.resolve')"));
    assert(src.includes('FALSE_ALARM'));
    assert(src.includes('trimmed.length < 5'), 'Phải bắt buộc lý do báo nhầm >= 5 ký tự');
    assert(src.includes('setSoundEnabled'), 'Phải hỗ trợ bật/tắt âm báo tùy chọn');
  });

  it('P3-EMR-03: AppRoutes đăng ký /emergency, /resident/emergency và /tickets thống nhất', () => {
    const routesSrc = fs.readFileSync(path.join(WEB_SRC, 'routes/AppRoutes.tsx'), 'utf8');
    assert(routesSrc.includes('path="/emergency"'));
    assert(routesSrc.includes('path="/resident/emergency"'));
    assert(routesSrc.includes('path="/tickets"'));
    assert(routesSrc.includes("'emergency.view'"));
    assert(routesSrc.includes("'quotes.create'"));
  });
});
