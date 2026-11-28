// Every setting comes from an environment variable, so the same code runs
// on a laptop, in Docker and in Kubernetes without changes.

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable ${name}`);
  }
  return value;
}

export const config = {
  port: Number(process.env.PORT || 3001),
  mongoUrl: required('MONGO_URL'),
  mongoDb: process.env.MONGO_DB || 'catalog',
  kafkaBrokers: required('KAFKA_BROKERS').split(','),
  jwtSecret: required('JWT_SECRET'),
  internalToken: required('INTERNAL_TOKEN'),
  imageBaseUrl: process.env.IMAGE_BASE_URL || '/api/catalog/images/',
  logLevel: process.env.LOG_LEVEL || 'info',
};
