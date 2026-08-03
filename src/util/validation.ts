import { z } from 'zod';

export const serverIdSchema = z
  .string()
  .min(3)
  .max(32)
  .regex(/^[a-z0-9_-]+$/, 'must be lowercase letters, digits, dash, underscore');

export const hostSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((s) => !/\s/.test(s), 'must not contain whitespace');

export const portSchema = z.coerce.number().int().min(1).max(65535);

export const labelSchema = z.string().trim().min(1).max(64);

export const passwordSchema = z.string().min(1).max(256);

export const roleKindSchema = z.enum(['owner', 'admin', 'operator']);

export const discordIdSchema = z
  .string()
  .regex(/^\d{17,20}$/, 'must be a Discord snowflake');