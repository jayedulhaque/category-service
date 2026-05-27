import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@as-integrations/express4';
import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import http from 'http';
import { connectDB, disconnectDB } from './config/db';
import { connectRedis, disconnectRedis } from './config/redis';
import { resolvers } from './graphql/resolvers';
import { typeDefs } from './graphql/typeDefs';

dotenv.config();

const PORT = parseInt(process.env.PORT ?? '4000', 10);

async function main(): Promise<void> {
  await connectDB();
  await connectRedis();

  const app = express();
  const httpServer = http.createServer(app);

  app.use(cors());
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  const server = new ApolloServer({
    typeDefs,
    resolvers,
    formatError: (formattedError) => {
      if (process.env.NODE_ENV === 'production') {
        return {
          message: formattedError.message,
          extensions: formattedError.extensions,
        };
      }
      return formattedError;
    },
  });

  await server.start();

  app.use(
    '/graphql',
    expressMiddleware(server, {
      context: async () => ({}),
    })
  );

  await new Promise<void>((resolve) => {
    httpServer.listen(PORT, () => {
      console.log(`Server ready at http://localhost:${PORT}/graphql`);
      resolve();
    });
  });

  const shutdown = async (signal: string) => {
    console.log(`${signal} received, shutting down gracefully`);
    await server.stop();
    httpServer.close();
    await disconnectRedis();
    await disconnectDB();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
