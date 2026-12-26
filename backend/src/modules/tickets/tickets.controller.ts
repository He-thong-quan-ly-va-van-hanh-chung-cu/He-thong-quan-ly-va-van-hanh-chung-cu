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
import {
  addTicketNoteHandler,
  cancelTicketHandler,
  getTicketHistoryHandler,
  updateTicketClassificationHandler,
} from './handlers/tickets-extra.handlers';
import {
  approveTicketQuoteHandler,
  createTicketQuoteHandler,
  listTicketQuotesHandler,
  respondTicketQuoteHandler,
  sendTicketQuoteHandler,
  submitTicketQuoteHandler,
  updateTicketQuoteHandler,
} from './tickets.quotes.handlers';

export { technicianTicketsRouter } from './technician-tickets.routes';
export { resetTicketDebounce };

const router = Router();

// BẮT BUỘC: Toàn bộ các API phân hệ sự cố kỹ thuật đều phải qua xác thực danh tính
router.use(extractUser);
router.use(requireAuth);

router.get('/my-tickets', requireAnyPermissions('tickets.view', 'tickets.view_all'), getMyTicketsHandler);
router.get(
  '/',
  requireAnyPermissions('tickets.view', 'tickets.view_all', 'workorders.view', 'workorders.view_all', 'quotes.create', 'quotes.estimate'),
  listTicketsHandler
);
router.get(
  '/:id',
  requireAnyPermissions('tickets.view', 'tickets.view_all', 'workorders.view', 'workorders.view_all', 'quotes.create', 'quotes.estimate'),
  getTicketDetailHandler
);
router.post('/', requirePermissions('tickets.create'), ticketCreateRateLimiter, createTicketHandler);
router.put('/:id/assign', requirePermissions('tickets.assign'), assignTicketHandler);
router.put(
  '/:id/status',
  requireAnyPermissions('tickets.update', 'tickets.assign', 'tickets.reopen', 'workorders.update'),
  updateTicketStatusHandler
);
router.patch('/:id/classification', requirePermissions('tickets.assign'), updateTicketClassificationHandler);
router.post('/:id/cancel', requireAnyPermissions('tickets.update', 'tickets.assign'), cancelTicketHandler);
router.get(
  '/:id/history',
  requireAnyPermissions('tickets.view', 'tickets.view_all', 'workorders.view', 'workorders.view_all', 'quotes.create', 'quotes.estimate'),
  getTicketHistoryHandler
);
router.post(
  '/:id/notes',
  requireAnyPermissions('tickets.update', 'tickets.assign', 'workorders.update', 'quotes.create'),
  addTicketNoteHandler
);
router.post('/:id/materials', requirePermissions('workorders.materials'), addTicketMaterialsHandler);
router.post('/:id/rate', requireRoles(Role.RESIDENT), rateTicketHandler);

// Báo giá sửa chữa có phí (TicketQuote)
router.get('/:id/quotes', requirePermissions('quotes.view'), listTicketQuotesHandler);
router.post('/:id/quotes', requireAnyPermissions('quotes.create', 'quotes.estimate'), createTicketQuoteHandler);
router.put('/:id/quotes/:quoteId', requireAnyPermissions('quotes.update', 'quotes.estimate'), updateTicketQuoteHandler);
router.post('/:id/quotes/:quoteId/submit', requireAnyPermissions('quotes.create', 'quotes.estimate'), submitTicketQuoteHandler);
router.post('/:id/quotes/:quoteId/approve', requirePermissions('quotes.approve'), approveTicketQuoteHandler);
router.post('/:id/quotes/:quoteId/send', requirePermissions('quotes.send'), sendTicketQuoteHandler);
router.post('/:id/quotes/:quoteId/respond', requireRoles(Role.RESIDENT), requirePermissions('quotes.respond'), respondTicketQuoteHandler);

export default router;
