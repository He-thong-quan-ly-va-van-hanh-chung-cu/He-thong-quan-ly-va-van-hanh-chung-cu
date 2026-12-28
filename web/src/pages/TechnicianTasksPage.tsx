// =========================================================================
// TRANG KHÔNG GIAN LÀM VIỆC CỦA THỢ KỸ THUẬT (TECHNICIAN TASKS WORKSPACE)
// Phụ trách: Thành viên Oanh (Senior Full-Stack & UI/UX Integration Engineer)
// Định hướng thiết kế: Civic Clarity + Warm Modern (Dễ tiếp cận, thân thiện mọi lứa tuổi)
// Tuân thủ WCAG 2.2 AA, Touch target >= 44px, Nhãn tiếng Việt rõ ràng, Chống Race Condition
// =========================================================================

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import axiosClient from '../api/axiosClient';
import { API_ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../contexts/AuthContext';
import { getStoredUser, StoredUser, ApiEnvelope } from '../utils/auth';
import {
  validateTechnicianTransition,
  validateMaterialsInput,
} from '../utils/technicianTaskValidation';
import {
  ConfirmedMediaAsset,
  MediaResourceType,
  MediaWorkflowStageError,
  PendingMediaConfirm,
  UploadStage,
  executeDirectSignedUpload,
  formatMediaWorkflowError,
  validateMediaCandidateFile,
} from '../utils/mediaUpload';
import {
  AlertBanner,
  EmptyState,
  ErrorState,
  LoadingSpinner,
  PageHeader,
  Pagination,
} from '../components/common';
import {
  ApiErrorShape,
  PaginationMeta,
  PreviewMediaState,
  StatusFilterType,
  TaskOverviewStats,
  TechnicianTicketItem,
  TicketStatusType,
} from './technician-tasks/types';
import { TechnicianTaskCard } from './technician-tasks/TechnicianTaskCard';
import {
  AcceptTaskModal,
  CompleteTaskModal,
  MaterialsModal,
  MediaPreviewModal,
  TicketDetailModal,
} from './technician-tasks/TechnicianTaskModals';
import { TechnicianFilterBar } from './technician-tasks/TechnicianFilterBar';

export * from './technician-tasks/types';

// -------------------------------------------------------------------------
// COMPONENT CHÍNH: TechnicianTasksPage
// -------------------------------------------------------------------------

export const TechnicianTasksPage: React.FC = () => {
  const isMountedRef = useRef<boolean>(true);
  const fetchSeqRef = useRef<number>(0);
  const statsSeqRef = useRef<number>(0);

  // Thông tin kỹ thuật viên đang đăng nhập
  const { hasPermission } = useAuth();
  const currentUser: StoredUser | null = useMemo(() => getStoredUser(), []);
  const canViewMaintenance = hasPermission('maintenance.view');
  const canViewAssets = hasPermission('assets.view');
  const canViewInventory = hasPermission('inventory.view');
  const canViewMeters = hasPermission('meters.view') || hasPermission('meters.read');

  const [techOps, setTechOps] = useState({
    workOrders: 0,
    pmRuns: 0,
    assets: 0,
    lowStock: 0,
  });

  useEffect(() => {
    let active = true;
    const tasks: Array<{ key: 'wo' | 'pm' | 'assets' | 'inv'; promise: Promise<unknown> }> = [];
    if (canViewMaintenance) {
      tasks.push({ key: 'wo', promise: axiosClient.get(`${API_ENDPOINTS.MAINTENANCE.WORK_ORDERS}?limit=1`) });
      tasks.push({ key: 'pm', promise: axiosClient.get(`${API_ENDPOINTS.MAINTENANCE.RUNS}?limit=1`) });
    }
    if (canViewAssets) {
      tasks.push({ key: 'assets', promise: axiosClient.get(`${API_ENDPOINTS.ASSETS.LIST}?limit=1`) });
    }
    if (canViewInventory) {
      tasks.push({ key: 'inv', promise: axiosClient.get(`${API_ENDPOINTS.INVENTORY.ITEMS}?lowStockOnly=true&limit=1`) });
    }
    if (tasks.length === 0) return;

    Promise.allSettled(tasks.map((t) => t.promise)).then((settled) => {
      if (!active) return;
      setTechOps((prev) => {
        const next = { ...prev };
        settled.forEach((res, idx) => {
          if (res.status !== 'fulfilled') return;
          const env = res.value as ApiEnvelope<unknown[]>;
          const total = env?.pagination?.total ?? (Array.isArray(env?.data) ? env.data.length : 0);
          const key = tasks[idx].key;
          if (key === 'wo') next.workOrders = total;
          else if (key === 'pm') next.pmRuns = total;
          else if (key === 'assets') next.assets = total;
          else if (key === 'inv') next.lowStock = total;
        });
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, [canViewAssets, canViewInventory, canViewMaintenance]);

  // Danh sách công việc và phân trang
  const [tickets, setTickets] = useState<TechnicianTicketItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [tableError, setTableError] = useState<string>('');

  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 8,
    total: 0,
    totalPages: 1,
  });

  // Bộ lọc tìm kiếm và trạng thái
  const [statusFilter, setStatusFilter] = useState<StatusFilterType>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');

  // Thống kê tổng quan KPI (Civic Clarity)
  const [stats, setStats] = useState<TaskOverviewStats>({
    total: 0,
    assigned: 0,
    inProgress: 0,
    completed: 0,
    closed: 0,
  });

  // State các Modal tương tác
  const [acceptingTicket, setAcceptingTicket] = useState<TechnicianTicketItem | null>(null);
  const [acceptSubmitting, setAcceptSubmitting] = useState<boolean>(false);
  const [acceptError, setAcceptError] = useState<string>('');

  const [materialsTicket, setMaterialsTicket] = useState<TechnicianTicketItem | null>(null);
  const [materialsInput, setMaterialsInput] = useState<string>('');
  const [materialsSubmitting, setMaterialsSubmitting] = useState<boolean>(false);
  const [materialsError, setMaterialsError] = useState<string>('');

  const [completingTicket, setCompletingTicket] = useState<TechnicianTicketItem | null>(null);
  const [completingMaterials, setCompletingMaterials] = useState<string>('');
  const [completeSubmitting, setCompleteSubmitting] = useState<boolean>(false);
  const [completeError, setCompleteError] = useState<string>('');

  // State Direct Signed Upload Cloudinary cho Modal hoàn thành
  const [uploadStage, setUploadStage] = useState<UploadStage>('idle');
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadError, setUploadError] = useState<string>('');
  const [selectedMediaFile, setSelectedMediaFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string>('');
  const [localPreviewType, setLocalPreviewType] = useState<MediaResourceType>('image');
  const [confirmedUploadAsset, setConfirmedUploadAsset] = useState<ConfirmedMediaAsset | null>(null);
  const [pendingUploadConfirm, setPendingUploadConfirm] = useState<PendingMediaConfirm | null>(null);
  const pendingConfirmRef = useRef<PendingMediaConfirm | null>(null);
  const uploadAbortControllerRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [viewingDetailTicket, setViewingDetailTicket] = useState<TechnicianTicketItem | null>(null);
  const [previewMedia, setPreviewMedia] = useState<PreviewMediaState | null>(null);

  // Thông báo toast phản hồi toàn cục
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Dọn dẹp mount ref và hủy upload dở dang nếu component unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      uploadAbortControllerRef.current?.abort();
      uploadAbortControllerRef.current = null;
    };
  }, []);

  // Thu hồi object URL tạm khi thay đổi hoặc unmount
  useEffect(() => {
    return () => {
      if (localPreviewUrl) {
        URL.revokeObjectURL(localPreviewUrl);
      }
    };
  }, [localPreviewUrl]);

  // Tự động tắt Toast sau 5 giây
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => {
      if (isMountedRef.current) setToast(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Debounce tìm kiếm 350ms
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 350);
    return () => clearTimeout(handler);
  }, [searchInput]);

  // Tiện ích trích xuất lỗi an toàn
  const parseErrorMessage = (err: unknown, fallback: string): string => {
    if (typeof err === 'object' && err !== null) {
      const apiErr = err as ApiErrorShape;
      if (typeof apiErr.message === 'string' && apiErr.message.trim()) {
        return apiErr.message;
      }
    }
    return fallback;
  };

  // -------------------------------------------------------------------------
  // API: NẠP THỐNG KÊ TỔNG QUAN (KPI COUNTERS)
  // -------------------------------------------------------------------------
  const fetchOverviewStats = useCallback(async () => {
    const seq = ++statsSeqRef.current;

    try {
      // Gọi song song các trạng thái để có con số chính xác
      const [assignedRes, inProgressRes, completedRes, closedRes] = await Promise.all([
        axiosClient.get(`${API_ENDPOINTS.TICKETS.TECHNICIAN_TICKETS}?status=ASSIGNED&limit=1`) as Promise<ApiEnvelope<TechnicianTicketItem[]>>,
        axiosClient.get(`${API_ENDPOINTS.TICKETS.TECHNICIAN_TICKETS}?status=IN_PROGRESS&limit=1`) as Promise<ApiEnvelope<TechnicianTicketItem[]>>,
        axiosClient.get(`${API_ENDPOINTS.TICKETS.TECHNICIAN_TICKETS}?status=COMPLETED&limit=1`) as Promise<ApiEnvelope<TechnicianTicketItem[]>>,
        axiosClient.get(`${API_ENDPOINTS.TICKETS.TECHNICIAN_TICKETS}?status=CLOSED&limit=1`) as Promise<ApiEnvelope<TechnicianTicketItem[]>>,
      ]);

      if (seq === statsSeqRef.current && isMountedRef.current) {
        const assignedCount = assignedRes?.pagination?.total ?? 0;
        const inProgressCount = inProgressRes?.pagination?.total ?? 0;
        const completedCount = completedRes?.pagination?.total ?? 0;
        const closedCount = closedRes?.pagination?.total ?? 0;
        const totalCount = assignedCount + inProgressCount + completedCount + closedCount;

        setStats({
          total: totalCount,
          assigned: assignedCount,
          inProgress: inProgressCount,
          completed: completedCount,
          closed: closedCount,
        });
      }
    } catch {
      // Thống kê phụ, không chặn giao diện chính nếu có lỗi mạng cục bộ
    }
  }, []);

  // -------------------------------------------------------------------------
  // API: NẠP DANH SÁCH CÔNG VIỆC THEO BỘ LỌC VÀ PHÂN TRANG (CHỐNG RACE CONDITION)
  // -------------------------------------------------------------------------
  const fetchTickets = useCallback(
    async (pageToLoad: number = 1) => {
      const seq = ++fetchSeqRef.current;
      setLoading(true);
      setTableError('');

      try {
        const params = new URLSearchParams();
        params.append('page', String(pageToLoad));
        params.append('limit', String(pagination.limit));

        if (statusFilter !== 'ALL') {
          params.append('status', statusFilter);
        }
        if (categoryFilter.trim()) {
          params.append('category', categoryFilter.trim());
        }
        if (debouncedSearch.trim()) {
          params.append('search', debouncedSearch.trim());
        }

        const url = `${API_ENDPOINTS.TICKETS.TECHNICIAN_TICKETS}?${params.toString()}`;
        const res = (await axiosClient.get(url)) as unknown as ApiEnvelope<TechnicianTicketItem[]>;

        if (seq === fetchSeqRef.current && isMountedRef.current) {
          if (res && res.success && Array.isArray(res.data)) {
            const nextTotalPages = res.pagination ? Math.max(1, res.pagination.totalPages) : 1;
            const nextTotal = res.pagination?.total ?? res.data.length;
            if (res.data.length === 0 && pageToLoad > 1 && nextTotal > 0 && pageToLoad > nextTotalPages) {
              void fetchTickets(nextTotalPages);
              return;
            }
            setTickets(res.data);
            if (res.pagination) {
              setPagination({
                page: res.pagination.page,
                limit: res.pagination.limit,
                total: res.pagination.total,
                totalPages: nextTotalPages,
              });
            }
          } else {
            setTickets([]);
            setTableError(res?.message || 'Không thể tải danh sách công việc.');
          }
        }
      } catch (err: unknown) {
        if (seq === fetchSeqRef.current && isMountedRef.current) {
          setTickets([]);
          setTableError(parseErrorMessage(err, 'Lỗi kết nối máy chủ khi lấy danh sách nhiệm vụ.'));
        }
      } finally {
        if (seq === fetchSeqRef.current && isMountedRef.current) {
          setLoading(false);
        }
      }
    },
    [pagination.limit, statusFilter, categoryFilter, debouncedSearch]
  );

  // Kích hoạt nạp danh sách khi bộ lọc thay đổi; thống kê tổng quan chỉ tải khi mount
  useEffect(() => {
    fetchTickets(1);
  }, [fetchTickets]);

  useEffect(() => {
    fetchOverviewStats();
  }, [fetchOverviewStats]);

  // -------------------------------------------------------------------------
  // HÀNH ĐỘNG 1: THỢ NHẬN VIỆC (ASSIGNED -> IN_PROGRESS)
  // -------------------------------------------------------------------------
  const confirmAcceptTask = async () => {
    if (!acceptingTicket || acceptSubmitting) return;

    // Kiểm tra tính hợp lệ trước khi gọi API (Client-side Preflight Guard)
    const check = validateTechnicianTransition(acceptingTicket.status, 'IN_PROGRESS');
    if (!check.allowed) {
      setAcceptError(check.reason || 'Bước chuyển trạng thái không hợp lệ.');
      return;
    }

    setAcceptSubmitting(true);
    setAcceptError('');

    try {
      const url = API_ENDPOINTS.TICKETS.UPDATE_STATUS(acceptingTicket.id);
      await axiosClient.put(url, { status: 'IN_PROGRESS' });

      if (!isMountedRef.current) return;
      setToast({
        type: 'success',
        message: `Đã nhận việc thành công! Sự cố #${acceptingTicket.id} chuyển sang trạng thái Đang sửa chữa.`,
      });
      setAcceptingTicket(null);
      fetchTickets(pagination.page);
      fetchOverviewStats();
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setAcceptError(parseErrorMessage(err, 'Không thể nhận việc. Vui lòng thử lại sau.'));
    } finally {
      if (isMountedRef.current) {
        setAcceptSubmitting(false);
      }
    }
  };

  // -------------------------------------------------------------------------
  // HÀNH ĐỘNG 2: THỢ KÊ KHAI VẬT TƯ THAY THẾ
  // -------------------------------------------------------------------------
  const openMaterialsModal = (ticket: TechnicianTicketItem) => {
    setMaterialsTicket(ticket);
    setMaterialsInput(ticket.materials || '');
    setMaterialsError('');
  };

  const confirmSaveMaterials = async () => {
    if (!materialsTicket || materialsSubmitting) return;

    // Thẩm định danh mục vật tư
    const valResult = validateMaterialsInput(materialsInput);
    if (!valResult.isValid) {
      setMaterialsError(valResult.error || 'Danh mục vật tư không hợp lệ.');
      return;
    }

    setMaterialsSubmitting(true);
    setMaterialsError('');

    try {
      const url = API_ENDPOINTS.TICKETS.SUBMIT_MATERIALS(materialsTicket.id);
      await axiosClient.post(url, { materials: valResult.sanitized! });

      if (!isMountedRef.current) return;
      setToast({
        type: 'success',
        message: `Đã cập nhật danh mục vật tư thay thế cho phiếu #${materialsTicket.id}.`,
      });
      setMaterialsTicket(null);
      fetchTickets(pagination.page);
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setMaterialsError(parseErrorMessage(err, 'Lỗi khi lưu danh mục vật tư thay thế.'));
    } finally {
      if (isMountedRef.current) {
        setMaterialsSubmitting(false);
      }
    }
  };

  // -------------------------------------------------------------------------
  // HÀNH ĐỘNG 3: BÁO HOÀN THÀNH SỬA CHỮA (IN_PROGRESS -> COMPLETED + DIRECT SIGNED UPLOAD)
  // -------------------------------------------------------------------------
  const resetSignedUploadState = useCallback(() => {
    uploadAbortControllerRef.current?.abort();
    uploadAbortControllerRef.current = null;
    pendingConfirmRef.current = null;
    setUploadStage('idle');
    setUploadProgress(0);
    setUploadError('');
    setSelectedMediaFile(null);
    setLocalPreviewUrl('');
    setLocalPreviewType('image');
    setConfirmedUploadAsset(null);
    setPendingUploadConfirm(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const closeCompleteModal = useCallback(() => {
    if (completeSubmitting) return;
    resetSignedUploadState();
    setCompletingTicket(null);
    setCompleteError('');
  }, [completeSubmitting, resetSignedUploadState]);

  const startSignedUploadForFile = useCallback(
    async (file: File, ticketId: number, existingPending: PendingMediaConfirm | null = null) => {
      uploadAbortControllerRef.current?.abort();
      const controller = new AbortController();
      uploadAbortControllerRef.current = controller;

      const reusablePending =
        existingPending && existingPending.ticketId === ticketId ? existingPending : null;
      pendingConfirmRef.current = reusablePending;
      setPendingUploadConfirm(reusablePending);
      setUploadError('');
      setCompleteError('');
      setConfirmedUploadAsset(null);
      setUploadProgress(reusablePending ? 100 : 0);

      try {
        const confirmed = await executeDirectSignedUpload(file, {
          purpose: 'materials',
          ticketId,
          signal: controller.signal,
          pendingConfirm: reusablePending,
          onPendingConfirm: (pending) => {
            if (!isMountedRef.current) return;
            pendingConfirmRef.current = pending;
            setPendingUploadConfirm(pending);
          },
          apiClient: axiosClient,
          endpoints: API_ENDPOINTS.MEDIA,
          onStageChange: (stage) => {
            if (isMountedRef.current && !controller.signal.aborted) {
              setUploadStage(stage);
            }
          },
          onProgress: (pct) => {
            if (isMountedRef.current && !controller.signal.aborted) {
              setUploadProgress(pct);
            }
          },
        });

        if (!isMountedRef.current || controller.signal.aborted) return;
        pendingConfirmRef.current = null;
        setPendingUploadConfirm(null);
        setConfirmedUploadAsset(confirmed);
        setUploadStage('confirmed');
        setUploadProgress(100);
      } catch (err: unknown) {
        if (!isMountedRef.current) return;
        const nextPending =
          err instanceof MediaWorkflowStageError && err.retryableConfirm && err.pendingConfirm
            ? err.pendingConfirm
            : null;
        pendingConfirmRef.current = nextPending;
        setPendingUploadConfirm(nextPending);
        if (controller.signal.aborted) {
          if (nextPending) {
            setUploadStage('error');
            setUploadError(
              formatMediaWorkflowError(
                err,
                'Đã dừng chờ xác nhận tệp trên trình duyệt (máy chủ không tự động hoàn tác). Bạn có thể thử xác nhận lại hoặc xóa tệp.'
              )
            );
          } else {
            setUploadStage('idle');
            setUploadProgress(0);
          }
          return;
        }
        setUploadStage('error');
        setUploadError(
          formatMediaWorkflowError(
            err,
            'Tải lên hoặc xác nhận tệp nghiệm thu thất bại. Vui lòng thử lại hoặc xóa tệp.'
          )
        );
      } finally {
        if (uploadAbortControllerRef.current === controller) {
          uploadAbortControllerRef.current = null;
        }
      }
    },
    []
  );

  const handleMediaFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file || !completingTicket) return;

    uploadAbortControllerRef.current?.abort();
    uploadAbortControllerRef.current = null;
    pendingConfirmRef.current = null;
    setPendingUploadConfirm(null);
    setConfirmedUploadAsset(null);
    setUploadProgress(0);
    setCompleteError('');

    const validation = validateMediaCandidateFile(file);
    if (!validation.isValid || !validation.resourceType) {
      setSelectedMediaFile(file);
      setLocalPreviewUrl('');
      setUploadStage('error');
      setUploadError(validation.error || 'Tệp được chọn không hợp lệ.');
      return;
    }

    const previewObjectUrl = URL.createObjectURL(file);
    setSelectedMediaFile(file);
    setLocalPreviewType(validation.resourceType);
    setLocalPreviewUrl(previewObjectUrl);
    void startSignedUploadForFile(file, completingTicket.id, null);
  };

  const handleCancelUpload = () => {
    resetSignedUploadState();
  };

  const handleRetryUpload = () => {
    if (!completingTicket || !selectedMediaFile) return;
    const validation = validateMediaCandidateFile(selectedMediaFile);
    if (!validation.isValid) {
      pendingConfirmRef.current = null;
      setPendingUploadConfirm(null);
      setUploadStage('error');
      setUploadError(validation.error || 'Tệp không hợp lệ.');
      return;
    }
    const existingPending =
      pendingConfirmRef.current?.ticketId === completingTicket.id ? pendingConfirmRef.current : null;
    void startSignedUploadForFile(selectedMediaFile, completingTicket.id, existingPending);
  };

  // Đóng các modal bằng phím Escape (dọn dẹp an toàn nếu đang upload)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (previewMedia) {
        setPreviewMedia(null);
      } else if (viewingDetailTicket) {
        setViewingDetailTicket(null);
      } else if (completingTicket && !completeSubmitting) {
        closeCompleteModal();
      } else if (materialsTicket && !materialsSubmitting) {
        setMaterialsTicket(null);
      } else if (acceptingTicket && !acceptSubmitting) {
        setAcceptingTicket(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    previewMedia,
    viewingDetailTicket,
    completingTicket,
    completeSubmitting,
    closeCompleteModal,
    materialsTicket,
    materialsSubmitting,
    acceptingTicket,
    acceptSubmitting,
  ]);

  const openCompleteModal = (ticket: TechnicianTicketItem) => {
    resetSignedUploadState();
    setCompletingTicket(ticket);
    setCompletingMaterials(ticket.materials || '');
    setCompleteError('');
  };

  const isUploadInProgress =
    uploadStage === 'signing' || uploadStage === 'uploading' || uploadStage === 'confirming';

  const confirmCompleteTask = async () => {
    if (!completingTicket || completeSubmitting) return;

    // Chặn tuyệt đối chuyển COMPLETED nếu upload/confirm đang chạy hoặc đang thất bại
    if (isUploadInProgress) {
      setCompleteError('Đang tải và xác nhận tệp lên máy chủ. Vui lòng đợi hoàn tất hoặc bấm Hủy tệp.');
      return;
    }

    if (uploadStage === 'error') {
      setCompleteError(
        'Tệp nghiệm thu tải lên hoặc xác nhận thất bại. Vui lòng bấm "Thử lại" hoặc "Xóa tệp đính kèm" trước khi hoàn thành.'
      );
      return;
    }

    // Thẩm định bước chuyển trạng thái sang COMPLETED
    const check = validateTechnicianTransition(completingTicket.status, 'COMPLETED');
    if (!check.allowed) {
      setCompleteError(check.reason || 'Bước chuyển trạng thái không hợp lệ.');
      return;
    }

    // Thẩm định vật tư nếu có nhập
    let sanitizedMaterials: string | undefined;
    if (completingMaterials.trim()) {
      const matResult = validateMaterialsInput(completingMaterials);
      if (!matResult.isValid) {
        setCompleteError(matResult.error || 'Danh mục vật tư không hợp lệ.');
        return;
      }
      sanitizedMaterials = matResult.sanitized;
    }

    setCompleteSubmitting(true);
    setCompleteError('');

    try {
      // 1. Cập nhật vật tư trước nếu thợ có nhập/chỉnh sửa
      if (sanitizedMaterials && sanitizedMaterials !== completingTicket.materials) {
        const matUrl = API_ENDPOINTS.TICKETS.SUBMIT_MATERIALS(completingTicket.id);
        await axiosClient.post(matUrl, { materials: sanitizedMaterials });
      }

      // 2. Chuyển trạng thái sang COMPLETED (chỉ gửi completedMediaUrl nếu đã confirm với Backend)
      const statusUrl = API_ENDPOINTS.TICKETS.UPDATE_STATUS(completingTicket.id);
      const payload: { status: TicketStatusType; completedMediaUrl?: string } = {
        status: 'COMPLETED',
      };
      if (confirmedUploadAsset?.secureUrl && uploadStage === 'confirmed') {
        payload.completedMediaUrl = confirmedUploadAsset.secureUrl;
      }

      await axiosClient.put(statusUrl, payload);

      if (!isMountedRef.current) return;
      setToast({
        type: 'success',
        message: `Đã báo hoàn thành công việc #${completingTicket.id}! Phiếu đang chờ cư dân nghiệm thu.`,
      });
      resetSignedUploadState();
      setCompletingTicket(null);
      fetchTickets(pagination.page);
      fetchOverviewStats();
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setCompleteError(parseErrorMessage(err, 'Không thể chuyển trạng thái hoàn thành. Vui lòng kiểm tra lại.'));
    } finally {
      if (isMountedRef.current) {
        setCompleteSubmitting(false);
      }
    }
  };

  return (
    <div className="w-full max-w-7xl mx-auto space-y-5">
      {/* 1. GREETING & HEADER BANNER */}
      <PageHeader
        accent="emerald"
        eyebrow="Đội ngũ kỹ thuật"
        title="Không Gian Làm Việc Kỹ Thuật Viên"
        description="Tiếp nhận sự cố kỹ thuật, cập nhật tiến độ sửa chữa tại hiện trường và kê khai vật tư thay thế"
        actions={
          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-900">
            <span>Thợ phụ trách:</span>
            <strong>{currentUser?.fullName || currentUser?.username || 'Kỹ thuật viên'}</strong>
          </div>
        }
      />

      {/* 1b. CHỈ SỐ VẬN HÀNH KỸ THUẬT & LỐI TẮT (theo quyền thực tế) */}
      {(canViewMaintenance || canViewAssets || canViewInventory || canViewMeters) && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {canViewMaintenance && (
            <Link
              to="/maintenance"
              className="rounded-2xl bg-white border border-slate-200/85 hover:border-teal-300 p-4 transition flex flex-col justify-between gap-1 shadow-xs"
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Lệnh công việc (WO)</span>
              <span className="text-2xl font-bold text-slate-900 tabular-nums">{techOps.workOrders}</span>
              <span className="text-xs font-medium text-teal-700">Lịch PM: {techOps.pmRuns} · Mở bảo trì →</span>
            </Link>
          )}
          {canViewAssets && (
            <Link
              to="/assets"
              className="rounded-2xl bg-white border border-slate-200/85 hover:border-teal-300 p-4 transition flex flex-col justify-between gap-1 shadow-xs"
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Tài sản & Thiết bị</span>
              <span className="text-2xl font-bold text-slate-900 tabular-nums">{techOps.assets}</span>
              <span className="text-xs font-medium text-teal-700">Xem hồ sơ thiết bị →</span>
            </Link>
          )}
          {canViewInventory && (
            <Link
              to="/inventory"
              className="rounded-2xl bg-white border border-slate-200/85 hover:border-amber-300 p-4 transition flex flex-col justify-between gap-1 shadow-xs"
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Vật tư sắp hết</span>
              <span className={`text-2xl font-bold tabular-nums ${techOps.lowStock > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
                {techOps.lowStock}
              </span>
              <span className="text-xs font-medium text-teal-700">Mở kho vật tư →</span>
            </Link>
          )}
          {canViewMeters && (
            <Link
              to="/meters"
              className="rounded-2xl bg-white border border-slate-200/85 hover:border-cyan-300 p-4 transition flex flex-col justify-between gap-1 shadow-xs"
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Đồng hồ Điện & Nước</span>
              <span className="text-sm font-bold text-slate-900 mt-1">Ghi & tra cứu chỉ số</span>
              <span className="text-xs font-medium text-cyan-700">Mở phân hệ →</span>
            </Link>
          )}
        </div>
      )}

      {/* 2. FILTER CONTROLS & SEARCH */}
      <TechnicianFilterBar
        stats={stats}
        statusFilter={statusFilter}
        setStatusFilter={setStatusFilter}
        searchInput={searchInput}
        setSearchInput={setSearchInput}
        categoryFilter={categoryFilter}
        setCategoryFilter={setCategoryFilter}
      />

      {/* 4. MAIN TASK CARDS LIST */}
      <div className="space-y-4">
        {loading ? (
          <LoadingSpinner text="Đang tải danh sách công việc kỹ thuật..." />
        ) : tableError ? (
          <ErrorState
            title="Không thể tải dữ liệu"
            message={tableError}
            onRetry={() => fetchTickets(pagination.page)}
          />
        ) : tickets.length === 0 ? (
          <EmptyState
            title="Không có sự cố nào cần xử lý"
            description={
              statusFilter !== 'ALL' || categoryFilter || debouncedSearch
                ? 'Không tìm thấy công việc nào phù hợp với bộ lọc hiện tại. Hãy thử thay đổi bộ lọc.'
                : 'Hiện tại bạn không có nhiệm vụ kỹ thuật nào đang chờ xử lý.'
            }
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {tickets.map((ticket) => (
              <TechnicianTaskCard
                key={ticket.id}
                ticket={ticket}
                onViewDetail={(t) => setViewingDetailTicket(t)}
              />
            ))}
          </div>
        )}

        {/* 5. PHÂN TRANG */}
        {tickets.length > 0 && pagination.totalPages > 1 && (
          <Pagination
            currentPage={pagination.page}
            totalPages={pagination.totalPages}
            totalRecords={pagination.total}
            isLoading={loading}
            onPageChange={(p) => fetchTickets(p)}
          />
        )}
      </div>

      <AcceptTaskModal
        ticket={acceptingTicket}
        submitting={acceptSubmitting}
        error={acceptError}
        onClose={() => setAcceptingTicket(null)}
        onConfirm={confirmAcceptTask}
      />

      <MaterialsModal
        ticket={materialsTicket}
        materialsInput={materialsInput}
        onChangeInput={setMaterialsInput}
        submitting={materialsSubmitting}
        error={materialsError}
        onClose={() => setMaterialsTicket(null)}
        onConfirm={confirmSaveMaterials}
      />

      <CompleteTaskModal
        ticket={completingTicket}
        materials={completingMaterials}
        onChangeMaterials={setCompletingMaterials}
        fileInputRef={fileInputRef}
        selectedMediaFile={selectedMediaFile}
        localPreviewUrl={localPreviewUrl}
        localPreviewType={localPreviewType}
        uploadStage={uploadStage}
        uploadProgress={uploadProgress}
        uploadError={uploadError}
        confirmedUploadAsset={confirmedUploadAsset}
        pendingUploadConfirm={pendingUploadConfirm}
        isUploadInProgress={isUploadInProgress}
        submitting={completeSubmitting}
        completeError={completeError}
        onFileChange={handleMediaFileChange}
        onCancelUpload={handleCancelUpload}
        onRetryUpload={handleRetryUpload}
        onClose={closeCompleteModal}
        onConfirm={confirmCompleteTask}
      />

      <TicketDetailModal
        ticket={viewingDetailTicket}
        onClose={() => setViewingDetailTicket(null)}
        onAccept={(t) => {
          setViewingDetailTicket(null);
          setAcceptingTicket(t);
          setAcceptError('');
        }}
        onOpenMaterials={(t) => {
          setViewingDetailTicket(null);
          openMaterialsModal(t);
        }}
        onOpenComplete={(t) => {
          setViewingDetailTicket(null);
          openCompleteModal(t);
        }}
        onPreviewMedia={(media) => setPreviewMedia(media)}
      />

      <MediaPreviewModal
        previewMedia={previewMedia}
        onClose={() => setPreviewMedia(null)}
      />

      {toast && (
        <aside className="fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-md z-50" role="status" aria-live="polite">
          <AlertBanner type={toast.type} message={toast.message} onClose={() => setToast(null)} />
        </aside>
      )}
    </div>
  );
};

export default TechnicianTasksPage;
