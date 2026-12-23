import { Request, Response, NextFunction } from 'express';

export interface AppError extends Error { statusCode?: number; code?: string; }

export function errorHandler(err: AppError, req: Request, res: Response, _next: NextFunction) {
  const safePath = req.path.replace(/(\/api\/activate\/)[^/]+/g, '$1[redacted]');
  console.error(`[Error] ${req.method} ${safePath}:`, err.message);
  res.status(err.statusCode || 500).json({
    success: false,
    message: err.message || '服务器内部错误',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
  });
}

export const notFoundHandler = (req: Request, res: Response) =>
  res.status(404).json({ success: false, message: `接口不存在: ${req.method} ${req.path}` });

export const createError = (message: string, statusCode = 500): AppError =>
  Object.assign(new Error(message), { statusCode });
