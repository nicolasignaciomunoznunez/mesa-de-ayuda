import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { forbidden, HttpError } from '../lib/errors.js';

export const securityHeaders = ({ cookieSecure }) =>
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        // Solo con HTTPS: en http://localhost el navegador no podría cargar los archivos.
        upgradeInsecureRequests: cookieSecure ? [] : null,
      },
    },
    strictTransportSecurity: cookieSecure,
  });

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Segunda barrera contra CSRF, además de SameSite=Strict. Los navegadores envían Origin en toda
 * escritura; un cliente sin Origin no es un navegador y no tiene cookies ajenas que aprovechar.
 */
export const csrfGuard = (allowedOrigin) => (req, _res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get('origin');
  const site = req.get('sec-fetch-site');
  if ((origin && origin !== allowedOrigin) || (!origin && site && site !== 'same-origin')) {
    throw forbidden('Origen no permitido', 'bad_origin');
  }
  next();
};

export const limiter = (limit, windowMs, options = {}) =>
  rateLimit({
    limit,
    windowMs,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new HttpError(429, 'rate_limited', 'Demasiados intentos. Espera unos minutos.')),
    ...options,
  });
