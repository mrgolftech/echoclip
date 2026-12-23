import rateLimit from 'express-rate-limit';
import { config } from '../config';

const make = (windowMs: number, max: number, message: string) =>
  rateLimit({ windowMs, max, message: { success: false, message }, standardHeaders: true, legacyHeaders: false });

export const apiLimiter = make(config.rateLimit.windowMs, config.rateLimit.max, '请求过于频繁，请稍后再试');
export const authLimiter = make(15 * 60 * 1000, 10, '登录尝试过于频繁，请15分钟后再试');
