import { NextFunction, Request, Response } from "express";
import { AnyZodObject, ZodEffects } from "zod";
import { ApiError } from "../utils/ApiError";

type Schema = AnyZodObject | ZodEffects<AnyZodObject>;

export const validateBody = (schema: Schema, { nested = false } = {}) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      if (!nested) throw ApiError.badRequest("Validation failed", result.error.flatten().fieldErrors);
      const errors: Record<string, string[]> = Object.create(null);
      for (const { path, message } of result.error.issues) {
        (errors[path.join(".") || "_form"] ??= []).push(message);
      }
      throw ApiError.badRequest("Validation failed", errors);
    }
    req.body = result.data;
    next();
  };
};

export const validateQuery = (schema: Schema) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      throw ApiError.badRequest("Invalid query params", result.error.flatten().fieldErrors);
    }
    req.query = result.data as never;
    next();
  };
};
