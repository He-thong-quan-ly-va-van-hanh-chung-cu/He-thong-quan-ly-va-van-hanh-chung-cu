-- =========================================================================
-- ACTOR-3ACTOR-01 (Part 1/2): Add PENDING_ADMIN_APPROVAL enum value
-- Kept in its own migration so PostgreSQL commits the new enum value before
-- Part 2 references it in UPDATE/DML statements (avoiding SQLSTATE 55P04).
-- =========================================================================

ALTER TYPE "ExpenseVoucherStatus" ADD VALUE IF NOT EXISTS 'PENDING_ADMIN_APPROVAL';
