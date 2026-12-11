-- Migration: Add provider and model columns to quizzes table
-- This migration adds nullable provider and model columns to track which AI provider and model generated each quiz

alter table public.quizzes
  add column if not exists provider text null,
  add column if not exists model text null;