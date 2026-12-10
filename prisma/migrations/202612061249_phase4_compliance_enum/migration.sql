-- Phase 4 Compliance Migration: Enum update (separate transaction)
ALTER TYPE "ComplianceTaskStatus" ADD VALUE IF NOT EXISTS 'NOT_APPLICABLE';
