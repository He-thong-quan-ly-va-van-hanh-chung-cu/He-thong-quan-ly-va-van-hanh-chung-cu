-- Additive, zero-data-loss enum extension so failed MaintenanceRuns never mark WorkOrders as COMPLETED
ALTER TYPE "WorkOrderStatus" ADD VALUE 'FAILED';
