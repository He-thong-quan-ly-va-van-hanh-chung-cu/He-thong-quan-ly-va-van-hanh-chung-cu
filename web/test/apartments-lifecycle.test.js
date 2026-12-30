// =========================================================================
// PROMPT 5/10 — APARTMENTS, RESIDENTS, HOUSEHOLDS, VEHICLES & DOCUMENTS
// =========================================================================

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import { API_ENDPOINTS } from '../src/api/endpoints.ts';
import { MENU_ITEMS } from '../src/constants/menu.ts';
import {
  isValidCloudinaryHttpsUrl,
  parseMediaDescriptor,
  validateMediaCandidateFile,
  validateSignaturePayloadForPurpose,
} from '../src/utils/mediaUpload.ts';

describe('Prompt 5/10 — Apartments, Resident Lifecycle, Households, Vehicles & Documents', () => {
  it('P5-01: MENU_ITEMS chứa đủ 6 mục mới của Prompt 5 (tối thiểu 31 mục) với đúng permission', () => {
    assert(MENU_ITEMS.length >= 31);
    const byPath = new Map(MENU_ITEMS.map((m) => [m.path, m]));
    for (const p of ['/rooms', '/households', '/vehicles', '/documents', '/resident/apartment', '/resident/documents']) {
      assert(byPath.has(p), `Thiếu menu item cho ${p}`);
    }
    assert.deepStrictEqual(byPath.get('/households').requiredAnyPermissions, [
      'households.view',
      'households.create',
      'households.approve',
    ]);
    assert.deepStrictEqual(byPath.get('/vehicles').requiredAnyPermissions, [
      'vehicles.view',
      'vehicles.create',
      'vehicles.approve',
      'vehicles.revoke',
    ]);
    assert.deepStrictEqual(byPath.get('/documents').requiredAnyPermissions, [
      'documents.view',
      'documents.manage',
      'documents.publish',
    ]);
    assert.deepStrictEqual(byPath.get('/resident/apartment').roles, ['RESIDENT']);
    assert.deepStrictEqual(byPath.get('/resident/documents').roles, ['RESIDENT']);
  });

  it('P5-02: AppRoutes mount đủ 6 tuyến đường Prompt 5 với guard đúng vai trò/permission', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/routes/AppRoutes.tsx'), 'utf8');
    assert(src.includes('path="/rooms"'));
    assert(src.includes('initialTab="ROOMS"'));
    assert(src.includes('path="/households"'));
    assert(src.includes('path="/vehicles"'));
    assert(src.includes('path="/documents"'));
    assert(src.includes('path="/resident/apartment"'));
    assert(src.includes('path="/resident/documents"'));
  });

  it('P5-03: API_ENDPOINTS đầy đủ contract cho Rooms, Households, Vehicles và Documents', () => {
    assert.strictEqual(API_ENDPOINTS.ROOMS.ARCHIVE(5), '/api/rooms/5/archive');
    assert.strictEqual(API_ENDPOINTS.ROOMS.RESTORE(5), '/api/rooms/5/restore');
    assert.strictEqual(API_ENDPOINTS.AUTH.RESIDENT_DETAIL(7), '/api/apartments/residents/7');
    assert.strictEqual(API_ENDPOINTS.AUTH.RESIDENT_UPDATE(7), '/api/apartments/residents/7');
    assert.strictEqual(API_ENDPOINTS.HOUSEHOLDS.APPROVE(3), '/api/households/3/approve');
    assert.strictEqual(API_ENDPOINTS.HOUSEHOLDS.MOVE_OUT(3), '/api/households/3/move-out');
    assert.strictEqual(API_ENDPOINTS.VEHICLES.APPROVE(9), '/api/vehicles/9/approve');
    assert.strictEqual(API_ENDPOINTS.VEHICLES.REVOKE(9), '/api/vehicles/9/revoke');
    assert.strictEqual(API_ENDPOINTS.DOCUMENTS.PUBLISH(4), '/api/documents/4/publish');
    assert.strictEqual(API_ENDPOINTS.DOCUMENTS.ARCHIVE(4), '/api/documents/4/archive');
    assert.strictEqual(API_ENDPOINTS.DOCUMENTS.DOWNLOAD(4), '/api/documents/4/download');
  });

  it('P5-04: ResidentsPage & các sub-component hỗ trợ lifecycle Phòng (create/archive/restore) & Cư dân (isApproved/isActive/move-out)', () => {
    const pageSrc = fs.readFileSync(path.join(__dirname, '../src/pages/ResidentsPage.tsx'), 'utf8');
    const roomsSrc = fs.readFileSync(path.join(__dirname, '../src/pages/residents/RoomsTabSection.tsx'), 'utf8');
    const resSrc = fs.readFileSync(path.join(__dirname, '../src/pages/residents/ResidentsTabSection.tsx'), 'utf8');
    assert(pageSrc.includes('initialTab'), 'ResidentsPage phải hỗ trợ initialTab');
    assert(pageSrc.includes('hasPermission'), 'ResidentsPage phải dùng permission RBAC');
    assert(pageSrc.includes('API_ENDPOINTS.ROOMS.ARCHIVE'), 'Phải wire archive room');
    assert(pageSrc.includes('API_ENDPOINTS.ROOMS.RESTORE'), 'Phải wire restore room');
    assert(pageSrc.includes('roomId: null'), 'Phải hỗ trợ move-out roomId: null');
    assert(roomsSrc.includes('includeArchived') || pageSrc.includes('includeArchived'), 'Phải hỗ trợ lọc includeArchived');
    assert(resSrc.includes('isActive') || pageSrc.includes('isActive'), 'Phải hỗ trợ lọc isActive');
  });

  it('P5-05: DocumentsPage gọi đúng chữ ký executeDirectSignedUpload và hỗ trợ PDF raw <= 10MB', () => {
    const docSrc = fs.readFileSync(path.join(__dirname, '../src/pages/documents/DocumentsPage.tsx'), 'utf8');
    assert(
      docSrc.includes('executeDirectSignedUpload(selectedFile, {'),
      'DocumentsPage phải truyền file là tham số đầu tiên'
    );
    assert(docSrc.includes('apiClient: axiosClient'), 'DocumentsPage phải truyền apiClient: axiosClient');
    assert(docSrc.includes("purpose: 'documents'"), 'DocumentsPage phải dùng purpose=documents');

    const pdfOk = validateMediaCandidateFile({ name: 'noi-quy.pdf', type: 'application/pdf', size: 2 * 1024 * 1024 });
    assert.strictEqual(pdfOk.isValid, true);
    assert.strictEqual(pdfOk.resourceType, 'raw');
    assert.strictEqual(pdfOk.format, 'pdf');

    const pdfTooBig = validateMediaCandidateFile({ name: 'big.pdf', type: 'application/pdf', size: 11 * 1024 * 1024 });
    assert.strictEqual(pdfTooBig.isValid, false);
    assert.strictEqual(pdfTooBig.errorCode, 'FILE_TOO_LARGE');

    assert.strictEqual(
      validateSignaturePayloadForPurpose({ purpose: 'documents', resourceType: 'raw' }).isValid,
      true
    );
    assert.strictEqual(
      validateSignaturePayloadForPurpose({ purpose: 'tickets', resourceType: 'raw' }).isValid,
      false
    );
    assert.strictEqual(
      isValidCloudinaryHttpsUrl('https://res.cloudinary.com/demo/raw/authenticated/v1/docs/abc.pdf', 'demo'),
      true
    );
    const parsed = parseMediaDescriptor('https://res.cloudinary.com/demo/raw/authenticated/v1/docs/abc.pdf');
    assert.strictEqual(parsed.kind, 'cloudinary');
    assert.strictEqual(parsed.resourceType, 'raw');
    assert.strictEqual(parsed.deliveryType, 'authenticated');
  });

  it('P5-06: BillingManagerPage hiển thị vehicleCount, parkingFee, parkingTariffName và skippedRooms theo đúng response Backend', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/pages/BillingManagerPage.tsx'), 'utf8');
    assert(src.includes('eligibleRooms'), 'Phải đọc eligibleRooms từ backend preview');
    assert(src.includes('skippedRooms'), 'Phải đọc skippedRooms từ backend preview');
    assert(src.includes('vehicleCount'), 'Phải hiển thị số lượng xe');
    assert(src.includes('parkingFee'), 'Phải hiển thị phí gửi xe');
    assert(src.includes('parkingTariffName'), 'Phải hiển thị tên biểu phí gửi xe');
    assert(src.includes('ROOM_ARCHIVED'), 'Phải hiển thị lý do ROOM_ARCHIVED');
  });

  it('P5-07: ResidentApartmentPage không khởi tạo relationship sai enum và dùng API thật cho hộ gia đình/phương tiện', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/pages/resident-portal/ResidentApartmentPage.tsx'), 'utf8');
    assert.strictEqual(src.includes("'FAMILY'"), false, 'Không dùng enum sai FAMILY');
    assert(src.includes('API_ENDPOINTS.HOUSEHOLDS.CREATE'));
    assert(src.includes('API_ENDPOINTS.VEHICLES.CREATE'));
    assert(src.includes('API_ENDPOINTS.ROOMS.DETAIL'));
  });

  it('RAG-W1-01: DocumentsPage hỗ trợ metadata/provenance, khóa INTERNAL_SOP => STAFF_ONLY và hiển thị ingestionStatus', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/pages/documents/DocumentsPage.tsx'), 'utf8');
    assert(src.includes('documentCode'), 'Phải có trường documentCode');
    assert(src.includes('sourceAuthority'), 'Phải có trường sourceAuthority');
    assert(src.includes('sourceReference'), 'Phải có trường sourceReference');
    assert(src.includes('effectiveFrom') && src.includes('effectiveTo'), 'Phải có hiệu lực UTC');
    assert(src.includes('lastReviewedAt'), 'Phải có trường lastReviewedAt');
    assert(src.includes('ingestionStatus'), 'Phải hiển thị huy hiệu ingestionStatus');
    assert(src.includes('MAX_CONTENT_LENGTH = 100000'), 'Phải hiển thị giới hạn 100.000 ký tự');
    assert(src.includes("disabled={isInternalSop}"), 'Phải khóa chọn visibility khi INTERNAL_SOP');
  });
});
