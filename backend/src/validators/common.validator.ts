import { z } from "zod";

export const uuidParamSchema = z.string().uuid("Invalid UUID parameter");
export const dateOnlyRegex = /^\d{4}-\d{2}-\d{2}$/;
export const hhmmRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
