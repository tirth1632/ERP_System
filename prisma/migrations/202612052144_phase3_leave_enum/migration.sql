-- Step 1: Add CUSTOM enum value to LeaveType (must commit in its own transaction before DEFAULT usage)
ALTER TYPE "LeaveType" ADD VALUE IF NOT EXISTS 'CUSTOM';
