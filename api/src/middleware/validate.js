import { z } from 'zod';
import { badRequest } from '../lib/errors.js';

/** Valida params, query y body. Los datos limpios quedan en `req.valid`; lo no declarado se rechaza. */
export const validate = (schemas) => (req, _res, next) => {
  req.valid = {};
  for (const [part, schema] of Object.entries(schemas)) {
    const result = schema.safeParse(req[part] ?? {});
    if (!result.success) {
      throw badRequest(
        'Revisa los datos enviados',
        result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
      );
    }
    req.valid[part] = result.data;
  }
  next();
};

const MAX_INT = 2_147_483_647;
export const id = z.number().int().positive().max(MAX_INT);
export const idParam = z.coerce.number().int().positive().max(MAX_INT);
export const idParams = z.object({ id: idParam });
export const text = (max) => z.string().trim().min(1).max(max);

export const pagination = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const PAGE = 'OFFSET @skip ROWS FETCH NEXT @take ROWS ONLY';
export const pageParams = ({ page, pageSize }) => ({ skip: (page - 1) * pageSize, take: pageSize });
