import mongoose from 'mongoose';

export interface DatabaseClient {
  connect(uri: string): Promise<unknown>;
  disconnect(): Promise<unknown>;
  isConnected(): boolean;
}

export interface DatabaseConnection {
  connect(uri: string): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
}

export const createDatabaseConnection = (
  client: DatabaseClient,
  logger: Pick<Console, 'error' | 'info'> = console,
): DatabaseConnection => ({
  async connect(uri) {
    try {
      await client.connect(uri);
      logger.info('MongoDB connected');
    } catch (error) {
      logger.error('MongoDB connection failed', error);
      throw error;
    }
  },
  async disconnect() {
    try {
      await client.disconnect();
      logger.info('MongoDB disconnected');
    } catch (error) {
      logger.error('MongoDB disconnection failed', error);
      throw error;
    }
  },
  isConnected: () => client.isConnected(),
});

export const database = createDatabaseConnection({
  connect: (uri) => mongoose.connect(uri),
  disconnect: () => mongoose.disconnect(),
  isConnected: () => mongoose.connection.readyState === 1,
});
