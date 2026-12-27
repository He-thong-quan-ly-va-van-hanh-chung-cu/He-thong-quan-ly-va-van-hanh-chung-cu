// =========================================================================
// KIỂM THỬ KHÓI TRỰC TIẾP VỚI CLOUDINARY CDN THẬT (LIVE SMOKE TESTS)
// Phụ trách: Senior Backend Engineer / Test Infrastructure Reviewer
// Mục tiêu: Cô lập các bài kiểm thử gửi request thật tới Cloudinary CDN,
//           bảo đảm tự dọn dẹp tài nguyên và tuyệt đối không lộ credentials.
// =========================================================================
import assert from 'assert';
import 'dotenv/config';
import { Role } from '@prisma/client';
import { v2 as cloudinary } from 'cloudinary';
import { isCloudinaryConfigured, getCloudinaryConfig } from './media.config';
import { createUploadSignature } from './media.service';

let totalAssertions = 0;

function check(condition: boolean, message: string) {
  assert(condition, message);
  totalAssertions++;
  console.log(`  ✅ [PASS] ${message}`);
}

async function runCloudinaryLiveSmokeTest() {
  console.log('\n======================================================');
  console.log('🌐 BẮT ĐẦU CHẠY KIỂM THỬ TRỰC TIẾP CLOUDINARY (LIVE SMOKE TESTS)');
  console.log('======================================================\n');

  // 1. Kiểm tra cấu hình môi trường trước khi gửi bất kỳ request nào
  if (!isCloudinaryConfigured()) {
    console.log('  ⚠️  [STATUS] Cloudinary Live Smoke Test: BỎ QUA (Chưa cấu hình credentials thật hoặc đang dùng placeholder)');
    console.log('      Vui lòng thiết lập CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET hợp lệ trong .env để chạy live test.');
    process.exit(0);
  }

  const conf = getCloudinaryConfig()!;
  cloudinary.config({
    cloud_name: conf.cloudName,
    api_key: conf.apiKey,
    api_secret: conf.apiSecret,
    secure: true,
  });

  console.log('  ℹ️  [STATUS] Cấu hình hợp lệ. Đang khởi tạo kết nối thực tế tới Cloudinary CDN...');

  let uploadedImagePublicId: string | null = null;
  let uploadedRawPublicId: string | null = null;
  const timestamp = Date.now();
  const liveImagePublicId = `test_smoke_img_${timestamp}`;
  const liveRawPublicId = `test_smoke_doc_${timestamp}.pdf`;

  try {
    // 2. Tạo chữ ký upload thực tế từ Cloudinary SDK (image + raw)
    const sigData = await createUploadSignature(
      { id: 99, role: Role.ADMIN, permissions: ['media.upload_announcements', 'media.upload_documents'] },
      { purpose: 'announcements', resourceType: 'image' }
    );
    check(
      typeof sigData.signature === 'string' && sigData.signature.length > 0,
      '[LIVE] Cấp chữ ký upload thành công từ Cloudinary SDK (image)'
    );

    const rawSigData = await createUploadSignature(
      { id: 99, role: Role.ADMIN, permissions: ['media.upload_announcements', 'media.upload_documents'] },
      { purpose: 'documents', resourceType: 'raw' }
    );
    check(
      typeof rawSigData.signature === 'string' && rawSigData.signature.length > 0,
      '[LIVE] Cấp chữ ký upload thành công từ Cloudinary SDK (raw PDF)'
    );

    // 3. Upload asset ảnh thử nghiệm 1x1 PNG authenticated trong apartment/test
    const testBase64Png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    const imgUploadRes = await cloudinary.uploader.upload(testBase64Png, {
      folder: 'apartment/test',
      public_id: liveImagePublicId,
      overwrite: true,
      resource_type: 'image',
      type: 'authenticated',
    });
    uploadedImagePublicId = imgUploadRes.public_id;

    check(
      imgUploadRes && imgUploadRes.public_id.includes(liveImagePublicId),
      '[LIVE] Upload thực tế ảnh 1x1 PNG (authenticated) lên Cloudinary CDN thành công'
    );
    check(imgUploadRes.format === 'png' && imgUploadRes.bytes > 0, `[LIVE] Định dạng PNG, dung lượng: ${imgUploadRes.bytes} bytes`);

    const imgAdminRes = await cloudinary.api.resource(uploadedImagePublicId, {
      resource_type: 'image',
      type: 'authenticated',
    });
    check(imgAdminRes.resource_type === 'image' && imgAdminRes.type === 'authenticated', '[LIVE] Admin API xác nhận ảnh authenticated');

    // 4. Kiểm tra signed delivery URL hợp lệ (200) vs hết hạn (bị từ chối)
    const nowSec = Math.floor(Date.now() / 1000);
    const validSignedUrl = cloudinary.utils.private_download_url(uploadedImagePublicId, 'png', {
      resource_type: 'image',
      type: 'authenticated',
      expires_at: nowSec + 120,
    });
    const validFetch = await fetch(validSignedUrl);
    check(validFetch.status === 200, `[LIVE] Signed URL còn hạn truy cập thành công (HTTP ${validFetch.status})`);

    const expiredSignedUrl = cloudinary.utils.private_download_url(uploadedImagePublicId, 'png', {
      resource_type: 'image',
      type: 'authenticated',
      expires_at: nowSec - 60,
    });
    const expiredFetch = await fetch(expiredSignedUrl);
    check(
      [400, 401, 403, 404].includes(expiredFetch.status),
      `[LIVE] Signed URL hết hạn bị Cloudinary từ chối (HTTP ${expiredFetch.status})`
    );

    // 5. Upload tài liệu PDF raw tối thiểu (authenticated) trong apartment/test
    const minimalPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8');
    const rawUploadRes: any = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: 'apartment/test',
          public_id: liveRawPublicId,
          overwrite: true,
          resource_type: 'raw',
          type: 'authenticated',
        },
        (err, result) => {
          if (err) reject(err);
          else resolve(result);
        }
      );
      stream.end(minimalPdf);
    });
    uploadedRawPublicId = rawUploadRes.public_id;
    check(
      rawUploadRes && rawUploadRes.resource_type === 'raw' && rawUploadRes.bytes > 0,
      `[LIVE] Upload thực tế raw PDF (authenticated) thành công (${rawUploadRes.bytes} bytes)`
    );

    const rawAdminRes = await cloudinary.api.resource(uploadedRawPublicId!, {
      resource_type: 'raw',
      type: 'authenticated',
    });
    check(rawAdminRes.resource_type === 'raw' && rawAdminRes.type === 'authenticated', '[LIVE] Admin API xác nhận raw PDF authenticated');
  } finally {
    // 6. Luôn luôn dọn dẹp mọi asset thử nghiệm & kiểm chứng destroy idempotent ('not found')
    if (uploadedImagePublicId) {
      try {
        const d1 = await cloudinary.uploader.destroy(uploadedImagePublicId, {
          resource_type: 'image',
          type: 'authenticated',
          invalidate: true,
        });
        check(d1.result === 'ok', '[LIVE] Destroy ảnh thử nghiệm thành công (result: ok)');
        const d2 = await cloudinary.uploader.destroy(uploadedImagePublicId, {
          resource_type: 'image',
          type: 'authenticated',
          invalidate: true,
        });
        check(d2.result === 'not found', '[LIVE] Destroy lặp lại ảnh đã xóa trả về idempotent (not found)');
      } catch (err: any) {
        console.error('  ❌ [ERROR] Lỗi dọn dẹp ảnh thử nghiệm:', err.message || err);
      }
    }
    if (uploadedRawPublicId) {
      try {
        const dr1 = await cloudinary.uploader.destroy(uploadedRawPublicId, {
          resource_type: 'raw',
          type: 'authenticated',
          invalidate: true,
        });
        check(dr1.result === 'ok', '[LIVE] Destroy raw PDF thử nghiệm thành công (result: ok)');
        const dr2 = await cloudinary.uploader.destroy(uploadedRawPublicId, {
          resource_type: 'raw',
          type: 'authenticated',
          invalidate: true,
        });
        check(dr2.result === 'not found', '[LIVE] Destroy lặp lại raw PDF đã xóa trả về idempotent (not found)');
      } catch (err: any) {
        console.error('  ❌ [ERROR] Lỗi dọn dẹp raw PDF thử nghiệm:', err.message || err);
      }
    }
  }

  console.log('\n======================================================');
  console.log(`📊 TỔNG KẾT LIVE TESTS: ${totalAssertions} ĐẠT (PASS) | 0 THẤT BẠI (FAIL)`);
  console.log('======================================================\n');
}

runCloudinaryLiveSmokeTest().catch((err) => {
  console.error('❌ Thất bại trong kiểm thử Cloudinary Live:', err.message || err);
  process.exit(1);
});
