import dotenv from 'dotenv';

dotenv.config();

export interface EnvironmentInput {
  nodeEnv?: string;
  port?: string | number;
  mongoUri?: string;
}

export const resolveEnvironment = (input: EnvironmentInput = {}) => {
  const nodeEnv = input.nodeEnv ?? 'development';
  const port = Number(input.port ?? 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }
  if (nodeEnv === 'production' &&
      (!input.mongoUri || !/^mongodb(?:\+srv)?:\/\//.test(input.mongoUri))) {
    throw new Error('MONGODB_URI must be configured with a valid MongoDB URI in production');
  }
  return {
    nodeEnv,
    port,
    mongoUri: input.mongoUri ?? 'mongodb://127.0.0.1:27017/cachestorm',
  };
};

export const env = resolveEnvironment({
  nodeEnv: process.env.NODE_ENV,
  port: process.env.PORT,
  mongoUri: process.env.MONGODB_URI,
});
