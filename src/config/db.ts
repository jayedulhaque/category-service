import mongoose from 'mongoose';

const MONGO_URI =
  process.env.MONGO_URI ?? 'mongodb://mongodb:27017/category_db';

export async function connectDB(): Promise<void> {
  mongoose.connection.on('error', (err) => {
    console.error('MongoDB connection error:', err);
  });

  mongoose.connection.on('disconnected', () => {
    console.warn('MongoDB disconnected');
  });

  await mongoose.connect(MONGO_URI);
  console.log('MongoDB connected');
}

export async function disconnectDB(): Promise<void> {
  await mongoose.disconnect();
  console.log('MongoDB disconnected');
}
