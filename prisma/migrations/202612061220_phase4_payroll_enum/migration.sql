-- Step 1: Add PAID status to PayrollRunStatus enum (must commit in its own transaction)
ALTER TYPE "PayrollRunStatus" ADD VALUE IF NOT EXISTS 'PAID';
