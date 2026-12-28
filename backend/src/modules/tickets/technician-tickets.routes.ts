import { Router } from 'express';
import {
  extractUser,
  requireAuth,
  requireAnyPermissions,
  requirePermissions,
} from '../../common/middleware/auth';
import {
  listTicketsHandler,
  getTicketDetailHandler,
  updateTicketStatusHandler,
  addTicketMaterialsHandler,
} from './tickets.handlers';

// Router chuyên biệt cho /api/technician/tickets (chỉ lộ diện đúng các endpoint thợ cần, bảo vệ chặt bằng RBAC DEF-08)
export const technicianTicketsRouter = Router();
technicianTicketsRouter.use(extractUser);
technicianTicketsRouter.use(requireAuth);
technicianTicketsRouter.get('/', requireAnyPermissions('workorders.view', 'workorders.view_all'), listTicketsHandler);
technicianTicketsRouter.get('/:id', requireAnyPermissions('workorders.view', 'workorders.view_all'), getTicketDetailHandler);
technicianTicketsRouter.put('/:id/status', requirePermissions('workorders.update'), updateTicketStatusHandler);
technicianTicketsRouter.post('/:id/materials', requirePermissions('workorders.materials'), addTicketMaterialsHandler);
