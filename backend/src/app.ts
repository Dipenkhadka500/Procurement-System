import express from 'express';
import cors from 'cors';
import apiRoutes from './routes/apiRoutes.ts';
import { errorHandler } from './exception/AppError.ts';

export function createBackendApp() {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.use('/api', apiRoutes);
  app.use(errorHandler);

  return app;
}
