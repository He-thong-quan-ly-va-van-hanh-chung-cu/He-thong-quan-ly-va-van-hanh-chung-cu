// Phụ trách: Hiếu
// Chức năng: Router sự cố kỹ thuật (/api/tickets); re-export technicianTicketsRouter & resetTicketDebounce
import { Router } from 'express';
import { Role } from '@prisma/client';
import {
  extractUser,
  requireAuth,
  requireAnyPermissions,
  requirePermissions,
  requireRoles,
} from '../../common/middleware/auth';
import { ticketCreateRateLimiter } from '../../common/middleware/rate-limit';
import {
  listTicketsHandler,
  getTicketDetailHandler,
  updateTicketStatusHandler,
  addTicketMaterialsHandler,
} from './tickets.handlers';
import { getMyTicketsHandler } from './handlers/tickets-read.handlers';
import { createTicketHandler, resetTicketDebounce } from './handlers/tickets-create.handler';
import { assignTicketHandler, rateTicketHandler } from './handlers/tickets-workflow.handlers';

export { technicianTicketsRouter } from './technician-tickets.routes';
export { resetTicketDebounce };

const router = Router();

// BẮT BUỘC: Toàn bộ các API phân hệ sự cố kỹ thuật đều phải qua xác thực danh tính
router.use(extractUser);
router.use(requireAuth);

router.get('/my-tickets', requireAnyPermissions('tickets.view', 'tickets.view_all'), getMyTicketsHandler);
router.get('/', requireAnyPermissions('tickets.view', 'tickets.view_all', 'workorders.view', 'workorders.view_all'), listTicketsHandler);
router.get('/:id', requireAnyPermissions('tickets.view', 'tickets.view_all', 'workorders.view', 'workorders.view_all'), getTicketDetailHandler);
router.post('/', requirePermissions('tickets.create'), ticketCreateRateLimiter, createTicketHandler);
router.put('/:id/assign', requirePermissions('tickets.assign'), assignTicketHandler);
router.put(
  '/:id/status',
  requireAnyPermissions('tickets.update', 'tickets.assign', 'tickets.reopen', 'workorders.update'),
  updateTicketStatusHandler
);
router.post('/:id/materials', requirePermissions('workorders.materials'), addTicketMaterialsHandler);
router.post('/:id/rate', requireRoles(Role.RESIDENT), rateTicketHandler);

export default router;
